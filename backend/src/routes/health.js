const express = require("express");
const { getHealth, getWhatsAppQuality } = require("../controllers/healthController");

const healthRouter = express.Router();

healthRouter.get("/", getHealth);
healthRouter.get("/quality", getWhatsAppQuality);

module.exports = { healthRouter };
