const express = require("express");
const { requireConversationsAuth } = require("../middleware/conversationsAuth");
const {
  generate,
  listReports,
  getReport,
  downloadReport,
} = require("../controllers/analyticsController");

const reportsRouter = express.Router();

function allowTokenOrKey(req, res, next) {
  if (req.query && req.query.token) {
    return next();
  }
  return requireConversationsAuth(req, res, next);
}

reportsRouter.post("/generate", requireConversationsAuth, generate);
reportsRouter.get("/", requireConversationsAuth, listReports);
reportsRouter.get("/:id/download", allowTokenOrKey, downloadReport);
reportsRouter.get("/:id", requireConversationsAuth, getReport);

module.exports = { reportsRouter };
