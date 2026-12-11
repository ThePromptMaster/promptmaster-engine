"""Stage artifact generation — the one endpoint every stage of every workflow uses.

One route rather than one per stage kind, for the same reason there is one
renderer set rather than one component per workflow: the difference between an
Audience stage and a fact-check stage is data (an instruction and an item
schema), and expressing it as data is what keeps Book and Research on one
engine.
"""

from __future__ import annotations

import asyncio

from typing import Literal

from promptmaster.project_context import highest_source_number
from promptmaster.web_search import WebAccess, strip_unknown_citations, with_web
from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel, Field

from deps import account_owner, get_client, optional_composio
from promptmaster.account_search import allowed_links, with_accounts
from promptmaster.composio_client import Composio
from promptmaster.source_access import without_foreign_links
from promptmaster.catchphrases import without_repeated_catchphrases
from promptmaster.reader_text import split_user_note
from promptmaster.errors import PRESERVED_EVALUATION, PRESERVED_STAGE_VERSIONS
from promptmaster.limits import MAX_INSTRUCTION_CHARS, MAX_WHOLE_TEXT_CHARS
from promptmaster.measured import MAX_LINES as MAX_MEASURED, MeasuredLine
from promptmaster.llm_client import OpenRouterClient, OpenRouterError, resolve_model
from promptmaster.schemas import (
    GenerateStageArtifactResponse,
    Iteration,
    OutlineSection,
    PMInput,
    StageDescriptor,
    StageDigest,
    StageEvaluationResponse,
    StageItem,
    StageItemSchema,
)
from promptmaster.dependent_claims import DependentClaimsRequest, DependentClaimsResponse, dependent_claims
from promptmaster.claim_support import ClaimSupportRequest, ClaimSupportResponse, claim_support
from promptmaster.record_history import MAX_HISTORY_ITEMS
from promptmaster.figures import Figure, extract_figures
from promptmaster.stage import generate_stage_artifact
from routers._errors import llm_http_error
from promptmaster.stage_evaluation import evaluate_stage_artifact, simulated_empty_check
from simulation import simulation_allowed

router = APIRouter(prefix="/api", tags=["stage"])


def _model_used(requested: str, client: OpenRouterClient) -> str:
    """The model a call actually ran on, for FR-10 provenance.

    A project that never picked a model sends "" and the client falls back to
    its default; recording the "" would leave the version unattributable.
    """
    if requested:
        return resolve_model(requested)
    default = getattr(client, "model", "")
    return default if isinstance(default, str) else ""


class GenerateStageArtifactRequest(BaseModel):
    inputs: PMInput
    stage: StageDescriptor
    digest: StageDigest = StageDigest()
    # Present only for list and review stages. Optional rather than required so
    # a template that has not declared a shape still generates something.
    item_schema: StageItemSchema | None = None
    # What the stage already holds, when the user asked to regenerate.
    existing_content: str = ""
    # What to change about it: a revision instruction from the user or Go mode.
    instruction: str = Field(default="", max_length=MAX_INSTRUCTION_CHARS)
    model: str = ""
    #: The project's Web access switch (22 Oct): on, the stage searches the
    #: web first when its work needs outside facts.
    web_access: WebAccess = "off"
    #: The project's "Search my accounts" switch (8 Nov, L-203). Only a draft the
    #: person asked for sends it, never Go, and outlines and chapters don't search.
    account_search: Literal["on", "off"] = "off"
    #: On a check stage: what code counted on the written work it checks (4 Nov).
    measured: list[MeasuredLine] = Field(default_factory=list, max_length=MAX_MEASURED)
    #: One part of a long revision that reports on the rest: the whole document as
    #: it now stands, read-only (5 Nov, a book test).
    whole_text: str = Field(default="", max_length=MAX_WHOLE_TEXT_CHARS)


@router.post("/generate-stage-artifact")
async def api_generate_stage_artifact(
    req: GenerateStageArtifactRequest,
    client: OpenRouterClient = Depends(get_client),
    composio: Composio | None = Depends(optional_composio),
    owner: str | None = Depends(account_owner),
) -> GenerateStageArtifactResponse:
    """Draft one stage's artifact. 1 LLM call.

    Deliberately not the full iteration pipeline: that scores against the
    project objective, which is the wrong question for a stage whose job is to
    produce audience segments, and costs four calls where one will do.
    """
    try:
        own_task = "\n".join(t for t in (req.stage.label, req.stage.entry_prompt_hint) if t.strip())
        web_task = "\n".join(t for t in (req.stage.label, req.stage.entry_prompt_hint, req.instruction) if t.strip())
        if req.inputs.third_party:
            with_items, accounts = await with_accounts(client, composio, owner, req.inputs, req.account_search, task=own_task)
            inputs, web = await with_web(
                client,
                req.model or None,
                with_items,
                req.web_access,
                task=web_task,
                # Go writes instructions too, having read the items: the stage's own words then.
                task_if_held=own_task,
                current=req.existing_content,
            )
        else:
            # 17 Nov (Paul: slower than ChatGPT): with nothing held from the accounts yet, the
            # two lookups do not depend on each other, so they run at once. The web query is
            # written before anything from the accounts is read, as L-200 asks.
            (with_items, accounts), (inputs, web) = await asyncio.gather(
                with_accounts(client, composio, owner, req.inputs, req.account_search, task=own_task),
                with_web(client, req.model or None, req.inputs, req.web_access, task=web_task, task_if_held=own_task, current=req.existing_content),
            )
            if with_items.third_party:
                inputs = inputs.model_copy(update={"third_party": with_items.third_party})
        result = await generate_stage_artifact(
            client=client,
            model=req.model or None,
            inputs=inputs,
            stage=req.stage,
            digest=req.digest,
            item_schema=req.item_schema,
            existing_content=req.existing_content,
            instruction=req.instruction,
            measured=req.measured,
            whole_text=req.whole_text,
        )
    except OpenRouterError as e:
        raise llm_http_error(e, PRESERVED_STAGE_VERSIONS)
    result.model_used = _model_used(req.model, client)
    # A citation to a source not on record points at nothing (20 Oct).
    result.content = strip_unknown_citations(result.content, highest_source_number(inputs.sources))
    # 28 Oct: prose only — a list stage's content is a JSON document.
    if not result.content.lstrip().startswith(("{", "[")):
        # 4 Nov (Sean, Lakeside): what the writer says to the user is its reply,
        # returned beside the work — never saved as the end of the document.
        result.content, result.note_to_user = split_user_note(result.content)
        result.content = without_repeated_catchphrases(result.content)
    if inputs.third_party:
        # In a project holding other people's words, links only from the person or a saved source (L-200).
        allowed = allowed_links(inputs, [req.instruction, req.existing_content])
        result.content = without_foreign_links(result.content, allowed)
        result.note_to_user = without_foreign_links(result.note_to_user, allowed)
        result.items = [
            StageItem(**{k: without_foreign_links(v, allowed) if isinstance(v, str) else v for k, v in row.model_dump().items()})
            for row in result.items
        ]
    return result.model_copy(update={**dict(web), **dict(accounts)})


class EvaluateStageArtifactRequest(BaseModel):
    inputs: PMInput
    stage: StageDescriptor
    # What is actually being judged. Prose stages send Markdown; list and
    # review stages send the serialised item document, which is what the
    # version row holds — so the evaluator sees the artifact as stored.
    content: str
    digest: StageDigest = StageDigest()
    # FR-12's fourth axis. Absent for a project with no approved outline, which
    # the prompt states in words rather than dropping the axis silently.
    approved_outline: list[OutlineSection] = []
    iterations: list[Iteration] = []
    #: "empty": answer as a real empty reply at the token limit would, with no
    #: model call — only for SIMULATE_FAILURE_USER_IDS (4 Nov; `simulation.py`).
    simulate: Literal["", "empty"] = ""
    #: What code counted on this text (4 Nov): the check reports these, never an estimate.
    measured: list[MeasuredLine] = Field(default_factory=list, max_length=MAX_MEASURED)
    #: The stage's versions, the approvals and declines on record, and the earlier text it cites (L-505).
    history: list[str] = Field(default_factory=list, max_length=MAX_HISTORY_ITEMS)
    model: str = ""


@router.post("/evaluate-stage-artifact")
async def api_evaluate_stage_artifact(
    req: EvaluateStageArtifactRequest,
    request: Request,
    client: OpenRouterClient = Depends(get_client),
) -> StageEvaluationResponse:
    """Evaluate one stage's artifact. 1 LLM call. FR-11, FR-12.

    User-triggered, never automatic on generation: the product decision is that
    the cost is visible and chosen. Deliberately not the full iteration
    pipeline, for the reason `generate-stage-artifact` gives — that pipeline is
    four calls scoring against `inputs.objective`, and this one judges the
    artifact against the stage's declared intent instead.
    """
    if req.simulate:
        if not simulation_allowed(getattr(request.state, "user", None)):
            raise HTTPException(403, "Simulating a failed check is limited to test accounts.")
        return simulated_empty_check()
    try:
        result = await evaluate_stage_artifact(
            client=client,
            inputs=req.inputs,
            stage=req.stage,
            content=req.content,
            digest=req.digest,
            approved_outline=req.approved_outline or None,
            iterations=req.iterations,
            model=req.model or None,
            measured=req.measured,
            history=req.history,
        )
    except OpenRouterError as e:
        raise llm_http_error(e, PRESERVED_EVALUATION)
    result.model_used = _model_used(req.model, client)
    return result


class ExtractFiguresRequest(BaseModel):
    stage_label: str = ""
    content: str = Field(min_length=1, max_length=400_000)
    model: str = ""


class ExtractFiguresResponse(BaseModel):
    figures: list[Figure]


@router.post("/extract-figures")
async def api_extract_figures(
    req: ExtractFiguresRequest,
    client: OpenRouterClient = Depends(get_client),
) -> ExtractFiguresResponse:
    """The figures a finished stage established, each exactly as written. One
    small JSON call; a value that is not in the text is dropped. Never a gate:
    the client calls it when a stage completes and carries on if it fails."""
    try:
        figures = await extract_figures(client, req.model or None, req.stage_label, req.content)
    except OpenRouterError as e:
        raise llm_http_error(e, PRESERVED_STAGE_VERSIONS)
    return ExtractFiguresResponse(figures=figures)


@router.post("/dependent-claims")
async def api_dependent_claims(
    req: DependentClaimsRequest,
    client: OpenRouterClient = Depends(get_client),
) -> DependentClaimsResponse:
    """Sentences whose conclusion no longer follows from a fact that replaced
    something (18 Oct, Sean, Summit: "despite higher revenue" survived a
    revenue correction). 1 small LLM call, made only when a fact changed;
    commits nothing. A failed check reports nothing."""
    return await dependent_claims(client, req)


@router.post("/claim-support")
async def api_claim_support(
    req: ClaimSupportRequest,
    client: OpenRouterClient = Depends(get_client),
) -> ClaimSupportResponse:
    """Terms the text attaches to an amount or item that the supplied material
    does not (4 Nov, Sean: "all $3,380 … nonrefundable" when only the $2,880
    subscription was). 1 small LLM call, made with a stage check when the
    project has supplied material; commits nothing. A failed check reports
    nothing."""
    return await claim_support(client, req)
