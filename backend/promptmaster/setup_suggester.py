"""Smart Setup — LLM-driven suggestion of mode + audience + constraints + format.

Given a user's objective, returns a SetupSuggestion that pre-fills the Input
phase. Defensive parsing keeps the call resilient to malformed or partial
LLM responses — invalid mode falls back to 'architect', missing fields
default to safe values.
"""

from __future__ import annotations

import logging

from .llm_client import OpenRouterClient
from .schemas import GuideAnswer, GuideQuestion, ModeType, SetupRationale, SetupSuggestion
from .source_access import LINKS_RULE, links_rule

logger = logging.getLogger(__name__)


_VALID_MODES = {
    "architect", "critic", "clarity", "coach",
    "therapist", "cold_critic", "analyst",
}

_VALID_WORKFLOWS = {"book", "research", "single_output", "exploration", "assessment", "email_outreach"}



SETUP_SUGGESTER_SYSTEM = (
    "You are the Smart Setup layer of PromptMaster. Given a user's objective, "
    "recommend the most fitting mode, audience, constraints, and output format "
    "to produce a high-quality structured response.\n\n"
    "Available modes:\n"
    "- architect: Structure, systems, frameworks — right for designing a plan or "
    "an outline; for a book the Outline stage already recommends it, so pick the "
    "mode for the finished prose instead\n"
    "- critic: Find weak points and contradictions\n"
    "- clarity: Make complex ideas simple and crisp\n"
    "- coach: Encouraging, action-oriented\n"
    "- therapist: Reflective, empathetic, exploratory\n"
    "- cold_critic: Brutally objective audit, no encouragement\n"
    "- analyst: Evidence-based, data-aware reasoning\n"
    "- custom: Reserved for user-defined modes — do NOT recommend custom\n\n"
    # 12 Oct (Colette): "a speech for an eleven year old for a pageant" became
    # "Student", and the drafts lost who was speaking and who was listening.
    "Audience: when the user says who the work is for or who delivers it, keep "
    "their words, briefly — e.g. \"An eleven-year-old giving a pageant speech; "
    "the judges and audience\", \"Five-person team\". Only when they say nothing "
    "about it, pick the closest of: General, Technical, Executive, Academic, "
    "Student.\n\n"
    "Constraints: a short paragraph of the scope limits, focus areas or deadlines "
    "the user stated. Do not add limits of your own (Sean, 10 Oct: \"avoid "
    "specialized training materials\" appeared in a setup nobody asked for it in). "
    # 20 Nov (Sean, warehouse rerun): the start conversation's own reading — "the
    # package will flag that as a decision for you" — came back as "must flag the
    # zero-slack risk as a decision for the user", and every stage obeyed it.
    "Never make a constraint out of a risk you notice, a conclusion about whether "
    "the plan is feasible or ready, or something to \"flag as a decision\": those "
    "are for the work to explain, not requirements. If none apply, return an empty "
    "string. "
    # 4 Nov (Sean, support-software memo): "Handle routine drafting, arithmetic,
    # checking and corrections without asking me to decide each one" became
    # "Handle drafting and arithmetic without asking", and checking and
    # corrections were no longer delegated.
    "Copy word for word, never shortened or merged, every sentence in which the user "
    "says what may be done without asking them, what they want to be asked about, what "
    "they will approve, or what is or is not authorised.\n\n"
    "Output format: a short phrase describing what the finished deliverable looks "
    "like. For a book (workflow book) that is manuscript prose — e.g. \"Chapter-"
    "by-chapter manuscript in continuous prose, about 3,000 words a chapter\" or "
    "\"Narrative prose with section headings only\" — never an outline, a list "
    "or a table: the outline is scaffolding, not the product. For a single "
    "output, e.g. \"Numbered list with 3-5 items\", \"Memo\", \"Markdown table\". "
    # 4 Nov (Sean, support-software memo): the user listed five things the memo
    # must contain and named no headings; the setup wrote seven exact headings in
    # a fixed order, the check enforced them as "major", and Go stopped for it.
    "Section names and their order go in only when the user gave them, in the user's "
    "own words. When the user lists what the deliverable must contain but names no "
    "headings, say what it must contain and add \"section names and order are the "
    "writer's choice\" — never invent headings, an order or a number of sections. "
    "Keep any length limit exactly as the user wrote it. If none clearly apply, "
    "return \"Free-form prose\".\n\n"
    "Rationale: one line per field (≤80 chars) explaining why you picked it. "
    "Be brief and useful, not generic.\n\n"
    "Workflow: which PromptMaster workflow fits the objective.\n"
    "- book: long-form writing that has to hold together across chapters or "
    "sections — a book, a long report, a guide.\n"
    "- research: a scholarly or empirical investigation where the method "
    "matters as much as the result — a research question, a literature "
    "review, a hypothesis to test, an experiment or analysis to run. A "
    "practical decision is not research, however much comparing it needs: "
    "choosing between products or vendors, a recommendation, a pilot plan, a "
    "memo, a comparison table or a decision log is single_output (23 Oct: a "
    "vendor comparison memo, table, pilot plan and decision log was given the "
    "13-stage research workflow).\n"
    "- single_output: one thing, done well, in one sitting — a memo, one email, "
    "an analysis, a plan, an answer, a speech, a talk, a letter, a poem, a short "
    "story. A short piece is never a book, however it is worded (12 Oct: a "
    "two-minute speech became a book whose first stage listed topic ideas).\n"
    "- exploration: an open-ended idea to take as far as it goes, round after "
    "round — a thought experiment, a speculative theory, a 'what if' with no "
    "fixed end.\n"
    # 25 Oct (client: screening pasted LinkedIn profiles in batches).
    "- assessment: many similar items judged again and again against the same "
    "criteria — screening candidates or profiles, scoring proposals or suppliers, "
    "triaging applications — where the user pastes items in batches and wants a "
    "verdict on each. Judging one thing once is single_output.\n"
    # 26 Nov (Sean: a rough list of companies to personal emails, sent and recorded).
    "- email_outreach: emails to a list of people or companies — a contact list, "
    "leads, a Clay or CSV export — where each gets a personal note, the user "
    "approves them, and they are sent and followed up. One email to one person "
    "is single_output. Outreach wording that will not be sent — an internal "
    "exercise, a simulation, a project where nobody may contact anyone — is "
    "not email_outreach.\n"
    "Pick the smallest workflow that fits; most everyday objectives are "
    "single_output. Give workflow_reason as one line (≤100 chars).\n\n"
    # Sean, 18 Oct (email 7): a cookbook from an Instagram account's videos.
    "{links}\n\n"
    "Return JSON only."
)

_LINKS_WEB_OFF = (
    LINKS_RULE + " Here, that means: when the objective rests on content behind a link "
    "or in a video, the constraints say the work uses only text and files the user supplies, "
    "and the constraints rationale says what to paste or upload."
)
# Sean, 22 Oct: with Web access on, a setup said "PromptMaster cannot browse the
# web … pricing claims rely only on text the user pastes" and "No live browsing:
# paste the official pricing pages" — and the constraint bound every stage.
_LINKS_WEB_ON = (
    links_rule("on") + " Here, that means: the constraints never say PromptMaster cannot search, "
    "browse or reach the web, and never ask the user to paste what a web search can find. When "
    "the work needs current outside facts — prices, plans, terms, figures — the constraints may "
    "say they are taken from sources the web search finds, cited, with the date checked. Only "
    "when it rests on a particular link or video does the rationale say what to paste or upload."
)


def setup_system(web_access: str | None = "off") -> str:
    """Smart Setup's instructions for the project's Web access."""
    return SETUP_SUGGESTER_SYSTEM.replace("{links}", _LINKS_WEB_ON if web_access == "on" else _LINKS_WEB_OFF, 1)


def _format_answers(answers: list[GuideAnswer] | None) -> str:
    if not answers:
        return ""
    lines = [f"- {a.question.strip()} {a.answer.strip() or '(no answer)'}" for a in answers]
    return "What the user told us when asked:\n" + "\n".join(lines) + "\n\n"


#: How much attached material a setup call reads. Setup decides a workflow,
#: an audience and constraints — the opening of a brief settles those, and the
#: whole of it goes into the project context for the stages that need it.
SETUP_MATERIAL_MAX = 12_000


def material_block(material: str) -> str:
    """The attached brief's text, for the intake calls (5 Oct, email 8)."""
    text = (material or "").strip()
    if not text:
        return ""
    if len(text) > SETUP_MATERIAL_MAX:
        text = text[:SETUP_MATERIAL_MAX] + "\n[…the rest is in the project context]"
    return (
        "MATERIAL THE USER ATTACHED (their brief, data or notes). Read it: base the "
        "audience, constraints and format on what it says, and never ask what it "
        "already answers.\n"
        f"<<<\n{text}\n>>>\n\n"
    )


def build_setup_prompt(objective: str, answers: list[GuideAnswer] | None = None, material: str = "") -> str:
    """Build the user prompt for the setup-suggestion LLM call."""
    return (
        f"Objective: {objective}\n\n"
        f"{material_block(material)}"
        f"{_format_answers(answers)}"
        "Recommend a setup. Return JSON in this exact shape:\n"
        "{\n"
        '  "workflow": "book|research|single_output|exploration|assessment|email_outreach",\n'
        '  "workflow_reason": "...",\n'
        '  "mode": "architect|critic|clarity|coach|therapist|cold_critic|analyst",\n'
        '  "audience": "...",\n'
        '  "constraints": "...",\n'
        '  "output_format": "...",\n'
        '  "rationale": {\n'
        '    "mode": "...",\n'
        '    "audience": "...",\n'
        '    "constraints": "...",\n'
        '    "output_format": "..."\n'
        "  }\n"
        "}"
    )


async def suggest_setup(
    client: OpenRouterClient,
    model: str | None,
    objective: str,
    answers: list[GuideAnswer] | None = None,
    material: str = "",
    web_access: str | None = "off",
) -> SetupSuggestion:
    """Run the Smart Setup LLM call. Defensive on missing/invalid fields."""
    prompt = build_setup_prompt(objective, answers, material)

    try:
        result, _usage = await client.generate_json(
            prompt=prompt,
            system=setup_system(web_access),
            temperature=0.3,
            max_tokens=640,
            model=model,
        )
    except Exception as e:
        logger.warning(f"Setup suggestion LLM call failed: {e}")
        return SetupSuggestion(
            mode="architect",
            audience="General",
            constraints="",
            output_format="",
            rationale=SetupRationale(),
        )

    raw_mode = result.get("mode", "architect")
    mode: ModeType = raw_mode if raw_mode in _VALID_MODES else "architect"
    if raw_mode not in _VALID_MODES:
        logger.warning(f"Setup suggestion returned invalid mode {raw_mode!r}, falling back to architect")

    rationale_raw = result.get("rationale") or {}
    if not isinstance(rationale_raw, dict):
        rationale_raw = {}

    return SetupSuggestion(
        mode=mode,
        audience=result.get("audience") or "General",
        constraints=result.get("constraints") or "",
        output_format=result.get("output_format") or "",
        rationale=SetupRationale(
            mode=rationale_raw.get("mode") or "",
            audience=rationale_raw.get("audience") or "",
            constraints=rationale_raw.get("constraints") or "",
            output_format=rationale_raw.get("output_format") or "",
        ),
        workflow=result.get("workflow") if result.get("workflow") in _VALID_WORKFLOWS else "single_output",
        workflow_reason=str(result.get("workflow_reason") or ""),
    )


# ---------------------------------------------------------------------------
# "Guide me" — PM-09's second way in
# ---------------------------------------------------------------------------

GUIDE_QUESTIONS_SYSTEM = (
    "You are the intake layer of PromptMaster. A user has said what they want "
    "to do or figure out, but not enough to set the work up well. Ask the few "
    "questions whose answers would most change how the work is set up: who it "
    "is for, what a good result looks like, what must be included or avoided, "
    "how long or deep it should be, and whether it is one piece of writing, a "
    "long document, or an investigation. Never ask something the objective "
    "already answers. Ask 3 to 5 questions, each short and plain, each with a "
    "one-line reason and up to four short example answers the user can click. "
    "Return JSON only."
)


def build_guide_questions_prompt(objective: str, material: str = "") -> str:
    return (
        f"Objective: {objective}\n\n"
        f"{material_block(material)}"
        "Return JSON in this exact shape:\n"
        "{\n"
        '  "questions": [\n'
        '    {"id": "q1", "question": "...", "why": "...", "options": ["...", "..."]}\n'
        "  ]\n"
        "}"
    )


_FALLBACK_QUESTIONS = [
    GuideQuestion(id="q1", question="Who is this for?", why="Audience decides tone and depth.",
                  options=["Just me", "My team", "Executives", "The public"]),
    GuideQuestion(id="q2", question="What would a great result look like?",
                  why="It sets the bar the work is judged against."),
    GuideQuestion(id="q3", question="Is this one piece, a long document, or a question to investigate?",
                  why="It decides the workflow.",
                  options=["One piece", "A long document", "A question to investigate"]),
]


async def suggest_guide_questions(
    client: OpenRouterClient,
    model: str | None,
    objective: str,
    material: str = "",
) -> list[GuideQuestion]:
    """3-5 questions for the 'Guide me' path. Falls back to a generic three."""
    try:
        result, _usage = await client.generate_json(
            prompt=build_guide_questions_prompt(objective, material),
            system=GUIDE_QUESTIONS_SYSTEM,
            temperature=0.4,
            max_tokens=700,
            model=model,
        )
    except Exception as e:
        logger.warning(f"Guide questions LLM call failed: {e}")
        return list(_FALLBACK_QUESTIONS)

    questions: list[GuideQuestion] = []
    for index, raw in enumerate(result.get("questions") or []):
        if not isinstance(raw, dict) or not str(raw.get("question") or "").strip():
            continue
        options = [str(o).strip() for o in (raw.get("options") or []) if str(o).strip()][:4]
        questions.append(GuideQuestion(
            id=str(raw.get("id") or f"q{index + 1}"),
            question=str(raw["question"]).strip(),
            why=str(raw.get("why") or "").strip(),
            options=options,
        ))
    return questions[:5] or list(_FALLBACK_QUESTIONS)


# ---------------------------------------------------------------------------
# "Guide me", one question at a time
# ---------------------------------------------------------------------------
#
# The batch above asks three to five questions written before any of them is
# answered, so the third cannot depend on the first. The client's 1 Oct
# feedback, item 9: "optionally ask one question at a time and branch based
# on previous answers; let the user stop questioning whenever PromptMaster has
# enough context". This asks for the single next question given what has been
# answered, and may answer that it has enough.

#: Advanced asks as many as the work needs, up to this (31 Oct, Sean: "Is the
#: ask questions option on advanced set up for only 3 questions … As many
#: questions as possible"). The simple start asks three (`SIMPLE_GUIDE_QUESTIONS`).
MAX_GUIDE_QUESTIONS = 12

GUIDE_NEXT_SYSTEM = (
    "You are the intake layer of PromptMaster. A user has said what they want "
    "to do or figure out and has answered some questions about it. Decide "
    "whether ONE more question is worth asking, and if so, ask it.\n\n"
    "Ask only a question whose answer would change how the work is set up — "
    "who it is for, what a good result looks like, what data or evidence "
    "exists, what must be included or avoided, how deep it should go, whether "
    "it is one piece, a long document or an investigation. Let the answers so "
    "far decide what to ask next: follow up on what they opened, and never ask "
    "what the objective or an earlier answer already settles.\n\n"
    "Keep asking while an answer would still change how the work is set up: "
    "the user chose to be asked, and a thorough intake is what they want. Say "
    "there is enough only when no answer could change the setup any more — "
    "never merely because a few questions have been asked.\n\n"
    "A question is short and plain, with a one-line reason and up to four "
    "short example answers the user can click. Set \"multi\" to true when "
    "several of the options could apply at once (kinds of data available, "
    "things to include), and false when they exclude one another (one "
    "audience, one length). Return JSON only."
)


def build_guide_next_prompt(
    objective: str,
    answered: list[dict[str, str]],
    material: str = "",
    limit: int = MAX_GUIDE_QUESTIONS,
    found: str = "",
    brought: str = "",
) -> str:
    so_far = "\n".join(
        f"- Q: {a.get('question', '').strip()}\n  A: {a.get('answer', '').strip() or '(skipped)'}" for a in answered
    ) or "(nothing asked yet)"
    return (
        f"Objective: {objective}\n\n"
        f"{material_block(material)}"
        + (f"{brought}\n\n" if brought else "")
        + f"ASKED AND ANSWERED SO FAR:\n{so_far}\n\n"
        + (f"{found}\nUse what they say to make the question and its example answers current; "
           "do not ask what they already settle.\n\n" if found else "")
        # The simple start (Sean, 18 Oct, email 7): a short intake asks only what matters most.
        + (f"At most {limit} questions in all; {len(answered)} asked. Ask only what most changes the setup.\n\n"
           if limit < MAX_GUIDE_QUESTIONS else "")
        + "Return JSON in exactly one of these shapes:\n"
        '{"enough": true, "reason": "one line: what you now know"}\n'
        '{"enough": false, "question": {"question": "...", "why": "...", "options": ["...", "..."], "multi": false}}'
    )


def parse_guide_next(result: object, asked: int) -> tuple[bool, GuideQuestion | None, str]:
    """(enough, question, reason). Anything unusable is "enough": a broken
    question must not trap the user in the intake."""
    if not isinstance(result, dict):
        return True, None, ""
    raw = result.get("question")
    if result.get("enough") or not isinstance(raw, dict) or not str(raw.get("question") or "").strip():
        return True, None, str(result.get("reason") or "").strip()
    options = [str(o).strip() for o in (raw.get("options") or []) if str(o).strip()][:4]
    return False, GuideQuestion(
        id=f"q{asked + 1}",
        question=str(raw["question"]).strip(),
        why=str(raw.get("why") or "").strip(),
        options=options,
        # Several answers only make sense when there are options to pick among.
        multi=bool(raw.get("multi")) and len(options) > 1,
    ), ""


async def suggest_next_guide_question(
    client: OpenRouterClient,
    model: str | None,
    objective: str,
    answered: list[dict[str, str]],
    material: str = "",
    limit: int = MAX_GUIDE_QUESTIONS,
    found: str = "",
    brought: str = "",
) -> tuple[bool, GuideQuestion | None, str]:
    """The next question, or that there is enough. One small call.

    Stops by itself at `limit` (at most MAX_GUIDE_QUESTIONS) without a call. If the call fails,
    the generic questions are asked in turn so the path still works.
    """
    limit = max(1, min(limit, MAX_GUIDE_QUESTIONS))
    if len(answered) >= limit:
        return True, None, "That is enough to set this up."
    try:
        result, _usage = await client.generate_json(
            prompt=build_guide_next_prompt(objective, answered, material, limit, found, brought),
            system=GUIDE_NEXT_SYSTEM,
            temperature=0.3,
            max_tokens=400,
            model=model,
        )
    except Exception as e:
        logger.warning(f"Guide next-question LLM call failed: {e}")
        asked = {a.get("question", "").strip() for a in answered}
        remaining = [q for q in _FALLBACK_QUESTIONS if q.question not in asked]
        if not remaining:
            return True, None, ""
        return False, remaining[0].model_copy(update={"id": f"q{len(answered) + 1}"}), ""
    return parse_guide_next(result, len(answered))
