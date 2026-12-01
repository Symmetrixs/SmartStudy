"""
/api/chatbot  —  Tutor-mode RAG chatbot backed by Ollama Llama 3

GET  /api/chatbot/status  → {ollama: "ok"|"offline", docs_loaded: N}
POST /api/chatbot/chat    → {answer: str, sources: [str]}
"""

import logging
from flask import Blueprint, request, jsonify, session
from app import supabase
from app.models import NOTES
from app.ai import chat_rag, ollama_online

chatbot_bp = Blueprint("chatbot", __name__)
logger     = logging.getLogger(__name__)


def _require_auth():
    user_id = session.get("user_id")
    if not user_id:
        return None, (jsonify({"error": "Not authenticated."}), 401)
    return user_id, None


@chatbot_bp.route("/status", methods=["GET"])
def chatbot_status():
    user_id, err = _require_auth()
    if err:
        return err

    online = ollama_online()

    res  = supabase.table(NOTES)\
        .select("id", count="exact")\
        .eq("user_id", user_id)\
        .execute()
    docs = res.count or 0

    return jsonify({
        "ollama":      "ok" if online else "offline",
        "docs_loaded": docs,
    }), 200


@chatbot_bp.route("/chat", methods=["POST"])
def chatbot_chat():
    """
    Body:
      {
        "message": "What is a genetic algorithm?",
        "history": [{"role":"user","text":"..."}, {"role":"ai","text":"..."}]
      }
    Returns:
      {"answer": "...", "sources": ["[WEEK 05] Lec 05", ...]}
    """
    user_id, err = _require_auth()
    if err:
        return err

    body     = request.get_json() or {}
    question = (body.get("message") or "").strip()
    history  = body.get("history") or []

    if not question:
        return jsonify({"error": "message is required"}), 400

    # Fetch all user's notes for RAG context
    res = supabase.table(NOTES)\
        .select("id,title,subject,content,simplified,file_url")\
        .eq("user_id", user_id)\
        .order("created_at", desc=True)\
        .limit(20)\
        .execute()

    notes = res.data or []

    try:
        result = chat_rag(question, notes, history)
    except RuntimeError as exc:
        logger.error("chat_rag error: %s", exc)
        return jsonify({"error": str(exc)}), 503

    return jsonify(result), 200
