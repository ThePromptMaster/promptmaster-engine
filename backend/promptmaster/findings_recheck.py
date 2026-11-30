"""Which of a review's decided findings no longer apply to the text it reviews now (L-374).

Sean, 28 Nov, Regge S2: "The current manuscript was complete, but the Referee stage remained tied to
an older manuscript version and continued reporting that the ending was missing. Autonomous Go
trusted that stale warning, repeatedly moved backward from Referee to Manuscript." A recheck of the
review put every decided row back word for word, so "The bibliography is cut after BahrDittrich2009"
stood through the restored, complete manuscript.

One small call when the reviewed stage has a newer version than the one a review's decided rows were
written about. For each row it says whether the finding still applies; one that does not is kept only
with a quote from the current text that shows it, which the code checks is in the text. A failed call
changes nothing.
"""

from __future__ import annotations

import re

from pydantic import BaseModel, Field

from .llm_client import OpenRouterClient

MAX_FINDINGS = 40


class FindingToRecheck(BaseModel):
    id: str = Field(max_length=80)
    text: str = Field(max_length=4_000)


class FindingsRecheckRequest(BaseModel):
    stage_label: str = Field(default="", max_length=200)
    #: The reviewed stage's current text, whole.
    text: str = Field(min_length=1, max_length=400_000)
    findings: list[FindingToRecheck] = Field(default_factory=list, max_length=MAX_FINDINGS)
    model: str = ""


class FindingNoLongerApplies(BaseModel):
    id: str
    #: Copied verbatim from the current text: what shows the finding no longer applies.
    quote: str


class FindingsRecheckResponse(BaseModel):
    resolved: list[FindingNoLongerApplies] = Field(default_factory=list)


_INSTRUCTION = (
    "A review's findings were written about an earlier version of a document. Read the CURRENT TEXT and "
    "say which findings no longer apply to it: what they say is missing is now there, what they say is "
    "wrong is now right, or the passage they are about is gone. For each such finding, quote the shortest "
    "span of the CURRENT TEXT, copied character for character, that shows it (for a missing ending, the "
    "ending itself). A finding that still applies, or that you cannot settle from the text, is left out.\n"
    'Return JSON only: {"resolved": [{"id": string, "quote": string}]}'
)


def _norm(text: str) -> str:
    return re.sub(r"\s+", " ", text.replace("\\\\", "\\")).strip().lower()


def build_prompt(req: FindingsRecheckRequest) -> tuple[str, str]:
    findings = "\n".join(f"[{f.id}] {' '.join(f.text.split())}" for f in req.findings)
    prompt = f"FINDINGS:\n{findings}\n\nCURRENT TEXT ({req.stage_label.strip() or 'the document'}):\n<<<\n{req.text}\n>>>"
    return _INSTRUCTION, prompt


def parse(raw: object, req: FindingsRecheckRequest) -> FindingsRecheckResponse:
    if not isinstance(raw, dict) or not isinstance(raw.get("resolved"), list):
        return FindingsRecheckResponse()
    ids = {f.id for f in req.findings}
    text = _norm(req.text)
    out: list[FindingNoLongerApplies] = []
    for item in raw["resolved"][:MAX_FINDINGS]:
        if not isinstance(item, dict):
            continue
        fid = str(item.get("id") or "").strip()
        quote = " ".join(str(item.get("quote") or "").split())[:600]
        if fid not in ids or len(quote) < 4 or _norm(quote) not in text or any(o.id == fid for o in out):
            continue
        out.append(FindingNoLongerApplies(id=fid, quote=quote))
    return FindingsRecheckResponse(resolved=out)


async def findings_recheck(client: OpenRouterClient, req: FindingsRecheckRequest) -> FindingsRecheckResponse:
    if not req.findings or not req.text.strip():
        return FindingsRecheckResponse()
    system, prompt = build_prompt(req)
    try:
        raw, _usage = await client.generate_json(prompt=prompt, system=system, temperature=0, max_tokens=1_500, model=req.model or None)
    except Exception:  # noqa: BLE001 — a failed check changes nothing
        return FindingsRecheckResponse()
    return parse(raw, req)
