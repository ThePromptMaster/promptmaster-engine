# Team folders: what exists, what a first version needs

Sean, 8 Dec: "giving teams access to each other's folders and some folders only the user can see, and there is an admin, so like a worker/team way of using PromptMaster or you can use it solo."

Assessed only, nothing built (decision of 9 Dec). This is the first slice of the team pilot set out on 30 Nov (`2026-11-30-team-pilot-and-checkpoints.md`), reduced to folders, visibility and one admin role.

## Short answer

- **Solo stays exactly as it is.** A person with no organisation sees what they see today.
- **First version:** an organisation with admins and members, invites by email, and two kinds of folder: shared with the team, or private to its owner. A project's access follows its folder.
- **Estimate: about 30–40 hours.** Most of it goes into the database rules, because every project table is keyed to one owner today. The 30 Nov estimate (45–60 h) also covered approval authority, template publishing rights and offboarding with reassignment. Those can follow on top of this slice.

## What exists today

- **Every row belongs to one person.** About 30 tables carry `user_id`, and their row-level security reads `auth.uid() = user_id`: projects, folders, versions, events, facts, sources, tasks, files, usage, reviews and outreach. 134 policy clauses in the migrations read it that way.
- **Children carry the owner.** Project children (`artifacts`, `artifact_versions`, `workflow_events`, `project_facts`, `project_tasks`, `review_requests` and others) have a composite foreign key on `(project_id, user_id)` into `projects (id, user_id)`. It stops a row being parented into another person's project even from a service-role client (CLAUDE.md, "Supabase Schema"). It also means a second person cannot write a row into a project today, even if a policy let them read it.
- **Folders** (`project_folders`) are a person's own, five deep. Their rules and documents already carry down to everything below (L-279). A workspace is only wording (`layout`, L-287).
- **People outside an account** can already read and answer one version through a review or share link (L-348, L-484). That is per version, not per folder.
- **Go runs in the browser** under the signed-in person's session, so whatever the database lets that person do is what Go can do. Connected accounts (Gmail, Drive, CRM) stay per person in Composio and are never shared.

## The first version

1. **Organisations and members** (about 6–8 h).
   - Tables `organizations` and `memberships`, with role `admin` or `member`.
   - Invites by email, accepted when that address signs in.
   - A switcher between "My work" and the organisation.
   - The person who creates the organisation is its first admin, and an organisation always keeps one admin.
2. **Folder visibility** (about 4–6 h).
   - `project_folders.organization_id` (null for solo) and `visibility` (`team` or `private`).
   - A project's access follows its folder, so moving a project between folders changes who can see it.
   - The folder list labels each one: "Team", or "Only you".
3. **One access rule, used by every policy** (about 12–16 h).
   - `can_read_project(project_id)` and `can_write_project(project_id)`: security definer, stable, read by every policy on projects and their children.
   - A team folder is open to members to read and write, and to admins. A private folder is open to its owner only.
   - **The composite key changes:** children keep `project_id`, and record who wrote the row as `actor_id`. The cross-project guarantee moves into the access rule and a trigger that checks the row's project matches its parent's.
   - This step carries the most risk: each of the ~30 tables needs its policies rewritten and tested, and the migration must apply against an empty database.
4. **Admin** (about 3–4 h).
   - Invite and remove members, change roles, and see and move every team folder.
   - Removing a member keeps the organisation's projects. Their private folders stay theirs (see question 1).
5. **The four-account test on production, by hand** (about 4–6 h).
   - The four accounts: an admin, two members and a solo user.
   - Each sees exactly what the rule says: team folders, private folders, a moved project, a removed member, Go running for a member, and a review link opened by someone outside.

## What stays per person

- Model usage and its cost (`model_usage`) are recorded against the person whose session made the call. An organisation total would be a read across members for admins, through a route like `/api/admin/overview`, never a wider policy (see question 2).
- Connected accounts, presets, roles and the side chat's history.
- Approvals: any member who can write the project can give one. Naming who must approve is the 30 Nov "approval authority" step (about 6–8 h), not part of this slice.

## Questions for Sean before building

1. Can an admin open a member's private folder, or is "only you" absolute?
2. Who pays for model use in a team: each member's own budget, or the organisation's?
3. When a project moves from a team folder to a private one, should people who already opened it lose it at once?
4. Should anyone with the organisation's email domain join automatically, or only by invite?
5. Should a member be able to make a top-level team folder, or only admins?
