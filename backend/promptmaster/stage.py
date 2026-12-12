"""Stage artifact generation — one endpoint for every stage of every workflow.

A Book project walks thirteen stages and each one has to produce something: an
objective statement, audience segments, a positioning statement, a claim table.
Until now nothing generated any of them, so a user could walk the whole workflow
and come out with an empty project.

Two deliberate choices shape this module:

1. **It reuses the seam that already exists.** `_shared_system(inputs, [], extra)`
   wraps the mode-locked system prompt with a trailing instruction, and every
   non-trivial generation path already goes through it — long-form sections,
   apply-audit, apply-to-answer. A stage's instruction is its template's
   `entry_prompt_hint`, passed as `extra`. No new prompt machinery.

2. **It does not run the full iteration pipeline.** That pipeline scores output
   against `inputs.objective`, which is the wrong question to ask of an Audience
   stage producing segments, needs a prose string, and costs four LLM calls per
   stage. `generate_section` already bypasses it for the same reasons; the
   pipeline belongs at the document boundary, not on every stage.

Prompt building is pure and separate from the call, so a stage's instruction can
be asserted without a model — see tests/test_stage_prompts.py.
"""

from __future__ import annotations

import json
import logging
import re
import uuid

from .limits import whole_document_block
from .work_form import FICTION_CHECK_RULE, FICTION_CLAIMS_RULE, form_of
from .conversation import _shared_system
from .llm_client import OpenRouterClient, OpenRouterDeadlineError, OpenRouterError
from .measured import MeasuredLine, counted_words, is_hand_count, measured_block
from .schemas import (
    format_data_files,
    GenerateStageArtifactResponse,
    PMInput,
    StageDescriptor,
    StageDigest,
    StageItem,
    StageItemSchema,
)
from .project_context import context_block, SUPPLIED_RULE
from .notation import NOTATION_RULE
from .reader_text import READER_TEXT_RULE, USER_NOTE_MARKER, USER_NOTE_RULE, WRITING_RULES
from .saved_documents import format_prior_documents
from .saved_text_checks import VERIFY_RULE, disproved_missing

logger = logging.getLogger(__name__)


# The generic half of the instruction. The specific half is the stage's own
# entry_prompt_hint, which is where the workflow's voice lives.
_PROSE_INSTRUCTION = (
    "STAGE MODE: You are producing the artifact for ONE stage of a longer piece "
    "of structured work. Write only this stage's artifact. Do not preview what "
    "later stages will cover, do not restate the earlier stages back to the "
    "user, and do not add meta commentary about the process. Produce the "
    "artifact itself — the actual text this stage calls for, written in full — "
    "never a plan, an outline or notes about how it could be written. If your "
    "mode prefers scaffolds, headings or structured breakdowns, that applies to "
    "how you think, not to the form of this artifact: the stage's instruction "
    "decides the form. Return Markdown prose, no code fences around the whole "
    "answer. "
    # Sean, 10 Oct (email 6.11): a workshop brief for a novice planner ran to
    # 18,818 characters and repeated its questions and safeguards.
    "Say each point once: do not repeat a question, a safeguard, a list or a "
    "recommendation already given elsewhere in the artifact — refer back to it "
    "instead. Cover everything the stage asks for at the length its reader can use. "
    # 12 Oct (Colette, via Sean): a two-minute speech "for an eleven year old"
    # on "If I had one wish" read "like I was five" and offered several wishes.
    "Write in the voice the audience and the brief call for. When the piece is "
    "to be spoken or written by a person of a stated age, write as a capable "
    "person of that age would — natural, confident and specific — never "
    "simplified or childish. When the user has given the topic or the choice, "
    "write one finished piece on exactly that; do not offer alternatives or "
    "several versions unless they ask for options.\n\n" + NOTATION_RULE + "\n\n" + READER_TEXT_RULE
    + "\n\n" + WRITING_RULES + "\n\n" + USER_NOTE_RULE
)

_LIST_INSTRUCTION = (
    "STAGE MODE: You are producing the artifact for ONE stage of a longer piece "
    "of structured work, and this stage's artifact is a LIST of structured "
    "items rather than prose. Return JSON only. Do not add commentary before or "
    "after the JSON. Every item must be concrete and specific enough to be "
    "acted on — a list of generalities is worse than a short list."
)


def _format_digest(digest: StageDigest) -> str:
    """Render the upstream stages as a block the model can read in order."""
    return format_prior_documents(digest)


#: Keys a triage row may carry beside the table's own fields (1 Nov).
IMPLEMENTS_KEY = "implements"
CHANGES_KEY = "changes"
# 4 Nov (Sean, support-software memo): a "major" heading correction quoted the
# brief's Output format as what it carried out, but only accepted facts were
# matched, so it fell back to its severity and Go stopped for it. A requirement
# the brief itself states — its constraints, its output format, the user's own
# request in the project context — was decided when the user wrote it. The
# objective alone is not such a requirement: nearly every change "serves" it.
BRIEF_SOURCES = (
    "a requirement the user's brief states in so many words (its constraints, its output format, "
    "or the user's own request in the project context; never the objective alone)"
)
IMPLEMENTS_RULE = (
    "ONLY when this finding's suggested change does nothing but carry out one of the ACCEPTED "
    "PROJECT FACTS AND REQUIREMENTS (the user's own decision or correction, already on record), "
    f"or {BRIEF_SOURCES}, copy those words here exactly, without the field's name. Such a finding "
    "is not a new decision for the user, whatever its severity. Leave it out otherwise."
)
CHANGES_RULE = (
    "when this finding's suggested change would alter, loosen, replace or drop one of the "
    f"ACCEPTED PROJECT FACTS AND REQUIREMENTS, or {BRIEF_SOURCES}, copy those words here exactly, "
    "whatever the finding's severity: changing what the user decided is theirs to approve. Leave it "
    "out otherwise."
)


def _is_triage_table(schema: StageItemSchema) -> bool:
    """A findings table the user accepts or rejects row by row, with a severity."""
    has_severity = any(f.key == "severity" for f in schema.fields)
    return has_severity and any(s.value == "accepted" for s in schema.statuses)


def _format_item_schema(schema: StageItemSchema) -> str:
    """State the item shape in words. The literal example is built separately."""
    if not schema.fields:
        return "Each item is an object with an 'id' and a 'text' field."
    lines = [
        "Each item is an object with these fields (plus an 'id' — a short unique string such as 'r1'; never 'v1', which reads as a version number):"
    ]
    for field in schema.fields:
        label = field.label or field.key
        hint = f" {field.hint}" if field.hint else ""
        # The screen enforces this limit; a draft that overruns it arrives
        # clipped and flagged red before the user has touched it.
        limit = f" At most {field.max_chars} characters." if field.max_chars else ""
        lines.append(f"- {field.key}: {label}.{hint}{limit}".rstrip())
    if _is_triage_table(schema):
        # 1 Nov (Sean, recruitment plan): a recheck wrote finding i11 — drop the
        # payment reserve, keep tester payments at $0 — which only carried out the
        # user's own correction. It was marked major, so it was held for the user
        # as a new decision. What a finding carries out, or alters, is named by
        # quoting the accepted fact; the client matches the quote in code.
        lines.append(f"- {IMPLEMENTS_KEY}: {IMPLEMENTS_RULE}")
        lines.append(f"- {CHANGES_KEY}: {CHANGES_RULE}")
    explained = [s for s in schema.statuses if s.explain]
    if explained:
        # The user picks from these; the draft has to describe what was done
        # in terms that let them pick honestly (2 Oct, item 12: "validated
        # against earlier-cited studies" sat under a status reading "Reproduced").
        lines.append(
            "The user will give each row one of these statuses. Write each row so that it is plain which one applies — "
            "say what was actually done, and never describe a comparison with earlier work or a consistency check "
            "as a reproduction or recalculation:"
        )
        lines.extend(f"  · {s.label or s.value}: {s.explain}" for s in explained)
    settable = [s for s in schema.statuses if s.model_may_set]
    proposable = [s for s in schema.statuses if s.model_may_propose and not s.model_may_set]
    others = ", ".join(
        f"'{s.value}'" for s in schema.statuses if not s.model_may_set and not s.model_may_propose and not s.model_default
    )
    never = f" Never set {others}: those record what a person or a tool actually did." if others else ""
    if proposable:
        # The draft has already reached a judgment on each row — "addressed but
        # not ruled out", "compared with earlier studies only" — and the user
        # was left to translate it back into the dropdown (Sean, 3 Oct). It now
        # proposes the status itself, with the reason; the user confirms it.
        names = "; ".join(f"'{s.value}' ({s.label or s.value})" for s in [*settable, *proposable])
        lines.append(
            f"- status: for EVERY row, propose the one status its own text supports: {names}. "
            "It is a proposal the user will confirm or change, so choose what the row actually says was done or found — "
            "never a stronger status than the text supports. "
            "- reason: one plain sentence saying why that status, in the row's own terms."
            + never
        )
    elif settable:
        # What the draft already knows should not have to be typed in again by
        # the user (1 Oct, items 3 and 18) — but only the outcomes that are the
        # model's to state. The rest record what a person or a tool did.
        names = "; ".join(
            f"'{s.value}' ({s.label or s.value})" + (" — give the reason in 'reason', one plain sentence" if s.requires_reason else "")
            for s in settable
        )
        lines.append(
            f"- status: set it ONLY when the project already tells you the outcome. You may set: {names}. "
            "Otherwise leave 'status' out."
            + never
        )
    return "\n".join(lines)


def _example_json(schema: StageItemSchema) -> str:
    """A literal pseudo-JSON example.

    Stating the shape in the system prompt is not enough on its own — the
    established idiom (see generate_audit_findings) restates it as a literal
    example in the user message, which is what actually holds the format.
    """
    fields = schema.fields or []
    example = {"id": "i1"}
    for field in fields:
        example[field.key] = "..."
    if not fields:
        example["text"] = "..."
    settable = [s.value for s in schema.statuses if s.model_may_set]
    proposable = [s.value for s in schema.statuses if s.model_may_propose and s.value not in settable]
    if proposable:
        example["status"] = f"(the status this row's text supports: {' or '.join([*settable, *proposable])})"
        example["reason"] = "(one sentence: why that status)"
    elif settable:
        example["status"] = f"(only if already known: {' or '.join(settable)})"
        example["reason"] = "(when the status needs one)"
    return (
        "{\n"
        '  "items": [\n'
        f"    {json.dumps(example)},\n"
        "    ...\n"
        "  ]\n"
        "}"
    )


# The first stage's artifact in each workflow: a restatement of the objective.
_OBJECTIVE_KINDS = {"objective_statement", "research_question"}

# A stage whose artifact is the instruction for the deliverable, not the
# deliverable. Single Output's Review drafted the audit itself, and Go then
# found "a deliverable, not a prompt" on a stage meant to hold the prompt
# (Sean, 3 Oct: "Prompt/instructions → Review → Execute → Output").
_PROMPT_KIND_RULE = (
    "THIS STAGE'S ARTIFACT IS A PROMPT — the instruction that will be sent to produce "
    "the deliverable, which the user reviews before anything is produced. Write it "
    "addressed to the model that will do the work: the task, the audience, what the "
    "deliverable must contain and how it is structured, the constraints and format, "
    "and what to avoid. Do NOT write the deliverable itself, or any part of it."
)


#: The ceiling on one prose stage draft (4,096 until 12 Oct).
STAGE_PROSE_MAX_TOKENS = 12_000


DECISION_LOG_RULE = (
    "DECISION LOG: record every decision the material states — each approved value or amount "
    "(an approved date, an approved budget) and each rule about who may approve a change "
    "(\"only Elena can approve a change\"). A request nobody has approved is listed as a request, "
    "marked unapproved, never as a decision. That something has NOT been approved (\"no budget "
    "increase is approved\") is a status of the request or the budget, not an approved decision. "
    # 14 Oct (Sean, HARBOR): "Forecast spending of $86,000 appeared under 'Confirmed decisions.'"
    "A reported figure — actual spending, a forecast, a count, a measured date — is a reported fact, "
    "never a decision: keep it out of the decisions and put it with the reported facts or status."
)

#: 14 Oct (Sean): three ways a document overstated the record. Workshop: Maple
#: met the capacity requirement and was presented as selected before anyone
#: selected it. SUMMIT: Elena's authority over launch dates and budget became
#: authority over testing dependencies. HARBOR: the $6,000 forecast overrun
#: was left for the reader to work out.
RECORD_STATUS_RULE = (
    "STATUS OF WHAT THE RECORD SAYS: "
    "An option that meets a requirement is suitable, not selected — call it selected, booked or chosen "
    "only where the material says someone chose it, and then say who. "
    "Someone's authority covers exactly what the material says it covers (\"only Elena can approve "
    "changing the launch date or increasing the budget\" says nothing about testing rules); never extend it. "
    "Where two recorded figures give a useful difference or total — a forecast overrun, an amount "
    "remaining, a variance — state it with its calculation (\"$86,000 forecast − $80,000 approved = "
    "$6,000 forecast overrun\")."
)


#: 15 Oct (Sean, HARBOR): rejected embedded instructions appeared under
#: "Superseded history" and then "Corrections"; Omar's unapproved proposals
#: were "superseded"; Elena was named as the original $40,000 approver though
#: the baseline named nobody; the November 5 spending correction ($18,000 →
#: $16,000) was blurred with the separate November 2 baseline of $15,000.
#: 18 Oct (Sean, Summit): the decision log called the analysis approver unknown
#: while quoting the board's authorization — a body or office is an approver.
#: 12 Nov (a client): "Could Go just record 'approver not specified' and keep
#: moving when the plan is already stated as approved?" A draft had been made to
#: write "Approver: to confirm", and the routine approval was refused over it.
HISTORY_RULE = (
    "HISTORY IS CLASSIFIED, NOT LUMPED. Where the work records what changed, keep three kinds apart, "
    "each under its own name: "
    "SUPERSEDED — a value that was accepted or approved and later replaced (say what replaced it and when); "
    "CORRECTION — a reported value that was wrong and is fixed; it keeps its own reporting date "
    "(\"November 5 spending: reported $18,000, corrected to $16,000\") and is never merged with a figure "
    "from a different date; "
    "DECLINED / NOT ADOPTED — a request, a proposal, or an instruction embedded in the source material that "
    "was never accepted. Never call one of these superseded or a correction: it was never in force. "
    "Name an approver only where the material names that person as approving that item; otherwise "
    "write \"approver not specified\". That is the complete record of it: never write that the approver "
    "is to be confirmed, pending or to be checked, and never ask who approved. "
    "Never move a name from a later approval onto an earlier one. "
    "An approver may be a body or an office — the board, the CEO: where the material or an accepted fact "
    "records that the board or an officer authorized an item, name them as its approver; never call that "
    "item's approver unknown, not specified or not recorded."
)


#: 18 Oct (Sean, Summit): the final check passed a pack that kept "EBITDA
#: deterioration despite higher revenue" after revenue was corrected downwards.
#: Every figure had been updated; the conclusion drawn from the old one had not.
DEPENDENT_CONCLUSIONS_RULE = (
    "CHECK THE WORK AGAINST THE CURRENT RECORD, NOT ONLY ITS FIGURES. The accepted facts above are current; "
    "one that replaces an earlier value or statement makes it untrue. For each such change, read every "
    "conclusion, comparison, trend, attribution, status and recommendation in the work under review: one that "
    "only followed from the replaced value (\"despite higher revenue\" once revenue is lower; \"within budget\", "
    "\"not approved\", \"the largest customer\" once that changed) is a finding, quoted exactly, even where every "
    "number around it is already correct. History recorded on purpose — a change log, a correction note — is not."
)


#: 25 Oct (Sean, quantum gravity): the report proposed "creating a new stage
#: called 'Two-interval Rényi-2 calculation (P1)'" again and again; a document
#: cannot add a stage. Go adds it, from the next step the work names.
NEXT_STEP_RULE = (
    "NEXT WORK IS A NEXT STEP, NOT A NEW STAGE. Where the work leads to further work, name it as a next step — "
    "what to do and what it needs. Do not propose creating, adding or activating workflow stages, and do not say "
    "that a stage exists, was added or is active unless the earlier stages above show it; PromptMaster adds a "
    "stage for the next step itself."
)


#: 25 Oct (Sean): "It sometimes describes something as verified or completed even
#: though no actual computation, source verification, or required calculation
#: was performed." Five words for how a result stands, used as they mean.
EVIDENCE_WORDS_RULE = (
    "SAY HOW EACH RESULT STANDS, IN ONE OF SIX WAYS. Supplied — the user stated it in the objective, the brief or "
    "an accepted fact: it is given, and a result that rests only on supplied figures and arithmetic on them is "
    "never conditional. Reasoned — argued or derived in the text, not computed. "
    "Calculated — only when the earlier stages or the run record show code or a computation actually ran and "
    "produced it. Externally verified — only when a saved source [S#], a looked-up record or the user confirms it. "
    "Conditional — it rests on an assumption of your own that is not verified, never on something the user "
    "supplied; name the assumption. Speculative — a "
    "possibility, not yet supported. Never call a result calculated, computed, verified, confirmed or reproduced "
    "without that evidence; and a stage whose key results are conditional is ready only on that condition — say so."
)


#: 28 Nov (Sean, Flint depot; L-334): "I named two internal room leads, and the saved handoff
#: assigned them to lead the actual sessions even though the facilitators were still unengaged."
#: The owner rule lived only in the chat's self-model; no stage draft or Go revision was told it.
OWNER_RULE = (
    "OWNERS AND DUTIES. Name a person as responsible for a step only when the supplied material gives that step "
    "to that person. A role or title is not a task: \"Maya is the internal training lead for Cedar\" does not make "
    "Maya lead the session, brief the facilitators or stage the kits. Never put a named person into a role the "
    "material says is unfilled, not yet engaged or to be hired. Where no one is given a step, write \"Owner: to "
    "confirm\", or \"Proposed owner: <name>\" with the reason, and keep it visibly a proposal."
)


#: 5 Nov (a book test): "Short review citing passages from that same saved version."
REVIEW_NOTE_RULE = (
    "IF THIS STAGE'S TEXT INCLUDES A NOTE ON THE WORK (a review note, a note on what was checked): it reviews the "
    "work as this text holds it now. For each point, quote the passage from this text, exactly. Say what you read. "
    "Something an earlier draft had that this text no longer has is not a finding; report only what is wrong now. "
    "Never say the text was not available when it is in front of you; if something truly was not, name exactly what."
)


def build_stage_prompt(
    inputs: PMInput,
    stage: StageDescriptor,
    digest: StageDigest,
    item_schema: StageItemSchema | None = None,
    existing_content: str = "",
    instruction: str = "",
    whole_text: str = "",
) -> tuple[str, str]:
    """Build (system, user) prompts for one stage's artifact.

    Pure: no I/O, no model. `stage.entry_prompt_hint` is the authored half of
    the instruction and always reaches the system prompt; the digest always
    reaches the user prompt.
    """
    wants_items = stage.renderer in ("list", "review")
    base_instruction = _LIST_INSTRUCTION if wants_items else _PROSE_INSTRUCTION

    hint = stage.entry_prompt_hint.strip()
    schema_block = _format_item_schema(item_schema) if (wants_items and item_schema) else ""

    instruction_parts = [base_instruction]
    if stage.artifact_kind == "prompt":
        instruction_parts.append(_PROMPT_KIND_RULE)
    if hint:
        instruction_parts.append(f"THIS STAGE — {stage.label or stage.id}:\n{hint}")
    instruction_parts.append(NEXT_STEP_RULE)
    instruction_parts.append(EVIDENCE_WORDS_RULE)
    instruction_parts.append(OWNER_RULE)
    if stage.renderer == "review":
        instruction_parts.append(VERIFY_RULE)
        if inputs.facts:
            instruction_parts.append(DEPENDENT_CONCLUSIONS_RULE)
    # 13 Oct (Sean's screenplay): a fact-check of fiction sorts invented story
    # material from claims about the world before it writes a row.
    form = form_of(inputs)
    if form and form.fiction and stage.artifact_kind == "claim_table":
        instruction_parts.append(FICTION_CLAIMS_RULE)
    elif form and form.fiction and stage.renderer == "review":
        instruction_parts.append(FICTION_CHECK_RULE)
    if schema_block:
        instruction_parts.append(schema_block)
        instruction_parts.append('Return JSON only, with shape: { "items": [ ... ] }.')
    system = _shared_system(inputs, [], "\n\n".join(instruction_parts))

    parts = [
        f"Original objective: {digest.objective or inputs.objective}",
        f"Audience: {digest.audience or inputs.audience}",
        f"Constraints: {inputs.constraints or '(none)'}",
        f"Output format: {inputs.output_format or '(none)'}",
        # With no facts and no context the block is empty, and what the user supplied
        # is in the objective and constraints above: the rule about it still applies.
        *([context_block(inputs), ""] if context_block(inputs) else [SUPPLIED_RULE, ""]),
        f"WHAT THE EARLIER STAGES ESTABLISHED:\n{_format_digest(digest)}",
        "",
        # The user's words govern. The first stage writes a statement of the
        # objective, and later stages saw that statement beside the original
        # with nothing saying which wins — so "write a book about lions"
        # drifted into whatever the statement made of it (the client, 2 Oct).
        "THE ORIGINAL OBJECTIVE IS THE USER'S OWN WORDS AND GOVERNS. The earlier "
        "stages elaborate it; none of them changes what is being made, for whom, "
        "or about what. Where an earlier stage above and the original "
        "objective disagree, the original objective wins. A particular value the "
        "objective states — a date, a price, a figure — gives way to an accepted "
        "fact that supersedes it: use the fact's value everywhere.",
        # 12 Oct (Sean, Atlas and Meridian): one order for every stage and
        # check, so the revision and the review read the same current state.
        "WHICH WORD IS LATEST, from latest to earliest: what the user asks right now; "
        "the accepted facts and requirements; the instructions the user applied since "
        "the brief; the reviewed prompt; the brief and the original objective's "
        "particulars. A later one overrides an earlier one on what it addresses, and "
        "nothing else.",
        *(
            [
                "This stage's statement sharpens the user's objective; it keeps the "
                "deliverable and the subject exactly as the user named them. It may say "
                "what success looks like and what is out of scope; it may not make "
                "something else."
            ]
            if stage.artifact_kind in _OBJECTIVE_KINDS else []
        ),
        "",
        f"STAGE TO PRODUCE: {stage.label or stage.id}",
        # 4 Oct: a memo that said it would not invent figures then gave
        # recovery ranges no source supported. PromptMaster checks each figure
        # against the project's material after the draft; this says so first.
        "FIGURES: every percentage, amount or other quantity you state must come from the "
        "material above — the objective, the project context, an earlier stage or a data file — "
        "quoted as written there. Where none supports a number, do not supply one: say what is "
        "missing, or, if a working figure is genuinely needed, label it plainly as "
        "\"Assumption: …\". Calling a number a scenario or a range does not give it a source.",
        # 10 Oct: a one-line goal and no attachment — "a memo recommending
        # whether to move from Slack to Teams" — came back as "no data was
        # provided, so stay": the rule above, read as "decline". A first-time
        # user has supplied nothing yet, and a chat would have answered.
        "DO THE JOB THE OBJECTIVE NAMES even where material is missing: a recommendation "
        "recommends, an analysis concludes, a plan plans. Work from general knowledge, said "
        "to be general knowledge. Where a number would decide the question (a price, a cost, "
        "a size, a time), give a working estimate labelled \"Assumption: …\" rather than "
        "leaving it out. Reach the conclusion these support, and say briefly what would "
        "change it: only what really would. A result fixed by a figure and a rule the user supplied "
        "changes only if that figure or that rule changes, never because other questions are answered "
        "well. Missing material is something to name, never the whole conclusion. "
        "General knowledge is about the subject, never about the people in it: a memory, habit, "
        "trait or event of a real person comes only from what the user supplied.",
    ]
    # 14 Oct (Sean, LANTERN): the decision log left out Elena's sole authority
    # and the $50,000 approved budget, and listed "No budget increase is
    # approved" among the approved decisions.
    asked = " ".join([inputs.objective, inputs.constraints, inputs.output_format, inputs.context or ""]).lower()
    if "decision log" in asked:
        parts.append(DECISION_LOG_RULE)
    if inputs.facts or re.search(r"\b(approv|budget|select|choose|decision|forecast|status)", asked):
        parts.append(RECORD_STATUS_RULE)
    if inputs.facts or re.search(r"\b(histor|change ?log|supersed|correct|revis|update|propos|request)", asked):
        parts.append(HISTORY_RULE)

    # A Diagnosis draft spent much of itself on Turnaround Options and the
    # 12-month plan — two stages later — and a later check had to flag it
    # (4 Oct). Each stage does its own work; the later ones get theirs.
    if digest.later_stages:
        later = ", ".join(s[:120] for s in digest.later_stages[:40])
        parts.append(
            f"LATER STAGES (out of scope here): {later}. Do not draft their content in this "
            "stage. Where this stage's work leads into one of them, say so in a sentence and "
            "leave the work to that stage."
        )

    # The numbers already on the record. A later stage that restates one from
    # its own reading of a summary can get it wrong, and a validation stage
    # did (1 Oct, item 32): these are to be quoted, not worked out again.
    if digest.figures:
        parts += [
            "",
            "FIGURES ALREADY ESTABLISHED by earlier stages. Wherever you refer to one of "
            "these, use this exact value: do not recompute it, round it differently or "
            "restate it from memory. If something in this stage genuinely disagrees with "
            "one, do not silently replace it — say so in words, naming both values, as a "
            "discrepancy to be resolved.",
            *[
                f"- [{f.stage}] {f.name}: {f.value}" + (f" ({f.context})" if f.context else "")
                for f in digest.figures
            ],
        ]

    # What data the project actually holds. Without this a stage planned its
    # runs as though there were none, and marked every one "not run" with a
    # dataset attached. The files can be read by code the project runs; they
    # have not been read by you.
    data = format_data_files(digest.data_files)
    parts += [
        "",
        (
            "DATA THE PROJECT HOLDS — files attached by the user, which code run for "
            "this project can read. A file listed with every row is yours to work from, "
            "using all of them. Of any other you are shown its shape, not its contents: "
            "do not state a result from it unless it is given to you elsewhere.\n" + data
        ) if data else (
            "DATA THE PROJECT HOLDS: none. No dataset or file has been attached. Do "
            "not write as though any data had been examined. A calculation from "
            "definitions or values the objective or the earlier stages supply needs "
            "no dataset: do it by hand and show the working (8 Oct: a validation "
            "stage refused to recompute a recurrence it had been given in full)."
        ),
    ]

    if digest.reviewed_prompt.strip():
        parts += [
            "",
            "THE REVIEWED PROMPT — the instruction the user reviewed for this deliverable. "
            "Produce what it asks for, as it asks for it. The original objective still "
            "governs; where a summary above and this prompt differ, follow the prompt — "
            "except where an accepted fact, or an instruction the user applied since, "
            "changes it: that later word wins (a date moved, a source added, a row removed):",
            "--- BEGIN PROMPT ---",
            digest.reviewed_prompt.strip(),
            "--- END PROMPT ---",
        ]

    if digest.manuscript.strip():
        parts += [
            "",
            (
                f"THE {(form.key if form else 'manuscript').upper()} AS IT WAS FIRST DRAFTED — the earlier draft this "
                "stage's own text replaces. This stage's text is the work now, and it wins wherever the two differ: "
                "never bring an earlier wording back, and never report a problem of this draft as a problem of the work."
                if digest.manuscript_is_earlier
                else f"THE {(form.key if form else 'manuscript').upper()} AS DRAFTED — the actual {form.unit + 's' if form else 'chapters'}. "
                "Work from this text, not from the summaries above, and point to the "
                f"{form.unit if form else 'chapter'} and passage you mean:"
            ),
            "--- BEGIN MANUSCRIPT ---",
            digest.manuscript.strip(),
            "--- END MANUSCRIPT ---",
        ]

    whole = whole_document_block(whole_text)
    if whole:
        parts += ["", whole]

    if digest.manuscript.strip() or whole:
        parts += ["", REVIEW_NOTE_RULE]

    if existing_content.strip() and instruction.strip():
        # A revision, not a fresh attempt. "Produce a better one; do not repeat
        # it verbatim" beside "keep everything it does not ask you to change"
        # let the model rewrite the register: R-002 became a different risk and
        # proposal D3 became D3-P (12 Oct, Sean, Meridian).
        parts += [
            "",
            "THE CURRENT DRAFT OF THIS STAGE — revise it; do not start again:",
            existing_content.strip(),
            "",
            "KEEP THE RECORD: every line, row and item the instruction does not concern stays as it is. "
            "Every ID (R-002, D3, Q11) keeps its exact form and its meaning; never reuse an ID for "
            "something else. An item that is resolved, closed or removed stays resolved, closed or "
            "removed, marked as such; a new item gets a new ID. Restore nothing the current draft "
            "removed unless the instruction asks for it. "
            # 14 Oct (Sean, workshop): a time change dropped "Confirm 12
            # attendees", the greeting and the sign-off. PromptMaster puts back
            # what a revision removes without being asked; this says so first.
            "The same holds for prose: every sentence, list item, greeting, sign-off and checklist "
            "line the instruction does not concern is returned word for word. Being consistent with "
            "the brief is never a reason to drop a line it does not mention.",
        ]
    elif existing_content.strip():
        # Regeneration with something already on the page. Saying so keeps the
        # model from reproducing the draft it was asked to improve on.
        parts += [
            "",
            "THE CURRENT DRAFT OF THIS STAGE (produce a better one; do not repeat it verbatim):",
            existing_content.strip(),
        ]

    if instruction.strip():
        # Go mode's revise_stage carried an instruction that never reached the
        # model, so "revise" was "regenerate with the old draft as context" (B0).
        parts += [
            "",
            "REVISION INSTRUCTION — apply this to the current draft, keeping everything "
            "it does not ask you to change:",
            instruction.strip(),
        ]

    if wants_items and item_schema:
        count = (
            f"Produce between {item_schema.min_items} and {item_schema.max_items} "
            f"{item_schema.item_label}s."
        )
        parts += [
            "",
            count,
            "Return JSON in exactly this shape:",
            _example_json(item_schema),
        ]
    elif wants_items:
        parts += ["", 'Return JSON in exactly this shape:', _example_json(StageItemSchema())]
    else:
        parts += [
            "",
            "Write this stage's artifact and nothing else, except a note to the user "
            f"after the line {USER_NOTE_MARKER} if you have one. Markdown is fine; "
            "headings only if the artifact genuinely has sections.",
        ]

    return system, "\n".join(parts)


_NO_SOURCE = {"", "none", "none found", "no source", "no source found", "n/a", "na", "unknown", "-", "—"}
#: "fiction": invented story material, decided as such (13 Oct).
_CLAIM_DECISIONS = {"unverifiable", "removed", "fiction"}


def _claim_provenance(row: dict) -> dict:
    """The status a claim row is stored with (C3, Sean 28 Sep item 12).

    Decisions the prompt allows the model to propose (unverifiable, removed)
    are kept, "remove" included. Everything else — verified, empty, made-up —
    becomes provenance: candidate_source when a source is named, no_source
    when it is not; the reason goes with it, since it argued for a status the
    row no longer has.
    """
    # 13 Oct: the row's own kind settles invented story material as fiction,
    # in code — the model listed it as claims despite being told not to.
    kind = row.get("kind")
    if isinstance(kind, str) and kind.strip().lower() in ("invented", "fiction", "fictional"):
        row["kind"] = "invented"
        if not (isinstance(row.get("reason"), str) and row["reason"].strip()):
            row["reason"] = "Invented for the story — not an external claim."
        return {"status": "fiction"}
    status = row.get("status")
    normalised = status.strip().lower() if isinstance(status, str) else ""
    if normalised == "remove":
        normalised = "removed"
    if normalised in _CLAIM_DECISIONS:
        return {"status": normalised}
    source = row.get("source")
    named = isinstance(source, str) and source.strip().lower() not in _NO_SOURCE
    # Stamped as PromptMaster's (18 Oct): a provenance row with no source read
    # as the user's decision, and the commit guard refused a restructure for
    # "dropping" two of them.
    out = {"status": "candidate_source" if named else "no_source", "status_source": "model"}
    row.pop("reason", None)
    return out


_DECISION_WORD = re.compile(
    r"^\s*\**\s*(?:accepted|accept|deferred|defer|rejected|reject|declined|decline|carried forward|carry forward)\b[\s*:—–.,-]*",
    re.I,
)


def _without_decision_word(reason: str) -> str:
    """'Accepted — the brief covers it' → 'The brief covers it'."""
    rest = _DECISION_WORD.sub("", reason, count=1).strip()
    return (rest[:1].upper() + rest[1:]) if rest else reason


def _model_status(row: dict, schema: StageItemSchema) -> dict:
    """The status a generated row is stored with, when the client said who may set what.

    Kept only if it is one the model may set or propose, and it carries its
    reason where one is required. A status the model may *set* is marked as
    the model's ("set by PromptMaster — review or change") and counts; one it
    may only *propose* is marked 'proposed' and stays undecided until the user
    confirms it. Anything else is dropped: a model that writes "completed" on
    a run nobody ran is guessing, and the row goes back to undecided. A row
    with no kept status starts in the schema's default for generated rows, if
    it has one.
    """
    by_value = {s.value: s for s in schema.statuses}
    status = row.get("status")
    chosen = by_value.get(status.strip().lower()) if isinstance(status, str) else None
    reason = row.get("reason")
    reason = reason.strip() if isinstance(reason, str) else ""
    row.pop("status", None)
    row.pop("reason", None)
    row.pop("status_source", None)
    if chosen and (chosen.model_may_set or chosen.model_may_propose) and (reason or not chosen.requires_reason):
        if not chosen.model_may_set:
            # A proposal's reason does not announce the decision as made (Sean,
            # 10 Oct, email 6.4: unconfirmed rows "already began with 'Accepted'
            # or 'Deferred'").
            reason = _without_decision_word(reason)
        out = {"status": chosen.value, "status_source": "model" if chosen.model_may_set else "proposed"}
        if reason:
            out["reason"] = reason
        return out
    default = next((s for s in schema.statuses if s.model_default), None)
    return {"status": default.value, "status_source": "model"} if default else {}


#: A model's row id that reads as a version number ("v10"), renamed on a first draft (11 Dec, L-509): the client's
#: Aster Queue had Validation rows v1…v11, and "Validation v10" read as a version of the stage.
_VERSION_LIKE_ID = re.compile(r"^[vV](\d{1,4})$")


def _parse_items(raw_result: dict, schema: StageItemSchema | None, first_draft: bool = False) -> list[StageItem]:
    """Defensive parse, matching generate_audit_findings.

    A malformed row is skipped, not fatal: half a claim table is useful and
    editable, an exception is neither. Missing ids are backfilled so the client
    has a stable React key and a target for per-row edits.
    """
    raw_list = raw_result.get("items")
    if not isinstance(raw_list, list):
        return []

    allowed = {f.key for f in (schema.fields if schema else [])}
    items: list[StageItem] = []
    for raw in raw_list:
        if not isinstance(raw, dict):
            continue
        row = dict(raw)
        if not row.get("id"):
            row["id"] = f"i{uuid.uuid4().hex[:6]}"
        elif first_draft and (m := _VERSION_LIKE_ID.match(str(row["id"]).strip())):
            # Only on a first draft: a later version's ids are what decisions and findings point at.
            row["id"] = f"R{m.group(1)}"
        # Coerce scalars to strings: a model that answers `true` for a text
        # field should not cost the user the whole row.
        for key, value in list(row.items()):
            if value is None:
                row[key] = ""
            elif not isinstance(value, (str, list, dict)):
                row[key] = str(value)
        if allowed:
            # Keep declared fields plus id; a hallucinated extra column renders
            # as a stray input the user cannot explain.
            extra = (IMPLEMENTS_KEY, CHANGES_KEY) if schema and _is_triage_table(schema) else ()
            row = {k: v for k, v in row.items() if k in allowed or k in ("id", "status", "reason", *extra)}
            for key in extra:
                if key in row and not (isinstance(row[key], str) and row[key].strip()):
                    del row[key]
        # A status the model proposes is a suggestion, and two of them are not
        # even the model's to make. The stored value for "remove" is "removed"
        # (a row marked "remove" matched no option and showed as "Not looked
        # at"), and "verified" means the *author* checked the source — nothing
        # here retrieved anything, so a model that says verified is guessing
        # (Sean, 28 Sep, item 12: "If I personally click Verified, what am I
        # representing?"). Verification is left to the user.
        # C3: a claim starts in a provenance state PromptMaster sets —
        # candidate_source (it named where to check) or no_source — and the
        # author decides from there. A model that says "verified" has named a
        # candidate at most; "verified_by_promptmaster" is a tool's to set.
        if "claim" in allowed:
            row.update(_claim_provenance(row))
        elif schema and schema.statuses:
            row.update(_model_status(row, schema))
        try:
            items.append(StageItem(**row))
        except Exception as parse_err:
            logger.warning(f"Skipping malformed stage item: {parse_err}")
    return items


async def generate_stage_artifact(
    client: OpenRouterClient,
    model: str | None,
    inputs: PMInput,
    stage: StageDescriptor,
    digest: StageDigest,
    item_schema: StageItemSchema | None = None,
    existing_content: str = "",
    instruction: str = "",
    measured: list[MeasuredLine] | None = None,
    whole_text: str = "",
) -> GenerateStageArtifactResponse:
    """Generate one stage's artifact. One LLM call.

    Prose stages come back as Markdown in `content`; list and review stages come
    back as `items`. A list stage that fails to parse returns an empty list
    rather than raising — the user gets an editable empty stage and a
    Regenerate button, which beats an error page.
    """
    system, user = build_stage_prompt(
        inputs=inputs,
        stage=stage,
        digest=digest,
        item_schema=item_schema,
        existing_content=existing_content,
        instruction=instruction,
        whole_text=whole_text,
    )
    # A check table is told what code counted on the work it checks (4 Nov,
    # Sean: "Estimated length is about 470–490 words … No word count was run").
    counts = measured_block(measured or [], "THE WRITTEN WORK THIS CHECK READS")
    if counts:
        user = f"{user}\n\n{counts}"

    if stage.renderer in ("list", "review"):
        try:
            result, _usage = await client.generate_json(
                prompt=user,
                system=system,
                temperature=0.4,
                # A full table of up to 12 rows of three or four fields runs past
                # 2048 tokens; the JSON was cut off, the repair pass failed the
                # same way, and a revision "came back empty" (4 Oct, Options).
                max_tokens=8192,
                model=model,
            )
        except Exception as e:
            logger.warning(f"Stage artifact JSON call failed for {stage.id}: {e}")
            # The provider refused the call (out of credits, rate limited, down)
            # or it timed out: that is not an empty table, and saying "the draft
            # came back empty" sent Go into two blind retries (10 Oct, prod).
            # Raised, the router classifies it like every other stage error.
            if isinstance(e, OpenRouterDeadlineError) or (
                isinstance(e, OpenRouterError) and (e.status_code is not None or e.provider_code)
            ):
                raise
            return GenerateStageArtifactResponse(items=[], finish_reason="error")
        items = _parse_items(result, item_schema, first_draft=not (existing_content or "").strip())
        # 12 Nov: a check row estimated "roughly 560-600 words, by hand reading only" beside a
        # text code had counted, and asked the memo to state its word count. The count is on
        # the page; an estimate beside it can only disagree with it.
        if stage.renderer == "review" and counted_words(measured):
            first = next((f.key for f in (item_schema.fields if item_schema else []) if f.key != "severity"), "finding")
            items = [i for i in items if not is_hand_count(str(i.model_dump().get(first) or ""))]
        if stage.renderer == "review":
            # A check row saying something is missing, when the saved documents
            # hold the words it quotes, is wrong (A1, 8 Oct: TeamNotes).
            saved = "\n".join([digest.manuscript, *(e.text or e.summary for e in digest.prior_stages)])
            items = [
                i for i in items
                if not disproved_missing(" ".join(str(v) for k, v in i.model_dump().items() if k not in ("id", "status", "reason")), saved)
            ]
        return GenerateStageArtifactResponse(items=items, finish_reason="stop")

    content, _usage, finish_reason = await client.generate_with_meta(
        prompt=user,
        system=system,
        temperature=0.7,
        # 12 Oct (Sean, Diligence): a complete question pack runs past 4,096
        # tokens; v4 stopped halfway through Q11. What is billed is what is
        # written, so the higher ceiling costs nothing on a short draft.
        max_tokens=STAGE_PROSE_MAX_TOKENS,
        model=model,
    )
    return GenerateStageArtifactResponse(content=content, finish_reason=finish_reason)
