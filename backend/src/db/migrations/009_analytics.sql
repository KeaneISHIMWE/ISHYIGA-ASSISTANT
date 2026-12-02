-- Analytics columns and tables. Timestamps are UTC (TIMESTAMPTZ).
-- Do not apply this to the hosted database until a backup is stored.
-- Customer and assistant message text stays in messages. analytics_events is
-- for the other event types and for webhook idempotency.

ALTER TABLE customers
  ADD COLUMN IF NOT EXISTS whatsapp_digits TEXT;

CREATE INDEX IF NOT EXISTS customers_whatsapp_digits_idx
  ON customers (whatsapp_digits);

ALTER TABLE conversations
  ADD COLUMN IF NOT EXISTS closed_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS close_reason TEXT,
  ADD COLUMN IF NOT EXISTS outcome TEXT,
  ADD COLUMN IF NOT EXISTS outcome_confidence NUMERIC(4, 3),
  ADD COLUMN IF NOT EXISTS outcome_recorded_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS feedback_requested_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS feedback_request_channel TEXT;

ALTER TABLE conversations
  DROP CONSTRAINT IF EXISTS conversations_close_reason_chk;
ALTER TABLE conversations
  ADD CONSTRAINT conversations_close_reason_chk
  CHECK (close_reason IS NULL OR close_reason IN ('inactivity', 'explicit'));

ALTER TABLE conversations
  DROP CONSTRAINT IF EXISTS conversations_outcome_chk;
ALTER TABLE conversations
  ADD CONSTRAINT conversations_outcome_chk
  CHECK (outcome IS NULL OR outcome IN ('resolved', 'unresolved', 'escalated', 'unknown'));

ALTER TABLE conversations
  DROP CONSTRAINT IF EXISTS conversations_feedback_channel_chk;
ALTER TABLE conversations
  ADD CONSTRAINT conversations_feedback_channel_chk
  CHECK (
    feedback_request_channel IS NULL
    OR feedback_request_channel IN ('session', 'template')
  );

ALTER TABLE conversations
  DROP CONSTRAINT IF EXISTS conversations_outcome_recorded_chk;
ALTER TABLE conversations
  ADD CONSTRAINT conversations_outcome_recorded_chk
  CHECK (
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

CREATE INDEX IF NOT EXISTS messages_created_at_idx
  ON messages (created_at);

CREATE INDEX IF NOT EXISTS conversations_closed_at_idx
  ON conversations (closed_at);

CREATE INDEX IF NOT EXISTS conversations_outcome_idx
  ON conversations (outcome);

CREATE TABLE IF NOT EXISTS analytics_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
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
  customer_id UUID REFERENCES customers(id) ON DELETE CASCADE,
  conversation_id UUID REFERENCES conversations(id) ON DELETE CASCADE,
  description TEXT NOT NULL,
  metadata TEXT NOT NULL DEFAULT '{}',
  occurred_at TIMESTAMPTZ NOT NULL,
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
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  job_type TEXT NOT NULL,
  payload TEXT NOT NULL DEFAULT '{}',
  status TEXT NOT NULL DEFAULT 'pending' CHECK (
    status IN ('pending', 'running', 'succeeded', 'failed')
  ),
  attempts INTEGER NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  max_attempts INTEGER NOT NULL DEFAULT 5 CHECK (max_attempts > 0),
  next_run_at TIMESTAMPTZ NOT NULL,
  last_error TEXT,
  idempotency_key TEXT NOT NULL UNIQUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS analytics_jobs_due_idx
  ON analytics_jobs (next_run_at)
  WHERE status IN ('pending', 'failed');

CREATE TABLE IF NOT EXISTS faq_groups (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  label TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS faq_assignments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  message_id UUID NOT NULL UNIQUE REFERENCES messages(id) ON DELETE CASCADE,
  content_hash TEXT NOT NULL,
  group_id UUID REFERENCES faq_groups(id) ON DELETE SET NULL,
  normalized_question TEXT NOT NULL,
  clustered_at TIMESTAMPTZ NOT NULL
);

CREATE INDEX IF NOT EXISTS faq_assignments_hash_idx
  ON faq_assignments (content_hash);
CREATE INDEX IF NOT EXISTS faq_assignments_group_idx
  ON faq_assignments (group_id, clustered_at DESC);

CREATE TABLE IF NOT EXISTS developer_identities (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  git_login TEXT NOT NULL UNIQUE CHECK (git_login = lower(git_login)),
  display_name TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS developer_activities (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  identity_id UUID REFERENCES developer_identities(id) ON DELETE SET NULL,
  git_login TEXT NOT NULL CHECK (git_login = lower(git_login)),
  activity_kind TEXT NOT NULL,
  status TEXT NOT NULL,
  repo TEXT NOT NULL,
  sha TEXT,
  pr_number INTEGER,
  branch TEXT,
  title TEXT,
  url TEXT,
  occurred_at TIMESTAMPTZ NOT NULL,
  metadata TEXT NOT NULL DEFAULT '{}',
  idempotency_key TEXT NOT NULL UNIQUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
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
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  conversation_id UUID NOT NULL UNIQUE REFERENCES conversations(id) ON DELETE CASCADE,
  customer_id UUID NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
  rating INTEGER NOT NULL CHECK (rating BETWEEN 1 AND 5),
  source TEXT NOT NULL CHECK (source IN ('session', 'template')),
  whatsapp_message_id TEXT NOT NULL UNIQUE,
  received_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS customer_feedback_received_idx
  ON customer_feedback (received_at DESC);

CREATE TABLE IF NOT EXISTS whatsapp_templates (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL,
  language TEXT NOT NULL,
  category TEXT,
  meta_id TEXT,
  status TEXT NOT NULL,
  rejected_reason TEXT,
  last_status_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (name, language)
);

CREATE TABLE IF NOT EXISTS whatsapp_template_deliveries (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  template_id UUID REFERENCES whatsapp_templates(id) ON DELETE SET NULL,
  template_name TEXT NOT NULL,
  language TEXT NOT NULL,
  conversation_id UUID REFERENCES conversations(id) ON DELETE SET NULL,
  customer_id UUID REFERENCES customers(id) ON DELETE SET NULL,
  whatsapp_message_id TEXT NOT NULL UNIQUE,
  status TEXT NOT NULL CHECK (status IN ('sent', 'delivered', 'read', 'failed')),
  status_at TIMESTAMPTZ NOT NULL,
  error_code TEXT,
  metadata TEXT NOT NULL DEFAULT '{}',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS whatsapp_template_deliveries_status_idx
  ON whatsapp_template_deliveries (status, status_at DESC);

CREATE TABLE IF NOT EXISTS generated_reports (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  report_type TEXT NOT NULL,
  period_start_date TEXT NOT NULL,
  period_end_date TEXT NOT NULL,
  range_start_at TIMESTAMPTZ NOT NULL,
  range_end_at TIMESTAMPTZ NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (
    status IN ('pending', 'running', 'ready', 'failed')
  ),
  storage_key TEXT,
  expires_at TIMESTAMPTZ,
  requested_by_digits TEXT,
  error TEXT,
  attempts INTEGER NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK (period_end_date >= period_start_date),
  CHECK (range_end_at > range_start_at)
);

CREATE INDEX IF NOT EXISTS generated_reports_created_idx
  ON generated_reports (created_at DESC, id DESC);

CREATE TABLE IF NOT EXISTS report_download_tokens (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  report_id UUID NOT NULL REFERENCES generated_reports(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE,
  expires_at TIMESTAMPTZ NOT NULL,
  used_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS report_download_tokens_report_idx
  ON report_download_tokens (report_id, expires_at DESC);

CREATE TABLE IF NOT EXISTS report_request_audit (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  sender_digits TEXT NOT NULL,
  authorized BOOLEAN NOT NULL,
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
  report_id UUID REFERENCES generated_reports(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS report_request_audit_created_idx
  ON report_request_audit (created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS report_request_audit_sender_idx
  ON report_request_audit (sender_digits, created_at DESC);

INSERT INTO whatsapp_templates (
  name, language, category, meta_id, status
) VALUES (
  'ishyiga_conversation_satisfaction',
  'en',
  'UTILITY',
  '1526919182610643',
  'PENDING'
) ON CONFLICT (name, language) DO NOTHING;

DROP TRIGGER IF EXISTS analytics_jobs_set_updated_at ON analytics_jobs;
CREATE TRIGGER analytics_jobs_set_updated_at
  BEFORE UPDATE ON analytics_jobs
  FOR EACH ROW
  EXECUTE FUNCTION set_updated_at();

DROP TRIGGER IF EXISTS faq_groups_set_updated_at ON faq_groups;
CREATE TRIGGER faq_groups_set_updated_at
  BEFORE UPDATE ON faq_groups
  FOR EACH ROW
  EXECUTE FUNCTION set_updated_at();

DROP TRIGGER IF EXISTS developer_identities_set_updated_at ON developer_identities;
CREATE TRIGGER developer_identities_set_updated_at
  BEFORE UPDATE ON developer_identities
  FOR EACH ROW
  EXECUTE FUNCTION set_updated_at();

DROP TRIGGER IF EXISTS developer_activities_set_updated_at ON developer_activities;
CREATE TRIGGER developer_activities_set_updated_at
  BEFORE UPDATE ON developer_activities
  FOR EACH ROW
  EXECUTE FUNCTION set_updated_at();

DROP TRIGGER IF EXISTS whatsapp_templates_set_updated_at ON whatsapp_templates;
CREATE TRIGGER whatsapp_templates_set_updated_at
  BEFORE UPDATE ON whatsapp_templates
  FOR EACH ROW
  EXECUTE FUNCTION set_updated_at();

DROP TRIGGER IF EXISTS whatsapp_template_deliveries_set_updated_at ON whatsapp_template_deliveries;
CREATE TRIGGER whatsapp_template_deliveries_set_updated_at
  BEFORE UPDATE ON whatsapp_template_deliveries
  FOR EACH ROW
  EXECUTE FUNCTION set_updated_at();

DROP TRIGGER IF EXISTS generated_reports_set_updated_at ON generated_reports;
CREATE TRIGGER generated_reports_set_updated_at
  BEFORE UPDATE ON generated_reports
  FOR EACH ROW
  EXECUTE FUNCTION set_updated_at();
