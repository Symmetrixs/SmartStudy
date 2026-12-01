from flask import Blueprint, request, jsonify, session
from app import supabase
from app.models import USERS, get_user_by_student_id, get_user_by_id
import bcrypt

auth_bp = Blueprint("auth", __name__)


@auth_bp.route("/register", methods=["POST"])
def register():
    data       = request.get_json()
    full_name  = data.get("fullName", "").strip()
    student_id = data.get("studentId", "").strip().upper()
    email      = data.get("email", "").strip().lower()
    password   = data.get("password", "")
    faculty    = data.get("faculty", "")
    program    = data.get("program", "")
    year       = data.get("year", "Year 1")

    # Basic validation
    if not all([full_name, student_id, email, password]):
        return jsonify({"error": "All fields are required."}), 400
    if len(password) < 8:
        return jsonify({"error": "Password must be at least 8 characters."}), 400

    # Check duplicate student_id
    existing = supabase.table(USERS).select("id").eq("student_id", student_id).execute()
    if existing.data:
        return jsonify({"error": "Student ID already registered."}), 409

    # Hash password
    pw_hash = bcrypt.hashpw(password.encode(), bcrypt.gensalt()).decode()

    # Insert user
    res = supabase.table(USERS).insert({
        "full_name":  full_name,
        "student_id": student_id,
        "email":      email,
        "password":   pw_hash,
        "faculty":    faculty,
        "program":    program,
        "year":       year,
    }).execute()

    if not res.data:
        return jsonify({"error": "Registration failed."}), 500

    user = res.data[0]
    session["user_id"] = user["id"]

    return jsonify({
        "message": "Registered successfully.",
        "user": _safe_user(user)
    }), 201


@auth_bp.route("/login", methods=["POST"])
def login():
    data       = request.get_json()
    student_id = data.get("studentId", "").strip().upper()
    password   = data.get("password", "")

    if not student_id or not password:
        return jsonify({"error": "Student ID and password are required."}), 400

    user = get_user_by_student_id(supabase, student_id)
    if not user:
        return jsonify({"error": "Invalid student ID or password."}), 401

    if not bcrypt.checkpw(password.encode(), user["password"].encode()):
        return jsonify({"error": "Invalid student ID or password."}), 401

    session["user_id"] = user["id"]

    # Check this user's upcoming study sessions immediately on login, so a
    # session starting soon shows up in their notifications right away —
    # rather than waiting up to 60s for the next background job tick.
    # Scoped to this user only (not a full system-wide check) to keep
    # login fast. Wrapped so a failure here never blocks login itself.
    try:
        from app.reminders import check_and_send_reminders
        check_and_send_reminders(user_id=user["id"])
    except Exception:
        pass  # never let a reminder-check failure break login

    return jsonify({
        "message": "Logged in.",
        "user": _safe_user(user)
    }), 200


@auth_bp.route("/logout", methods=["POST"])
def logout():
    session.clear()
    return jsonify({"message": "Logged out."}), 200


@auth_bp.route("/me", methods=["GET"])
def me():
    user_id = session.get("user_id")
    if not user_id:
        return jsonify({"error": "Not authenticated."}), 401

    user = get_user_by_id(supabase, user_id)
    if not user:
        return jsonify({"error": "User not found."}), 404

    return jsonify({"user": _safe_user(user)}), 200


@auth_bp.route("/update", methods=["PUT"])
def update_profile():
    user_id = session.get("user_id")
    if not user_id:
        return jsonify({"error": "Not authenticated."}), 401

    data = request.get_json()
    allowed = ["full_name", "phone", "year", "faculty", "program"]
    updates = {k: v for k, v in data.items() if k in allowed}

    res = supabase.table(USERS).update(updates).eq("id", user_id).execute()
    return jsonify({"message": "Profile updated.", "user": _safe_user(res.data[0])}), 200


@auth_bp.route("/change-password", methods=["PUT"])
def change_password():
    user_id = session.get("user_id")
    if not user_id:
        return jsonify({"error": "Not authenticated."}), 401

    data        = request.get_json()
    current_pw  = data.get("currentPassword", "")
    new_pw      = data.get("newPassword", "")

    if len(new_pw) < 8:
        return jsonify({"error": "New password must be at least 8 characters."}), 400

    user = get_user_by_id(supabase, user_id)
    if not user:
        return jsonify({"error": "User not found."}), 404

    if not bcrypt.checkpw(current_pw.encode(), user["password"].encode()):
        return jsonify({"error": "Current password is incorrect."}), 401

    new_hash = bcrypt.hashpw(new_pw.encode(), bcrypt.gensalt()).decode()
    supabase.table(USERS).update({"password": new_hash}).eq("id", user_id).execute()

    return jsonify({"message": "Password changed successfully."}), 200


@auth_bp.route("/reset-password", methods=["POST"])
def reset_password():
    """
    Self-service password reset for logged-out students, without email.

    This project previously relied on emailing a reset link, but email
    delivery to university Microsoft 365 mailboxes proved unreliable when
    sent via a personal Gmail SMTP relay (see app/reminders.py history) —
    the same root issue that led to switching study session reminders to
    in-app notifications. Rather than build an OTP/reset-link flow on top
    of an email channel that doesn't reliably arrive, this verifies
    identity using two pieces of information the student already
    provided at registration: their Student ID and registered UTeM email.
    This is weaker than a true out-of-band reset (anyone who knows both
    values could reset the password), so it's appropriate for this
    project's scope but should be noted as a limitation in the report —
    a production deployment would need proper email or SMS verification.

    Body: { "studentId": "...", "email": "...", "newPassword": "..." }
    """
    data        = request.get_json() or {}
    student_id  = data.get("studentId", "").strip().upper()
    email       = data.get("email", "").strip().lower()
    new_pw      = data.get("newPassword", "")

    if not student_id or not email or not new_pw:
        return jsonify({"error": "Student ID, email, and new password are all required."}), 400
    if len(new_pw) < 8:
        return jsonify({"error": "New password must be at least 8 characters."}), 400

    user = get_user_by_student_id(supabase, student_id)
    if not user or (user.get("email") or "").strip().lower() != email:
        # Deliberately vague — don't reveal whether the student_id exists
        # but the email didn't match, vs. neither existing at all.
        return jsonify({"error": "We couldn't verify those details. Check your Student ID and registered email."}), 401

    new_hash = bcrypt.hashpw(new_pw.encode(), bcrypt.gensalt()).decode()
    supabase.table(USERS).update({"password": new_hash}).eq("id", user["id"]).execute()

    return jsonify({"message": "Password reset successfully. You can now sign in with your new password."}), 200


def _safe_user(user: dict) -> dict:
    """Strip password before returning user to frontend."""
    return {k: v for k, v in user.items() if k != "password"}
