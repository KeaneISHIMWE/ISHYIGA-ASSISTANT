-- Upgrade an existing D1 database. Do not apply this to a database created
-- from the current schema.sql: those CREATE TABLE statements already include
-- these columns, and SQLite has no ADD COLUMN IF NOT EXISTS.
-- Do not run this on production until a D1 export backup is stored.
-- Timestamps are UTC.

ALTER TABLE conversations ADD COLUMN closed_at TEXT;

ALTER TABLE conversations ADD COLUMN close_reason TEXT CHECK (
  close_reason IS NULL OR close_reason IN ('inactivity', 'explicit')
);

ALTER TABLE conversations ADD COLUMN outcome TEXT CHECK (
  outcome IS NULL OR outcome IN ('resolved', 'unresolved', 'escalated', 'unknown')
);

ALTER TABLE conversations ADD COLUMN outcome_recorded_at TEXT;

ALTER TABLE conversations ADD COLUMN outcome_confidence REAL CHECK (
  (
    outcome IS NULL
    AND outcome_confidence IS NULL
    AND outcome_recorded_at IS NULL
  )
  OR (
    outcome IS NOT NULL
    AND outcome_confidence IS NOT NULL
    AND outcome_recorded_at IS NOT NULL
    AND outcome_confidence >= 0
    AND outcome_confidence <= 1
  )
);

ALTER TABLE conversations ADD COLUMN feedback_requested_at TEXT;

ALTER TABLE conversations ADD COLUMN feedback_request_channel TEXT CHECK (
  feedback_request_channel IS NULL
  OR feedback_request_channel IN ('session', 'template')
);

CREATE INDEX IF NOT EXISTS messages_created_at_idx
  ON messages (created_at);

CREATE INDEX IF NOT EXISTS conversations_closed_at_idx
  ON conversations (closed_at);

CREATE INDEX IF NOT EXISTS conversations_outcome_idx
  ON conversations (outcome);


-- Analytics extension. Timestamps are UTC. An existing D1 database does not
-- pick up new columns from CREATE TABLE IF NOT EXISTS; apply
-- migrations/009_analytics.sql to that database after a backup.

CREATE TABLE IF NOT EXISTS analytics_events (
  id TEXT PRIMARY KEY DEFAULT (lower(hex(randomblob(16)))),
  event_type TEXT NOT NULL CHECK (event_type IN (
    'customer_first_interaction',
    'customer_message_received',
    'ai_response_sent',
    'conversation_started',
    'conversation_closed',
    'conversation_escalated',
    'customer_feedback_received',
    'developer_commit',
    'feature_implemented',
    'feature_deployed',
    'system_updated',
    'system_error',
    'report_generated'
  )),
  customer_id TEXT REFERENCES customers(id) ON DELETE CASCADE,
  conversation_id TEXT REFERENCES conversations(id) ON DELETE CASCADE,
  description TEXT NOT NULL,
  metadata TEXT NOT NULL DEFAULT '{}',
  occurred_at TEXT NOT NULL,
  source TEXT NOT NULL,
  idempotency_key TEXT NOT NULL UNIQUE
);

CREATE INDEX IF NOT EXISTS analytics_events_occurred_idx
  ON analytics_events (occurred_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS analytics_events_type_occurred_idx
  ON analytics_events (event_type, occurred_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS analytics_events_customer_idx
  ON analytics_events (customer_id, occurred_at DESC);
CREATE INDEX IF NOT EXISTS analytics_events_conversation_idx
  ON analytics_events (conversation_id, occurred_at DESC);

CREATE TABLE IF NOT EXISTS analytics_jobs (
  id TEXT PRIMARY KEY DEFAULT (lower(hex(randomblob(16)))),
  job_type TEXT NOT NULL,
  payload TEXT NOT NULL DEFAULT '{}',
  status TEXT NOT NULL DEFAULT 'pending' CHECK (
    status IN ('pending', 'running', 'succeeded', 'failed')
  ),
  attempts INTEGER NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  max_attempts INTEGER NOT NULL DEFAULT 5 CHECK (max_attempts > 0),
  next_run_at TEXT NOT NULL,
  last_error TEXT,
  idempotency_key TEXT NOT NULL UNIQUE,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE INDEX IF NOT EXISTS analytics_jobs_due_idx
  ON analytics_jobs (next_run_at)
  WHERE status IN ('pending', 'failed');

CREATE TABLE IF NOT EXISTS faq_groups (
  id TEXT PRIMARY KEY DEFAULT (lower(hex(randomblob(16)))),
  label TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE TABLE IF NOT EXISTS faq_assignments (
  id TEXT PRIMARY KEY DEFAULT (lower(hex(randomblob(16)))),
  message_id TEXT NOT NULL UNIQUE REFERENCES messages(id) ON DELETE CASCADE,
  content_hash TEXT NOT NULL,
  group_id TEXT REFERENCES faq_groups(id) ON DELETE SET NULL,
  normalized_question TEXT NOT NULL,
  clustered_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS faq_assignments_hash_idx
  ON faq_assignments (content_hash);
CREATE INDEX IF NOT EXISTS faq_assignments_group_idx
  ON faq_assignments (group_id, clustered_at DESC);

CREATE TABLE IF NOT EXISTS developer_identities (
  id TEXT PRIMARY KEY DEFAULT (lower(hex(randomblob(16)))),
  git_login TEXT NOT NULL UNIQUE CHECK (git_login = lower(git_login)),
  display_name TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE TABLE IF NOT EXISTS developer_activities (
  id TEXT PRIMARY KEY DEFAULT (lower(hex(randomblob(16)))),
  identity_id TEXT REFERENCES developer_identities(id) ON DELETE SET NULL,
  git_login TEXT NOT NULL CHECK (git_login = lower(git_login)),
  activity_kind TEXT NOT NULL,
  status TEXT NOT NULL,
  repo TEXT NOT NULL,
  sha TEXT,
  pr_number INTEGER,
  branch TEXT,
  title TEXT,
  url TEXT,
  occurred_at TEXT NOT NULL,
  metadata TEXT NOT NULL DEFAULT '{}',
  idempotency_key TEXT NOT NULL UNIQUE,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  CHECK (
    (activity_kind = 'deploy' AND status = 'deployed')
    OR (activity_kind = 'merge' AND status = 'merged')
    OR (activity_kind = 'commit' AND status = 'in_progress')
    OR (activity_kind = 'pull_request' AND status IN ('in_progress', 'unverified'))
  )
);

CREATE INDEX IF NOT EXISTS developer_activities_occurred_idx
  ON developer_activities (occurred_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS developer_activities_login_idx
  ON developer_activities (git_login, occurred_at DESC);

CREATE TABLE IF NOT EXISTS customer_feedback (
  id TEXT PRIMARY KEY DEFAULT (lower(hex(randomblob(16)))),
  conversation_id TEXT NOT NULL UNIQUE REFERENCES conversations(id) ON DELETE CASCADE,
  customer_id TEXT NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
  rating INTEGER NOT NULL CHECK (rating BETWEEN 1 AND 5),
  source TEXT NOT NULL CHECK (source IN ('session', 'template')),
  whatsapp_message_id TEXT NOT NULL UNIQUE,
  received_at TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE INDEX IF NOT EXISTS customer_feedback_received_idx
  ON customer_feedback (received_at DESC);

CREATE TABLE IF NOT EXISTS whatsapp_templates (
  id TEXT PRIMARY KEY DEFAULT (lower(hex(randomblob(16)))),
  name TEXT NOT NULL,
  language TEXT NOT NULL,
  category TEXT,
  meta_id TEXT,
  status TEXT NOT NULL,
  rejected_reason TEXT,
  last_status_at TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  UNIQUE (name, language)
);

CREATE TABLE IF NOT EXISTS whatsapp_template_deliveries (
  id TEXT PRIMARY KEY DEFAULT (lower(hex(randomblob(16)))),
  template_id TEXT REFERENCES whatsapp_templates(id) ON DELETE SET NULL,
  template_name TEXT NOT NULL,
  language TEXT NOT NULL,
  conversation_id TEXT REFERENCES conversations(id) ON DELETE SET NULL,
  customer_id TEXT REFERENCES customers(id) ON DELETE SET NULL,
  whatsapp_message_id TEXT NOT NULL UNIQUE,
  status TEXT NOT NULL CHECK (status IN ('sent', 'delivered', 'read', 'failed')),
  status_at TEXT NOT NULL,
  error_code TEXT,
  metadata TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE INDEX IF NOT EXISTS whatsapp_template_deliveries_status_idx
  ON whatsapp_template_deliveries (status, status_at DESC);

CREATE TABLE IF NOT EXISTS generated_reports (
  id TEXT PRIMARY KEY DEFAULT (lower(hex(randomblob(16)))),
  report_type TEXT NOT NULL,
  period_start_date TEXT NOT NULL,
  period_end_date TEXT NOT NULL,
  range_start_at TEXT NOT NULL,
  range_end_at TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (
    status IN ('pending', 'running', 'ready', 'failed')
  ),
  storage_key TEXT,
  expires_at TEXT,
  requested_by_digits TEXT,
  error TEXT,
  attempts INTEGER NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  CHECK (period_end_date >= period_start_date),
  CHECK (range_end_at > range_start_at)
);

CREATE INDEX IF NOT EXISTS generated_reports_created_idx
  ON generated_reports (created_at DESC, id DESC);

CREATE TABLE IF NOT EXISTS report_download_tokens (
  id TEXT PRIMARY KEY DEFAULT (lower(hex(randomblob(16)))),
  report_id TEXT NOT NULL REFERENCES generated_reports(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE,
  expires_at TEXT NOT NULL,
  used_at TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE INDEX IF NOT EXISTS report_download_tokens_report_idx
  ON report_download_tokens (report_id, expires_at DESC);

CREATE TABLE IF NOT EXISTS report_request_audit (
  id TEXT PRIMARY KEY DEFAULT (lower(hex(randomblob(16)))),
  sender_digits TEXT NOT NULL,
  authorized INTEGER NOT NULL CHECK (authorized IN (0, 1)),
  request_text TEXT,
  report_type TEXT,
  period_start_date TEXT,
  period_end_date TEXT,
  decision TEXT NOT NULL CHECK (decision IN (
    'accepted',
    'rejected_unauthorized',
    'rejected_ambiguous',
    'rejected_invalid',
    'rejected_rate_limited',
    'failed'
  )),
  report_id TEXT REFERENCES generated_reports(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE INDEX IF NOT EXISTS report_request_audit_created_idx
  ON report_request_audit (created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS report_request_audit_sender_idx
  ON report_request_audit (sender_digits, created_at DESC);

INSERT OR IGNORE INTO whatsapp_templates (
  name, language, category, meta_id, status
) VALUES (
  'ishyiga_conversation_satisfaction',
  'en',
  'UTILITY',
  '1526919182610643',
  'PENDING'
);

CREATE TRIGGER IF NOT EXISTS analytics_jobs_set_updated_at
AFTER UPDATE ON analytics_jobs
FOR EACH ROW
WHEN NEW.updated_at = OLD.updated_at
BEGIN
  UPDATE analytics_jobs
  SET updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
  WHERE id = NEW.id;
END;

CREATE TRIGGER IF NOT EXISTS faq_groups_set_updated_at
AFTER UPDATE ON faq_groups
FOR EACH ROW
WHEN NEW.updated_at = OLD.updated_at
BEGIN
  UPDATE faq_groups
  SET updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
  WHERE id = NEW.id;
END;

CREATE TRIGGER IF NOT EXISTS developer_identities_set_updated_at
AFTER UPDATE ON developer_identities
FOR EACH ROW
WHEN NEW.updated_at = OLD.updated_at
BEGIN
  UPDATE developer_identities
  SET updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
  WHERE id = NEW.id;
END;

CREATE TRIGGER IF NOT EXISTS developer_activities_set_updated_at
AFTER UPDATE ON developer_activities
FOR EACH ROW
WHEN NEW.updated_at = OLD.updated_at
BEGIN
  UPDATE developer_activities
  SET updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
  WHERE id = NEW.id;
END;

CREATE TRIGGER IF NOT EXISTS whatsapp_templates_set_updated_at
AFTER UPDATE ON whatsapp_templates
FOR EACH ROW
WHEN NEW.updated_at = OLD.updated_at
BEGIN
  UPDATE whatsapp_templates
  SET updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
  WHERE id = NEW.id;
END;

CREATE TRIGGER IF NOT EXISTS whatsapp_template_deliveries_set_updated_at
AFTER UPDATE ON whatsapp_template_deliveries
FOR EACH ROW
WHEN NEW.updated_at = OLD.updated_at
BEGIN
  UPDATE whatsapp_template_deliveries
  SET updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
  WHERE id = NEW.id;
END;

CREATE TRIGGER IF NOT EXISTS generated_reports_set_updated_at
AFTER UPDATE ON generated_reports
FOR EACH ROW
WHEN NEW.updated_at = OLD.updated_at
BEGIN
  UPDATE generated_reports
  SET updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
  WHERE id = NEW.id;
END;
