"""Is the objective met — judged from what the project holds, not from where
the workflow is (Sean, 6 Oct, "Second research test: Go reports objective met
despite an explicit blocker").

Go's "Objective complete" used to mean the last writing stage had text. A
research log that said the success criterion was "Not met", that no Hessian
had been computed, and that the work should pause for missing formulas was
non-empty, so the run ended "Objective met." This is the judgment that was
missing: one call, given the objective, the deliverable's text and what the
run actually executed, returns whether the objective is met, what blocks it,
and which work was performed versus only proposed.

Two guards in code, the same kind as `extract-figures` and `verify-sources`:
  - "met" needs a quote that occurs verbatim in the deliverable; without one
    it is "partly", never "met";
  - "performed" may name only steps the run really recorded; anything else
    the model calls done is moved to "proposed next".

Never an exit criterion: criteria stay pure functions (CLAUDE.md). This is
what Go must pass before it may say the objective is met.
"""

from __future__ import annotations

import re
from typing import Literal

from pydantic import BaseModel, Field

from .agent_actions import ACTIONS_BY_KEY
from .limits import clip_by_section
from .llm_client import OpenRouterClient
from .project_context import CHECK_CONTEXT_MAX, brief_lines, context_block
from .schemas import DataFileBrief, PMInput, format_data_files

#: The deliverable text a check reads. Until 5 Nov this was 40,000 characters,
#: the first and last 20,000, so a long document's middle chapters were never
#: judged. Past this limit each section keeps its opening (`clip_by_section`).
MAX_ASSESS_CONTENT = 120_000
MAX_BLOCKERS = 8
MAX_ITEMS = 12

BlockerKind = Literal["data_missing", "tool_missing", "source_missing", "needs_decision"]
Outcome = Literal["met", "not_met", "partly"]
Verdict = Literal["met", "not_met", "not_checked"]
MAX_CRITERIA = 12

_ASSESS_INSTRUCTION = (
    "You decide whether a PromptMaster project's OBJECTIVE is met, from what the "
    "project actually holds. Reaching the last stage of a workflow is not meeting "
    "the objective. A write-up that says the success criterion is not met, that a "
    "calculation was not performed, or that work should pause for missing inputs "
    "means the objective is NOT met, however complete the document looks. Judge "
    "the objective's own success criterion. List as blockers only concrete missing "
    "inputs or capabilities the text names. Separate work the RUN RECORD shows was "
    "performed from next steps that are only proposed. A finished report, plan or "
    "status pack meets an objective to produce it, even while the project it "
    "describes still has open work; that open work is not a reason it is unmet.\n\n"
    # 8 Oct production pass (TaskBoard): the objective said "stop and ask me
    # which date and price before drafting"; Go asked, the answer is an
    # accepted fact, and the check still called the objective unmet because
    # the deliverable was a draft rather than "a pause-and-ask".
    "An objective may say HOW the work is to be done as well as what it produces "
    "(\"ask me before drafting\", \"stop for my decision\", \"use only supplied facts\"). "
    "Such a requirement is met when the accepted facts or the run record show it was "
    "carried out — a decision the user recorded answers the question it required. Do "
    "not judge the finished deliverable against a step that belonged before it; judge "
    "the deliverable against what it was to contain. "
    # Q3a/Q3b (9 Oct): conditional results and AI passes do not stand in.
    "Where the objective asks for a result itself (a finding, a measurement, a proof), a result the "
    "deliverable labels as resting on an unverified assumption ('assumed, not verified', 'conditional "
    "on') does not meet it; nor does an AI pass where the objective requires people (independent human "
    "coders, participants, a laboratory measurement). "
    # 1 Nov (Sean, tattoo memo): "Distinguish completing a decision document from
    # executing the real-world decision or collecting future evidence." "A
    # conditional decision memo can finish while real-world evidence remains unknown."
    "Where the objective asks for a document that decides or recommends under uncertainty (a decision "
    "memo, a plan, a recommendation), a conditional recommendation that says what is unknown and what "
    "evidence would change it MEETS it. Collecting that evidence, and carrying out or authorising the "
    "decision, is future work the document recommends: list it under proposed_next, never as unmet or a "
    "blocker. "
    # 19 Nov (a client): "keep the existing requirement and finish the package with 'no vendor
    # currently confirmed to qualify'".
    "Where no option meets the user's supplied requirements, a document that says so, with what each "
    "option misses by and what would have to be confirmed, MEETS an objective to recommend, decide or "
    "select. Changing a supplied requirement so that an option qualifies is never proposed_next or unmet. "
    # 8 Nov (a client, an acquisition screen): this check asked for a margin failure to be
    # called "conditional on the undocumented one-time classification" of an item the user
    # had supplied as one-time, and the memo then said so.
    "That is for what is really unknown. A fact, figure or rule the user supplied is not an unverified "
    "assumption, and a result that a supplied rule and a supplied figure fix (a threshold missed, a limit "
    "exceeded) is not uncertain. A deliverable that calls such a result conditional, doubts the supplied "
    "fact, or says answers that leave the figure unchanged could reverse the result has misstated it: "
    "name correcting that under proposed_next. Never ask for a condition or a caveat of that kind to be added. "
    # 14 Oct (Sean, SUMMIT): Luis's request to count two testing days was
    # recorded as a requirement; the pack correctly refused it, and the check
    # called the objective unmet because the request was not carried out.
    "A request, suggestion or proposal made by someone in the project (\"Luis asks to count those "
    "days\", \"Omar proposes a budget increase\") is not a requirement of the objective, even when it "
    "is recorded as one. Never list it as a criterion to carry out. The deliverable handles it correctly "
    "when it reports the request and treats it as the accepted facts and approvals allow — declining or "
    "excluding it where it conflicts with them is correct, not a failure. "
    # 19 Oct (Sean, HARBOR): "The prompt allowed missing diligence evidence to
    # remain as limitations", and the run paused asking for that evidence.
    "When the objective, brief, constraints or accepted facts allow gaps to remain (\"missing evidence may "
    "remain as limitations\", \"note what is unknown\"), a gap of that kind is neither a blocker nor an unmet "
    "requirement: list it under \"limitations\", with \"allowed_by\" copied exactly from the words that allow it. "
    "\"needs_decision\" is only for a decision that changes what the deliverable concludes or commits someone to. "
    "How to word, place, round or label something is not the user's decision: name it under proposed_next. "
    # L-505 (11 Dec, a client's Marsh Point): v5 was approved, this check called a coordination step between two
    # suppliers "unmet" although nothing asked for one, and Go saved v6 with a condition the brief never gave.
    "Something is unmet only when the objective, the brief, the accepted facts or an approval on record asks for "
    "it, and you can say which. A step, check or safeguard you would add that none of them asks for (a "
    "coordination call, an extra review, a contingency) is a suggestion: name it under proposed_next, never as "
    "unmet, a contradiction or a blocker. "
    "Return JSON only."
)


class Blocker(BaseModel):
    need: str = Field(max_length=300)
    kind: BlockerKind = "data_missing"
    #: One question to the user that would supply it, in their terms (Sean, 13
    #: Oct, workshop: "PromptMaster left me figuring out what to provide next").
    ask: str = Field(default="", max_length=300)


class Limitation(BaseModel):
    """A gap the brief allows to remain, stated rather than waited for (19 Oct, HARBOR)."""
    item: str = Field(max_length=300)
    #: The brief's own words that allow it, verbatim.
    allowed_by: str = Field(default="", max_length=300)


class NextTask(BaseModel):
    """The next piece of work PromptMaster itself can carry out, when the
    objective is not met (25 Oct, Sean, quantum gravity: the report named the
    two-interval Rényi-2 calculation as the next executable task, said the
    missing PDFs did not block it, and the run stopped anyway)."""
    #: A stage title of a few words.
    title: str = Field(max_length=80)
    kind: Literal["write", "list", "check"] = "write"
    #: What to produce, as the stage's instruction.
    work: str = Field(default="", max_length=600)
    #: The blockers (by their `need`) this task cannot be done without; empty
    #: when it can be done now. A blocker it does not need blocks only the
    #: work that needs it.
    needs: list[str] = Field(default_factory=list, max_length=MAX_BLOCKERS)


class CriterionResult(BaseModel):
    """One requirement the check considered, with its verdict and basis (Sean,
    10 Oct, email 6.5: "The final verification should identify the saved
    artifact it assessed, the criteria considered, the results, and any
    remaining qualifications")."""
    requirement: str = Field(max_length=300)
    verdict: Verdict = "not_checked"
    #: Verbatim from the deliverable when "met"; else "" or why it could not be checked.
    basis: str = Field(default="", max_length=400)


class ObjectiveAssessment(BaseModel):
    outcome: Outcome
    #: One sentence: why.
    reason: str = Field(default="", max_length=600)
    #: Verbatim from the deliverable; required for "met".
    basis_quote: str = Field(default="", max_length=400)
    blockers: list[Blocker] = Field(default_factory=list, max_length=MAX_BLOCKERS)
    #: Work the run record shows was done, in the record's own words.
    performed: list[str] = Field(default_factory=list, max_length=MAX_ITEMS)
    #: Next investigations or steps named but not done.
    proposed_next: list[str] = Field(default_factory=list, max_length=MAX_ITEMS)
    #: Each requirement considered: the objective's parts, accepted requirements, constraints.
    criteria: list[CriterionResult] = Field(default_factory=list, max_length=MAX_CRITERIA)
    #: The model's own sentence when code overruled its "met" — kept for the
    #: record, never shown as the reason (11 Oct: "The objective is not met
    #: yet", followed by the model saying the brief satisfied the requirements).
    model_note: str = Field(default="", max_length=600)
    #: What was found unmet, by name: measured and carried-forward checks first.
    unmet: list[str] = Field(default_factory=list, max_length=MAX_CRITERIA + 30)
    #: Gaps the brief allows to remain: carried in the deliverable, never waited for.
    limitations: list[Limitation] = Field(default_factory=list, max_length=MAX_ITEMS)
    #: What the deliverable itself says people still have to do in the real world,
    #: in its own words (8 Nov): recorded beside the finished document, not waited for.
    open_actions: list[str] = Field(default_factory=list, max_length=MAX_ITEMS)
    #: A round check: nothing in this round is left for the user, and the stage
    #: that writes the deliverable comes next (19 Oct, HARBOR).
    ready_for_later_stage: bool = False
    #: The next executable task, when the objective is not met; None when there is none.
    next_task: NextTask | None = None
    #: How much of the text was shown to the check, in characters (5 Nov): said
    #: with the verdict, so a clipped read is not taken for a whole one.
    read_chars: int = 0
    total_chars: int = 0


class RunStep(BaseModel):
    action_key: str = Field(max_length=80)
    execution_label: str | None = Field(default=None, max_length=40)
    output: str = Field(default="", max_length=600)


def _clip(text: str) -> str:
    return clip_by_section(text, MAX_ASSESS_CONTENT)[0]


def build_assessment_prompt(
    inputs: PMInput,
    deliverable_label: str,
    content: str,
    steps: list[RunStep],
    success_criterion: str = "",
    failed_checks: list[str] | None = None,
    measured: list[str] | None = None,
    history: list[str] | None = None,
    known_versions: dict[str, int] | None = None,
    later_stage: str = "",
    data_files: list[DataFileBrief] | None = None,
    compared: list[ComparedSection] | None = None,
) -> tuple[str, str]:
    record = "\n".join(
        f"- S{i + 1}: {s.action_key} — {s.execution_label or 'no execution label'}"
        + (f" — {' '.join(s.output.split())[:200]}" if s.output.strip() else "")
        for i, s in enumerate(steps)
    ) or "- (no steps recorded)"
    user = (
        f"OBJECTIVE: {inputs.objective}\n"
        + (f"SUCCESS CRITERION, as set when the workflow was designed: {success_criterion}\n" if success_criterion.strip() else "")
        + (f"{brief}\n" if (brief := brief_lines(inputs)) else "")
        + (f"{context_block(inputs, limit=CHECK_CONTEXT_MAX)}\n" if context_block(inputs) else "")
        + (
            # 25 Oct (Sean, churn research): outcomes and fields already supplied
            # in an attached file were asked for again.
            "DATA FILES THE PROJECT HOLDS (attached; what they contain is supplied — a column listed here is never "
            "missing data):\n" + format_data_files(data_files) + "\n"
            if data_files else ""
        )
        + f"\nRUN RECORD (what the autonomous run actually did; execution labels are derived from what happened):\n{record}\n\n"
        f"--- THE DELIVERABLE: {deliverable_label} ---\n{_clip(content)}\n--- END ---\n\n"
        + (
            # 19 Oct (HARBOR): "Check v18 is not in the project" — it was; the
            # check was shown only the latest version of each stage.
            "SAVED VERSIONS IN THIS PROJECT (every one of them is in the project): "
            + "; ".join(f"{label} v1–v{n}" for label, n in known_versions.items()) + ".\n"
            if known_versions else ""
        )
        + (
            "EARLIER VERSIONS THE DELIVERABLE REFERS TO, with the decisions recorded on their rows:\n"
            + "\n".join(history) + "\n\n"
            if history else ""
        )
        + (
            # 28 Nov (Sean, Northline, L-329): "Final review couldn't compare v4's outreach
            # wording against approved Output v2." Code opened the version and compared.
            "COMPARED IN CODE WITH THE VERSION AN APPROVAL NAMES (line by line; authoritative — do not mark "
            "whether these sections were kept as approved \"not_checked\"):\n"
            + "\n".join(f"- {c.line}" for c in compared) + "\n\n"
            if compared else ""
        )
        + (
            f"THIS IS A ROUND CHECK, NOT THE FINAL ONE. The deliverable in its finished form is written by a later "
            f"stage, \"{later_stage}\", which has not run yet. Do not mark a requirement not_met, or name a blocker, "
            f"only because \"{later_stage}\" has not produced its part. Judge whether this work leaves anything that "
            f"only the user can supply.\n\n"
            if later_stage.strip() else ""
        )
        + (
            # C2 (8 Oct): what the project's own checks found still wrong. A
            # finding carried forward is still a finding (Sean, sequence test).
            "STILL UNMET, as the project's own checks recorded (measured in code, or carried forward "
            "unresolved by a review). Each one means the objective is NOT met unless the deliverable "
            "above plainly shows it is fixed:\n" + "\n".join(f"- {c}" for c in failed_checks) + "\n\n"
            if failed_checks else ""
        )
        + (
            # 11 Oct (survey brief): the check said the saved brief "exceeds 200
            # words" by its own count. What code measured is the count.
            "MEASURED IN CODE AND MET (" + COUNTING_RULE + "). These counts are authoritative: do not "
            "count again and do not mark these requirements not met:\n"
            + "\n".join(f"- {m}" for m in measured) + "\n\n"
            if measured else ""
        )
        +         "Return JSON: {\n"
        '  "outcome": "met" | "not_met" | "partly",\n'
        '  "reason": "one sentence",\n'
        '  "basis_quote": "a short passage copied exactly from the deliverable that shows the outcome",\n'
        '  "blockers": [{"need": "exactly what is missing — with the value or limit it must meet when the recorded figures give one", '
        '"ask": "one question to the user that would supply it", "kind": "data_missing|tool_missing|source_missing|needs_decision"}],\n'
        '  "performed": ["S1", "S3"],\n'
        '  "proposed_next": ["each next step or investigation for THIS project that the text names but the record does not show done"],\n'
        '  "criteria": [{"requirement": "one thing the objective, an accepted requirement or a constraint asks for", '
        '"verdict": "met" | "not_met" | "not_checked", "basis": "for met: a sentence copied exactly from the deliverable that shows it; '
        'otherwise why"}],\n'
        '  "limitations": [{"item": "a gap the brief allows to remain", "allowed_by": "the brief\'s words that allow it, copied exactly"}],\n'
        '  "open_actions": ["each thing the deliverable itself says people still have to do in the real world, copied exactly from it"],\n'
        '  "next_task": {"title": "a stage title of a few words", "kind": "write|list|check", '
        '"work": "what to produce, as an instruction", "needs": ["the need of each blocker above this task cannot be done without"]} or null\n'
        "}\n"
        # 25 Oct (Sean, quantum gravity): "An unfinished overall objective
        # shouldn't block executable work. Missing dependencies should block only
        # the tasks that require them."
        "When the objective is not met and the deliverable or the record names a next step PromptMaster itself can "
        "carry out — a calculation, an analysis, a derivation, a draft, a check — give the first one as next_task. A "
        "long-term objective is not met by one step; that is no reason to leave next_task empty. Put in its needs only "
        "the blockers it truly cannot be done without: a source or file the text says the step does not require is not "
        "one of its needs. next_task is null when the objective is met, or when every remaining step needs something "
        "only the user can supply.\n"
        # 10 Oct (Sean, emails 3 and 8): a heading is not evidence; a length you
        # cannot see (pages when printed) is not checked, and saying so is honest.
        # 13 Oct (Sean, workshop): "For 20 lunches within $240, clearly explain
        # that we need a confirmed price of $12 per person or less."
        "A blocker is actionable: where the recorded figures fix what the missing value must be, say so with "
        "the calculation (a confirmed lunch price of $12 per person or less: $240 approved / 20 attendees), "
        "and ask for exactly that value. Use only figures the record gives.\n"
        # 19 Oct (prod pass, FIELDGUIDE copy): the deliverable said the Final
        # review's rows were "not among the documents available", and the check
        # asked the user to paste rows the project already held.
        "A blocker is something only the user can supply from outside the project. Work already saved in this "
        "project — another stage's rows, findings or drafts — is never a blocker, even when the deliverable says it "
        "could not see it: mark the requirement \"not_met\" and name the work still to apply. A version or finding "
        "the deliverable names (\"Check v18 f4\") is in the project when SAVED VERSIONS lists it; what an accepted "
        "finding meant is in its own text.\n"
        "List each requirement separately in \"criteria\" — every part of the objective, every accepted "
        "requirement and constraint — at most 12. Mark one \"not_checked\" when the text alone cannot show it "
        "(how many pages it prints to, how it looks, anything outside the text). A heading is not a basis.\n"
        '"performed" lists ONLY step ids from the RUN RECORD whose execution label shows work was done.\n'
        # 17 Oct (Sean, FIELDGUIDE): follow-up questions about the fictional
        # practice candidate were listed as the project's unfinished work.
        # 7 Nov (training event test): "Please separate completion of the requested
        # document from readiness to execute its plan."
        '"open_actions" are the real-world tasks the document records as still to do: confirming, booking, hiring, '
        'sending, covering a shift. They do not make the document unfinished: a plan that says clearly what is still '
        'to be arranged meets an objective to produce that plan. Never list one as a blocker or as unmet, and never '
        'ask the user whether it has happened.\n'
        '"proposed_next" is the project\'s own open work. A next step written INSIDE fictional, sample, practice, '
        'training or exercise material (a role-play candidate\'s "next interview should test…", a case study\'s '
        'recommendations, a template\'s placeholders) is part of that material, not a step for this project: '
        'never list it.'
    )
    return _ASSESS_INSTRUCTION, user


def _norm(text: str) -> str:
    return " ".join(re.sub(r"[*_`#>]", "", text).split()).lower()


def _is_evidence(quote: str, content: str) -> bool:
    """A passage copied from the deliverable that says something, not one of its
    headings (Sean, 10 Oct, email 8: the completion message quoted
    "## 1. Pre-arrival preparation" as the evidence the objective was met)."""
    if not quote or _norm(quote) not in _norm(content):
        return False
    if quote.lstrip().startswith("#"):
        return False
    for line in content.splitlines():
        if line.lstrip().startswith("#") and _norm(line) == _norm(quote):
            return False
    return True


class ComparedSection(BaseModel):
    """A section an approval names in an earlier version, compared in code with
    the deliverable (28 Nov, Sean, Northline; L-329). The comparison is made in
    the browser, line by line; the check is told the result."""

    section: str = Field(max_length=200)
    version: int = 0
    identical: bool = False
    #: "OUTREACH in Output v4 compared in code with Output v2, … — identical word for word".
    line: str = Field(max_length=1_500)


#: A requirement about keeping an approved section as it was.
_KEEPS = re.compile(
    r"\b(?:unchanged|as approved|approved|same|word for word|verbatim|identical|source|keep|kept|preserv\w*|do not change|not (?:be )?changed)\b",
    re.I,
)


def _compared_for(requirement: str, compared: list[ComparedSection]) -> ComparedSection | None:
    """The identical comparison a requirement to keep an approved section is about:
    it names the section and asks for it kept. A difference is told to the check,
    never turned into a verdict here: an approval can be meant to be superseded."""
    if not _KEEPS.search(requirement):
        return None
    for c in compared:
        if c.identical and re.search(rf"(?<![\w]){re.escape(c.section)}(?![\w])", requirement, re.I):
            return c
    return None


#: How code counts, said to the model wherever a count is (frontend `COUNTING_RULE`).
COUNTING_RULE = "words of the text itself, not counting headings (unless the requirement says headings are included) or a word-count note; labelled assumptions count"

_NUMBER_WORDS = {w: i for i, w in enumerate(
    "zero one two three four five six seven eight nine ten eleven twelve".split()
)}
_KINDS = ("word", "section", "question")


def _numbers(text: str) -> set[int]:
    found = {int(n) for n in re.findall(r"\d{1,5}", text)}
    found |= {_NUMBER_WORDS[w] for w in re.findall(r"[a-z]+", text.lower()) if w in _NUMBER_WORDS}
    return found


#: The parts a requirement can name; mirrors `SUBJECTS` in `measurable.ts`.
_PARTS = (
    "announcement", "faq", "summary", "email", "letter", "memo", "abstract", "post", "report",
    "description", "bio", "introduction", "overview", "invitation", "briefing", "press release", "statement", "answer",
)


def _measured_for(requirement: str, measured: list[str]) -> str | None:
    """The measurement in code a requirement is about: same kind (words,
    sections, questions), the same number, and the same part. 12 Oct (Sean,
    Diligence): a count of something else at the same limit overruled the
    model's "the summary is over 250 words"."""
    req = requirement.lower()
    nums = _numbers(req)
    for m in measured:
        label = m.split(" — ")[0].lower()
        subject = label.split(":", 1)[0].strip() if ":" in label else ""
        named = {p for p in _PARTS if re.search(rf"\b{p}", req)}
        if named and subject not in named and subject != "the deliverable":
            continue
        if any(k in req and k in label for k in _KINDS) and nums & _numbers(label):
            return m
    return None


#: The model called the objective met but could not quote a passage showing it.
NO_EVIDENCE_REASON = (
    "The check found every requirement met but could not point to a passage in the deliverable "
    "that shows it, so it is not recorded as met."
)


def unmet_items(criteria: list[CriterionResult], failed_checks: list[str]) -> list[str]:
    """Each thing found unmet, measured failures first: they are facts, not opinions."""
    items = [" ".join(c.split()) for c in failed_checks if c.strip()]
    for c in criteria:
        if c.verdict == "not_met":
            why = c.basis.rstrip(". ")
            items.append(f"{c.requirement.rstrip('. ')}{f' — {why}' if why else ''}")
    return items


def unmet_reason(items: list[str]) -> str:
    """"Not met: at most 200 words — measured 214 words; no invented company
    details — names "Acme Corp"." Empty when nothing was named."""
    return f"Not met: {'; '.join(items[:4])}." if items else ""


def _needs_evidence_retry(result: object, parsed: ObjectiveAssessment, failed_checks: list[str] | None) -> bool:
    """The model said "met" and the only thing wrong was its quote."""
    return (
        isinstance(result, dict)
        and result.get("outcome") == "met"
        and parsed.outcome == "partly"
        and not failed_checks
        and not any(c.verdict == "not_met" for c in parsed.criteria)
    )


#: Sent once when a "met" came back without a passage copied from the deliverable.
EVIDENCE_RETRY = (
    "\n\nYOUR PREVIOUS ANSWER said \"met\" but its basis_quote is not a sentence that occurs in the "
    "deliverable exactly as written (a heading does not count). Answer again. For \"met\", copy one "
    "sentence from the deliverable character for character into basis_quote, and do the same for each "
    "met criterion's basis. If no sentence shows it, the outcome is not \"met\"."
)


#: Execution labels in the user's words; mirrors `LABEL_TEXT` in `lib/agent/labels.ts`.
EXECUTION_TEXT = {
    "discussed": "analyzed", "designed": "draft written", "code_written": "code written, not run",
    "code_executed": "code executed", "simulation_run": "simulation run", "result_interpreted": "result interpreted",
    "blocked": "could not continue",
}

_REQUEST = re.compile(r"\b(?:asks?|asked|requests?|requested|suggests?|suggested|proposes?|proposed|proposal|wants?|would like)\b", re.I)
_WORDS = re.compile(r"[a-z0-9]{3,}")
_STOP = {"the", "and", "for", "that", "this", "with", "can", "still", "toward", "towards", "those", "these", "from", "are", "was", "has", "have"}


def _content_words(text: str) -> set[str]:
    return {w for w in _WORDS.findall(text.lower()) if w not in _STOP}


_SENTENCE = re.compile(r"(?<=[.!?])\s+|\n+")

# Headings of material that is an exercise, not the project: a fictional
# practice case, a sample summary, a role-play, facilitator notes.
_EXERCISE_HEADING = re.compile(
    r"\b(fictional|sample|practice|exercise|role[- ]?play|scenario|case study|facilitator|worked example|mock|illustrative)\b",
    re.I,
)
_HEADING = re.compile(r"^(#{1,6})\s+(.*)$")


def _exercise_text(content: str) -> str:
    """The deliverable's exercise material: every section under a heading that
    names one, with the subsections below it (17 Oct, Sean, FIELDGUIDE)."""
    out: list[str] = []
    depth = 0  # the level of the exercise heading we are inside; 0 when outside
    for line in content.splitlines():
        h = _HEADING.match(line.strip())
        if h:
            level = len(h.group(1))
            if depth and level > depth:
                out.append(line)
                continue
            depth = level if _EXERCISE_HEADING.search(h.group(2)) else 0
            continue
        if depth:
            out.append(line)
    return "\n".join(out)


def _inside(item: str, exercise: str) -> bool:
    """Whether a proposed step is the exercise's own text: nearly all its words
    are in one sentence of it."""
    words = _content_words(item)
    if len(words) < 4 or not exercise:
        return False
    return any(len(words & _content_words(s)) >= 0.7 * len(words) for s in _SENTENCE.split(exercise) if s.strip())


def request_facts(inputs: PMInput) -> list[str]:
    """The requests, suggestions and proposals on record: in the accepted facts,
    and in the source material (17 Oct, Sean: Luis's request lived in the
    update text, not only in a fact). Not the objective or constraints — those
    are the user's own words, and "the sponsor asks for three sections" there
    is the brief."""
    facts = [f.statement for f in (inputs.facts or []) if _REQUEST.search(f.statement)]
    context = [" ".join(t.split()) for t in _SENTENCE.split(inputs.context or "") if _REQUEST.search(t)]
    return [*facts, *(c[:400] for c in context if c and c not in facts)][:40]


_MONTH_DAY = re.compile(
    r"\b(?:jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\.?\s+(\d{1,2})(?:\s*(?:and|&|to|through|–|—|-)\s*(\d{1,2}))?\b",
    re.I,
)
#: A criterion that holds the line against a request ("Exclude November 16–17
#: from the count") is the rule, not the request: its failure is real.
_HOLDS_LINE = re.compile(r"\b(?:never|do not|don't|must not|may not|exclud\w*|without|reject\w*|declin\w*|refus\w*|only)\b", re.I)
_NAME_BEFORE_ASK = re.compile(r"\b([A-Z][a-z]{2,})(?:'s)?\s+(?:\w+\s+){0,2}(?:asks?|asked|requests?|requested|suggests?|suggested|proposes?|proposed|wants?|would like)\b")


def _subject(text: str) -> set[str]:
    """The specific dates and figures a sentence is about: "11-16", "11-17", "86000"."""
    out: set[str] = set()
    for m in _MONTH_DAY.finditer(text):
        month = m.group(0)[:3].lower()
        out.update(f"{month}-{d}" for d in m.groups() if d)
    out.update(f"#{int(a)}" if a == int(a) else f"#{a}" for a in _amounts(re.sub(_MONTH_DAY, " ", text)) if a >= 10)
    return out


def _is_request(requirement: str, requests: list[str]) -> bool:
    """The criterion restates a recorded request ("Count the November 16 and 17
    testing days toward the five" for "Luis asks to count those two days toward
    the required five testing days"), or reads as one itself.

    17 Oct (Sean, SUMMIT): matched only on shared words, a reworded request
    ("Decide whether Luis's days count") or one about the request's own dates
    slipped through. It also matches on the request's specific dates or
    figures, or on the person who asked — but never a criterion that holds the
    line against it ("exclude November 16–17"), and never a rule that names
    none of the request's specifics ("five testing days before launch")."""
    if _REQUEST.search(requirement):
        return True
    words = _content_words(requirement)
    if len(words) >= 4 and any(len(words & _content_words(r)) >= max(4, len(words) // 2) for r in requests):
        return True
    if _HOLDS_LINE.search(requirement):
        return False
    subject = _subject(requirement)
    for r in requests:
        shared = words & _content_words(r)
        theirs = _subject(r)
        if theirs and subject and len(subject & theirs) >= min(2, len(theirs)) and shared:
            return True
        if any(n in requirement for n in _NAME_BEFORE_ASK.findall(r)) and shared:
            return True
    return False


def set_aside_requests(items: list[str] | None, requests: list[str]) -> tuple[list[str], list[str]]:
    """`items` split into those that stand and those that only restate a request."""
    kept, declined = [], []
    for item in items or []:
        (declined if requests and _is_request(item, requests) else kept).append(item)
    return kept, declined


_AMOUNT = re.compile(r"(?<![\w.])\$?(\d[\d,]*(?:\.\d+)?)(?![\d])")
#: A figure with what it is held to: "$12 per person or less", "under $240".
_FIGURE_PHRASE = re.compile(
    r"(?:\s*(?:of|at|under|below|above|over|no more than|at most|at least|up to|within)\s+)?"
    # Not a number inside a word: "v18" is a version, not a figure (19 Oct, HARBOR).
    r"(?<![\w.])\$?\d[\d,]*(?:\.\d+)?(?:\s*(?:per|a|an|each)\s+\w+)?(?:\s+or\s+(?:less|fewer|more|lower|higher|under|below))?",
    re.I,
)


def _amounts(text: str) -> set[float]:
    out: set[float] = set()
    for m in _AMOUNT.finditer(text):
        try:
            out.add(float(m.group(1).replace(",", "")))
        except ValueError:
            pass
    return out


def _derivable(value: float, record: set[float]) -> bool:
    """On the record, or one step of arithmetic on two of its figures."""
    if any(abs(value - r) < 0.005 for r in record):
        return True
    nums = sorted(record)[:60]
    for a in nums:
        for b in nums:
            for v in (a + b, a - b, a * b, a / b if b else None):
                if v is not None and abs(v - value) < 0.005:
                    return True
    return False


def _figures_from_record(text: str, record: set[float]) -> str:
    """`text` with any figure removed that the record neither gives nor yields in one step."""
    def keep(m: re.Match[str]) -> str:
        found = _amounts(m.group(0))
        return m.group(0) if all(_derivable(v, record) for v in found) else ""
    out = _FIGURE_PHRASE.sub(keep, text)
    return re.sub(r"\s+([,.;:)])", r"\1", re.sub(r"\(\s*\)|\s{2,}", " ", out)).strip()


def record_text(inputs: PMInput) -> str:
    """Where a blocker's figures may come from: the brief, the context and the accepted facts."""
    facts = "\n".join(f.statement for f in (inputs.facts or []))
    return "\n".join([inputs.objective, inputs.constraints, inputs.context or "", facts])


#: Words in a brief that let a gap stay open as a stated limitation (19 Oct, HARBOR).
_ALLOWANCE = re.compile(
    r"\blimitations?\b"
    r"|\b(?:may|can|could|might|is allowed to|are allowed to)\s+(?:remain|stay|be left|be recorded|be noted|be stated)\b"
    r"|\bleft open\b|\bremains? open\b|\bnote what is (?:unknown|missing)\b",
    re.I,
)


def allowance(record: str) -> str:
    """The brief's sentence that lets gaps remain as limitations, if it has one."""
    for sentence in _SENTENCE.split(record):
        text = " ".join(sentence.split())
        if text and _ALLOWANCE.search(text):
            return text[:300]
    return ""


_VERSION_REF = re.compile(r"\b([A-Za-z][\w&'’-]*(?:\s+[A-Za-z][\w&'’-]*){0,3})\s+v(\d{1,3})\b")
#: "is not in the project", "is not available", "no saved document has it".
_NOT_HERE = re.compile(
    r"\bnot (?:in|part of|saved in|available in|among)\b[^.;]*\bproject\b|\bnot (?:available|provided|supplied|found|saved)\b"
    r"|\bmissing from\b|\bcannot be (?:found|read|seen)\b",
    re.I,
)
#: A row of a saved version: "Check v18 f4", "v21 row 3".
_ROW_REF = re.compile(r"\bv\d{1,3}\s+(?:row\s*)?[a-z]?\d{1,3}\b", re.I)


def saved_refs(text: str, known: dict[str, int] | None) -> list[str]:
    """The saved versions a text names: "Check v18" when Check has 22 versions."""
    known_lower = {k.lower(): n for k, n in (known or {}).items()}
    out: list[str] = []
    for m in _VERSION_REF.finditer(text):
        words = m.group(1).split()
        n = int(m.group(2))
        # The shortest trailing run of words that is a stage's label: "accepting Check" is "Check".
        for i in range(len(words) - 1, -1, -1):
            label = " ".join(words[i:])
            if label.lower() in known_lower and 1 <= n <= known_lower[label.lower()]:
                out.append(f"{label} v{n}")
                break
    return out


def _mentions(text: str, label: str) -> bool:
    return bool(label.strip()) and _norm(label) in _norm(text)


def parse_assessment(
    result: object,
    content: str,
    steps: list[RunStep],
    failed_checks: list[str] | None = None,
    measured: list[str] | None = None,
    requests: list[str] | None = None,
    record: str = "",
    known_versions: dict[str, int] | None = None,
    later_stage: str = "",
    data_files: list[DataFileBrief] | None = None,
    compared: list[ComparedSection] | None = None,
) -> ObjectiveAssessment:
    if not isinstance(result, dict):
        return ObjectiveAssessment(outcome="partly", reason="The check did not come back in a usable form.")
    # A carried-forward finding that only restates a request is not a failure
    # (17 Oct, Sean, SUMMIT: "Luis's days not counted" kept the objective unmet).
    failed_checks, declined = set_aside_requests(failed_checks, requests or [])
    claimed = result.get("outcome") if result.get("outcome") in ("met", "not_met", "partly") else "partly"
    outcome = claimed
    quote = " ".join(str(result.get("basis_quote") or "").split())[:400]
    quoted = _is_evidence(quote, content)
    if not quoted:
        quote = ""
    # "Met" needs the deliverable to show it; a claim without a verbatim
    # quote is only "partly".
    if outcome == "met" and not quoted:
        outcome = "partly"
    # A check the project measured or recorded as unmet is not overruled by
    # the model's reading (C2, 8 Oct).
    if outcome == "met" and failed_checks:
        outcome = "partly"

    blockers: list[Blocker] = []
    limitations: list[Limitation] = []
    #: Blockers about saved work, set aside: it is in the project (19 Oct, HARBOR).
    in_project: list[str] = []
    settle: list[str] = []
    #: Something was unmet only because the later stage has not written it yet.
    for_later = False
    allowed = allowance(record)
    record_numbers = _amounts(f"{record}\n{content}")
    for b in result.get("blockers") or []:
        if not isinstance(b, dict):
            continue
        need = " ".join(str(b.get("need") or "").split())[:300]
        ask = " ".join(str(b.get("ask") or "").split())[:300]
        kind = b.get("kind") if b.get("kind") in ("data_missing", "tool_missing", "source_missing", "needs_decision") else "data_missing"
        if need:
            # A figure the record does not give, and no one step of arithmetic
            # on its figures gives, is not shown: a threshold the model made
            # up would send the user after the wrong number.
            need, ask = _figures_from_record(need, record_numbers), _figures_from_record(ask, record_numbers)
            # A decision about a request is not the user's to make for the
            # objective: the deliverable reports how the request was handled.
            if kind == "needs_decision" and requests and (_is_request(need, requests) or (ask and _is_request(ask, requests))):
                declined.append(need)
                continue
            # Saved work is never a blocker: "Check v18 is not in the project"
            # when Check has 22 versions; or what an accepted finding on a saved
            # version meant, which its own text answers.
            if saved_refs(f"{need} {ask}", known_versions) and (
                _NOT_HERE.search(need) or (kind == "needs_decision" and _ROW_REF.search(need))
            ):
                in_project.append(need)
                if kind == "needs_decision":
                    settle.append(f"Settle from the saved record: {need}"[:300])
                continue
            # A round check: what the later stage writes is not missing yet.
            if later_stage and _mentions(f"{need} {ask}", later_stage):
                for_later = True
                continue
            # Data an attached file already holds is not missing (25 Oct, churn).
            if kind == "data_missing" and _in_data_files(f"{need} {ask}", data_files):
                in_project.append(need)
                continue
            # A gap the brief allows to remain is stated, not waited for.
            if allowed and kind in ("data_missing", "source_missing"):
                limitations.append(Limitation(item=need, allowed_by=allowed))
                continue
            blockers.append(Blocker(need=need, kind=kind, ask=ask))
    for item in result.get("limitations") or []:
        if not isinstance(item, dict):
            continue
        what = " ".join(str(item.get("item") or "").split())[:300]
        by = " ".join(str(item.get("allowed_by") or "").split())[:300]
        if not what:
            continue
        if by and _norm(by) in _norm(record):
            limitations.append(Limitation(item=what, allowed_by=by))
        elif allowed:
            limitations.append(Limitation(item=what, allowed_by=allowed))
        else:
            # Called allowed, but nothing in the brief allows it: it is a gap.
            blockers.append(Blocker(need=what, kind="data_missing"))
    if outcome == "met":
        blockers = []

    # Performed: only ids from the record, and only steps that did something.
    done_labels = {"code_written", "code_executed", "simulation_run", "result_interpreted", "designed"}
    performed: list[str] = []
    proposed: list[str] = []
    # In the user's words, not the registry's (14 Oct, Sean: "Done: recheck_stage (designed)").
    for item in result.get("performed") or []:
        m = re.fullmatch(r"\s*S(\d+)\s*", str(item))
        idx = int(m.group(1)) - 1 if m else -1
        if m:
            # A step id: kept only if the record has it and it did something.
            if 0 <= idx < len(steps) and (steps[idx].execution_label or "") in done_labels:
                s = steps[idx]
                action = ACTIONS_BY_KEY.get(s.action_key)
                text = f"{action.label if action else s.action_key} ({EXECUTION_TEXT.get(s.execution_label or '', s.execution_label)})"
                if text not in performed:
                    performed.append(text)
        elif str(item).strip():
            # Claimed as done, not in the record: it is at most a proposal.
            proposed.append(" ".join(str(item).split())[:300])
    proposed.extend(settle)
    exercise = _exercise_text(content)
    for item in result.get("proposed_next") or []:
        text = " ".join(str(item).split())[:300]
        if text and text not in proposed and not _inside(text, exercise):
            proposed.append(text)

    criteria: list[CriterionResult] = []
    overruled: list[str] = []
    #: Requirements to keep an approved section, settled by the comparison made in code (L-329).
    settled_by_comparison: list[str] = []

    for c in result.get("criteria") or []:
        if not isinstance(c, dict):
            continue
        requirement = " ".join(str(c.get("requirement") or "").split())[:300]
        if not requirement:
            continue
        verdict = c.get("verdict") if c.get("verdict") in ("met", "not_met", "not_checked") else "not_checked"
        basis = " ".join(str(c.get("basis") or "").split())[:400]
        # A round check: the part the later stage writes is not unmet yet (19 Oct, HARBOR).
        if verdict == "not_met" and later_stage and (_mentions(basis, later_stage) or _mentions(requirement, later_stage)):
            verdict, basis, for_later = "not_checked", f"Written by {later_stage}, after this round.", True
        # "Met" needs a sentence the deliverable says; without one it was not shown.
        if verdict == "met" and not _is_evidence(basis, content):
            verdict, basis = "not_checked", "No passage in the deliverable shows it."
        # A count code made is the count (11 Oct): the model's own reading of
        # a length or a number of sections does not overrule it.
        counted = _measured_for(requirement, measured or [])
        # A request is not the objective's to carry out (14 Oct, SUMMIT): a
        # verdict that it was "not met" is set aside, in code.
        if verdict == "not_met" and _is_request(requirement, requests or []):
            declined.append(requirement)
            verdict, basis = "not_checked", "A request by someone in the project, not a requirement; the deliverable reports how it was handled."
        elif counted and verdict != "met":
            overruled.append(f"{requirement} ({'said not met' if verdict == 'not_met' else 'not checked'})")
            verdict, basis = "met", f"Measured in code: {counted}"
        # An approved section the code compared and found identical is kept (L-329).
        same = _compared_for(requirement, compared or []) if verdict != "met" else None
        if same:
            settled_by_comparison.append(requirement)
            verdict, basis = "met", f"Compared in code: {same.line}"[:400]
        criteria.append(CriterionResult(requirement=requirement, verdict=verdict, basis=basis))
    # A requirement the check found unmet is a reason the objective is not met.
    if outcome == "met" and any(c.verdict == "not_met" for c in criteria):
        outcome = "partly"
    said = " ".join(str(result.get("reason") or "").split())[:600]
    # "Not met" with no requirement named, whose one reason is a count code
    # made and found met ("the brief exceeds 200 words" at 187): a miscount.
    if claimed != "met" and not overruled and not any(c.verdict == "not_met" for c in criteria):
        counted = _measured_for(said, measured or [])
        if counted:
            overruled.append(f"{said} (measured in code: {counted})")
    # Every requirement it found unmet was one code measured as met: its
    # verdict rested on a miscount. Met when it can show the text; else partly.
    if (
        claimed != "met" and (overruled or declined or settled_by_comparison) and not failed_checks and not blockers
        and not any(c.verdict == "not_met" for c in criteria)
    ):
        outcome = "met" if quoted else "partly"

    reason, note = said or "No reason was given.", ""
    if overruled:
        said = f"{said} [Overruled by the count made in code: {'; '.join(overruled)}.]".strip()
        if outcome == "met":
            reason, note = "Met: every requirement holds; the measured ones were counted in code.", said
    if in_project:
        said = f"{said} [Set aside: it names saved work that is in the project: {'; '.join(in_project)}.]".strip()
    if settled_by_comparison:
        said = f"{said} [Settled by comparing the approved version in code: {'; '.join(settled_by_comparison)}.]".strip()
        if outcome == "met" and not overruled:
            reason, note = "Met: every requirement holds; the approved section was compared with the version the approval names, in code.", said
    if declined:
        said = f"{said} [Set aside as a request, not a requirement: {'; '.join(declined)}.]".strip()
        if outcome == "met" and not overruled:
            reason, note = "Met: every requirement holds; a request someone made is reported, not carried out.", said
    unmet = unmet_items(criteria, failed_checks or []) if outcome != "met" else []
    # The model's own "not met" with nothing named is still a thing unmet, in its words.
    if outcome != "met" and not unmet and claimed != "met" and not overruled and not declined and said:
        unmet = [said.rstrip(". ")]
    if outcome != "met":
        named = unmet_reason(unmet)
        if named:
            # What failed, in the record's words — never the model's summary
            # of a brief it called fine (11 Oct, survey brief).
            reason, note = named, said
        elif claimed == "met" or overruled:
            reason, note = NO_EVIDENCE_REASON, said
    # A round check whose only gap is what the later stage writes. A "not
    # there yet" that names nothing is not that: another round may be worth it.
    for_later = for_later or _mentions(said, later_stage)
    ready = for_later and outcome != "met" and not blockers and not failed_checks and not any(
        c.verdict == "not_met" for c in criteria
    )
    if ready:
        unmet = []
        reason, note = f"Nothing in this work is left for you: {later_stage} writes the deliverable next.", said

    return ObjectiveAssessment(
        outcome=outcome,
        criteria=criteria[:MAX_CRITERIA],
        # The notes code appends ("[Overruled by the count made in code: …]")
        # took a 600-character reason past the field's limit, and the check
        # failed as a 500 the browser reported as a dropped connection (19 Oct,
        # FIELDGUIDE copy, and three times on another account that evening).
        model_note=note if len(note) <= 600 else f"{note[:599].rstrip()}…",
        unmet=unmet[:MAX_CRITERIA + 30],
        reason=reason[:600],
        basis_quote=quote,
        blockers=blockers[:MAX_BLOCKERS],
        performed=performed[:MAX_ITEMS],
        proposed_next=proposed[:MAX_ITEMS],
        limitations=limitations[:MAX_ITEMS],
        open_actions=_open_actions(result.get("open_actions"), content),
        ready_for_later_stage=ready,
        next_task=_next_task(result.get("next_task"), blockers) if outcome != "met" else None,
    )


def _open_actions(raw: object, content: str) -> list[str]:
    """Only what the deliverable really says, once each: a model's own idea of what is left is not on record."""
    if not isinstance(raw, list):
        return []
    text = _norm(content)
    out: list[str] = []
    for item in raw:
        action = " ".join(str(item).split())[:300]
        if action and _norm(action) in text and _norm(action) not in (_norm(x) for x in out):
            out.append(action)
    return out[:MAX_ITEMS]


def _in_data_files(text: str, files: list[DataFileBrief] | None) -> bool:
    """The text names a column or a file the project's data files hold."""
    if not files:
        return False
    said = f" {_norm(text)} "
    for f in files:
        names = [f.name, f.name.rsplit(".", 1)[0], *f.columns]
        for n in names:
            word = _norm(n.replace("_", " "))
            if len(word) >= 3 and (f" {word} " in said or f" {_norm(n)} " in said):
                return True
    return False


def _next_task(raw: object, blockers: list[Blocker]) -> NextTask | None:
    """The next task, its needs kept only where they name a blocker that still
    stands: a need that is not a blocker (set aside as saved work, or allowed
    by the brief) holds nothing up."""
    if not isinstance(raw, dict):
        return None
    title = " ".join(str(raw.get("title") or "").split())[:80]
    if not title:
        return None
    kind = raw.get("kind") if raw.get("kind") in ("write", "list", "check") else "write"
    work = " ".join(str(raw.get("work") or "").split())[:600]
    # Compared without figures: a blocker's figures may have been taken out
    # (`_figures_from_record`) while the need naming it still has them.
    def bare(t: str) -> str:
        return " ".join(re.sub(r"[\d.,$%]+", " ", _norm(t)).split())

    needs: list[str] = []
    for n in raw.get("needs") or []:
        text = bare(str(n))
        if not text:
            continue
        match = next((b.need for b in blockers if text in bare(b.need) or bare(b.need) in text), None)
        if match and match not in needs:
            needs.append(match)
    return NextTask(title=title, kind=kind, work=work, needs=needs[:MAX_BLOCKERS])


async def assess_objective(
    client: OpenRouterClient,
    model: str | None,
    inputs: PMInput,
    deliverable_label: str,
    content: str,
    steps: list[RunStep],
    success_criterion: str = "",
    failed_checks: list[str] | None = None,
    measured: list[str] | None = None,
    history: list[str] | None = None,
    known_versions: dict[str, int] | None = None,
    later_stage: str = "",
    data_files: list[DataFileBrief] | None = None,
    compared: list[ComparedSection] | None = None,
) -> ObjectiveAssessment:
    requests = request_facts(inputs)
    # The check is not shown a carried-forward finding that only restates a request.
    failed_checks = set_aside_requests(failed_checks, requests)[0]
    system, user = build_assessment_prompt(
        inputs, deliverable_label, content, steps, success_criterion, failed_checks, measured, history, known_versions, later_stage,
        data_files, compared,
    )
    result, _usage = await client.generate_json(prompt=user, system=system, temperature=0, max_tokens=1_600, model=model)
    parsed = parse_assessment(result, content, steps, failed_checks, measured, requests, record_text(inputs), known_versions, later_stage, data_files, compared)
    # A "met" lost only for want of a quote is asked once more before it can
    # pause a run (11 Oct: the run stopped on "not met" for exactly this).
    if _needs_evidence_retry(result, parsed, failed_checks):
        again, _usage = await client.generate_json(
            prompt=user + EVIDENCE_RETRY, system=system, temperature=0, max_tokens=1_600, model=model
        )
        parsed = parse_assessment(again, content, steps, failed_checks, measured, requests, record_text(inputs), known_versions, later_stage, data_files, compared)
    parsed.read_chars = clip_by_section(content, MAX_ASSESS_CONTENT)[1]
    parsed.total_chars = len(content.strip())
    return parsed
