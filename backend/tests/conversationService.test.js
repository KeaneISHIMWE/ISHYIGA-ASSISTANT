const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const {
  persistInboundEvent,
  persistOutboundReply,
  toChatHistory,
  loadRecentHistory,
  findOrCreateActiveConversation,
  isConversationIdle,
  HISTORY_LOAD_LIMIT,
  CONVERSATION_IDLE_MS,
} = require("../src/services/conversationService");

describe("persistInboundEvent", () => {
  it("creates a customer, open conversation, and inbound message", async () => {
    const calls = [];
    const result = await persistInboundEvent(
      {
        kind: "text",
        customerNumber: "250788000000",
        customerName: "Alex",
        messageId: "wamid.1",
        message: "Hello",
        messageType: "text",
      },
      {
        findOrCreateCustomer: async (input) => {
          calls.push(["customer", input]);
          return { id: "cust-1" };
        },
        findOrCreateOpenConversation: async (input) => {
          calls.push(["conversation", input]);
          return { id: "conv-1" };
        },
        createMessage: async (input) => {
          calls.push(["message", input]);
          return { id: "msg-1" };
        },
        touchConversation: async () => ({ id: "conv-1" }),
      }
    );

    assert.equal(result.ok, true);
    assert.equal(result.customerId, "cust-1");
    assert.equal(result.conversationId, "conv-1");
    assert.equal(result.duplicate, false);
    assert.equal(calls[2][1].senderType, "customer");
    assert.equal(calls[2][1].message, "Hello");
  });

  it("persists a screenshot as an image inbound event", async () => {
    const calls = [];
    const result = await persistInboundEvent(
      {
        kind: "image",
        customerNumber: "250788000000",
        messageId: "wamid.IMG1",
        message: "[Screenshot]",
        messageType: "image",
      },
      {
        findOrCreateCustomer: async () => ({ id: "cust-1" }),
        findOrCreateOpenConversation: async () => ({ id: "conv-1" }),
        createMessage: async (input) => {
          calls.push(input);
          return { id: "msg-1", created: true };
        },
        touchConversation: async () => ({ id: "conv-1" }),
      }
    );

    assert.equal(result.ok, true);
    assert.equal(calls[0].messageType, "image");
    assert.equal(calls[0].message, "[Screenshot]");
  });

  it("marks an already stored inbound message as a duplicate", async () => {
    const result = await persistInboundEvent(
      {
        kind: "text",
        customerNumber: "250788000000",
        messageId: "wamid.1",
        message: "Hello",
      },
      {
        findOrCreateCustomer: async () => ({ id: "cust-1" }),
        findOrCreateOpenConversation: async () => ({ id: "conv-1" }),
        createMessage: async () => ({ id: "msg-1", created: false }),
        touchConversation: async () => ({ id: "conv-1" }),
      }
    );

    assert.equal(result.ok, true);
    assert.equal(result.duplicate, true);
    assert.equal(result.conversationId, "conv-1");
  });

  it("returns persist_failed without throwing when storage fails", async () => {
    const result = await persistInboundEvent(
      {
        kind: "text",
        customerNumber: "250788000000",
        messageId: "wamid.1",
        message: "Hello",
      },
      {
        findOrCreateCustomer: async () => {
          throw new Error("db down");
        },
      }
    );

    assert.equal(result.ok, false);
    assert.equal(result.error, "persist_failed");
  });

  it("stores inbound against the canonical WhatsApp number", async () => {
    let storedNumber = "";
    const result = await persistInboundEvent(
      {
        kind: "text",
        customerNumber: "0788000000",
        messageId: "wamid.1",
        message: "Hello",
      },
      {
        findOrCreateCustomer: async (input) => {
          storedNumber = input.whatsappNumber;
          return { id: "cust-1" };
        },
        findOrCreateOpenConversation: async () => ({ id: "conv-1" }),
        createMessage: async () => ({ id: "msg-1", created: true }),
        touchConversation: async () => ({ id: "conv-1" }),
      }
    );

    assert.equal(result.ok, true);
    assert.equal(storedNumber, "250788000000");
  });
});

describe("persistOutboundReply", () => {
  it("stores an assistant message", async () => {
    const calls = [];
    const result = await persistOutboundReply(
      {
        conversationId: "conv-1",
        reply: "We can help with the company's services.",
        outboundId: "wamid.OUT1",
      },
      {
        createMessage: async (input) => {
          calls.push(input);
          return { id: "msg-2" };
        },
        touchConversation: async () => ({ id: "conv-1" }),
      }
    );

    assert.equal(result.ok, true);
    assert.equal(calls[0].senderType, "assistant");
    assert.equal(calls[0].whatsappMessageId, "wamid.OUT1");
  });
});

describe("toChatHistory", () => {
  it("maps customer and assistant rows and skips the current inbound id", () => {
    const history = toChatHistory(
      [
        {
          sender_type: "customer",
          message: "Hello",
          whatsapp_message_id: "wamid.1",
        },
        {
          sender_type: "assistant",
          message: "Hi. How can I help?",
          whatsapp_message_id: "wamid.OUT1",
        },
        {
          sender_type: "customer",
          message: "What services do you offer?",
          whatsapp_message_id: "wamid.2",
        },
      ],
      { excludeWhatsappMessageId: "wamid.2" }
    );

    assert.deepEqual(history, [
      { role: "user", content: "Hello" },
      { role: "assistant", content: "Hi. How can I help?" },
    ]);
  });

  it("keeps the full conversation instead of the last ten turns", () => {
    const rows = Array.from({ length: 12 }, (_, index) => ({
      sender_type: index % 2 === 0 ? "customer" : "assistant",
      message: `turn ${index + 1}`,
      whatsapp_message_id: `wamid.${index + 1}`,
    }));

    const history = toChatHistory(rows);

    assert.equal(history.length, 12);
    assert.equal(history[0].content, "turn 1");
    assert.equal(history[11].content, "turn 12");
  });
});

describe("loadRecentHistory", () => {
  it("asks the database for only the recent turns", async () => {
    const calls = [];
    await loadRecentHistory("conv-1", {
      listMessages: async (conversationId, limit) => {
        calls.push({ conversationId, limit });
        return [];
      },
    });

    assert.deepEqual(calls, [
      { conversationId: "conv-1", limit: HISTORY_LOAD_LIMIT },
    ]);
  });

  it("returns an empty list when history cannot be loaded", async () => {
    const history = await loadRecentHistory("conv-1", {
      listMessages: async () => {
        throw new Error("db down");
      },
    });

    assert.deepEqual(history, []);
  });
});

describe("findOrCreateActiveConversation", () => {
  it("reuses the open conversation while it is still active", async () => {
    const result = await findOrCreateActiveConversation(
      { customerId: "cust-1" },
      {
        findOpenByCustomerId: async () => ({
          id: "conv-1",
          last_activity_at: new Date(),
        }),
        closeConversation: async () => {
          throw new Error("should not close");
        },
        createConversation: async () => {
          throw new Error("should not create");
        },
      }
    );

    assert.equal(result.id, "conv-1");
  });

  it("keeps the same conversation open after idle time", async () => {
    const result = await findOrCreateActiveConversation(
      { customerId: "cust-1" },
      {
        findOpenByCustomerId: async () => ({
          id: "conv-old",
          summary: "POS was not connecting on all computers.",
          last_activity_at: new Date("2026-09-17T12:00:00.000Z"),
        }),
        closeConversation: async () => {
          throw new Error("should not close");
        },
        createConversation: async () => {
          throw new Error("should not create");
        },
      }
    );

    assert.equal(result.id, "conv-old");
    assert.equal(isConversationIdle({ last_activity_at: new Date() }), false);
    assert.equal(
      isConversationIdle(
        { last_activity_at: new Date("2026-09-17T12:00:00.000Z") },
        Date.parse("2026-09-18T12:00:00.000Z"),
        CONVERSATION_IDLE_MS
      ),
      true
    );
  });

  it("reopens the latest closed conversation so history stays on the same session", async () => {
    const calls = [];
    const result = await findOrCreateActiveConversation(
      { customerId: "cust-1" },
      {
        findOpenByCustomerId: async () => null,
        findLatestByCustomerId: async () => ({
          id: "conv-closed",
          status: "closed",
          summary: "Earlier POS issue",
        }),
        reopenConversation: async (id) => {
          calls.push(id);
          return { id, status: "open", summary: "Earlier POS issue" };
        },
        findOrCreateOpen: async () => {
          throw new Error("should not create");
        },
      }
    );

    assert.equal(result.id, "conv-closed");
    assert.deepEqual(calls, ["conv-closed"]);
  });

  it("starts a new conversation when the previous one was closed with a timestamp", async () => {
    const calls = [];
    const result = await findOrCreateActiveConversation(
      { customerId: "cust-1" },
      {
        findOpenByCustomerId: async () => null,
        findLatestByCustomerId: async () => ({
          id: "conv-closed",
          status: "closed",
          closed_at: "2026-11-20T08:00:00.000Z",
        }),
        reopenConversation: async () => {
          throw new Error("closed conversations stay closed");
        },
        findOrCreateOpen: async () => {
          calls.push("created");
          return { id: "conv-new", status: "open" };
        },
      }
    );
    assert.equal(result.id, "conv-new");
    assert.deepEqual(calls, ["created"]);
  });

  it("keeps Client A and Client B conversations separate", async () => {
    const created = [];
    await persistInboundEvent(
      {
        kind: "text",
        customerNumber: "250788000001",
        messageId: "wamid.A",
        message: "Hello from A",
      },
      {
        findOrCreateCustomer: async (input) => {
          created.push(input.whatsappNumber);
          return { id: `cust-${input.whatsappNumber}` };
        },
        findOrCreateOpenConversation: async (input) => ({
          id: `conv-${input.customerId}`,
        }),
        createMessage: async () => ({ id: "msg-a", created: true }),
        touchConversation: async () => ({}),
      }
    );
    await persistInboundEvent(
      {
        kind: "text",
        customerNumber: "250788000002",
        messageId: "wamid.B",
        message: "Hello from B",
      },
      {
        findOrCreateCustomer: async (input) => {
          created.push(input.whatsappNumber);
          return { id: `cust-${input.whatsappNumber}` };
        },
        findOrCreateOpenConversation: async (input) => ({
          id: `conv-${input.customerId}`,
        }),
        createMessage: async () => ({ id: "msg-b", created: true }),
        touchConversation: async () => ({}),
      }
    );

    assert.deepEqual(created, ["250788000001", "250788000002"]);
  });
});
