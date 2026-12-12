"""How much process a request needs (11 Nov): rules first, one small call, never an error."""
from __future__ import annotations

from unittest.mock import AsyncMock

import pytest
from fastapi.testclient import TestClient

from deps import get_client
from main import app
from promptmaster.request_size import SEVERAL_REASON, SIZE_MODEL, SizeRequest, at_least_standard, build_size_prompt, parse_size, separately_approved, several_deliverables, size_by_rule, stated_words
from promptmaster.workflow_designer import build_workflow_prompt


@pytest.fixture
def client_for_app():
    mock = AsyncMock()
    app.dependency_overrides[get_client] = lambda: mock
    yield TestClient(app), mock
    app.dependency_overrides.clear()


def test_a_stated_length_is_read_from_the_request():
    assert stated_words("a 500-word note") == 500
    assert stated_words("about 60,000 words") == 60_000
    assert stated_words("an 80k word novel") == 80_000
    assert stated_words("a two-page memo, no more than 2 pages") == 800
    assert stated_words("revenue of $18 million") is None


def test_what_the_words_settle_is_a_rule_and_costs_no_call():
    assert size_by_rule("Write a 60,000-word book about lions").depth == "full"
    assert size_by_rule("A report in twelve chapters on the grid").depth == "full"
    # The reason reads as a sentence however the request spelt it ("12-chapter" on production, 11 Nov).
    assert size_by_rule("A complete 12-chapter operations handbook").reason == "The request asks for 12 chapters, which is long work."
    short = size_by_rule("A 300 word email to the team about Friday")
    assert short.depth == "concise" and short.by == "rule"
    # A length in between, or none, is not settled by a rule.
    assert size_by_rule("A 2,500 word proposal") is None
    assert size_by_rule("Prepare a preliminary acquisition screen of the target") is None


def test_the_prompt_judges_the_work_not_the_length_of_the_brief():
    system, user = build_size_prompt(SizeRequest(description="Screen the target. " * 900, attached_chars=12_000))
    assert "Judge the work, not how long the request is" in system
    assert "If you are unsure between two, choose the smaller" in system
    assert "DOCUMENTS ATTACHED: about 12,000 characters" in user
    assert len(user) < 6_400


def test_an_unusable_answer_is_the_usual_process():
    assert parse_size({"depth": "enormous"}).depth == "standard"
    assert parse_size(None).by == "default"
    out = parse_size({"depth": "concise", "reason": "One memo  from supplied figures."})
    assert out.depth == "concise" and out.by == "model" and out.reason == "One memo from supplied figures."


def test_the_endpoint_uses_a_small_model_and_a_rule_skips_it(client_for_app):
    client, mock = client_for_app
    mock.generate_json = AsyncMock(return_value=({"depth": "standard", "reason": "It needs analysis first."}, {}))
    res = client.post("/api/size-request", json={"description": "A market entry report for Brazil"})
    assert res.status_code == 200 and res.json()["depth"] == "standard"
    assert mock.generate_json.call_args.kwargs["model"] == SIZE_MODEL
    mock.generate_json.reset_mock()
    res = client.post("/api/size-request", json={"description": "A 200 word thank-you note"})
    assert res.json() == {"depth": "concise", "reason": "The request asks for about 200 words, which is one sitting.", "by": "rule", "outreach": False}
    mock.generate_json.assert_not_called()


def test_a_failed_call_never_stops_a_start(client_for_app):
    client, mock = client_for_app
    mock.generate_json = AsyncMock(side_effect=RuntimeError("down"))
    res = client.post("/api/size-request", json={"description": "A market entry report for Brazil"})
    assert res.status_code == 200 and res.json()["depth"] == "standard" and res.json()["by"] == "default"


def test_the_designer_scales_its_stages_to_the_depth():
    assert "Design 3 to 8 stages" in build_workflow_prompt("a memo", "Decide")[1]
    standard = build_workflow_prompt("a memo", "Decide", depth="standard")[1]
    assert "Design 3 to 5 stages" in standard and "fewest stages that do the work" in standard
    full = build_workflow_prompt("a book", "Write it", depth="full")[1]
    assert "Design 5 to 8 stages" in full


# 19 Nov, a client: "I explicitly requested the full project workflow" and got the
# one-stage view. Each request named one short piece ("a staff announcement under
# 150 words"), and the largest stated length decided the whole request.
LAUNCH = (
    "Build a full project for a fictional depot launch. Prepare a coordinated launch plan.\n\n"
    "Facts\n\nThe depot has 30 staff across two shifts.\n\n"
    "Deliverables\n\n"
    "1. An executive recommendation describing readiness and costs.\n"
    "2. A training schedule covering every shift.\n"
    "3. A budget table.\n"
    "4. A supervisor checklist.\n"
    "5. A staff announcement under 150 words."
)


def test_a_full_process_request_is_never_concise_by_one_short_piece():
    assert size_by_rule(LAUNCH) is None
    assert size_by_rule("Use the full PromptMaster project workflow. Prepare two short notices. Keep each document under 100 words.") is None
    assert size_by_rule("Build a full project for a scanner rollout: a schedule, a budget, and a staff announcement under 120 words.") is None
    # A request that is one short piece is still one sitting.
    assert size_by_rule("Write a 120-word reminder to staff to pick up their badges").depth == "concise"


def test_several_deliverables_are_read_not_ruled():
    assert several_deliverables(LAUNCH)
    assert several_deliverables("Objective\n\nDeliverables: a recommendation; a 100-word notice")
    assert several_deliverables("Prepare three short internal documents for the team")
    assert not several_deliverables("A 300 word email to the team about Friday")
    assert not several_deliverables("1. Open with thanks\n2. Mention Friday")  # an outline of one piece, not deliverables
    assert size_by_rule("Deliverables: a recommendation; a 100-word notice") is None


def test_a_reading_that_says_concise_is_raised_for_a_full_process_request(client_for_app):
    out = at_least_standard(parse_size({"depth": "concise", "reason": "Short."}), LAUNCH)
    assert out.depth == "standard" and out.reason == "The request asks for the full project workflow."
    assert at_least_standard(parse_size({"depth": "concise", "reason": "Short."}), "A thank-you note").depth == "concise"
    client, mock = client_for_app
    mock.generate_json = AsyncMock(return_value=({"depth": "concise", "reason": "One sitting."}, {}))
    res = client.post("/api/size-request", json={"description": LAUNCH})
    assert res.json()["depth"] == "standard"
    mock.generate_json.assert_called_once()


@pytest.mark.parametrize("request_text, outreach", [
    ("I have a list of 10 companies from Clay; find the right person, write a personal note to each and send", True),
    ("Here is a CSV of contacts. Draft a personalised email to each and send them after I approve", True),
    ("Email these 25 prospects about the beta", True),
    ("Write an email to my landlord about the leak", False),
    ("A memo on Q3 leads conversion", False),
    ("Write a 300-word email to all the customers about the outage", False),
    # 27 Nov pass: Sean's own request, and a test request, were read as one email.
    ("Find the right person at each of these companies to show the PromptMaster beta to. Check whether I've already contacted them.", True),
    ("Fill in the missing information you can verify, personalize each email with one real detail about their work", True),
    ("Email these six test contacts in the attached sheet to show them the PromptMaster beta", True),
    ("Summarise the emails these contacts sent me last week", False),
    ("Write one email to each of my two landlords about the leak", False),
    # 28 Nov (Sean; L-336): wording nobody may send, and "outreach" as the name of a record.
    ("Fictional Larkspur recruiting project (internal simulation): create a baseline of four identifiable saved records — Candidate Brief, Screening Guide, Outreach and Interview Scorecard — with version history and a clear status for each record (current, stale or pending).", False),
    ("Fictional Helix Alder outreach simulation. Create and save an internal project record with release register, exact packet text, stock ledger and training checklist. No actual sending, buying or other external action.", False),
    ("Foxglove Components is fictional. Create a retained-search kickoff packet for a VP of Operations. Include three clearly headed parts: Role brief, Internal screening guide, and Candidate outreach. Treat outreach as draft until I approve a specific version. Do not send or contact anyone.", False),
    ("Here is a list of 40 candidates. Write a personal note to each and send them after I approve. This is an internal exercise; nobody is authorized to contact candidates.", False),
    ("Run an outreach campaign to these 30 prospects about the beta", True),
])
def test_emails_to_a_list_are_never_the_one_stage_workflow(request_text, outreach):
    """26 Nov (Sean): each email is short, but the work is the list, the research, the approval and the send."""
    from promptmaster.request_size import SizeResponse, is_outreach
    assert is_outreach(request_text) is outreach
    read = at_least_standard(SizeResponse(depth="concise", reason="An email.", by="model"), request_text)
    # Several records made (Larkspur's four) are standard as several deliverables, not as outreach (L-344).
    assert (read.depth == "standard") is (outreach or several_deliverables(request_text))
    if outreach:
        # Settled by the words, with no reading, whatever length each email is.
        ruled = size_by_rule(request_text + " About 120 words each.")
        assert ruled is not None and ruled.depth == "standard" and ruled.by == "rule"


def test_the_size_says_when_a_request_is_emails_to_a_list():
    stub = AsyncMock()
    stub.generate_json = AsyncMock(return_value=({"depth": "concise", "reason": "An email."}, {}))
    app.dependency_overrides[get_client] = lambda: stub
    try:
        c = TestClient(app)
        r = c.post("/api/size-request", json={"description": "I have a list of 10 companies from Clay; write a personal note to each and send"})
        assert r.json()["outreach"] is True and r.json()["depth"] == "standard"
        r = c.post("/api/size-request", json={"description": "Write an email to my landlord about the leak"})
        assert r.json()["outreach"] is False
    finally:
        app.dependency_overrides.pop(get_client, None)


def test_rule_only_sizing_reads_nothing():
    """"Get a first draft" asks for the words' verdict alone (27 Nov): outreach is known at once, and
    anything else comes back unsized rather than waiting on a model."""
    stub = AsyncMock()
    stub.generate_json = AsyncMock(return_value=({"depth": "concise", "reason": "An email."}, {}))
    app.dependency_overrides[get_client] = lambda: stub
    try:
        c = TestClient(app)
        r = c.post("/api/size-request", json={"description": "Email these 25 prospects about the beta", "rule_only": True})
        assert r.json()["outreach"] is True and r.json()["by"] == "rule"
        r = c.post("/api/size-request", json={"description": "A note to the team about Friday", "rule_only": True})
        assert r.json()["outreach"] is False and r.json()["by"] == "default"
        stub.generate_json.assert_not_called()
    finally:
        app.dependency_overrides.pop(get_client, None)


def test_wording_nobody_may_send_is_never_the_sending_workflow():
    """28 Nov (Sean, Larkspur; L-336): setup chose Email outreach for an internal exercise, and Go
    stopped at Contacts asking for a list the project didn't need. A reading that picks it anyway is
    overruled by the request's own words."""
    from promptmaster.request_size import sends_nothing
    assert sends_nothing("The brief says this is an internal exercise and nobody is authorized to contact candidates.")
    assert sends_nothing("Do not send or contact anyone.")
    assert sends_nothing("Approval belongs to the exact record version. No authorization to send or contact anyone.")
    assert not sends_nothing("Draft a personalised email to each and send them after I approve")
    stub = AsyncMock()
    stub.generate_json = AsyncMock(return_value=({"mode": "architect", "audience": "Recruiters", "workflow": "email_outreach", "workflow_reason": "Outreach."}, {}))
    app.dependency_overrides[get_client] = lambda: stub
    try:
        c = TestClient(app)
        r = c.post("/api/generate-setup", json={"objective": "Fictional Larkspur recruiting project (internal simulation): four records — Candidate Brief, Screening Guide, Outreach and Interview Scorecard. Nobody is authorized to contact candidates."})
        assert r.json()["suggestion"]["workflow"] == "single_output"
        r = c.post("/api/generate-setup", json={"objective": "I have a list of 10 companies from Clay; write a personal note to each and send"})
        assert r.json()["suggestion"]["workflow"] == "email_outreach"
    finally:
        app.dependency_overrides.pop(get_client, None)


# 28 Nov, Sean's Juniper (L-344): "Recommend a setup" chose the one-stage workflow for two records
# each versioned and approved on its own, so a pickup change could not leave the artwork approved.
JUNIPER = (
    "Fictional Juniper Plant handoff test. Create and save two independently viewable versioned records: "
    "Shipping Schedule and Label Artwork. Shipping Schedule v1 says pickup Friday 9 a.m. at Dock 2. Label "
    "Artwork v1 says \u201cJUNIPER \u2014 STORE DRY\u201d; it contains no shipping information and is independent "
    "of shipping. The operations lead approves both exact baseline versions for internal planning. Any "
    "change to a fact on which a record depends requires a fresh approval of that record. Preserve older "
    "drafts and approval scope. No sending or external action. Save baseline only."
)
NORTHLINE = (
    "Fictional Northline PE handoff test. Save four independently openable, versioned records: Valuation, "
    "Investment Memo, Committee Recommendation, and Legal Checklist."
)
LARKSPUR = (
    "Fictional Larkspur recruiting project (internal simulation): create a baseline of four identifiable "
    "saved records \u2014 Candidate Brief, Screening Guide, Outreach and Interview Scorecard \u2014 with version history"
)


@pytest.mark.parametrize("brief", [JUNIPER, NORTHLINE, LARKSPUR])
def test_records_kept_and_approved_one_by_one_are_several_deliverables(brief):
    assert several_deliverables(brief)
    raised = at_least_standard(parse_size({"depth": "concise", "reason": "Short."}), brief)
    assert raised.depth == "standard" and raised.reason == SEVERAL_REASON and raised.by == "rule"


def test_separately_approved_reads_the_brief_s_own_words():
    assert separately_approved(JUNIPER) and separately_approved(NORTHLINE)
    assert separately_approved("Two memos, each with its own approval")
    assert separately_approved("Keep the budget and the schedule as separately approved documents")
    assert not separately_approved("Write a 300-word note for the team")


@pytest.mark.parametrize("brief", [
    "Compare the two plans in the attached memo and recommend one in 200 words",
    "Summarise the two files I attached",
    "Write one email to each of my two landlords about the leak",
    "A 300 word email to the team about Friday",
])
def test_one_piece_that_mentions_two_things_stays_concise(brief):
    assert not several_deliverables(brief)
    assert at_least_standard(parse_size({"depth": "concise", "reason": "Short."}), brief).depth == "concise"


def test_the_size_prompt_names_records_kept_on_their_own():
    system, _ = build_size_prompt(SizeRequest(description=JUNIPER))
    assert "two or more records each kept, versioned or approved on its own" in system


def test_the_designer_gives_each_separately_approved_record_its_own_stage():
    _, user = build_workflow_prompt("handoff records", JUNIPER, depth="standard")
    assert "each one is its own write stage named after it, with its own approval" in user
    assert "never two such records in one stage" in user
    assert "one deliverable of ordinary size" not in user


def test_a_designed_stage_carries_no_version_number_in_its_name_or_sign_off():
    """28 Nov, Juniper rebuild: "Shipping Schedule v1" and "I approve Shipping Schedule v1 exactly as
    written" would ask the re-approval of v2 in v1's name (L-344)."""
    from promptmaster.workflow_designer import parse_workflow

    stage = lambda label, approval: {"label": label, "short_label": label, "kind": "write", "instruction": "x", "approval": approval}
    out = parse_workflow({"name": "J", "description": "d", "stages": [
        stage("Objective", ""),
        stage("Shipping Schedule v1", "As operations lead, I approve Shipping Schedule v1 exactly as written for internal planning"),
        stage("Label Artwork version 1", "I approve Label Artwork v1."),
    ]})
    labels = [s.label for s in out.stages]
    assert "Shipping Schedule" in labels and "Label Artwork" in labels
    approvals = [s.approval for s in out.stages]
    assert "As operations lead, I approve Shipping Schedule exactly as written for internal planning" in approvals
    assert "I approve Label Artwork." in approvals


def test_a_request_that_requires_an_approval_is_never_the_one_stage_workflow():
    """L-366, 29 Nov, Sean's Copper Fern: an exact-version approval at the final checkpoint."""
    from promptmaster.request_size import SizeResponse, at_least_standard, requires_approval

    brief = ("Copper Fern — draft a short internal investment committee memo. Require my explicit approval "
             "of the exact memo version at the final checkpoint.")
    assert requires_approval(brief)
    assert at_least_standard(SizeResponse(depth="concise", reason="short memo", by="model"), brief).depth == "standard"
    assert not requires_approval("Show the approved budget in a short memo.")
    assert at_least_standard(SizeResponse(depth="concise", reason="short memo", by="model"), "Draft a short memo.").depth == "concise"


# ── L-400 (3 Dec, the client's Cedar Span and Birch Room) ─────────────────────────────────────────────

from promptmaster.request_size import SizeResponse, requires_approval, stated_stages  # noqa: E402


@pytest.mark.parametrize(("text", "stages"), [
    ("Use four stages in order: Objective, Step dates, Check dates, Schedule. The crate arrives Monday.", ["Objective", "Step dates", "Check dates", "Schedule"]),
    ("Exactly two sentences. Use exactly one clickable stage called Final handoff. Hard requirement: x", ["Final handoff"]),
    ("Use exactly two separate clickable stages in this order: Clearance facts, then Final handoff. Clearance", ["Clearance facts", "Final handoff"]),
    ("Use exactly four separately saved project stages in this order, with these exact titles: Room facts, Setup plan, Readiness check, Final handoff. Insert", ["Room facts", "Setup plan", "Readiness check", "Final handoff"]),
    ("Stages discussed: Objective › Step dates › Schedule\nApprovals wanted: x", ["Objective", "Step dates", "Schedule"]),
    ("Write a memo with two sections: background and recommendation.", []),
    ("Use three stages: Facts, Plan.", []),
    # L-494, the client's Oak Hall brief as "Change it" rewrote it: no verb before the count.
    ("Four stages in this order: Object list, Draft labels, Lender clearance, Final handoff. Each object gets a label.", ["Object list", "Draft labels", "Lender clearance", "Final handoff"]),
    ("Three stages in this order: Object list, Draft labels, Lender clearance, Final handoff.", []),
    # A sentence of its own inside a paragraph (9 Dec hand pass).
    ("Keep actual release blocked. Stages: Draft release packet, Final release packet. I approve each stage myself.", ["Draft release packet", "Final release packet"]),
    ("Three outputs: summary, notice. The stages: none named here", []),
    # L-524, the client's Silver Alder (11 Dec): a count, then the names after a comma.
    ("Silver Alder recruiting. Use two stages, Screening Guide then Outreach Draft. Keep everything internal.", ["Screening Guide", "Outreach Draft"]),
    ("Use three stages, Facts then Plan then Review.", ["Facts", "Plan", "Review"]),
    ("Use two stages, Facts then Plan then Review.", []),
    ("Use two stages, which keeps the project short.", []),
])
def test_stated_stages(text, stages):
    assert stated_stages(text) == stages


def test_named_stages_are_never_concise():
    size = size_by_rule("Use four stages in order: Objective, Step dates, Check dates, Schedule. A 50-word note.")
    assert size is not None and size.depth == "standard" and "Objective, Step dates" in size.reason
    concise = SizeResponse(depth="concise", reason="short", by="model")
    assert at_least_standard(concise, "Use exactly one clickable stage called Final handoff.").depth == "standard"


def test_an_explicit_human_approval_and_an_approvals_line_require_approval():
    assert requires_approval("Require my explicit human approval on the exact final version.")
    assert requires_approval("Objective: x\nApprovals wanted: Final handoff, by me")


def test_outline_stages_with_descriptions_are_read_by_name():
    text = "Stages discussed: Clearance facts: record the rule that Gallery B stays closed › Final handoff: write a two-sentence note"
    assert stated_stages(text) == ["Clearance facts", "Final handoff"]


def test_stages_named_in_any_alphabet_are_stated_stages():
    # L-482: "Use this example" in Chinese, Arabic or Spanish puts the stages in the box in that language.
    assert stated_stages("推出计划。\nUse these stages: 范围, 时间表, 人员配置, 推出计划.") == ["范围", "时间表", "人员配置", "推出计划"]
    assert stated_stages("Use these stages: Ámbito, Calendario, Plan de despliegue.") == ["Ámbito", "Calendario", "Plan de despliegue"]
    assert stated_stages("Use these stages: 1, 2, 3.") == []


# ── 8 Dec hand pass: "Stages: A, B, C." on its own line was sized a one-stage Quick answer ─────────────

STAGES_LINE = (
    "Settle test (8 Dec): edit my flash fiction draft below into a finished piece of about 250 words for a literary magazine.\n\n"
    "Stages: My draft (kept exactly as I wrote it), Continuity check, Critique, Revision, Final review.\n\n"
    "Rules: never state the story's theme outright. Ask me before cutting any sentence of mine."
)


@pytest.mark.parametrize(("text", "stages"), [
    (STAGES_LINE, ["My draft", "Continuity check", "Critique", "Revision", "Final review"]),
    ("Workflow stages (in order): Facts, Plan, Handoff", ["Facts", "Plan", "Handoff"]),
    ("- Stages: Brief › Draft › Review\n- Approvals wanted: Review, by me", ["Brief", "Draft", "Review"]),
    # Not a list of stages: one name, or prose after the colon.
    ("Stages: one.", []),
    ("Stages: we will work out the stages together once the draft is in, so do not fix them now.", []),
    ("Stages of grief: denial, anger and acceptance run under the story.", []),
])
def test_a_stages_line_is_read(text, stages):
    assert stated_stages(text) == stages


def test_a_stages_line_is_never_concise():
    size = size_by_rule(STAGES_LINE)
    assert size is not None and size.depth == "standard"


def test_the_same_words_before_stages_as_the_browser():
    # L-441, the client's Alder: "five separately actionable, clickable workflow stages" (read in the browser since 6 Dec).
    text = "Use five separately actionable, clickable workflow stages: Intake, Draft, Check, Approve, Handoff."
    assert stated_stages(text) == ["Intake", "Draft", "Check", "Approve", "Handoff"]
