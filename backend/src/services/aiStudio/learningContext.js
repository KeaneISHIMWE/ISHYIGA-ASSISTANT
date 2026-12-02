const aiStudio = require("../../models/aiStudio");
const { findByPhone } = require("../../models/customer");

async function loadLearningContext({ phone, question }) {
  const customer = await findByPhone(phone);
  if (!customer) {
    return "";
  }
  const [memories, matched, recent] = await Promise.all([
    aiStudio.listMemories(customer.id),
    aiStudio.searchApprovedKnowledge(question, 3),
    aiStudio.listRecentApprovedKnowledge(5),
  ]);
  const seen = new Set();
  const knowledge = [];
  for (const item of [...matched, ...recent]) {
    if (!item || seen.has(item.id)) continue;
    seen.add(item.id);
    knowledge.push(item);
  }
  const lines = [];
  if (memories.length) {
    lines.push("PERSONAL MEMORY (private to this sender, use only when relevant):");
    memories.slice(0, 5).forEach((item) => {
      lines.push(`- ${item.memory_content}`);
    });
  }
  if (knowledge.length) {
    lines.push(
      "TAUGHT IN CONVERSATION (a person corrected a previous reply; prefer this over a conflicting guess):"
    );
    knowledge.forEach((item) => {
      lines.push(`- ${item.title}: ${item.normalized_content}`);
    });
  }
  return lines.join("\n");
}

module.exports = { loadLearningContext };
