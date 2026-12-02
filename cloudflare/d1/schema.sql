PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS customers (
  id TEXT PRIMARY KEY DEFAULT (lower(hex(randomblob(16)))),
  whatsapp_number TEXT NOT NULL UNIQUE,
  whatsapp_digits TEXT,
  name TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE TABLE IF NOT EXISTS conversations (
  id TEXT PRIMARY KEY DEFAULT (lower(hex(randomblob(16)))),
  customer_id TEXT NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'closed')),
  summary TEXT,
  summary_updated_at TEXT,
  last_activity_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  registration_ticket_id TEXT,
  registration_ticket_at TEXT,
  closed_at TEXT,
  close_reason TEXT CHECK (
    close_reason IS NULL OR close_reason IN ('inactivity', 'explicit')
  ),
  outcome TEXT CHECK (
    outcome IS NULL OR outcome IN ('resolved', 'unresolved', 'escalated', 'unknown')
  ),
  outcome_confidence REAL,
  outcome_recorded_at TEXT,
  feedback_requested_at TEXT,
  feedback_request_channel TEXT CHECK (
    feedback_request_channel IS NULL
    OR feedback_request_channel IN ('session', 'template')
  ),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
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
  )
);

CREATE TABLE IF NOT EXISTS messages (
  id TEXT PRIMARY KEY DEFAULT (lower(hex(randomblob(16)))),
  conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  whatsapp_message_id TEXT UNIQUE,
  sender_type TEXT NOT NULL CHECK (sender_type IN ('customer', 'assistant', 'system')),
  message TEXT NOT NULL,
  message_type TEXT NOT NULL DEFAULT 'text',
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE INDEX IF NOT EXISTS customers_whatsapp_digits_idx
  ON customers (whatsapp_digits);

CREATE INDEX IF NOT EXISTS conversations_customer_id_idx
  ON conversations (customer_id);

CREATE UNIQUE INDEX IF NOT EXISTS conversations_one_open_per_customer_idx
  ON conversations (customer_id)
  WHERE status = 'open';

CREATE INDEX IF NOT EXISTS conversations_last_activity_idx
  ON conversations (last_activity_at DESC);

CREATE INDEX IF NOT EXISTS messages_conversation_created_at_idx
  ON messages (conversation_id, created_at DESC);

CREATE INDEX IF NOT EXISTS messages_created_at_idx
  ON messages (created_at);

CREATE INDEX IF NOT EXISTS conversations_closed_at_idx
  ON conversations (closed_at);

CREATE INDEX IF NOT EXISTS conversations_outcome_idx
  ON conversations (outcome);

CREATE TABLE IF NOT EXISTS studio_users (
  id TEXT PRIMARY KEY DEFAULT (lower(hex(randomblob(16)))),
  name TEXT NOT NULL,
  email TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  phone TEXT,
  role TEXT NOT NULL CHECK (role IN ('ADMIN', 'CONTRIBUTOR')),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE TABLE IF NOT EXISTS studio_contributions (
  id TEXT PRIMARY KEY DEFAULT (lower(hex(randomblob(16)))),
  contributor_id TEXT NOT NULL REFERENCES studio_users(id) ON DELETE RESTRICT,
  type TEXT NOT NULL CHECK (
    type IN ('SYSTEM_PROMPT', 'QUESTION_ANSWER', 'FEATURE_WORKFLOW', 'TROUBLESHOOTING')
  ),
  title TEXT NOT NULL,
  question TEXT,
  answer TEXT,
  system_prompt TEXT,
  feature TEXT,
  module TEXT,
  description TEXT,
  steps TEXT,
  symptoms TEXT,
  cause TEXT,
  solution TEXT,
  escalate_when TEXT,
  priority TEXT,
  notes TEXT,
  attachment_note TEXT,
  encountered TEXT,
  status TEXT NOT NULL DEFAULT 'PENDING' CHECK (
    status IN ('PENDING', 'UNDER_REVIEW', 'APPROVED', 'REJECTED', 'NEEDS_REVISION', 'ADDED_TO_AI')
  ),
  admin_notes TEXT,
  reviewed_by TEXT REFERENCES studio_users(id) ON DELETE SET NULL,
  reviewed_at TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE TABLE IF NOT EXISTS studio_knowledge (
  id TEXT PRIMARY KEY DEFAULT (lower(hex(randomblob(16)))),
  contribution_id TEXT NOT NULL UNIQUE REFERENCES studio_contributions(id) ON DELETE RESTRICT,
  title TEXT NOT NULL,
  content TEXT NOT NULL,
  category TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1,
  created_by TEXT REFERENCES studio_users(id) ON DELETE SET NULL,
  approved_by TEXT REFERENCES studio_users(id) ON DELETE SET NULL,
  approved_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE TABLE IF NOT EXISTS studio_prompt_versions (
  id TEXT PRIMARY KEY DEFAULT (lower(hex(randomblob(16)))),
  contribution_id TEXT REFERENCES studio_contributions(id) ON DELETE SET NULL,
  name TEXT NOT NULL,
  content TEXT NOT NULL,
  version INTEGER NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('APPROVED', 'CURRENT', 'ARCHIVED')),
  created_by TEXT REFERENCES studio_users(id) ON DELETE SET NULL,
  approved_by TEXT REFERENCES studio_users(id) ON DELETE SET NULL,
  admin_notes TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  UNIQUE (name, version)
);

CREATE TABLE IF NOT EXISTS studio_audit_logs (
  id TEXT PRIMARY KEY DEFAULT (lower(hex(randomblob(16)))),
  user_id TEXT REFERENCES studio_users(id) ON DELETE SET NULL,
  action TEXT NOT NULL,
  resource_type TEXT NOT NULL,
  resource_id TEXT,
  metadata TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE TABLE IF NOT EXISTS ai_studio_otps (
  id TEXT PRIMARY KEY DEFAULT (lower(hex(randomblob(16)))),
  customer_id TEXT NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
  otp_hash TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  verified_at TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE TABLE IF NOT EXISTS ai_studio_corrections (
  id TEXT PRIMARY KEY DEFAULT (lower(hex(randomblob(16)))),
  customer_id TEXT NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
  conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  message_id TEXT NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
  original_user_question TEXT NOT NULL DEFAULT '',
  original_ai_response TEXT NOT NULL,
  original_correction TEXT NOT NULL,
  normalized_correction TEXT NOT NULL,
  explanation TEXT NOT NULL DEFAULT '',
  source_language TEXT NOT NULL DEFAULT 'en',
  status TEXT NOT NULL DEFAULT 'PENDING_REVIEW' CHECK (
    status IN (
      'PENDING_REVIEW', 'APPROVED', 'REJECTED', 'NEEDS_CLARIFICATION', 'OUTDATED', 'ARCHIVED'
    )
  ),
  personal INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  UNIQUE (customer_id, message_id)
);

CREATE TABLE IF NOT EXISTS ai_studio_memories (
  id TEXT PRIMARY KEY DEFAULT (lower(hex(randomblob(16)))),
  customer_id TEXT NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
  memory_type TEXT NOT NULL DEFAULT 'context',
  memory_content TEXT NOT NULL,
  source_message_id TEXT REFERENCES messages(id) ON DELETE SET NULL,
  source_correction_id TEXT REFERENCES ai_studio_corrections(id) ON DELETE SET NULL,
  confidence REAL NOT NULL DEFAULT 0.500,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE TABLE IF NOT EXISTS ai_studio_knowledge (
  id TEXT PRIMARY KEY DEFAULT (lower(hex(randomblob(16)))),
  title TEXT NOT NULL,
  description TEXT NOT NULL,
  category TEXT NOT NULL DEFAULT 'General Knowledge',
  original_content TEXT NOT NULL,
  normalized_content TEXT NOT NULL,
  source_correction_id TEXT REFERENCES ai_studio_corrections(id) ON DELETE SET NULL,
  knowledge_scope TEXT NOT NULL DEFAULT 'global',
  confidence REAL NOT NULL DEFAULT 0.500,
  verification_status TEXT NOT NULL DEFAULT 'PENDING_REVIEW' CHECK (
    verification_status IN (
      'PENDING_REVIEW', 'APPROVED', 'REJECTED', 'NEEDS_CLARIFICATION', 'OUTDATED', 'ARCHIVED'
    )
  ),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  expires_at TEXT
);

CREATE TABLE IF NOT EXISTS ai_studio_reviews (
  id TEXT PRIMARY KEY DEFAULT (lower(hex(randomblob(16)))),
  knowledge_id TEXT NOT NULL REFERENCES ai_studio_knowledge(id) ON DELETE CASCADE,
  reviewer_id TEXT,
  decision TEXT NOT NULL,
  review_notes TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE TABLE IF NOT EXISTS ai_studio_audit_logs (
  id TEXT PRIMARY KEY DEFAULT (lower(hex(randomblob(16)))),
  action TEXT NOT NULL,
  actor_id TEXT,
  entity_type TEXT NOT NULL,
  entity_id TEXT,
  previous_value TEXT,
  new_value TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE INDEX IF NOT EXISTS studio_contributions_contributor_idx
  ON studio_contributions (contributor_id, created_at DESC);
CREATE INDEX IF NOT EXISTS studio_contributions_status_idx
  ON studio_contributions (status, created_at DESC);
CREATE INDEX IF NOT EXISTS studio_contributions_type_idx
  ON studio_contributions (type);
CREATE INDEX IF NOT EXISTS studio_knowledge_category_idx
  ON studio_knowledge (category, approved_at DESC);
CREATE INDEX IF NOT EXISTS studio_prompt_versions_name_idx
  ON studio_prompt_versions (name, version DESC);
CREATE INDEX IF NOT EXISTS studio_audit_logs_created_idx
  ON studio_audit_logs (created_at DESC);
CREATE INDEX IF NOT EXISTS ai_studio_otps_customer_created_idx
  ON ai_studio_otps (customer_id, created_at DESC);
CREATE INDEX IF NOT EXISTS ai_studio_corrections_customer_idx
  ON ai_studio_corrections (customer_id, created_at DESC);
CREATE INDEX IF NOT EXISTS ai_studio_memories_customer_idx
  ON ai_studio_memories (customer_id, updated_at DESC);
CREATE INDEX IF NOT EXISTS ai_studio_knowledge_status_idx
  ON ai_studio_knowledge (verification_status, updated_at DESC);

CREATE TRIGGER IF NOT EXISTS customers_set_updated_at
AFTER UPDATE ON customers
FOR EACH ROW
WHEN NEW.updated_at = OLD.updated_at
BEGIN
  UPDATE customers
  SET updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
  WHERE id = NEW.id;
END;

CREATE TRIGGER IF NOT EXISTS conversations_set_updated_at
AFTER UPDATE ON conversations
FOR EACH ROW
WHEN NEW.updated_at = OLD.updated_at
BEGIN
  UPDATE conversations
  SET updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
  WHERE id = NEW.id;
END;

CREATE TRIGGER IF NOT EXISTS studio_users_set_updated_at
AFTER UPDATE ON studio_users
FOR EACH ROW
WHEN NEW.updated_at = OLD.updated_at
BEGIN
  UPDATE studio_users
  SET updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
  WHERE id = NEW.id;
END;

CREATE TRIGGER IF NOT EXISTS studio_contributions_set_updated_at
AFTER UPDATE ON studio_contributions
FOR EACH ROW
WHEN NEW.updated_at = OLD.updated_at
BEGIN
  UPDATE studio_contributions
  SET updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
  WHERE id = NEW.id;
END;

CREATE TRIGGER IF NOT EXISTS studio_knowledge_set_updated_at
AFTER UPDATE ON studio_knowledge
FOR EACH ROW
WHEN NEW.updated_at = OLD.updated_at
BEGIN
  UPDATE studio_knowledge
  SET updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
  WHERE id = NEW.id;
END;

CREATE TRIGGER IF NOT EXISTS studio_prompt_versions_set_updated_at
AFTER UPDATE ON studio_prompt_versions
FOR EACH ROW
WHEN NEW.updated_at = OLD.updated_at
BEGIN
  UPDATE studio_prompt_versions
  SET updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
  WHERE id = NEW.id;
END;

CREATE TRIGGER IF NOT EXISTS ai_studio_corrections_set_updated_at
AFTER UPDATE ON ai_studio_corrections
FOR EACH ROW
WHEN NEW.updated_at = OLD.updated_at
BEGIN
  UPDATE ai_studio_corrections
  SET updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
  WHERE id = NEW.id;
END;

CREATE TRIGGER IF NOT EXISTS ai_studio_memories_set_updated_at
AFTER UPDATE ON ai_studio_memories
FOR EACH ROW
WHEN NEW.updated_at = OLD.updated_at
BEGIN
  UPDATE ai_studio_memories
  SET updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
  WHERE id = NEW.id;
END;

CREATE TRIGGER IF NOT EXISTS ai_studio_knowledge_set_updated_at
AFTER UPDATE ON ai_studio_knowledge
FOR EACH ROW
WHEN NEW.updated_at = OLD.updated_at
BEGIN
  UPDATE ai_studio_knowledge
  SET updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
  WHERE id = NEW.id;
END;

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

CREATE TABLE IF NOT EXISTS openai_token_usage (
  id TEXT PRIMARY KEY DEFAULT (lower(hex(randomblob(16)))),
  occurred_at TEXT NOT NULL,
  source TEXT NOT NULL CHECK (source IN (
    'reply',
    'embedding',
    'memory',
    'outcome',
    'faq',
    'analytics'
  )),
  model TEXT,
  input_tokens INTEGER NOT NULL DEFAULT 0 CHECK (input_tokens >= 0),
  output_tokens INTEGER NOT NULL DEFAULT 0 CHECK (output_tokens >= 0),
  total_tokens INTEGER NOT NULL DEFAULT 0 CHECK (total_tokens >= 0),
  cached_tokens INTEGER NOT NULL DEFAULT 0 CHECK (cached_tokens >= 0),
  requests INTEGER NOT NULL DEFAULT 1 CHECK (requests > 0),
  conversation_id TEXT REFERENCES conversations(id) ON DELETE SET NULL,
  idempotency_key TEXT NOT NULL UNIQUE,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE INDEX IF NOT EXISTS openai_token_usage_occurred_idx
  ON openai_token_usage (occurred_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS openai_token_usage_source_idx
  ON openai_token_usage (source, occurred_at DESC);

CREATE TABLE IF NOT EXISTS openai_token_usage (
  id TEXT PRIMARY KEY DEFAULT (lower(hex(randomblob(16)))),
  occurred_at TEXT NOT NULL,
  source TEXT NOT NULL CHECK (source IN (
    'reply',
    'embedding',
    'memory',
    'outcome',
    'faq',
    'analytics'
  )),
  model TEXT,
  input_tokens INTEGER NOT NULL DEFAULT 0 CHECK (input_tokens >= 0),
  output_tokens INTEGER NOT NULL DEFAULT 0 CHECK (output_tokens >= 0),
  total_tokens INTEGER NOT NULL DEFAULT 0 CHECK (total_tokens >= 0),
  cached_tokens INTEGER NOT NULL DEFAULT 0 CHECK (cached_tokens >= 0),
  requests INTEGER NOT NULL DEFAULT 1 CHECK (requests > 0),
  conversation_id TEXT REFERENCES conversations(id) ON DELETE SET NULL,
  idempotency_key TEXT NOT NULL UNIQUE,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE INDEX IF NOT EXISTS openai_token_usage_occurred_idx
  ON openai_token_usage (occurred_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS openai_token_usage_source_idx
  ON openai_token_usage (source, occurred_at DESC);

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
