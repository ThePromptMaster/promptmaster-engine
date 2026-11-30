"""A targeted change to a long document, as exact edits applied in code (L-372).

Sean, 28 Nov, Regge S2: "repair one broken LaTeX heading and remove one stray ```latex line, leaving
every other word unchanged". The side chat rewrote all 38,495 characters to make a two-line change,
hit the output limit mid-bibliography, and the cut text was saved. "For long documents, I think
PromptMaster needs targeted patching instead of regenerating the whole artifact."

The model returns find/replace pairs; the browser applies each only where its `find` occurs exactly
once, so nothing the instruction does not name can change. An instruction that needs the whole text
rewritten (a restructure, a translation, a change throughout) says so, and the caller rewrites it as
before, with the integrity check. One small call; commits nothing.
"""

from __future__ import annotations

from pydantic import BaseModel, Field

from .llm_client import OpenRouterClient
from .project_context import context_block
from .schemas import PMInput

MAX_EDITS = 30


class PatchEditRequest(BaseModel):
    inputs: PMInput
    text: str = Field(min_length=1, max_length=400_000)
    instruction: str = Field(min_length=1, max_length=8_000)
    stage_label: str = Field(default="", max_length=200)
    model: str = ""


class PatchEdit(BaseModel):
    #: Copied verbatim from the text, and found there exactly once.
    find: str
    #: What it becomes; "" removes it.
    replace: str = ""


class PatchEditResponse(BaseModel):
    edits: list[PatchEdit] = Field(default_factory=list)
    #: The instruction needs the whole text rewritten: no edits are given.
    rewrite_needed: bool = False
    #: One line for the version's change summary.
    note: str = ""


_INSTRUCTION = (
    "You change a long document by giving exact edits, never by rewriting it. For each change the "
    "INSTRUCTION asks for, give a pair: \"find\", copied character for character from the DOCUMENT (a "
    "line or a sentence, as short as it can be while occurring exactly once), and \"replace\", what it "
    "becomes. To remove something, replace it with \"\". To add something, find the line it goes after "
    "and replace it with that line followed by the addition. Change nothing the instruction does not "
    "ask for: not a word, a space or a line break elsewhere.\n"
    "If the instruction can only be carried out by rewriting much of the document (restructure it, "
    "translate it, change its tone or terms throughout, shorten it overall), give no edits and set "
    "\"rewrite_needed\": true.\n"
    'Return JSON only: {"edits": [{"find": string, "replace": string}], "rewrite_needed": boolean, '
    '"note": one short sentence saying what was changed}.'
)


def build_prompt(req: PatchEditRequest) -> tuple[str, str]:
    context = context_block(req.inputs, limit=4_000)
    prompt = (
        (f"{context}\n\n" if context else "")
        + f"THE INSTRUCTION:\n{req.instruction.strip()}\n\n"
        + f"THE DOCUMENT ({req.stage_label.strip() or 'the document'}):\n<<<\n{req.text}\n>>>"
    )
    return _INSTRUCTION, prompt


def parse(raw: object, req: PatchEditRequest) -> PatchEditResponse:
    """Edits whose `find` occurs exactly once in the text, in order; none when any does not."""
    if not isinstance(raw, dict):
        return PatchEditResponse(rewrite_needed=True)
    note = " ".join(str(raw.get("note") or "").split())[:300]
    if raw.get("rewrite_needed") is True:
        return PatchEditResponse(rewrite_needed=True, note=note)
    items = raw.get("edits")
    if not isinstance(items, list) or not items:
        return PatchEditResponse(rewrite_needed=True, note=note)
    out: list[PatchEdit] = []
    for item in items[:MAX_EDITS]:
        if not isinstance(item, dict):
            return PatchEditResponse(rewrite_needed=True, note=note)
        find = str(item.get("find") or "")
        replace = str(item.get("replace") or "")
        # An edit that cannot be placed exactly is no edit: the caller rewrites instead.
        if not find.strip() or req.text.count(find) != 1 or find == replace:
            return PatchEditResponse(rewrite_needed=True, note=note)
        out.append(PatchEdit(find=find, replace=replace))
    return PatchEditResponse(edits=out, note=note)


async def patch_edit(client: OpenRouterClient, req: PatchEditRequest) -> PatchEditResponse:
    system, prompt = build_prompt(req)
    try:
        raw, _usage = await client.generate_json(prompt=prompt, system=system, temperature=0, max_tokens=6_000, model=req.model or None)
    except Exception:  # noqa: BLE001 — a failed patch falls back to the rewrite
        return PatchEditResponse(rewrite_needed=True)
    return parse(raw, req)
