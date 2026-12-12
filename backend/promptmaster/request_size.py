"""How much process a request needs, decided from the request (11 Nov).

A client, 8 Nov: "'Build a plan with me' and 'Get a first draft' should
determine how someone starts, while the actual request determines the depth and
workflow. A small request should get a concise process with the checks it
needs. A substantial request should get the full treatment, whichever starting
button someone chooses."

Until then the button decided: "Get a first draft" was always one stage, and
every other way in was a designed workflow of at least three (his concise
screening memo got seven). One answer for both: `concise` is one written stage
with the final check, `standard` a short designed workflow, `full` a long one.

What code can tell from the words is a rule; the rest is one small model call.
An unusable answer is `standard`, never an error: sizing must not stop a start.
"""

from __future__ import annotations

import re
from typing import Literal

from pydantic import BaseModel, Field

from .llm_client import OpenRouterClient

Depth = Literal["concise", "standard", "full"]
_DEPTHS = ("concise", "standard", "full")

#: Reading one request does not need the default model.
SIZE_MODEL = "anthropic/claude-haiku-5.5"

#: The request as typed is enough to size it; a long brief is cut for the call.
MAX_SIZED_CHARS = 6_000

#: Words stated for the finished piece, at or under which it is one sitting, and
#: at or over which it is long work whatever else the request says.
CONCISE_WORDS = 800
FULL_WORDS = 6_000

_NUMBER = r"(\d{1,3}(?:,\d{3})+|\d+(?:\.\d+)?)\s*(k)?"
_WORDS = re.compile(_NUMBER + r"[\s-]*words?\b", re.I)
_PAGES = re.compile(_NUMBER + r"[\s-]*pages?\b", re.I)
_CHAPTERS = re.compile(r"\b(\d{1,3}|three|four|five|six|seven|eight|nine|ten|eleven|twelve)[\s-]+chapters?\b", re.I)
WORDS_PER_PAGE = 400

#: The request asks for the whole process by name (19 Nov, a client: "I explicitly
#: requested the full project workflow" and got the one-stage view, because the
#: staff announcement in it was to be "under 150 words").
_FULL_PROCESS = re.compile(
    r"\b(?:full|whole|entire)\s+(?:promptmaster\s+)?(?:project|workflow|process)\b"
    r"|\bbuild\s+(?:a|the)\s+(?:full\s+|whole\s+|staged\s+)?project\b"
    r"|\bstaged\s+workflow\b",
    re.I,
)
_LIST_ITEM = re.compile(r"^\s*(?:\d{1,2}[.)]|[-*\u2022])\s+\S", re.M)
_DELIVERABLES_LINE = re.compile(r"^\s*deliverables?\s*:\s*(.+)$", re.I | re.M)
_COUNT = r"\b(?:two|three|four|five|six|seven|eight|nine|ten|[2-9])\s+(?:[\w-]+,?\s+){0,3}?"
_SEVERAL = re.compile(
    _COUNT + r"(?:documents|deliverables|pieces|outputs)\b"
    # 28 Nov, Sean's Juniper: "Create and save two independently viewable versioned records" was one
    # piece (L-344). Named things count only when they are being made: "compare the two plans" is one memo.
    r"|\b(?:create|save|write|prepare|draft|produce|make|build|keep|deliver)\w*\b[^.\n]{0,40}?"
    + _COUNT + r"(?:records|reports|memos|notices|letters|schedules|plans)\b",
    re.I,
)
#: Records the brief keeps, versions or approves one by one (28 Nov, Sean's Juniper and Northline:
#: "two independently viewable versioned records", "approves both exact baseline versions", "four
#: independently openable, versioned records"). Each is its own stage with its own approval (L-344).
_SEPARATELY_APPROVED = re.compile(
    r"\bindependently\s+(?:[\w-]+,?\s+){0,2}?(?:versioned|viewable|openable|approved|saved|kept)\b"
    r"|\bseparate(?:ly)?\s+(?:[\w-]+\s+){0,2}?(?:approv\w*|version(?:s|ed)?|sign-?offs?)\b"
    r"|\beach\s+with\s+(?:its|their)\s+own\s+(?:[\w-]+\s+){0,2}?(?:approval|version(?:s|ing)?|sign-?off)\b"
    r"|\bapproves?\s+(?:both|each)\b"
    r"|\bfresh\s+approval\s+of\s+(?:that|the|each)\s+record\b",
    re.I,
)


class SizeRequest(BaseModel):
    #: What the user asked for, in their words.
    description: str = Field(..., min_length=1, max_length=60_000)
    #: Characters of documents attached at the start: a large brief is more to work through.
    attached_chars: int = Field(default=0, ge=0)
    #: Only what the request's words settle, with no reading: "Get a first draft" asks this, to
    #: send emails to a list to the Outreach workflow without waiting on a model (27 Nov).
    rule_only: bool = False


class SizeResponse(BaseModel):
    depth: Depth = "standard"
    #: One sentence the page can show.
    reason: str = ""
    #: "rule" when the request's own words decided it, "model" when a reading did.
    by: Literal["rule", "model", "default"] = "default"
    #: Emails to a list (26 Nov): the start uses the Outreach workflow as it stands.
    outreach: bool = False


def _amount(match: re.Match[str]) -> float:
    value = float(match.group(1).replace(",", ""))
    return value * 1_000 if match.group(2) else value


def stated_words(text: str) -> int | None:
    """The largest length the request states for the piece, in words, or None."""
    found = [_amount(m) for m in _WORDS.finditer(text)] + [_amount(m) * WORDS_PER_PAGE for m in _PAGES.finditer(text)]
    return int(max(found)) if found else None


#: Emails to a list (26 Nov): each one is short, but the work is the list, the research, approval and sending.
_OUTREACH = re.compile(
    # "Outreach" alone is a record's name as often as the work ("Candidate outreach", a recruiting
    # packet's "Outreach" draft): 28 Nov, Sean's Larkspur, Helix and Foxglove tests all pinned the
    # sending workflow for wording nobody may send (L-336). The work is outreach to someone.
    r"\b(cold[- ]e-?mails?|e-?mail campaign|mail ?merge|prospecting)\b"
    r"|\boutreach\s+(campaign|sequence|e-?mails?\s+to|to\s+(\d{1,4}|these|those|each|every|all|our|my|a list))\b"
    r"|\b(personal|personali[sz]ed|custom|individual|tailored)\s+(notes?|e-?mails?|messages?)\b[^.\n]{0,40}\b(to|for)\s+each\b"
    r"|\b(to|for|at)\s+each\s+(contact|company|person|lead|prospect|row|name|recipient|firm)\b"
    r"|\b(list|csv|spreadsheet|export|clay)\b[^\n]{0,120}\b(e-?mail them|write to (them|each)|reach out|personal notes?|send (them|it|each|out))\b"
    # "Email these 25 prospects", not "the emails these contacts sent me".
    r"|(?<!\bthe )(?<!\bmy )(?<!\bour )(?<!\bany )\be-?mails?\b[^.\n]{0,40}\b(\d{1,4}|these|those|all (of )?(the |my |our )?)\s*(prospects|leads|contacts|companies|firms|names|rows)\b"
    # 27 Nov pass: Sean's own words ("the right person at each of these companies … personalize each
    # email") and "Email these six test contacts" were read as one email.
    r"|\b(to|for|at)\s+each\s+of\s+(these|those|the|my|our)\s+(\w+\s+){0,2}(contacts|companies|people|leads|prospects|rows|names|recipients|firms)\b"
    r"|\bpersonali[sz]e\s+(each|every)\s+(e-?mail|note|message)\b"
    r"|\b(e-?mail|write to|reach out to|contact)\s+(these|those|each of|all of|every one of)\b[^.\n]{0,30}\b(prospects|leads|contacts|companies|firms|people)\b",
    re.I,
)


#: What says nothing will be sent (28 Nov, Sean; L-336): "nobody was authorized to contact
#: candidates", "Do not send or contact anyone", "outreach simulation … No actual sending",
#: "internal simulation". Wording for outreach that is never sent is a document, not outreach.
_SENDS_NOTHING = re.compile(
    r"\b(no ?(body|one)|none of (us|them))\s+(is\s+|are\s+|was\s+|were\s+)?(authori[sz]ed|allowed|permitted|cleared)\s+to\s+(contact|e-?mail|send|reach out)"
    r"|\b(no ?(body|one))\s+(may|can|should|will)\s+(contact|e-?mail|send|reach out)"
    r"|\b(do not|don'?t|never|must not|may not|should not|will not|won'?t)\s+(actually\s+)?(send|contact|e-?mail|reach out to)\b"
    r"|\bno\s+(actual\s+|real\s+)?(sending|contact(ing)?\s+(of\s+)?(candidates|anyone|people|contacts)|e-?mails? (are |will be )?sent)\b"
    r"|\bnot\s+(be\s+)?(authori[sz]ed|allowed|permitted|cleared)\s+to\s+(contact|send|e-?mail)"
    # Larkspur's own words: "No authorization to send or contact anyone."
    r"|\bno\s+(authori[sz]ation|permission)\s+to\s+(send|contact|e-?mail|reach out)"
    r"|\b(outreach|e-?mail|recruiting|recruitment)\s+simulation\b|\bsimulat(ed|ion)\s+(outreach|e-?mails?|campaign)\b"
    r"|\binternal\s+(exercise|simulation|drill)\b"
    r"|\bwording only\b",
    re.I,
)


def sends_nothing(text: str) -> bool:
    """The request says nothing will be sent and nobody contacted (L-336)."""
    return bool(_SENDS_NOTHING.search(text or ""))


def is_outreach(text: str) -> bool:
    """Emails to a list of people or companies: never the one-stage workflow. Not when the
    request says nothing is sent: then it is the wording, written and approved (L-336)."""
    return bool(_OUTREACH.search(text or "")) and not sends_nothing(text)


def asks_full_process(text: str) -> bool:
    """The request names the full project, workflow or process."""
    return bool(_FULL_PROCESS.search(text))


def several_deliverables(text: str) -> bool:
    """The request lists two or more deliverables: a stated length is then one piece's, not the work's."""
    line = _DELIVERABLES_LINE.search(text)
    if line and sum(1 for part in re.split(r"[;,]", line.group(1)) if part.strip()) >= 2:
        return True
    if re.search(r"\bdeliverables\b", text, re.I) and len(_LIST_ITEM.findall(text)) >= 2:
        return True
    return bool(_SEVERAL.search(text)) or separately_approved(text)


def separately_approved(text: str) -> bool:
    """The request keeps several records, each versioned or approved on its own (L-344)."""
    return bool(_SEPARATELY_APPROVED.search(text or ""))


#: An approval the request requires of a version (L-366, 29 Nov, Sean's Copper Fern: "Require my
#: explicit approval of the exact memo version at the final checkpoint" was sized concise, and the
#: one-stage workflow has no approval to give).
_REQUIRES_APPROVAL = re.compile(
    r"\b(?:require|requires|required|need|needs|needed|get|obtain|wait\s+for|stop\s+for|pause\s+for)\s+"
    r"(?:(?:my|our|the|an?|his|her|their|[A-Za-z][\w-]*(?:'s|’s))\s+){0,2}"
    # "Require my explicit human approval on the exact final version" (3 Dec, the client's Birch Room, L-400).
    r"(?:(?:explicit|written|formal|final|human|manual|personal|separate|own|express)\s+){0,3}(?:approval|sign-?off)\b"
    r"|^\s*approvals?\s+wanted\s*:\s*\S"
    r"|\b(?:approval|sign-?off)\s+(?:is|are)\s+(?:required|needed|mandatory)\b"
    r"|\bapproval\s+of\s+(?:the\s+)?exact\b"
    r"|\bexact[- ]version\s+approval\b"
    r"|\b(?:approval|sign-?off)\s+(?:at|before)\s+(?:the\s+)?(?:final\s+)?checkpoint\b",
    re.I | re.M,
)


def requires_approval(text: str) -> bool:
    """The request requires someone's approval of the work before it is done (L-366)."""
    return bool(_REQUIRES_APPROVAL.search(text or ""))


_COUNT = r"(?:one|two|three|four|five|six|seven|eight|nine|ten|\d{1,2})"
_NUM = {"one": 1, "two": 2, "three": 3, "four": 4, "five": 5, "six": 6, "seven": 7, "eight": 8, "nine": 9, "ten": 10}
# The same words as `stated-stages.ts` (L-441: "five separately actionable, clickable workflow stages", commas allowed).
_ADJ = (
    r"(?:separate(?:ly)?|clickable|saved|project|named|distinct|workflow|new|own|actionable|real|actual|individual"
    r"|independent|additional|extra|dedicated|standalone|explicit|proper),?"
)
_DISCUSSED = re.compile(r"^\s*Stages discussed:\s*(.+)$", re.I | re.M)
_LISTED = re.compile(
    r"\b(?:use|uses|using|with|has|have|in|into|needs?|keep|create)\s+(?:exactly\s+|only\s+|these\s+)?"
    rf"(?:({_COUNT})\s+)?(?:{_ADJ}\s+){{0,4}}stages\b([^:\n.]{{0,80}}):\s*([^\n]+?)(?:\.(?=\s|$)|\n|$)",
    re.I,
)
# "Stages: A, B, C." on a line of its own (8 Dec hand pass; `stated-stages.ts` HEADED).
_HEADED = re.compile(
    r"(?:^|(?<=[.!?][ \t]))[ \t]*(?:[-*•][ \t]*)?(?:the[ \t]+)?(?:(?:workflow|project|my|our)[ \t]+)?stages"
    r"(?:[ \t]+in[ \t]+order|[ \t]*\(in[ \t]+order\))?[ \t]*:[ \t]*([^\n]+?)(?:\.(?=\s|$)|\n|$)",
    re.I | re.M,
)
# "Four stages in this order: Object list, Draft labels, Lender clearance, Final handoff." (`stated-stages.ts` ORDERED,
# L-494: the client's Oak Hall brief as "Change it" rewrote it, with no verb before the count).
# "Use two stages, Screening Guide then Outreach Draft." (11 Dec, Silver Alder; L-524): read only when the count matches.
_COUNTED = re.compile(
    r"\b(?:use|uses|using|with|has|have|create|needs?|keep|make)\s+(?:exactly\s+|only\s+|just\s+)?"
    rf"({_COUNT})\s+(?:{_ADJ}\s+){{0,4}}stages\s*(?:,|—|–|-)\s*(?:in\s+(?:this|that)\s+order\s*,?\s*|namely\s+|first\s+)?"
    r"([^\n]+?)(?:\.(?=\s|$)|\n|$)",
    re.I,
)
_ORDERED = re.compile(
    r"(?:^|[.!?:]\s+|\n)[ \t]*(?:(?:the|use|uses|with)\s+)?(?:exactly\s+|only\s+)?"
    rf"({_COUNT})\s+(?:{_ADJ}\s+){{0,4}}stages\s+in\s+(?:this|the\s+following|that|the\s+same)\s+order\s*:\s*"
    r"([^\n]+?)(?:\.(?=\s|$)|\n|$)",
    re.I,
)
_SINGLE = re.compile(
    rf"\b(?:exactly\s+one|one|a\s+single|only\s+one)\s+(?:{_ADJ}\s+){{0,4}}stage\s+(?:called|named|titled)\s+"
    r"[\"“']?([A-Za-z][^\"”'.,;:\n]{1,40}?)[\"”']?(?=[.,;:\n]|\s+(?:with|and|that|which|for)\b|$)",
    re.I,
)


def _clean_label(raw: str) -> str:
    s = re.sub(r"\([^)]*\)", " ", raw)
    s = re.sub(r"[\"“”'‘’]", "", s)
    s = re.sub(r"^\s*(?:then|and|finally|lastly|first|next)\s+", "", s, flags=re.I)
    s = re.sub(r"[.;:!?]+$", "", s)
    return re.sub(r"\s+", " ", s).strip()


def _usable(label: str) -> bool:
    # A letter in any alphabet (L-482): an example's stages in Chinese or Arabic are kept too.
    return label[:1].isalpha() and len(label) <= 40 and len(label.split(" ")) <= 6


def _split_labels(listed: str, count: int | None) -> list[str]:
    parts = [p.strip() for p in re.split(r"\s*(?:›|→|->|>|,|;|\bthen\b)\s*", listed, flags=re.I) if p.strip()]
    if parts and re.search(r"\s+and\s+", parts[-1], re.I) and (len(parts) >= 2 or count == 2):
        parts = parts[:-1] + re.split(r"\s+and\s+", parts[-1], flags=re.I)
    return [x for x in (_clean_label(p) for p in parts) if x]


def stated_stages(text: str) -> list[str]:
    """The stages the request sets out itself, in order, as it names them (L-400, 3 Dec, the client's
    Cedar Span: "Use four stages in order: Objective, Step dates, Check dates, Schedule" opened a
    one-stage Quick answer). [] when it names none. `lib/workflow/stated-stages.ts` reads the same."""
    source = text or ""
    discussed = _DISCUSSED.search(source)
    if discussed:
        # The outline writes "Clearance facts: record the rule …": the name is before the colon or dash.
        names = (re.split(r"\s*:\s+|\s+[—–-]\s+", p)[0] for p in re.split(r"\s*(?:›|→|->|>)\s*", discussed.group(1)))
        labels = [x for x in (_clean_label(n) for n in names) if x]
        if labels and len(labels) <= 10 and all(_usable(x) for x in labels):
            return labels
    listed = _LISTED.search(source)
    if listed:
        count = None
        if listed.group(1):
            word = listed.group(1).lower()
            count = _NUM.get(word) or int(word)
        labels = _split_labels(listed.group(3), count)
        if labels and len(labels) <= 10 and all(_usable(x) for x in labels) and (count is None or count == len(labels)):
            return labels
    ordered = _ORDERED.search(source)
    if ordered:
        word = ordered.group(1).lower()
        count = _NUM.get(word) or int(word)
        labels = _split_labels(ordered.group(2), count)
        if 2 <= len(labels) <= 10 and all(_usable(x) for x in labels) and count == len(labels):
            return labels
    counted = _COUNTED.search(source)
    if counted:
        word = counted.group(1).lower()
        count = _NUM.get(word) or int(word)
        labels = _split_labels(counted.group(2), count)
        if 2 <= len(labels) <= 10 and all(_usable(x) for x in labels) and count == len(labels):
            return labels
    headed = _HEADED.search(source)
    if headed:
        labels = _split_labels(headed.group(1), None)
        if 2 <= len(labels) <= 10 and all(_usable(x) for x in labels):
            return labels
    single = _SINGLE.search(source)
    if single:
        label = _clean_label(single.group(1))
        if _usable(label):
            return [label]
    return []


STAGES_REASON = "The request sets its own stages: {}."


APPROVAL_REASON = "The request requires an approval of the version, which the one-step answer cannot record."
OUTREACH_REASON = "The request is emails to a list, each found, approved and sent."
SEVERAL_REASON = "The request asks for several records, each written, kept and approved on its own."


def size_by_rule(description: str) -> SizeResponse | None:
    """What the request's own words settle. None when they settle nothing.

    A length decides "concise" only for a request that is one piece: one that
    names the full process or lists several deliverables is read, and the full
    process is never concise (19 Nov).
    """
    text = description.strip()
    words = stated_words(text)
    chapters = _CHAPTERS.search(text)
    if chapters or (words is not None and words >= FULL_WORDS):
        said = f"{chapters.group(1)} chapters" if chapters else f"about {words:,} words"
        return SizeResponse(depth="full", reason=f"The request asks for {said}, which is long work.", by="rule")
    if is_outreach(text):
        # The Outreach workflow is used as it stands: nothing to size, so nothing to read (27 Nov).
        return SizeResponse(depth="standard", reason=OUTREACH_REASON, by="rule")
    stages = stated_stages(text)
    if stages:
        # The stages a request names are its workflow, however short each piece (L-400).
        return SizeResponse(depth="standard", reason=STAGES_REASON.format(", ".join(stages)), by="rule")
    one_piece = not asks_full_process(text) and not several_deliverables(text)
    if one_piece and words is not None and words <= CONCISE_WORDS:
        return SizeResponse(depth="concise", reason=f"The request asks for about {words:,} words, which is one sitting.", by="rule")
    return None


def at_least_standard(size: SizeResponse, description: str) -> SizeResponse:
    """A request for the full process is never the one-stage workflow, whatever a reading said."""
    if size.depth == "concise" and asks_full_process(description):
        return SizeResponse(depth="standard", reason="The request asks for the full project workflow.", by="rule")
    if size.depth == "concise" and is_outreach(description):
        return SizeResponse(depth="standard", reason=OUTREACH_REASON, by="rule")
    # Several deliverables are never the one-stage workflow (L-257 kept them off it only when
    # a "Deliverables:" line said so; 28 Nov, Sean's Juniper: two records, each approved on its
    # own, went into one document, L-344).
    if size.depth == "concise" and several_deliverables(description):
        return SizeResponse(depth="standard", reason=SEVERAL_REASON, by="rule")
    if size.depth == "concise" and stated_stages(description):
        return SizeResponse(depth="standard", reason=STAGES_REASON.format(", ".join(stated_stages(description))), by="rule")
    if size.depth == "concise" and requires_approval(description):
        return SizeResponse(depth="standard", reason=APPROVAL_REASON, by="rule")
    return size


SIZE_INSTRUCTION = (
    "Someone has asked an assistant for a piece of work. Say how much process the work needs, from the "
    "request alone. Judge the work, not how long the request is: a long brief can ask for a short memo.\n\n"
    "concise: one piece a capable person writes in one sitting and checks once. One email, a message, a "
    "short memo or note, a summary, an answer to a question, a one-page brief, a screen or assessment of "
    "one thing against a few stated criteria using only what was supplied, a short list, a rewrite of "
    "supplied text.\n\n"
    "standard: one deliverable that needs separate work before it is written, or a real review after: a "
    "report or proposal that has to be researched or analysed first, a plan with several parts that must "
    "agree, a decision document weighing several options with figures, a package of a few documents, "
    "two or more records each kept, versioned or approved on its own (even short ones), "
    "emails to a list of people or companies (outreach).\n\n"
    "full: long or many-part work. A book, a manuscript, a thesis, a long report in chapters, a study "
    "or investigation that runs over rounds, a programme of many documents.\n\n"
    "A request that says concise, brief, short or quick about the deliverable is concise unless it also "
    "asks for research, several documents or several rounds. If you are unsure between two, choose the "
    "smaller.\n\n"
    'Return JSON only: {"depth": "concise" | "standard" | "full", "reason": one short sentence saying '
    "what about the request decides it}."
)


def build_size_prompt(req: SizeRequest) -> tuple[str, str]:
    text = req.description.strip()[:MAX_SIZED_CHARS]
    attached = f"\n\nDOCUMENTS ATTACHED: about {req.attached_chars:,} characters of the user's own material." if req.attached_chars else ""
    return SIZE_INSTRUCTION, f"THE REQUEST:\n{text}{attached}"


def parse_size(result: object) -> SizeResponse:
    if not isinstance(result, dict) or result.get("depth") not in _DEPTHS:
        return SizeResponse(reason="The request could not be sized, so the usual process is used.")
    return SizeResponse(depth=result["depth"], reason=" ".join(str(result.get("reason") or "").split())[:240], by="model")


async def size_request(client: OpenRouterClient, req: SizeRequest) -> SizeResponse:
    ruled = size_by_rule(req.description)
    if ruled:
        return ruled
    if req.rule_only:
        return SizeResponse(reason="Not sized: only the request's own words were read.")
    system, user = build_size_prompt(req)
    try:
        result, _usage = await client.generate_json(prompt=user, system=system, temperature=0, max_tokens=200, model=SIZE_MODEL)
    except Exception:  # noqa: BLE001 — sizing never stops a start
        return SizeResponse(reason="The request could not be sized, so the usual process is used.")
    return at_least_standard(parse_size(result), req.description)
