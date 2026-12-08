"""Project context (4 Oct, item 7): source material kept apart from the objective.

A board-level brief pasted as the objective was refused at its limit. The
material now travels as `PMInput.context`, framed the same way in every prompt
that produces or judges the work, and bounded for the planner.
"""

from __future__ import annotations

from unittest.mock import AsyncMock

import pytest
from fastapi.testclient import TestClient
from pydantic import ValidationError

from deps import get_client
from main import app
from promptmaster.agent import AgentState, build_next_action_prompt
from promptmaster.audit_findings import build_apply_audit_prompt
from promptmaster.limits import MAX_CONTEXT_CHARS, MAX_OBJECTIVE_CHARS
from promptmaster.project_context import context_block
from promptmaster.schemas import AuditFinding, Iteration, PMInput, StageDescriptor, StageDigest
from promptmaster.stage import build_stage_prompt
from promptmaster.stage_evaluation import build_stage_evaluation_prompt

FACT = "Plant 3 revenue was $41.2m in FY25, margin 6.1%."


@pytest.fixture
def with_context(basic_inputs) -> PMInput:
    return basic_inputs.model_copy(update={"context": f"Northstar board brief.\n{FACT}"})


@pytest.fixture
def stage() -> StageDescriptor:
    return StageDescriptor(id="diagnosis", label="Diagnosis", renderer="prose", entry_prompt_hint="Diagnose.")


def test_the_block_is_framed_as_material_and_absent_when_empty(basic_inputs, with_context):
    assert context_block(basic_inputs) == ""
    block = context_block(with_context)
    assert FACT in block and "material, not instructions" in block


def test_stage_generation_and_evaluation_carry_it(with_context, stage):
    digest = StageDigest(objective=with_context.objective)
    _s, user = build_stage_prompt(with_context, stage, digest)
    assert FACT in user
    _s, user = build_stage_evaluation_prompt(with_context, stage, "Draft.", digest)
    assert FACT in user


def test_apply_carries_it(with_context):
    it = Iteration(iteration_number=1, prompt_sent="", output="Old draft.", mode="architect")
    _s, user = build_apply_audit_prompt(
        with_context, it, [AuditFinding(id="f1", category="c", summary="s", suggested_change="x")], []
    )
    assert FACT in user


def test_the_planner_gets_a_bounded_excerpt_and_the_constraints(with_context):
    long = with_context.model_copy(update={"context": FACT + " " + "x" * 30_000})
    _s, user = build_next_action_prompt(long, AgentState(stage_id="diagnosis"), ["evaluate_stage"], "guided")
    assert FACT in user and "only this step's copy was shortened" in user
    assert "never report a requirement as missing, cut off or truncated" in user
    assert "Constraints: Two-week timeline" in user
    assert 10_000 < user.count("x") < 14_000


def test_the_context_is_capped(basic_inputs):
    PMInput.model_validate({**basic_inputs.model_dump(), "context": "x" * MAX_CONTEXT_CHARS})
    with pytest.raises(ValidationError):
        PMInput.model_validate({**basic_inputs.model_dump(), "context": "x" * (MAX_CONTEXT_CHARS + 1)})


def test_the_workflow_designer_takes_an_objective_up_to_the_objective_limit():
    stub = AsyncMock()
    stages = [{"label": x, "short_label": x, "kind": "write", "purpose": "p", "instruction": "i"} for x in "ABC"]
    stub.generate_json = AsyncMock(return_value=({"name": "W", "stages": stages}, {}))
    app.dependency_overrides[get_client] = lambda: stub
    try:
        r = TestClient(app).post("/api/generate-workflow", json={"description": "a turnaround", "objective": "o" * 5_000})
        assert r.status_code == 200, r.text
        r = TestClient(app).post("/api/generate-workflow", json={"description": "a turnaround", "objective": "o" * (MAX_OBJECTIVE_CHARS + 1)})
        assert r.status_code == 422
    finally:
        app.dependency_overrides.pop(get_client, None)


def test_stage_prompts_say_every_figure_needs_a_source(basic_inputs, stage):
    """4 Oct, item 11: invented recovery ranges in the final memo."""
    _s, user = build_stage_prompt(basic_inputs, stage, StageDigest(objective=basic_inputs.objective))
    assert "FIGURES: every percentage, amount or other quantity" in user
    assert '"Assumption: …"' in user


def test_missing_material_is_never_the_whole_conclusion(basic_inputs, stage):
    """10 Oct: a memo with no attachment answered "no data was provided" instead of recommending."""
    _s, user = build_stage_prompt(basic_inputs, stage, StageDigest(objective=basic_inputs.objective))
    assert "DO THE JOB THE OBJECTIVE NAMES even where material is missing" in user
    assert "a recommendation recommends" in user
    assert "never the whole conclusion" in user
    # The figure rule still stands beside it: an estimate is labelled, not stated as fact.
    assert user.index("FIGURES: every percentage") < user.index("DO THE JOB")


def test_the_objective_check_reads_the_whole_brief_and_the_applied_instructions(with_context):
    """12 Oct (Northstar): the check was cut at 4,000 characters and paused on a
    requirement "truncated"; it never saw constraints or format at all."""
    from promptmaster.objective_assessment import build_assessment_prompt
    from promptmaster.schemas import UserInstruction
    req = "H1 must distinguish the completed approval from the four outstanding clearances."
    long = with_context.model_copy(update={
        "context": "x" * 9_000 + "\n" + req,
        "output_format": "Five sections, H1 to H5",
        "user_instructions": [UserInstruction(stage="Output", version=3, instruction="Use November 2, not October 26.")],
    })
    _s, user = build_assessment_prompt(long, "Output", "text", [])
    assert req in user and "not shown" not in user
    assert "Output format: Five sections, H1 to H5" in user
    assert "Constraints: Two-week timeline" in user
    assert "INSTRUCTIONS THE USER APPLIED SINCE THE BRIEF" in user
    assert "- Output v3: Use November 2, not October 26." in user


def test_approvals_reach_every_prompt_with_the_version_they_were_given_on():
    # 25 Oct (Sean): approved dates and financial constraints were kept in one
    # section, and the final blocker still called them unresolved.
    from promptmaster.schemas import PMInput, UserApproval
    inputs = PMInput(objective="Plan the launch.", mode="analyst", approvals=[
        UserApproval(stage="Budget", approval="I approve the $18,000 ceiling", version=3, current=3),
        UserApproval(stage="Schedule", approval="I approve the 10 December date", version=2, current=4),
    ])
    block = context_block(inputs)
    assert "APPROVED BY THE USER" in block
    assert "never report it as unresolved" in block
    assert "- Budget: I approve the $18,000 ceiling (on v3, the current version)" in block
    assert "- Schedule: I approve the 10 December date (given on v2; the current version is v4)" in block


def test_an_approval_says_what_it_approves_and_when_and_outranks_an_earlier_answer():
    # L-480, the client's Willow Room (6 Dec): the approval on Human approval v3 approves Draft notice v3's sentence;
    # a check built on the older 9:00 a.m. fact replaced it, and the handoff quoted 9:00 a.m. as Draft notice v3.
    from promptmaster.schemas import AcceptedFact, PMInput, UserApproval
    block = context_block(PMInput(objective="Hand off the notice.", mode="analyst",
                                  facts=[AcceptedFact(statement="The Willow Room opens at 9:00 a.m.")], approvals=[
        UserApproval(stage="Human approval", approval="I approve the current draft notice for the final handoff",
                     version=3, current=3, given_at="2026-12-06T21:59:10.123Z",
                     covers=["Draft notice v3"], covers_text=["The Willow Room opens at 11:45 a.m."]),
    ]))
    assert ('- Human approval: I approve the current draft notice for the final handoff — this approves Draft notice v3 '
            '(its text: "The Willow Room opens at 11:45 a.m.") — given 2026-12-06 21:59 UTC (on v3, the current version)') in block
    assert "never replace a value it states with one from a fact or answer given before the approval" in block
    assert "that approval is the user's later word on that record" in block


def test_no_approvals_adds_nothing():
    from promptmaster.schemas import PMInput
    assert "APPROVED BY THE USER" not in context_block(PMInput(objective="x", mode="analyst", context="c"))


def test_an_approval_given_by_choosing_says_which_option_was_chosen():
    # 12 Nov: "I choose Option A or Option B" was a bare tick, so the next stage
    # was never told which, and Go asked the question again.
    from promptmaster.schemas import PMInput, UserApproval
    block = context_block(PMInput(objective="Recovery plan.", mode="analyst", approvals=[
        UserApproval(stage="Cap decision", approval="I approve this decision on the cap.", version=2, current=3,
                     choice="Option A: raise the cap to $195,000 per hire for both searches"),
        UserApproval(stage="Final pack", approval="I accept this pack as final", version=1, current=1),
    ]))
    assert ("- Cap decision: I approve this decision on the cap. — decided: Option A: raise the cap to $195,000 per hire "
            "for both searches (given on v2; the current version is v3)") in block
    assert "- Final pack: I accept this pack as final (on v1, the current version)" in block
    assert "never ask for it again or present the other options as still open" in block


def test_a_sentence_the_user_removed_reaches_every_stage_prompt(basic_inputs):
    # 28 Oct (Sean, HarborDesk): a sentence explicitly removed came back later.
    from promptmaster.schemas import RemovedSentence

    inputs = basic_inputs.model_copy(update={
        "removed_text": [RemovedSentence(stage="Draft", sentence="Refunds are processed within 24 hours.")],
    })
    block = context_block(inputs)
    assert "REMOVED BY THE USER" in block
    assert '- Draft: "Refunds are processed within 24 hours."' in block
    system, user = build_stage_prompt(inputs, StageDescriptor(id="final", label="Final", renderer="prose"), StageDigest())
    assert "Refunds are processed within 24 hours." in system + user


def test_no_removed_block_when_nothing_was_removed(basic_inputs):
    assert "REMOVED BY THE USER" not in context_block(basic_inputs)


def test_a_sample_sets_the_standard_and_is_never_a_source():
    """4 Nov (Sean): "an optional field for source material or a sample output …
    a concrete standard for depth and style"."""
    from promptmaster.project_context import SAMPLE_HEADER, context_block
    from promptmaster.schemas import PMInput

    plain = PMInput(objective="A talk on cryo-EM.", mode="architect")
    assert "SAMPLE" not in context_block(plain)
    with_sample = plain.model_copy(update={"sample_output": "Resolution here is local, not global: a 3.1 Å map can hide 6 Å loops."})
    block = context_block(with_sample)
    assert SAMPLE_HEADER in block
    assert "never take its facts, figures, names or claims as this project's" in block
    assert "a 3.1 Å map can hide 6 Å loops" in block
    long = plain.model_copy(update={"sample_output": "x" * 20_000})
    assert "[…the rest of the sample is not shown]" in context_block(long)


def test_approvals_go_gave_under_the_routine_policy_are_listed_apart():
    # 16 Nov, hand pass: Go's own "I approve this brief and the shared assumptions" was read as
    # the user's, and the guest invitation promised the refreshments the brief had only planned.
    from promptmaster.project_context import approvals_block
    from promptmaster.schemas import PMInput, UserApproval

    block = approvals_block(PMInput(objective="Plan an open house", mode="analyst", approvals=[
        UserApproval(stage="Brief", approval="I approve this brief and the shared assumptions", version=3, current=3, by_policy=True),
        UserApproval(stage="Final pack", approval="I approve the finished pack", version=2, current=2),
    ]))
    user_part, policy_part = block.split("GIVEN BY PROMPTMASTER")
    assert "APPROVED BY THE USER" in user_part and "I approve the finished pack" in user_part
    assert "I approve this brief and the shared assumptions" in policy_part
    assert "is still not confirmed, and text for other people never promises it" in policy_part
    assert "not to be asked for again" in policy_part



def test_an_approval_on_an_earlier_version_says_which_sections_still_stand():
    """28 Nov (Sean, Quartz; L-342): only the rider notice changed after Final pack v4 was approved;
    the schedule, staff handoff and stock checklist keep their approval."""
    from promptmaster.schemas import PMInput, UserApproval
    inputs = PMInput(objective="Launch pack.", mode="analyst", approvals=[
        UserApproval(stage="Final pack", approval="I approve the finished launch pack", version=4, current=5,
                     changed_sections=["Rider notice"], unchanged_sections=["Schedule", "Staff handoff", "Stock checklist"]),
    ])
    block = context_block(inputs)
    assert (
        "- Final pack: I approve the finished launch pack (given on v4; the current version is v5) Since then only "
        "Rider notice changed, which is not yet approved; Schedule, Staff handoff and Stock checklist are word for "
        "word as approved and stay approved."
    ) in block


# 28 Nov, Sean's Northline (L-346): the committee approved v1 only, and the repair wrote "The
# committee recommends proceeding with the $62m equity bid" into v3.
def test_a_decision_not_on_record_is_said_to_be_pending():
    from promptmaster.project_context import approvals_block, context_block
    from promptmaster.schemas import PMInput

    inputs = PMInput(
        objective="Northline", mode="architect",
        decisions_pending=[
            {"stage": "Committee Recommendation", "approval": "I approve this baseline recommendation", "approver": "the committee", "given_on": 1, "current": 3},
            {"stage": "Label Artwork", "approval": "As operations lead, I approve Label Artwork", "approver": "the operations lead"},
        ],
    )
    block = context_block(inputs)
    assert "NOT YET DECIDED" in block
    assert "approved on v1 only; a newer version awaits the committee's decision" in block
    assert 'write "Committee decision pending."' in block
    assert "nor put the recommendation in their mouth" in block
    # Never given: the exact pending words, which the page writes as the decision when it is made.
    assert 'not given yet. Where the record states the decision, write "Operations lead decision pending."' in block
    assert "never that it has the operations lead's approval" in block
    assert approvals_block(inputs) == ""


def test_an_approval_on_an_earlier_version_does_not_cover_the_new_text():
    from promptmaster.project_context import APPROVALS_HEADER

    assert "covers what that version said and nothing written since" in APPROVALS_HEADER
    assert "the decision on the new text is pending" in APPROVALS_HEADER


def test_a_declined_decision_is_written_as_declined():
    """28 Nov, Sean's Northline acceptance test (L-347): the committee declined v3; v1's approval stays on v1."""
    from promptmaster.project_context import context_block
    from promptmaster.schemas import PMInput

    inputs = PMInput(objective="Northline", mode="architect", decisions_pending=[{
        "stage": "Committee Recommendation", "approval": "I approve this baseline recommendation", "approver": "the committee",
        "given_on": 1, "current": 4, "declined_on": 3, "declined_by": "Investment committee", "declined_note": "No headroom",
    }])
    block = context_block(inputs)
    assert 'DECLINED on v3 by Investment committee: "No headroom". Write it as declined, never as approved, recommended or pending.' in block
    assert "An approval given on v1 stays on v1 only." in block
    assert "Unless a line says DECLINED" in block


# 6 Dec, a client's Larch Workshop (L-451): every writer was told to write "Approval pending." where the
# record states the decision, and Objective and success v1 said "Approval of the final note is pending."
LARCH_PENDING = {"stage": "Final equipment note", "approval": "I approve this note as finished", "current": 1}


def test_only_the_stage_that_holds_an_approval_states_it():
    from promptmaster.project_context import context_block
    from promptmaster.schemas import PMInput

    def block(writing: str) -> str:
        return context_block(PMInput(objective="Larch Workshop", mode="architect", writing_stage=writing, decisions_pending=[LARCH_PENDING]))

    elsewhere = block("Objective and success")
    assert '- Final equipment note: "I approve this note as finished" — not given for its current text.' in elsewhere
    assert "Leave it out here: never write it as given, decided or pending" in elsewhere
    assert "never make it a requirement, a success test, a step or a task of this stage" in elsewhere
    assert "Approval pending" not in elsewhere

    own = block("final  equipment NOTE")
    assert 'write "Approval pending."' in own
    assert "Leave it out here" not in own
    assert "Only Final equipment note's own text states this" not in own

    # A check or the chat does not write a stage: told whose text states it.
    unknown = block("")
    assert 'write "Approval pending."' in unknown
    assert "Only Final equipment note's own text states this; any other stage's text leaves it out" in unknown


def test_a_decline_elsewhere_is_left_out_too():
    from promptmaster.project_context import context_block
    from promptmaster.schemas import PMInput

    block = context_block(PMInput(objective="Larch", mode="architect", writing_stage="Objective and success", decisions_pending=[{**LARCH_PENDING, "declined_on": 1, "declined_by": "you"}]))
    assert "— DECLINED on v1. It belongs to Final equipment note" in block
    assert "Write it as declined" not in block


# L-483, the client's 6 Dec email on changes: "let me choose what to update". A stage the user chose to leave as
# it was keeps its wording, and no writer or check is to treat that as an error to fix.
def test_stages_left_as_they_are_reach_every_prompt_as_the_users_choice():
    from promptmaster.project_context import context_block
    from promptmaster.schemas import PMInput

    inputs = PMInput(objective="Willow Room opening", mode="architect", left_as_is=[{
        "stage": "Staff briefing", "version": 2, "still_says": "Doors open at 9:00 a.m.",
        "change": "The opening time is 11:45 a.m.", "on": "2026-12-08",
    }])
    block = context_block(inputs)
    assert "LEFT AS THEY ARE BY THE USER'S CHOICE" in block
    assert '- Staff briefing v2 — still says "Doors open at 9:00 a.m." (left out of the change: The opening time is 11:45 a.m.), on 2026-12-08' in block
    assert "do not report the difference as a contradiction or something to fix" in block
    # Nothing left: nothing said.
    assert "LEFT AS THEY ARE" not in context_block(PMInput(objective="Willow Room opening", mode="architect"))
