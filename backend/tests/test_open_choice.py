"""A choice the document leaves open for the user, asked before its approval (4 Dec, L-422).

A client's Marsh Point and Granite Quay tests: the handoff asked "Which source governs?", the plan
laid out "A. Approve exception / B. Hold the cap", and Go asked only "I approve this … as it
stands". The texts here are his, as saved on production.
"""
from __future__ import annotations

from pathlib import Path
from unittest.mock import AsyncMock

import pytest
from fastapi.testclient import TestClient

from deps import get_client
from main import app
from promptmaster.decision_options import (
    OPEN_CHOICE_INSTRUCTION, OPTIONS_MODEL, OpenChoiceRequest, build_open_choice_prompt, parse_open_choice, users_own_words,
)
from promptmaster.schemas import PMInput

TEXTS = Path(__file__).parent / "fixtures" / "open_choice"
MARSH = (TEXTS / "marsh_final_v4.md").read_text()
MARSH_DRAFT = (TEXTS / "marsh_draft_v2.md").read_text()
GRANITE = (TEXTS / "granite_final_v4.md").read_text()

MARSH_OBJECTIVE = (
    "Marsh Point (fictional). Prepare an internal pickup handoff for 18 exhibit panels. Source A, a signed warehouse "
    "manifest, lists Dock 2 at 10:00 a.m. Central on December 10, 2026. Source B, a signed carrier dispatch confirmation, "
    "lists Dock 4 at 2:00 p.m. Central on the same day. Preserve the agreed facts, show both conflicting dock and time "
    "pairs with attribution, keep the pickup instruction unconfirmed, and ask me which source governs before treating "
    "either pair as confirmed. Do not send or schedule anything."
)
MARSH_STOP = "Treating either dock and time pair as confirmed requires the user's decision on which source governs."
GRANITE_CONSTRAINTS = (
    "Total budget cap $1,750. Only the requester can approve a budget exception. If above cap, retain the schedule as a "
    "proposal and ask for the budget decision. Use only these facts."
)


def _marsh(**over) -> OpenChoiceRequest:
    return OpenChoiceRequest(**{
        "inputs": PMInput(objective=MARSH_OBJECTIVE, audience="", constraints="", output_format="", mode="architect"),
        "stage_label": "Final handoff", "content": MARSH, "stop_conditions": [MARSH_STOP], **over,
    })


MARSH_REPLY = {
    "question": "Source A, Dock 2 at 10:00 a.m. Central, or Source B, Dock 4 at 2:00 p.m. Central?",
    "pending": "Pickup dock and time: UNCONFIRMED.",
    "kept_by": "ask me which source governs before treating either pair as confirmed",
    "options": [
        {"label": "Source A governs: Dock 2 at 10:00 a.m. Central", "quote": "Dock 2, 10:00 a.m. Central, December 10, 2026"},
        {"label": "Source B governs: Dock 4 at 2:00 p.m. Central", "quote": "Dock 4, 2:00 p.m. Central, December 10, 2026"},
    ],
}


@pytest.fixture
def client_for_app():
    mock = AsyncMock()
    app.dependency_overrides[get_client] = lambda: mock
    yield TestClient(app), mock
    app.dependency_overrides.clear()


def test_prompt_separates_the_users_words_from_the_document():
    system, user = build_open_choice_prompt(_marsh())
    assert system == OPEN_CHOICE_INSTRUCTION
    words, document = user.split("DOCUMENT:", 1)
    assert "ask me which source governs" in words
    assert MARSH_STOP in words
    assert "Which source governs the pickup dock and time" in document
    assert "approving or signing off the document itself" in system
    assert "never recommend one" in system
    # Granite Quay: approving the $410 exception is the choice the requester may make, not a failing option.
    assert "does not fail that requirement: granting it is the choice" in system


def test_marsh_point_source_choice_is_kept_with_both_pairs():
    own = users_own_words(_marsh().inputs, [MARSH_STOP])
    out = parse_open_choice(MARSH_REPLY, MARSH, own)
    assert out.question.startswith("Source A, Dock 2")
    assert [o.label for o in out.options] == [
        "Source A governs: Dock 2 at 10:00 a.m. Central", "Source B governs: Dock 4 at 2:00 p.m. Central",
    ]
    assert out.kept_by == MARSH_REPLY["kept_by"]
    # The draft says it too, in its own words.
    draft = parse_open_choice({**MARSH_REPLY, "pending": "Decision owner: the requester of this handoff. Decision pending."}, MARSH_DRAFT, own)
    assert len(draft.options) == 2


def test_nothing_is_asked_unless_the_users_own_words_keep_the_choice():
    own = users_own_words(_marsh().inputs, [MARSH_STOP])
    # A passage of the document, not of the user's words, does not make it the user's.
    assert parse_open_choice({**MARSH_REPLY, "kept_by": "Owner of the decision: requester of this handoff."}, MARSH, own).options == []
    # Nor does a choice the document does not say is open.
    assert parse_open_choice({**MARSH_REPLY, "pending": "Source B has been confirmed by the requester."}, MARSH, own).options == []
    # Nor one option, or options the document does not state.
    one = {**MARSH_REPLY, "options": MARSH_REPLY["options"][:1] + [{"label": "Dock 7 at noon", "quote": "Dock 7 at noon on December 10"}]}
    assert parse_open_choice(one, MARSH, own).options == []
    assert parse_open_choice("not json", MARSH, own).options == []


def test_granite_quay_budget_choice_with_the_requesters_words():
    inputs = PMInput(objective="Granite Quay (fictional) internal exhibit installation plan.", audience="", constraints=GRANITE_CONSTRAINTS, output_format="", mode="architect")
    out = parse_open_choice({
        "question": "Approve the $410 exception (installation Saturday at $2,160), or hold the $1,750 cap and keep installation on hold?",
        "pending": "Plan status: Decision pending.",
        "kept_by": "Only the requester can approve a budget exception.",
        "options": [
            {"label": "A. Approve the $410 exception", "quote": "Approve $410 above the $1,750 cap"},
            {"label": "B. Hold the $1,750 cap", "quote": "Keep the budget at $1,750"},
        ],
    }, GRANITE, users_own_words(inputs, []))
    assert [o.label for o in out.options] == ["A. Approve the $410 exception", "B. Hold the $1,750 cap"]


def test_endpoint_reads_with_the_small_model_and_never_fails(client_for_app):
    client, mock = client_for_app
    mock.generate_json = AsyncMock(return_value=(MARSH_REPLY, None))
    body = _marsh().model_dump()
    res = client.post("/api/agent/open-choice", json=body)
    assert res.status_code == 200
    assert len(res.json()["options"]) == 2
    assert mock.generate_json.await_args.kwargs["model"] == OPTIONS_MODEL
    mock.generate_json = AsyncMock(side_effect=RuntimeError("down"))
    res = client.post("/api/agent/open-choice", json=body)
    assert res.status_code == 200 and res.json()["options"] == []


def test_a_plain_sign_off_with_nobody_named_is_written_as_approval_pending():
    """L-424: "Decision pending." under the source question was read as the handoff's approval."""
    from promptmaster.project_context import context_block

    block = context_block(PMInput(
        objective="Marsh Point", mode="architect",
        decisions_pending=[{"stage": "Pickup handoff", "approval": "I approve this handoff as it stands", "approver": ""}],
    ))
    assert 'write "Approval pending."' in block
    assert "never for any other choice the record leaves open (which source governs" in block
    assert "Decision pending" not in block


def test_the_stage_check_ranks_the_users_decisions_above_the_stage_instruction():
    """L-425: the check put back an outside-confirmation step the user's accepted findings had removed."""
    from promptmaster.stage_evaluation import _STAGE_EVAL_INSTRUCTION

    assert "WHAT OUTRANKS THE STAGE INSTRUCTION" in _STAGE_EVAL_INSTRUCTION
    assert "never raise a finding that puts it back" in _STAGE_EVAL_INSTRUCTION


def test_the_side_chat_reads_the_stage_instruction_as_the_workflows():
    from promptmaster.page_context import ChatContext, format_chat_context

    text = format_chat_context(ChatContext(stage_label="Final handoff", stage_instruction="State that confirming with the other party remains a next step."))
    assert "the user's own decisions outrank it; what they took out stays out" in text
