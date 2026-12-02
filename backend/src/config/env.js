const path = require("path");
const { sanitizeSecret, sanitizeUrl } = require("./envSanitize");

try {
  require("dotenv").config({
    path: path.join(__dirname, "../../.env"),
    override: process.env.CLOUDFLARE_WORKER !== "1",
  });
} catch (_error) {
  // Cloudflare injects secrets onto process.env. There is no local .env file there.
}

function readEnv(name, fallback) {
  const value = process.env[name];
  if (value === undefined || value === "") {
    return fallback;
  }
  return value;
}

function readSecretEnv(name, fallback) {
  const value = readEnv(name, fallback);
  return typeof value === "string" ? sanitizeSecret(value) : value;
}

function readUrlEnv(name, fallback) {
  const value = readEnv(name, fallback);
  return typeof value === "string" ? sanitizeUrl(value) : value;
}

function requireEnv(name) {
  const value = process.env[name];
  if (value === undefined || value === "") {
    throw new Error(`${name} is required`);
  }
  return value;
}

function readPollMs(name, fallback) {
  const parsed = Number(readEnv(name, String(fallback)));
  if (!Number.isInteger(parsed) || parsed < 15000) {
    return fallback;
  }
  return parsed;
}

const env = {
  nodeEnv: readEnv("NODE_ENV", "development"),
  port: Number(readEnv("PORT", "4000")),
  databaseUrl: requireEnv("DATABASE_URL"),
  whatsappVerifyToken: requireEnv("WHATSAPP_VERIFY_TOKEN"),
  whatsappAppSecret: readEnv("WHATSAPP_APP_SECRET", ""),
  whatsappAccessToken: readEnv("WHATSAPP_ACCESS_TOKEN", ""),
  whatsappPhoneNumberId: readEnv("WHATSAPP_PHONE_NUMBER_ID", ""),
  whatsappApiVersion: readEnv("WHATSAPP_API_VERSION", "v23.0"),
  whatsappQualityPollMs: readPollMs("WHATSAPP_QUALITY_POLL_MS", 60000),
  whatsappQualityAlertTo: readEnv("WHATSAPP_QUALITY_ALERT_TO", "").replace(/\D/g, ""),
  openaiApiKey: readSecretEnv("OPENAI_API_KEY", ""),
  openaiAdminKey: readSecretEnv("OPENAI_ADMIN_KEY", ""),
  openaiModel: readEnv("OPENAI_MODEL", "gpt-5.6-sol"),
  openaiVisionModel: readEnv(
    "OPENAI_VISION_MODEL",
    readEnv("OPENAI_MODEL", "gpt-5.6-sol")
  ),
  openaiEmbeddingModel: readEnv("OPENAI_EMBEDDING_MODEL", "text-embedding-3-small"),
  groqApiKey: readSecretEnv("GROQ_API_KEY", ""),
  groqModel: readEnv("GROQ_MODEL", "openai/gpt-oss-20b"),
  ishyigaVideoTutorialUrl: readEnv("ISHYIGA_VIDEO_TUTORIAL_URL", ""),
  ishyigaOnlineGuideUrl: readEnv("ISHYIGA_ONLINE_GUIDE_URL", ""),
  customerApiUrl: readEnv("CUSTOMER_API_URL", readEnv("CLIENTS_API_URL", "")),
  customerApiSessionCookie: readEnv("CUSTOMER_API_SESSION_COOKIE", ""),
  customerApiTimeoutMs: Number(
    readEnv("CUSTOMER_API_TIMEOUT_MS", readEnv("CLIENTS_API_TIMEOUT_MS", "8000"))
  ),
  clientsApiUrl: readEnv("CUSTOMER_API_URL", readEnv("CLIENTS_API_URL", "")),
  clientsApiKey: readEnv(
    "CLIENTS_API_KEY",
    readEnv("CUSTOMER_API_KEY", "")
  ),
  clientsApiTimeoutMs: Number(
    readEnv("CUSTOMER_API_TIMEOUT_MS", readEnv("CLIENTS_API_TIMEOUT_MS", "8000"))
  ),
  ticketCreationApiKey: readEnv("TICKET_CREATION_API_KEY", ""),
  ishyigaMysqlHost: readEnv("ISHYIGA_MYSQL_HOST", "ishyigahigh.mysql.db"),
  ishyigaMysqlPort: Number(readEnv("ISHYIGA_MYSQL_PORT", "3306")),
  ishyigaMysqlDatabase: readEnv("ISHYIGA_MYSQL_DATABASE", "ishyigahigh"),
  ishyigaMysqlUser: readEnv("ISHYIGA_MYSQL_USER", "ishyigahigh"),
  ishyigaMysqlPassword: readEnv("DB_PASSWORD", ""),
  ishyigaOvhQueryUrl: readUrlEnv("ISHYIGA_OVH_QUERY_URL", ""),
  ishyigaOvhQueryKey: readSecretEnv("ISHYIGA_OVH_QUERY_KEY", ""),
  conversationsApiKey: readSecretEnv("CONVERSATIONS_API_KEY", ""),
  studioJwtSecret: readEnv(
    "STUDIO_JWT_SECRET",
    readEnv("CONVERSATIONS_API_KEY", "")
  ),
  githubWebhookSecret: readEnv("GITHUB_WEBHOOK_SECRET", ""),
  githubToken: readSecretEnv("GITHUB_TOKEN", ""),
  githubRepo: readEnv("GITHUB_REPO", ""),
  publicBaseUrl: readEnv("PUBLIC_BASE_URL", ""),
};

if (!Number.isInteger(env.port) || env.port <= 0) {
  throw new Error("PORT must be a positive integer");
}

if (!env.databaseUrl.startsWith("postgres")) {
  throw new Error("DATABASE_URL must be a PostgreSQL connection string");
}

if (
  !Number.isInteger(env.customerApiTimeoutMs) ||
  env.customerApiTimeoutMs <= 0
) {
  throw new Error("CUSTOMER_API_TIMEOUT_MS must be a positive integer");
}

module.exports = { env };
