# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## What This Is

PromptMaster Engine is a professional AI workflow platform that structures interactions with LLMs using modes, evaluation, and iterative refinement. It is NOT a chatbot — it's a stage-based guided workflow for analysts, auditors, lawyers, and strategists who need aligned, evaluated AI outputs.

The system is based on a book ("How to Become a PromptMaster" by Sean Moran) and has a provisional patent covering the structured interaction + evaluation loop. Backend modules reference book chapters/sections in docstrings (e.g. "Ch1 S13-S14") — keep those citations when editing.

**This file orients an agent working *in* the repo. `docs/` documents *operating the
product* (FR-23) — architecture, schemas, API boundaries, deployment, env vars, the
job system, tests, extension points, and the known-limitations register. Start at
[`docs/README.md`](docs/README.md).** The two are meant not to duplicate each other:
if you are about to write more than a paragraph of operator-facing detail here, it
probably belongs in `docs/` with a link from here instead.

## Commands

**Frontend** (`cd frontend`):
```
npm run dev              # next dev on :3000
npm run build            # MUST pass before pushing
npm run lint             # eslint
```

**Backend** (`cd backend`):
```
uvicorn main:app --reload --port 8000     # dev server
pytest                                     # full suite (about 1,280 tests, ~5s, no network)
pytest tests/test_long_form_router.py      # single file
pytest -k test_detect                      # single test by name
```
Tests never call OpenRouter — `tests/conftest.py` supplies an `AsyncMock` client plus `basic_inputs` / `good_evaluation` / `basic_iteration` fixtures. Adding an endpoint means adding a router test that asserts on prompt content, not on LLM output.

Backend deps live in a pyenv 3.12.4 environment on the original developer's machine; if `pytest` resolves to a Python without them, use `~/.pyenv/versions/3.12.4/bin/pytest`. On a machine with no such environment, run the suite through `uv` from `backend/`: `uv run --no-project --python 3.12 --with-requirements requirements.txt --with pytest --with pytest-asyncio python -m pytest -q`.

## Architecture

**Monorepo, two independently deployed units:**
- `frontend/` — Next.js 16 (App Router) on Vercel
- `backend/` — FastAPI on Vercel (`@vercel/python`, `vercel.json` routes everything to `main.py`); `Dockerfile` exists for container hosting

**The load-bearing invariant:** the backend is a *stateless but authenticated* LLM proxy. It **owns no user data** — no Supabase data client, no persistence, no session store; every request carries the state it needs (inputs, iteration history, chat history). All persistence happens in the frontend via the Supabase JS SDK under RLS. **Do not add a Supabase data client or session store to the backend.** Connected accounts (7 Nov) don't change that: **Composio** holds each person's Google and Microsoft connection, keyed by their Supabase user id, and the backend calls it on their behalf the way it calls OpenRouter (`promptmaster/composio_client.py`). No token reaches the backend's storage or the browser.

It does verify identity. `backend/auth.py` checks the Supabase JWT and attaches a `user_id`; `main.py` applies `require_user` at router-include time so a new router cannot ship unprotected by omission. This superseded the original "no auth check" rule on 2026-09-02: every `/api/*` route had been public and billable against the OpenRouter key, and FR-17/FR-18 require an authenticated API and per-user cost controls. `/api/health` and `/api/modes` stay public; `/api/models` is protected because it calls OpenRouter.

**Where state actually lives:**
- **`/projects`** — Supabase is authoritative. `project-store.ts` holds a cache plus a `revision` for optimistic concurrency; scalar edits are debounced field patches (never whole snapshots — that is a lost-update generator), appends are immediate, and a conflict is surfaced rather than resolved. `use-project-flush` forces pending edits out on tab hide and unload. Full behaviour, including the two-tab case, is in [`docs/saving-and-concurrency.md`](docs/saving-and-concurrency.md) (FR-21).

### Backend layout

`routers/` are thin HTTP shells; `promptmaster/` holds the engine logic and all prompt text. Put prompt strings in `promptmaster/`, never in a router.

| Router | Endpoints |
|---|---|
| `meta.py` | `GET /api/modes`, `GET /api/models` |
| `engine.py` | `build-prompt`, `run-iteration`, `flow-trigger`, `flow-inspect`, `build-realignment`, `run-self-audit`, `hard-reset-lessons`, `format-summary`, `export-session` |
| `conversation.py` | `chat-message` (searches the web itself, through `promptmaster/web_search.py`, when a question needs it and the project's Web access is on; the browser saves what it cites), `apply-to-answer`, `save-as-new-version`, `check-new-claims` (personal details a revision added that nobody supplied, when the brief says not to invent them; `promptmaster/claim_check.py`), `suggest-actions` (a chat answer as at most four actions; prompt and parser in `promptmaster/reply_actions.py`). The chat is told where the user is — stage, workflow, outline, chapters, page buttons — via `context` (`lib/workflow/chat-context.ts` → `promptmaster/page_context.py`), so it never asks for anything to be pasted; it is also told every stage's status, Go's step running now, and the project's spend read by `projectSpent`, the piggy bank's own function (26 Nov, L-301): never give it only a run's cost |
| `continuation.py` | `continue-document` |
| `long_form.py` | `detect-long-form`, `generate-outline`, `revise-outline` (a reopened plan, every chapter id kept; L-212), `generate-section`, `finalize-long-form` |
| `setup.py` | `size-request` (how much process a request needs; never fails), `generate-setup`, `guide-questions` (the batch; no longer used by the UI), `guide-next-question` ("Ask me questions" in the start conversation, beside the outline, since 31 Oct — no longer a first-screen button; one question at a time: the next question given the answers so far, or that there is enough; searches the web through `with_web` while Web access is on), `generate-workflow`, `revise-workflow` (a targeted change as operations applied in code; unsupported requests said), `front-door` (the conversational start: a reply and a draft brief; saves nothing; searches the web, as the side chat does, when a turn needs it — the browser saves what it found when the project is made; its JSON also carries `next_prompts`, up to three messages the user might send next, a press putting one in the box with its `[placeholder]` selected and never sending it, L-486) |
| `audit.py` | `audit-findings`, `apply-audit` |
| `conflicts.py` | `check-conflicts` — PM-24; the deterministic half lives in `lib/workflow/instruction-conflicts.ts`. An approval the record waits on is never applied on a request's word: the second choice is "I have {approver}'s approval", confirmed with its source and saved as a fact (`recordReportedApproval`, L-263) |
| `assess.py` | `assess-batch` — an Assess stage's pasted batch, each item judged against the criteria on the user's scale; may search the web first (`with_web`) |
| `personalize.py` | `suggest-workflows` (from what someone typed or attached, up to three pieces of work; one model call on Sonnet 5.5, saves nothing, reads no account; fenced items and a parser that drops what it can't trace, in `promptmaster/personalization.py`) |
| `connections.py` | `GET /api/connections`, `POST /api/connections/link`, `/confirm`, `/preview`, `/search`, `DELETE /api/connections/{id}` — Gmail, Google Calendar, Google Drive, Outlook and OneDrive through Composio (7 Nov), and Salesforce and HubSpot records, read only (13 Nov, L-241: kind `crm_record`, a fixed list of fields per object, ids checked before they reach a query). Preview carries no contents; search covers the whole of every account and returns the cleaned text of at most 8 (8 Nov; two small model calls, `promptmaster/account_search.py`). Every route checks the connection is the caller's; guests are refused |
| `outreach.py` | `POST /api/outreach/research` (27 Nov: fills in up to five contacts from the web; an address is kept only when a page shows it, a guess is made by code from a colleague's address and is always the user's decision; `promptmaster/outreach_research.py`, L-308). `GET /api/outreach/mailbox` (26 Nov: the connected Gmail and Outlook that can send, each with the address it sends as; sends nothing). Outreach email: senders, signatures and logos are the person's own rows (`outreach_senders`, `outreach_signatures`, `outreach_logos`, public bucket `email-logos`), rendered by `lib/outreach/render.ts`, shown in `/projects/settings` (L-302) |
| `share.py` | `POST /api/share/draft` (8 Dec, L-484: the subject and body of a message sent with one version, written from the approvals on that exact version read in code, what is open and what changed; no other approval and no link it was not given; `promptmaster/share_message.py`), `POST /api/share/send` (one message from the caller's own connected Gmail, `confirmed: true` only, the user's credential only through `connecting_user`, stopped by `OUTREACH_SENDING=off`). Go has no path to either |
| `agent.py` | `agent/actions`, `agent/next-action`, `agent/reason`, `agent/write-code`, `agent/interpret-result`, `agent/literature` (looks named works up in OpenAlex; no model call), `agent/literature-search` (searches OpenAlex by topic; no model call), `agent/web-search` (the public web through OpenRouter's web plugin, only while the project's Web access is on; the browser saves the sources to `project_sources`), `agent/assess-objective` (is the objective met — judged before Go may say so; recorded as `objective_assessed`; its `open_actions` become tasks), `agent/screen-question` (whether a question Go wants to ask is the user's at all; L-210), `agent/decision-options` (the options a stage's text puts to the user for a reserved approval, each with its passage; none on any failure; `promptmaster/decision_options.py`), `agent/settles` (which open findings the user's own note, fact or decision has settled, each with the words that settle it; nothing on any failure; `promptmaster/settled_items.py`), `agent/group-questions` (which waiting items one answer would settle, with the one question; none on any failure; `promptmaster/question_groups.py`), `agent/task-outcomes` (why each task the work moved past closed: done, replaced or reworded, with words found in the facts or the current text; `promptmaster/task_outcomes.py`, L-315), `agent/stage-request` (a stage the user asked for in words the code cannot read: its title, place and quote, each the user's own, or nothing; commits nothing; `promptmaster/stage_request.py`, L-442) — Go mode (PM-17/19); the loop itself runs in the browser |

**A search is sent the query alone** (`web_search.build_search_prompt`): OpenRouter's web plugin searches the user message, so the project and the reason go in the system message, short. A long brief in the user message is what got searched (24 Oct). With Web access on, prompts carry `source_access.links_rule("on")`, never the "cannot open web pages" rule.

**A project's material is sent as passages** (15 Nov, L-243): `projects.context` holds up to 2,000,000 characters, and every request carries at most 200,000 of it through `inputsFrom` → `lib/data/context-for-request.ts` (the opening and the passages that match the step, with a line saying how much was read). Never send `project.context` to the backend directly. A book-length document attached at the start becomes a chapters stage's sections (`lib/outline/import-manuscript.ts`).

**Every writer may search the web** while the project's Web access is on: an endpoint that writes content takes `web_access` and calls `web_search.with_web(...)` before building its prompt, and returns `WebUse` fields the browser saves with `keepFound` (`lib/workflow/web-found.ts`). A new writer does the same; a check never does (L-100). **While `inputs.third_party` holds anything, the query is written from the user's own words only** (7 Nov, L-200): `web_search.own_words` strips the items, the draft is not shown, and a task a model wrote is replaced by `task_if_held`. A new `with_web` caller whose task is a model's words passes `task_if_held`; the side chat decides on the user's own turns; `agent/web-search` rewrites Go's query (`asked_by: "go"`).

`routers/_pipeline.py` — `build_iteration_with_full_pipeline()` is **the** "produce a new Iteration" path, used by every iteration-creating endpoint. It fans out eval + suggestions + summary in parallel via `asyncio`, stamps the FR-10 provenance fields (`created_at`, `model_used`, `instruction`), and enforces `finish_reason == "length"` → `completeness = incomplete`, overriding whatever the evaluator LLM said. Pass `active_iteration=None` for a first iteration: there is nothing to summarise a change against, so the summary call is skipped. Never re-implement the fan-out — until 2026-09-02 `engine.py` had its own inlined copy twice, which made every new `Iteration` field a three-site change.

`promptmaster/` modules: `prompt_builder` (assembly), `modes` (persona scaffolding), `evaluator`, `guidance` (suggestions), `realigner`, `flow_triggers` (one-click techniques), `conversation`, `continuity` (snapshot compression for continuation — generated lazily, only on user action), `long_form`, `setup_suggester`, `audit_findings`, `session_context` (formats history into prompts), `summaries`, `schemas` (Pydantic; frontend `src/types/index.ts` mirrors it), `llm_client`.

`llm_client.OpenRouterClient` is created once per app lifespan (`deps.py`) and injected via `get_client()`. `generate_json()` requests JSON mode, strips fences, and on a parse failure makes a **second repair call** before giving up — assume JSON responses are validated, not raw.

### Frontend layout

- `src/app/projects/[id]/page.tsx` — loads the project and its pinned template, then hands both to `WorkflowWorkspace`. It has no pane of its own any more.
- `src/app/session/page.tsx` — a redirect to `/projects`. Nothing else remains of the old flow.
- `src/components/` — `workflow/` (the workspace and its renderers), `outline/`, `projects/`, `shared/` (`markdown-output`, `error-boundary`, `custom-select`), `ui/`
- `src/lib/api/client.ts` — the `api` object; every backend call goes through `apiFetch`, which unwraps FastAPI's `detail` into an `Error`. Frontend never talks to an LLM directly.
- `src/lib/supabase/` — one module per table: `sessions`, `templates`, `usage`, `custom-modes`, `conversation` (`conversation_messages`), `presets` (`user_presets`)
- `src/lib/constants.ts` — `MODE_DISPLAY`, `PROMPT_STACKS`, `CONSTRAINT_PRESETS`, `FORMAT_PRESETS`, `AUDIENCE_OPTIONS`, `DEFAULT_MODEL`

`frontend/AGENTS.md`: this is Next.js 16 — APIs differ from training data. Read `node_modules/next/dist/docs/` before writing framework-level code. Notably `proxy.ts` replaces `middleware.ts`, and auth routes are `force-dynamic`.

## One flow

`/projects` is the only way to do work. The legacy 5-phase `/session` flow was
retired on 2026-09-07; the route is a redirect to `/projects`.

### `/projects` — the Phase 2 workflow system

A project pins a **workflow template version** (`projects.workflow_template_id`) and moves through its stages. Templates are rows in `workflow_templates`, immutable once published — revising one publishes a new version, so a book halfway through drafting is unaffected.

- `src/lib/workflow/` — the engine. `engine.ts` is pure functions (evaluate a stage's exit criteria, project state from events, list transitions); `templates/*.v1.ts` are the authoring source for `book`, `research` and `single_output`.
- **After the conversation or the questions, a workflow is designed for the work by default** (`designFor` in `app/projects/new/page.tsx`), saved at Start with `listed = false`; the standard recommendation is the fallback. A user's presets can be archived (`status`) or unlisted (`listed`), never deleted or edited — a trigger allows only those two columns to change.
- **A user may also publish their own** (`custom_` keys, `is_system = false`): designed with `POST /api/generate-workflow`, built by `lib/workflow/custom.ts`, checked by `lib/workflow/validate.ts` (which the system templates also pass, in `workflow.test.ts`). `template.inquiry` — not the key — gives Go its reasoning moves.
- **Templates are generated into a seed migration**, never hand-written as JSON: `npm run --silent gen:templates > ../supabase/migrations/<ts>_seed_workflow_templates.sql`. `seed-drift.test.ts` fails if the TypeScript and the migration disagree. The `--silent` matters — without it npm's banner lands in the SQL.
- `src/components/workflow/` — stage rail, header, exit-criteria checklist, transition bar, workspace. `workflow-workspace.tsx` dispatches on `stage.renderer`.
- `src/components/workflow/renderers/` — `prose`, `list`, `review`, `long_form`, `assess` (the `outline` stage is served by `OutlineStagePanel`, mounted by the workspace rather than through the renderer switch). **Five renderers cover every stage of the six system workflows and of designed ones; no renderer branches on which workflow it is**, and a test asserts that.
- **On an outline the side chat suggests what to ask next** (8 Dec, L-487): `nextQuestions` in `lib/workflow/chat-starters.ts`, code only, under each reply; a press fills the Ask box. The outline panel reports its unsaved draft (`onDraftChange`), which the chat reads and the suggestions count as content.
- **A request for the full process, or one that lists several deliverables, is never sized concise by one piece's length** (19 Nov, L-257: `size_by_rule`, `at_least_standard`, `oneStageFor`), and several deliverables are never the one-stage workflow: records being made or kept and approved one by one count (`separately_approved`), and the designer gives each its own stage and approval (28 Nov, L-344).
- **The request decides how much process it gets, not the button** (11 Nov, L-234): `POST /api/size-request` (`promptmaster/request_size.py`, a rule then one small call) returns concise, standard or full. Concise is the one-stage workflow on every route; larger is designed to its size (`build_workflow_prompt(depth=…)`); a first draft of a larger request has the full process set up for one press (`lib/workflow/request-size.ts`, `take-full-process.tsx`). Never re-pin a workflow without the user's press.
- **The start offers two ways in** (6 Nov): **Build a plan with me** (the conversation, stronger look) and **Get a first draft**, with the other two ways in under "More ways to start". The quick route is the one-stage `quick` workflow, then "Take this into the full PromptMaster process" re-pins the same project (`workflow_switched`; the projection reads only events after it, `liveEvents`), carrying every version of the answer and who received which (`carriedCopies`, `carriedShares` in `lib/workflow/quick.ts`; L-356). L-123.
- `assess` (25 Oct; 18 Nov: each row keeps its own part of the paste as `profile`, and later stages read every row whole with its evidence, then the profiles, through `assessmentText`, L-255): the user pastes items a batch at a time and each is judged against the earlier stages on a scale the stage's `assess` spec offers (`lib/workflow/assess.ts`; `POST /api/assess-batch`, `promptmaster/assessment.py`). Every batch appends to one table; the scale is fixed by the first. Under Go, a batch the stage was given is judged by Go (`assess_batch`), and any other is asked for by name (`paste_batch`) (L-190). A revised item replaces the row it revises (`revises`, or the one row under the same reference), kept as history out of counts and digests, and rows that compared themselves are judged again once (`rejudge`, L-330). One judge at a time, the page or Go, through `lib/workflow/assess-lock.ts`, which also holds the run's progress and the page's Stop; a paste is one batch however many calls it takes, and its leftovers keep the number (26 Nov, L-284/L-285). The `assessment` system workflow is Criteria → Assess → Shortlist, and the workflow designer may emit an `assess` stage.
- **A word limit is measured on the part it names** (28 Nov, L-319): a name the brief lists among several parts (`listedAmongParts`) is that part, measured under its heading where it is written, never on a checklist that only lists it; an answer naming a limit's part is read with the requirements.
- A completed stage's figures are recorded on its artifact (`key_figures`, read by `POST /api/extract-figures`, which keeps a value only if the stage's text contains it exactly) and handed to later stages to quote (`establishedFigures` in `lib/workflow/digest.ts`). Not an exit criterion.
- **Today's date** goes last in `context_block` and at the top of the start conversation (`today_line`, 18 Nov, L-253): a model's own year wrote "December 1, 2025 is a Monday".
**The brief holds only the user's words** (20 Nov, L-266): the start conversation hands the setup and the designer what the user said, never PromptMaster's replies (`lib/projects/conversation-material.ts`), and no constraint is made of a risk. Every writer carries `WRITING_RULES` (a table's total counts only its rows; a risk is explained, not made a decision).
**Reopening a project shows what happened since the viewer was last here** (26 Nov, L-290): `lib/workflow/since-summary.ts` reads the log from a per-browser marker (`lib/projects/last-seen.ts`), the timeline reads each `brief_changed` payload (`changeDetail`), and Go's stop names what is ready meanwhile (`lib/agent/meanwhile.ts`, L-291).
**Which version people already received is the user's record** (26 Nov, L-289): a `version_shared` event (actor user, never a run; undo is a later event with `undoes`), read by `lib/workflow/shared-versions.ts` and shown by `components/workflow/sent-record.tsx`; `projectState` never reads it. A stage still stating a replaced value is always rewritten, never closed by `keptAfterCheck` (L-292).
**After a change, the notice says what still stands, what is being redone and what needs the user** (22 Nov, L-277): `changeSummary` (`lib/workflow/change-summary.ts`) reads the state, the change's events, `changeOutcomes`, `reapprovalByStage` and `userQueue`; a reopened stage's reason is shown through `plainReason`, and `stale.reason` stays the instruction Go reads.
**How PromptMaster thinks is chosen per step unless the user picks one way** (26 Nov, L-286): `stage_modes = 'stage'` (the default) works each stage in its own `recommended_modes[0]`, which the workflow designer now gives every designed stage; `'project'` uses `project.mode` on every step. Read it through `thinkingFor`/`modeForStage` (`lib/workflow/stage-mode.ts`); a request about one stage takes `inputsForStage`, never `inputsFrom` with the project's mode. No 'auto' value ever reaches the backend.
**A Go revision keeps what it dropped only when nothing asked for it** (`keepUnasked`, `lib/workflow/preservation.ts`): what was asked is the instruction plus the facts and the brief as changed since the stage's current version (`askedOfStage`), and an objective, audience or format change after that version makes the revision a rewrite that puts nothing back (L-327). Nor does it put back a line the revision itself settled ("the 4-kit shortfall … is resolved"), a label it rewrote, or a table row a new row replaced, and restored rows never split a table (`settledByRevision`, L-333). A role is not a task: every stage prompt carries `OWNER_RULE`, the claim check reads duties given to named people, and Go checks the owner lines a revision adds before saving (`dutiesNobodyGave`, L-334). The claim check is sent the brief's fields as "THE REQUEST" (`suppliedMaterial`, L-335).
**What the user supplied is given** (11 Nov, L-233): `project_context.SUPPLIED_RULE` travels with the facts and context in `context_block`, so every writer and check carries it; add nothing that tells a model to hedge a supplied fact or to say what "would change" a result a supplied rule and figure fix. A one-stage project's draft gets the final check by itself (`lib/workflow/final-check.ts`, `use-final-check.ts`), decided by the workflow's shape.
- Generation is `POST /api/generate-stage-artifact`, one LLM call. It does *not* use `build_iteration_with_full_pipeline` — that scores output against `inputs.objective`, which judges a list of audience segments against the wrong thing, and costs four calls where one will do.

**Outreach email** (26 Nov, L-302–L-304): the system workflow `email_outreach` is used as it stands (`used_as_is`), never redesigned, and listed (since 20261222000100). It is chosen only for real sending: the bare word "outreach" does not pick it, and a request that says nothing is sent (`sends_nothing`) never does, whatever setup read (L-336). Its last three stages are one renderer, `outreach`, drawn by `stage.outreach.part` (contacts, message, drafts) from `components/outreach/`, saving through `use-outreach-context.ts`. A row keeps its imported line in `given`; earlier contact and the do-not-contact list are per person (`outreach_history`, `outreach_suppressions`) and checked on every import (`lib/outreach/import.ts::applyHistory`). Drafts keep `{{offer}}` and `{{link}}` as tokens, so a batch change reaches every email not edited by hand (`lib/outreach/drafts.ts::syncDrafts`). Read as text by digests and the chat through `lib/outreach/digest-text.ts`, never as raw rows. **Sending** (L-305–L-307): an approval stores the exact email (`lib/outreach/snapshot.ts`) and the ticket `/api/outreach/tickets` mints; every send, now or scheduled, is a `send_email` job the drain runs (`lib/jobs/outreach-job.ts`), which rebuilds the email from what is saved and holds it if its hash moved. The backend's `/api/outreach/send` takes the worker credential only, and only with the ticket: `connections.py` still refuses workers. Go never approves or sends; add neither to a Go path. **Follow-ups and replies** (L-311–L-313): a follow-up is approved with its email and queued when that one is confirmed (`send_followup`); the job runner reads the thread first (`/api/outreach/check-thread`, worker + ticket), and a reply, bounce or opt-out cancels it (`record_outreach_inbound`); `outreach_watch` reads what came back for 14 days.

**Folders carry down** (24 Nov, L-279): a folder's rules (`folder_facts`, a `required` one replaced by nothing below) and documents (`folder_documents`) reach every project under it through `project.inherited` (`lib/folders/inheritance.ts::resolveInherited`, joined in `app/projects/[id]/page.tsx`); `inputsFrom` sends them after the project's own facts and material. A default is replaced only by a rule or project fact that points at it (`overrides`, `overrides_folder_fact`), never by one that just says something different. Keep inherited rules out of `project.facts`: the Facts panel, `fact-reconcile` and `use-brief-change` act on the project's own. A folder rule and something said lower down that cannot both hold are a mismatch (`folder_conflicts`, found by `/api/inherited-mismatches`): both are sent UNRESOLVED, the user chooses (an exception in `folder_exceptions` with who, how confirmed and why; a correction; follow; dismiss), and the stages that turn on it are held (`inherited_hold`, `lib/folders/holds.ts`): Go moves past them and never makes the choice (L-280). Every stage version records what it used (`artifact_versions.inputs_used`, built in `appendStageVersion`, read lazily with `getInputsUsed`: never add it to the version list's columns); "What this used" shows it with the passages behind the version's quotes, and finished work made under an earlier folder key is rechecked once on open (L-281). A folder offers workflows (`folder_templates`); a copy is its own key that remembers its master (`copied_from_id`), edits and master changes publish its next version (`lib/folders/template-lineage.ts::mergeFromMaster`), and a user's next version of a key must be theirs and the next number (`workflow_templates_lineage`, L-282). A workspace is blank or executive search (`project_folders.layout`, wording only: `kindUnder` names a new folder inside it; nothing that carries down reads `kind` or `layout`, L-287). A sample search-firm workspace for trying all of it is made from the folders list (`lib/projects/demo/`, L-283); the assessment and a technical note on scoped exceptions are in `docs/assessments/2026-11-24-*`.

**Connected accounts** (7 Nov, L-201): `/projects/settings` connects and disconnects, `/projects/connect` is where Composio sends people back (the connection is confirmed as theirs there), and `/projects/from-accounts` reads by itself when it opens, with nothing to type or tick (8–9 Nov, L-203), then suggestions or a meeting briefing holding what was read in `projects.third_party`. The side chat and a draft the person asked for search the same way while the project's `account_search` switch is on (`with_accounts`, which mirrors `with_web`; the browser saves what was read with `keepAccountItems`). A search is written from the person's own words only. **Go never sends `account_search`**: add it to a Go path only by deciding to. Since 7 Nov (L-202) "Start this" carries the suggestion's items into the new project (`rememberStartItems`; the start conversation reads titles only), and every project has a "From your accounts" panel (`components/workflow/project-third-party.tsx`: [T1]…, the exact text, Remove, and "Add from my accounts", which opens the flow with `?into=<id>`: it searches for the project's title and objective and adds what is new with no press). `lib/connections/`, `components/personalize/`.

**Curated examples** (`lib/projects/examples/`, public `/examples`; L-180; seven, with the meeting briefing, the vendor decision memo, whose quotes start as facts so a change midway can be shown, L-277, and the operations plan, where one delivery date feeds a timeline, staffing, a customer commitment and the plan, L-288): hand-written designed workflows on invented material, saved per user and unlisted, so no seed migration. Everything in them is English and the screen shows the dictionary's words (`example_<key>` in `lib/i18n/templates.ts`). `projects.example_key` marks a sample, and nothing drafts itself there. A sample's contradictions are deliberate; `examples.test.ts` keeps the numbers honest. To add one: a file in that folder, a line in `cards.ts`, and its words in `areas/examples.ts`.

**Stage state is projected from the `workflow_events` log in exactly one place** (`projectState` in `engine.ts`). Events are the record; `projects.stage` is a denormalised cursor for the list view.

**A record says when it is out of date** (28 Nov, L-338–L-340): a fact that records a decision continuing a series a stage records (Q9 after Q1–Q8, `stagesExtendingSeries`) reopens that stage in code; a stage waiting for its recheck is judged again with each change and takes the latest reason (`since` stays the first); `outdatedRecord`/`OutdatedNote` show "Outdated" on the record with the newest decision and the stage that carries it; a recheck writes "Outdated — no X is usable" for what nothing replaces yet, and accepted rows that say something "is current" are marked when later decisions came (`markWrittenBefore`).

**The version numbers a record names come from the saved stages** (28 Nov, L-341): each earlier document in a writer's or check's digest carries its saved version and approval (`approvalWords`); `versionConflicts` (`lib/workflow/version-refs.ts`) finds a text naming another stage's older version as current, a missing version, or one item at two versions (a record's own version label is its own and never read), each a check finding and a note on open (`VersionConflictsNote`); Go fixes another stage's number in code before saving a revision (`refreshVersionRefs`).

**A re-approval asks only for the sections that changed** (28 Nov, L-342; derived, no new record): `sectionChanges`/`sectionsSinceApproval` (`lib/agent/approved-sections.ts`) compare the approved version with the current one by section; `approvalOnHead` returns `sections`, and the approval card, the change notice's re-approve line, the objective check's line, the stage status line and `approvalsGiven` (`changed_sections`/`unchanged_sections`) say which changed and which stand. One tick still approves the version.

**Latest update names every record Go wrote after the change** (28 Nov, L-343): `changeSummary` counts a stage with any version since the change (`writtenSince`), and `latestUpdate` reads it as written, redone or awaiting approval (also one the change never named), with its parts against the version before the change (`sectionChanges`; each opens at its heading) and, while it waits, the newest decision it has not taken in. A stage whose latest check failed keeps its full revision allowance and is not offered "move on" (`use-go-loop.ts`).

**A round with nothing new moves on** (28 Nov, L-323): outside research, a round's closing stage offers the next round only when the user changed something since it began (`newSinceRoundBegan`); otherwise Go advances to the write-up.

**The latest update and a stage's statuses** (28 Nov, L-321): the Go panel's "Latest update" card (`lib/workflow/latest-update.ts`) reads the change summary, Go's steps and `currentTasks`, and names a blocked check as unsafe to act on; a stage's written / checked / approved / open-in-the-world line shows only when they differ (`stage-status.ts`). A Go step that saved a version after the facts changed reopens its stage (`reopenIfFactsMovedOn`, L-322) with its own event, `version_predates_change`: a `brief_changed` is the user's alone, and the database refuses one from a run.

**A version the user approved is left alone** (28 Nov, L-320): Go offers no check, revision or findings on a head the user approved (`approvedHead`); a re-approval is asked of a checked version (`reapprovalDue`); an approval stop names its version (`checkedVersionId`) and ends when a newer version or a newer check of it says otherwise. A finding that only relabels earlier findings is routine (`onlyRecordKeeping`).

**A reserved approval the user leaves to Go becomes Go's under "handle them for me"** (19 Nov, L-258): by their answer ("You choose", `isDelegatedAnswer`) or by their brief's own sentence about authority, found word for word (`/api/agent/approval-delegated`), recorded as `approval_left_to_go` and accepted by the database guard on Go's commits; never the last stage's sign-off, a `.decision` sign-off or an authorisation (`lib/workflow/left-to-go-approvals.ts`). A requirement the user supplied is never re-asked (`SUPPLIED_STANDS`, screen verdict `changes_supplied`).

**An approved stage's text goes into the work word for word by code, not by a model** (19 Nov, L-259): an accepted finding that asks for it is routine (`copiesApproved`), and every version Go saves carries it (`lib/workflow/approved-copy.ts`): only when the row asks for an approved text, only from an approval on the stage's current version, never over another accepted row's quoted change, and with no count line in the work unless asked (21 Nov, L-267). A deliverable's status words for review findings are written from the review tables before an approval question (`refreshStatusWords`).

**A decision made by choosing an option is taken back when a fact about that option changes** (22 Nov, L-272): `decisionsSetAside` unticks it and retires its fact before the `brief_changed` that reopens its stage (as a draft in progress), so Go asks again with the options; a revision never offers the decision itself for change (`isDecisionRecord`, L-278). Every other approval stands for its version (L-117), and the rail draws a done stage with one as "re-approve", apart from "done" (`reapprovalByStage`, L-273). An option the stage's text shows failing one of the user's requirements is explained, never offered (`fails`, L-274), and a typed answer that chooses an option is that decision and replaces earlier typed choices (`decisionCandidates`, `answersReplacedBy`, L-275).

**A record never states a decision that is not on record** (28 Nov, L-345/L-346): every request carries `decisions_pending` (`lib/workflow/pending-decisions.ts`, rendered as NOT YET DECIDED), the stage check flags a sentence that states one as made (`decisionClaimFindings`), and a question asking for a reserved approval on any stage is never settled by Go (`reservedApprovalAsked`; the screen is told every stage's approvals).

**A reserved approval can be declined on the version it was asked of** (28 Nov, L-347): an `approval_declined` event (`lib/workflow/declines.ts`, `declinedNow`) makes the criterion decided, not approved, through `StageContext.declined`; the earlier approval stays on its version, the rail, status line, Latest update, writers (`decisions_pending`) and `recordStatus` say Declined, and the decline is also the user's fact so what states otherwise is reopened.

**One version can be sent to one reviewer by link** (28 Nov, L-348): `review_requests` (owner-only RLS; the snapshot is copied from the version by trigger), read and answered only through `review_open`/`review_respond` (security definer, token-checked, answering needs a signed-in account matching any invited email); the answer lands on the version the reviewer saw as `review_answered` plus the decline or approval and a fact. `/review/[token]` is public; `components/workflow/review-requests.tsx` sends, lists and withdraws.

**A change from another system is the user's fact with where it came from** (28 Nov, L-349): the Facts panel's "Record a change from another system" (`lib/workflow/source-change.ts`) writes "ERP PO-4471: … changed from … to …" with `source_ref.via = 'source_system'`, superseding the fact with the old value; everything else is the ordinary change path. What a connector would send: `docs/source-changes.md`.

**An approval stands only for the version it was given on** (30 Nov, L-362–L-366, L-386): every gate, header, rail, queue and export reads `effectiveManualChecks` (`lib/workflow/approvals.ts`) or `recordStatus`. A finished stage whose approval is not on its head reads Awaiting approval. Never write a version to record a decision (`withRecordedDecision` shows it from the record). Who approved which version is an `approval_given` event (L-377).

**Long documents** (L-371–L-376, L-390): a cut rewrite is never saved (`finish_reason`). `integrityLoss` in `checkCommit` refuses a lost ending, structure or bibliography entries; its paragraph rule applies to the user's own instruction only. A targeted change over about 12k characters is a patch (`/api/patch-edit`). A review's decided findings are re-verified when the text they judged has changed (`/api/agent/findings-still-apply`). Each Go step has a deadline, and a repeated return stops Go.

**Stages the user names are the workflow** (3 Dec, L-400–L-402): `stated-stages.ts` / `request_size.stated_stages` read them, including a "Stages: A, B, C." line (L-485); such a request is never sized concise, the designer keeps them word for word (`stages`/`approvals` on `generate-workflow`) and the browser builds them in code when it cannot (`designFromStages`). A stage asked for mid-run goes after X for "between X and Y", is entered only once the stages before it are done (`startsNow`), reopens finished work after it, and is a record (`asked`) in every export; read `effectiveTemplate`, never the pinned template.

**Done means the current version is checked and approved** (3 Dec, L-406–L-409): a stage with only the user's approval left counts "awaiting your approval" (`progressSummary(…, awaiting)`); a repaired version is checked before anything closes it (`checkVersion`), and with only the user's approval left it stays open (`stage_advanced`, `awaiting_approval`) until that approval closes it. A revision never restores what a change moved (`rowSubject`, `keepUnasked(…, changed)`, L-403).

**Approve only what is on screen, and only what can pass** (L-410–L-414): an earlier version on screen turns the approval controls and Send for review into "Open vN"; an incomplete check offers Fix it first / Approve anyway; no routine approval over substantive findings; a check that says "blocked" offers no approval anywhere. Exports (L-415): the full record is built from every version whatever is open (`exportBase`), with every saved check; Markdown labels a chosen version and the brief's changes (`briefSinceSetup`); print shows a chosen stage the document does not hold (`chosenStageDocument`).

**A choice the document leaves open is asked as a question, apart from its approval** (4–5 Dec, L-422–L-436):
- **The open choice.** `POST /api/agent/open-choice` reads it from the head before a plain sign-off. Its options are quoted from the stage, and it offers no tick. The same stage's sign-off is held out of the queue (`heldForOpenChoice`).
- **The answer** is a fact with `source_ref.open_choice`. The sign-off is asked of the version that records it.
- **A decision-worded approval** on the same stage is asked first instead.
- **Routine approvals** stand only on the text they were given on, and Go re-confirms them on the checked head.
- **A restored version** with no check of its own is checked before a tick counts.
- **Exports** print "Outdated: <reason>", and say "approved by you" for a routine approval the user gave (`approvalsGivenByUser`).
- **Taking a quick answer into the full process** re-prepares when the objective, answer or facts change (`preparedKey`).
- **One part exports alone** when a part is labelled internal (`lib/export/parts.ts`).
- **"Do whatever is best"** is on the start conversation's questions.
- **Go's auto-start** is a checkbox beside "Make it a project" and Start.

**Approve only the version on screen, once it is current** (6 Dec, L-437–L-440):
- **One gate.** Every approval control and write path reads `approvalBlocker` (`lib/workflow/approval-on-screen.ts`). An earlier version on screen, another stage, or a stage awaiting its recheck turns the control into "Open vN to approve it" or "Recheck vN", and it records nothing. Add a new approval control through it. An answer at Go's question that the gate refuses is not kept as an answer either (`approvalInAnswer`, L-453).
- **Ask me.** A routine approval is the user's to give, as a reserved one is. A repaired stage with only that approval left waits for it (`stage_advanced`, `awaiting_approval`).
- **Decline.** A decline reads "You declined vN", never "You accepted it".

**A stage the user asks for is added as their act** (6 Dec, L-441–L-445):
- **What is read.** `stageRequestTexts` reads what the user recorded after setup, never the setup's facts. `POST /api/agent/stage-request` reads a wording the code cannot; it commits nothing and keeps nothing the user did not say.
- **With a place.** The page writes `stage_added` (actor `user`, `asked`).
- **With no place.** Go's card offers **Add 'X'**, and Resume keeps Go stopped. Objective completion is withdrawn while the stage is missing.
- **How Go treats it.** An asked stage is required and added before any repair. Repairs from before the insertion do not count against it.
- **Rail.** The rail has **Add a stage**.
- **A brief change.** Taking back the request for a stage never added asks no model and reopens only work that names it (`onlyWithdrawsUnaddedStages`). The change judge is told each asked stage's standing words (`withAskedWords`) and never reopens one for existing (L-457).
- **Waiting.** Added while a stage before it is unfinished, it is entered once those are finished, even with the cursor past it (`projectState`, L-456). A brief edit asks for a stage only while the field still says it (L-455).

**The handoff carries every record as written** (6 Dec, L-446–L-450):
- **Checks as records.** A review or assess stage the brief names joins the record set.
- **Line breaks.** A single newline is a line break (`remark-breaks`, and `w:br` in Word).
- **Still awaiting.** A single deliverable says what reserved approvals still wait on other stages (`pendingElsewhereLine`).
- **Links.** Version links are full addresses (`versionHref(…, origin)`).
- **Approval wording** keeps the user's approval, permission to send and another party's approval apart (`isOutgoing`, `briefSendsNothing`, `outsideParty`).

**A writer is told which stage it writes, and a revision reads what its writer read** (6 Dec, L-451/L-452):
- `PMInput.writing_stage` makes `_pending_line` leave another stage's approval out.
- `/api/apply-recommendations` takes `digest` (without the manuscript), sent by Go's apply and the workspace's Apply.

**An approval rests on a check of its version, and the database says so** (7 Dec, L-460–L-476):
- **Check first.** A tick on a version no check has read runs the check first (`handleToggleManual`). Findings hold it on Fix it first / Approve anyway from every control (`heldByItsCheck`). While a check of it runs, `approvalBlocker` returns `checking`.
- **The record.** `approval_given` carries `check_id` or an `exception` (`prepared`, `rows_decided`, `check_failed`, `decision`) with a `note`. It is awaited before the tick.
- **The database.** `we_approval_needs_check` refuses an approval with neither. `projects_tick_needs_record` refuses a tick on `manual_checks` with no approval of that version on record. A new path that ticks writes its event first; never patch `manual_checks` to approve.
- **Go.** Go re-reads approvals before saving and saves nothing over a head approved meanwhile (`approvedMeanwhile`). The last approval with nothing left ends or resumes the run (`everyStageFinished`), never "press Resume".
- **The queue.** `userQueue` leaves out a stage not yet reached.
- **The handoff.** "Still awaiting on other stages" also names routine approvals not on their stage's head (`routineAwaiting`). `outstandingWork` counts an in-progress stage behind the cursor, so Finish asks a reason for it.
- **Go's question.** The card ticks an approval on any earlier stage still in progress (`askableApprovals`), drops a choice that repeats a tick (`choicesBesideTicks`), and reads the user's answer against delegable approvals too (`reservedApprovalAsked(…, { anyAuthority })`). An answer that would approve is never kept as a fact.
- **Go's reading.** The objective check reads the text through `withRecordedDecision`: "Approval pending." on an approved version is not a contradiction (L-469). A routine approval is checked by `checkRoutineApproval` for the commit and the re-confirm alike, so a findings table is judged as one (L-470). Under Handle the completion step re-confirms a finished stage's routine approval left on an earlier version before judging the objective (L-471), and when all that is open is approvals it asks for one with its tick (L-472). A reopened stage the user has since approved on its current version is closed by Go under Handle, as Apply and continue would (L-474). A repair's check reads approvals against the version it checks (`approvalsAt`), since the page's stages may not hold it yet (L-475). Go never proposes skipping a stage the user asked for (`asked`, L-476).

**What every output shows, and what each review checked** (7–8 Dec, L-477/L-478): a long-form stage cut to an earlier version reads that version's saved copy (`chosenLongFormVersion`), in the reader, Copy, every export and print. A snapshot identical to the stage's head is never saved (`unchangedRevision`) and reopens nothing. `deliverableDocument` returns `named`, the saved version whose text is the live chapters, and `reviewCurrency` says by text which draft each review checked. A review of an earlier text is a check still owed only when no review has read the text now (`coveredBy`, 8 Dec). A change to the chapters reopens only the latest long-form stage that holds them, with every reason (`oneManuscriptRepair`).

**One answer settles what it answers; an approval says what it covers** (8 Dec, L-479/L-480): a typed answer to a one-change question decides every finding it named, and findings elsewhere that quote the same wording; `carriedForward` reads settled and superseded rows out. An approval-shaped answer is `approval_given` through the gate or nothing, never a fact, and retires an earlier approving answer. `approval_given.payload.covers` lists the earlier records the approved version read, and every surface says "approved through X vN". A quote that differs from the version it cites is a `QUOTE_DIFFERS` finding (`citedQuoteConflicts`) that holds the approval. After an answer, Go plans only once the change it made is judged (`untilChangeJudged`, at most 30 s), and a question set aside is not listed again beside the same question in other words (`sameQuestion`). A version the user wrote restarts Go's polishing count on its stage (`userWroteHeadAt`). A repeated question is judged on the sentences that ask as well (`askingOverlap`); a decision fact reopens the stages its answer names, never those of the question it quotes (`stagesNamedIn` reads `answerOf`); the handoff leaves out a row a later row replaces or closes by id (`replacedByLaterRows`), and the finish names a superseded row by why it no longer applies.

**The side chat's role and files** (8 Dec, L-481): the chat's role is the chat's alone, for one question or the conversation; it never changes `project.mode`, `stage_modes`, Ask / Change it or Go. A document-type data file's matching passages go with the question. `suggest-actions` may propose rows for another list or review stage the user named (`add_rows_to`).

**Presets and what a version used** (8 Dec, L-482): `user_presets` holds named constraints, output formats and combinations, and roles stay in `custom_modes`; each is archived, never deleted; a preset applies only from its preview, through the brief-change path. `inputs_used.settings` records the settings and presets each version was made with.

**What a change affects is shown before it applies** (8 Dec, L-483): a fact change in the Facts panel is recorded as offered (`brief_changed`, `offered: true`), reopens nothing, and opens the impact panel (`lib/workflow/change-impact.ts`); "Update selected" records `affected` and `not_updated` with `takes_up`. A stage left as it is is told to every writer (`PMInput.left_as_is`). A draft waiting only for the user's approval is checked against the change (`keptAfterCheck`) before it is rewritten.

**Share or hand off** (8 Dec, L-484): one version, one purpose, a message written from the record, and one link that always opens that version (`review_requests.kind = 'share'`; `open_to = 'invited'` shows nothing to any other account). Copy and Open in email are recorded as drafted, a confirmed Gmail send as sent (`version_shared.status`). Approval and permission to send stay apart in the preview; Go never sends.

**Every approval press carries the version it was drawn for** (9 Dec, L-488–L-493):
- **The press.** `handleToggleManual(…, { versionId })` refuses a version the stage no longer holds (`approvalBlocker` reason `moved`). A new approval control passes the version it shows, and its label is drawn from that same version.
- **The database.** `approval_given_needs_check` also refuses an approval of a version a newer one of its stage has followed ("v11 is no longer current: v12 was saved since", 20261231000500): a page that never saw the newer version cannot approve the old one, and the page reloads on that refusal (L-502).
- **Go's question.** It records the head it asked of and ends when that approval lands or the head moves on.
- **Same text.** An approval carries to a later version with the same text only while every version between has that text (`approvalStandsOn`).
- **Declines.** A decline stays on its version ("v4 declined · v5 to decide").
- **Go and approvals.** Go's save guard reads the approvals the step was chosen against. No approval is given on a stage Go is writing (`go_working`), and its checklist box says so (`revisingText`, L-504). The last approval is asked only after the objective is judged on that version, and only one the stage needs (`blocking`): an optional acceptance never stops a met run. An answer the planner has not read goes first (`answerNotActedOn`).
- **Readiness.** "Ready" reads the earlier records a version read (`inputs_used.read_versions`). An approval over one still awaiting is held, and "Approve anyway" records `upstream_open`.
- **Beside the document, not in it.** "Still awaiting on other stages" and a stale objective check are shown beside the finished work and in the full record, never in `toManuscriptMarkdown`.

**Several people per version** (9 Dec, L-496/L-501):
- **Sent record.** It takes one person per line, one `version_shared` each, sharing a `batch_id`. Undo is guarded by a ref read at the press, never by `busy` state alone.
- **Share dialog.** One message and link per person.
- **Review.** One link per reviewer.
- **Review links.** Making one records nothing; copying it writes the record (status `review`). `review_open` returns the stage's current version, and an answer on an older one is `on_older`.
- **Audiences.** They are presets (`user_presets.type = 'audience'`), one audience per line of `projects.audience`.

**Changes to reviewed work reach their source; every check reads the record** (11–12 Dec, L-505–L-528):
- **Offered change.** A fact change offered and not taken up (`lib/workflow/offered-change.ts`) holds approvals from the first stage it names (`change_pending`). Go stops with Update these stages / Leave them as they are and never takes it up itself.
- **Approved heads.** An objective check's unmet row on a user-approved head is a question (Revise vN / Keep vN as approved), never a repair.
- **Citations.** `keptAfterCheck` never keeps a stage that cites the changed stage at an older version (`citesEarlierVersion`).
- **Accepted corrections.** `pendingCorrections` finds an accepted check row whose wording an earlier stage still holds, and Go makes it in code, word for word. Never into an original a reviewer hold keeps (`keptOriginal`).
- **THE RECORD.** The stage, claim and routine-approval checks get `checkRecord`: versions, approvals and declines, and the text of the versions the work cites (`record_history.py`). A new check gets it too.
- **Runs.** Every request carries `PMInput.runs` (`lib/data/runs-for-request.ts`), and a listed run happened (`runDenials`). Writers and checks get `page_controls`.
- **Long form.** A reopened long-form stage with nothing written revises its plan. One whose sections are all newer than the change closes.
- **One document per version.** Share's Word download and message use `versionDocument`. Approval words are read from the record at display time (`decisionWritten`), and every approval names its check.
- **Share the finished work.** On a stage that is neither the finished work nor a record the brief names, the share dialog names the finished work and offers it instead (`finishedWork`, L-527).
- **Approved means on record.** A record calling another stage approved with no `approval_given`, `criterion_committed` or tick for it is a check finding (`approvalClaimFindings`, L-528).
- **Sending.** `sendingBlocked` / `sending_blocked` (shared fixture `backend/tests/fixtures/send_authority_cases.json`). A brief or fact saying not to send leaves no public link and no Send now, and `/api/share/send` refuses. There is no override.
- **Reviewer hold.** `reviewerHold` (`lib/workflow/reviewer-hold.ts`): the original is checked, never revised, and Go waits on the reviewer stage until a comment is recorded after the original. A choice of changes given at Go's question goes through `decideApproval` (`choosesBeyondApproval`).
- **All stages done.** `stages_done` ("All stages done · Finish to close", workspace and list) needs every stage done or skipped, with its approval on its newest version.

**Linked projects reach every check, and Go makes a separate deliverable the user chose** (L-367–L-369): claim support, approver and dependent-claims checks read `references`, and `lib/agent/linked-project.ts` creates and links the project. **Go drafts record sets past held approvals** (L-379): a change judges left-open records (L-387), and a check's refused routine approval goes back to its records, never to a user-approved head (L-388).

**What PromptMaster can verify is a rule; what is left is the user's approval, worded in the first person** ("I approve this analysis plan for execution"). The checklist groups them as "PromptMaster verified" and "You approve".

**Exit criteria are declarative predicates evaluated by pure functions** — never an LLM call. A gate that fails because a model timed out is a gate users learn to resent. Unknown rule types degrade to a manual checklist item rather than throwing.

**The project's setup fields are offered by the stage whose exit criteria ask for them** (`components/workflow/project-setup.tsx`, routed on `field_non_empty`). Every template declares that criterion on its first stage, so this is what makes those blocking gates satisfiable — it is wired by data, never by workflow key.

### `/session` — retired 2026-09-07

Input → Review → Output → Realign → Summary lived in `session-store.ts` and `components/phases/`, and is gone. `single_output.v1` is those five stages as template data, rendered by the ordinary `prose` and `review` renderers; `app/session/page.tsx` is a redirect to `/projects`.

**Re-surfaced inside the workspace (PM-10, A4):** the side chat (Discuss, Instruct, and "Save this discussion as a new version" via `save-as-new-version`); the flow triggers — Refine ×5 and Drift Alert ("Realign to the objective") as new versions, Challenge / Reframe / Self-audit as commentary (`use-stage-tools.ts`, prose stages only, under the action bar's More menu); `continue-document` ("Continue writing", the primary action when a draft was cut off); the project brief on every stage; and the stage mode cards. The legacy endpoints take an `Iteration`; `lib/workflow/legacy.ts::asIteration` adapts a stage version to one.

What went with it, and is **still not** reachable anywhere in the UI today: the flow inspections (Check Intent, Ask Questions, Analyze My Pattern), audit findings and apply-audit, generated realignment prompts (`build-realignment`), the multi-iteration self-audit (`run-self-audit`), carry-lessons-forward, the tutorial overlay, prompt-stack templates, custom personas and preset pills, per-version thumb ratings, and `.txt`/`.json` session export. **Their backend endpoints all still exist and are still authenticated** — nothing was deleted server-side — so re-surfacing any of them in the workspace is a UI job, not a rebuild. The evaluation pipeline is likewise intact; stage generation simply does not call it (`generate-stage-artifact` is one call, deliberately).

The `sessions`, `templates`, `custom_modes`, `user_presets` and `conversation_messages` tables are untouched, as are their client modules under `lib/supabase/`. `sessions` in particular is the rollback path for the M1 import and must not be narrowed. Several of those modules currently have no importer.

### Go mode (Phase B)

`use-go-loop.ts` drives a next-best-action loop from the browser over `lib/agent/`
(pure except `perform.ts`). **Execution labels are derived from what happened, never taken
from a model**, and the database re-checks them; see `docs/architecture.md` § Go mode. Go's own reason for moving on is read the same way: a sentence saying the user approved what the record shows Go committed is rewritten (`attributedRationale`, L-485). The
action registry exists twice (TS and Python) and `actions-drift.test.ts` keeps them equal.
**What waits on the user is one list, read in code** (12 Nov, `lib/agent/user-queue.ts`): reserved approvals not given, findings nobody decided, rows carried forward as unmet and questions Go set aside, across every stage, each with what it holds up. The planner is told the list so it does not ask them one by one, the page shows the rest of it under any stop (`question-queue.tsx`), and an answer given there is recorded as it would be at a stop of its own. A model only says which items share an answer; what an answer closes is decided by the user's own words (`lib/agent/settle.ts`).
**One Go per project, one loop per run** (18 Nov, L-252): the project page draws the workspace only for the route's own project with its pinned workflow (`templateFitsProject`). A loop whose page has gone never starts or continues, one page's loop drives a run per tab (`claimDrive`), the loop reads its run before every move, and a refused write on an ended run stands it down (`standDown`): nothing is retried.
**A question names its findings; the answer decides them there** (18 Nov, L-254): `request_user_decision` puts the open findings its question names by id on `needs.rows`, and the answer (a chosen one, or "Do whatever is best") decides them on their own stage as the user's (`decide_named_findings`, `status_source: user`), so they are carried like any the user accepted. A sign-off that accepts only what a stage adds ("I accept any new commitments it proposes", `<stage>.decision`, `conditionalSignOff`) may be recorded as not applying to one version, with a quote (`criterion_not_applicable`). It is the only approval a check can settle.
**A note to the user is never part of the work** (20 Nov, L-265): `apply-recommendations` carries the note rules and returns `note_to_user`, `split_user_note`/`splitUserNote` also take a note off the opening, and under Handle one remove-only pass past the edit limit (`removal_beyond_limit`, held to `onlyRemoves`) takes one out without asking.
The buttons Go may name to the user come from `lib/workflow/stage-controls.ts` (`stageControls`), which the page draws its own labels from — add a stage button's label there, not as a literal in a component.
Which stages read the manuscript is decided once, in `lib/workflow/context.ts::manuscriptSourceFor`; the stage digest and Go's planner state both use it, so a review stage is never shown an empty project while the chapters sit two stages back.
**A change costs only what it touches** (17 Nov, L-246–L-248): a reopened stage is checked against what changed in the stages before it (`keptAfterCheck`, `assess-change` with `field: earlier_stage`) and closed as it is when nothing relied on it, never one a brief or fact change named since its version (`reopenedByBriefChange`, L-360); a manuscript repair rewrites only the sections its reason concerns (`agent/sections-to-repair`), waits for a pass already running rather than queuing another, and a section a rewrite does not concern answers `SECTION UNCHANGED`. The accepted findings of the review after a lone manuscript, and the work Go went back to it for, are carried into the manuscript itself (`lib/agent/manuscript-fixes.ts`); a stage that would only copy it is refused.
A project made from the start screen opens with Go running under Autonomous (`?go=start`), unless the person turned `user_preferences.go_autostart` off; not the one-stage quick route or an example (L-250). A new project starts on "Handle them for me" (`projects.routine_decisions` defaults to `handle`, 20 Nov, L-264); E2E's `createProject` keeps specs on "Ask me" unless one asks for the default.
**What is delivered is `deliverableDocument(template, bundles)`** (`lib/workflow/deliverable.ts`): whatever judges, repairs or names the delivered work reads that, by content. `deliverableStage` only answers which stage writes the chapters (L-161). **The document exports and the reader print `toManuscriptMarkdown`**: when the brief names several stages as its records (`recordStages`, `lib/workflow/record-set.ts`) that is all of them, and every record, in every export, carries its saved approval as one line from code (`recordStatus`, `lib/workflow/record-status.ts`; L-355). Add a status to that function, never a second line in an export. A record that states a decision the record does not hold carries a flag from `recordFlags` (L-361).
The objective check is told how the section an approval names compares with that version, in code (`approvedComparisons`, `compared` on `assess-objective`; identical settles a keep-it-as-approved requirement, a difference is only reported, L-329).
A stage holding text saved before it was entered and before the brief or facts last changed, older than a stage before it, is written again from that work rather than repaired (`draftPredatesInputs` in `lib/agent/policy.ts`, L-328; a carried quick answer with no change since stays the draft, L-123).
A project may gain stages while it runs: `stage_added` events, put into the pinned template by `lib/workflow/added-stages.ts::effectiveTemplate` at the top of the workspace. Read `template` there, never the pinned prop, or an added stage is invisible (L-115).
Code runs only through `/api/sandbox/run` (Vercel Sandbox; `SANDBOX_MODE=mock` in E2E). A project's data files (`project_files`, uploaded by the browser under RLS) are copied into `/data` for each run; prompts see only each file's columns and first rows, joined onto the project as `project.data_files`.

## Requirements

`docs/requirements/phase2-functional-requirements.md` holds FR-01 to FR-23 verbatim
from Exhibit A of the Phase 2 amendment, **plus sections 8 to 12** — including
**section 12, the Definition of Done**, which is the bar this work is accepted
against. **It is the authority.** Code comments cite FR numbers freely; those
citations are shorthand, not the requirement.
`docs/requirements/phase2-roadmap-exhibit-b.md` holds Exhibit B, which is attached for
reference only and is explicitly *not* a scope commitment.

Read the FR before building against it. An implementation pass had to stop dead on
2026-09-08 because FR-11 to FR-15 appeared nowhere in the repository — the only trace
was two paraphrase fragments in a migration comment, and the contract was a .docx in
someone's Downloads folder. Sections 8 to 12 were extracted on 2026-09-09 for the same
reason.

Section 12 also names a **known-limitations register** as a deliverable in its own
right: `docs/known-limitations.md`. Keep it current — an entry added when a trade-off
is made costs nothing; one reconstructed months later costs an argument.

## Evaluation System

A separate LLM call scores three dimensions plus two optional fields (`EvaluationResult` in `schemas.py`):
- **Alignment** — matches the objective? (High/Medium/Low)
- **Clarity** — well-structured? (High/Medium/Low)
- **Drift** — wandered off-topic? (**inverted polarity**: Low is good)
- **Completeness** — structural completeness; also force-set to `incomplete` when the model hit its token limit
- **Interpretation** — plain-language "why this works" bullets

`EvaluationResult.needs_realignment` is the single authority: `alignment == "Low" or drift == "High"`. Use the property; don't re-derive the condition.

## Supabase Schema

**Phase 2 (current):** `projects`, `artifacts`, `artifact_versions`, `evaluations`, `workflow_templates`, `workflow_events`, `project_stage_events`, `recommendations`, `decisions`, `project_tasks`, `jobs`, `model_usage`, `error_events`, `project_files`, `project_facts`, `project_sources` (saved web sources, append-only like facts; cited as [S1]… through `PMInput.sources`), `project_folders` (a user's folders, five deep, each optionally a workspace, client, search or folder; `projects.folder_id`; a folder move does not bump `revision`), `folder_facts` and `folder_documents` (a folder's rules and documents, append-only, handed down to everything below it; L-279), `project_references` (other projects a project draws on; read in the browser, sent as `PMInput.references`, cited as [R1]…; "Update from the original" records a `brief_changed` with `origin: 'reference'` that reopens what used the old copy, and the readiness panel's Ready also reads the latest check of the current version, `readinessBlocking`, L-326).

**A review row the user's own answer settles keeps its status and gains `settled_by`** (12 Nov, `lib/workflow/settled-rows.ts`): a settled row, like a superseded one, is not carried forward as unmet. Only the user's words settle one (the note on the row, a fact they stated, or their press on Go's stop), a version that only settles rows reopens nothing (`onlySettles`), and "Keep it open instead" stops it being read again. Add a reader of deferred rows through `carriedRows` in `stage-artifact.ts`, never by status alone.

**A check's task follows its sentence** (28 Nov, L-315): an objective check's tasks are sentences of the deliverable; once its stage's newer version no longer says one, it is closed with why (`tasksMovedPast` in `lib/workflow/task-reconcile.ts`, run by `use-task-reconcile.ts` on every new version and by Go before a check), and a reopened stage's tasks are on hold. Every view of what is left to do reads `currentTasks`; never filter `project_tasks` by status alone. A changed fact also reopens what cites its source id (`sourceIds`, L-316). An id (CAL-01, S4) is a value of its own, never its digits, and a replacement "for X only" is checked only where the text is about X (`scope`, L-318). One action is one task, whatever its wording (`sameAction`, `hasSameTask`, L-331).

A fact recorded from a side-chat reply is offered, not applied: nothing reopens until the user presses Update, unless it replaces an earlier fact (`brief-change.onlyFromTheChat`, L-168). Facts Go recorded and the user's, seen together, are two changes, Go's first (`withGoFacts`, L-359). A later fact that reports a task done outranks the brief's "leave it open" (`FACTS_HEADER`), and Go's recheck names a table row still open against it (`doneStillOpen`, L-358). `project_facts` is the accepted facts and requirements, **append-only** like `artifact_versions` (a change is a new row that supersedes the old; the trigger allows only retiring). Every request carries the current rows as `PMInput.facts`, and `project_context.context_block` puts them in every prompt — add facts to a prompt through that block, never by hand. What is still open anywhere is `outstandingWork()` in `engine.ts`; a readiness message that does not read it will contradict the others.

`model_usage` and `error_events` (FR-18/FR-19) are **insert-and-select only** —
no update or delete policy, because a user who could edit their own usage rows
could edit their own bill. Neither grants cross-user reads: the admin surface
does not widen RLS, it goes through `/api/admin/overview`, a route handler that
checks `ADMIN_USER_IDS` *before* constructing the service-role client. Do not
add an "admins can read everything" policy — that would put a second, weaker
copy of the decision in the place where getting it wrong is a breach rather than
an empty page. `model_usage.cost_usd` is **nullable and null means "price
unknown", never "free"**; every surface must render that as unavailable rather
than `$0.00`. `usage_tracking` is superseded by `model_usage`, not extended.

Four rules the schema enforces, so they cannot be undone by a later code change:
- **`project_stage_events.actor` is `user | system` — there is no `'model'`.** A model reaches stage state only via `proposal_id` pointing at an accepted recommendation. Auditable from the DDL alone, which matters because this is contract evidence.
- **Children carry a composite FK on `(project_id, user_id)`**, so an artifact cannot be parented into another user's project even from a service-role client.
- **`artifact_versions` is append-only**, with a trigger permitting only `user_rating` and the display `colour` (the user's choice of a version's colour, 20261119) to change. Restore appends a new version rather than mutating; that is why version history and prompt assembly can trust it.
- **`revision` is bumped by trigger, never by the client.** A client that could set it would echo its stale value back and defeat the concurrency guard.

**Legacy (still live):** `sessions` (a whole `Session` in a `data` JSONB blob; the per-row columns are only for listing), `templates`, `usage_tracking` (emits `iteration`/`realignment`/`session_finalize` only), `custom_modes`, `conversation_messages`, `user_presets`.

Migrations are the source of truth: always checked in, always idempotent, `drop policy if exists` before `create policy` (Postgres has no `create policy if not exists`). **A migration must apply against an empty database** — validate with `supabase db diff --linked --schema public` before pushing. Two migrations here have already broken that rule and had to be fixed.

## Environment Variables

Frontend `.env.local`: `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `NEXT_PUBLIC_API_URL` (defaults to `http://localhost:8000`).
Backend `.env`: `OPENROUTER_API_KEY`, optionally `OPENROUTER_API_KEY_2` (a call moves to it when OpenRouter refuses the first for credit; L-231), `ALLOWED_ORIGINS` (comma-separated; no hardcoded default — CORS fails closed if unset).

**FR-18/FR-19 operations vars.** Frontend: `ADMIN_USER_IDS` — comma-separated
Supabase user ids allowed to read `/api/admin/overview`. Deliberately *not*
`NEXT_PUBLIC_`, and **unset denies everyone**; a missing var must never mean "no
restriction". Backend: `RATE_LIMIT_PER_MINUTE` (60), `RATE_LIMIT_PER_HOUR`
(600), `RATE_LIMIT_ENABLED` (kill switch), `LOG_FORMAT=json` (auto on Vercel),
`LOG_LEVEL`, `REQUEST_BUDGET_SECONDS` (760: every request's model calls stop before the backend's 800 s function limit and it answers "ran out of time", L-276). All read per call, so they are tunable without a redeploy.

## Branches

- `main` — production (Next.js + FastAPI); Vercel deploys from here
- `master` — legacy Streamlit app, rollback only. Never deploy from it.

## Conventions

- **Never mention client/stakeholder names** in commits, code, or public-facing content
- Material Symbols Outlined icons (not Lucide, not emojis); Inter font. The one exception is a connected account's own logo (`components/personalize/toolkit-logo.tsx`), loaded from Composio with a Material icon as its fallback
- Design system "Foundry Slate" / "Architectural Monolith": tonal surface separation, **no 1px borders for sections**, 2.75rem display headings, 720px content well, ambient shadows. Spec in `design-system/` (not committed).
- CSS custom properties (`var(--pm-primary)`, `var(--surface-container-low)`), Tailwind v4 (`@plugin`, not `@import`, for plugins)
- All components carry `'use client'`
- Larger features get a design spec + plan pair in `docs/superpowers/specs/` and `docs/superpowers/plans/` — read the relevant one before extending long-form, conversation, continuity, custom modes, or smart setup
