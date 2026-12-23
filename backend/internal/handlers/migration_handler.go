package handlers

import (
	"encoding/json"
	"errors"
	"io"
	"log"
	"net/http"
	"strconv"
	"strings"
	"time"

	"iaas-dashboard/internal/database"
	"iaas-dashboard/internal/middleware"
	"iaas-dashboard/internal/migration"
	"iaas-dashboard/internal/models"
	"iaas-dashboard/internal/services"

	"github.com/gin-gonic/gin"
	"github.com/google/uuid"
	"github.com/gorilla/websocket"
)

type MigrationHandler struct {
	migrationService *services.MigrationService
	redis            *database.RedisClient
	jwtSecret        string
}

func NewMigrationHandler(migrationService *services.MigrationService, redis *database.RedisClient, jwtSecret string) *MigrationHandler {
	return &MigrationHandler{
		migrationService: migrationService,
		redis:            redis,
		jwtSecret:        jwtSecret,
	}
}

// Preflight handles POST /api/v1/migrations/preflight
func (h *MigrationHandler) Preflight(c *gin.Context) {
	var req models.MigrationPreflightRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "Invalid preflight request: " + err.Error()})
		return
	}

	resp, err := h.migrationService.Preflight(c.Request.Context(), req)
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
		return
	}

	c.JSON(http.StatusOK, resp)
}

// CreateMigration handles POST /api/v1/migrations
func (h *MigrationHandler) CreateMigration(c *gin.Context) {
	var req models.CreateMigrationRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "Invalid migration request: " + err.Error()})
		return
	}

	userID := middleware.GetUserID(c)
	mig, err := h.migrationService.CreateMigration(c.Request.Context(), userID, req)
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
		return
	}

	c.JSON(http.StatusCreated, mig)
}

// ListMigrations handles GET /api/v1/migrations
func (h *MigrationHandler) ListMigrations(c *gin.Context) {
	limit, _ := strconv.Atoi(c.DefaultQuery("limit", "50"))
	offset, _ := strconv.Atoi(c.DefaultQuery("offset", "0"))

	stateFilter := c.Query("state")
	if stateFilter == "" {
		stateFilter = c.Query("status")
	}

	filter := services.MigrationListFilter{
		State:     stateFilter,
		ClusterID: c.Query("cluster_id"),
		TenantID:  c.Query("tenant_id"),
		VMID:      c.Query("vm_id"),
		Mode:      c.Query("mode"),
		Limit:     limit,
		Offset:    offset,
	}

	migrations, total, err := h.migrationService.ListMigrations(c.Request.Context(), filter)
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "Failed to list migrations: " + err.Error()})
		return
	}

	c.JSON(http.StatusOK, gin.H{
		"migrations": migrations,
		"total":      total,
	})
}

// GetMigrationDetail handles GET /api/v1/migrations/:id
func (h *MigrationHandler) GetMigrationDetail(c *gin.Context) {
	id, err := uuid.Parse(c.Param("id"))
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "Invalid migration UUID format"})
		return
	}

	mig, disks, logs, err := h.migrationService.GetMigrationDetail(c.Request.Context(), id)
	if err != nil {
		c.JSON(http.StatusNotFound, gin.H{"error": err.Error()})
		return
	}

	c.JSON(http.StatusOK, gin.H{
		"migration": mig,
		"disks":     disks,
		"logs":      logs,
	})
}

// TriggerCutover handles POST /api/v1/migrations/:id/cutover
func (h *MigrationHandler) TriggerCutover(c *gin.Context) {
	id, err := uuid.Parse(c.Param("id"))
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "Invalid migration UUID format"})
		return
	}

	userID := middleware.GetUserID(c)
	mig, err := h.migrationService.TriggerCutover(c.Request.Context(), id, userID)
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
		return
	}

	c.JSON(http.StatusOK, gin.H{
		"message":   "Final cutover triggered",
		"migration": mig,
	})
}

// CancelMigration handles POST /api/v1/migrations/:id/cancel
func (h *MigrationHandler) CancelMigration(c *gin.Context) {
	id, err := uuid.Parse(c.Param("id"))
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "Invalid migration UUID format"})
		return
	}

	userID := middleware.GetUserID(c)
	mig, err := h.migrationService.CancelMigration(c.Request.Context(), id, userID)
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
		return
	}

	c.JSON(http.StatusOK, gin.H{
		"message":   "Migration cancellation and rollback initiated",
		"migration": mig,
	})
}

// CleanupSourceVM handles POST /api/v1/migrations/:id/cleanup-source
func (h *MigrationHandler) CleanupSourceVM(c *gin.Context) {
	id, err := uuid.Parse(c.Param("id"))
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "Invalid migration UUID format"})
		return
	}

	userID := middleware.GetUserID(c)
	mig, err := h.migrationService.CleanupSourceVM(c.Request.Context(), id, userID)
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
		return
	}

	c.JSON(http.StatusOK, gin.H{
		"message":   "Archived source VM permanently cleaned up",
		"migration": mig,
	})
}

// ListWorkers handles GET /api/v1/migration-workers
func (h *MigrationHandler) ListWorkers(c *gin.Context) {
	clusterID := c.Query("cluster_id")
	workers, err := h.migrationService.ListWorkers(c.Request.Context(), clusterID)
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "Failed to list migration workers: " + err.Error()})
		return
	}

	c.JSON(http.StatusOK, gin.H{
		"workers": workers,
	})
}

// RegisterWorker handles POST /api/v1/migration-workers
func (h *MigrationHandler) RegisterWorker(c *gin.Context) {
	var req models.RegisterWorkerRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "Invalid worker registration request: " + err.Error()})
		return
	}

	tenantID := middleware.GetTenantID(c)
	userID := middleware.GetUserID(c)
	worker, authToken, err := h.migrationService.RegisterWorker(c.Request.Context(), tenantID, userID, req)
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
		return
	}

	c.JSON(http.StatusCreated, gin.H{
		"worker":     worker,
		"auth_token": authToken,
	})
}

// DeleteWorker handles DELETE /api/v1/migration-workers/:id
func (h *MigrationHandler) DeleteWorker(c *gin.Context) {
	id, err := uuid.Parse(c.Param("id"))
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "Invalid worker UUID format"})
		return
	}

	tenantID := middleware.GetTenantID(c)
	userID := middleware.GetUserID(c)
	if err := h.migrationService.DeleteWorker(c.Request.Context(), id, tenantID, userID); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
		return
	}

	c.JSON(http.StatusOK, gin.H{"message": "Migration worker successfully removed"})
}

// WorkerHeartbeat handles POST /api/v1/migration-workers/:id/heartbeat (HMAC/Token validated inside handler)
func (h *MigrationHandler) WorkerHeartbeat(c *gin.Context) {
	id, err := uuid.Parse(c.Param("id"))
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "Invalid worker UUID format"})
		return
	}

	rawBody, _ := io.ReadAll(io.LimitReader(c.Request.Body, 1<<20))
	var req models.WorkerHeartbeatRequest
	if len(rawBody) > 0 {
		_ = json.Unmarshal(rawBody, &req)
	}

	token := strings.TrimSpace(c.GetHeader(migration.HeaderWorkerToken))
	if token == "" {
		token = strings.TrimSpace(c.GetHeader(migration.HeaderWorkerSignature))
	}
	if token == "" {
		authHeader := c.GetHeader("Authorization")
		if strings.HasPrefix(authHeader, "Bearer ") {
			token = strings.TrimSpace(strings.TrimPrefix(authHeader, "Bearer "))
		}
	}
	timestamp := strings.TrimSpace(c.GetHeader(migration.HeaderWorkerTimestamp))

	worker, err := h.migrationService.RecordWorkerHeartbeat(
		c.Request.Context(),
		id,
		token,
		timestamp,
		c.Request.Method,
		c.Request.URL.Path,
		rawBody,
		req,
	)
	if err != nil {
		if errors.Is(err, services.ErrUnauthorizedWorker) {
			c.JSON(http.StatusUnauthorized, gin.H{"error": "Unauthorized: invalid worker token or HMAC signature"})
			return
		}
		c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
		return
	}

	c.JSON(http.StatusOK, gin.H{"worker": worker})
}

// HandleMigrationWebSocket handles GET /api/v1/migrations/:id/ws
// Validates JWT via Authorization Bearer header OR ?token= query param and streams live Redis Pub/Sub progress.
func (h *MigrationHandler) HandleMigrationWebSocket(c *gin.Context) {
	if !checkWebSocketOrigin(c.Request) {
		c.JSON(http.StatusForbidden, gin.H{"error": "Origin not allowed"})
		return
	}

	migrationID, err := uuid.Parse(c.Param("id"))
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "Invalid migration UUID format"})
		return
	}

	// Authenticate via ?token= query parameter or Authorization: Bearer header
	tokenParam := strings.TrimSpace(c.Query("token"))
	if tokenParam == "" {
		authHeader := c.GetHeader("Authorization")
		if strings.HasPrefix(authHeader, "Bearer ") {
			tokenParam = strings.TrimSpace(strings.TrimPrefix(authHeader, "Bearer "))
		}
	}
	if tokenParam == "" || h.jwtSecret == "" {
		c.JSON(http.StatusUnauthorized, gin.H{"error": "Unauthorized: JWT token is required"})
		return
	}

	claims, err := middleware.ValidateTokenString(tokenParam, h.jwtSecret)
	if err != nil || claims == nil {
		c.JSON(http.StatusUnauthorized, gin.H{"error": "Unauthorized: invalid or expired JWT token"})
		return
	}
	if h.redis != nil && h.redis.IsUserRevoked(c.Request.Context(), claims.UserID.String()) {
		c.JSON(http.StatusUnauthorized, gin.H{"error": "Unauthorized: user session has been revoked"})
		return
	}
	if claims.Role != models.RoleAdmin {
		c.JSON(http.StatusForbidden, gin.H{"error": "Access denied: migration monitoring requires ADMIN role"})
		return
	}

	mig, disks, logs, err := h.migrationService.GetMigrationDetail(c.Request.Context(), migrationID)
	if err != nil || mig == nil {
		c.JSON(http.StatusNotFound, gin.H{"error": "Migration job not found"})
		return
	}

	ws, err := upgrader.Upgrade(c.Writer, c.Request, nil)
	if err != nil {
		log.Printf("[Migration WS] Failed to upgrade WebSocket for migration %s: %v", migrationID, err)
		return
	}
	defer ws.Close()

	// Send immediate snapshot event so UI renders current state without waiting for next tick
	var latestLog *models.VMMigrationLog
	if len(logs) > 0 {
		l := logs[len(logs)-1]
		latestLog = &l
	}
	initialEvt := models.MigrationProgressEvent{
		MigrationID:       mig.ID,
		State:             mig.State,
		Phase:             string(mig.State),
		ProgressPct:       mig.ProgressPct,
		BytesTotal:        mig.BytesTotal,
		BytesTransferred:  mig.BytesTransferred,
		TransferSpeedMbps: mig.TransferSpeedMbps,
		ETASeconds:        mig.ETASeconds,
		Message:           fmtInitialMessage(mig, latestLog),
		ErrorMessage:      mig.ErrorMessage,
		Disks:             disks,
		LatestLog:         latestLog,
		Timestamp:         time.Now(),
	}
	if rawInit, mErr := json.Marshal(initialEvt); mErr == nil {
		_ = ws.WriteMessage(websocket.TextMessage, rawInit)
	}

	// If already terminal, close cleanly after sending snapshot
	if mig.State.IsTerminal() {
		return
	}

	// Monitor client disconnect via reader goroutine
	clientClosed := make(chan struct{})
	go func() {
		defer close(clientClosed)
		for {
			if _, _, rErr := ws.ReadMessage(); rErr != nil {
				return
			}
		}
	}()

	// Subscribe to Redis Pub/Sub channel migration:progress:<id>
	if h.redis == nil || h.redis.Client == nil {
		// Fallback polling loop when Redis is unavailable
		ticker := time.NewTicker(1 * time.Second)
		defer ticker.Stop()
		for {
			select {
			case <-clientClosed:
				return
			case <-c.Request.Context().Done():
				return
			case <-ticker.C:
				cur, curDisks, curLogs, qErr := h.migrationService.GetMigrationDetail(c.Request.Context(), migrationID)
				if qErr != nil || cur == nil {
					return
				}
				var last *models.VMMigrationLog
				if len(curLogs) > 0 {
					l := curLogs[len(curLogs)-1]
					last = &l
				}
				evt := models.MigrationProgressEvent{
					MigrationID:       cur.ID,
					State:             cur.State,
					Phase:             string(cur.State),
					ProgressPct:       cur.ProgressPct,
					BytesTotal:        cur.BytesTotal,
					BytesTransferred:  cur.BytesTransferred,
					TransferSpeedMbps: cur.TransferSpeedMbps,
					ETASeconds:        cur.ETASeconds,
					Message:           fmtInitialMessage(cur, last),
					ErrorMessage:      cur.ErrorMessage,
					Disks:             curDisks,
					LatestLog:         last,
					Timestamp:         time.Now(),
				}
				if raw, mErr := json.Marshal(evt); mErr == nil {
					if wErr := ws.WriteMessage(websocket.TextMessage, raw); wErr != nil {
						return
					}
				}
				if cur.State.IsTerminal() {
					return
				}
			}
		}
	}

	channel := migration.ProgressChannel(migrationID)
	pubsub := h.redis.Client.Subscribe(c.Request.Context(), channel)
	defer pubsub.Close()

	msgCh := pubsub.Channel()
	pingTicker := time.NewTicker(25 * time.Second)
	defer pingTicker.Stop()

	for {
		select {
		case <-clientClosed:
			return
		case <-c.Request.Context().Done():
			return
		case <-pingTicker.C:
			if err := ws.WriteMessage(websocket.PingMessage, nil); err != nil {
				return
			}
		case msg, ok := <-msgCh:
			if !ok {
				return
			}
			if err := ws.WriteMessage(websocket.TextMessage, []byte(msg.Payload)); err != nil {
				return
			}
			var parsed models.MigrationProgressEvent
			if json.Unmarshal([]byte(msg.Payload), &parsed) == nil && parsed.State.IsTerminal() {
				return
			}
		}
	}
}

func fmtInitialMessage(mig *models.VMMigration, latest *models.VMMigrationLog) string {
	if latest != nil && latest.Message != "" {
		return latest.Message
	}
	return "Connected to migration stream (" + string(mig.State) + ")"
}
