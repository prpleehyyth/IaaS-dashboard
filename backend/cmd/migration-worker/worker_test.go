package main

import (
	"bytes"
	"compress/gzip"
	"context"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"testing"
	"time"
)

func TestIsZeroBlock(t *testing.T) {
	zeros := make([]byte, 4096+5)
	if !IsZeroBlock(zeros) {
		t.Fatal("expected all-zero buffer to return true")
	}

	nonZeroStart := make([]byte, 64)
	nonZeroStart[0] = 1
	if IsZeroBlock(nonZeroStart) {
		t.Fatal("expected non-zero start byte to return false")
	}

	nonZeroTail := make([]byte, 19)
	nonZeroTail[18] = 0xFF
	if IsZeroBlock(nonZeroTail) {
		t.Fatal("expected non-zero unaligned tail byte to return false")
	}
}

func TestBlockCopyZeroSkipAnd4MBDeltaSync(t *testing.T) {
	tmpDir := t.TempDir()
	srcPath := filepath.Join(tmpDir, "source.raw")
	dstPath := filepath.Join(tmpDir, "target.raw")
	hashPath := filepath.Join(tmpDir, "hashes.json")

	// Create a 16 MiB disk image:
	// Chunk 0 (0..4MB): non-zero data
	// Chunk 1 (4..8MB): all zeros (should be skipped)
	// Chunk 2 (8..12MB): non-zero data
	// Chunk 3 (12..16MB): all zeros (should be skipped, target truncated to 16MB)
	const chunkSize = DefaultChunkSize // 4 MiB
	const totalSize = 4 * chunkSize

	diskData := make([]byte, totalSize)
	for i := 0; i < 4096; i++ {
		diskData[i] = byte((i % 251) + 1)
		diskData[2*chunkSize+i] = byte(((i * 7) % 251) + 1)
	}
	if err := os.WriteFile(srcPath, diskData, 0o600); err != nil {
		t.Fatalf("write source: %v", err)
	}

	// Pass 1: Full pre-seed with zero-block sparse skipping
	srcF, err := os.Open(srcPath)
	if err != nil {
		t.Fatal(err)
	}
	dstF, err := os.OpenFile(dstPath, os.O_CREATE|os.O_RDWR|os.O_TRUNC, 0o600)
	if err != nil {
		t.Fatal(err)
	}

	hashes1, stats1, err := CopyWithDeltaAndZeroSkip(context.Background(), srcF, dstF, totalSize, chunkSize, nil, nil, nil, nil)
	srcF.Close()
	dstF.Close()
	if err != nil {
		t.Fatalf("pass 1 failed: %v", err)
	}

	if stats1.ChunksTotal != 4 {
		t.Fatalf("expected 4 total chunks, got %d", stats1.ChunksTotal)
	}
	if stats1.ZeroBlocksSkipped != 2 {
		t.Fatalf("expected 2 zero chunks skipped, got %d", stats1.ZeroBlocksSkipped)
	}
	if stats1.ChunksTransferred != 2 {
		t.Fatalf("expected 2 chunks transferred, got %d", stats1.ChunksTransferred)
	}
	if stats1.BytesTransferred != 2*chunkSize {
		t.Fatalf("expected %d bytes transferred, got %d", 2*chunkSize, stats1.BytesTransferred)
	}

	got1, err := os.ReadFile(dstPath)
	if err != nil {
		t.Fatal(err)
	}
	if !bytes.Equal(got1, diskData) {
		t.Fatal("target image after pass 1 does not match source image byte-for-byte")
	}

	if err := SaveBlockHashMap(hashPath, hashes1); err != nil {
		t.Fatalf("save hash map: %v", err)
	}
	loadedHashes, err := LoadBlockHashMap(hashPath)
	if err != nil {
		t.Fatalf("load hash map: %v", err)
	}

	// Mutate ONLY Chunk 1 (previously zero) in source image before Pass 2 delta sync
	copy(diskData[chunkSize:chunkSize+16], []byte("DELTA-BLOCK-DATA"))
	if err := os.WriteFile(srcPath, diskData, 0o600); err != nil {
		t.Fatal(err)
	}

	srcF2, _ := os.Open(srcPath)
	dstF2, _ := os.OpenFile(dstPath, os.O_RDWR, 0o600)
	_, stats2, err := CopyWithDeltaAndZeroSkip(context.Background(), srcF2, dstF2, totalSize, chunkSize, loadedHashes, nil, nil, nil)
	srcF2.Close()
	dstF2.Close()
	if err != nil {
		t.Fatalf("pass 2 delta failed: %v", err)
	}

	if stats2.UnchangedBlocksSkipped != 3 {
		t.Fatalf("expected 3 unchanged blocks skipped in delta sync, got %d", stats2.UnchangedBlocksSkipped)
	}
	if stats2.ChunksTransferred != 1 {
		t.Fatalf("expected exactly 1 changed chunk transferred, got %d", stats2.ChunksTransferred)
	}

	got2, err := os.ReadFile(dstPath)
	if err != nil {
		t.Fatal(err)
	}
	if !bytes.Equal(got2, diskData) {
		t.Fatal("target image after delta sync does not match mutated source")
	}
}

func TestCBTExtentCopy(t *testing.T) {
	srcBuf := bytes.NewReader([]byte("AAAABBBBCCCCDDDD"))
	dstFile := filepath.Join(t.TempDir(), "extent.raw")
	if err := os.WriteFile(dstFile, bytes.Repeat([]byte{'0'}, 16), 0o600); err != nil {
		t.Fatal(err)
	}
	f, err := os.OpenFile(dstFile, os.O_RDWR, 0o600)
	if err != nil {
		t.Fatal(err)
	}
	defer f.Close()

	extents := []BlockExtent{
		{StartOffset: 4, Length: 4},
		{StartOffset: 12, Length: 4},
	}
	_, stats, err := CopyWithDeltaAndZeroSkip(context.Background(), srcBuf, f, 16, 4, nil, extents, nil, nil)
	if err != nil {
		t.Fatalf("extent copy failed: %v", err)
	}
	if stats.BytesTransferred != 8 {
		t.Fatalf("expected 8 bytes transferred, got %d", stats.BytesTransferred)
	}

	result, _ := os.ReadFile(dstFile)
	if string(result) != "0000BBBB0000DDDD" {
		t.Fatalf("unexpected extent output: %q", string(result))
	}
}

func TestStreamCopyGzipAndRateLimiter(t *testing.T) {
	payload := bytes.Repeat([]byte("iaas-migration-block-stream-"), 1024)
	var compressed bytes.Buffer

	limiter := NewTokenBucketLimiter(500) // generous limit so test stays fast
	if _, err := StreamCopyWithCompression(context.Background(), bytes.NewReader(payload), &compressed, "gzip", true, limiter); err != nil {
		t.Fatalf("gzip compress failed: %v", err)
	}
	if compressed.Len() >= len(payload) {
		t.Fatalf("expected compressed size (%d) < original (%d)", compressed.Len(), len(payload))
	}

	var decompressed bytes.Buffer
	if _, err := StreamCopyWithCompression(context.Background(), bytes.NewReader(compressed.Bytes()), &decompressed, "gzip", false, limiter); err != nil {
		t.Fatalf("gzip decompress failed: %v", err)
	}
	if !bytes.Equal(decompressed.Bytes(), payload) {
		t.Fatal("decompressed payload mismatch")
	}

	// Verify rate limiter honors context cancellation
	slowLimiter := NewTokenBucketLimiter(1)
	slowLimiter.tokens = 0
	ctx, cancel := context.WithTimeout(context.Background(), 20*time.Millisecond)
	defer cancel()
	if err := slowLimiter.WaitN(ctx, 10*1024*1024); err == nil {
		t.Fatal("expected rate limiter WaitN to return context deadline error")
	}
}

func TestAuthMiddlewareAndHTTPEndpoints(t *testing.T) {
	secret := "super-secret-worker-token-2026"
	srv := NewWorkerServer(WorkerConfig{
		WorkerID:  "worker-01",
		AuthToken: secret,
		DataDir:   t.TempDir(),
	})
	ts := httptest.NewServer(srv.Handler())
	defer ts.Close()

	// 1. GET /health should succeed without auth
	resp, err := http.Get(ts.URL + "/health")
	if err != nil {
		t.Fatalf("GET /health failed: %v", err)
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("expected 200 on /health, got %d", resp.StatusCode)
	}

	// 2. POST /jobs/push without token -> 401
	unauthResp, err := http.Post(ts.URL+"/jobs/push", "application/json", bytes.NewReader([]byte(`{}`)))
	if err != nil {
		t.Fatal(err)
	}
	unauthResp.Body.Close()
	if unauthResp.StatusCode != http.StatusUnauthorized {
		t.Fatalf("expected 401 without token, got %d", unauthResp.StatusCode)
	}

	// 3. POST /jobs/push with invalid token -> 401
	badReq, _ := http.NewRequest(http.MethodPost, ts.URL+"/jobs/push", bytes.NewReader([]byte(`{}`)))
	badReq.Header.Set("X-Worker-Token", "wrong-token")
	badResp, err := http.DefaultClient.Do(badReq)
	if err != nil {
		t.Fatal(err)
	}
	badResp.Body.Close()
	if badResp.StatusCode != http.StatusUnauthorized {
		t.Fatalf("expected 401 with invalid token, got %d", badResp.StatusCode)
	}

	// 4. POST /jobs/push with valid HMAC-SHA256 signature -> executes sync block copy
	tmpDir := t.TempDir()
	srcFile := filepath.Join(tmpDir, "src.img")
	dstFile := filepath.Join(tmpDir, "dst.img")
	hashFile := filepath.Join(tmpDir, "disk.hashes.json")
	srcContent := bytes.Repeat([]byte("A"), 16384)
	if err := os.WriteFile(srcFile, srcContent, 0o600); err != nil {
		t.Fatal(err)
	}

	jobReq := JobRequest{
		JobID:       "job-hmac-1",
		MigrationID: "mig-1",
		SourcePath:  srcFile,
		TargetPath:  dstFile,
		ChunkSize:   4096,
		HashMapPath: hashFile,
		Sync:        true,
	}
	bodyBytes, _ := json.Marshal(jobReq)

	hmacReq, _ := http.NewRequest(http.MethodPost, ts.URL+"/jobs/push", bytes.NewReader(bodyBytes))
	hmacReq.Header.Set("Content-Type", "application/json")
	hmacReq.Header.Set("X-Worker-Token", ComputeHMACToken(secret, http.MethodPost, "/jobs/push", bodyBytes))

	hmacResp, err := http.DefaultClient.Do(hmacReq)
	if err != nil {
		t.Fatalf("HMAC push request failed: %v", err)
	}
	defer hmacResp.Body.Close()
	if hmacResp.StatusCode != http.StatusOK {
		b, _ := io.ReadAll(hmacResp.Body)
		t.Fatalf("expected 200 on HMAC push, got %d: %s", hmacResp.StatusCode, string(b))
	}

	var status JobStatus
	if err := json.NewDecoder(hmacResp.Body).Decode(&status); err != nil {
		t.Fatal(err)
	}
	if status.State != "COMPLETED" {
		t.Fatalf("expected COMPLETED state, got %s", status.State)
	}

	// 5. POST /jobs/delta with direct constant-time secret token
	deltaReqBody, _ := json.Marshal(JobRequest{
		JobID:       "job-delta-1",
		MigrationID: "mig-1",
		SourcePath:  srcFile,
		TargetPath:  dstFile,
		ChunkSize:   4096,
		HashMapPath: hashFile,
		Sync:        true,
	})
	deltaReq, _ := http.NewRequest(http.MethodPost, ts.URL+"/jobs/delta", bytes.NewReader(deltaReqBody))
	deltaReq.Header.Set("X-Worker-Token", secret)
	deltaResp, err := http.DefaultClient.Do(deltaReq)
	if err != nil {
		t.Fatal(err)
	}
	defer deltaResp.Body.Close()
	if deltaResp.StatusCode != http.StatusOK {
		t.Fatalf("expected 200 on delta job, got %d", deltaResp.StatusCode)
	}
	var deltaStatus JobStatus
	_ = json.NewDecoder(deltaResp.Body).Decode(&deltaStatus)
	if deltaStatus.Stats.UnchangedBlocksSkipped != 4 {
		t.Fatalf("expected 4 unchanged blocks skipped, got %d", deltaStatus.Stats.UnchangedBlocksSkipped)
	}

	// 6. POST /jobs/pull from gzipped HTTP stream
	sourceHTTP := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		gz := gzip.NewWriter(w)
		_, _ = gz.Write([]byte("pulled-vmdk-stream-content"))
		_ = gz.Close()
	}))
	defer sourceHTTP.Close()

	pullTarget := filepath.Join(tmpDir, "pulled.raw")
	pullBody, _ := json.Marshal(JobRequest{
		JobID:       "job-pull-1",
		SourcePath:  sourceHTTP.URL + "/disk.vmdk.gz",
		TargetPath:  pullTarget,
		Compression: "gzip",
		Sync:        true,
	})
	pullReq, _ := http.NewRequest(http.MethodPost, ts.URL+"/jobs/pull", bytes.NewReader(pullBody))
	pullReq.Header.Set("X-Worker-Token", secret)
	pullResp, err := http.DefaultClient.Do(pullReq)
	if err != nil {
		t.Fatal(err)
	}
	pullResp.Body.Close()
	if pullResp.StatusCode != http.StatusOK {
		t.Fatalf("expected 200 on pull job, got %d", pullResp.StatusCode)
	}
	pulledData, _ := os.ReadFile(pullTarget)
	if string(pulledData) != "pulled-vmdk-stream-content" {
		t.Fatalf("unexpected pulled content: %q", string(pulledData))
	}

	// 7. POST /jobs/:id/cancel
	cancelReq, _ := http.NewRequest(http.MethodPost, ts.URL+"/jobs/job-pull-1/cancel", nil)
	cancelReq.Header.Set("X-Worker-Token", secret)
	cancelResp, err := http.DefaultClient.Do(cancelReq)
	if err != nil {
		t.Fatal(err)
	}
	cancelResp.Body.Close()
	if cancelResp.StatusCode != http.StatusOK {
		t.Fatalf("expected 200 on cancel job, got %d", cancelResp.StatusCode)
	}
}

func TestParseQemuImgProgress(t *testing.T) {
	cases := []struct {
		line string
		want float64
		ok   bool
	}{
		{"    (0.00/100%)", 0.0, true},
		{"    (45.23/100%)", 45.23, true},
		{"\r    (100.00/100%)", 100.0, true},
		{"(72.5/100%)", 72.5, true},
		{"qemu-img: converting disk...", 0, false},
		{"", 0, false},
	}

	for _, tc := range cases {
		got, ok := ParseQemuImgProgress(tc.line)
		if ok != tc.ok {
			t.Errorf("ParseQemuImgProgress(%q) ok=%v, want %v", tc.line, ok, tc.ok)
			continue
		}
		if ok && got != tc.want {
			t.Errorf("ParseQemuImgProgress(%q) = %v, want %v", tc.line, got, tc.want)
		}
	}
}

func TestControlPlaneWorkerClientContractAndTimestampedHMAC(t *testing.T) {
	rawToken := "cp-generated-worker-secret-2026"
	tokenHash := sha256HexString(rawToken)

	srv := NewWorkerServer(WorkerConfig{
		WorkerID:  "worker-cp-01",
		AuthToken: rawToken,
		DataDir:   t.TempDir(),
	})
	ts := httptest.NewServer(srv.Handler())
	defer ts.Close()

	tmpDir := t.TempDir()
	srcDev := filepath.Join(tmpDir, "source.raw")
	dstDev := filepath.Join(tmpDir, "target.raw")
	hashIdx := filepath.Join(tmpDir, "prev.hashes.json")
	if err := os.WriteFile(srcDev, bytes.Repeat([]byte("CP-DELTA-BLOCK-"), 512), 0o600); err != nil {
		t.Fatal(err)
	}

	signControlPlaneReq := func(method, path string, body []byte, signingKey string) *http.Request {
		req, _ := http.NewRequest(method, ts.URL+path, bytes.NewReader(body))
		req.Header.Set("Content-Type", "application/json")
		tsStr := "1734940800"
		sig := ComputeTimestampedHMAC(signingKey, method, path, tsStr, body)
		req.Header.Set("X-Worker-Timestamp", tsStr)
		req.Header.Set("X-Worker-Signature", sig)
		req.Header.Set("X-Worker-Token", sig)
		return req
	}

	// 1. Push job using Control Plane alias fields (source_device, target_upload_url, format, previous_hash_index) signed with sha256_hex(rawToken)
	var receivedUpload []byte
	uploadSrv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		receivedUpload, _ = io.ReadAll(r.Body)
		w.WriteHeader(http.StatusOK)
	}))
	defer uploadSrv.Close()

	pushPayload := []byte(`{"job_id":"cp-push-1","source_device":` + mustJSONString(srcDev) + `,"target_upload_url":` + mustJSONString(uploadSrv.URL+"/nfc/disk-0.vmdk") + `,"format":"streamOptimized","sync":true}`)
	pushResp, err := http.DefaultClient.Do(signControlPlaneReq(http.MethodPost, "/jobs/push", pushPayload, tokenHash))
	if err != nil {
		t.Fatalf("Control Plane push failed: %v", err)
	}
	pushBody, _ := io.ReadAll(pushResp.Body)
	pushResp.Body.Close()
	if pushResp.StatusCode != http.StatusOK {
		t.Fatalf("expected 200 for Control Plane push, got %d: %s", pushResp.StatusCode, string(pushBody))
	}
	if len(receivedUpload) == 0 {
		t.Fatal("expected uploaded VMDK bytes on target_upload_url")
	}

	// 2. Pull job using Control Plane alias fields (source_url, target_device)
	sourceSrv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		_, _ = w.Write([]byte("control-plane-pull-payload"))
	}))
	defer sourceSrv.Close()

	pullPayload := []byte(`{"job_id":"cp-pull-1","source_url":` + mustJSONString(sourceSrv.URL+"/disk.raw") + `,"target_device":` + mustJSONString(dstDev) + `,"sync":true}`)
	pullResp, err := http.DefaultClient.Do(signControlPlaneReq(http.MethodPost, "/jobs/pull", pullPayload, tokenHash))
	if err != nil {
		t.Fatalf("Control Plane pull failed: %v", err)
	}
	pullBody, _ := io.ReadAll(pullResp.Body)
	pullResp.Body.Close()
	if pullResp.StatusCode != http.StatusOK {
		t.Fatalf("expected 200 for Control Plane pull, got %d: %s", pullResp.StatusCode, string(pullBody))
	}
	gotPull, _ := os.ReadFile(dstDev)
	if string(gotPull) != "control-plane-pull-payload" {
		t.Fatalf("unexpected pull output: %q", string(gotPull))
	}

	// 3. Delta job using Control Plane alias fields (source_device, target_device, chunk_size_bytes, previous_hash_index)
	deltaDst := filepath.Join(tmpDir, "delta-target.raw")
	deltaPayload := []byte(`{"job_id":"cp-delta-1","source_device":` + mustJSONString(srcDev) + `,"target_device":` + mustJSONString(deltaDst) + `,"chunk_size_bytes":4096,"previous_hash_index":` + mustJSONString(hashIdx) + `,"sync":true}`)
	deltaResp, err := http.DefaultClient.Do(signControlPlaneReq(http.MethodPost, "/jobs/delta", deltaPayload, tokenHash))
	if err != nil {
		t.Fatalf("Control Plane delta failed: %v", err)
	}
	deltaBody, _ := io.ReadAll(deltaResp.Body)
	deltaResp.Body.Close()
	if deltaResp.StatusCode != http.StatusOK {
		t.Fatalf("expected 200 for Control Plane delta, got %d: %s", deltaResp.StatusCode, string(deltaBody))
	}

	// 4. Forged X-Worker-Signature must be rejected even if X-Worker-Token carries the raw secret
	forgedReq, _ := http.NewRequest(http.MethodPost, ts.URL+"/jobs/delta", bytes.NewReader(deltaPayload))
	forgedReq.Header.Set("Content-Type", "application/json")
	forgedReq.Header.Set("X-Worker-Timestamp", "1734940800")
	forgedReq.Header.Set("X-Worker-Token", rawToken)
	forgedReq.Header.Set("X-Worker-Signature", "deadbeefdeadbeefdeadbeefdeadbeefdeadbeefdeadbeefdeadbeefdeadbeef")
	forgedResp, err := http.DefaultClient.Do(forgedReq)
	if err != nil {
		t.Fatal(err)
	}
	forgedResp.Body.Close()
	if forgedResp.StatusCode != http.StatusUnauthorized {
		t.Fatalf("expected 401 for forged X-Worker-Signature, got %d", forgedResp.StatusCode)
	}
}

func mustJSONString(s string) string {
	b, _ := json.Marshal(s)
	return string(b)
}
