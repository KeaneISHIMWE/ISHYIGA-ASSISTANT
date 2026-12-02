const express = require("express");
const {
  listConversations,
  getConversation,
  getConversationByPhone,
} = require("../controllers/conversationsController");

const conversationsRouter = express.Router();

conversationsRouter.get("/", listConversations);
conversationsRouter.get("/by-phone", getConversationByPhone);
conversationsRouter.get("/:id", getConversation);

module.exports = { conversationsRouter };
