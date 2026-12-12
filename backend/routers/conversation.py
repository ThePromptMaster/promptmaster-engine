"""Chat endpoints — fluid chat reply, apply-to-answer, save-as-new-version."""

from __future__ import annotations

import logging
import uuid
from datetime import datetime, timezone

from typing import Literal

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field

from deps import account_owner, get_client, optional_composio
from promptmaster.account_search import allowed_links, chat_accounts_line, project_holds, with_accounts
from promptmaster.catchphrases import without_repeated_catchphrases
from promptmaster.project_context import highest_source_number
from promptmaster.conversation import (
    attached_block,
    build_apply_to_answer_prompt,
    build_chat_reply_prompt,
    build_save_as_new_version_prompt,
)
from promptmaster.composio_client import Composio
from promptmaster.engine import generate
from promptmaster.errors import PRESERVED_NOTHING_WRITTEN
from promptmaster.limits import MAX_CHAT_MESSAGE_CHARS
from promptmaster.llm_client import OpenRouterClient, OpenRouterError, request_deadline
from routers._errors import llm_http_error
from promptmaster.page_context import MAX_ATTACHMENTS, ChatAttachment, ChatContext, scrub_button_mentions
from promptmaster.schemas import AccountUse, ChatMessage, Iteration, PMInput
from promptmaster.source_access import without_foreign_links
from promptmaster.session_context import _label_trigger
from promptmaster.reply_actions import ActionTable, OtherStageTable, ReplyAction, suggest_reply_actions
from promptmaster.revision_facts import RevisionFactsRequest, RevisionFactsResponse, revision_facts
from promptmaster.claim_check import NewClaimsRequest, NewClaimsResponse, check_new_claims
from promptmaster.patch_edit import PatchEditRequest, PatchEditResponse, patch_edit
from promptmaster.web_search import (
    WebSource,
    chat_web_line,
    decide_chat_search,
    found_block,
    numbered_found,
    own_words,
    search_web,
    users_own_turns,
    strip_unknown_citations,
    WebAccess,
    WebUse,
    cite_only_known,
    with_web,
)
from routers._pipeline import build_iteration_with_full_pipeline

logger = logging.getLogger(__name__)

#: Seconds a writer leaves at the end of the request for the evaluation,
#: suggestions and summary that follow it (L-276).
PIPELINE_RESERVE_SECONDS = 60.0

router = APIRouter(prefix="/api", tags=["conversation"])


# --- Request / Response Models ---

class ChatMessageRequest(BaseModel):
    inputs: PMInput
    active_iteration: Iteration
    chat_history: list[ChatMessage] = []
    #: 6 Oct, email 12: no practical limit; bounded so a runaway paste is a
    #: readable 422, not a failed request body.
    user_message: str = Field(..., max_length=MAX_CHAT_MESSAGE_CHARS)
    iteration_history: list[Iteration] = []
    model: str = ""
    #: Where the user is (stage, workflow, outline, chapters, buttons). Optional,
    #: so a caller that predates it gets the old prompt.
    context: ChatContext | None = None
    #: The project's "Web access" switch, as the browser read it (22 Oct).
    #: On, the chat may search the web for a question that needs it.
    web_access: Literal["on", "off"] = "off"
    #: The project's "Search my accounts" switch (8 Nov, L-203), sent only when the
    #: person has an account connected. Go never sends it.
    account_search: Literal["on", "off"] = "off"
    #: What the user attached to this message (5 Nov).
    attachments: list[ChatAttachment] = Field(default_factory=list, max_length=MAX_ATTACHMENTS)


class ChatMessageResponse(AccountUse):
    assistant_message: ChatMessage
    #: What the chat searched the web for, or "" when it did not search.
    web_query: str = ""
    #: The search's sources not yet on record, in the order they are cited
    #: ([S n+1]…): for the browser to save.
    web_sources: list[WebSource] = []
    #: Set when a search was wanted but failed: the reply was made without it.
    web_note: str = ""


class ApplyToAnswerRequest(BaseModel):
    inputs: PMInput
    active_iteration: Iteration
    chat_history: list[ChatMessage] = []
    iteration_number: int
    iteration_history: list[Iteration] = []
    model: str = ""
    #: Where the user is (stage, workflow, outline, chapters, buttons). Optional,
    #: so a caller that predates it gets the old prompt.
    context: ChatContext | None = None
    #: The project's Web access switch (22 Oct): on, the revision searches
    #: the web first when the change needs outside facts.
    web_access: WebAccess = "off"


class SaveAsNewVersionRequest(BaseModel):
    inputs: PMInput
    active_iteration: Iteration
    chat_history: list[ChatMessage] = []
    iteration_number: int
    iteration_history: list[Iteration] = []
    model: str = ""
    #: Where the user is (stage, workflow, outline, chapters, buttons). Optional,
    #: so a caller that predates it gets the old prompt.
    context: ChatContext | None = None
    #: The project's Web access switch (22 Oct): on, the revision searches
    #: the web first when the change needs outside facts.
    web_access: WebAccess = "off"


class IterationFromConversationResponse(WebUse):
    iteration: Iteration
    suggestions: list[str]
    #: Why the model stopped; "length" means the text is still cut off (31 Oct,
    #: Sean: "Continue writing" vanished while the manuscript was still cut).
    finish_reason: str | None = None


class SuggestActionsRequest(BaseModel):
    inputs: PMInput
    stage_label: str = ""
    question: str = Field(default="", max_length=MAX_CHAT_MESSAGE_CHARS)
    reply: str = Field(min_length=1, max_length=20_000)
    #: Set when the stage's work is a table; actions are then row changes.
    table: ActionTable | None = None
    #: The workflow's other stages: an action may change this stage only (17 Nov).
    other_stages: list[str] = Field(default_factory=list, max_length=60)
    #: Tables of other stages the user's question names: entries may be proposed for them (L-481).
    other_tables: list[OtherStageTable] = Field(default_factory=list, max_length=3)
    model: str = ""


class SuggestActionsResponse(BaseModel):
    actions: list[ReplyAction]


# --- Helpers ---


def _asked(chat_history: list[ChatMessage]) -> str:
    """What the user asked for in the discussion, latest last: a revision's task."""
    return "\n".join(m.content[:600] for m in chat_history if m.role == "user")[-2_000:]


def _now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


# --- Endpoints ---

@router.post("/chat-message")
async def api_chat_message(
    req: ChatMessageRequest,
    client: OpenRouterClient = Depends(get_client),
    composio: Composio | None = Depends(optional_composio),
    owner: str | None = Depends(account_owner),
) -> ChatMessageResponse:
    """Pure chat reply — 1 LLM call, no eval, no iteration created.

    While Web access is on (22 Oct), one more call decides whether the question
    needs the web, and a third searches when it does. While the project may search
    the person's accounts (8 Nov), the same happens there first. A failed decision or
    search never costs the reply: it is answered from the project, and says so.
    """
    try:
        model = req.model or None
        saved = req.inputs.sources
        inputs, accounts = await with_accounts(
            client, composio, owner, req.inputs, req.account_search,
            task=req.user_message, turns=users_own_turns(req.chat_history),
            # What the project already holds, so a question it answers is not searched for (L-417).
            holds=project_holds(
                [f.statement for f in req.inputs.facts], req.active_iteration.output,
                runs=[f"[{r.ref}] {r.stage}: {r.first_line}\n{r.output}" for r in req.inputs.runs],
                steps=[f"{s.stage}: {s.action} — {s.output[:300]}" for s in (req.context.go_run.steps if req.context and req.context.go_run else [])],
            ),
        )
        web_query, new_sources, web_note, found = "", [], "", ""
        web_access = req.web_access
        if web_access == "on":
            # While the project holds items other people wrote, the query is written
            # from the user's own words: no items, no draft, none of the chat's replies
            # (7 Nov, the middle option; L-200).
            held = bool(inputs.third_party)
            asked = own_words(inputs)
            try:
                query = await decide_chat_search(
                    client, model, asked,
                    users_own_turns(req.chat_history) if held else req.chat_history,
                    req.user_message,
                    "" if held else req.active_iteration.output,
                )
                if query:
                    result = await search_web(client, model, asked, query, purpose=req.user_message[:600])
                    web_query, found = query, found_block(saved, query, result)
                    new_sources = [s for _n, s, new in numbered_found(saved, result.sources) if new]
            except OpenRouterError as e:
                logger.warning("chat web search failed: %s", e)
                web_note = "The web search failed, so this answer uses only what the project holds."
        system_text, prompt_text = build_chat_reply_prompt(
            inputs=inputs,
            active_iteration=req.active_iteration,
            chat_history=req.chat_history,
            user_message=req.user_message,
            iterations=req.iteration_history,
            context=req.context,
            found=found,
            web="\n\n".join(b for b in (chat_web_line(web_access), chat_accounts_line(req.account_search, accounts, req.inputs)) if b),
            attached=attached_block(req.attachments),
        )
        reply = await generate(
            client=client,
            prompt_text=prompt_text,
            system_text=system_text,
            model=model,
            images=[a.image for a in req.attachments if a.image and not a.not_read] or None,
        )
        msg = ChatMessage(
            id=uuid.uuid4().hex,
            iteration_number=req.active_iteration.iteration_number,
            role="assistant",
            # Only when the page's buttons were sent: then any other button
            # the reply names is one the user cannot find.
            content=(
                scrub_button_mentions(reply.strip(), req.context.buttons)
                if req.context is not None and req.context.buttons is not None
                else reply.strip()
            ),
            created_at=_now_iso(),
        )
        if web_query:
            msg.content = strip_unknown_citations(msg.content, highest_source_number(saved) + len(new_sources))
        # 28 Oct: a catchphrase an earlier reply used is not used again.
        msg.content = without_repeated_catchphrases(
            msg.content, [m.content for m in req.chat_history if m.role == "assistant"], chat=True
        ) or msg.content
        if inputs.third_party:
            said = [
                req.user_message, req.active_iteration.output, *[m.content for m in users_own_turns(req.chat_history)],
                *[a.text for a in req.attachments], *[s.url for s in new_sources],
            ]
            msg.content = without_foreign_links(msg.content, allowed_links(inputs, said))
        return ChatMessageResponse(
            assistant_message=msg, web_query=web_query, web_sources=new_sources, web_note=web_note, **dict(accounts)
        )
    except OpenRouterError as e:
        raise llm_http_error(e, PRESERVED_NOTHING_WRITTEN)


@router.post("/apply-to-answer")
async def api_apply_to_answer(
    req: ApplyToAnswerRequest,
    client: OpenRouterClient = Depends(get_client),
) -> IterationFromConversationResponse:
    """Patch the active iteration's answer with conversation insights → new iteration."""
    try:
        model = req.model or None
        inputs, web = await with_web(
            client, model, req.inputs, req.web_access,
            task=_asked(req.chat_history), current=req.active_iteration.output,
        )
        system_text, prompt_text = build_apply_to_answer_prompt(
            inputs=inputs,
            active_iteration=req.active_iteration,
            chat_history=req.chat_history,
            iterations=req.iteration_history,
            context=req.context,
        )
        # The rewrite stops in time for its checks to run (L-276).
        output, _usage, finish_reason = await client.generate_with_meta(
            prompt=prompt_text,
            system=system_text,
            model=model,
            deadline=request_deadline(PIPELINE_RESERVE_SECONDS),
        )
        trigger_source = "apply_conversation"
        iteration, suggestions = await build_iteration_with_full_pipeline(
            client=client,
            model=model,
            inputs=inputs,
            output=output,
            iteration_number=req.iteration_number,
            system_text=system_text,
            prompt_text=prompt_text,
            trigger_source=trigger_source,
            active_iteration=req.active_iteration,
            chat_history=req.chat_history,
            iteration_history=req.iteration_history,
            user_action_label=_label_trigger(trigger_source),
            finish_reason=finish_reason,
        )
        iteration.output = cite_only_known(iteration.output, inputs, web)
        return IterationFromConversationResponse(iteration=iteration, suggestions=suggestions, finish_reason=finish_reason, **dict(web))
    except OpenRouterError as e:
        raise llm_http_error(e, PRESERVED_NOTHING_WRITTEN)


@router.post("/patch-edit")
async def api_patch_edit(
    req: PatchEditRequest,
    client: OpenRouterClient = Depends(get_client),
) -> PatchEditResponse:
    """A targeted change to a long text, as exact find/replace edits the browser applies (L-372,
    28 Nov, Sean's Regge S2: a two-line repair rewrote 38,000 characters and lost the ending).
    One small call; commits nothing. A failure says rewrite_needed."""
    return await patch_edit(client, req)


@router.post("/save-as-new-version")
async def api_save_as_new_version(
    req: SaveAsNewVersionRequest,
    client: OpenRouterClient = Depends(get_client),
) -> IterationFromConversationResponse:
    """Generate a fresh new version using chat as guidance → new iteration."""
    try:
        model = req.model or None
        inputs, web = await with_web(
            client, model, req.inputs, req.web_access,
            task=_asked(req.chat_history), current=req.active_iteration.output,
        )
        system_text, prompt_text = build_save_as_new_version_prompt(
            inputs=inputs,
            active_iteration=req.active_iteration,
            chat_history=req.chat_history,
            iterations=req.iteration_history,
            context=req.context,
        )
        # The new version stops in time for its checks to run (L-276).
        output, _usage, finish_reason = await client.generate_with_meta(
            prompt=prompt_text,
            system=system_text,
            model=model,
            deadline=request_deadline(PIPELINE_RESERVE_SECONDS),
        )
        trigger_source = "refined_from_conversation"
        iteration, suggestions = await build_iteration_with_full_pipeline(
            client=client,
            model=model,
            inputs=inputs,
            output=output,
            iteration_number=req.iteration_number,
            system_text=system_text,
            prompt_text=prompt_text,
            trigger_source=trigger_source,
            active_iteration=req.active_iteration,
            chat_history=req.chat_history,
            iteration_history=req.iteration_history,
            user_action_label=_label_trigger(trigger_source),
            finish_reason=finish_reason,
        )
        iteration.output = cite_only_known(iteration.output, inputs, web)
        return IterationFromConversationResponse(iteration=iteration, suggestions=suggestions, finish_reason=finish_reason, **dict(web))
    except OpenRouterError as e:
        raise llm_http_error(e, PRESERVED_NOTHING_WRITTEN)


@router.post("/suggest-actions")
async def api_suggest_actions(
    req: SuggestActionsRequest,
    client: OpenRouterClient = Depends(get_client),
) -> SuggestActionsResponse:
    """A chat answer as at most four things to do about it. One JSON call; changes nothing."""
    try:
        actions = await suggest_reply_actions(
            client, req.model or None, req.inputs, req.stage_label, req.question, req.reply, req.table,
            [o[:200] for o in req.other_stages], req.other_tables,
        )
    except OpenRouterError as e:
        raise llm_http_error(e, PRESERVED_NOTHING_WRITTEN)
    return SuggestActionsResponse(actions=actions)


@router.post("/revision-facts")
async def api_revision_facts(req: RevisionFactsRequest, client: OpenRouterClient = Depends(get_client)) -> RevisionFactsResponse:
    """The accepted facts a revision contradicts in meaning, each rewritten to
    agree, for the user to tick with the revision (L-72). 1 small LLM call;
    commits nothing. A failed check reports nothing."""
    return await revision_facts(client, req)


@router.post("/check-new-claims")
async def api_check_new_claims(req: NewClaimsRequest, client: OpenRouterClient = Depends(get_client)) -> NewClaimsResponse:
    """Personal details a revision states that the user never supplied, when the
    project says not to invent them (14 Oct). 1 small LLM call; commits
    nothing. A failed check reports nothing."""
    return await check_new_claims(client, req)
