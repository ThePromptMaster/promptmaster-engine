"""Whether the user's own words forbid sending the work (11 Dec, client QA, Silver Alder; L-521).

"Authorized to send stays No … Keep all records internal, do not send, share, or contact anyone." The share dialog
still offered a public link and Send now. The browser reads the same rule (`lib/workflow/send-authority.ts`) and
offers neither; `POST /api/share/send` reads it again from the brief, facts and version the request carries, and
refuses. Both are held to `tests/fixtures/send_authority_cases.json`. Code only, never a model.

A conditional ("do not send until the director approves") is not a ban: an approval decides that (L-450).
"""

from __future__ import annotations

import re
from dataclasses import dataclass
from typing import Literal, Sequence

CONDITIONAL = re.compile(r"\b(?:until|unless|before|without|except|once|after|pending|prior to)\b", re.I)
AUTH_NO = re.compile(
    r"\bauthori[sz]ed\s+to\s+(?:send|share)\b[^.\n]{0,24}?\b(?:no|false)\b|\bnot\s+authori[sz]ed\s+to\s+(?:send|share|distribute)\b",
    re.I,
)
AUTH_YES = re.compile(
    r"\bauthori[sz]ed\s+to\s+(?:send|share)\b[^.\n]{0,24}?\b(?:yes|true)\b|\bsending\s+is\s+(?:now\s+)?(?:authori[sz]ed|allowed|approved)\b",
    re.I,
)
_NOT = r"\b(?:do not|don'?t|never|must not|should not|may not|cannot|can'?t|is not to|are not to)\b"
_VERB = r"(?:send|share|distribute|publish)(?:ing)?"
_OBJECT = (
    r"(?=\s*(?:[,.;:)!]|$)|\s+(?:or|and|nor)\b|\s+(?:anything|any|it|this|them|out|externally|outside|to anyone|with anyone|anyone)\b"
    r"|\s+(?:the|these|those|this|that|any|our|my)\s+(?:drafts?|documents?|records?|memos?|versions?|files?|outputs?|deliverables?"
    r"|handoffs?|emails?|messages?|letters?|reports?|work)\b)"
)
FORBID = re.compile(_NOT + r"(?:[^.\n;]{0,60}?[\s,])?" + _VERB + _OBJECT, re.I)
NOTHING = re.compile(
    r"\bnothing\s+(?:is|will be|gets|may be|should be|must be|can be)\s+(?:sent|shared)\b|\bsend\s+nothing\b|\bno\s+(?:sending|distribution|send step)\b",
    re.I,
)
HEADING = re.compile(r"\bdo\s+not\s+(?:send|share|distribute)\b", re.I)
_HEADING_LINE = re.compile(r"^\s*(?:#{1,6}\s|\*\*[^*]+\*\*\s*$)")


@dataclass(frozen=True)
class SendBlock:
    quote: str
    source: Literal["brief", "fact", "version"]


def _sentences(text: str) -> list[str]:
    return [s.strip() for s in re.split(r"(?<=[.!?])\s+|\n+", text) if s.strip()]


def sending_said(sentence: str) -> Literal["blocks", "allows"] | None:
    """One sentence's verdict: it forbids sending, allows it, or says nothing about it."""
    if AUTH_YES.search(sentence):
        return "allows"
    if AUTH_NO.search(sentence):
        return "blocks"
    if CONDITIONAL.search(sentence):
        return None
    return "blocks" if FORBID.search(sentence) or NOTHING.search(sentence) else None


def _version_says(content: str) -> str | None:
    lines = (content or "").split("\n")
    for line in lines[:6] + [l for l in lines if _HEADING_LINE.match(l)]:
        if HEADING.search(line):
            return re.sub(r"^[#*\s]+|[*\s]+$", "", line).strip()
    return None


def sending_blocked(brief: Sequence[str], facts: Sequence[str] = (), content: str = "") -> SendBlock | None:
    """The newest fact that says anything about sending, else the brief, else the version's own heading."""
    for fact in reversed(list(facts)):
        said = [(s, v) for s in _sentences(fact) if (v := sending_said(s))]
        if said:
            s, v = said[-1]
            return SendBlock(s, "fact") if v == "blocks" else None
    block: SendBlock | None = None
    for s in _sentences("\n".join(b for b in brief if b)):
        v = sending_said(s)
        if v == "allows":
            return None
        if v == "blocks" and block is None:
            block = SendBlock(s, "brief")
    if block:
        return block
    heading = _version_says(content)
    return SendBlock(heading, "version") if heading else None
