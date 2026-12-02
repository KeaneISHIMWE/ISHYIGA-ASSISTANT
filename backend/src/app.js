const path = require("path");
const express = require("express");
const { env } = require("./config/env");
const { requestLogger } = require("./middleware/requestLogger");
const { allowPublicReadCors } = require("./middleware/cors");
const { healthRouter } = require("./routes/health");
const { messagesRouter } = require("./routes/messages");
const { webhookRouter } = require("./routes/webhook");
const { conversationsRouter } = require("./routes/conversations");
const { dashboardRouter } = require("./routes/dashboard");
const { openapiRouter } = require("./routes/openapi");
const { studioRouter } = require("./routes/studio");
const { accountRouter } = require("./routes/account");
const { aiStudioRouter } = require("./routes/aiStudio");
const { analyticsRouter } = require("./routes/analytics");
const { reportsRouter } = require("./routes/reports");
const { githubRouter } = require("./routes/github");

const app = express();

if (env.nodeEnv === "production") {
  app.set("trust proxy", 1);
}

app.use(
  express.json({
    limit: "2mb",
    verify: (req, _res, buffer) => {
      req.rawBody = buffer;
    },
  })
);
app.use(requestLogger);
app.use(allowPublicReadCors);

app.use("/api/health", healthRouter);
app.use("/api/messages", messagesRouter);
app.use("/api/conversations", conversationsRouter);
app.use("/api/dashboard", dashboardRouter);
app.use("/api/openapi.json", openapiRouter);
app.use("/api/studio", studioRouter);
app.use("/api/account", accountRouter);
app.use("/api/ai-studio", aiStudioRouter);
app.use("/api/analytics", analyticsRouter);
app.use("/api/reports", reportsRouter);
app.use("/api/integrations/github", githubRouter);
app.use("/webhook", webhookRouter);
if (process.env.CLOUDFLARE_WORKER !== "1" || process.env.ANALYTICS_PREVIEW === "1") {
  app.use(express.static(path.join(__dirname, "../public"), { extensions: ["html"] }));
}

app.use((req, res) => {
  res.status(404).json({
    error: "Not found",
    path: req.originalUrl,
  });
});

app.use((err, _req, res, _next) => {
  if (err instanceof SyntaxError && err.status === 400 && "body" in err) {
    return res.status(400).json({ error: "Invalid JSON body" });
  }

  const statusCode = err.statusCode || 500;
  res.status(statusCode).json({
    error: "Internal server error",
  });
});

module.exports = { app };
