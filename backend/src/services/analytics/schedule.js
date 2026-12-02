const pending = new Set();

function retryDelayMs(attempts) {
  return Math.min(60 * 60 * 1000, 15000 * 2 ** Math.max(0, attempts));
}

function scheduleBackground(task) {
  const promise = Promise.resolve()
    .then(task)
    .catch((error) => {
      const { logger } = require("../../utils/logger");
      logger.error("Analytics background task failed", {
        message: error && error.message ? error.message : "unknown",
      });
    });
  pending.add(promise);
  promise.finally(() => pending.delete(promise));
  return promise;
}

function takePending() {
  return [...pending];
}

module.exports = {
  retryDelayMs,
  scheduleBackground,
  takePending,
};
