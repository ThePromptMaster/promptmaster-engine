"""The conversational front door (Sean, 6 Oct, email 8): one question at a
time, a visible draft brief, and nothing in it the user did not say."""

from __future__ import annotations

from unittest.mock import AsyncMock

from fastapi.testclient import TestClient

from deps import get_client
from main import app
from promptmaster.front_door import DraftBrief, Turn, build_front_door_prompt, parse_front_door

TURNS = [Turn(role="user", content="Choose one project within 160 staff hours. B needs 120 hours and returns $45,000."),
         Turn(role="assistant", content="Who decides?"), Turn(role="user", content="The board. One researcher must stay free.")]


def test_the_prompt_asks_one_question_and_keeps_only_what_the_user_said():
    system, user = build_front_door_prompt(TURNS, DraftBrief())
    assert "at most ONE useful question" in system
    assert "Never put in the brief anything the user did not say" in system
    assert "No project exists until the user presses Make it a project" in system
    assert "USER: The board. One researcher must stay free." in user


def test_a_figure_the_user_never_gave_is_dropped_from_the_brief():
    out = parse_front_door({"reply": "ok", "ready": True, "brief": {
        "objective": "Choose one project", "evidence": ["B needs 120 hours and returns $45,000", "A returns $60,000"],
        "requirements": ["One researcher must stay free", "Stay under 200 hours"]}}, TURNS)
    assert out.brief.evidence == ["B needs 120 hours and returns $45,000"]
    assert out.brief.requirements == ["One researcher must stay free"]
    assert out.ready is True
    # Not ready without an objective.
    assert parse_front_door({"reply": "x", "ready": True, "brief": {}}, TURNS).ready is False


def test_endpoint_returns_reply_and_brief_and_saves_nothing():
    stub = AsyncMock()
    stub.generate_json = AsyncMock(return_value=({"reply": "Who is it for?", "brief": {"objective": "o"}, "ready": False}, {}))
    app.dependency_overrides[get_client] = lambda: stub
    try:
        r = TestClient(app).post("/api/front-door", json={"turns": [t.model_dump() for t in TURNS]})
        assert r.status_code == 200, r.text
        assert r.json()["reply"] == "Who is it for?" and r.json()["brief"]["objective"] == "o"
    finally:
        app.dependency_overrides.pop(get_client, None)


def test_a_requirement_is_not_listed_again_as_a_fact():
    out = parse_front_door({"reply": "ok", "brief": {"objective": "o", "requirements": ["One researcher must stay free"],
                                                     "evidence": ["One researcher must stay free.", "B needs 120 hours and returns $45,000"]}}, TURNS)
    assert out.brief.evidence == ["B needs 120 hours and returns $45,000"]


def test_a_usable_piece_of_writing_comes_apart_from_the_reply_and_no_flag_is_named():
    """Sean, 10 Oct, email 1: the email draft arrived inside the explanation,
    and the chat said "Ready is true"."""
    out = parse_front_door({
        "reply": "Here is a first draft, warm and short. Ready is true. I assumed the team eats at 12:30.",
        "draft": "Hi team — lunch on Thursday at 12:30. Bring your own.",
        "brief": {"objective": "A lunch invitation"}, "enough": True,
    }, TURNS)
    assert out.draft == "Hi team — lunch on Thursday at 12:30. Bring your own."
    assert "Ready is true" not in out.reply and out.reply.startswith("Here is a first draft")
    assert out.ready is True
    system, user = build_front_door_prompt(TURNS, DraftBrief())
    assert "Never name a field or a flag in your reply." in system
    assert '"draft": ""' in user and '"enough": false' in user


def test_an_outline_part_the_user_edited_stays_as_they_wrote_it():
    """14 Oct call: the brief beside the chat is an outline the user can change."""
    mine = DraftBrief(objective="Pick the project the board can fund", requirements=["Under 160 staff hours"])
    out = parse_front_door({"reply": "ok", "brief": {
        "objective": "Choose one project", "requirements": ["One researcher must stay free"]}},
        TURNS, given=mine, edited=["objective", "requirements"])
    assert out.brief.objective == "Pick the project the board can fund"
    # The user's item first; the model may add what the user said in the chat.
    assert out.brief.requirements == ["Under 160 staff hours", "One researcher must stay free"]
    system, user = build_front_door_prompt(TURNS, mine, ["objective", "requirements"], material="Budget sheet: 160 hours")
    assert "keep them as written: objective, requirements" in user
    assert "WHAT THE USER ATTACHED" in user and "Budget sheet: 160 hours" in user


def test_a_figure_from_attached_material_counts_as_said():
    out = parse_front_door({"reply": "ok", "brief": {"objective": "o", "evidence": ["Budget is 9,500 hours"]}},
                           TURNS, material="Budget is 9500 hours across the year")
    assert out.brief.evidence == ["Budget is 9,500 hours"]


def test_the_endpoint_passes_edits_and_material_through():
    stub = AsyncMock()
    stub.generate_json = AsyncMock(return_value=({"reply": "Noted.", "brief": {"objective": "model's words"}}, {}))
    app.dependency_overrides[get_client] = lambda: stub
    try:
        r = TestClient(app).post("/api/front-door", json={
            "turns": [t.model_dump() for t in TURNS], "brief": {"objective": "my words"},
            "edited": ["objective"], "material": "Attached plan"})
        assert r.status_code == 200, r.text
        assert r.json()["brief"]["objective"] == "my words"
        assert "Attached plan" in stub.generate_json.call_args.kwargs["prompt"]
    finally:
        app.dependency_overrides.pop(get_client, None)


def test_the_start_conversation_is_told_not_to_repeat_stock_enthusiasm():
    # 28 Oct (Colette): "How cool is that?" kept coming back.
    system, _ = build_front_door_prompt(TURNS, DraftBrief())
    assert "never reuse the same catchphrase" in system


def test_while_questions_are_asked_the_reply_asks_none():
    # Sean, 31 Oct: "Ask me questions" asks in the conversation. Its reply asked
    # the next question in prose, then the card asked it again.
    _, user = build_front_door_prompt(TURNS, DraftBrief(), questions=True)
    assert "Do NOT ask a question" in user
    _, plain = build_front_door_prompt(TURNS, DraftBrief())
    assert "Do NOT ask a question" not in plain


def test_the_router_passes_the_questions_flag_into_the_prompt():
    stub = AsyncMock()
    stub.generate_json.return_value = ({"reply": "Noted.", "brief": {"objective": "o"}}, {})
    app.dependency_overrides[get_client] = lambda: stub
    try:
        r = TestClient(app).post("/api/front-door", json={"turns": [t.model_dump() for t in TURNS], "questions": True})
        assert r.status_code == 200, r.text
        assert "Do NOT ask a question" in stub.generate_json.call_args.kwargs["prompt"]
    finally:
        app.dependency_overrides.pop(get_client, None)


def test_a_question_left_to_promptmaster_is_answered_as_a_suggestion_not_a_requirement():
    """4 Dec, L-435: "Do whatever is best" on the start conversation's questions. PromptMaster says what it
    would choose; the brief never records it as the user's own requirement (L-266)."""
    _, user = build_front_door_prompt(TURNS, DraftBrief(), questions=True)
    assert "Do whatever is best" in user
    assert "never write it into the brief as something the user said or required" in user
    _, plain = build_front_door_prompt(TURNS, DraftBrief())
    assert "Do whatever is best" not in plain


def test_the_prompt_asks_for_next_prompts_in_the_users_voice_with_placeholders():
    """Sean, 8 Dec: "a suggestion of what the next prompt could be that the user may want to use"."""
    _, user = build_front_door_prompt(TURNS, DraftBrief())
    assert "next_prompts" in user and '"next_prompts": []}' in user
    assert "Never state a fact, figure, name or date the user has not given" in user
    assert "[date]" in user
    # 8 Dec, prod: a choice came back inside brackets, and an answer to the reply's question added a claim.
    assert "Never put a choice inside brackets" in user
    assert "choosing one of the options you gave and adding nothing else" in user
    # While "Ask me questions" asks, the next question comes as a card: no suggestions are asked for.
    _, asking = build_front_door_prompt(TURNS, DraftBrief(), questions=True)
    assert "next_prompts" not in asking


def test_next_prompts_keep_only_what_puts_nothing_in_the_users_mouth():
    out = parse_front_door({"reply": "ok", "brief": {"objective": "o"}, "next_prompts": [
        "1. The board meets on [date].",
        "B needs 120 hours, so plan around that.",          # a figure the user gave
        "A returns $60,000, so compare it with B.",          # a figure nobody gave
        "The board.",                                        # not the user's own turn again
        "The board. One researcher must stay free.",         # repeats a user turn
        "Draft the recommendation for me now.",
        "Draft the recommendation for me now!",              # the same suggestion twice
        "x" * 200,                                           # too long to be a message
    ]}, TURNS)
    assert out.next_prompts == ["The board meets on [date].", "B needs 120 hours, so plan around that.", "The board."]


def test_next_prompts_are_capped_and_never_break_the_turn():
    out = parse_front_door({"reply": "ok", "brief": {"objective": "o"},
                            "next_prompts": ["One.", "Two.", "Three.", "Four."]}, TURNS)
    assert out.next_prompts == ["One.", "Two.", "Three."]
    assert parse_front_door({"reply": "ok", "brief": {}, "next_prompts": "not a list"}, TURNS).next_prompts == []
    assert parse_front_door({"reply": "ok", "brief": {}}, TURNS).next_prompts == []


def test_the_endpoint_returns_next_prompts_but_none_while_questions_are_asked():
    stub = AsyncMock()
    stub.generate_json = AsyncMock(return_value=({"reply": "Who approves it?", "brief": {"objective": "o"},
                                                  "next_prompts": ["The approver is [name]."]}, {}))
    app.dependency_overrides[get_client] = lambda: stub
    try:
        body = {"turns": [t.model_dump() for t in TURNS]}
        r = TestClient(app).post("/api/front-door", json=body)
        assert r.status_code == 200, r.text
        assert r.json()["next_prompts"] == ["The approver is [name]."]
        r = TestClient(app).post("/api/front-door", json={**body, "questions": True})
        assert r.status_code == 200, r.text
        assert r.json()["next_prompts"] == []
    finally:
        app.dependency_overrides.pop(get_client, None)
