"""The options a decision puts to the user, read from the stage itself (12 Nov).

A reserved approval was one button, "Approve and resume". On one project the
stage laid out raising a salary cap or keeping it and said "Awaiting the user's
decision"; on another the approval read "I choose Option A or Option B (stating
which one)". Neither gave anywhere to say which. The tick recorded nothing about
the choice, the stage went on saying the decision was awaited, and Go asked the
same question again on the next stage.

One small model call reads the stage's text and returns the options it puts to
the user for that approval, each with the passage that states it. An option is
kept only when its passage is found in the text, and fewer than two that can be
traced is no choice at all. Any failure returns none: the card then shows the
plain approval and a box for the decision, so nothing is ever invented for the
user to press.

Whose choice it is (12 Nov, production pass). A proposal written for a client
offered that client "Option A" and "Option B"; its sign-off, "I approve this
proposal to send to the client", was shown those two as buttons, as if the
user were picking the client's package. Options a document offers its own
reader are the work, not the user's decision. So the call also says how the
approval is worded, and one that only signs the work off is never given
options: an English sign-off with no word of choosing in it is not even sent.
(Letting a sign-off keep options when the text "left the decision open" was
tried against the saved texts: it gave a brief's sign-off the later stage's
decision in two runs of three.)

An option that fails the user's own requirement (22 Nov, L-274). Sean's
warehouse test: after a quote change, Option A was $52,000 against a hard
$50,000 cap. The stage's table said "Ineligible: $2,000 over the cap", the
label even said "(over the $50,000 cap)", and A was still a button like B. He
pressed it, and it was recorded. Now the call also says which requirement the
text shows an option failing, with both passages copied; the option is kept
and marked, and the page explains it instead of offering it.
"""

from __future__ import annotations

import re

from pydantic import BaseModel, Field

from .deliverable_check import _found, _norm
from .llm_client import OpenRouterClient
from .project_context import context_block
from .schemas import PMInput

#: Reading a few options out of one stage does not need the default model.
OPTIONS_MODEL = "anthropic/claude-sonnet-5.5"

MAX_OPTIONS = 4
#: The most of a stage's text the call is shown. A decision stage is short; a
#: long one is read from its end, where the choice is usually put.
MAX_STAGE_CHARS = 24_000

OPTIONS_INSTRUCTION = (
    "A project stage is waiting for its user to give an approval, and the page can offer them buttons. "
    "Read the STAGE TEXT and list the options it puts to the user for THE APPROVAL, so each can be a button.\n\n"
    "An option is a course of action the text lays out for the user to choose between: for example "
    "\"Option A: approve the $2,400 carrier cost\" and \"Option B: move the two deadlines, no extra spend\". "
    "When the text frames the decision as approving a change or keeping things as they are, those are the two "
    "options. Include declining, deferring or \"neither\" only when the text itself offers it.\n\n"
    "For each option give:\n"
    "- label: the option as the user would say it, at most 18 words, using the text's own name for it "
    "(Option A, Option B) when it has one, with the figure or the name that tells it apart from the others.\n"
    "- quote: a passage copied exactly from the STAGE TEXT that states this option, 8 to 300 characters.\n\n"
    "Return no options when the text does not put a choice between alternatives to the user: an approval that "
    "only accepts or signs off the text as it stands (\"I approve this brief\", \"I accept this as final\") "
    "has none. Never write an option the text does not state, and never recommend one.\n\n"
    "WHOSE CHOICE IT IS. The user is the person who owns this project and gives THE APPROVAL. A document often "
    "offers options to someone else: a proposal offers its client two packages, a memo puts alternatives to a "
    "board, a letter gives its reader ways to reply. Those are the document's content and its reader's choice. "
    "They are not the user's decision, whoever THE AUDIENCE is: return no options for them. Options count only "
    "when the choice is the user's own and still open.\n\n"
    "AN OPTION THAT FAILS A REQUIREMENT. The user's own REQUIREMENTS are listed below (a budget cap, a "
    "deadline, a rule every option must meet). When the STAGE TEXT itself says or shows that an option fails one "
    "of them (\"Ineligible: $2,000 over the cap\", \"misses the December 18 go-live\"), give that option "
    "fails: {\"requirement\": the requirement copied exactly from REQUIREMENTS, \"quote\": the passage of the "
    "STAGE TEXT, copied exactly, that shows it fails it}. Otherwise leave fails out. Never test an option against "
    "a requirement yourself: only report what the text shows. Still list such an option.\n\n"
    "Also say how THE APPROVAL itself is worded, as approval_asks: \"choice\" when its own words have the "
    "user choose or decide something (\"I choose Option A or Option B\", \"I approve this decision on the "
    "cap\"); \"sign_off\" when it approves, accepts or releases the work as it stands (\"I approve this "
    "proposal to send to the client\", \"I accept this analysis\", \"I approve this brief as accurate\"). "
    "A sign-off has no options, whatever the text lays out.\n\n"
    "Return JSON only: {\"approval_asks\": \"choice\" or \"sign_off\", "
    "\"question\": the decision the user is asked to make, in one short sentence, or empty, "
    f"\"options\": [{{\"label\": \"...\", \"quote\": \"...\", \"fails\": {{\"requirement\": \"...\", \"quote\": \"...\"}} or omitted}}]}} "
    f"with at most {MAX_OPTIONS} options."
)


class DecisionOptionsRequest(BaseModel):
    inputs: PMInput
    #: The approval's own wording, as the checklist shows it.
    approval: str = Field(..., min_length=1, max_length=400)
    stage_label: str = Field(default="", max_length=300)
    #: The stage's current text.
    content: str = Field(default="", max_length=400_000)
    model: str = Field(default="", max_length=200)


class OptionFails(BaseModel):
    """A requirement of the user's that the stage's own text shows the option fails (L-274)."""

    #: The requirement, as the user gave it.
    requirement: str
    #: The passage of the stage's text that shows the option fails it.
    quote: str


class DecisionOption(BaseModel):
    label: str
    #: The passage of the stage's text that states it.
    quote: str
    #: Set only when both passages are found: the page then explains the option instead of offering it.
    fails: OptionFails | None = None


class DecisionOptionsResponse(BaseModel):
    #: The decision in one sentence; "" when the call gave none.
    question: str = ""
    options: list[DecisionOption] = Field(default_factory=list)


def _shown(content: str) -> str:
    text = content.strip()
    return text if len(text) <= MAX_STAGE_CHARS else text[-MAX_STAGE_CHARS:]


def requirements_of(inputs: PMInput) -> list[str]:
    """The user's requirements an option can fail: their requirement facts and the brief's constraints."""
    out = [f.statement.strip() for f in (inputs.facts or []) if f.kind == "requirement" and f.statement.strip()]
    if (inputs.constraints or "").strip():
        out.append(inputs.constraints.strip())
    return out


def build_options_prompt(req: DecisionOptionsRequest) -> tuple[str, str]:
    context = context_block(req.inputs)
    requirements = requirements_of(req.inputs)
    user = (
        f"OBJECTIVE: {req.inputs.objective}\n"
        + (f"THE AUDIENCE (who the work is written for): {req.inputs.audience}\n" if req.inputs.audience else "")
        + (f"CONSTRAINTS: {req.inputs.constraints}\n" if req.inputs.constraints else "")
        + ("REQUIREMENTS:\n" + "\n".join(f"- {r}" for r in requirements) + "\n" if requirements else "")
        + (f"\n{context}\n" if context else "")
        + f"\nTHE STAGE: {req.stage_label or '(unnamed)'}\n"
        f"THE APPROVAL: {req.approval}\n\n"
        f"STAGE TEXT:\n<<<\n{_shown(req.content)}\n>>>"
    )
    return OPTIONS_INSTRUCTION, user


def _fails(raw: object, content: str, requirements: list[str]) -> OptionFails | None:
    """Kept only with the requirement found among the user's and the passage found
    in the stage's text: an option is never withheld on a model's say-so alone."""
    if not isinstance(raw, dict) or not requirements:
        return None
    requirement = " ".join(str(raw.get("requirement") or "").split()).strip("\"“” ")[:300]
    quote = " ".join(str(raw.get("quote") or "").split()).strip("\"“”")[:300]
    if not _found(requirement, *requirements) or not _found(quote, content):
        return None
    return OptionFails(requirement=requirement, quote=quote)


def parse_options(result: object, content: str, requirements: list[str] | None = None) -> DecisionOptionsResponse:
    """An option stays only with its passage found in the stage's text; one
    option, or none, is not a choice. An approval that only signs the work off
    has none: a reply that does not say the approval asks for a choice is read
    as a sign-off. An option the text shows failing one of the user's
    requirements is kept and marked (L-274), so the page can say why it is not
    offered; it still counts as one of the options."""
    if not isinstance(result, dict):
        return DecisionOptionsResponse()
    if str(result.get("approval_asks") or "").strip().lower() != "choice":
        return DecisionOptionsResponse()
    kept: list[DecisionOption] = []
    seen: set[str] = set()
    for item in result.get("options") or []:
        if not isinstance(item, dict):
            continue
        label = " ".join(str(item.get("label") or "").split()).strip("\"“” ")[:160]
        quote = " ".join(str(item.get("quote") or "").split()).strip("\"“”")[:300]
        key = _norm(label)
        if not label or not key or key in seen or not _found(quote, content):
            continue
        seen.add(key)
        kept.append(DecisionOption(label=label, quote=quote, fails=_fails(item.get("fails"), content, requirements or [])))
        if len(kept) >= MAX_OPTIONS:
            break
    if len(kept) < 2:
        return DecisionOptionsResponse()
    question = " ".join(str(result.get("question") or "").split())[:300]
    return DecisionOptionsResponse(question=question, options=in_stage_order(kept, content))


# "Option B (Marquee Box Office)", "B. Marquee", "2) Footlights": the stage's own letter or number.
_OPTION_KEY = re.compile(r"^\W*(?:(?:option|choice|alternative|scenario)\s+([A-Za-z]|\d{1,2})\b|([A-Z]|\d{1,2})\s*[.):\-–—]\s)", re.I)


def _option_key(label: str) -> tuple[int, int] | None:
    m = _OPTION_KEY.match(label)
    if not m:
        return None
    key = m.group(1) or m.group(2)
    return (0, int(key)) if key.isdigit() else (1, ord(key.upper()))


def in_stage_order(options: list[DecisionOption], content: str) -> list[DecisionOption]:
    """The options as the stage lists them, never the model's order (9 Dec, a
    client's Riverside: B, A, C, read from the stage's recommendation table). By
    the stage's own letter or number when every option carries one; otherwise by
    where each option first appears in the stage's text. Sorting is stable, so
    an option found nowhere keeps its place after those that were."""
    keys = [_option_key(o.label) for o in options]
    if all(k is not None for k in keys) and len(set(keys)) == len(keys):
        return [o for _, o in sorted(zip(keys, options), key=lambda pair: pair[0])]
    text = _norm(content)

    def first_seen(o: DecisionOption) -> int:
        spots = [text.find(n) for n in (_norm(o.label), _norm(o.quote)) if len(n) >= 3]
        found = [i for i in spots if i >= 0]
        return min(found) if found else len(text) + 1

    return sorted(options, key=first_seen)


_SIGNS_OFF = re.compile(r"^\W*I\s+(?:approve|accept|agree|confirm|have\s+(?:read|reviewed|checked))\b", re.I)
_CHOOSING = re.compile(r"\b(?:choose|chosen|choice|select|decide|decision|which|options?)\b", re.I)


def plainly_signs_off(approval: str) -> bool:
    """An English sign-off with no word of choosing in it: "I approve this
    proposal to send to the client". Decided here, so it costs no call and no
    model can read a choice into it. Any other wording, in any language, is
    read by the call."""
    return bool(_SIGNS_OFF.search(approval)) and not _CHOOSING.search(approval)


async def decision_options(client: OpenRouterClient, req: DecisionOptionsRequest) -> DecisionOptionsResponse:
    if not req.content.strip() or plainly_signs_off(req.approval):
        return DecisionOptionsResponse()
    system, user = build_options_prompt(req)
    result, _usage = await client.generate_json(prompt=user, system=system, temperature=0, max_tokens=1200, model=OPTIONS_MODEL)
    return parse_options(result, req.content, requirements_of(req.inputs))


# --- A choice the document leaves open for the user (4 Dec, L-422) ------------------------------
#
# A client's Marsh Point and Granite Quay tests (3 Dec). Two signed sources disagreed on the pickup's
# dock and time; a schedule came out $410 over a hard cap. The handoff kept both pairs unconfirmed
# and asked "Which source governs: Source A or Source B?"; the plan laid out "A. Approve exception"
# and "B. Hold the cap". Each brief said "ask me which source governs", "ask for the budget
# decision". Go stopped instead on the document's own sign-off, "I approve this handoff as it
# stands", which approves the text with the choice still open, and never asked the choice. Above,
# a sign-off is never given options (a document's options are often its reader's), so the choice
# is read here on its own: it is asked only when the user's own words keep it for them, and the
# answer is recorded as the user's decision, never as the approval.

OPEN_CHOICE_INSTRUCTION = (
    "A project document has been written for its user, and the run is about to stop and ask the user to approve it. "
    "Before that, find whether the DOCUMENT leaves open a choice that is THE USER'S OWN to make, so it can be asked "
    "as a question with the options as buttons.\n\n"
    "It counts only when all three hold:\n"
    "1. The DOCUMENT says the choice is still open: pending, unconfirmed, awaiting a decision, a question put to "
    "the requester. Give pending: a passage copied exactly from the DOCUMENT that says so.\n"
    "2. The USER'S OWN WORDS (the objective, the constraints, the accepted facts, the stop conditions, all below) keep "
    "that choice for the user: \"ask me which source governs\", \"only the requester can approve a budget exception\", "
    "\"I decide the venue\". Give kept_by: that passage, copied exactly from THE USER'S OWN WORDS. When nothing there "
    "keeps it for the user, there is no choice to ask.\n"
    "3. The DOCUMENT itself lays out at least two options for it. For each give label (the option as the user would "
    "say it, at most 18 words, with the names, places, times or figures that tell it apart, in the document's own "
    "words) and quote (a passage copied exactly from the DOCUMENT that states the option, 8 to 300 characters).\n\n"
    "Not a choice to ask: approving or signing off the document itself; options the document offers its own reader or "
    "another party (a client's packages, a board's alternatives); a choice the document has already settled; work a "
    "person must still do (book, confirm, send). Never write an option the document does not state, never add "
    "\"neither\" or \"defer\" unless the document offers it, and never recommend one.\n\n"
    "AN OPTION THAT FAILS A REQUIREMENT. When the DOCUMENT itself says or shows that an option fails one of the "
    "REQUIREMENTS listed below, give that option fails: {\"requirement\": copied exactly from REQUIREMENTS, \"quote\": "
    "the passage of the DOCUMENT, copied exactly, that shows it}. Otherwise leave fails out. An option that is the "
    "exception THE USER'S OWN WORDS let them grant (approving spending above a cap that only they can lift) does not "
    "fail that requirement: granting it is the choice.\n\n"
    "question: the choice as one short direct question that names every option with what tells it apart, as the "
    "user would be asked it (\"Source A, Dock 2 at 10:00 a.m. Central, or Source B, Dock 4 at 2:00 p.m. Central?\").\n\n"
    "Return JSON only: {\"question\": \"...\" or \"\", \"pending\": \"...\", \"kept_by\": \"...\", "
    f"\"options\": [{{\"label\": \"...\", \"quote\": \"...\", \"fails\": {{...}} or omitted}}]}} with at most {MAX_OPTIONS} options, "
    "or {\"question\": \"\", \"options\": []} when there is no such choice."
)


class OpenChoiceRequest(BaseModel):
    inputs: PMInput
    stage_label: str = Field(default="", max_length=300)
    #: The stage's current text.
    content: str = Field(default="", max_length=400_000)
    #: The workflow's stop conditions, written from the user's request by the designer.
    stop_conditions: list[str] = Field(default_factory=list, max_length=8)
    model: str = Field(default="", max_length=200)


class OpenChoiceResponse(BaseModel):
    #: "" when the document leaves no choice of the user's open.
    question: str = ""
    options: list[DecisionOption] = Field(default_factory=list)
    #: The user's own words that keep the choice for them.
    kept_by: str = ""
    #: The document's words that say it is still open.
    pending: str = ""


def users_own_words(inputs: PMInput, stop_conditions: list[str]) -> list[str]:
    """What the user said, as the request carries it: the brief, their facts, and the stop
    conditions the designer wrote from their request. Never a stage's text."""
    out = [inputs.objective or "", inputs.constraints or "", inputs.output_format or ""]
    out += [f.statement for f in (inputs.facts or []) if f.statement.strip()]
    out += [s for s in stop_conditions if s.strip()]
    return [t for t in out if t.strip()]


def build_open_choice_prompt(req: OpenChoiceRequest) -> tuple[str, str]:
    requirements = requirements_of(req.inputs)
    facts = [f.statement.strip() for f in (req.inputs.facts or []) if f.statement.strip()]
    stops = [s.strip() for s in req.stop_conditions if s.strip()]
    user = (
        "THE USER'S OWN WORDS:\n"
        f"OBJECTIVE: {req.inputs.objective}\n"
        + (f"CONSTRAINTS: {req.inputs.constraints}\n" if req.inputs.constraints else "")
        + (f"FORMAT: {req.inputs.output_format}\n" if req.inputs.output_format else "")
        + ("ACCEPTED FACTS:\n" + "\n".join(f"- {f}" for f in facts) + "\n" if facts else "")
        + ("STOP CONDITIONS:\n" + "\n".join(f"- {s}" for s in stops) + "\n" if stops else "")
        + ("\nREQUIREMENTS:\n" + "\n".join(f"- {r}" for r in requirements) + "\n" if requirements else "")
        + f"\nTHE STAGE: {req.stage_label or '(unnamed)'}\n\n"
        f"DOCUMENT:\n<<<\n{_shown(req.content)}\n>>>"
    )
    return OPEN_CHOICE_INSTRUCTION, user


def parse_open_choice(result: object, content: str, own_words: list[str], requirements: list[str] | None = None) -> OpenChoiceResponse:
    """Kept only when the document's "still open" passage is found in it, the passage
    that keeps the choice for the user is found in the user's own words, and at least
    two options are found in the document. Anything less is no question."""
    if not isinstance(result, dict):
        return OpenChoiceResponse()
    pending = " ".join(str(result.get("pending") or "").split()).strip("\"“”")[:300]
    kept_by = " ".join(str(result.get("kept_by") or "").split()).strip("\"“”")[:300]
    question = " ".join(str(result.get("question") or "").split())[:300]
    if not question or not _found(pending, content) or not _found(kept_by, *own_words):
        return OpenChoiceResponse()
    options = parse_options({**result, "approval_asks": "choice"}, content, requirements).options
    if len(options) < 2:
        return OpenChoiceResponse()
    return OpenChoiceResponse(question=question, options=options, kept_by=kept_by, pending=pending)


async def open_choice(client: OpenRouterClient, req: OpenChoiceRequest) -> OpenChoiceResponse:
    if not req.content.strip():
        return OpenChoiceResponse()
    system, user = build_open_choice_prompt(req)
    result, _usage = await client.generate_json(prompt=user, system=system, temperature=0, max_tokens=1400, model=OPTIONS_MODEL)
    return parse_open_choice(result, req.content, users_own_words(req.inputs, req.stop_conditions), requirements_of(req.inputs))
