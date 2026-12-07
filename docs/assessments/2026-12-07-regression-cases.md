# Regression cases from the workspace-control brief, re-run on production (7 Dec 2026)

The brief (v0.3, section 6) lists eight regression cases. Each run is recorded below with its environment, fixture, starting revisions, action, expected and observed results, evidence, and whether the issue reproduced.

**Environment:** production (www.promptmasterv1.com), main d1281566, signed in as the developer's test account, Chrome on the developer's machine. Every press was checked in `workflow_events`, `artifact_versions` and `evaluations`, and after a reload. The fixtures are rebuilds from the brief's texts, or copies of earlier rebuilds, so the original records are untouched.

| Case | Fixture | Reproduced? | Result |
|---|---|---|---|
| Maple | copy of the 48-box rebuild | No | Pass |
| Alder | copy of the release-packet rebuild | No | Pass |
| Oak Hall | fresh rebuild from the start screen, then a copy | One new bug (L-476), fixed in #947 | Pass after the fix |
| Cedar Span | the same fresh Oak Hall rebuild, three stated stages | No | Pass |
| Book workflow | copy of the Lighthouse Cat rebuild | No | Pass |
| External source conflict | the Maple copy, with a newer unapproved version | No | Pass |
| Concurrent review | the Maple copy | No | Pass |
| External action recovery | — | Not run | Nothing external is built yet (see the assessment) |

## Maple

**Fixture:** a copy of the four-stage rebuild (Inventory, Batch plan, Reconciliation, Crew handoff, plus a Photo check the user asked for).
- **Starting point:** Crew handoff v7, made by Apply and never checked. Approvals: Inventory v1, Batch plan v2, Reconciliation v2, Crew handoff v3.

**Approve before check.**
- **Backend:** from the page's own signed-in session, an `approval_given` written straight to the database for v7 was refused: "v7 has not been checked. Approve it on its stage, where the check runs first". A tick moved to v7 on the project was refused: "No approval of that version is on record…".
- **UI:** pressing Approve v7 showed "Checking v7 against the project as it stands before your approval…" with the box unticked. The check came back clean (High, High, Low, no findings), and the approval was recorded with that check's `check_id` on v7.

**Changing receiving instructions.**
- **Action:** a fact moving sign-off to the north loading door, with discrepancy reports to the move coordinator within an hour.
- **Expected:** only Crew handoff reopens; the other approvals stand.
- **Observed:** `brief_changed` named only Crew handoff, with its reason. Inventory, Batch plan and Reconciliation kept their approvals on the same versions.
- While Go repaired it, the v8 box was disabled and no Approve v8 was offered.
- All 48 box rows in v8 are identical to v7's.

**Approval from history.**
- **Action:** with v8 awaiting approval, I opened v7 from history.
- **Observed:** the dock read "You are reading v7. Open v8 to approve it". Pressing it opened v8 and recorded nothing: no event, no fact, and the tick stayed on v7.

**Decline.**
- **Action:** declined v11 on Go's card.
- **Observed:** after a reload, the page reads "You declined v11: … Revise it, or finish with a reason.", and "You accepted it" appears nowhere.
- With a later fact making the stage await its recheck, pressing the box recorded nothing.

**Handoff and Word.**
- **Markdown:** every stage, including Reconciliation's full table, with Crew handoff as "approved on v8 (an earlier version) · v11 pending approval".
- **Word:** the record table lists Inventory, Batch plan, Reconciliation, Photo check ("no approval asked") and Crew handoff, with Ready "Not yet: awaiting approval".

## External source conflict
On the same copy, v11 was newer than the approved v8 and not approved. Neither the page nor either export presented it as the record:
- **Page:** "Written v11 · checked v11 · approved v8".
- **Markdown:** "approved on v8 (an earlier version) · v11 pending approval".
- **Word:** "approved on v8 (an earlier version) · v11 pending approval (open v8)".

## Concurrent review
- **Action:**
  1. Sent v8 for review by link.
  2. Recorded a fact while the link was open, and Go repaired Crew handoff to v11.
  3. Answered the link as a signed-in reviewer: Approve.
- **Expected:** the approval is recorded only against v8.
- **Observed:** `review_answered` on v8, the tick on v8, and the fact "… approved Crew handoff v8 … The decision is recorded on v8; any approval given on an earlier version stays on that version only."
- The page read "approved v8", "Current is v11, changed since", and the stage still asked for my approval.

## Alder
**Fixture:** a copy of the release-packet rebuild, finished. Routine decisions: Handle them for me.

**Action:** a requirement with no place given: "Add a separate Label check stage, where the stand labels are checked against the inspection list."

**Expected:** the stage exists and is worked before the dependent step, including on Resume.

**Observed:**
- Go added Label check after Check against brief. It repaired Objective, Draft and Check, and drafted Label check.
- It then stopped on Label check, because there was no inspection list to compare, and had not touched Final.
- On Resume, it finished Label check as a blank template, following the user's earlier "Keep it as a blank template" decisions. Only then did it repair Final, which then waited for the user's approval of v12.

## Oak Hall and Cedar Span
**Fixture:** a new project from the start screen ("Build a plan with me"), with the brief's text naming "exactly three separate clickable stages, in order: Inventory, Draft labels, Final handoff".

**Cedar Span (stated stages survive creation):** the project opened with exactly Inventory > Draft labels > Final handoff, and its pinned workflow has the same three.

**Inserting Lender clearance:**
- **Action:** added from the rail, after Draft labels.
- **Observed:** the rail showed Inventory > Draft labels > Lender clearance > Final handoff.
- **Bug, reproduced:** Go proposed skipping the new stage, citing "exactly three stages". Fixed in #947 (L-476).
- **After the fix, on a copy:** a fresh run moved the drafted Lender clearance on and drafted Final handoff, with no skip offered. Final handoff carries the clearance's seven open items, and after my approval (with the check of v1) the run ended "Objective met.".
- **Tasks:** the 12 open tasks include the seven clearance items.
- **Exports:** Markdown and Word list the four records in order, Lender clearance third with "no approval asked".

## Book workflow
**Fixture:** a copy of the three-chapter picture book, finished.
- **Action:** a fact saying Nell's scarf is green, not red.
- **Observed:** the change reopened Chapters, Continuity and Finished book. Go repaired the chapters (v9) and re-ran Continuity, then Critique and Fact-check, because the chapters had changed after those two read them. Each new version quotes the repaired draft:
  - **Continuity:** all three "green woolly scarf" lines.
  - **Critique:** "Nell tucked her green woolly scarf around Pebble".
  - **Fact-check:** the chapter text.

  No stage showed the draft as missing.

## Seen in the pass, not fixed
- **The "physical count" wording (Maple):** Go's repair of Crew handoff took two more rounds of applied findings (v9 to v11). The stage check and the claim check disagreed about whether "no physical count was performed" says more than the supplied facts.
- **The label range (Maple):** the claim check called the MRR-01 to MRR-48 labels "more than the supplied facts". They were written by the Inventory stage and approved there, not supplied by the user.
- **The three-stage count (Oak Hall):** the objective check reports the brief's "exactly three stages" as "Not verified" after the user added a fourth (L-476, still open).
