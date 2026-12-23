package migration

import (
	"context"
	"crypto/sha256"
	"encoding/binary"
	"encoding/hex"
	"fmt"
	"hash/fnv"
	"io"
	"sync"
	"time"
)

const (
	// DefaultChunkSize is 4 MiB, matching the Veeam-style Warm Delta Sync block size.
	DefaultChunkSize = 4 * 1024 * 1024

	HashAlgoSHA256 = "sha256"
	HashAlgoFNV1a  = "fnv1a64"
)

// ChunkMetadata describes a single 4MB block's offset, size, sparseness, and content hash.
type ChunkMetadata struct {
	Index  int    `json:"index"`
	Offset int64  `json:"offset"`
	Length int64  `json:"length"`
	Hash   string `json:"hash"`
	IsZero bool   `json:"is_zero"`
}

// DeltaPlan summarizes which blocks must be transferred between two scan passes.
type DeltaPlan struct {
	TotalChunks       int             `json:"total_chunks"`
	ChangedChunks     int             `json:"changed_chunks"`
	SkippedZeroChunks int             `json:"skipped_zero_chunks"`
	UnchangedChunks   int             `json:"unchanged_chunks"`
	TotalBytes        int64           `json:"total_bytes"`
	TransferBytes     int64           `json:"transfer_bytes"`
	DirtyChunks       []ChunkMetadata `json:"dirty_chunks"`
}

// IsZeroBlock performs a fast zero-block sparse check scanning 64-bit words before remaining bytes.
func IsZeroBlock(data []byte) bool {
	n := len(data)
	i := 0
	for ; i+8 <= n; i += 8 {
		if binary.LittleEndian.Uint64(data[i:i+8]) != 0 {
			return false
		}
	}
	for ; i < n; i++ {
		if data[i] != 0 {
			return false
		}
	}
	return true
}

// HashBlock computes the deterministic content hash of a disk block using SHA-256 or FNV-1a 64-bit.
func HashBlock(data []byte, algo string) string {
	switch algo {
	case HashAlgoFNV1a:
		h := fnv.New64a()
		_, _ = h.Write(data)
		return fmt.Sprintf("%016x", h.Sum64())
	default:
		sum := sha256.Sum256(data)
		return hex.EncodeToString(sum[:])
	}
}

// ScanBlocks reads a stream in fixed chunkSize blocks (defaults to 4 MiB), detects sparse zero blocks,
// and computes per-block hashes for incremental Warm Delta Sync.
func ScanBlocks(r io.Reader, chunkSize int, algo string) ([]ChunkMetadata, error) {
	if chunkSize <= 0 {
		chunkSize = DefaultChunkSize
	}
	if algo == "" {
		algo = HashAlgoSHA256
	}

	buf := make([]byte, chunkSize)
	var chunks []ChunkMetadata
	var offset int64
	index := 0

	for {
		n, err := io.ReadFull(r, buf)
		if n > 0 {
			slice := buf[:n]
			zero := IsZeroBlock(slice)
			hash := ""
			if !zero {
				hash = HashBlock(slice, algo)
			}
			chunks = append(chunks, ChunkMetadata{
				Index:  index,
				Offset: offset,
				Length: int64(n),
				Hash:   hash,
				IsZero: zero,
			})
			offset += int64(n)
			index++
		}
		if err == io.EOF || err == io.ErrUnexpectedEOF {
			break
		}
		if err != nil {
			return nil, err
		}
	}

	return chunks, nil
}

// ComputeDelta calculates the minimal set of blocks that need to be streamed from source to target.
// - On initial pre-seed (previous == nil): skips all sparse zero blocks and transfers non-zero blocks.
// - On final delta sync (previous != nil): transfers only blocks whose hash or length changed
//   (including blocks that were previously non-zero and are now zeroed, so stale target bytes are overwritten).
func ComputeDelta(previous, current []ChunkMetadata) DeltaPlan {
	prevByOffset := make(map[int64]ChunkMetadata, len(previous))
	for _, p := range previous {
		prevByOffset[p.Offset] = p
	}

	plan := DeltaPlan{
		TotalChunks: len(current),
		DirtyChunks: make([]ChunkMetadata, 0),
	}

	for _, cur := range current {
		plan.TotalBytes += cur.Length
		prev, existed := prevByOffset[cur.Offset]

		if !existed {
			// First pass or disk grew beyond previous size
			if cur.IsZero {
				plan.SkippedZeroChunks++
				continue
			}
			plan.ChangedChunks++
			plan.TransferBytes += cur.Length
			plan.DirtyChunks = append(plan.DirtyChunks, cur)
			continue
		}

		// Subsequent delta pass
		if prev.IsZero && cur.IsZero && prev.Length == cur.Length {
			plan.SkippedZeroChunks++
			continue
		}
		if !prev.IsZero && !cur.IsZero && prev.Hash == cur.Hash && prev.Length == cur.Length {
			plan.UnchangedChunks++
			continue
		}

		// Block changed (non-zero -> different non-zero, zero -> non-zero, or non-zero -> zero)
		plan.ChangedChunks++
		plan.TransferBytes += cur.Length
		plan.DirtyChunks = append(plan.DirtyChunks, cur)
	}

	return plan
}

// StreamTransferWithDelta copies only the dirty chunks in plan from src to dst at their exact
// byte offsets while enforcing bandwidth throttling and context cancellation.
func StreamTransferWithDelta(
	ctx context.Context,
	src io.ReadSeeker,
	dst io.WriteSeeker,
	plan DeltaPlan,
	limiter *RateLimiter,
	onProgress func(bytesTransferred, totalBytes int64),
) (int64, error) {
	var transferred int64
	var buf []byte

	for _, chunk := range plan.DirtyChunks {
		if err := ctx.Err(); err != nil {
			return transferred, err
		}
		if chunk.Length <= 0 {
			continue
		}
		if int64(cap(buf)) < chunk.Length {
			buf = make([]byte, chunk.Length)
		}
		block := buf[:chunk.Length]

		if _, err := src.Seek(chunk.Offset, io.SeekStart); err != nil {
			return transferred, fmt.Errorf("seek source offset %d: %w", chunk.Offset, err)
		}
		if _, err := io.ReadFull(src, block); err != nil {
			return transferred, fmt.Errorf("read source offset %d: %w", chunk.Offset, err)
		}

		if limiter != nil {
			if err := limiter.Wait(ctx, len(block)); err != nil {
				return transferred, err
			}
		}

		if _, err := dst.Seek(chunk.Offset, io.SeekStart); err != nil {
			return transferred, fmt.Errorf("seek target offset %d: %w", chunk.Offset, err)
		}
		if _, err := dst.Write(block); err != nil {
			return transferred, fmt.Errorf("write target offset %d: %w", chunk.Offset, err)
		}

		transferred += chunk.Length
		if onProgress != nil {
			onProgress(transferred, plan.TransferBytes)
		}
	}

	return transferred, nil
}

// RateLimiter implements a thread-safe token-bucket bandwidth throttle.
type RateLimiter struct {
	mu          sync.Mutex
	bytesPerSec float64
	burst       float64
	tokens      float64
	lastRefill  time.Time
}

// NewRateLimiter creates a token-bucket rate limiter from a megabytes-per-second (MB/s) limit.
// A limit <= 0 disables throttling (unlimited bandwidth).
func NewRateLimiter(limitMBps int) *RateLimiter {
	if limitMBps <= 0 {
		return &RateLimiter{bytesPerSec: 0}
	}
	bps := float64(limitMBps) * 1024 * 1024
	return NewRateLimiterBytesPerSec(bps)
}

// NewRateLimiterBytesPerSec creates a token-bucket rate limiter with an explicit bytes/sec rate.
func NewRateLimiterBytesPerSec(bytesPerSec float64) *RateLimiter {
	if bytesPerSec <= 0 {
		return &RateLimiter{bytesPerSec: 0}
	}
	burst := bytesPerSec
	if burst < 64*1024 {
		burst = 64 * 1024
	}
	return &RateLimiter{
		bytesPerSec: bytesPerSec,
		burst:       burst,
		tokens:      burst,
		lastRefill:  time.Now(),
	}
}

// BytesPerSec returns the configured rate limit in bytes per second (0 = unlimited).
func (r *RateLimiter) BytesPerSec() float64 {
	if r == nil {
		return 0
	}
	return r.bytesPerSec
}

// Wait blocks until n bytes are permitted by the token bucket or ctx is cancelled.
func (r *RateLimiter) Wait(ctx context.Context, n int) error {
	if r == nil || r.bytesPerSec <= 0 || n <= 0 {
		return ctx.Err()
	}

	remaining := float64(n)
	for remaining > 0 {
		if err := ctx.Err(); err != nil {
			return err
		}

		r.mu.Lock()
		now := time.Now()
		elapsed := now.Sub(r.lastRefill).Seconds()
		if elapsed > 0 {
			r.tokens += elapsed * r.bytesPerSec
			if r.tokens > r.burst {
				r.tokens = r.burst
			}
			r.lastRefill = now
		}

		take := remaining
		if take > r.burst {
			take = r.burst
		}

		if r.tokens >= take {
			r.tokens -= take
			remaining -= take
			r.mu.Unlock()
			continue
		}

		deficit := take - r.tokens
		r.tokens = 0
		remaining -= take
		waitDur := time.Duration((deficit / r.bytesPerSec) * float64(time.Second))
		r.mu.Unlock()

		if waitDur > 0 {
			timer := time.NewTimer(waitDur)
			select {
			case <-ctx.Done():
				timer.Stop()
				return ctx.Err()
			case <-timer.C:
			}
		}
	}

	return nil
}
