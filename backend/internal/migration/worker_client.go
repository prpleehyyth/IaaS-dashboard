package migration

import (
	"bytes"
	"context"
	"crypto/hmac"
	"crypto/rand"
	"crypto/sha256"
	"crypto/subtle"
	"crypto/tls"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"strconv"
	"strings"
	"time"

	"iaas-dashboard/internal/models"
)

const (
	HeaderWorkerToken     = "X-Worker-Token"
	HeaderWorkerTimestamp = "X-Worker-Timestamp"
	HeaderWorkerSignature = "X-Worker-Signature"
)

// GenerateWorkerToken generates a 32-byte cryptographically random token and its SHA-256 hex digest.
func GenerateWorkerToken() (rawToken string, tokenHash string, err error) {
	b := make([]byte, 32)
	if _, err := io.ReadFull(rand.Reader, b); err != nil {
		return "", "", fmt.Errorf("generate worker token: %w", err)
	}
	rawToken = hex.EncodeToString(b)
	return rawToken, HashWorkerToken(rawToken), nil
}

// HashWorkerToken returns the SHA-256 hex digest stored in migration_workers.auth_token_hash.
func HashWorkerToken(rawToken string) string {
	sum := sha256.Sum256([]byte(strings.TrimSpace(rawToken)))
	return hex.EncodeToString(sum[:])
}

// ComputeWorkerHMAC computes an HMAC-SHA256 signature over method, path, timestamp, and request body.
func ComputeWorkerHMAC(secret, method, path, timestamp string, body []byte) string {
	mac := hmac.New(sha256.New, []byte(secret))
	mac.Write([]byte(strings.ToUpper(method)))
	mac.Write([]byte("\n"))
	mac.Write([]byte(path))
	mac.Write([]byte("\n"))
	mac.Write([]byte(timestamp))
	mac.Write([]byte("\n"))
	mac.Write(body)
	return hex.EncodeToString(mac.Sum(nil))
}

// VerifyWorkerToken validates an incoming worker token or HMAC digest in constant time against
// the stored SHA-256 hash in migration_workers.auth_token_hash.
func VerifyWorkerToken(presentedToken, storedHash string) bool {
	presentedToken = strings.TrimSpace(presentedToken)
	storedHash = strings.TrimSpace(storedHash)
	if presentedToken == "" || storedHash == "" {
		return false
	}

	// Accept raw token whose SHA-256 matches storedHash
	presentedHash := HashWorkerToken(presentedToken)
	if subtle.ConstantTimeCompare([]byte(presentedHash), []byte(storedHash)) == 1 {
		return true
	}

	// Also accept direct presentation of the storedHash (e.g. derived shared HMAC key)
	if subtle.ConstantTimeCompare([]byte(presentedToken), []byte(storedHash)) == 1 {
		return true
	}

	return false
}

// WorkerPullJobRequest instructs a Migration Worker to pull disk data (e.g. VMware NFC -> local SAN block device).
type WorkerPullJobRequest struct {
	JobID              string      `json:"job_id"`
	MigrationID        string      `json:"migration_id"`
	SourceURL          string      `json:"source_url"`
	SourceAuthUser     string      `json:"source_auth_user,omitempty"`
	SourceAuthSecret   string      `json:"source_auth_secret,omitempty"`
	TargetDevice       string      `json:"target_device"`
	DiskIndex          int         `json:"disk_index"`
	SizeBytes          int64       `json:"size_bytes"`
	Extents            []CBTExtent `json:"extents,omitempty"`
	BandwidthLimitMbps int         `json:"bandwidth_limit_mbps"`
	SkipZeroBlocks     bool        `json:"skip_zero_blocks"`
}

// WorkerPushJobRequest instructs a Migration Worker to stream a local SAN block device to a target (e.g. vCenter NFC Lease).
type WorkerPushJobRequest struct {
	JobID              string `json:"job_id"`
	MigrationID        string `json:"migration_id"`
	SourceDevice       string `json:"source_device"`
	TargetUploadURL    string `json:"target_upload_url"`
	TargetAuthUser     string `json:"target_auth_user,omitempty"`
	TargetAuthSecret   string `json:"target_auth_secret,omitempty"`
	Format             string `json:"format"` // e.g. "streamOptimized"
	DiskIndex          int    `json:"disk_index"`
	SizeBytes          int64  `json:"size_bytes"`
	BandwidthLimitMbps int    `json:"bandwidth_limit_mbps"`
	SkipZeroBlocks     bool   `json:"skip_zero_blocks"`
}

// WorkerDeltaJobRequest instructs a Migration Worker to perform a 4MB block-hash delta pass.
type WorkerDeltaJobRequest struct {
	JobID              string      `json:"job_id"`
	MigrationID        string      `json:"migration_id"`
	SourceDevice       string      `json:"source_device,omitempty"`
	SourceURL          string      `json:"source_url,omitempty"`
	TargetDevice       string      `json:"target_device,omitempty"`
	TargetUploadURL    string      `json:"target_upload_url,omitempty"`
	DiskIndex          int         `json:"disk_index"`
	ChunkSizeBytes     int         `json:"chunk_size_bytes"`
	HashAlgo           string      `json:"hash_algo"`
	PreviousHashIndex  string      `json:"previous_hash_index,omitempty"`
	Extents            []CBTExtent `json:"extents,omitempty"`
	BandwidthLimitMbps int         `json:"bandwidth_limit_mbps"`
}

// WorkerJobResponse is returned by a Migration Worker when accepting or completing a job.
type WorkerJobResponse struct {
	JobID            string `json:"job_id"`
	Status           string `json:"status"`
	BytesTransferred int64  `json:"bytes_transferred"`
	HashIndexPath    string `json:"hash_index_path,omitempty"`
	Message          string `json:"message,omitempty"`
}

// WorkerClient communicates with Migration Worker daemons over HTTP(S) authenticated via HMAC-SHA256.
type WorkerClient struct {
	httpClient *http.Client
}

// NewWorkerClient creates an HTTP client for Control Plane -> Migration Worker dispatch.
func NewWorkerClient(insecureSSL bool, timeout time.Duration) *WorkerClient {
	if timeout <= 0 {
		timeout = 30 * time.Second
	}
	return &WorkerClient{
		httpClient: &http.Client{
			Timeout: timeout,
			Transport: &http.Transport{
				TLSClientConfig: &tls.Config{InsecureSkipVerify: insecureSSL},
			},
		},
	}
}

func (c *WorkerClient) doSignedRequest(ctx context.Context, worker *models.MigrationWorker, secret, method, path string, payload any, out any) error {
	if worker == nil {
		return fmt.Errorf("migration worker is nil")
	}
	baseURL := strings.TrimRight(strings.TrimSpace(worker.EndpointURL), "/")
	if baseURL == "" {
		return fmt.Errorf("migration worker %s has empty endpoint_url", worker.Name)
	}

	var bodyBytes []byte
	var err error
	if payload != nil {
		bodyBytes, err = json.Marshal(payload)
		if err != nil {
			return fmt.Errorf("marshal worker request: %w", err)
		}
	}

	req, err := http.NewRequestWithContext(ctx, method, baseURL+path, bytes.NewReader(bodyBytes))
	if err != nil {
		return fmt.Errorf("build worker request: %w", err)
	}
	if payload != nil {
		req.Header.Set("Content-Type", "application/json")
	}

	// Sign with HMAC-SHA256 using worker secret (falls back to stored auth_token_hash as shared HMAC key)
	hmacKey := strings.TrimSpace(secret)
	if hmacKey == "" {
		hmacKey = worker.AuthTokenHash
	}
	ts := strconv.FormatInt(time.Now().Unix(), 10)
	sig := ComputeWorkerHMAC(hmacKey, method, path, ts, bodyBytes)
	req.Header.Set(HeaderWorkerTimestamp, ts)
	req.Header.Set(HeaderWorkerSignature, sig)
	req.Header.Set(HeaderWorkerToken, sig)

	resp, err := c.httpClient.Do(req)
	if err != nil {
		return fmt.Errorf("worker request %s %s failed: %w", method, path, err)
	}
	defer resp.Body.Close()

	respBody, _ := io.ReadAll(io.LimitReader(resp.Body, 1<<20))
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return fmt.Errorf("worker %s returned HTTP %d: %s", worker.Name, resp.StatusCode, strings.TrimSpace(string(respBody)))
	}

	if out != nil && len(respBody) > 0 {
		if err := json.Unmarshal(respBody, out); err != nil {
			return fmt.Errorf("decode worker response: %w", err)
		}
	}
	return nil
}

// CheckHealth verifies the Migration Worker is reachable and authenticated.
func (c *WorkerClient) CheckHealth(ctx context.Context, worker *models.MigrationWorker, secret string) error {
	return c.doSignedRequest(ctx, worker, secret, http.MethodGet, "/health", nil, nil)
}

// StartPullJob dispatches a Pull transfer job (source -> worker SAN disk).
func (c *WorkerClient) StartPullJob(ctx context.Context, worker *models.MigrationWorker, secret string, req WorkerPullJobRequest) (*WorkerJobResponse, error) {
	var resp WorkerJobResponse
	if err := c.doSignedRequest(ctx, worker, secret, http.MethodPost, "/jobs/pull", req, &resp); err != nil {
		return nil, err
	}
	return &resp, nil
}

// StartPushJob dispatches a Push transfer job (worker SAN disk -> target upload URL).
func (c *WorkerClient) StartPushJob(ctx context.Context, worker *models.MigrationWorker, secret string, req WorkerPushJobRequest) (*WorkerJobResponse, error) {
	var resp WorkerJobResponse
	if err := c.doSignedRequest(ctx, worker, secret, http.MethodPost, "/jobs/push", req, &resp); err != nil {
		return nil, err
	}
	return &resp, nil
}

// StartDeltaJob dispatches a Warm Final Delta Sync job.
func (c *WorkerClient) StartDeltaJob(ctx context.Context, worker *models.MigrationWorker, secret string, req WorkerDeltaJobRequest) (*WorkerJobResponse, error) {
	if req.ChunkSizeBytes <= 0 {
		req.ChunkSizeBytes = DefaultChunkSize
	}
	if req.HashAlgo == "" {
		req.HashAlgo = HashAlgoSHA256
	}
	var resp WorkerJobResponse
	if err := c.doSignedRequest(ctx, worker, secret, http.MethodPost, "/jobs/delta", req, &resp); err != nil {
		return nil, err
	}
	return &resp, nil
}

// CancelJob instructs a Migration Worker to immediately abort an in-flight job.
func (c *WorkerClient) CancelJob(ctx context.Context, worker *models.MigrationWorker, secret string, jobID string) error {
	path := fmt.Sprintf("/jobs/%s/cancel", jobID)
	return c.doSignedRequest(ctx, worker, secret, http.MethodPost, path, nil, nil)
}
