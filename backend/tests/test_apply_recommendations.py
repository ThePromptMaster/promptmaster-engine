"""/api/apply-recommendations — FR-09's one-call apply path.

Two things are worth testing here and neither needs a model:

1. That it is **one** call and not the four-call iteration pipeline. The
   pipeline scores against `inputs.objective`, which is the wrong bar for a
   stage artifact and discards three results into the bargain.
2. That the combined instruction crosses the language boundary **byte
   identically**. The frontend renders the block the user approves in the
   preview dialog; the backend splices the block into the prompt. FR-15 asks
   for "the combined instruction is visible", and that claim is only true if
   those two strings are the same one. Both sides hardcode the same literal, so
   changing either alone fails.
"""

from __future__ import annotations

import inspect
from unittest.mock import AsyncMock

from fastapi.testclient import TestClient

from deps import get_client
from main import app
from promptmaster.audit_findings import _format_findings_block
from promptmaster.schemas import AuditFinding
from routers import audit as audit_router_module


# The literal `frontend/src/lib/workflow/combine.test.ts` asserts against.
COMBINED_FIXTURE = (
    "- [realignment] Cut the vendor comparison → Remove every named vendor and "
    "restate the comparison in generic terms.\n"
    "- [fix] Name the audience in the opening → Say who this is for in the "
    "first paragraph."
)

# The recommendation rows, cast to the AuditFinding shape the frontend sends:
# {id: category-key, category: kind, summary: title, suggested_change: instruction}.
CAST_RECOMMENDATIONS = [
    AuditFinding(
        id="evaluation:draft:r1",
        category="realignment",
        summary="Cut the vendor comparison",
        suggested_change=(
            "Remove every named vendor and restate the comparison in generic terms."
        ),
    ),
    AuditFinding(
        id="evaluation:draft:r2",
        category="fix",
        summary="Name the audience in the opening",
        suggested_change="Say who this is for in the first paragraph.",
    ),
]


# --- FR-15: the visible instruction is the sent instruction -------------------


def test_findings_block_matches_the_frontend_literal():
    """The equality FR-15's acceptance criterion rests on, asserted without a model."""
    assert _format_findings_block(CAST_RECOMMENDATIONS) == COMBINED_FIXTURE


def test_empty_selection_matches_the_frontend_fallback():
    assert _format_findings_block([]) == "(no findings selected)"


def test_the_block_reaches_the_prompt_verbatim(basic_inputs):
    from promptmaster.audit_findings import build_apply_audit_prompt
    from promptmaster.schemas import Iteration

    _system, prompt = build_apply_audit_prompt(
        inputs=basic_inputs,
        source_iteration=Iteration(
            iteration_number=1, prompt_sent="", output="A draft.", mode=basic_inputs.mode
        ),
        findings=CAST_RECOMMENDATIONS,
        iterations=[],
    )
    # Not "contains each line" — the whole block, unbroken, exactly as shown.
    assert COMBINED_FIXTURE in prompt


# --- shape --------------------------------------------------------------------


def test_router_registers_the_endpoint():
    paths = [r.path for r in audit_router_module.router.routes]
    assert "/api/apply-recommendations" in paths


def test_request_takes_content_not_a_fabricated_iteration():
    fields = audit_router_module.ApplyRecommendationsRequest.model_fields
    for required in ("inputs", "content", "findings", "model"):
        assert required in fields, f"missing field: {required}"
    # The workspace holds ArtifactVersion rows, which have no iteration number
    # and no evaluation. Demanding one would be inventing provenance.
    assert "source_iteration" not in fields


def test_response_carries_the_instruction_for_fr10_provenance():
    fields = audit_router_module.ApplyRecommendationsResponse.model_fields
    for required in ("content", "instruction", "finish_reason"):
        assert required in fields


# --- one call, and the right prompt ------------------------------------------


def test_endpoint_reuses_the_existing_prompt_builder():
    src = inspect.getsource(audit_router_module.api_apply_recommendations)
    assert "build_apply_audit_prompt" in src


def test_endpoint_does_not_run_the_four_call_pipeline():
    src = inspect.getsource(audit_router_module.api_apply_recommendations)
    assert "build_iteration_with_full_pipeline" not in src


def test_endpoint_makes_exactly_one_llm_call(basic_inputs):
    client = AsyncMock()
    client.generate_with_meta = AsyncMock(return_value=("A revised draft.", {}, "stop"))
    app.dependency_overrides[get_client] = lambda: client

    try:
        response = TestClient(app).post(
            "/api/apply-recommendations",
            json={
                "inputs": basic_inputs.model_dump(),
                "content": "A draft naming three vendors.",
                "findings": [f.model_dump() for f in CAST_RECOMMENDATIONS],
            },
        )
    finally:
        app.dependency_overrides.pop(get_client, None)

    assert response.status_code == 200
    body = response.json()
    assert body["content"] == "A revised draft."
    assert body["instruction"] == COMBINED_FIXTURE
    assert body["finish_reason"] == "stop"

    # The whole cost argument for this endpoint existing.
    assert client.generate_with_meta.await_count == 1
    assert client.generate_json.await_count == 0


def test_the_artifact_content_is_what_gets_revised(basic_inputs):
    client = AsyncMock()
    client.generate_with_meta = AsyncMock(return_value=("Revised.", {}, "stop"))
    app.dependency_overrides[get_client] = lambda: client

    try:
        TestClient(app).post(
            "/api/apply-recommendations",
            json={
                "inputs": basic_inputs.model_dump(),
                "content": "THE ARTIFACT AS STORED.",
                "findings": [f.model_dump() for f in CAST_RECOMMENDATIONS],
            },
        )
    finally:
        app.dependency_overrides.pop(get_client, None)

    prompt = client.generate_with_meta.await_args.kwargs["prompt"]
    assert "THE ARTIFACT AS STORED." in prompt
    assert COMBINED_FIXTURE in prompt


def test_llm_failure_surfaces_as_502(basic_inputs):
    from promptmaster.llm_client import OpenRouterError

    client = AsyncMock()
    client.generate_with_meta = AsyncMock(side_effect=OpenRouterError("upstream down"))
    app.dependency_overrides[get_client] = lambda: client

    try:
        response = TestClient(app).post(
            "/api/apply-recommendations",
            json={
                "inputs": basic_inputs.model_dump(),
                "content": "A draft.",
                "findings": [f.model_dump() for f in CAST_RECOMMENDATIONS],
            },
        )
    finally:
        app.dependency_overrides.pop(get_client, None)

    assert response.status_code == 502


def test_a_note_to_the_user_is_taken_off_the_work_and_returned_beside_it(basic_inputs):
    """20 Nov (Sean, warehouse rerun): Go applied a finding that said the draft "does
    not name the conflict to the user", and the final package opened with a paragraph
    addressed to him. The writer now has a place for that note, and a note written
    into the opening anyway comes off in code."""
    from promptmaster.reader_text import USER_NOTE_MARKER, USER_NOTE_RULE

    opening = (
        "One line on a conflict: the stage asks both to apply the accepted findings and to copy the earlier "
        "announcement character for character. I applied i8: I removed both sentences.\n\n"
        "# Readiness package\n\n## Schedule\n\nTwo sessions run."
    )
    for written, note in [
        (f"# Readiness package\n\n## Schedule\n\nTwo sessions run.\n\n{USER_NOTE_MARKER}\nI applied i8.", "I applied i8."),
        (opening, "One line on a conflict"),
    ]:
        client = AsyncMock()
        client.generate_with_meta = AsyncMock(return_value=(written, {}, "stop"))
        app.dependency_overrides[get_client] = lambda: client
        try:
            body = TestClient(app).post(
                "/api/apply-recommendations",
                json={"inputs": basic_inputs.model_dump(), "content": "A draft.", "findings": [f.model_dump() for f in CAST_RECOMMENDATIONS]},
            ).json()
        finally:
            app.dependency_overrides.pop(get_client, None)
        assert body["content"] == "# Readiness package\n\n## Schedule\n\nTwo sessions run."
        assert body["note_to_user"].startswith(note)
        system = client.generate_with_meta.await_args.kwargs["system"]
        assert USER_NOTE_RULE in system
        assert "is answered in your note to the user, never in the work" in system


def test_the_legacy_apply_audit_keeps_its_prompt(basic_inputs):
    from promptmaster.audit_findings import build_apply_audit_prompt
    from promptmaster.reader_text import USER_NOTE_RULE
    from promptmaster.schemas import Iteration

    source = Iteration(iteration_number=1, prompt_sent="", output="x", mode=basic_inputs.mode, trigger_source="applied_audit")
    system, user = build_apply_audit_prompt(basic_inputs, source, CAST_RECOMMENDATIONS, [])
    assert USER_NOTE_RULE not in system and user.endswith("Output only the revised answer text.")


# 6 Dec, a client's Larch Workshop (L-452): the first draft carried into the workflow sat in the Objective
# writer's digest; applying the check's findings sent the Objective text alone, and v2 said "The draft's
# wording is not supplied here."
LARCH_DRAFT = (
    "DRAFT: Internal equipment note, record LW-24\nJob LW-24 needs 16 clamps.\n"
    "On hand: 12 bench clamps and 2 portable clamps, 14 in total.\nShortfall: 2 more clamps are needed to cover the job."
)


def test_the_reviser_reads_the_work_before_its_stage(basic_inputs):
    client = AsyncMock()
    client.generate_with_meta = AsyncMock(return_value=("Revised.", {}, "stop"))
    app.dependency_overrides[get_client] = lambda: client
    digest = {
        "objective": basic_inputs.objective,
        "prior_stages": [{
            "stage_id": "final_equipment_note", "version": 1, "text": LARCH_DRAFT,
            "label": "Final equipment note (the user's first draft, written before this workflow began and carried into it — the existing draft to build on)",
        }],
    }
    try:
        TestClient(app).post(
            "/api/apply-recommendations",
            json={"inputs": basic_inputs.model_dump(), "content": "## Objective\n\nStarting point: the draft.", "findings": [f.model_dump() for f in CAST_RECOMMENDATIONS], "digest": digest},
        )
    finally:
        app.dependency_overrides.pop(get_client, None)

    prompt = client.generate_with_meta.await_args.kwargs["prompt"]
    assert "THE WORK BEFORE THIS STAGE" in prompt
    assert "never write that it is missing, not supplied or not available here" in prompt
    assert LARCH_DRAFT in prompt
    assert prompt.index(LARCH_DRAFT) < prompt.index("PREVIOUS OUTPUT")


def test_no_digest_adds_nothing(basic_inputs):
    from promptmaster.audit_findings import build_apply_audit_prompt
    from promptmaster.schemas import Iteration, StageDigest

    for digest in (None, StageDigest()):
        _s, prompt = build_apply_audit_prompt(
            inputs=basic_inputs, source_iteration=Iteration(iteration_number=1, prompt_sent="", output="A draft.", mode=basic_inputs.mode),
            findings=CAST_RECOMMENDATIONS, iterations=[], digest=digest,
        )
        assert "THE WORK BEFORE THIS STAGE" not in prompt
