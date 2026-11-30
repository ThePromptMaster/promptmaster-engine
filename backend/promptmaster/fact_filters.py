"""What may be recorded as an accepted fact, checked in code.

Two paths offer facts for recording: a chat reply's "Record these facts"
(`reply_actions.parse_record_facts`) and a revision's own fact changes
(`revision_facts`). Until 17 Oct only the first had these filters, so a
revision's "Apply and update 6 facts" carried "other information remains
unchanged", an instruction about handling the request, and a person's request
stored as a requirement (Sean, 15 Oct, HARBOR). One module, both paths.
"""

from __future__ import annotations

import re

_NUMBER = re.compile(r"\d[\d,]*(?:\.\d+)?")
_WORD = re.compile(r"[a-zA-Z]{4,}")


def from_user(statement: str, user_text: str) -> bool:
    """A fact to record must be the user's: every figure in it appears in what
    the user wrote, and, without figures, most of its words do. A model that
    "records" a figure from its own answer is the stale-evidence problem in
    another form."""
    q = user_text.lower().replace(",", "")
    numbers = [n.replace(",", "") for n in _NUMBER.findall(statement)]
    if numbers:
        return all(n in q for n in numbers)
    words = [w.lower() for w in _WORD.findall(statement)]
    return bool(words) and sum(w in q for w in words) >= max(1, (len(words) + 1) // 2)


#: "All other facts and approvals remain unchanged": a sentence that records
#: nothing. SUMMIT stored it four times over (Sean, 14 Oct).
FILLER = re.compile(
    r"^(?:all |everything |any )?(?:other|else|remaining|the rest of the)\b[\w\s,/&-]*?\b"
    r"(?:remain|remains|stay|stays|is|are)\s+(?:unchanged|the same|as (?:before|they were|it was))\b",
    re.I,
)
#: How to handle this one request, addressed to the assistant: "Before
#: recording anything or revising documents, explain the conflict…" became a
#: standing requirement in SUMMIT (Sean, 14 Oct, email 5).
PROCESS = re.compile(
    r"^(?:please\s+)?(?:before (?:you |recording|revising|updating|changing|doing|making|we )|"
    r"first,? (?:explain|calculate|check|tell|show|list)|"
    r"(?:do not|don't|don’t) (?:record|revise|update|change|edit) (?:anything|the|any|yet)|"
    r"wait (?:before|until)|for now,? (?:do not|don't|just)|"
    r"(?:explain|calculate|identify|tell me|show me)\b.*\bbefore (?:recording|revising|updating))",
    re.I,
)
#: Someone in the project asking for something: a fact about a request.
REQUEST = re.compile(r"\b(?:asks?|asked|requests?|requested|suggests?|suggested|proposes?|proposed|wants?|would like)\b", re.I)
#: "This supersedes the proposed 100 hours": the word names the earlier
#: figure, not a request someone is making. It made the CEO's authorization a
#: request in Ridgeway (Sean, 18 Oct, email 9).
_NAMING_EARLIER = re.compile(
    r"\b(?:the|a|an|its|their|his|her|earlier|original|originally|previously|initially|first)\s+"
    r"(?:proposed|requested|suggested)\b",
    re.I,
)
#: An authority granting something: "The CEO authorizes…", "Elena approved…",
#: "the board signed off on…". Granting, not asking.
APPROVAL = re.compile(
    r"\b(?:authori[sz]es|authori[sz]ed|approves|approved|signs? off|signed off|grants|granted|sanctions|sanctioned)\b",
    re.I,
)
#: …unless the sentence says it was not granted, or only asks for it:
#: "has not approved", "treat $46,000 as approved", "asks the board to approve",
#: "once approved", "pending approval".
_NOT_GRANTED = re.compile(
    r"\b(?:not|never|no longer|yet to be|to be|be|as|once|if|until|unless|when|pending)\s+"
    r"(?:\w+\s+)?(?:authori[sz]ed|approved|signed off|granted|sanctioned)\b"
    r"|\b(?:unapproved|unauthori[sz]ed)\b"
    r"|\b(?:asks?|asked|requests?|requested|wants?|seeks?|sought)\b[^.;]*\b(?:approv|authori[sz]|sign)",
    re.I,
)


#: "The existing training rules remain unchanged", "Keep the review date as it
#: was": a statement that something stays as recorded. Without a figure it
#: adds nothing the record does not already hold, so it is not a new fact or a
#: requirement (18 Oct, production pass: REEF stored "All existing dependency
#: and duration rules remain unchanged" as a requirement).
UNCHANGED = re.compile(
    r"\b(?:remain|remains|stay|stays|is|are|was|were)\s+(?:unchanged|the same|as (?:before|they were|it was|is))\b",
    re.I,
)
KEEP_AS_IS = re.compile(
    r"^(?:please\s+)?(?:keep|leave|retain)\b.*\b(?:as (?:it|they) (?:was|were|is|are|stands?)|as (?:before|is)|unchanged|the same)\W*$",
    re.I,
)
#: "All other facts remain unchanged except that the launch is November 24":
#: only the change after "except" is a statement worth recording.
_EXCEPT = re.compile(r"\b(?:remain|remains|stay|stays|is|are)\s+(?:unchanged|the same)\s*,?\s+except\s+(?:that\s+|for\s+)?", re.I)


def the_change(statement: str) -> str:
    """A statement less any "everything else is unchanged, except that" preface."""
    m = _EXCEPT.search(statement)
    if not m:
        return statement
    rest = statement[m.end():].strip()
    return rest[:1].upper() + rest[1:] if rest else statement


def records_nothing(statement: str) -> bool:
    """Filler, a statement that something stays as recorded, or an instruction
    about how to handle this request: never a fact."""
    if FILLER.search(statement) or PROCESS.search(statement):
        return True
    no_figure = not _NUMBER.search(statement)
    return no_figure and bool(UNCHANGED.search(statement) or KEEP_AS_IS.search(statement))


#: Words that, right before "approved", make it describe the thing after it: "the
#: approved plan", "its approved budget", "the exact approved Friday version",
#: "the previously approved draft". Nobody is granting anything there (28 Nov, a
#: client's Juniper test: "Preserve the exact approved Friday 9 a.m. at Dock 2
#: version in history" was offered as an approval "Approved by the exact").
_DESCRIBING = frozenset(
    """the a an this that these those its their his her our your my each both any every no
    exact same original originally previous previously already earlier current currently last
    latest final initial revised updated prior old new newly recently fully once still""".split()
)
#: What an approver never is: a describing word, or an instruction about a version ("Preserve the …").
_NOT_AN_APPROVER = _DESCRIBING | frozenset({"preserve", "keep", "retain", "restore", "use", "leave", "show", "record", "save"})


def _granting(statement: str) -> list[re.Match[str]]:
    """The approval verbs in the statement that grant something: not those that only
    describe the noun after them."""
    out = []
    for m in APPROVAL.finditer(statement):
        before = re.findall(r"[A-Za-z']+", statement[: m.start()])
        if before and before[-1].lower() in _DESCRIBING:
            continue
        out.append(m)
    return out


def is_approval(statement: str) -> bool:
    """An authority granting something in so many words, and not a sentence
    that says it was refused, is pending, or is only being asked for. "The
    approved plan" grants nothing: the word only describes the plan."""
    return bool(_granting(statement)) and not _NOT_GRANTED.search(statement)


def is_request(statement: str) -> bool:
    """A request, suggestion or proposal by someone: recorded as a fact about it,
    never a requirement. An approval is never a request, and "the proposed 100
    hours" only names the figure an approval replaces."""
    if is_approval(statement):
        return False
    return bool(REQUEST.search(_NAMING_EARLIER.sub(" ", statement)))


#: Who grants it: the words before the verb ("The CEO", "Elena", "the board").
_APPROVER = re.compile(
    r"(?:^|[.;:]\s+)(?:[Tt]he\s+)?([A-Za-z][\w&'’ -]{0,58}?)\s+(?:has\s+|have\s+|formally\s+|now\s+)?"
    r"(?:authori[sz]es|authori[sz]ed|approves|approved|signs? off|signed off|grants|granted|sanctions|sanctioned)\b"
)


#: A form of "to be" before the participle: the sentence is passive.
_PASSIVE = frozenset({"is", "was", "are", "were", "be", "been", "being", "remains", "remain", "stays", "stay", "gets", "got", "now"})


def approver(statement: str) -> str:
    """The authority an approval names, as written: "CEO", "Elena", "board"; "" when none is named.
    "The exact approved version" names nobody: "exact" describes the version."""
    for m in _APPROVER.finditer(statement):
        name = " ".join(m.group(1).split())
        words = name.lower().split()
        if not words or words[-1] in _DESCRIBING or words[0] in _NOT_AN_APPROVER:
            continue
        # "The poster is approved for publishing": the passive names the thing approved, never
        # who approved it (L-366, 28 Nov, Sean's Sable Transit: "poster is" was given as approver).
        if words[-1] in _PASSIVE:
            continue
        return name
    return ""


def classify(statement: str, model_label: object = "", model_authority: object = "") -> tuple[str, str]:
    """("approval", who) | ("request", "") | ("fact", "").

    The code reads the verb first: an authority granting something is an
    approval, whatever the model said, and a request word makes it a request.
    The model's label only decides what the words do not: it can call a
    sentence a request (the safer reading), and an approval only when it names
    who granted it and the sentence grants something.
    """
    if is_approval(statement):
        return "approval", approver(statement) or " ".join(str(model_authority or "").split())[:80]
    if is_request(statement):
        return "request", ""
    label = str(model_label or "").strip().lower()
    if label == "request":
        return "request", ""
    return "fact", ""


def record_kind(kind: object, statement: str) -> str:
    """A requirement only when asked for and not a request; otherwise a fact."""
    return "requirement" if kind == "requirement" and not is_request(statement) else "fact"


#: The prompt rules that go with the code above, for every path that offers facts.
RULES = (
    "- Leave out filler such as \"all other facts remain unchanged\", \"the existing rules remain "
    "unchanged\" or \"keep X as it was\": they record nothing. From \"everything else is unchanged "
    "except that X\", record only X.\n"
    "- An instruction about how to handle THIS request (\"before recording anything, "
    "explain…\", \"don't revise yet\", \"first calculate…\") is not a fact or a "
    "requirement: never record it.\n"
    "- A request, suggestion or proposal by someone in the project (\"Luis asks to count "
    "those days\", \"Omar's note says to treat $46,000 as approved\") is recorded as a fact "
    "about the request, never as a requirement: nobody has approved it.\n"
    "- An authority granting something (\"The CEO authorizes up to 75 hours\", \"the board "
    "approved the budget\") is an approval, not a request, even where it replaces an earlier "
    "proposed figure. Say who granted it.\n"
)


# The labelled items a text names: "Option B", "Site 3", "Phase II" (L-270, 21 Nov,
# Sean, scanner: "The Option B vendor has corrected the training charge" was offered
# as Option A's and Option C's new charge too). The same pattern as
# `frontend/src/lib/workflow/item-labels.ts`: keep the two in step.
_NOT_HEADS = {
    "january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december",
    "jan", "feb", "mar", "apr", "jun", "jul", "aug", "sep", "sept", "oct", "nov", "dec",
    "monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday",
    "the", "and", "but", "for", "with", "from", "under", "over", "each", "every", "all", "both", "only", "not", "than", "this", "that",
    "about", "after", "before", "until", "since", "by", "at", "on", "in", "to", "of", "per", "via",
}
_ID = r"(?:[A-Z]|\d{1,3}|[IVX]{2,4})"
_LABEL = re.compile(rf"\b([A-Z][a-z]{{2,}})\s+({_ID}(?:\s*(?:,|and|&|or)\s*{_ID})*)(?![A-Za-z0-9])")


def _head(word: str) -> str:
    w = word.lower()
    return w[:-1] if len(w) > 4 and w.endswith("s") and not w.endswith("ss") else w


def item_labels(text: str) -> dict[str, set[str]]:
    """Each kind of item the text names, with its ids: "Option B" gives option → {B}."""
    out: dict[str, set[str]] = {}
    for m in _LABEL.finditer(text or ""):
        head = _head(m.group(1))
        if head in _NOT_HEADS:
            continue
        ids = [s.strip().upper() for s in re.split(r"\s*(?:,|and|&|or)\s*", m.group(2)) if s.strip()]
        out.setdefault(head, set()).update(ids)
    return out


def _speaks_of_every(text: str, head: str) -> bool:
    return re.search(rf"\b(?:all|each|every|both)\b(?:\s+(?:of\s+)?(?:the\s+)?(?:\w+\s+)?)?{head}s?\b", text, re.I) is not None


def _speaks_of_kind(text: str, head: str) -> bool:
    return _speaks_of_every(text, head) or re.search(rf"\b{head}s\b(?!\s+{_ID}(?![A-Za-z0-9]))", text, re.I) is not None


def about_another_item(statement: str, fact: str) -> bool:
    """The statement names an item of a kind the fact is about, and not the fact's
    own ("Option B's training …" against "Option A: … $6,000 training"), or the fact
    is about every item of that kind. A statement about every item is about them all."""
    said = item_labels(statement)
    if not said:
        return False
    theirs = item_labels(fact)
    for head, ids in said.items():
        if _speaks_of_every(statement, head):
            continue
        own = theirs.get(head)
        if own:
            if not ids & own:
                return True
            continue
        if _speaks_of_kind(fact, head):
            return True
    return False


#: A line that records the user's decision; the same pattern as `DECISION_LINE` in
#: frontend/src/lib/workflow/facts.ts.
_DECISION_LINE = re.compile(r"^(?:Decision:\s*)?Decided by the user\b", re.I)


def is_decision_line(fact: str) -> bool:
    """The user's record of what they chose (L-278). A statement never replaces it:
    a decision changes only when the user decides again."""
    return _DECISION_LINE.match((fact or "").strip()) is not None
