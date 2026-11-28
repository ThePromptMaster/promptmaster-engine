# Changes from another system (L-349)

Sean, 28 Nov: "Say a supplier delivery date moves in an ERP. Could PromptMaster take in that change,
show where it came from, and flag the launch plan and sign-off that relied on the old date? … Can the
current project record already connect an incoming source change to the affected versions and
approvals? Or is there something we should capture now so a connector can do that later?"

## What happens today

A change from another system is recorded in the project's Facts panel with **Record a change from
another system**: the system, the record, the field, the value before and after, and the day it was
read. It becomes one of the user's facts (`lib/workflow/source-change.ts`):

> ERP PO-4471: Supplier delivery date changed from 3 Dec to 10 Dec (read from ERP on 2026-11-28).

with `source_ref`:

| key | example | |
|---|---|---|
| `via` | `source_system` | marks the fact as read from another system |
| `system` | `ERP` | shown on the fact as "read from ERP" |
| `record` | `PO-4471` | the record's id in that system; read as an id (`sourceIds`) |
| `field` | `Supplier delivery date` | |
| `previous` | `3 Dec` | the value before |
| `value` | `10 Dec` | the value now |
| `observed_on` | `2026-11-28` | when it was read |
| `key` | `erp\|po-4471\|supplier delivery date\|10 dec` | a repeat read of the same change is not recorded twice |

From there it is an ordinary change to the facts:

- the fact that held the old value is **superseded** (a new row, the old one retired), so nothing reads both;
- the change check (`use-brief-change`) judges which finished records relied on the old value and
  reopens them; a record that cites `PO-4471` is reopened by the id alone (L-316);
- the **Latest update** card shows the fact's line, which names the system and the record, and the
  records being redone;
- an approval given on a version that used the old value is asked again on the new version, and the
  stage's "What changed since v1" compares the approved text with the current one; each version records
  the facts it used (`artifact_versions.inputs_used`, L-281), so the version an approval rests on can be
  read back with the value it used.

## What a connector sends later

A read-only connector needs nothing new in the project record: it writes the same fact, with the same
`source_ref`, through the same supersede path, as the user's own word that the system says so. Two
things are left to decide when one is built:

1. **Who the fact is from.** Today it is the user's (`accepted_by = 'user'`): they typed it. A connector
   writing on its own would need its own provenance (a new `source_kind`, and probably a confirmation step
   before it reopens approved work), so that a system's value is not mistaken for the user's decision.
2. **Which records it watches.** The connector reads records the project names (`PO-4471`); the ids in
   the facts and the stage texts are the list. A change to a record nothing names is not recorded.

Connected accounts today (Gmail, Calendar, Drive, Outlook, OneDrive, Salesforce, HubSpot; L-201, L-241)
are read on request and keep no record id on what they bring in; keeping the provider's id on those
items is the first step if one of them becomes the source of such changes.
