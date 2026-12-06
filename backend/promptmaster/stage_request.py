"""Does something the user recorded ask for a new stage in the workflow? (L-441, 6 Dec)

A client asked, in a requirement and then a decline note, for "exactly one new stage titled
Condition check immediately after Draft labels and before Final handoff". The browser reads
such requests in code (`added-stages.ts::stagePlacementAskedFor`); the wording is open-ended,
and a request it cannot read became a paragraph of the handoff while the workflow stayed as
it was. This is the fallback: one small model call, used only when a recorded text mentions a
stage and the code found none, that names the stage asked for and where it goes.

Nothing is taken on the model's word. The title and the quote must be found in the user's own
text, the stages it goes after or before must be stages the workflow has, and a stage the
workflow already has is never asked for again. Any failure names nothing, and Go then asks.
A check, so it never searches the web.
"""

from __future__ import annotations

from pydantic import BaseModel, Field

from .deliverable_check import _found
from .llm_client import OpenRouterClient

#: Reading a sentence for a request does not need the default model.
STAGE_REQUEST_MODEL = "anthropic/claude-sonnet-5.5"

MAX_TEXTS = 12
MAX_STAGES = 30

STAGE_REQUEST_INSTRUCTION = (
    "A project runs through a workflow of stages, listed below in order. The user has recorded the TEXTS "
    "below in their own words. Say whether any of them asks for a NEW stage to be added to the workflow "
    "itself: a separate step of its own, with its own saved work, not a section, line or note inside an "
    "existing stage's document.\n\n"
    "It asks for one when it says to insert, add or create a stage (or step, phase) with a name, or lists "
    "the workflow's stages in order with one that the workflow does not have. It does NOT ask for one when "
    "it only says what a document should include, mentions the existing stages, or describes work inside "
    "a stage. If you are unsure, it does not.\n\n"
    "When one does, give:\n"
    "- title: the new stage's name, exactly as the user wrote it (no quotes, no words around it)\n"
    "- after: the existing stage it goes after, exactly as listed below, or \"\" if the text does not say\n"
    "- before: the existing stage it goes before, exactly as listed below, or \"\" if the text does not say\n"
    "- quote: the user's words that ask for it, copied exactly from the text, 8 to 300 characters\n\n"
    "Return JSON only: {\"stage\": {\"title\": \"...\", \"after\": \"...\", \"before\": \"...\", \"quote\": \"...\"}} "
    "for the newest such request, or {\"stage\": null} when none asks for a new stage."
)


class StageRequestRequest(BaseModel):
    #: The user's own words, oldest first: facts, requirements, decline notes, brief edits.
    texts: list[str] = Field(default_factory=list, max_length=MAX_TEXTS)
    #: The workflow's stages, in order, by label.
    stages: list[str] = Field(default_factory=list, max_length=MAX_STAGES)


class StageAsked(BaseModel):
    title: str
    #: The existing stage it goes after, as labelled; "" when the text does not say.
    after: str = ""
    #: The existing stage it goes before, as labelled; "" when the text does not say.
    before: str = ""
    quote: str


class StageRequestResponse(BaseModel):
    stage: StageAsked | None = None


def build_stage_request_prompt(req: StageRequestRequest) -> tuple[str, str]:
    stages = "\n".join(f"{i + 1}. {s}" for i, s in enumerate(req.stages)) or "(none)"
    texts = "\n\n".join(f"[T{i + 1}] {' '.join(t.split())[:4_000]}" for i, t in enumerate(req.texts))
    return STAGE_REQUEST_INSTRUCTION, f"THE WORKFLOW'S STAGES, IN ORDER:\n{stages}\n\nTEXTS:\n{texts}"


def _stage(label: str, stages: list[str]) -> str:
    want = " ".join(label.split()).strip().lower()
    return next((s for s in stages if s.strip().lower() == want), "")


def parse_stage_request(result: object, req: StageRequestRequest) -> StageRequestResponse:
    """Kept only when the quote is the user's, the title is in it, and the places are stages the workflow has."""
    if not isinstance(result, dict) or not isinstance(result.get("stage"), dict):
        return StageRequestResponse()
    raw = result["stage"]
    title = " ".join(str(raw.get("title") or "").split()).strip("\"'“”‘’ .")[:80]
    quote = " ".join(str(raw.get("quote") or "").split()).strip('"“”')[:300]
    if len(title) < 3 or not quote or not _found(quote, *req.texts):
        return StageRequestResponse()
    if title.lower() not in quote.lower():
        return StageRequestResponse()
    # A stage the workflow has is never asked for again.
    if _stage(title, req.stages):
        return StageRequestResponse()
    after = _stage(str(raw.get("after") or ""), req.stages)
    before = _stage(str(raw.get("before") or ""), req.stages)
    if after and before and req.stages.index(before) <= req.stages.index(after):
        before = ""
    return StageRequestResponse(stage=StageAsked(title=title, after=after, before=before, quote=quote))


async def stage_request(client: OpenRouterClient, req: StageRequestRequest) -> StageRequestResponse:
    if not req.texts or not req.stages:
        return StageRequestResponse()
    system, user = build_stage_request_prompt(req)
    result, _usage = await client.generate_json(prompt=user, system=system, temperature=0, max_tokens=400, model=STAGE_REQUEST_MODEL)
    return parse_stage_request(result, req)
