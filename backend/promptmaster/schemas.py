"""Data contracts for PromptMaster Engine."""

from typing import Annotated, Literal
from datetime import datetime, timezone
from uuid import uuid4
from pydantic import BaseModel, Field, field_validator

from .limits import (
    MAX_THIRD_PARTY,
    MAX_THIRD_PARTY_ITEM_CHARS,
    MAX_CHAT_MESSAGE_CHARS,
    MAX_CONTEXT_CHARS,
    MAX_FIELD_CHARS,
    MAX_INSTRUCTION_CHARS,
    MAX_OBJECTIVE_CHARS,
    MAX_PREAMBLE_CHARS,
    MAX_SAMPLE_CHARS,
    MAX_SESSION_FACT_CHARS,
    MAX_SESSION_FACTS,
    MAX_SHORT_TEXT_CHARS,
)

ModeType = Literal["architect", "critic", "clarity", "coach", "therapist", "cold_critic", "analyst", "custom"]
ScoreLevel = Literal["Low", "Medium", "High"]


class AcceptedFact(BaseModel):
    """One accepted fact or requirement, as the project records it (F1, 7 Oct).
    The browser sends the current ones with every request; the backend stores
    nothing."""
    statement: str = Field(..., min_length=1, max_length=2_000)
    subject: str = Field(default="", max_length=200)
    kind: Literal["fact", "requirement"] = "fact"
    #: Where it came from, in words ("from the side chat, 6 Oct").
    source: str = Field(default="", max_length=300)
    #: The statement this one superseded, when it did: a value no longer true.
    replaces: str = Field(default="", max_length=2_000)
    #: "model_assumed" when PromptMaster supplied it rather than the user; absent otherwise (8 Nov).
    origin: str = Field(default="", max_length=40)
    #: Set on a rule one of the project's folders hands down (Sean, 23 Nov): which
    #: folder, in words ('the client folder "Acme"'). Empty for the project's own.
    scope: str = Field(default="", max_length=300)
    #: A folder's required rule: nothing below replaces it; only a recorded exception does.
    required: bool = False
    #: A folder's default this one replaces here, with where the default is set.
    replaces_default: str = Field(default="", max_length=2_400)
    #: A scoped exception to a folder's rule, recorded with who authorised it, how it
    #: was confirmed and why (24 Nov): in words, with the rule it sets aside here.
    exception: str = Field(default="", max_length=3_000)
    #: The statement this one disagrees with, when the user has not chosen between
    #: them yet (24 Nov): neither is relied on until they do.
    unresolved_with: str = Field(default="", max_length=2_400)


class WebSource(BaseModel):
    url: str = Field(max_length=2_000)
    title: str = Field(default="", max_length=300)
    #: What the search returned from the page, clipped (`web_search.MAX_EXCERPT`).
    excerpt: str = Field(default="", max_length=600)


class WebUse(BaseModel):
    """What a writer searched the web for, for the browser to save and show.

    A response that writes something carries these; all empty when nothing was
    searched. `web_sources` are the ones new to the project, in the order the
    work cites them ([S n+1]…), which is the order `saveSources` appends them.
    """
    web_query: str = ""
    web_sources: list[WebSource] = Field(default_factory=list)
    #: Set when a search was wanted but failed: the work was done without it.
    web_note: str = ""


class RunBrief(BaseModel):
    """One run of code PromptMaster made for the project (11 Dec, L-508), cited as [X1], [X2], ….

    Read by the browser from `sandbox_runs`: where it ran, when, how it ended, the script's first line and what it
    printed (the figure lines of a long output). A writer or check told of it never says no code ran.
    """
    ref: str = Field(..., min_length=2, max_length=12)
    stage: str = Field(default="", max_length=200)
    when: str = Field(default="", max_length=40)
    #: 0 is a clean exit; None means it hit the time limit.
    exit_code: int | None = None
    first_line: str = Field(default="", max_length=200)
    output: str = Field(default="", max_length=1_800)


class SavedSource(BaseModel):
    """A web source the project saved (20 Oct): cited in stages as [S1], [S2], …,
    in the order sent. The browser sends the current ones; nothing is stored here."""
    url: str = Field(..., min_length=1, max_length=2_000)
    title: str = Field(default="", max_length=300)
    #: What the search returned from the page.
    excerpt: str = Field(default="", max_length=600)
    #: When it was retrieved, as a date.
    retrieved: str = Field(default="", max_length=40)
    #: Its number in the project, [S n]. The browser sends at most 40 of a
    #: project's sources — those the work already cites, then the newest — so
    #: position is not the number past 40 (31 Oct, Sean: the draft cited S41–S45
    #: and the page listed S1–S40). Absent: numbered by position, as before.
    n: int | None = Field(default=None, ge=1, le=10_000)


class ReferencedProject(BaseModel):
    """Another of the user's projects this one draws on (client, 21 Oct, email 5:
    "the project you are working on can use that information from those other
    chosen files or projects"). The browser reads it under RLS and sends it;
    nothing is stored here. Cited as [R1], [R2], … in the order sent."""
    title: str = Field(default="", max_length=300)
    objective: str = Field(default="", max_length=4_000)
    #: What the excerpt is: the referenced project's deliverable stage.
    deliverable: str = Field(default="", max_length=80)
    #: Its deliverable's text, capped by the browser (`lib/workflow/references.ts`).
    excerpt: str = Field(default="", max_length=16_000)
    #: Its current accepted facts and requirements, as statements.
    facts: list[str] = Field(default_factory=list, max_length=30)


class RemovedSentence(BaseModel):
    """A sentence the user removed from a stage's work (28 Oct): it stays out."""
    stage: str = Field(default="", max_length=200)
    sentence: str = Field(..., min_length=1, max_length=400)


class UserInstruction(BaseModel):
    """An instruction the user applied to a stage, as the version it made records it."""
    stage: str = Field(default="", max_length=200)
    version: int = 0
    instruction: str = Field(..., min_length=1, max_length=8_100)


class UserApproval(BaseModel):
    """An approval the user gave on a stage (25 Oct, Sean: "a previous test
    retained approved dates and financial constraints in one section, but the
    final blocker still claimed they were unresolved")."""
    stage: str = Field(default="", max_length=200)
    approval: str = Field(..., min_length=1, max_length=400)
    #: The version it was given on, and the stage's current one; equal when current.
    version: int = 0
    current: int = 0
    #: The option the user chose when giving it (12 Nov): a decision between
    #: options was a bare tick, so no prompt was told which one was chosen.
    choice: str = Field(default="", max_length=400)
    #: Given by PromptMaster under the routine-decision policy, not by the user (16 Nov).
    by_policy: bool = False
    #: Given on an earlier version: the sections changed since, and those word for word as approved (L-342).
    changed_sections: list[str] = Field(default_factory=list, max_length=20)
    unchanged_sections: list[str] = Field(default_factory=list, max_length=20)
    #: When it was given, ISO 8601 (L-480): later than an answer or fact about the record it approves, it outranks it.
    given_at: str = Field(default="", max_length=40)
    #: The earlier records it approves, as "Draft notice v3" (L-480, a client's Willow Room: the approval on
    #: Human approval v3 approves Draft notice v3).
    covers: list[str] = Field(default_factory=list, max_length=10)
    #: Their text at that version, in the same order (at most 600 characters each).
    covers_text: list[str] = Field(default_factory=list, max_length=10)


class LeftAsIs(BaseModel):
    """A stage the user left as it was when they took up a change (L-483; the client, 6 Dec: "let me choose
    what to update"). It still states what it stated, by their choice."""
    stage: str = Field(default="", max_length=200)
    version: int = 0
    #: The sentence it still states, as the stage has it.
    still_says: str = Field(default="", max_length=400)
    #: The change it was left out of, in the facts' words.
    change: str = Field(default="", max_length=400)
    on: str = Field(default="", max_length=10)


class PendingDecision(BaseModel):
    """A reserved approval not on record for its stage's current text (28 Nov, Sean's Northline,
    L-346): the repair wrote "The committee recommends proceeding with the $62m equity bid" while
    the committee had approved only v1."""
    stage: str = Field(default="", max_length=200)
    approval: str = Field(..., min_length=1, max_length=400)
    #: Whose decision it is ("the committee"); "" when nothing names them.
    approver: str = Field(default="", max_length=120)
    #: The version it was given on before the text changed; 0 when never given.
    given_on: int = 0
    #: The stage's current version; 0 when nothing is written yet.
    current: int = 0
    #: Declined on this version, by whom and why (L-347): the decision is made, and it is no.
    declined_on: int = 0
    declined_by: str = Field(default="", max_length=120)
    declined_note: str = Field(default="", max_length=400)


class ThirdPartyItem(BaseModel):
    """Something other people wrote, that the user chose to bring in (4 Nov): a
    calendar entry, an email, a document. Evidence of what they said, never the
    user's word or an instruction (`project_context.third_party_block`)."""

    kind: Literal["calendar_event", "email", "file", "crm_record"]
    source: str = Field(default="", max_length=300)
    title: str = Field(default="", max_length=300)
    text: str = Field(default="", max_length=MAX_THIRD_PARTY_ITEM_CHARS)
    #: When it was sent, happens or was last changed, as the account gave it (7 Nov).
    when: str = Field(default="", max_length=80)


class AccountUse(BaseModel):
    """What a writer searched the person's connected accounts for (8 Nov, L-203).

    All empty when nothing was searched. The browser saves `account_items` to the
    project, so what was read can be seen, removed, and read by later stages.
    """
    #: The words searched for, or "" when no search was made.
    account_query: str = ""
    account_items: list[ThirdPartyItem] = Field(default_factory=list)
    #: Set when a search failed, or found files only the accounts page can open.
    account_note: str = ""


class PMInput(BaseModel):
    """User inputs for a PromptMaster session.

    FR-18: every free-text field here is concatenated into a prompt and paid for
    by the token, and `session_facts` is paid for on *every* call in a session.
    The `max_length` bounds are the generation-size control, enforced by
    FastAPI before a handler runs — see `promptmaster/limits.py`.
    """
    objective: str = Field(..., max_length=MAX_OBJECTIVE_CHARS, description="What the user wants to accomplish")
    audience: str = Field(default="General", max_length=MAX_FIELD_CHARS, description="Target audience")
    constraints: str = Field(default="", max_length=MAX_FIELD_CHARS, description="Optional constraints")
    output_format: str = Field(default="", max_length=MAX_FIELD_CHARS, description="Desired output structure (e.g. bullet points, numbered list)")
    # 4 Oct: the facts, figures and background behind the objective, kept apart
    # from it so the objective stays short. Material to use, not instructions.
    context: str = Field(default="", max_length=MAX_CONTEXT_CHARS, description="The project's source material")
    #: A sample of what good looks like (4 Nov, Sean: "an optional field for source
    #: material or a sample output … a concrete standard for depth and style").
    sample_output: str = Field(default="", max_length=MAX_SAMPLE_CHARS)
    # 7 Oct (Sean, 6 Oct): the facts and requirements the project has accepted,
    # each with its source. Every prompt that carries the context carries these
    # first (`project_context.context_block`), so every stage, check and chat
    # reads the same current evidence.
    #: The project's own (at most 200), then its folders' rules in force (at most 100).
    facts: list[AcceptedFact] = Field(default_factory=list, max_length=300)
    # 20 Oct (Sean: "citations and saved sources"): the web sources the
    # project saved, numbered [S1]… in this order.
    sources: list[SavedSource] = Field(default_factory=list, max_length=40)
    # 11 Dec (L-508): the code PromptMaster ran for the project, newest six, cited [X1]….
    runs: list[RunBrief] = Field(default_factory=list, max_length=8)
    # 11 Dec (L-510): buttons the page offers the user, so telling them to press one is not an invented step.
    page_controls: list[Annotated[str, Field(max_length=200)]] = Field(default_factory=list, max_length=12)
    # 12 Oct (Sean, Atlas and Meridian): the instructions the user applied with
    # "Change it", oldest first. Saved only on their versions, they reached no
    # later prompt, so a review held the work to the brief they had changed.
    user_instructions: list[UserInstruction] = Field(default_factory=list, max_length=20)
    # 28 Oct (Sean, HarborDesk): a sentence the user removed came back in a
    # later draft. The instruction reached later prompts; the sentence did not.
    removed_text: list[RemovedSentence] = Field(default_factory=list, max_length=30)
    # Client, 21 Oct (email 5): the user's other projects this one draws on.
    references: list[ReferencedProject] = Field(default_factory=list, max_length=5)
    # The client's call, 4 Nov: what other people wrote, ticked by the user for a
    # briefing. Read as evidence, in a block of its own; while any is here, no search.
    third_party: list[ThirdPartyItem] = Field(default_factory=list, max_length=MAX_THIRD_PARTY)
    # 25 Oct: the approvals the user gave, so no later stage or check treats an
    # approved decision as unresolved (`project_context.approvals_block`).
    approvals: list[UserApproval] = Field(default_factory=list, max_length=60)
    # 28 Nov (L-346): the decisions still to be made, so no writer states one as made.
    decisions_pending: list[PendingDecision] = Field(default_factory=list, max_length=20)
    # L-483: the stages the user chose to leave as they were when a change was offered.
    left_as_is: list[LeftAsIs] = Field(default_factory=list, max_length=20)
    #: The stage this request writes or revises, by label; "" for a check, the chat or anything else
    #: (6 Dec, L-451). Only that stage's record states its own pending approval.
    writing_stage: str = Field(default="", max_length=300)
    mode: ModeType = Field(..., description="Selected operational mode")
    # Custom mode fields (only used when mode == 'custom')
    custom_name: str = Field(default="", max_length=MAX_SHORT_TEXT_CHARS, description="Custom mode persona name")
    custom_preamble: str = Field(default="", max_length=MAX_PREAMBLE_CHARS, description="Custom mode system preamble")
    custom_tone: str = Field(default="", max_length=MAX_SHORT_TEXT_CHARS, description="Custom mode tone")
    # PM-21: two separate dials for critique — how hard to look, and how to say
    # it. Read only by evaluation and critique prompts (critique_style.py).
    critique_intensity: Literal["light", "standard", "rigorous"] = Field(default="standard")
    critique_tone: Literal["gentle", "neutral", "direct"] = Field(default="neutral")
    # Client, 21 Oct ("pick your language"). The request header is what the
    # model calls read (`promptmaster/language.py`); this copy rides with a
    # background job's saved inputs so the drain can send that header.
    language: str = Field(default="en", max_length=16)
    # Session Facts (Information Anchors, Ch5 S5) — pinned facts that anchor
    # the conversation's knowledge and get injected into every prompt.
    session_facts: list[str] = Field(
        default_factory=list,
        max_length=MAX_SESSION_FACTS,
        description="Pinned facts that anchor the session",
    )

    @field_validator("session_facts")
    @classmethod
    def _bound_each_fact(cls, facts: list[str]) -> list[str]:
        """The list length is bounded by `max_length`; this bounds each element.

        Fifty facts of unbounded size is the same unbounded prompt as one fact
        of unbounded size, and Pydantic has no per-element constraint on a
        plain `list[str]`.
        """
        oversized = next((f for f in facts if len(f) > MAX_SESSION_FACT_CHARS), None)
        if oversized is not None:
            raise ValueError(
                f"A session fact is {len(oversized):,} characters; "
                f"the limit is {MAX_SESSION_FACT_CHARS:,}. "
                "Session facts are short anchors injected into every prompt — "
                "put long material in the project context instead."
            )
        return facts


class AssembledPrompt(BaseModel):
    """Fully assembled prompt ready for LLM execution."""
    system_prompt: str = Field(..., description="System prompt with mode lock + scaffolding")
    user_prompt: str = Field(..., description="User-facing prompt with objective + context")
    scaffolding_notes: str = Field(default="", description="Internal scaffolding (hidden by default)")


class DimensionScore(BaseModel):
    """Score for a single evaluation dimension."""
    score: ScoreLevel = Field(..., description="Low, Medium, or High")
    explanation: str = Field(default="", description="One-sentence explanation")


class CompletenessResult(BaseModel):
    """Structural completeness judgment for an iteration's output.

    "blocked" (L-413, 3 Dec, a client's Willow Room): the work rightly finds that the requirements cannot
    all be met with what is available (18 seats for 24 attendees) and says so. It is a finding, not a plan
    to approve; nothing a revision does can make it complete.
    """
    status: Literal["complete", "incomplete", "blocked"]
    reason: str = Field(default="", description="Short explanation when incomplete.")


class WhyThisWorks(BaseModel):
    """Plain-language interpretation of an output's eval.

    Label flips between 'Why this works' (positive framing) and
    'What to improve' (negative framing) based on the LLM's overall judgment.
    """
    label: Literal["Why this works", "What to improve"]
    bullets: list[str] = Field(default_factory=list, description="3-4 short bullets in plain English.")


class AuditFinding(BaseModel):
    """One actionable audit finding produced by /api/audit-findings."""
    id: str = Field(..., description="Unique within a findings list.")
    category: str = Field(..., description="Short tag, e.g., 'Coverage', 'Clarity', 'Tone'.")
    summary: str = Field(..., description="One line — what's wrong.")
    suggested_change: str = Field(..., description="One line — what to do about it.")


class EvaluationResult(BaseModel):
    """Result from the evaluator LLM call."""
    alignment: DimensionScore = Field(..., description="Does output match the stated objective?")
    drift: DimensionScore = Field(..., description="Does output introduce irrelevant content?")
    clarity: DimensionScore = Field(..., description="Is the output structured and unambiguous?")
    completeness: CompletenessResult | None = Field(
        default=None,
        description="Structural completeness — set by extended eval call. Optional for backward compat.",
    )
    interpretation: WhyThisWorks | None = Field(
        default=None,
        description="Plain-language 3-4 bullet summary of why the output works or what to improve.",
    )
    # 2 Nov (Sean): a check whose model call failed came back as Medium ×3 with
    # no findings, and was saved and shown as a check that passed. The scores
    # stay for older renderers; `failed` says none of them is a judgement.
    failed: bool = Field(default=False, description="The evaluation could not run; the scores are placeholders, not a result.")
    failure: str | None = Field(default=None, description="What went wrong, in words a user can act on, when failed.")
    findings: list[AuditFinding] = Field(
        default_factory=list,
        description=(
            "FR-11: the specific defects this evaluation found. Reuses AuditFinding "
            "rather than inventing a shape, because `evaluations.findings jsonb` was "
            "pre-carved to exactly that shape and has been written empty since M1. "
            "Empty for the four-call iteration pipeline, which does not ask for them."
        ),
    )
    # PM-25: the evaluator's own statement of whether another AI pass would
    # materially improve this. None when it was not asked (older evaluations,
    # the iteration pipeline), which is "not stated", never "needed".
    further_pass_needed: bool | None = Field(default=None)
    further_pass_reason: str = Field(default="", max_length=1000)

    @property
    def needs_realignment(self) -> bool:
        """Realignment triggers if Alignment < Medium OR Drift > Medium."""
        return self.alignment.score == "Low" or self.drift.score == "High"


class Iteration(BaseModel):
    """Record of a single generate-evaluate cycle."""
    iteration_number: int = Field(..., ge=1)
    prompt_sent: str = Field(..., description="The prompt text sent to LLM")
    system_prompt_used: str = Field(default="", description="System prompt used")
    output: str = Field(..., description="LLM response text")
    mode: ModeType = Field(...)
    evaluation: EvaluationResult | None = Field(default=None)
    trigger_source: str | None = Field(
        default=None,
        description="Where this iteration came from: 'initial', 'refine', 'realignment', 'challenge', 'self_audit', 'drift_alert', 'refine_shorter', etc.",
    )
    user_rating: Literal["positive", "negative"] | None = Field(
        default=None,
        description="User's explicit rating of this iteration — 'positive' (strong) or 'negative' (poor), or None if unrated.",
    )
    summary: str | None = Field(
        default=None,
        description="Brief LLM-generated summary of what changed from the previous version. None for the first iteration.",
    )
    continuity_snapshot: "ContinuitySnapshot | None" = Field(
        default=None,
        description="Snapshot used to build this iteration's continuation prompt. Set on continuation iterations only.",
    )
    created_at: str = Field(
        default="",
        description="ISO-8601 UTC timestamp of when this version was produced (FR-10).",
    )
    model_used: str = Field(
        default="",
        description="Model that produced this version. Per-version, unlike Session.model (FR-10).",
    )
    instruction: str = Field(
        default="",
        description="The instruction or recommendation that produced this version, if any (FR-10).",
    )


class PromptTemplate(BaseModel):
    """A reusable prompt template (Book Ch7 S2)."""
    template_id: str = Field(default_factory=lambda: uuid4().hex[:8])
    name: str = Field(..., description="User-friendly template name")
    created_at: str = Field(default_factory=lambda: datetime.now(timezone.utc).isoformat())
    mode: ModeType = Field(...)
    audience: str = Field(default="General")
    constraints: str = Field(default="")
    output_format: str = Field(default="")
    objective_hint: str = Field(default="", description="Optional objective template/placeholder text")
    # Custom mode fields (only used when mode == 'custom')
    custom_name: str = Field(default="")
    custom_preamble: str = Field(default="")
    custom_tone: str = Field(default="")


class Session(BaseModel):
    """A complete PromptMaster session for persistence."""
    session_id: str = Field(default_factory=lambda: uuid4().hex[:8])
    created_at: str = Field(default_factory=lambda: datetime.now(timezone.utc).isoformat())
    objective: str
    audience: str = "General"
    constraints: str = ""
    output_format: str = ""
    mode: ModeType
    model: str = ""
    iterations: list[Iteration] = Field(default_factory=list)
    finalized: bool = False


class ChatMessage(BaseModel):
    """A single message in a per-iteration chat thread."""
    id: str = Field(..., description="UUID")
    iteration_number: int = Field(..., ge=1, description="Which iteration this chat belongs to")
    role: Literal["user", "assistant"] = Field(...)
    content: str = Field(...)
    created_at: str = Field(..., description="ISO 8601 timestamp")


class ContinuitySnapshot(BaseModel):
    """Snapshot of progress used to build a continuation prompt.

    Generated lazily when the user clicks Continue Document.
    Stored on the resulting continuation iteration for inspection.
    """
    completed_topics: list[str] = Field(default_factory=list, description="Short phrases naming each section/topic already covered.")
    current_topic: str | None = Field(default=None, description="Where the previous output trails off, if mid-section.")
    key_definitions: list[str] = Field(default_factory=list, description="Terms or constraints established earlier that the continuation must respect.")
    next_topic_hint: str | None = Field(default=None, description="What to write next, if the structure makes it obvious.")


class OutlineSection(BaseModel):
    """One section in a document outline for long-form generation."""
    id: str
    title: str
    abstract: str = Field(default="", description="One-sentence description of what this section covers.")
    status: Literal["pending", "writing", "complete", "error"] = "pending"
    content: str = ""
    revision: int = 0
    finish_reason: str | None = None
    error: str | None = None
    generated_at: str | None = None


class OutlineItem(BaseModel):
    """A chapter of a plan as it stands: what a regenerate or a repair must keep."""
    id: str = Field(..., min_length=1, max_length=64)
    title: str = Field(default="", max_length=500)
    abstract: str = Field(default="", max_length=4_000)


class LongFormState(BaseModel):
    """Tracks progress through long-form document generation."""
    state: Literal["outlining", "review_outline", "writing", "paused", "complete"]
    current_section_index: int = -1
    outline: list[OutlineSection] = Field(default_factory=list)
    continuity_snapshot: ContinuitySnapshot | None = None
    started_at: str
    completed_at: str | None = None


class DetectLongFormResponse(BaseModel):
    """Response from long-form detection call."""
    is_long_form: bool
    suggested_section_count: int = 0
    reason: str = ""


class GenerateOutlineResponse(WebUse):
    """Response from outline generation call."""
    outline: list[OutlineSection]


class GenerateSectionResponse(BaseModel):
    """Response from section content generation call."""
    content: str
    finish_reason: str
    new_snapshot: ContinuitySnapshot


# ---------------------------------------------------------------------------
# FR-06 continuity records
# ---------------------------------------------------------------------------
#
# ContinuitySnapshot (above) is a *rolling* four-field summary regenerated from
# the whole document so far. That is fine for /api/continue-document, which runs
# once, and fatal for a book: the input to the snapshot call grows linearly with
# the prose already written, so section 40 costs an order of magnitude more than
# section 4 and eventually will not fit at all. That is the ~100-page ceiling.
#
# A SectionRecord inverts it. Each record is extracted from ONE newly written
# section and then persisted, so extraction cost is constant per section and the
# drafting prompt is assembled from stored records rather than from prose.
# FR-06 names the four things it has to carry, and glossary is the one that
# exists nowhere else in the system.


class GlossaryTerm(BaseModel):
    """A term the document has defined and must keep using consistently.

    Project-scoped rather than section-scoped: the point of a glossary is that
    section 9 uses "continuity record" to mean what section 2 said it meant.
    """
    term: str
    definition: str = ""
    #: Where it was first defined, so a contradiction can be traced.
    first_seen_section_id: str = ""


class SectionRecord(BaseModel):
    """What section N leaves behind for sections N+1..M.

    Deliberately small and bounded. Everything here is written once, when the
    section is written, and read many times afterwards.
    """
    section_id: str
    section_index: int
    title: str = ""
    #: Two or three sentences. Not the prose — a projection of it.
    summary: str = ""
    glossary_terms: list[GlossaryTerm] = Field(default_factory=list)
    #: Choices this section committed the document to (scope, stance, structure).
    decisions: list[str] = Field(default_factory=list)
    #: Promises made to the reader that a later section has to keep.
    todos: list[str] = Field(default_factory=list)


class ExtractSectionRecordResponse(BaseModel):
    """Response from the record-extraction call (step 3 of a drafting job)."""
    record: SectionRecord


class SectionRevisionBrief(BaseModel):
    """A rewrite of a section that already exists (Revision and Editing stages).

    Carried by the job so a revision stage does real work on the chapters rather
    than re-showing the drafting panel. `notes` are the findings the user
    accepted in the review stages before it; `instruction` is the stage's own
    brief ("apply the accepted findings and only those", "work at the line").
    """
    stage_label: str = Field(default="", max_length=200)
    instruction: str = Field(default="", max_length=MAX_INSTRUCTION_CHARS)
    notes: str = Field(default="", max_length=40_000)
    current_content: str = Field(..., max_length=400_000)
    #: The saved work this section reports, as it stands now (C9, 9 Oct). The
    #: section was drafted from an earlier copy; where they disagree, this wins.
    record: str = Field(default="", max_length=200_000)


class SectionContinuation(BaseModel):
    """A section the model stopped writing at its length limit, to be carried on.

    `text_so_far` is the end of the section as it stands (the model needs where
    it stopped, not the whole chapter). `unfinished` is its last, incomplete
    sentence, which the reply starts with so the join is exact even when the cut
    fell in the middle of a word.
    """
    text_so_far: str = Field(..., max_length=40_000)
    unfinished: str = Field(default="", max_length=4_000)
    #: When what was cut off was a rewrite: what the rewrite has to do, and the part
    #: of the old text it had not reached (9 Nov). Empty on a first draft.
    revision_brief: str = Field(default="", max_length=8_000)
    rest_of_current: str = Field(default="", max_length=40_000)


class GenerateSectionProseResponse(BaseModel):
    """Response from the prose-only call (step 2 of a drafting job).

    Split out from GenerateSectionResponse on purpose: the drain commits this
    result — the expensive one — before it attempts extraction, so a function
    timeout between the two costs nothing but the extraction call.
    """
    content: str
    finish_reason: str
    #: A rewrite the model said does not concern this section: `content` is the section as it was (17 Nov).
    unchanged: bool = False


# Resolve forward reference for Iteration.continuity_snapshot
Iteration.model_rebuild()


class SetupRationale(BaseModel):
    """One-line 'why this' explanations for each suggested field."""
    mode: str = Field(default="")
    audience: str = Field(default="")
    constraints: str = Field(default="")
    output_format: str = Field(default="")


WorkflowKey = Literal["book", "research", "single_output", "exploration", "assessment", "email_outreach"]


class SetupSuggestion(BaseModel):
    """Suggested PMInput fields produced by the Smart Setup LLM call."""
    mode: ModeType
    audience: str
    constraints: str
    output_format: str
    rationale: SetupRationale = Field(default_factory=SetupRationale)
    #: PM-09: which workflow fits the objective, so the user is not made to
    #: know Book / Research / Single output before they have started.
    workflow: WorkflowKey = "single_output"
    workflow_reason: str = Field(default="", description="One line on why this workflow fits.")


class GuideAnswer(BaseModel):
    """One answer from the 'Guide me' path, fed back into setup."""
    question: str = Field(..., max_length=2_000)
    answer: str = Field(default="", max_length=MAX_CHAT_MESSAGE_CHARS)


class GuideQuestion(BaseModel):
    """A question the 'Guide me' path asks before recommending a setup."""
    id: str
    question: str
    #: Why it matters, in one line — a question without a reason reads as a form.
    why: str = ""
    #: Up to four short suggested answers the user can click. May be empty.
    options: list[str] = Field(default_factory=list)
    #: The options are not mutually exclusive: several may apply at once.
    multi: bool = False


# --------------------------------------------------------------------------
# Stage artifacts — the declarative workflow's generation contract
# --------------------------------------------------------------------------
#
# A Book project has thirteen stages, each producing its own artifact. The
# backend stays stateless: it is told which stage it is generating for and what
# the upstream stages already concluded, and never reads a database.


class StageDigestEntry(BaseModel):
    """One upstream stage: its summary and, since 8 Oct, its latest saved text.

    The text is the document itself (rows rendered as lines for a table stage),
    bounded by the client across all stages (digest.ts, DOCUMENTS_MAX). A check
    that saw only a 320-character summary reported facts missing that the saved
    FAQ stated; see saved_documents.py. The manuscript still travels separately.
    """
    stage_id: str = Field(..., description="The stage this came from.")
    label: str = Field(default="", description="Human label, used verbatim in the prompt.")
    summary: str = Field(default="", description="A few lines. Used when no text was sent.")
    text: str = Field(default="", max_length=200_000, description="The latest saved version, in full unless truncated.")
    version: int | None = Field(default=None, description="The saved version number the text is.")
    #: Its approval as saved (28 Nov, L-341): "approved on v1; v3 not yet approved". Empty when the stage has none.
    approval: str = Field(default="", max_length=200)
    truncated: bool = Field(default=False, description="The text was cut to fit the budget.")


class DataFileBrief(BaseModel):
    """One data file attached to the project, as a prompt may know it.

    The name, the column names, the first few rows (every row of a short file)
    and the row count — computed by the client when the file was attached. A longer
    file never reaches a model; it is read only by code run in the sandbox, at
    /data/<name>.
    """
    name: str = Field(..., max_length=200)
    kind: str = Field(default="table")
    columns: list[str] = Field(default_factory=list, max_length=60)
    sample: list[list[str]] = Field(default_factory=list, max_length=60)
    rows: int = Field(default=0)


def format_data_files(files: list["DataFileBrief"]) -> str:
    """The data files as lines a model can write code against. '' when there are none."""
    if not files:
        return ""
    lines = []
    # As many as a project may hold (MAX_FILES in lib/data/preview.ts).
    for f in files[:20]:
        cols = ", ".join(f.columns[:60]) or "(no columns read)"
        lines.append(f"- /data/{f.name} — {f.rows} {'lines' if f.kind == 'text' else 'rows'}; columns: {cols}")
        # All the preview holds: five fiscal years cut to three sent a memo's analysis to
        # the teaser for the last two (6 Nov, production). A short file is all there.
        whole = f.kind != "text" and f.rows > 0 and len(f.sample) >= f.rows
        if whole:
            lines.append("    every row of it, so use them all:")
        for row in f.sample[:60]:
            lines.append(("    " if whole else "    e.g. ") + " | ".join(str(c)[:80] for c in row))
    return "\n".join(lines)


class EstablishedFigure(BaseModel):
    """One figure an earlier, completed stage established."""
    stage: str = Field(default="", description="The stage's label.")
    name: str = Field(default="", max_length=120)
    value: str = Field(default="", max_length=60)
    context: str = Field(default="", max_length=200)


class StageDigest(BaseModel):
    """Everything a stage is allowed to know about the work before it.

    Assembled by the client, because the client already holds the project. The
    objective is carried in full — it is short, and every stage is judged
    against it — while prior stages are carried as summaries.

    `manuscript` is the one exception to "summaries only": the drafted chapters,
    sent to the stages that come after drafting (continuity, critique,
    fact-check, final review). Those stages exist to read the book; given only a
    320-character summary they reviewed the summary and said so. The client
    bounds it (see digest.ts, MANUSCRIPT_MAX).
    """
    objective: str = Field(default="", description="Full text; never summarised.")
    audience: str = Field(default="")
    prior_stages: list["StageDigestEntry"] = Field(default_factory=list, max_length=60)
    manuscript: str = Field(default="", max_length=200_000, description="Drafted chapters, bounded by the client.")
    #: This stage's own text holds the work now, corrected: the manuscript is the
    #: earlier draft, not what to work from (5 Nov, a book test).
    manuscript_is_earlier: bool = False
    #: The project's data files; empty when none is attached.
    data_files: list[DataFileBrief] = Field(default_factory=list, max_length=20)
    #: Figures earlier stages established, each exactly as that stage wrote it.
    figures: list["EstablishedFigure"] = Field(default_factory=list, max_length=60)
    #: The stages after this one, by label. Their content is out of scope here.
    later_stages: list[str] = Field(default_factory=list, max_length=40)

    #: The instruction the user reviewed, which this stage's deliverable is
    #: produced from (Single Output: Review → Output). Empty when there is none.
    reviewed_prompt: str = Field(default="", max_length=20_000)


class StageItemField(BaseModel):
    """One field of a list stage's item."""
    key: str = Field(..., description="Object key in the emitted JSON.")
    label: str = Field(default="", description="What this field means, told to the model.")
    hint: str = Field(default="", description="Optional extra instruction for this field.")
    max_chars: int | None = Field(
        default=None,
        description="The field's length limit on screen. Told to the model so a draft fits it.",
    )


class StageItemStatus(BaseModel):
    """One value a row's status may take, and who may set it.

    A status records what happened to a row, and most of them are not the
    model's to claim: "completed" means a person or a tool ran it. The client
    says which ones the model may set when it already knows the answer
    (`model_may_set`: a run that could not be executed because the data was
    never provided), and which one every generated row starts in
    (`model_default`: a work the model recalled is a candidate, not a
    retrieved source). A judgment the draft can already see in its own words —
    "addressed but not ruled out" — it may *propose* (`model_may_propose`): the
    row carries the proposal and its reason, and stays undecided until the user
    confirms it (Sean, 3 Oct: "PromptMaster proposes a status → user confirms
    or overrides → status becomes authoritative").
    """
    value: str
    label: str = ""
    requires_reason: bool = False
    model_may_set: bool = False
    model_may_propose: bool = False
    model_default: bool = False
    #: What the status certifies, in one plain line; told to the model so the
    #: draft describes what was done in the same terms.
    explain: str = Field(default="", max_length=300)


class StageItemSchema(BaseModel):
    """The shape of one item in a list stage.

    Sent by the client rather than hard-coded here, so that an Audience stage
    emitting {who, prior_knowledge, what_they_want} and a fact-check stage
    emitting {claim, source, status} run through this one endpoint with no
    server-side knowledge of either workflow.
    """
    item_label: str = Field(default="item", description="Singular noun, e.g. 'audience segment'.")
    fields: list[StageItemField] = Field(default_factory=list)
    min_items: int = Field(default=3)
    max_items: int = Field(default=8)
    #: Empty for a client that predates it; the parser then keeps its old behaviour.
    statuses: list[StageItemStatus] = Field(default_factory=list)


class StageExitCriterion(BaseModel):
    """One of a stage's declared exit criteria, carried for evaluation only.

    The engine evaluates these as pure predicates in the frontend and never
    asks a model about them — that rule is unchanged. What reaches the model
    here is the criteria's *labels*, as a statement of what this stage's
    artifact was supposed to achieve. Judging an artifact needs to know the bar
    it was written to; deciding whether a gate is open does not.
    """
    id: str = Field(default="")
    label: str = Field(default="")
    blocking: bool = Field(default=False)
    #: The user's own sign-off (L-420): never judged, and one not yet given never makes the work incomplete.
    manual: bool = Field(default=False)


class StageDescriptor(BaseModel):
    """The stage being generated for, lifted straight from the template."""
    id: str
    label: str = Field(default="")
    renderer: Literal["prose", "list", "outline", "long_form", "review", "assess", "outreach"] = "prose"
    entry_prompt_hint: str = Field(default="", description="The stage's authored instruction.")
    artifact_kind: str = Field(default="", description="Primary expected artifact kind.")
    exit_criteria: list[StageExitCriterion] = Field(
        default_factory=list,
        description=(
            "What would make this stage's artifact acceptable. Optional, so "
            "generate-stage-artifact callers that never sent it keep working."
        ),
    )


class StageItem(BaseModel):
    """One generated row. Extra keys are kept — the schema is client-defined."""
    model_config = {"extra": "allow"}

    id: str


class GenerateStageArtifactResponse(WebUse, AccountUse):
    """Prose stages fill `content`; list stages fill `items`."""
    content: str = Field(default="")
    items: list[StageItem] = Field(default_factory=list)
    finish_reason: str = Field(default="")
    #: What the writer said to the user rather than the reader, taken off the
    #: end of `content` (4 Nov). Shown as the reply; never part of the work.
    note_to_user: str = Field(default="")
    model_used: str = Field(
        default="",
        description="Model that produced this draft, resolved server-side (FR-10).",
    )


class StageRecommendation(BaseModel):
    """FR-11's "corrective recommendation when warranted", FR-12's offer.

    Carries the four things FR-14 asks a rationale to identify — the triggering
    issue, the stage it concerns, the expected benefit, and the affected scope
    — so that M4.2's recommendations surface has something to render without
    the evaluation being re-run.
    """
    id: str = Field(..., description="Unique within one evaluation.")
    title: str = Field(..., description="One line — the corrective action.")
    triggering_issue: str = Field(default="", description="What went wrong that prompts this.")
    expected_benefit: str = Field(default="", description="What applying it would fix.")
    scope: str = Field(default="", description="What it would touch, e.g. 'section 3 onward'.")
    instruction: str = Field(
        default="",
        description="The revision instruction, ready to be applied. Not applied here.",
    )


class StageEvaluationResponse(BaseModel):
    """One LLM call: scores, findings, and a corrective recommendation.

    Deliberately not `build_iteration_with_full_pipeline`. That path is four
    calls scoring against `inputs.objective`, which is the wrong question to ask
    of an Audience stage's segments — the same reason `generate-stage-artifact`
    opted out of it. FR-11 wants one result carrying a rating, an explanation,
    the artifact it concerns and a corrective recommendation; asking for all of
    them in one call is what makes the cost visible and chosen.
    """
    evaluation: EvaluationResult
    recommendation: StageRecommendation | None = Field(
        default=None,
        description="Present when a threshold was crossed. FR-12: offered, never applied.",
    )
    model_used: str = Field(
        default="",
        description="Model that scored this artifact, resolved server-side (FR-10).",
    )
