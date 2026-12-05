# Deployment and Testing Report

**ABUMUSA NEXUS AI** — live at <https://k6f04alr2a.dev.ap-jt.com>
Verified build: revision 61 (`build-1796500228288-b7775232`), status **ready**.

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
| Latency | 3.5 s (repeat run) |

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

1. **Data does not survive a redeploy.** With no `DATABASE_URL`, the app falls back to a JSON file
   inside the container, and the Free plan has no persistent disk. Verified: an account created on an
   earlier deployment returned **401** after redeploys. Connecting Supabase fixes this with no code
   change — the data layer switches to PostgreSQL automatically.
2. **Chat is served by Gemini**, the only AI key configured for this branch. Groq and OpenRouter
   paths exist and were exercised locally, not live.
3. **Two browser checks remain marked failed** for harness reasons, not application defects: both
   hit the per-step 6-second wait while the model was still generating (UI path ~9 s). Their
   coverage is held by the passing UI render check and the server-side persistence evidence above.
4. **Provider latency** is model-bound (3.5–28 s observed). The Gemini call retries through
   `gemini-3.8-flash → gemini-2.5-flash → gemini-2.0-flash` when a model id is retired.

---

## 4. How to finish

1. **Connect Supabase** (Settings → Supabase) → redeploy once → confirm an account created before
   the redeploy still signs in. This is the only step that changes data durability.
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
LIVE_URL=<url> node scripts/live-chat-check.mjs # real provider answer
```

Environment variables are documented in [README.md](README.md).
