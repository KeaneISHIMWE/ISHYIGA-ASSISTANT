const { describe, it, beforeEach } = require("node:test");
const assert = require("node:assert/strict");
const { sendTextMessage } = require("../src/services/whatsappService");
const {
  refreshQuality,
  refreshQualityIfStale,
  getQualityReport,
  ingestQualityWebhook,
  resetQualityState,
} = require("../src/services/whatsappQuality");

function graphResponse(body, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  };
}

describe("WhatsApp quality rating", { concurrency: false }, () => {
  beforeEach(() => {
    resetQualityState();
  });

  it("keeps sending when the rating is High (green)", async () => {
    const report = await refreshQuality({
      accessToken: "test-token",
      phoneNumberId: "123456789",
      apiVersion: "v23.0",
      fetchFn: async (url, options) => {
        assert.match(url, /\/v23\.0\/123456789\?/);
        assert.match(url, /quality_rating/);
        assert.equal(options.headers.Authorization, "Bearer test-token");
        return graphResponse({
          display_phone_number: "+250 798 687 932",
          verified_name: "Rwanda Ishyiga Software",
          status: "CONNECTED",
          quality_rating: "GREEN",
          messaging_limit_tier: "TIER_1K",
        });
      },
    });

    assert.equal(report.phoneNumber, "+250 798 687 932");
    assert.equal(report.name, "Rwanda Ishyiga Software");
    assert.equal(report.status, "CONNECTED");
    assert.equal(report.qualityRating, "High");
    assert.equal(report.qualityColor, "green");
    assert.equal(report.sending, true);
    assert.equal(report.pausedReason, null);
  });

  it("stops sending when the rating turns Medium (yellow)", async () => {
    const report = await refreshQuality({
      accessToken: "test-token",
      phoneNumberId: "123456789",
      apiVersion: "v23.0",
      fetchFn: async () =>
        graphResponse({
          display_phone_number: "+250 798 687 932",
          verified_name: "Rwanda Ishyiga Software",
          status: "CONNECTED",
          quality_rating: "YELLOW",
        }),
    });

    assert.equal(report.qualityRating, "Medium");
    assert.equal(report.qualityColor, "yellow");
    assert.equal(report.sending, false);
    assert.equal(report.pausedReason, "yellow");
  });

  it("stops sending when the rating is Low (red) or the number is flagged", async () => {
    const red = await refreshQuality({
      accessToken: "test-token",
      phoneNumberId: "123456789",
      apiVersion: "v23.0",
      fetchFn: async () =>
        graphResponse({
          status: "CONNECTED",
          quality_score: { score: "RED" },
        }),
    });
    assert.equal(red.qualityColor, "red");
    assert.equal(red.sending, false);
    assert.equal(red.pausedReason, "red");

    resetQualityState();
    const flagged = await refreshQuality({
      accessToken: "test-token",
      phoneNumberId: "123456789",
      apiVersion: "v23.0",
      fetchFn: async () =>
        graphResponse({
          status: "FLAGGED",
          quality_rating: "GREEN",
        }),
    });
    assert.equal(flagged.sending, false);
    assert.equal(flagged.pausedReason, "flagged");
  });

  it("keeps the pause when a later quality check fails", async () => {
    await refreshQuality({
      accessToken: "test-token",
      phoneNumberId: "123456789",
      apiVersion: "v23.0",
      now: 1_000,
      fetchFn: async () => graphResponse({ quality_rating: "YELLOW", status: "CONNECTED" }),
    });

    const report = await refreshQuality({
      accessToken: "test-token",
      phoneNumberId: "123456789",
      apiVersion: "v23.0",
      now: 2_000,
      fetchFn: async () => graphResponse({}, 500),
    });

    assert.equal(report.sending, false);
    assert.equal(report.pausedReason, "yellow");
    assert.equal(report.error, "api_error");
  });

  it("pauses immediately on a quality webhook and resumes only after green", async () => {
    await refreshQuality({
      accessToken: "test-token",
      phoneNumberId: "123456789",
      apiVersion: "v23.0",
      now: 1_000,
      fetchFn: async () =>
        graphResponse({
          quality_rating: "GREEN",
          status: "CONNECTED",
          verified_name: "Rwanda Ishyiga Software",
        }),
    });

    const paused = ingestQualityWebhook({
      object: "whatsapp_business_account",
      entry: [
        {
          changes: [
            {
              field: "phone_number_quality_update",
              value: {
                display_phone_number: "+250 798 687 932",
                event: "FLAGGED",
                current_limit: "TIER_1K",
              },
            },
          ],
        },
      ],
    });

    assert.equal(paused.updated, true);
    assert.equal(paused.event, "FLAGGED");
    assert.equal(paused.sending, false);
    assert.equal(paused.qualityColor, "yellow");

    const unflagged = ingestQualityWebhook({
      object: "whatsapp_business_account",
      entry: [
        {
          changes: [
            {
              field: "phone_number_quality_update",
              value: { event: "UNFLAGGED" },
            },
          ],
        },
      ],
    });
    assert.equal(unflagged.sending, false);

    const resumed = await refreshQualityIfStale({
      accessToken: "test-token",
      phoneNumberId: "123456789",
      apiVersion: "v23.0",
      pollMs: 1000,
      now: 5_000,
      fetchFn: async () =>
        graphResponse({ quality_rating: "GREEN", status: "CONNECTED" }),
    });
    assert.equal(resumed.sending, true);
    assert.equal(resumed.qualityColor, "green");
    assert.equal(getQualityReport().sending, true);
  });

  it("does not post a message while the rating is yellow", async () => {
    await refreshQuality({
      accessToken: "test-token",
      phoneNumberId: "123456789",
      apiVersion: "v23.0",
      fetchFn: async () => graphResponse({ quality_rating: "YELLOW", status: "CONNECTED" }),
    });

    let posts = 0;
    const result = await sendTextMessage({
      to: "250788000000",
      body: "Hello",
      accessToken: "test-token",
      phoneNumberId: "123456789",
      apiVersion: "v23.0",
      checkQuality: true,
      fetchFn: async () => {
        posts += 1;
        return graphResponse({ messages: [{ id: "wamid.SHOULD_NOT_SEND" }] });
      },
    });

    assert.equal(posts, 0);
    assert.equal(result.ok, false);
    assert.equal(result.error, "quality_paused");
    assert.equal(result.qualityColor, "yellow");
  });

  it("posts a message while the rating is green", async () => {
    await refreshQuality({
      accessToken: "test-token",
      phoneNumberId: "123456789",
      apiVersion: "v23.0",
      fetchFn: async () => graphResponse({ quality_rating: "GREEN", status: "CONNECTED" }),
    });

    let posts = 0;
    const result = await sendTextMessage({
      to: "250788000000",
      body: "Hello",
      accessToken: "test-token",
      phoneNumberId: "123456789",
      apiVersion: "v23.0",
      checkQuality: true,
      fetchFn: async () => {
        posts += 1;
        return graphResponse({ messages: [{ id: "wamid.OUT1" }] });
      },
    });

    assert.equal(posts, 1);
    assert.equal(result.ok, true);
    assert.equal(result.outboundId, "wamid.OUT1");
  });

  it("alerts once when the rating turns Medium and stays quiet while it stays there", async () => {
    const alerts = [];
    const notifyFn = (report) => {
      alerts.push(report.pausedReason);
    };
    const options = {
      accessToken: "test-token",
      phoneNumberId: "123456789",
      apiVersion: "v23.0",
      notifyFn,
      fetchFn: async () =>
        graphResponse({
          display_phone_number: "+250 798 687 932",
          status: "CONNECTED",
          quality_rating: "MEDIUM",
        }),
    };

    const first = await refreshQuality(options);
    const second = await refreshQuality({ ...options, now: 5_000 });

    assert.equal(first.qualityColor, "yellow");
    assert.equal(first.pausedReason, "yellow");
    assert.equal(second.pausedReason, "yellow");
    assert.deepEqual(alerts, ["yellow"]);
  });

  it("keeps sending when account health is limited and the rating is still green", async () => {
    const alerts = [];
    const report = await refreshQuality({
      accessToken: "test-token",
      phoneNumberId: "123456789",
      apiVersion: "v23.0",
      notifyFn: (item) => {
        alerts.push(item);
      },
      fetchFn: async () =>
        graphResponse({
          display_phone_number: "+250 798 687 932",
          status: "CONNECTED",
          quality_rating: "GREEN",
          health_status: {
            can_send_message: "LIMITED",
            entities: [
              {
                entity_type: "WABA",
                can_send_message: "LIMITED",
                errors: [
                  {
                    error_code: 141006,
                    error_description: "Payment method has an error",
                  },
                ],
              },
            ],
          },
        }),
    });

    assert.equal(report.sending, true);
    assert.equal(report.pausedReason, null);
    assert.equal(report.alertDescription, "Payment method has an error");
    assert.equal(alerts.length, 0);
  });

  it("alerts on a scheduled disable and does not clear it on a still-green poll", async () => {
    const alerts = [];
    const notifyFn = (report) => {
      alerts.push(report.pausedReason);
    };
    await refreshQuality({
      accessToken: "test-token",
      phoneNumberId: "123456789",
      apiVersion: "v23.0",
      now: 1_000,
      notifyFn,
      fetchFn: async () =>
        graphResponse({ quality_rating: "GREEN", status: "CONNECTED" }),
    });

    const paused = ingestQualityWebhook(
      {
        object: "whatsapp_business_account",
        entry: [
          {
            changes: [
              {
                field: "account_update",
                value: {
                  event: "DISABLED_UPDATE",
                  ban_info: {
                    waba_ban_state: "SCHEDULE_FOR_DISABLE",
                    waba_ban_date: "April 17, 2026",
                  },
                },
              },
            ],
          },
        ],
      },
      { notifyFn }
    );

    assert.equal(paused.sending, false);
    assert.equal(paused.pausedReason, "scheduled_disable");
    assert.equal(paused.qualityColor, "yellow");
    assert.equal(paused.banDate, "April 17, 2026");

    const held = await refreshQuality({
      accessToken: "test-token",
      phoneNumberId: "123456789",
      apiVersion: "v23.0",
      now: Date.now(),
      notifyFn,
      fetchFn: async () =>
        graphResponse({ quality_rating: "GREEN", status: "CONNECTED" }),
    });

    assert.equal(held.sending, false);
    assert.equal(held.pausedReason, "scheduled_disable");
    assert.deepEqual(alerts, ["scheduled_disable"]);
  });

  it("pauses when Graph reports the account is already banned", async () => {
    const alerts = [];
    await refreshQuality({
      accessToken: "test-token",
      phoneNumberId: "123456789",
      apiVersion: "v23.0",
      notifyFn: (report) => alerts.push(report.pausedReason),
      fetchFn: async () =>
        graphResponse({ quality_rating: "GREEN", status: "CONNECTED" }),
    });

    const banned = await refreshQuality({
      accessToken: "test-token",
      phoneNumberId: "123456789",
      apiVersion: "v23.0",
      now: 5_000,
      notifyFn: (report) => alerts.push(report.pausedReason),
      fetchFn: async () =>
        graphResponse({ error: { code: 141014, message: "Account banned" } }, 400),
    });

    assert.equal(banned.sending, false);
    assert.equal(banned.pausedReason, "banned");
    assert.equal(banned.qualityColor, "red");
    assert.deepEqual(alerts, ["banned"]);
  });

  it("does not treat a throughput webhook as a quality rating", async () => {
    await refreshQuality({
      accessToken: "test-token",
      phoneNumberId: "123456789",
      apiVersion: "v23.0",
      fetchFn: async () =>
        graphResponse({ quality_rating: "GREEN", status: "CONNECTED" }),
    });

    const update = ingestQualityWebhook({
      object: "whatsapp_business_account",
      entry: [
        {
          changes: [
            {
              field: "phone_number_quality_update",
              value: {
                display_phone_number: "+250 798 687 932",
                event: "THROUGHPUT_UPGRADE",
                current_limit: "TIER_UNLIMITED",
              },
            },
          ],
        },
      ],
    });

    assert.equal(update.updated, true);
    assert.equal(update.needsPoll, true);
    assert.equal(update.sending, true);
    assert.equal(update.qualityColor, "green");
  });

  it("ignores an add-phone restriction and pauses a messaging restriction", async () => {
    const ignored = ingestQualityWebhook({
      object: "whatsapp_business_account",
      entry: [
        {
          changes: [
            {
              field: "account_update",
              value: {
                event: "ACCOUNT_RESTRICTION",
                restriction_info: [
                  { restriction_type: "RESTRICTED_ADD_PHONE_NUMBER_ACTION" },
                ],
              },
            },
          ],
        },
      ],
    });
    assert.equal(ignored.updated, false);
    assert.equal(ignored.sending, true);

    const paused = ingestQualityWebhook({
      object: "whatsapp_business_account",
      entry: [
        {
          changes: [
            {
              field: "account_update",
              value: {
                event: "ACCOUNT_RESTRICTION",
                restriction_info: [
                  { restriction_type: "RESTRICTED_BIZ_INITIATED_MESSAGING" },
                ],
              },
            },
          ],
        },
      ],
    });
    assert.equal(paused.updated, true);
    assert.equal(paused.sending, false);
    assert.equal(paused.qualityColor, "yellow");
    assert.equal(paused.pausedReason, "limited");
  });
});
