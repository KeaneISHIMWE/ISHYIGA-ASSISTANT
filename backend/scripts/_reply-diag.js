const fs = require("fs");
const path = require("path");

require("dotenv").config({ path: path.join(__dirname, "../.env") });

function readOauth() {
  const file = path.join(
    process.env.APPDATA,
    "xdg.config",
    ".wrangler",
    "config",
    "default.toml"
  );
  const toml = fs.readFileSync(file, "utf8");
  const match = toml.match(/oauth_token\s*=\s*"([^"]+)"/);
  return match ? match[1] : "";
}

async function main() {
  const version = process.env.WHATSAPP_API_VERSION || "v23.0";
  const phoneId = process.env.WHATSAPP_PHONE_NUMBER_ID;
  const waba = process.env.WHATSAPP_BUSINESS_ACCOUNT_ID;
  const wa = process.env.WHATSAPP_ACCESS_TOKEN;
  const phoneRes = await fetch(
    `https://graph.facebook.com/${version}/${phoneId}?fields=status,quality_rating,health_status,code_verification_status,webhook_configuration`,
    { headers: { Authorization: `Bearer ${wa}` } }
  );
  const phone = await phoneRes.json();
  const health = phone.health_status || {};
  const errors = [];
  for (const entity of health.entities || []) {
    for (const err of entity.errors || []) {
      errors.push({
        type: entity.entity_type,
        code: err.error_code,
        send: entity.can_send_message,
        description: String(err.error_description || "").slice(0, 120),
      });
    }
  }
  console.log(
    JSON.stringify({
      waStatus: phoneRes.status,
      phoneStatus: phone.status || null,
      quality: phone.quality_rating || null,
      canSend: health.can_send_message || null,
      webhook: phone.webhook_configuration || null,
      graphError: phone.error
        ? {
            code: phone.error.code,
            message: String(phone.error.message || "").slice(0, 160),
          }
        : null,
      errors,
    })
  );

  const subRes = await fetch(
    `https://graph.facebook.com/${version}/${waba}/subscribed_apps`,
    { headers: { Authorization: `Bearer ${wa}` } }
  );
  const sub = await subRes.json();
  const apps = (sub.data || []).map((item) => {
    const data = item.whatsapp_business_api_data || item;
    return { id: data.id || null, name: data.name || null };
  });
  console.log(
    JSON.stringify({
      subStatus: subRes.status,
      appCount: apps.length,
      apps,
      subError: sub.error
        ? {
            code: sub.error.code,
            message: String(sub.error.message || "").slice(0, 160),
          }
        : null,
    })
  );

  const model = process.env.OPENAI_MODEL || "gpt-4o-mini";
  const oa = await fetch("https://api.openai.com/v1/chat/completions", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${process.env.OPENAI_API_KEY}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      model,
      messages: [{ role: "user", content: "ok" }],
      max_tokens: 8,
    }),
  });
  const oaBody = await oa.json().catch(() => ({}));
  console.log(
    JSON.stringify({
      openaiStatus: oa.status,
      model,
      errorCode: oaBody.error && oaBody.error.code,
      errorType: oaBody.error && oaBody.error.type,
      errorMessage: oaBody.error
        ? String(oaBody.error.message || "").slice(0, 140)
        : null,
      hasChoice: Boolean(oaBody.choices),
    })
  );

  const appId = "1609911004045525";
  const appSecret = process.env.WHATSAPP_APP_SECRET || "";
  if (appSecret) {
    const appToken = `${appId}|${appSecret}`;
    let hookRes;
    try {
      hookRes = await fetch(
        `https://graph.facebook.com/${version}/${appId}/subscriptions`,
        { headers: { Authorization: `Bearer ${appToken}` } }
      );
    } catch (error) {
      console.log(JSON.stringify({ hookStatus: "fetch_failed", detail: error.message }));
      hookRes = null;
    }
    const hook = hookRes ? await hookRes.json() : { data: [] };
    const fields = (hook.data || []).map((item) => ({
      object: item.object,
      callback: item.callback_url || null,
      active: item.active,
      fields: (item.fields || []).map((field) => field.name),
    }));
    console.log(
      JSON.stringify({
        hookStatus: hookRes.status,
        fields,
        hookError: hook.error
          ? {
              code: hook.error.code,
              message: String(hook.error.message || "").slice(0, 160),
            }
          : null,
      })
    );
  } else {
    console.log(JSON.stringify({ hookStatus: "no_app_secret" }));
  }

  const oauth = readOauth();
  const account = "3ed8614c00f3a0bf4c015752fdca7687";
  const now = Date.now();
  const from = now - 6 * 60 * 60 * 1000;
  const q = await fetch(
    `https://api.cloudflare.com/client/v4/accounts/${account}/workers/observability/telemetry/query`,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${oauth}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        queryId: "workers-logs-events",
        timeframe: { from, to: now },
        parameters: {
          datasets: ["cloudflare-workers"],
          filters: [
            {
              key: "$metadata.service",
              operation: "eq",
              value: "ishyiga-assistant",
              type: "string",
            },
          ],
          limit: 20,
        },
        view: "events",
      }),
    }
  );
  const qText = await q.text();
  console.log("logsStatus", q.status, qText.slice(0, 2000));
}

main().catch((error) => {
  console.error("DIAG", error.message);
  process.exit(1);
});
