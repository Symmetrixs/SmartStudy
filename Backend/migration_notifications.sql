-- Run this in your Supabase SQL editor to switch from the email-based
-- reminder system to in-app notifications.
--
-- Safe to run on an existing database that already has the
-- email_reminder/reminder_sent columns from the earlier migration.

-- 1. Create the notifications table
CREATE TABLE IF NOT EXISTS notifications (
    id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id     UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    title       TEXT NOT NULL,
    message     TEXT NOT NULL,
    type        TEXT DEFAULT 'reminder',
    link        TEXT,
    is_read     BOOLEAN DEFAULT FALSE,
    created_at  TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_notifications_user   ON notifications(user_id);
CREATE INDEX IF NOT EXISTS idx_notifications_unread ON notifications(user_id, is_read);

-- 2. Rename email_reminder -> notify_reminder on study_sessions
--    (keeps the same boolean meaning: "should this session trigger a
--    reminder", just no longer tied to email specifically)
ALTER TABLE study_sessions
RENAME COLUMN email_reminder TO notify_reminder;

-- 3. reminder_sent already exists from the previous migration — no change
--    needed, it's reused as-is to track whether the in-app notification
--    has already been created for a given session.

-- 4. Enable RLS on notifications, matching the pattern used by your other
--    user-owned tables (adjust/remove if you're not using RLS policies)
ALTER TABLE notifications ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users can view their own notifications" ON notifications;
CREATE POLICY "Users can view their own notifications"
    ON notifications FOR SELECT
    USING (auth.uid() = user_id);

DROP POLICY IF EXISTS "Users can update their own notifications" ON notifications;
CREATE POLICY "Users can update their own notifications"
    ON notifications FOR UPDATE
    USING (auth.uid() = user_id);
