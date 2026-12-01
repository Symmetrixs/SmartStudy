-- ============================================================
--  SmartStudy — Supabase SQL Schema
--  Run this entire file in: Supabase Dashboard → SQL Editor
-- ============================================================

-- ── 1. USERS ─────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS users (
    id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    full_name   TEXT NOT NULL,
    student_id  TEXT NOT NULL UNIQUE,
    email       TEXT NOT NULL UNIQUE,
    password    TEXT NOT NULL,
    faculty     TEXT,
    program     TEXT,
    year        TEXT DEFAULT 'Year 1',
    phone       TEXT,
    created_at  TIMESTAMPTZ DEFAULT NOW(),
    updated_at  TIMESTAMPTZ DEFAULT NOW()
);

-- ── 2. NOTES ─────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS notes (
    id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id     UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    title       TEXT NOT NULL,
    subject     TEXT NOT NULL,
    content     TEXT,                   -- original cleaned text
    simplified  TEXT,                   -- AI-simplified version
    images_json TEXT DEFAULT '[]',      -- JSON array of base64 JPEG page images
    status      TEXT DEFAULT 'new' CHECK (status IN ('new','processing','done','error')),
    file_url    TEXT,                   -- source URL on ULearn
    created_at  TIMESTAMPTZ DEFAULT NOW(),
    updated_at  TIMESTAMPTZ DEFAULT NOW()
);

-- ── 3. QUIZ RESULTS ──────────────────────────────────────────
CREATE TABLE IF NOT EXISTS quiz_results (
    id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id          UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    subject          TEXT NOT NULL,
    quiz_type        TEXT NOT NULL CHECK (quiz_type IN ('mcq','structured')),
    total_questions  INT NOT NULL,
    score            NUMERIC(5,2) NOT NULL,
    total_marks      NUMERIC(5,2) NOT NULL,
    time_seconds     INT DEFAULT 0,
    answers          JSONB DEFAULT '[]',   -- stores selected answers
    created_at       TIMESTAMPTZ DEFAULT NOW()
);

-- ── 4. STUDY SESSIONS ────────────────────────────────────────
CREATE TABLE IF NOT EXISTS study_sessions (
    id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id          UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    title            TEXT NOT NULL,
    subject          TEXT NOT NULL,
    session_date     DATE NOT NULL,
    session_time     TIME NOT NULL,
    duration_hours   NUMERIC(4,1) DEFAULT 1,
    color            TEXT DEFAULT '#1a5fb4',
    notify_reminder  BOOLEAN DEFAULT FALSE,  -- replaces the old email_reminder flag
    reminder_sent    BOOLEAN DEFAULT FALSE,  -- tracks whether the in-app notification has fired
    created_at       TIMESTAMPTZ DEFAULT NOW()
);

-- ── 5. PROGRESS STATS ────────────────────────────────────────
CREATE TABLE IF NOT EXISTS progress_stats (
    id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id           UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE UNIQUE,
    notes_simplified  INT DEFAULT 0,
    quizzes_taken     INT DEFAULT 0,
    study_hours       NUMERIC(6,1) DEFAULT 0,
    streak_days       INT DEFAULT 0,
    updated_at        TIMESTAMPTZ DEFAULT NOW()
);

-- ── 6. NOTIFICATIONS ─────────────────────────────────────────
-- In-app notification system, replacing the unreliable SMTP email reminder
-- approach (university Microsoft 365 tenants were silently filtering mail
-- sent via a personal Gmail SMTP relay). Notifications are generated
-- in-app by the same background scheduler that previously sent emails,
-- and surfaced via a bell icon in the dashboard header.
CREATE TABLE IF NOT EXISTS notifications (
    id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id     UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    title       TEXT NOT NULL,
    message     TEXT NOT NULL,
    type        TEXT DEFAULT 'reminder',   -- 'reminder' | 'system' | 'quiz' | 'note' (extensible)
    link        TEXT,                       -- optional in-app route to navigate to on click (e.g. "scheduler")
    is_read     BOOLEAN DEFAULT FALSE,
    created_at  TIMESTAMPTZ DEFAULT NOW()
);

-- ── INDEXES ──────────────────────────────────────────────────
CREATE INDEX IF NOT EXISTS idx_notes_user            ON notes(user_id);
CREATE INDEX IF NOT EXISTS idx_quiz_user             ON quiz_results(user_id);
CREATE INDEX IF NOT EXISTS idx_sessions_user         ON study_sessions(user_id);
CREATE INDEX IF NOT EXISTS idx_sessions_date         ON study_sessions(session_date);
CREATE INDEX IF NOT EXISTS idx_progress_user         ON progress_stats(user_id);
CREATE INDEX IF NOT EXISTS idx_notifications_user    ON notifications(user_id);
CREATE INDEX IF NOT EXISTS idx_notifications_unread  ON notifications(user_id, is_read);


-- ── AUTO-UPDATE updated_at ────────────────────────────────────
CREATE OR REPLACE FUNCTION update_updated_at()
RETURNS TRIGGER AS $$
BEGIN
    NEW.updated_at = NOW();
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_users_updated_at
    BEFORE UPDATE ON users
    FOR EACH ROW EXECUTE FUNCTION update_updated_at();

CREATE TRIGGER trg_notes_updated_at
    BEFORE UPDATE ON notes
    FOR EACH ROW EXECUTE FUNCTION update_updated_at();

-- ── ROW LEVEL SECURITY (RLS) ──────────────────────────────────
-- Enable RLS on all tables (backend uses service role key, bypasses RLS)
ALTER TABLE users          ENABLE ROW LEVEL SECURITY;
ALTER TABLE notes          ENABLE ROW LEVEL SECURITY;
ALTER TABLE quiz_results   ENABLE ROW LEVEL SECURITY;
ALTER TABLE study_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE progress_stats ENABLE ROW LEVEL SECURITY;
ALTER TABLE notifications  ENABLE ROW LEVEL SECURITY;

-- ============================================================
--  Done! All 6 tables created.
-- ============================================================
