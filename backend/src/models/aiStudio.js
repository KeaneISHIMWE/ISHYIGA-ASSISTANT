const { pool } = require("../config/db");

async function latestOtp(customerId) {
  const result = await pool.query(
    `
      SELECT id, customer_id, otp_hash, expires_at, attempts, verified_at, created_at
      FROM ai_studio_otps
      WHERE customer_id = $1
      ORDER BY created_at DESC
      LIMIT 1
    `,
    [customerId]
  );
  return result.rows[0] || null;
}

async function insertOtp({ customerId, otpHash, expiresAt }) {
  const result = await pool.query(
    `
      INSERT INTO ai_studio_otps (customer_id, otp_hash, expires_at)
      VALUES ($1, $2, $3)
      RETURNING id, expires_at, created_at
    `,
    [customerId, otpHash, expiresAt]
  );
  return result.rows[0];
}

async function incrementOtpAttempts(id) {
  await pool.query(
    `UPDATE ai_studio_otps SET attempts = attempts + 1 WHERE id = $1`,
    [id]
  );
}

async function markOtpVerified(id) {
  await pool.query(
    `UPDATE ai_studio_otps SET verified_at = NOW() WHERE id = $1 AND verified_at IS NULL`,
    [id]
  );
}

async function lastCustomerMessageAt(customerId) {
  const result = await pool.query(
    `
      SELECT MAX(m.created_at) AS last_at
      FROM messages m
      JOIN conversations c ON c.id = m.conversation_id
      WHERE c.customer_id = $1 AND m.sender_type = 'customer'
    `,
    [customerId]
  );
  return result.rows[0] ? result.rows[0].last_at : null;
}

async function customerHasMessages(customerId) {
  const result = await pool.query(
    `
      SELECT 1
      FROM messages m
      JOIN conversations c ON c.id = m.conversation_id
      WHERE c.customer_id = $1
      LIMIT 1
    `,
    [customerId]
  );
  return result.rowCount > 0;
}

async function listConversations(customerId, { q = "", limit = 30, offset = 0 } = {}) {
  const result = await pool.query(
    `
      SELECT
        c.id,
        c.status,
        c.created_at,
        c.updated_at,
        c.last_activity_at,
        (
          SELECT m.message
          FROM messages m
          WHERE m.conversation_id = c.id AND m.sender_type = 'customer'
          ORDER BY m.created_at ASC
          LIMIT 1
        ) AS title,
        (
          SELECT COUNT(*)::int
          FROM messages m
          WHERE m.conversation_id = c.id AND m.sender_type = 'assistant'
        ) AS assistant_messages
      FROM conversations c
      WHERE c.customer_id = $1
        AND (
          $2 = ''
          OR EXISTS (
            SELECT 1 FROM messages m
            WHERE m.conversation_id = c.id
              AND m.message ILIKE '%' || $2 || '%'
          )
        )
      ORDER BY COALESCE(c.last_activity_at, c.updated_at) DESC
      LIMIT $3 OFFSET $4
    `,
    [customerId, q, limit, offset]
  );
  return result.rows;
}

async function listAllConversations({ q = "", limit = 100, offset = 0 } = {}) {
  const result = await pool.query(
    `
      SELECT
        c.id,
        c.status,
        c.created_at,
        c.updated_at,
        c.last_activity_at,
        COALESCE(cu.name, '') AS customer_name,
        COALESCE(cu.whatsapp_number, '') AS whatsapp_number,
        (
          SELECT m.message
          FROM messages m
          WHERE m.conversation_id = c.id AND m.sender_type = 'customer'
          ORDER BY m.created_at ASC
          LIMIT 1
        ) AS title,
        (
          SELECT COUNT(*)
          FROM messages m
          WHERE m.conversation_id = c.id AND m.sender_type = 'assistant'
        ) AS assistant_messages
      FROM conversations c
      JOIN customers cu ON cu.id = c.customer_id
      WHERE (
        $1 = ''
        OR cu.name ILIKE '%' || $1 || '%'
        OR cu.whatsapp_number ILIKE '%' || $1 || '%'
        OR EXISTS (
          SELECT 1 FROM messages m
          WHERE m.conversation_id = c.id
            AND m.message ILIKE '%' || $1 || '%'
        )
      )
      ORDER BY COALESCE(c.last_activity_at, c.updated_at) DESC
      LIMIT $2 OFFSET $3
    `,
    [q, limit, offset]
  );
  return result.rows;
}

async function conversationOwned(customerId, conversationId) {
  const result = await pool.query(
    `SELECT id FROM conversations WHERE id = $1 AND customer_id = $2`,
    [conversationId, customerId]
  );
  return result.rows[0] || null;
}

async function listMessages(customerId, conversationId) {
  const owned = await conversationOwned(customerId, conversationId);
  if (!owned) {
    return null;
  }
  const result = await pool.query(
    `
      SELECT id, conversation_id, sender_type, message, message_type, created_at
      FROM messages
      WHERE conversation_id = $1
      ORDER BY created_at ASC, id ASC
    `,
    [conversationId]
  );
  return result.rows;
}

async function listMessagesOpen(conversationId) {
  const owned = await pool.query(
    `SELECT id FROM conversations WHERE id = $1`,
    [conversationId]
  );
  if (!owned.rows[0]) {
    return null;
  }
  const result = await pool.query(
    `
      SELECT id, conversation_id, sender_type, message, message_type, created_at
      FROM messages
      WHERE conversation_id = $1
      ORDER BY created_at ASC, id ASC
    `,
    [conversationId]
  );
  return result.rows;
}

async function assistantMessageById(messageId) {
  const result = await pool.query(
    `
      SELECT m.id, m.conversation_id, m.sender_type, m.message, m.created_at, c.customer_id
      FROM messages m
      JOIN conversations c ON c.id = m.conversation_id
      WHERE m.id = $1
    `,
    [messageId]
  );
  return result.rows[0] || null;
}

async function assistantMessageForCustomer(customerId, messageId) {
  const result = await pool.query(
    `
      SELECT m.id, m.conversation_id, m.sender_type, m.message, m.created_at, c.customer_id
      FROM messages m
      JOIN conversations c ON c.id = m.conversation_id
      WHERE m.id = $1 AND c.customer_id = $2
    `,
    [messageId, customerId]
  );
  return result.rows[0] || null;
}

async function previousCustomerQuestion(conversationId, before) {
  const result = await pool.query(
    `
      SELECT message
      FROM messages
      WHERE conversation_id = $1
        AND sender_type = 'customer'
        AND created_at <= $2
      ORDER BY created_at DESC
      LIMIT 1
    `,
    [conversationId, before]
  );
  return result.rows[0] ? result.rows[0].message : "";
}

async function insertCorrection(row) {
  const result = await pool.query(
    `
      INSERT INTO ai_studio_corrections (
        customer_id, conversation_id, message_id,
        original_user_question, original_ai_response,
        original_correction, normalized_correction, explanation,
        source_language, status, personal
      )
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
      ON CONFLICT (customer_id, message_id) DO NOTHING
      RETURNING id, status, created_at
    `,
    [
      row.customerId,
      row.conversationId,
      row.messageId,
      row.question,
      row.response,
      row.correction,
      row.normalized,
      row.explanation,
      row.language,
      row.status || "APPROVED",
      row.personal,
    ]
  );
  return result.rows[0] || null;
}

async function listCorrections(customerId) {
  const result = await pool.query(
    `
      SELECT id, message_id, original_user_question, original_ai_response,
             original_correction, normalized_correction, source_language,
             status, personal, created_at
      FROM ai_studio_corrections
      WHERE customer_id = $1
      ORDER BY created_at DESC
      LIMIT 100
    `,
    [customerId]
  );
  return result.rows;
}

async function insertMemory(row) {
  const result = await pool.query(
    `
      INSERT INTO ai_studio_memories (
        customer_id, memory_type, memory_content, source_message_id, source_correction_id, confidence
      )
      VALUES ($1, $2, $3, $4, $5, $6)
      RETURNING id, memory_type, memory_content, created_at, updated_at
    `,
    [
      row.customerId,
      row.memoryType,
      row.content,
      row.messageId,
      row.correctionId,
      row.confidence,
    ]
  );
  return result.rows[0];
}

async function listMemories(customerId) {
  const result = await pool.query(
    `
      SELECT id, memory_type, memory_content, confidence, created_at, updated_at
      FROM ai_studio_memories
      WHERE customer_id = $1
      ORDER BY updated_at DESC
      LIMIT 50
    `,
    [customerId]
  );
  return result.rows;
}

async function deleteMemory(customerId, memoryId) {
  const result = await pool.query(
    `DELETE FROM ai_studio_memories WHERE id = $1 AND customer_id = $2 RETURNING id`,
    [memoryId, customerId]
  );
  return result.rows[0] || null;
}

async function insertKnowledge(row) {
  const result = await pool.query(
    `
      INSERT INTO ai_studio_knowledge (
        title, description, category, original_content, normalized_content,
        source_correction_id, knowledge_scope, confidence, verification_status
      )
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
      RETURNING id, verification_status
    `,
    [
      row.title,
      row.description,
      row.category,
      row.original,
      row.normalized,
      row.correctionId,
      row.scope,
      row.confidence,
      row.status || "APPROVED",
    ]
  );
  return result.rows[0];
}

async function searchApprovedKnowledge(question, limit = 3) {
  const term = String(question || "").trim().slice(0, 80);
  if (term.length < 3) {
    return [];
  }
  const result = await pool.query(
    `
      SELECT id, title, normalized_content, category, knowledge_scope
      FROM ai_studio_knowledge
      WHERE verification_status = 'APPROVED'
        AND (expires_at IS NULL OR expires_at > NOW())
        AND (
          normalized_content ILIKE '%' || $1 || '%'
          OR title ILIKE '%' || $1 || '%'
          OR original_content ILIKE '%' || $1 || '%'
        )
      ORDER BY updated_at DESC
      LIMIT $2
    `,
    [term, limit]
  );
  return result.rows;
}

async function listRecentApprovedKnowledge(limit = 5) {
  const result = await pool.query(
    `
      SELECT id, title, normalized_content, category, knowledge_scope
      FROM ai_studio_knowledge
      WHERE verification_status = 'APPROVED'
        AND (expires_at IS NULL OR expires_at > NOW())
      ORDER BY updated_at DESC
      LIMIT $1
    `,
    [limit]
  );
  return result.rows;
}

async function listAllCorrections() {
  const result = await pool.query(
    `
      SELECT c.id, c.message_id, c.original_user_question, c.original_ai_response,
             c.original_correction, c.normalized_correction, c.source_language,
             c.status, c.personal, c.created_at,
             COALESCE(cu.name, '') AS customer_name
      FROM ai_studio_corrections c
      LEFT JOIN customers cu ON cu.id = c.customer_id
      ORDER BY c.created_at DESC
      LIMIT 100
    `
  );
  return result.rows;
}

async function overviewAll() {
  const result = await pool.query(
    `
      SELECT
        (SELECT COUNT(*) FROM conversations) AS conversations,
        (SELECT COUNT(*) FROM messages WHERE sender_type = 'assistant') AS ai_responses,
        (SELECT COUNT(*) FROM ai_studio_corrections) AS corrections,
        (SELECT COUNT(*) FROM ai_studio_corrections WHERE status = 'APPROVED') AS approved,
        (SELECT COUNT(*) FROM ai_studio_corrections WHERE status = 'PENDING_REVIEW') AS pending
    `
  );
  return result.rows[0];
}

async function overview(customerId) {
  const result = await pool.query(
    `
      SELECT
        (SELECT COUNT(*)::int FROM conversations WHERE customer_id = $1) AS conversations,
        (SELECT COUNT(*)::int FROM messages m JOIN conversations c ON c.id = m.conversation_id
          WHERE c.customer_id = $1 AND m.sender_type = 'assistant') AS ai_responses,
        (SELECT COUNT(*)::int FROM ai_studio_corrections WHERE customer_id = $1) AS corrections,
        (SELECT COUNT(*)::int FROM ai_studio_corrections WHERE customer_id = $1 AND status = 'APPROVED') AS approved,
        (SELECT COUNT(*)::int FROM ai_studio_corrections WHERE customer_id = $1 AND status = 'PENDING_REVIEW') AS pending
    `,
    [customerId]
  );
  return result.rows[0];
}

async function listPendingKnowledge() {
  const result = await pool.query(
    `
      SELECT
        c.id,
        COALESCE(k.title, LEFT(c.original_correction, 80)) AS title,
        c.original_correction AS original_content,
        c.normalized_correction AS normalized_content,
        c.original_user_question AS question,
        c.original_ai_response AS response,
        c.explanation,
        c.source_language,
        c.personal,
        c.created_at,
        k.id AS knowledge_id,
        k.category,
        COALESCE(cu.name, '') AS customer_name,
        RIGHT(cu.whatsapp_number, 4) AS phone_tail
      FROM ai_studio_corrections c
      JOIN customers cu ON cu.id = c.customer_id
      LEFT JOIN ai_studio_knowledge k ON k.source_correction_id = c.id
      WHERE c.status = 'PENDING_REVIEW'
      ORDER BY c.created_at ASC
      LIMIT 100
    `
  );
  return result.rows;
}

async function reviewKnowledge({ id, status, notes, reviewerId }) {
  const correctionLookup = await pool.query(
    `SELECT id, status FROM ai_studio_corrections WHERE id = $1`,
    [id]
  );
  let correction = correctionLookup.rows[0] || null;
  if (!correction) {
    const linked = await pool.query(
      `
        SELECT c.id, c.status
        FROM ai_studio_knowledge k
        JOIN ai_studio_corrections c ON c.id = k.source_correction_id
        WHERE k.id = $1
      `,
      [id]
    );
    correction = linked.rows[0] || null;
  }
  if (!correction) {
    return null;
  }

  await pool.query(
    `UPDATE ai_studio_corrections SET status = $2 WHERE id = $1`,
    [correction.id, status]
  );
  const knowledge = await pool.query(
    `
      UPDATE ai_studio_knowledge
      SET verification_status = $2
      WHERE source_correction_id = $1
      RETURNING id, title, verification_status
    `,
    [correction.id, status]
  );
  for (const row of knowledge.rows) {
    await pool.query(
      `
        INSERT INTO ai_studio_reviews (knowledge_id, reviewer_id, decision, review_notes)
        VALUES ($1, $2, $3, $4)
      `,
      [row.id, reviewerId, status, notes || ""]
    );
  }
  await pool.query(
    `
      INSERT INTO ai_studio_audit_logs (action, actor_id, entity_type, entity_id, previous_value, new_value)
      VALUES ('review', $1, 'correction', $2, $3, $4)
    `,
    [reviewerId, correction.id, correction.status, status]
  );
  return {
    id: correction.id,
    title: knowledge.rows[0] ? knowledge.rows[0].title : "",
    verification_status: status,
  };
}

module.exports = {
  latestOtp,
  insertOtp,
  incrementOtpAttempts,
  markOtpVerified,
  lastCustomerMessageAt,
  customerHasMessages,
  listConversations,
  listAllConversations,
  listMessages,
  listMessagesOpen,
  assistantMessageById,
  assistantMessageForCustomer,
  previousCustomerQuestion,
  insertCorrection,
  listCorrections,
  listAllCorrections,
  insertMemory,
  listMemories,
  deleteMemory,
  insertKnowledge,
  searchApprovedKnowledge,
  listRecentApprovedKnowledge,
  overview,
  overviewAll,
  listPendingKnowledge,
  reviewKnowledge,
};
