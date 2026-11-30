"""Go mode's planner and actors (PM-12, PM-17, PM-19).

Asserted on prompt content and on the contract each endpoint promises, never on
model output: the planner cannot invent an action, code-writing cannot claim a
result, and interpretation only sees output that really came back.
"""

from __future__ import annotations

from unittest.mock import AsyncMock

import pytest
from fastapi.testclient import TestClient

from deps import get_client
from main import app
from promptmaster.agent import (
    AgentState,
    AgentStepSummary,
    build_interpret_prompt,
    build_next_action_prompt,
    build_reason_prompt,
    build_write_code_prompt,
    clean_code,
    parse_next_action,
)
from promptmaster.agent_actions import ACTION_KEYS, AGENT_ACTIONS, REASONING_ACTIONS
from promptmaster.llm_client import OpenRouterError
from promptmaster.mock_llm import ScriptedClient
from promptmaster.schemas import PMInput
from tests.test_self_model import _assert_self_model

INPUTS = PMInput(objective="Show the pendulum period is independent of mass", audience="Physicists", mode="architect")
STATE = AgentState(
    stage_id="experiment",
    stage_label="Experiment",
    stage_instruction="Design and run the experiment.",
    artifact_excerpt="Hypothesis: T = 2π√(L/g).",
    criteria_met=["Hypothesis stated"],
    criteria_unmet=["Every item has a status"],
    next_stage_label="Literature",
    recent_steps=[AgentStepSummary(action_key="derive", status="done", execution_label="discussed", output="T = 2π√(L/g)")],
)
RESEARCH = ["derive", "prove", "run_computation", "check_literature", "advance_stage", "request_user_decision"]

J = {"inputs": INPUTS.model_dump(), "state": STATE.model_dump()}


# --- the registry ---------------------------------------------------------------


def test_registry_has_seans_research_moves():
    for key in ("derive", "prove", "simplify", "limiting_case", "try_contradiction", "run_computation",
                "falsify_hypothesis", "compare_alternatives", "check_literature", "update_assumptions"):
        assert key in ACTION_KEYS


def test_registry_keys_are_unique_and_reasoning_is_a_subset():
    assert len(ACTION_KEYS) == len(AGENT_ACTIONS)
    assert REASONING_ACTIONS <= ACTION_KEYS
    # Anything that runs, fetches or moves the workflow is not "reasoning".
    assert not {"run_computation", "check_literature", "advance_stage"} & REASONING_ACTIONS


# --- next action ------------------------------------------------------------------


def test_next_action_prompt_lists_only_allowed_moves_and_the_state():
    system, user = build_next_action_prompt(INPUTS, STATE, ["derive", "run_computation"], "checkpoint")
    _assert_self_model(system)
    assert "CHECKPOINT" in system
    assert "- derive: Derive." in user
    assert "- run_computation:" in user
    assert "prove:" not in user
    assert "CURRENT STAGE: Experiment" in user
    assert "Every item has a status" in user
    assert "- derive → done [discussed]" in user
    assert f"OBJECTIVE (authoritative): {INPUTS.objective}" in user


def test_parse_accepts_an_allowed_choice():
    choice = parse_next_action(
        {"action_key": "run_computation", "params": {"goal": "period vs mass"}, "rationale": "Numbers settle it."},
        RESEARCH,
    )
    assert choice.action_key == "run_computation"
    assert choice.params == {"goal": "period vs mass"}
    assert not choice.needs_user_decision


@pytest.mark.parametrize("bad", ["simplify", "delete_everything", "", None])
def test_parse_turns_anything_outside_the_list_into_a_question(bad):
    choice = parse_next_action({"action_key": bad}, RESEARCH)
    assert choice.action_key == "request_user_decision"
    assert choice.needs_user_decision
    assert choice.decision_question


def test_parse_survives_a_non_object():
    assert parse_next_action(["derive"], RESEARCH).action_key == "request_user_decision"


def test_completion_and_decision_flags_follow_the_key_not_the_model():
    done = parse_next_action({"action_key": "declare_objective_complete", "objective_complete": False},
                             RESEARCH + ["declare_objective_complete"])
    assert done.objective_complete
    ask = parse_next_action({"action_key": "request_user_decision", "needs_user_decision": False}, RESEARCH)
    assert ask.needs_user_decision


# --- performing -------------------------------------------------------------------


def test_reason_prompt_forbids_claiming_execution():
    system, user = build_reason_prompt(INPUTS, STATE, "limiting_case", {"focus": "small angles"})
    _assert_self_model(system)
    assert "PERFORM: TEST A LIMITING CASE" in system
    assert "you are not running code" in system
    assert "Focus: small angles" in user


def test_write_code_prompt_asks_for_code_only_and_no_claimed_output():
    system, user = build_write_code_prompt(INPUTS, STATE, "period for three masses", "simulation")
    _assert_self_model(system)
    assert "Return ONLY the code" in system
    assert "never any claimed output" in system
    assert "no network access" in system
    assert "simulation: period for three masses" in user


def test_interpret_prompt_embeds_the_real_output_and_forbids_new_numbers():
    system, user = build_interpret_prompt(INPUTS, STATE, "print(1)", "T = 2.006 s", "", 0)
    _assert_self_model(system)
    assert "Never state a number that is not in the output" in system
    assert "--- STDOUT ---\nT = 2.006 s" in user
    assert "--- EXIT CODE ---\n0" in user
    assert "--- STDERR ---\n(empty)" in user


def test_clean_code_strips_a_fence():
    assert clean_code("```python\nprint(1)\n```") == "print(1)"
    assert clean_code("print(1)") == "print(1)"


# --- the router ---------------------------------------------------------------------


@pytest.fixture
def client_with():
    def _install(stub):
        app.dependency_overrides[get_client] = lambda: stub
        return TestClient(app, raise_server_exceptions=False)

    yield _install
    app.dependency_overrides.pop(get_client, None)


def test_next_action_endpoint_validates_the_choice(client_with):
    stub = AsyncMock()
    stub.model = "test/model"
    stub.generate_json = AsyncMock(return_value=({"action_key": "prove", "rationale": "Show it."}, {}))
    r = client_with(stub).post("/api/agent/next-action", json={**J, "allowed_actions": RESEARCH, "policy": "autonomous"})
    assert r.status_code == 200, r.text
    assert r.json()["action_key"] == "prove"
    assert r.json()["model_used"] == "test/model"
    system = stub.generate_json.call_args.kwargs["system"]
    assert "AUTONOMOUS" in system


def test_next_action_endpoint_refuses_unknown_allowed_actions(client_with):
    stub = AsyncMock()
    r = client_with(stub).post("/api/agent/next-action", json={**J, "allowed_actions": ["hack"]})
    assert r.status_code == 422
    stub.generate_json.assert_not_called()


def test_reason_endpoint_refuses_non_reasoning_actions(client_with):
    stub = AsyncMock()
    r = client_with(stub).post("/api/agent/reason", json={**J, "action_key": "run_computation"})
    assert r.status_code == 422
    stub.generate.assert_not_called()


def test_llm_failure_maps_to_the_shared_error_shape(client_with):
    stub = AsyncMock()
    stub.generate = AsyncMock(side_effect=OpenRouterError("OpenRouter API error 402: no credits", status_code=402,
                                                          provider_code="insufficient_credits"))
    r = client_with(stub).post("/api/agent/reason", json={**J, "action_key": "derive"})
    assert r.status_code == 502  # the shared contract: provider status travels in the body
    assert r.json()["detail"]["provider_status"] == 402
    assert "untouched" in str(r.json()["detail"])


def test_every_agent_route_requires_auth():
    from auth import require_user

    saved = app.dependency_overrides.pop(require_user)
    try:
        http = TestClient(app, raise_server_exceptions=False)
        for path in ("/api/agent/next-action", "/api/agent/reason", "/api/agent/write-code", "/api/agent/interpret-result"):
            assert http.post(path, json={}).status_code == 401, path
        assert http.get("/api/agent/actions").status_code == 401
    finally:
        app.dependency_overrides[require_user] = saved


# --- the mock the E2E drives --------------------------------------------------------


@pytest.fixture
def mock_http():
    app.dependency_overrides[get_client] = lambda: ScriptedClient()
    yield TestClient(app, raise_server_exceptions=False)
    app.dependency_overrides.pop(get_client, None)


def _mock_state(steps):
    return {**STATE.model_dump(), "recent_steps": [{"action_key": k, "status": "done"} for k in steps]}


def test_mock_planner_follows_a_scripted_plan_then_completes(mock_http):
    inputs = {**INPUTS.model_dump(), "objective": "Pendulum [[mock:plan=derive,run_computation,check_literature]]"}
    allowed = RESEARCH + ["declare_objective_complete"]
    seen = []
    for _ in range(4):
        r = mock_http.post("/api/agent/next-action",
                           json={"inputs": inputs, "state": _mock_state(seen), "allowed_actions": allowed})
        assert r.status_code == 200, r.text
        seen.append(r.json()["action_key"])
    assert seen == ["derive", "run_computation", "check_literature", "declare_objective_complete"]


def test_mock_planner_without_a_plan_tries_each_allowed_move_once(mock_http):
    r = mock_http.post("/api/agent/next-action",
                       json={**J, "state": _mock_state(["derive"]), "allowed_actions": RESEARCH})
    assert r.json()["action_key"] == "prove"


def test_mock_code_round_trip(mock_http):
    code = mock_http.post("/api/agent/write-code", json={**J, "goal": "2+2"}).json()["code"]
    assert code.startswith("result = 2 + 2")  # fence stripped
    text = mock_http.post("/api/agent/interpret-result", json={
        **J, "sandbox_run_id": "00000000-0000-0000-0000-000000000009", "code": code, "stdout": "2 + 2 = 4", "exit_code": 0,
    }).json()["text"]
    assert "2 + 2 = 4" in text


def test_mock_reason(mock_http):
    r = mock_http.post("/api/agent/reason", json={**J, "action_key": "prove"})
    assert "Mock Prove" in r.json()["text"]


def test_mock_code_markers_drive_the_sandbox_branches(mock_http):
    inputs = {**INPUTS.model_dump(), "objective": "Pendulum [[mock:sandbox=unavailable]]"}
    code = mock_http.post("/api/agent/write-code", json={"inputs": inputs, "state": STATE.model_dump()}).json()["code"]
    assert "# mock:unavailable" in code


# --- B0: the planner is told what exists on outline, long-form and review stages


def test_state_facts_reach_the_prompt():
    from promptmaster.agent import AgentFindings, AgentManuscript, AgentOutline

    state = STATE.model_copy(update={
        "stage_label": "Drafting",
        "artifact_excerpt": "",
        "outline": AgentOutline(sections=["1. Habitat", "2. Diet"], named_count=2, approved=True),
        "manuscript": AgentManuscript(total=2, complete=1, pending_jobs=1, written=["1. Habitat"], unwritten=["2. Diet"]),
        "findings": AgentFindings(total=3, triaged=1, sample=["Chapter 2 repeats chapter 1"]),
        "tools": {"literature": False},
    })
    _, user = build_next_action_prompt(INPUTS, state, RESEARCH, "guided")
    assert "OUTLINE: 2 named section(s), approved for drafting — approval is done; never ask the user to approve it again: 1. Habitat; 2. Diet" in user
    assert "MANUSCRIPT: 1 of 2 section(s) written, 1 being written now; written: 1. Habitat; still unwritten: 2. Diet" in user
    assert "FINDINGS: 3 in the table, 1 decided by the user, 2 still undecided: Chapter 2 repeats chapter 1" in user
    assert "TOOLS: literature=no" in user


def test_a_review_stage_is_shown_the_manuscript_it_reviews():
    """The client's 2 Oct screenshots: Fact-check, Critique and Continuity were
    marked stuck for "no draft text in project state" after Drafting was done.
    The planner had never been shown the chapters on a stage that does not own
    them."""
    from promptmaster.agent import AgentManuscript

    state = STATE.model_copy(update={
        "stage_label": "Critique",
        "artifact_excerpt": "",
        "prior_stages": ["Drafting: complete — 3 chapter(s) written, 4,200 words (see MANUSCRIPT)"],
        "manuscript": AgentManuscript(
            total=3, complete=3, written=["1. Habitat", "2. Diet", "3. Prides"],
            stage_label="Drafting", words=4200, own=False,
            excerpt="## 1. Habitat\n\nLions live in savannah.",
        ),
    })
    _, user = build_next_action_prompt(INPUTS, state, [*RESEARCH, "draft_stage", "mark_blocked"], "guided")
    assert "MANUSCRIPT (drafted on Drafting; 4,200 words; this stage reads it): 3 of 3 section(s) written" in user
    assert "--- THE MANUSCRIPT THIS STAGE REVIEWS" in user
    assert "Lions live in savannah." in user
    assert "A review stage's table is produced FROM this manuscript: choose draft_stage to write it." in user
    assert "never mark_blocked because the stage's own table is empty" in user
    # The stage's own excerpt is still reported as its own, empty.
    assert "(nothing has been drafted on this stage yet)" in user


def test_the_drafting_stage_s_own_manuscript_prints_as_before():
    from promptmaster.agent import AgentManuscript

    state = STATE.model_copy(update={"manuscript": AgentManuscript(total=2, complete=2, own=True, stage_label="Drafting")})
    _, user = build_next_action_prompt(INPUTS, state, RESEARCH, "guided")
    assert "MANUSCRIPT: 2 of 2 section(s) written" in user
    assert "THE MANUSCRIPT THIS STAGE REVIEWS" not in user


def test_the_planner_is_told_text_elsewhere_in_the_project_is_not_missing():
    system, _ = build_next_action_prompt(INPUTS, STATE, RESEARCH, "guided")
    assert "and nothing listed can produce it, choose mark_blocked" in system
    assert "the manuscript, the outline, an earlier stage's work — is not missing" in system
    assert "draft_stage drafts it from that text" in system


def test_without_facts_the_prompt_is_as_before():
    _, user = build_next_action_prompt(INPUTS, STATE, RESEARCH, "guided")
    assert "OUTLINE:" not in user and "MANUSCRIPT:" not in user and "FINDINGS:" not in user


def test_the_planner_is_told_the_kinds_of_block_it_may_record():
    """Production pass, 2 Oct: the model marked a stage stuck for missing CRM and
    billing data, gave no kind the client knew, and the block was recorded as
    "needs a decision" — so the card did not offer to add the data."""
    _, user = build_next_action_prompt(INPUTS, STATE, [*RESEARCH, "mark_blocked"], "guided")
    assert "block_kind — exactly one of 'data_missing'" in user
    assert "'tool_missing' (a tool or capability is not available)" in user
    assert "'needs_decision' (only a choice by the user is missing)" in user


def test_the_planner_is_told_not_to_block_for_work_the_stage_controls_do():
    system, _ = build_next_action_prompt(INPUTS, STATE, RESEARCH, "guided")
    assert "Never mark_blocked for it" in system
    # It is no longer given a button to name from memory (2 Oct, item 10).
    assert "press Generate the outline" not in system


def test_the_planner_is_given_the_page_s_buttons_and_may_name_only_those():
    from promptmaster.agent import AgentControl

    state = STATE.model_copy(update={"controls": [
        AgentControl(label="Run revision on every section", where="the main button at the bottom of the stage"),
        AgentControl(label="Mark as stuck…", where='under "More" at the bottom of the stage'),
    ]})
    system, user = build_next_action_prompt(INPUTS, state, RESEARCH, "guided")
    assert "You may name a button ONLY if it is in that list, in exactly those words" in system
    assert 'never write "if your interface has"' in system
    assert "there is no button for this on this stage" in system
    assert "BUTTONS ON THIS PAGE NOW — the user's buttons, not your moves." in user
    assert '- "Run revision on every section" — the main button at the bottom of the stage' in user

    # A page that is not known, and a page with no buttons, both forbid naming one.
    _, unknown = build_next_action_prompt(INPUTS, STATE, RESEARCH, "guided")
    assert "BUTTONS ON THIS PAGE NOW: not known. Do not name any button." in unknown
    _, empty = build_next_action_prompt(INPUTS, STATE.model_copy(update={"controls": []}), RESEARCH, "guided")
    assert "BUTTONS ON THIS PAGE NOW: none. Do not name any button." in empty


def test_a_button_the_planner_names_is_kept_only_if_the_page_has_it():
    from promptmaster.agent import AgentControl, parse_next_action

    controls = [AgentControl(label="Run revision on every section", where="x")]
    ask = {"action_key": "request_user_decision", "decision_question": "Please run the revision.", "params": {}}
    real = parse_next_action({**ask, "params": {"control": "run revision on every section "}}, RESEARCH, controls)
    assert real.params == {"control": "Run revision on every section"}
    invented = parse_next_action({**ask, "params": {"control": "Generate the outline/results artifact", "x": 1}}, RESEARCH, controls)
    assert invented.params == {"x": 1}
    assert parse_next_action({**ask, "params": {"control": "Run revision on every section"}}, RESEARCH, None).params == {}


# --- B3: deciding the routine findings ----------------------------------------


def test_triage_prompt_lists_the_rows_and_the_statuses_offered():
    from promptmaster.agent import TriageStatus, build_triage_prompt

    statuses = [TriageStatus(value="accepted", label="Accept"), TriageStatus(value="rejected", label="Reject", requires_reason=True)]
    system, user = build_triage_prompt(INPUTS, STATE, [{"id": "i2", "finding": "Ch 3 repeats Ch 1", "severity": "minor"}], statuses)
    assert "DECIDE THE ROUTINE FINDINGS" in system
    assert "- id=i2: finding: Ch 3 repeats Ch 1; severity: minor" in user
    assert "- accepted: Accept" in user
    assert "- rejected: Reject (reason required)" in user
    _assert_self_model(system)


def test_parse_triage_keeps_only_decisions_the_table_allows():
    from promptmaster.agent import TriageStatus, parse_triage

    statuses = [TriageStatus(value="accepted"), TriageStatus(value="rejected", requires_reason=True)]
    decisions = parse_triage({"decisions": [
        {"id": "a", "status": "accepted"},
        {"id": "b", "status": "rejected"},                      # reason required, none given
        {"id": "c", "status": "verified"},                      # not offered
        {"id": "zz", "status": "accepted"},                     # not asked about
        {"id": "a", "status": "rejected", "reason": "twice"},   # already decided above
        {"id": "d", "status": "rejected", "reason": "The text does not say that."},
    ]}, {"a", "b", "c", "d"}, statuses)
    assert [(d.id, d.status, d.reason) for d in decisions] == [("a", "accepted", ""), ("d", "rejected", "The text does not say that.")]
    assert parse_triage("nonsense", {"a"}, statuses) == []
    assert parse_triage({"decisions": "nonsense"}, {"a"}, statuses) == []


def test_triage_endpoint_returns_the_decisions(client_with):
    stub = AsyncMock()
    stub.model = "test/model"
    stub.generate_json = AsyncMock(return_value=({"decisions": [{"id": "i1", "status": "accepted", "reason": ""}]}, {}))
    r = client_with(stub).post("/api/agent/triage", json={
        **J, "items": [{"id": "i1", "finding": "Minor thing", "severity": "minor"}],
        "statuses": [{"value": "accepted", "label": "Accept", "requires_reason": False}],
    })
    assert r.status_code == 200, r.text
    assert r.json() == {"decisions": [{"id": "i1", "status": "accepted", "reason": ""}], "model_used": "test/model"}


def test_triage_route_requires_auth():
    from auth import require_user

    saved = app.dependency_overrides.pop(require_user)
    try:
        http = TestClient(app, raise_server_exceptions=False)
        assert http.post("/api/agent/triage", json={}).status_code == 401
    finally:
        app.dependency_overrides[require_user] = saved


def test_mock_triage_accepts_every_routine_row(mock_http):
    r = mock_http.post("/api/agent/triage", json={
        **J, "items": [{"id": "i2", "finding": "x", "severity": "minor"}, {"id": "i3", "finding": "y", "severity": "minor"}],
        "statuses": [{"value": "accepted", "label": "Accept", "requires_reason": False}],
    })
    assert r.status_code == 200, r.text
    assert [d["id"] for d in r.json()["decisions"]] == ["i2", "i3"]


def test_planner_is_told_to_speak_to_the_user_in_plain_language():
    """1 Oct, items 4 and 23: "the action set did not include an action that
    could create the outline" was the model repeating the prompt's own words."""
    system, user = build_next_action_prompt(INPUTS, STATE, RESEARCH, "guided")
    assert "is shown to the user, who is not a developer" in system
    assert 'Never use the words "artifact", "action set"' in system
    assert "MOVES AVAILABLE NOW:" in user
    assert "WHAT THIS STAGE HOLDS NOW" in user
    for leaked in ("ALLOWED ACTIONS", "STAGE ARTIFACT", "allowed action"):
        assert leaked not in user


def test_a_choice_outside_the_menu_asks_without_naming_the_key():
    choice = parse_next_action({"action_key": "write_the_outline"}, RESEARCH)
    assert choice.action_key == "request_user_decision"
    assert "write_the_outline" not in (choice.decision_question or "")
    assert "not available here" not in (choice.decision_question or "")


# --- 1 Oct, items 16 and 17: the project's data reaches the prompts, and only its shape ---

def _state_with_data():
    from promptmaster.schemas import DataFileBrief

    return STATE.model_copy(update={"data_files": [
        DataFileBrief(name="accounts.csv", kind="table", columns=["account_id", "plan", "churned"],
                      sample=[["A1", "Mid-Market", "1"]], rows=1204),
    ]})


def test_a_short_file_reaches_the_model_whole():
    """6 Nov, production: "This analysis works from five of those rows", of 24."""
    from promptmaster.schemas import DataFileBrief, format_data_files
    short = DataFileBrief(name="orders.csv", columns=["month", "orders"], sample=[[f"m{i}", str(i)] for i in range(24)], rows=24)
    text = format_data_files([short])
    assert "every row of it, so use them all:" in text
    assert "m0 | 0" in text and "m23 | 23" in text
    assert "e.g." not in text
    long = DataFileBrief(name="orders.csv", columns=["month", "orders"], sample=[["m0", "0"]], rows=1204)
    text = format_data_files([long])
    assert "every row" not in text and "e.g. m0 | 0" in text


def test_the_planner_is_told_what_data_exists_and_when_there_is_none():
    _, with_data = build_next_action_prompt(INPUTS, _state_with_data(), RESEARCH, "guided")
    assert "DATA THE PROJECT HOLDS (readable by code you run" in with_data
    assert "- /data/accounts.csv — 1204 rows; columns: account_id, plan, churned" in with_data
    assert "e.g. A1 | Mid-Market | 1" in with_data
    _, without = build_next_action_prompt(INPUTS, STATE, RESEARCH, "guided")
    assert "DATA THE PROJECT HOLDS: none" in without
    assert "say\n" not in without  # one sentence, not a fragment
    assert "exactly what data is missing" in without
    # Q1a (9 Oct): no dataset is not "nothing can be computed".
    assert "needs no dataset: run_computation can carry it out" in without


def _book_workflow():
    from promptmaster.agent import AgentWorkflow, AgentWorkflowStage

    return AgentWorkflow(key="book", label="Book", has_data_stages=False, stages=[
        AgentWorkflowStage(label="Objective and purpose", renderer="prose"),
        AgentWorkflowStage(label="Drafting", renderer="long_form"),
        AgentWorkflowStage(label="Critique", renderer="review"),
    ])


def test_the_planner_is_told_the_workflow_and_its_stages():
    """2 Oct, screenshot 8: Go asked a book project for "the planned runs with
    their observed outcomes". It had never been told which workflow it was on."""
    state = STATE.model_copy(update={"workflow": _book_workflow()})
    _, user = build_next_action_prompt(INPUTS, state, RESEARCH, "guided")
    assert "WORKFLOW: Book — Objective and purpose › Drafting [chapters] › Critique [review table]" in user
    assert user.index("WORKFLOW: Book") < user.index("CURRENT STAGE:")


def test_the_data_line_is_for_workflows_with_a_stage_a_computation_serves():
    from promptmaster.agent import AgentWorkflow

    # A book: no stage runs anything, so "no data" is not a lack.
    _, book = build_next_action_prompt(INPUTS, STATE.model_copy(update={"workflow": _book_workflow()}), RESEARCH, "guided")
    assert "DATA THE PROJECT HOLDS: none" not in book
    assert "DATA: this is a book workflow — writing, not computation." in book
    assert "never mark a stage stuck for the lack of one" in book
    # Research: as before.
    research = AgentWorkflow(key="research", label="Research", has_data_stages=True)
    _, res = build_next_action_prompt(INPUTS, STATE.model_copy(update={"workflow": research}), RESEARCH, "guided")
    assert "DATA THE PROJECT HOLDS: none" in res
    # A book with a file attached is shown the file, like anyone.
    _, with_file = build_next_action_prompt(INPUTS, _state_with_data().model_copy(update={"workflow": _book_workflow()}), RESEARCH, "guided")
    assert "DATA THE PROJECT HOLDS (readable by code you run" in with_file


def test_the_code_writer_is_told_to_read_only_listed_files_and_never_invent_data():
    from promptmaster.agent import build_write_code_prompt

    system, user = build_write_code_prompt(INPUTS, _state_with_data(), "Churn rate by plan", "computation")
    assert "Use only files that are listed, by the exact path shown" in system
    assert "never invent a file, a column or a value" in system
    # pandas is in the sandbox image now, and results are printed so they can be recorded.
    assert "numpy, scipy, sympy, matplotlib and pandas" in system
    assert "Read them with pandas, or the csv or json modules" in system
    assert "on its own line as `label: value`" in system
    # Missing data is said in one recognisable line and a non-zero exit, so
    # the run is recorded as not made — never as executed (2 Oct, item 1).
    assert "`MISSING_DATA: <exactly what is missing, as one plain sentence>`" in system
    assert "raise SystemExit(2)" in system
    assert "do not compute on placeholders" in system
    assert "Never report a run that could not be made as a `status:` line" in system
    assert "/data/accounts.csv" in user


def test_a_computation_can_name_the_row_of_the_table_it_carries_out():
    from promptmaster.agent_actions import ACTIONS_BY_KEY

    when = ACTIONS_BY_KEY["run_computation"].when
    assert "row (the number of the row in this stage's table that the computation carries out" in when
    assert "otherwise leave it out" in when
    _, user = build_next_action_prompt(INPUTS, _state_with_data(), ["run_computation"], "guided")
    assert "row (the number of the row" in user


def test_the_planner_is_told_the_order_is_a_default_and_can_suggest_a_skip():
    """1 Oct, item 11: "the workflow template should guide the reasoning engine, but not mechanically imprison it"."""
    system, user = build_next_action_prompt(INPUTS, STATE, [*RESEARCH, "propose_skip"], "autonomous")
    assert "The workflow's order is a sensible default, not a rule" in system
    assert "do not work through a stage only because it comes next" in system
    assert "- propose_skip: Suggest skipping this stage." in user
    assert "The user decides; nothing is skipped unless they agree — except an optional stage under Autonomous" in user


def test_the_planner_is_given_what_the_user_already_decided():
    """1 Oct, item 20: keep going across sessions without losing decisions and rejected routes."""
    state = STATE.model_copy(update={"memory": [
        "Skipped Literature context: Internal diagnosis; external reading later",
        'Asked "Which segment first?", the user answered: Mid-Market.',
    ]})
    _, user = build_next_action_prompt(INPUTS, state, RESEARCH, "autonomous")
    assert "ALREADY DECIDED ON THIS PROJECT, by the user, earlier (possibly in an earlier session)" in user
    assert "Do not ask again about something settled here" in user
    assert "- Skipped Literature context: Internal diagnosis; external reading later" in user
    assert '- Asked "Which segment first?", the user answered: Mid-Market.' in user
    _, without = build_next_action_prompt(INPUTS, STATE, RESEARCH, "autonomous")
    assert "ALREADY DECIDED ON THIS PROJECT" not in without


def test_propose_mode_asks_for_what_each_row_supports_and_always_a_reason(client_with):
    """3 Oct: a check table drafted before proposals existed gets them on request."""
    from promptmaster.agent import TriageStatus, build_triage_prompt, parse_triage

    statuses = [TriageStatus(value="ruled_out", label="Ruled out"), TriageStatus(value="addressed", label="Addressed")]
    system, user = build_triage_prompt(INPUTS, STATE, [{"id": "a1", "explanation": "Mix shift", "how_addressed": "Partly addressed"}], statuses, "propose")
    assert "PROPOSE A STATUS FOR EACH ROW" in system
    assert "never a stronger status than it supports" in system
    assert "'partly addressed' is not 'ruled out'" in system
    assert "ROWS:\n- id=a1: explanation: Mix shift; how_addressed: Partly addressed" in user
    # A proposal without a reason is not one.
    assert parse_triage({"decisions": [{"id": "a1", "status": "addressed", "reason": ""}]}, {"a1"}, statuses, reason_always=True) == []

    stub = AsyncMock()
    stub.model = "test/model"
    stub.generate_json = AsyncMock(return_value=({"decisions": [{"id": "a1", "status": "addressed", "reason": "Partly addressed."}]}, {}))
    r = client_with(stub).post("/api/agent/triage", json={
        **J, "mode": "propose", "items": [{"id": "a1", "explanation": "Mix shift"}],
        "statuses": [{"value": "addressed", "label": "Addressed", "requires_reason": False}],
    })
    assert r.status_code == 200, r.text
    assert r.json()["decisions"] == [{"id": "a1", "status": "addressed", "reason": "Partly addressed."}]
    assert "PROPOSE A STATUS" in stub.generate_json.call_args.kwargs["system"]


def test_the_planner_is_told_where_it_may_go_back_and_to_choose_by_the_problem():
    """Q2 (Sean, 9 Oct): returning to Experiment is one response, not a fixed loop."""
    from promptmaster.agent import AgentStageRef
    state = STATE.model_copy(update={"return_targets": [
        AgentStageRef(id="experiment", label="Experiment or investigation"), AgentStageRef(id="method", label="Method"),
    ]})
    _, user = build_next_action_prompt(INPUTS, state, RESEARCH, "autonomous")
    assert "GO BACK TO (stages this one may return to, for return_to_stage — by stage_id): experiment (Experiment or investigation); method (Method)" in user
    assert "a different approach → the method stage" in user
    assert "not a reflex" in user
    # 30 Nov production pass, Alder Dock: a check whose routine approval was refused fixes the records.
    assert "the earliest record those findings are about" in user
    _, none = build_next_action_prompt(INPUTS, STATE, RESEARCH, "autonomous")
    assert "GO BACK TO" not in none


def test_straight_after_an_answer_the_planner_goes_back_rather_than_asks_how():
    """6 Nov, production pass: on Final review the answer was "keep every word at seven
    letters and leave the venue out", the note to change was on Output, and Go asked how."""
    from promptmaster.agent import AgentAnswerReturn, AgentStageRef
    stages = [AgentStageRef(id="output", label="Output and evaluation"), AgentStageRef(id="realign", label="Realignment")]
    go = STATE.model_copy(update={"return_targets": stages, "answer_return": AgentAnswerReturn(may_go=True, stages=stages)})
    _, user = build_next_action_prompt(INPUTS, go, RESEARCH, "autonomous")
    assert "THE USER HAS JUST ANSWERED" in user
    assert "changing work held on an earlier stage (Output and evaluation; Realignment), choose return_to_stage now" in user
    assert "do not ask how to carry it out" in user
    assert "do not send them to a button" in user
    assert "If it changes nothing held earlier, go on with the moves here." in user
    assert "Shall I go back to" not in user


def test_when_going_back_is_the_users_the_planner_asks_a_yes_a_yes_can_act_on():
    """`answeredReturn` acts on a plain yes when the question said "go back to <stage>"."""
    from promptmaster.agent import AgentAnswerReturn, AgentStageRef
    stages = [AgentStageRef(id="output", label="Output and evaluation")]
    ask = STATE.model_copy(update={"answer_return": AgentAnswerReturn(may_go=False, stages=stages)})
    _, user = build_next_action_prompt(INPUTS, ask, RESEARCH, "autonomous")
    assert "THE USER HAS JUST ANSWERED" in user
    assert 'Shall I go back to <that stage> and <what changes>?' in user
    assert "A yes takes the work back there at once" in user
    assert "choose return_to_stage now" not in user
    assert "GO BACK TO" not in user


def test_no_answer_waiting_says_nothing_about_one():
    _, user = build_next_action_prompt(INPUTS, STATE, RESEARCH, "autonomous")
    assert "THE USER HAS JUST ANSWERED" not in user


def test_assess_batch_is_on_the_menu_only_when_offered():
    _, offered = build_next_action_prompt(INPUTS, STATE, ["assess_batch"], "autonomous")
    assert "assess_batch: Assess the pasted batch" in offered
    _, not_offered = build_next_action_prompt(INPUTS, STATE, RESEARCH, "autonomous")
    assert "assess_batch" not in not_offered


async def test_the_planner_is_asked_again_when_it_answers_in_prose():
    """6 Nov, production: on Sonnet 5.5 a prose reply stopped the run with an error."""
    import pytest
    from promptmaster.agent import choose_next_action
    from promptmaster.llm_client import NotJSONError

    class Client:
        def __init__(self, replies):
            self.replies, self.prompts = list(replies), []

        async def generate_json(self, prompt, **_kw):
            self.prompts.append(prompt)
            reply = self.replies.pop(0)
            if reply is None:
                raise NotJSONError("prose", content="Words.")
            return reply, {}

    good = {"action_key": RESEARCH[0], "params": {}, "rationale": "r", "expected_outcome": "e"}
    client = Client([None, good])
    choice = await choose_next_action(client, None, INPUTS, STATE, RESEARCH, "autonomous")
    assert choice.action_key == RESEARCH[0]
    assert "Reply with the JSON object only" not in client.prompts[0]
    assert "Reply with the JSON object only" in client.prompts[1]

    with pytest.raises(NotJSONError):
        await choose_next_action(Client([None, None, None]), None, INPUTS, STATE, RESEARCH, "autonomous")


def test_return_to_stage_says_what_it_needs():
    from promptmaster.agent_actions import ACTIONS_BY_KEY
    when = ACTIONS_BY_KEY["return_to_stage"].when
    assert "Params: stage_id, reason" in when and "work (what is to be done there" in when
    assert "the user has just answered and carrying out their answer means changing what an earlier stage holds" in when
    assert ACTIONS_BY_KEY["return_to_stage"].important


def test_under_handle_the_planner_makes_routine_choices_itself():
    """Q1b (production, 9 Oct): Go asked the user for a pendulum's L, g and amplitudes."""
    _, handled = build_next_action_prompt(INPUTS, STATE.model_copy(update={"routine_decisions": "handle"}), RESEARCH, "autonomous")
    assert "ROUTINE DECISIONS ARE YOURS" in handled
    # L-320: a question about PromptMaster's own records is Go's; a question says what it changes.
    assert "how PromptMaster's own records read" in handled
    assert "what it changes for the people doing the work" in handled
    assert "parameter values, units, which cases and how many" in handled
    _, asked = build_next_action_prompt(INPUTS, STATE, RESEARCH, "autonomous")
    assert "ROUTINE DECISIONS ARE YOURS" not in asked


def test_the_code_is_sized_to_the_sandbox_time_limit():
    """9 Oct (production replay): a 61-trajectory sweep timed out twice and nothing was recorded."""
    from promptmaster.agent import _WRITE_CODE_INSTRUCTION
    assert "must finish within 30 seconds" in _WRITE_CODE_INSTRUCTION
    assert "`reduced: <what was reduced and why>`" in _WRITE_CODE_INSTRUCTION


def test_a_question_that_is_a_choice_carries_its_answers():
    """13 Oct (Sean, PINE): "which version should govern" was asked as free text."""
    from promptmaster.agent import parse_next_action

    raw = {
        "action_key": "request_user_decision",
        "decision_question": "Which version should govern?",
        "decision_choices": ["Use the 98-word version", "Keep the visible version", "use the 98-word version", 7],
    }
    choice = parse_next_action(raw, ["request_user_decision"])
    assert choice.decision_choices == ["Use the 98-word version", "Keep the visible version"]
    # One answer is not a choice; an open question has none.
    assert parse_next_action({**raw, "decision_choices": ["Only one"]}, ["request_user_decision"]).decision_choices == []
    assert parse_next_action({**raw, "decision_choices": None}, ["request_user_decision"]).decision_choices == []


def test_the_planner_is_told_to_offer_choices():
    from promptmaster.agent import _NEXT_ACTION_INSTRUCTION

    assert "decision_choices" in _NEXT_ACTION_INSTRUCTION
    assert "2 to 4 short answers" in _NEXT_ACTION_INSTRUCTION


def test_every_prompt_carries_the_regression_rules():
    """13 Oct (Sean's regression list): storage, owners, removed scope, pack vs project, later scope."""
    from promptmaster.self_model import PROMPTMASTER_SELF_MODEL as m

    assert "Never write that saving, storage or files are not supported" in m
    assert "Proposed owner: <name>" in m
    assert "Something the user removed from scope stays in the record as removed" in m
    assert "A finished status report, plan or pack does not finish the project" in m
    assert "say the earlier limit was lifted" in m


def test_the_objective_check_keeps_a_finished_pack_apart_from_open_project_work():
    from promptmaster.objective_assessment import _ASSESS_INSTRUCTION

    assert "even while the project it describes still has open work" in _ASSESS_INSTRUCTION


def test_a_shortened_stage_is_not_read_as_missing_work():
    from promptmaster.criterion_check import MAX_CHECK_CONTENT, build_check_prompt
    from promptmaster.schemas import PMInput

    _, user = build_check_prompt(PMInput(objective="x", audience="y", mode="architect"), "Output", "c", "w " * MAX_CHECK_CONTENT)
    assert "never report anything as missing, cut off or truncated because of this note" in user


def test_every_prompt_tells_read_documents_from_missing_ones():
    from promptmaster.self_model import PROMPTMASTER_SELF_MODEL as m

    assert "that document has been read. Never call it missing" in m
    assert "say it is not in the project, not that you read it" in m


def test_a_question_for_a_missing_value_states_the_limit_it_must_meet():
    """13 Oct (Sean, workshop): Go asked "Which should the planning pack say?"
    when 20 lunches did not fit $240, and left the $12-per-person arithmetic to him."""
    from promptmaster.agent import _NEXT_ACTION_INSTRUCTION
    assert "$12 per person or less ($240 approved / 20 attendees)" in _NEXT_ACTION_INSTRUCTION
    assert "Use only figures the record gives" in _NEXT_ACTION_INSTRUCTION


def test_the_latest_change_reaches_the_planner():
    """19 Oct, Research › Method: asked what an applied finding changed, Go said
    "I cannot see what the one applied finding changed". The client works the
    change out in code and the planner is told it, with the instruction to say it."""
    from promptmaster.agent import AgentLatestChange

    state = STATE.model_copy(update={
        "latest_change": AgentLatestChange(
            version=4, previous=3, how="agent_apply",
            summary="Applied from the stage check: 4 figures have no source",
            diff="− Effect size 13.5%\n+ Effect size (to be estimated from the pilot)",
        ),
    })
    _, user = build_next_action_prompt(INPUTS, state, RESEARCH, "guided")
    assert "LATEST CHANGE ON THIS STAGE (v4 against v3, agent apply: Applied from the stage check: 4 figures have no source)" in user
    assert "never say you cannot see it" in user
    assert "+ Effect size (to be estimated from the pilot)" in user
    _, without = build_next_action_prompt(INPUTS, STATE, RESEARCH, "guided")
    assert "LATEST CHANGE" not in without


def test_a_long_rationale_is_cut_to_what_a_web_search_accepts():
    """Sean, 23 Oct: a web search was refused because its purpose — the
    planner's rationale — ran past 600 characters."""
    choice = parse_next_action({"action_key": "derive", "rationale": "Because. " * 200}, RESEARCH)
    assert len(choice.rationale) <= 600


def test_add_stage_is_a_workflow_move_the_planner_can_name():
    # 25 Oct (Sean, quantum gravity): the next calculation becomes a stage, not a paragraph.
    from promptmaster.agent_actions import ACTIONS_BY_KEY
    action = ACTIONS_BY_KEY["add_stage"]
    assert action.family == "workflow" and action.important
    assert "Never write a proposed stage into a document" in action.when


# --- 25 Oct: a script cut off at the token limit is rewritten, not run three times

def test_syntax_error_names_an_unfinished_script_and_passes_a_whole_one():
    from promptmaster.agent import syntax_error

    assert syntax_error('print("done")\n') is None
    assert "line 2" in syntax_error('x = 1\nprint(f"elapsed: {x -\n')


async def test_write_code_rewrites_a_cut_off_script_once_saying_why(mock_client):
    from unittest.mock import AsyncMock

    from promptmaster.agent import WRITE_CODE_MAX_TOKENS, write_code

    mock_client.generate = AsyncMock(side_effect=[
        ('import math\nprint("sigma: %.3e" % math.pi)\nprint("', {"tokens_in": 100, "tokens_out": 4000}),
        ('import math\nprint("sigma: %.3e" % math.pi)\n', {"tokens_in": 120, "tokens_out": 30}),
    ])
    code, usage = await write_code(mock_client, None, INPUTS, STATE, "estimate mu", "computation")
    assert code.endswith('math.pi)')
    assert usage == {"tokens_in": 220, "tokens_out": 4030}
    first, second = mock_client.generate.await_args_list
    assert first.kwargs["max_tokens"] == WRITE_CODE_MAX_TOKENS >= 12_000
    assert "could not run" in second.kwargs["prompt"] and "unterminated string literal" in second.kwargs["prompt"]


async def test_write_code_runs_a_whole_script_with_one_call(mock_client):
    from unittest.mock import AsyncMock

    from promptmaster.agent import write_code

    mock_client.generate = AsyncMock(return_value=("```python\nprint(4)\n```", {}))
    code, _ = await write_code(mock_client, None, INPUTS, STATE, "2+2", "computation")
    assert code == "print(4)" and mock_client.generate.await_count == 1


def test_write_code_is_told_to_compute_in_python_and_never_block_on_a_missing_tool():
    # 26 Oct (production): a script looked for a C compiler and stopped the run as missing data.
    system, _ = build_write_code_prompt(INPUTS, STATE, "count walks to n = 27", "computation")
    assert "no cc, gcc, clang" in system
    assert "never for a missing tool, library or compiler" in system


def test_write_code_is_shown_what_earlier_runs_printed_and_may_not_call_it_missing():
    # 26 Oct (production): three runs printed the batch counts a fourth was to
    # sum, and the fourth said MISSING_DATA — it had never been shown them.
    from promptmaster.agent import EarlierRun

    runs = [EarlierRun(when="2026-10-26 19:56", stdout="csv_row_63: 21,6,63,022222,0.862,3,9,25\n")]
    system, user = build_write_code_prompt(INPUTS, STATE, "sum the batches into c_21", "computation", runs)
    assert "MISSING_DATA is never for a value an earlier run printed" in system
    assert "from_earlier_run:" in system
    assert "--- EARLIER RUN 1 (2026-10-26 19:56) PRINTED ---\ncsv_row_63: 21,6,63,022222,0.862,3,9,25" in user
    assert user.index("EARLIER RUN 1") < user.index("Write code for this computation")
    bare, plain = build_write_code_prompt(INPUTS, STATE, "sum the batches into c_21", "computation")
    assert "EARLIER RUNS" not in bare and "EARLIER RUN" not in plain


def test_write_code_endpoint_passes_the_earlier_runs_to_the_prompt(client_with):
    stub = AsyncMock()
    stub.model = "test/model"
    stub.generate = AsyncMock(return_value=("print(1)", {}))
    res = client_with(stub).post("/api/agent/write-code", json={
        "inputs": INPUTS.model_dump(), "state": STATE.model_dump(), "goal": "sum", "kind": "computation",
        "earlier_runs": [{"when": "19:56", "stdout": "u_21: 3746140"}],
    })
    assert res.status_code == 200, res.text
    assert "u_21: 3746140" in stub.generate.await_args.kwargs["prompt"]


async def test_a_reasoning_step_leaves_the_answer_room_after_the_reasoning(mock_client):
    # 26 Oct (production): a derivation by hand returned no text — the reasoning
    # overran its hint inside a 4,000-token call (finish_reason='length').
    from promptmaster.agent import REASON_MAX_TOKENS, perform_reason
    from promptmaster.llm_client import LONG_ANSWER_TOKENS, _token_budget

    mock_client.generate = AsyncMock(return_value=("worked", {}))
    await perform_reason(mock_client, None, INPUTS, STATE, "derive", {})
    assert mock_client.generate.await_args.kwargs["max_tokens"] == REASON_MAX_TOKENS >= LONG_ANSWER_TOKENS
    assert _token_budget("anthropic/claude-opus-5.5", REASON_MAX_TOKENS)["reasoning"] == {"effort": "low"}


def test_a_script_that_stops_on_its_time_budget_exits_cleanly_with_what_it_finished():
    # 26 Oct (production): budget stops exited 2, so their finished batches
    # counted as a failed run and were never shown to the script that summed them.
    system, _ = build_write_code_prompt(INPUTS, STATE, "enumerate batches 10-53", "computation")
    assert "stops early on its own time budget has a partial result, not a failure" in system
    assert "exit normally (code 0)" in system


def test_buttons_are_the_user_s_and_say_what_they_do():
    """4 Nov (Sean, Lakeside): "the user presses these; you cannot" read as "you
    cannot edit", and Go sent him to a button that rewrites the whole draft
    shorter to delete one block of notes it could remove itself."""
    from promptmaster.agent import AgentControl

    state = STATE.model_copy(update={"controls": [
        AgentControl(
            label="Refine: make it shorter", where='under "More" at the bottom of the stage',
            does="rewrites the whole draft shorter, as a new version; it may reword any part, and it does not remove one named passage",
        ),
    ]})
    _, user = build_next_action_prompt(INPUTS, state, RESEARCH, "guided")
    assert "the user presses these; you cannot" not in user
    assert "when one of them makes the change, make it yourself" in user
    assert "never say you cannot edit the work while revise_stage is listed" in user
    assert '- "Refine: make it shorter" — under "More" at the bottom of the stage; rewrites the whole draft shorter' in user
    assert "it does not remove one named passage" in user


def test_a_paused_revise_is_said_not_silently_withheld():
    _, quiet = build_next_action_prompt(INPUTS, STATE, RESEARCH, "guided")
    assert "REVISING IS PAUSED" not in quiet
    _, user = build_next_action_prompt(INPUTS, STATE.model_copy(update={"polish_paused": 2}), RESEARCH, "guided")
    assert "REVISING IS PAUSED ON THIS STAGE FOR THE REST OF THIS RUN: 2 checks, applied findings or revisions" in user
    assert "never tell the user you cannot edit the work" in user
    assert "ask whether you should try again" in user
    # 20 Nov (Sean, warehouse rerun): a note to him in the work is taken out, not asked about.
    assert "A note to the user that ended up in the work is not such a change" in user


def test_the_users_delegation_reaches_the_planner_in_their_words():
    """4 Nov (Sean): only the "Routine decisions" flag reached the planner."""
    _, quiet = build_next_action_prompt(INPUTS, STATE, RESEARCH, "guided")
    assert "THE USER'S DELEGATION" not in quiet
    said = "Handle routine drafting, arithmetic, checking and corrections without asking me to decide each one."
    _, user = build_next_action_prompt(INPUTS, STATE.model_copy(update={"delegation": [said]}), RESEARCH, "guided")
    assert "THE USER'S DELEGATION, IN THEIR OWN WORDS (from the brief):" in user
    assert f"- {said}" in user
    assert "including a correction the brief or the supplied facts already settle" in user
    assert "Ask only for what they reserve to the user." in user


def test_a_move_outside_the_list_is_marked_so_the_browser_can_say_what_is_waited_for():
    from promptmaster.agent import parse_next_action
    out = parse_next_action({"action_key": "advance_stage"}, ["revise_stage"])
    assert out.action_key == "request_user_decision"
    assert out.params == {"unplanned": "advance_stage"}



@pytest.mark.asyncio
async def test_the_planner_has_room_for_its_reply_on_a_large_project():
    """9 Nov, production: 900 tokens cut the reply off mid-object, and Go asked what to do next."""
    from promptmaster.agent import choose_next_action

    seen: dict[str, object] = {}

    class Client:
        async def generate_json(self, prompt, **kw):
            seen.update(kw)
            return {"action_key": RESEARCH[0], "params": {}, "rationale": "r", "expected_outcome": "e"}, {}

    await choose_next_action(Client(), None, INPUTS, STATE, RESEARCH, "autonomous")
    assert seen["max_tokens"] >= 2_000


def test_the_planner_is_told_what_already_waits_on_the_user_across_the_project():
    # 12 Nov (a client): "If one answer clears three blockers, Go should ask once, apply the
    # answer everywhere it matters, and keep going." Each item used to be its own stop.
    from promptmaster.agent import AgentState, build_next_action_prompt
    from promptmaster.schemas import PMInput
    state = AgentState(
        stage_id="brief", stage_label="Leadership brief",
        waiting_on_user=['Options A/B: approval "I choose the recovery option"', "Coverage check: The no-absence assumption is untested."],
    )
    _system, user = build_next_action_prompt(PMInput(objective="Plan the training.", mode="analyst"), state, ["draft_stage", "request_user_decision"], "autonomous")
    assert "ALREADY WAITING ON THE USER, ACROSS THE WHOLE PROJECT" in user
    assert '- Options A/B: approval "I choose the recovery option"' in user
    assert "Do not ask any of them again in other words" in user
    assert "ask the ONE question whose answer unblocks the most" in user
    bare = AgentState(stage_id="brief", stage_label="Leadership brief")
    assert "ALREADY WAITING ON THE USER" not in build_next_action_prompt(PMInput(objective="x", mode="analyst"), bare, ["draft_stage"], "autonomous")[1]


def test_under_handle_go_never_asks_to_change_what_the_user_supplied():
    # 19 Nov (a client): no vendor met his eight-week deadline, and Go asked whether to
    # allow nine or ten weeks instead of finishing with "none currently qualifies".
    from promptmaster.objective_assessment import _ASSESS_INSTRUCTION
    from promptmaster.project_context import SUPPLIED_RULE, SUPPLIED_STANDS
    _, handled = build_next_action_prompt(INPUTS, STATE.model_copy(update={"routine_decisions": "handle"}), RESEARCH, "autonomous")
    assert "a conflict between two accepted requirements" in handled
    assert "Ask only about the objective, an accepted requirement" not in handled
    assert SUPPLIED_STANDS in handled and SUPPLIED_STANDS in SUPPLIED_RULE
    assert "none is currently confirmed to qualify" in SUPPLIED_STANDS
    assert "Where no option meets the user's supplied requirements" in _ASSESS_INSTRUCTION
