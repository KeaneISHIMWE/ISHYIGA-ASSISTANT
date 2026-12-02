const path = require("path");
const { spawn } = require("child_process");

require("dotenv").config({ path: path.join(__dirname, "../.env") });

const WORKER = "https://ishyiga-assistant.ekofi.workers.dev/webhook";
const version = process.env.WHATSAPP_API_VERSION || "v23.0";
const phoneId = process.env.WHATSAPP_PHONE_NUMBER_ID;
const token = process.env.WHATSAPP_ACCESS_TOKEN;
const verify = process.env.WHATSAPP_VERIFY_TOKEN;

function putSecret(name, value) {
  return new Promise((resolve, reject) => {
    const child = spawn("npx", ["wrangler", "secret", "put", name], {
      cwd: path.join(__dirname, "../.."),
      shell: true,
      stdio: ["pipe", "inherit", "inherit"],
    });
    child.stdin.end(value);
    child.on("exit", (code) => {
      if (code === 0) {
        resolve();
        return;
      }
      reject(new Error(`secret ${name} failed`));
    });
  });
}

async function verifyWorker() {
  const url = new URL(WORKER);
  url.searchParams.set("hub.mode", "subscribe");
  url.searchParams.set("hub.verify_token", verify);
  url.searchParams.set("hub.challenge", "ishyiga-ready");
  const response = await fetch(url);
  const body = await response.text();
  return { status: response.status, ok: body === "ishyiga-ready" };
}

async function main() {
  await putSecret("OPENAI_API_KEY", process.env.OPENAI_API_KEY || "");
  await putSecret("OPENAI_MODEL", process.env.OPENAI_MODEL || "gpt-4o-mini");
  await putSecret("WHATSAPP_ACCESS_TOKEN", token);
  const before = await verifyWorker();
  console.log(JSON.stringify({ workerVerifyBefore: before }));
  if (!before.ok) {
    await putSecret("WHATSAPP_VERIFY_TOKEN", verify);
    const after = await verifyWorker();
    console.log(JSON.stringify({ workerVerifyAfter: after }));
    if (!after.ok) {
      throw new Error("worker rejected the verify token");
    }
  }

  const response = await fetch(
    `https://graph.facebook.com/${version}/${phoneId}`,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        webhook_configuration: {
          override_callback_uri: WORKER,
          verify_token: verify,
        },
      }),
    }
  );
  const data = await response.json();
  console.log(
    JSON.stringify({
      updateStatus: response.status,
      success: data.success === true,
      error: data.error
        ? {
            code: data.error.code,
            message: String(data.error.message || "").slice(0, 180),
          }
        : null,
    })
  );

  const check = await fetch(
    `https://graph.facebook.com/${version}/${phoneId}?fields=webhook_configuration`,
    { headers: { Authorization: `Bearer ${token}` } }
  );
  const current = await check.json();
  console.log(
    JSON.stringify({
      webhook: current.webhook_configuration || null,
      error: current.error
        ? String(current.error.message || "").slice(0, 160)
        : null,
    })
  );
}

main().catch((error) => {
  console.error("POINT", error.message);
  process.exit(1);
});
