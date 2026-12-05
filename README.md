# ABUMUSA NEXUS AI

**Intelligence • Knowledge • Innovation • Faith**

A full-stack AI platform with Islamic knowledge at its core: general-purpose chat, Qur'an and
hadith research, live web research, images, voice, video, coding, an app builder, education and
multi-step agents — behind one account system with per-user isolation.

Live: <https://k6f04alr2a.dev.ap-jt.com>

---

## Stack

| Layer | Choice |
| --- | --- |
| Server | Node 20.19+ (ESM), Express 5, serves the built client **and** the API on `0.0.0.0:$PORT` |
| Client | React 19 + Vite 8, single-page app with dark/light themes |
| Data | PostgreSQL (`jsonb`) when `DATABASE_URL` is set, otherwise an atomic JSON file store |
| Auth | Cookie sessions, scrypt password hashing, per-user row scoping |
| AI | Pluggable providers (Gemini, Groq, OpenRouter, OpenAI, Anthropic, Mistral, DeepSeek, Together) with fallback |

## Run locally

```bash
npm install
npm run build     # builds the client into dist/
npm start         # serves API + client on http://0.0.0.0:3000
```

`npm run dev` runs the same server against the built client. `npm test` runs the API checks.

Verify a live deployment end to end (real signup + real model answer):

```bash
LIVE_URL=https://your-app-url node scripts/live-chat-check.mjs
```

## Environment variables

Only `PORT` is provided by the platform. Everything else is optional — the app starts without any
of it and reports which capabilities are available at `/api/meta`.

| Variable | Purpose |
| --- | --- |
| `GEMINI_API_KEY` | Gemini chat (currently the active provider) |
| `GROQ_API_KEY`, `OPENROUTER_API_KEY`, `OPENAI_API_KEY`, `ANTHROPIC_API_KEY` | Alternative chat providers |
| `AI_PROVIDER` | Preferred provider id (`gemini`, `groq`, `openrouter`, …); tried first, others used as fallback |
| `GEMINI_MODEL` | Pin a Gemini model; defaults to `gemini-3.8-flash` with an automatic fallback chain |
| `DATABASE_URL` | Enables PostgreSQL storage. **Without it, data does not survive a redeploy.** |
| `SUPABASE_DB_CA_CERT` | Trusted PEM for strict TLS against the managed database |
| `DATA_DIR` | Directory for the fallback JSON store (default `./data`) |
| `PAYSTACK_PUBLIC_KEY`, `PAYSTACK_SECRET_KEY` | Paystack checkout; the secret key is required for server-side verification |
| `REPLICATE_API_KEY` or `FAL_KEY` | AI video generation |
| `TAVILY_API_KEY`, `BRAVE_SEARCH_API_KEY`, `SERPER_API_KEY` | Live web research sources |
| `OPENAI_API_KEY` (+ `OPENAI_IMAGE_MODEL`) | Image generation and editing |
| `RESEND_API_KEY`, `SMTP_HOST` | Transactional email (password reset) |
| `ADMIN_EMAILS` | Comma-separated addresses granted the admin dashboard |
| `FREE_VIDEO_SECONDS` | Free per-user video allowance (default `120`) |
| `PREMIUM_MONTHLY_KOBO`, `PREMIUM_YEARLY_KOBO`, `PAYSTACK_CURRENCY` | Premium pricing |
| `FORCE_SECURE_COOKIES` | Force `Secure` session cookies behind a TLS terminator |

Model overrides (`GROQ_MODEL`, `OPENROUTER_MODEL`, `OPENAI_MODEL`, `ANTHROPIC_MODEL`,
`REPLICATE_VIDEO_MODEL`, `FAL_VIDEO_MODEL`, …) exist for pinning specific models.

**Never commit secrets.** Set them in AppJet → Settings → Environment variables.

## Features

- **Chat** — persistent conversations, search, rename, delete, saved memory, response modes
  (general, Islamic, deep research, coding, maths, creative, study coach).
- **Islamic Knowledge** — Qur'an by surah/verse/topic/keyword, hadith collections with
  authentication grading, comparative religion, Arabic/Hausa/English. Answers are instructed never
  to fabricate verses or narrations and to distinguish Qur'an, Sunnah and scholarly opinion.
- **Web Research** — live search with source citations, only when a search provider is configured.
- **Images** — upload and analyse, generate, edit, with history.
- **Voice** — speech-to-text input plus spoken responses, with browser permission handling.
- **Video** — text/image to video with a persistent **120-second total free allowance**, then a
  premium upgrade screen. Usage is tracked server-side, so clearing storage does not reset it.
- **Coding / App Builder** — code generation, explanation, debugging, project scaffolding and export.
- **Education** — step-by-step maths and science with quizzes and study plans.
- **Agents** — multi-step task workspace with visible progress and cancellation.
- **Premium** — Paystack checkout with server-side verification; premium is activated only after a
  verified transaction.
- **Admin** — user management, premium grants, provider settings, usage limits, error monitoring.

## Data and security

- Sessions are HTTP-only cookies; passwords are hashed with scrypt.
- Every conversation, memory, project and usage record is scoped to its owner. Requesting another
  user's resource returns **404**, never their data.
- Admin routes return **403** for non-admins; unauthenticated API calls return **401**.
- Provider keys are read server-side only and are never sent to the browser.
- Video allowances and premium status are enforced on the server, not in the client.

See [REPORT.md](REPORT.md) for what has been verified, what needs credentials, and known limits.

## Project layout

```
server/          Express app: index.js, db.js, routes/, ai/
  routes/        auth, chat, islam, research, tools, billing, admin, meta
  ai/            llm (providers), images, video, research, islam, prompts
src/             React client: pages/, components/, state.jsx, api.js
scripts/         live-chat-check.mjs and API test helpers
public/          Static assets (logo)
```
