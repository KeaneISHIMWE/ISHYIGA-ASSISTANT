const { logger } = require("../../utils/logger");
const { unrecordedUsage } = require("./tokenUsage");

const USAGE_PATHS = [
  "/v1/organization/usage/completions",
  "/v1/organization/usage/embeddings",
];
const SUCCESS_CACHE_MS = 10 * 60 * 1000;
const FAILURE_CACHE_MS = 60 * 1000;
const cache = new Map();

function addBuckets(buckets, totals) {
  for (const bucket of buckets || []) {
    for (const result of (bucket && bucket.results) || []) {
      totals.inputTokens += Number(result.input_tokens) || 0;
      totals.outputTokens += Number(result.output_tokens) || 0;
      totals.cachedTokens += Number(result.input_cached_tokens) || 0;
      totals.requests += Number(result.num_model_requests) || 0;
    }
  }
}

async function readJson(response) {
  const text = await response.text();
  if (!text) {
    return {};
  }
  try {
    return JSON.parse(text);
  } catch (_error) {
    return {};
  }
}

async function fetchPages(fetchImpl, apiKey, path, startTime, endTime) {
  const buckets = [];
  let page = "";
  for (let attempt = 0; attempt < 16; attempt += 1) {
    const url = new URL(`https://api.openai.com${path}`);
    url.searchParams.set("start_time", String(startTime));
    url.searchParams.set("end_time", String(endTime));
    url.searchParams.set("bucket_width", "1d");
    url.searchParams.set("limit", "31");
    if (page) {
      url.searchParams.set("page", page);
    }
    const response = await fetchImpl(url, {
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
      },
      signal: AbortSignal.timeout(15000),
    });
    const body = await readJson(response);
    if (!response.ok) {
      const error = new Error("OpenAI usage request failed");
      error.status = response.status;
      throw error;
    }
    if (Array.isArray(body.data)) {
      buckets.push(...body.data);
    }
    if (!body.has_more || !body.next_page) {
      break;
    }
    page = body.next_page;
  }
  return buckets;
}

function remembered(key, useCache) {
  if (!useCache) {
    return null;
  }
  const hit = cache.get(key);
  if (!hit) {
    return null;
  }
  const age = Date.now() - hit.at;
  const limit = hit.value.status === "recorded" ? SUCCESS_CACHE_MS : FAILURE_CACHE_MS;
  if (age > limit) {
    cache.delete(key);
    return null;
  }
  return hit.value;
}

async function fetchOpenAIAccountUsage(bounds, options = {}) {
  let apiKey = options.apiKey || "";
  if (!apiKey) {
    const { env } = require("../../config/env");
    apiKey = env.openaiAdminKey || env.openaiApiKey || "";
  }
  if (!apiKey || !bounds || !bounds.startUtc || !bounds.endUtc) {
    return unrecordedUsage();
  }
  const start = Math.floor(new Date(bounds.startUtc).getTime() / 1000);
  const end = Math.floor(new Date(bounds.endUtc).getTime() / 1000);
  if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) {
    return unrecordedUsage();
  }
  const key = `${start}|${end}`;
  const cached = remembered(key, options.useCache !== false);
  if (cached) {
    return cached;
  }
  const fetchImpl = options.fetchImpl || globalThis.fetch;
  const totals = {
    inputTokens: 0,
    outputTokens: 0,
    cachedTokens: 0,
    requests: 0,
  };
  try {
    let sawSuccess = false;
    for (const path of USAGE_PATHS) {
      try {
        const buckets = await fetchPages(fetchImpl, apiKey, path, start, end);
        addBuckets(buckets, totals);
        sawSuccess = true;
      } catch (error) {
        if (!sawSuccess || error.status === 401 || error.status === 403) {
          throw error;
        }
        logger.error("OpenAI usage endpoint skipped", {
          path,
          status: error.status || null,
        });
      }
    }
    const value = {
      status: "recorded",
      requests: totals.requests,
      inputTokens: totals.inputTokens,
      outputTokens: totals.outputTokens,
      cachedTokens: totals.cachedTokens,
      totalTokens: totals.inputTokens + totals.outputTokens,
    };
    cache.set(key, { at: Date.now(), value });
    return value;
  } catch (error) {
    logger.error("OpenAI usage was not loaded", {
      status: error.status || null,
      message: error.message,
    });
    const value = unrecordedUsage();
    cache.set(key, { at: Date.now(), value });
    return value;
  }
}

function clearOpenAIUsageCache() {
  cache.clear();
}

module.exports = {
  addBuckets,
  fetchOpenAIAccountUsage,
  clearOpenAIUsageCache,
};
