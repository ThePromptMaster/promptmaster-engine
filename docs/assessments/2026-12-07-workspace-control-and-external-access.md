# Workspace control from conversation, and Go in outside applications: what exists, what to build, the first demo

*7 December 2026. This answers the client's brief v0.3 of 6 December ("PromptMaster workspace control and browser access") and the questions in it. He asked what we can already support with the existing chat and project controls, what we would need to build, and what we would use for a first demo. On the client's choice, nothing in the organizer or the outside-source work is built yet. Milestone 1 (internal checks and approvals) was built this round, because it overlaps the bugs in the same emails: #936, #937, #938 and #939, L-460 to L-466.*

## Short answer

- **Already there:** projects and folders five deep, moved by hand one at a time, with a 15-second Undo. A side chat on every stage that knows where the user is (every stage's status, what waits on them, the spend) and can answer "why is the handoff blocked?". Chat actions that revise a draft, update or add table rows, and record facts, each applied by the user's press. "Add a stage" on the rail, and a stage asked for in a fact or in the brief, both added as the user's act and reopening finished work after it.
- **Missing for the folder demo:** a workspace-scope conversation that returns a proposal, a proposal screen (current and proposed location, needs a decision, edit, apply a subset), a batch record of what was applied with its reverse, and a move that applies only if the project is still where the proposal saw it. For the project half: a preview of what an inserted stage reopens before it is added.
- **Estimate for the first internal demo:** about 40 to 50 hours, set out below.
- **First read-only outside source:** a Google Doc in Drive through Composio, which people can already connect. The retained-search example starts from a revised client brief, and a brief is a document. The Drive revision id is the fingerprint. About 16 to 22 hours after the organizer.

## What the existing chat and controls support today

| Asked for | Today | Notes |
|---|---|---|
| Make, rename, move and delete folders; file a project | Built, by hand | `lib/supabase/folders.ts` and `moveProject` in `lib/supabase/projects.ts`. Owner-only under row-level security. A move does not bump the project's `revision`, so an open tab is not told it changed. |
| Undo a move | Partly | One move, with Undo for 15 seconds on the projects list. No record of a batch, so nothing to reverse later. |
| Move many projects from one sentence | Not built | No conversation at workspace scope. |
| Ask why a handoff is blocked | Built | The side chat is told the stage, every stage's status, Go's step, what waits on the user and the spend (`page_context.py`), so it answers from the project as it stands. |
| Change the work from the chat | Built, per stage | `suggest-actions` offers at most four actions: revise, row updates, add rows, record facts. Nothing applies until the user presses it. |
| Insert a stage | Built | "Add a stage" on the rail; a stage asked for in words (`stage-request`) becomes **Add 'X'** on Go's card. It is a `stage_added` event, actor user. Finished work after it reopens; it appears in the stage list, tasks, history, handoff and every export (L-400 to L-402, L-441 to L-445). |
| Preview what an inserted stage changes before adding it | Not built | The projection can already answer it (below). |
| Change a workflow's design before starting | Built | `revise-workflow` returns operations that code applies, and says which requests it cannot do. The organizer should work the same way. |

**What "templates" means here.** In PromptMaster a template is a workflow (a pinned, versioned key), not a project. A folder can offer workflows (`folder_templates`, L-282). "Put templates together" will usually mean projects the user keeps as starting points. The organizer should list those as **needs a decision** unless the project is plainly one.

## Milestone 0: the two gates, traced

### The Maple approval gate (the 6 Dec fresh fixture: v6 approved with no check of v6)

**Stored state:**
- `artifact_versions`: immutable; v6 was made by Apply, `applied_findings`.
- `evaluations`: one row per check, keyed by `version_id`.
- `workflow_events`, `approval_given`: actor user. It carries the criterion, the version, and `check_id` (the passing check of that exact version) or an `exception` with a note.
- `projects.manual_checks` with `manual_check_versions`: the current tick, and the version it is on.

**Code path, since this round:**
1. Every control asks one function whether it may approve: the box, Approve vN, Go's card, the dock, Ticks, the queue, a typed "I approve" and a review link's decision. That function is `approvalBlocker` (`lib/workflow/approval-on-screen.ts`). While a check of the version is running, the control reads "Checking v6… approval opens when the check is done" and records nothing.
2. `handleToggleManual` (`workflow-workspace.tsx`) checks a version no check has read first. When the check finds problems it holds on **Fix it first / Approve anyway**.
3. The approval event is written and awaited before the tick. The database refuses an `approval_given` with neither a check nor a stated exception (`we_approval_needs_check`, migration `20261230000000`).
4. The tick itself is refused unless that approval is on record (`projects_tick_needs_record`, `20261230000300`). Before this, a signed-in session could set `manual_checks` straight on the project and skip step 3.

**Go's routine approvals:** a `criterion_committed` event, accepted by `workflow_events_agent_authorized` only from:
- a running, authorized run;
- with routine decisions set to "Handle them for me";
- on a delegable approval, or one the user left to Go.

Go asks for a check before committing (`perform.ts`), but the database checks Go's authority, not that a check of that version exists. **Gap, about 2 hours:** require a passing check of `evidence_version_id` for `criterion_committed`, as for the user's approval.

### The Alder advance gate

**Stored state:**
- The exit criteria are in the pinned workflow version, plus any `stage_added`.
- The approvals are the ticks above.
- Moves are `workflow_events`: `stage_marked_complete` carries `evidence_version_id`; `stage_advanced` leaves the stage open and names the version it left.
- `projectState` (`engine.ts`) projects all of it, and is the only place that does.

**Code path:**
- `evaluateStage` (`engine.ts`, pure, no model call) decides `canAdvance`.
- The transition bar and Go's completion step both read it (`perform.ts`). A stage whose criteria are not met is left open, never closed.
- Finish reads `outstandingWork` and asks for a reason while anything is open.
- The database lets an authorized autonomous run write `stage_marked_complete` only when it cites a version (`workflow_events_agent_authorized`), and refuses a run recording a user decision.

**Gap.** The database checks who moved the stage and that a version is cited, not that the stage's approvals are given on that version. Today a correct page and a correct Go never do otherwise, but "every entry point follows the same rule" is not yet true at the database. **Proposal, about 4 to 6 hours:** on `stage_marked_complete`, from anyone, require every reserved approval of that stage to be ticked on the evidence version, through the same record the tick needs. Computed rules (word counts, filled fields) stay in the browser. They are deterministic and evaluated again on every load.

**Alder's earlier report.** The final packet approved while Draft v3's approval was open is allowed: an approval binds to one version of one stage. Release stays blocked, Finish stays held, and the handoff, Word and Markdown say what still waits on other stages (L-448).

### Where the UI or exports could still disagree with the database

- `projects.stage` is a cursor for the list view and can lag `projectState`.
- A plain untick writes no event (a decline does), so the history keeps the approval while the current tick is gone. Every view of the current state reads the tick through `effectiveManualChecks` and `recordStatus`, so they agree with each other.
- Go's loop runs in the browser. A refused write stands it down (`standDown`) and nothing is retried, so a disagreement stops Go rather than saving over the database.

## Records: mapping section 3 of the brief to what exists

| Record in the brief | What exists | What is missing |
|---|---|---|
| External source and observation | A changed value typed from another system becomes the user's fact, with `source_ref.via = 'source_system'` and "ERP PO-4471: … changed from … to …" (L-349). Account reads are kept on the project as `[T1]…` with their exact text. | Connection, external id, source version or fingerprint, observed time, and whether the source was unavailable or empty. A new append-only `source_observations` table, owner-only. |
| Proposed change | `recommendations` (proposed, accepted, rejected). `brief_changed` events with the change check's affected stages and reasons. A fact supersedes its predecessor rather than editing it. | The project revision a proposal was made against, and before and after values as fields rather than only in the fact's sentence. |
| Artifact and dependency | `artifacts` and `artifact_versions` (append-only by trigger). `artifact_versions.inputs_used` records what each version read: facts, earlier stages' versions, folder rules, sources (L-281). | Nothing for the demo. |
| Check and approval | `evaluations` per version. `approval_given` with `check_id` or an exception. `criterion_committed`, `approval_declined`, `review_requests` and `review_answered`. The policy is the pinned workflow version. Status is derived in one place (`recordStatus`). | The database rule for Go's commits and for completion (above). |
| Pending action and receipt | Outreach email (L-305 to L-313): the approval stores the exact email and its hash; a ticket binds the sender to it; a `send_email` job checkpoints before every outside call; an uncertain send is searched for in Sent before anything else. | The same shape for a second kind of action. |

**Can manual changes and outside observations share one path?** Yes. A manual change already goes:
1. The user's words become a fact, or a `brief_changed`.
2. The change check names the affected stages and why.
3. Unaffected work is closed as it is.
4. Go repairs and checks what is affected.
5. Only the changed sections are asked for re-approval.

An observation enters at the first step as a fact with its source, which L-349 already does for a typed change. Two changes now:
- Record the base revision on `brief_changed` and on facts.
- An observation that is only a draft at the source becomes a proposal, a `recommendations` row, and not a fact until it is accepted. That is the brief's "unapproved source draft" case.

## The first internal demo, and what it would take

1. **Sample workspace** (about 3 h). Like the search-firm sample (`lib/projects/demo/`): about twelve projects for three fictional clients, two starting-point projects, and three that could go either way.
2. **Workspace conversation** (about 6 to 8 h). `POST /api/organize-workspace`, shaped like `front-door`.
   - It reads the folder tree and each project's title, objective, folder and workflow, and returns operations: create folder, move project, move folder, needs a decision (with why).
   - A parser drops any id it was not given.
   - The **Organize workspace** button opens the same conversation with "Organize everything by client and put templates together" filled in, so both entry points give the same proposal.
3. **Proposal screen** (about 8 to 10 h). Each row shows the current and proposed location. Rows can be ticked, retargeted with the folder picker, or left out; needs-a-decision rows are listed apart. The screen also says which projects would gain a folder's rules.
4. **Apply and reverse** (about 8 to 10 h).
   - A `workspace_batches` record: the request, the proposal, and each operation's outcome.
   - Folders are made first. Each move is `update … where id = $1 and folder_id is not distinct from $expected`: a project moved since the proposal is skipped and reported with where it is now.
   - Reverse runs the inverse moves the same way and removes folders the batch made, if they are empty.
   - Project ids, contents, history and access are untouched, because a move changes one column.
   - **Caveat:** a project moved under a folder with rules is rechecked on open (L-281). Reversing the move does not undo a recheck that already ran.
5. **Project half** (about 9 to 12 h).
   - "Why is the handoff blocked?" works today.
   - A side-chat action "Add a stage" opens a preview before anything is written. The preview runs `projectState(effectiveTemplate(…))` with the stage added, compares it with today's state, and lists the stages that would reopen, the approvals that would need giving again, the tasks it adds, and where it lands in the handoff.
   - Confirming writes the ordinary `stage_added`, as the rail does.
6. **Tests and a hand pass on production** (about 5 to 7 h): SQL tests for the conditional move and the reverse, and an E2E spec for apply, reload and reverse.

**Total: about 40 to 50 hours.**

It can be built while the approval gates are validated, because it touches folders and the project list, not approvals.

**One conversation, several scopes.** Today there are three stores:
- the start conversation, `setup_drafts`, one per person, cleared at Start;
- the stage side chat, `conversation_messages`, per project and stage;
- Go's questions, on the run.

They share how a prompt is built, not where turns are kept. A `scope` column (workspace, project, stage) on `conversation_messages` lets one panel serve all three. Carrying the start conversation into the project means copying its turns as the project's first thread. The setup already reads only the user's own words from it (L-266). About 10 to 14 hours. Not needed for the first demo.

## Questions 1 to 5

1. **What enforces the Maple approval gate and the Alder advance gate?** See Milestone 0 above: the stored state and the code path for each, and the two gaps with their estimates.
2. **Which dependency, version and authority records can we reuse, and where could the UI or exports disagree?** See the records table, and the list above of where views could disagree with the database.
3. **Can manual changes and outside observations use the same proposal and commit path?** Yes, entering as a fact with its source. Add the base revision, and treat a source draft as a proposal.
4. **First read-only source, and the effort.**

   **The source:** a Google Doc in Drive through Composio.
   - People can already connect Drive.
   - Reading is the only scope it needs.
   - The Drive revision id gives the fingerprint and the modified time gives the observed time.
   - "Refresh from source" on the project is the explicit refresh.

   **How a refresh works:**
   - Reading the same revision twice makes one observation (keyed on connection, file and revision).
   - A file that cannot be reached is "unavailable", never "no change".
   - A changed passage becomes a proposal that quotes the old and new text. Code checks that both quotes are really in the two revisions before showing it.

   **Effort:** about 16 to 22 hours.

   **Alternative:** HubSpot read-only (L-241) if the client would rather start from a field in a CRM record, where the before and after values come as fields.

   **The rest of Milestone 1:** about 8 to 10 hours (the two database rules above, and an Alder resume test).
5. **Showing that an outside action happened exactly once when the first outcome is unknown.** As outreach email already does:
   1. Store the exact approved payload and its hash, and write the intent before the call.
   2. Use the destination's own protection where it has one. A Gmail draft cannot be sent twice.
   3. On a timeout, look at the destination before any retry.
   4. If it is still not found after a few looks, mark it uncertain and never retry it by itself. The handoff then says "Not found in your Sent mail after the send was interrupted. Not sent again automatically."

   For a first write such as a test CRM field:
   - Read the field first and write only if it holds the expected old value.
   - After a timeout, read it back: the new value means confirmed, the old value means one retry, anything else is a conflict shown to the user.

   The demonstration is a mock adapter that times out after a successful write. The record then shows one write, confirmed after a read-back, and the handoff says so.

## Decisions D2 and D3

- **D2 (explicit refresh from one read-only test source):** agreed.
- **D3:**
  - **Provider:** Google Drive.
  - **Authentication:** per person through Composio, so no token is stored by PromptMaster or seen by a model. This is how accounts connect today.
  - **Evidence:** the revision id, the modified time and the changed passages as quoted, not a copy of the document. Screenshots are left out until retention is agreed.
  - **Writes:** none in Milestone 2. For Milestone 3 we suggest one field in a HubSpot test account, with the read, conditional write and read-back above.
