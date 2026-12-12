"""Share or hand off (the client's 6 Dec emails 11 and 12; L-484).

`POST /api/share/draft`: the message that goes with one saved version, from the purpose, the version, what changed
and the approvals on record. One model call; saves nothing.

`POST /api/share/send`: one email through the signed-in person's own connected Gmail, after their confirmed press.
It takes the person's own credential only: never a guest's, never the job worker's, so nothing automatic (and not
Go) can reach it. The mailbox is the caller's by construction: Composio is asked for the connection held under their
user id. The browser records what was sent (`version_shared`, status `sent`); this route stores nothing.
"""

from __future__ import annotations

import html
import os
import re
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field

from auth import AuthUser
from deps import get_client, get_composio
from promptmaster.composio_client import Composio
from promptmaster.errors import PRESERVED_NOTHING_WRITTEN
from promptmaster.llm_client import OpenRouterClient, OpenRouterError
from promptmaster.outreach_mail import SendError, create_draft, mailbox_address, send_draft
from promptmaster.send_authority import sending_blocked
from promptmaster.share_message import MAX_VERSION_CHARS, Approval, Purpose, build_share_prompt, draft_share
from routers._errors import llm_http_error
from routers.connections import connecting_user
from routers.stage import _model_used

router = APIRouter(prefix="/api/share", tags=["share"])


class DraftRequest(BaseModel):
    purpose: Purpose
    project_title: str = Field(default="", max_length=300)
    version_label: str = Field(min_length=1, max_length=200)
    version_text: str = Field(min_length=1, max_length=MAX_VERSION_CHARS * 4)
    recipient_name: str = Field(default="", max_length=120)
    sender_note: str = Field(default="", max_length=2_000)
    question: str = Field(default="", max_length=600)
    changes: list[str] = Field(default_factory=list, max_length=30)
    approvals: list[Approval] = Field(default_factory=list, max_length=20)
    pending: list[str] = Field(default_factory=list, max_length=20)
    link: str = Field(default="", max_length=500)
    received_label: str = Field(default="", max_length=200)
    model: str = ""


class DraftResponse(BaseModel):
    subject: str
    body: str
    model_used: str = ""


@router.post("/draft")
async def api_share_draft(req: DraftRequest, client: OpenRouterClient = Depends(get_client)) -> DraftResponse:
    """The message for one version. 1 LLM call; commits nothing."""
    link = req.link.strip() if req.link.strip().startswith("https://") else ""
    prompt = build_share_prompt(
        purpose=req.purpose, project_title=req.project_title, version_label=req.version_label, version_text=req.version_text,
        recipient_name=req.recipient_name, sender_note=req.sender_note, question=req.question,
        changes=[c[:400] for c in req.changes if c.strip()], approvals=req.approvals, pending=[p[:400] for p in req.pending if p.strip()],
        link=link, received_label=req.received_label,
    )
    try:
        draft, _usage = await draft_share(client, req.model or None, prompt, link)
    except OpenRouterError as e:
        raise llm_http_error(e, PRESERVED_NOTHING_WRITTEN)
    return DraftResponse(subject=draft.subject, body=draft.body, model_used=_model_used(req.model, client))


EMAIL = re.compile(r"^[^@\s,;<>]+@[^@\s,;<>]+\.[^@\s,;<>]+$")
_URL = re.compile(r"https://[^\s<>\"')\]]+[^\s<>\"')\].,;:!?]")


def as_html(body: str) -> str:
    """The person's plain text as an email: escaped, its links clickable, its line breaks kept."""
    out = []
    for line in body.splitlines():
        escaped = html.escape(line)
        out.append(_URL.sub(lambda m: f'<a href="{m.group(0)}">{m.group(0)}</a>', escaped))
    return "<br>".join(out)


class SendRequest(BaseModel):
    to: str = Field(min_length=3, max_length=254)
    subject: str = Field(min_length=1, max_length=200)
    body: str = Field(min_length=1, max_length=10_000)
    #: The person's own press on "Send now", after the preview: a request without it is refused.
    confirmed: Literal[True]
    #: The project's brief (objective, constraints, audience, output format), its current facts in the order
    #: recorded, and the version's text: read again here, so what they forbid is never sent (L-521).
    brief: list[str] = Field(max_length=10)
    facts: list[str] = Field(default_factory=list, max_length=500)
    version_text: str = Field(default="", max_length=MAX_VERSION_CHARS)


class SendResponse(BaseModel):
    message_id: str
    thread_url: str
    sent_as: str


@router.post("/send")
async def api_share_send(req: SendRequest, user: AuthUser = Depends(connecting_user), composio: Composio = Depends(get_composio)) -> SendResponse:
    """One email, through the caller's own connected Gmail. No model call."""
    if os.getenv("OUTREACH_SENDING", "on").strip().lower() == "off":
        raise HTTPException(status_code=503, detail="Sending is switched off for now. Copy the message or open it in your email instead.")
    block = sending_blocked(req.brief, req.facts, req.version_text)
    if block:
        where = {"brief": "The brief says", "fact": "A fact you recorded says", "version": "This version is headed"}[block.source]
        raise HTTPException(status_code=403, detail=f'Not sent. {where} "{block.quote}" To send it, change that first.')
    to = req.to.strip().lower()
    if not EMAIL.match(to):
        raise HTTPException(status_code=422, detail="That is not one email address.")
    box = await mailbox_address(composio, user.id, "gmail")
    if not box:
        raise HTTPException(status_code=409, detail="Connect Gmail in Settings to send from here, or copy the message or open it in your email.")
    snapshot = {"to": [to], "subject": req.subject.strip(), "html": as_html(req.body.strip()), "from": {"address": box.address}}
    try:
        draft_id = await create_draft(composio, user.id, snapshot)
        sent = await send_draft(composio, user.id, draft_id, box.address)
    except SendError as e:
        raise HTTPException(status_code=502, detail={"code": "uncertain" if e.uncertain else "not_sent", "message": str(e)})
    return SendResponse(message_id=sent.message_id, thread_url=sent.thread_url, sent_as=box.address)
