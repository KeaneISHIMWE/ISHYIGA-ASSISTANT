const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const {
  boundsFromCivilDates,
  kigaliDate,
  resolveNamedRange,
} = require("../src/services/analytics/time");
const { maskWhatsappNumber, satisfactionPercent } = require("../src/services/analytics/present");
const { isAuthorizedNumber } = require("../src/services/analytics/access");
const { interpretReportRequest, isExplicitClose } = require("../src/services/analytics/intent");
const { redactPersonalData } = require("../src/services/analytics/redact");
const { activitiesFromGitHub } = require("../src/services/analytics/githubEvents");
const { applyConfidence } = require("../src/services/analytics/outcome");
const { parseClusters } = require("../src/services/analytics/faq");
const { buildTemplatePptx, fillPptxTemplate, pptxText } = require("../src/services/analytics/pptx");
const { retryDelayMs } = require("../src/services/analytics/schedule");
const { readModelUsage } = require("../src/services/analytics/tokenUsage");
const { fetchOpenAIAccountUsage, clearOpenAIUsageCache } = require("../src/services/analytics/openaiUsage");
const { reportTokens } = require("../src/services/analytics/queries");
const { requestFeedback } = require("../src/services/analytics/feedback");

describe("analytics rules", () => {
  it("includes the whole end day in Kigali and rejects more than 366 days", () => {
    const bounds = boundsFromCivilDates("2026-11-01", "2026-11-01");
    assert.equal(bounds.ok, true);
    assert.equal(bounds.startUtc, "2026-10-31T22:00:00.000Z");
    assert.equal(bounds.endUtc, "2026-11-01T22:00:00.000Z");
    assert.equal(bounds.days, 1);
    const tooLong = boundsFromCivilDates("2025-01-01", "2026-01-02");
    assert.equal(tooLong.ok, false);
    assert.equal(tooLong.error, "range_too_long");
  });

  it("reads yesterday and this month in Kigali time", () => {
    const now = new Date("2026-11-24T00:30:00.000Z");
    assert.equal(kigaliDate(now), "2026-11-24");
    const yesterday = resolveNamedRange("report for yesterday", now);
    assert.equal(yesterday.startDate, "2026-11-23");
    assert.equal(yesterday.endDate, "2026-11-23");
    const month = resolveNamedRange("this month", now);
    assert.equal(month.startDate, "2026-11-01");
    assert.equal(month.endDate, "2026-11-30");
  });

  it("masks numbers and keeps full numbers out of the display", () => {
    assert.equal(maskWhatsappNumber("0788880066"), "+250 78•••0066");
    assert.equal(maskWhatsappNumber("+250792431896"), "+250 79•••1896");
  });

  it("authorizes only the configured numbers", () => {
    assert.equal(isAuthorizedNumber("0788880066"), true);
    assert.equal(isAuthorizedNumber("0784460563"), true);
    assert.equal(isAuthorizedNumber("0792431896"), true);
    assert.equal(isAuthorizedNumber("0780000000"), false);
  });

  it("asks for clarification when a report date is missing or invalid", () => {
    const missing = interpretReportRequest("Please send the report", new Date("2026-11-24T08:00:00.000Z"));
    assert.equal(missing.needsClarification, true);
    const named = interpretReportRequest("report for yesterday", new Date("2026-11-24T08:00:00.000Z"));
    assert.equal(named.needsClarification, false);
    assert.equal(named.bounds.startDate, "2026-11-23");
    assert.equal(looksLikeNormal("Hello"), false);
  });

  it("calculates satisfaction from ratings of 4 and 5", () => {
    assert.equal(satisfactionPercent(2, 4), 50);
    assert.equal(satisfactionPercent(0, 0), "Not recorded");
  });

  it("keeps a low confidence outcome unknown and a commit in progress", () => {
    assert.deepEqual(applyConfidence({ outcome: "resolved", confidence: 0.74 }), {
      outcome: "unknown",
      confidence: 0.74,
    });
    assert.equal(applyConfidence({ outcome: "resolved", confidence: 2 }), null);
    const commits = activitiesFromGitHub("push", {
      repository: { full_name: "KeaneISHIMWE/ISHYIGA-ASSISTANT" },
      ref: "refs/heads/analytics-reporting",
      commits: [
        {
          id: "abc123",
          message: "Add analytics tables",
          timestamp: "2026-11-20T08:00:00.000Z",
          author: { username: "Keane" },
        },
      ],
    });
    assert.equal(commits[0].status, "in_progress");
    assert.equal(commits[0].activityKind, "commit");
    assert.equal(commits[0].eventType, "developer_commit");
    const deploy = activitiesFromGitHub("deployment_status", {
      repository: { full_name: "KeaneISHIMWE/ISHYIGA-ASSISTANT" },
      deployment: { id: 9, sha: "abc123", environment: "production", ref: "main" },
      deployment_status: {
        id: 44,
        state: "success",
        created_at: "2026-11-21T08:00:00.000Z",
        creator: { login: "Keane" },
      },
    });
    assert.equal(deploy[0].status, "deployed");
    const failed = activitiesFromGitHub("deployment_status", {
      repository: { full_name: "KeaneISHIMWE/ISHYIGA-ASSISTANT" },
      deployment_status: { id: 45, state: "failure" },
    });
    assert.deepEqual(failed, []);
  });

  it("removes phone numbers before FAQ grouping and skips unknown hashes", () => {
    assert.equal(redactPersonalData("Call 0788880066 please"), "Call [number] please");
    const groups = parseClusters(
      { groups: [{ label: "Printing 0788880066", hashes: ["known", "other"] }] },
      ["known"]
    );
    assert.deepEqual(groups, [{ label: "Printing [number]", hash: "known" }]);
  });

  it("closes only an explicit short goodbye", () => {
    assert.equal(isExplicitClose("Thanks!"), true);
    assert.equal(isExplicitClose("thanks, how do I print?"), false);
  });

  it("fills the report template without dropping a recorded value", () => {
    const template = buildTemplatePptx();
    const filled = fillPptxTemplate(template, {
      EXEC_CUSTOMERS: "3",
      SAT_PERCENT: "Not recorded",
      CUST_FREQUENT: "+250 78•••0066 4",
    });
    const text = pptxText(filled);
    assert.match(text, /EXEC_CUSTOMERS|3/);
    assert.match(text, /3/);
    assert.match(text, /Not recorded/);
    assert.match(text, /\+250 78•••0066 4/);
    assert.equal(text.includes("{{EXEC_CUSTOMERS}}"), false);
  });

  it("reads chat and responses token usage", () => {
    assert.deepEqual(
      readModelUsage({
        id: "chatcmpl-1",
        model: "gpt-5.6-sol",
        usage: {
          prompt_tokens: 11,
          completion_tokens: 4,
          total_tokens: 15,
          prompt_tokens_details: { cached_tokens: 3 },
        },
      }),
      {
        inputTokens: 11,
        outputTokens: 4,
        totalTokens: 15,
        cachedTokens: 3,
        requests: 1,
        model: "gpt-5.6-sol",
        idempotencyKey: "chatcmpl-1",
      }
    );
    assert.equal(
      readModelUsage({
        usage: { input_tokens: 8, output_tokens: 2 },
      }).totalTokens,
      10
    );
    assert.equal(readModelUsage({}), null);
  });

  it("sums OpenAI account usage and keeps a refused call unrecorded", async () => {
    clearOpenAIUsageCache();
    const bounds = {
      startUtc: "2026-11-01T00:00:00.000Z",
      endUtc: "2026-11-02T00:00:00.000Z",
    };
    function json(body, status = 200) {
      return {
        ok: status >= 200 && status < 300,
        status,
        text: async () => JSON.stringify(body),
      };
    }
    const usage = await fetchOpenAIAccountUsage(bounds, {
      apiKey: "test-key",
      useCache: false,
      fetchImpl: async (url) => {
        const href = String(url);
        if (href.includes("/embeddings")) {
          return json({
            data: [{ results: [{ input_tokens: 7, num_model_requests: 2 }] }],
            has_more: false,
          });
        }
        if (href.includes("page=next")) {
          return json({
            data: [{ results: [{ input_tokens: 5, output_tokens: 1, num_model_requests: 1 }] }],
            has_more: false,
          });
        }
        return json({
          data: [{
            results: [{
              input_tokens: 10,
              output_tokens: 4,
              input_cached_tokens: 2,
              num_model_requests: 3,
            }],
          }],
          has_more: true,
          next_page: "next",
        });
      },
    });
    assert.equal(usage.status, "recorded");
    assert.equal(usage.inputTokens, 22);
    assert.equal(usage.outputTokens, 5);
    assert.equal(usage.cachedTokens, 2);
    assert.equal(usage.requests, 6);
    assert.equal(usage.totalTokens, 27);

    const refused = await fetchOpenAIAccountUsage(bounds, {
      apiKey: "test-key",
      useCache: false,
      fetchImpl: async () => json({ error: "nope" }, 401),
    });
    assert.equal(refused.status, "Not recorded");
    assert.equal(refused.totalTokens, "Not recorded");
  });

  it("puts token totals on every report", () => {
    const template = buildTemplatePptx();
    const values = reportTokens({
      range: { startDate: "2026-11-01", endDate: "2026-11-02" },
      customers: { unique: 1, returning: 0, frequent: [] },
      conversations: { count: 1 },
      messages: { total: 2 },
      satisfaction: { percent: "Not recorded", positive: 0, total: 0, unanswered: 0 },
      activity: { daily: [], busiestDay: "Not recorded", busiestHour: "Not recorded" },
      faqs: { groups: "Not recorded" },
      developers: [],
      system: { errors: 0, updates: 0 },
      timeline: "Not recorded",
      tokens: {
        recorded: {
          status: "recorded",
          requests: 2,
          inputTokens: 1300,
          outputTokens: 200,
          totalTokens: 1500,
          cachedTokens: 50,
          bySource: [
            { label: "Customer replies", totalTokens: 1200, inputTokens: 1000, outputTokens: 200, requests: 1 },
          ],
        },
        account: {
          status: "recorded",
          requests: 4,
          inputTokens: 2000,
          outputTokens: 300,
          totalTokens: 2300,
          cachedTokens: 10,
        },
      },
    }, "2026-11-24T08:00:00.000Z");
    const text = pptxText(fillPptxTemplate(template, values));
    assert.equal(values.EXEC_TOKENS, "2300");
    assert.match(text, /OpenAI token usage/);
    assert.match(text, /Total tokens 1500/);
    assert.match(text, /Customer replies 1200/);
    assert.match(text, /Total tokens 2300/);
    assert.equal(text.includes("{{TOKENS_TOTAL}}"), false);
    assert.equal(text.includes("{{EXEC_TOKENS}}"), false);
  });

  it("backs off failed jobs and then stops", () => {
    assert.equal(retryDelayMs(0), 15000);
    assert.equal(retryDelayMs(1), 30000);
    assert.equal(retryDelayMs(10), 60 * 60 * 1000);
  });
});

describe("requestFeedback", () => {
  function queryFor(status) {
    return async (sql) => {
      const text = sql.replace(/\s+/g, " ");
      if (/feedback_requested_at FROM/i.test(text)) {
        return { rows: [{ feedback_requested_at: null }] };
      }
      if (/customer_feedback/i.test(text)) {
        return { rows: [] };
      }
      if (/whatsapp_templates/i.test(text)) {
        return { rows: status ? [{ status }] : [] };
      }
      return { rows: [] };
    };
  }

  it("sends the approved rating template when no local status is stored", async () => {
    let sent = null;
    const result = await requestFeedback(
      {
        conversationId: "c1",
        customerId: "u1",
        whatsappNumber: "250788000000",
        lastCustomerAt: "2020-01-01T00:00:00.000Z",
      },
      queryFor(null),
      {
        sendTemplate: async (options) => {
          sent = options;
          return { ok: true, outboundId: "wamid.rate" };
        },
      }
    );
    assert.equal(result.sent, true);
    assert.equal(result.channel, "template");
    assert.equal(sent.name, "ishyiga_conversation_satisfaction");
    assert.equal(sent.language, "en");
  });

  it("does not send a rejected rating template", async () => {
    let called = false;
    const result = await requestFeedback(
      {
        conversationId: "c1",
        customerId: "u1",
        whatsappNumber: "250788000000",
        lastCustomerAt: "2020-01-01T00:00:00.000Z",
      },
      queryFor("REJECTED"),
      {
        sendTemplate: async () => {
          called = true;
          return { ok: true, outboundId: "wamid.rate" };
        },
      }
    );
    assert.equal(result.sent, false);
    assert.equal(result.reason, "template_not_approved");
    assert.equal(called, false);
  });
});

function looksLikeNormal(text) {
  return interpretReportRequest(text).looksLikeReport;
}
