"""
progress.py — Progress dashboard data.

Design note: study_hours and streak_days are computed directly from
study_sessions that have already passed (session_date+session_time < now),
rather than from a manually-incremented counter. This was changed because
the previous approach (a POST /study-hours endpoint students would call
to log time) was never actually wired to any UI action, so study_hours
and streak_days were permanently stuck at 0 regardless of real usage.

Deriving these from completed sessions means the numbers update
automatically as time passes, with no extra step required from the
student — a session they scheduled and that has since happened counts as
study time, which is an honest approximation for this project's scope
(it doesn't verify they actually attended, just that the session existed
and its time has now elapsed).
"""

from flask import Blueprint, request, jsonify, session
from app import supabase
from app.models import PROGRESS_STATS, QUIZ_RESULTS, NOTES, STUDY_SESSIONS, STUDY_TIMER_LOGS
from datetime import date, datetime, timedelta
from zoneinfo import ZoneInfo

# All "what day did this happen on" checks must agree on the same timezone,
# otherwise a session logged late at night can land on the wrong calendar
# day and silently break the streak. The server's system clock is already
# set to this timezone (see Docker TZ=Asia/Kuala_Lumpur), but timestamps
# sent from the browser (started_at, created_at) are always UTC — so they
# must be explicitly converted before taking .date() on them.
LOCAL_TZ = ZoneInfo("Asia/Kuala_Lumpur")

progress_bp = Blueprint("progress", __name__)


def _require_auth():
    user_id = session.get("user_id")
    if not user_id:
        return None, (jsonify({"error": "Not authenticated."}), 401)
    return user_id, None


def _parse_session_datetime(session_date: str, session_time: str) -> datetime:
    """Combine the separate DATE/TIME columns into one datetime, tolerating
    both HH:MM:SS and HH:MM formats (Postgres TIME columns can come back
    either way depending on the client)."""
    try:
        return datetime.strptime(f"{session_date} {session_time}", "%Y-%m-%d %H:%M:%S")
    except ValueError:
        return datetime.strptime(f"{session_date} {session_time}", "%Y-%m-%d %H:%M")


@progress_bp.route("/", methods=["GET"])
def get_progress():
    """Return full progress dashboard data for the current user."""
    user_id, err = _require_auth()
    if err: return err

    now = datetime.now()

    # ── Per-subject quiz breakdown ────────────────────────────────────────
    quiz_res = supabase.table(QUIZ_RESULTS)\
        .select("subject, score, total_marks")\
        .eq("user_id", user_id)\
        .execute()

    subject_scores = {}
    for q in (quiz_res.data or []):
        subj = (q["subject"] or "").strip()
        if not subj:
            continue
        if subj not in subject_scores:
            subject_scores[subj] = {"score": 0, "total": 0}
        subject_scores[subj]["score"] += q["score"]
        subject_scores[subj]["total"] += q["total_marks"]

    subject_progress = [
        {
            "subject":    subj,
            "percentage": round((v["score"] / v["total"]) * 100) if v["total"] else 0
        }
        for subj, v in subject_scores.items()
    ]

    # ── Notes count ────────────────────────────────────────────────────────
    notes_res = supabase.table(NOTES)\
        .select("status").eq("user_id", user_id).execute()
    notes_simplified = sum(1 for n in (notes_res.data or []) if n["status"] == "done")

    # ── Quizzes taken (count of saved quiz results — source of truth,
    #    rather than the separately-tracked progress_stats counter, so
    #    this can never drift out of sync with what's actually in the DB) ──
    quizzes_taken = len(quiz_res.data or [])

    # ── All sessions — used for both the weekly chart and completed-hours/
    #    streak calculation below ────────────────────────────────────────
    sessions_res = supabase.table(STUDY_SESSIONS)\
        .select("id, session_date, session_time, duration_hours")\
        .eq("user_id", user_id)\
        .execute()
    all_sessions = sessions_res.data or []

    # Split into completed (datetime already passed) vs upcoming
    completed_sessions = []
    for s in all_sessions:
        try:
            sess_dt = _parse_session_datetime(s["session_date"], s["session_time"])
            if sess_dt <= now:
                completed_sessions.append({**s, "_dt": sess_dt})
        except Exception:
            continue

    # ── Focus-timer logs (topbar Start/Pause/Stop timer) — every row here
    #    already represents COMPLETED time (a log is only created when the
    #    student stops the timer), so unlike study_sessions there's no
    #    past/future split needed.
    timer_res = supabase.table(STUDY_TIMER_LOGS)\
        .select("duration_seconds, started_at")\
        .eq("user_id", user_id)\
        .execute()
    timer_logs = timer_res.data or []

    timer_hours_total = sum(t["duration_seconds"] for t in timer_logs) / 3600.0

    # ── Study hours: completed Scheduler sessions + logged focus-timer time
    study_hours = round(
        sum(float(s.get("duration_hours", 0)) for s in completed_sessions) + timer_hours_total,
        1
    )

    # ── Streak days: count consecutive days (ending today) that have at
    #    least one completed session, one logged timer session, OR one
    #    quiz taken ──────────────────────────────────────────────────────
    activity_dates = set()
    for s in completed_sessions:
        activity_dates.add(s["_dt"].date())
    for t in timer_logs:
        try:
            utc_dt = datetime.fromisoformat(t["started_at"].replace("Z", "+00:00"))
            activity_dates.add(utc_dt.astimezone(LOCAL_TZ).date())
        except Exception:
            continue

    quiz_dates_res = supabase.table(QUIZ_RESULTS)\
        .select("created_at").eq("user_id", user_id).execute()
    for q in (quiz_dates_res.data or []):
        try:
            utc_dt = datetime.fromisoformat(q["created_at"].replace("Z", "+00:00"))
            activity_dates.add(utc_dt.astimezone(LOCAL_TZ).date())
        except Exception:
            continue

    streak_days = 0
    cursor = now.date()
    while cursor in activity_dates:
        streak_days += 1
        cursor -= timedelta(days=1)

    # ── Softer companion metrics — a broken streak shouldn't be the only
    #    story the Progress page tells. "Active days this week" rewards
    #    irregular/burst studiers (crammers, deadline-driven students) who
    #    don't study daily, and "best streak" preserves past consistency as
    #    a permanent achievement instead of resetting to zero being the
    #    only thing visible after a missed day. ─────────────────────────
    today_d = now.date()
    monday_d = today_d - timedelta(days=today_d.weekday())
    active_days_this_week = sum(1 for d in activity_dates if monday_d <= d <= today_d)

    best_streak_days = 0
    if activity_dates:
        sorted_dates = sorted(activity_dates)
        run = 1
        best_streak_days = 1
        for i in range(1, len(sorted_dates)):
            if (sorted_dates[i] - sorted_dates[i - 1]).days == 1:
                run += 1
            else:
                run = 1
            best_streak_days = max(best_streak_days, run)

    # ── Weekly study hours chart (Mon–Sun of current week) — Scheduler
    #    sessions that have completed, plus logged timer sessions ─────────
    today = date.today()
    monday = today - timedelta(days=today.weekday())
    weekly_hours = [0.0] * 7
    for s in completed_sessions:
        day_idx = (s["_dt"].date() - monday).days
        if 0 <= day_idx <= 6:
            weekly_hours[day_idx] = round(
                weekly_hours[day_idx] + float(s.get("duration_hours", 0)), 1
            )
    for t in timer_logs:
        try:
            started = datetime.fromisoformat(t["started_at"].replace("Z", "+00:00")).astimezone(LOCAL_TZ)
        except Exception:
            continue
        day_idx = (started.date() - monday).days
        if 0 <= day_idx <= 6:
            weekly_hours[day_idx] = round(
                weekly_hours[day_idx] + t["duration_seconds"] / 3600.0, 1
            )

    return jsonify({
        "stats": {
            "notes_simplified": notes_simplified,
            "quizzes_taken":    quizzes_taken,
            "study_hours":      study_hours,
            "streak_days":      streak_days,
            "active_days_this_week": active_days_this_week,
            "best_streak_days":      best_streak_days,
        },
        "subject_progress": subject_progress,
        "sessions_count":   len(all_sessions),
        "weekly_hours":     weekly_hours,
    }), 200