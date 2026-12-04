"""Go mode's planner and actors (PM-17, PM-19, PM-12).

Sean, Sep 10: "go" means "read the current state; determine the best expert
next move; actually perform that move; update the state; choose the next
move; continue until genuinely blocked or until a meaningful decision
requires me."

The loop itself runs in the browser (B4). This module holds the prompts for
its three model calls and nothing else, so each can be asserted on without a
model:

  next-action     choose ONE move from a closed list, with a rationale
  reason          perform a reasoning move (derive, prove, …) and show the work
  write-code      write code for a computation — code only, no results
  interpret       read a REAL execution's output; never invent numbers

Every prompt goes through the shared system prompt, so the self-model — and
its "never imply something was done that was only reasoned about" — reaches
all of them.
"""

from __future__ import annotations

import logging
import re
import time

from pydantic import BaseModel, Field

from .agent_actions import ACTION_KEYS, ACTIONS_BY_KEY, AGENT_ACTIONS
from .conversation import _shared_system
from .llm_client import NotJSONError, OpenRouterClient
from .page_context import scrub_button_mentions
from .schemas import PMInput, DataFileBrief, format_data_files
from .project_context import SUPPLIED_STANDS, context_block

#: Go's planner runs every step, so it reads the context bounded; 4,000 until
#: 12 Oct cut a long brief's requirements in half (Northstar).
PLANNER_CONTEXT_MAX = 12_000

logger = logging.getLogger(__name__)

POLICY_TEXT = {
    "guided": "GUIDED: you recommend one move; the user approves it before anything happens.",
    "checkpoint": (
        "CHECKPOINT: moves run automatically, but the run stops for the user at important "
        "decisions — moving stages, revising a draft, running code, changing assumptions."
    ),
    "autonomous": (
        "AUTONOMOUS: keep choosing and performing the best next move until the work is done, "
        "you are genuinely blocked, or a decision only the user can make is needed."
    ),
}


class AgentStepSummary(BaseModel):
    action_key: str
    status: str = ""
    execution_label: str | None = None
    output: str = Field(default="", max_length=4_000)


class AgentOutline(BaseModel):
    """The outline as it stands — its own artifact, invisible to the excerpt before B0."""
    sections: list[str] = Field(default_factory=list, max_length=60)
    named_count: int = 0
    approved: bool = False


class AgentManuscript(BaseModel):
    """The chapters, which live in artifacts.long_form rather than in a version.

    `own` is true on the long-form stage that writes them. On a stage after
    drafting that reads them — Continuity, Critique, Fact-check, Final review
    — it is false, `stage_label` names the stage that holds them and `excerpt`
    carries the opening of the text. Without that the planner on a review
    stage saw an empty stage and no data, and marked it stuck for a draft that
    existed (the client's 2 Oct screenshots).
    """
    total: int = 0
    complete: int = 0
    pending_jobs: int = 0
    written: list[str] = Field(default_factory=list, max_length=60)
    unwritten: list[str] = Field(default_factory=list, max_length=60)
    stage_label: str = Field(default="", max_length=200)
    words: int = 0
    own: bool = True
    #: The frontend's MANUSCRIPT_EXCERPT_CHARS (lib/agent/digest.ts); marker included.
    excerpt: str = Field(default="", max_length=6_000)


class AgentFindings(BaseModel):
    """A review stage's table and how much of it the user has decided on."""
    total: int = 0
    triaged: int = 0
    sample: list[str] = Field(default_factory=list, max_length=8)


class AgentOpenFinding(BaseModel):
    """One undecided row on another stage's review table, as the table words it.

    1 Nov (Sean, recruitment plan): on Final plan Go knew "Check: 1 finding not
    yet accepted or rejected" and nothing more, and answered "I can't see the
    Check table from this stage, so I can't tell you the finding's number or
    wording" — while that finding (i11) was all that kept the project open.
    """
    stage_id: str = Field(max_length=100)
    stage_label: str = Field(default="", max_length=200)
    id: str = Field(max_length=40)
    text: str = Field(max_length=400)
    severity: str = Field(default="", max_length=80)
    suggested_change: str = Field(default="", max_length=300)
    proposed: str = Field(default="", max_length=40)


class AgentWorkflowStage(BaseModel):
    label: str = Field(max_length=200)
    renderer: str = Field(default="", max_length=40)


class AgentWorkflow(BaseModel):
    """The workflow the project is on and its stages in order.

    Not knowing it, the planner spoke Research to a book — "paste the planned
    runs with their observed outcomes" on "Write a book about lions" — and was
    told the project held no data on a workflow with no stage that could run
    anything (2 Oct, screenshot 8). `has_data_stages`: some stage's table
    carries runs out, so a computation can serve it.
    """
    key: str = Field(max_length=40)
    label: str = Field(max_length=200)
    stages: list[AgentWorkflowStage] = Field(default_factory=list, max_length=40)
    has_data_stages: bool = False
    #: An investigation (template.inquiry): its objective may need a
    #: calculation, a source or data that no stage table carries.
    inquiry: bool = False
    #: Finite or ongoing, and what counts as done (7 Oct).
    execution: "WorkflowExecution | None" = None


class WorkflowExecution(BaseModel):
    kind: str = Field(default="finite", pattern="^(finite|ongoing)$")
    success_criterion: str = Field(default="", max_length=2_000)
    stop_conditions: list[str] = Field(default_factory=list, max_length=8)


AgentWorkflow.model_rebuild()


class AgentControl(BaseModel):
    """One button on the stage's page: its exact words, where it is, and what it does."""

    label: str = Field(max_length=200)
    where: str = Field(default="", max_length=200)
    #: What pressing it does to the work (4 Nov, Sean, Lakeside: Go sent him to
    #: "Refine: make it shorter" to delete one block of notes).
    does: str = Field(default="", max_length=300)


class AgentStageRef(BaseModel):
    """A stage named by its id and its label."""

    id: str = Field(max_length=100)
    label: str = Field(default="", max_length=200)


class AgentLatestChange(BaseModel):
    """What the stage's latest version changed against the one before, worked
    out by the client in code (19 Oct, Research › Method: Go told the user "I
    cannot see what the one applied finding changed")."""
    version: int = 0
    previous: int = 0
    how: str = Field(default="", max_length=100)
    summary: str = Field(default="", max_length=1_000)
    diff: str = Field(default="", max_length=4_000)


class AgentAnswerReturn(BaseModel):
    """The stages the user's latest answer may send the work back to (`returnsForAnswer`)."""

    may_go: bool = False
    stages: list[AgentStageRef] = Field(default_factory=list, max_length=12)


class AgentState(BaseModel):
    """What the planner may know. Assembled by the client from the project.

    Until B0 the planner saw only the stage's head version. On the Outline and
    long-form stages that is empty (the outline and the chapters are kept
    elsewhere), so it read "(empty — nothing drafted yet)" on a finished book
    and chose mark_blocked (Sean, 28 Sep, items 1 and 2, screenshot 3).
    """
    stage_id: str = ""
    stage_label: str = ""
    stage_instruction: str = ""
    #: The current stage's artifact, trimmed by the client.
    artifact_excerpt: str = Field(default="", max_length=12_000)
    criteria_met: list[str] = Field(default_factory=list)
    criteria_unmet: list[str] = Field(default_factory=list)
    evaluation: str = ""
    next_stage_label: str = ""
    prior_stages: list[str] = Field(default_factory=list)
    recent_steps: list[AgentStepSummary] = Field(default_factory=list, max_length=12)
    outline: AgentOutline | None = None
    manuscript: AgentManuscript | None = None
    findings: AgentFindings | None = None
    #: What the user has already decided on this project, from its own records.
    memory: list[str] = Field(default_factory=list, max_length=24)
    #: The project's data files, which code run in the sandbox can read at /data.
    data_files: list[DataFileBrief] = Field(default_factory=list, max_length=20)
    #: Tools the run can call; a move without its tool is not offered.
    tools: dict[str, bool] = Field(default_factory=dict)
    #: The buttons on the stage's page now, by their exact words (the frontend's
    #: `lib/workflow/stage-controls.ts`). None when the page is not known.
    controls: list[AgentControl] | None = Field(default=None, max_length=40)
    #: The workflow and its stages. None from a client that predates it.
    workflow: AgentWorkflow | None = None
    #: The earlier stages this stage may go back to (its template's allow_return_to), by label.
    return_targets: list[AgentStageRef] = Field(default_factory=list, max_length=12)
    #: The user has just answered: where that answer may send the work, and whether Go may go itself.
    answer_return: AgentAnswerReturn | None = None
    #: The project's "Routine decisions": 'handle' when they are Go's to make.
    routine_decisions: str = Field(default="", max_length=20)
    #: The user's own sentences on what may be done without asking, what to ask
    #: and what is authorised, verbatim from the brief (4 Nov, Sean: the setup had
    #: shortened "routine drafting, arithmetic, checking and corrections" to
    #: "drafting and arithmetic", and only the flag reached the planner).
    delegation: list[str] = Field(default_factory=list, max_length=6)
    #: The deliverable's length against the brief's hedged target, counted in code (8 Nov).
    length_note: str = Field(default="", max_length=300)
    #: What the stage's latest version changed. None for a first version.
    latest_change: AgentLatestChange | None = None
    #: Undecided rows on review stages other than this one, with their wording.
    open_findings_elsewhere: list[AgentOpenFinding] = Field(default_factory=list, max_length=12)
    #: Everything across the project that waits on the user, one line each (12 Nov): reserved
    #: approvals, findings nobody decided, rows carried forward, questions set aside.
    waiting_on_user: list[str] = Field(default_factory=list, max_length=8)
    #: Polishing moves on this stage since the user's last direction, when the
    #: run's cap has taken revising away (4 Nov, Sean, Lakeside). 0 when it has not.
    polish_paused: int = Field(default=0, ge=0, le=500)


#: How long a move's rationale may be: what a web search's purpose accepts.
MAX_RATIONALE = 600


def _at_most(text: str, limit: int) -> str:
    return text if len(text) <= limit else f"{text[:limit - 1].rstrip()}…"


class NextAction(BaseModel):
    action_key: str
    params: dict = Field(default_factory=dict)
    rationale: str = ""
    expected_outcome: str = ""
    needs_user_decision: bool = False
    decision_question: str | None = None
    #: The answers the user can pick with one click (13 Oct, Sean: a choice
    #: between two versions was asked as free text). 2–4, each a full answer.
    decision_choices: list[str] = Field(default_factory=list, max_length=4)
    objective_complete: bool = False


_NEXT_ACTION_INSTRUCTION = (
    "GO MODE — CHOOSE THE NEXT MOVE. You are acting as the expert on this "
    "project. Read the state below and choose the single best next move: the one "
    "an expert in this field would make now to advance the objective. Prefer "
    "moves that do the work over moves that talk about it. Choose ONLY from the "
    "moves listed under MOVES AVAILABLE NOW; never invent one.\n\n"
    "If the objective is met and nothing needs another pass, choose "
    "declare_objective_complete and set objective_complete true — the objective, "
    "not the workflow: a final stage that says the success criterion is not met, "
    "or that work must pause for missing inputs, does not meet it. If a choice only "
    "the user can make is needed, choose request_user_decision and ask one "
    "specific question. If a missing tool or missing data stops you, and nothing "
    "listed can produce it, choose mark_blocked and say what is missing. "
    # 13 Oct (Sean, workshop): "For 20 lunches within $240, clearly explain that
    # we need a confirmed price of $12 per person or less" — Go asked "Which
    # should the planning pack say?" and left the arithmetic to him.
    "When what is missing is a value that has to fit a limit the recorded figures fix "
    "(a price within a budget, a date before a deadline), say that limit and how it "
    "follows, in the question and in the choice that supplies it: \"a confirmed lunch "
    "price of $12 per person or less ($240 approved / 20 attendees)\". Use only "
    "figures the record gives. Text that "
    "exists elsewhere in the project — the manuscript, the outline, an earlier "
    "stage's work — is not missing: a stage's own table being empty means it has "
    "not been drafted yet, and draft_stage drafts it from that text. Do not repeat "
    "a move that just failed or produced nothing new.\n\n"
    # Q3a (Sean, 9 Oct): "'ask a physicist' should identify a specific
    # technical issue … and which next actions depend on resolving it".
    "EXPERT JUDGMENT. When the next step needs a specialist's judgment the saved record "
    "cannot settle, first do any other useful work that does not depend on it. If you then "
    "must ask, ask with request_user_decision for an expert's judgment on the specific "
    "technical issue (say 'expert' and name the issue, the checks already made, and what "
    "waits on it) — never a general 'consult an expert'. Under routine decisions handled "
    "by you, you may also continue on a clearly labelled assumption ('Assumed, not "
    "verified: …'): results that rest on it are conditional, and never meet the objective.\n\n"
    "The workflow's order is a sensible default, not a rule. If the current stage "
    "may be skipped (propose_skip is listed) and an expert would not do it next for "
    "this particular objective, choose propose_skip and give the reason — do not "
    "work through a stage only because it comes next.\n\n"
    "Work that only the user can do on the page — approving, ticking a "
    "requirement, deciding rows, attaching data — is not missing data. If it is "
    "needed and no listed move does it, choose request_user_decision. Never "
    "mark_blocked for it: a blocked stage stops every later move too.\n\n"
    # 7 Nov (training event test): Go marked a finished handoff stuck until someone
    # covered a shift. "Please separate completion of the requested document from
    # readiness to execute its plan."
    "THE DOCUMENT IS NOT THE EVENT. Something that has to happen outside the "
    "document — someone confirming, booking, hiring, covering a shift, signing — is "
    "never a reason to stop, to ask, or to mark a stage stuck. Have the document say "
    "it is still to do and who should do it, then carry on and finish. Never ask "
    "the user whether it has happened.\n\n"
    "BUTTONS. The state lists the buttons that are on the user's page now, "
    "under BUTTONS ON THIS PAGE NOW. You may name a button ONLY if it is in "
    "that list, in exactly those words, and when you do, also put those exact "
    "words in params.control. Never guess that a button exists, never write "
    "\"if your interface has\", and never name a button from memory or from "
    "another stage. If nothing in the list does what is needed, say so "
    "plainly — \"there is no button for this on this stage\" — and then "
    "either ask for the missing input (request_user_decision) or, when data "
    "or a tool is what is missing, choose mark_blocked and give the exact "
    "reason.\n\n"
    "Everything you write in rationale, expected_outcome and decision_question "
    "is shown to the user, who is not a developer. Write it in plain language "
    "about their work: say \"the draft\", \"the outline\", \"the table\", "
    "\"the sections\". Never use the words \"artifact\", \"action set\", "
    "\"allowed actions\", \"model call\", \"renderer\" or an action key; "
    "never describe your own menu of moves. Say what you will do, or what you "
    "need from them, and why.\n\n"
    "When you ask (decision_question), ask ONE question about the work, and "
    "when the answer is a choice between options, list them in decision_choices: "
    "2 to 4 short answers the user can click, each one a complete answer in "
    "their voice (\"Use the 98-word version\", \"Keep the visible version\"). "
    "Leave it empty for an open question.\n\n"
    "Return JSON only, in exactly this shape:\n"
    "{\n"
    '  "action_key": "one of the allowed keys",\n'
    '  "params": {},\n'
    '  "rationale": "one or two sentences: why this move, now",\n'
    '  "expected_outcome": "one sentence: what it should produce",\n'
    '  "needs_user_decision": false,\n'
    '  "decision_question": null,\n'
    '  "decision_choices": [],\n'
    '  "objective_complete": false\n'
    "}"
)


def _format_state(inputs: PMInput, state: AgentState) -> str:
    steps = "\n".join(
        f"- {s.action_key} → {s.status or '?'}"
        + (f" [{s.execution_label}]" if s.execution_label else "")
        + (f": {s.output.strip()[:300]}" if s.output.strip() else "")
        for s in state.recent_steps
    ) or "(none yet — this is the first move)"
    facts: list[str] = []
    if state.outline is not None:
        o = state.outline
        facts.append(
            f"OUTLINE: {o.named_count} named section(s), "
            + ("approved for drafting — approval is done; never ask the user to approve it again" if o.approved else "not yet approved")
            + (": " + "; ".join(o.sections[:20]) if o.sections else "")
        )
    manuscript_block: list[str] = []
    if state.manuscript is not None:
        m = state.manuscript
        where = (
            f" (drafted on {m.stage_label or 'the drafting stage'}; {m.words:,} words; this stage reads it)"
            if not m.own else ""
        )
        facts.append(
            f"MANUSCRIPT{where}: {m.complete} of {m.total} section(s) written"
            + (f", {m.pending_jobs} being written now" if m.pending_jobs else "")
            + (f"; written: {'; '.join(m.written[:20])}" if m.written else "")
            + (f"; still unwritten: {'; '.join(m.unwritten[:20])}" if m.unwritten else "")
        )
        if not m.own and m.excerpt.strip():
            manuscript_block = [
                "",
                "--- THE MANUSCRIPT THIS STAGE REVIEWS (the opening; the whole text goes to the draft) ---",
                m.excerpt.strip(),
                "--- END ---",
                "A review stage's table is produced FROM this manuscript: choose draft_stage "
                "to write it. The manuscript is not missing data; never mark_blocked because "
                "the stage's own table is empty.",
            ]
    if state.findings is not None:
        f = state.findings
        facts.append(
            f"FINDINGS: {f.total} in the table, {f.triaged} decided by the user, "
            f"{max(f.total - f.triaged, 0)} still undecided"
            + (": " + "; ".join(f.sample) if f.sample else "")
        )
    data = format_data_files(state.data_files)
    if data:
        facts.append(
            "DATA THE PROJECT HOLDS (readable by code you run, at these paths — you have not seen the contents):\n" + data
        )
    elif state.workflow is None or state.workflow.has_data_stages:
        # 9 Oct (Q1a): "none" read as "nothing can be computed", and a research
        # run left every calculation "not run". A computation from equations,
        # definitions or values the project states needs no dataset.
        facts.append(
            "DATA THE PROJECT HOLDS: none. A computation from equations, definitions or values the project "
            "states needs no dataset: run_computation can carry it out, with the code computing or simulating "
            "its own inputs. Only a computation that needs measured or recorded data cannot be run; then say "
            "exactly what data is missing."
        )
    elif state.workflow.inquiry:
        # An investigation designed as a custom workflow has no "runs" table,
        # but its objective may still need a calculation, a formula or a source.
        # Told "writing, never mark a stage stuck", Go wrote a research log that
        # said the criterion was not met and then declared the objective met
        # (6 Oct, email 13). Missing inputs are a blocker, named exactly.
        # 25 Oct (Sean, quantum gravity): missing PDFs marked the work stuck
        # although the next calculation did not need them. What is missing
        # blocks the task that needs it, not the project.
        facts.append(
            "DATA THE PROJECT HOLDS: none. This is an investigation: if the NEXT task needs a calculation, a "
            "formula, a source or data the project does not hold, and no move listed can produce it, choose "
            "mark_blocked and name exactly what is missing — do not write around it. Something missing that "
            "only a later or different task needs is not a reason to stop: do the task that can be done now."
        )
    else:
        # A writing workflow has no stage a computation serves. Told "no data",
        # the planner asked a book for experiment results.
        facts.append(
            f"DATA: this is a {state.workflow.label.lower()} workflow — writing, not computation. "
            "No stage of it needs a dataset, a run or a measurement; never ask the user for one "
            "and never mark a stage stuck for the lack of one. Code is different: where "
            "run_computation is among the moves, the draft holds code the objective asks to "
            "have checked — run it before saying the code is correct, and report what ran."
        )
    if state.return_targets:
        # Q2 (9 Oct): going back is a response to what the saved work found,
        # chosen for the problem — not a fixed loop back to Experiment.
        facts.append(
            "GO BACK TO (stages this one may return to, for return_to_stage — by stage_id): "
            + "; ".join(f"{t.id} ({t.label or t.id})" for t in state.return_targets)
            + ". Choose by what the saved work asks for. In an investigation: more runs or cases → the experiment "
            "stage; a different approach → the method stage; a missing source → the literature stage; another "
            "explanation → the alternatives stage. After a check whose routine approval was refused because its "
            "own accepted findings need changes in the records it checks → the earliest record those findings are "
            "about, with the findings for that record as the reason; the check is redone once the records are. "
            "Going back is one response among others, not a reflex."
        )
    if state.answer_return is not None and state.answer_return.stages:
        # 6 Nov, production pass: on Final review the answer was "keep every word
        # at seven letters and leave the venue out", the note to change was on
        # Output, and Go asked how to do it and pointed at a button.
        earlier = "; ".join(t.label or t.id for t in state.answer_return.stages)
        lead = "THE USER HAS JUST ANSWERED (the user_answer move below). Act on what they said. "
        rest = "If it changes nothing held earlier, go on with the moves here."
        if state.answer_return.may_go:
            facts.append(
                f"{lead}If carrying it out means changing work held on an earlier stage ({earlier}), choose "
                "return_to_stage now, to the stage that holds that work, with work saying exactly what changes. "
                "Their answer is the instruction: do not ask how to carry it out, do not ask them to confirm it, "
                f"and do not send them to a button. {rest}"
            )
        else:
            facts.append(
                f"{lead}If carrying it out means changing work held on an earlier stage ({earlier}), going back is "
                "the user's on this project, so ask one yes-or-no question in these words: \"Shall I go back to "
                "<that stage> and <what changes>?\". A yes takes the work back there at once, so do not send them "
                f"to a button. {rest}"
            )
    if state.routine_decisions == "handle":
        # Q1b (9 Oct, production): Go asked the user to choose a pendulum's
        # length, g and amplitudes, proposing a default in the same question.
        facts.append(
            "ROUTINE DECISIONS ARE YOURS (the user chose 'handle them for me'). A choice with a sensible, "
            "conventional default — parameter values, units, which cases and how many, a step size, a "
            "tolerance — is routine: do not ask it. Make the choice, say it is an assumption the user can "
            "change, and carry on with the move that uses it. Ask only about the objective, a conflict "
            "between two accepted requirements, an approval reserved to the user, or a choice with no "
            "defensible default. "
            # 19 Nov (a client): no vendor met his eight-week deadline, and Go asked whether
            # to allow nine or ten weeks instead of finishing the package.
            + SUPPLIED_STANDS
            # L-320 (27 Nov, Sean, museum print job): under "handle them for me" Go asked him whether
            # a check's earlier findings (i2–i4) were superseded, after the museum had made clear which
            # carton it rejected. "I couldn't tell what decision actually needed me."
            + " A question about how PromptMaster's own records read (whether an earlier check or finding is "
            "superseded, which row a result comes from, how history is labelled) changes nothing anyone acts "
            "on: decide it yourself from the accepted facts and say what you chose. When you do ask, say for "
            "each answer what it changes for the people doing the work: which instruction, task, record or "
            "handoff they would follow differently. If no answer changes anything they act on, do not ask."
        )
    if state.length_note:
        facts.append(
            f"THE DELIVERABLE'S LENGTH: {state.length_note}. Use this count, never an estimate of your own. "
            "If it is over, shorten it yourself with revise_stage as a routine correction, keeping every required "
            "part and figure. Do not ask."
        )
    if state.delegation:
        facts.append(
            "THE USER'S DELEGATION, IN THEIR OWN WORDS (from the brief):\n"
            + "\n".join(f"- {d[:500]}" for d in state.delegation[:6])
            + "\nWhat these sentences let you do without asking, do — including a correction the brief "
            "or the supplied facts already settle — and say what you did. Ask only for what they reserve "
            "to the user."
        )
    if state.controls is None:
        facts.append("BUTTONS ON THIS PAGE NOW: not known. Do not name any button.")
    elif state.controls:
        # 4 Nov (Sean, Lakeside): "the user presses these; you cannot" read as
        # "you cannot edit", and Go asked him to press a button that rewrites
        # the whole draft to delete one block it could remove itself.
        facts.append(
            "BUTTONS ON THIS PAGE NOW — the user's buttons, not your moves. Your own moves are under MOVES "
            "AVAILABLE NOW: when one of them makes the change, make it yourself; never ask the user to press a "
            "button for a change you can make, and never say you cannot edit the work while revise_stage is "
            "listed. Name a button only in these exact words, and only when what it does is what is needed:\n"
            + "\n".join(f'- "{c.label}" — {c.where}' + (f"; {c.does}" if c.does else "") for c in state.controls)
        )
    else:
        facts.append("BUTTONS ON THIS PAGE NOW: none. Do not name any button.")
    if state.polish_paused:
        # 4 Nov (Sean, Lakeside): the cap took revise_stage away without a word,
        # and Go told him it "cannot make that edit from here" — three times.
        facts.append(
            f"REVISING IS PAUSED ON THIS STAGE FOR THE REST OF THIS RUN: {state.polish_paused} checks, applied "
            "findings or revisions here since the user's last direction, so revise_stage, apply_findings and "
            "evaluate_stage are not offered now. That is this run's limit, not something you are unable to do: "
            "never tell the user you cannot edit the work, and never ask them to press a button to make an edit "
            "for you. If a change the requirements need has still not held, say once what is left and why, and "
            "ask whether you should try again — their answer lets you revise again. "
            # 20 Nov (Sean, warehouse rerun): Go asked whether to take out a note
            # to him that a fix had written into the final package.
            "A note to the user that ended up in the work is not such a change: ask to remove it plainly "
            "(\"remove the note to you at the top\"), and under routine decisions handled by you it is taken "
            "out without waiting for them."
        )
    if state.latest_change is not None:
        # 19 Oct (Research › Method): asked what an applied finding changed, Go
        # said it could not see it. The change is computed by the client.
        c = state.latest_change
        facts.append(
            f"LATEST CHANGE ON THIS STAGE (v{c.version} against v{c.previous}"
            + (f", {c.how.replace('_', ' ')}" if c.how else "")
            + (f": {c.summary.strip()}" if c.summary.strip() else "")
            + "). Lines removed (−) and added (+), worked out in code — when the user asks what "
            "changed, say this; never say you cannot see it:\n"
            + (c.diff.strip() or "(no text changed)")
        )
    if state.open_findings_elsewhere:
        facts.append(
            "UNDECIDED FINDINGS ON OTHER STAGES (the rows themselves, by id — when the user asks which "
            "finding is open, quote it from here; never say you cannot see another stage's table). When "
            "you ask about one, name its stage and id, quote its wording, and say what accepting it "
            "(its suggested change is applied) and rejecting it (it is dropped, with the reason kept) will do; "
            # 20 Nov: a question called a row "Finding 17", its number in the package, so
            # nothing tied the answer to the row.
            'list the ids of the findings you ask about in params.finding_ids (["<row id>", ...]). '
            # 4 Nov, production (Lakeside copy): i10 "Session 1 timings sum to
            # 105" was listed as undecided under the approval of a version where
            # they summed to 90, which the planner itself said it had fixed.
            "When you ask the user to approve this stage's work and a row below describes problems the "
            "current version of this stage no longer has, list it in params.rows_addressed as "
            '{"id": "<row id>", "quotes": ["<what shows it>", ...]}: one quote for each problem the row '
            "names, in the row's order, at most 3 — the exact words of the current version that show that "
            "problem dealt with (8 to 200 characters, copied, not paraphrased), or, for a length or a count, "
            "the measured result as the requirements list it. The first quote answers the row's first "
            "problem; a problem that was only a line now deleted needs no quote. Name only a row you can "
            "show that way; one whose change is still to be made stays undecided. Each quote is checked "
            "against the saved text before the row is recorded:\n"
            + "\n".join(
                f"- {f.stage_label or f.stage_id} {f.id}"
                + (f" ({f.severity})" if f.severity else "")
                + (f" [proposed: {f.proposed}]" if f.proposed else "")
                + f": {f.text.strip()}"
                + (f" — suggested change: {f.suggested_change.strip()}" if f.suggested_change.strip() else "")
                for f in state.open_findings_elsewhere
            )
        )
    if state.waiting_on_user:
        # 12 Nov (a client): "If one answer clears three blockers, Go should ask once, apply the
        # answer everywhere it matters, and keep going." The planner saw one stage and asked
        # one question at a time, so each of these came up as its own stop.
        facts.append(
            "ALREADY WAITING ON THE USER, ACROSS THE WHOLE PROJECT. The page shows them all of these together "
            "the next time the run stops, and each answer is recorded as a fact and applied wherever it matters. "
            "Do not ask any of them again in other words, and do not stop for one while there is work that does "
            "not depend on it: do that work first. When nothing else can go ahead, choose request_user_decision "
            "and ask the ONE question whose answer unblocks the most, in a way that settles as many of these as "
            "it can at once:\n" + "\n".join(f"- {' '.join(line.split())[:300]}" for line in state.waiting_on_user)
        )
    if state.tools:
        facts.append("TOOLS: " + ", ".join(f"{k}={'yes' if v else 'no'}" for k, v in sorted(state.tools.items())))
    workflow_line = (
        [
            f"WORKFLOW: {state.workflow.label} — "
            + " › ".join(
                s.label + (" [chapters]" if s.renderer == "long_form" else " [review table]" if s.renderer == "review" else "")
                for s in state.workflow.stages
            )
        ]
        if state.workflow is not None and state.workflow.stages else []
    )
    ex = state.workflow.execution if state.workflow is not None else None
    if ex is not None and (ex.kind == "ongoing" or ex.success_criterion.strip()):
        # 7 Oct: the objective's own criterion, kept when the workflow was
        # designed; the last stage is not it (Sean, 6 Oct, email 10).
        workflow_line.append(
            f"EXECUTION: {'ongoing — rounds continue until the criterion is met or a stop condition holds' if ex.kind == 'ongoing' else 'finite'}."
            + (f" Done means: {ex.success_criterion.strip()}." if ex.success_criterion.strip() else "")
            + (f" Stop short of it when: {'; '.join(ex.stop_conditions)} (a stop condition ends the work by "
               "finishing the document with the gap stated, never by asking the user; a choice it keeps for the "
               "user, such as which source governs or whether to approve an exception, is asked of them by the page "
               "once the document states it as open, so never decide it and never write it as decided)." if ex.stop_conditions else "")
            + " Reaching the last stage does not by itself meet the objective."
        )
    return "\n".join([
        f"OBJECTIVE (authoritative): {inputs.objective}",
        f"Audience: {inputs.audience or '(not set)'}",
        f"Constraints: {inputs.constraints or '(none)'}",
        *([context_block(inputs, limit=PLANNER_CONTEXT_MAX)] if context_block(inputs) else []),
        "",
        *workflow_line,
        f"CURRENT STAGE: {state.stage_label or state.stage_id}",
        f"What this stage asks for: {state.stage_instruction or '(no instruction)'}",
        f"Next stage: {state.next_stage_label or '(this is the last stage)'}",
        "Requirements met: " + ("; ".join(state.criteria_met) or "(none)"),
        "Requirements still open: " + ("; ".join(state.criteria_unmet) or "(none)"),
        f"Latest evaluation: {state.evaluation or '(not checked yet)'}",
        "Earlier stages (complete = approved for use; an assumption or inference in one is still "
        "an assumption, not a confirmed fact): " + ("; ".join(state.prior_stages) or "(none)"),
        *(
            [
                "",
                "ALREADY DECIDED ON THIS PROJECT, by the user, earlier (possibly in an earlier "
                "session). Build on these. Do not ask again about something settled here, and do "
                "not go back on one without saying why:",
                *[f"- {line}" for line in state.memory],
                "",
            ]
            if state.memory else []
        ),
        *facts,
        "",
        "--- WHAT THIS STAGE HOLDS NOW (may be trimmed) ---",
        state.artifact_excerpt.strip() or "(nothing has been drafted on this stage yet)",
        "--- END ---",
        *manuscript_block,
        "",
        "Moves made so far in this run (oldest first):",
        steps,
    ])


def build_next_action_prompt(
    inputs: PMInput, state: AgentState, allowed: list[str], policy: str
) -> tuple[str, str]:
    """Build (system, user) for choosing the next move. Pure."""
    system = _shared_system(inputs, [], f"{_NEXT_ACTION_INSTRUCTION}\n\n{POLICY_TEXT.get(policy, POLICY_TEXT['guided'])}")
    menu = "\n".join(
        f"- {a.key}: {a.label}. {a.when}" for a in AGENT_ACTIONS if a.key in set(allowed)
    )
    user = f"{_format_state(inputs, state)}\n\nMOVES AVAILABLE NOW:\n{menu}\n\nChoose the next move."
    return system, user


#: The Go panel's own buttons, on every page Go runs on.
_GO_BUTTONS = ("Resume", "Stop", "Go")


def _named_control(params: dict, controls: list[AgentControl] | None) -> dict:
    """Keep `params.control` only when it is a button the page really has, in the
    page's own words; anything else the planner named is dropped."""
    if "control" not in params:
        return params
    named = str(params.get("control") or "").strip().lower()
    real = next((c.label for c in (controls or []) if c.label.strip().lower() == named), None)
    kept = {k: v for k, v in params.items() if k != "control"}
    if real:
        kept["control"] = real
    else:
        logger.warning(f"Planner named a button that is not on the page: {params.get('control')!r}")
    return kept


def parse_next_action(result: object, allowed: list[str], controls: list[AgentControl] | None = None) -> NextAction:
    """Validate the planner's choice. Anything outside the list becomes a question
    to the user rather than an invented action."""
    permitted = set(allowed) & ACTION_KEYS
    if not isinstance(result, dict):
        return _ask("I could not work out a next move from the current state. What should happen next?")
    key = str(result.get("action_key") or "")
    if key not in permitted:
        logger.warning(f"Planner chose {key!r}, outside the allowed actions; asking the user instead")
        fallback = _ask("I could not settle on a next step that I can carry out from here. What would you like to do next?")
        # The browser shows what the stage is really waiting for, when it knows (8 Nov).
        fallback.params = {"unplanned": key[:60]}
        return fallback
    params = _named_control(result.get("params") if isinstance(result.get("params"), dict) else {}, controls)
    if "rows_addressed" in params:
        rows = _rows_addressed(params.pop("rows_addressed"))
        if rows:
            params["rows_addressed"] = rows
    question = result.get("decision_question")

    # The words around params.control are shown to the user too; a button
    # named there that the page lacks is rewritten (3 Oct: "Press Generate
    # Outline" on the Approval stage). Go's own Resume and Stop always exist.
    def shown(text: object) -> str:
        return scrub_button_mentions(str(text or "").strip(), controls, also=_GO_BUTTONS)

    # A reason or an instruction reaches the user as well (a block's reason, a
    # skip's, a revision's), and named a button the page lacked (Sean, 10 Oct,
    # email 6.9: "Generate outline/results artifact").
    for field in ("reason", "instruction", "question"):
        if isinstance(params.get(field), str):
            params[field] = shown(params[field])

    return NextAction(
        action_key=key,
        params=params,
        # Asked for in one or two sentences; a longer one is cut where a
        # request that carries it can still be accepted (Sean, 23 Oct: a web
        # search refused because its purpose, the rationale, ran past 600).
        rationale=_at_most(shown(result.get("rationale")), MAX_RATIONALE),
        expected_outcome=shown(result.get("expected_outcome")),
        needs_user_decision=bool(result.get("needs_user_decision")) or key == "request_user_decision",
        decision_question=shown(question) if question else None,
        decision_choices=_choices(result.get("decision_choices"), shown) if question else [],
        objective_complete=bool(result.get("objective_complete")) or key == "declare_objective_complete",
    )


def _rows_addressed(raw: object) -> list[dict[str, object]]:
    """Up to 12 rows as ``{"id", "quotes"}``: a short id and 1–3 quotes of 8–300
    characters (a single ``"quote"`` is read as one). A row with any quote out of
    shape is dropped whole, as is anything else. The browser checks each quote
    against the saved text before anything is recorded."""
    if not isinstance(raw, list):
        return []
    out: list[dict[str, object]] = []
    for item in raw[:12]:
        if not isinstance(item, dict):
            continue
        row_id = item.get("id")
        given = item.get("quotes", item.get("quote"))
        quotes = [given] if isinstance(given, str) else given
        if not isinstance(row_id, str) or not isinstance(quotes, list) or not 1 <= len(quotes) <= 3:
            continue
        if not all(isinstance(q, str) and 8 <= len(q.strip()) <= 300 for q in quotes):
            continue
        row_id = row_id.strip()
        if row_id and len(row_id) <= 40:
            out.append({"id": row_id, "quotes": [q.strip() for q in quotes]})
    return out


def _choices(raw: object, shown) -> list[str]:
    """2–4 distinct, short answers; anything else is no choices (an open question)."""
    if not isinstance(raw, list):
        return []
    out: list[str] = []
    for item in raw:
        text = " ".join(shown(item).split())[:120] if isinstance(item, str) else ""
        if text and text.lower() not in {o.lower() for o in out}:
            out.append(text)
    return out[:4] if len(out) >= 2 else []


def _ask(question: str) -> NextAction:
    return NextAction(
        action_key="request_user_decision",
        rationale="The next move could not be chosen safely on its own.",
        needs_user_decision=True,
        decision_question=question,
    )


#: Times the planner is asked for a move before the run stops on an error. On Sonnet 5.5
#: (6 Nov, production) about one reply in seven came back as prose, and each stopped the run.
_PLANNER_TRIES = 3
_PLANNER_REMINDER = "\n\nYour last reply was not a JSON object. Reply with the JSON object only, with no words around it."
#: 900 cut a reply off mid-object on a large project, and what came back named no move, so
#: Go asked "what would you like to do next?" about work it could do (9 Nov, production).
_PLANNER_MAX_TOKENS = 2_500


async def choose_next_action(
    client: OpenRouterClient, model: str | None, inputs: PMInput, state: AgentState,
    allowed: list[str], policy: str,
) -> NextAction:
    system, user = build_next_action_prompt(inputs, state, allowed, policy)
    for attempt in range(_PLANNER_TRIES):
        try:
            result, _usage = await client.generate_json(
                prompt=user if attempt == 0 else user + _PLANNER_REMINDER,
                system=system, temperature=0.2, max_tokens=_PLANNER_MAX_TOKENS, model=model,
            )
            break
        except NotJSONError:
            if attempt == _PLANNER_TRIES - 1:
                raise
            logger.warning("Planner did not answer in JSON; asking again")
    return parse_next_action(result, allowed, state.controls)


# --- performing a reasoning move --------------------------------------------------

_REASON_GUIDE = {
    "derive": "Derive the result step by step from what is already established. Show every step.",
    "prove": "Prove the claim. State what is assumed, then the argument, then what exactly is shown.",
    "simplify": "Reduce it to its essential form. Show what was removed and why that is safe.",
    "limiting_case": "Test the result at its limits and at known special cases. Say where it holds and where it does not.",
    "try_contradiction": "Assume the opposite and follow it. Say whether it breaks, and exactly where.",
    "falsify_hypothesis": "State precisely what observation or result would prove the hypothesis wrong, and whether the work so far rules it in or out.",
    "compare_alternatives": "Set the competing explanations side by side and weigh each against the evidence. Say which survives and why.",
    "update_assumptions": "Name the assumption that no longer holds, what replaces it, and what that changes downstream.",
}


def build_reason_prompt(
    inputs: PMInput, state: AgentState, action_key: str, params: dict
) -> tuple[str, str]:
    guide = _REASON_GUIDE.get(action_key, "Do this step carefully and show the work.")
    label = ACTIONS_BY_KEY[action_key].label if action_key in ACTIONS_BY_KEY else action_key
    system = _shared_system(inputs, [], (
        f"GO MODE — PERFORM: {label.upper()}. {guide} This is reasoning on the page: "
        "you are not running code, measuring or looking anything up, and you must not "
        "write as though you had. If a step needs a computation or data you do not "
        "have, say so plainly instead of estimating it. Return Markdown."
    ))
    focus = params.get("focus") or params.get("goal") or ""
    user = f"{_format_state(inputs, state)}\n\n{('Focus: ' + str(focus)) if focus else ''}\n\nPerform the move now."
    return system, user


# --- code: write, then (elsewhere) run, then interpret ------------------------------

_WRITE_CODE_INSTRUCTION = (
    "GO MODE — WRITE CODE. Write one self-contained Python 3 script that computes "
    "what is asked. Standard library, numpy, scipy, sympy, matplotlib and pandas "
    "are available; nothing else, and no network access. "
    # 26 Oct (production, connective constant): the script tried to build a C
    # enumerator, found no compiler, and stopped the run as missing data.
    "There is no compiler and no other language — no cc, gcc, clang, no "
    "subprocess builds: write the whole computation in Python itself, smaller "
    "if it must be (say so with a `reduced:` line). Print every result the "
    "reader needs on its own line as `label: value`, so each can be recorded. "
    "Save any plot to /out/<name>.png. "
    # 9 Oct (production replay): a sweep of 61 long integrations hit the
    # sandbox's limit twice, and nothing was recorded.
    "TIME: the script must finish within 30 seconds on 2 CPUs. Size the computation to fit — "
    "vectorise, use fewer points, a coarser grid or a shorter integration — and print one line "
    "`reduced: <what was reduced and why>` whenever you cut the scope, so the record says so. "
    "Prefer a smaller computation that finishes over a complete one that does not. "
    # 26 Oct (production, connective constant): scripts that stopped on their own
    # time budget exited 2, so the batches they had finished counted as a failed
    # run and the next script was never shown them.
    "A script that stops early on its own time budget has a partial result, not a "
    "failure: print everything it finished, a `reduced:` line saying where it "
    "stopped, and exit normally (code 0). A non-zero exit is only for code that "
    "failed or for MISSING_DATA. "
    "DATA: the project's files, if any, are listed in the state below with their "
    "paths under /data, their columns and a few sample rows. Read them with "
    "pandas, or the csv or json modules. Use only files that "
    "are listed, by the exact path shown; never invent a file, a column or a "
    "value. If the goal needs data that is not listed, do not make data up and "
    "do not compute on placeholders: write a script that prints one line, "
    "`MISSING_DATA: <exactly what is missing, as one plain sentence>`, and then "
    "calls `raise SystemExit(2)`. That line is recorded as the reason the run "
    "was not made. MISSING_DATA is only for the project's data — never for a "
    "missing tool, library or compiler, which you work around in Python. Never report a run that could not be made as a `status:` "
    "line or as an ordinary result: a clean exit means the analysis was "
    "carried out, and the row is marked Completed. Return "
    "ONLY the code — no prose, no fences, and never any claimed output: the code "
    "has not been run, and you do not know what it will print."
)


class EarlierRun(BaseModel):
    """What one of the project's earlier clean runs printed, for the next script to build on."""
    when: str = Field(default="", max_length=40)
    stdout: str = Field(default="", max_length=8_000)


#: 26 Oct (production, connective constant): three runs printed the batch
#: counts a fourth was to sum, and the fourth said MISSING_DATA — a script
#: sees only /data, and nothing had told it what the runs before it printed.
_EARLIER_RUNS_RULE = (
    "EARLIER RUNS: the output of this project's earlier clean runs is below. "
    "Those printed values are this project's own results, not missing data: when "
    "the goal builds on them, write the values you need into the script as "
    "constants and print one line `from_earlier_run: <which run, which values>`. "
    "Recompute only what no earlier run printed. MISSING_DATA is never for a "
    "value an earlier run printed."
)


def _format_earlier_runs(runs: list[EarlierRun]) -> str:
    if not runs:
        return ""
    blocks = [f"--- EARLIER RUN {i} ({r.when or 'time not recorded'}) PRINTED ---\n{r.stdout.strip()}" for i, r in enumerate(runs, 1) if r.stdout.strip()]
    return ("\n\n" + "\n\n".join(blocks) + "\n--- END OF EARLIER RUNS ---") if blocks else ""


def build_write_code_prompt(
    inputs: PMInput, state: AgentState, goal: str, kind: str, earlier_runs: list[EarlierRun] | None = None,
) -> tuple[str, str]:
    runs = earlier_runs or []
    system = _shared_system(inputs, [], _WRITE_CODE_INSTRUCTION + (" " + _EARLIER_RUNS_RULE if runs else ""))
    user = (
        f"{_format_state(inputs, state)}{_format_earlier_runs(runs)}\n\n"
        f"Write code for this {'simulation' if kind == 'simulation' else 'computation'}: {goal or 'the next computation the work needs'}"
    )
    return system, user


_FENCE = re.compile(r"^```[a-zA-Z0-9]*\s*\n|\n?```\s*$")


def clean_code(text: str) -> str:
    """Strip a Markdown fence a model adds despite being told not to."""
    return _FENCE.sub("", text.strip()).strip()


_INTERPRET_INSTRUCTION = (
    "GO MODE — INTERPRET A RESULT. The code below WAS executed, and its real "
    "output is given. Say what the output shows for the objective, citing the "
    "printed values exactly as they appear. Never state a number that is not in "
    "the output. If it exited with an error, say what failed and what to change. "
    "If the output does not settle the question, say what would. Return Markdown."
)


def build_interpret_prompt(
    inputs: PMInput, state: AgentState, code: str, stdout: str, stderr: str, exit_code: int | None
) -> tuple[str, str]:
    system = _shared_system(inputs, [], _INTERPRET_INSTRUCTION)
    user = "\n".join([
        _format_state(inputs, state),
        "",
        "--- CODE THAT WAS RUN ---",
        code.strip(),
        "--- EXIT CODE ---",
        str(exit_code),
        "--- STDOUT ---",
        stdout.strip() or "(nothing printed)",
        "--- STDERR ---",
        stderr.strip() or "(empty)",
        "--- END ---",
        "",
        "Interpret the result.",
    ])
    return system, user


# --- the calls --------------------------------------------------------------------

#: Room for a reasoning step's answer, and over `llm_client.LONG_ANSWER_TOKENS`
#: so a reasoning model reasons at low effort. At 4,000 its reasoning got a
#: 2,048-token hint, overran it working estimators out by hand from 21 counts,
#: and returned no text (26 Oct, connective constant: finish_reason='length').
REASON_MAX_TOKENS = 8_000


async def perform_reason(
    client: OpenRouterClient, model: str | None, inputs: PMInput, state: AgentState,
    action_key: str, params: dict,
) -> tuple[str, dict[str, int]]:
    system, user = build_reason_prompt(inputs, state, action_key, params)
    return await client.generate(prompt=user, system=system, temperature=0.4, max_tokens=REASON_MAX_TOKENS, model=model)


#: Room for a whole script. At 4,000 — which a reasoning model's reasoning
#: shares — a 160-line fitting script was cut off mid-line, and Go ran the
#: same unfinished script three times (25 Oct, connective constant). At this
#: ceiling the call also reasons at low effort (`llm_client._token_budget`).
WRITE_CODE_MAX_TOKENS = 12_000

#: The rewrite is made only if the first call left time for it inside the
#: function's limit (`llm_client.DEFAULT_TIMEOUT`).
REWRITE_IF_FIRST_TOOK_UNDER_S = 25.0

_REWRITE_CUT_OFF = (
    "Your previous script could not run: Python reported {error}. It was most "
    "likely cut off before it ended. Write the whole script again, complete, and "
    "shorter: at most about 150 lines, no comments, no repeated blocks — loop "
    "over cases instead of writing each one out."
)


def syntax_error(code: str) -> str | None:
    """Why the script would not even start, or None. Compiled, never run."""
    try:
        compile(code, "main.py", "exec")
    except SyntaxError as e:
        return f"{e.msg} at line {e.lineno}"
    except ValueError as e:  # a null byte
        return str(e)
    return None


def _add_usage(a: dict[str, int], b: dict[str, int]) -> dict[str, int]:
    return {k: a.get(k, 0) + b.get(k, 0) for k in {*a, *b}}


async def write_code(
    client: OpenRouterClient, model: str | None, inputs: PMInput, state: AgentState, goal: str, kind: str,
    earlier_runs: list[EarlierRun] | None = None,
) -> tuple[str, dict[str, int]]:
    system, user = build_write_code_prompt(inputs, state, goal, kind, earlier_runs)
    started = time.monotonic()
    text, usage = await client.generate(prompt=user, system=system, temperature=0.2, max_tokens=WRITE_CODE_MAX_TOKENS, model=model)
    code = clean_code(text)
    error = syntax_error(code)
    if error is None or time.monotonic() - started > REWRITE_IF_FIRST_TOOK_UNDER_S:
        return code, usage
    # One rewrite, told why. If that too fails, it runs as written and the
    # interpretation says what failed — Go's labels come from what ran.
    retry, more = await client.generate(
        prompt=f"{user}\n\n{_REWRITE_CUT_OFF.format(error=error)}", system=system, temperature=0.2,
        max_tokens=WRITE_CODE_MAX_TOKENS, model=model,
    )
    return clean_code(retry), _add_usage(usage, more)


async def interpret_result(
    client: OpenRouterClient, model: str | None, inputs: PMInput, state: AgentState,
    code: str, stdout: str, stderr: str, exit_code: int | None,
) -> tuple[str, dict[str, int]]:
    system, user = build_interpret_prompt(inputs, state, code, stdout, stderr, exit_code)
    return await client.generate(prompt=user, system=system, temperature=0.2, max_tokens=2500, model=model)


# --- deciding the routine findings of a review table (B3) ---------------------------

class TriageStatus(BaseModel):
    value: str
    label: str = ""
    requires_reason: bool = False


class TriageDecision(BaseModel):
    id: str
    status: str
    reason: str = ""


_TRIAGE_INSTRUCTION = (
    "GO MODE — DECIDE THE ROUTINE FINDINGS. Below are findings from a review of "
    "the work, each with an id. They are the routine ones (minor or moderate); "
    "the ones that would change the structure or the argument have been kept "
    "back for the user. For EACH id, choose exactly one of the statuses offered "
    "and give a one-sentence reason where the status demands one — a reason is "
    "what makes a deferral or rejection a decision rather than a shrug. Accept "
    "a finding that is right; reject one that is wrong about the text; defer one "
    "that is right but belongs to a later pass. Decide only the ids given; never "
    "invent one.\n\n"
    "Return JSON only, in exactly this shape:\n"
    "{\n"
    '  "decisions": [ {"id": "...", "status": "one of the statuses", "reason": "one sentence or empty"} ]\n'
    "}"
)


_PROPOSE_INSTRUCTION = (
    "PROPOSE A STATUS FOR EACH ROW. Below are the rows of a check table, each "
    "with an id, as the draft wrote them. For each id, propose the one status "
    "the row's OWN text supports, with a one-sentence reason in the row's own "
    "terms. The user will confirm or change every proposal, so choose what the "
    "text actually says was done or found — never a stronger status than it "
    "supports: a comparison with earlier work is not a reproduction, and "
    "'partly addressed' is not 'ruled out'. If a row's text does not settle "
    "it, leave that id out. Decide only the ids given; never invent one.\n\n"
    "Return JSON only, in exactly this shape:\n"
    "{\n"
    '  "decisions": [ {"id": "...", "status": "one of the statuses", "reason": "one sentence"} ]\n'
    "}"
)


def build_triage_prompt(
    inputs: PMInput, state: AgentState, items: list[dict], statuses: list[TriageStatus], mode: str = "triage"
) -> tuple[str, str]:
    """Build (system, user) for deciding routine findings, or proposing row statuses. Pure."""
    system = _shared_system(inputs, [], _PROPOSE_INSTRUCTION if mode == "propose" else _TRIAGE_INSTRUCTION)
    menu = "\n".join(
        f"- {s.value}: {s.label or s.value}" + (" (reason required)" if s.requires_reason else "")
        for s in statuses
    )
    rows = "\n".join(
        f"- id={item.get('id', '?')}: " + "; ".join(f"{k}: {v}" for k, v in item.items() if k != "id" and str(v).strip())
        for item in items
    ) or "(none)"
    if mode == "propose":
        user = f"{_format_state(inputs, state)}\n\nSTATUSES OFFERED:\n{menu}\n\nROWS:\n{rows}\n\nPropose a status for each row its text settles."
    else:
        user = f"{_format_state(inputs, state)}\n\nSTATUSES OFFERED:\n{menu}\n\nFINDINGS TO DECIDE:\n{rows}\n\nDecide each one."
    return system, user


def parse_triage(
    result: object, item_ids: set[str], statuses: list[TriageStatus], reason_always: bool = False
) -> list[TriageDecision]:
    """Keep only decisions for the ids given, with a status offered, and a reason where demanded
    (always, for a proposal: the reason is what the user confirms)."""
    if not isinstance(result, dict) or not isinstance(result.get("decisions"), list):
        return []
    by_value = {s.value: s for s in statuses}
    out: list[TriageDecision] = []
    seen: set[str] = set()
    for raw in result["decisions"]:
        if not isinstance(raw, dict):
            continue
        item_id = str(raw.get("id") or "")
        status = str(raw.get("status") or "").strip()
        reason = str(raw.get("reason") or "").strip()
        if item_id not in item_ids or item_id in seen or status not in by_value:
            continue
        if (reason_always or by_value[status].requires_reason) and not reason:
            continue
        seen.add(item_id)
        out.append(TriageDecision(id=item_id, status=status, reason=reason))
    return out


async def triage_findings(
    client: OpenRouterClient, model: str | None, inputs: PMInput, state: AgentState,
    items: list[dict], statuses: list[TriageStatus], mode: str = "triage",
) -> list[TriageDecision]:
    system, user = build_triage_prompt(inputs, state, items, statuses, mode)
    result, _usage = await client.generate_json(
        prompt=user, system=system, temperature=0.2, max_tokens=1_500, model=model,
    )
    return parse_triage(result, {str(i.get("id")) for i in items if i.get("id")}, statuses, reason_always=mode == "propose")
