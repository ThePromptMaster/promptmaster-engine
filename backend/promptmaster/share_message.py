"""Share or hand off (the client's 6 Dec emails 11 and 12; L-484).

The message that goes with one saved version: its subject and body, written from the purpose the user chose, the
version, what changed since a version the recipient already has, and the approvals on record. One model call; it
writes nothing to the project, and it never searches the web: a message about the record says only what the
record holds.

Approval and permission to send are kept apart (the client: "approved isn't the same as OK to send"). The message
states an approval only when it is listed as on record, and never that the user approved sending it.
"""

from __future__ import annotations

from typing import Literal

from pydantic import BaseModel, Field

from promptmaster.llm_client import OpenRouterClient
from promptmaster.source_access import addresses_in, without_foreign_links

Purpose = Literal["deliver", "decide", "update", "correct"]

MAX_VERSION_CHARS = 30_000

SYSTEM = (
    "You write a short, plain email that goes with one saved version of a document. You state only what the "
    "record you are given says: never an approval that is not listed as on record, never a decision, date, figure "
    "or name that is not in it, and never that the sender approved sending it. You add no link the user did not give."
)

PURPOSES: dict[str, str] = {
    "deliver": (
        "Deliver this version. Say what it is and which version it is, and that it is the version to use. "
        "Do not summarise every section: two or three lines on what it covers are enough."
    ),
    "decide": (
        "Ask the recipient for a decision on this version. Say plainly what is asked of them, using the question "
        "given; say which version it is about; say what they should reply with."
    ),
    "update": (
        "Bring the recipient up to speed. Say what this version is, what changed (from WHAT CHANGED, if given) and "
        "what, if anything, is still open. No more than the record says."
    ),
    "correct": (
        "Correct something the recipient already received. Say which version they have, which version replaces it, "
        "and exactly what changed between the two (from WHAT CHANGED): say each change once, plainly. Say which "
        "version to use now. Do not apologise at length."
    ),
}


class ShareDraft(BaseModel):
    subject: str = Field(default="", max_length=200)
    body: str = Field(default="", max_length=6_000)


class Approval(BaseModel):
    #: "Draft notice v4", as the page names it.
    record: str = Field(default="", max_length=200)
    #: The approval's own words: "I approve this notice for the door".
    approval: str = Field(default="", max_length=400)
    #: "you" for the user, or the person a review answer names.
    by: str = Field(default="", max_length=120)


def build_share_prompt(
    *,
    purpose: Purpose,
    project_title: str,
    version_label: str,
    version_text: str,
    recipient_name: str,
    sender_note: str,
    question: str,
    changes: list[str],
    approvals: list[Approval],
    pending: list[str],
    link: str,
    received_label: str,
) -> str:
    """The prompt for the message. Asserted on in tests, never the model's output."""
    on_record = (
        "\n".join(f"- {a.record}: \"{a.approval}\" — approved by {a.by or 'the user'}" for a in approvals)
        if approvals
        else "- none. Do not say this version is approved."
    )
    parts = [
        f"PROJECT: {project_title.strip() or '(untitled)'}",
        f"THE VERSION THIS MESSAGE GOES WITH: {version_label.strip()}",
        f"WHAT YOU ARE ASKED TO DO: {PURPOSES[purpose]}",
        f"TO: {recipient_name.strip()}" if recipient_name.strip() else "TO: (no name given: open without a name)",
        f"THE QUESTION TO ASK: {question.strip()}" if purpose == "decide" and question.strip() else "",
        f"WHAT THE RECIPIENT ALREADY HAS: {received_label.strip()}" if received_label.strip() else "",
        ("WHAT CHANGED:\n" + "\n".join(f"- {c}" for c in changes)) if changes else "",
        "APPROVALS ON RECORD (state no other):\n" + on_record,
        ("NOT YET DECIDED (say each is still open if you mention it):\n" + "\n".join(f"- {p}" for p in pending)) if pending else "",
        (
            f"THE LINK, which always opens {version_label.strip()} exactly, even after later versions: {link}\n"
            "Put it on a line of its own, and say it opens that exact version."
        )
        if link
        else "There is no link: do not mention one.",
        f"THE SENDER'S OWN NOTE (use it; do not contradict it): {sender_note.strip()}" if sender_note.strip() else "",
        "THE VERSION'S TEXT:\n<<<\n" + version_text[:MAX_VERSION_CHARS] + "\n>>>",
        (
            'Return JSON: {"subject": "...", "body": "..."}. The body is plain text with line breaks, at most 180 '
            "words, and ends without a signature: the sender adds their own. Write in the language of the version's text."
        ),
    ]
    return "\n\n".join(p for p in parts if p)


async def draft_share(client: OpenRouterClient, model: str | None, prompt: str, link: str) -> tuple[ShareDraft, dict[str, int]]:
    data, usage = await client.generate_json(prompt=prompt, system=SYSTEM, temperature=0.4, model=model, max_tokens=1200)
    raw = ShareDraft.model_validate({"subject": str(data.get("subject") or "")[:200], "body": str(data.get("body") or "")[:6_000]})
    # Compared as `without_foreign_links` compares: a review token has capitals, and the raw link never matched (8 Dec, L-484).
    allowed = addresses_in([link]) if link else set()
    return ShareDraft(subject=without_foreign_links(raw.subject, allowed).strip(), body=without_foreign_links(raw.body, allowed).strip()), usage
