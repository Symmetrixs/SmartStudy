"""
timer.py — Focus timer logging.

The actual timer (start/pause/resume/stop, elapsed-seconds display) lives
entirely on the frontend — it's just a number ticking up in the topbar,
no server involvement needed while it's running. The backend only gets
involved once, when the student clicks Stop: the frontend sends the total
elapsed seconds and we store it as one row. This keeps the feature simple
and avoids needing the server to track "is a timer currently running" for
every user, which would add real complexity for no benefit (the frontend
already keeps running in the background across tab switches, per the
all-pages-stay-mounted change in App.jsx).
"""

from flask import Blueprint, request, jsonify, session
from datetime import datetime, timezone
from app import supabase
from app.models import STUDY_TIMER_LOGS

timer_bp = Blueprint("timer", __name__)


def _require_auth():
    user_id = session.get("user_id")
    if not user_id:
        return None, (jsonify({"error": "Not authenticated."}), 401)
    return user_id, None


@timer_bp.route("/log", methods=["POST"])
def log_session():
    """
    Save one completed focus-timer session.
    Called when the student clicks Stop on the topbar timer.
    """
    user_id, err = _require_auth()
    if err: return err

    data = request.get_json() or {}
    duration_seconds = data.get("duration_seconds")
    started_at = data.get("started_at")  # ISO string from the frontend
    ended_at = data.get("ended_at")

    if not isinstance(duration_seconds, int) or duration_seconds <= 0:
        return jsonify({"error": "duration_seconds must be a positive integer."}), 400
    if not started_at or not ended_at:
        return jsonify({"error": "started_at and ended_at are required."}), 400

    # Ignore implausible single-session durations (e.g. a browser left open
    # for days with a stale timer state) rather than letting a bad client
    # value silently inflate study_hours by a huge, obviously-wrong amount.
    MAX_REASONABLE_SECONDS = 12 * 60 * 60  # 12 hours
    if duration_seconds > MAX_REASONABLE_SECONDS:
        return jsonify({"error": "Session duration looks invalid (too long)."}), 400

    res = supabase.table(STUDY_TIMER_LOGS).insert({
        "user_id":          user_id,
        "duration_seconds": duration_seconds,
        "started_at":       started_at,
        "ended_at":         ended_at,
    }).execute()

    return jsonify({"message": "Logged.", "log": res.data[0] if res.data else None}), 201


@timer_bp.route("/today", methods=["GET"])
def today_total():
    """
    Total focus-timer seconds logged today (local server date), for an
    optional 'today: 45 min' display alongside the timer if wanted later.
    """
    user_id, err = _require_auth()
    if err: return err

    today = datetime.now(timezone.utc).date().isoformat()
    res = supabase.table(STUDY_TIMER_LOGS)\
        .select("duration_seconds, started_at")\
        .eq("user_id", user_id)\
        .gte("started_at", f"{today}T00:00:00")\
        .execute()

    total_seconds = sum(r["duration_seconds"] for r in (res.data or []))
    return jsonify({"total_seconds": total_seconds}), 200
