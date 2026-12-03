"""The fixed set of moves Go mode can make (PM-17, PM-19).

A closed list, deliberately. The planner model chooses among these and cannot
invent a new kind of action; each key maps to exactly one way of being
performed in the client, and to the execution label that performing it can
honestly earn. The frontend mirror is frontend/src/lib/agent/actions.ts;
actions-drift.test.ts keeps the two identical.

Sean, Sep 10: "For theorem/physics/research work, that next-best-action loop
might choose among: derive; prove; simplify; test a limiting case; try a
contradiction; run a computation; falsify a hypothesis; compare alternatives;
check literature; update assumptions."
"""

from __future__ import annotations

from typing import Literal

from pydantic import BaseModel

Family = Literal["research", "writing", "workflow"]


class AgentAction(BaseModel):
    key: str
    family: Family
    label: str
    #: One line the planner reads to know when this is the right move.
    when: str
    #: Stops a Checkpoint run for the user's approval before it is performed.
    important: bool = False


AGENT_ACTIONS: list[AgentAction] = [
    # --- research: Sean's list, in his order ---------------------------------
    AgentAction(key="derive", family="research", label="Derive",
                when="Work a result out step by step from what is already established."),
    AgentAction(key="prove", family="research", label="Prove",
                when="Turn a claim that is believed into one that is shown."),
    AgentAction(key="simplify", family="research", label="Simplify",
                when="Reduce an expression, model or argument to its essential form."),
    AgentAction(key="limiting_case", family="research", label="Test a limiting case",
                when="Check the result behaves correctly at extremes or known special cases."),
    AgentAction(key="try_contradiction", family="research", label="Try a contradiction",
                when="Assume the opposite and see whether it breaks."),
    AgentAction(key="run_computation", family="research", label="Run a computation",
                when="A number, plot or simulation would settle the question better than argument. "
                     "Params: goal (what to compute), kind ('computation' or 'simulation'), and "
                     "row (the number of the row in this stage's table that the computation carries out, "
                     "when it carries out exactly one of them; otherwise leave it out).",
                important=True),
    AgentAction(key="falsify_hypothesis", family="research", label="Falsify a hypothesis",
                when="State what would prove the current hypothesis wrong, and test it."),
    AgentAction(key="compare_alternatives", family="research", label="Compare alternatives",
                when="Weigh competing explanations or approaches against the evidence."),
    AgentAction(key="check_literature", family="research", label="Check literature",
                when="What is already known or published would change the next step. With no params it looks "
                     "the works this project already lists up in OpenAlex. Params: query (a few plain search "
                     "words for the topic) searches OpenAlex for works not yet listed; give it when no works "
                     "are listed, or the list is missing what the question needs."),
    AgentAction(key="search_web", family="research", label="Search the web",
                when="The work needs current public facts the project does not hold (market figures, a company's "
                     "filings or news, a regulation). Offered only while the project's Web access is on. Params: "
                     "query (a few plain search words). The sources found are saved; every stage cites them as [S1]…"),
    AgentAction(key="update_assumptions", family="research", label="Update assumptions",
                when="Something found so far means an assumption no longer holds.",
                important=True),
    # --- writing: the stage's own work --------------------------------------
    AgentAction(key="draft_stage", family="writing", label="Draft this stage",
                when="The stage has no draft yet."),
    AgentAction(key="evaluate_stage", family="writing", label="Check this stage",
                when="There is a draft that has not been checked against the objective."),
    AgentAction(key="revise_stage", family="writing", label="Revise this stage",
                when="The draft has specific problems worth fixing. Params: instruction.",
                important=True),
    # 4 Oct: a cut-off draft is finished before anything else is done to it.
    AgentAction(key="continue_writing", family="writing", label="Continue writing",
                when="The current draft was cut off before it finished. Continues it from where "
                     "it stopped, as a new version."),
    # B2b: the stage-specific work the buttons do, as moves (Sean, 28 Sep, item 2).
    AgentAction(key="generate_outline", family="writing", label="Generate the outline",
                when="There is no outline yet — on the outline stage, or on a drafting stage whose "
                     "outline is built from the stages already done. Produces titles and abstracts "
                     "as a saved outline version for the user to approve or edit."),
    AgentAction(key="draft_sections", family="writing", label="Draft the sections",
                when="Drafting: the approved outline has sections not yet written. Writes every "
                     "unwritten section through the job queue and waits for them.",
                important=True),
    AgentAction(key="revise_sections", family="writing", label="Revise the sections",
                when="Revision or Editing: rewrite the written sections applying this stage's brief "
                     "and the findings accepted before it. The manuscript is saved as a version first.",
                important=True),
    # 6 Nov: an example's sample batch is judged by Go, not carried to the box by hand.
    AgentAction(key="assess_batch", family="writing", label="Assess the pasted batch",
                when="This stage judges a batch of items, it was given one (a curated example's sample), and "
                     "nothing is judged yet. Judges each item against the earlier stages. No params."),
    # 27 Nov (Sean): Go researches and drafts an outreach round; approving and sending stay the user's.
    AgentAction(key="research_contacts", family="research", label="Fill in the blanks on the contact list",
                when="An outreach contact list has rows missing a person, an address or a detail, and Web access is on. "
                     "Searches the web for them, five at a time, and keeps only what a page shows. No params."),
    AgentAction(key="draft_outreach", family="writing", label="Write the outreach emails",
                when="An outreach Message stage with no standard message (writes it from the brief), or a Drafts stage "
                     "whose emails do not match the contacts and the message (makes them). Never approves or sends. No params."),
    AgentAction(key="apply_findings", family="writing", label="Apply the findings",
                when="The latest check of this draft produced findings that have not been applied. "
                     "Revises the draft against them as a new version.",
                important=True),
    AgentAction(key="triage_findings", family="writing", label="Decide the routine findings",
                when="A review table has undecided minor or moderate findings. Decides each of "
                     "those (accept, defer or reject, with a reason); major ones are left for the user.",
                important=True),
    AgentAction(key="propose_statuses", family="writing", label="Propose a status for each row",
                when="A check table (alternatives, validation, final open items) has rows with no status. "
                     "Proposes the status each row's own text supports, with its reason; the user confirms.",
                important=True),
    AgentAction(key="recheck_stage", family="writing", label="Repair a reopened stage",
                when="Only offered when a change to the brief or the accepted facts reopened a finished stage. "
                     "Revises that stage so what the change superseded is replaced and what still holds is kept, "
                     "then marks it complete again. Params: stage_id.",
                important=True),
    AgentAction(key="confirm_proposals", family="writing", label="Confirm the routine proposals",
                when="Only offered when routine decisions are set to 'handle them for me' and rows carry proposed "
                     "statuses that can stand as they are. Confirms them under the user's policy."),
    AgentAction(key="extract_facts", family="writing", label="Record the facts in the attached documents",
                when="Only offered when routine decisions are set to 'handle them for me' and the project has attached "
                     "documents whose facts are not yet on record. Reads them and records each stated fact, quoted from "
                     "its file, as an accepted fact."),
    # --- workflow ---------------------------------------------------------------
    AgentAction(key="propose_skip", family="workflow", label="Suggest skipping this stage",
                when="This stage may be skipped, and for THIS objective an expert would not do it next "
                     "(for example: external literature before any internal data has been looked at). "
                     "Params: reason (one or two plain sentences: why not now, and what to do instead). "
                     "The user decides; nothing is skipped unless they agree — except an optional stage under "
                     "Autonomous with routine decisions handled by you, which is skipped at once with your reason."),
    AgentAction(key="propose_next_round", family="workflow", label="Suggest the next round",
                when="This stage closes a round of open-ended work and the question it ends on is worth "
                     "another round. Params: reason (one or two plain sentences: what the next round should "
                     "pursue, and why it is worth it). The user starts the round; it is their decision."),
    AgentAction(key="return_to_stage", family="workflow", label="Go back to an earlier stage",
                when="Only offered under Autonomous with routine decisions handed to Go. Either the saved work on "
                     "this stage says more investigation is needed that belongs to an earlier stage — a run that was "
                     "not made, a further sweep or case, a source to obtain, a method that must change, another "
                     "explanation to examine — or the user has just answered and carrying out their answer means "
                     "changing what an earlier stage holds. Go back to the stage that does that work (one listed "
                     "under GO BACK TO), do it, and the stages after it are rechecked from the new results. Params: "
                     "stage_id, reason (one plain sentence: what in the saved work or the answer asks for it), work "
                     "(what is to be done there, specifically: the runs, cases, source or change).",
                important=True),
    # 25 Oct (Sean, quantum gravity): the next calculation was named, written
    # into the report as a new stage, and never became one.
    AgentAction(key="add_stage", family="workflow", label="Add a stage for the next task",
                when="Only offered under Autonomous with routine decisions handed to Go. The saved work names a "
                     "next task PromptMaster can carry out now — a calculation, analysis, derivation, draft or check "
                     "— that no stage of the workflow does. Adds it as a stage and starts it; the deliverable is "
                     "rechecked from its results. Never write a proposed stage into a document instead. Params: "
                     "title (a stage title of a few words), kind ('write', 'list' or 'check'), work (what to "
                     "produce, as an instruction), reason (one plain sentence: what in the saved work names it), and "
                     "after (the id of the stage it follows, when the user said where: \"between Draft labels and "
                     "Final handoff\" is after Draft labels; omit it otherwise). A stage put where the user asked is "
                     "worked once the stages before it are finished.",
                important=True),
    AgentAction(key="commit_delegated", family="workflow", label="Commit a routine approval",
                when="Only offered when the project's routine decisions are set to 'handle them for me' and an "
                     "approval on this stage is a routine one. Checks the stage against that approval and, if it "
                     "holds, commits it under the user's policy. Params: criterion_id."),
    AgentAction(key="advance_stage", family="workflow", label="Move to the next stage",
                when="This stage's work is done and checked.", important=True),
    AgentAction(key="mark_blocked", family="workflow", label="Mark this stage stuck",
                when="A missing tool or missing data stops progress. Params: reason (one plain sentence saying exactly what is missing), "
                     "block_kind — exactly one of 'data_missing' (data, a file, a source or a measurement has not been provided), "
                     "'tool_missing' (a tool or capability is not available), 'needs_decision' (only a choice by the user is missing); "
                     "when more than one holds, block_kind is the main one and block_kinds lists them all."),
    AgentAction(key="request_user_decision", family="workflow", label="Ask the user",
                when="A real choice only the user can make is needed. Set decision_question."),
    AgentAction(key="declare_objective_complete", family="workflow", label="Check the objective is met",
                when="The objective is met and nothing needs another pass.", important=True),
]

ACTION_KEYS: frozenset[str] = frozenset(a.key for a in AGENT_ACTIONS)
ACTIONS_BY_KEY: dict[str, AgentAction] = {a.key: a for a in AGENT_ACTIONS}

#: Reasoning moves performed by /api/agent/reason. Their honest label is
#: "discussed" — nothing was run.
REASONING_ACTIONS: frozenset[str] = frozenset({
    "derive", "prove", "simplify", "limiting_case", "try_contradiction",
    "falsify_hypothesis", "compare_alternatives", "update_assumptions",
})
