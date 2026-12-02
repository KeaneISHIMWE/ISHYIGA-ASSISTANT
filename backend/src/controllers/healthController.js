const {
  checkDatabaseConnection,
  checkDatabaseSchema,
} = require("../config/db");
const { env } = require("../config/env");
const { isIshyigaMysqlConfigured } = require("../config/ishyigaMysql");
const { guideIndexStats } = require("../guides");
const {
  getQualityReport,
  refreshQualityIfStale,
} = require("../services/whatsappQuality");

async function getHealth(_req, res) {
  const connection = await checkDatabaseConnection();
  const schema = connection.connected
    ? await checkDatabaseSchema()
    : { ready: false, tables: {} };
  const healthy = connection.connected && schema.ready;

  res.status(healthy ? 200 : 503).json({
    status: healthy ? "ok" : "degraded",
    service: "ishyiga-whatsapp-assistant",
    phase: 12,
    timestamp: new Date().toISOString(),
    database: {
      connected: connection.connected,
      schemaReady: schema.ready,
      tables: schema.tables,
    },
    gitSha: String(process.env.RAILWAY_GIT_COMMIT_SHA || "").slice(0, 12),
    integrations: {
      openaiConfigured: Boolean(env.openaiApiKey),
      whatsappSendConfigured: Boolean(
        env.whatsappAccessToken && env.whatsappPhoneNumberId
      ),
      clientsApiConfigured: isIshyigaMysqlConfigured(),
      conversationsApiProtected: Boolean(env.conversationsApiKey),
      guidesIndexed: guideIndexStats().chunks,
    },
    whatsappQuality: getQualityReport(),
  });
}

async function getWhatsAppQuality(_req, res) {
  const report = await refreshQualityIfStale();
  res.status(200).json(report);
}

module.exports = { getHealth, getWhatsAppQuality };
