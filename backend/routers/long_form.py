"""Long-form document orchestration endpoints.

All stateless. The backend owns no Supabase client and no job state: the drain
(a Next.js route handler holding the service-role key) reads the outline and
continuity records, calls these endpoints for generation only, and writes the
results back itself.

- POST /api/detect-long-form        — classifier (1 LLM call)
- POST /api/generate-outline        — outline generator (1 LLM call)
- POST /api/generate-section        — legacy: section + snapshot welded (2 LLM calls)
- POST /api/generate-section-prose  — just the prose (1 LLM call)
- POST /api/extract-section-record  — just the FR-06 record (1 LLM call)
- POST /api/finalize-long-form      — eval + suggestions + summary on merged content (3 parallel calls)

/api/generate-section is the pair of calls the two endpoints below split apart.
The split is the whole point of FR-05: the drain commits the prose the instant
it returns, so a function timeout during extraction costs one cheap call rather
than a section the user has already paid for.
"""

from __future__ import annotations

import time

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field

from promptmaster.web_search import WebAccess, with_web
from deps import get_client
from promptmaster.catchphrases import without_repeated_catchphrases
from promptmaster.errors import PRESERVED_NOTHING_WRITTEN, preserved_sections
from promptmaster.limits import (
    MAX_CONTENT_CHARS,
    MAX_DOCUMENT_CHARS,
    MAX_GLOSSARY_TERMS,
    MAX_INSTRUCTION_CHARS,
    MAX_ITERATION_HISTORY,
    MAX_MODEL_SLUG_CHARS,
    MAX_OUTLINE_SECTIONS,
    MAX_SECTION_COUNT,
    MAX_SECTION_RECORDS,
    MIN_SECTION_COUNT,
)
from promptmaster.llm_client import OpenRouterClient, OpenRouterError
from promptmaster.long_form import (
    detect_long_form,
    extract_section_record,
    generate_outline,
    generate_section,
    generate_section_prose,
    revise_outline,
)
from promptmaster.schemas import (
    ContinuitySnapshot,
    DetectLongFormResponse,
    ExtractSectionRecordResponse,
    GenerateOutlineResponse,
    GenerateSectionProseResponse,
    OutlineItem,
    SectionContinuation,
    SectionRevisionBrief,
    GenerateSectionResponse,
    Iteration,
    OutlineSection,
    PMInput,
    SectionRecord,
)
from promptmaster.session_context import _label_trigger
from routers._errors import llm_http_error
from routers._pipeline import build_iteration_with_full_pipeline

# Reuse the existing IterationFromConversationResponse shape
from routers.conversation import IterationFromConversationResponse

router = APIRouter(prefix="/api", tags=["long_form"])


# -------- request bodies --------

#: FR-18. Applied to every `model` field below rather than left unbounded: the
#: slug is echoed into an outbound provider payload and into our own logs, and
#: neither should accept an arbitrary-length string from a client.
ModelField = Field(default="", max_length=MAX_MODEL_SLUG_CHARS)


class DetectRequest(BaseModel):
    inputs: PMInput
    model: str = ModelField


class GenerateOutlineRequest(BaseModel):
    inputs: PMInput
    #: FR-18, and the field `promptmaster/limits.py` was written for. This was
    #: `int = 8` with no upper bound, so `{"suggested_section_count": 500}` was
    #: a well-formed request: 500 sections, ~1000 paid LLM calls, drained one
    #: at a time until the OpenRouter account was empty. `le=` turns that into
    #: a 422 that costs nothing — rejected before a single token is generated.
    suggested_section_count: int = Field(
        default=8, ge=MIN_SECTION_COUNT, le=MAX_SECTION_COUNT
    )
    model: str = ModelField
    #: The chapters as they stand, when a plan is regenerated: kept ones keep their ids.
    existing: list[OutlineItem] = Field(default=[], max_length=MAX_OUTLINE_SECTIONS)
    #: The project's Web access switch (22 Oct): on, this searches the web
    #: first when the work needs outside facts.
    web_access: WebAccess = "off"
    #: The stages after this plan, by label: what they do is not a section (5 Nov).
    later_stages: list[str] = Field(default_factory=list, max_length=40)
    #: The earlier stages' current text (1 Dec second pass, a book retest): the plan follows them.
    governing: str = Field(default="", max_length=20_000)
    #: The stage's own minimum number of sections (12 Dec): a one-chapter brief is split into its parts.
    min_sections: int = Field(default=0, ge=0, le=MAX_SECTION_COUNT)


class GenerateSectionRequest(BaseModel):
    inputs: PMInput
    outline: list[OutlineSection] = Field(..., max_length=MAX_OUTLINE_SECTIONS)
    section_index: int = Field(..., ge=0, le=MAX_OUTLINE_SECTIONS)
    prior_snapshot: ContinuitySnapshot | None = None
    prev_section_content: str = Field(default="", max_length=MAX_CONTENT_CHARS)
    model: str = ModelField


class GenerateSectionProseRequest(BaseModel):
    inputs: PMInput
    outline: list[OutlineSection] = Field(..., max_length=MAX_OUTLINE_SECTIONS)
    section_index: int = Field(..., ge=0, le=MAX_OUTLINE_SECTIONS)
    #: FR-06 records. Preferred over prior_snapshot; both are optional so the
    #: first section of a document sends neither.
    records: list[SectionRecord] = Field(default=[], max_length=MAX_SECTION_RECORDS)
    prior_snapshot: ContinuitySnapshot | None = None
    prev_section_content: str = Field(default="", max_length=MAX_CONTENT_CHARS)
    model: str = ModelField
    #: Wall-clock seconds the caller can wait (PM-04). The drain sends what is
    #: left of its function budget so the provider retry ladder stops in time
    #: and reports `function_timeout` — which the drain treats as "hand the job
    #: back" — instead of being killed mid-call, losing prose that was already
    #: paid for, and burning one of the job's three attempts.
    budget_seconds: float | None = Field(default=None, gt=0, le=780)
    #: Set by the Revision and Editing stages: rewrite the existing section.
    revision: SectionRevisionBrief | None = None
    #: Set when the section was cut off at the length limit: carry it on.
    continuation: SectionContinuation | None = None
    #: The earlier stages' current text, read when the job runs: it governs.
    governing: str = Field(default="", max_length=20_000)
    #: The long-form stage's own `entry_prompt_hint` — how this workflow wants
    #: a section written. It never reached the chapter prompt before 2026-10-03.
    stage_hint: str = Field(default="", max_length=MAX_INSTRUCTION_CHARS)


class ExtractSectionRecordRequest(BaseModel):
    section_id: str = Field(..., max_length=200)
    section_index: int = Field(..., ge=0, le=MAX_OUTLINE_SECTIONS)
    section_title: str = Field(default="", max_length=1_000)
    section_content: str = Field(..., max_length=MAX_CONTENT_CHARS)
    #: Term names only — definitions are not resent, which is what keeps this
    #: call's input constant as the glossary grows.
    existing_terms: list[str] = Field(default=[], max_length=MAX_GLOSSARY_TERMS)
    model: str = ModelField
    #: See GenerateSectionProseRequest.budget_seconds.
    budget_seconds: float | None = Field(default=None, gt=0, le=780)


def _deadline(budget_seconds: float | None) -> float | None:
    return time.monotonic() + budget_seconds if budget_seconds else None


class FinalizeLongFormRequest(BaseModel):
    inputs: PMInput
    #: The whole merged document, so this gets the document-scale bound rather
    #: than the per-section one.
    merged_content: str = Field(..., max_length=MAX_DOCUMENT_CHARS)
    outline: list[OutlineSection] = Field(..., max_length=MAX_OUTLINE_SECTIONS)
    iteration_number: int = Field(..., ge=1, le=10_000)
    iteration_history: list[Iteration] = Field(default=[], max_length=MAX_ITERATION_HISTORY)
    #: Worst finish_reason across the sections. Hardcoding "stop" here defeated
    #: truncation detection for the whole document: a section that hit the token
    #: limit was merged in and then declared complete.
    finish_reason: str = Field(default="", max_length=100)
    model: str = ModelField


def _document_finish_reason(req: FinalizeLongFormRequest) -> str:
    """The document is truncated if ANY of its sections was.

    This used to be the literal string "stop", which meant the completeness
    override in _pipeline (finish_reason == "length" -> incomplete) could never
    fire for a long-form document: a section cut off mid-sentence was merged in
    and the finished document was then scored as complete. An explicit request
    value wins; otherwise it is derived from the sections that were actually
    written, which is the information the caller already has.
    """
    if req.finish_reason:
        return req.finish_reason
    if any(s.finish_reason == "length" for s in req.outline):
        return "length"
    return "stop"


# -------- endpoints --------

@router.post("/detect-long-form", response_model=DetectLongFormResponse)
async def api_detect_long_form(
    req: DetectRequest,
    client: OpenRouterClient = Depends(get_client),
):
    # Defensive try/except matches the sibling-router pattern (e.g. continuation.py).
    # detect_long_form currently swallows all exceptions and returns a safe default,
    # so this never fires today — kept for consistency and future-proofing.
    try:
        return await detect_long_form(client=client, model=req.model or None, inputs=req.inputs)
    except OpenRouterError as e:
        raise llm_http_error(e, PRESERVED_NOTHING_WRITTEN)


@router.post("/generate-outline", response_model=GenerateOutlineResponse)
async def api_generate_outline(
    req: GenerateOutlineRequest,
    client: OpenRouterClient = Depends(get_client),
):
    try:
        inputs, web = await with_web(
            client, req.model or None, req.inputs, req.web_access,
            task=f"Outline the work: {req.inputs.objective[:1_000]}",
            current="",
        )
        outline = await generate_outline(
            client=client,
            model=req.model or None,
            inputs=inputs,
            suggested_section_count=req.suggested_section_count,
            later_stages=req.later_stages,
            existing=req.existing,
            governing=req.governing,
            min_sections=req.min_sections,
        )
        return GenerateOutlineResponse(outline=outline, **dict(web))
    except (OpenRouterError, ValueError) as e:
        raise llm_http_error(e, PRESERVED_NOTHING_WRITTEN)


class ReviseOutlineRequest(BaseModel):
    inputs: PMInput
    items: list[OutlineItem] = Field(..., min_length=1, max_length=MAX_OUTLINE_SECTIONS)
    reason: str = Field(..., min_length=1, max_length=MAX_INSTRUCTION_CHARS)
    governing: str = Field(default="", max_length=20_000)
    model: str = ModelField


class ReviseOutlineResponse(BaseModel):
    items: list[OutlineItem]
    #: Set when the change means chapters have to be added or removed: the user's call.
    restructure: str = ""


@router.post("/revise-outline", response_model=ReviseOutlineResponse)
async def api_revise_outline(req: ReviseOutlineRequest, client: OpenRouterClient = Depends(get_client)):
    """Carry a change into a chapter plan, keeping every chapter and its id. 1 LLM call; saves nothing."""
    try:
        items, restructure = await revise_outline(client, req.model or None, req.inputs, req.items, req.reason, req.governing)
    except (OpenRouterError, ValueError) as e:
        raise llm_http_error(e, PRESERVED_NOTHING_WRITTEN)
    return ReviseOutlineResponse(items=items, restructure=restructure)


@router.post("/generate-section", response_model=GenerateSectionResponse)
async def api_generate_section(
    req: GenerateSectionRequest,
    client: OpenRouterClient = Depends(get_client),
):
    """Generate one section + regenerate the rolling continuity snapshot.

    Only OpenRouterError is expected; anything else is a programmer error
    and propagates as a 500.
    """
    if req.section_index < 0 or req.section_index >= len(req.outline):
        raise HTTPException(status_code=400, detail=f"section_index {req.section_index} out of range")
    try:
        return await generate_section(
            client=client,
            model=req.model or None,
            inputs=req.inputs,
            outline=req.outline,
            section_index=req.section_index,
            prior_snapshot=req.prior_snapshot,
            prev_section_content=req.prev_section_content,
        )
    except OpenRouterError as e:
        # The canonical FR-16 case: a book six sections in. `section_index` is
        # how many are already written, so the message can name them.
        raise llm_http_error(
            e, preserved_sections(req.section_index, len(req.outline)) or PRESERVED_NOTHING_WRITTEN
        )


@router.post("/finalize-long-form", response_model=IterationFromConversationResponse)
async def api_finalize_long_form(
    req: FinalizeLongFormRequest,
    client: OpenRouterClient = Depends(get_client),
):
    """Run eval + suggestions + summary on the pre-generated merged document.

    The merged content comes from the frontend (sum of all section.content).
    No regeneration here — just the pipeline pass.
    """
    if not req.merged_content.strip():
        raise HTTPException(status_code=400, detail="merged_content is empty")

    # Synthetic system/prompt text for the iteration record
    system_text = f"Long-form document with {len(req.outline)} sections."
    prompt_text = req.inputs.objective

    # active_iteration must exist for build_iteration_with_full_pipeline; use the last
    # iteration in history if any, else a synthetic initial iteration so the summary call
    # has a coherent "before" state to compare against.
    active = req.iteration_history[-1] if req.iteration_history else Iteration(
        iteration_number=1,
        prompt_sent="",
        system_prompt_used="",
        output="(no prior iteration — first long-form finalize)",
        mode=req.inputs.mode,
        evaluation=None,
        trigger_source="initial",
    )

    try:
        iteration, suggestions = await build_iteration_with_full_pipeline(
            client=client,
            model=req.model or None,
            inputs=req.inputs,
            output=req.merged_content,
            iteration_number=req.iteration_number,
            system_text=system_text,
            prompt_text=prompt_text,
            trigger_source="long_form_finalize",
            active_iteration=active,
            chat_history=[],
            iteration_history=req.iteration_history,
            user_action_label=_label_trigger("long_form_finalize"),
            finish_reason=_document_finish_reason(req),
        )
        return IterationFromConversationResponse(iteration=iteration, suggestions=suggestions)
    except OpenRouterError as e:
        raise llm_http_error(e, PRESERVED_NOTHING_WRITTEN)


@router.post("/generate-section-prose", response_model=GenerateSectionProseResponse)
async def api_generate_section_prose(
    req: GenerateSectionProseRequest,
    client: OpenRouterClient = Depends(get_client),
):
    """Write one section and return it. No continuity work, no persistence.

    Kept deliberately narrow so the caller can commit the result before doing
    anything else with it.
    """
    if req.section_index < 0 or req.section_index >= len(req.outline):
        raise HTTPException(status_code=400, detail=f"section_index {req.section_index} out of range")
    try:
        written = await generate_section_prose(
            client=client,
            model=req.model or None,
            inputs=req.inputs,
            outline=req.outline,
            section_index=req.section_index,
            prior_snapshot=req.prior_snapshot,
            prev_section_content=req.prev_section_content,
            records=req.records or None,
            deadline=_deadline(req.budget_seconds),
            revision=req.revision,
            stage_hint=req.stage_hint,
            continuation=req.continuation,
            governing=req.governing,
        )
    except OpenRouterError as e:
        raise llm_http_error(
            e, preserved_sections(req.section_index, len(req.outline)) or PRESERVED_NOTHING_WRITTEN
        )
    if written.unchanged:
        return written
    # 28 Oct: a catchphrase the previous chapter used is not used again here.
    written.content = without_repeated_catchphrases(written.content, [req.prev_section_content])
    return written


@router.post("/extract-section-record", response_model=ExtractSectionRecordResponse)
async def api_extract_section_record(
    req: ExtractSectionRecordRequest,
    client: OpenRouterClient = Depends(get_client),
):
    """Extract the FR-06 continuity record for one already-written section."""
    if not req.section_content.strip():
        raise HTTPException(status_code=400, detail="section_content is empty")
    try:
        record = await extract_section_record(
            client=client,
            model=req.model or None,
            section_id=req.section_id,
            section_index=req.section_index,
            section_title=req.section_title,
            section_content=req.section_content,
            existing_terms=req.existing_terms,
            deadline=_deadline(req.budget_seconds),
        )
        return ExtractSectionRecordResponse(record=record)
    except OpenRouterError as e:
        raise llm_http_error(e, PRESERVED_NOTHING_WRITTEN)
