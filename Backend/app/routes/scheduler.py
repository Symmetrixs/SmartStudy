from flask import Blueprint, request, jsonify, session
from app import supabase
from app.models import STUDY_SESSIONS
from app.reminders import check_and_send_reminders

scheduler_bp = Blueprint("scheduler", __name__)


def _require_auth():
    user_id = session.get("user_id")
    if not user_id:
        return None, (jsonify({"error": "Not authenticated."}), 401)
    return user_id, None


@scheduler_bp.route("/sessions", methods=["GET"])
def list_sessions():
    user_id, err = _require_auth()
    if err: return err

    res = supabase.table(STUDY_SESSIONS)\
        .select("*")\
        .eq("user_id", user_id)\
        .order("session_date")\
        .execute()

    return jsonify({"sessions": res.data}), 200


@scheduler_bp.route("/sessions", methods=["POST"])
def add_session():
    user_id, err = _require_auth()
    if err: return err

    data = request.get_json()
    required = ["title", "subject", "session_date", "session_time", "duration_hours"]
    for field in required:
        if not data.get(field):
            return jsonify({"error": f"Missing field: {field}"}), 400

    res = supabase.table(STUDY_SESSIONS).insert({
        "user_id":         user_id,
        "title":           data["title"],
        "subject":         data["subject"],
        "session_date":    data["session_date"],    # "YYYY-MM-DD"
        "session_time":    data["session_time"],    # "HH:MM"
        "duration_hours":  data["duration_hours"],
        "color":           data.get("color", "#1a5fb4"),
        "notify_reminder": data.get("notify_reminder", data.get("email_reminder", False)),
        "reminder_sent":   False,  # the in-app "starting soon" notification
                                    # (created later by the background job
                                    # in app/reminders.py) hasn't fired yet
    }).execute()

    return jsonify({"session": res.data[0]}), 201


@scheduler_bp.route("/sessions/<session_id>", methods=["PUT"])
def update_session(session_id):
    user_id, err = _require_auth()
    if err: return err

    data    = request.get_json()
    allowed = ["title", "subject", "session_date", "session_time", "duration_hours", "color", "notify_reminder"]
    updates = {k: v for k, v in data.items() if k in allowed}

    # If the session's date/time is being changed, allow the reminder to
    # fire again — otherwise rescheduling a session that already had its
    # reminder sent would silently never notify the student again.
    if "session_date" in updates or "session_time" in updates:
        updates["reminder_sent"] = False

    res = supabase.table(STUDY_SESSIONS)\
        .update(updates)\
        .eq("id", session_id)\
        .eq("user_id", user_id)\
        .execute()

    return jsonify({"session": res.data[0]}), 200


@scheduler_bp.route("/sessions/<session_id>", methods=["DELETE"])
def delete_session(session_id):
    user_id, err = _require_auth()
    if err: return err

    supabase.table(STUDY_SESSIONS)\
        .delete()\
        .eq("id", session_id)\
        .eq("user_id", user_id)\
        .execute()

    return jsonify({"message": "Session deleted."}), 200


# ── Test / debug endpoint — manual reminder testing ───────────────────────────
# Lets you verify the in-app notification system works without waiting for
# the real 30-minute window or the background job's 60s polling interval.
# Not used by the actual reminder flow itself.

@scheduler_bp.route("/trigger-reminder-check", methods=["POST"])
def trigger_reminder_check():
    """
    POST /api/scheduler/trigger-reminder-check
    Body (optional): { "ignore_window": true, "scope_to_me": true }

    Manually runs the same reminder-checking logic the background job runs
    every 60 seconds, right now, on demand.

    - ignore_window=false (default): checks real sessions against the real
      30-minute window — same as the background job, just triggered
      instantly instead of waiting up to 60s for the next tick.
    - ignore_window=true: creates notifications for ALL eligible sessions
      (notify_reminder=true, reminder_sent=false) regardless of how far
      away they are. Useful for testing with a session scheduled for next
      week without needing to wait or fake the system clock.
    - scope_to_me=true: only checks the logged-in user's own sessions
      (same scoping used automatically on login) instead of all users'
      sessions system-wide. Useful for testing the login-trigger behavior
      in isolation.

    curl -X POST http://localhost:5000/api/scheduler/trigger-reminder-check \
      -H "Content-Type: application/json" \
      -d "{\"ignore_window\": true, \"scope_to_me\": true}" \
      --cookie "session=<your_session_cookie>"
    """
    user_id, err = _require_auth()
    if err: return err

    data = request.get_json(silent=True) or {}
    ignore_window = bool(data.get("ignore_window", False))
    scope_to_me   = bool(data.get("scope_to_me", False))

    summary = check_and_send_reminders(
        ignore_window=ignore_window,
        user_id=user_id if scope_to_me else None,
    )
    return jsonify(summary), 200
