package app

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"os"
	"strings"
	"time"

	"github.com/Andrewy-gh/fittrack/server/internal/account"
	"github.com/Andrewy-gh/fittrack/server/internal/aichat"
	"github.com/Andrewy-gh/fittrack/server/internal/assistant"
	"github.com/Andrewy-gh/fittrack/server/internal/auth"
	"github.com/Andrewy-gh/fittrack/server/internal/billing"
	"github.com/Andrewy-gh/fittrack/server/internal/config"
	db "github.com/Andrewy-gh/fittrack/server/internal/database"
	"github.com/Andrewy-gh/fittrack/server/internal/e2eauth"
	"github.com/Andrewy-gh/fittrack/server/internal/exercise"
	"github.com/Andrewy-gh/fittrack/server/internal/featureaccess"
	"github.com/Andrewy-gh/fittrack/server/internal/health"
	"github.com/Andrewy-gh/fittrack/server/internal/middleware"
	"github.com/Andrewy-gh/fittrack/server/internal/trainingprofile"
	"github.com/Andrewy-gh/fittrack/server/internal/user"
	"github.com/Andrewy-gh/fittrack/server/internal/workout"
	"github.com/Andrewy-gh/fittrack/server/internal/workouttimer"
	"github.com/go-playground/validator/v10"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/jackc/pgx/v5/pgxpool"
)

// App owns the API's constructed dependencies and process lifecycle.
type App struct {
	timers        *workouttimer.Service
	logger        *slog.Logger
	pool          *pgxpool.Pool
	apiServer     *http.Server
	metricsServer *http.Server
	aiChat        *aichat.Service
}

type api struct {
	logger         *slog.Logger
	queries        *db.Queries
	pool           *pgxpool.Pool
	cfg            *config.Config
	inngestHandler http.Handler
	trustFlyProxy  bool
}

// New configures process-wide logging and constructs the complete API application
// without starting its servers.
func New(ctx context.Context, cfg *config.Config) (*App, error) {
	logger := newLogger(cfg.LogLevel)
	// AI runtime, trace and SDK logs share the application's level and JSON handler.
	slog.SetDefault(logger)
	logger.Info("starting application",
		"environment", cfg.Environment,
		"port", cfg.Port,
		"metrics_port", cfg.MetricsPort,
		"log_level", cfg.LogLevel,
		"db_max_conns", cfg.DBMaxConns,
		"rls_enforcement_required", cfg.Environment == "production" || cfg.RLSEnforcementRequired,
		"rate_limit_rpm", cfg.RateLimitRPM,
	)

	pool, err := openDatabase(ctx, cfg, logger)
	if err != nil {
		return nil, err
	}

	timers, err := workouttimer.New(pool, logger, cfg.AppBaseURL, cfg.WebPushPrivateKey)
	if err != nil {
		pool.Close()
		return nil, err
	}
	apiHandler, metricsHandler, aiChatService, err := buildHandlers(ctx, cfg, logger, pool, timers)
	if err != nil {
		pool.Close()
		return nil, err
	}

	return &App{
		timers:        timers,
		logger:        logger,
		pool:          pool,
		apiServer:     newHTTPServer(cfg, cfg.Port, apiHandler, logger),
		metricsServer: newMetricsServer(cfg, metricsHandler, logger),
		aiChat:        aiChatService,
	}, nil
}

func newLogger(level string) *slog.Logger {
	var logLevel slog.Level
	switch level {
	case "debug":
		logLevel = slog.LevelDebug
	case "warn":
		logLevel = slog.LevelWarn
	case "error":
		logLevel = slog.LevelError
	default:
		logLevel = slog.LevelInfo
	}

	return slog.New(slog.NewJSONHandler(os.Stdout, &slog.HandlerOptions{Level: logLevel}))
}

func openDatabase(ctx context.Context, cfg *config.Config, logger *slog.Logger) (*pgxpool.Pool, error) {
	logger.Info("connecting to database")
	// Enforce production safety even when callers construct Config without Load.
	enforcementRequired := cfg.Environment == "production" || cfg.RLSEnforcementRequired
	poolConfig, err := pgxpool.ParseConfig(cfg.DatabaseURL)
	if err != nil {
		return nil, fmt.Errorf("parse database config: %w", err)
	}
	if err := validateRLSCompatibleDatabaseConfig(poolConfig.ConnConfig, enforcementRequired); err != nil {
		return nil, err
	}

	maxIdle, err := time.ParseDuration(cfg.DBMaxConnIdle)
	if err != nil {
		return nil, fmt.Errorf("parse DB_MAX_CONN_IDLE: %w", err)
	}
	maxLifetime, err := time.ParseDuration(cfg.DBMaxConnLife)
	if err != nil {
		return nil, fmt.Errorf("parse DB_MAX_CONN_LIFE: %w", err)
	}
	healthCheck, err := time.ParseDuration(cfg.DBHealthCheck)
	if err != nil {
		return nil, fmt.Errorf("parse DB_HEALTHCHECK: %w", err)
	}

	poolConfig.ConnConfig.DefaultQueryExecMode = pgx.QueryExecModeSimpleProtocol
	poolConfig.ConnConfig.Tracer = middleware.NewDBQueryTracer(
		logger,
		time.Duration(cfg.DBSlowQueryThresholdMS)*time.Millisecond,
	)
	poolConfig.PrepareConn = func(ctx context.Context, conn *pgx.Conn) (bool, error) {
		userID, _ := user.Current(ctx)
		if _, err := conn.Exec(ctx, "SELECT set_config('app.current_user_id', $1, false)", userID); err != nil {
			// Returning true would release a closed connection, or one holding a
			// stale user context, back to the idle pool. false destroys it.
			return false, fmt.Errorf("set RLS user context: %w", err)
		}
		return true, nil
	}
	poolConfig.MaxConns = cfg.DBMaxConns
	poolConfig.MinConns = cfg.DBMinConns
	poolConfig.MaxConnIdleTime = maxIdle
	poolConfig.MaxConnLifetime = maxLifetime
	poolConfig.HealthCheckPeriod = healthCheck

	pool, err := pgxpool.NewWithConfig(ctx, poolConfig)
	if err != nil {
		return nil, fmt.Errorf("connect to database: %w", err)
	}
	if err := pool.Ping(ctx); err != nil {
		pool.Close()
		return nil, fmt.Errorf("ping database: %w", err)
	}
	if enforcementRequired {
		if err := validateProductionDatabaseRole(ctx, pool); err != nil {
			pool.Close()
			return nil, err
		}
	}

	logger.Info("database connection successful")
	return pool, nil
}

func validateRLSCompatibleDatabaseConfig(connConfig *pgx.ConnConfig, enforcementRequired bool) error {
	if !enforcementRequired {
		return nil
	}
	// pgx resolves query-string overrides and multi-host fallback endpoints.
	// Check every endpoint it may dial, not just the original URL authority.
	isSessionPooler := func(host string, port uint16) bool {
		network, _ := pgconn.NetworkAddress(host, port)
		return network == "tcp" && strings.HasSuffix(strings.ToLower(host), ".pooler.supabase.com") && port == 5432
	}
	if !isSessionPooler(connConfig.Host, connConfig.Port) {
		return errors.New("database RLS enforcement requires Supabase's session pooler hostname on port 5432")
	}
	for _, fallback := range connConfig.Fallbacks {
		if !isSessionPooler(fallback.Host, fallback.Port) {
			return errors.New("database RLS enforcement requires every fallback to use Supabase's session pooler hostname on port 5432")
		}
	}
	return nil
}

func validateProductionDatabaseRole(ctx context.Context, pool *pgxpool.Pool) error {
	var role string
	var superuser, bypassRLS, ownsRLSTable, canAssumeBypassRole bool
	err := pool.QueryRow(ctx, `
		SELECT
			current_user,
			r.rolsuper,
			r.rolbypassrls,
			EXISTS (
				SELECT 1
				FROM pg_class c
				WHERE c.relowner = r.oid
				  AND c.relrowsecurity
			),
			EXISTS (
				SELECT 1
				FROM pg_roles inherited
				WHERE inherited.oid <> r.oid
				  AND pg_has_role(r.oid, inherited.oid, 'MEMBER')
				  AND (
					inherited.rolsuper
					OR inherited.rolbypassrls
					OR EXISTS (
						SELECT 1
						FROM pg_class owned
						WHERE owned.relowner = inherited.oid
						  AND owned.relrowsecurity
					)
				  )
			)
		FROM pg_roles r
		WHERE r.rolname = current_user
	`).Scan(&role, &superuser, &bypassRLS, &ownsRLSTable, &canAssumeBypassRole)
	if err != nil {
		return fmt.Errorf("inspect production database role: %w", err)
	}
	if superuser || bypassRLS || ownsRLSTable || canAssumeBypassRole {
		return fmt.Errorf("production database role %q can bypass row-level security (superuser=%t, bypassrls=%t, owns_rls_table=%t, can_assume_bypass_role=%t)", role, superuser, bypassRLS, ownsRLSTable, canAssumeBypassRole)
	}
	return nil
}

func buildHandlers(ctx context.Context, cfg *config.Config, logger *slog.Logger, pool *pgxpool.Pool, timers *workouttimer.Service) (http.Handler, http.Handler, *aichat.Service, error) {
	queries := db.New(pool)
	validate := validator.New()

	exerciseRepo := exercise.NewRepository(logger, queries)
	featureAccessRepo := featureaccess.NewRepository(queries)
	accountRepo := account.NewRepository(logger, queries)
	billingRepo := billing.NewRepository(logger, queries, pool)
	trainingProfileRepo := trainingprofile.NewRepository(queries)
	workoutRepo := workout.NewRepository(logger, queries, pool, exerciseRepo)
	userRepo := user.NewRepository(logger, queries)
	workoutTxSaver := workout.NewTxSaver(logger, exerciseRepo)

	workoutService := workout.NewService(logger, workoutRepo)
	exerciseService := exercise.NewService(exerciseRepo)
	featureAccessService := featureaccess.NewService(logger, featureAccessRepo)
	billingService := billing.NewService(
		logger,
		billingRepo,
		cfg.StripeSecretKey,
		cfg.StripeWebhookSecret,
		cfg.StripePremiumPriceID,
		cfg.AppBaseURL,
		cfg.AIChatTrialPromptCap,
	)
	trainingProfileService := trainingprofile.NewService(trainingProfileRepo)
	accountService := account.NewService(logger, accountRepo, billingService)
	userService := user.NewService(logger, userRepo)
	aiChatRepo := aichat.NewRepository(logger, queries, pool, cfg.AIChatTrialPromptCap)
	aiChatRuntime := aichat.NewGenkitRuntime(ctx, aiChatRepo, cfg.AIChat)
	aiChatService := aichat.NewService(logger, featureAccessService, aiChatRuntime, aiChatRepo, workoutTxSaver)

	var inngestRecovery *aichat.InngestRecovery
	var err error
	switch {
	case cfg.AIChatRecoveryConfigured():
		inngestRecovery, err = aichat.NewInngestRecovery(logger, aiChatService)
		if err != nil {
			return nil, nil, nil, fmt.Errorf("initialize Inngest recovery: %w", err)
		}
		aiChatService.SetRecoveryDispatcher(inngestRecovery)
	case strings.TrimSpace(cfg.InngestEventKey) != "" || strings.TrimSpace(cfg.InngestSigningKey) != "":
		logger.Warn("ai chat recovery disabled because both INNGEST_EVENT_KEY and INNGEST_SIGNING_KEY are required")
	default:
		logger.Info("ai chat recovery disabled because Inngest is not configured")
	}

	workoutHandler := workout.NewHandler(logger, validate, workoutService)
	exerciseHandler := exercise.NewHandler(logger, validate, exerciseService)
	featureAccessHandler := featureaccess.NewHandler(logger, featureAccessService)
	accountHandler := account.NewHandler(logger, accountService)
	billingHandler := billing.NewHandler(logger, billingService)
	trainingProfileHandler := trainingprofile.NewHandler(logger, trainingProfileService)
	healthHandler := health.NewHandler(logger, pool)
	aiChatHandler := aichat.NewHandler(logger, aiChatService)

	var e2eAuthHandler *e2eauth.Handler
	if cfg.LocalE2EAuthConfigured() {
		e2eAuthHandler = e2eauth.NewHandler(logger, e2eauth.NewService(
			queries,
			pool,
			userService,
			cfg.LocalE2EAuthUserID,
			cfg.LocalE2EAuthEmail,
			cfg.LocalE2EAuthDisplayName,
		))
	}

	api := &api{
		logger:        logger,
		queries:       queries,
		pool:          pool,
		cfg:           cfg,
		trustFlyProxy: os.Getenv("FLY_APP_NAME") != "",
	}
	if inngestRecovery != nil {
		api.inngestHandler = inngestRecovery.Handler()
	}

	jwks, err := auth.NewJWKSCache(ctx, cfg.ProjectID, cfg.LocalE2EJWKSURL)
	if err != nil {
		return nil, nil, nil, fmt.Errorf("create JWKS cache: %w", err)
	}
	authenticator := auth.NewAuthenticator(logger, jwks, userService)
	if cfg.LocalE2EAuthConfigured() {
		authenticator.WithLocalE2EAuth(auth.LocalE2EAuthConfig{
			Enabled: true,
			UserID:  cfg.LocalE2EAuthUserID,
		})
	}

	router := api.routes(
		workoutHandler,
		exerciseHandler,
		featureAccessHandler,
		healthHandler,
		aiChatHandler,
		billingHandler,
		trainingProfileHandler,
		accountHandler,
		e2eAuthHandler,
	)

	if err := assistant.Register(router, pool, trainingProfileService, cfg.AppBaseURL, cfg.MCPClients, logger, cfg.RateLimitRPM, api.trustFlyProxy); err != nil {
		return nil, nil, nil, err
	}
	timers.Register(router)
	return newAPIHandler(cfg, logger, router, authenticator), api.metricsHandler(), aiChatService, nil
}

// newAPIHandler composes the shared HTTP boundary without changing auth-before-routing ordering.
func newAPIHandler(cfg *config.Config, logger *slog.Logger, router *http.ServeMux, authenticator *auth.Authenticator) http.Handler {
	var handler http.Handler = router
	handler = middleware.RateLimit(logger, int64(cfg.RateLimitRPM))(handler)
	authenticated := authenticator.Middleware(handler)
	handler = http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		// Resolve only the registered template, including requests rejected before
		// dispatch. Authentication and rate limiting still run before the router.
		_, r.Pattern = router.Handler(r)
		authenticated.ServeHTTP(w, r)
	})
	handler = middleware.Metrics()(handler)
	handler = middleware.RequestLog(logger)(handler)
	handler = middleware.ServerTiming()(handler)
	handler = middleware.RequestID()(handler)
	handler = middleware.CORS(cfg.GetAllowedOrigins(), logger)(handler)
	handler = middleware.SecurityHeaders(cfg.Environment)(handler)

	return handler
}

func listenAddress(cfg *config.Config, port int) string {
	if cfg.Environment == "development" && os.Getenv("FITTRACK_WORKTREE_ID") != "" && os.Getenv("FITTRACK_WORKTREE_LOOPBACK_ONLY") == "true" {
		return fmt.Sprintf("127.0.0.1:%d", port)
	}
	return fmt.Sprintf(":%d", port)
}

func newHTTPServer(cfg *config.Config, port int, handler http.Handler, logger *slog.Logger) *http.Server {
	return &http.Server{
		// net/http diagnostics must survive warn/error application log levels.
		ErrorLog:     slog.NewLogLogger(logger.Handler(), slog.LevelError),
		Addr:         listenAddress(cfg, port),
		Handler:      handler,
		ReadTimeout:  10 * time.Second,
		WriteTimeout: 10 * time.Second,
		IdleTimeout:  120 * time.Second,
	}
}

func newMetricsServer(cfg *config.Config, handler http.Handler, logger *slog.Logger) *http.Server {
	mux := http.NewServeMux()
	mux.Handle("GET /metrics", handler)

	return newHTTPServer(cfg, cfg.MetricsPort, mux, logger)
}

// Run starts all application servers and blocks until cancellation or failure.
func (a *App) Run(ctx context.Context) error {
	ctx, cancel := context.WithCancel(ctx)
	defer cancel()
	if a.timers != nil {
		done := make(chan struct{})
		go func() { defer close(done); a.timers.Run(ctx) }()
		defer func() { cancel(); <-done }()
	}
	serverErrors := make(chan error, 2)

	go func() {
		a.logger.Info("starting server", "addr", a.apiServer.Addr)
		serverErrors <- a.apiServer.ListenAndServe()
	}()
	go func() {
		a.logger.Info("starting metrics server", "addr", a.metricsServer.Addr)
		serverErrors <- a.metricsServer.ListenAndServe()
	}()

	select {
	case <-ctx.Done():
		a.logger.Info("shutdown signal received")
		return a.shutdown()
	case err := <-serverErrors:
		shutdownErr := a.shutdown()
		if errors.Is(err, http.ErrServerClosed) {
			return shutdownErr
		}
		return errors.Join(fmt.Errorf("server failed: %w", err), shutdownErr)
	}
}

// shutdownDrain must stay below kill_timeout in fly.toml.
const shutdownDrain = 30 * time.Second

func (a *App) shutdown() error {
	ctx, cancel := context.WithTimeout(context.Background(), shutdownDrain)
	defer cancel()

	a.logger.Info("draining connections")
	apiErr := a.apiServer.Shutdown(ctx)
	// A chat answer keeps generating after its reader disconnects, so closing
	// HTTP connections does not mean the work is done.
	chatErr := a.aiChat.WaitForGenerations(ctx)
	metricsErr := a.metricsServer.Shutdown(ctx)
	if apiErr == nil && chatErr == nil && metricsErr == nil {
		a.logger.Info("shutdown complete")
	}

	return errors.Join(apiErr, chatErr, metricsErr)
}

// Close releases resources owned by the application.
func (a *App) Close() {
	a.pool.Close()
}
