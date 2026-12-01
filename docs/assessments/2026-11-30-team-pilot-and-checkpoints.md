# Team pilot and configurable checkpoints: what exists, what a first version needs

*30 November 2026. This answers the client's emails of 28 November ("customizable checkpoints") and 29 November ("team pilot follow-up on access, Go, and handoffs"; "business pilot with team workspaces, permissions, and handoffs"). He asked what the current build supports, what needs fixing and what has to be built to run one pilot with four accounts (admin, editor, approver, viewer), and to demonstrate one configurable checkpoint end to end. Nothing here is built yet: the client chose assessment and scope only for both.*

## What exists today

| Asked for | Today | Notes |
|---|---|---|
| A project's history stays with it; who changed what | Built | Every version records how it was made (you, Go, a restore). The timeline shows who approved which version (`approval_given`, L-377), Go's approvals as Go's, and declines (L-347). |
| v1 approved, v2 needs review, and the project, reader and print agree | Built (L-362–L-366, L-378) | The approval stays on v1, the stage reads Awaiting approval, and every view reads the same `recordStatus`. Checked by hand on production on 30 Nov. |
| Open the affected draft from Latest update; compare with the approved version | Built | Latest update names each record redone since a change and opens it at its heading (L-343). "What changed since v1, the version you approved" sits beside the approval (L-342). |
| Who owns the next step | Partly | Tasks carry an owner line, and "Owner: to confirm" now offers "Assign an owner" (L-384). There is no person to assign it to beyond the project's owner. |
| One reviewer sees an exact version by link | Built (L-348) | A review link pins one version. The reviewer answers on that version even after the draft moves on. A newer version needs its own sign-off. Answering needs a signed-in account matching the invited email. |
| Record which template version started a project; new versions go to new projects | Built | `projects.workflow_template_id` pins a published version. Templates are immutable once published. Folder copies remember their master (L-282). |
| Apply a template update to a running project, showing its impact first | Not built | Today a running project never changes template. A preview of what it would touch can reuse the change summary (L-277). |
| Workspaces, members, roles, invites, switcher, My work and Team projects | Not built | Every table is private to one person by design (row-level security on `user_id`, and composite owner keys on every child table). |
| Permissions across links, search, reader, exports, side chat and Go | Not built | Once membership exists, these follow from the database rules. The reader, exports and Go read only what the signed-in person can read. |
| Go routes work needing approval to the right person | Partly | Go stops for a reserved approval and names it (L-363). It cannot address a different person. |
| Offboarding: the company keeps the work; reassign open tasks and approvals | Not built | Today a project belongs to the person who made it. |
| Revoking access closes old direct links | Follows from membership | A link is only a project id. With membership rules, a removed member's link returns nothing. |

## What happens to an active Go run if the person who started it loses access

Go runs in the starting person's browser and writes as that person. Today nobody can lose access to their own project. With membership, a removed person's next write would be refused by the database. Go already stands down on a refused write and retries nothing (`standDown`, L-252). So the run stops at its next step, and nothing is saved after access is gone. A model call already in flight finishes and is billed, but its result is not saved. The pilot should test this deliberately with the viewer and editor removals the client describes.

## The smallest pilot

**What it covers:** one company workspace, four roles, shared projects, approval authority, offboarding and the four-account handoff test.

1. **Workspaces and members** (about 10–14 h). An `organizations` table, `memberships` (role per member), invites by email, and a switcher between personal and company work. "My work" lists projects and tasks assigned to me, and "Team projects" lists shared ones. A private draft in the company workspace says who can see it ("you and the company's admins").
2. **Permissions in the database** (about 16–22 h). A project gains an optional `organization_id`. Row-level security on projects and their children reads membership and role: viewer reads, editor writes, approver approves, admin administers.

   The composite owner keys stay. Children keep the project owner's `user_id`, and a member's write is checked against membership, not against being the owner. This is the part that must be right before anything else. The rules are tested in SQL for each role, the way the existing guards are.

3. **Approval authority** (about 6–8 h). A stage's reserved approval may name a role or a person. Ticking it, Go's card and the review link check that authority. Go's approval stop names who it is waiting for and appears in that person's "My work".
4. **Template publishing permission** (about 3–4 h). Only members with publishing rights can publish a new version of a shared template. Everyone else starts projects from it.
5. **Offboarding** (about 5–7 h). Removing a member keeps the company's projects, versions and history. An admin reassigns that person's open tasks and pending approvals, and the timeline records the reassignment.
6. **The four-account test, run by hand on production** (about 4–6 h). This also covers Go losing access mid-run and the viewer's old link.

**Total: about 45–60 hours.** This is in line with the 24 November estimate (single workspace with roles, 30–40 h, before approvals, offboarding and templates were added). Department groups, client review access and company-required checkpoints in templates are left out, but the permission model above has room for them: a role can later be scoped to a folder.

**Decisions needed before building:**
- Can a company admin read members' private drafts in the company workspace?
- Is the approver a role, or always a named person per stage?
- Does a member's model spend count against the company or the person?

## One configurable checkpoint, end to end

The client's first test: Go pauses at a configured point, shows the named reviewer the exact version and scope, and continues once that reviewer approves. A pending request keeps pointing at its version, a revised draft needs its own sign-off, and an approval for one use leaves an independent approval untouched.

**Already in place:**
- Go stops for reserved approvals and asks on the exact version (L-320, L-363).
- An approval stands for its version and is recorded with who gave it (L-362, L-377).
- A review link pins one version for one named reviewer (L-348).
- An approval can be declined on the version it was asked of (L-347).
- Separate approvals for different uses stay apart (Sable Transit, L-366).

**What a first version adds** (about 16–22 h, and less if the team pilot comes first, because "named reviewer" then means a member):
1. **Checkpoint settings on a stage:** pause here, or before an action such as sending outreach. Each says who decides and what the decision authorizes (its scope, in words). It is stored on the project's copy of the template, so a running project can have one without a new template version (as `stage_added` does today).
2. **Go pauses there,** sends the review link to the named reviewer, and waits. The request records the version, the scope and "what changed since the last approval".
3. **The reviewer's answer** records the approval on that version with its scope. A newer draft shows the request as "for v3; v4 is current" and needs its own request.
4. **The later trigger** (a material change to approved work, such as a figure crossing a threshold) reuses the change check that already reopens stages. It belongs to a second step.

A demonstration could run on the Sable Transit material: a checkpoint before the poster is used for publishing, reviewed by a named approver, while the training and lobby approvals stand.
