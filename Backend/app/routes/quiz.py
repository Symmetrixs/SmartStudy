import logging

from flask import Blueprint, request, jsonify, session
from app import supabase
from app.models import QUIZ_RESULTS, NOTES, get_note_for_user
from app.ai import generate_quiz, generate_structured_quiz
# Reused so a freshly-uploaded note (no "content"/"simplified" yet) can still
# be quizzed on immediately — extracts straight from the stored file instead
# of requiring the student to run "Simplify" first.
from app.routes.notes import _extract_text

quiz_bp = Blueprint("quiz", __name__)
logger  = logging.getLogger(__name__)


def _require_auth():
    user_id = session.get("user_id")
    if not user_id:
        return None, (jsonify({"error": "Not authenticated."}), 401)
    return user_id, None


@quiz_bp.route("/generate", methods=["POST"])
def generate():
    """
    POST /api/quiz/generate
    Body: {
      "subject": "BAXU2213 Software Engineering",   # OR "note_id": "..."
      "n": 5,
      "difficulty": "medium",
      "question_type": "mcq" | "structured"          # defaults to "mcq"
    }

    Generates questions from the student's own course material, verifies
    each one is grounded in the source text, and automatically regenerates
    rejected questions up to 2 retries.

    "mcq"        → {question, options, answer, explanation}
                   answer verified via exact/fuzzy match against source
    "structured" → {question, marks, model_answer, key_points}
                   key points verified individually; question accepted if
                   at least half are grounded in the source

    Using "subject" pulls and combines all of the student's notes for that
    subject (preferring AI-simplified versions where available) — this
    matches the Quiz Generator UI, which lets the student pick a subject
    rather than a single note.
    """
    user_id, err = _require_auth()
    if err:
        return err

    body          = request.get_json() or {}
    subject       = (body.get("subject") or "").strip()
    note_id       = body.get("note_id")
    n             = int(body.get("n", 5))
    difficulty    = body.get("difficulty", "medium")
    question_type = (body.get("question_type") or "mcq").strip().lower()

    if question_type not in ("mcq", "structured"):
        return jsonify({"error": "question_type must be 'mcq' or 'structured'"}), 400

    if not subject and not note_id:
        return jsonify({"error": "subject or note_id is required"}), 400

    note_titles = []

    if note_id:
        # Single-note mode (kept for backward compatibility / direct use) —
        # also how Quiz Generator's "Upload a file" quick-start path works:
        # a note that was just uploaded has neither "simplified" nor
        # "content" populated yet, so fall back to extracting text straight
        # from the stored file rather than forcing the student to run
        # "Simplify" first just to generate a quiz.
        note = get_note_for_user(supabase, note_id, user_id, columns="content,simplified,title,file_url")

        if not note:
            return jsonify({"error": "Note not found."}), 404

        source_text = (note.get("simplified") or note.get("content") or "").strip()
        if not source_text:
            source_text = _extract_text(note).strip()
        note_titles = [note.get("title")] if note.get("title") else []

    else:
        # Subject mode — combine all the student's notes for this subject.
        # Prefer simplified (cleaner, already condensed) text per note;
        # fall back to raw content. Cap total combined length so the
        # Ollama prompt stays a reasonable size.
        res = supabase.table(NOTES)\
            .select("content,simplified,title,subject")\
            .eq("user_id", user_id)\
            .eq("subject", subject)\
            .order("created_at", desc=True)\
            .execute()

        notes = res.data or []
        if not notes:
            return jsonify({"error": f"No notes found for subject '{subject}'."}), 404

        MAX_COMBINED = 10000  # keep combined prompt size reasonable for CPU inference

        def _chunk_for(note, text):
            return f"[{note.get('title', 'Untitled')}]\n{text}"

        # Two passes: simplified notes first (shorter, higher-quality, and
        # exactly what the user deliberately prepared with "Simplify"),
        # then raw unsimplified content filling any remaining budget.
        # Without this priority order, a single oversized RAW note that
        # happened to sort first (by created_at) could consume the entire
        # budget and crowd out a perfectly good simplified note later in
        # the list — unrelated to which note is actually better material.
        simplified_notes  = [n for n in notes if (n.get("simplified") or "").strip()]
        unsimplified_notes = [n for n in notes if not (n.get("simplified") or "").strip()
                                                  and (n.get("content") or "").strip()]

        parts, note_titles_local = [], []
        total_len = 0

        for note in simplified_notes + unsimplified_notes:
            body_text = (note.get("simplified") or note.get("content") or "").strip()
            chunk = _chunk_for(note, body_text)
            if total_len + len(chunk) > MAX_COMBINED:
                continue  # skip this note, but keep checking the rest
            parts.append(chunk)
            note_titles_local.append(note.get("title"))
            total_len += len(chunk)

        # Nothing fit at all (e.g. the subject's only note is a single huge
        # unsimplified file) — rather than fail outright, truncate the
        # shortest available note so there's still SOMETHING to quiz from.
        if not parts:
            candidates = simplified_notes + unsimplified_notes
            if candidates:
                shortest = min(
                    candidates,
                    key=lambda n: len((n.get("simplified") or n.get("content") or ""))
                )
                body_text = (shortest.get("simplified") or shortest.get("content") or "").strip()
                room = MAX_COMBINED - len(_chunk_for(shortest, ""))
                if room > 200:
                    parts.append(_chunk_for(shortest, body_text[:room]))
                    note_titles_local.append(shortest.get("title"))

        note_titles.extend(note_titles_local)
        source_text = "\n\n".join(parts).strip()

    if not source_text:
        return jsonify({
            "error": "No usable text content found. Try simplifying your notes with AI first."
        }), 400

    try:
        if question_type == "structured":
            result = generate_structured_quiz(source_text, n=n, difficulty=difficulty)
        else:
            result = generate_quiz(source_text, n=n, difficulty=difficulty)
    except RuntimeError as exc:
        logger.error("Quiz generation failed: %s", exc)
        return jsonify({"error": str(exc)}), 503

    return jsonify({
        "questions":      result["questions"],
        "rejected_count": result["rejected_count"],
        "retries_used":   result["retries_used"],
        "note_titles":    note_titles,
        "question_type":  question_type,
    }), 200


@quiz_bp.route("/results", methods=["GET"])
def list_results():
    user_id, err = _require_auth()
    if err: return err

    res = supabase.table(QUIZ_RESULTS)\
        .select("*")\
        .eq("user_id", user_id)\
        .order("created_at", desc=True)\
        .execute()

    return jsonify({"results": res.data}), 200


@quiz_bp.route("/results", methods=["POST"])
def save_result():
    """Save a completed quiz result."""
    user_id, err = _require_auth()
    if err: return err

    data = request.get_json()

    required = ["subject", "quiz_type", "total_questions", "score"]
    for field in required:
        if field not in data:
            return jsonify({"error": f"Missing field: {field}"}), 400

    res = supabase.table(QUIZ_RESULTS).insert({
        "user_id":         user_id,
        "subject":         data["subject"],
        "quiz_type":       data["quiz_type"],       # "mcq" | "structured"
        "total_questions": data["total_questions"],
        "score":           data["score"],            # numeric score
        "total_marks":     data.get("total_marks", data["total_questions"]),
        "time_seconds":    data.get("time_seconds", 0),
        "answers":         data.get("answers", []),  # JSON array of answers
    }).execute()

    # Update progress stats after quiz
    _update_quiz_count(user_id)

    return jsonify({"result": res.data[0]}), 201


@quiz_bp.route("/results/<result_id>", methods=["DELETE"])
def delete_result(result_id):
    user_id, err = _require_auth()
    if err: return err

    supabase.table(QUIZ_RESULTS)\
        .delete()\
        .eq("id", result_id)\
        .eq("user_id", user_id)\
        .execute()

    return jsonify({"message": "Result deleted."}), 200


def _update_quiz_count(user_id: str):
    """Increment quizzes_taken in progress_stats."""
    from app.models import PROGRESS_STATS
    existing = supabase.table(PROGRESS_STATS)\
        .select("id, quizzes_taken")\
        .eq("user_id", user_id)\
        .execute()

    if existing.data:
        row = existing.data[0]
        supabase.table(PROGRESS_STATS)\
            .update({"quizzes_taken": row["quizzes_taken"] + 1})\
            .eq("id", row["id"])\
            .execute()
    else:
        supabase.table(PROGRESS_STATS).insert({
            "user_id":      user_id,
            "quizzes_taken": 1,
            "notes_simplified": 0,
            "study_hours":  0,
            "streak_days":  0,
        }).execute()