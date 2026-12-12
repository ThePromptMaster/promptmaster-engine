"""Stage-aware evaluation — FR-11 and FR-12.

Why this module exists rather than a flag on `evaluator.py`
-----------------------------------------------------------
`evaluate_output` scores an answer against `inputs.objective` and nothing else.
FR-12 is explicit that drift is "compared against the objective, audience,
constraints, approved outline, and current stage" — five axes, of which the
existing evaluator sees two and a half. A stage artifact judged against the
project objective alone is judged against the wrong thing: an Audience stage
producing four reader segments is not *supposed* to answer the objective, it is
supposed to answer the stage.

So the evaluation target here is **the stage's declared intent**. Its
`entry_prompt_hint` says what the artifact was meant to be and its
`exit_criteria` say what would make it acceptable; the project objective is one
of five things drift is measured against, not the bar itself.

The shape of the call
---------------------
One LLM call returns scores AND findings AND a corrective recommendation. FR-11
requires each result to carry "a rating or score, concise explanation,
associated artifact/version, and corrective recommendation when warranted" —
splitting that across three calls would triple the cost of a control the user
presses deliberately. `build_iteration_with_full_pipeline` is not used for the
same reason `generate-stage-artifact` does not use it.

Prompt building is pure and separate from the call, so what reaches the model
can be asserted without a model — see tests/test_stage_evaluation.py. That is
the one thing `evaluator.py` never had, and the reason its prompt is untested.
"""

from __future__ import annotations

import logging
import uuid

from .record_history import history_block
from .conversation import _shared_system
from .critique_style import MAX_FINDINGS, critique_style_block, intensity_of
from .errors import PRESERVED_EVALUATION, classify_error
from .llm_client import OpenRouterError, LONG_ANSWER_TOKENS, OpenRouterClient
from .measured import MeasuredLine, measured_block
from .schemas import (
    AuditFinding,
    CompletenessResult,
    DimensionScore,
    EvaluationResult,
    Iteration,
    OutlineSection,
    PMInput,
    StageDescriptor,
    StageDigest,
    StageEvaluationResponse,
    StageRecommendation,
    WhyThisWorks,
)
from .project_context import context_block
from .schemas import format_data_files
from .work_form import FICTION_CHECK_RULE, form_of
from .saved_documents import format_prior_documents
from .saved_text_checks import VERIFY_RULE, disproved_missing, disproved_phrase

logger = logging.getLogger(__name__)


# The five axes FR-12 names, in the contract's own order. Named once, used both
# in the instruction and in the finding-category vocabulary, so the prompt
# cannot drift from the requirement by editing one and not the other.
DRIFT_AXES: tuple[str, ...] = (
    "objective",
    "audience",
    "constraints",
    "approved outline",
    "current stage",
)


_STAGE_EVAL_INSTRUCTION = (
    "STAGE EVALUATION MODE: You are the evaluation layer of PromptMaster, "
    "assessing ONE stage's artifact from a longer piece of structured work. You "
    "are not writing or revising anything — you are judging what is in front of "
    "you and saying what to do about it.\n\n"
    "HOW TO SAY IT. Every explanation, finding and suggestion you write is read "
    "by the user, who is not a developer. Call the work \"the draft\" (or "
    "\"the table\", \"the outline\", \"the section\"); never \"the artifact\" "
    "or \"the stage artifact\".\n\n"
    "WHAT YOU ARE JUDGING AGAINST. The bar is THIS STAGE'S declared intent: the "
    "stage instruction and the stage's acceptance criteria, both given below. "
    "An artifact that answers the project objective beautifully but does not do "
    "what this stage asked for has FAILED, and you must say so. Equally, do not "
    "penalise an artifact for omitting work that belongs to a later stage.\n\n"
    # 4 Dec (L-425, a client's Marsh Point): the user had accepted findings that took an outside
    # confirmation step out of the handoff, as neither source nor the brief asked for it. This check
    # raised a finding putting it back because the stage instruction mentioned it, Go applied it, and
    # the side chat then told him the step was still needed.
    "WHAT OUTRANKS THE STAGE INSTRUCTION. The project's objective and constraints, its accepted facts and the "
    "decisions the user made (findings they accepted or rejected, answers they gave) outrank the stage instruction, "
    "which the workflow wrote. When the user's own decisions took something out of the work (a step, a gate, a "
    "condition), the draft leaving it out is not a defect even if the stage instruction mentions it: never raise a "
    "finding that puts it back. Say the difference in your explanation instead.\n\n"
    "DRIFT is measured against five things, and only these five:\n"
    + "\n".join(f"  {i + 1}. the {axis}" for i, axis in enumerate(DRIFT_AXES))
    + "\n"
    "Drift has INVERTED polarity: 'Low' means focused and on-target, which is "
    "GOOD; 'High' means it has wandered. Check each of the five axes in turn "
    "before you score drift, and raise a finding for every axis it deviates on.\n\n"
    "The inversion applies to DRIFT ONLY. Alignment and clarity read the normal "
    "way round: 'High' is GOOD (well aligned, easy to follow) and 'Low' is BAD. "
    "Each score must agree with its own explanation — an explanation that says "
    "the artifact is well aligned belongs with alignment 'High', never 'Low'.\n\n"
    "FINDINGS are the specific defects you found. Each one must be concrete "
    "enough to act on — 'could be clearer' is not a finding, 'section 3 asserts "
    "a launch date the constraints rule out' is. How many to raise, and how "
    "high the bar is, is set by the CRITIQUE INTENSITY below. An artifact with "
    "nothing wrong with it gets an empty list; do not manufacture findings to "
    "look rigorous.\n\n"
    # 20 Nov (Sean, warehouse rerun): "the draft does not name the conflict to
    # the user" was raised as a finding, and applying it put a paragraph
    # addressed to him at the top of the final package.
    "A finding is a defect of the work for its reader. A conflict between the stage's own instructions "
    "is not a defect of the draft; say it in your explanation instead. Never ask the draft to tell "
    "the user something — what was done, which instruction was followed, that two instructions "
    "conflict: the work is written for its reader, and notes to the user are not part of it.\n\n"
    "RECOMMENDATION: when a threshold is crossed — alignment Low, drift High, "
    "or a finding serious enough to be worth a revision — return ONE corrective "
    "recommendation. It is offered to the user, never applied: they may accept, "
    "modify, reject, or carry on without it. When nothing warrants one, return "
    "null.\n\n"
    "FURTHER PASS (PM-25): say whether another AI pass would materially improve "
    "this artifact against this stage's bar. If it already meets the bar and "
    "more passes would only churn it, set needed to false and say so plainly — "
    "do not recommend another pass out of habit.\n\n"
    "You are fair. You do not inflate scores and you do not manufacture "
    "problems.\n\n"
    + VERIFY_RULE
    + " Return ONLY valid JSON, no other text."
)


_RESPONSE_SHAPE = """{
  "alignment": {"score": "High|Medium|Low (High is good)", "explanation": "one sentence"},
  "drift": {"score": "Low|Medium|High (Low is good)", "explanation": "one sentence naming the axis or axes it drifted on"},
  "clarity": {"score": "High|Medium|Low (High is good)", "explanation": "one sentence"},
  "completeness": {"status": "complete|incomplete|blocked", "reason": "one short sentence (empty string if complete)"},
  "interpretation": {"label": "Why this works|What to improve", "bullets": ["...", "...", "..."]},
  "findings": [
    {"id": "f1", "category": "...", "summary": "one line — what is wrong", "suggested_change": "one line — what to do"}
  ],
  "further_pass": {"needed": true, "reason": "one sentence: why another AI pass would or would not materially improve it"},
  "recommendation": {
    "id": "r1",
    "title": "one line — the corrective action",
    "triggering_issue": "what went wrong that prompts this",
    "expected_benefit": "what applying it would fix",
    "scope": "what it would touch",
    "instruction": "the revision instruction, ready to hand to the model"
  }
}"""


def _format_exit_criteria(stage: StageDescriptor) -> str:
    """The stage's own definition of acceptable, told to the evaluator.

    Not a gate: the engine still decides transitions with pure predicates. This
    is the standard the artifact was written to, which is the thing a judge has
    to be told.
    """
    if not stage.exit_criteria:
        return "(this stage declares no explicit acceptance criteria)"
    lines = []
    for criterion in stage.exit_criteria:
        label = (criterion.label or criterion.id).strip()
        if not label:
            continue
        if criterion.manual:
            # A sign-off is the user's: a check never judges it, and one still to give is not missing work
            # (L-420, 3 Dec second pass: "incomplete (Your approval covered v3; your decision on v4 is pending)").
            lines.append(f"- {label} [the user's own sign-off: never judge it; not yet given is not incomplete]")
            continue
        lines.append(f"- {label}" + (" [required]" if criterion.blocking else ""))
    return "\n".join(lines) or "(this stage declares no explicit acceptance criteria)"


def _format_outline(approved_outline: list[OutlineSection] | None) -> str:
    """The approved outline, one of FR-12's five axes.

    A project with no approved outline says so in words rather than dropping
    the axis, because a silently absent axis is indistinguishable from an axis
    the prompt forgot — and that is precisely the bug this module exists to
    fix.
    """
    if not approved_outline:
        return "(no outline has been approved for this project)"
    lines = []
    for index, section in enumerate(approved_outline, start=1):
        title = section.title.strip() or f"Section {index}"
        abstract = section.abstract.strip()
        lines.append(f"{index}. {title}" + (f" — {abstract}" if abstract else ""))
    return "\n".join(lines)


def _format_prior_stages(digest: StageDigest) -> str:
    return format_prior_documents(digest)


def build_stage_evaluation_prompt(
    inputs: PMInput,
    stage: StageDescriptor,
    content: str,
    digest: StageDigest,
    approved_outline: list[OutlineSection] | None = None,
    iterations: list[Iteration] | None = None,
    history: list[str] | None = None,
) -> tuple[str, str]:
    """Build (system, user) prompts for one stage artifact's evaluation.

    Pure: no I/O, no model. All five FR-12 comparison axes reach the user
    prompt under headings that name them, and the stage's intent — its
    instruction and its acceptance criteria — is stated as the bar.
    """
    system = _shared_system(
        inputs,
        iterations or [],
        f"{_STAGE_EVAL_INSTRUCTION}\n\n"
        + critique_style_block(inputs.critique_intensity, inputs.critique_tone)
        + "\nThe tone applies to the explanations, interpretation and findings you "
        "write; the scores and the further-pass answer follow the intensity alone."
        # 25 Oct (Sean): a screenplay's story events were checked as history.
        + (f"\n\n{FICTION_CHECK_RULE}" if (form := form_of(inputs)) and form.fiction else ""),
    )

    stage_label = stage.label or stage.id
    hint = stage.entry_prompt_hint.strip() or "(this stage declares no instruction)"

    parts = [
        "Evaluate the stage artifact below.",
        "",
        "=== THE BAR: WHAT THIS STAGE WAS ASKED TO PRODUCE ===",
        f"CURRENT STAGE: {stage_label}",
        f"Artifact kind: {stage.artifact_kind or '(unspecified)'}",
        f"Stage instruction:\n{hint}",
        f"Acceptance criteria for this stage:\n{_format_exit_criteria(stage)}",
        "",
        "=== THE FIVE THINGS DRIFT IS MEASURED AGAINST (FR-12) ===",
        f"1. OBJECTIVE: {digest.objective or inputs.objective or '(none stated)'}",
        f"2. AUDIENCE: {digest.audience or inputs.audience or '(none stated)'}",
        f"3. CONSTRAINTS: {inputs.constraints or '(none)'}",
        f"4. APPROVED OUTLINE:\n{_format_outline(approved_outline)}",
        f"5. CURRENT STAGE: {stage_label} — see the stage instruction above.",
        "",
        # 9 Oct (production): Method was judged "incomplete" for holding no
        # computed examples or comparison table — the final report's format.
        f"Requested output format (of the final deliverable — not a requirement of an earlier "
        f"stage such as a plan or a method): {inputs.output_format or '(none)'}",
        "",
        *([context_block(inputs), ""] if context_block(inputs) else []),
        f"WHAT THE EARLIER STAGES ESTABLISHED:\n{_format_prior_stages(digest)}",
        "",
        # 11 Dec (L-508, the client's Aster Queue): Analysis v1 used the attached CSV, and its check, which was never
        # told the files existed, called the data invented. A file listed here is the user's.
        *(
            [
                "THE PROJECT'S DATA FILES — attached by the user and read by code at /data/<name>. A text that uses "
                "one, or names it, is using supplied data, not inventing it:\n" + format_data_files(digest.data_files),
                "",
            ]
            if digest.data_files
            else []
        ),
        # 18 Oct (Theory of Everything): a row naming "Check targets" and the
        # other later stages was called unsupported — the evaluator was never
        # shown the workflow the drafter was shown.
        *(
            [
                "LATER STAGES OF THIS WORKFLOW (real stages, out of scope here): "
                + ", ".join(s[:120] for s in digest.later_stages[:40])
                + ". A reference to one of them is supported by the workflow itself; "
                "do not call it unsupported, and do not ask this stage to do their work.",
                "",
            ]
            if digest.later_stages
            else []
        ),
        # The same day: a table stage was judged "incomplete" for being a JSON
        # list rather than a short table. Its rows are stored as items and drawn
        # as a table; no revision can change that.
        *(
            [
                "HOW THIS ARTIFACT IS SHOWN: its rows are stored as structured items (the JSON "
                "below) and displayed to the user as a table, one row per item. Judge what the "
                "rows say. Do not mark it incomplete, or raise a finding, for being JSON, a list "
                "or not a table.",
                "",
            ]
            if stage.renderer in ("list", "review")
            else []
        ),
        *(
            [
                "THE INSTRUCTION THE USER REVIEWED, which this artifact was produced from:",
                "--- BEGIN REVIEWED INSTRUCTION ---",
                digest.reviewed_prompt.strip(),
                "--- END REVIEWED INSTRUCTION ---",
                "",
            ]
            if digest.reviewed_prompt.strip()
            else []
        ),
        *(
            [
                "FIGURES ALREADY ESTABLISHED by earlier stages (the artifact should use these exact values):",
                *[
                    f"- [{f.stage}] {f.name}: {f.value}" + (f" ({f.context})" if f.context else "")
                    for f in digest.figures
                ],
                "",
            ]
            if digest.figures
            else []
        ),
        *(
            [
                "THE MANUSCRIPT THIS STAGE WAS PRODUCED FROM (judge the artifact against it):",
                "--- BEGIN MANUSCRIPT ---",
                digest.manuscript.strip(),
                "--- END MANUSCRIPT ---",
                "",
            ]
            if digest.manuscript.strip()
            else []
        ),
        # L-505: what the record shows about earlier versions and approvals is supported.
        *([history_block(history), ""] if history_block(history) else []),
        "--- BEGIN STAGE ARTIFACT UNDER EVALUATION ---",
        content.strip() or "(this stage's artifact is empty)",
        "--- END STAGE ARTIFACT ---",
        "",
        "Score alignment, drift and clarity as Low/Medium/High with one sentence "
        "each; judge completeness — against what THIS stage was asked to produce, never against the "
        "final deliverable's format or the results later stages will produce. An approval, sign-off or decision "
        "still to be given is the user's, never a reason to call the work incomplete. Completeness is \"blocked\" only "
        "when the artifact rightly finds that the stated requirements cannot all be met with what is available "
        "(for example 18 seats for 24 attendees) and says so instead of giving a plan: the reason names the "
        "shortfall; such an artifact is correct, not incomplete, and is not a plan to approve. Give 3-4 "
        "plain-English interpretation bullets; "
        "list the concrete findings; and return one corrective recommendation if a "
        "threshold was crossed, otherwise null.",
        "",
        "Categorise each finding by the axis or property it offends. Prefer these "
        "categories where they fit: "
        + ", ".join(f"'{axis}'" for axis in DRIFT_AXES)
        + ", 'structure', 'clarity', 'completeness'.",
        "",
        "Return JSON in exactly this shape:",
        _RESPONSE_SHAPE,
    ]

    return system, "\n".join(parts)


def _parse_findings(raw_list: object) -> list[AuditFinding]:
    """Defensive parse, matching generate_audit_findings.

    A malformed row is skipped, not fatal: four usable findings and a dropped
    fifth is worth more than an exception that loses the whole evaluation the
    user just paid for. Missing ids are backfilled so the client has a stable
    key and a selection target.
    """
    if not isinstance(raw_list, list):
        return []

    findings: list[AuditFinding] = []
    for raw in raw_list:
        if not isinstance(raw, dict):
            continue
        row = dict(raw)
        if not row.get("id"):
            row["id"] = f"f{uuid.uuid4().hex[:6]}"
        try:
            findings.append(AuditFinding(**row))
        except Exception as parse_err:
            logger.warning(f"Skipping malformed stage evaluation finding: {parse_err}")
    return findings


def _parse_recommendation(raw: object) -> StageRecommendation | None:
    """A recommendation is optional by design — 'when warranted', says FR-11.

    `null` is the correct answer for a clean artifact, so an absent or
    unparseable recommendation degrades to None rather than to an error.
    """
    if not isinstance(raw, dict):
        return None
    row = dict(raw)
    if not row.get("id"):
        row["id"] = f"r{uuid.uuid4().hex[:6]}"
    if not str(row.get("title") or "").strip():
        return None
    try:
        return StageRecommendation(**row)
    except Exception as parse_err:
        logger.warning(f"Dropping malformed stage recommendation: {parse_err}")
        return None


def _dimension(raw: object, fallback: str) -> DimensionScore:
    if isinstance(raw, dict):
        # The response shape annotates each score with its polarity, e.g.
        # "High|Medium|Low (High is good)", and a model will sometimes echo
        # the annotation back. Keep the leading level word.
        score = raw.get("score")
        if isinstance(score, str) and score.strip():
            raw = {**raw, "score": score.strip().split()[0].strip(".,:;").capitalize()}
        try:
            return DimensionScore(**raw)
        except Exception as parse_err:
            logger.warning(f"Invalid dimension score, defaulting: {parse_err}")
    return DimensionScore(score="Medium", explanation=fallback)


def parse_stage_evaluation(result: dict, saved_text: str = "", brief: str = "", draft: str = "") -> StageEvaluationResponse:
    """Turn one raw JSON response into the typed result. Pure.

    Separated from the call for the same reason the prompt builder is: the
    thing most likely to break is the shape a model returns, and that is
    testable without spending a token.
    """
    completeness: CompletenessResult | None = None
    comp_raw = result.get("completeness")
    if isinstance(comp_raw, dict):
        try:
            completeness = CompletenessResult(**comp_raw)
        except Exception as comp_err:
            logger.warning(f"Invalid completeness in stage eval, dropping: {comp_err}")

    interpretation: WhyThisWorks | None = None
    interp_raw = result.get("interpretation")
    if isinstance(interp_raw, dict):
        try:
            interpretation = WhyThisWorks(**interp_raw)
        except Exception as interp_err:
            logger.warning(f"Invalid interpretation in stage eval, dropping: {interp_err}")

    evaluation = EvaluationResult(
        alignment=_dimension(result.get("alignment"), "Unable to evaluate"),
        drift=_dimension(result.get("drift"), "Unable to evaluate"),
        clarity=_dimension(result.get("clarity"), "Unable to evaluate"),
        completeness=completeness,
        interpretation=interpretation,
        findings=[
            f for f in _parse_findings(result.get("findings"))
            # A "missing" finding whose quoted words the saved text holds is wrong (A1).
            if not disproved_missing(f"{f.summary} {f.suggested_change or ''}", saved_text)
            # Nor is one that a required exact phrase is not exact, when the draft holds it word for word (L-525).
            and not disproved_phrase(f"{f.summary} {f.suggested_change or ''}", draft or saved_text, brief)
        ],
    )

    evaluation.further_pass_needed, evaluation.further_pass_reason = _further_pass(
        result.get("further_pass"), evaluation
    )
    return StageEvaluationResponse(
        evaluation=evaluation,
        recommendation=_parse_recommendation(result.get("recommendation")),
    )


def _further_pass(raw: object, evaluation: EvaluationResult) -> tuple[bool | None, str]:
    """PM-25: the model's answer, held to its own scores. Pure.

    "No further pass needed" beside a Low alignment, a High drift, an
    incomplete draft or open findings would be a contradiction the user has to
    resolve — so the scores win, and the reason says why.
    """
    if not isinstance(raw, dict) or not isinstance(raw.get("needed"), bool):
        return None, ""
    needed: bool = raw["needed"]
    reason = str(raw.get("reason") or "").strip()[:1000]
    if not needed:
        if evaluation.alignment.score == "Low" or evaluation.drift.score == "High":
            return True, "The scores show it is off target, so another pass is warranted."
        if evaluation.completeness and evaluation.completeness.status == "incomplete":
            return True, "It is not complete yet, so another pass is warranted."
        if evaluation.findings:
            return True, "There are open findings to address first."
    return needed, reason


def simulated_empty_check() -> StageEvaluationResponse:
    """What a check returns when the model's reply came back empty at the token
    limit — built from the same error the client raises, so the browser sees
    exactly what it would see from a real one (4 Nov; `backend/simulation.py`)."""
    error = OpenRouterError("No content in response (finish_reason='length')", provider_code="empty_length")
    return _failed(str(error), error)


def _failed(reason: str, error: BaseException | None = None) -> StageEvaluationResponse:
    """A total failure still returns a shape the UI can render.

    Middle scores with the error in the explanation, rather than an exception:
    an evaluation the user asked for and paid for should not take the stage
    down with it, and 'Medium — evaluation error' is honest about what happened.

    FR-16: the explanation used to be `f"Evaluation error: {e}"`, which is how
    ``Evaluation error: OpenRouter API error: HTTP 402`` ended up printed three
    times inside a scorecard. Degrading gracefully is still the right call —
    the exception is deliberately not re-raised — but the sentence the user
    reads is now the classified one, and it says what survived.
    """
    plain = (
        classify_error(error).with_preserved(PRESERVED_EVALUATION).message
        if error is not None
        else f"This stage could not be scored. Nothing was lost — {PRESERVED_EVALUATION}."
    )
    # The raw cause is kept, at the end and in parentheses. FR-16 lists "view
    # technical details" among the actions, and a scorecard has no disclosure
    # widget to hide it behind — so it goes last, after the sentence a person
    # can act on, rather than first as the whole message.
    explanation = f"{plain} (Technical detail: {reason})"
    return StageEvaluationResponse(
        evaluation=EvaluationResult(
            alignment=DimensionScore(score="Medium", explanation=explanation),
            drift=DimensionScore(score="Medium", explanation=explanation),
            clarity=DimensionScore(score="Medium", explanation=explanation),
            failed=True,
            failure=plain,
        ),
        recommendation=None,
    )


async def evaluate_stage_artifact(
    client: OpenRouterClient,
    inputs: PMInput,
    stage: StageDescriptor,
    content: str,
    digest: StageDigest,
    approved_outline: list[OutlineSection] | None = None,
    iterations: list[Iteration] | None = None,
    model: str | None = None,
    measured: list[MeasuredLine] | None = None,
    history: list[str] | None = None,
) -> StageEvaluationResponse:
    """Evaluate one stage's artifact. Exactly one LLM call."""
    system, user = build_stage_evaluation_prompt(
        inputs=inputs,
        stage=stage,
        content=content,
        digest=digest,
        approved_outline=approved_outline,
        iterations=iterations,
        history=history,
    )
    # 4 Nov (Sean): a check estimated "roughly 480 words" of a memo code had counted.
    counts = measured_block(measured or [], "THE WRITTEN WORK THIS CHECK READS" if stage.renderer == "review" else "THIS TEXT")
    if counts:
        user = f"{user}\n\n{counts}"

    try:
        result, _usage = await client.generate_json(
            prompt=user,
            system=system,
            # Low, for the same reason evaluator.py runs cold: a score that
            # moves when the text did not reads to a user as a bug.
            temperature=0.15,
            # The long-answer tier, so the reasoning runs at low effort beside
            # it: at 1,536 Opus reasoned through the whole budget and answered
            # nothing (1 Nov, production: "finish_reason='length'").
            max_tokens=LONG_ANSWER_TOKENS,
            model=model,
        )
    except Exception as e:
        logger.error(f"Stage evaluation failed for {stage.id}: {e}")
        return _failed(str(e), e)

    if not isinstance(result, dict):
        logger.warning(f"Stage evaluation for {stage.id} returned a non-object")
        return _failed("malformed response")

    # What the check could see: the draft and the saved documents before it.
    saved = "\n".join([content, digest.manuscript, *(e.text or e.summary for e in digest.prior_stages)])
    parsed = parse_stage_evaluation(result, saved, brief="\n".join([inputs.objective or "", inputs.constraints or ""]), draft=content)
    # The intensity's cap is a promise to the user; a model that raises more
    # has its extras dropped rather than shown.
    parsed.evaluation.findings = parsed.evaluation.findings[: MAX_FINDINGS[intensity_of(inputs.critique_intensity)]]
    return parsed
