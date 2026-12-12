"""A workflow designed for work the built-in ones do not fit (3 Oct call)."""

from __future__ import annotations

from unittest.mock import AsyncMock

import pytest
from fastapi.testclient import TestClient

from deps import get_client
from main import app
from promptmaster.workflow_designer import build_workflow_prompt, parse_workflow


def _stage(label, kind="write", **kw):
    return {"label": label, "short_label": label[:10], "kind": kind, "purpose": "p", "instruction": "i", **kw}


def test_the_prompt_offers_only_existing_page_kinds_and_names_the_work():
    system, user = build_workflow_prompt("a magazine feature", "Profile a chef")
    assert "THE KIND OF WORK: a magazine feature" in user
    assert '"write"' in user and '"list"' in user and '"check"' in user
    assert '"chapters"' in user  # 31 Oct: book-length work is planned and written a chapter at a time
    assert "HOW PROMPTMASTER WORKS" in system


def test_unknown_kinds_are_dropped_a_check_cannot_open_and_a_closing_check_gets_finalise():
    wf = parse_workflow({"name": "X", "stages": [
        _stage("Audit", "check"), _stage("Brief"), _stage("Bogus", "video"), _stage("Draft"),
        _stage("Review", "check"), _stage("Final", required=False), _stage("Late check", "check"),
    ]})
    # 9 Oct (Sean's email 14): a final verification was silently dropped; it
    # is kept, followed by the stage that produces the finished work.
    assert [s.label for s in wf.stages] == ["Brief", "Draft", "Review", "Final", "Late check", "Finalise"]
    assert wf.stages[-1].required is True and wf.stages[-1].kind == "write"


def test_too_few_stages_is_refused():
    with pytest.raises(ValueError):
        parse_workflow({"stages": [_stage("One"), _stage("Two")]})


def test_endpoint_returns_the_design_and_refuses_an_unusable_one():
    stub = AsyncMock()
    stub.generate_json = AsyncMock(return_value=({"name": "Feature", "stages": [_stage("A"), _stage("B"), _stage("C")]}, {}))
    app.dependency_overrides[get_client] = lambda: stub
    try:
        client = TestClient(app)
        r = client.post("/api/generate-workflow", json={"description": "a magazine feature"})
        assert r.status_code == 200, r.text
        assert [s["label"] for s in r.json()["workflow"]["stages"]] == ["A", "B", "C"]
        assert "a magazine feature" in stub.generate_json.call_args.kwargs["prompt"]

        stub.generate_json = AsyncMock(return_value=({"stages": []}, {}))
        assert client.post("/api/generate-workflow", json={"description": "a magazine feature"}).status_code == 422
    finally:
        app.dependency_overrides.pop(get_client, None)


def test_each_approval_says_whether_it_is_routine_and_new_commitments_are_kept_apart():
    """Sean, 5 Oct: "I approve these extracted claims and commitments" stopped
    Autonomous. Checking what the source says is routine; accepting a new
    commitment is the user's."""
    _, user = build_workflow_prompt("contract review", "Summarise the supplier terms")
    assert "approval_kind" in user and "routine" in user
    assert "new commitments" in user

    wf = parse_workflow({"name": "X", "stages": [
        _stage("Brief"),
        _stage("Extract terms", "list", approval="I confirm the extracted terms match the contract",
               approval_kind="routine", decision="I accept the new commitments it proposes"),
        _stage("Recommend", approval="I approve this recommendation", approval_kind="whatever"),
        _stage("Final"),
    ]})
    extract, recommend = wf.stages[1], wf.stages[2]
    assert extract.approval_kind == "routine"
    assert extract.decision == "I accept the new commitments it proposes"
    # Anything but an explicit "routine" stays the user's.
    assert recommend.approval_kind == "decision"


def test_with_web_access_on_stages_are_told_to_search_and_cite_not_to_leave_facts_unverified():
    """24 Oct, prod pass: a designed stage said "mark each price as 'to verify on
    vendor site'" with Web access on, and its draft searched nothing."""
    _, on = build_workflow_prompt("a vendor comparison", "Compare Claude Pro and Copilot within $60", web_access="on")
    assert "WEB ACCESS: on" in on and "Never tell a stage to leave such facts unverified" in on
    _, off = build_workflow_prompt("a vendor comparison", "Compare", web_access="off")
    assert "WEB ACCESS: off" in off and "mark anything else as unverified" in off
    _, unsaid = build_workflow_prompt("a vendor comparison", "Compare")
    assert "WEB ACCESS" not in unsaid


def test_the_route_passes_web_access_to_the_designer():
    from unittest.mock import AsyncMock
    from fastapi.testclient import TestClient
    from deps import get_client
    from main import app

    stub = AsyncMock()
    stub.generate_json = AsyncMock(return_value=({"name": "X", "description": "", "deliverable": "memo", "stages": [
        {"label": "Brief", "kind": "write", "purpose": "p", "instruction": "i", "required": True, "approval": ""},
        {"label": "Compare", "kind": "write", "purpose": "p", "instruction": "i", "required": True, "approval": ""},
        {"label": "Memo", "kind": "write", "purpose": "p", "instruction": "i", "required": True, "approval": ""},
    ]}, {}))
    app.dependency_overrides[get_client] = lambda: stub
    try:
        r = TestClient(app).post("/api/generate-workflow", json={"description": "a vendor comparison", "web_access": "on"})
    finally:
        app.dependency_overrides.pop(get_client, None)
    assert r.status_code == 200, r.text
    assert "WEB ACCESS: on" in stub.generate_json.call_args.kwargs["prompt"]


def test_an_assess_stage_carries_its_scale_and_never_opens_the_work():
    """25 Oct (client): screening pasted profiles in batches, on a scale."""
    _system, user = build_workflow_prompt("screening executive candidates from pasted profiles", "Screen VP Finance candidates")
    assert '"assess"' in user and "scale_levels" in user and "protected characteristic" in user
    wf = parse_workflow({"name": "Screen", "stages": [
        _stage("Screen first", "assess"), _stage("Criteria"),
        _stage("Screen", "assess", scale="score5", item_noun="profiles"),
        _stage("Own words", "assess", scale_levels=["Strong yes", "Yes", "yes", "No"]),
        _stage("Odd", "assess", scale="emoji"), _stage("Shortlist"),
    ]})
    assert [s.label for s in wf.stages] == ["Criteria", "Screen", "Own words", "Odd", "Shortlist"]
    screen, own, odd = wf.stages[1:4]
    assert (screen.scale, screen.item_noun) == ("score5", "profiles")
    assert (own.scale, own.scale_levels) == ("", ["Strong yes", "Yes", "No"])
    assert odd.scale == "traffic"
    # Other kinds carry no scale.
    assert wf.stages[0].scale == "" and wf.stages[0].scale_levels == []


def test_book_length_work_gets_a_chapters_stage_once_and_never_first():
    """31 Oct (Sean): a designed book held its whole manuscript in one write
    page, and a repair could never fit in one call. A chapters stage is
    written a chapter at a time; only one, and never first."""
    _system, user = build_workflow_prompt("a nonfiction book", "Write a 70,000-word book")
    assert "never one \"write\" stage for the whole of such a work" in user
    wf = parse_workflow({"name": "Book", "stages": [
        _stage("Book brief", "chapters"), _stage("Evidence base", "list"), _stage("Book manuscript", "chapters"),
        _stage("Second manuscript", "chapters"), _stage("Assemble"),
    ]})
    assert [s.kind for s in wf.stages] == ["write", "list", "chapters", "write", "write"]


def test_a_stage_instruction_names_sections_only_when_the_user_gave_them():
    """4 Nov (production pass, Sean's support-software prompt): the draft stage's
    instruction said "Use these sections: Purpose; Supplied facts; …", which the
    user never named, and a check enforces what an instruction names."""
    system, user = build_workflow_prompt("a decision memo", "Choose a support plan")
    assert "Name sections, headings or their order only when the user gave them" in system + user
    assert "leave its structure to the writer" in system + user


def test_only_real_decisions_are_the_users_and_the_last_sign_off_always_is():
    """8 Nov (a client): Handle paused for routine approvals; five of six sign-offs on his
    book had come back "decision"."""
    _, user = build_workflow_prompt("a research book", "Write the book")
    assert 'approval_kind: \"decision\" ONLY' in user
    assert "Most sign-offs before the last stage are routine" in user
    assert "one the user asked to give" in user

    wf = parse_workflow({"name": "X", "stages": [
        _stage("Brief"),
        _stage("Structure", approval="I approve this structure", approval_kind="routine"),
        _stage("Final", approval="I approve the finished memo", approval_kind="routine"),
    ]})
    assert wf.stages[1].approval_kind == "routine"
    assert wf.stages[-1].approval_kind == "decision"



def test_a_choice_is_worded_as_the_decision_and_never_tells_the_user_to_state_it():
    # 12 Nov, production: "I choose Option A or Option B (stating which one)." was
    # one tick box. The page offers the options the stage sets out.
    from promptmaster.workflow_designer import build_workflow_prompt
    prompt = "\n".join(build_workflow_prompt("Decide between two recovery options.", "", ""))
    assert "word it as the decision itself" in prompt
    assert "set the options out side by side" in prompt
    assert "Never add an instruction to the user inside an approval" in prompt


def test_a_choice_the_brief_hands_over_is_routine_and_no_stop_is_written_for_it():
    # 19 Nov (a client): his brief kept back only warranty checks and purchase authorization,
    # and "I choose the vendor to recommend" still stopped the run as his alone.
    from promptmaster.workflow_designer import build_workflow_prompt
    system = "\n".join(build_workflow_prompt("a vendor recommendation", "Recommend a vendor"))
    assert "a choice or recommendation the user's words hand over" in system
    assert "one the brief does not keep back when it says what it keeps" in system
    assert "only external confirmation could settle it" in system


def test_a_purchase_authorisation_is_never_a_sign_off_the_last_one_approves_the_work():
    # 20 Nov, an inventory-selection pass: the last stage's sign-off was "I give Finance review
    # sign-off and authorize the purchase of the recommended system.", asked of a package that
    # recommended no system.
    system = "\n".join(build_workflow_prompt("a vendor recommendation", "Recommend a vendor"))
    assert "Authorising a purchase, a spend or a payment, and a sign-off another team gives" in system
    assert "never presumes an outcome the work may not reach" in system
    assert "authorising a spend, a send or a purchase, and the last stage's sign-off" not in system

    wf = parse_workflow({"name": "X", "stages": [
        _stage("Requirements summary", approval="I confirm these requirements match what I supplied.", approval_kind="routine"),
        _stage("Vendor comparison", approval="I authorise buying from the cheapest qualifying vendor."),
        _stage("Recommendation package", approval="I give Finance review sign-off and authorize the purchase of the recommended system."),
    ]})
    assert wf.stages[0].approval == "I confirm these requirements match what I supplied."
    assert wf.stages[1].approval == "I approve the vendor comparison."
    assert wf.stages[-1].approval == "I approve the recommendation package as final."
    assert wf.stages[-1].approval_kind == "decision"
    # A label that starts with a name keeps its capital.
    wf = parse_workflow({"name": "X", "stages": [_stage("Brief"), _stage("Draft"), _stage("PINE pack", approval="I authorize the purchase.")]})
    assert wf.stages[-1].approval == "I approve the PINE pack as final."


def test_each_stage_says_how_promptmaster_thinks_on_it():
    """26 Nov (Sean): "an option to choose what way to think or have PromptMaster whatever
    it thinks best". The design names a mode per stage, from the user-facing ones only."""
    _system, user = build_workflow_prompt("a board paper", "Recommend a supplier")
    assert '"analyst"' in user and '"critic"' in user and '"clarity"' in user
    assert '"custom"' not in user
    assert '"mode": ""' in user and '"mode_reason": ""' in user
    wf = parse_workflow({"name": "X", "stages": [
        _stage("Brief", mode="Architect", mode_reason="It sets out the structure of the work"),
        _stage("Options", mode="analyst", mode_reason="x" * 200),
        _stage("Check", "check", mode="custom"),
        _stage("Paper", mode="poet"),
    ]})
    by = {s.label: s for s in wf.stages}
    assert by["Brief"].mode == "architect" and by["Brief"].mode_reason == "It sets out the structure of the work"
    assert by["Options"].mode == "analyst" and len(by["Options"].mode_reason) == 80
    assert by["Check"].mode == "" and by["Paper"].mode == ""


def test_the_finalise_stage_writes_for_the_reader():
    wf = parse_workflow({"stages": [_stage("Brief"), _stage("Draft"), _stage("Review", "check")]})
    assert wf.stages[-1].label == "Finalise"
    assert wf.stages[-1].mode == "clarity" and wf.stages[-1].mode_reason


# ── The stages the user set (L-400, 3 Dec: the client's Cedar Span, Birch Room, Willow Room) ──────────


def test_stated_stages_are_kept_word_for_word_even_one_or_two():
    wf = parse_workflow(
        {"name": "X", "stages": [_stage("Clearance record", "check"), _stage("Handoff note")]},
        ["Clearance facts", "Final handoff"],
        ["Final handoff requires explicit human approval of the exact saved version."],
    )
    assert [s.label for s in wf.stages] == ["Clearance facts", "Final handoff"]
    # A first stage never checks, and no Finalise is added after the user's stages.
    assert wf.stages[0].kind == "write"
    assert wf.stages[-1].approval == "I approve the final handoff as final."
    assert wf.stages[-1].approval_kind == "decision"
    one = parse_workflow({"stages": [_stage("Handoff")]}, ["Final handoff"], ["Require my explicit human approval"])
    assert [s.label for s in one.stages] == ["Final handoff"] and one.stages[0].approval


def test_a_design_that_changes_the_number_of_stated_stages_is_refused():
    with pytest.raises(ValueError):
        parse_workflow({"stages": [_stage("A"), _stage("B"), _stage("C")]}, ["Objective", "Schedule"])


def test_the_prompt_names_the_stated_stages_and_approvals_and_no_range():
    _system, user = build_workflow_prompt(
        "a schedule", "Build a schedule", depth="standard",
        stages=["Objective", "Step dates", "Check dates", "Schedule"], approvals=["Approval of the Schedule"],
    )
    assert "use exactly these 4 stages, in this order" in user
    assert "1. Objective\n2. Step dates\n3. Check dates\n4. Schedule" in user
    assert "APPROVALS THE USER REQUIRES: Approval of the Schedule" in user
    assert "Design 3 to 5 stages" not in user


def test_the_endpoint_reads_stated_stages_from_the_description():
    client = AsyncMock()
    client.generate_json = AsyncMock(return_value=({"name": "X", "stages": [_stage("a"), _stage("b"), _stage("c"), _stage("d")]}, None))
    app.dependency_overrides[get_client] = lambda: client
    try:
        res = TestClient(app).post("/api/generate-workflow", json={
            "description": "Use four stages in order: Objective, Step dates, Check dates, Schedule. The crate arrives Monday.",
            "objective": "Cedar Span schedule",
        })
    finally:
        app.dependency_overrides.clear()
    assert res.status_code == 200, res.text
    assert [s["label"] for s in res.json()["workflow"]["stages"]] == ["Objective", "Step dates", "Check dates", "Schedule"]
    prompt = client.generate_json.call_args.kwargs["prompt"]
    assert "use exactly these 4 stages" in prompt


def test_a_stated_label_is_cut_at_a_word_for_the_rail():
    """12 Dec production pass: "Reviewer changes to accept" became "Reviewer changes to acce" in Go's message."""
    from promptmaster.workflow_designer import short_of

    assert short_of("Reviewer changes to accept") == "Reviewer changes to…"
    assert short_of("Original reminder") == "Original reminder"
    assert len(short_of("An extremely long stage label for the rail")) <= 24
