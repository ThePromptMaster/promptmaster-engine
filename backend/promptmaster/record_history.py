"""The record a check's decision rests on (L-505, 11 Dec).

The client's Silver Alder: Outreach Variant A kept an approval history ("v1's wording was approved on 10 Dec at 12:26
UTC… v3's wording, approved at 12:42 UTC"), and every stage check called it unsupported, "no saved text of v3 is shown",
"No accepted fact gives the date of the v1 approval". The log held both approvals and every version; the check was
sent only the current text of the stages. The browser now sends each check of a stage the same record
(`lib/workflow/check-record.ts`): the stage's saved versions, every approval and decline with who gave it, on which
version and when, and the text of the earlier versions the work cites. This module puts it in a prompt with its rule.
"""

from __future__ import annotations

#: Blocks a request may carry.
MAX_HISTORY_ITEMS = 12
#: Characters of the record a prompt is given.
MAX_HISTORY_CHARS = 24_000

RECORD_RULE = (
    "THE RECORD above is the project's own log, kept by PromptMaster: each saved version of this stage with when it "
    "was saved, every approval and decline given on any stage with who gave it, on which version and when (UTC), and "
    "the saved text of the earlier versions this work cites. A statement about an earlier version, an approval or a "
    "decline is supported when THE RECORD shows it: never call it unsupported, unverifiable, invented or a "
    "contradiction because no fact, no supplied material or no stage's current text says it, and never ask for it to "
    "be removed for that reason. A statement that disagrees with THE RECORD (a wrong version number, time or wording) "
    "is a finding. Something THE RECORD does not show is judged as before."
)


def history_block(history: list[str] | None) -> str:
    """THE RECORD and its rule, or "" when there is none."""
    items = [h.strip() for h in (history or []) if h and h.strip()][:MAX_HISTORY_ITEMS]
    if not items:
        return ""
    body = "\n\n".join(items)
    if len(body) > MAX_HISTORY_CHARS:
        body = body[:MAX_HISTORY_CHARS] + "\n[The rest of the record is not shown here, for length. It exists.]"
    return f"THE RECORD:\n{body}\n\n{RECORD_RULE}"


def record_text(history: list[str] | None) -> str:
    """The record as one string, for code that holds a quote against it."""
    return "\n\n".join(h for h in (history or []) if h)
