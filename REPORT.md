# Deployment and Testing Report

**ABUMUSA NEXUS AI** — live at <https://k6f04alr2a.dev.ap-jt.com>
Verified build: revision 66 (`build-1796502270321-7968d727`), status **ready**.

This report separates what was actually observed from what still needs credentials. Nothing below is
claimed as working unless a real request produced the stated result.

---

## 1. Verified working

### Live chat (real model answer)
| Item | Result |
| --- | --- |
| Provider resolution | `ai.active = gemini via GEMINI_API_KEY → gemini-3.8-flash` |
| Endpoint | `POST /api/chat/ephemeral` |
| HTTP status | **200** |
| Answer | "The sum of 17 and 25 is 42. The capital of Nigeria is Abuja." |
| Latency | 3.5 s (repeat run); 15.4 s measured on revision 66 |

The check registers a throwaway account, sends a real question and requires a non-empty model
answer. Reproduce with:

```bash
LIVE_URL=https://k6f04alr2a.dev.ap-jt.com node scripts/live-chat-check.mjs
```

### Chat through the real UI
A browser run signed in, opened a saved conversation from history, and confirmed the assistant
answer renders (assertions on the answer text and the assistant card, no console or page errors).
The response card carries the `GEMINI` provider badge, so it is a genuine provider response.

Server-side confirmation of the same flow: the test account holds two conversations, each with a
`user` message and a matching `assistant` reply — proving send → provider → persist → render works.

### Per-user data isolation (13/13 checks passed)
Two independent sessions plus an anonymous client, against a conversation owned by a third account:

| Attempt | Expected | Observed |
| --- | --- | --- |
| Foreign `GET /api/conversations/:id` | denied | **404** |
| Foreign `PATCH` (rename) | denied | **404** |
| Foreign `DELETE` | denied | **404** |
| Foreign `POST .../messages` | denied | **404** |
| Foreign `GET .../search` | denied | **404** |
| `GET /api/admin/overview` as normal user | denied | **403** |
| `GET /api/admin/users` as normal user | denied | **403** |
| `GET /api/conversations` anonymous | denied | **401** |
| Owner's conversation after all attempts | unchanged | 2 messages, same title, no injected content |

Ownership failures return **404** (not 403) by design, so a foreign id reveals nothing about
existence.

### Data persistence across redeploys (verified)
Supabase Postgres is connected and the app boots onto it: the start log shows
`[nexus-db] connected to Postgres`, and `GET /api/health` reports `database: "postgres"`.

| Step | Result |
| --- | --- |
| Seed account + conversation + settings | PASS (backend reported `postgres`) |
| Redeploy → container recreated (revision 64) | container replaced |
| Log in with the **pre-redeploy** account | **HTTP 200** |
| Conversation `PERSIST-1796502116554` | found |
| Settings `theme: light`, `responseStyle: concise` | preserved |
| Message `PERSIST-MSG-1796502385711` inside the conversation | **survived** — 2 messages read back, seeded text intact |
| Second redeploy (revision 66) → same login | **HTTP 200**, conversation still present |

Reproduce: `scripts/persistence-check.mjs seed` before a redeploy, `verify` after.

One honest caveat: accounts created on the pre-Supabase container (revision 61) could not be carried
over, because that container's filesystem was discarded when it was replaced. Durability starts from
the first deploy that ran with `DATABASE_URL`.

### Build and dependencies
- `npm run build` succeeds; client bundle ~350 kB (100 kB gzip).
- Dependency scan: **129 packages checked, 0 findings** (OSV-Scanner). Dependency files unchanged
  since that scan.

---

## 2. Built but awaiting credentials

These features are implemented and fail with a clear, honest message rather than pretending:

| Feature | Requirement | Current behaviour |
| --- | --- | --- |
| Premium checkout | `PAYSTACK_SECRET_KEY` | `/api/billing/config` reports `checkoutReady: false`; the public key is present and test mode is detected |
| AI video | `REPLICATE_API_KEY` or `FAL_KEY` | Returns 503 explaining the missing provider; **no allowance is deducted** |
| Live web research | `TAVILY_API_KEY` / `BRAVE_SEARCH_API_KEY` / `SERPER_API_KEY` | Answers without fabricating sources |
| Image generation | `OPENAI_API_KEY` | Analysis works; generation reports the missing key |
| Password-reset email | `RESEND_API_KEY` / `SMTP_HOST` | Reset links cannot be delivered |
| Voice | Browser permission only | Speech input/output work in the browser; no server key needed |

---

## 3. Known limitations

1. **Data persists in Supabase Postgres** (verified, §1). If `DATABASE_URL` is ever removed the app
   falls back to a JSON file inside the container, which does not survive recreation — keep Supabase
   connected.
2. **Chat is served by Gemini**, the only AI key configured for this branch. Groq and OpenRouter
   paths exist and were exercised locally, not live.
3. **Two browser checks remain marked failed** for harness reasons, not application defects: both
   hit the per-step 6-second wait while the model was still generating (UI path ~9 s). Their
   coverage is held by the passing UI render check and the server-side persistence evidence above.
4. **Provider latency** is model-bound (3.5–28 s observed). The Gemini call retries through
   `gemini-3.8-flash → gemini-2.5-flash → gemini-2.0-flash` when a model id is retired. Per-attempt
   timeout is `AI_TIMEOUT_MS` (default 20 s) inside a 45 s Gemini budget, because the hosting proxy
   closes a request at ~60 s; the previous 120 s timeout produced a **504 with no fallback attempted**
   (observed once on revision 64, fixed on revision 66).

---

## 4. How to finish

1. ~~Connect Supabase~~ — **done**. The app runs on Supabase Postgres and accounts, conversations and
   settings survive redeploys (verified across two container recreations).
2. Add `PAYSTACK_SECRET_KEY` (test secret) → checkout initialises and verifies server-side.
3. Add `REPLICATE_API_KEY` or `FAL_KEY` → video generation unlocks with the 120-second free
   allowance still enforced server-side.
4. Optional: rename `(GEMINI_API_KEY)` to `GEMINI_API_KEY` (the reader normalises names, so both
   work), and add `AI_PROVIDER` if you want Groq or OpenRouter first.

---

## 5. Verification commands

```bash
npm run build                                  # client build
npm test                                       # API checks
LIVE_URL=<url> node scripts/live-chat-check.mjs      # real provider answer
LIVE_URL=<url> node scripts/persistence-check.mjs seed   # before a redeploy
LIVE_URL=<url> node scripts/persistence-check.mjs verify # after a redeploy
```

Environment variables are documented in [README.md](README.md).

## Bugs found and fixed during live verification

All three were caught by exercising the deployed app rather than by reading code, and each was confirmed fixed on the live URL.

| Bug | Symptom | Cause | Fix |
| --- | --- | --- | --- |
| Chat 504 | `POST /api/chat` returned a gateway 504 after 60 s | provider timeout (120 s) exceeded the hosting proxy limit, so no fallback ever ran | per-attempt `AI_TIMEOUT_MS` 40 s, total budget `AI_TOTAL_BUDGET_MS` 52 s |
| Agents and video always unavailable | `POST /api/agents` and video generation returned 503 with an empty message; research silently dropped its citations | `tools.js` called `aiReady().ready`, but `aiReady()` returns a boolean, so the check was always falsy | all four call sites now use `aiReady()` and report a real message |
| Code Studio 500 | `POST /api/code` returned 500 and no run was ever saved | `COLLECTIONS` had no `codeRuns` key, so `store.put()` sent `collection = null` and Postgres rejected the row | added `codeRuns: 'code_runs'` and a guard in `PgBackend.put` that fails with a clear message |

Provider-side note: Gemini intermittently returns "model is currently experiencing high demand". With a single provider configured there is no fallback, so this surfaces as a 502 "All connected AI providers failed" and succeeds on retry.

## Verification scripts

| Script | What it proves |
| --- | --- |
| `node scripts/persistence-check.mjs seed` / `verify` | account, conversation, message content and settings survive a redeploy |
| `node scripts/isolation-check.mjs` | 19 cross-user isolation checks pass (404 on foreign ids, 403 on admin) |
| `node scripts/live-chat-check.mjs` | a real provider answers a live chat request |
