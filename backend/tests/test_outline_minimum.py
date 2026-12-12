"""A plan has at least the sections its stage needs (12 Dec, the client's one-chapter book).

The outline stage asks for at least two named sections. A brief for one chapter came back as one section, which
could never pass, and Go failed with nothing to approve. The stage's minimum is sent; the prompt says to split one
piece into its parts; and one more call is made when the first plan is short.
"""
from __future__ import annotations

from unittest.mock import AsyncMock

import pytest
from fastapi.testclient import TestClient

from deps import get_client
from main import app
from promptmaster.long_form import build_outline_prompt
from promptmaster.schemas import PMInput

INPUTS = {"objective": "Write one chapter: the night the lighthouse keeper leaves.", "audience": "Readers", "mode": "architect"}


@pytest.fixture
def llm():
    stub = AsyncMock()
    app.dependency_overrides[get_client] = lambda: stub
    yield stub
    app.dependency_overrides.pop(get_client, None)


def test_the_prompt_asks_for_the_parts_of_one_piece():
    user = build_outline_prompt(PMInput(**INPUTS), 3, min_sections=2)[1]
    assert "at least 2 sections" in user
    assert "split it into its own parts" in user
    assert "at least" not in build_outline_prompt(PMInput(**INPUTS), 3)[1].split("Never put two chapters")[1].split("Return JSON")[0]


def test_a_short_plan_gets_one_more_call(llm):
    one = {"outline": [{"title": "The keeper leaves", "abstract": "The whole chapter."}]}
    three = {"outline": [
        {"title": "The last lamp", "abstract": "He lights the lamp one last time."},
        {"title": "The letter", "abstract": "He leaves a note for his relief."},
        {"title": "The boat", "abstract": "He rows away before dawn."},
    ]}
    llm.generate_json = AsyncMock(side_effect=[(one, {}), (three, {})])
    r = TestClient(app).post("/api/generate-outline", json={"inputs": INPUTS, "suggested_section_count": 3, "min_sections": 2})
    assert r.status_code == 200, r.text
    assert [s["title"] for s in r.json()["outline"]] == ["The last lamp", "The letter", "The boat"]
    assert llm.generate_json.await_count == 2
    retry_prompt = llm.generate_json.await_args_list[1].kwargs["prompt"]
    assert "Your plan had 1 section(s): The keeper leaves. It needs at least 2." in retry_prompt


def test_a_plan_that_meets_it_costs_one_call(llm):
    two = {"outline": [{"title": "Before", "abstract": "a"}, {"title": "After", "abstract": "b"}]}
    llm.generate_json = AsyncMock(return_value=(two, {}))
    r = TestClient(app).post("/api/generate-outline", json={"inputs": INPUTS, "min_sections": 2})
    assert r.status_code == 200
    assert len(r.json()["outline"]) == 2
    assert llm.generate_json.await_count == 1


def test_without_a_minimum_nothing_changes(llm):
    one = {"outline": [{"title": "Only", "abstract": "a"}]}
    llm.generate_json = AsyncMock(return_value=(one, {}))
    r = TestClient(app).post("/api/generate-outline", json={"inputs": INPUTS})
    assert r.status_code == 200
    assert len(r.json()["outline"]) == 1
    assert llm.generate_json.await_count == 1
