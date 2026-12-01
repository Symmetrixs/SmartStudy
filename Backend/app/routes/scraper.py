"""
scraper.py — ULearn scraper routes
====================================
Three-phase flow:
  POST /api/scraper/scan          → login + discover all file links (no download)
  GET  /api/scraper/scan-status   → poll scan job
  POST /api/scraper/save-selected → download chosen files, upload to Storage, save notes
  POST /api/scraper/ulearn        → (legacy) full auto-import
  GET  /api/scraper/status        → poll legacy import job
"""

import threading
import time
import logging
from flask import Blueprint, request, jsonify, session
from app import supabase
from app.scraper.ulearn import scrape_ulearn, scan_ulearn, download_and_save, ULearnError

log = logging.getLogger(__name__)
scraper_bp = Blueprint("scraper", __name__)

# In-memory job store keyed by user_id
_jobs: dict = {}
_scan_jobs: dict = {}


# ── Phase 1: Scan ─────────────────────────────────────────────────────────────
@scraper_bp.route("/scan", methods=["POST"])
def start_scan():
    user_id = session.get("user_id")
    if not user_id:
        return jsonify({"error": "Not authenticated."}), 401

    data     = request.get_json(silent=True) or {}
    email    = data.get("ulearn_email", "").strip()
    password = data.get("ulearn_password", "").strip()

    if not email or not password:
        return jsonify({"error": "ulearn_email and ulearn_password are required."}), 400

    if "@" not in email:
        email = f"{email}@student.utem.edu.my"

    if _scan_jobs.get(user_id, {}).get("status") == "running":
        return jsonify({"status": "running", "message": "Scan already in progress."}), 202

    _scan_jobs[user_id] = {
        "status": "running", "result": None,
        "error": None, "started_at": time.time(),
        "_email": email, "_password": password,   # kept for save phase
    }

    thread = threading.Thread(
        target=_run_scan_job,
        args=(user_id, email, password),
        daemon=True,
        name=f"scan-{user_id[:8]}",
    )
    thread.start()

    return jsonify({"status": "running", "message": "Scan started."}), 202


@scraper_bp.route("/scan-status", methods=["GET"])
def scan_status():
    user_id = session.get("user_id")
    if not user_id:
        return jsonify({"error": "Not authenticated."}), 401

    job = _scan_jobs.get(user_id)
    if not job:
        return jsonify({"status": "idle"}), 200

    resp = {"status": job["status"]}
    if job["status"] == "done":
        resp["courses"] = job["result"]["courses"]
    elif job["status"] == "error":
        resp["error"] = job["error"]
    return jsonify(resp), 200


def _run_scan_job(user_id: str, email: str, password: str):
    try:
        result = scan_ulearn(email, password)
        _scan_jobs[user_id]["status"] = "done"
        _scan_jobs[user_id]["result"] = result
        log.info("[Scan] Done for user %s — %d courses", user_id[:8], len(result["courses"]))
    except ULearnError as e:
        _scan_jobs[user_id]["status"] = "error"
        _scan_jobs[user_id]["error"]  = str(e)
    except Exception as e:
        log.exception("[Scan] Unexpected error for user %s", user_id[:8])
        _scan_jobs[user_id]["status"] = "error"
        _scan_jobs[user_id]["error"]  = f"Unexpected error: {e}"
    finally:
        # clear password from memory
        if user_id in _scan_jobs:
            _scan_jobs[user_id].pop("_password", None)


# ── Phase 2: Save selected ────────────────────────────────────────────────────
@scraper_bp.route("/save-selected", methods=["POST"])
def save_selected():
    user_id = session.get("user_id")
    if not user_id:
        return jsonify({"error": "Not authenticated."}), 401

    data       = request.get_json(silent=True) or {}
    email      = data.get("ulearn_email", "").strip()
    password   = data.get("ulearn_password", "").strip()
    selections = data.get("selections", [])   # list of {title, url, course_name, week}

    if not email or not password:
        return jsonify({"error": "Credentials required."}), 400
    if not selections:
        return jsonify({"error": "No files selected."}), 400
    if "@" not in email:
        email = f"{email}@student.utem.edu.my"

    if _jobs.get(user_id, {}).get("status") == "running":
        return jsonify({"status": "running", "message": "Save already in progress."}), 202

    _jobs[user_id] = {
        "status": "running", "result": None,
        "error": None, "started_at": time.time(),
    }

    thread = threading.Thread(
        target=_run_save_job,
        args=(user_id, email, password, selections, supabase),
        daemon=True,
        name=f"save-{user_id[:8]}",
    )
    thread.start()

    return jsonify({"status": "running", "message": "Saving selected files…"}), 202


def _run_save_job(user_id, email, password, selections, sb):
    try:
        result = download_and_save(email, password, user_id, sb, selections)
        _jobs[user_id]["status"] = "done"
        _jobs[user_id]["result"] = result
        log.info("[Save] Done for user %s — %d saved", user_id[:8], result.get("saved", 0))
    except ULearnError as e:
        _jobs[user_id]["status"] = "error"
        _jobs[user_id]["error"]  = str(e)
    except Exception as e:
        log.exception("[Save] Unexpected error for user %s", user_id[:8])
        _jobs[user_id]["status"] = "error"
        _jobs[user_id]["error"]  = f"Unexpected error: {e}"
    finally:
        password = None


# ── Legacy: full auto-import ──────────────────────────────────────────────────
@scraper_bp.route("/ulearn", methods=["POST"])
def start_scrape():
    user_id = session.get("user_id")
    if not user_id:
        return jsonify({"error": "Not authenticated."}), 401

    data     = request.get_json(silent=True) or {}
    email    = data.get("ulearn_email", "").strip()
    password = data.get("ulearn_password", "").strip()

    if not email or not password:
        return jsonify({"error": "ulearn_email and ulearn_password are required."}), 400
    if "@" not in email:
        email = f"{email}@student.utem.edu.my"

    if _jobs.get(user_id, {}).get("status") == "running":
        return jsonify({"status": "running", "message": "A scrape is already in progress."}), 202

    _jobs[user_id] = {
        "status": "running", "result": None,
        "error": None, "started_at": time.time(),
    }

    thread = threading.Thread(
        target=_run_scraper,
        args=(user_id, email, password, supabase),
        daemon=True,
        name=f"scraper-{user_id[:8]}",
    )
    thread.start()

    return jsonify({"status": "running", "message": "ULearn scrape started."}), 202


@scraper_bp.route("/status", methods=["GET"])
def scrape_status():
    user_id = session.get("user_id")
    if not user_id:
        return jsonify({"error": "Not authenticated."}), 401

    job = _jobs.get(user_id)
    if not job:
        return jsonify({"status": "idle"}), 200

    resp = {"status": job["status"]}
    if job["status"] == "done":
        resp["result"] = job["result"]
    elif job["status"] == "error":
        resp["error"] = job["error"]
    return jsonify(resp), 200


def _run_scraper(user_id, email, password, sb):
    try:
        result = scrape_ulearn(email, password, user_id, sb)
        _jobs[user_id]["status"] = "done"
        _jobs[user_id]["result"] = result
    except ULearnError as e:
        _jobs[user_id]["status"] = "error"
        _jobs[user_id]["error"]  = str(e)
    except Exception as e:
        log.exception("[Scraper] Unexpected error for user %s", user_id[:8])
        _jobs[user_id]["status"] = "error"
        _jobs[user_id]["error"]  = f"Unexpected error: {e}"
    finally:
        password = None