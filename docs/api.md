# API boundaries

There are **four** interfaces in this system, and confusing them is the fastest way
to misdiagnose an outage.

| Boundary | Caller | Callee | Credential |
|---|---|---|---|
| Data | Browser | Supabase PostgREST / Auth | The user's Supabase JWT, under RLS |
| Generation | Browser | FastAPI (`NEXT_PUBLIC_API_URL`) | The user's Supabase JWT, `Authorization: Bearer` |
| Worker | Next.js `/api/jobs/drain` | FastAPI | `WORKER_SHARED_SECRET` + `X-PromptMaster-User` |
| Worker | Next.js `/api/jobs/drain` | Supabase | `SUPABASE_SERVICE_ROLE_KEY`, via SECURITY DEFINER functions |
| Connections | FastAPI `/api/connections/*` | Composio REST (`backend.composio.dev`) | `COMPOSIO_API_KEY`; Composio holds each person's Google and Microsoft connection, keyed by their Supabase user id |

**The save path never touches FastAPI.** Project edits go browser → Supabase directly.
If saving is broken, the backend is not the place to look.

---

## 1. Data boundary — browser to Supabase

Every table has its own module under `frontend/src/lib/supabase/`. There is no ORM and
no generic query builder in application code; a table gets a module, and the module is
the only thing that knows its column list.

Isolation is enforced by row-level security keyed on `auth.uid()`, plus composite
`(project_id, user_id)` foreign keys so a child row cannot be parented into another
user's project even by a service-role client. See [`data-model.md`](data-model.md).

## 2. Generation boundary — browser to FastAPI

Base URL: `NEXT_PUBLIC_API_URL` (defaults to `http://localhost:8000`).

All calls go through `apiFetch` in `frontend/src/lib/api/client.ts`, which:

- attaches `Authorization: Bearer <access_token>` from the cached Supabase session;
- retries **once** on a 401 after refreshing the session;
- unwraps FastAPI's `detail` into an `ApiError` carrying `status`, `code`, `title`,
  `retryable`, `retryAfter`, `providerStatus`, and a separate `technical` string. The
  `message` is the plain-language recovery sentence; `technical` is what the "view
  technical details" disclosure shows and is deliberately never rendered by default.

### Authentication

Applied at router-include time in `backend/main.py`:

```python
_protected = [Depends(require_user)]
app.include_router(engine_router, dependencies=_protected)
```

so a new route cannot ship unprotected by omission. `backend/tests/test_auth.py`
asserts the property; `backend/tests/test_auth_worker.py` covers the worker
credential.

### CORS

`ALLOWED_ORIGINS` is a comma-separated list with **no hardcoded default**. If it is
unset, the split produces `['']`, no origin matches, and CORS fails closed. That is
deliberate — but it means an unset variable presents as "the app works when curled and
fails from the browser". See [`runbook.md`](runbook.md).

### Endpoint inventory

Public — no credential required:

| Method | Path | Notes |
|---|---|---|
| GET | `/api/health` | Liveness. Returns `{"status": "ok"}`. |
| GET | `/api/modes` | Static mode data from `promptmaster/modes.py`; the marketing page reads it. |

Authenticated. Status was determined by finding the call sites of each `api.*` method
in `frontend/src/` (last done 2026-10-01, on the branch that added this sentence), not
from memory. **Live** = something calls it. **Dormant** = the endpoint exists and is
authenticated, but nothing calls it.

Stage work:

| Method | Path | `api` method | Router | Status |
|---|---|---|---|---|
| POST | `/api/generate-stage-artifact` | `generateStageArtifact` | `stage.py` | **Live** — **one** LLM call, deliberately not the full pipeline. The request carries the item schema's statuses and which of them the model may set; anything else it returns is dropped Takes `whole_text` (the document as revised, when one part of a long deliverable is written last; up to 120,000 characters reach the prompt). |
| POST | `/api/evaluate-stage-artifact` | `evaluateStageArtifact` | `stage.py` | **Live** |
| POST | `/api/extract-figures` | `extractFigures` | `stage.py` | **Live** — called once when a stage is completed. Returns `{figures: [{name, value, context}]}`; a value is kept only if the stage's text contains it verbatim (`promptmaster/figures.py`) |
| POST | `/api/dependent-claims` | `dependentClaims` | `stage.py` | **Live** — sentences whose conclusion no longer follows from an accepted fact that replaced something (18 Oct, Summit). Called by Go's stage check and repair, and the manual stage check, only when a fact changed; a quote is kept only if it is verbatim in the text (`promptmaster/dependent_claims.py`) |
| POST | `/api/apply-recommendations` | `applyRecommendations` | `audit.py` | **Live** — FR-09, one call for a multi-select apply Takes `whole_text`, as `generate-stage-artifact` does. |
| POST | `/api/check-conflicts` | `checkConflicts` | `conflicts.py` | **Live** — one JSON call per instruction (side chat, reply action buttons, Go's revisions); returns only conflicts with things actually listed |
| POST | `/api/flow-trigger` | `flowTrigger` | `engine.py` | **Live** — Refine, Realign, Challenge, Reframe, Self-audit from the stage's More menu |
| POST | `/api/continue-document` | `continueDocument` | `continuation.py` | **Live** — "Continue writing" on a draft that was cut off |
| POST | `/api/export-session` | `exportSession` | `engine.py` | **Live** |

Side chat:

| Method | Path | `api` method | Router | Status |
|---|---|---|---|---|
| POST | `/api/chat-message` | `chatMessage` | `conversation.py` | **Live** Takes `attachments` (`{name, text?, image?, not_read?}`, up to 30, for the next message only; 60,000 characters of text, 1.5 MB per image) and `context.files` (what the project holds). Images go as model image parts; the prompt names any not read. |
| POST | `/api/suggest-actions` | `suggestActions` | `conversation.py` | **Live** — given a chat reply and the stage, returns at most four actions `{label, kind: revise \| row_updates \| add_rows, …}`; "Do nothing" is added by the client. Prompt in `promptmaster/reply_actions.py` A fact offered from a pasted report or claim carries `reported: true`. |
| POST | `/api/suggest-workflows` | `suggestWorkflows` | `personalize.py` | **Live** — from what someone typed or attached in the short questions, up to three pieces of work, each traced to an item it came from. One model call on Sonnet 5.5; saves nothing, reads no account. |
| GET | `/api/connections` | `listConnections` | `connections.py` | **Live (7 Nov)** — the caller's connected accounts (`ACTIVE` or `EXPIRED`) and what each kind reads. Guests get 403; no `COMPOSIO_API_KEY` gives 503. |
| POST | `/api/connections/link` | `linkConnection` | `connections.py` | **Live** — Composio's consent link for one of `gmail`, `googlecalendar`, `googledrive`, `outlook`, `one_drive`, `salesforce`, `hubspot` (the last two since 13 Nov, L-241). `callback_url` must be an `ALLOWED_ORIGINS` origin plus `/projects/connect`; 409 when that account is already connected. |
| POST | `/api/connections/confirm` | `confirmConnection` | `connections.py` | **Live** — after the consent screen: 404 unless the connection is the caller's, else its status. |
| DELETE | `/api/connections/{id}` | `disconnect` | `connections.py` | **Live** — ownership checked first; deletes with `revoke_on_delete=true`. |
| GET | `/api/outreach/mailbox` | `outreachMailbox` | `outreach.py` | **Live (26 Nov)**: the caller's connected Gmail and Outlook accounts that can send, each with the address it sends as (`GMAIL_GET_PROFILE` / `OUTLOOK_GET_PROFILE`; `address` is `""` when the mailbox did not say). Guests and workers get 403. Sends nothing. |
| POST | `/api/outreach/sent-check` | `outreachSentCheck` | `outreach.py` | **Live (26 Nov)**: who the person's Gmail has written to among up to 50 addresses and 20 domains: dates, subjects, thread links; never text. `checked: false` without Gmail. |
| POST | `/api/outreach/research` | `researchContacts` | `outreach.py` | **Live (27 Nov)**: up to five contacts; code writes at most two searches each (Haiku 5.5, Exa), one Sonnet 5.5 call reads every page, and code keeps a name, role, address, detail or candidate only where a page shows it. Returns the rows with "[S n]" citations and the pages as `web_sources`. 409 while Web access is off. |
| POST | `/api/outreach/draft-message` | `draftOutreachMessage` | `outreach.py` | **Live**: the standard message and follow-up from the brief. A writer (`web_access`). Known tokens only; links the user never gave removed. |
| POST | `/api/outreach/tickets` | `outreachTickets` | `outreach.py` | **Live**: up to 50 emails; each is checked (from the connected mailbox, one recipient, a test only to yourself, nothing left to fill in, the commercial footer, https links) and gets its hash and ticket, or its problems. The person's own session only; 503 when sending is off. |
| POST | `/api/outreach/send`, `/find-sent`, `/confirm` | job runner | `outreach.py` | **Live**: **the worker credential only, and only with the email's ticket** (HMAC over user, approval, purpose and hash). A person's own session gets 403. 409 `mailbox_changed` when the mailbox is not the approved sender. |
| POST | `/api/outreach/check-thread` | job runner | `outreach.py` | **Live (27 Nov)**: what came back for one approved email (replies, automatic replies, opt-outs, bounces), each reply without its quoted email. **Worker only, with that email's ticket.** |
| POST | `/api/outreach/reply-suggestion` | `outreachReplySuggestion` | `outreach.py` | **Live (27 Nov)**: who a reply says to write to instead. One Haiku call; a person only when the reply names and quotes them, an address only when it shows it. |
| POST | `/api/share/draft` | `shareDraft` | `share.py` | **Live (8 Dec, L-484)**: the subject and body of a message sharing one saved version, for a purpose (deliver, ask for a decision, get someone up to speed, correct something sent), in the version's language. It is written from what the browser read in code: the approvals standing on that exact version, what is still open, and the changes since the version the reader has (each version's note, then the lines taken out and added). It states no other approval, never says the sender approved sending, and a link it was not given is removed (`without_foreign_links` against `addresses_in([link])`). One model call; sends nothing. |
| POST | `/api/share/send` | `shareSend` | `share.py` | **Live (8 Dec, L-484)**: sends that message from the caller's own connected Gmail, after the person's confirming press (`confirmed: true`). **The person's own session only** (`connecting_user`: guests and workers get 403); 409 without Gmail; 503 while `OUTREACH_SENDING=off`; 502 `not_sent` / `uncertain`. Returns the message id, the thread link and the address it went from. Go has no path to it. |
| POST | `/api/outreach/check-test` | `outreachCheckTest` | `outreach.py` | **Live**: a test email as it arrived: logo there and under the signature, signature once, every link, the text approved. |
| POST | `/api/connections/preview` | `previewConnections` | `connections.py` | **Live** — the newest 25 of each kind and the next meetings; metadata only (senders, subjects, dates, meeting titles, file names), no bodies, descriptions or file text. Only the meetings list and an empty search use it. |
| POST | `/api/connections/search` | `searchConnections` | `connections.py`, `promptmaster/account_search.py` | **Live (8 Nov, L-203)** — `words` (a project's title and objective for Add from my accounts, or empty for what is going on now, sent when the page opens) or a `meeting` with `people`. Searches the whole of every connected account, opens at most 8, cleaned and capped at 8,000 characters; PDFs and Office files come back as `files` for the browser. Two small model calls. Returns `query`, `matches`, `items`, `files`, `skipped`, `problems`. `chat-message` and `generate-stage-artifact` take `account_search` (`on`/`off`, default off) and return `account_query`, `account_items`, `account_note`. |
| POST | `/api/apply-to-answer` | `applyToAnswer` | `conversation.py` | **Live** |
| POST | `/api/save-as-new-version` | `saveAsNewVersion` | `conversation.py` | **Live** |

Outline and long-form:

| Method | Path | `api` method | Router | Status |
|---|---|---|---|---|
| POST | `/api/generate-outline` | `generateOutline` | `long_form.py` | **Live** Takes `later_stages`, so the plan leaves their work to them. Takes `existing`, the items already on the plan, so a regenerated plan keeps their ids (8 Nov). |
| POST | `/api/revise-outline` | `reviseOutline` | `long_form.py` | **Live** — a reopened chapter plan brought up to date, every id kept (enforced in code). Returns `restructure` instead when chapters would have to change; nothing is saved then (L-212). |
| POST | `/api/generate-section-prose` | *(not in `client.ts`)* | `long_form.py` | **Live — worker only**, via `lib/jobs/generator.ts` Takes `governing` (the current text of the earlier stages) and `continuation` (carry on a section cut at the length limit). |
| POST | `/api/extract-section-record` | *(not in `client.ts`)* | `long_form.py` | **Live — worker only**, via `lib/jobs/generator.ts` |
| POST | `/api/estimate-job` | `estimateJob` | `usage.py` | **Live** — the cost estimate shown before a large drafting run |

Project setup:

| Method | Path | `api` method | Router | Status |
|---|---|---|---|---|
| POST | `/api/generate-setup` | `generateSetup` | `setup.py` | **Live** |
| POST | `/api/guide-next-question` | `guideNextQuestion` | `setup.py` | **Live** — "Ask me questions" in the start conversation (31 Oct; the conversation so far is sent as `material`): takes the objective and the questions answered so far, returns `{enough, question, reason}` — one question at a time, or `enough: true`. Takes `third_party` too (7 Nov): items a start carries from connected accounts, read by title only (`project_context.brought_titles`), as `front-door` reads them |
| GET | `/api/models` | `getModels` | `meta.py` | **Live** — carries its own `Depends(require_user)` inside the otherwise-public meta router, because it proxies OpenRouter and is billable |

Go mode (the loop itself runs in the browser; see [`architecture.md`](architecture.md) § Go mode):

| Method | Path | `api` method | Router | Status |
|---|---|---|---|---|
| POST | `/api/agent/next-action` | `agentNextAction` | `agent.py` | **Live** — chooses ONE move from `allowed_actions`; anything else becomes `request_user_decision` |
| POST | `/api/agent/decision-options` | `agentDecisionOptions` | `agent.py` | **Live** — the options a stage's text puts to the user for one reserved approval, each with the passage that states it (12 Nov). One Sonnet call; an option is kept only when its passage is found in the text, fewer than two is none, and any error is none, so the plain approval is shown. An approval that only signs the work off never has options: the reply says how the approval is worded, and a plain English sign-off makes no call. Read when Go's card or the stage's checklist shows the approval; nothing is stored on the run. |
| POST | `/api/agent/group-questions` | `agentGroupQuestions` | `agent.py` | **Live** — which of the things waiting on the user one answer would settle together, each group with the one question to ask (12 Nov). One Sonnet call; ids are checked in code, an item belongs to one group at most, and any error groups nothing, so the items are asked one by one. The list itself is made in code (`lib/agent/user-queue.ts`). |
| POST | `/api/agent/settles` | `agentSettles` | `agent.py` | **Live** — which open findings the user's own words have settled: the note on the finding, or a fact or decision they stated (12 Nov). One Sonnet call; a finding is settled only with words found in the note or statement named, postponing is not answering, and any error settles nothing. The browser marks the row (`settled_by`); its status is not changed. Also read for an answer given from the list of what is waiting, against that answer alone, item by item: what it does not settle stays open. A check: never searches the web. |
| POST | `/api/agent/screen-question` | `agentScreenQuestion` | `agent.py` | **Live** — under autonomous and handle, whether a question Go wants to ask is a routine repair, a real-world action, a business decision, a reserved approval or a missing input. One Sonnet call; any error means ask (L-210). |
| POST | `/api/agent/reason` | `agentReason` | `agent.py` | **Live** — performs a reasoning move (label `discussed`); 422 for non-reasoning actions |
| POST | `/api/agent/write-code` | `agentWriteCode` | `agent.py` | **Live** — code only, never claimed output (label `code_written`). Told the project's data files by name, columns and first rows |
| POST | `/api/agent/interpret-result` | `agentInterpretResult` | `agent.py` | **Live** — takes the real stdout/stderr/exit code from a `sandbox_runs` row (label `result_interpreted`) |
| POST | `/api/agent/triage` | `agentTriage` | `agent.py` | **Live** — decides a review table's routine findings |
| POST | `/api/agent/assess-objective` | `agentAssessObjective` | `agent.py` | **Live** — is the objective met, judged before Go may say so. Reads up to 120,000 characters, each section keeping its opening; returns `read_chars` and `total_chars`, recorded on `objective_assessed` |
| POST | `/api/agent/check-deliverable` | `agentCheckDeliverable` | `agent.py` | **Live** — the deliverable against accepted findings and tables; reads up to 200,000 characters and says when it clips. Takes `note_quotes`: passages a review note quotes that this version does not hold, for the check to judge |
| POST | `/api/agent/literature` | `agentLiterature` | `agent.py` | **Live** — no model. Takes up to 20 `{id, work}`; searches OpenAlex by title and returns `{matches: [{id, found, title, authors, year, doi, url, note}]}`. A match needs 80% of the title's words and a year within one (`promptmaster/literature.py`). Used by "Look up these works" (Literature), "Look up these sources" (Fact-check) and Go's `check_literature` |
| POST | `/api/agent/literature-search` | `agentLiteratureSearch` | `agent.py` | **Live** — no model. Takes `{query (≤300), limit (≤10, default 8)}`; searches OpenAlex by topic and returns `{works: [{id, found, title, authors, year, doi, url, note}], reached}`. `reached: false` means OpenAlex could not be asked, which is not "nothing found". Titles under three meaningful words and repeats are dropped. Used by Go's `check_literature` when it is given a `query` or no works are listed yet |
| GET | `/api/agent/actions` | *(none)* | `agent.py` | Dormant — the registry is mirrored in TypeScript and `actions-drift.test.ts` keeps the two equal |

Dormant — the retired `/session` flow's server side, kept on purpose:

| Method | Path | `api` method | Router |
|---|---|---|---|
| GET | `/api/modes` | `getModes` | `meta.py` — **public** |
| POST | `/api/guide-questions` | `guideQuestions` | `setup.py` — the batch form `guide-next-question` replaced |
| POST | `/api/generate-section` | `generateSection` | `long_form.py` — superseded by the two worker calls |
| POST | `/api/finalize-long-form` | `finalizeLongForm` | `long_form.py` |
| POST | `/api/detect-long-form` | `detectLongForm` | `long_form.py` |
| POST | `/api/build-prompt` | `buildPrompt` | `engine.py` |
| POST | `/api/run-iteration` | `runIteration` | `engine.py` |
| POST | `/api/flow-inspect` | `flowInspect` | `engine.py` |
| POST | `/api/build-realignment` | `buildRealignment` | `engine.py` |
| POST | `/api/run-self-audit` | `runSelfAudit` | `engine.py` |
| POST | `/api/hard-reset-lessons` | `hardResetLessons` | `engine.py` |
| POST | `/api/format-summary` | `formatSummary` | `engine.py` |
| POST | `/api/audit-findings` | `auditFindings` | `audit.py` |
| POST | `/api/apply-audit` | `applyAudit` | `audit.py` |

Twenty-five of the forty endpoints above are live. The rest are a consequence of retiring
`/session` without deleting its server side, which was the right call — but it means
the API surface is larger than the product.

Dormant endpoints are still authenticated and still billable against the OpenRouter
key. They are not a security hole — a caller must be a signed-in user — but they are
cost surface. See [`known-limitations.md`](known-limitations.md).

`GET /api/modes` is public and has no caller.

### Request/response contract

Schemas are Pydantic models in `backend/promptmaster/schemas.py`. The frontend mirrors
them in `frontend/src/types/index.ts`. **These are two hand-maintained copies of one
contract** — there is no codegen. Changing a schema means changing both.

`llm_client.generate_json()` requests JSON mode, strips code fences, and on a parse
failure makes a **second repair call** before giving up. Assume JSON responses reaching
your code are validated, not raw.

## 3. Worker boundary

`POST` (and `GET`) `/api/jobs/drain` on the Next.js deployment. Full description in
[`jobs.md`](jobs.md). The frontend project has two other server routes, each there for
the same reason — it writes or reads with the service role, which the backend never
holds: `POST /api/sandbox/run` (runs model-written code in a Vercel Sandbox with the
project's data files at `/data`, and writes the `sandbox_runs` row that makes an
execution label honest; the user's JWT, with the project, run and step re-checked
against it) and `GET /api/admin/overview` (FR-18/FR-19; `ADMIN_USER_IDS`; also returns every
`beta_feedback` submission for FR-22, unwindowed, as `feedback`).

Authorisation accepts either credential:

- `Authorization: Bearer <CRON_SECRET>` — compared in constant time. An unset or empty
  `CRON_SECRET` cannot match, so the cron path simply stops working rather than opening
  up.
- `Authorization: Bearer <user JWT>` — verified with `auth.getUser()`. This path
  **requires `project_id` in the JSON body** (400 without it) and re-checks ownership
  with the service client, returning **404** rather than 403 when the project is not
  the caller's. That is intentional: a 403 would confirm the project exists.

Onward to FastAPI it sends `Authorization: Bearer <WORKER_SHARED_SECRET>` plus
`X-PromptMaster-User: <user_id>`. The backend accepts the shared secret only when the
user header is present — a worker credential with no user attached is rejected.

**`WORKER_SHARED_SECRET` must be identical in both Vercel projects.** A mismatch
presents as every drafting job failing with a 401 from the backend while the UI and
saving work perfectly.


## Composio tools for outreach email (read 26 Nov from docs.composio.dev/toolkits/gmail and /outlook)

The Composio key on production is a Sensitive variable, so the live tool schemas could not be fetched from a
workstation. These are what Composio's public toolkit pages document. Every tool's output is documented only as
`data` (plus `error`, `successful`), so `promptmaster/outreach_mail.py::find_key` reads values by key wherever they
sit, and the first production call of each tool is the check on its real shape.

| Tool | Inputs used | Notes |
|---|---|---|
| `GMAIL_GET_PROFILE` | `user_id: "me"` | Returns the email address, `messagesTotal`, `threadsTotal`, `historyId`, "may be wrapped under a top-level data field". |
| `GMAIL_SEND_EMAIL` | `recipient_email`, `extra_recipients`, `cc`, `bcc`, `subject`, `body`, `is_html`, `from_email`, `attachment`, `include_signature` | Sends at once. `include_signature: false` keeps Gmail's own signature from doubling ours. No custom headers (so no List-Unsubscribe), no separate text/plain part. A timeout can come after Gmail accepted the message. |
| `GMAIL_CREATE_EMAIL_DRAFT` | same recipients, `subject`, `body`, `is_html`, `thread_id`, `attachment`, `include_signature` | Returns a draft id (implied by `GMAIL_DELETE_DRAFT`). |
| `GMAIL_SEND_DRAFT` | `draft_id` (required) | Sends a draft that already has recipients. Draft-then-send gives an id to look for before any retry. |
| `GMAIL_REPLY_TO_THREAD` | `thread_id` (required), `message_body`, `is_html`, `recipient_email`, `cc`, `bcc`, `attachment`, `include_signature` | "Re:" subject; quotes the latest message. For follow-ups. |
| `GMAIL_FETCH_MESSAGE_BY_THREAD_ID` | `thread_id` (required), `page_token` | A `messages` array, order not guaranteed: use `messageTimestamp` and `labelIds`. |
| `GMAIL_FETCH_MESSAGE_BY_MESSAGE_ID` | `message_id` (required), `format` | |
| `GMAIL_FETCH_EMAILS` | `query`, `max_results`, `verbose`, `include_payload`, `label_ids`, `ids_only` | With `verbose: false` only subject, sender, recipient, time and labels are guaranteed. |
| `OUTLOOK_GET_PROFILE` | `user_id: "me"` | The signed-in address (`mail`, `userPrincipalName`). |
| `OUTLOOK_SEND_EMAIL` | `to`, `subject`, `body` (all required), `is_html`, `cc_emails`, `bcc_emails`, `attachment` | Returns 202 with no ids, so draft-then-send is the route that gives ids. |
| `OUTLOOK_CREATE_DRAFT` / `OUTLOOK_SEND_DRAFT` | `subject`, `body`, `to_recipients`, … / `message_id` | |
| `OUTLOOK_QUERY_EMAILS` | `filter` (OData; `conversationId` exact match), `folder`, `select` | For replies in a thread. |
