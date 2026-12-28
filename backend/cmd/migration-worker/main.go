package main

import (
	"bufio"
	"bytes"
	"compress/gzip"
	"context"
	"crypto/hmac"
	"crypto/sha256"
	"crypto/subtle"
	"crypto/tls"
	"encoding/binary"
	"encoding/hex"
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"io"
	"log"
	"math"
	"net/http"
	"os"
	"os/exec"
	"os/signal"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
	"sync"
	"syscall"
	"time"
)

const (
	DefaultChunkSize = 4 * 1024 * 1024 // 4 MiB
)

type WorkerConfig struct {
	ListenAddr        string
	WorkerID          string
	AuthToken         string
	ControlPlaneURL   string
	HeartbeatInterval time.Duration
	DataDir           string
	InsecureSSL       bool
}

type BlockExtent struct {
	StartOffset int64 `json:"start_offset"`
	Length      int64 `json:"length"`
}

type JobRequest struct {
	JobID              string        `json:"job_id"`
	MigrationID        string        `json:"migration_id"`
	SourcePath         string        `json:"source_path"`
	SourceDevice       string        `json:"source_device"`
	SourceURL          string        `json:"source_url"`
	TargetPath         string        `json:"target_path"`
	TargetDevice       string        `json:"target_device"`
	TargetUploadURL    string        `json:"target_upload_url"`
	SourceFormat       string        `json:"source_format"`
	TargetFormat       string        `json:"target_format"`
	Format             string        `json:"format"`
	Compression        string        `json:"compression"` // "none"/"raw" or "gzip"
	ChunkSize          int           `json:"chunk_size"`
	ChunkSizeBytes     int           `json:"chunk_size_bytes"`
	BandwidthLimitMBps int           `json:"bandwidth_limit_mbps"`
	HashMapPath        string        `json:"hash_map_path"`
	PreviousHashIndex  string        `json:"previous_hash_index"`
	Extents            []BlockExtent `json:"extents"`
	UseQemuImg         bool          `json:"use_qemu_img"`
	Sync               bool          `json:"sync"`
	CallbackURL        string        `json:"callback_url"`
}

// Normalize reconciles Control Plane WorkerClient alias fields into canonical JobRequest fields.
func (r *JobRequest) Normalize() {
	if strings.TrimSpace(r.SourcePath) == "" {
		if strings.TrimSpace(r.SourceDevice) != "" {
			r.SourcePath = strings.TrimSpace(r.SourceDevice)
		} else if strings.TrimSpace(r.SourceURL) != "" {
			r.SourcePath = strings.TrimSpace(r.SourceURL)
		}
	}
	if strings.TrimSpace(r.TargetPath) == "" {
		if strings.TrimSpace(r.TargetDevice) != "" {
			r.TargetPath = strings.TrimSpace(r.TargetDevice)
		} else if strings.TrimSpace(r.TargetUploadURL) != "" {
			r.TargetPath = strings.TrimSpace(r.TargetUploadURL)
		}
	}
	if strings.TrimSpace(r.TargetFormat) == "" && strings.TrimSpace(r.Format) != "" {
		r.TargetFormat = strings.TrimSpace(r.Format)
	}
	if r.ChunkSize <= 0 && r.ChunkSizeBytes > 0 {
		r.ChunkSize = r.ChunkSizeBytes
	}
	if strings.TrimSpace(r.HashMapPath) == "" && strings.TrimSpace(r.PreviousHashIndex) != "" {
		r.HashMapPath = strings.TrimSpace(r.PreviousHashIndex)
	}
}

type TransferStats struct {
	BytesTotal             int64   `json:"bytes_total"`
	BytesProcessed         int64   `json:"bytes_processed"`
	BytesTransferred       int64   `json:"bytes_transferred"`
	ChunksTotal            int     `json:"chunks_total"`
	ChunksTransferred      int     `json:"chunks_transferred"`
	ZeroBlocksSkipped      int     `json:"zero_blocks_skipped"`
	UnchangedBlocksSkipped int     `json:"unchanged_blocks_skipped"`
	ProgressPct            float64 `json:"progress_pct"`
	SpeedMBps              float64 `json:"speed_mbps"`
}

type JobStatus struct {
	JobID       string        `json:"job_id"`
	MigrationID string        `json:"migration_id"`
	Type        string        `json:"type"`  // "PULL", "PUSH", "DELTA"
	State       string        `json:"state"` // "RUNNING", "COMPLETED", "FAILED", "CANCELLED"
	Stats       TransferStats `json:"stats"`
	Error       string        `json:"error,omitempty"`
	StartedAt   time.Time     `json:"started_at"`
	CompletedAt *time.Time    `json:"completed_at,omitempty"`
}

type BlockHashMap map[int64]string

// IsZeroBlock performs a fast word-aligned check to determine whether all bytes in buf are zero.
func IsZeroBlock(buf []byte) bool {
	n := len(buf)
	i := 0
	for ; i+8 <= n; i += 8 {
		if binary.LittleEndian.Uint64(buf[i:i+8]) != 0 {
			return false
		}
	}
	for ; i < n; i++ {
		if buf[i] != 0 {
			return false
		}
	}
	return true
}

// ComputeBlockHash returns the lowercase hex SHA-256 hash of a block.
func ComputeBlockHash(buf []byte) string {
	sum := sha256.Sum256(buf)
	return hex.EncodeToString(sum[:])
}

// TokenBucketLimiter throttles I/O transfers to a configured MB/s ceiling using only stdlib.
type TokenBucketLimiter struct {
	mu          sync.Mutex
	bytesPerSec float64
	burst       float64
	tokens      float64
	lastRefill  time.Time
}

func NewTokenBucketLimiter(limitMBps int) *TokenBucketLimiter {
	if limitMBps <= 0 {
		return nil
	}
	bps := float64(limitMBps) * 1024 * 1024
	burst := bps
	if burst < float64(DefaultChunkSize) {
		burst = float64(DefaultChunkSize)
	}
	return &TokenBucketLimiter{
		bytesPerSec: bps,
		burst:       burst,
		tokens:      burst,
		lastRefill:  time.Now(),
	}
}

func (l *TokenBucketLimiter) WaitN(ctx context.Context, n int) error {
	if l == nil || n <= 0 {
		return nil
	}
	needed := float64(n)
	for {
		l.mu.Lock()
		now := time.Now()
		elapsed := now.Sub(l.lastRefill).Seconds()
		l.tokens += elapsed * l.bytesPerSec
		if l.tokens > l.burst {
			l.tokens = l.burst
		}
		l.lastRefill = now

		if l.tokens >= needed {
			l.tokens -= needed
			l.mu.Unlock()
			return nil
		}

		deficit := needed - l.tokens
		waitDur := time.Duration((deficit / l.bytesPerSec) * float64(time.Second))
		if waitDur < time.Millisecond {
			waitDur = time.Millisecond
		}
		l.mu.Unlock()

		select {
		case <-ctx.Done():
			return ctx.Err()
		case <-time.After(waitDur):
		}
	}
}

type rateLimitedReader struct {
	ctx     context.Context
	r       io.Reader
	limiter *TokenBucketLimiter
}

func (rl *rateLimitedReader) Read(p []byte) (int, error) {
	if err := rl.ctx.Err(); err != nil {
		return 0, err
	}
	n, err := rl.r.Read(p)
	if n > 0 && rl.limiter != nil {
		if wErr := rl.limiter.WaitN(rl.ctx, n); wErr != nil {
			return n, wErr
		}
	}
	return n, err
}

// CopyWithDeltaAndZeroSkip reads src in chunkSize blocks, skips zero blocks on full copy,
// and skips unchanged blocks when prevHashes is provided. When extents are supplied, only those
// byte ranges are scanned and transferred.
func CopyWithDeltaAndZeroSkip(
	ctx context.Context,
	src io.ReadSeeker,
	dst io.WriteSeeker,
	totalSize int64,
	chunkSize int,
	prevHashes BlockHashMap,
	extents []BlockExtent,
	limiter *TokenBucketLimiter,
	onProgress func(TransferStats),
) (BlockHashMap, TransferStats, error) {
	if chunkSize <= 0 {
		chunkSize = DefaultChunkSize
	}

	newHashes := make(BlockHashMap)
	if prevHashes != nil {
		for k, v := range prevHashes {
			newHashes[k] = v
		}
	}

	// Build list of regions to scan.
	regions := extents
	if len(regions) == 0 {
		if totalSize > 0 {
			regions = []BlockExtent{{StartOffset: 0, Length: totalSize}}
		}
	}

	var scanTotal int64
	for _, r := range regions {
		scanTotal += r.Length
	}
	stats := TransferStats{
		BytesTotal: scanTotal,
	}
	startTime := time.Now()
	buf := make([]byte, chunkSize)

	for _, reg := range regions {
		offset := reg.StartOffset
		remaining := reg.Length
		for remaining > 0 {
			if err := ctx.Err(); err != nil {
				return newHashes, stats, err
			}

			toRead := int64(chunkSize)
			if remaining < toRead {
				toRead = remaining
			}

			if _, err := src.Seek(offset, io.SeekStart); err != nil {
				return newHashes, stats, fmt.Errorf("seek source at %d: %w", offset, err)
			}
			n, err := io.ReadFull(src, buf[:toRead])
			if err != nil && !errors.Is(err, io.EOF) && !errors.Is(err, io.ErrUnexpectedEOF) {
				return newHashes, stats, fmt.Errorf("read source at %d: %w", offset, err)
			}
			if n == 0 {
				break
			}

			chunk := buf[:n]
			stats.ChunksTotal++
			stats.BytesProcessed += int64(n)

			isZero := IsZeroBlock(chunk)
			blockHash := ComputeBlockHash(chunk)

			skipWrite := false
			if prevHashes != nil {
				if prevHash, ok := prevHashes[offset]; ok && prevHash == blockHash {
					stats.UnchangedBlocksSkipped++
					skipWrite = true
				}
			} else if isZero {
				stats.ZeroBlocksSkipped++
				skipWrite = true
			}

			newHashes[offset] = blockHash

			if !skipWrite {
				if limiter != nil {
					if err := limiter.WaitN(ctx, n); err != nil {
						return newHashes, stats, err
					}
				}
				if _, err := dst.Seek(offset, io.SeekStart); err != nil {
					return newHashes, stats, fmt.Errorf("seek target at %d: %w", offset, err)
				}
				if _, err := dst.Write(chunk); err != nil {
					return newHashes, stats, fmt.Errorf("write target at %d: %w", offset, err)
				}
				stats.ChunksTransferred++
				stats.BytesTransferred += int64(n)
			}

			if stats.BytesTotal > 0 {
				stats.ProgressPct = math.Round((float64(stats.BytesProcessed)/float64(stats.BytesTotal))*10000) / 100
			}
			elapsed := time.Since(startTime).Seconds()
			if elapsed > 0 && stats.BytesTransferred > 0 {
				stats.SpeedMBps = math.Round((float64(stats.BytesTransferred)/(1024*1024)/elapsed)*100) / 100
			}
			if onProgress != nil {
				onProgress(stats)
			}

			offset += int64(n)
			remaining -= int64(n)
		}
	}

	// Ensure target file has full logical size when trailing zero blocks were skipped.
	if totalSize > 0 && prevHashes == nil && len(extents) == 0 {
		if f, ok := dst.(*os.File); ok {
			if info, err := f.Stat(); err == nil && info.Mode().IsRegular() && info.Size() < totalSize {
				_ = f.Truncate(totalSize)
			}
		}
	}

	if stats.BytesTotal > 0 {
		stats.ProgressPct = 100.0
	}
	return newHashes, stats, nil
}

func SaveBlockHashMap(path string, hashes BlockHashMap) error {
	if strings.TrimSpace(path) == "" {
		return nil
	}
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		return err
	}
	raw, err := json.Marshal(hashes)
	if err != nil {
		return err
	}
	return os.WriteFile(path, raw, 0o600)
}

func LoadBlockHashMap(path string) (BlockHashMap, error) {
	raw, err := os.ReadFile(path)
	if err != nil {
		return nil, err
	}
	var hashes BlockHashMap
	if err := json.Unmarshal(raw, &hashes); err != nil {
		return nil, err
	}
	return hashes, nil
}

// StreamCopyWithCompression copies from r to w with optional gzip compression/decompression and rate limiting.
func StreamCopyWithCompression(ctx context.Context, r io.Reader, w io.Writer, mode string, compress bool, limiter *TokenBucketLimiter) (int64, error) {
	reader := r
	if limiter != nil {
		reader = &rateLimitedReader{ctx: ctx, r: r, limiter: limiter}
	}

	if strings.EqualFold(mode, "gzip") {
		if compress {
			gz := gzip.NewWriter(w)
			n, err := io.Copy(gz, reader)
			if closeErr := gz.Close(); err == nil {
				err = closeErr
			}
			return n, err
		}
		gz, err := gzip.NewReader(reader)
		if err != nil {
			return 0, fmt.Errorf("failed opening gzip stream: %w", err)
		}
		defer gz.Close()
		return io.Copy(w, gz)
	}

	return io.Copy(w, reader)
}

var qemuImgProgressRe = regexp.MustCompile(`\(\s*(\d+(?:\.\d+)?)\s*/\s*100\s*%\s*\)`)

// ParseQemuImgProgress parses progress percentages emitted by `qemu-img convert -p` (e.g. "    (45.23/100%)").
func ParseQemuImgProgress(line string) (float64, bool) {
	m := qemuImgProgressRe.FindStringSubmatch(line)
	if len(m) != 2 {
		return 0, false
	}
	pct, err := strconv.ParseFloat(m[1], 64)
	if err != nil {
		return 0, false
	}
	if pct < 0 {
		pct = 0
	}
	if pct > 100 {
		pct = 100
	}
	return pct, true
}

func scanLinesCR(data []byte, atEOF bool) (advance int, token []byte, err error) {
	if atEOF && len(data) == 0 {
		return 0, nil, nil
	}
	for i, b := range data {
		if b == '\n' || b == '\r' {
			return i + 1, data[:i], nil
		}
	}
	if atEOF {
		return len(data), data, nil
	}
	return 0, nil, nil
}

// QemuImgConvert wraps `qemu-img convert -p` and streams parsed progress updates to onProgress.
func QemuImgConvert(ctx context.Context, srcPath, dstPath, srcFormat, dstFormat, subformat string, onProgress func(float64)) error {
	args := []string{"convert", "-p"}
	if srcFormat != "" {
		args = append(args, "-f", srcFormat)
	}
	if dstFormat == "" {
		dstFormat = "raw"
	}
	args = append(args, "-O", dstFormat)
	if subformat != "" {
		args = append(args, "-o", "subformat="+subformat)
	}
	args = append(args, srcPath, dstPath)

	cmd := exec.CommandContext(ctx, "qemu-img", args...)
	stdout, err := cmd.StdoutPipe()
	if err != nil {
		return err
	}
	var stderrBuf bytes.Buffer
	cmd.Stderr = &stderrBuf

	if err := cmd.Start(); err != nil {
		return fmt.Errorf("failed starting qemu-img: %w", err)
	}

	scanner := bufio.NewScanner(stdout)
	scanner.Split(scanLinesCR)
	for scanner.Scan() {
		if pct, ok := ParseQemuImgProgress(scanner.Text()); ok && onProgress != nil {
			onProgress(pct)
		}
	}

	if err := cmd.Wait(); err != nil {
		return fmt.Errorf("qemu-img convert failed: %w (%s)", err, strings.TrimSpace(stderrBuf.String()))
	}
	return nil
}

func QemuNBDAttach(ctx context.Context, imagePath, nbdDevice string, readOnly bool) error {
	args := []string{"--connect=" + nbdDevice}
	if readOnly {
		args = append(args, "--read-only")
	}
	args = append(args, imagePath)
	out, err := exec.CommandContext(ctx, "qemu-nbd", args...).CombinedOutput()
	if err != nil {
		return fmt.Errorf("qemu-nbd attach failed: %w (%s)", err, strings.TrimSpace(string(out)))
	}
	return nil
}

func QemuNBDDetach(ctx context.Context, nbdDevice string) error {
	out, err := exec.CommandContext(ctx, "qemu-nbd", "--disconnect", nbdDevice).CombinedOutput()
	if err != nil {
		return fmt.Errorf("qemu-nbd detach failed: %w (%s)", err, strings.TrimSpace(string(out)))
	}
	return nil
}

func sha256HexString(s string) string {
	sum := sha256.Sum256([]byte(s))
	return hex.EncodeToString(sum[:])
}

// ComputeHMACToken computes an HMAC-SHA256 signature for worker API authentication.
func ComputeHMACToken(secret, method, path string, body []byte) string {
	mac := hmac.New(sha256.New, []byte(secret))
	mac.Write([]byte(strings.ToUpper(method)))
	mac.Write([]byte("\n"))
	mac.Write([]byte(path))
	mac.Write([]byte("\n"))
	mac.Write(body)
	return "sha256=" + hex.EncodeToString(mac.Sum(nil))
}

// ComputeTimestampedHMAC computes the Control Plane WorkerClient HMAC-SHA256 signature over
// UPPER(METHOD)\nPATH\nTIMESTAMP\nBODY using key (typically sha256_hex(rawToken)).
func ComputeTimestampedHMAC(key, method, path, timestamp string, body []byte) string {
	mac := hmac.New(sha256.New, []byte(key))
	mac.Write([]byte(strings.ToUpper(method)))
	mac.Write([]byte("\n"))
	mac.Write([]byte(path))
	mac.Write([]byte("\n"))
	mac.Write([]byte(timestamp))
	mac.Write([]byte("\n"))
	mac.Write(body)
	return hex.EncodeToString(mac.Sum(nil))
}

func verifyHMACDigest(providedHex, key, method, path, timestamp string, body []byte) bool {
	rawSig := strings.TrimPrefix(strings.TrimSpace(providedHex), "sha256=")
	providedBytes, err := hex.DecodeString(rawSig)
	if err != nil || len(providedBytes) != sha256.Size {
		return false
	}

	// 1. Control Plane WorkerClient format: UPPER(METHOD)\nPATH\nTIMESTAMP\nBODY
	if timestamp != "" {
		expectedTS := hmac.New(sha256.New, []byte(key))
		expectedTS.Write([]byte(strings.ToUpper(method)))
		expectedTS.Write([]byte("\n"))
		expectedTS.Write([]byte(path))
		expectedTS.Write([]byte("\n"))
		expectedTS.Write([]byte(timestamp))
		expectedTS.Write([]byte("\n"))
		expectedTS.Write(body)
		if hmac.Equal(providedBytes, expectedTS.Sum(nil)) {
			return true
		}
	}

	// 2. Method+Path+Body format: UPPER(METHOD)\nPATH\nBODY
	expectedFull := hmac.New(sha256.New, []byte(key))
	expectedFull.Write([]byte(strings.ToUpper(method)))
	expectedFull.Write([]byte("\n"))
	expectedFull.Write([]byte(path))
	expectedFull.Write([]byte("\n"))
	expectedFull.Write(body)
	if hmac.Equal(providedBytes, expectedFull.Sum(nil)) {
		return true
	}

	// 3. Body-only HMAC format
	expectedBody := hmac.New(sha256.New, []byte(key))
	expectedBody.Write(body)
	return hmac.Equal(providedBytes, expectedBody.Sum(nil))
}

// VerifyWorkerRequest validates worker authentication headers supporting:
// - Control Plane WorkerClient timestamped HMAC (X-Worker-Timestamp + X-Worker-Signature / X-Worker-Token) signed with sha256_hex(secret) or raw secret
// - Non-timestamped HMAC-SHA256 over METHOD\nPATH\nBODY or BODY
// - Constant-time direct shared-secret match on X-Worker-Token
func VerifyWorkerRequest(secret, tokenHeader, signatureHeader, timestampHeader, method, path string, body []byte) bool {
	if secret == "" {
		return false
	}
	tokenHeader = strings.TrimSpace(tokenHeader)
	signatureHeader = strings.TrimSpace(signatureHeader)
	timestampHeader = strings.TrimSpace(timestampHeader)
	if tokenHeader == "" && signatureHeader == "" {
		return false
	}

	secretHash := sha256HexString(secret)
	candidateKeys := []string{secret, secretHash}

	// If X-Worker-Signature is provided, strictly verify it against candidate keys.
	if signatureHeader != "" {
		for _, key := range candidateKeys {
			if verifyHMACDigest(signatureHeader, key, method, path, timestampHeader, body) {
				return true
			}
		}
		return false
	}

	// Otherwise validate X-Worker-Token via constant-time match or HMAC-SHA256 signature.
	if subtle.ConstantTimeCompare([]byte(tokenHeader), []byte(secret)) == 1 {
		return true
	}
	if subtle.ConstantTimeCompare([]byte(tokenHeader), []byte(secretHash)) == 1 {
		return true
	}
	for _, key := range candidateKeys {
		if verifyHMACDigest(tokenHeader, key, method, path, timestampHeader, body) {
			return true
		}
	}
	return false
}

// VerifyWorkerToken validates X-Worker-Token against secret (without separate signature/timestamp headers).
func VerifyWorkerToken(secret, headerToken, method, path string, body []byte) bool {
	return VerifyWorkerRequest(secret, headerToken, "", "", method, path, body)
}

type managedJob struct {
	status JobStatus
	cancel context.CancelFunc
}

type WorkerServer struct {
	cfg        WorkerConfig
	httpClient *http.Client
	startedAt  time.Time

	mu   sync.RWMutex
	jobs map[string]*managedJob
}

func NewWorkerServer(cfg WorkerConfig) *WorkerServer {
	if cfg.ListenAddr == "" {
		cfg.ListenAddr = ":8090"
	}
	if cfg.HeartbeatInterval <= 0 {
		cfg.HeartbeatInterval = 15 * time.Second
	}
	if cfg.DataDir == "" {
		cfg.DataDir = "/tmp/migration-worker"
	}
	tr := &http.Transport{
		TLSClientConfig: &tls.Config{InsecureSkipVerify: cfg.InsecureSSL},
	}
	return &WorkerServer{
		cfg:        cfg,
		httpClient: &http.Client{Transport: tr},
		startedAt:  time.Now(),
		jobs:       make(map[string]*managedJob),
	}
}

func (s *WorkerServer) ActiveJobCount() int {
	s.mu.RLock()
	defer s.mu.RUnlock()
	count := 0
	for _, j := range s.jobs {
		if j.status.State == "RUNNING" {
			count++
		}
	}
	return count
}

func (s *WorkerServer) AuthMiddleware(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		bodyBytes, err := io.ReadAll(r.Body)
		if err != nil {
			writeJSON(w, http.StatusBadRequest, map[string]string{"error": "failed reading request body"})
			return
		}
		r.Body = io.NopCloser(bytes.NewReader(bodyBytes))

		token := strings.TrimSpace(r.Header.Get("X-Worker-Token"))
		signature := strings.TrimSpace(r.Header.Get("X-Worker-Signature"))
		timestamp := strings.TrimSpace(r.Header.Get("X-Worker-Timestamp"))
		if !VerifyWorkerRequest(s.cfg.AuthToken, token, signature, timestamp, r.Method, r.URL.Path, bodyBytes) {
			writeJSON(w, http.StatusUnauthorized, map[string]string{"error": "invalid or missing worker authentication"})
			return
		}
		next.ServeHTTP(w, r)
	})
}

func (s *WorkerServer) Handler() http.Handler {
	mux := http.NewServeMux()
	mux.HandleFunc("/health", s.handleHealth)

	authedMux := http.NewServeMux()
	authedMux.HandleFunc("/jobs/pull", func(w http.ResponseWriter, r *http.Request) {
		s.handleStartJob(w, r, "PULL")
	})
	authedMux.HandleFunc("/jobs/push", func(w http.ResponseWriter, r *http.Request) {
		s.handleStartJob(w, r, "PUSH")
	})
	authedMux.HandleFunc("/jobs/delta", func(w http.ResponseWriter, r *http.Request) {
		s.handleStartJob(w, r, "DELTA")
	})
	authedMux.HandleFunc("/jobs/", s.handleJobSubroute)

	mux.Handle("/jobs/", s.AuthMiddleware(authedMux))
	return mux
}

func writeJSON(w http.ResponseWriter, status int, payload interface{}) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(payload)
}

func (s *WorkerServer) handleHealth(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		writeJSON(w, http.StatusMethodNotAllowed, map[string]string{"error": "method not allowed"})
		return
	}
	_, qemuErr := exec.LookPath("qemu-img")
	_, nbdErr := exec.LookPath("qemu-nbd")
	writeJSON(w, http.StatusOK, map[string]interface{}{
		"status":             "ONLINE",
		"worker_id":          s.cfg.WorkerID,
		"active_jobs":        s.ActiveJobCount(),
		"uptime_seconds":     int64(time.Since(s.startedAt).Seconds()),
		"qemu_img_available": qemuErr == nil,
		"qemu_nbd_available": nbdErr == nil,
	})
}

func (s *WorkerServer) handleJobSubroute(w http.ResponseWriter, r *http.Request) {
	trimmed := strings.TrimPrefix(r.URL.Path, "/jobs/")
	if strings.HasSuffix(trimmed, "/cancel") {
		if r.Method != http.MethodPost {
			writeJSON(w, http.StatusMethodNotAllowed, map[string]string{"error": "method not allowed"})
			return
		}
		jobID := strings.TrimSuffix(trimmed, "/cancel")
		jobID = strings.Trim(jobID, "/")
		s.handleCancelJob(w, jobID)
		return
	}

	if r.Method == http.MethodGet && trimmed != "" && !strings.Contains(trimmed, "/") {
		s.mu.RLock()
		mj, ok := s.jobs[trimmed]
		if !ok {
			s.mu.RUnlock()
			writeJSON(w, http.StatusNotFound, map[string]string{"error": "job not found"})
			return
		}
		st := mj.status
		s.mu.RUnlock()
		writeJSON(w, http.StatusOK, st)
		return
	}

	writeJSON(w, http.StatusNotFound, map[string]string{"error": "endpoint not found"})
}

func (s *WorkerServer) handleCancelJob(w http.ResponseWriter, jobID string) {
	s.mu.Lock()
	mj, ok := s.jobs[jobID]
	if !ok {
		s.mu.Unlock()
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "job not found"})
		return
	}
	if mj.cancel != nil {
		mj.cancel()
	}
	if mj.status.State == "RUNNING" {
		mj.status.State = "CANCELLED"
		now := time.Now()
		mj.status.CompletedAt = &now
	}
	st := mj.status
	s.mu.Unlock()

	writeJSON(w, http.StatusOK, st)
}

func (s *WorkerServer) handleStartJob(w http.ResponseWriter, r *http.Request, jobType string) {
	if r.Method != http.MethodPost {
		writeJSON(w, http.StatusMethodNotAllowed, map[string]string{"error": "method not allowed"})
		return
	}

	var req JobRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid JSON payload: " + err.Error()})
		return
	}
	req.Normalize()
	if strings.TrimSpace(req.SourcePath) == "" || strings.TrimSpace(req.TargetPath) == "" {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "source_path/source_device/source_url and target_path/target_device/target_upload_url are required"})
		return
	}
	if req.JobID == "" {
		req.JobID = fmt.Sprintf("job-%s-%d", strings.ToLower(jobType), time.Now().UnixNano())
	}

	jobCtx, cancel := context.WithCancel(context.Background())
	mj := &managedJob{
		status: JobStatus{
			JobID:       req.JobID,
			MigrationID: req.MigrationID,
			Type:        jobType,
			State:       "RUNNING",
			StartedAt:   time.Now(),
		},
		cancel: cancel,
	}

	s.mu.Lock()
	s.jobs[req.JobID] = mj
	s.mu.Unlock()

	runJob := func() JobStatus {
		defer cancel()
		err := s.executeJob(jobCtx, jobType, req)
		now := time.Now()
		s.mu.Lock()
		mj.status.CompletedAt = &now
		if err != nil {
			if errors.Is(err, context.Canceled) {
				mj.status.State = "CANCELLED"
			} else {
				mj.status.State = "FAILED"
			}
			mj.status.Error = err.Error()
		} else if mj.status.State != "CANCELLED" {
			mj.status.State = "COMPLETED"
		}
		finalStatus := mj.status
		s.mu.Unlock()
		return finalStatus
	}

	if req.Sync {
		finalStatus := runJob()
		code := http.StatusOK
		if finalStatus.State == "FAILED" {
			code = http.StatusInternalServerError
		}
		writeJSON(w, code, finalStatus)
		return
	}

	go runJob()
	writeJSON(w, http.StatusAccepted, mj.status)
}

func (s *WorkerServer) updateJobStats(jobID string, stats TransferStats) {
	s.mu.Lock()
	if mj, ok := s.jobs[jobID]; ok {
		mj.status.Stats = stats
	}
	s.mu.Unlock()
}

func isHTTPURL(p string) bool {
	lower := strings.ToLower(strings.TrimSpace(p))
	return strings.HasPrefix(lower, "http://") || strings.HasPrefix(lower, "https://")
}

func (s *WorkerServer) executeJob(ctx context.Context, jobType string, req JobRequest) error {
	limiter := NewTokenBucketLimiter(req.BandwidthLimitMBps)
	chunkSize := req.ChunkSize
	if chunkSize <= 0 {
		chunkSize = DefaultChunkSize
	}

	if req.UseQemuImg {
		subformat := ""
		dstFmt := req.TargetFormat
		if strings.EqualFold(dstFmt, "streamOptimized") {
			dstFmt = "vmdk"
			subformat = "streamOptimized"
		}
		return QemuImgConvert(ctx, req.SourcePath, req.TargetPath, req.SourceFormat, dstFmt, subformat, func(pct float64) {
			s.updateJobStats(req.JobID, TransferStats{ProgressPct: pct})
		})
	}

	// HTTP Pull: download stream (raw or gzip) to local file/block device
	if jobType == "PULL" && isHTTPURL(req.SourcePath) {
		httpReq, err := http.NewRequestWithContext(ctx, http.MethodGet, req.SourcePath, nil)
		if err != nil {
			return err
		}
		resp, err := s.httpClient.Do(httpReq)
		if err != nil {
			return fmt.Errorf("pull source HTTP error: %w", err)
		}
		defer resp.Body.Close()
		if resp.StatusCode < 200 || resp.StatusCode >= 300 {
			return fmt.Errorf("pull source returned HTTP %d", resp.StatusCode)
		}

		dstFile, err := os.OpenFile(req.TargetPath, os.O_CREATE|os.O_RDWR|os.O_TRUNC, 0o600)
		if err != nil {
			return fmt.Errorf("open target %s: %w", req.TargetPath, err)
		}
		defer dstFile.Close()

		n, err := StreamCopyWithCompression(ctx, resp.Body, dstFile, req.Compression, false, limiter)
		if err != nil {
			return err
		}
		_ = dstFile.Sync()
		s.updateJobStats(req.JobID, TransferStats{
			BytesTotal:       n,
			BytesProcessed:   n,
			BytesTransferred: n,
			ProgressPct:      100,
		})
		return nil
	}

	// HTTP Push: stream local file/block device to remote HTTP/NFC PUT endpoint
	if jobType == "PUSH" && isHTTPURL(req.TargetPath) {
		srcFile, err := os.Open(req.SourcePath)
		if err != nil {
			return fmt.Errorf("open source %s: %w", req.SourcePath, err)
		}
		defer srcFile.Close()

		info, err := srcFile.Stat()
		if err != nil {
			return err
		}
		pr, pw := io.Pipe()
		go func() {
			_, copyErr := StreamCopyWithCompression(ctx, srcFile, pw, req.Compression, true, limiter)
			_ = pw.CloseWithError(copyErr)
		}()

		httpReq, err := http.NewRequestWithContext(ctx, http.MethodPut, req.TargetPath, pr)
		if err != nil {
			return err
		}
		if strings.EqualFold(req.Compression, "gzip") {
			httpReq.Header.Set("Content-Encoding", "gzip")
		}
		httpReq.Header.Set("Content-Type", "application/octet-stream")

		resp, err := s.httpClient.Do(httpReq)
		if err != nil {
			return fmt.Errorf("push target HTTP error: %w", err)
		}
		defer resp.Body.Close()
		if resp.StatusCode < 200 || resp.StatusCode >= 300 {
			body, _ := io.ReadAll(resp.Body)
			return fmt.Errorf("push target returned HTTP %d: %s", resp.StatusCode, strings.TrimSpace(string(body)))
		}

		s.updateJobStats(req.JobID, TransferStats{
			BytesTotal:       info.Size(),
			BytesProcessed:   info.Size(),
			BytesTransferred: info.Size(),
			ProgressPct:      100,
		})
		return nil
	}

	// Block-level copy with 4MB chunking, zero-block skip, and optional SHA-256 delta map
	srcFile, err := os.Open(req.SourcePath)
	if err != nil {
		return fmt.Errorf("open source %s: %w", req.SourcePath, err)
	}
	defer srcFile.Close()

	size, err := srcFile.Seek(0, io.SeekEnd)
	if err != nil {
		return fmt.Errorf("determine source size: %w", err)
	}
	if _, err := srcFile.Seek(0, io.SeekStart); err != nil {
		return err
	}

	openFlags := os.O_CREATE | os.O_RDWR
	dstFile, err := os.OpenFile(req.TargetPath, openFlags, 0o600)
	if err != nil {
		return fmt.Errorf("open target %s: %w", req.TargetPath, err)
	}
	defer dstFile.Close()

	var prevHashes BlockHashMap
	if jobType == "DELTA" && req.HashMapPath != "" {
		if loaded, lErr := LoadBlockHashMap(req.HashMapPath); lErr == nil {
			prevHashes = loaded
		}
	}

	newHashes, stats, err := CopyWithDeltaAndZeroSkip(
		ctx,
		srcFile,
		dstFile,
		size,
		chunkSize,
		prevHashes,
		req.Extents,
		limiter,
		func(st TransferStats) {
			s.updateJobStats(req.JobID, st)
		},
	)
	if err != nil {
		return err
	}

	if err := dstFile.Sync(); err != nil {
		return fmt.Errorf("fsync target %s: %w", req.TargetPath, err)
	}

	if req.HashMapPath != "" {
		if err := SaveBlockHashMap(req.HashMapPath, newHashes); err != nil {
			return fmt.Errorf("save block hash map %s: %w", req.HashMapPath, err)
		}
	}

	s.updateJobStats(req.JobID, stats)
	return nil
}

func (s *WorkerServer) SendHeartbeat(ctx context.Context) error {
	if strings.TrimSpace(s.cfg.ControlPlaneURL) == "" || strings.TrimSpace(s.cfg.WorkerID) == "" {
		return nil
	}

	payload := map[string]interface{}{
		"status":      "ONLINE",
		"active_jobs": s.ActiveJobCount(),
		"timestamp":   time.Now().UTC().Format(time.RFC3339),
	}
	if s.ActiveJobCount() > 0 {
		payload["status"] = "BUSY"
	}
	body, _ := json.Marshal(payload)

	endpoint := fmt.Sprintf("%s/api/v1/migration-workers/%s/heartbeat",
		strings.TrimRight(s.cfg.ControlPlaneURL, "/"),
		s.cfg.WorkerID,
	)
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, endpoint, bytes.NewReader(body))
	if err != nil {
		return err
	}
	ts := strconv.FormatInt(time.Now().Unix(), 10)
	tokenHash := sha256HexString(s.cfg.AuthToken)
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("X-Worker-Token", s.cfg.AuthToken)
	req.Header.Set("X-Worker-Timestamp", ts)
	req.Header.Set("X-Worker-Signature", ComputeTimestampedHMAC(tokenHash, http.MethodPost, req.URL.Path, ts, body))

	resp, err := s.httpClient.Do(req)
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return fmt.Errorf("control plane heartbeat returned HTTP %d", resp.StatusCode)
	}
	return nil
}

func (s *WorkerServer) StartHeartbeatLoop(ctx context.Context) {
	if strings.TrimSpace(s.cfg.ControlPlaneURL) == "" || strings.TrimSpace(s.cfg.WorkerID) == "" {
		return
	}
	ticker := time.NewTicker(s.cfg.HeartbeatInterval)
	go func() {
		defer ticker.Stop()
		_ = s.SendHeartbeat(ctx)
		for {
			select {
			case <-ctx.Done():
				return
			case <-ticker.C:
				if err := s.SendHeartbeat(ctx); err != nil {
					log.Printf("[migration-worker] heartbeat failed: %v", err)
				}
			}
		}
	}()
}

func envOrDefault(key, fallback string) string {
	if v := strings.TrimSpace(os.Getenv(key)); v != "" {
		return v
	}
	return fallback
}

func main() {
	var cfg WorkerConfig
	var hbSeconds int

	flag.StringVar(&cfg.ListenAddr, "listen", envOrDefault("WORKER_LISTEN_ADDR", ":8090"), "HTTP listen address")
	flag.StringVar(&cfg.WorkerID, "worker-id", envOrDefault("WORKER_ID", ""), "Registered worker UUID")
	flag.StringVar(&cfg.AuthToken, "token", envOrDefault("WORKER_TOKEN", ""), "Shared authentication token")
	flag.StringVar(&cfg.ControlPlaneURL, "control-plane", envOrDefault("CONTROL_PLANE_URL", ""), "Control Plane base URL")
	flag.IntVar(&hbSeconds, "heartbeat-sec", 15, "Heartbeat interval in seconds")
	flag.StringVar(&cfg.DataDir, "data-dir", envOrDefault("DATA_DIR", "/var/lib/migration-worker"), "Directory for block hash checkpoints")
	flag.BoolVar(&cfg.InsecureSSL, "insecure", envOrDefault("WORKER_INSECURE_SSL", "true") == "true", "Skip TLS verification")
	flag.Parse()

	if envHB := os.Getenv("HEARTBEAT_INTERVAL_SEC"); envHB != "" {
		if n, err := strconv.Atoi(envHB); err == nil && n > 0 {
			hbSeconds = n
		}
	}
	cfg.HeartbeatInterval = time.Duration(hbSeconds) * time.Second

	worker := NewWorkerServer(cfg)
	ctx, stop := signal.NotifyContext(context.Background(), syscall.SIGINT, syscall.SIGTERM)
	defer stop()

	worker.StartHeartbeatLoop(ctx)

	srv := &http.Server{
		Addr:              cfg.ListenAddr,
		Handler:           worker.Handler(),
		ReadHeaderTimeout: 15 * time.Second,
	}

	go func() {
		<-ctx.Done()
		shutdownCtx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
		defer cancel()
		_ = srv.Shutdown(shutdownCtx)
	}()

	log.Printf("[migration-worker] listening on %s (worker_id=%s)", cfg.ListenAddr, cfg.WorkerID)
	if err := srv.ListenAndServe(); err != nil && !errors.Is(err, http.ErrServerClosed) {
		log.Fatalf("[migration-worker] server exited with error: %v", err)
	}
}
