const express = require("express");
const {
  overview,
  customers,
  conversations,
  faqs,
  activity,
  satisfaction,
  developers,
  systemActivities,
} = require("../controllers/analyticsController");

const analyticsRouter = express.Router();

analyticsRouter.get("/overview", overview);
analyticsRouter.get("/customers", customers);
analyticsRouter.get("/conversations", conversations);
analyticsRouter.get("/faqs", faqs);
analyticsRouter.get("/activity", activity);
analyticsRouter.get("/satisfaction", satisfaction);
analyticsRouter.get("/developers", developers);
analyticsRouter.get("/system-activities", systemActivities);

module.exports = { analyticsRouter };
