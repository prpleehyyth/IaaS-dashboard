package main

import (
	"context"
	"log"
	"net"
	"net/http"
	"net/url"
	"strings"
	"time"

	"iaas-dashboard/internal/config"
	"iaas-dashboard/internal/database"
	"iaas-dashboard/internal/drivers"
	"iaas-dashboard/internal/handlers"
	"iaas-dashboard/internal/middleware"
	"iaas-dashboard/internal/models"
	"iaas-dashboard/internal/services"

	"github.com/gin-contrib/cors"
	"github.com/gin-gonic/gin"
)

func main() {
	log.Println("Starting Multi-Tenant Private Cloud IaaS Backend...")

	// 1. Load Configuration
	cfg := config.Load()

	// 2. Database & Cache Connections
	db, err := database.ConnectPostgres(cfg.PostgresURL)
	if err != nil {
		log.Fatalf("Fatal: Unable to connect to PostgreSQL: %v", err)
	}
	defer db.Close()

	if err := database.EnsureMigrationSchema(db); err != nil {
		log.Printf("Warning: EnsureMigrationSchema returned an error: %v", err)
	}

	redisClient, err := database.ConnectRedis(cfg.RedisAddr, cfg.RedisPassword)
	if err != nil {
		log.Fatalf("Fatal: Unable to connect to Redis: %v", err)
	}

	// 3. Driver & Service Factories
	driverFactory := drivers.NewDriverFactory(cfg)

	authService := services.NewAuthService(db, cfg.JWTSecret)
	clusterService := services.NewClusterService(db, redisClient, driverFactory)
	vmService := services.NewVMService(db, redisClient, driverFactory)
	consoleService := services.NewConsoleService(db, redisClient, driverFactory, vmService)
	meteringService := services.NewMeteringService(db)
	userService := services.NewUserService(db, redisClient)
	migrationService := services.NewMigrationService(db, redisClient, driverFactory, cfg)

	// 4. Handlers
	authHandler := handlers.NewAuthHandler(authService)
	clusterHandler := handlers.NewClusterHandler(clusterService)
	vmHandler := handlers.NewVMHandler(vmService)
	consoleHandler := handlers.NewConsoleHandler(consoleService, vmService, redisClient, cfg.JWTSecret)
	tenantHandler := handlers.NewTenantHandler(db)
	meteringHandler := handlers.NewMeteringHandler(meteringService)
	userHandler := handlers.NewUserHandler(userService)
	migrationHandler := handlers.NewMigrationHandler(migrationService, redisClient, cfg.JWTSecret)

	// Rate limiter for authentication (max 10 login attempts per minute per IP)
	loginLimiter := middleware.NewLoginRateLimiter(10, 1*time.Minute)

	// 5. Background Workers (Metering, Real-Time Hypervisor Status Sync, Auto-Backup Scheduler & Migration Crash Recovery)
	go startMeteringWorker(db)
	go startLiveVMStatusSyncWorker(vmService)
	go startAutoBackupWorker(vmService)
	go migrationService.Orchestrator().RecoverInProgressMigrations(context.Background())

	// 6. Router Setup
	r := gin.Default()
	_ = r.SetTrustedProxies([]string{"127.0.0.1", "::1", "10.0.0.0/8", "172.16.0.0/12", "192.168.0.0/16"})

	// CORS configuration (Restricted origin validation with credentials support)
	r.Use(cors.New(cors.Config{
		AllowOriginFunc: func(origin string) bool {
			return isAllowedCORSOrigin(origin, cfg.CORSAllowedOrigins)
		},
		AllowMethods:     []string{"GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"},
		AllowHeaders:     []string{"Origin", "Content-Type", "Accept", "Authorization", "X-Requested-With"},
		ExposeHeaders:    []string{"Content-Length"},
		AllowCredentials: true,
		MaxAge:           12 * time.Hour,
	}))

	// Public Routes
	r.GET("/api/v1/health", func(c *gin.Context) {
		c.JSON(http.StatusOK, gin.H{
			"status":  "healthy",
			"mode":    cfg.HypervisorMode,
			"service": "Private Cloud Multi-Tenant Hybrid Cloud Controller",
			"time":    time.Now().Format(time.RFC3339),
		})
	})

	r.POST("/api/v1/auth/login", loginLimiter.Middleware(), authHandler.Login)
	r.GET("/api/v1/vms/:id/console/ws", consoleHandler.HandleConsoleWebSocket)
	r.GET("/api/v1/vms/:id/console/vnc", consoleHandler.HandleVNCWebSocket)
	r.GET("/api/v1/migrations/:id/ws", migrationHandler.HandleMigrationWebSocket)
	r.POST("/api/v1/migration-workers/:id/heartbeat", migrationHandler.WorkerHeartbeat)

	// Authenticated Routes
	api := r.Group("/api/v1")
	api.Use(middleware.AuthMiddleware(cfg.JWTSecret, redisClient))
	{
		api.GET("/auth/me", authHandler.GetCurrentUser)

		// Dashboard & Clusters (Admin & Operator)
		api.GET("/dashboard/summary", clusterHandler.GetDashboardSummary)
		api.GET("/clusters", clusterHandler.GetAllClusters)
		api.GET("/clusters/:id", clusterHandler.GetCluster)
		api.GET("/clusters/:id/isos", clusterHandler.GetClusterISOs)

		// Virtual Machines & Backup/Restore (Admin & Operator)
		api.GET("/vms", vmHandler.ListVMs)
		api.GET("/vms/telemetry", vmHandler.GetFleetTelemetry)
		api.GET("/backups", vmHandler.ListAllBackups)
		api.POST("/backups/sync", vmHandler.SyncEnvironmentBackups)
		api.GET("/backups/storages", vmHandler.GetBackupStorages)
		api.GET("/vms/:id", vmHandler.GetVM)
		api.GET("/vms/:id/telemetry", vmHandler.GetVMTelemetry)
		api.POST("/vms/:id/action", vmHandler.ExecutePowerAction)                 // Start, Stop, Restart
		api.GET("/vms/:id/backups", vmHandler.ListVMBackups)                      // List VM Backups (PBS / NetApp / Veeam)
		api.POST("/vms/:id/backup", vmHandler.ExecuteBackup)                      // Admin-Only: Configure Backup Policy / Storage & Trigger
		api.POST("/vms/:id/backups/:backupId/restore", vmHandler.RestoreVMBackup) // Admin & Operator: Restore VM from Warm/Cold Backup
		api.DELETE("/vms/:id/backups/:backupId", vmHandler.DeleteVMBackup)        // Admin-Only: Delete Backup Snapshot
		api.POST("/vms/:id/rebuild", vmHandler.RebuildVM)                           // OS Reinstallation (Rebuild)
		api.POST("/vms/:id/console", consoleHandler.RequestConsoleSession)
		api.POST("/vms/:id/console/vnc-ticket", consoleHandler.RequestVNCProxyTicket)
		api.GET("/audit-logs", vmHandler.GetAuditLogs)

		// Admin-Only Routes
		adminOnly := api.Group("")
		adminOnly.Use(middleware.RequireRole(models.RoleAdmin))
		{
			// Telemetry, Metering & Billing (Admin Only)
			adminOnly.GET("/metering/summary", meteringHandler.GetMeteringSummary)
			adminOnly.GET("/billing/report", meteringHandler.GetBillingReport)
			adminOnly.GET("/billing/rates", meteringHandler.GetBillingRates)
			adminOnly.PUT("/billing/rates", meteringHandler.UpdateBillingRates)

			// Cluster & Node Fleet Management (Admin Only)
			adminOnly.POST("/clusters", clusterHandler.CreateCluster)
			adminOnly.POST("/clusters/test-connection", clusterHandler.TestConnection)
			adminOnly.POST("/clusters/:id/sync", clusterHandler.SyncCluster)
			adminOnly.DELETE("/clusters/:id", clusterHandler.DeleteCluster)
			adminOnly.POST("/clusters/:id/nodes", clusterHandler.AddNode)
			adminOnly.DELETE("/clusters/:id/nodes/:nodeId", clusterHandler.DeleteNode)

			// VM Lifecycle Management (Admin Only)
			adminOnly.POST("/vms", vmHandler.CreateVM)
			adminOnly.PUT("/vms/:id", vmHandler.UpdateVM)
			adminOnly.DELETE("/vms/:id", vmHandler.DeleteVM)

			// Tenant & Quota Management (Admin Only)
			adminOnly.GET("/tenants", tenantHandler.ListTenants)
			adminOnly.PUT("/tenants/:id/quota", tenantHandler.UpdateQuota)

			// User Management & VM Access Assignment (Admin Only)
			adminOnly.GET("/users", userHandler.ListUsers)
			adminOnly.POST("/users", userHandler.CreateUser)
			adminOnly.PUT("/users/:id/vms", userHandler.AssignVMs)
			adminOnly.GET("/users/:id/vms", userHandler.GetUserVMs)
			adminOnly.DELETE("/users/:id", userHandler.DeleteUser)

			// Cross-Hypervisor VM Migration Engine (Admin Only)
			adminOnly.POST("/migrations/preflight", migrationHandler.Preflight)
			adminOnly.POST("/migrations", migrationHandler.CreateMigration)
			adminOnly.GET("/migrations", migrationHandler.ListMigrations)
			adminOnly.GET("/migrations/:id", migrationHandler.GetMigrationDetail)
			adminOnly.POST("/migrations/:id/cutover", migrationHandler.TriggerCutover)
			adminOnly.POST("/migrations/:id/cancel", migrationHandler.CancelMigration)
			adminOnly.POST("/migrations/:id/cleanup-source", migrationHandler.CleanupSourceVM)
			adminOnly.GET("/migration-workers", migrationHandler.ListWorkers)
			adminOnly.POST("/migration-workers", migrationHandler.RegisterWorker)
			adminOnly.DELETE("/migration-workers/:id", migrationHandler.DeleteWorker)

			// System Reset (Admin Only)
			adminOnly.POST("/system/reset-virgin", clusterHandler.ResetVirgin)
		}
	}

	log.Printf("IaaS Cloud API listening on :%s", cfg.Port)
	if err := r.Run(":" + cfg.Port); err != nil {
		log.Fatalf("Server error: %v", err)
	}
}

func isAllowedCORSOrigin(origin string, allowedOrigins []string) bool {
	origin = strings.TrimSpace(origin)
	if origin == "" {
		return false
	}
	for _, allowed := range allowedOrigins {
		if strings.EqualFold(origin, allowed) {
			return true
		}
	}
	parsed, err := url.Parse(origin)
	if err != nil || (parsed.Scheme != "http" && parsed.Scheme != "https") {
		return false
	}
	host := strings.ToLower(parsed.Hostname())
	if host == "localhost" || host == "127.0.0.1" || host == "::1" || host == "pal.co.id" || strings.HasSuffix(host, ".pal.co.id") {
		return true
	}
	if ip := net.ParseIP(host); ip != nil && ip.IsPrivate() {
		return true
	}
	return false
}

func startMeteringWorker(db database.DBOrTx) {
	ticker := time.NewTicker(45 * time.Second)
	defer ticker.Stop()

	for range ticker.C {
		ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
		_, err := db.ExecContext(ctx, `
            INSERT INTO resource_metering_samples (tenant_id, vm_id, cpu_cores, ram_mb, disk_gb, status)
            SELECT tenant_id, id, cpu_cores, ram_mb, disk_gb, status 
            FROM virtual_machines 
            WHERE status = 'RUNNING'
        `)
		if err != nil {
			log.Printf("Metering worker note: %v", err)
		}
		cancel()
	}
}

func startLiveVMStatusSyncWorker(vmService *services.VMService) {
	time.Sleep(1 * time.Second)
	initCtx, initCancel := context.WithTimeout(context.Background(), 6*time.Second)
	vmService.SyncLiveVMStatuses(initCtx, true)
	initCancel()

	ticker := time.NewTicker(10 * time.Second)
	defer ticker.Stop()

	for range ticker.C {
		ctx, cancel := context.WithTimeout(context.Background(), 6*time.Second)
		vmService.SyncLiveVMStatuses(ctx, true)
		cancel()
	}
}

func startAutoBackupWorker(vmService *services.VMService) {
	// Run initial auto-backup check shortly after startup so any VM with Warm/Cold storage
	// is backed up automatically without requiring manual snapshot actions.
	time.Sleep(2 * time.Second)
	initCtx, initCancel := context.WithTimeout(context.Background(), 30*time.Second)
	vmService.RunAutoBackupCycle(initCtx)
	initCancel()

	ticker := time.NewTicker(30 * time.Second)
	defer ticker.Stop()

	for range ticker.C {
		ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
		vmService.RunAutoBackupCycle(ctx)
		cancel()
	}
}
