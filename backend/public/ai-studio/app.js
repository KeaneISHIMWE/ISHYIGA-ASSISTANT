const state = {
  user: null,
  open: false,
  view: "conversations",
  workspace: "dualhook",
  conversations: [],
  messages: [],
  selected: null,
  correcting: null,
};

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sept", "Oct", "Nov", "Dec"];

const NAV = [
  ["overview", "Report"],
  ["corrections", "Correct the AI"],
  ["conversations", "Assistant"],
];

function toast(message) {
  const node = document.createElement("div");
  node.className = "toast";
  node.textContent = message;
  document.getElementById("toasts").appendChild(node);
  setTimeout(() => node.remove(), 3200);
}

async function api(path, options = {}) {
  const response = await fetch(path, {
    credentials: "include",
    headers: { "Content-Type": "application/json" },
    ...options,
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(data.error || "Request failed");
  }
  return data;
}

function esc(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function when(value) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return `${date.getDate()} ${MONTHS[date.getMonth()]}`;
}

function initial(value) {
  const text = String(value || "").trim();
  const letter = text.replace(/[^A-Za-z0-9]/g, "").slice(0, 1);
  return (letter || "?").toUpperCase();
}

function profileBits() {
  if (!state.user) {
    return { initial: "I", name: "Ishyiga", detail: "Open access" };
  }
  const name = String(state.user.name || "").trim();
  const phone = String(state.user.phone || "").trim();
  const label = name || phone || "Signed in";
  return {
    initial: initial(label),
    name: label,
    detail: name && phone ? phone : "Signed in",
  };
}

function personName(row) {
  return row.customerName || row.title || "Chat";
}

function chatPreview(row) {
  const title = String(row.title || "").trim();
  if (!title || title === "Conversation" || title === personName(row)) return "";
  return title;
}

function authView(step) {
  const otp = step === "otp";
  document.getElementById("app").innerHTML = `
    <section class="auth">
      <form class="card" id="auth">
        <img class="auth-logo" src="./ishyiga-logo.png" alt="Ishyiga" />
        <h1>Ishyiga AI Studio</h1>
        <p>${otp
          ? "Enter the 6-digit code sent to your WhatsApp."
          : "Enter the WhatsApp number you used when communicating with our AI assistant to access your conversations and help improve its responses."}</p>
        ${otp ? `
          <label>Code</label>
          <input name="code" inputmode="numeric" maxlength="6" required />
        ` : `
          <label>WhatsApp number</label>
          <div class="row">
            <select name="code"><option value="250">+250</option><option value="">Other</option></select>
            <input name="phone" placeholder="788 000 000" required />
          </div>
        `}
        <button class="primary" type="submit">${otp ? "Verify" : "Continue"}</button>
      </form>
    </section>`;
  document.getElementById("auth").onsubmit = async (event) => {
    event.preventDefault();
    const form = new FormData(event.target);
    try {
      if (!otp) {
        const local = String(form.get("phone") || "").replace(/\D/g, "");
        const country = String(form.get("code") || "");
        const phone = country && !local.startsWith(country) ? `${country}${local.replace(/^0/, "")}` : local;
        state.phone = phone;
        const result = await api("/api/ai-studio/auth/request-otp", {
          method: "POST",
          body: JSON.stringify({ phone }),
        });
        toast(result.message);
        authView("otp");
      } else {
        await api("/api/ai-studio/auth/verify-otp", {
          method: "POST",
          body: JSON.stringify({ phone: state.phone, code: form.get("code") }),
        });
        await boot();
      }
    } catch (error) {
      let note = document.getElementById("auth-note");
      if (!note) {
        note = document.createElement("p");
        note.id = "auth-note";
        event.target.appendChild(note);
      }
      note.textContent = error.message;
    }
  };
}

function shell(body, { fill = false } = {}) {
  const profile = profileBits();
  document.getElementById("app").innerHTML = `
    <div class="app-shell">
      <header class="app-header">
        <div class="app-header-inner">
          <button class="brand" type="button" data-nav="conversations">
            <img src="./ishyiga-logo.png" alt="" />
            <span>Ishyiga</span>
          </button>
          <nav class="app-nav" aria-label="Studio">
            ${NAV.map(([id, label]) => `<button type="button" data-nav="${id}" class="${state.view === id ? "active" : ""}">${label}</button>`).join("")}
          </nav>
          <div class="profile">
            <button class="profile-btn" id="profile-btn" type="button" aria-haspopup="menu" aria-expanded="false">
              <span class="avatar" aria-hidden="true">${esc(profile.initial)}</span>
              <span class="profile-text">
                <strong>${esc(profile.name)}</strong>
                <small>${esc(profile.detail)}</small>
              </span>
              <svg class="chevron" viewBox="0 0 20 20" aria-hidden="true"><path d="M5.5 7.5 10 12.5 14.5 7.5" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>
            </button>
            <div class="profile-menu" id="profile-menu" role="menu" hidden>
              <button type="button" data-nav="saved">Saved corrections</button>
              <button type="button" data-nav="knowledge">Knowledge</button>
              <button type="button" data-nav="memory">Memory</button>
              <button type="button" data-nav="settings">Settings</button>
              ${state.open ? "" : `<button type="button" id="logout">Log out</button>`}
            </div>
          </div>
        </div>
      </header>
      <main id="main" tabindex="-1" class="app-main${fill ? " app-main-fill app-main-chat" : ""}">${body}</main>
    </div>`;
  document.querySelectorAll("[data-nav]").forEach((button) => {
    button.onclick = () => show(button.dataset.nav);
  });
  const profileBtn = document.getElementById("profile-btn");
  profileBtn.onclick = () => {
    const menu = document.getElementById("profile-menu");
    menu.hidden = !menu.hidden;
    profileBtn.setAttribute("aria-expanded", String(!menu.hidden));
  };
  const logout = document.getElementById("logout");
  if (logout) {
    logout.onclick = async () => {
      await api("/api/ai-studio/auth/logout", { method: "POST", body: "{}" });
      state.user = null;
      authView("phone");
    };
  }
}

async function show(view) {
  state.view = view;
  if (view === "overview") {
    const data = await loadJson("/api/ai-studio/overview");
    const stats = (data && data.stats) || {};
    shell(`<section class="page"><h1>Report</h1>
      <div class="stats">
        ${card("Conversations", stats.conversations)}
        ${card("AI responses", stats.ai_responses)}
        ${card("Corrections", stats.corrections)}
        ${card("Approved", stats.approved)}
        ${card("Pending", stats.pending)}
      </div></section>`);
  } else if (view === "conversations") {
    await renderWorkspace("dualhook");
  } else if (view === "corrections") {
    await renderWorkspace("correct");
  } else if (view === "saved" || view === "knowledge") {
    const data = await loadJson("/api/ai-studio/corrections");
    const rows = data
      ? data.corrections.filter((row) => view === "knowledge" ? row.status === "APPROVED" && !row.personal : true)
      : [];
    const title = view === "knowledge" ? "Knowledge contributions" : "Saved corrections";
    shell(`<section class="page"><h1>${title}</h1>
      ${rows.length ? rows.map((row) => `<article class="panel" style="padding:12px;margin-bottom:10px">
        <div class="meta"><span class="badge">${esc(row.status)}</span> · ${esc(row.source_language)} · ${esc(when(row.created_at) || row.created_at)}</div>
        <p><b>Reply:</b> ${esc(row.original_ai_response)}</p>
        <p><b>Your correction:</b> ${esc(row.original_correction)}</p>
        <p><b>English reading:</b> ${esc(row.normalized_correction)}</p>
      </article>`).join("") : `<p class="empty">Nothing here yet.</p>`}
    </section>`);
  } else if (view === "memory") {
    const data = await loadJson("/api/ai-studio/memories");
    const memories = data ? data.memories : [];
    shell(`<section class="page"><h1>Personal memory</h1>
      ${memories.length ? memories.map((row) => `<article class="panel" style="padding:12px;margin-bottom:10px">
        <p>${esc(row.memory_content)}</p>
        <button class="ghost" data-forget="${esc(row.id)}">Delete</button>
      </article>`).join("") : `<p class="empty">No personal memories yet.</p>`}
    </section>`);
    document.querySelectorAll("[data-forget]").forEach((button) => {
      button.onclick = async () => {
        await api(`/api/ai-studio/memories/${button.dataset.forget}`, { method: "DELETE" });
        show("memory");
      };
    });
  } else {
    shell(`<section class="page">${state.open
      ? `<h1>Settings</h1><p>Sign-in is off for now. Every conversation is visible, and you can correct the assistant’s replies. The WhatsApp code login can be turned back on later.</p>`
      : `<h1>Settings</h1><p>Signed in as ${esc(state.user.phone)}. Personal memories stay private. A correction is taught straight away, and the assistant uses it the next time that topic comes up.</p>`}
    </section>`);
  }
}

async function loadJson(path) {
  try {
    return await api(path);
  } catch (error) {
    toast(error.message);
    return null;
  }
}

function card(label, value) {
  return `<div class="stat"><b>${esc(value ?? 0)}</b><span>${label}</span></div>`;
}

async function renderWorkspace(kind) {
  state.workspace = kind;
  state.correcting = null;
  const data = await loadJson("/api/ai-studio/conversations");
  state.conversations = data ? data.conversations : [];
  const dualhook = kind === "dualhook";
  shell(`
    <div class="viewer closed" id="viewer">
      <aside class="inbox">
        <div class="inbox-head">
          <h1>${dualhook ? "Dualhook" : "Chats"}</h1>
          <input id="search" type="search" placeholder="${dualhook ? "Search Dualhook chats" : "Search name, number, or message"}" />
        </div>
        <div class="list" id="list"></div>
      </aside>
      <section class="thread" id="thread">${emptyThread()}</section>
    </div>`, { fill: true });
  paintList();
  document.getElementById("search").oninput = async (event) => {
    const next = await loadJson(`/api/ai-studio/conversations?q=${encodeURIComponent(event.target.value)}`);
    if (!next) return;
    state.conversations = next.conversations;
    paintList();
  };
}

function renderConversations() {
  return renderWorkspace("correct");
}

function paintList() {
  const list = document.getElementById("list");
  if (!list) return;
  list.innerHTML = state.conversations.map((row) => {
    const name = personName(row);
    const preview = chatPreview(row);
    const active = String(row.id) === String(state.selected);
    return `<button type="button" class="chat-row${active ? " active" : ""}" data-id="${esc(row.id)}" ${active ? 'aria-current="true"' : ""}>
      <span class="avatar" aria-hidden="true">${esc(initial(name))}</span>
      <span class="chat-main">
        <span class="chat-top">
          <span class="chat-who">
            <strong>${esc(name)}</strong>
            ${row.phone ? `<span class="chat-sub">${esc(row.phone)}</span>` : ""}
          </span>
          <time>${esc(when(row.updatedAt))}</time>
        </span>
        ${preview ? `<span class="chat-preview">${esc(preview)}</span>` : ""}
      </span>
    </button>`;
  }).join("") || `<p class="empty">No chats yet.</p>`;
  list.querySelectorAll("[data-id]").forEach((button) => {
    button.onclick = () => openConversation(button.dataset.id);
  });
}

async function openConversation(id) {
  state.selected = String(id);
  paintList();
  const data = await loadJson(`/api/ai-studio/conversations/${id}/messages`);
  const thread = document.getElementById("thread");
  if (!thread) return;
  if (!data) {
    thread.innerHTML = `<p class="empty">This chat could not be opened.</p>`;
    return;
  }
  state.messages = data.messages;
  const viewer = document.getElementById("viewer");
  if (viewer) viewer.classList.add("show-thread");
  const row = state.conversations.find((item) => String(item.id) === String(id)) || {};
  const name = personName(row);
  thread.innerHTML = `
    <header class="thread-head">
      <button class="back" id="back" type="button">Chats</button>
      <span class="avatar" aria-hidden="true">${esc(initial(name))}</span>
      <div>
        <strong>${esc(name)}</strong>
        ${row.phone ? `<div class="meta">${esc(row.phone)}</div>` : ""}
      </div>
    </header>
    <div class="messages">
      ${data.messages.map((message) => `
        <div class="bubble ${message.role}">
          <div>${esc(message.content)}</div>
          <div class="meta">${esc(when(message.createdAt) || message.createdAt)}</div>
          ${state.workspace === "correct" && message.role === "assistant" ? `<button class="ghost" type="button" data-correct="${esc(message.id)}">Correct the AI</button>` : ""}
        </div>`).join("")}
    </div>`;
  const scroller = thread.querySelector(".messages");
  if (scroller) scroller.scrollTop = scroller.scrollHeight;
  thread.querySelectorAll("[data-correct]").forEach((button) => {
    button.onclick = () => {
      state.correcting = state.messages.find((item) => item.id === button.dataset.correct);
      const viewer = document.getElementById("viewer");
      viewer.classList.remove("closed");
      const existing = document.getElementById("correct");
      if (existing) existing.remove();
      viewer.insertAdjacentHTML("beforeend", correctionPanel());
    };
  });
}

function emptyThread() {
  return `<div class="thread-empty">
    <img src="./ishyiga-logo.png" alt="" />
    <h2>${state.workspace === "dualhook" ? "Select a Dualhook chat" : "Select a chat"}</h2>
    <p>${state.workspace === "dualhook" ? "Open a chat from the Dualhook column." : "Open a conversation, then correct an assistant reply."}</p>
  </div>`;
}

function correctionPanel() {
  const message = state.correcting;
  const prior = [...state.messages].reverse().find((item) => item.role === "user" && item.createdAt <= message.createdAt);
  return `<form class="correct" id="correct">
    <h2>Correct the AI</h2>
    <p><b>Question</b><br>${esc(prior ? prior.content : "")}</p>
    <p><b>Assistant reply</b><br>${esc(message.content)}</p>
    <label>What should it have said?</label>
    <textarea name="correction" required minlength="3"></textarea>
    <label>Explanation (optional)</label>
    <textarea name="explanation"></textarea>
    <button class="primary" type="submit">Submit correction</button>
    <button class="ghost" type="button" id="cancel">Cancel</button>
  </form>`;
}

document.addEventListener("submit", async (event) => {
  if (event.target.id !== "correct") return;
  event.preventDefault();
  const form = new FormData(event.target);
  try {
    await api("/api/ai-studio/corrections", {
      method: "POST",
      body: JSON.stringify({
        messageId: state.correcting.id,
        correction: form.get("correction"),
        explanation: form.get("explanation"),
      }),
    });
    const taughtId = state.correcting.id;
    state.correcting = null;
    const taught = document.querySelector(`[data-correct="${CSS.escape(taughtId)}"]`);
    if (taught) {
      const note = document.createElement("div");
      note.className = "taught";
      note.textContent = "Correction sent. Next time, the AI will learn from this.";
      taught.replaceWith(note);
    }
    toast("Correction sent. Next time, the AI will learn from this.");
    const viewer = document.getElementById("viewer");
    if (viewer) viewer.classList.add("closed");
    const panel = document.getElementById("correct");
    if (panel) panel.remove();
  } catch (error) {
    toast(error.message);
  }
});

document.addEventListener("click", (event) => {
  if (event.target.id === "cancel") {
    state.correcting = null;
    renderWorkspace(state.workspace === "dualhook" ? "dualhook" : "correct");
  }
  if (event.target.id === "back") {
    state.selected = null;
    state.correcting = null;
    const viewer = document.getElementById("viewer");
    if (viewer) {
      viewer.classList.add("closed");
      viewer.classList.remove("show-thread");
    }
    const correct = document.getElementById("correct");
    if (correct) correct.remove();
    const thread = document.getElementById("thread");
    if (thread) thread.innerHTML = emptyThread();
    paintList();
  }
  if (!event.target.closest(".profile")) {
    const menu = document.getElementById("profile-menu");
    const button = document.getElementById("profile-btn");
    if (menu) menu.hidden = true;
    if (button) button.setAttribute("aria-expanded", "false");
  }
});

async function boot() {
  try {
    const data = await api("/api/ai-studio/auth/me");
    state.user = data.user;
    state.open = Boolean(data.open);
    show(state.open ? "conversations" : "overview");
  } catch (_error) {
    authView("phone");
  }
}

boot();
