"""Long-form document orchestration: detect + outline + section helpers.

Pure functions and helpers used by routers/long_form.py.
Reuses promptmaster.continuity for snapshot regeneration.
"""

from __future__ import annotations

import logging
import re
import uuid

from .notation import NOTATION_RULE
from .reader_text import READER_TEXT_RULE, WRITING_RULES
from .continuity import generate_continuity_snapshot
from .conversation import _prose_system, _shared_system
from .llm_client import OpenRouterClient, OpenRouterDeadlineError
from .schemas import (
    ContinuitySnapshot,
    DetectLongFormResponse,
    GenerateSectionProseResponse,
    OutlineItem,
    SectionContinuation,
    SectionRevisionBrief,
    GenerateSectionResponse,
    GlossaryTerm,
    OutlineSection,
    PMInput,
    SectionRecord,
)
from .project_context import context_line

logger = logging.getLogger(__name__)


_DETECT_SYSTEM = (
    "You are a classifier. Given a user's writing request, decide if it is a "
    "long-form document (multi-section deliverable, paper, report, book chapter, "
    "BRD, white paper, proposal of more than a couple pages). Return JSON only."
)


def build_detect_prompt(inputs: PMInput) -> tuple[str, str]:
    """Build (system, user) prompts for the long-form classifier."""
    user = (
        f"Objective: {inputs.objective}\n"
        f"Audience: {inputs.audience}\n"
        f"Constraints: {inputs.constraints or '(none)'}\n"
        f"{context_line(inputs)}"
        f"Output format: {inputs.output_format or '(none)'}\n\n"
        "Return JSON with fields:\n"
        "- is_long_form: true if this needs multiple sections / pages; false for short asks\n"
        "- suggested_section_count: integer estimate of section count if long-form, else 0\n"
        "- reason: one short sentence explaining the call"
    )
    return _DETECT_SYSTEM, user


async def detect_long_form(
    client: OpenRouterClient,
    model: str | None,
    inputs: PMInput,
) -> DetectLongFormResponse:
    """Classify whether the request is long-form. Falls back to negative on any error."""
    system, user = build_detect_prompt(inputs)
    try:
        result, _usage = await client.generate_json(
            prompt=user,
            system=system,
            temperature=0.1,
            max_tokens=200,
            model=model,
        )
    except Exception as e:
        logger.warning(f"Long-form detect failed, defaulting to negative: {e}")
        return DetectLongFormResponse(is_long_form=False, suggested_section_count=0, reason="")

    return DetectLongFormResponse(
        is_long_form=bool(result.get("is_long_form", False)),
        suggested_section_count=int(result.get("suggested_section_count", 0) or 0),
        reason=str(result.get("reason", "")),
    )


_OUTLINE_SYSTEM = (
    "You design clear, well-scoped outlines for long-form documents. "
    "Each section title is concrete and non-overlapping. Each abstract is a "
    "single sentence describing what that section covers. You produce the "
    "outline only: an objective such as \"write a book\" is what the outline "
    "serves, and the sections are written later, from it. Return JSON only."
)


def _later_stages_rule(later_stages: list[str] | None) -> str:
    """5 Nov (a book test): the chapter plan held a "Review Note" section, and a section
    writer sees the outline and its own text, never the other chapters, so the note could
    only say the text was not available. A later stage does that work, with the chapters
    in front of it."""
    labels = [l.strip() for l in (later_stages or []) if l.strip()]
    if not labels:
        return ""
    return (
        f"The stages after these sections are: {'; '.join(labels[:12])}. They do their own work, with the "
        "written sections in front of them. Plan only the work itself: no section for checking, reviewing "
        "or reporting on the other sections, and no section for what one of those stages produces.\n\n"
    )


def _existing_chapters_rule(existing: list[OutlineItem] | None) -> str:
    """7 Nov, production: regenerating a chapter plan gave all eight documents new
    identities, and each one had to be put back by hand."""
    if not existing:
        return ""
    lines = "\n".join(f"- id {i.id}: {i.title} — {i.abstract}" for i in existing)
    return (
        "EXISTING CHAPTERS, already written. Keep each one whose subject still belongs, with its id, changing "
        "its title and abstract only as far as the work now needs. A chapter you add has an empty id.\n"
        f"{lines}\n\n"
    )


def _earlier_stages_block(governing: str) -> str:
    """1 Dec second pass (a book retest on production): a designed book had an approved Outline stage
    (Pebble the cat, "Pebble's Job", "The Fog", "Home"), and the chapter plan after it was written from
    the brief alone: three chapters about another cat. The chapters are written against both, so they
    could match neither."""
    if not governing.strip():
        return ""
    return (
        "THE EARLIER STAGES (their latest saved versions; they govern). Where they set out the parts of the "
        "work (the chapters or sections, their order, names, characters and what happens in each), the plan's "
        "sections are those parts, in that order, with those names. Never plan different ones:\n"
        f"--- BEGIN ---\n{governing.strip()}\n--- END ---\n\n"
    )


def build_outline_prompt(
    inputs: PMInput,
    suggested_section_count: int,
    later_stages: list[str] | None = None,
    existing: list[OutlineItem] | None = None,
    governing: str = "",
    min_sections: int = 0,
) -> tuple[str, str]:
    """Build (system, user) prompts for outline generation."""
    user = (
        f"Objective: {inputs.objective}\n"
        f"Audience: {inputs.audience}\n"
        f"Constraints: {inputs.constraints or '(none)'}\n"
        f"{context_line(inputs)}"
        f"{_earlier_stages_block(governing)}"
        f"Output format: {inputs.output_format or '(none)'}\n"
        f"Target section count: {suggested_section_count} (use this as a guide; "
        "adjust if the objective genuinely needs more or fewer).\n"
        # 6 Nov (prod, a six-chapter book): with no plan yet the target is the
        # minimum, 3, and the model took it: "Chapter 3 … and Chapter 4 …".
        "The brief wins over the target: when it names chapters or parts (\"a six-chapter book\"), each one is its "
        "own section, and anything else it asks to be written (a short outline, an appendix) is its own section too. "
        "Never put two chapters in one section.\n"
        f"{_min_sections_rule(min_sections)}\n"
        f"{_later_stages_rule(later_stages)}"
        f"{_existing_chapters_rule(existing)}"
        "Return JSON with one field:\n"
        f"- outline: array of {'{\"id\": string, \"title\": string, \"abstract\": string}' if existing else '{\"title\": string, \"abstract\": string}'}\n\n"
        "Each abstract must be ONE short sentence (≤20 words) describing what that "
        "section will cover. Titles must be concrete and non-overlapping."
    )
    return _OUTLINE_SYSTEM, user


_OUTLINE_REVISE_SYSTEM = (
    "You update a chapter plan after something it was built on changed. The chapters already exist and "
    "people may have written them, so the plan keeps its shape: every chapter stays, with its id. Change a "
    "title or an abstract only as far as the change requires, and leave the rest word for word. Say what is "
    "true now: no old figure stays beside its new one. Return JSON only."
)


def build_outline_revision_prompt(inputs: PMInput, items: list[OutlineItem], reason: str, governing: str = "") -> tuple[str, str]:
    lines = "\n".join(f"- id {i.id}: {i.title} — {i.abstract}" for i in items)
    user = (
        f"Objective: {inputs.objective}\n"
        f"Audience: {inputs.audience}\n"
        f"Constraints: {inputs.constraints or '(none)'}\n"
        f"{context_line(inputs)}\n"
        f"{_governing_block(governing)}"
        f"WHAT CHANGED:\n{reason}\n\n"
        f"THE CHAPTER PLAN AS IT STANDS:\n{lines}\n\n"
        'Return {"items": [{"id": string, "title": string, "abstract": string}], "restructure": string}. '
        "items holds every chapter above, with its id. Each abstract stays ONE short sentence. "
        "restructure is empty unless the change means a chapter has to be added, removed or split: then say so, "
        "in one sentence, and still return every chapter."
    )
    return _OUTLINE_REVISE_SYSTEM, user


async def revise_outline(
    client: OpenRouterClient,
    model: str | None,
    inputs: PMInput,
    items: list[OutlineItem],
    reason: str,
    governing: str = "",
) -> tuple[list[OutlineItem], str]:
    """The plan's chapters with what changed carried in. Ids come from the plan, never the model."""
    system, user = build_outline_revision_prompt(inputs, items, reason, governing)
    result, _usage = await client.generate_json(prompt=user, system=system, temperature=0.2, max_tokens=4096, model=model)
    returned = {str(r.get("id") or ""): r for r in (result.get("items") or []) if isinstance(r, dict)}
    revised: list[OutlineItem] = []
    for item in items:
        r = returned.get(item.id, {})
        revised.append(OutlineItem(
            id=item.id,
            title=str(r.get("title") or item.title).strip()[:500] or item.title,
            abstract=str(r.get("abstract") or item.abstract).strip()[:4_000],
        ))
    return revised, str(result.get("restructure") or "").strip()[:400]


def _min_sections_rule(min_sections: int) -> str:
    """The stage's own minimum (12 Dec, the client's one-chapter book: the plan came back as one section, which the
    stage's "at least two named sections" could never accept, and Go failed with nothing to approve)."""
    if min_sections < 2:
        return ""
    return (
        f"The plan needs at least {min_sections} sections. When the brief asks for one chapter, story or piece, "
        "split it into its own parts (its scenes, sections or movements, in order), each its own section, so the "
        "plan has at least that many. Add nothing the brief does not ask for.\n"
    )


def _outline_items(raw_outline: list, existing: list[OutlineItem] | None) -> list[OutlineSection]:
    known = {i.id for i in existing or []}
    used: set[str] = set()
    sections: list[OutlineSection] = []
    for raw in raw_outline:
        if not isinstance(raw, dict):
            continue
        given = str(raw.get("id") or "").strip()
        keep = given in known and given not in used
        if keep:
            used.add(given)
        sections.append(OutlineSection(
            id=given if keep else str(uuid.uuid4()),
            title=str(raw.get("title", "Untitled")),
            abstract=str(raw.get("abstract", "")),
        ))
    return sections


async def generate_outline(
    client: OpenRouterClient,
    model: str | None,
    inputs: PMInput,
    suggested_section_count: int,
    later_stages: list[str] | None = None,
    existing: list[OutlineItem] | None = None,
    governing: str = "",
    min_sections: int = 0,
) -> list[OutlineSection]:
    """Generate an outline. Returns OutlineSection[] with auto-assigned ids and default fields.

    With `existing`, a chapter the model kept comes back with its id, so what is
    written under it stays attached. An id it invented or repeated is replaced.
    With `governing`, the earlier stages' text, the plan follows the parts they set out.
    """
    system, user = build_outline_prompt(
        inputs, max(suggested_section_count, min_sections), later_stages, existing, governing, min_sections
    )
    result, _usage = await client.generate_json(
        prompt=user,
        system=system,
        temperature=0.4,
        max_tokens=2048,
        model=model,
    )
    raw_outline = result.get("outline")
    if not isinstance(raw_outline, list):
        raise ValueError(f"generate_outline expected list, got {type(raw_outline).__name__}")
    sections = _outline_items(raw_outline, existing)
    named = [s for s in sections if s.title.strip()]
    if min_sections >= 2 and len(named) < min_sections:
        # One more call, told what came back and what the stage needs; whatever it returns is the plan.
        retry, _usage = await client.generate_json(
            prompt=(
                f"{user}\n\nYour plan had {len(named)} section(s): "
                f"{'; '.join(s.title for s in named) or '(none)'}. It needs at least {min_sections}. "
                "Split the work into its own parts, in order, each its own section."
            ),
            system=system,
            temperature=0.4,
            max_tokens=2048,
            model=model,
        )
        again = retry.get("outline")
        if isinstance(again, list):
            more = _outline_items(again, existing)
            if len([s for s in more if s.title.strip()]) > len(named):
                return more
    return sections


def _format_outline_for_prompt(outline: list[OutlineSection], current_index: int) -> str:
    """Render outline as a numbered list with a marker on the section being written."""
    lines = []
    for i, section in enumerate(outline):
        marker = " ← WRITING NOW" if i == current_index else ""
        lines.append(f"{i + 1}. {section.title}{marker}\n   {section.abstract}")
    return "\n".join(lines)


def _format_snapshot_for_prompt(snapshot: ContinuitySnapshot | None) -> str:
    if snapshot is None:
        return "(no prior sections)"
    parts = []
    if snapshot.completed_topics:
        parts.append(f"Completed topics: {', '.join(snapshot.completed_topics)}")
    # current_topic was generated, stored and then silently dropped here, which
    # meant the one field describing where the last section trailed off never
    # reached the model that had to continue from it.
    if snapshot.current_topic:
        parts.append(f"Trailing off mid-topic: {snapshot.current_topic}")
    if snapshot.key_definitions:
        parts.append(f"Key definitions: {'; '.join(snapshot.key_definitions)}")
    if snapshot.next_topic_hint:
        parts.append(f"Next topic hint: {snapshot.next_topic_hint}")
    return "\n".join(parts) if parts else "(no prior context recorded)"


# ---------------------------------------------------------------------------
# Bounded context (FR-06)
# ---------------------------------------------------------------------------
#
# These caps are the whole reason a book can exceed ~100 pages. Every part of
# the section prompt that would otherwise grow with the prose already written is
# clipped to a constant here, so the prompt for section 40 is the same size as
# the prompt for section 4. The outline is the only O(n) term and it is fixed
# for the life of the project, which is what makes the growth flat rather than
# merely slow.

#: Full summaries for the sections immediately behind this one. Earlier sections
#: are omitted entirely rather than truncated — their titles and abstracts are
#: already in the FULL OUTLINE block, so repeating them buys nothing.
_MAX_RECENT_SUMMARIES = 3
#: The glossary is the one thing that legitimately accumulates, so it is capped
#: and kept newest-first: a term defined in section 30 matters more to section 31
#: than one defined in section 2 and never used since.
_MAX_GLOSSARY_TERMS = 24
_MAX_DECISIONS = 10
_MAX_TODOS = 10
#: The previous section is included for tonal anchoring only, so its tail is as
#: good as the whole thing and does not scale with how long sections get.
_PREV_SECTION_TAIL_CHARS = 1500
#: Grounding for the LEGACY rolling snapshot. Same reasoning, applied to the
#: path that predates records.
_SNAPSHOT_GROUNDING_CHARS = 12000


def _tail(text: str, limit: int) -> str:
    """Keep the last `limit` characters, marking the cut so the model knows."""
    if len(text) <= limit:
        return text
    return "…(earlier text omitted)…\n" + text[-limit:]


def _dedupe_glossary(records: list[SectionRecord]) -> list[GlossaryTerm]:
    """Newest definition of each term wins, newest terms first, then capped."""
    seen: dict[str, GlossaryTerm] = {}
    for record in reversed(records):
        for term in record.glossary_terms:
            key = term.term.strip().lower()
            if key and key not in seen:
                seen[key] = term
    return list(seen.values())[:_MAX_GLOSSARY_TERMS]


def _format_records_for_prompt(records: list[SectionRecord]) -> str:
    """Render persisted continuity records as a fixed-size context block."""
    if not records:
        return "(no prior sections)"

    ordered = sorted(records, key=lambda r: r.section_index)
    parts: list[str] = []

    recent = ordered[-_MAX_RECENT_SUMMARIES:]
    if recent:
        lines = [f"- {r.title or f'Section {r.section_index + 1}'}: {r.summary}" for r in recent if r.summary]
        if lines:
            parts.append("Recently written:\n" + "\n".join(lines))

    glossary = _dedupe_glossary(ordered)
    if glossary:
        terms = "; ".join(f"{t.term} — {t.definition}" if t.definition else t.term for t in glossary)
        parts.append(f"Established terms (use these exactly, do not redefine): {terms}")

    decisions: list[str] = []
    todos: list[str] = []
    for record in reversed(ordered):
        for d in record.decisions:
            if len(decisions) < _MAX_DECISIONS:
                decisions.append(d)
        for t in record.todos:
            if len(todos) < _MAX_TODOS:
                todos.append(t)

    if decisions:
        parts.append("Decisions already made: " + "; ".join(decisions))
    if todos:
        parts.append("Promises still owed to the reader: " + "; ".join(todos))

    return "\n".join(parts) if parts else "(no prior context recorded)"


_SECTION_INSTRUCTION = (
    "LONG-FORM EXECUTION MODE: You are writing ONE section of a multi-section "
    "document. Write only the section indicated below. Do NOT outline, do NOT "
    "summarize what other sections will cover, do NOT include meta commentary. "
    "Write the actual prose for this section, in the voice the tone guidance "
    "describes. Headings, bullet scaffolds and numbered sub-plans are wrong here "
    "even if your mode normally produces them: the reader gets continuous prose. "
    # 9 Nov, production: Chapter 1 came back as "I have not written Chapter 1 ... until you
    # approve a plan", because an earlier stage said the plan is approved before writing.
    "The plan is approved and this section is due now. Never reply with a plan, a status, a "
    "question or a request for approval. If something seems missing, write the section from "
    "what you have."
)


def _section_system(stage_hint: str) -> str:
    """The section instruction, with the drafting stage's own hint when it has one.

    The Book's Drafting stage says how a chapter is to be written ("stay inside
    that abstract", "write to the audience segments as described"). It never
    reached the chapter prompt: the request had no field for it.
    """
    hint = stage_hint.strip()
    return _SECTION_INSTRUCTION + "\n\n" + NOTATION_RULE + "\n\n" + READER_TEXT_RULE + "\n\n" + WRITING_RULES + (f"\n\nTHIS STAGE:\n{hint}" if hint else "")


def _governing_block(governing: str) -> str:
    """The earlier stages' current text (7 Nov, production). A document regenerated
    from its outline alone came back with a schedule the Core plan did not hold."""
    if not governing.strip():
        return ""
    return (
        "THE CURRENT PLAN AND EARLIER STAGES (their latest saved versions, and they govern: where the outline, "
        "the prior context or an earlier draft of this section disagrees with them, follow these. Anything they "
        "say about approvals, or about what must happen before writing, has already happened):\n"
        f"--- BEGIN ---\n{governing.strip()}\n--- END ---\n\n"
    )


def build_section_prompt(
    inputs: PMInput,
    outline: list[OutlineSection],
    section_index: int,
    prior_snapshot: ContinuitySnapshot | None,
    prev_section_content: str,
    records: list[SectionRecord] | None = None,
    stage_hint: str = "",
    governing: str = "",
) -> tuple[str, str]:
    """Build (system, user) prompts for one section's generation.

    `records` is the FR-06 path and takes precedence when supplied: persisted
    per-section records compose into a fixed-size context block. `prior_snapshot`
    remains for the older session flow, which has no record store behind it.

    The size of what this returns does not grow with the number of sections
    already written — see the caps above. That property is asserted directly by
    the bounded-context test, because it is the difference between a document
    that can be finished and one that stalls at around a hundred pages.
    """
    target = outline[section_index]
    outline_text = _format_outline_for_prompt(outline, section_index)
    if records:
        context_text = _format_records_for_prompt(records)
    else:
        context_text = _format_snapshot_for_prompt(prior_snapshot)

    system = _prose_system(inputs, _section_system(stage_hint))
    user = (
        f"Original objective: {inputs.objective}\n"
        f"Audience: {inputs.audience}\n"
        f"Constraints: {inputs.constraints or '(none)'}\n"
        f"{context_line(inputs)}"
        f"Output format: {inputs.output_format or '(none)'}\n\n"
        f"{_governing_block(governing)}"
        f"FULL OUTLINE:\n{outline_text}\n\n"
        f"PRIOR CONTEXT:\n{context_text}\n\n"
        f"IMMEDIATELY PREVIOUS SECTION (for tonal/stylistic anchoring; do NOT repeat):\n"
        f"{_tail(prev_section_content, _PREV_SECTION_TAIL_CHARS) or '(none — this is the first section)'}\n\n"
        f"WRITE SECTION {section_index + 1}: {target.title}\n"
        f"This section covers: {target.abstract}\n\n"
        "Write only the prose for this section. Do not include the section title or "
        "number, or any line about which instruction you followed or set aside; just the body content. Stay focused on what this section's abstract says.\n\n"
        # The same finding was made again in Results, Validation, Discussion,
        # Threats and Conclusion (the client's 1 Oct feedback, item 31).
        "SAY EACH THING ONCE. The outline and the prior context show what earlier "
        "sections have already established. Do not restate a finding, a figure, a "
        "caveat or a recommendation that an earlier section has made: build on it, "
        "or refer back to it in a clause. If this section's brief overlaps an "
        "earlier one, write only what is new here. A shorter section that adds "
        "something is better than a full one that repeats.\n\n"
        # A "short report" for an executive came to 2,673 words over four
        # sections (production pass, 2026-10-01).
        "LENGTH. Keep to any length the constraints or this section's brief give. "
        "When the brief asks for brevity ('briefly', 'a few sentences', 'only what "
        "bears on the decision'), or the output is a memo, a brief or a short "
        "report for someone who has to decide, write a few short paragraphs — "
        "roughly 150 to 300 words — and stop. Never pad a section to look thorough.\n\n"
        # The same draft described patterns in data nobody had provided.
        "REPORT ONLY WHAT IS ON RECORD. The section's brief and the prior context "
        "are everything that was established. Where they say something was not "
        "run, not provided or not measured — or give no result at all — say that "
        "plainly: what was planned, and that there is no result yet. Never write "
        "that a pattern, a number or a finding was observed unless the brief or "
        "the prior context states it."
    )
    return system, user


def build_section_revision_prompt(
    inputs: PMInput,
    outline: list[OutlineSection],
    section_index: int,
    revision: SectionRevisionBrief,
    stage_hint: str = "",
    governing: str = "",
) -> tuple[str, str]:
    """Build (system, user) prompts to rewrite one existing section.

    The section's own current text is the input, not the outline: a revision
    that re-drafts from the abstract throws away everything the user kept. The
    notes are shared across every section of the manuscript, so the model is
    told to act only on the ones that concern this section.
    """
    target = outline[section_index]
    system = _prose_system(inputs, _section_system(stage_hint))
    notes = revision.notes.strip() or "(none — work from the stage brief alone)"
    user = (
        f"Original objective: {inputs.objective}\n"
        f"Audience: {inputs.audience}\n"
        f"Constraints: {inputs.constraints or '(none)'}\n"
        f"{context_line(inputs)}\n"
        f"{_governing_block(governing)}"
        f"FULL OUTLINE:\n{_format_outline_for_prompt(outline, section_index)}\n\n"
        f"STAGE: {revision.stage_label or 'Revision'}\n"
        f"STAGE BRIEF: {revision.instruction or 'Revise this section.'}\n\n"
        "FINDINGS THE USER ACCEPTED (they cover the whole manuscript — apply only the ones "
        f"that concern this section, and leave the rest alone):\n{notes}\n\n"
        f"{_record_block(revision.record)}"
        f"THE CURRENT TEXT OF SECTION {section_index + 1}: {target.title}\n"
        f"--- BEGIN SECTION ---\n{revision.current_content}\n--- END SECTION ---\n\n"
        "Return the whole section as it should now read — prose only, no title, no notes "
        "on what you changed or which instruction you followed or set aside. If nothing here applies "
        f"to this section, reply with exactly {SECTION_UNCHANGED} and nothing else: do not write it out again."
    )
    return system, user


#: What the model replies when a section it was asked to carry on is already finished.
SECTION_COMPLETE = "SECTION ALREADY COMPLETE"

#: What the model replies when a rewrite does not concern the section (17 Nov). Writing
#: the section back out cost about $0.27 a time, and Sean's book paid it 237 times for
#: a retitle the chapters already carried.
SECTION_UNCHANGED = "SECTION UNCHANGED"

SECTION_MAX_TOKENS = 4096
#: The most a rewrite of one section is given. Past this it is carried on, as a draft is.
REWRITE_MAX_TOKENS = 16_384


def _section_token_limit(revision: SectionRevisionBrief | None) -> int:
    """A rewrite hands back the whole section, so it needs room for the whole section. At 4,096 a
    4,200-word chapter was cut off on every rewrite, before reaching its own end (9 Nov)."""
    if revision is None:
        return SECTION_MAX_TOKENS
    return min(REWRITE_MAX_TOKENS, max(SECTION_MAX_TOKENS, len(revision.current_content) // 3 + 512))


def build_section_continuation_prompt(
    inputs: PMInput,
    outline: list[OutlineSection],
    section_index: int,
    continuation: SectionContinuation,
    stage_hint: str = "",
    governing: str = "",
) -> tuple[str, str]:
    """Build (system, user) prompts to carry on a section cut off at the length limit.

    8 Nov, production: eight of a book's chapters ended mid-sentence, one at
    "Tet", because a chapter was one call of 4,096 tokens. The reply starts from
    the unfinished sentence so the caller can replace that sentence whole.
    """
    target = outline[section_index]
    system = _prose_system(inputs, _section_system(stage_hint))
    sentence = continuation.unfinished.strip()
    start = (
        f'Its last sentence is unfinished: "{sentence}". Begin your reply with that sentence, '
        "from its first word, finish it, and carry on."
        if sentence
        else "It stops at the end of a sentence. Carry on with what comes next."
    )
    user = (
        f"Original objective: {inputs.objective}\n"
        f"Audience: {inputs.audience}\n"
        f"Constraints: {inputs.constraints or '(none)'}\n"
        f"{context_line(inputs)}"
        f"{_governing_block(governing)}"
        f"FULL OUTLINE:\n{_format_outline_for_prompt(outline, section_index)}\n\n"
        f"SECTION {section_index + 1}: {target.title}\n"
        f"This section covers: {target.abstract}\n\n"
        f"--- THE END OF THE SECTION AS IT STANDS ---\n{continuation.text_so_far}\n--- WHERE IT STOPS ---\n\n"
        f"{_rewrite_in_progress(continuation)}"
        f"The section was cut off by a length limit before it was finished. {start} "
        "Write only what comes next: nothing from before that point, no title, no note about what you did. "
        "Finish the section as its brief requires, keep to any length its brief or the constraints give, "
        "and end on a complete sentence. "
        f"If the section is in fact already complete, reply with exactly: {SECTION_COMPLETE}"
    )
    return system, user


def _rewrite_in_progress(continuation: SectionContinuation) -> str:
    """9 Nov, production: a rewrite asked for one closing sentence. It was cut off before the end,
    and the continuation, told nothing of the rewrite and shown none of the old text, wrote a new
    ending of its own. The last part of a long section was being replaced on every revision."""
    brief = continuation.revision_brief.strip()
    rest = continuation.rest_of_current.strip()
    if not brief and not rest:
        return ""
    return (
        "THIS SECTION WAS BEING REWRITTEN WHEN IT WAS CUT OFF.\n"
        + (f"WHAT THE REWRITE HAS TO DO:\n{brief}\n\n" if brief else "")
        + (
            f"--- THE SECTION AS IT READ BEFORE THE REWRITE, FROM ABOUT THIS POINT ON ---\n{rest}\n--- END OF THE OLD TEXT ---\n"
            "Carry on by following that old text from the point reached, word for word wherever the rewrite does not change it.\n"
            if rest
            else ""
        )
        + "Whatever the rewrite asks for that has not been done yet is yours to do now, including anything it asks for at the end.\n\n"
    )


def _record_block(record: str) -> str:
    """The saved work a section reports, as it stands now (C9, 9 Oct).

    A section is drafted from its stages' work as it was when the outline was
    approved. On the production replay of the sequence test the Experiment
    record was later repaired to show both induction proofs worked by hand,
    and Revision kept the section's "not run" because nothing told it
    otherwise. Where the section and the record disagree, the record wins.
    """
    if not record.strip():
        return ""
    return (
        "THE SAVED RECORD THIS SECTION REPORTS (latest saved versions — this is the record):\n"
        f"--- BEGIN RECORD ---\n{record.strip()}\n--- END RECORD ---\n"
        "Where the current text says something was not done, not run, missing, open or not on "
        "record, and this record or an accepted project fact shows it was done, correct the "
        "text to report it as the record does. Where the record says something was not done, "
        "the text must not claim it was. Change nothing else.\n\n"
    )


async def generate_section_prose(
    client: OpenRouterClient,
    model: str | None,
    inputs: PMInput,
    outline: list[OutlineSection],
    section_index: int,
    prior_snapshot: ContinuitySnapshot | None = None,
    prev_section_content: str = "",
    records: list[SectionRecord] | None = None,
    deadline: float | None = None,
    revision: SectionRevisionBrief | None = None,
    stage_hint: str = "",
    continuation: SectionContinuation | None = None,
    governing: str = "",
) -> GenerateSectionProseResponse:
    """Write one section. One LLM call, and nothing else.

    This is the expensive half, and it is separate from record extraction so
    that the drain can commit the prose the moment it exists. Anything that
    happens after this call returns is, by construction, cheap to redo.

    With `revision`, the section is rewritten from its current text rather than
    drafted from the outline.
    """
    if continuation is not None:
        system, user = build_section_continuation_prompt(
            inputs=inputs, outline=outline, section_index=section_index, continuation=continuation, stage_hint=stage_hint, governing=governing
        )
    elif revision is not None:
        system, user = build_section_revision_prompt(
            inputs=inputs, outline=outline, section_index=section_index, revision=revision, stage_hint=stage_hint, governing=governing
        )
    else:
        system, user = build_section_prompt(
            inputs=inputs,
            outline=outline,
            section_index=section_index,
            prior_snapshot=prior_snapshot,
            prev_section_content=prev_section_content,
            records=records,
            stage_hint=stage_hint,
            governing=governing,
        )

    content, _usage, finish_reason = await client.generate_with_meta(
        prompt=user,
        system=system,
        temperature=0.7,
        max_tokens=_section_token_limit(revision),
        model=model,
        deadline=deadline,
    )
    if continuation is not None and content.strip().rstrip(".") == SECTION_COMPLETE:
        return GenerateSectionProseResponse(content="", finish_reason="stop")
    if revision is not None and content.strip().strip("*").rstrip(".").upper() == SECTION_UNCHANGED:
        # The section as it was, said so: the caller keeps it and makes no record call.
        return GenerateSectionProseResponse(content=revision.current_content, finish_reason="stop", unchanged=True)
    return GenerateSectionProseResponse(content=strip_process_note(content), finish_reason=finish_reason)


#: "I followed the saved record …; I set aside …" — the precedence rule's reply line.
_PROCESS_NOTE = re.compile(r"^\s*(?:I\s+)?followed\b[^\n]*\bset aside\b[^\n]*(?:\n|$)", re.IGNORECASE)


def strip_process_note(content: str) -> str:
    """A section opening with the line the precedence rule asks for *in a reply*.

    The rule says "in the work itself, just follow it", and on the production
    replay of 9 Oct every chapter of a research report still began "I followed
    the saved record …; I set aside …". It is a note to the user, not the
    report's prose, so a leading one is removed.
    """
    stripped = _PROCESS_NOTE.sub("", content, count=1)
    return stripped.lstrip("\n") if stripped != content else content


_RECORD_SYSTEM = (
    "You extract a small structured continuity record from ONE freshly written "
    "section of a longer document, so that later sections stay consistent with it "
    "without having to re-read the whole document. Be terse. Return JSON only."
)


def build_section_record_prompt(
    section_title: str,
    section_content: str,
    existing_terms: list[str],
) -> tuple[str, str]:
    """Build (system, user) prompts for record extraction.

    Note what is NOT here: the rest of the document. The input is one section
    plus the *names* of terms already in the glossary. That is what keeps the
    extraction call constant-cost, and it is the inversion the old
    whole-document snapshot call could not do.
    """
    known = ", ".join(existing_terms[:_MAX_GLOSSARY_TERMS]) if existing_terms else "(none yet)"
    user = (
        f"Section title: {section_title or '(untitled)'}\n"
        f"Terms already defined earlier in the document: {known}\n\n"
        "Read the section below and return JSON with these fields:\n"
        '- summary: 2-3 sentences describing what this section actually said\n'
        '- glossary_terms: array of {"term": string, "definition": string} for terms this '
        "section DEFINES or uses in a specific technical sense. Do NOT repeat terms already "
        "listed above unless this section changed their meaning. Empty array if none.\n"
        "- decisions: array of short strings naming choices this section commits the "
        "document to (scope, stance, structure). Empty array if none.\n"
        "- todos: array of short strings for anything this section explicitly promises to "
        "cover later. Empty array if none.\n\n"
        "SECTION:\n"
        f"{section_content}\n\n"
        "Return JSON only."
    )
    return _RECORD_SYSTEM, user


async def extract_section_record(
    client: OpenRouterClient,
    model: str | None,
    section_id: str,
    section_index: int,
    section_title: str,
    section_content: str,
    existing_terms: list[str],
    deadline: float | None = None,
) -> SectionRecord:
    """Extract one section's continuity record. One LLM call over one section.

    Defensive parsing throughout, matching the house idiom: a malformed row is
    skipped rather than fatal. A record is an optimisation for later sections —
    losing one degrades continuity, but throwing away prose that is already
    written and paid for would be far worse.
    """
    system, user = build_section_record_prompt(section_title, section_content, existing_terms)
    try:
        result, _usage = await client.generate_json(
            prompt=user,
            system=system,
            temperature=0.2,
            max_tokens=768,
            model=model,
            deadline=deadline,
        )
    except OpenRouterDeadlineError:
        # The drain distinguishes this from a bad response: it means "re-queue
        # me", not "this section is broken".
        raise
    except Exception as e:
        logger.warning(f"Section record extraction failed, returning a bare record: {e}")
        return SectionRecord(section_id=section_id, section_index=section_index, title=section_title)

    terms: list[GlossaryTerm] = []
    raw_terms = result.get("glossary_terms")
    if isinstance(raw_terms, list):
        for raw in raw_terms:
            if not isinstance(raw, dict):
                continue
            name = str(raw.get("term", "")).strip()
            if not name:
                continue
            terms.append(GlossaryTerm(
                term=name,
                definition=str(raw.get("definition", "") or ""),
                first_seen_section_id=section_id,
            ))

    def _strings(key: str) -> list[str]:
        raw = result.get(key)
        if not isinstance(raw, list):
            return []
        return [str(x).strip() for x in raw if isinstance(x, (str, int, float)) and str(x).strip()]

    return SectionRecord(
        section_id=section_id,
        section_index=section_index,
        title=section_title,
        summary=str(result.get("summary", "") or ""),
        glossary_terms=terms,
        decisions=_strings("decisions"),
        todos=_strings("todos"),
    )


async def generate_section(
    client: OpenRouterClient,
    model: str | None,
    inputs: PMInput,
    outline: list[OutlineSection],
    section_index: int,
    prior_snapshot: ContinuitySnapshot | None,
    prev_section_content: str,
) -> GenerateSectionResponse:
    """Generate one section's content + regenerate the rolling continuity snapshot.

    The legacy single-call path, kept for /api/generate-section and the session
    flow that has no record store behind it. Job-driven drafting does NOT use
    this: it calls generate_section_prose and extract_section_record as two
    separately committed steps, so that a worker dying between them cannot
    discard prose the user has already paid for.
    """
    prose = await generate_section_prose(
        client=client,
        model=model,
        inputs=inputs,
        outline=outline,
        section_index=section_index,
        prior_snapshot=prior_snapshot,
        prev_section_content=prev_section_content,
    )

    # Ground the snapshot in the recent document rather than all of it. This used
    # to concatenate every completed section, which made the snapshot call's
    # input grow linearly with the document — the same ceiling SectionRecord
    # exists to remove, reached here one call later.
    completed_so_far = "\n\n".join(
        s.content for s in outline[:section_index] if s.status == "complete" and s.content
    )
    merged = (completed_so_far + "\n\n" + prose.content).strip() if completed_so_far else prose.content
    merged_for_snapshot = _tail(merged, _SNAPSHOT_GROUNDING_CHARS)

    new_snapshot = await generate_continuity_snapshot(
        client=client,
        model=model,
        inputs=inputs,
        previous_output=merged_for_snapshot,
    )

    return GenerateSectionResponse(
        content=prose.content,
        finish_reason=prose.finish_reason,
        new_snapshot=new_snapshot,
    )
