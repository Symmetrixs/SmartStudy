import threading
import logging
import io

import fitz                      # PyMuPDF — PDF text extraction
from pptx import Presentation    # python-pptx — PPTX text extraction
import requests as _req

from flask import Blueprint, request, jsonify, session
from app import supabase
from app.models import NOTES, get_note_for_user
from app.ai import simplify_note, invalidate_cache, simplification_cache

notes_bp = Blueprint("notes", __name__)
logger   = logging.getLogger(__name__)


# ── auth helper ───────────────────────────────────────────────────────────────

def _require_auth():
    user_id = session.get("user_id")
    if not user_id:
        return None, (jsonify({"error": "Not authenticated."}), 401)
    return user_id, None


# ── text extraction ───────────────────────────────────────────────────────────

def _extract_pdf(content: bytes) -> str:
    doc   = fitz.open(stream=content, filetype="pdf")
    pages = [page.get_text() for page in doc]
    doc.close()
    return "\n".join(pages).strip()


def _extract_pptx(content: bytes) -> str:
    """Pull text from every shape on every slide, including speaker notes."""
    prs = Presentation(io.BytesIO(content))
    parts = []
    for i, slide in enumerate(prs.slides, start=1):
        slide_lines = []
        for shape in slide.shapes:
            if shape.has_text_frame:
                for para in shape.text_frame.paragraphs:
                    line = "".join(run.text for run in para.runs).strip()
                    if line:
                        slide_lines.append(line)
            if shape.has_table:
                for row in shape.table.rows:
                    cells = [cell.text.strip() for cell in row.cells if cell.text.strip()]
                    if cells:
                        slide_lines.append(" | ".join(cells))
        # Speaker notes (often contain extra explanation worth summarising)
        if slide.has_notes_slide and slide.notes_slide.notes_text_frame:
            note_text = slide.notes_slide.notes_text_frame.text.strip()
            if note_text:
                slide_lines.append(f"[Notes: {note_text}]")

        if slide_lines:
            parts.append(f"--- Slide {i} ---\n" + "\n".join(slide_lines))

    return "\n\n".join(parts).strip()


def _extract_docx(content: bytes) -> str:
    from docx import Document  # imported lazily — only needed for .docx files
    doc = Document(io.BytesIO(content))
    paragraphs = [p.text for p in doc.paragraphs if p.text.strip()]
    return "\n".join(paragraphs).strip()


def _extract_text(note: dict) -> str:
    """Return the best available plain text for a note, based on file type."""
    # 1. Use stored content field if present
    text = (note.get("content") or "").strip()
    if text:
        return text

    # 2. Download the file from Supabase Storage and extract by type
    url = (note.get("file_url") or "").strip()
    if not url:
        return ""

    lower = url.lower()
    try:
        resp = _req.get(url, timeout=30)
        resp.raise_for_status()
        content = resp.content

        if ".pdf" in lower:
            extracted = _extract_pdf(content)
        elif ".pptx" in lower:
            extracted = _extract_pptx(content)
        elif ".docx" in lower:
            extracted = _extract_docx(content)
        else:
            logger.warning("Unsupported file type for extraction: %s", url)
            return ""

        return extracted

    except Exception as exc:
        logger.warning("Text extraction failed for %s: %s", url, exc)
        return ""


# ── background simplification task ───────────────────────────────────────────

def _do_simplify(note_id: str, user_id: str):
    """
    Runs in a daemon thread.
    1. Fetch note from DB
    2. Extract text (content field or PDF download)
    3. Call Ollama via simplify_note() — cache checked internally
    4. Save result back to DB and update status → "done"
    """
    try:
        note = get_note_for_user(supabase, note_id, user_id)

        if not note:
            logger.warning("Simplify: note %s not found", note_id)
            return

        # Check memory cache first (avoid re-calling Ollama)
        if note_id in simplification_cache:
            cached = simplification_cache[note_id]
            logger.info("Simplify: cache hit, writing to DB for note %s", note_id)
            supabase.table(NOTES).update({
                "status":     "done",
                "simplified": cached,
            }).eq("id", note_id).execute()
            return

        text = _extract_text(note)
        summary = simplify_note(note_id, text)   # cache is set inside simplify_note

        supabase.table(NOTES).update({
            "status":     "done",
            "simplified": summary,
        }).eq("id", note_id).execute()

        logger.info("Simplify done for note %s", note_id)

    except Exception as exc:
        logger.error("Simplify error note %s: %s", note_id, exc)
        error_text = f"*(AI error: {exc})*"
        try:
            # Preferred: mark status as 'error' (requires updated DB constraint —
            # see supabase_schema.sql: status CHECK should include 'error')
            supabase.table(NOTES).update({
                "status":     "error",
                "simplified": error_text,
            }).eq("id", note_id).execute()
        except Exception as db_exc:
            logger.warning(
                "DB rejected status='error' (old check constraint?) — "
                "falling back to status='done' with error text. %s", db_exc
            )
            # Fallback for DBs that haven't run the migration yet:
            # use 'done' (always allowed) so the frontend stops polling
            # and shows the error message in the summary area.
            try:
                supabase.table(NOTES).update({
                    "status":     "done",
                    "simplified": error_text,
                }).eq("id", note_id).execute()
            except Exception as final_exc:
                logger.error("Could not write error state at all: %s", final_exc)


# ── routes ────────────────────────────────────────────────────────────────────

@notes_bp.route("/", methods=["GET"])
def list_notes():
    user_id, err = _require_auth()
    if err:
        return err

    res = supabase.table(NOTES)\
        .select("id,title,subject,content,simplified,status,file_url,created_at")\
        .eq("user_id", user_id)\
        .order("created_at", desc=True)\
        .execute()

    return jsonify({"notes": res.data}), 200


@notes_bp.route("/", methods=["POST"])
def create_note():
    user_id, err = _require_auth()
    if err:
        return err

    data    = request.get_json()
    title   = data.get("title", "").strip()
    subject = data.get("subject", "").strip()
    content = data.get("content", "").strip()

    if not title or not subject:
        return jsonify({"error": "Title and subject are required."}), 400

    res = supabase.table(NOTES).insert({
        "user_id": user_id,
        "title":   title,
        "subject": subject,
        "content": content,
        "status":  "new",
    }).execute()

    return jsonify({"note": res.data[0]}), 201


@notes_bp.route("/upload", methods=["POST"])
def upload_note():
    """
    Multipart upload: file + title + subject fields.
    Stores file in Supabase Storage, saves record to DB.
    """
    user_id, err = _require_auth()
    if err:
        return err

    file    = request.files.get("file")
    title   = request.form.get("title", "").strip()
    subject = request.form.get("subject", "Uploaded").strip()

    if not file:
        return jsonify({"error": "No file provided."}), 400

    import uuid, os
    ext       = os.path.splitext(file.filename)[1].lower()
    storage_path = f"{user_id}/{uuid.uuid4()}{ext}"

    file_bytes = file.read()

    # Upload to Supabase Storage bucket "lecture-files"
    try:
        supabase.storage.from_("lecture-files").upload(
            path=storage_path,
            file=file_bytes,
            file_options={"content-type": file.content_type or "application/octet-stream"},
        )
        pub = supabase.storage.from_("lecture-files").get_public_url(storage_path)
    except Exception as exc:
        return jsonify({"error": f"Storage upload failed: {exc}"}), 500

    res = supabase.table(NOTES).insert({
        "user_id":  user_id,
        "title":    title or file.filename,
        "subject":  subject,
        "file_url": pub,
        "status":   "new",
    }).execute()

    return jsonify({"note": res.data[0]}), 201


@notes_bp.route("/all", methods=["DELETE"])
def delete_all_notes():
    user_id, err = _require_auth()
    if err:
        return err

    # Fetch IDs first so we can clear cache
    res = supabase.table(NOTES).select("id").eq("user_id", user_id).execute()
    for row in (res.data or []):
        invalidate_cache(row["id"])

    supabase.table(NOTES).delete().eq("user_id", user_id).execute()
    return jsonify({"message": "All notes deleted."}), 200


@notes_bp.route("/by-subject/<path:subject>", methods=["DELETE"])
def delete_notes_by_subject(subject):
    user_id, err = _require_auth()
    if err:
        return err

    res = supabase.table(NOTES)\
        .select("id")\
        .eq("user_id", user_id)\
        .eq("subject", subject)\
        .execute()
    for row in (res.data or []):
        invalidate_cache(row["id"])

    supabase.table(NOTES)\
        .delete()\
        .eq("user_id", user_id)\
        .eq("subject", subject)\
        .execute()

    return jsonify({"message": f"Deleted all notes for '{subject}'."}), 200


@notes_bp.route("/<note_id>", methods=["GET"])
def get_note(note_id):
    user_id, err = _require_auth()
    if err:
        return err

    note = get_note_for_user(supabase, note_id, user_id)

    if not note:
        return jsonify({"error": "Note not found."}), 404

    return jsonify({"note": note}), 200


@notes_bp.route("/<note_id>", methods=["PUT"])
def update_note(note_id):
    user_id, err = _require_auth()
    if err:
        return err

    data    = request.get_json()
    allowed = ["title", "subject", "content", "simplified", "status"]
    updates = {k: v for k, v in data.items() if k in allowed}

    # If content changes, invalidate the simplification cache
    if "content" in updates:
        invalidate_cache(note_id)

    res = supabase.table(NOTES)\
        .update(updates)\
        .eq("id", note_id)\
        .eq("user_id", user_id)\
        .execute()

    return jsonify({"note": res.data[0]}), 200


@notes_bp.route("/<note_id>", methods=["DELETE"])
def delete_note(note_id):
    user_id, err = _require_auth()
    if err:
        return err

    invalidate_cache(note_id)

    supabase.table(NOTES)\
        .delete()\
        .eq("id", note_id)\
        .eq("user_id", user_id)\
        .execute()

    return jsonify({"message": "Note deleted."}), 200


@notes_bp.route("/<note_id>/simplify", methods=["POST"])
def simplify_note_route(note_id):
    """
    POST /api/notes/<id>/simplify
    POST /api/notes/<id>/simplify?force=true   ← bypasses cache and DB, re-runs Ollama

    - If already in memory cache  → return 200 with the cached summary immediately
    - If already done in DB       → load into cache, return 200 immediately
    - Otherwise                   → mark processing, start background thread, return 202

    Frontend polls GET /api/notes/<id> until status == "done".
    """
    user_id, err = _require_auth()
    if err:
        return err

    force = request.args.get("force", "").lower() in ("true", "1", "yes")

    if force:
        # Wipe any cached/stale result so we always regenerate from scratch
        invalidate_cache(note_id)
    else:
        # 1. Memory cache hit — instant return
        if note_id in simplification_cache:
            cached = simplification_cache[note_id]
            supabase.table(NOTES).update({
                "status":     "done",
                "simplified": cached,
            }).eq("id", note_id).eq("user_id", user_id).execute()
            return jsonify({
                "message":    "Retrieved from cache.",
                "status":     "done",
                "simplified": cached,
            }), 200

        # 2. Check DB — maybe it was simplified in a previous server session
        row = get_note_for_user(supabase, note_id, user_id, columns="status,simplified") or {}

        if row.get("status") == "done" and row.get("simplified"):
            simplification_cache[note_id] = row["simplified"]
            return jsonify({
                "message":    "Retrieved from database.",
                "status":     "done",
                "simplified": row["simplified"],
            }), 200

    # 3. Not cached (or force=true) — but first make sure a job for this
    #    note isn't already running (e.g. the student navigated away mid-
    #    simplification and the frontend re-triggered from stale state on
    #    return). Starting a second Ollama thread would waste compute and
    #    race both threads to write the same row — just report "processing"
    #    so the frontend resumes watching the job that's already going.
    current = get_note_for_user(supabase, note_id, user_id, columns="status") or {}
    if current.get("status") == "processing":
        return jsonify({
            "message": "Already in progress — resuming.",
            "status":  "processing",
        }), 202

    supabase.table(NOTES).update({"status": "processing"})\
        .eq("id", note_id).eq("user_id", user_id).execute()

    t = threading.Thread(
        target=_do_simplify,
        args=(note_id, user_id),
        daemon=True,
    )
    t.start()

    return jsonify({
        "message": "Simplification started.",
        "status":  "processing",
    }), 202
