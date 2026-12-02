import { handleAsNodeRequest } from "cloudflare:node";
import appModule from "../../backend/src/app.js";
import { closePool } from "../../backend/src/config/db.js";
import analyticsSchedule from "../../backend/src/services/analytics/schedule.js";
import analyticsRunner from "../../backend/src/services/analytics/runner.js";

const app = appModule.app || appModule;
let nextPort = 20000;

export default {
  async fetch(request, env, ctx) {
    if (env.DB) {
      globalThis.__ISHYIGA_D1 = env.DB;
    }

    const port = nextPort;
    nextPort += 1;
    const server = app.listen(port);
    if (!server.listening) {
      await new Promise((resolve, reject) => {
        server.once("listening", resolve);
        server.once("error", reject);
      });
    }

    try {
      const response = await handleAsNodeRequest(port, request);
      const body = await response.arrayBuffer();
      const headers = new Headers(response.headers);
      headers.delete("content-length");
      headers.delete("transfer-encoding");
      const jobs = analyticsSchedule.takePending();
      if (jobs.length) {
        ctx.waitUntil(Promise.all(jobs));
      }
      return new Response(body, {
        status: response.status,
        statusText: response.statusText,
        headers,
      });
    } finally {
      server.close();
      await closePool();
    }
  },

  async scheduled(_event, env, ctx) {
    if (env.DB) {
      globalThis.__ISHYIGA_D1 = env.DB;
    }
    ctx.waitUntil(analyticsRunner.processDueJobs());
  },
};
