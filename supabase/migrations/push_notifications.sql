-- Phone notifications (Web Push) when the inbox has a reply ready to send.
--
-- push_subscriptions: one row per phone/browser where an admin turned on
--   notifications in Caixa de Entrada.
-- inbox_suggestions.notified_at: when a reply suggestion was announced, so
--   each one is announced once. Replies prepared at night wait until morning.
-- inbox_settings.vapid_*: the app's Web Push key pair, created on first use.

BEGIN;

CREATE TABLE IF NOT EXISTS push_subscriptions (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id     text NOT NULL,
  endpoint    text NOT NULL UNIQUE,
  p256dh      text NOT NULL,
  auth        text NOT NULL,
  user_agent  text,
  created_at  timestamptz NOT NULL DEFAULT now(),
  last_used_at timestamptz
);
ALTER TABLE push_subscriptions ENABLE ROW LEVEL SECURITY;

ALTER TABLE inbox_suggestions ADD COLUMN IF NOT EXISTS notified_at timestamptz;
-- Everything already there counts as announced: no flood on the first run.
UPDATE inbox_suggestions SET notified_at = now() WHERE notified_at IS NULL;
CREATE INDEX IF NOT EXISTS inbox_suggestions_to_notify
  ON inbox_suggestions (created_at) WHERE notified_at IS NULL AND status = 'pending' AND kind = 'reply';

ALTER TABLE inbox_settings ADD COLUMN IF NOT EXISTS vapid_public_key text;
ALTER TABLE inbox_settings ADD COLUMN IF NOT EXISTS vapid_private_key text;
ALTER TABLE inbox_settings ADD COLUMN IF NOT EXISTS notify_from_hour int NOT NULL DEFAULT 8;
ALTER TABLE inbox_settings ADD COLUMN IF NOT EXISTS notify_until_hour int NOT NULL DEFAULT 22;

COMMIT;

-- Who may turn notifications on (by login email). For now only António.
ALTER TABLE inbox_settings ADD COLUMN IF NOT EXISTS notify_emails text[] NOT NULL DEFAULT '{antonioantunes831@gmail.com}';
ALTER TABLE push_subscriptions ADD COLUMN IF NOT EXISTS email text;
