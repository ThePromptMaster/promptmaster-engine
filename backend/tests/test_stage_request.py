"""Does something the user recorded ask for a new workflow stage? The fallback reading (L-441, 6 Dec)."""
from __future__ import annotations

from unittest.mock import AsyncMock

import pytest
from fastapi.testclient import TestClient

from deps import get_client
from main import app
from promptmaster.stage_request import (
    STAGE_REQUEST_MODEL,
    StageRequestRequest,
    build_stage_request_prompt,
    parse_stage_request,
)

STAGES = ["Inventory", "Draft labels", "Final handoff"]
# Worded so the browser's own reading finds nothing: "step", "slot in".
ASK = "One more thing for the crew: please slot in a Condition check step after Draft labels, with its own draft. Record that the bowl rim has a small chip."


@pytest.fixture
def client_for_app():
    mock = AsyncMock()
    app.dependency_overrides[get_client] = lambda: mock
    yield TestClient(app), mock
    app.dependency_overrides.clear()


def _req(**over) -> StageRequestRequest:
    return StageRequestRequest(**{"texts": ["Use only the supplied facts.", ASK], "stages": STAGES, **over})


def test_prompt_lists_the_stages_in_order_and_the_users_words():
    system, user = build_stage_request_prompt(_req())
    assert "NEW stage to be added to the workflow" in system
    assert "not a section, line or note inside an existing stage's document" in system
    assert "1. Inventory\n2. Draft labels\n3. Final handoff" in user
    assert "[T2] One more thing for the crew" in user


def test_a_request_is_kept_with_the_users_quote_and_the_stages_it_names():
    out = parse_stage_request({"stage": {"title": "Condition check", "after": "draft labels", "before": "Final handoff", "quote": "please slot in a Condition check step after Draft labels"}}, _req())
    assert out.stage is not None
    assert (out.stage.title, out.stage.after, out.stage.before) == ("Condition check", "Draft labels", "Final handoff")


def test_nothing_is_taken_on_the_models_word():
    req = _req()
    # A quote the user never wrote.
    assert parse_stage_request({"stage": {"title": "Condition check", "after": "Draft labels", "quote": "add a Condition check stage after Draft labels"}}, req).stage is None
    # A title not in the quote.
    assert parse_stage_request({"stage": {"title": "Damage review", "after": "Draft labels", "quote": "please slot in a Condition check step after Draft labels"}}, req).stage is None
    # A stage the workflow already has.
    assert parse_stage_request({"stage": {"title": "Draft labels", "after": "Inventory", "quote": "please slot in a Condition check step after Draft labels"}}, req).stage is None
    # Nothing asked, or not the shape asked for.
    assert parse_stage_request({"stage": None}, req).stage is None
    assert parse_stage_request("Condition check", req).stage is None


def test_a_place_that_is_not_a_stage_is_dropped_and_the_request_kept():
    out = parse_stage_request({"stage": {"title": "Condition check", "after": "the labels stage", "before": "", "quote": "please slot in a Condition check step after Draft labels"}}, _req())
    assert out.stage is not None and out.stage.after == "" and out.stage.before == ""


def test_the_route_makes_one_small_call_and_a_failure_names_nothing(client_for_app):
    http, mock = client_for_app
    mock.generate_json.return_value = ({"stage": {"title": "Condition check", "after": "Draft labels", "before": "", "quote": "please slot in a Condition check step after Draft labels"}}, {})
    res = http.post("/api/agent/stage-request", json={"texts": [ASK], "stages": STAGES})
    assert res.status_code == 200
    assert res.json()["stage"]["title"] == "Condition check" and res.json()["stage"]["after"] == "Draft labels"
    assert mock.generate_json.await_args.kwargs["model"] == STAGE_REQUEST_MODEL
    mock.generate_json.side_effect = RuntimeError("upstream down")
    res = http.post("/api/agent/stage-request", json={"texts": [ASK], "stages": STAGES})
    assert res.status_code == 200 and res.json() == {"stage": None}


def test_no_texts_means_no_call(client_for_app):
    http, mock = client_for_app
    res = http.post("/api/agent/stage-request", json={"texts": [], "stages": STAGES})
    assert res.json() == {"stage": None} and mock.generate_json.await_count == 0
