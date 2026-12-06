"""Audit findings — structured-critique LLM helpers.

Used by /api/audit-findings (produces a list of actionable findings the user
can apply) and /api/apply-audit (revises the output to address selected
findings). Both endpoints live in routers/audit.py.
"""

from __future__ import annotations

import logging
import uuid

from .limits import whole_document_block
from .conversation import _shared_system
from .llm_client import OpenRouterClient
from .saved_documents import format_prior_documents
from .schemas import AuditFinding, Iteration, PMInput, StageDigest
from .session_context import format_session_history
from .project_context import context_block
from .reader_text import READER_TEXT_RULE, USER_NOTE_MARKER, USER_NOTE_RULE, WRITING_RULES

logger = logging.getLogger(__name__)


AUDIT_FINDINGS_SYSTEM = (
    "You are the audit layer of PromptMaster, operating in Cold Critic mode. "
    "Your job is to identify the most impactful, specific, actionable improvements "
    "to an AI-generated answer. You are blunt but fair. No sugarcoating. No "
    "praise. Each finding must be concrete enough that the user can act on it.\n\n"
    "Surface only the 3-7 most impactful findings. Fewer if there genuinely are no "
    "more meaningful issues. Each finding has:\n"
    "- id: unique short string (e.g., 'f1', 'f2')\n"
    "- category: short tag like 'Coverage', 'Clarity', 'Tone', 'Logic gap', 'Specificity'\n"
    "- summary: one short sentence describing what's wrong\n"
    "- suggested_change: one short sentence describing what to do about it\n\n"
    "Return JSON only with shape: { \"findings\": [ ... ] }."
)


def build_audit_findings_prompt(
    inputs: PMInput,
    current_output: str,
    iterations: list[Iteration],
) -> tuple[str, str]:
    """Build (system, user) prompts for the audit-findings LLM call."""
    system = AUDIT_FINDINGS_SYSTEM
    history = format_session_history(iterations)
    user = (
        f"Original objective: {inputs.objective}\n"
        f"Audience: {inputs.audience}\n"
        f"Constraints: {inputs.constraints or '(none)'}\n"
        f"Output format: {inputs.output_format or '(none)'}\n\n"
        + (f"{context_block(inputs)}\n\n" if context_block(inputs) else "")
        + f"Session history:\n{history}\n\n"
        f"--- CURRENT OUTPUT TO AUDIT ---\n{current_output}\n--- END ---\n\n"
        "Identify the 3-7 most impactful findings. Return JSON in this shape:\n"
        "{\n"
        '  "findings": [\n'
        '    {"id": "f1", "category": "...", "summary": "...", "suggested_change": "..."},\n'
        "    ...\n"
        "  ]\n"
        "}"
    )
    return system, user


async def generate_audit_findings(
    client: OpenRouterClient,
    model: str | None,
    inputs: PMInput,
    current_output: str,
    iterations: list[Iteration],
) -> list[AuditFinding]:
    """Run the audit-findings LLM call. Returns parsed findings (defensive)."""
    system, user = build_audit_findings_prompt(inputs, current_output, iterations)
    try:
        result, _usage = await client.generate_json(
            prompt=user,
            system=system,
            temperature=0.2,
            max_tokens=1024,
            model=model,
        )
    except Exception as e:
        logger.warning(f"Audit findings LLM call failed: {e}")
        return []

    raw_list = result.get("findings")
    if not isinstance(raw_list, list):
        return []

    findings: list[AuditFinding] = []
    for raw in raw_list:
        if not isinstance(raw, dict):
            continue
        raw = dict(raw)
        # Ensure ID is present — fall back to a generated one if the LLM omitted it
        if not raw.get("id"):
            raw["id"] = f"f{uuid.uuid4().hex[:6]}"
        try:
            findings.append(AuditFinding(**raw))
        except Exception as parse_err:
            logger.warning(f"Skipping malformed audit finding: {parse_err}")
    return findings


_APPLY_AUDIT_INSTRUCTION = (
    "APPLY-AUDIT MODE: The user audited the previous output and selected specific "
    "findings to address. Produce a revised version of the answer that addresses "
    "each finding listed below, while preserving alignment with the original "
    "objective and constraints. Keep the structure and length appropriate to the "
    "objective. Output only the revised answer text.\n\n" + WRITING_RULES
)


#: 20 Nov (Sean, warehouse rerun): a review finding said the draft "does not name
#: the conflict to the user", and this prompt — Go's way of applying findings to a
#: stage — had nowhere to put a note, so the writer opened the final package with
#: "One line on a conflict: the stage asks both…". Go then asked him whether to take
#: it out. A stage's findings are applied with the stage writer's note rules.
_STAGE_NOTE_INSTRUCTION = (
    "A finding that asks you to tell the user something — name a conflict, explain a choice, "
    "say what you did — is answered in your note to the user, never in the work.\n\n"
    + USER_NOTE_RULE + "\n\n" + READER_TEXT_RULE
)


def _format_findings_block(findings: list[AuditFinding]) -> str:
    if not findings:
        return "(no findings selected)"
    lines = []
    for f in findings:
        lines.append(f"- [{f.category}] {f.summary} → {f.suggested_change}")
    return "\n".join(lines)


EARLIER_WORK_HEADER = (
    "THE WORK BEFORE THIS STAGE, as this stage's writer saw it. Read-only: revise only the previous output "
    "below. What these documents hold was supplied, so never write that it is missing, not supplied or not "
    "available here; build on it."
)


def earlier_work_block(digest: StageDigest) -> str:
    """The earlier stages' saved documents for a revision (6 Dec, L-452).

    A client's Larch Workshop: a first draft carried into the workflow sat in the
    Objective writer's digest, but applying the Objective check's findings sent only
    the Objective text, and the revision wrote "The draft's wording is not supplied
    here." The reviser now reads what the writer read."""
    return f"{EARLIER_WORK_HEADER}\n\n{format_prior_documents(digest)}"


def build_apply_audit_prompt(
    inputs: PMInput,
    source_iteration: Iteration,
    findings: list[AuditFinding],
    iterations: list[Iteration],
    whole_text: str = "",
    stage_notes: bool = False,
    digest: StageDigest | None = None,
) -> tuple[str, str]:
    """Build (system, user) prompts for the apply-audit LLM call.

    `stage_notes`: a stage's findings, applied by Go or the review panel
    (`/apply-recommendations`): the writer gets a place for a note to the user,
    which the router takes off the work (20 Nov)."""
    instruction = f"{_APPLY_AUDIT_INSTRUCTION}\n\n{_STAGE_NOTE_INSTRUCTION}" if stage_notes else _APPLY_AUDIT_INSTRUCTION
    system = _shared_system(inputs, iterations, instruction)
    findings_block = _format_findings_block(findings)
    user = (
        f"Original objective: {inputs.objective}\n"
        f"Audience: {inputs.audience}\n"
        f"Constraints: {inputs.constraints or '(none)'}\n"
        f"Output format: {inputs.output_format or '(none)'}\n\n"
        + (f"{context_block(inputs)}\n\n" if context_block(inputs) else "")
        + (f"{whole_document_block(whole_text)}\n\n" if whole_text.strip() else "")
        + (f"{earlier_work_block(digest)}\n\n" if digest and digest.prior_stages else "")
        + f"PREVIOUS OUTPUT (revise this — do not repeat verbatim):\n"
        f"{source_iteration.output}\n\n"
        f"FINDINGS TO ADDRESS:\n{findings_block}\n\n"
        "Produce a revised version of the answer that addresses each finding "
        "while preserving alignment with the original objective. "
        + (
            f"Output the revised text, then, only if you have something to tell the user, the line {USER_NOTE_MARKER} and your note."
            if stage_notes else "Output only the revised answer text."
        )
    )
    return system, user
