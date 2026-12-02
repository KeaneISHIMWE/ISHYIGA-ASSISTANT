# Ishyiga WhatsApp AI Assistant

Backend for a company WhatsApp assistant: customers message WhatsApp, the server replies with OpenAI GPT-5.6 Sol.

## Phase 1 — Express server

```bash
cd backend
npm install
npm run dev
```

Health check: [http://localhost:4000/api/health](http://localhost:4000/api/health)

## Phase 2 — PostgreSQL

The app reads `DATABASE_URL` from `.env` and pings the database from `/api/health`. Use the hosted Postgres URL. Never commit real API keys or the live `DATABASE_URL`.

## Phase 3 — tables

Create `customers`, `conversations`, and `messages`:

```bash
cd backend
npm run db:migrate
```

Then check [http://localhost:4000/api/health](http://localhost:4000/api/health). `database.schemaReady` should be `true`.

## Phase 4 — WhatsApp webhook

`GET /webhook` is Meta's verification handshake. `POST /webhook` receives incoming events.

The verify token lives in `.env` as `WHATSAPP_VERIFY_TOKEN`. Use the same string later in the Meta dashboard.

Simulate verification:

```powershell
Invoke-WebRequest -Uri "http://localhost:4000/webhook?hub.mode=subscribe&hub.verify_token=YOUR_TOKEN&hub.challenge=1158201444"
```

The response body must be the raw challenge `1158201444`, not JSON.

```bash
npm test
```

## Phase 6 — OpenAI

`POST /api/messages` calls OpenAI through the official SDK. WhatsApp still does not send a reply.

Put your OpenAI key in `.env` (do not paste it into chat):

```
OPENAI_API_KEY=
OPENAI_MODEL=gpt-5.6-sol
```

Run tests:

```powershell
cd backend
npm test
```

Live local check, with `npm run dev` running:

```powershell
Invoke-RestMethod -Method Post -Uri http://localhost:4000/api/messages -ContentType "application/json" -Body '{"message":"Hello, what services do you offer?"}'
```

Expect JSON with `"ok": true` and a real `reply`. The server log should include `OpenAI request started` and `OpenAI response received`.

If OpenAI returns a rate limit, timeout, or another API error, the reply is the technical-issue message (the process does not crash).

## AI Studio

Learners open `/ai-studio` and sign in with the WhatsApp number already stored on their assistant conversations. A 6-digit code is sent with the existing WhatsApp sender. The code is stored only as a hash and expires in 5 minutes.

They can read their own chats and correct an assistant reply. Personal notes stay on that person. General corrections wait for a Knowledge Studio administrator to approve them. Approved notes are added to later WhatsApp replies. Original chat messages are not edited.

WhatsApp can deliver that code as a normal message only while the 24-hour customer-care window is open. If the last customer message is older than that, AI Studio does not send a code and tells the person to message +250 798 687 932 first. A cold login without that message needs an approved WhatsApp authentication template, which is not configured yet. If delivery fails, the screen says so and does not pretend the code was sent.

## Account database

WhatsApp identifies the sender by the platform phone number and reads that client's own rows from the live OVH MySQL database (`ishyigahigh`). The lookup is read-only. Staff can call `GET /api/account?phone=` with `Authorization: Bearer <CONVERSATIONS_API_KEY>`.

OVH shared MySQL is only reachable from the ishyiga.net hosting. The assistant calls a small read-only PHP bridge on the website (`ISHYIGA_OVH_QUERY_URL` + `ISHYIGA_OVH_QUERY_KEY`). Bridge files live in `backend/ovh-bridge/`; upload with `python scripts/uploadOvhBridge.py` after changing bridge code or database credentials.

If the bridge or password is missing, account-specific answers are not loaded. The assistant must not invent them.

## User guides

Official how-to PDFs live in `backend/guide`. They are loaded at startup, chunked by heading, and retrieved with OpenAI embeddings (`OPENAI_EMBEDDING_MODEL`, default `text-embedding-3-small`). Each client question is embedded and the top matching guide sections are sent as `GUIDE CONTEXT`. The assistant must follow those sections and the matched tutorial steps. If embeddings cannot be built, keyword retrieval is used so replies still work. If nothing relevant is found, the assistant does not guess.

## Phase 7 — Webhook to OpenAI

`POST /webhook` still answers Meta with `{ "status": "received" }` first. Then each inbound text is sent to the same OpenAI service. The reply is logged.

Unsupported message types (images, stickers, and so on) are skipped.

## Phase 8 — Send the reply on WhatsApp

After OpenAI returns text, Node calls the WhatsApp Cloud API:

`POST https://graph.facebook.com/{version}/{phone-number-id}/messages`

Meta then delivers that text to the customer. The webhook still answers `{ "status": "received" }` first so Meta does not retry while OpenAI and the send are running.

Needs `WHATSAPP_ACCESS_TOKEN` and `WHATSAPP_PHONE_NUMBER_ID` in `.env`. Temporary Meta tokens expire (often about 24 hours). If send logs `auth`, generate a new token in Graph API Explorer and save it locally. Do not paste it into chat.

Live check: keep `npm run dev` and one ngrok tunnel running, then send a text to the test WhatsApp number. Expect logs `OpenAI response received` and `WhatsApp send completed`. The same text should appear in WhatsApp.

If Meta send fails (expired token, rate limit, timeout), the process does not crash. The customer may not see a reply that time.

## Phase 9 — Persist the conversation

After Meta is acknowledged, each text event is stored:

1. Find or create the `customers` row for the WhatsApp number.
2. Find or create one `open` conversation.
3. Save the inbound text as `sender_type = customer`.
4. After OpenAI and the WhatsApp send, save the reply as `sender_type = assistant`.

A database write failure is logged and does not block the WhatsApp reply. Duplicate inbound WhatsApp message ids are ignored.

Health reports `phase: 9`.

## Phase 10 — Chat memory

Before OpenAI runs, the webhook loads every saved message for that open conversation (not including the current inbound text). Those turns are passed as `history` so the model can use the full WhatsApp thread.

If history cannot be loaded, OpenAI still runs with only the current message. The server log `OpenAI request started` includes `historyCount`.

Health reports `phase: 10`.

## Phase 11 — Safer failures

`GET /api/health` now includes `integrations.openaiConfigured` and `integrations.whatsappSendConfigured` (booleans only, no secrets).

WhatsApp send retries **once** on timeout, rate limit, or Meta 5xx. Auth and bad input are not retried.

An assistant reply is stored only if Meta accepted the send, so memory does not keep a message the customer never saw.

Health reports `phase: 11`.

## Phase 12 — Production deploy

The host must run from the `backend/` folder. On first start it applies migrations, then listens on `0.0.0.0:$PORT`.

```bash
cd backend
npm run start:prod
```

`GET /api/health` is the platform health check. A live service reports `phase: 12`.

### Environment variables on the host

Copy values from local `.env`. Do not commit them.

| Variable | Required |
| --- | --- |
| `NODE_ENV` | `production` |
| `DATABASE_URL` | Only for a local Postgres copy. Production uses Cloudflare D1. |
| `WHATSAPP_VERIFY_TOKEN` | Same string you will put in Meta |
| `WHATSAPP_ACCESS_TOKEN` | Long-lived Meta token |
| `WHATSAPP_PHONE_NUMBER_ID` | WhatsApp sender id |
| `WHATSAPP_APP_SECRET` | Recommended so webhook signatures are checked |
| `OPENAI_API_KEY` | OpenAI key |
| `OPENAI_MODEL` | Default `gpt-5.6-sol` |

`PORT` is set by the host. Production data lives in Cloudflare D1, database `ishyiga`.

### Cloudflare

From the repository root, with Wrangler logged in and the Worker secrets already set:

```bash
npx wrangler deploy
```

That publishes the Express API as a Worker. The database is Cloudflare D1, not Neon and not Railway. Open `https://ishyiga-assistant.ekofi.workers.dev/api/health`.

The markdown how-to files are indexed on the first question. The large guide PDFs stay in the bundle, but the Worker does not parse them, because that stalls other requests.

In Meta → WhatsApp → Configuration, set the callback URL to `https://<your-worker>/webhook`.

### Render

1. New **Web Service** from the same GitHub repo, or use the root `render.yaml` blueprint.
2. **Root Directory:** `backend`.
3. **Build:** `npm ci --omit=dev`
4. **Start:** `npm run start:prod`
5. Add the same variables, then deploy.
6. Open `https://<your-app>.onrender.com/api/health`.

### Point Meta at the public URL

In Meta → WhatsApp → Configuration, set the callback URL to:

`https://<your-host>/webhook`

Use the same verify token as `WHATSAPP_VERIFY_TOKEN`. Subscribe to `messages`. After that, ngrok is no longer needed.

## Analytics reports

Activity counts, satisfaction, and PowerPoint reports are documented in `docs/analytics.md`. Apply `cloudflare/d1/migrations/009_analytics.sql` only after a D1 export. Do not run `npm run db:migrate` against the hosted database until that backup exists. `ANALYTICS_PURGE_CONVERSATIONS` stays unset so a deploy does not delete conversation text.
