const express = require("express");
const { env } = require("../config/env");
const { logger } = require("../utils/logger");
const { isValidSignature } = require("../services/whatsappService");
const { analyticsReady, enqueueJob } = require("../services/analytics/store");
const { scheduleBackground } = require("../services/analytics/schedule");
const { processDueJobs } = require("../services/analytics/runner");

const githubRouter = express.Router();

githubRouter.post("/", async (req, res) => {
  const signature = isValidSignature(
    req.rawBody || Buffer.from(""),
    req.get("x-hub-signature-256"),
    env.githubWebhookSecret
  );
  if (!env.githubWebhookSecret || !signature.valid) {
    return res.status(401).json({ error: "Invalid signature" });
  }
  const eventName = req.get("x-github-event") || "";
  if (!(await analyticsReady())) {
    return res.status(503).json({
      error: "Analytics tables are not installed. Apply migration 009 after a backup.",
    });
  }
  const delivery = req.get("x-github-delivery") || `${eventName}:${Date.now()}`;
  try {
    await enqueueJob({
      jobType: "github_delivery",
      payload: { eventName, body: req.body },
      idempotencyKey: `github-delivery:${delivery}`,
    });
    scheduleBackground(() => processDueJobs());
    logger.info("GitHub delivery queued", { eventName });
    return res.status(202).json({ status: "queued" });
  } catch (error) {
    logger.error("GitHub delivery failed", { message: error.message });
    return res.status(500).json({ error: "GitHub delivery failed" });
  }
});

module.exports = { githubRouter };
