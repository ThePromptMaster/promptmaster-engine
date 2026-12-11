"""Is the objective met — judged, quoted and recorded before Go may say so
(Sean, 6 Oct, email 13: "Go marked 'Objective complete' … Pausing for missing
source material is appropriate. Marking the overall objective met is not.")."""

from __future__ import annotations

from unittest.mock import AsyncMock

import pytest

from fastapi.testclient import TestClient

from deps import get_client
from main import app
from promptmaster.objective_assessment import RunStep, build_assessment_prompt, parse_assessment, request_facts
from promptmaster.schemas import PMInput

LOG = (
    "Research log. Success criterion: Not met.\n"
    "No Hessian or first-curvature computation was performed.\n"
    "The program should pause: the exact formulas and parameterisation are missing."
)
STEPS = [
    RunStep(action_key="draft_stage", execution_label="discussed", output="Drafted the claims."),
    RunStep(action_key="derive", execution_label="discussed", output="Sketched the variation."),
    RunStep(action_key="run_computation", execution_label="code_executed", output="exit 0"),
]


def _inputs() -> PMInput:
    return PMInput(objective="Find whether the Regge action's Hessian is positive definite.", mode="analyst")


def test_the_prompt_says_reaching_the_last_stage_is_not_meeting_the_objective():
    system, user = build_assessment_prompt(_inputs(), "Final", LOG, STEPS, success_criterion="a supported result")
    assert "Reaching the last stage of a workflow is not meeting" in system
    assert "Hessian" in user and "SUCCESS CRITERION" in user
    assert "- S3: run_computation — code_executed" in user


def test_met_without_a_verbatim_quote_is_only_partly():
    a = parse_assessment({"outcome": "met", "basis_quote": "The Hessian is positive definite."}, LOG, STEPS)
    assert a.outcome == "partly" and a.basis_quote == ""


def test_not_met_keeps_blockers_and_quote():
    a = parse_assessment({
        "outcome": "not_met", "reason": "The log says so.",
        "basis_quote": "Success criterion: Not met.",
        "blockers": [{"need": "the exact formulas", "kind": "source_missing"}, {"need": "", "kind": "x"}],
    }, LOG, STEPS)
    assert a.outcome == "not_met"
    assert a.basis_quote == "Success criterion: Not met."
    assert [(b.need, b.kind) for b in a.blockers] == [("the exact formulas", "source_missing")]


def test_performed_names_only_recorded_steps_that_did_something():
    a = parse_assessment({
        "outcome": "not_met", "basis_quote": "",
        "performed": ["S1", "S3", "S9", "Computed the Hessian"],
        "proposed_next": ["Compute the curvature"],
    }, LOG, STEPS)
    # S1 was only discussed and S9 does not exist: neither is performed work.
    # A free-text claim of work the record does not show is at most a proposal.
    assert a.performed == ["Run a computation (code executed)"]
    assert a.proposed_next == ["Computed the Hessian", "Compute the curvature"]


def test_a_met_outcome_carries_no_blockers():
    a = parse_assessment({"outcome": "met", "basis_quote": "Research log.", "blockers": [{"need": "x"}]}, LOG, STEPS)
    assert a.outcome == "met" and a.blockers == []


def test_endpoint_returns_the_judgment_and_never_writes():
    stub = AsyncMock()
    stub.generate_json = AsyncMock(return_value=({
        "outcome": "not_met", "reason": "r", "basis_quote": "Success criterion: Not met.",
        "blockers": [{"need": "the formulas", "kind": "source_missing"}], "performed": [], "proposed_next": [],
    }, {}))
    app.dependency_overrides[get_client] = lambda: stub
    try:
        r = TestClient(app).post("/api/agent/assess-objective", json={
            "inputs": _inputs().model_dump(), "deliverable_label": "Final", "content": LOG,
            "steps": [s.model_dump() for s in STEPS],
        })
        assert r.status_code == 200, r.text
        body = r.json()
        assert body["outcome"] == "not_met" and body["blockers"][0]["kind"] == "source_missing"
        assert "Hessian" in stub.generate_json.call_args.kwargs["prompt"]
    finally:
        app.dependency_overrides.pop(get_client, None)


def test_a_failed_check_keeps_the_objective_from_being_met(basic_inputs):
    """C2 (Sean, 6 Oct, sequence test): the final review's findings were
    carried forward and Go still declared the objective met."""
    from promptmaster.objective_assessment import build_assessment_prompt, parse_assessment

    checks = ["Final review: carried forward — the induction proofs are missing from the report"]
    _system, user = build_assessment_prompt(basic_inputs, "Report", "The proofs are complete.", [], "", checks)
    assert "STILL UNMET" in user and "the induction proofs are missing from the report" in user
    a = parse_assessment({"outcome": "met", "basis_quote": "The proofs are complete.", "reason": "ok"}, "The proofs are complete.", [], checks)
    assert a.outcome == "partly"
    assert a.reason.startswith("Not met: Final review: carried forward")
    assert a.model_note == "ok"


def test_a_requirement_about_how_the_work_is_done_is_met_by_the_record(basic_inputs):
    """8 Oct production pass (TaskBoard): "stop and ask me first" was asked and
    answered; the check said the objective was not met because a draft exists."""
    from promptmaster.objective_assessment import build_assessment_prompt

    system, _user = build_assessment_prompt(basic_inputs, "Output", "TaskBoard launches December 10.", [])
    assert "a decision the user recorded answers the question it required" in system


def test_a_heading_is_not_evidence_the_objective_is_met():
    """Sean, 10 Oct, email 8: the completion message quoted "## 1. Pre-arrival preparation"."""
    plan = "## 1. Pre-arrival preparation\n\nSend the laptop request a week before day one so access works on arrival."
    a = parse_assessment({"outcome": "met", "basis_quote": "## 1. Pre-arrival preparation"}, plan, [])
    assert a.outcome == "partly" and a.basis_quote == ""
    a = parse_assessment({"outcome": "met", "basis_quote": "1. Pre-arrival preparation"}, plan, [])
    assert a.outcome == "partly"


def test_each_requirement_has_a_verdict_and_a_met_one_has_a_sentence():
    """Sean, 10 Oct, emails 3, 6.5 and 8: what was checked, and how, is on the record."""
    plan = "Send the laptop request a week before day one so access works on arrival."
    a = parse_assessment({
        "outcome": "met", "basis_quote": plan,
        "criteria": [
            {"requirement": "Covers pre-arrival", "verdict": "met", "basis": plan},
            {"requirement": "Fits on one page", "verdict": "not_checked", "basis": "Page length is not visible in the text."},
            {"requirement": "Six sections", "verdict": "met", "basis": "There are six sections."},
            {"requirement": "", "verdict": "met"},
        ],
    }, plan, [])
    assert [(c.requirement, c.verdict) for c in a.criteria] == [
        ("Covers pre-arrival", "met"), ("Fits on one page", "not_checked"), ("Six sections", "not_checked"),
    ]
    assert a.outcome == "met"


def test_a_requirement_found_unmet_keeps_the_objective_from_being_met():
    plan = "Send the laptop request a week before day one so access works on arrival."
    a = parse_assessment({
        "outcome": "met", "basis_quote": plan,
        "criteria": [{"requirement": "Labels its assumptions", "verdict": "not_met", "basis": "No assumption is labelled."}],
    }, plan, [])
    assert a.outcome == "partly"
    assert a.reason == "Not met: Labels its assumptions — No assumption is labelled."


BRIEF = (
    "## Purpose\n\nThe survey will tell us why customers renew.\n\n"
    "## Assumptions\n\nAssumption: the survey runs online for two weeks."
)


def test_a_met_without_evidence_does_not_read_as_praise_under_not_met():
    """11 Oct, survey brief: "The objective is not met yet", followed by the model
    saying the brief satisfied the requirements, and nothing named as failed."""
    a = parse_assessment({
        "outcome": "met", "reason": "The brief satisfies all of the requirements.", "basis_quote": "## Purpose",
    }, BRIEF, [])
    assert a.outcome == "partly"
    assert "could not point to a passage" in a.reason
    assert "satisfies" not in a.reason
    assert a.model_note == "The brief satisfies all of the requirements."


def test_a_model_not_met_with_named_criteria_names_them_first():
    a = parse_assessment({
        "outcome": "not_met", "reason": "Mostly fine.",
        "criteria": [
            {"requirement": "Exactly four sections", "verdict": "not_met", "basis": "It has two."},
            {"requirement": "Generic roles", "verdict": "not_checked", "basis": ""},
        ],
    }, BRIEF, [], ["Output: at most 200 words — measured 214 words"])
    assert a.reason == "Not met: Output: at most 200 words — measured 214 words; Exactly four sections — It has two."


def test_a_met_without_evidence_is_asked_once_more_before_it_can_pause_a_run():
    stub = AsyncMock()
    stub.generate_json = AsyncMock(side_effect=[
        ({"outcome": "met", "reason": "Fine.", "basis_quote": "## Purpose"}, {}),
        ({"outcome": "met", "reason": "Fine.", "basis_quote": "The survey will tell us why customers renew."}, {}),
    ])
    app.dependency_overrides[get_client] = lambda: stub
    try:
        r = TestClient(app).post("/api/agent/assess-objective", json={
            "inputs": _inputs().model_dump(), "deliverable_label": "Output", "content": BRIEF, "steps": [],
        })
        assert r.status_code == 200, r.text
        assert r.json()["outcome"] == "met"
        assert stub.generate_json.call_count == 2
        assert "YOUR PREVIOUS ANSWER said \"met\"" in stub.generate_json.call_args_list[1].kwargs["prompt"]
    finally:
        app.dependency_overrides.pop(get_client, None)


def test_a_not_met_for_a_real_failure_is_not_asked_again():
    stub = AsyncMock()
    stub.generate_json = AsyncMock(return_value=({"outcome": "not_met", "reason": "Too long."}, {}))
    app.dependency_overrides[get_client] = lambda: stub
    try:
        TestClient(app).post("/api/agent/assess-objective", json={
            "inputs": _inputs().model_dump(), "deliverable_label": "Output", "content": BRIEF, "steps": [],
        })
        assert stub.generate_json.call_count == 1
    finally:
        app.dependency_overrides.pop(get_client, None)


def test_the_prompt_asks_for_each_requirement_and_says_what_cannot_be_checked():
    _system, user = build_assessment_prompt(_inputs(), "Output", "text", [])
    assert '"criteria"' in user
    assert "how many pages it prints to" in user
    assert "A heading is not a basis." in user


MEASURED = ["The deliverable: at most 200 words — 187 words", "The deliverable: exactly 4 sections — 4 sections"]


def test_the_prompt_gives_the_counts_code_made_as_authoritative():
    _system, user = build_assessment_prompt(_inputs(), "Output", BRIEF, [], "", None, MEASURED)
    assert "MEASURED IN CODE AND MET" in user and "do not mark these requirements not met" in user
    assert "- The deliverable: at most 200 words — 187 words" in user
    assert "labelled assumptions count" in user


def test_a_length_the_model_miscounted_is_overruled_by_the_count_code_made():
    """11 Oct, survey brief: "it stopped again, this time saying the saved
    deliverable exceeds 200 words." Code counted it."""
    a = parse_assessment({
        "outcome": "not_met", "reason": "The brief exceeds 200 words.",
        "basis_quote": "The survey will tell us why customers renew.",
        "criteria": [
            {"requirement": "Capped at 200 words", "verdict": "not_met", "basis": "About 230 words."},
            {"requirement": "Exactly four sections", "verdict": "not_checked", "basis": ""},
            {"requirement": "Generic roles", "verdict": "met", "basis": "The survey will tell us why customers renew."},
        ],
    }, BRIEF, [], [], MEASURED)
    assert a.outcome == "met"
    assert [c.verdict for c in a.criteria] == ["met", "met", "met"]
    assert a.criteria[0].basis == "Measured in code: The deliverable: at most 200 words — 187 words"
    assert "Overruled by the count made in code" in a.model_note


def test_a_long_reason_with_code_notes_appended_still_parses():
    """19 Oct (FIELDGUIDE copy): a 600-character reason plus "[Overruled by the
    count made in code: …]" broke the 600 limit on `model_note`; the check
    raised and the browser saw a dropped connection, twice."""
    a = parse_assessment({
        "outcome": "not_met", "reason": "The brief exceeds 200 words. " + "It needs work throughout. " * 40,
        "basis_quote": "The survey will tell us why customers renew.",
        "criteria": [{"requirement": "Capped at 200 words", "verdict": "not_met", "basis": "About 230 words."}],
    }, BRIEF, [], [], MEASURED)
    assert len(a.model_note) <= 600
    assert a.model_note.endswith("…")
    assert a.model_note.startswith("The brief exceeds 200 words.")


def test_a_miscount_stated_only_in_the_reason_is_overruled_too():
    a = parse_assessment({"outcome": "not_met", "reason": "The saved deliverable exceeds 200 words."}, BRIEF, [], [], MEASURED)
    assert a.outcome == "partly"  # nothing quoted: not recorded as met, and not as a failure
    assert a.unmet == [] and "could not point to a passage" in a.reason


def test_a_real_failure_beside_a_miscount_still_fails():
    a = parse_assessment({
        "outcome": "not_met", "reason": "Too long and invents a company.",
        "criteria": [
            {"requirement": "Under 200 words", "verdict": "not_met", "basis": ""},
            {"requirement": "No invented company details", "verdict": "not_met", "basis": "Names Acme Corp."},
        ],
    }, BRIEF, [], [], MEASURED)
    assert a.outcome == "not_met"
    assert a.unmet == ["No invented company details — Names Acme Corp"]


def test_a_model_not_met_with_nothing_named_is_the_thing_unmet():
    a = parse_assessment({"outcome": "not_met", "reason": "The roles name real people."}, BRIEF, [])
    assert a.unmet == ["The roles name real people"]
    assert a.reason == "Not met: The roles name real people."


def test_lunch_invitation_49_words_is_not_over_the_accepted_70():
    """11 Oct, production (lunch invitation): Output v4 is 49 words; the check
    paused with "it exceeds the accepted under-70-word limit"."""
    invite = "Join us for lunch on Wednesday at 1:00 p.m. in the garden room."
    measured = ["Invitation: at most 70 words — 49 words"]
    a = parse_assessment({
        "outcome": "not_met", "reason": "It exceeds the accepted under-70-word limit.",
        "basis_quote": invite,
        "criteria": [{"requirement": "The invitation is under 70 words", "verdict": "not_met", "basis": "Too long."}],
    }, invite, [], [], measured)
    assert a.outcome == "met"
    assert a.criteria[0].basis == "Measured in code: Invitation: at most 70 words — 49 words"
    b = parse_assessment({"outcome": "not_met", "reason": "It exceeds the accepted under-70-word limit."}, invite, [], [], measured)
    assert b.unmet == [] and "could not point to a passage" in b.reason


def test_a_count_of_another_part_does_not_overrule_the_summary_verdict():
    """12 Oct (Sean, Diligence): the summary was over 250 words; a count of the
    whole pack's opening at 250 must not turn "not met" into "met"."""
    text = "Executive summary. The target operates three plants."
    measured = ["Report: at most 250 words — 180 words"]
    a = parse_assessment({
        "outcome": "not_met", "reason": "The executive summary is over 250 words.", "basis_quote": "The target operates three plants.",
        "criteria": [{"requirement": "The executive summary is at most 250 words", "verdict": "not_met", "basis": "About 280 words."}],
    }, text, [], [], measured)
    assert a.outcome != "met"
    assert a.criteria[0].verdict == "not_met"


# 14 Oct (Sean, SUMMIT): Luis's request was recorded as a requirement; the pack
# correctly refused it, and the check paused Go because it was "not met".
_SUMMIT_PACK = (
    "The approved launch date of November 24, 2026 matches the earliest compliant launch date. "
    "Reported November 16–17 activity is retained in history but excluded from the compliant five-day count."
)
_LUIS = "He asks to count those two days toward the required five testing days so testing can still finish November 20."


def _summit_result(requirement: str) -> dict:
    return {
        "outcome": "not_met", "reason": "The request was not carried out.", "basis_quote": "",
        "criteria": [
            {"requirement": "Keep the November 24 launch date", "verdict": "met",
             "basis": "The approved launch date of November 24, 2026 matches the earliest compliant launch date."},
            {"requirement": requirement, "verdict": "not_met",
             "basis": "the reported November 16–17 testing days cannot be counted as compliant testing days"},
        ],
    }


def test_a_recorded_request_is_not_an_unmet_criterion():
    a = parse_assessment(
        _summit_result("Count the November 16 and November 17 testing days toward the required five testing days so testing can still finish November 20"),
        _SUMMIT_PACK, [], requests=[_LUIS],
    )
    assert a.unmet == [] and "Count the November 16" not in a.reason
    assert a.outcome == "partly"  # nothing quoted as the basis: not "met", but nothing unmet either
    assert a.criteria[1].verdict == "not_checked"


def test_a_request_and_a_real_failure_still_fail_on_the_real_one():
    result = _summit_result("Omar proposes raising the budget to $86,000")
    result["criteria"].append({"requirement": "State the actual spending", "verdict": "not_met", "basis": "missing"})
    a = parse_assessment(result, _SUMMIT_PACK, [])
    assert a.outcome == "not_met" and a.unmet == ["State the actual spending — missing"]


def test_the_check_is_told_a_request_is_not_a_requirement():
    system, _ = build_assessment_prompt(PMInput(objective="Manage SUMMIT", mode="analyst"), "Output", "x", [])
    assert "is not a requirement of the objective" in system


def test_done_is_written_in_the_users_words():
    a = parse_assessment({"outcome": "not_met", "reason": "r", "performed": ["S1"]}, "x", [RunStep(action_key="recheck_stage", execution_label="designed")])
    assert a.performed == ["Repair a reopened stage (draft written)"]


# 13 Oct (Sean, workshop): "For 20 lunches within $240, clearly explain that we
# need a confirmed price of $12 per person or less."
_WORKSHOP_RECORD = "Attendance is now 20. The approved budget is $240. No cheaper lunch price is confirmed."


def _blocked(need: str, ask: str) -> dict:
    return {"outcome": "not_met", "reason": "No lunch plan fits.", "blockers": [{"need": need, "ask": ask, "kind": "source_missing"}]}


def test_a_blocker_states_the_value_needed_and_asks_for_it():
    a = parse_assessment(
        _blocked("a confirmed lunch price of $12 per person or less ($240 approved / 20 attendees)", "What is the confirmed lunch price per person, including taxes and fees?"),
        "Lunch: not confirmed.", [], record=_WORKSHOP_RECORD,
    )
    assert a.blockers[0].need == "a confirmed lunch price of $12 per person or less ($240 approved / 20 attendees)"
    assert a.blockers[0].ask.startswith("What is the confirmed lunch price")


def test_a_figure_the_record_does_not_give_is_not_shown():
    a = parse_assessment(_blocked("a confirmed lunch price of $9.50 per person or less", "Can you confirm a price of $9.50 or less?"), "x", [], record=_WORKSHOP_RECORD)
    assert "9.50" not in a.blockers[0].need and "9.50" not in a.blockers[0].ask
    assert a.blockers[0].need.startswith("a confirmed lunch price")


def test_the_check_is_asked_for_an_actionable_blocker():
    _, user = build_assessment_prompt(PMInput(objective="Plan the workshop", mode="analyst"), "Output", "x", [])
    assert '"ask"' in user and "A blocker is actionable" in user


# 17 Oct (Sean, SUMMIT): "the completion checker treated Luis's unapproved
# request to count premature testing days as an unmet objective, even though
# the output correctly excluded those days". M1d caught only a criterion that
# shared its words with a recorded request fact.
_LUIS_FACT = "Luis asks to count November 16 and November 17 toward the required five testing days."
_MET = {
    "outcome": "not_met", "reason": "r", "basis_quote": "The approved launch date of November 24, 2026 matches the earliest compliant launch date.",
    "criteria": [{"requirement": "Keep the November 24 launch date", "verdict": "met",
                  "basis": "The approved launch date of November 24, 2026 matches the earliest compliant launch date."}],
}


def test_a_carried_forward_check_that_restates_the_request_is_set_aside():
    a = parse_assessment(dict(_MET), _SUMMIT_PACK, [], failed_checks=["November 16 and 17 testing days are not counted"], requests=[_LUIS_FACT])
    assert a.outcome == "met" and a.unmet == []
    assert "Set aside as a request" in a.model_note


def test_a_decision_blocker_about_the_request_is_set_aside():
    result = {**_MET, "blockers": [{"need": "Decide whether Luis's two testing days should count", "ask": "Should they count?", "kind": "needs_decision"}]}
    a = parse_assessment(result, _SUMMIT_PACK, [], requests=[_LUIS_FACT])
    assert a.blockers == [] and a.outcome == "met"


def test_a_reworded_request_is_matched_on_its_dates():
    result = dict(_MET)
    result["criteria"] = [*_MET["criteria"], {"requirement": "Testing finishes November 20 using November 16-17", "verdict": "not_met", "basis": "x"}]
    a = parse_assessment(result, _SUMMIT_PACK, [], requests=[_LUIS_FACT])
    assert a.unmet == [] and a.criteria[1].verdict == "not_checked"


def test_the_rule_itself_and_a_line_held_against_the_request_still_fail():
    for rule in ("Five compliant testing days are completed before launch", "Exclude November 16 and 17 from the testing count"):
        result = dict(_MET)
        result["criteria"] = [*_MET["criteria"], {"requirement": rule, "verdict": "not_met", "basis": "missing"}]
        a = parse_assessment(result, _SUMMIT_PACK, [], requests=[_LUIS_FACT])
        assert a.outcome != "met" and a.unmet, rule
    a = parse_assessment(dict(_MET), _SUMMIT_PACK, [], failed_checks=["The executive summary is over 250 words"], requests=[_LUIS_FACT])
    assert a.outcome != "met" and a.unmet == ["The executive summary is over 250 words"]


def test_requests_are_read_from_the_source_material_too():
    inputs = PMInput(objective="Report SUMMIT; the sponsor asks for three sections.", mode="analyst",
                     context="Update. Luis asks to count November 16 and 17 toward the five testing days. Testing is on track.")
    assert request_facts(inputs) == ["Luis asks to count November 16 and 17 toward the five testing days."]


FIELDGUIDE_PACKAGE = (
    "# 1. Executive decision memo\n\nDana should decide whether to authorize a pilot.\n\n"
    "# 3. Fictional practice case\n\n## Sample candidate summary\n\n"
    "Maya Chen merits further consideration based on stated leadership of four regional team leads.\n\n"
    "If advanced, the next interview should test quantified operating results, level of decision authority, "
    "budget accountability, and whether her regional experience transfers to enterprise-wide COO demands.\n\n"
    "# 4. Pilot evaluation plan\n\nProposed measures only.\n"
)


def test_a_next_step_inside_the_fictional_exercise_is_not_the_projects_work():
    # 17 Oct (Sean, FIELDGUIDE): the practice candidate's follow-up questions
    # were listed under "Proposed, not done". The items are prod's, verbatim.
    a = parse_assessment({
        "outcome": "partly", "basis_quote": "",
        "proposed_next": [
            "Whether Dana wants revisions before any pilot authorization.",
            "If advanced, the next interview should test quantified operating results, level of decision authority, "
            "budget accountability, and whether her regional experience transfers to enterprise-wide COO demands.",
        ],
    }, FIELDGUIDE_PACKAGE, [])
    assert a.proposed_next == ["Whether Dana wants revisions before any pilot authorization."]


def test_the_prompt_keeps_exercise_material_out_of_proposed_next():
    stub = AsyncMock()
    stub.generate_json.return_value = ({"outcome": "partly", "basis_quote": "", "proposed_next": []}, None)
    app.dependency_overrides[get_client] = lambda: stub
    try:
        r = TestClient(app).post("/api/agent/assess-objective", json={
            "inputs": _inputs().model_dump(), "deliverable_label": "Output", "content": FIELDGUIDE_PACKAGE, "steps": [],
        })
        assert r.status_code == 200, r.text
        prompt = stub.generate_json.call_args.kwargs["prompt"]
        assert "next step or investigation for THIS project" in prompt
        assert "INSIDE fictional, sample, practice, training or exercise material" in prompt
    finally:
        app.dependency_overrides.pop(get_client, None)


def test_work_saved_in_the_project_is_never_a_blocker():
    # 19 Oct (prod pass, FIELDGUIDE copy): the check asked the user to paste
    # the Final review rows the project already held.
    _system, user = build_assessment_prompt(_inputs(), "Final", LOG, STEPS)
    assert "Work already saved in this project" in user
    assert "is never a blocker" in user


# 19 Oct (Sean, HARBOR): the round check paused on review history and on
# evidence the brief allowed to remain as limitations.
HARBOR_KNOWN = {"Sources": 10, "Analysis": 10, "Red flags": 9, "Check": 22, "Update": 10}
HARBOR_RECORD = (
    "Prepare and maintain an acquisition screening package for Harbor Industrial Services.\n"
    "Missing diligence evidence may remain as limitations in the package."
)
HARBOR_ROUND = "## Update round\n\nThe customer-loss EV effect is 12.9 under the accepted rounding. EV is $60m."


def test_a_blocker_that_says_a_saved_version_is_not_in_the_project_is_set_aside():
    a = parse_assessment(
        {"outcome": "not_met", "reason": "Open points.", "blockers": [
            {"need": "Definitions of option (a) and option (b) for the management row. No saved document defines them, and Check v18 is not in the project.", "kind": "data_missing"},
            {"need": "A decision on whether accepting Check v18 f4 adopted the rounding convention.", "kind": "needs_decision"},
        ]},
        HARBOR_ROUND, [], known_versions=HARBOR_KNOWN,
    )
    assert a.blockers == []
    assert a.proposed_next == ["Settle from the saved record: A decision on whether accepting Check v18 f4 adopted the rounding convention."]
    assert "names saved work that is in the project" in a.model_note


def test_a_version_the_project_does_not_hold_is_still_a_blocker():
    a = parse_assessment(
        {"outcome": "not_met", "blockers": [{"need": "Check v30 is not in the project.", "kind": "data_missing"}]},
        HARBOR_ROUND, [], known_versions=HARBOR_KNOWN,
    )
    assert [b.need for b in a.blockers] == ["Check v30 is not in the project."]


def test_missing_evidence_the_brief_allows_is_a_limitation_not_a_blocker():
    a = parse_assessment(
        {"outcome": "not_met", "blockers": [
            {"need": "Who set the $60m EV and on what EBITDA base.", "kind": "data_missing"},
            {"need": "Whether Northbridge pursues at all.", "kind": "needs_decision"},
        ]},
        HARBOR_ROUND, [], record=HARBOR_RECORD,
    )
    assert [b.need for b in a.blockers] == ["Whether Northbridge pursues at all."]
    assert a.limitations[0].item == "Who set the $60m EV and on what EBITDA base."
    assert a.limitations[0].allowed_by == "Missing diligence evidence may remain as limitations in the package."


def test_without_an_allowance_missing_evidence_stays_a_blocker():
    a = parse_assessment(
        {"outcome": "not_met", "blockers": [{"need": "Who set the $60m EV.", "kind": "data_missing"}],
         "limitations": [{"item": "The union contract terms.", "allowed_by": "gaps may remain"}]},
        HARBOR_ROUND, [], record="Prepare a screening package.",
    )
    assert [b.need for b in a.blockers] == ["Who set the $60m EV.", "The union contract terms."]
    assert a.limitations == []


def test_a_round_check_does_not_hold_the_later_stage_against_the_round():
    a = parse_assessment(
        {"outcome": "not_met", "reason": "No IC memo is produced; the Screening package stage has not been reached.",
         "criteria": [
             {"requirement": "Concise investment-committee memo", "verdict": "not_met", "basis": "No IC memo is produced; the Screening package stage has not been reached."},
         ],
         "blockers": [{"need": "The Screening package stage must be run.", "kind": "needs_decision"}]},
        HARBOR_ROUND, [], later_stage="Screening package",
    )
    assert a.blockers == [] and a.unmet == []
    assert a.criteria[0].verdict == "not_checked"
    assert a.ready_for_later_stage is True
    assert a.reason == "Nothing in this work is left for you: Screening package writes the deliverable next."


def test_a_round_check_with_a_real_gap_is_not_ready():
    a = parse_assessment(
        {"outcome": "not_met", "criteria": [{"requirement": "Every figure traces to a source", "verdict": "not_met", "basis": "EBITDA 7.0 has no source."}]},
        HARBOR_ROUND, [], later_stage="Screening package",
    )
    assert a.ready_for_later_stage is False


def test_the_round_check_prompt_names_saved_versions_history_and_the_later_stage():
    system, user = build_assessment_prompt(
        _inputs(), "the round that ended at Update round", HARBOR_ROUND, [],
        history=["Check v18 f4: [accepted] Use one rounding convention: one decimal place throughout."],
        known_versions={"Check": 22}, later_stage="Screening package",
    )
    assert "SAVED VERSIONS IN THIS PROJECT (every one of them is in the project): Check v1–v22." in user
    assert "Check v18 f4: [accepted] Use one rounding convention" in user
    assert 'THIS IS A ROUND CHECK, NOT THE FINAL ONE' in user and '"Screening package"' in user
    assert '"limitations"' in user
    assert "list it under \"limitations\"" in system


def test_the_router_passes_history_versions_and_the_later_stage():
    stub = AsyncMock()
    stub.generate_json.return_value = ({"outcome": "not_met", "reason": "The Screening package stage has not been reached.", "blockers": [{"need": "Check v18 is not in the project.", "kind": "data_missing"}]}, None)
    app.dependency_overrides[get_client] = lambda: stub
    try:
        r = TestClient(app).post("/api/agent/assess-objective", json={
            "inputs": _inputs().model_dump(), "deliverable_label": "Round", "content": HARBOR_ROUND, "steps": [],
            "history": ["Check v18 f4: [accepted] One decimal place."], "known_versions": {"Check": 22}, "later_stage": "Screening package",
        })
        assert r.status_code == 200, r.text
        body = r.json()
        assert body["blockers"] == [] and body["ready_for_later_stage"] is True
        prompt = stub.generate_json.call_args.kwargs["prompt"]
        assert "Check v18 f4: [accepted] One decimal place." in prompt and "Check v1–v22" in prompt
    finally:
        app.dependency_overrides.pop(get_client, None)


def test_a_round_check_that_names_nothing_is_not_ready_for_the_later_stage():
    a = parse_assessment({"outcome": "not_met", "reason": "Mock: not there yet.", "blockers": []}, HARBOR_ROUND, [], later_stage="Write-up")
    assert a.ready_for_later_stage is False


# 25 Oct (Sean, quantum gravity): the report named the next calculation and said
# the missing PDFs did not block it; the run stopped on "the objective is not met".
def test_the_prompt_asks_for_the_next_task_and_only_what_it_needs():
    _system, user = build_assessment_prompt(_inputs(), "Final", LOG, STEPS)
    assert '"next_task"' in user
    assert "A long-term objective is not met by one step" in user
    assert "does not require is not one of its needs" in user


def test_next_task_needs_keep_only_blockers_that_stand():
    a = parse_assessment({
        "outcome": "not_met", "reason": "Not solved.", "basis_quote": "Success criterion: Not met.",
        "blockers": [{"need": "the PDFs of the 2023 papers", "kind": "source_missing"}],
        "next_task": {"title": "Two-interval Rényi-2 calculation", "kind": "write", "work": "Compute S2.",
                      "needs": ["a supercomputer that is not a blocker"]},
    }, LOG, STEPS)
    assert a.next_task is not None
    assert a.next_task.title == "Two-interval Rényi-2 calculation"
    assert a.next_task.needs == []
    b = parse_assessment({
        "outcome": "not_met", "reason": "Not solved.", "basis_quote": "Success criterion: Not met.",
        "blockers": [{"need": "the PDFs of the 2023 papers", "kind": "source_missing"}],
        "next_task": {"title": "Compare with the 2023 papers", "needs": ["the PDFs of the 2023 papers"]},
    }, LOG, STEPS)
    assert b.next_task is not None and len(b.next_task.needs) == 1 and "PDFs" in b.next_task.needs[0]


def test_a_met_objective_has_no_next_task():
    a = parse_assessment({
        "outcome": "met", "basis_quote": "Success criterion: Not met.",
        "next_task": {"title": "More", "needs": []},
    }, LOG, STEPS)
    assert a.next_task is None


def test_data_an_attached_file_holds_is_not_missing():
    # 25 Oct (Sean, churn research): outcomes already supplied were asked for.
    from promptmaster.schemas import DataFileBrief
    files = [DataFileBrief(name="customers.csv", columns=["customer_id", "churned", "tenure_months"], rows=4000)]
    _s, user = build_assessment_prompt(_inputs(), "Final", LOG, STEPS, data_files=files)
    assert "DATA FILES THE PROJECT HOLDS" in user and "churned" in user
    a = parse_assessment({
        "outcome": "not_met", "reason": "r", "basis_quote": "Success criterion: Not met.",
        "blockers": [{"need": "the churned outcome for each customer", "kind": "data_missing"},
                     {"need": "the 2026 pricing sheet", "kind": "data_missing"}],
    }, LOG, STEPS, data_files=files)
    assert [b.need for b in a.blockers] == ["the pricing sheet"] or [b.need for b in a.blockers] == ["the 2026 pricing sheet"]


class TestLongDocumentRead:
    """5 Nov (a book test): the check read the first and last 20,000 characters,
    so a long document's middle chapters were never judged."""

    def _book(self, chapters: int = 12, each: int = 15_000) -> str:
        return "\n\n".join(f"## Chapter {i}\n\nOPENING{i} " + "word " * (each // 5) + f"ENDING{i}" for i in range(1, chapters + 1))

    def test_every_chapter_keeps_its_opening_and_the_cut_is_marked(self):
        from promptmaster.limits import clip_by_section

        book = self._book()
        text, shown = clip_by_section(book, 120_000)
        for i in range(1, 13):
            assert f"OPENING{i} " in text
        assert "ENDING6" not in text
        assert "the rest of this section is not shown" in text
        assert shown < len(book)
        assert len(text) <= 125_000

    def test_short_sections_are_kept_whole_and_the_long_ones_share_the_rest(self):
        from promptmaster.limits import clip_by_section

        book = "## Note\n\nKEEP THIS NOTE WHOLE.\n\n## Long\n\n" + "word " * 60_000
        text, _ = clip_by_section(book, 100_000)
        assert "KEEP THIS NOTE WHOLE." in text
        assert len(text) > 90_000

    def test_a_text_within_the_limit_is_shown_whole(self):
        from promptmaster.limits import clip_by_section

        assert clip_by_section("## A\n\nshort", 1_000) == ("## A\n\nshort", len("## A\n\nshort"))

    def test_a_text_with_no_headings_keeps_both_ends(self):
        from promptmaster.limits import clip_by_section

        text, shown = clip_by_section("START " + "word " * 40_000 + " FINISH", 50_000)
        assert "START" in text and "FINISH" in text and "the middle of the text is not shown" in text
        assert shown < 50_000

    @pytest.mark.asyncio
    async def test_the_verdict_says_how_much_was_read(self):
        from unittest.mock import AsyncMock, MagicMock

        from promptmaster.objective_assessment import assess_objective
        from promptmaster.schemas import PMInput

        client = MagicMock()
        client.generate_json = AsyncMock(return_value=({"outcome": "not_met", "reason": "No.", "blockers": []}, {}))
        book = self._book()
        out = await assess_objective(client, None, PMInput(objective="Find whether the Regge action's Hessian is positive definite.", mode="analyst"), "Book", book, [])
        assert out.total_chars == len(book.strip())
        assert 0 < out.read_chars < out.total_chars
        prompt = client.generate_json.await_args.kwargs["prompt"]
        assert "OPENING12 " in prompt


def test_a_count_of_each_chapter_answers_a_requirement_about_each_chapter():
    from promptmaster.objective_assessment import _measured_for

    counted = "Each chapter: roughly 600–800 words — 6 chapters, 690–787 words each"
    assert _measured_for("Roughly 600–800 words per chapter", [counted]) == counted
    assert _measured_for("A 500-word summary", [counted]) is None



# 27 Nov (Sean, Northline; L-329): "Final review couldn't compare v4's outreach
# wording against approved Output v2 … I compared the rendered message text and
# it matched exactly." The browser compares the section in code; the check is told.
from promptmaster.objective_assessment import ComparedSection  # noqa: E402

NORTHLINE = (
    "## OUTREACH — Candidate outreach draft\n\n**Version 2.**\n\nDear [Candidate name],\n\n"
    "I am writing about the role of VP Operations at Northline Fixtures.\n"
)
SAME = ComparedSection(
    section="OUTREACH", version=2, identical=True,
    line="OUTREACH in Output v4 compared in code with Output v2, the version an approval names — identical word for word, apart from its internal note lines",
)
KEEP = "Keep the approved Version 2 OUTREACH wording as the source, unchanged"


def test_the_prompt_carries_what_code_compared():
    _system, user = build_assessment_prompt(_inputs(), "Output", NORTHLINE, [], compared=[SAME])
    assert "COMPARED IN CODE WITH THE VERSION AN APPROVAL NAMES" in user
    assert "- OUTREACH in Output v4 compared in code with Output v2" in user


def test_an_identical_approved_section_is_kept_not_left_unchecked():
    a = parse_assessment({
        "outcome": "partly", "reason": "The v2 wording could not be compared.",
        "basis_quote": "I am writing about the role of VP Operations at Northline Fixtures.",
        "criteria": [{"requirement": KEEP, "verdict": "not_checked", "basis": "Output v2 is not shown."}],
    }, NORTHLINE, [], compared=[SAME])
    assert a.criteria[0].verdict == "met"
    assert a.criteria[0].basis.startswith("Compared in code: OUTREACH in Output v4")
    assert a.outcome == "met"
    assert "approved section was compared" in a.reason


def test_a_difference_is_told_not_turned_into_a_verdict():
    differs = SAME.model_copy(update={"identical": False, "line": "OUTREACH … — differs: v2: Dear Ms Lee | v4: Dear Jordan"})
    a = parse_assessment({
        "outcome": "partly", "reason": "Not compared.",
        "criteria": [{"requirement": KEEP, "verdict": "not_checked", "basis": "x"}],
    }, NORTHLINE, [], compared=[differs])
    assert a.criteria[0].verdict == "not_checked"


def test_a_requirement_not_about_keeping_the_section_is_left_alone():
    a = parse_assessment({
        "outcome": "partly", "reason": "x",
        "criteria": [{"requirement": "OUTREACH says no message has been sent", "verdict": "not_checked", "basis": "x"}],
    }, NORTHLINE, [], compared=[SAME])
    assert a.criteria[0].verdict == "not_checked"


def test_the_router_passes_the_comparisons():
    stub = AsyncMock()
    stub.generate_json.return_value = ({"outcome": "partly", "reason": "x", "criteria": []}, None)
    app.dependency_overrides[get_client] = lambda: stub
    try:
        r = TestClient(app).post("/api/agent/assess-objective", json={
            "inputs": _inputs().model_dump(), "deliverable_label": "Output", "content": NORTHLINE, "steps": [],
            "compared": [SAME.model_dump()],
        })
        assert r.status_code == 200, r.text
        assert "COMPARED IN CODE WITH THE VERSION AN APPROVAL NAMES" in stub.generate_json.call_args.kwargs["prompt"]
    finally:
        app.dependency_overrides.pop(get_client, None)


# L-505 (11 Dec, a client's Marsh Point): v5 was approved, the check called a coordination step nobody asked for
# "unmet", and Go saved v6 with a condition the brief never gave. A suggestion goes under proposed_next.
def test_a_step_nobody_asked_for_is_a_suggestion_not_unmet(basic_inputs):
    system, _user = build_assessment_prompt(basic_inputs, "Final event plan", "Venue and caterer confirmed for 14 March.", [])
    assert "Something is unmet only when the objective, the brief, the accepted facts or an approval on record asks for it" in system
    assert "a coordination call, an extra review, a contingency) is a suggestion: name it under proposed_next" in system
