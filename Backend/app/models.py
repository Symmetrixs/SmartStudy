"""
Supabase table name constants + reusable query helpers.
All DB calls go through the supabase client from app/__init__.py
"""

from postgrest.exceptions import APIError

# ── Table names ───────────────────────────────────────────────
USERS          = "users"
NOTES          = "notes"
QUIZ_RESULTS   = "quiz_results"
STUDY_SESSIONS = "study_sessions"
STUDY_TIMER_LOGS = "study_timer_logs"
PROGRESS_STATS = "progress_stats"
NOTIFICATIONS  = "notifications"


# ── Helpers ───────────────────────────────────────────────────
def _single_or_none(query):
    """
    Run a .single() query and return its data, or None if zero rows matched.

    Supabase's .single() raises postgrest.exceptions.APIError (PGRST116)
    when no row matches — it does NOT return data=None the way a plain
    .execute() with no .single() would. Every caller of the functions below
    is written expecting a graceful `None` (e.g. auth.py's `if not user:`),
    so this normalizes that behavior in one place rather than wrapping
    every call site individually.
    """
    try:
        res = query.execute()
        return res.data
    except APIError as exc:
        if exc.code == "PGRST116":
            return None
        raise  # a genuine server/connection error — don't swallow it

def get_user_by_id(sb, user_id: str):
    return _single_or_none(sb.table(USERS).select("*").eq("id", user_id).single())

def get_user_by_student_id(sb, student_id: str):
    return _single_or_none(sb.table(USERS).select("*").eq("student_id", student_id).single())

def get_notes_by_user(sb, user_id: str):
    res = sb.table(NOTES).select("*").eq("user_id", user_id).order("created_at", desc=True).execute()
    return res.data

def get_quiz_results_by_user(sb, user_id: str):
    res = sb.table(QUIZ_RESULTS).select("*").eq("user_id", user_id).order("created_at", desc=True).execute()
    return res.data

def get_sessions_by_user(sb, user_id: str):
    res = sb.table(STUDY_SESSIONS).select("*").eq("user_id", user_id).order("session_date").execute()
    return res.data

def get_progress_by_user(sb, user_id: str):
    return _single_or_none(sb.table(PROGRESS_STATS).select("*").eq("user_id", user_id).single())

def get_note_for_user(sb, note_id: str, user_id: str, columns: str = "*"):
    """
    Fetch a single note by id, scoped to its owner. Returns None if the
    note doesn't exist or doesn't belong to this user (both cases produce
    zero matching rows, which .single() would otherwise raise on).
    """
    return _single_or_none(
        sb.table(NOTES).select(columns).eq("id", note_id).eq("user_id", user_id).single()
    )
