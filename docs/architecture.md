# Architecture

Audience: someone taking over operation of PromptMaster, who has not worked on it.

For a working-in-the-repo orientation (conventions, where prompt strings go, which
module cites which book chapter) see [`../CLAUDE.md`](../CLAUDE.md). This document
does not repeat it.

---

## The shape of the system

Three deployed things and one browser:

```
  Browser ──────────────────────────────────► Supabase
     │        all persistence, direct,          (Postgres + Auth + RLS)
     │        under row-level security               ▲
     │                                               │ service-role key
     ├──────► Next.js (Vercel project 1)             │
     │          • the entire UI                      │
     │          • /api/jobs/drain — the only         │
     │            server route; the job worker ──────┘
     │                    │
     │                    │ WORKER_SHARED_SECRET
     │                    ▼
     └──────► FastAPI (Vercel project 2)  ──────────► OpenRouter
                • stateless LLM proxy                  (the models)
                • owns no user data
```

The two Vercel projects deploy **independently** from the same repository (`frontend/`
and `backend/`). They do not share a build, a release, or a version number. A change
that alters the contract between them has to be shipped in a compatible order — the
backend first, since the frontend is the caller.

## The load-bearing invariant

**The backend is a stateless but authenticated LLM proxy that owns no user data.**

`backend/` has no Supabase data client, no persistence, no session store, and no
cache of user state. Every request carries the state it needs — inputs, iteration
history, chat history, the stage's artifact. All persistence happens in the frontend
via the Supabase JS SDK, under row-level security, as the signed-in user.

Two consequences worth internalising before changing anything:

- **User isolation is enforced by Postgres, not by application code.** RLS policies
  and the composite ownership foreign keys (see [`data-model.md`](data-model.md)) are
  what stop one user reading another's project. There is no ownership check in the
  backend to audit, because the backend never reads user rows.
- **The backend can be redeployed, restarted, or scaled to zero without data loss.**
  It holds nothing. The only in-process state is one shared `OpenRouterClient` created
  per app lifespan (`backend/deps.py`), injected via `get_client()`.

Do not add a Supabase data client or a session store to the backend. Doing so moves
user isolation out of the database and into code, and quietly makes the above false.

**Connected accounts (7 Nov) keep this true.** Composio holds each person's Google and
Microsoft connection, keyed by their Supabase user id; the backend calls Composio on
their behalf (`promptmaster/composio_client.py`), as it calls OpenRouter, and stores
nothing it reads. Because the backend now acts for a user against a service that holds
their data, `routers/connections.py` *does* check ownership: every connection id is
confirmed to be the caller's before it is used. Since 8 Nov a search covers the whole of
every connected account (`promptmaster/account_search.py`, L-203): the chat and a draft the
person asked for run it through `with_accounts` while the project's `account_search` switch
is on, written from the person's own words only, and at most 8 items are opened. Go does not.
Since 13 Nov Composio also holds a person's Salesforce and HubSpot connection (L-241). A CRM
record is one more kind of item (`crm_record`): contacts, companies and deals are searched and
read through the same two steps, as a fixed list of fields, and nothing is ever written to a CRM.
The browser shows each account's logo from Composio's logo service
(`logos.composio.dev`, no referrer sent; `ToolkitLogo`), so Composio sees the viewer's
IP address when those pages load. A Material icon stands in if the service is
unreachable.

### The one exception, and why it is not one

The job worker (`frontend/src/app/api/jobs/drain/route.ts`) *does* hold
`SUPABASE_SERVICE_ROLE_KEY` and *does* write user rows. It is a Next.js route handler,
not the FastAPI backend, and it never bypasses ownership: every write it makes goes
through a `SECURITY DEFINER` function that re-checks ownership itself, and the jobs it
processes were enqueued by `enqueue_job`, which verifies `projects.user_id = auth.uid()`
before inserting. See [`jobs.md`](jobs.md).

The worker calls FastAPI for generation, authenticating with `WORKER_SHARED_SECRET`
and passing the owning user in an `X-PromptMaster-User` header — so even a worker-driven
generation is attributed to a user on the backend side.

## Authentication

Supabase Auth issues the JWT. Three consumers verify it, in three different ways, and
it is worth knowing which is which when a 401 shows up.

| Consumer | What it checks | Where |
|---|---|---|
| Next.js route protection | `supabase.auth.getUser()` in the proxy; redirects `/projects/*` to `/auth/login` when signed out, and `/auth/*` to `/projects` when signed in | `frontend/src/proxy.ts` |
| Supabase (data) | The JWT itself, via RLS policies keyed on `auth.uid()` | migrations |
| FastAPI | Signature verification of the bearer token | `backend/auth.py` |

This is **Next.js 16**: route protection lives in `src/proxy.ts`, not `middleware.ts`.
Its `config.matcher` is `['/projects/:path*', '/auth/:path*']` — nothing else is gated
there, and the proxy is a redirect layer, not a security boundary. The security
boundary is RLS.

`backend/auth.py` handles both Supabase signing schemes: an HS256 token is verified
against `SUPABASE_JWT_SECRET`; an asymmetric token (ES256/RS256, which newer Supabase
projects issue) is verified against the project's rotating JWKS at
`${SUPABASE_URL}/auth/v1/.well-known/jwks.json`. Both env vars are therefore worth
setting even though only one path will normally be taken — see
[`deployment.md`](deployment.md).

`AUTH_ENFORCED` exists as a rollout lever: setting it to `false` lets an unauthenticated
request through, logging `UNAUTHENTICATED_REQUEST`. It defaults to **true**. It should be
`true` in production and there is no reason to change that outside a deploy-ordering
emergency.

## The API boundary

Auth is applied at **router-include time**, not per endpoint:

```python
_protected = [Depends(require_user)]
app.include_router(engine_router, dependencies=_protected)
```

`backend/main.py` does this for every router, so a newly added route cannot ship
unprotected by omission. `backend/tests/test_auth.py` asserts the property holds.
Public surface is exactly two routes: `GET /api/health` and `GET /api/modes` (static
mode data the marketing page reads). `GET /api/models` is inside the otherwise-public
meta router but carries its own `Depends(require_user)`, because it proxies OpenRouter
and is therefore billable.

The full endpoint inventory is in [`api.md`](api.md).

## Frontend structure

- `src/app/` — App Router. `projects/`, `projects/[id]`, `projects/new`, `auth/*`,
  plus `api/jobs/drain` (the only server route), and `session/` which is a bare
  redirect to `/projects`.
- `src/lib/workflow/` — the workflow engine. `engine.ts` is **pure functions**:
  evaluate a stage's exit criteria, project state from the event log, list available
  transitions. `templates/*.v1.ts` are the authoring source for the system workflows
  (`book`, `research`, `single_output`, `exploration`, `assessment`, `quick`).
- **The start (27 Oct; 4 Nov).** `projects/new` offers two ways in under "Start either way…".
  **Build a plan with me** (stronger look) is the conversation with an outline beside it. **Get a
  first draft** is a project pinned to `quick` (one prose stage, drafted as it opens), made without
  a setup screen. "I know what I want to do" and Choose yourself are under **"More ways to
  start"**, and it stays open once a user opens it (`pm.start.full.v1`,
  the key the earlier "Start with the full workflow instead" toggle used). **Ask me
  questions** (Sean, 31 Oct) is a button in the start conversation, not on the first screen:
  `FrontDoor` asks `guide-next-question` with the conversation so far as material, shows the
  question inline (`guide-question-card.tsx`), and sends each answer through `front-door` as the
  user's turn, so the outline takes it in. Simple stops at 3. On a quick project,
  `components/workflow/take-full-process.tsx` re-pins the same project to a designed or standard
  workflow: the answer becomes v1 of its deliverable stage (`lib/workflow/quick.ts::carryTarget`),
  the chat is copied to the first stage, and a `workflow_switched` event marks the cut —
  `engine.ts::liveEvents` (applied in `projectState` and in `listWorkflowEvents`) projects only
  what follows it. L-123.
- `src/components/workflow/` — the workspace, stage rail, header, exit-criteria
  checklist, transition bar, and `renderers/`.
- `src/lib/supabase/` — one module per table. This is the whole persistence layer.
- `src/lib/api/client.ts` — the `api` object. Every backend call goes through
  `apiFetch`, which attaches `Authorization: Bearer <token>` from the *cached* session
  (`getSession()`, not `getUser()` — the latter would be a network round-trip on every
  one of ~20 methods), retries once on a 401 after refreshing, and unwraps FastAPI's
  `detail` into a typed `ApiError` carrying status, error code, retryability and a
  separate `technical` string. **The frontend never talks to an LLM directly.**
- `src/stores/project-store.ts` — the project cache and the save pipeline. See
  [`saving-and-concurrency.md`](saving-and-concurrency.md).

### Two ideas that carry most of the design

**Stage state is projected from an event log, in exactly one place.** `projectState`
in `src/lib/workflow/engine.ts` folds `workflow_events` into the current stage,
completed stages, skipped stages and their reasons. `projects.stage` is a
*denormalised cursor* for the project list view, not the truth. If the two ever
disagree, the events win.

**Exit criteria are declarative predicates evaluated by pure functions — never an LLM
call.** A gate that fails because a model timed out is a gate users learn to resent.
An unknown rule type degrades to a manual checklist item rather than throwing, so a
template authored against a newer engine still renders on an older one.

**One project snapshot, one place to refresh.** The project store
(`src/stores/project-store.ts`) loads the project, every stage's artifact and versions,
the `workflow_events` log, and the recommendations and tasks together, and every write
goes back through it: `appendEvent` inserts and then *re-reads* the log, so the record
the workspace, the rail, Go mode and the recommendations panel project from is always
what the database holds — including rows the server wrote in the meantime. Until
2026-09-28 the workspace kept its own copy of the events with seven ad-hoc reloads and
the recommendations hook loaded once per project, and the surfaces could disagree
about what had happened. The exit-criteria context is likewise built once for every
stage (`src/lib/workflow/context.ts`), keyed by stage id, so the stage Go evaluates and
the stage the user is viewing read the same facts.

### Renderers

`stage.renderer` is dispatched by `components/workflow/renderers/stage-renderer.tsx`.
Five renderers — `prose`, `list`, `review`, `long_form`, `assess` — cover every stage
of the system workflows and of designed ones, plus the outline stage, which
is served by `OutlineStagePanel` mounted directly by the workspace rather than through
the renderer switch. (`CLAUDE.md` said "five renderers cover 26 stages across both
workflows"; that was true when written, before `single_output` and the later template
versions. Corrected there in the same change that added these documents.)

**Assess (2026-10-25).** An `assess` stage is filled by what the user pastes, a batch at a
time, rather than drafted: `POST /api/assess-batch` finds each item in the paste and judges
it against the earlier stages (the digest) on the scale the stage offers, and the browser
appends the rows to the stage's table as one version (`assess_batch`). The version content
is the ordinary `stage_items` document plus `scale`, so counts, digests and the chat read
it like any table. The scale is fixed once the table has rows; a verdict the user changes
keeps the model's on `model_verdict`. `stageDrafts` is false for it, so neither the Draft
button nor Go drafts it, and Go cannot paste for the user.

**Assess runs and batches (2026-11-26, L-284/L-285).** A paste is judged twelve items a call
(`assessPaste`, `lib/workflow/assess-run.ts`), each call's rows saved as they land and what is
left kept with the table as `pending`. One paste is one batch number however many calls it
takes, and its leftovers carry it (`pending.batch`). One judge at a time: the page's run and
Go's `assess_batch` share a per-tab lock (`lib/workflow/assess-lock.ts`), which also holds the
run's progress and the page's Stop, so the screen says what is being judged while it is. A reply
that comes back cut off or unreadable keeps the rest as pending rather than dropping it. The
table shows all batches, the latest, or one, sorted best first or newest first within it.

**How a stage thinks (2026-11-26, L-286).** Each request about a stage is sent the mode that stage
is worked in (`thinkingFor` / `modeForStage`, `lib/workflow/stage-mode.ts`; `inputsForStage` in
`stage-requests.ts`). `projects.stage_modes = 'stage'` (the default, "Let PromptMaster choose for
each step") uses the stage's `recommended_modes[0]`, which the workflow designer now gives every
designed stage; `'project'` uses `projects.mode` on every step. No other mode value reaches the
backend.

**Who has which version, and what changed since (2026-11-26, L-289/L-290).** A `version_shared`
event is the user's record that a stage's version went to someone (`lib/workflow/shared-versions.ts`);
`projectState` never reads it. On reopening, `changesSince` (`lib/workflow/since-summary.ts`) reads
the log from a per-browser marker and lists each change, what was redone or kept, and what was sent.
A stage that still states a value a fact replaced is always rewritten, never closed by the
earlier-stage check (L-292).

**Share or hand off one version (2026-12-08, L-484).** `components/workflow/share-dialog.tsx` sends one
saved version for a purpose. The browser reads, in code, the approvals standing on that exact version
(`approvalsOn`, including a later approval that `covers` it, L-480), what is still open, and the
changes since the version the reader has (`changesBetween`: each version's note, then the lines that
differ). `POST /api/share/draft` turns them into a message and adds no link it was not given. The only
link is a `review_requests` row with `kind = 'share'`, which always opens that version; `open_to =
'invited'` opens it only to the named address, signed in, and `review_open` returns nothing of the
project to anyone else (migrations `20261231000100`, `20261231000200`). Copy and Open in email are
recorded as `drafted`; Send from Gmail goes through `POST /api/share/send` on the person's own press and
is recorded as `sent`. Go has no path to either route. "Who has this?" lists every standing record.

**A chapter takes the mode as a voice, not as a scaffold (2026-10-03).** Every stage
prompt goes through `_shared_system` (`backend/promptmaster/conversation.py`): the
PromptMaster context, then the mode's lock, tone and `[INTERNAL SCAFFOLDING]`. Architect
is the default mode, and its lock says "You do not write final prose — you build
scaffolding"; through `_shared_system` that reached every chapter prompt beside "Do NOT
outline", and the chapters came out as outlines (the client, 2 Oct). Section prose
(`build_section_prompt`, `build_section_revision_prompt`) now goes through
`_prose_system`: the context, the mode's name and tone (and a custom persona's preamble),
and a sentence saying the mode's structural habits do not apply. The long-form stage's
own `entry_prompt_hint` travels in each section job's payload as `stage_hint` and reaches
the chapter prompt; it never did before. Prose stages keep the full mode lock, with one
added sentence that the stage's instruction decides the form. The setup suggester is told
a book's output format is manuscript prose, and a Book created with no format gets one
(`BOOK_OUTPUT_FORMAT`).

**No renderer branches on which workflow it is**, and a test in
`renderers.test.tsx` asserts that. Book's fact-check table and Research's
reproduction table are the same `review` renderer with different columns. This is the
property that makes a fourth workflow cheap.

## Phase C surface (2026-09-29)

Four things a reader of the workspace should know. The exit-criteria checklist has two
groups, *PromptMaster checked* and *You decide*; a criterion authored as a check that the
engine cannot compute on that stage carries `degraded: true` and lands in the second group
with a note. A done stage can be **reopened** (`stage_reopened`, user only, cursor unmoved)
and closed again with the ordinary `stage_marked_complete`; when the second completion cites
different evidence than the first, `projectState` marks the done stages after it `stale`,
from the events alone. The same holds for a stage that was **left open**: `stage_advanced`
records the version it was left with (`payload.left_version_id`, since 2026-10-01), and
closing it later on a different version marks the done stages after it `stale`; closing it
by ticking a box on the same version flags nothing. The rail draws an open stage that is
not the current one with its own glyph and a "left open" or "reopened" tag, and the stage
header names it. What the finished thing and its parts are called comes from the template
(`nouns`, or `deliverableNouns` in `lib/workflow/labels.ts` for versions published before
it existed). A finished project leads with `components/workflow/project-finished.tsx`
(read, copy, Markdown, Word via `lib/export/docx-export.ts`, PDF via the print route).
Version pills show the current version, the ones `isSaved` (`lib/workflow/labels.ts`) says
the user chose to keep, and the rest behind "Full history". The claim table's statuses are
provenance first (`candidate_source`, `no_source`, both undecided) and decisions second.

**Side-chat actions (2026-10-01).** An Ask reply is offered as at most four actions from
`POST /api/suggest-actions`, not one Apply per bullet. Since 2026-10-02
Challenge / Reframe / Self-audit end the same way: their text goes through the same call
(`critique-follow-up.tsx`), and the per-point list from `critique-points.ts` sits behind a
closed "Review the points one by one" disclosure. The stage check's own findings are
unchanged (capped at 3 / 7 / 10 by intensity). On a prose stage an action is a revision instruction and goes through the
ordinary apply-findings preview. On a table stage it is row changes: `previewRowAction`
(`lib/workflow/row-actions.ts`, pure) works out the rows as they would be and a plain list
of what changes, the user reviews it in the chat panel, and saving appends a version with
`source_operation: 'chat_rows'`. Both the server and the client drop rows, statuses and
fields the table does not have. Actions are requested only for replies given while the
panel is open; an older reply gets a "Suggest actions" button.

**What the side chat is told (2026-10-03).** Every Ask, and "Save this discussion as a new
version", carries a `context` (`buildChatContext`, `lib/workflow/chat-context.ts`):
- the stage and its instruction
- the workflow's stages, in order
- the earlier stages' digest summaries
- the outline as "1. Title — abstract" lines
- the chapters (`formatManuscript`, bounded at 60k for chat)
- the page's buttons, from the same `stageControls` list Go is given

The backend renders this as the "WHERE THE USER IS" block (`promptmaster/page_context.py`),
with a rule never to ask the user to paste what the project holds. An outline stage is
read as titles and abstracts, and a chapter stage as its chapters. On both, the chat can
discuss but not splice: Change it and Save-as-version are off there, because the text it
sees is a rendering, not the stored version. Save-as-new-version now revises the current
text instead of rewriting from the thread alone.

**Button names in free text (2026-10-03).** `scrub_button_mentions` (`promptmaster/page_context.py`)
checks every "press / click / tap X" in Go's rationale, expected outcome and question, and in a
chat reply when the page's buttons were sent, against the page's buttons (plus Go's own
Resume / Stop / Go). It handles near misses differently from names that don't exist:
- A near miss ("Generate Outline" for "Generate the outline") is corrected to the page's words.
- Any other name is rewritten as plain words, followed by "(there is no button for this on this page)".

**Precedence (2026-10-03).** `promptmaster/precedence.py` defines one order for contradictions:
1. the objective
2. the user's decisions
3. the user's latest instruction
4. the stage's instruction
5. constraints and format
6. the mode
7. anything a model wrote earlier

The self-model states this order, so it reaches every prompt. A reply says which side it followed; the work itself just follows it. The self-model also says that a "write a book" objective is what the outline serves, not an order to write chapters on that stage.

The PM-24 conflict prompt still asks the user. It preselects the side the order favours (`recommendedControl`, `lib/workflow/precedence.ts`), and `precedence-drift.test.ts` keeps the two copies of the order equal.

**Workflows a user designs, and Exploration (2026-10-03).**

User-designed workflows: `POST /api/generate-workflow` plus `lib/workflow/custom.ts` build a
template, and `lib/workflow/validate.ts` checks it (every system template passes the same check).
The template is saved to `workflow_templates` as the user's own (`custom_` key, `wft_insert_own`).

Exploration loops: `transitions.loop_to` names where the next round starts. The stage bar
offers "Start the next round from X", and Go proposes it with `propose_next_round`; the user
always starts it. In a looping workflow:
- the digest carries the last round's stale stages, labelled "(last round)";
- Go treats a stage's draft as current only if it was written since the stage was last
  entered (`stageHasCurrentDraft`).
- under Autonomous + `handle`, Go starts at most `MAX_AUTO_ROUNDS` (2) rounds since the
  last outside input (a data file, a fact from the brief, chat, a file or the user's edit,
  or a round the user started). After that it moves on to the stage after the round
  (`lib/agent/round-close.ts`) instead of starting another one. It marks the round complete
  when its requirements are met, and otherwise moves past it and leaves it open
  (2026-10-20, after nine rounds of HARBOR with nothing new between them).

`template.inquiry` gives a workflow Go's reasoning moves. An Autonomous authorization may allow
up to 20 further windows.

Web access (2026-10-20): each project has a `web_access` switch (`on` by default since
2026-10-22, `off` before that; the user's alone, each change a `web_access_changed` event). While it is on:
- "Search the web" in the Web sources panel, and Go's `search_web` move, call
  `POST /api/agent/web-search`. That is one model call with OpenRouter's web plugin, engine Exa.
- The search's own results (`url_citation` annotations) are saved by the browser to
  `project_sources`. The table is append-only, retire-only, and its insert policy requires the
  switch on. A link the model wrote that the search did not return is unlinked in code.
- Every request carries the current sources as `PMInput.sources`. `project_context.context_block`
  numbers them [S1]… with the rule to cite only those. The numbering follows `project_sources.seq`,
  an identity column, so it is the order the sources were saved in. It is not `created_at`,
  because one search saves all its sources in one insert and they share a timestamp (2026-10-22). `generate-stage-artifact` removes any [Sn]
  beyond the list.
- Cost is metered from OpenRouter's own `usage.cost`, which includes the search fee.
- Every writer may search too (2026-10-22), not only the panel, Go's `search_web` and the side chat.
  Its request sends `web_access`, and `web_search.with_web` makes one small decision call ("does
  this work need outside facts?") and searches if so. The new sources are appended to
  `inputs.sources`, so the prompt numbers and cites them through `context_block` unchanged.
  The response returns `web_query` / `web_sources` / `web_note` (`schemas.WebUse`). The browser
  saves them with `keepFound` (`lib/workflow/web-found.ts`) before the version that cites them,
  and adds them to the store; `WebFoundNotice` shows the search on the stage, and the version's
  change summary records it. What is excluded is in L-100.
- A project holding items other people wrote (`PMInput.third_party`, from a connected account)
  searches too, since 2026-11-07, but the query is written from the user's own words only. Every
  call that writes a query or runs a search gets `web_search.own_words(inputs)`, without the items:
  - `with_web` drops the draft, and a caller whose task a model wrote (audit findings, Go's
    params, a stage instruction) gives `task_if_held` in its place.
  - The side chat decides on the user's own turns only.
  - `agent/web-search` writes Go's query itself (`asked_by: "go"`, with the `stage` label), since
    the planner saw the items' titles and the draft. A query typed in the Web sources panel
    (`asked_by: "user"`) goes as typed.
  - The writer still reads the items, fenced (L-200).

## Go mode (Phase B: PM-12, PM-15, PM-17 … PM-20)

**8 Nov additions, in the loop's order.** A question the planner wants to ask is screened first
(`lib/agent/question-screen.ts`, L-210). Real-world actions a finished document names are saved as
tasks rather than waited on (L-211). A reopened chapter plan is repaired with its ids kept, and the
approval carries (L-212). After a repair writes, `chaptersNotLanded` checks that it landed, and the
step fails if it didn't (L-213). A repair records `changes.stage_closed`, and only a closed stage
is called repaired (`account.ts`). `lib/workflow/readiness.ts` holds the one overall status and the
deliverable's Written, Checked, Approved and Ready rows, read from `outstandingWork`.

**30 Nov – 1 Dec additions (Sean's 28–29 Nov emails, L-362–L-393).**
- **Approvals.** An approval counts only on the version it was given on (`effectiveManualChecks`). Go never marks a stage complete over an unapproved head, except "finished, approval pending" (`awaiting_approval`). It records no version for a decision.
- **Each Go step has a deadline**: 12 minutes, or 25 for a rewrite in parts. It has its own AbortController. A timeout ends the run, and every save checks the signal first (L-376).
- **Loop guard.** A second return to the same stage for the same findings, with nothing new since, stops the run and names the conflict (L-375).
- **A check's refused routine approval goes back** to the records it checks, under Autonomous with routine decisions handed to Go. It never goes back to a stage whose head the user approved (`returnTargets`, L-388).
- **A stage the user asked for by name** is Go's next move once reopened work is repaired, placed where asked (L-393).
- **Long texts.** Over about 12,000 characters, a targeted change is a find-and-replace patch (`/api/patch-edit`). Any model rewrite passes `integrityLoss` in `checkCommit` (L-371, L-372, L-390).

The next-best-action loop runs **in the browser** (`components/workflow/use-go-loop.ts`)
and persists every step as it goes. The backend stays stateless: it chooses a move and
performs model work (`/api/agent/*`, B2); the Next route `/api/sandbox/run` executes code in
a Vercel Sandbox and writes the only trusted record of it (B3); the database decides what a
run may do on its own (B1).

| Layer (PM-15) | Question | Where |
|---|---|---|
| Workflow | where are we | the stage (`projectState`) |
| Mode | how to think | `projects.mode`, the stage header picker |
| Action | what now | `lib/agent/actions.ts` ↔ `backend/promptmaster/agent_actions.py` (drift-tested) |
| Execution policy | how autonomously | Guided / Checkpoint / Autonomous (`lib/agent/policy.ts`) |

One pass of the loop: `preempt` (budget, blocked, finished, no progress, repeated failure —
no model call) → `next-action` (a move from `allowedActions` only) → **insert the step** →
pause for approval if the policy says so → `performStep` → close the step with a label
derived from what happened (`lib/agent/labels.ts`). `run_computation` is followed by an
automatic `interpret_result` step that cites the sandbox run.

**Stages added while it runs (2026-10-25).** A project's template is the pinned version plus
its `stage_added` events (`lib/workflow/added-stages.ts::effectiveTemplate`), computed once at
the top of `WorkflowWorkspace`. Every reader gets that one template, and `projectState` enters
an added stage. Go records `stage_added` with the `add_stage` move, or from the objective
check's executable `next_task`. The trigger `workflow_events_agent_authorized` admits it only
for a running, authorized autonomous run under the routine-decision policy, with a reason,
three per run. The user's own Add is an ordinary user event. See L-115 and L-116.

**One read per pass (2026-10-01).** `readStageFacts` (`lib/agent/facts.ts`) reads the
outline, the manuscript and the event log from the database, and that one read decides
the allowed moves, the requirements (`contextWithFacts` → `evaluateStage`), whether the
next move is the user's, and what the planner is shown (`buildAgentState` takes `facts`).
Before this the planner's excerpt and the requirements came from the store's bundles,
which lag the section jobs, so Go could call a written Drafting stage empty.

**The manuscript on every stage after Drafting (2026-10-03).** The chapters live on the
first long-form stage's artifact, and the stages after it that are not themselves
long-form — Continuity, Critique, Fact-check, Final review — exist to read them. One pure
function says which stages those are (`manuscriptSourceFor`, `lib/workflow/context.ts`),
and both readers use it: the stage digest that generates a review (`buildStageDigest`,
bounded at 120k characters) and Go's planner state (`buildAgentState`, via the fresh
`facts.reads_manuscript`), which carries the counts, the word count and a 6,000-character
opening as `manuscript` with `own: false`. The backend prints it under "THE MANUSCRIPT
THIS STAGE REVIEWS" and tells the planner that an empty review table means "not drafted
yet — draft_stage drafts it from this text", never "missing data". Before this the planner
on a review stage saw an empty stage and "DATA THE PROJECT HOLDS: none", and marked
Fact-check, Critique and Continuity stuck for a draft that existed (the client's 2 Oct
screenshots). The stage's critique tools (Challenge, Reframe, Self-audit) read the same
text on a long-form stage, where there is no version to read until the stage completes.

**What the planner knows of the workflow, and when it may say "stuck" (2026-10-03).** The
state carries `workflow` — key, name, the stages in order with their renderers, and
`has_data_stages`, read off the templates (a stage whose item schema has `execution`). The
prompt prints the order as a WORKFLOW line, and the "DATA THE PROJECT HOLDS: none" line is
printed only for a workflow with such a stage; a Book is told it is a writing workflow and
never to ask for a dataset. Before this the planner asked "Write a book about lions" for
"the planned runs with their observed outcomes" (2 Oct, screenshot 8). `mark_blocked` is
offered only once the stage has been tried — not while `draft_stage` is on the menu — and
not while the stage can advance (`withoutOverride`), so Go cannot sit a "Stuck" card under
a "Nothing outstanding — move on" suggestion (screenshot 2). The user can still mark any
stage stuck by hand.

**A run going round in circles stops (2026-10-03).** Two guards, both pure and both before
any model call. `stateFingerprint` (`lib/agent/policy.ts`) reduces a fresh read to one
string — current stage, every stage's head version id, the event count, the blocking
criteria met, chapters written, rows decided, outline approved — and the loop records it
after each performed move; three in a row the same stops the run with "The last 3 moves
changed nothing on this stage … Tell me what to do differently, or do the next part
yourself and press Resume." `alternating` catches two moves taking turns on one stage for
three rounds (check, apply, check, apply, check, apply), which the same-move guard never
saw. The step timeline folds consecutive identical steps into one row with a count
(`collapseSteps`). The client's 2 Oct execution log was that loop: "Move to the next
stage", "Apply the findings", "Check this stage", repeated, then "Could not continue".

**A stop is re-checked (2026-10-01).** When a run stops for the user it records what it
needs (`agent_runs.needs`, with `onStage`). `useGoLoop` re-reads the stage whenever the
project changes and asks `needStillHolds` (`lib/agent/needs.ts`, pure); a request the user
has satisfied on the stage itself, or one raised on a stage the project has left, is
cleared and Resume is offered. A used-up window is continued by the main button when the
policy and window size are unchanged; any new run started over a stopped one keeps that
run's steps as planner history.

**A stuck stage (2026-10-02).** A `stage_blocked` event records what the stage had to
work with (`payload.inputs_at_block`: data file ids, the stage's head version, the brief —
`lib/workflow/stage-inputs.ts`). Go's card compares that with the project now. Changed:
it says what changed and leads with "Resume with what has changed". Unchanged: it says so
and leads, by kind of block, with "Add the missing data" (goes to the Data panel) or "Try
again". Then "Skip <stage> for now" where the stage allows it, and always "Continue this
stage by hand", which lifts the block and leaves Go stopped — **at most three buttons**
(2026-10-03; the client's 2 Oct screenshots showed five ways forward on one screen). The
footer names the stage bar's own transition button in its exact words, from the controls
registry. While Go's run holds the block, its card is the one surface: the stage's own
"Stuck" notice is not drawn beside it, and the "Move on — nothing outstanding" suggestion
is not derived for a stuck stage (`deriveWorkflowRecommendations`, `blocked`). A review
stage that has not been drafted is no longer "every finding triaged" (`engine.ts`). A block
recorded before this has no inputs, and the card claims neither. A retry that marks the
stage stuck again for the same kind of thing with nothing changed says so and is not
counted against the window. What "changed" does not see: an answer typed into Go's
question, or a tool that has since become available.

**The window.** `budget_steps` counts performed actions (a computation counts two;
planning, waiting and the user's answers count none). It is not a cost limit. The
selector is restored from the run on load and when a window is continued, and while a
window is live it shows that window's size; the progress count always shows the run's
own numbers.

**Overrides are the user's.** Moving past a stage with something required open needs a
reason (the transition bar's "Override and continue"; recorded on `stage_advanced.reason`
and shown on the rail). An Autonomous run is not offered `advance_stage` in that state
(`withoutOverride`, `lib/agent/policy.ts`); under Guided and Checkpoint the user's Approve
on the proposed move is the override.

**What a run remembers.** Nothing is stored as "memory". On every move the planner is
given `projectMemory()` (`lib/agent/memory.ts`, pure): the user's skips, overrides,
reopenings, priority decisions, accepted and dismissed suggestions and answers to Go's
questions, rebuilt from `workflow_events`, `recommendations` and the steps of this window
and the ones it continues (`listChainSteps`, reloaded on adopt). An Autonomous
authorization can carry `auto_continue_windows`; the loop then starts the next window
itself when one is used up, through the same `continueRun` a click uses, marking the new
run `auto_continued`; `agent_runs_guard` counts those against the authorization
(20261010000000), so the allowance is the database's to keep, not the loop's.

**The order is a default.** On a stage the template allows to be skipped, the planner may
choose `propose_skip`: a suggestion with a reason, never a skip. The run stops with a
`skip_stage` need; the card's button performs the ordinary skip transition as the user
(`stage_skipped`, `actor='user'`, Go's reason as the recorded one) and Resume does the
stage instead. It is offered once per stage per run. A skipped stage can be reopened like
a done one.

**What the planner may say.** Its `rationale`, `expected_outcome` and `decision_question`
are shown to the user, so the prompt (`promptmaster/agent.py`) names its own sections in
plain words ("MOVES AVAILABLE NOW", "WHAT THIS STAGE HOLDS NOW") and forbids "artifact",
"action set", "model call" and action keys in what it writes. A test pins this.

**Which buttons the planner may name (2026-10-02).** The planner is sent the buttons that
are on the current stage's page (`state.controls`, built by `stageControls` in
`lib/workflow/stage-controls.ts` from the same primary action, More menu, transitions,
open approvals and panel labels the page draws). It may name a button only from that
list; a `params.control` that is not in it is dropped by `parse_next_action`, and one
that is in it is pointed to in fixed words by the performer. With no list (another stage
is on show) it is told to name none. The stage bar's transitions under More are built by
`transitionEntries` in the same file, and a browser test checks every listed label is on
the page. What this does not do: read the question's free text — a button named there in
other words is not caught.

**"Succeeded" is read back.** After a step that claims a change, `readOutcomeProof`
re-reads the project and `verifyOutcome` (`lib/agent/outcome.ts`, pure) fails the step if
the saved version, the written sections, the evaluation or the stage move is not there.

Honesty is enforced twice: `deriveExecutionLabel` never takes a label from the model, and
`agent_steps_label_honest` refuses `code_executed`/`simulation_run` without a sandbox run
for the step and `result_interpreted` without one to cite. Stage moves are the user's when
they approved them; only an Autonomous run records them as `actor='system'`, citing the run,
which `workflow_events_agent_authorized` checks against its accepted authorization.

Go's tools are few and each is called by the browser loop, never by a model: the code
sandbox (`/api/sandbox/run`), the project's data files it copies into `/data`, and
OpenAlex — a lookup of works the project names (`/api/agent/literature`) and a topic
search (`/api/agent/literature-search`), both without a model call. A search step is
labelled `discussed` ("Analyzed") with `tools_used: ['search']`: it read an index, ran no
code, and read no source. A tool the run does not have is not offered as a move
(`policy.ts`, `AgentTools`), so adding one is a performer plus a registry entry.

**A repair is checked before it closes anything** (3 Dec, L-407). The repair path (`recheck`) saves the
version, checks it with the same `checkVersion` Go's `evaluate` uses, and only then re-confirms routine
approvals or closes the stage. A failed check leaves the stage reopened for the next repair. With only the
user's approval left, the stage is left open on the checked version (`stage_advanced` with
`awaiting_approval`, which clears its recheck), so the rail, counts and exports show it open until the
user's approval closes it. Findings and assessment stages are not checked there: their new rows are
decided next, by triage.

**A stage the user asks for** (L-401) is added where they said ("between X and Y" is after X), entered
only once the stages before it are done, and an approval stop ends while one is missing
(`needStillHolds`, `askedStageMissing`).

**A choice before its approval** (4–5 Dec, L-422–L-433). When a stage's only open item is the user's plain
sign-off, Go first asks `POST /api/agent/open-choice` whether the text leaves a choice open that the brief,
facts or stop conditions keep for the user, read once per version (`openChoiceOn`). If one comes back, the
stop is an `answer_question` with `openChoice`: its options are quoted from the stage, no approval tick is
offered on it (`approvalsAskedFor`), and the same stage's plain sign-off is held out of "Also waiting on
you" (`heldForOpenChoice`). The answer is a fact with `source_ref.open_choice`, never a ticked criterion. It
reopens the stage, and the sign-off is asked of the checked version that records it, saying what was chosen
(`choiceMade`). A stage whose own reserved approval is worded as the choice asks that one first (`needsUser`
ranks it before the plain sign-off), on the ordinary decision path, and the open-choice reader is not
called.

**An approval is given only on what is on screen** (6 Dec, L-437–L-440). One pure function,
`approvalBlocker` (`lib/workflow/approval-on-screen.ts`), answers for every control that can record an
approval: Go's card and its pinned dock copy, the ticks under Go's question, the queue, the checklist and an
open review form. It also answers for the write paths behind them (`handleToggleManual`, `decideApproval`, a
typed approval at Go's question). An earlier version on screen, another stage, or a stage awaiting its
recheck blocks the approval; the control opens the version or asks for the recheck, and records nothing.
Under Ask me, the repair path counts a routine approval as the user's (`goCommitsRoutine`), so a repaired stage
with only that approval left records `stage_advanced` with `awaiting_approval`, as for a reserved one.

**A stage the user asks for, by their act** (6 Dec, L-441–L-445). The browser reads the user's words
recorded after setup (`stageRequestTexts`). It falls back to `POST /api/agent/stage-request` for a wording
the code cannot read. That call keeps a reading only if its quote and title are the user's and its place
exists. With a place, the page itself writes `stage_added` (actor `user`, `asked`), so no run owns the
change. With none, `needsUser` stops on `add_stage` before any repair, and Resume keeps it there. An asked
stage is required. `exhaustedRepair` does not count tries made before an insertion ahead of the stage.

**A writer knows which stage it writes; a revision sees the writer's digest** (6 Dec, L-451/L-452).
`generationRequest` and `reviseWithFindings` set `PMInput.writing_stage`, and `_pending_line` keeps another
stage's approval out of the text. `apply_findings` and the workspace's Apply send the stage digest (no
manuscript) to `/api/apply-recommendations`, shown as "THE WORK BEFORE THIS STAGE".

**An approval stands on a checked current version** (L-426–L-428). `effectiveManualChecks` drops a routine
approval given on earlier text, and Go re-confirms it on the checked head. A restored version keeps its old
check only while nothing it read has changed (`evaluationStillHolds`). A tick on a restored head with no
check of its own runs the check first, and what the check finds holds the approval (Fix it first / Approve
anyway).


## Governance layer and autonomy (2026-10-04)

The client asked (3–4 Oct) whether the stages sit on top of an authoritative project
state that agents could execute against without owning — a "project graph" of
objective, constraints, decisions, evidence, artifacts, actions, approvals, unresolved
issues and next permissible actions. They do. This section is where each part lives, what
the database guarantees, and what is missing for the two directions discussed: outside
agents connected to PromptMaster, and agents running underneath it.

**The record.** Stage state is never stored as a status: it is projected from the
append-only `workflow_events` log in one place (`projectState`, `lib/workflow/engine.ts`).
The stage rail is a view of that projection.

| Part of the project | Where it lives |
|---|---|
| Objective, constraints, audience, format | `projects` |
| Decisions | `decisions` (append-only) |
| Proposals and approvals | `recommendations` (`pending → accepted / dismissed / superseded`, forward only) |
| Evidence | evidence-cited stage events, `sandbox_runs`, `artifacts.key_figures`, review rows |
| Artifacts and versions | `artifacts`, `artifact_versions` (append-only; restore appends) |
| Actions and results | `agent_runs`, `agent_steps` |
| Unresolved | `stage_blocked` events (with what the stage had), `project_tasks`, pending recommendations, `agent_runs.needs` |
| Next permissible actions | `availableTransitions` (engine) and Go's `allowedActions` / `shouldPause` (`lib/agent/policy.ts`) |

**What the database guarantees** (a client with the user's token cannot get round
these): `actor` is `user | system`, never a model; a stage move on a model's suggestion
needs an accepted recommendation and is then the user's; a `system` move needs a running
agent run under a recorded authorization, and each policy may record only certain moves;
skip, go back, finalize and reopen are the user's, except that a run with routine decisions
handed to it may skip an optional stage and go back (below); versions are append-only; execution
labels are re-checked against real sandbox runs; one running agent run per project.

**What only the app enforces:** exit criteria, which transitions are offered, the
override reason beyond skips, and Go's pause rules (L-31).

**Autonomy levels already exist.** Go's Guided / Checkpoint / Autonomous are the
three levels discussed — the user works stage by stage; PromptMaster progresses and stops
at important decisions; PromptMaster works underneath and stops only when it needs the
user — and the database fixes what each may record (`workflow_events_agent_authorized`,
`agent_runs_guard`).

**Agents running underneath PromptMaster** needs, beyond what exists:
1. the Go loop on a server rather than in the tab (L-B4). The pieces exist — the `jobs`
   queue with leases and a cron drain, and `agent_runs.lease_holder` / `heartbeat_at` —
   but `use-go-loop.ts` and `perform.ts` are browser code;
2. one "where the project stands" view: what was done, what changed, what is blocked,
   what is next, what needs the user (today spread across the Go panel, the stage
   checklist and the needs card), and a way to reach the user when it does. Since 22 Nov
   (L-277) the change notice gives it for the latest change: what still stands, what is
   being redone and what needs the user (`changeSummary`). A view that does not hang on a
   change, and reaching the user away from the page, are still to build.

**Outside agents connected to PromptMaster** needs:
1. an agent identity distinct from the user (an `agent_principal` on events and steps),
   so an agent's moves are not recorded as the user's own;
2. the engine's pure functions evaluated server-side before a write (L-31) — a Next.js
   route with ownership-checking `SECURITY DEFINER` writes, as `/api/jobs/drain` already
   does, keeps FastAPI stateless;
3. a small API: read the projected state and permissible actions, propose an action
   (a pending recommendation), submit a result (a version or evidence).

Neither direction changes the record or the guarantees above; both add a way in.

### Project state model (2026-10-05)

On 4 Oct the client asked for the project's state to be held as four kinds of truth,
each with its own rules for change: what the human wants, what the project knows, what
has been authorised, and what has been done. This is where each lives today, and where the
gaps are.

| Kind | Held in | Who may change it |
|---|---|---|
| **Intent**: objective, constraints, audience, format, context, critique dials | `projects` | the user (patches with a `revision` guard) |
| **Knowledge**: figures, evidence, results, literature | `artifacts.key_figures` (only values found verbatim), `sandbox_runs`, review rows with `status_source` (`proposed` = PromptMaster's proposal, undecided until the user confirms; `model` = an outcome it may set; `sandbox`/`tool`/`user`), evidence-cited stage events | a model's rows are candidates until a lookup, a run or the user settles them |
| **Authority**: decisions, approvals, overrides, authorisations | `decisions`, `recommendations`, manual criteria (`projects.manual_checks`), Go authorisations | the user; a model only *proposes* (DB-enforced, above) |
| **Execution**: what ran and what it produced | `agent_runs`, `agent_steps`, `artifact_versions`, `workflow_events` | append-only; labels derived from what happened |

**Every write of stage work passes one commit check.** `appendStageVersion` runs
`checkCommit` (`lib/workflow/commit-check.ts`) before anything is appended. It refuses a
revision that is empty, text where the stage holds a table, or a table with no rows
(L-36). Code also checks that figures have a source
(`lib/workflow/figure-support.ts`, L-37); a figure without one becomes a finding rather
than a refusal.

**Go is driven by the stage's own requirements first** (`requiredWork`,
`lib/agent/needs.ts`):
1. finish a cut-off draft;
2. once only the user's approval is left, apply the open findings;
3. check the result;
4. ask for the approval.

The planner chooses only among what remains. A repeated move counts as a loop only if it
changed nothing (`noProgress`).

**The gap is dependencies (L-39).** Nothing yet records that a claim rests on a figure, or
a conclusion on a decision. So a change upstream marks whole stages stale rather than the
specific claims that depended on it. The intended shape is additive:
- a `links` table (`from_kind, from_id, to_kind, to_id, kind`), where `kind` is supports /
  derived_from / cites;
- written when a stage quotes an established figure, cites evidence or applies a decision;
- walked by a pure function that returns what is no longer justified (epistemic) and what
  must be redone (operational) — the same edges, read two ways.

Stable ids already exist on versions, rows and figures, so this needs no change to what is
stored today.

### Delegation, verification and change (2026-10-06)

The client's 5 Oct emails separate three kinds of gate: **validation** (does the work
meet the standard — PromptMaster checks it), a **delegable decision** (a choice the user
has authorised PromptMaster to make within bounds), and a **reserved decision** (the
user's judgment or authority). Delegation can satisfy authority; it never bypasses a
failed check. Assessment: `docs/assessments/2026-10-06-delegation-and-efficiency.md`.

| Concern | Where it lives |
|---|---|
| Validation | automatic exit criteria (`engine.ts`), the commit check (`commit-check.ts`), figure support, the source check (`verify_sources.py`) |
| Which approvals are routine | `ExitCriterion.authority` (`'delegable'` / `'reserved'`; absent = reserved) in template data; custom workflows from the designer's `approval_kind`, with new commitments as a separate reserved sign-off |
| Whether routine ones are delegated | `projects.routine_decisions` (`ask` / `handle`; `handle` for a new project since 20 Nov, L-264), changed only by the user (`routine_policy_changed`) |
| What choosing it implies | `policy.levelFor`: Handle sets the level to Autonomous when it was Guided; `shouldPause` ignores a model's flag on `advance_stage` when the stage can advance; the question screen's `routine_choice` verdict is settled by Go and recorded as a fact (L-232) |
| A delegated commit | Go's `commit_delegated`: `check-criterion` first, then a `criterion_committed` event as the run, then the box; the database checks policy and authority when the row is written (`20261018000100`) |
| Safe commits | `checkCommit`: empty, prose-for-table, no rows, a dropped user decision (unless the user reviewed it), or a stale base are refused; each refusal is a `revision_refused` event shown on the stage |
| AI vs Human verified | review statuses `ai_verified` / `ai_not_supported` (a tool sets them, from the abstract, with the quote on the row) vs `verified` ("Human verified") |
| A change to the brief | `brief_changed` marks only the finished stages a one-call judgment names, with why; `brief_change_dismissed` keeps them |
| Cost of all this | `model_usage.operation` / `attempt` / `elapsed_ms` / `agent_step_id`; per operation and project on the admin page |

**Reading `status_source` and events together.** A row's status says what is known; its
`status_source` says who established it (`user`, `tool`, `sandbox`, `model`, `proposed`).
An approval says what was decided; the event says who decided it (`stage_marked_complete`
by the user, `via: go_approve` when given through Go, `criterion_committed` under the
policy). Neither ever promotes the other: approving a stage changes no row.

### Authoritative state, outstanding work and repair (2026-10-07)

The client's 6 Oct emails ask where accepted facts live, how every stage reads the same
current value, how a change invalidates and repairs dependent work, whether Go can do
routine repairs, and how completion is kept from contradicting open work. Assessment:
`docs/assessments/2026-10-07-authoritative-state.md`.

| Concern | Where it lives |
|---|---|
| Accepted facts and requirements | `project_facts` (`20261024000000`): append-only; a change is a new row with `supersedes`, which the insert retires; `source_kind` / `source_ref` / `accepted_by`; `origin` (`20261102000000`) says whether the user stated it, PromptMaster assumed it while drafting the brief, or Go's policy accepted it. A correction to a figure only the brief stated names the old value in its own words ("…, superseding the earlier $30 million"), and `lib/workflow/facts.ts::replacedClause` reads it as superseded |
| One read path | `PMInput.facts` (the current rows, sent by `inputsFrom`) → `project_context.facts_block`, carried by `context_block` into every prompt that has the context; `test_project_facts.py` holds it |
| Facts from chat | `record_facts` reply action; figures must be in the user's own message (`reply_actions._from_user`); recorded only on *Record* |
| A fact changed | the change check watches `facts` like a brief field (`use-brief-change.ts`); `brief_changed` keeps `before` / `after` |
| What is still open | `outstandingWork()` in `engine.ts`: stale stages, open findings, unconfirmed proposals, unmet blocking criteria, stuck stages, Go waiting, an unmet objective — read by the stage bar, recommendations, the finish dialog and Go's completion |
| What a later stage reads | each earlier stage's latest saved version in full (`digest.ts` `documentText`, budget `DOCUMENTS_MAX`), rendered by `saved_documents.py` for generation, checks and chat; a reopened or stale stage is shown, labelled |
| A revision reopens later work | `stage_version_saved` (`20261026000000`), written by `appendStageVersion` when done stages follow; `projectState` marks them stale with the change named; the recheck notice reports it |
| Is the objective met | `/api/agent/assess-objective` before Go may say so; recorded as `objective_assessed` (`20261023000000`); "met" needs a verbatim quote, "performed" only recorded steps |
| Repair | Go's `recheck_stage` (stale stages up to the current one, earliest first) and `confirm_proposals` (under `handle`, `status_source: 'policy'`) |
| A repair that still states a replaced value | `lib/workflow/fact-values.ts::leftoverMentions`, checked in code before a repair is saved as done: an unattributed sentence stating a superseded value fails it, and the message quotes that line, then the fact. History (change logs, "replaced by", quotations) is never a leftover. A figure the text works out from current values (`derivedValues`: "$1,200 − $800 = $400", "c ≤ $40") is its own unless it sits beside the changed fact's words (L-146, #470) |
| A revision's fact updates | `lib/workflow/fact-reconcile.ts::factChangesFromRevision`: the user's own replacing sentence pairs each old value with its successor ("replace … with", "from … to", "not $X"); a restated value, a fact already on the new side, and a value a fact records as replaced are never offered (L-148, #472, #473, #475) |
| Word limits | `lib/workflow/measurable.ts`: prose words, not headings, unless the limit's own sentence says headings count; a line in which the text counts itself is a note; limits on the same whole text are one count; the side chat's saved line gives the revision measured this way (L-147, #471, #474, #476, #477) |
| Ongoing work | `WorkflowTemplate.execution` (finite/ongoing, success criterion, stop conditions); a custom stage's `loop_to`; Go starts the next round under Autonomous + `handle` (`20261025000000`) |
| Designing a workflow | `generate-workflow`, then `revise-workflow` for targeted changes (operations applied in code; unsupported requests said) |
| Creating from a conversation | `/api/front-door` keeps a draft brief; its facts are recorded only after *Create project* |

### Research under Go (2026-10-09)

The client's 9 Oct email asks for Go to manage a research project from a bare goal:
do the work it can, stop only when it must, go back when the analysis asks for more,
and say what it did. Assessment: `docs/assessments/2026-10-09-research-go-and-branching.md`.

| Concern | Where it lives |
|---|---|
| Runs Go can carry out | runs rows' `producible_by` (`stage-artifact.ts` `producibleBy`, `awaitsAttempt`); `policy.runAttemptsFor`; `needs.requiredWork` → `run_computation` per row; a failed or impossible run is recorded on its row (`perform.ts` `setAsideFrom`) and the run continues |
| Stopping only when it must | `lib/agent/stop-audit.ts` (`auditStop`, `proposedDefault`); a question naming its own default is answered by it under `handle` and recorded as a policy fact (`recordRoutineDefault`, step `routine_default`); approval cards offer "Carry on with other work first" |
| Going back | `return_to_stage` (both registries); offered by `policy.returnTargets` when the saved text asks for more (`asksForMoreWork`), under Autonomous + `handle`, at most `MAX_RETURNS`; the database checks it (`20261029000000`); the work is added to the earlier stage as a version, which reopens what was built on it. Straight after an answer `policy.returnsForAnswer` offers it on any workflow (`answer_return` in the planner state), because whether an answer means changing earlier work is the planner's reading; under `ask` the planner asks a yes or no instead, and `answeredReturn` acts on the yes (L-189). A last review's accepted findings go back to the deliverable before sign-off (`review-rounds.fixesToMerge`, L-190) |
| Repetition | a repeat preemption carries `repeating`; the loop withdraws those moves once (`reconsiderNote`); saving an unsaved reasoning result is exempt from the polish cap |
| Expert judgment | `/api/agent/expert-package` (`promptmaster/expert_review.py`): working quoted verbatim from the record, executed only where a sandbox run is on record; shown on the question card (`expertPackage`) |
| Human-only work | `lib/workflow/human-requirements.ts`: rows naming it need a person; `failedChecks` holds the objective until the user's fact reports a result |
| The account | `lib/agent/account.ts` → `RunAccountCard`: did / now (working, window, blocker, decision, complete) / set aside, from the steps |
| Adapting the structure | optional stages skipped by Go under `handle` (`20261030000000`); Research v11's Final review may return to Analysis or Experiment |

### The 14 Oct call (2026-10-21)

Assessment: `docs/assessments/2026-10-21-oct14-call.md`.

| Concern | Where it lives |
|---|---|
| Thinking level | `projects.thinking` (`20261106000000`); `lib/api/thinking.ts` sends `X-PromptMaster-Thinking`; `observability.thinking_var` sets it per request; `llm_client._token_budget` sends `effort: "high"` + `DEEP_HEADROOM` for Deep |
| Output language | `projects.language` (`20261110000000`); `lib/api/language.ts` sends `X-PromptMaster-Language` (the job drain sends the one saved with the job's inputs); `observability.language_var` sets it per request; `llm_client._with_language` adds `promptmaster/language.language_directive` to every call's system message (L-101). Codes are `xx` or `xx-variety` (`20261115000000`); no variety is offered now (African American English was withdrawn on 27 Oct, L-110). Chinese counts characters (`measurable.countWords`); rendered output is `dir="auto"` (L-110) |
| Interface language | `lib/i18n/` — `messages/en.ts` is the source; `es`, `fr`, `pt` are typed against it, and `hi`, `zh`, `ar`, `sw` too, each as `messages/<code>.ts` plus `messages/<code>/<area>.ts` (`messages.test.ts` checks keys, `{placeholders}` and plural pairs). `store.ts` holds the locale (localStorage + `pm.locale` cookie); `useT()` in components, `tr()` elsewhere. `app/projects/layout.tsx` reads the cookie so signed-in pages render in it. **The interface language controls the screen; a project's Writes in language controls the work.** Admin stays English; server error messages stay English under technical details; custom workflow templates are not translated (L-103). Arabic sets `<html dir="rtl">` (`localeDirection`, plus a pre-paint script); components use logical classes (`ms/me/ps/pe`, `text-start`, `start-/end-`) so the page mirrors (L-111) |
| Apply and continue | `use-go-loop.ts` `applyAndContinue()` (Autonomous, authorized), separate from `update()`, which Go's own button uses |
| Chat-first start | `components/projects/front-door.tsx` (auto-sent opening, editable outline, `edited`, `material`); `promptmaster/front_door.py` `_keep_edits`; `app/projects/new/page.tsx` `makeFromConversation` → `create()`, the transcript saved with `saveStageChatMessage` on the first stage |
| Web search before the project exists (22 Oct) | `front_door_turn` runs the side chat's `decide_chat_search` → `search_web` while `web_access` is on (the start screen always sends on: a new project has it on); each turn's new sources ride on the turn (`Turn.web`), are sent back as `sources` so numbering continues, and `create()` saves them with `saveSources` in citation order, so [S n] in the carried-over chat is [S n] under Web sources |
| Timeline | `lib/workflow/timeline.ts` (`projectTimeline`, pure); `components/workflow/project-timeline.tsx` |
| Project colour | `projects.accent` (`20261107000000`, checked by `accent-drift.test.ts`); `lib/appearance/colours.ts` `accentVariables`, set on the workspace root and the project card |
| Full-work reader note | `lib/workflow/reader-lag.ts` |

### Intent, delegation and completion (2026-11-02)

Sean's four 1 Nov emails (recruitment plan, tattoo memo). The failed-check and delegated-approval
halves are L-134 and L-140 (#451, #453); the rest is here (#452, #454, #455, #456).

| Concern | Where it lives |
|---|---|
| An open finding is named, not counted | `StageContext.openRows` (`context.ts`, `stage-artifact.openFindingRows`); the `open_findings` outstanding item carries `rows`, and `describeOutstanding` names them (`engine.namedRows`); Go's state has `open_findings_elsewhere` (`lib/agent/digest.ts` → `AgentState` in `promptmaster/agent.py`); the side chat's digest keeps row ids (`lib/workflow/digest.ts`) |
| Deciding it from Go's stop | `work_open` with one row offers Accept / Reject (`needs.ts`, `need.acceptRow`/`rejectRow`/`rowEffect`); `GoPanel` calls `needsActions.decideRow`, which saves the user's decision on that stage's table (`stage-artifact.decideRow`) |
| An approval asked while a finding is open elsewhere | `use-go-loop` passes `openElsewhere` (`needs.openRowsOf` over `outstandingWork`) to `needsUser`; the `tick_criterion` request carries `openRows` and its card names them (`need.openFirst`); one row is offered as Accept / Reject before the approval, decided through the same `decideRow`. Every undecided finding on another stage counts, optional tables included (`needs.openRowsElsewhere`); a question Go asks on the deliverable stage (`ask` performer) appends them (`listOpenRows`) |
| A finding that carries out the user's own decision | Triage rows may quote the accepted fact they carry out (`implements`) or alter (`changes`) — asked in `promptmaster/stage.py`, kept by `_parse_items`; matched in code by `triage.quotedFact`. `findingRisk` reads them before severity; `recordedDecisions` accepts an `implements` row with no model call, the fact as its reason (L-136) |
| The setup follows an explicit change | `revision_facts.py` `setup_changes` (quote verbatim from the instruction); `fact-reconcile.withMeaningChanges` turns each into a `FactChange` with `setup`, grouped first as "Project setup"; `use-stage-chat` `accept()` → `onPatchSetup` → `onPatchProject`; the brief-change watcher records the old text and reopens what relied on it (L-137). The output format is a setup field too (`SETUP_FIELDS`). A recheck's guard against unasked removals (`keepUnasked`) is given the facts recorded since the stage's version (`preservation.askedOfRecheck`), so what the change dropped is not put back |
| Precedence of an explicit change of objective | `self_model.py`, `precedence.py` (objective entry), `conversation.py` (`_PROMPTMASTER_CONTEXT`, `_INSTRUCTION_IS_LATER`); record-keeping never goes into the work |
| Thousands separators in measured limits | `measurable.ts` `NUM` / `num` and the no-break-space normalisation in `parseRequirements` |
| A route through the rechecks | `next-step.goIsAsking`: a cleared request is not a question, so the bar offers Apply and continue (#456). A stale stage's banner (`ws.staleNote`) and "Recheck the changed stages" (`continueWork`) in `workflow-workspace.tsx`; `needs.overtakenByChange` drops a request raised (`NeedsUser.raisedAt`, stamped in `use-go-loop` `setRunStatus`) before a stage went stale (L-138) |
| The deliverable checked before "objective met" | `POST /api/agent/check-deliverable` (`promptmaster/deliverable_check.py`); `lib/agent/deliverable-check.ts`; run by `judgeObjective` in `perform.ts`; issues go in as failed checks; at most `MAX_CHECK_ROUNDS` a run, then stated limitations; saved as `deliverable_check` in the `objective_assessed` payload (L-139) |
| A conditional decision memo can be complete | `objective_assessment._ASSESS_INSTRUCTION` |
| Approval is for use, not of every assumption | `saved_documents.DOCUMENTS_RULE`; the planner's "Earlier stages" line (`agent._format_state`) |

### Notes to the user, the polish cap and repeated questions (2026-11-04)

Sean's 4 Nov Lakeside proposal: Go removed the notes after section 7 six times, each revision
added a new block addressed to him, and Go then asked him three times how to remove them while
the run's cost rose from $1.81 to $2.61 (#479, #480; L-149, L-150).

| Concern | Where it lives |
|---|---|
| The writer's note to the user | `promptmaster/reader_text.py`: `USER_NOTE_RULE` (in the prose stage instruction) tells the writer to put anything for the user after `USER_NOTE_MARKER`; `split_user_note` takes that off, or a labelled or note-shaped block at the very end, in `routers/stage.py`, and returns it as `note_to_user`. The browser's `lib/workflow/user-note.ts` (`splitUserNote`, `userNoteLine`) does the same for a continued draft and for export (`forReader`); both run `backend/tests/fixtures/user_notes.json` |
| Where the note goes | `perform.ts` draft / revise / recheck / return: the step's output and the version's `change_summary` ("Kept out of the document, for you: …"); `use-stage-generation.ts` and `apply-findings.ts` keep it off the document too. `keptAndSupplied` reads the head without its note, and `isChangeNote` knows these lines, so the kept-lines guard never puts one back. `DELEGATED_ANSWER` asks for the choice in the note |
| The polish cap, said | `policy.polishCapped`; when it has taken `revise_stage` away, `use-go-loop` passes `polishPaused` → `polish_paused` (`AgentState`), and `agent._format_state` says it is the run's limit, never an inability to edit |
| Buttons are the user's | `agent._format_state` BUTTONS line; More-menu tools carry `does` (`stage-controls.ts` `MORE_DOES` → `AgentControl.does`), so "Refine: make it shorter" reads as a whole-draft rewrite |
| A question asked once | `lib/agent/repeat-question.ts` (`repeatedQuestion`, `repeatPause`), called in `use-go-loop` before `auditStop` across the run chain; a repeat sets the run `blocked` with `stop.repeatQuestion` (all eight languages). Asking to approve a version Go changed since is exempt |
| Decision facts | `answers.questionOf` drops Go's sentences about buttons and its own abilities |
| An answer reopens nothing where it was given (#483, #484; L-151) | `use-brief-change.ts`: a facts change whose added facts are all Go answers (`brief-change.answeredOnStages`) is judged against every finished stage, then `leftToGo` takes the stages they were given on out of `affected` (kept as `left_to_go` on the event). The rows an answer settled or was about (`row_ids`, `about_row_ids`) count their stages as answered on, and, when a later stage writes the text, the stages before them too (#976, #986, #987; L-485) |
| An approval after a revision is not a repeat (#486) | `repeat-question.asksForApproval`: any "?" sentence of the first paragraph that asks for approval |
| Rows the deliverable carries out (#485, #487; L-152) | The planner's `params.rows_addressed` (`{id, quotes}`, rule in `agent._format_state`, shape in `_rows_addressed`) on an approval ask on the deliverable; `lib/agent/addressed-rows.ts` keeps a row only when every quote is in the saved text or a met measurement; `perform.ts` `recordCarriedOut` records them as accepted under routine "handle" (`CARRIED_OUT_REASON`), and `project-store` does not reopen later stages for such a save (`triage.onlyRecordsCarriedOut`) |

### One dependable flow: delegation, checks, handoffs, Go's progress, first use (2026-11-04)

Sean's consolidated beta email (items 1–6). Prod evidence from his support-software memo
(project `543d1333`, read only) and guest passes `b526be84`, `489966ed`, `b6950b9e` (#489–#501;
L-153 – L-160).

| Concern | Where it lives |
|---|---|
| A correction the brief settles is routine (#489; L-153) | `stage.py` `IMPLEMENTS_RULE`/`CHANGES_RULE` name the brief's own requirements; `triage.ts` `decidedWords` = current facts + `briefWords` (constraints and output format whole, the user's request a line at a time, never the objective); `recordedDecisions` accepts such a row with "Settled by your brief — {field}: …" |
| The setup keeps what the user left open (#490) | `setup_suggester.py`: no section names or order the user did not give ("section names and order are the writer's choice"); delegation sentences word for word. `lib/agent/delegation.ts` `delegationSentences` → `AgentState.delegation` → "THE USER'S DELEGATION, IN THEIR OWN WORDS" |
| Old designs' "accepted or rejected each finding" box (#491) | `triage-approval.withRestatedApprovalsAsChecks`, read in `effectiveTemplate`; `lib/agent/other-work.ts` `otherWorkFor` decides whether "Carry on with other work first" is offered |
| A stage that prepares the deliverable (#492) | `measurable.preparesFor` in `requirementsForStage`; `workflow_designer.py` names no sections the user did not |
| Claims against what was supplied (#493; L-154) | `promptmaster/claim_support.py`, `POST /api/claim-support`; `lib/workflow/claim-support.ts` `writtenClaimFindings` beside `dependentClaimsFor` in every check of a written stage; the pattern is also in `deliverable_check.py` |
| The code's counts reach the checks (#494; L-155) | `context.measuredLines` / `unverifiedLimits`, `stage-requests.checkedCounts`, `withoutHandCounts`; `promptmaster/measured.py` `measured_block` in the stage check, a check table's generation and `criterion_check.py` (with `FINDINGS_TABLE_RULE`); `ctx.unverified` rows are non-blocking |
| The approval check sees the setup (#495) | `criterion_check.setup_block` |
| A check that could not run; the test switch (#496; L-156) | `evaluation-failure.lastCompletedCheck`, `evaluation-panel.tsx` (`earlier`, `onRetry`); `backend/simulation.py`, `stage_evaluation.simulated_empty_check`, `/api/admin/can-simulate` |
| Missing inputs; an empty stage is not "ready"; the change summary (#497, #499; L-157) | `fresh-manuscript.checkedStageFor` / `assertCheckedInput` / `InputMissing`; `StageTransitionBar` `nothingSaved`; `lib/workflow/change-outcomes.ts` → `BriefChangeNotice` `outcomes` |
| Narrative against the tables on record (#498; L-158) | `deliverable-check.outcomeTablesBefore` → `CheckDeliverableRequest.tables` → `deliverable_check.py` `RecordedTable` |
| Go's progress, Run details, the call ceiling, run cost (#500; L-159) | `lib/agent/doing.ts` `doingNow`; `go-control.tsx` (`doing`, `calls`, `data-run-details`); `model-usage.ts` run meter (`startRunMeter`, `runMeterCalls`, `takeOutsideCost`); `policy.MAX_MODEL_CALLS_PER_CHAIN`; planner calls tagged `go:plan`; `project-cost.goShare` |
| First use; the sample (#501; L-160) | `go.intro`, landing copy, `setup.optionalTag`, `door.allOptional`, `start.creatingNow`; `components/projects/sample-field.tsx`, `projects.sample_output` (`20261126000000`), `PMInput.sample_output`, `project_context.sample_block` |

### Curated examples and first use (2026-11-06)

A catalog in `lib/projects/examples/`, public previews at `/examples` (outside the `proxy.ts`
matcher), and `startExample()`. An example is a `DesignedWorkflow` written by hand, so it goes
through `templateFromDesign`, `validateTemplate` and an unlisted `publishUserTemplate`, and nothing
downstream can tell it from a designed project. Its words are stored in English and shown from the
dictionaries: `lib/i18n/templates.ts` files every user's `custom_ex_<key>_<suffix>` under
`example_<key>`.

| What | Where |
|---|---|
| The sample's first stage, no model involved | `source_operation: 'example_prewritten'` (`PREPARED_OPERATION`) |
| Nothing spent until a press | `projects.example_key` holds auto-draft (`use-stage-generation.ts`); `readStageFigures` skips a prepared version |
| A batch offered in the paste box | `AssessSpec.offered_batch`, read from the stage's own spec, so no renderer branches on a workflow |
| A real slide deck | `lib/export/pptx-export.ts`, offered for any deliverable with at least three slide-level headings |
| A link that survives sign-in | `rememberNext` / `takeRememberedNext` (`lib/auth/next-path.ts`), because the callback address is fixed in production |
| A way in on a first visit | `components/examples/prompty-help.tsx`, after the beta notice |
| Whether any of it helps | `lib/admin/start-funnel.ts`, derived from existing rows, on `/admin` |


A preview shows what a real production run produced (`lib/projects/examples/results.ts`), with its
date, time and cost, copied as the run finished. The memo and analysis pin Sonnet 5.5, and no example
gains stages under Go (`fixed_stages`, L-192). Costs and the first-use baseline are in
`docs/assessments/2026-11-06-first-engagement.md`.

### One delivered copy, truthful stops and what the chat can read (2026-11-06)

A book test delivered one copy while Go described another, a side-chat report reached an approved
pack through two unlabelled clicks, and "do whatever is best" recorded an answer and changed nothing
(L-161 to L-174; `docs/assessments/2026-11-06-book-deliverable-and-agents.md`).

| Concern | Where it lives |
|---|---|
| Which document is delivered (#509; L-161) | `lib/workflow/deliverable.ts::deliverableDocument(template, bundles)`: by content, not by renderer. `deliverableStage` still answers "which stage writes the chapters". Read `deliverableDocument` for anything that judges, repairs, exports or names the delivered work. `completionSummary.deliverableDone` stays stage-based; the workspace overrides only the name it shows |
| Reads are current (#505) | `lib/workflow/fresh-manuscript.ts::withCurrentLongForm` before saving evidence and before judging |
| Repairs stop; what was read (#507; L-162) | `lib/agent/objective-fixes.ts` (`MAX_OBJECTIVE_FIXES`, counted since the user last changed anything); `needs.ts` finding `repair_limit`. `limits.clip_by_section` keeps each section's opening; `objective_assessed.basis.read` holds characters read |
| The caption agrees with Go (#508; L-163) | `engine.ts` items `objective_not_rechecked` and `approval_on_earlier_version`; `approvals.approvalsOnEarlierVersion`, `objective.objectiveNotRechecked` |
| Parts see the whole (#510; L-164) | `long-prose.ts::partThatReads`; `whole_text` on `generate-stage-artifact` and `apply-recommendations`, `limits.whole_document_block`; `StageDigest.manuscript_is_earlier` |
| The note cites this version (#511; L-164) | `stage.py::REVIEW_NOTE_RULE`; `deliverable-check.ts` `splitReviewNote`, `noteQuotesNotInText`, `noAccessClaim`; `deliverable_check.py` `note_quotes` |
| The chapter plan (#511, #519; L-165) | `long_form.py::_later_stages_rule`; `generate-outline` takes `later_stages` from `outline/actions.ts::stagesAfterPlan` |
| A word limit on a part (#512; L-166) | `measurable.ts` `isBoldSentence`, `partRange`, `holdsWords` |
| Delegated answers (#513; L-167) | `answers.ts` `delegatedWhy`, `delegatedQuestion`, `DELEGATED_RULE`, `settlesInTheText`, `delegatedFact`; `use-go-loop.ts::answer` appends the `brief_changed` |
| Truthful stops (#513, #515; L-167) | `repeat-question.ts`: a same-button match quotes the current question and asks; `SAME_QUESTION_AT_ONCE` for a follow-up straight after an answer |
| Review-only stays out (#514; L-168) | `brief-change.ts` `onlyFromTheChat`, `proposedChange`; `use-brief-change.ts` writes `affected: []` plus `proposed`; `facts-next-step.tsx::OfferedChangeNotice`; `reply_actions.py` `reported`; `project_context.py` says "reported and not verified" |
| The chat reads the run (#515; L-169) | `lib/workflow/chat-run-record.ts`; `page_context.py` `GoRunTrace`, `format_go_run` |
| Start material (#516; L-170) | `lib/data/attachments.ts::setupMaterial`, `documentsCut` |
| Chat attachments (#518; L-172) | `chat-attach.tsx` → `attachments.ts::withinMessage` → `ChatAttachment` → `conversation.attached_block`; `llm_client.generate(images=…)`; `normalize-image.ts::imageForMessage` |
| Resume and unsaved rows (#522; L-174) | `use-go-loop.ts::update` saves `unsavedRows` first when `needs.waitingOnTable` holds |

### Approvals rest on checks, in the browser and the database (2026-12-07)

An approval is three records, written in this order, and the database refuses each one out of order:

1. **A check of the version.** A row in `evaluations` for that `version_id`. A tick on a version no check has read runs the page's check first (`handleToggleManual`). What it finds holds the approval on Fix it first / Approve anyway (`checkHoldsApproval`, `heldByItsCheck`).
2. **The approval event.**
   - The user's is `approval_given`, with `check_id`, or `exception` and `note`. `we_approval_needs_check` refuses one with neither.
   - Go's is `criterion_committed`, with `evidence_version_id`. `workflow_events_agent_authorized` refuses it without the run's authority.
3. **The tick.** `projects.manual_checks` and `manual_check_versions`, which every view reads (`effectiveManualChecks`, `recordStatus`). `projects_tick_needs_record` refuses a tick with no approval of that criterion on that version on record.

A reviewer's answer (`review_respond`) runs as the definer, ticks the version the reviewer saw, and asks for a decision only on a checked version (`review_requests_needs_check`).

**Every control asks `approvalBlocker` first** (`lib/workflow/approval-on-screen.ts`): the box, Approve vN, Go's card, the dock, Ticks, the queue, typed approvals and Send for review. It answers one of:
- another stage;
- an earlier version on screen;
- awaiting a recheck;
- a check of it running.

**Go's question card ticks approvals on earlier stages** still in progress (`askableApprovals`, L-468). The user's answer is read against every approval the question may be about, delegable ones included (`reservedApprovalAsked(…, { anyAuthority })`). An answer that would give one goes through the same gate, and is never kept as a fact instead.

**Not enforced by the database yet** (L-466): a check behind Go's `criterion_committed`, and reserved approvals on the evidence version of `stage_marked_complete`.

## Extension points

These are the seams the system was built to be extended at. Working with them is
routine; working around them is how the next person inherits a mess.

### Adding or revising a workflow

Author it in TypeScript at `frontend/src/lib/workflow/templates/<name>.v<n>.ts`, then
regenerate the seed migration:

```
cd frontend
npm run --silent gen:templates > ../supabase/migrations/<timestamp>_seed_workflow_templates.sql
```

**The `--silent` matters** — without it npm's banner lands in the SQL file and the
migration will not parse. `seed-drift.test.ts` fails if the TypeScript and the
migration disagree, so this cannot silently rot.

Published templates are **immutable**. Revising one publishes a *new version*; a book
halfway through drafting keeps the version it pinned in
`projects.workflow_template_id` and is unaffected. Never edit a published row in place.

### Adding a stage renderer

Add the component under `components/workflow/renderers/`, add a `case` to
`StageRenderer`, and use the new value in a template. The switch has a
`NotYetRenderer` default that names the missing renderer rather than falling through
to prose — so a template can reference a renderer before it exists without looking
like a bug.

### Adding a backend endpoint

Add it to an existing router in `backend/routers/` (thin HTTP shells) with the prompt
text in `backend/promptmaster/` — never in a router. A new router must be included in
`main.py` with `dependencies=_protected`. Add a router test that asserts on **prompt
content**, not on LLM output; tests never call OpenRouter.

If the endpoint creates an `Iteration`, use
`routers/_pipeline.build_iteration_with_full_pipeline()`. It is *the* iteration path:
it fans out evaluation, suggestions and summary in parallel, stamps the provenance
fields, and force-sets `completeness = incomplete` when the model hit its token limit.
Never re-implement that fan-out.

### Adding a job kind

See [`jobs.md`](jobs.md). Today exactly one kind exists (`draft_section`) and
`runJob` fails an unknown kind non-retryably, so a new kind is a handler plus a case.

### Adding a table

See [`data-model.md`](data-model.md) — in particular the four invariants the schema
enforces. A new child table of `projects` should carry the composite
`(project_id, user_id)` foreign key, not a plain `project_id`.

## What exists server-side but is not reachable in the UI

The `/session` flow was retired on 2026-09-07. Its backend endpoints all still exist
and are still authenticated — nothing was deleted server-side. The chat panel, flow
triggers, flow inspections, audit findings, continue-document, generated realignment
prompts, self-audit, prompt-stack templates, custom personas, preset pills and
`.txt`/`.json` session export are a **UI job, not a rebuild**, if they are ever wanted
back. `api.md` marks which endpoints these are.

The evaluation pipeline is likewise intact. Stage generation deliberately does not
call it: `/api/generate-stage-artifact` is one LLM call, because the full pipeline
scores output against `inputs.objective`, which judges a list of audience segments
against the wrong thing and costs four calls where one will do.
