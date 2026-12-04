# Analytics and activity reporting

This is an addition to the WhatsApp assistant. Customer replies still go out through the existing webhook, OpenAI call, and WhatsApp sender. Analytics work is queued after that send. A failed analytics write is logged and does not change the reply.

## Where the numbers come from

Counts of customers, conversations, and messages are SQL aggregates over the existing `customers`, `conversations`, and `messages` rows. Ratings, outcomes, FAQ groups, GitHub activity, template delivery, and generated reports come from the tables added in migration 009. If a measurement was never stored, the API and the PowerPoint file say **Not recorded**. A count query that runs and finds nothing stays **0**.

There is no earlier analytics warehouse. Messages from before collection was turned on can still be counted. They do not have ratings, outcomes, or FAQ groups unless those jobs have run.

## Time

Values are stored in UTC. Reports interpret dates in Africa/Kigali (UTC+2, no daylight saving). A requested end date includes that whole civil day. The longest range is 366 days.

A conversation closes after 24 hours without a customer message, or when the customer sends a short explicit goodbye. The next message starts a new conversation when `closed_at` is set. Older rows that were closed without `closed_at` still reopen, so existing chats keep working before the new close job runs.

Duration is the time from the first message to the last message on that conversation.

## Outcome confidence

After the WhatsApp reply is sent, a separate model call may store `resolved`, `unresolved`, or `escalated` with a confidence from 0 to 1. Below `OUTCOME_CONFIDENCE_MIN` (default 0.75) the outcome is `unknown`. If that call never succeeds, the outcome stays empty and the report says **Not recorded**. The score is the model's own rating, not a measured probability.

## Satisfaction

Inside the 24-hour WhatsApp window the assistant sends a list of five scores. Session reply buttons only allow three buttons, so the five scores are a list. After the window, it sends the approved Meta template `ishyiga_conversation_satisfaction` (`en`, id `1526919182610643`). A stored status of rejected, paused, or disabled stops that send. A missing local status row does not, because Meta has approved the template.

One rating is stored per conversation. A second reply does not change it. Satisfaction percent is ratings of 4 and 5 divided by all stored ratings, times 100. Conversations that were asked and have no rating are counted separately as unanswered.

## Developers

A commit on a branch is `in_progress`. A merged pull request is `merged`. A GitHub `deployment_status` of `success` is `deployed`. Anything else that we cannot classify is not stored as a completed feature. GitHub usernames are stored in lowercase. The person's display name is **Not recorded** until a row in `developer_identities` maps that login.

## Reports

`POST /api/reports/generate` and a WhatsApp request from an authorized number use the same `loadReport` query. The PowerPoint file is a copy of `backend/templates/analytics-report.pptx` with `{{TOKEN}}` values replaced. No second calculation is done while filling the slides.

No company PowerPoint template was in the repository. The file above is the template the filler uses. It has eleven slides: cover, executive summary, customers, FAQs, activity, satisfaction, developers, system activity, OpenAI token usage, timeline, and conclusion. Replacing `REPORT_TEMPLATE_PATH` points the filler at another template that uses the same tokens. The filler does not move shapes or add slides.

The OpenAI token slide is always present. Recorded counts come from `openai_token_usage`, written after each assistant reply, guide embedding, conversation summary, outcome check, and FAQ grouping. A count that runs and finds nothing stays **0**. If that table is not installed yet, the line says **Not recorded**. The same slide also asks OpenAI for organization usage over the report dates (`/v1/organization/usage/completions` and `/v1/organization/usage/embeddings`). That call needs `OPENAI_ADMIN_KEY`, or an `OPENAI_API_KEY` that can read usage. If OpenAI refuses the call, the account lines say **Not recorded** and the recorded lines still appear. The on-screen report at `/report` shows the same two blocks.

Download links are either the conversations API key or a random token stored only as a hash. Tokens expire after `REPORT_LINK_TTL_HOURS` (default 24). Report files expire after 90 days. They are written outside the public folder.

Authorized WhatsApp numbers default to `250792431896`, `250784460563`, and `250788880066`. Override them with `ANALYTICS_AUTHORIZED_NUMBERS`. They are not in the frontend.

## APIs

All of these require `Authorization: Bearer <CONVERSATIONS_API_KEY>`, except a report download that presents a valid token.

- `GET /api/analytics/overview` includes `tokens.recorded` and `tokens.account`
- `GET /api/analytics/customers`
- `GET /api/analytics/conversations`
- `GET /api/analytics/faqs`
- `GET /api/analytics/activity`
- `GET /api/analytics/satisfaction`
- `GET /api/analytics/developers`
- `GET /api/analytics/system-activities`
- `POST /api/reports/generate`
- `GET /api/reports`
- `GET /api/reports/{id}`
- `GET /api/reports/{id}/download`

Filters: `startDate`, `endDate`, `customer`, `developer`, `activityType`, `limit`, `offset`. Dates are `YYYY-MM-DD` in Kigali. Omitted dates default to the last 30 Kigali days including today.

The dashboard Export button calls `POST /api/reports/generate` and then downloads that report with the API key.

`POST /api/integrations/github` accepts a signed GitHub webhook (`GITHUB_WEBHOOK_SECRET`).

## Retention

Aligned with Rwanda's Law No. 058/2021, data is kept only for support and authorized reporting:

| Data | Period |
| --- | --- |
| Conversation messages, analytics events, and OpenAI token counts | 24 months |
| Report request audit | 24 months |
| Generated reports | 90 days |
| Download tokens | 24 hours |

`ANALYTICS_PURGE_CONVERSATIONS` stays false until you explicitly turn it on. Expired report files are eligible for removal. Do not delete production conversation text as part of deploying this branch.

## Database

Do not apply this to production until a backup exists.

- Fresh D1: `cloudflare/d1/schema.sql`
- Existing D1, after `npx wrangler d1 export ishyiga --remote --output backup.sql`: `cloudflare/d1/migrations/009_analytics.sql`
- Postgres, after a dump of that database: `backend/src/db/migrations/009_analytics.sql`, then `backend/src/db/migrations/010_openai_token_usage.sql`
- Existing D1, after the analytics migration: `cloudflare/d1/migrations/010_openai_token_usage.sql`

`npm run db:migrate` uses `DATABASE_URL`. The local `.env` points at the hosted Postgres database, so do not run it until that backup is stored.

## Environment

| Variable | Purpose |
| --- | --- |
| `ANALYTICS_AUTHORIZED_NUMBERS` | Who may request a WhatsApp report |
| `OUTCOME_CONFIDENCE_MIN` | Scores below this become `unknown` |
| `GITHUB_WEBHOOK_SECRET` | Verifies GitHub deliveries |
| `GITHUB_TOKEN` | Reads commits and successful deployments when the job runner runs |
| `GITHUB_REPO` | `owner/name` for that sync |
| `PUBLIC_BASE_URL` | Absolute origin for expiring report links |
| `REPORT_TEMPLATE_PATH` | PowerPoint template to fill |
| `REPORT_STORAGE_DIR` | Private directory for generated files |
| `REPORT_LINK_TTL_HOURS` | Download token lifetime |
| `REPORT_RATE_LIMIT_PER_HOUR` | Accepted report requests per number |
| `REPORT_RETENTION_DAYS` | How long report files are kept |
| `ANALYTICS_RETENTION_DAYS` | How long analytics events are kept |
| `ANALYTICS_PURGE_CONVERSATIONS` | Must be `true` before message text is deleted |
| `SATISFACTION_TEMPLATE_NAME` | Meta template name |
| `SATISFACTION_TEMPLATE_LANGUAGE` | Meta template language |
| `OPENAI_ADMIN_KEY` | Reads OpenAI account token usage. The project key is used when this is empty. |

## Proof

`node backend/scripts/proveAnalyticsReport.js` builds a separate SQLite file at `backend/var/analytics-fixture.sqlite`, fills a report for 25 Oct 2026 through 23 Nov 2026, and checks every headline number against a direct SQL query. That file is not the production database.

The last run matched SQL and the PowerPoint file: 9 messages, 3 customers, 1 returning customer, satisfaction 50 (2 of 4 ratings are 4 or 5), 1 unanswered request, busiest day 2026-11-23 (3), 1 successful deploy, 0 commits stored as deployed, and 1500 recorded tokens (1300 in, 200 out, 2 calls). An empty range reports customer count 0, token total 0, and satisfaction **Not recorded**.
