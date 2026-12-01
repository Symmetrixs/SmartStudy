"""
reminders.py — Background job that creates "session starting soon"
in-app notifications.

Originally this sent emails via SMTP. That approach was dropped because
university Microsoft 365 mail tenants were silently filtering mail sent
via a personal Gmail SMTP relay — verified working for same-provider
delivery (Gmail to Gmail) but undeliverable to the university inbox with
no error reported back to the sender, making it unreliable for this
project's use case.

A transactional email API (Resend) was also evaluated as a replacement,
but its free tier only allows sending to the account's own signup
address until a custom domain is verified — not usable for sending to
students' real UTeM addresses without buying and verifying a domain
first. Given that cost/step, this project sticks with in-app
notifications only for now, surfaced via a bell icon in the dashboard
header. This is reliable (no external mail server dependency) and
arguably a good fit for a study app the student already has open.

Two trigger points:
  1. Background job — every REMINDER_CHECK_INTERVAL_SECONDS, checks ALL
     users' sessions. Catches reminders even if a student never logs in
     again before their session starts.
  2. Login trigger — check_and_send_reminders(user_id=...) is called
     right when a student logs in (see routes/auth.py), scoped to just
     that user, so a session starting soon is surfaced immediately
     instead of waiting up to 60s for the next background tick.

How it works:
  1. Find study_sessions where:
       - notify_reminder = TRUE
       - reminder_sent   = FALSE
       - the session's start time is between (now) and (now + REMINDER_LEAD_MINUTES)
       - (if user_id given) belongs to that user only
  2. For each match, create a notification and mark reminder_sent = TRUE
     so the same session is never notified twice.
"""

import logging
from datetime import datetime, timedelta

from apscheduler.schedulers.background import BackgroundScheduler

from app import supabase
from app.models import STUDY_SESSIONS

logger = logging.getLogger(__name__)

REMINDER_LEAD_MINUTES = 30            # how far ahead of the session to remind
REMINDER_CHECK_INTERVAL_SECONDS = 60  # how often the background job polls

_scheduler = None  # module-level singleton so init_reminder_scheduler() is idempotent


def check_and_send_reminders(ignore_window: bool = False, user_id: str = None) -> dict:
    """
    Poll for sessions whose start time falls within the reminder lead window
    and haven't been notified yet, creating an in-app notification for each.

    ignore_window=True (manual testing only, never used by the background
    job itself): creates notifications for ALL sessions with
    notify_reminder=True and reminder_sent=False regardless of how far away
    the session is — lets you test end-to-end without waiting for the real
    30-minute window.

    user_id (optional): scope the check to a single user's sessions only.
    Used by the login trigger so a student sees reminders the instant they
    log in, without waiting for the system-wide background job's next tick.
    Leave as None for the regular all-users background check.

    Returns a small summary dict: {"checked": int, "sent": int, "errors": int}
    """
    # Imported here (not at module top) to avoid a circular import, since
    # routes/notifications.py imports from app (the package __init__),
    # which itself imports this module during create_app().
    from app.routes.notifications import create_notification

    summary = {"checked": 0, "sent": 0, "errors": 0}
    try:
        now = datetime.now()
        window_end = now + timedelta(minutes=REMINDER_LEAD_MINUTES)

        today_str = now.strftime("%Y-%m-%d")
        tomorrow_str = (now + timedelta(days=1)).strftime("%Y-%m-%d")

        query = supabase.table(STUDY_SESSIONS)\
            .select("id,user_id,title,subject,session_date,session_time,notify_reminder,reminder_sent")\
            .eq("notify_reminder", True)\
            .eq("reminder_sent", False)

        if user_id:
            query = query.eq("user_id", user_id)

        if not ignore_window:
            # Pull candidate sessions: reminder enabled, not yet sent, today
            # or tomorrow (covers the lead window crossing midnight), then
            # filter precisely by combined date+time in Python — simpler
            # and more portable across Postgres/Supabase date/time quirks
            # than building one big SQL timestamp comparison across
            # separate DATE/TIME columns.
            query = query.in_("session_date", [today_str, tomorrow_str])

        res = query.execute()
        sessions = res.data or []
        summary["checked"] = len(sessions)

        if not sessions:
            return summary

        for sess in sessions:
            try:
                try:
                    session_dt = datetime.strptime(
                        f"{sess['session_date']} {sess['session_time']}", "%Y-%m-%d %H:%M:%S"
                    )
                except ValueError:
                    # session_time might come back without seconds (HH:MM)
                    session_dt = datetime.strptime(
                        f"{sess['session_date']} {sess['session_time']}", "%Y-%m-%d %H:%M"
                    )

                # Window check: normally "session is between now and
                # now+30min" (i.e. still upcoming). But polling only runs
                # every 60s, so a session timed close to a poll tick can
                # tip from "upcoming" to "just started" between two polls
                # and permanently fall out of the window — meaning it
                # would never get notified at all. A short grace period on
                # the past side (GRACE_MINUTES) catches that case: a
                # session that started up to a few minutes ago still gets
                # its "starting soon" notification rather than being
                # silently missed forever.
                GRACE_MINUTES = 5
                window_start = now - timedelta(minutes=GRACE_MINUTES)
                in_window = ignore_window or (window_start <= session_dt <= window_end)
                if not in_window:
                    continue

                minutes_until = int((session_dt - now).total_seconds() // 60)

                if minutes_until > 0:
                    title_text = f"Starting soon: {sess['title']}"
                    body_text  = (
                        f"Your study session for {sess['subject']} starts in "
                        f"about {minutes_until} minutes ({sess['session_time']})."
                    )
                else:
                    title_text = f"Starting now: {sess['title']}"
                    body_text  = (
                        f"Your study session for {sess['subject']} is starting "
                        f"now ({sess['session_time']})."
                    )

                notif = create_notification(
                    user_id = sess["user_id"],
                    title   = title_text,
                    message = body_text,
                    type    = "reminder",
                    link    = "scheduler",
                )

                if notif:
                    supabase.table(STUDY_SESSIONS)\
                        .update({"reminder_sent": True})\
                        .eq("id", sess["id"])\
                        .execute()
                    summary["sent"] += 1
                else:
                    summary["errors"] += 1

            except Exception as inner_exc:
                logger.error("check_and_send_reminders: error processing session %s: %s", sess.get("id"), inner_exc)
                summary["errors"] += 1

    except Exception as exc:
        # Never let a polling error crash the background scheduler thread
        # (or the login request, when called with user_id set)
        logger.error("check_and_send_reminders failed: %s", exc)
        summary["errors"] += 1

    return summary


def init_reminder_scheduler():
    """
    Start the background polling job. Call this once at app startup
    (see app/__init__.py). Safe to call multiple times — only starts once.
    """
    global _scheduler
    if _scheduler is not None:
        return _scheduler

    _scheduler = BackgroundScheduler(daemon=True)
    _scheduler.add_job(
        check_and_send_reminders,
        "interval",
        seconds=REMINDER_CHECK_INTERVAL_SECONDS,
        id="study_session_reminders",
        replace_existing=True,
    )
    _scheduler.start()
    logger.info(
        "Study session reminder scheduler started (checking every %ds, %d-min lead time)",
        REMINDER_CHECK_INTERVAL_SECONDS, REMINDER_LEAD_MINUTES,
    )
    return _scheduler
