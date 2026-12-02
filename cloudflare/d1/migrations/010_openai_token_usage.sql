-- Token counts from OpenAI responses. Apply after a backup of the remote D1 database.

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
