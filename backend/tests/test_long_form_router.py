"""Endpoint tests for routers/long_form.py."""
from __future__ import annotations

from unittest.mock import AsyncMock

import pytest
from fastapi.testclient import TestClient

from main import app
from deps import get_client


@pytest.fixture
def client_for_app():
    """FastAPI TestClient with dependency override."""
    mock = AsyncMock()
    app.dependency_overrides[get_client] = lambda: mock
    yield TestClient(app), mock
    app.dependency_overrides.clear()


def _basic_inputs_dict():
    return {
        "objective": "Plan a launch strategy for an internal tool.",
        "audience": "Engineering leads",
        "constraints": "Two-week timeline",
        "output_format": "Numbered list",
        "mode": "architect",
    }


def test_detect_endpoint_returns_classifier_result(client_for_app):
    api_client, mock_llm = client_for_app
    mock_llm.generate_json = AsyncMock(return_value=(
        {"is_long_form": True, "suggested_section_count": 8, "reason": "Multi-section plan"},
        {},
    ))
    r = api_client.post("/api/detect-long-form", json={"inputs": _basic_inputs_dict()})
    assert r.status_code == 200
    body = r.json()
    assert body["is_long_form"] is True
    assert body["suggested_section_count"] == 8


def test_generate_outline_endpoint_returns_sections(client_for_app):
    api_client, mock_llm = client_for_app
    mock_llm.generate_json = AsyncMock(return_value=(
        {"outline": [
            {"title": "Intro", "abstract": "a"},
            {"title": "Body", "abstract": "b"},
        ]},
        {},
    ))
    r = api_client.post("/api/generate-outline", json={
        "inputs": _basic_inputs_dict(),
        "suggested_section_count": 2,
    })
    assert r.status_code == 200
    body = r.json()
    assert len(body["outline"]) == 2
    assert body["outline"][0]["title"] == "Intro"
    assert body["outline"][0]["status"] == "pending"


def test_generate_section_endpoint_returns_content_and_snapshot(client_for_app):
    api_client, mock_llm = client_for_app
    mock_llm.generate_with_meta = AsyncMock(return_value=("Section prose.", {}, "stop"))
    mock_llm.generate_json = AsyncMock(return_value=(
        {"completed_topics": ["Body"], "current_topic": None, "key_definitions": [], "next_topic_hint": None},
        {},
    ))
    r = api_client.post("/api/generate-section", json={
        "inputs": _basic_inputs_dict(),
        "outline": [
            {"id": "s1", "title": "Body", "abstract": "b"},
        ],
        "section_index": 0,
        "prior_snapshot": None,
        "prev_section_content": "",
    })
    assert r.status_code == 200
    body = r.json()
    assert body["content"] == "Section prose."
    assert body["finish_reason"] == "stop"
    assert "new_snapshot" in body


def test_finalize_endpoint_returns_iteration_with_eval(client_for_app):
    api_client, mock_llm = client_for_app

    # Mock the parallel calls: evaluator (generate_json), suggestions (generate), summary (generate)
    mock_llm.generate_json = AsyncMock(return_value=(
        {
            "alignment": {"score": "High", "explanation": "On target."},
            "clarity": {"score": "High", "explanation": "Clear."},
            "drift": {"score": "Low", "explanation": "Focused."},
            "completeness": {"status": "complete", "reason": ""},
        },
        {},
    ))
    mock_llm.generate = AsyncMock(return_value=("- Suggestion 1\n- Suggestion 2", {}))

    r = api_client.post("/api/finalize-long-form", json={
        "inputs": _basic_inputs_dict(),
        "merged_content": "Full merged document content.",
        "outline": [
            {"id": "s1", "title": "A", "abstract": "a", "status": "complete", "content": "Full merged document content."},
        ],
        "iteration_number": 1,
        "iteration_history": [],
    })
    assert r.status_code == 200
    body = r.json()
    assert body["iteration"]["trigger_source"] == "long_form_finalize"
    assert body["iteration"]["output"] == "Full merged document content."
    assert body["iteration"]["evaluation"]["alignment"]["score"] == "High"


# ---------------------------------------------------------------------------
# The split endpoints (FR-05)
# ---------------------------------------------------------------------------

def test_generate_section_prose_returns_only_prose(client_for_app):
    """One call, no continuity work. The drain commits this before doing more."""
    api_client, mock_llm = client_for_app
    mock_llm.generate_with_meta = AsyncMock(return_value=("Section prose.", {}, "stop"))
    mock_llm.generate_json = AsyncMock(side_effect=AssertionError("must not extract"))

    r = api_client.post("/api/generate-section-prose", json={
        "inputs": _basic_inputs_dict(),
        "outline": [{"id": "s1", "title": "Body", "abstract": "b"}],
        "section_index": 0,
    })
    assert r.status_code == 200
    assert r.json() == {"content": "Section prose.", "finish_reason": "stop", "unchanged": False}


def test_a_cut_off_section_is_carried_on_from_its_unfinished_sentence(client_for_app):
    """8 Nov, production: chapters ended "Tet" and "treating a cons"."""
    api_client, mock_llm = client_for_app
    mock_llm.generate_with_meta = AsyncMock(return_value=("Tetlock showed this. The end.", {}, "stop"))

    r = api_client.post("/api/generate-section-prose", json={
        "inputs": _basic_inputs_dict(),
        "outline": [{"id": "s1", "title": "Minds", "abstract": "How minds defend beliefs"}],
        "section_index": 0,
        "continuation": {"text_so_far": "Earlier text. In 2005, Tet", "unfinished": "In 2005, Tet"},
    })
    assert r.status_code == 200
    assert r.json() == {"content": "Tetlock showed this. The end.", "finish_reason": "stop", "unchanged": False}
    prompt = mock_llm.generate_with_meta.call_args.kwargs["prompt"]
    assert "Earlier text. In 2005, Tet" in prompt
    assert 'unfinished: "In 2005, Tet"' in prompt
    assert "Begin your reply with that sentence" in prompt
    assert "How minds defend beliefs" in prompt


@pytest.mark.parametrize("extra", [
    {},
    {"revision": {"stage_label": "Revision", "instruction": "Fix it.", "notes": "", "current_content": "Old text."}},
    {"continuation": {"text_so_far": "Old text and", "unfinished": "Old text and"}},
])
def test_every_way_of_writing_a_section_sees_the_current_plan(client_for_app, extra):
    """7 Nov, production: Regenerate wrote a schedule the Core plan did not hold."""
    api_client, mock_llm = client_for_app
    mock_llm.generate_with_meta = AsyncMock(return_value=("Text.", {}, "stop"))
    r = api_client.post("/api/generate-section-prose", json={
        "inputs": _basic_inputs_dict(),
        "outline": [{"id": "s1", "title": "Body", "abstract": "b"}],
        "section_index": 0,
        "governing": "### Core plan\nNorth 4/4/4/4/4/4/3/3.",
        **extra,
    })
    assert r.status_code == 200
    prompt = mock_llm.generate_with_meta.call_args.kwargs["prompt"]
    assert "North 4/4/4/4/4/4/3/3." in prompt
    assert "they govern" in prompt


def test_a_section_with_no_earlier_stages_says_nothing_about_them(client_for_app):
    api_client, mock_llm = client_for_app
    mock_llm.generate_with_meta = AsyncMock(return_value=("Text.", {}, "stop"))
    api_client.post("/api/generate-section-prose", json={"inputs": _basic_inputs_dict(), "outline": [{"id": "s1", "title": "Body", "abstract": "b"}], "section_index": 0})
    assert "they govern" not in mock_llm.generate_with_meta.call_args.kwargs["prompt"]


def test_a_section_that_was_already_complete_adds_nothing(client_for_app):
    api_client, mock_llm = client_for_app
    mock_llm.generate_with_meta = AsyncMock(return_value=("SECTION ALREADY COMPLETE", {}, "stop"))
    r = api_client.post("/api/generate-section-prose", json={
        "inputs": _basic_inputs_dict(),
        "outline": [{"id": "s1", "title": "Body", "abstract": "b"}],
        "section_index": 0,
        "continuation": {"text_so_far": "It ends here without a stop"},
    })
    assert r.json() == {"content": "", "finish_reason": "stop", "unchanged": False}
    assert "It stops at the end of a sentence" in mock_llm.generate_with_meta.call_args.kwargs["prompt"]


def test_generate_section_prose_rejects_out_of_range_index(client_for_app):
    api_client, _ = client_for_app
    r = api_client.post("/api/generate-section-prose", json={
        "inputs": _basic_inputs_dict(),
        "outline": [{"id": "s1", "title": "Body", "abstract": "b"}],
        "section_index": 4,
    })
    assert r.status_code == 400


def test_generate_section_prose_accepts_records(client_for_app):
    api_client, mock_llm = client_for_app
    captured = {}

    async def _capture(**kwargs):
        captured.update(kwargs)
        return ("prose", {}, "stop")

    mock_llm.generate_with_meta = _capture
    r = api_client.post("/api/generate-section-prose", json={
        "inputs": _basic_inputs_dict(),
        "outline": [
            {"id": "s1", "title": "Intro", "abstract": "a"},
            {"id": "s2", "title": "Body", "abstract": "b"},
        ],
        "section_index": 1,
        "records": [{
            "section_id": "s1", "section_index": 0, "title": "Intro",
            "summary": "RECORD-SUMMARY-MARKER",
            "glossary_terms": [{"term": "GLOSSARY-MARKER", "definition": "d"}],
            "decisions": ["DECISION-MARKER"], "todos": ["TODO-MARKER"],
        }],
    })
    assert r.status_code == 200
    prompt = captured["prompt"]
    for marker in ("RECORD-SUMMARY-MARKER", "GLOSSARY-MARKER", "DECISION-MARKER", "TODO-MARKER"):
        assert marker in prompt


def test_extract_section_record_endpoint(client_for_app):
    api_client, mock_llm = client_for_app
    mock_llm.generate_json = AsyncMock(return_value=(
        {
            "summary": "It set the terms.",
            "glossary_terms": [{"term": "lease", "definition": "A claim that expires."}],
            "decisions": ["Job-based drafting."],
            "todos": ["Cover cancellation."],
        },
        {},
    ))
    r = api_client.post("/api/extract-section-record", json={
        "section_id": "s1", "section_index": 0,
        "section_title": "Foundations", "section_content": "body",
        "existing_terms": ["drain"],
    })
    assert r.status_code == 200
    record = r.json()["record"]
    assert record["summary"] == "It set the terms."
    assert record["glossary_terms"][0]["term"] == "lease"
    assert record["section_id"] == "s1"


def test_extract_section_record_rejects_empty_content(client_for_app):
    api_client, _ = client_for_app
    r = api_client.post("/api/extract-section-record", json={
        "section_id": "s1", "section_index": 0, "section_content": "   ",
    })
    assert r.status_code == 400


# ---------------------------------------------------------------------------
# Truncation detection at the document boundary
# ---------------------------------------------------------------------------

def _finalize_mocks(mock_llm):
    mock_llm.generate_json = AsyncMock(return_value=(
        {
            "alignment": {"score": "High", "explanation": "On target."},
            "clarity": {"score": "High", "explanation": "Clear."},
            "drift": {"score": "Low", "explanation": "Focused."},
            "completeness": {"status": "complete", "reason": ""},
        },
        {},
    ))
    mock_llm.generate = AsyncMock(return_value=("- Suggestion", {}))


def test_finalize_marks_document_incomplete_when_a_section_was_truncated(client_for_app):
    """The evaluator said 'complete'; a section that hit the token limit overrides it.

    This is the bug the hardcoded finish_reason="stop" hid: a document with a
    section cut off mid-sentence was merged and then declared finished.
    """
    api_client, mock_llm = client_for_app
    _finalize_mocks(mock_llm)

    r = api_client.post("/api/finalize-long-form", json={
        "inputs": _basic_inputs_dict(),
        "merged_content": "Merged document.",
        "outline": [
            {"id": "s1", "title": "A", "abstract": "a", "status": "complete",
             "content": "x", "finish_reason": "stop"},
            {"id": "s2", "title": "B", "abstract": "b", "status": "complete",
             "content": "y", "finish_reason": "length"},
        ],
        "iteration_number": 1,
        "iteration_history": [],
    })
    assert r.status_code == 200
    assert r.json()["iteration"]["evaluation"]["completeness"]["status"] == "incomplete"


def test_finalize_stays_complete_when_no_section_was_truncated(client_for_app):
    api_client, mock_llm = client_for_app
    _finalize_mocks(mock_llm)

    r = api_client.post("/api/finalize-long-form", json={
        "inputs": _basic_inputs_dict(),
        "merged_content": "Merged document.",
        "outline": [
            {"id": "s1", "title": "A", "abstract": "a", "status": "complete",
             "content": "x", "finish_reason": "stop"},
        ],
        "iteration_number": 1,
        "iteration_history": [],
    })
    assert r.status_code == 200
    assert r.json()["iteration"]["evaluation"]["completeness"]["status"] == "complete"


# ---------------------------------------------------------------------------
# PM-04: a section must not outlive the function that asked for it
# ---------------------------------------------------------------------------

def test_section_prose_turns_the_callers_budget_into_a_deadline(client_for_app):
    """Without a deadline the provider retry ladder (3 x 55s) outlived the
    drain's function, which was killed mid-call and lost paid-for prose."""
    import time

    api_client, mock_llm = client_for_app
    mock_llm.generate_with_meta = AsyncMock(return_value=("Section prose.", {}, "stop"))

    before = time.monotonic()
    r = api_client.post("/api/generate-section-prose", json={
        "inputs": _basic_inputs_dict(),
        "outline": [{"id": "s1", "title": "Body", "abstract": "b"}],
        "section_index": 0,
        "budget_seconds": 120,
    })
    assert r.status_code == 200
    deadline = mock_llm.generate_with_meta.await_args.kwargs["deadline"]
    assert before + 119 < deadline <= time.monotonic() + 120


def test_section_prose_without_a_budget_keeps_the_old_behaviour(client_for_app):
    api_client, mock_llm = client_for_app
    mock_llm.generate_with_meta = AsyncMock(return_value=("Section prose.", {}, "stop"))
    api_client.post("/api/generate-section-prose", json={
        "inputs": _basic_inputs_dict(),
        "outline": [{"id": "s1", "title": "Body", "abstract": "b"}],
        "section_index": 0,
    })
    assert mock_llm.generate_with_meta.await_args.kwargs["deadline"] is None


def test_running_out_of_budget_is_reported_as_function_timeout(client_for_app):
    """The drain reads this code and hands the job back without spending an attempt."""
    from promptmaster.llm_client import OpenRouterDeadlineError

    api_client, mock_llm = client_for_app
    mock_llm.generate_with_meta = AsyncMock(side_effect=OpenRouterDeadlineError("out of time"))
    r = api_client.post("/api/generate-section-prose", json={
        "inputs": _basic_inputs_dict(),
        "outline": [{"id": "s1", "title": "Body", "abstract": "b"}],
        "section_index": 0,
        "budget_seconds": 5,
    })
    assert r.status_code == 502
    assert r.json()["detail"]["code"] == "function_timeout"


def test_record_extraction_also_honours_the_budget(client_for_app):
    api_client, mock_llm = client_for_app
    mock_llm.generate_json = AsyncMock(return_value=({"summary": "s"}, {}))
    api_client.post("/api/extract-section-record", json={
        "section_id": "s1",
        "section_index": 0,
        "section_content": "Some prose.",
        "budget_seconds": 30,
    })
    assert mock_llm.generate_json.await_args.kwargs["deadline"] is not None


def test_section_prose_with_a_revision_brief_rewrites_the_existing_text(client_for_app):
    """Revision and Editing work on the chapter as written, with the findings the
    user accepted — not a fresh draft from the outline abstract."""
    api_client, mock_llm = client_for_app
    captured = {}

    async def _capture(**kwargs):
        captured.update(kwargs)
        return ("revised prose", {}, "stop")

    mock_llm.generate_with_meta = _capture
    r = api_client.post("/api/generate-section-prose", json={
        "inputs": _basic_inputs_dict(),
        "outline": [
            {"id": "s1", "title": "Intro", "abstract": "ABSTRACT-MARKER"},
            {"id": "s2", "title": "Body", "abstract": "b"},
        ],
        "section_index": 0,
        "revision": {
            "stage_label": "Revision",
            "instruction": "BRIEF-MARKER apply the accepted findings",
            "notes": "- FINDING-MARKER: the term 'control' is used two ways",
            "current_content": "CURRENT-TEXT-MARKER The chapter as drafted.",
        },
    })
    assert r.status_code == 200
    assert r.json()["content"] == "revised prose"
    prompt = captured["prompt"]
    for marker in ("BRIEF-MARKER", "FINDING-MARKER", "CURRENT-TEXT-MARKER"):
        assert marker in prompt
    assert "apply only the ones that concern this section" in prompt
    assert "Return the whole section as it should now read" in prompt
    # A rewrite is not a first draft: the drafting instruction is not sent.
    assert "WRITE SECTION 1" not in prompt


def test_a_revision_reads_the_latest_saved_record_and_it_wins(client_for_app):
    """C9 (9 Oct, production replay): Experiment was repaired to show the induction
    proofs worked by hand, and Revision kept Results' "not run" because the section
    was only ever shown the outline's older copy. The current record is sent, and
    the prompt says it wins where the section disagrees."""
    api_client, mock_llm = client_for_app
    captured = {}

    async def _capture(**kwargs):
        captured.update(kwargs)
        return ("revised", {}, "stop")

    mock_llm.generate_with_meta = _capture
    body = {
        "inputs": _basic_inputs_dict(),
        "outline": [{"id": "results", "title": "Results", "abstract": "Experiment: induction step [status: not_run]"}],
        "section_index": 0,
        "revision": {
            "stage_label": "Revision", "instruction": "apply", "notes": "",
            "current_content": "The induction step was not run.",
            "record": "Experiment or investigation: Cycle 3 induction step RECORD-MARKER [status: worked_by_hand]",
        },
    }
    assert api_client.post("/api/generate-section-prose", json=body).status_code == 200
    prompt = captured["prompt"]
    assert "THE SAVED RECORD THIS SECTION REPORTS" in prompt and "RECORD-MARKER" in prompt
    assert "this record or an accepted project fact shows it was done, correct the" in prompt
    assert prompt.index("RECORD-MARKER") < prompt.index("THE CURRENT TEXT OF SECTION")

    body["revision"]["record"] = ""
    api_client.post("/api/generate-section-prose", json=body)
    assert "THE SAVED RECORD THIS SECTION REPORTS" not in captured["prompt"]


def test_section_prose_without_a_revision_is_still_a_first_draft(client_for_app):
    api_client, mock_llm = client_for_app
    captured = {}

    async def _capture(**kwargs):
        captured.update(kwargs)
        return ("prose", {}, "stop")

    mock_llm.generate_with_meta = _capture
    api_client.post("/api/generate-section-prose", json={
        "inputs": _basic_inputs_dict(),
        "outline": [{"id": "s1", "title": "Intro", "abstract": "a"}],
        "section_index": 0,
    })
    assert "WRITE SECTION 1: Intro" in captured["prompt"]


def test_section_prose_carries_the_stage_hint_into_the_prompt(client_for_app):
    api_client, mock_client = client_for_app
    mock_client.generate_with_meta = AsyncMock(return_value=("Prose.", {}, "stop"))
    api_client.post("/api/generate-section-prose", json={
        "inputs": {"objective": "A book about lions", "audience": "General", "mode": "architect"},
        "outline": [{"id": "s1", "title": "Habitat", "abstract": "Where lions live."}],
        "section_index": 0,
        "stage_hint": "Stay inside that abstract.",
    })
    call = mock_client.generate_with_meta.call_args
    system = call.kwargs.get("system") or call.args[1]
    assert "THIS STAGE:\nStay inside that abstract." in system
    assert "You do not write final prose" not in system


def test_a_leading_process_note_is_not_kept_in_a_section(client_for_app):
    """9 Oct, production replay: every chapter began "I followed the saved record …;
    I set aside …" — the precedence rule's line for a reply, not for the work."""
    api_client, mock_llm = client_for_app

    async def _note(**kwargs):
        return ("I followed the saved record over the earlier draft; I set aside the old wording.\n\nThe first run was carried out by hand.", {}, "stop")

    mock_llm.generate_with_meta = _note
    r = api_client.post("/api/generate-section-prose", json={
        "inputs": _basic_inputs_dict(),
        "outline": [{"id": "s1", "title": "Results", "abstract": "a"}],
        "section_index": 0,
    })
    assert r.json()["content"] == "The first run was carried out by hand."


def test_strip_process_note_leaves_ordinary_prose_alone():
    from promptmaster.long_form import strip_process_note
    text = "Followers of the method set aside nothing.\nThe proof holds."
    assert strip_process_note("The proof holds. I followed the method and set aside nothing.") == "The proof holds. I followed the method and set aside nothing."
    assert strip_process_note("Followed the original objective and saved record; set aside unrequested improvement.\nBody.") == "Body."
    assert strip_process_note(text) == text


def test_regenerating_a_plan_keeps_the_chapters_it_is_told_exist(client_for_app):
    """7 Nov, production: all eight documents were detached by a regenerate."""
    api_client, mock_llm = client_for_app
    mock_llm.generate_json = AsyncMock(return_value=({"outline": [
        {"id": "s1", "title": "Brief, revised", "abstract": "Now $58,000."},
        {"id": "s1", "title": "Duplicate", "abstract": "x"},
        {"id": "made-up", "title": "New", "abstract": "y"},
        {"title": "Also new", "abstract": "z"},
    ]}, {}))
    r = api_client.post("/api/generate-outline", json={
        "inputs": _basic_inputs_dict(), "suggested_section_count": 4,
        "existing": [{"id": "s1", "title": "Brief", "abstract": "Now $60,000."}, {"id": "s2", "title": "Plan", "abstract": "p"}],
    })
    assert r.status_code == 200
    ids = [s["id"] for s in r.json()["outline"]]
    assert ids[0] == "s1"
    assert "s1" not in ids[1:] and "made-up" not in ids and "s2" not in ids
    prompt = mock_llm.generate_json.call_args.kwargs["prompt"]
    assert "id s1: Brief" in prompt
    assert "Keep each one whose subject still belongs" in prompt


def test_a_first_outline_is_asked_for_as_before(client_for_app):
    api_client, mock_llm = client_for_app
    mock_llm.generate_json = AsyncMock(return_value=({"outline": [{"title": "One", "abstract": "a"}]}, {}))
    api_client.post("/api/generate-outline", json={"inputs": _basic_inputs_dict(), "suggested_section_count": 3})
    prompt = mock_llm.generate_json.call_args.kwargs["prompt"]
    assert "EXISTING CHAPTERS" not in prompt
    assert '{"title": string, "abstract": string}' in prompt


def test_a_plan_follows_the_earlier_stages_it_is_given(client_for_app):
    """1 Dec second pass, a book retest: the chapter plan was written from the brief alone and told a
    different story from the approved Outline stage before it."""
    api_client, mock_llm = client_for_app
    mock_llm.generate_json = AsyncMock(return_value=({"outline": [{"title": "Pebble's Job", "abstract": "a"}]}, {}))
    governing = "### Outline\nChapter 1: Pebble's Job. Chapter 2: The Fog. Chapter 3: Home."
    r = api_client.post("/api/generate-outline", json={"inputs": _basic_inputs_dict(), "suggested_section_count": 3, "governing": governing})
    assert r.status_code == 200
    prompt = mock_llm.generate_json.call_args.kwargs["prompt"]
    assert "THE EARLIER STAGES" in prompt
    assert "Chapter 2: The Fog" in prompt
    assert "Never plan different ones" in prompt


def test_a_plan_with_no_earlier_stages_says_nothing_of_them(client_for_app):
    api_client, mock_llm = client_for_app
    mock_llm.generate_json = AsyncMock(return_value=({"outline": [{"title": "One", "abstract": "a"}]}, {}))
    api_client.post("/api/generate-outline", json={"inputs": _basic_inputs_dict(), "suggested_section_count": 3})
    assert "THE EARLIER STAGES" not in mock_llm.generate_json.call_args.kwargs["prompt"]


def test_a_plan_is_revised_with_every_chapter_and_id_kept(client_for_app):
    """7 Nov, production: a sponsor's change reopened the outline and Go could not repair it."""
    api_client, mock_llm = client_for_app
    mock_llm.generate_json = AsyncMock(return_value=({"items": [
        {"id": "s1", "title": "Brief", "abstract": "Now $58,000."},
        {"id": "invented", "title": "New chapter", "abstract": "x"},
    ], "restructure": ""}, {}))
    r = api_client.post("/api/revise-outline", json={
        "inputs": _basic_inputs_dict(),
        "items": [{"id": "s1", "title": "Brief", "abstract": "Now $60,000."}, {"id": "s2", "title": "Plan", "abstract": "Stays."}],
        "reason": "The budget moved to $58,000.",
    })
    assert r.status_code == 200
    assert r.json()["items"] == [
        {"id": "s1", "title": "Brief", "abstract": "Now $58,000."},
        {"id": "s2", "title": "Plan", "abstract": "Stays."},
    ]
    prompt = mock_llm.generate_json.call_args.kwargs["prompt"]
    assert "The budget moved to $58,000." in prompt and "id s2: Plan" in prompt


def test_a_plan_that_must_change_shape_says_so(client_for_app):
    api_client, mock_llm = client_for_app
    mock_llm.generate_json = AsyncMock(return_value=({"items": [], "restructure": "A ninth document is needed."}, {}))
    r = api_client.post("/api/revise-outline", json={"inputs": _basic_inputs_dict(), "items": [{"id": "s1", "title": "A", "abstract": "a"}], "reason": "x"})
    assert r.json()["restructure"] == "A ninth document is needed."
    assert r.json()["items"] == [{"id": "s1", "title": "A", "abstract": "a"}]

