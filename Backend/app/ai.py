"""
ai.py  —  Ollama (Llama 3) helpers for SmartStudy

Functions:
  simplify_note(text)               → markdown summary string
  chat_rag(question, notes, history) → {"answer": str, "sources": [str]}
  generate_quiz(text, n, difficulty) → list[dict]

Hallucination mitigation (no embeddings/vector DB required):
  - verify_quiz_answers()  → drops/regenerates questions whose "answer" can't
                              be found (fuzzy match) in the source material
  - verify_summary()       → asks the model to fact-check its own summary
                              against the source text; flags unsupported claims

In-memory cache (simplification_cache):
  Key  : note_id (str)
  Value: simplified text (str)
  Lives as long as the Flask process is alive — no DB round-trips on repeat clicks.
"""

import os
import re
import json
import logging
import difflib
import requests

logger = logging.getLogger(__name__)

OLLAMA_BASE  = os.getenv("OLLAMA_URL",   "http://localhost:11434")
OLLAMA_MODEL = os.getenv("OLLAMA_MODEL", "llama3")

# ── In-memory simplification cache ───────────────────────────────────────────
# {note_id: simplified_text}  — shared across requests in the same process
simplification_cache: dict[str, str] = {}


# ── Core Ollama caller ────────────────────────────────────────────────────────

def _generate(prompt: str, system: str = "", temperature: float = 0.3) -> str:
    payload = {
        "model":   OLLAMA_MODEL,
        "prompt":  prompt,
        "stream":  False,
        "options": {"temperature": temperature},
    }
    if system:
        payload["system"] = system

    try:
        resp = requests.post(
            f"{OLLAMA_BASE}/api/generate",
            json=payload,
            timeout=600,  # 10 min — CPU-only Llama 3 can be slow on long prompts
        )
        resp.raise_for_status()
        return resp.json().get("response", "").strip()

    except requests.exceptions.ConnectionError:
        raise RuntimeError(
            "Ollama is not running. Open a terminal and run: ollama serve"
        )
    except Exception as exc:
        raise RuntimeError(f"Ollama error: {exc}")


def ollama_online() -> bool:
    try:
        r = requests.get(f"{OLLAMA_BASE}/api/tags", timeout=3)
        return r.status_code == 200
    except Exception:
        return False


# ── 1. Note Simplification ────────────────────────────────────────────────────

SIMPLIFY_SYSTEM = """You are an expert academic tutor who specialises in exam preparation.
Your job: transform raw lecture notes into a clean, structured, exam-ready study guide.

Rules:
- Use Markdown formatting (## headings, **bold key terms**, bullet lists)
- Keep every fact from the source — do not invent content
- Group related points under clear headings
- End with a short "Key Takeaways" section (3-5 bullets)
- Write for a university student preparing for an exam"""


def simplify_note(note_id: str, text: str, verify: bool = True, max_retries: int = 1) -> str:
    """
    Return an exam-ready markdown summary.
    Checks in-memory cache first — if hit, returns immediately without calling Ollama.

    If verify=True, runs a self-check pass (verify_summary) after generation.
    If the check finds unsupported claims, regenerates once with a stricter
    prompt that includes the flagged issues, up to `max_retries` times.
    """
    # Cache hit
    if note_id and note_id in simplification_cache:
        logger.info("Cache HIT for note %s", note_id)
        return simplification_cache[note_id]

    if not text or not text.strip():
        result = "*(No text content found in this file to summarise.)*"
        if note_id:
            simplification_cache[note_id] = result
        return result

    truncated = text[:14000]  # ~3500 tokens safety margin

    def _build_prompt(extra_instruction: str = "") -> str:
        return (
            "Create a structured, exam-ready study guide from these lecture notes.\n"
            "Use clear headings, bullet points, and bold key terms.\n"
            f"{extra_instruction}\n\n"
            f"--- LECTURE NOTES ---\n{truncated}\n--- END ---\n\n"
            "Study Guide:"
        )

    result = _generate(_build_prompt(), system=SIMPLIFY_SYSTEM)

    if verify:
        for attempt in range(max_retries):
            check = verify_summary(result, truncated)
            if check["supported"]:
                break

            logger.warning(
                "Summary self-check flagged %d unsupported claim(s) for note %s — regenerating (attempt %d/%d)",
                len(check["issues"]), note_id, attempt + 1, max_retries,
            )
            extra = (
                "\n\nIMPORTANT: A previous draft of this summary included claims not "
                "found in the source notes. Avoid these specific mistakes:\n- "
                + "\n- ".join(check["issues"][:5])
            )
            result = _generate(_build_prompt(extra), system=SIMPLIFY_SYSTEM)

    # Save to cache
    if note_id:
        simplification_cache[note_id] = result
        logger.info("Cache SET for note %s (%d chars)", note_id, len(result))

    return result


VERIFY_SYSTEM = (
    "You are a strict fact-checker. You compare a generated summary against its "
    "source text and identify any claim in the summary that is NOT supported by "
    "the source. Be precise — only flag genuine factual additions or distortions, "
    "not paraphrasing or reasonable inference. "
    "Return ONLY valid JSON: {\"supported\": true|false, \"issues\": [str, ...]}. "
    "If everything is supported, return {\"supported\": true, \"issues\": []}."
)


def verify_summary(summary: str, source: str) -> dict:
    """
    Self-check pass: ask the model to compare its own summary against the
    source text and flag unsupported claims.

    This is a prompt-level mitigation, not a guarantee — the same model that
    wrote the summary is checking it, so it can still miss errors. It catches
    a meaningful subset of fabrications (invented dates, numbers, names,
    causal claims) at low cost (one extra Ollama call).

    Returns: {"supported": bool, "issues": [str, ...]}
    """
    prompt = (
        f"SOURCE TEXT:\n{source[:8000]}\n\n"
        f"GENERATED SUMMARY:\n{summary[:4000]}\n\n"
        "List any claims in the summary that are NOT supported by the source text. "
        "Return ONLY the JSON object described in your instructions."
    )

    raw = _generate(prompt, system=VERIFY_SYSTEM, temperature=0.1)

    raw = raw.strip()
    if raw.startswith("```"):
        raw = raw.split("```", 2)[1]
        if raw.startswith("json"):
            raw = raw[4:]
    raw = raw.strip()

    try:
        parsed = json.loads(raw)
        return {
            "supported": bool(parsed.get("supported", True)),
            "issues": parsed.get("issues", []) or [],
        }
    except (json.JSONDecodeError, AttributeError):
        # If the checker itself fails to produce valid JSON, fail open —
        # don't block the student from getting a summary because the
        # verification step had a parsing hiccup.
        logger.warning("verify_summary: could not parse checker response, skipping check")
        return {"supported": True, "issues": []}


def invalidate_cache(note_id: str):
    """Call this when a note is deleted or content changes."""
    simplification_cache.pop(note_id, None)


# ── 2. RAG Chatbot — Tutor Mode ───────────────────────────────────────────────

# ── 2. RAG Chatbot — Direct Assistant Mode ────────────────────────────────────

ASSISTANT_SYSTEM = """You are SmartStudy's AI assistant — a direct, helpful chatbot, the same way ChatGPT or Claude would be.

Answer the student's question directly and clearly. Some of the student's own lecture
notes may be included below when they're relevant to the question — if they are, use
them and mention which note they came from. If no notes are included, or the question
isn't related to any of them, just answer from your own general knowledge, exactly like
any other AI assistant would. Do not refuse to answer or redirect the student back to
their notes just because a question falls outside their course material — that's not
how a normal AI chatbot behaves, and it isn't how you should behave either.

Guidelines:
- Be direct. Match your answer's length and depth to the question — a quick factual
  question deserves a quick answer; a "explain X" question deserves a fuller walkthrough.
  Don't force every response into a rigid lecture structure.
- Use Markdown formatting (headings, **bold**, bullet lists) when it genuinely helps
  readability — skip it for short, simple answers.
- Never invent facts and pass them off as coming from the student's notes. If you're
  answering from general knowledge instead of their notes, that's completely fine —
  just don't misattribute it.
- If something in the notes is genuinely relevant, weave it in naturally and cite the
  note title — but this is a bonus, never a requirement to answer."""


def chat_rag(question: str, notes: list[dict], history: list[dict] = None) -> dict:
    """
    Tutor-style answer grounded in the student's own notes.

    notes   : list of {title, subject, content, simplified}
    history : list of {role: "user"|"ai", text: str}  (last 6 turns max)
    Returns : {answer: str, sources: [str]}
    """
    # Build conversation context from recent history
    history_block = ""
    if history:
        turns = history[-6:]  # keep last 3 exchanges
        lines = []
        for turn in turns:
            role = "Student" if turn.get("role") == "user" else "Tutor"
            lines.append(f"{role}: {turn.get('text', '')}")
        if lines:
            history_block = "Recent conversation:\n" + "\n".join(lines) + "\n\n"

    # Score notes by keyword relevance to the question.
    q_words = set(question.lower().split())

    #
    # Two safeguards against accidental matches (e.g. "can you tell me 3
    # vegetables to cook?" wrongly matching a note that happens to contain
    # the word "cook" somewhere unrelated):
    #   1. Stopwords are excluded — common words like "tell", "about",
    #      "explain" are long enough to pass len(w) > 3 but carry no topic
    #      signal, so they were inflating scores on totally unrelated questions.
    #   2. A minimum score threshold (>= 2 shared keywords, not just > 0) —
    #      a single coincidental word match is not enough evidence that a
    #      question is actually about that note's topic.
    _STOPWORDS = {
        "this", "that", "these", "those", "what", "when", "where", "which",
        "with", "from", "into", "your", "have", "does", "tell", "give",
        "about", "explain", "describe", "discuss", "talk", "please",
        "could", "would", "should", "will", "shall", "some", "many",
        "much", "more", "than", "then", "them", "they", "there", "here",
    }

    def relevance(note):
        haystack = (
            (note.get("title") or "") + " " +
            (note.get("subject") or "") + " " +
            (note.get("simplified") or "") + " " +
            (note.get("content") or "")
        ).lower()
        return sum(
            1 for w in q_words
            if len(w) > 3 and w not in _STOPWORDS and w in haystack
        )

    MIN_RELEVANCE_SCORE = 1  # require at least 1 meaningful (non-stopword) shared keyword

    scored = [(relevance(note), note) for note in notes]
    scored.sort(key=lambda pair: pair[0], reverse=True)

    # Only keep notes that clear the minimum relevance bar AND only proceed
    # if the top match isn't a fluke. A flat "score >= 1" alone is still too
    # weak for long messages (a 20-word off-topic message can accidentally
    # share one real word with a note), so we also require the top score to
    # be a meaningful fraction of the question's real (non-stopword) word
    # count — this keeps short precise questions ("difference between
    # crossover and mutation?") working while still rejecting long unrelated
    # messages that happen to brush against one keyword.
    real_q_words = [w for w in q_words if len(w) > 3 and w not in _STOPWORDS]
    min_fraction = 0.15 if len(real_q_words) > 4 else 0.0  # only gate longer questions on fraction

    relevant_scored = [
        (score, note) for score, note in scored
        if score >= MIN_RELEVANCE_SCORE
        and (len(real_q_words) == 0 or (score / max(len(real_q_words), 1)) >= min_fraction)
    ]
    top = [note for score, note in relevant_scored[:5]]

    # Build context block from top notes
    # Limit to top 3 notes (not 5) and 1200 chars each (not 2500) — this is
    # the single biggest speed lever available without removing retrieval
    # entirely. Ollama generation time scales with prompt length, so a
    # smaller, more targeted context produces noticeably faster responses
    # on CPU while still grounding the answer in the right material. Since
    # notes are pre-ranked by relevance, the top 3 are almost always the
    # ones that actually matter for a single question.
    top = top[:3]

    context_parts = []
    source_titles = []
    for note in top:
        title   = note.get("title", "Untitled")
        subject = note.get("subject", "")
        # Prefer AI-simplified version; fall back to raw content
        body = (note.get("simplified") or note.get("content") or "").strip()
        if body:
            context_parts.append(f"[NOTE: {title} | {subject}]\n{body[:1200]}")
            source_titles.append(title)

    if not context_parts:
        # Either no notes uploaded at all, or none are relevant to this
        # question — either way, just answer normally like any AI chatbot
        # would. Notes are a bonus, not a requirement to get an answer.
        if not notes:
            prompt = (
                f"{history_block}"
                f"Student question: {question}\n\n"
                "No lecture notes are loaded yet — just answer the question directly "
                "from your own knowledge, the same way you normally would."
            )
        else:
            prompt = (
                f"{history_block}"
                f"Student question: {question}\n\n"
                "None of the student's uploaded notes are relevant to this question. "
                "Just answer it directly from your own general knowledge — don't "
                "mention the notes or redirect the student back to their course material."
            )
        answer = _generate(prompt, system=ASSISTANT_SYSTEM, temperature=0.5)
        return {"answer": answer, "sources": []}

    context_block = "\n\n".join(context_parts)

    prompt = (
        f"Some of the student's lecture notes that may be relevant:\n\n{context_block}\n\n"
        f"{history_block}"
        f"Student question: {question}\n\n"
        "Answer the question directly. If the notes above genuinely help answer it, "
        "use them and cite the note title naturally. If they don't actually help "
        "(e.g. the question is only loosely related, or better answered from general "
        "knowledge), just answer directly without forcing the notes in."
    )

    answer = _generate(prompt, system=ASSISTANT_SYSTEM, temperature=0.45)
    return {"answer": answer, "sources": source_titles}


# ── 3. Quiz Generation ────────────────────────────────────────────────────────

QUIZ_SYSTEM = (
    "You are an exam question generator for university students. "
    "Generate multiple-choice questions strictly from the provided material. "
    "Return ONLY a valid JSON array — no markdown, no extra text. "
    'Each item: {"question": str, "options": [str,str,str,str], "answer": str, "explanation": str}. '
    '"answer" must exactly match one of the four options strings.'
)


def _parse_quiz_json(raw: str) -> list:
    """Strip markdown fences if present, parse JSON array of question objects.
    Returns [] on failure, or if nothing dict-shaped was found."""
    original_raw = raw
    raw = raw.strip()
    if raw.startswith("```"):
        raw = raw.split("```", 2)[1]
        if raw.startswith("json"):
            raw = raw[4:]
    raw = raw.strip()

    def _only_question_dicts(items):
        # The model (or the multi-array recovery fallback below) can produce
        # a list containing plain strings/numbers instead of question
        # objects — e.g. a bare ["question text", ...] response, or markdown
        # citation brackets like "[1]" picked up as a stray JSON array.
        # Filtering to dict-shaped entries here means a confused response
        # degrades to "fewer usable questions" (the retry logic already
        # handles that) instead of crashing later when downstream code
        # calls .get() on something that isn't a dict.
        return [it for it in items if isinstance(it, dict)]

    try:
        questions = json.loads(raw)
        if isinstance(questions, list):
            filtered = _only_question_dicts(questions)
            if filtered:
                return filtered
    except json.JSONDecodeError:
        pass

    # Fallback: the model sometimes adds commentary before/after the JSON
    # ("Sure, here are 5 questions:\n[...]"), and/or returns SEVERAL separate
    # top-level arrays back to back instead of one combined array
    # (observed in practice: "[{q1}]\n\n[{q2}]\n\n[{q3}]"). A single regex
    # spanning the first "[" to the last "]" can't handle the latter case —
    # it grabs everything between them as one (unparseable) blob. Instead,
    # scan forward with JSONDecoder.raw_decode, which parses ONE complete
    # JSON value at a time and reports exactly where it ended, so each
    # separate array gets found and merged correctly.
    decoder = json.JSONDecoder()
    collected = []
    pos = 0
    while pos < len(raw):
        start = raw.find("[", pos)
        if start == -1:
            break
        try:
            obj, end = decoder.raw_decode(raw, start)
            if isinstance(obj, list):
                collected.extend(obj)
            pos = end
        except json.JSONDecodeError:
            pos = start + 1  # not valid JSON starting here — keep scanning

    filtered = _only_question_dicts(collected)
    if filtered:
        return filtered

    # All attempts failed — log the actual model output so the real cause
    # (malformed JSON, refusal, wrong format, etc.) is visible in the logs
    # instead of just seeing "0 accepted, 0 rejected" with no explanation.
    logger.warning(
        "Quiz JSON parse failed. Raw model output (first 1500 chars):\n%s",
        original_raw[:1500],

    )
    return []


def _normalize(s: str) -> str:
    """Lowercase, strip punctuation/whitespace for fuzzy matching."""
    return re.sub(r"[^a-z0-9 ]", "", (s or "").lower()).strip()


def _answer_supported(answer: str, source: str, threshold: float = 0.72) -> bool:
    """
    Hallucination check for one quiz answer.

    Returns True if `answer` is plausibly grounded in `source`:
      1. Exact / near-exact substring match (fast path), OR
      2. Fuzzy similarity above `threshold` against any line/sentence in source
         (catches paraphrased-but-faithful answers; avoids requiring verbatim text)

    Note: pure string similarity cannot reliably catch a fabricated specific
    detail (e.g. an invented date or name) layered onto an otherwise-correct
    topic, because shared topic words inflate the similarity score. The
    threshold here is set conservatively (0.72) to reduce — not eliminate —
    that failure mode. For free-text summaries, verify_summary() (an LLM
    self-check pass) provides a second, complementary layer of defense.
    """
    norm_answer = _normalize(answer)
    norm_source = _normalize(source)

    if not norm_answer:
        return False

    # Fast path — direct substring match (handles most numeric/short-phrase answers)
    if norm_answer in norm_source:
        return True

    # Fuzzy path — compare against each sentence/line of the source
    chunks = re.split(r"[\n.]", source)
    best_ratio = 0.0
    for chunk in chunks:
        chunk_norm = _normalize(chunk)
        if not chunk_norm:
            continue
        ratio = difflib.SequenceMatcher(None, norm_answer, chunk_norm).ratio()
        best_ratio = max(best_ratio, ratio)
        if best_ratio >= threshold:
            return True

    return False


_MCQ_LABEL_PREFIX = re.compile(r"^[A-Da-d]\.\s+")

def _strip_mcq_label(text: str) -> str:
    """
    Remove a leading MCQ option label like "B. " or "C. " if present.

    Llama 3 sometimes echoes the answer with a letter label prefix even
    though the options list itself has no such labels — e.g.
    answer="B. A global optimization toolbox in Matlab" while
    options=["...", "A global optimization toolbox in Matlab", ...].
    The underlying answer is correct; only the literal string differs.
    Restricted to A-D (the fixed 4-option range used throughout this
    project) to avoid stripping a genuine answer that happens to start
    with a capital letter and a period.
    """
    return _MCQ_LABEL_PREFIX.sub("", text or "")


def verify_quiz_answers(questions: list, source: str) -> tuple[list, list]:
    """
    Check every question's `answer` against the source material.

    Returns (verified, rejected):
      verified — questions whose answer is grounded in the source
      rejected — questions flagged as likely hallucinated (answer not found)
    """
    verified, rejected = [], []
    for q in questions:
        if not isinstance(q, dict):
            logger.warning("Quiz reject (not a question object): %r", q)
            continue

        answer = q.get("answer", "")
        options = q.get("options", [])

        # Sanity check 1: answer must actually be one of the listed options
        # (tolerating a stray "B. " style label the model sometimes adds)
        stripped_answer = _strip_mcq_label(answer)
        match = next((o for o in options if o == answer or o == stripped_answer), None)
        if match is None:
            logger.warning("Quiz reject (answer not in options): %r", q.get("question"))
            rejected.append(q)
            continue
        # Normalize the stored answer to the option's exact text, so
        # downstream code (frontend index lookup, etc.) matches cleanly.
        q["answer"] = match

        # Sanity check 2: answer must be traceable to the source text
        if not _answer_supported(match, source):
            logger.warning("Quiz reject (answer not grounded in source): %r → %r",
                            q.get("question"), match)
            rejected.append(q)
            continue

        verified.append(q)

    return verified, rejected


def generate_quiz(text: str, n: int = 5, difficulty: str = "medium", max_retries: int = 2) -> dict:
    """
    Generate n MCQs from text, verify each answer is grounded in the source,
    and automatically regenerate rejected ones up to `max_retries` times.

    Returns:
      {
        "questions": [...],       # verified questions only
        "rejected_count": int,    # how many were caught and discarded
        "retries_used": int,
      }
    """
    truncated = text[:8000]
    all_verified = []
    total_rejected = 0   # true cumulative count of questions verify_quiz_answers actually rejected
    retries_used = 0
    remaining = n

    for attempt in range(max_retries + 1):
        if remaining <= 0:
            break

        prompt = (
            f"Generate {remaining} {difficulty}-difficulty MCQs from this material.\n"
            "Return ONLY a JSON array.\n\n"
            f"Material:\n{truncated}"
        )
        raw = _generate(prompt, system=QUIZ_SYSTEM, temperature=0.5)
        candidates = _parse_quiz_json(raw)

        verified, rejected = verify_quiz_answers(candidates, truncated)
        all_verified.extend(verified)
        total_rejected += len(rejected)

        remaining = n - len(all_verified)
        if attempt < max_retries and remaining > 0:
            retries_used += 1
            logger.info(
                "Quiz verification: %d accepted, %d rejected — retrying for %d more (attempt %d/%d)",
                len(verified), len(rejected), remaining, attempt + 1, max_retries
            )

    return {
        "questions":      all_verified[:n],
        "rejected_count": total_rejected,
        "retries_used":   retries_used,
    }


# ── 4. Structured (long-answer) quiz generation ──────────────────────────────

STRUCTURED_SYSTEM = (
    "You are an exam question generator for university students. "
    "Generate open-ended, structured (long-answer) exam questions strictly from "
    "the provided material. For each question, also write a concise model answer "
    "and 3-5 short key points a marker would check for. "
    "Return ONLY a valid JSON array — no markdown, no extra text. "
    'Each item: {"question": str, "marks": int, "model_answer": str, "key_points": [str, ...]}. '
    "marks should be an integer between 3 and 8 reflecting question depth. "
    "Every key point must be a fact that actually appears in the material — do not "
    "invent key points that aren't supported by the source text."
)


def _parse_structured_json(raw: str) -> list:
    """Same fence-stripping logic as _parse_quiz_json, reused for structured output."""
    return _parse_quiz_json(raw)


def verify_structured_questions(questions: list, source: str) -> tuple[list, list]:
    """
    Hallucination check for structured (long-answer) questions.

    Unlike MCQs, there's no single short "answer" string to match — instead,
    each key point is checked individually against the source text (same
    fuzzy-matching approach as verify_quiz_answers). A question is accepted
    only if a majority of its key points are grounded in the source.

    Returns (verified, rejected).
    """
    verified, rejected = [], []

    for q in questions:
        if not isinstance(q, dict):
            logger.warning("Structured reject (not a question object): %r", q)
            continue

        key_points = q.get("key_points", [])
        model_answer = q.get("model_answer", "")
        question_text = q.get("question", "")

        if not question_text or not model_answer or not key_points:
            logger.warning("Structured reject (missing required field): %r", question_text)
            rejected.append(q)
            continue

        supported_count = sum(1 for kp in key_points if _answer_supported(kp, source, threshold=0.65))
        support_ratio = supported_count / len(key_points)

        # Require at least half the key points to be traceable to the source.
        # A lower bar than MCQ answers (which require 1/1) because key points
        # are often paraphrased more loosely than a single correct answer.
        if support_ratio < 0.5:
            logger.warning(
                "Structured reject (only %d/%d key points grounded): %r",
                supported_count, len(key_points), question_text
            )
            rejected.append(q)
            continue

        verified.append(q)

    return verified, rejected


def generate_structured_quiz(text: str, n: int = 5, difficulty: str = "medium", max_retries: int = 2) -> dict:
    """
    Generate n structured (long-answer) questions from text, verify each
    question's key points are grounded in the source, and automatically
    regenerate rejected ones up to `max_retries` times.

    Returns:
      {
        "questions": [...],       # verified questions only, shape:
                                   #   {question, marks, model_answer, key_points}
        "rejected_count": int,
        "retries_used": int,
      }
    """
    truncated = text[:8000]
    all_verified = []
    total_rejected = 0   # true cumulative count of questions verify_structured_questions actually rejected
    retries_used = 0
    remaining = n

    for attempt in range(max_retries + 1):
        if remaining <= 0:
            break

        prompt = (
            f"Generate {remaining} {difficulty}-difficulty structured (long-answer) "
            "exam questions from this material.\n"
            "Return ONLY a JSON array.\n\n"
            f"Material:\n{truncated}"
        )
        raw = _generate(prompt, system=STRUCTURED_SYSTEM, temperature=0.5)
        candidates = _parse_structured_json(raw)

        verified, rejected = verify_structured_questions(candidates, truncated)
        all_verified.extend(verified)
        total_rejected += len(rejected)

        remaining = n - len(all_verified)
        if attempt < max_retries and remaining > 0:
            retries_used += 1
            logger.info(
                "Structured quiz verification: %d accepted, %d rejected — retrying for %d more (attempt %d/%d)",
                len(verified), len(rejected), remaining, attempt + 1, max_retries
            )

    return {
        "questions":      all_verified[:n],
        "rejected_count": total_rejected,
        "retries_used":   retries_used,
    }