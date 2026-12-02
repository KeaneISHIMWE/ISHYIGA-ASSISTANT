const OpenAI = require("openai");
const { env } = require("../config/env");
const { logger } = require("../utils/logger");
const { SYSTEM_PROMPT } = require("./supportSystemPrompt");
const {
  formatConversationMemory,
} = require("./conversationMemoryService");
const { retrieveGuideContext } = require("../guides/chatHandler");
const { listAllTutorialsBrief } = require("../guides/tutorials");
const { noteModelUsage } = require("./analytics/tokenUsage");

const REQUEST_TIMEOUT_MS = 60_000;
const MAX_HISTORY_MESSAGES = 40;
const GROQ_CHAR_BUDGET = 6000;
const GROQ_RETRY_CHAR_BUDGET = 1800;
const FALLBACK_REPLY =
  "We're currently experiencing a technical issue that is preventing me from responding properly. Please reach out again after 30 minutes. We apologize for the inconvenience.";
const ESCALATION_REPLY =
  "I'm having trouble answering right now. Please contact our support team and we'll help you from there.";
const GREETING_REPLY = "Hello 👋";
const NEW_AI_STUDIO_URL = "https://ishyiga-assistant.ekofi.workers.dev/ai-studio/";
const NEW_AI_STUDIO_REPLY = `Here is the New AI Studio:\n${NEW_AI_STUDIO_URL}`;
const MAX_CONSECUTIVE_FALLBACKS = 2;
const GREETING_ONLY_PATTERN =
  /^(?:hi|hello|hey|good\s+(?:morning|afternoon|evening)|bonjour|salut|muraho|habari)(?:\s+there)?[!.,\s]*$/i;

function createClient(apiKey) {
  return new OpenAI({
    apiKey,
    timeout: REQUEST_TIMEOUT_MS,
  });
}

function extractChatText(response) {
  const message = response && response.choices && response.choices[0]
    ? response.choices[0].message
    : null;
  if (!message) {
    return "";
  }
  if (typeof message.content === "string" && message.content.trim()) {
    return message.content.trim();
  }
  return "";
}

function shrinkText(text, max) {
  const value = String(text || "").trim();
  if (value.length <= max) {
    return value;
  }
  if (max < 80) {
    return value.slice(0, Math.max(max, 0));
  }
  const head = Math.ceil(max * 0.7);
  const tail = Math.max(max - head - 5, 0);
  return `${value.slice(0, head)}\n...\n${value.slice(-tail)}`;
}

function fitGroqMessages(messages, budget = GROQ_CHAR_BUDGET) {
  const items = (Array.isArray(messages) ? messages : [])
    .filter((item) => item && typeof item.content === "string" && item.content.trim())
    .map((item) => ({
      role: item.role === "assistant" || item.role === "system" ? item.role : "user",
      content: item.content.trim(),
    }));
  if (!items.length || budget < 1) {
    return [];
  }

  const share = Math.max(120, Math.floor(budget / items.length));
  let used = 0;
  return items
    .map((item, index) => {
      const room = budget - used;
      if (room <= 0) {
        return null;
      }
      const max = index === items.length - 1 ? room : Math.min(share, room);
      const content = shrinkText(item.content, max);
      used += content.length;
      return content ? { role: item.role, content } : null;
    })
    .filter(Boolean);
}

async function completeWithGroq({
  message,
  history,
  image,
  clientContext,
  conversationSummary,
  guideContext,
  conversationId,
  chunks,
  tutorials,
  hasTutorials,
}) {
  if (!env.groqApiKey || image) {
    return null;
  }
  const modelName = env.groqModel || "openai/gpt-oss-20b";
  const client = new OpenAI({
    apiKey: env.groqApiKey,
    baseURL: "https://api.groq.com/openai/v1",
    timeout: REQUEST_TIMEOUT_MS,
  });
  logger.info("Groq request started", { model: modelName });
  const startedAt = Date.now();
  const built = buildInput(
    message,
    history,
    null,
    clientContext,
    conversationSummary,
    guideContext
  );
  const requestGroq = (budget) =>
    client.chat.completions.create({
      model: modelName,
      messages: fitGroqMessages(built, budget),
      max_tokens: 512,
    });
  try {
    let response;
    try {
      response = await requestGroq(GROQ_CHAR_BUDGET);
    } catch (error) {
      const status = error.status || error.statusCode || null;
      if (status !== 413 && status !== 429) {
        throw error;
      }
      logger.warn("Groq request retrying with a shorter prompt", { status });
      response = await requestGroq(GROQ_RETRY_CHAR_BUDGET);
    }
    const text = extractChatText(response);
    if (!text) {
      logger.warn("Groq response received", { empty: true });
      return null;
    }
    logger.info("Groq response received", {
      model: response.model || modelName,
      durationMs: Date.now() - startedAt,
    });
    await noteModelUsage("reply", response, { model: modelName, conversationId });
    return {
      ok: true,
      reply: text,
      sources: [
        ...chunks.map((chunk) => ({
          fileName: chunk.fileName,
          sectionTitle: chunk.sectionTitle,
        })),
        ...(hasTutorials
          ? tutorials.map((tutorial) => ({
              fileName: "YouTube tutorial",
              sectionTitle: tutorial.title,
              url: tutorial.url,
            }))
          : []),
      ],
    };
  } catch (error) {
    logger.error("Groq request failed", {
      status: error.status || error.statusCode || null,
      detail: typeof error.message === "string" ? error.message.slice(0, 400) : "",
    });
    return null;
  }
}

function normalizeHistory(history) {
  if (!Array.isArray(history)) {
    return [];
  }

  const normalized = history
    .filter(
      (item) =>
        item &&
        (item.role === "user" || item.role === "assistant") &&
        typeof item.content === "string" &&
        item.content.trim()
    )
    .map((item) => ({
      role: item.role,
      content: item.content.trim(),
    }))
    .filter((item) => !isFailedAssistantReply(item.content));

  if (normalized.length <= MAX_HISTORY_MESSAGES) {
    return normalized;
  }

  return normalized.slice(-MAX_HISTORY_MESSAGES);
}

function buildUserContent(message, image) {
  if (!image || typeof image.dataUrl !== "string" || !image.dataUrl) {
    return message;
  }

  return [
    { type: "text", text: message },
    {
      type: "image_url",
      image_url: { url: image.dataUrl },
    },
  ];
}

function combineClientContext(clientContext, conversationSummary) {
  const memoryContext = formatConversationMemory(conversationSummary);
  return [clientContext, memoryContext]
    .filter((part) => typeof part === "string" && part.trim())
    .join("\n\n");
}

function formatServiceResources() {
  const lines = [
    "SERVICE RESOURCES",
    "Official YouTube tutorials (recommend the one that matches the client's question):",
    listAllTutorialsBrief(),
  ];
  if (env.ishyigaVideoTutorialUrl) {
    lines.push(`- Extra video tutorial URL: ${env.ishyigaVideoTutorialUrl}`);
  }
  if (env.ishyigaOnlineGuideUrl) {
    lines.push(`- Online guide URL: ${env.ishyigaOnlineGuideUrl}`);
  }
  return lines.join("\n");
}

function buildSystemPrompt(clientContext, conversationSummary) {
  const combined = combineClientContext(clientContext, conversationSummary);
  return [SYSTEM_PROMPT, formatServiceResources(), combined]
    .filter((part) => typeof part === "string" && part.trim())
    .join("\n\n");
}

function buildInput(
  message,
  history,
  image,
  clientContext,
  conversationSummary,
  guideContext
) {
  const messages = [
    {
      role: "system",
      content: buildSystemPrompt(clientContext, conversationSummary),
    },
  ];
  if (typeof guideContext === "string" && guideContext.trim()) {
    messages.push({
      role: "system",
      content: guideContext.trim(),
    });
  }
  messages.push(...normalizeHistory(history), {
    role: "user",
    content: buildUserContent(message, image),
  });
  return messages;
}

function buildResponseInput(message, history, image) {
  const turns = normalizeHistory(history).map((item) => ({
    role: item.role,
    content: item.content,
  }));

  if (!image || typeof image.dataUrl !== "string" || !image.dataUrl) {
    turns.push({ role: "user", content: message });
    return turns;
  }

  turns.push({
    role: "user",
    content: [
      { type: "input_text", text: message },
      { type: "input_image", image_url: image.dataUrl },
    ],
  });
  return turns;
}

function isFailedAssistantReply(content) {
  return content === FALLBACK_REPLY || content === ESCALATION_REPLY;
}

function countConsecutiveFailedReplies(history) {
  if (!Array.isArray(history)) {
    return 0;
  }

  let count = 0;

  for (let index = history.length - 1; index >= 0; index -= 1) {
    const item = history[index];
    if (!item || item.role === "user") {
      continue;
    }

    if (item.role !== "assistant") {
      break;
    }

    const content = typeof item.content === "string" ? item.content.trim() : "";
    if (!isFailedAssistantReply(content)) {
      break;
    }

    count += 1;
  }

  return count;
}

function asksForNewAiStudioLink(message) {
  if (typeof message !== "string") {
    return false;
  }
  const text = message.trim().toLowerCase().replace(/\s+/g, " ");
  if (!text || text.length > 400) {
    return false;
  }
  if (!/\b(?:new\s+)?ai\s+studio\b/.test(text)) {
    return false;
  }
  return /\b(?:link|url|lien|website|site|open|access|send|give|share|want|need|where|how)\b/.test(
    text
  );
}

function isGreetingOnly(message) {
  if (typeof message !== "string") {
    return false;
  }

  return GREETING_ONLY_PATTERN.test(message.trim());
}

function resolveFailedCustomerReply(_history, _reply = FALLBACK_REPLY) {
  return FALLBACK_REPLY;
}

function resolveCustomerFacingFailure(_args = {}) {
  return FALLBACK_REPLY;
}

function failureResult({ message, history, image, error }) {
  return {
    ok: false,
    reply: resolveCustomerFacingFailure({
      message,
      history,
      hasImage: Boolean(image && image.dataUrl),
    }),
    error,
  };
}

function extractTextFromContent(content) {
  if (typeof content === "string") {
    return content.trim();
  }

  if (Array.isArray(content)) {
    return content
      .map((part) => {
        if (typeof part === "string") {
          return part;
        }
        if (part && typeof part.text === "string") {
          return part.text;
        }
        return "";
      })
      .join("")
      .trim();
  }

  return "";
}

function collectOutputText(value, parts = []) {
  if (!value) {
    return parts;
  }

  if (typeof value === "string") {
    if (value.trim()) {
      parts.push(value.trim());
    }
    return parts;
  }

  if (Array.isArray(value)) {
    for (const item of value) {
      collectOutputText(item, parts);
    }
    return parts;
  }

  if (typeof value !== "object") {
    return parts;
  }

  if (typeof value.text === "string" && value.text.trim()) {
    parts.push(value.text.trim());
  }

  if (Array.isArray(value.content)) {
    collectOutputText(value.content, parts);
  }

  return parts;
}

function extractReplyText(response) {
  if (!response) {
    return "";
  }

  if (typeof response.output_text === "string" && response.output_text.trim()) {
    return response.output_text.trim();
  }

  const fromOutput = collectOutputText(response.output).join("\n");
  if (fromOutput) {
    return fromOutput;
  }

  const message =
    response.choices && response.choices[0] ? response.choices[0].message : null;
  if (!message) {
    return "";
  }

  const fromContent = extractTextFromContent(message.content);
  if (fromContent) {
    return fromContent;
  }

  return typeof message.refusal === "string" ? message.refusal.trim() : "";
}

function classifyOpenAIError(error) {
  if (!error) {
    return "unknown";
  }

  const status = error.status || error.statusCode;
  const name = error.name || "";
  const code = error.code || "";
  const message = typeof error.message === "string" ? error.message : "";

  if (
    name === "APIConnectionTimeoutError" ||
    code === "ETIMEDOUT" ||
    /timeout/i.test(message)
  ) {
    return "timeout";
  }

  if (status === 429) {
    if (
      code === "insufficient_quota" ||
      code === "credit_balance_exhausted" ||
      /quota|no credits remaining|credit_balance/i.test(message)
    ) {
      return "insufficient_quota";
    }
    return "rate_limit";
  }

  if (status === 401 || status === 403) {
    return "auth";
  }

  if (
    status === 400 &&
    /function tools|reasoning_effort|reasoning\.effort|unsupported parameter|\btools\b|\btemperature\b/i.test(
      message
    )
  ) {
    return "extras_unsupported";
  }

  if (
    status === 400 &&
    /context|token|too large|maximum/i.test(message)
  ) {
    return "context_length";
  }

  return "api_error";
}

function shouldRetryWithoutHistory(reason, historyCount) {
  return historyCount > 0 && reason === "context_length";
}

function shouldRetryPlainCompletion(reason) {
  return (
    reason === "extras_unsupported" ||
    reason === "api_error" ||
    reason === "timeout"
  );
}

async function generateReply({
  message,
  history = [],
  image,
  client,
  clientContext,
  conversationSummary,
  conversationId,
} = {}) {
  const hasImage = Boolean(image && image.dataUrl);
  if (!hasImage && (typeof message !== "string" || !message.trim())) {
    return failureResult({
      message,
      history,
      image,
      error: "Missing message",
    });
  }

  if (!hasImage && asksForNewAiStudioLink(message)) {
    return {
      ok: true,
      reply: NEW_AI_STUDIO_REPLY,
      sources: [],
    };
  }

  const apiKey = env.openaiApiKey;
  const model = hasImage ? env.openaiVisionModel : env.openaiModel;
  const openai = client || (apiKey ? createClient(apiKey) : null);

  if (!openai) {
    logger.error("OpenAI request failed", { reason: "missing_api_key" });
    return failureResult({
      message,
      history,
      image,
      error: "OpenAI is not configured",
    });
  }

  const trimmedMessage =
    typeof message === "string" && message.trim()
      ? message.trim()
      : "The client sent a screenshot of the problem.";
  const safeHistory = normalizeHistory(history);
  const { chunks, tutorials, guideContext } = await retrieveGuideContext(
    trimmedMessage
  );
  const hasTutorials = Array.isArray(tutorials) && tutorials.length > 0;

  const startedAt = Date.now();
  logger.info("OpenAI request started", {
    model,
    historyCount: safeHistory.length,
    hasSummary: Boolean(
      conversationSummary && String(conversationSummary).trim()
    ),
    hasImage,
  });

  const requestCompletion = async (historyForRequest, extra = {}) => {
    const body = {
      model,
      messages: buildInput(
        trimmedMessage,
        historyForRequest,
        hasImage ? image : null,
        clientContext,
        conversationSummary,
        guideContext
      ),
    };
    if (extra.maxTokens !== false) {
      body.max_completion_tokens = 2048;
    }
    if (extra.temperature === true) {
      body.temperature = 0.2;
    }
    if (extra.reasoning === true) {
      body.reasoning_effort = "none";
    }
    const response = await openai.chat.completions.create(body, {
      timeout: REQUEST_TIMEOUT_MS,
    });
    await noteModelUsage("reply", response, { model, conversationId });
    return response;
  };

  const requestResponse = async (historyForRequest, extra = {}) => {
    const instructions = [
      buildSystemPrompt(clientContext, conversationSummary),
      guideContext,
    ]
      .filter((part) => typeof part === "string" && part.trim())
      .join("\n\n");
    const body = {
      model,
      instructions,
      input: buildResponseInput(
        trimmedMessage,
        historyForRequest,
        hasImage ? image : null
      ),
    };
    if (extra.maxTokens !== false) {
      body.max_output_tokens = 2048;
    }
    if (extra.temperature === true) {
      body.temperature = 0.2;
    }
    if (extra.reasoning === true) {
      body.reasoning = { effort: "none" };
    }
    const response = await openai.responses.create(body, { timeout: REQUEST_TIMEOUT_MS });
    await noteModelUsage("reply", response, { model, conversationId });
    return response;
  };

  const requestModel = async (historyForRequest, extra = {}) => {
    if (openai.responses && typeof openai.responses.create === "function") {
      try {
        const result = await requestResponse(historyForRequest, extra);
        if (extractReplyText(result)) {
          return result;
        }
        logger.warn("OpenAI responses API returned empty text");
      } catch (error) {
        logger.warn("OpenAI responses API failed, using chat completions", {
          reason: classifyOpenAIError(error),
          detail:
            typeof error.message === "string" ? error.message.slice(0, 180) : "",
        });
      }
    }

    return requestCompletion(historyForRequest, extra);
  };

  const logFailure = (error, reason) => {
    const detail =
      typeof error.message === "string" ? error.message.slice(0, 180) : "";
    logger.error("OpenAI request failed", {
      reason,
      status: error.status || error.statusCode || null,
      code: error.code || null,
      durationMs: Date.now() - startedAt,
      detail,
    });
  };

  try {
    let response;
    try {
      response = await requestModel(safeHistory);
    } catch (error) {
      const reason = classifyOpenAIError(error);
      logFailure(error, reason);

      if (shouldRetryPlainCompletion(reason)) {
        logger.warn("OpenAI request retrying without extras", { reason });
        try {
          response = await requestModel(safeHistory, {
            reasoning: false,
            maxTokens: false,
            temperature: false,
          });
        } catch (retryError) {
          const retryReason = classifyOpenAIError(retryError);
          logFailure(retryError, retryReason);
          if (shouldRetryWithoutHistory(retryReason, safeHistory.length)) {
            logger.warn("OpenAI request retrying without history", {
              reason: retryReason,
            });
            response = await requestModel([], {
              reasoning: false,
              maxTokens: false,
              temperature: false,
            });
          } else {
            return failureResult({
              message: trimmedMessage,
              history: safeHistory,
              image,
              error: retryReason,
            });
          }
        }
      } else if (shouldRetryWithoutHistory(reason, safeHistory.length)) {
        logger.warn("OpenAI request retrying without history", { reason });
        response = await requestModel([]);
      } else {
        if (reason === "insufficient_quota") {
          const fallback = await completeWithGroq({
            message: trimmedMessage,
            history: safeHistory,
            image: hasImage ? image : null,
            clientContext,
            conversationSummary,
            guideContext,
            conversationId,
            chunks,
            tutorials,
            hasTutorials,
          });
          if (fallback) {
            return fallback;
          }
        }
        return failureResult({
          message: trimmedMessage,
          history: safeHistory,
          image,
          error: reason,
        });
      }
    }

    let text = extractReplyText(response);

    if (!text) {
      logger.warn("OpenAI response received", { empty: true });
      try {
        response = await requestModel(safeHistory, {
          reasoning: false,
          maxTokens: false,
          temperature: false,
        });
        text = extractReplyText(response);
      } catch (retryError) {
        const retryReason = classifyOpenAIError(retryError);
        logFailure(retryError, retryReason);
        return failureResult({
          message: trimmedMessage,
          history: safeHistory,
          image,
          error: retryReason,
        });
      }
    }

    if (!text) {
      return failureResult({
        message: trimmedMessage,
        history: safeHistory,
        image,
        error: "Empty model response",
      });
    }

    if (isFailedAssistantReply(text)) {
      logger.warn("Model repeated the technical-issue reply", {
        historyCount: safeHistory.length,
      });
      try {
        response = await requestModel([], {
          reasoning: false,
          maxTokens: false,
          temperature: false,
        });
        text = extractReplyText(response);
      } catch (retryError) {
        const retryReason = classifyOpenAIError(retryError);
        logFailure(retryError, retryReason);
        text = "";
      }
      if (!text || isFailedAssistantReply(text)) {
        return {
          ok: true,
          reply: isGreetingOnly(trimmedMessage)
            ? `${GREETING_REPLY} How can I help you today?`
            : "I'm here. What do you need help with?",
          sources: [],
        };
      }
    }

    logger.info("OpenAI response received", {
      model: response.model || model,
      durationMs: Date.now() - startedAt,
      promptTokens:
        response.usage && response.usage.prompt_tokens != null
          ? response.usage.prompt_tokens
          : null,
      completionTokens:
        response.usage && response.usage.completion_tokens != null
          ? response.usage.completion_tokens
          : null,
    });
    return {
      ok: true,
      reply: text,
      sources: [
        ...chunks.map((chunk) => ({
          fileName: chunk.fileName,
          sectionTitle: chunk.sectionTitle,
        })),
        ...(hasTutorials
          ? tutorials.map((tutorial) => ({
              fileName: "YouTube tutorial",
              sectionTitle: tutorial.title,
              url: tutorial.url,
            }))
          : []),
      ],
    };
  } catch (error) {
    const reason = classifyOpenAIError(error);
    logFailure(error, reason);
    return failureResult({
      message: trimmedMessage,
      history: safeHistory,
      image,
      error: reason,
    });
  }
}

module.exports = {
  generateReply,
  buildInput,
  buildSystemPrompt,
  classifyOpenAIError,
  FALLBACK_REPLY,
  ESCALATION_REPLY,
  GREETING_REPLY,
  NEW_AI_STUDIO_URL,
  NEW_AI_STUDIO_REPLY,
  asksForNewAiStudioLink,
  MAX_CONSECUTIVE_FALLBACKS,
  isGreetingOnly,
  resolveFailedCustomerReply,
  resolveCustomerFacingFailure,
  SYSTEM_PROMPT,
  REQUEST_TIMEOUT_MS,
  MAX_HISTORY_MESSAGES,
  combineClientContext,
  buildResponseInput,
  fitGroqMessages,
  GROQ_CHAR_BUDGET,
};
