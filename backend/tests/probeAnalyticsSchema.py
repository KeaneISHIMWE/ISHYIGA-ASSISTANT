import json
import sqlite3
import sys

BASE = """
CREATE TABLE customers (
  id TEXT PRIMARY KEY,
  whatsapp_number TEXT NOT NULL UNIQUE,
  whatsapp_digits TEXT,
  name TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE TABLE conversations (
  id TEXT PRIMARY KEY,
  customer_id TEXT NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'closed')),
  summary TEXT,
  summary_updated_at TEXT,
  last_activity_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  registration_ticket_id TEXT,
  registration_ticket_at TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE TABLE messages (
  id TEXT PRIMARY KEY,
  conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  whatsapp_message_id TEXT UNIQUE,
  sender_type TEXT NOT NULL CHECK (sender_type IN ('customer', 'assistant', 'system')),
  message TEXT NOT NULL,
  message_type TEXT NOT NULL DEFAULT 'text',
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
"""

TABLES = [
    "conversations",
    "analytics_events",
    "analytics_jobs",
    "faq_groups",
    "faq_assignments",
    "developer_identities",
    "developer_activities",
    "customer_feedback",
    "whatsapp_templates",
    "whatsapp_template_deliveries",
    "generated_reports",
    "report_download_tokens",
    "report_request_audit",
]

NOW = "2026-11-24T08:00:00.000Z"


def main():
    mode, sql_path = sys.argv[1], sys.argv[2]
    db = sqlite3.connect(":memory:")
    db.execute("PRAGMA foreign_keys = ON")
    if mode == "migrate":
        db.executescript(BASE)
    with open(sql_path, encoding="utf-8") as handle:
        db.executescript(handle.read())
    db.execute("PRAGMA foreign_keys = ON")

    failures = []

    def expect_fail(sql, params, label):
        try:
            db.execute(sql, params)
            db.commit()
            failures.append(label)
        except sqlite3.IntegrityError:
            db.rollback()

    db.execute(
        "INSERT INTO customers (id, whatsapp_number, whatsapp_digits) VALUES (?, ?, ?)",
        ("cus1", "250788880066", "250788880066"),
    )
    db.execute(
        "INSERT INTO conversations (id, customer_id) VALUES (?, ?)",
        ("con1", "cus1"),
    )
    db.execute(
        "INSERT INTO conversations (id, customer_id, status) VALUES (?, ?, 'closed')",
        ("con2", "cus1"),
    )
    db.execute(
        "INSERT INTO messages (id, conversation_id, sender_type, message, created_at) VALUES (?, ?, ?, ?, ?)",
        ("msg1", "con1", "customer", "How do I print an invoice?", NOW),
    )
    db.execute(
        """
        UPDATE conversations
        SET outcome = ?, outcome_confidence = ?, outcome_recorded_at = ?,
            close_reason = ?, closed_at = ?, status = 'closed'
        WHERE id = ?
        """,
        ("unknown", 0.4, NOW, "inactivity", NOW, "con1"),
    )
    db.commit()

    expect_fail(
        "UPDATE conversations SET outcome = 'resolved' WHERE id = ?",
        ("con2",),
        "outcome without confidence",
    )
    expect_fail(
        "UPDATE conversations SET close_reason = 'maybe' WHERE id = ?",
        ("con2",),
        "unknown close reason",
    )
    expect_fail(
        """
        UPDATE conversations
        SET outcome = 'resolved', outcome_confidence = 1.5, outcome_recorded_at = ?
        WHERE id = ?
        """,
        (NOW, "con2"),
        "confidence above 1",
    )

    db.execute(
        """
        INSERT INTO analytics_events (
          id, event_type, description, occurred_at, source, idempotency_key
        ) VALUES (?, ?, ?, ?, ?, ?)
        """,
        ("evt1", "system_error", "Database write failed", NOW, "system", "evt-key-1"),
    )
    db.commit()
    expect_fail(
        """
        INSERT INTO analytics_events (
          id, event_type, description, occurred_at, source, idempotency_key
        ) VALUES (?, ?, ?, ?, ?, ?)
        """,
        ("evt2", "system_error", "Database write failed", NOW, "system", "evt-key-1"),
        "duplicate event idempotency key",
    )
    expect_fail(
        """
        INSERT INTO analytics_events (
          id, event_type, description, occurred_at, source, idempotency_key
        ) VALUES (?, ?, ?, ?, ?, ?)
        """,
        ("evt3", "not_an_event", "Nope", NOW, "system", "evt-key-3"),
        "unknown event type",
    )

    db.execute(
        """
        INSERT INTO customer_feedback (
          id, conversation_id, customer_id, rating, source, whatsapp_message_id, received_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?)
        """,
        ("fb1", "con1", "cus1", 5, "session", "wamid.1", NOW),
    )
    db.commit()
    expect_fail(
        """
        INSERT INTO customer_feedback (
          id, conversation_id, customer_id, rating, source, whatsapp_message_id, received_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?)
        """,
        ("fb2", "con1", "cus1", 4, "template", "wamid.2", NOW),
        "second rating for one conversation",
    )
    expect_fail(
        """
        INSERT INTO customer_feedback (
          id, conversation_id, customer_id, rating, source, whatsapp_message_id, received_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?)
        """,
        ("fb3", "con2", "cus1", 6, "session", "wamid.3", NOW),
        "rating outside 1 to 5",
    )

    db.execute(
        """
        INSERT INTO developer_activities (
          id, git_login, activity_kind, status, repo, occurred_at, idempotency_key
        ) VALUES (?, ?, ?, ?, ?, ?, ?)
        """,
        ("dev1", "octocat", "commit", "in_progress", "ISHYIGA-ASSISTANT", NOW, "gh-commit-1"),
    )
    db.execute(
        """
        INSERT INTO developer_activities (
          id, git_login, activity_kind, status, repo, occurred_at, idempotency_key
        ) VALUES (?, ?, ?, ?, ?, ?, ?)
        """,
        ("dev2", "octocat", "deploy", "deployed", "ISHYIGA-ASSISTANT", NOW, "gh-deploy-1"),
    )
    db.commit()
    expect_fail(
        """
        INSERT INTO developer_activities (
          id, git_login, activity_kind, status, repo, occurred_at, idempotency_key
        ) VALUES (?, ?, ?, ?, ?, ?, ?)
        """,
        ("dev3", "octocat", "commit", "deployed", "ISHYIGA-ASSISTANT", NOW, "gh-commit-2"),
        "commit stored as deployed",
    )

    db.execute(
        """
        INSERT INTO generated_reports (
          id, report_type, period_start_date, period_end_date, range_start_at, range_end_at
        ) VALUES (?, ?, ?, ?, ?, ?)
        """,
        (
            "rep1",
            "activity",
            "2026-11-01",
            "2026-11-24",
            "2026-10-31T22:00:00.000Z",
            "2026-11-24T22:00:00.000Z",
        ),
    )
    db.commit()
    expect_fail(
        """
        INSERT INTO generated_reports (
          id, report_type, period_start_date, period_end_date, range_start_at, range_end_at
        ) VALUES (?, ?, ?, ?, ?, ?)
        """,
        (
            "rep2",
            "activity",
            "2026-11-24",
            "2026-11-01",
            "2026-11-23T22:00:00.000Z",
            "2026-11-01T22:00:00.000Z",
        ),
        "end date before start date",
    )

    columns = {}
    for name in TABLES:
        columns[name] = [row[1] for row in db.execute(f"PRAGMA table_info({name})")]
    description = db.execute(
        "SELECT dflt_value FROM pragma_table_info('analytics_events') WHERE name = 'description'"
    ).fetchone()
    indexes = [
        row[0]
        for row in db.execute(
            """
            SELECT name FROM sqlite_master
            WHERE type = 'index' AND name NOT LIKE 'sqlite_%'
            ORDER BY name
            """
        )
    ]
    template = db.execute(
        "SELECT name, language, category, meta_id, status FROM whatsapp_templates"
    ).fetchall()
    tables = [
        row[0]
        for row in db.execute(
            "SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name"
        )
    ]

    print(
        json.dumps(
            {
                "failures": failures,
                "columns": columns,
                "descriptionDefault": description[0] if description else None,
                "indexes": indexes,
                "template": template,
                "tables": tables,
            }
        )
    )


if __name__ == "__main__":
    main()
