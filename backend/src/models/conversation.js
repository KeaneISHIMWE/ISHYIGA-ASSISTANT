const { pool, isUniqueViolation } = require("../config/db");

const CONVERSATION_COLUMNS = `
  id,
  customer_id,
  status,
  summary,
  summary_updated_at,
  last_activity_at,
  created_at,
  updated_at
`;

const ANALYTICS_CONVERSATION_COLUMNS = `
  id,
  customer_id,
  status,
  summary,
  summary_updated_at,
  last_activity_at,
  closed_at,
  close_reason,
  outcome,
  outcome_confidence,
  outcome_recorded_at,
  feedback_requested_at,
  feedback_request_channel,
  created_at,
  updated_at
`;

let conversationColumnMode;

async function conversationColumns() {
  if (conversationColumnMode === "analytics") {
    return ANALYTICS_CONVERSATION_COLUMNS;
  }
  if (conversationColumnMode === "base") {
    return CONVERSATION_COLUMNS;
  }
  try {
    await pool.query("SELECT closed_at FROM conversations LIMIT 1");
    conversationColumnMode = "analytics";
    return ANALYTICS_CONVERSATION_COLUMNS;
  } catch (error) {
    const message = String(error && error.message ? error.message : "");
    if (/closed_at/i.test(message) && /no such column|does not exist/i.test(message)) {
      conversationColumnMode = "base";
      return CONVERSATION_COLUMNS;
    }
    throw error;
  }
}

async function findById(conversationId) {
  if (!conversationId) {
    return null;
  }

  const result = await pool.query(
    `
      SELECT ${CONVERSATION_COLUMNS}
      FROM conversations
      WHERE id = $1
    `,
    [conversationId]
  );

  return result.rows[0] || null;
}

async function findOpenByCustomerId(customerId) {
  const result = await pool.query(
    `
      SELECT ${CONVERSATION_COLUMNS}
      FROM conversations
      WHERE customer_id = $1 AND status = 'open'
    `,
    [customerId]
  );

  return result.rows[0] || null;
}

async function findLatestByCustomerId(customerId) {
  if (!customerId) {
    return null;
  }

  const columns = await conversationColumns();
  const result = await pool.query(
    `
      SELECT ${columns}
      FROM conversations
      WHERE customer_id = $1
      ORDER BY COALESCE(last_activity_at, updated_at, created_at) DESC,
               created_at DESC
      LIMIT 1
    `,
    [customerId]
  );

  return result.rows[0] || null;
}

async function reopen(conversationId) {
  if (!conversationId) {
    return null;
  }

  const result = await pool.query(
    `
      UPDATE conversations
      SET status = 'open',
          last_activity_at = NOW()
      WHERE id = $1
      RETURNING ${CONVERSATION_COLUMNS}
    `,
    [conversationId]
  );

  return result.rows[0] || null;
}

async function create({ customerId, status = "open", summary = null }) {
  const result = await pool.query(
    `
      INSERT INTO conversations (
        customer_id,
        status,
        summary,
        summary_updated_at,
        last_activity_at
      )
      VALUES (
        $1,
        $2,
        $3,
        CASE WHEN $3 IS NOT NULL AND BTRIM($3) <> '' THEN NOW() ELSE NULL END,
        NOW()
      )
      RETURNING ${CONVERSATION_COLUMNS}
    `,
    [customerId, status, summary]
  );

  return result.rows[0];
}

async function close(conversationId) {
  if (!conversationId) {
    return null;
  }

  const result = await pool.query(
    `
      UPDATE conversations
      SET status = 'closed'
      WHERE id = $1 AND status = 'open'
      RETURNING ${CONVERSATION_COLUMNS}
    `,
    [conversationId]
  );

  return result.rows[0] || null;
}

async function touch(conversationId) {
  if (!conversationId) {
    return null;
  }

  const result = await pool.query(
    `
      UPDATE conversations
      SET last_activity_at = NOW()
      WHERE id = $1
      RETURNING ${CONVERSATION_COLUMNS}
    `,
    [conversationId]
  );

  return result.rows[0] || null;
}

async function updateSummary(conversationId, summary) {
  if (!conversationId) {
    return null;
  }

  const result = await pool.query(
    `
      UPDATE conversations
      SET summary = $2,
          summary_updated_at = NOW(),
          last_activity_at = NOW()
      WHERE id = $1
      RETURNING ${CONVERSATION_COLUMNS}
    `,
    [conversationId, summary]
  );

  return result.rows[0] || null;
}

async function findOrCreateOpen({ customerId }) {
  const existing = await findOpenByCustomerId(customerId);
  if (existing) {
    return existing;
  }

  try {
    return await create({ customerId, status: "open" });
  } catch (error) {
    if (!isUniqueViolation(error)) {
      throw error;
    }

    return findOpenByCustomerId(customerId);
  }
}

async function listSummaries({ phoneDigits = null } = {}) {
  const result = await pool.query(
    `
      SELECT
        c.id,
        c.status,
        c.created_at,
        c.updated_at,
        cu.id AS customer_id,
        cu.whatsapp_number,
        cu.name AS customer_name,
        cu.created_at AS customer_created_at,
        (SELECT message FROM messages WHERE conversation_id = c.id ORDER BY created_at DESC, id DESC LIMIT 1) AS last_message,
        (SELECT sender_type FROM messages WHERE conversation_id = c.id ORDER BY created_at DESC, id DESC LIMIT 1) AS last_sender,
        (SELECT message_type FROM messages WHERE conversation_id = c.id ORDER BY created_at DESC, id DESC LIMIT 1) AS last_message_type,
        (SELECT created_at FROM messages WHERE conversation_id = c.id ORDER BY created_at DESC, id DESC LIMIT 1) AS last_message_at,
        (SELECT COUNT(*) FROM messages WHERE conversation_id = c.id) AS message_count,
        (SELECT COALESCE(SUM(CASE WHEN sender_type = 'customer' THEN 1 ELSE 0 END), 0) FROM messages WHERE conversation_id = c.id) AS inbound_count,
        (SELECT COALESCE(SUM(CASE WHEN sender_type = 'assistant' THEN 1 ELSE 0 END), 0) FROM messages WHERE conversation_id = c.id) AS outbound_count,
        (SELECT COALESCE(SUM(CASE WHEN message_type = 'image' THEN 1 ELSE 0 END), 0) FROM messages WHERE conversation_id = c.id) AS image_count
      FROM conversations c
      JOIN customers cu ON cu.id = c.customer_id
      WHERE ($1 IS NULL OR cu.whatsapp_digits = $1)
      ORDER BY COALESCE(
        (SELECT created_at FROM messages WHERE conversation_id = c.id ORDER BY created_at DESC, id DESC LIMIT 1),
        c.updated_at
      ) DESC, c.created_at DESC
    `,
    [phoneDigits]
  );

  return result.rows;
}

async function findLatestByPhoneDigits(phoneDigitsList) {
  if (!Array.isArray(phoneDigitsList) || phoneDigitsList.length === 0) {
    return null;
  }

  const result = await pool.query(
    `
      SELECT
        c.id,
        c.status,
        c.created_at,
        c.updated_at,
        cu.id AS customer_id,
        cu.whatsapp_number,
        cu.name AS customer_name,
        cu.created_at AS customer_created_at
      FROM conversations c
      JOIN customers cu ON cu.id = c.customer_id
      WHERE cu.whatsapp_digits IN (${phoneDigitsList.map((_, index) => `$${index + 1}`).join(", ")})
      ORDER BY COALESCE(
        (SELECT created_at FROM messages WHERE conversation_id = c.id ORDER BY created_at DESC, id DESC LIMIT 1),
        c.updated_at
      ) DESC, c.created_at DESC
      LIMIT 1
    `,
    phoneDigitsList
  );

  return result.rows[0] || null;
}

async function findByIdWithCustomer(conversationId) {
  const result = await pool.query(
    `
      SELECT
        c.id,
        c.status,
        c.created_at,
        c.updated_at,
        cu.id AS customer_id,
        cu.whatsapp_number,
        cu.name AS customer_name,
        cu.created_at AS customer_created_at
      FROM conversations c
      JOIN customers cu ON cu.id = c.customer_id
      WHERE c.id = $1
    `,
    [conversationId]
  );

  return result.rows[0] || null;
}

async function getStats() {
  const result = await pool.query(
    `
      SELECT
        (SELECT COUNT(*)::int FROM customers) AS customers,
        (SELECT COUNT(*)::int FROM conversations) AS conversations,
        (SELECT COUNT(*)::int FROM conversations WHERE status = 'open') AS open_conversations,
        (SELECT COUNT(*)::int FROM messages) AS messages,
        (SELECT COUNT(*)::int FROM messages WHERE sender_type = 'customer') AS inbound,
        (SELECT COUNT(*)::int FROM messages WHERE sender_type = 'assistant') AS outbound,
        (SELECT COUNT(*)::int FROM messages WHERE message_type = 'image') AS images
    `
  );

  return result.rows[0];
}

async function getRegistrationTicket(conversationId) {
  if (!conversationId) {
    return null;
  }

  const result = await pool.query(
    `
      SELECT registration_ticket_id, registration_ticket_at
      FROM conversations
      WHERE id = $1
    `,
    [conversationId]
  );

  return result.rows[0] || null;
}

async function saveRegistrationTicket(conversationId, ticketId) {
  if (!conversationId || !ticketId) {
    return null;
  }

  const result = await pool.query(
    `
      UPDATE conversations
      SET registration_ticket_id = $2,
          registration_ticket_at = NOW()
      WHERE id = $1
        AND registration_ticket_id IS NULL
      RETURNING id, registration_ticket_id, registration_ticket_at
    `,
    [conversationId, ticketId]
  );

  return result.rows[0] || null;
}

module.exports = {
  findById,
  findOpenByCustomerId,
  findLatestByCustomerId,
  reopen,
  create,
  close,
  touch,
  updateSummary,
  findOrCreateOpen,
  listSummaries,
  findLatestByPhoneDigits,
  findByIdWithCustomer,
  getStats,
  getRegistrationTicket,
  saveRegistrationTicket,
};
