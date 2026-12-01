"""
notifications.py — In-app notification CRUD + helper for creating
notifications from anywhere else in the backend (e.g. the study session
reminder scheduler).

Routes:
  GET    /api/notifications              list notifications (paginated, newest first)
  GET    /api/notifications/unread-count just the unread count, for the bell badge
  PATCH  /api/notifications/<id>/read     mark one notification as read
  PATCH  /api/notifications/read-all      mark all of the user's notifications as read
  DELETE /api/notifications/<id>          delete a notification
"""

import logging
from flask import Blueprint, request, jsonify, session
from app import supabase
from app.models import NOTIFICATIONS

notifications_bp = Blueprint("notifications", __name__)
logger = logging.getLogger(__name__)


def _require_auth():
    user_id = session.get("user_id")
    if not user_id:
        return None, (jsonify({"error": "Not authenticated."}), 401)
    return user_id, None


def create_notification(user_id: str, title: str, message: str, type: str = "reminder", link: str = None):
    """
    Helper used by other backend modules (e.g. app/reminders.py) to create
    a notification. Not an HTTP route — call this directly from Python.

    Returns the created row dict, or None if the insert failed.
    """
    try:
        res = supabase.table(NOTIFICATIONS).insert({
            "user_id": user_id,
            "title":   title,
            "message": message,
            "type":    type,
            "link":    link,
            "is_read": False,
        }).execute()
        return res.data[0] if res.data else None
    except Exception as exc:
        logger.error("create_notification failed for user %s: %s", user_id, exc)
        return None


@notifications_bp.route("", methods=["GET"])
def list_notifications():
    """
    GET /api/notifications?limit=20&offset=0
    Returns newest-first, paginated.
    """
    user_id, err = _require_auth()
    if err:
        return err

    limit  = min(int(request.args.get("limit", 20)), 100)
    offset = int(request.args.get("offset", 0))

    res = supabase.table(NOTIFICATIONS)\
        .select("*")\
        .eq("user_id", user_id)\
        .order("created_at", desc=True)\
        .range(offset, offset + limit - 1)\
        .execute()

    return jsonify({"notifications": res.data or []}), 200


@notifications_bp.route("/unread-count", methods=["GET"])
def unread_count():
    """
    GET /api/notifications/unread-count
    Lightweight endpoint for the bell icon badge — just the count, not the
    full notification list. Safe to poll frequently.
    """
    user_id, err = _require_auth()
    if err:
        return err

    res = supabase.table(NOTIFICATIONS)\
        .select("id", count="exact")\
        .eq("user_id", user_id)\
        .eq("is_read", False)\
        .execute()

    return jsonify({"unread_count": res.count or 0}), 200


@notifications_bp.route("/<notification_id>/read", methods=["PATCH"])
def mark_read(notification_id):
    user_id, err = _require_auth()
    if err:
        return err

    res = supabase.table(NOTIFICATIONS)\
        .update({"is_read": True})\
        .eq("id", notification_id)\
        .eq("user_id", user_id)\
        .execute()

    if not res.data:
        return jsonify({"error": "Notification not found."}), 404

    return jsonify({"notification": res.data[0]}), 200


@notifications_bp.route("/read-all", methods=["PATCH"])
def mark_all_read():
    user_id, err = _require_auth()
    if err:
        return err

    supabase.table(NOTIFICATIONS)\
        .update({"is_read": True})\
        .eq("user_id", user_id)\
        .eq("is_read", False)\
        .execute()

    return jsonify({"message": "All notifications marked as read."}), 200


@notifications_bp.route("/<notification_id>", methods=["DELETE"])
def delete_notification(notification_id):
    user_id, err = _require_auth()
    if err:
        return err

    supabase.table(NOTIFICATIONS)\
        .delete()\
        .eq("id", notification_id)\
        .eq("user_id", user_id)\
        .execute()

    return jsonify({"message": "Notification deleted."}), 200
