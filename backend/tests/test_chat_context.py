"""The side chat is told where the user is (3 Oct call).

Given only the brief and the text on screen, the chat asked the user to paste
the outline and the chapters back, and named buttons the page did not have.
"""

from __future__ import annotations

from unittest.mock import AsyncMock

import pytest
from fastapi.testclient import TestClient

from deps import get_client
from main import app
from promptmaster.conversation import (
    build_apply_to_answer_prompt,
    build_chat_reply_prompt,
    build_save_as_new_version_prompt,
)
from promptmaster.page_context import ChatContext, PageButton, format_chat_context
from promptmaster.schemas import StageDigestEntry

CONTEXT = ChatContext(
    stage_label="Continuity",
    stage_instruction="List continuity problems across the chapters.",
    workflow_label="Book",
    workflow_stages=["Objective", "Outline", "Drafting", "Continuity", "Final review"],
    prior_stages=[StageDigestEntry(stage_id="objective", label="Objective", summary="A book about lions.")],
    outline="1. The pride — how lions live together\n2. The hunt — who hunts and why",
    manuscript="## The pride\nLions live in prides of up to thirty.",
    buttons=[PageButton(label="Draft this stage", where="the main button at the bottom of the stage")],
)


def test_context_block_carries_stage_workflow_outline_chapters_and_buttons():
    block = format_chat_context(CONTEXT)
    assert "Current stage: Continuity" in block
    assert "[Continuity]" in block and "Drafting" in block
    assert "Objective: A book about lions." in block
    assert "1. The pride — how lions live together" in block
    assert "Lions live in prides of up to thirty." in block
    assert '"Draft this stage"' in block
    assert "never ask" in block.lower() and "paste" in block.lower()


def test_no_context_means_the_old_prompt():
    assert format_chat_context(None) == ""


def test_unknown_buttons_forbid_naming_any():
    block = format_chat_context(ChatContext(stage_label="Approval"))
    assert "not known. Do not name any button." in block


def test_empty_buttons_forbid_naming_any():
    block = format_chat_context(ChatContext(stage_label="Approval", buttons=[]))
    assert "none. Do not name any button." in block


@pytest.mark.parametrize("builder", ["chat", "apply", "save"])
def test_every_chat_flow_carries_the_context(builder, basic_inputs, basic_iteration):
    if builder == "chat":
        system, user = build_chat_reply_prompt(basic_inputs, basic_iteration, [], "Where is chapter 2?", [], CONTEXT)
    elif builder == "apply":
        system, user = build_apply_to_answer_prompt(basic_inputs, basic_iteration, [], [], CONTEXT)
    else:
        system, user = build_save_as_new_version_prompt(basic_inputs, basic_iteration, [], [], CONTEXT)
    assert "WHERE THE USER IS" in user
    assert "Lions live in prides" in user
    assert "paste" in system.lower()  # the self-model's never-paste line


def test_chat_message_endpoint_sends_the_context_to_the_model(basic_inputs, basic_iteration):
    stub = AsyncMock()
    stub.generate = AsyncMock(return_value=("Chapter 2 is The hunt.", {}))
    app.dependency_overrides[get_client] = lambda: stub
    try:
        r = TestClient(app).post(
            "/api/chat-message",
            json={
                "inputs": basic_inputs.model_dump(),
                "active_iteration": basic_iteration.model_dump(),
                "user_message": "What is chapter 2 about?",
                "context": CONTEXT.model_dump(),
            },
        )
    finally:
        app.dependency_overrides.pop(get_client, None)
    assert r.status_code == 200, r.text
    prompt = stub.generate.call_args.kwargs["prompt"]
    assert "2. The hunt — who hunts and why" in prompt
    assert '"Draft this stage"' in prompt


def test_chat_message_without_context_still_works(basic_inputs, basic_iteration):
    stub = AsyncMock()
    stub.generate = AsyncMock(return_value=("Sure.", {}))
    app.dependency_overrides[get_client] = lambda: stub
    try:
        r = TestClient(app).post(
            "/api/chat-message",
            json={
                "inputs": basic_inputs.model_dump(),
                "active_iteration": basic_iteration.model_dump(),
                "user_message": "Hi",
            },
        )
    finally:
        app.dependency_overrides.pop(get_client, None)
    assert r.status_code == 200, r.text
    assert "WHERE THE USER IS" not in stub.generate.call_args.kwargs["prompt"]


# 31 Oct (Sean): "The chat assistant gave me wrong version numbers and
# contradictory button advice" after the run's status and buttons changed.


def test_versions_are_listed_with_the_one_on_screen_marked():
    from promptmaster.page_context import ChatContext, VersionTrace, format_chat_context

    text = format_chat_context(ChatContext(stage_label="Book manuscript", versions=[
        VersionTrace(number=7, made_by="go"),
        VersionTrace(number=8, made_by="go", cut_off=True, shown=True),
        VersionTrace(number=9, made_by="user"),
    ]))
    assert "THIS STAGE'S VERSIONS" in text
    assert "- v8 — by Go; cut off by the length limit, unfinished; ON SCREEN NOW" in text
    assert "- v9 — by you" in text
    assert "The user is looking at v8, not the latest (v9)" in text


def test_stage_status_goes_under_the_stage():
    from promptmaster.page_context import ChatContext, format_chat_context

    text = format_chat_context(ChatContext(stage_label="Book manuscript", stage_status="reopened: the work went back to Evidence base"))
    assert "Current stage: Book manuscript\nThis stage's status: reopened: the work went back to Evidence base" in text


def test_changes_since_the_last_reply_outrank_earlier_replies():
    from promptmaster.page_context import ChatContext, format_chat_context

    text = format_chat_context(ChatContext(stage_label="S", changes=["Go: running → awaiting a decision", '"Continue writing" is no longer on the page']))
    assert "SINCE YOUR LAST REPLY:\n- Go: running → awaiting a decision\n- \"Continue writing\" is no longer on the page" in text
    assert "outranks anything said earlier" in text
    # Nothing changed: no block at all.
    assert "SINCE YOUR LAST REPLY" not in format_chat_context(ChatContext(stage_label="S"))


def test_go_questions_are_listed_one_per_line():
    from promptmaster.page_context import ChatContext, GoRunTrace, format_chat_context

    text = format_chat_context(ChatContext(go_run=GoRunTrace(status="awaiting_decision", questions=["Should the limit change?", "Should I cite a source?"])))
    assert "What Go is asking the user, each on its own:\n1. Should the limit change?\n2. Should I cite a source?" in text


def test_what_is_attached_to_a_message_reaches_the_model(basic_inputs, basic_iteration):
    """5 Nov (a book test): "No, no photos came through", with eleven uploaded."""
    stub = AsyncMock()
    stub.generate = AsyncMock(return_value=("I can see the stop message.", {}))
    app.dependency_overrides[get_client] = lambda: stub
    try:
        r = TestClient(app).post(
            "/api/chat-message",
            json={
                "inputs": basic_inputs.model_dump(),
                "active_iteration": basic_iteration.model_dump(),
                "user_message": "Can you see these?",
                "attachments": [
                    {"name": "IMG_1.png", "image": "data:image/jpeg;base64,AAAA"},
                    {"name": "IMG_2.png", "image": "data:image/jpeg;base64,BBBB", "not_read": True},
                    {"name": "notes.docx", "text": "The launch moved."},
                ],
            },
        )
    finally:
        app.dependency_overrides.pop(get_client, None)
    assert r.status_code == 200, r.text
    kwargs = stub.generate.call_args.kwargs
    assert kwargs["images"] == ["data:image/jpeg;base64,AAAA"]
    assert "IMG_1.png: an image" in kwargs["prompt"]
    assert "The launch moved." in kwargs["prompt"]
    assert "too much for one message" in kwargs["prompt"] and "IMG_2.png" in kwargs["prompt"]


def test_a_message_with_nothing_attached_sends_no_images(basic_inputs, basic_iteration):
    stub = AsyncMock()
    stub.generate = AsyncMock(return_value=("Sure.", {}))
    app.dependency_overrides[get_client] = lambda: stub
    try:
        TestClient(app).post(
            "/api/chat-message",
            json={"inputs": basic_inputs.model_dump(), "active_iteration": basic_iteration.model_dump(), "user_message": "Hi"},
        )
    finally:
        app.dependency_overrides.pop(get_client, None)
    assert "images" not in stub.generate.call_args.kwargs


def test_counts_come_from_the_record_and_say_their_version():
    block = format_chat_context(ChatContext(stage_label="Email", measured=["Email: at most 200 words: 170 words"], measured_version=5))
    assert "MEASURED IN CODE on version 5 of this stage:" in block
    assert "- Email: at most 200 words: 170 words" in block
    assert "state a word count or any length only if it is listed" in block


def test_with_nothing_measured_the_rule_still_stands():
    block = format_chat_context(ChatContext(stage_label="Email"))
    assert "MEASURED IN CODE on" not in block
    assert "say it has not been counted" in block


def test_a_files_passages_are_shown_with_the_rule_to_quote_and_name_them():
    """L-481 (the client's Regge project, 6 Dec): the side chat saw a file's name and line count, never
    its words, and answered from memory. Passages read for the question now go with the file."""
    from promptmaster.page_context import ProjectFileBrief, format_files

    text = format_files([
        ProjectFileBrief(name="proof.md", note="markdown, 140 lines", passages=["[proof.md, lines 12–19]\nThe hinge Schur complement P has alpha_comp > 0."]),
        ProjectFileBrief(name="data.csv", note="3 columns"),
    ])
    assert "- proof.md: markdown, 140 lines" in text
    assert "[proof.md, lines 12–19]" in text and "alpha_comp > 0" in text
    assert "--- END PASSAGES ---" in text
    assert "name the file and lines" in text
    assert "- data.csv: 3 columns" in text


def test_chat_may_offer_entries_for_another_stage_and_never_sends_the_user_there_first():
    """L-481 (a referee project, 8 Dec): asked for a claim ledger entry from the Objective, the chat
    told the user to move on to the ledger stage first, while the card under it offered to add the entry."""
    block = format_chat_context(CONTEXT)
    assert "an action that adds them to that stage may be offered" in block
    assert "never tell the user they must go to that stage first" in block
    assert "cannot change the project brief, its context, or Go's run" in block


def test_the_chapters_carry_the_version_they_are():
    """L-515 (the client's Copper Lantern, 10 Dec): the chat could not say which saved version of the chapters it read."""
    from promptmaster.page_context import ChatContext, format_chat_context

    text = format_chat_context(ChatContext(stage_label="Final review", manuscript="## 1. A\n\nText.", manuscript_label="Drafting v2"))
    assert "THE CHAPTERS AS DRAFTED (Drafting v2):" in text
    assert "When you refer to these chapters, name them as Drafting v2." in text
    plain = format_chat_context(ChatContext(stage_label="Final review", manuscript="## 1. A\n\nText."))
    assert "THE CHAPTERS AS DRAFTED:" in plain
    assert "name them as" not in plain
    # On the chapter stage itself the chapters are the stage's text, and the label still goes (12 Dec hand pass).
    own = format_chat_context(ChatContext(stage_label="Drafting", manuscript_label="Drafting as written now, not yet saved as a version"))
    assert "THE CHAPTERS ON SCREEN ARE: Drafting as written now, not yet saved as a version." in own
    assert "never call them a saved version they are not" in own
    assert "BEGIN MANUSCRIPT" not in own
