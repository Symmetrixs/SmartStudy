import logging
from flask import Flask, jsonify
from flask_cors import CORS
from supabase import create_client
from .config import Config

# Without this, Python's logging module defaults to WARNING level, which
# silently swallows every logger.info(...) call across the app (including
# the background scheduler's startup confirmation in reminders.py) — making
# it impossible to tell from Docker logs whether the scheduler ever
# actually started. INFO level surfaces that confirmation (and any future
# diagnostic logging) in stdout, where `docker compose logs` can see it.
logging.basicConfig(level=logging.INFO, format="%(asctime)s [%(levelname)s] %(name)s: %(message)s")

supabase = None

def create_app():
    app = Flask(__name__)
    app.config.from_object(Config)

    # CORS — allow Vite dev server + production
    CORS(app, resources={r"/api/*": {"origins": [
        "http://localhost:5173",   # Vite dev
        "http://localhost:3000",
        "http://localhost:80",
        "http://localhost",
    ]}}, supports_credentials=True)

    # Init Supabase client
    global supabase
    supabase = create_client(
        Config.SUPABASE_URL,
        Config.SUPABASE_SERVICE_KEY   # service role for backend ops
    )

    # Health check — lightweight, used by Docker's healthcheck (must stay fast)
    @app.route("/health")
    def health():
        return jsonify({"status": "ok", "service": "SmartStudy API"}), 200

    # Detailed health check — checks actual dependencies (Supabase, Ollama),
    # not just "is Flask alive". Slower than /health, so it's a separate
    # endpoint rather than replacing the Docker healthcheck above — Docker's
    # healthcheck needs to be fast and reliable, this one is for manual
    # debugging (e.g. curl http://localhost:5000/health/full).
    @app.route("/health/full")
    def health_full():
        from .ai import ollama_online

        checks = {}

        try:
            supabase.table("users").select("id").limit(1).execute()
            checks["supabase"] = {"ok": True}
        except Exception as exc:
            checks["supabase"] = {"ok": False, "error": str(exc)}

        try:
            checks["ollama"] = {"ok": ollama_online()}
        except Exception as exc:
            checks["ollama"] = {"ok": False, "error": str(exc)}

        all_ok = all(c.get("ok") for c in checks.values())
        return jsonify({"status": "ok" if all_ok else "degraded", "checks": checks}), (200 if all_ok else 503)

    # Register blueprints
    from .routes.auth          import auth_bp
    from .routes.notes         import notes_bp
    from .routes.quiz          import quiz_bp
    from .routes.scheduler     import scheduler_bp
    from .routes.progress      import progress_bp
    from .routes.scraper       import scraper_bp
    from .routes.chatbot       import chatbot_bp
    from .routes.notifications import notifications_bp
    from .routes.timer         import timer_bp

    app.register_blueprint(auth_bp,          url_prefix="/api/auth")
    app.register_blueprint(notes_bp,         url_prefix="/api/notes")
    app.register_blueprint(quiz_bp,          url_prefix="/api/quiz")
    app.register_blueprint(scheduler_bp,     url_prefix="/api/scheduler")
    app.register_blueprint(progress_bp,      url_prefix="/api/progress")
    app.register_blueprint(scraper_bp,       url_prefix="/api/scraper")
    app.register_blueprint(chatbot_bp,       url_prefix="/api/chatbot")
    app.register_blueprint(notifications_bp, url_prefix="/api/notifications")
    app.register_blueprint(timer_bp,         url_prefix="/api/timer")

    # Start the background study-session reminder scheduler. Creates
    # in-app notifications instead of sending emails (the previous SMTP
    # approach was unreliable for university Microsoft 365 mail tenants,
    # and Resend's free tier can't send to arbitrary recipients without a
    # verified custom domain — see app/reminders.py for details).
    #
    # Previously this was guarded by checking WERKZEUG_RUN_MAIN to avoid
    # Flask's debug reloader forking a duplicate scheduler — but that
    # environment variable isn't reliably set in every run configuration,
    # so the guard could silently prevent the scheduler from ever starting
    # (which is what happened: zero reminder logs ever appeared). The
    # reloader itself is now disabled in run.py (use_reloader=False), which
    # is a more direct fix — so this just starts unconditionally.
    from .reminders import init_reminder_scheduler
    init_reminder_scheduler()

    return app
