"""Where the user is: the stage, the workflow, the work so far and the buttons.

The side chat used to be given the brief and the text on screen, and nothing
else. Asked about the outline on a chapter stage, or about the chapters on a
review stage, it asked the user to paste them back (the client, 3 Oct: "paste
the full text of all three chapters back in the box"), and it named buttons the
page did not have ("Press Generate Outline" on the Approval stage). Everything
here is assembled by the client, which already holds the project; the backend
stays stateless.
"""

from __future__ import annotations

import re

from pydantic import BaseModel, Field

from .saved_documents import format_prior_documents
from .schemas import StageDigest, StageDigestEntry


#: A document attached to one message, and an image: browsers scale images down first.
MAX_ATTACHMENT_TEXT = 60_000
MAX_ATTACHMENT_IMAGE = 1_500_000
MAX_ATTACHMENTS = 30
MAX_FILES_LISTED = 40


class PageButton(BaseModel):
    """One button on the stage's page: its exact words, and where it is."""

    label: str = Field(max_length=200)
    where: str = Field(default="", max_length=200)
    #: What pressing it does to the work (17 Nov, Sean: the chat sent him to "Realign to the
    #: objective", which rewrites the whole draft, to settle a chapter retitle).
    does: str = Field(default="", max_length=300)


class GoStepTrace(BaseModel):
    action: str = Field(max_length=120)
    status: str = Field(default="", max_length=40)
    #: Derived from what happened (labels.ts), never from a model.
    execution_label: str | None = Field(default=None, max_length=40)
    block_kind: str | None = Field(default=None, max_length=40)
    output: str = Field(default="", max_length=1_200)
    #: The stage the step worked on (17 Nov: the chat called a manuscript repair "rechecking downstream stages").
    stage: str = Field(default="", max_length=200)
    #: For the step still running, how long it has been going (26 Nov).
    running_minutes: int | None = Field(default=None, ge=0)


class GoRunTrace(BaseModel):
    """The latest Go run, as recorded (6 Oct, email 10: asked why it stopped,
    the chat "said it could not inspect the autonomous execution trace", and
    first offered an inference as the reason)."""

    status: str = Field(max_length=40)
    policy: str = Field(default="", max_length=40)
    stop_reason: str = Field(default="", max_length=2_000)
    steps: list[GoStepTrace] = Field(default_factory=list, max_length=12)
    #: The latest objective assessment, in one line, if any.
    objective: str = Field(default="", max_length=2_000)
    #: What Go is asking, one question per item, when it stopped on questions (31 Oct).
    questions: list[str] = Field(default_factory=list, max_length=8)
    #: Read from the database when the user asked, not from a tab's memory (5 Nov).
    from_record: bool = False
    moves: int | None = Field(default=None, ge=0)
    cost_usd: float | None = None
    last_activity_minutes: int | None = Field(default=None, ge=0)
    #: What the tab driving Go says it is doing now, and on which stage (26 Nov, Sean:
    #: "The side chat doesn't appear to keep up with the progress of the workspace").
    progress: str = Field(default="", max_length=600)
    current_stage: str = Field(default="", max_length=200)


class ProjectCost(BaseModel):
    """What the whole project has cost, read the way the page's cost line (the piggy
    bank) reads it: every model call on the project, Go's runs, the side chat, drafting,
    checks and chapters written in the background (26 Nov, Sean: "It reads the cost way
    less than what the piggy bank says" — the chat was given one Go run's cost)."""

    #: The sum over calls whose price was known; None when none was (never "free").
    usd: float | None = None
    calls: int = Field(default=0, ge=0)
    #: Calls whose price was not known, so not in `usd`.
    unpriced: int = Field(default=0, ge=0)


class ChatAttachment(BaseModel):
    """A file attached to one side-chat message (5 Nov)."""

    name: str = Field(max_length=300)
    #: A document's words, as read in the browser.
    text: str = Field(default="", max_length=MAX_ATTACHMENT_TEXT)
    #: An image as a data URL, scaled down in the browser.
    image: str = Field(default="", max_length=MAX_ATTACHMENT_IMAGE, pattern=r"^(?:data:image/(?:png|jpeg|webp|gif);base64,[A-Za-z0-9+/=]+)?$")
    #: Saved in the project, but more than one message can carry: named, so the reply can say so.
    not_read: bool = False


class ProjectFileBrief(BaseModel):
    """A file the project holds, as the chat is told it."""

    name: str = Field(max_length=300)
    note: str = Field(default="", max_length=600)
    #: The parts of a document that bear on the question, each "[name, lines 12–19]\ntext", read by the browser
    #: from the user's own storage (L-481, the client's Regge project: the chat saw "42 lines" and nothing else).
    passages: list[str] = Field(default_factory=list, max_length=6)


class VersionTrace(BaseModel):
    """One saved version of the stage (31 Oct, Sean: the chat "gave me wrong
    version numbers" — it was told only the latest number, even when an older
    version was on screen)."""

    number: int = Field(ge=0)
    #: "you", "Go", "the side chat", "PromptMaster" — who made it.
    made_by: str = Field(default="", max_length=40)
    #: The model stopped at its length limit; the text is unfinished.
    cut_off: bool = False
    #: The version on the user's screen.
    shown: bool = False


class ChatContext(BaseModel):
    """What the side chat may know about the project beyond the brief."""

    stage_label: str = Field(default="", max_length=200)
    #: The stage's authored instruction: what this stage produces.
    stage_instruction: str = Field(default="", max_length=4_000)
    workflow_label: str = Field(default="", max_length=200)
    #: Stage labels in order; the current one is `stage_label`.
    workflow_stages: list[str] = Field(default_factory=list, max_length=40)
    #: Each stage's status in words, in the same order (26 Nov: the chat lagged behind what Go
    #: had finished while the user looked at an earlier stage).
    workflow_stage_status: list[str] = Field(default_factory=list, max_length=40)
    prior_stages: list[StageDigestEntry] = Field(default_factory=list, max_length=40)
    #: The outline as readable lines ("1. Title — what it covers").
    outline: str = Field(default="", max_length=40_000)
    #: The drafted chapters, bounded by the client (digest.ts, MANUSCRIPT_MAX).
    manuscript: str = Field(default="", max_length=200_000)
    #: Which saved version they are ("Drafting v2"), or that they are newer than any (L-515).
    manuscript_label: str = Field(default="", max_length=300)
    #: None when the client did not say; [] when the page has none.
    buttons: list[PageButton] | None = Field(default=None, max_length=40)
    #: The latest Go run on this project; None when there has been none.
    go_run: GoRunTrace | None = None
    #: False when the run record could not be read for this reply: then None says nothing.
    go_run_read: bool = True
    #: What the whole project has cost so far; None when it could not be read.
    project_cost: ProjectCost | None = None
    #: The files in the project's Data panel (5 Nov: the chat said there were none).
    files: list[ProjectFileBrief] = Field(default_factory=list, max_length=MAX_FILES_LISTED)
    #: The stage's status as the page shows it ("complete", "reopened: …", "stuck: …").
    stage_status: str = Field(default="", max_length=600)
    #: The stage's latest versions, oldest first.
    versions: list[VersionTrace] = Field(default_factory=list, max_length=12)
    #: What code counted on the version on screen, and which version that is.
    measured: list[str] = Field(default_factory=list, max_length=20)
    measured_version: int | None = None
    #: What changed on the page since the chat's last reply (31 Oct, Sean: the
    #: status and the buttons changed and the chat kept to what it said before).
    changes: list[str] = Field(default_factory=list, max_length=12)


NEVER_PASTE_RULE = (
    "Everything the project holds that bears on this conversation is given to you "
    "above: the stage, the earlier stages, the outline and the chapters. Never ask "
    "the user to paste, copy or re-enter any of it. If something you need is "
    "genuinely not here, say which stage holds it instead."
)


def format_buttons(buttons: list[PageButton] | None) -> str:
    """The page's buttons as a block, with the one rule about naming them."""
    if buttons is None:
        return "BUTTONS ON THIS PAGE NOW: not known. Do not name any button."
    if not buttons:
        return "BUTTONS ON THIS PAGE NOW: none. Do not name any button."
    def line(b: PageButton) -> str:
        out = f'- "{b.label}"'
        if b.where:
            out += f" — {b.where}"
        if b.does:
            out += f" — {b.does}"
        return out

    return (
        "BUTTONS ON THIS PAGE NOW (the user presses these; name one only in these exact words, "
        "in quotes, and never a button that is not listed). Each time you name one, say where it is, "
        "in the words given (\"under \"More\" at the bottom of the stage\"): a button under a menu cannot "
        "be seen until the menu is opened. Choose a button by what it does: never send the user to one "
        "that does more than they need (one that rewrites the whole draft, to change one title):\n"
        + "\n".join(line(b) for b in buttons)
    )


WHAT_CHAT_CAN_CHANGE = (
    "WHAT YOU CAN AND CANNOT CHANGE: talking here changes nothing. A change to this stage happens "
    "only when the user accepts an action offered under your answer, as a new version. Facts or "
    "requirements the user gives you become the project's accepted facts only when the user confirms "
    "the \"Record these facts\" action offered under your answer. You cannot change the project brief, "
    "its context, or Go's run. When the user asks for entries for another stage's table, an action that "
    "adds them to that stage may be offered under your answer, for the user to review and add: write the "
    "entries, and never tell the user they must go to that stage first. Never say you updated, recorded or "
    "saved anything; say what the user can press to do it."
)


#: Past this, a run recorded as running is not treated as working.
_QUIET_MINUTES = 5


def _how_far(run: GoRunTrace) -> list[str]:
    """How far along it is, as the record has it (5 Nov, a research project: the chat said
    nothing had been run, then that Go was still running, and only then what had happened)."""
    if not run.from_record:
        return []
    said = [
        *([f"{run.moves} moves"] if run.moves is not None else []),
        *([f"${run.cost_usd:.2f} spent by this run so far (only part of the project's cost)"] if run.cost_usd is not None else []),
        *([f"last activity {run.last_activity_minutes} minutes ago"] if run.last_activity_minutes is not None else []),
    ]
    lines = [f"Read from the run record just now: {'; '.join(said)}."] if said else []
    if run.status == "running" and (run.last_activity_minutes or 0) >= _QUIET_MINUTES:
        lines.append(
            f"It is recorded as running, but nothing has happened for {run.last_activity_minutes} minutes, so the tab "
            "driving it may have closed. Say that; do not say it is working."
        )
    return lines


def format_go_run(run: GoRunTrace | None, read: bool = True) -> str:
    """The run trace, with the rule that the chat may not invent a stop reason."""
    if run is None:
        if read:
            return "GO: no run on this project yet."
        return "GO: the run record could not be read for this reply. Say you cannot tell what Go has done; do not say it has not run."
    lines = [f"GO'S LATEST RUN: {run.status}" + (f" ({run.policy})" if run.policy else "")]
    lines += _how_far(run)
    now = " ".join(run.progress.split())
    if now or run.current_stage.strip():
        where = f" on {run.current_stage.strip()}" if run.current_stage.strip() else ""
        lines.append(f"What Go is doing this moment{where}: {now or 'working'}.")
    if run.stop_reason.strip():
        lines.append(f"Recorded stop reason: {run.stop_reason.strip()}")
    if run.objective.strip():
        lines.append(f"Objective check: {run.objective.strip()}")
    if run.questions:
        lines.append("What Go is asking the user, each on its own:")
        lines += [f"{i}. {' '.join(q.split())[:600]}" for i, q in enumerate(run.questions, start=1)]
    if run.steps:
        lines.append("Its last steps (execution labels are derived from what actually ran):")
        for s in run.steps:
            label = s.execution_label or "no execution"
            extra = f", blocked: {s.block_kind}" if s.block_kind else ""
            out = f" — {' '.join(s.output.split())[:900]}" if s.output.strip() else ""
            on = f" on {s.stage}" if s.stage.strip() else ""
            if s.status == "running":
                since = f" for {s.running_minutes} minutes" if s.running_minutes is not None else ""
                lines.append(f"- {s.action}{on} [RUNNING NOW{since}; not finished, no result yet]{out}")
                continue
            lines.append(f"- {s.action}{on} [{s.status}; {label}{extra}]{out}")
    lines.append(
        "When asked why Go stopped or what it did, answer from this record only. If the record does "
        "not show it, say you cannot verify it from the run record — never offer an inference as the reason."
    )
    return "\n".join(lines)


MADE_BY_WORDS = {"user": "you", "go": "Go", "chat": "the side chat", "system": "PromptMaster"}


def _money(usd: float) -> str:
    """Dollars as the page shows them (`shownCost`): small sums keep their digits."""
    if usd <= 0:
        return "$0.00"
    if usd < 0.0001:
        return "< $0.0001"
    if usd < 0.01:
        return f"${usd:.4f}"
    return f"${usd:.2f}"


def format_project_cost(cost: ProjectCost | None) -> str:
    """The project's spend, as the cost line under the stage shows it, with the rule for
    answering a question about cost. '' when it was not sent."""
    if cost is None or cost.calls == 0:
        return ""
    if cost.usd is None:
        figure = f"not known: none of its {cost.calls} model calls had a known price"
    else:
        figure = f"{_money(cost.usd)} over {cost.calls} model calls"
        if cost.unpriced:
            figure += f" ({cost.unpriced} more had no known price and are not in that figure)"
    return (
        f"SPENT ON THIS PROJECT SO FAR (the same figure as the cost line under the stage): {figure}.\n"
        "Asked what the project, the work or PromptMaster has cost, answer with this figure. Go's run "
        "figure is only the part one run spent: name it only as that part, never as the project's cost. "
        "A call with no known price is unknown, never $0."
    )


def format_versions(versions: list[VersionTrace]) -> str:
    """The stage's versions, with the one on screen marked, or ''."""
    if not versions:
        return ""
    lines = ["THIS STAGE'S VERSIONS (oldest first; use these numbers, never others):"]
    for v in versions:
        notes = [f"by {MADE_BY_WORDS.get(v.made_by, v.made_by)}"] if v.made_by else []
        if v.cut_off:
            notes.append("cut off by the length limit, unfinished")
        if v.shown:
            notes.append("ON SCREEN NOW")
        lines.append(f"- v{v.number}" + (f" — {'; '.join(notes)}" if notes else ""))
    latest = versions[-1]
    shown = next((v for v in versions if v.shown), None)
    if shown and shown.number != latest.number:
        lines.append(
            f"The user is looking at v{shown.number}, not the latest (v{latest.number}). Say which you mean."
        )
    return "\n".join(lines)


CHANGES_RULE = (
    "Your earlier replies in this conversation were written before these changes. Where one named a "
    "button, a version or a status that has changed, say so plainly and give the current one. What is "
    "listed here and below is the page as it is now, and it outranks anything said earlier."
)


def format_changes(changes: list[str]) -> str:
    """What changed since the chat's last reply, or ''."""
    if not changes:
        return ""
    return "SINCE YOUR LAST REPLY:\n" + "\n".join(f"- {' '.join(c.split())[:300]}" for c in changes) + "\n" + CHANGES_RULE


def format_files(files: list[ProjectFileBrief]) -> str:
    if not files:
        return ""
    lines = ["FILES IN THIS PROJECT'S DATA PANEL (all of them are in the project; never say one is not there):"]
    for f in files:
        lines.append(f"- {f.name}{f': {f.note}' if f.note else ''}")
        for p in f.passages[:6]:
            lines.append("  --- PASSAGE ---")
            lines += [f"  {line}" for line in p[:1_800].splitlines()]
        if f.passages:
            lines.append("  --- END PASSAGES ---")
    lines.append(
        "Where passages of a file are shown above, they are its own words, read for this question: answer from them, "
        "quote the words you rely on, and name the file and lines (\"notes.md, lines 12–19\"). Say plainly when they do "
        "not answer the question rather than guessing at the rest of the file. You see nothing else of a file unless "
        "its text is in the project context or it is attached to the user's latest message."
    )
    return "\n".join(lines)


#: 8 Nov, production: a side-chat reply said "code-verified: 170 words" while the
#: card showed 236 on a different text. A count is stated from the record or not at all.
COUNT_RULE = (
    "Counts: state a word count or any length only if it is listed under MEASURED IN CODE, "
    "and say which version it is for. If it is not listed, say it has not been counted. "
    "Never estimate one, and never call a count measured, verified or checked unless it is listed."
)


def format_measured(lines: list[str], version: int | None) -> str:
    """What code counted on the version on screen, or '' when nothing was."""
    if not lines:
        return ""
    head = f"MEASURED IN CODE on version {version} of this stage:" if version else "MEASURED IN CODE on this stage:"
    return "\n".join([head, *[f"- {line}" for line in lines]])


def format_chat_context(ctx: ChatContext | None) -> str:
    """The block that tells the chat where the user is. '' when nothing was sent,
    so a caller that predates it gets exactly the old prompt."""
    if ctx is None:
        return ""
    lines: list[str] = ["WHERE THE USER IS"]
    if ctx.workflow_stages:
        here = ctx.stage_label
        marked = [f"[{s}]" if s == here else s for s in ctx.workflow_stages]
        lines.append(f"Workflow: {ctx.workflow_label or 'project'} — " + " › ".join(marked))
        if len(ctx.workflow_stage_status) == len(ctx.workflow_stages):
            lines.append("Every stage's status now (this outranks anything said earlier in the conversation):")
            lines += [f"- {name}: {status}" for name, status in zip(ctx.workflow_stages, ctx.workflow_stage_status)]
    if ctx.stage_label:
        lines.append(f"Current stage: {ctx.stage_label}")
    if ctx.stage_status.strip():
        lines.append(f"This stage's status: {ctx.stage_status.strip()}")
    if ctx.stage_instruction.strip():
        # The workflow wrote it, so it ranks below the brief, the facts and the user's own decisions (L-425).
        lines.append(
            f"What the workflow's instruction for this stage says (the brief, the accepted facts and the user's own "
            f"decisions outrank it; what they took out stays out): {ctx.stage_instruction.strip()}"
        )
    if ctx.prior_stages:
        lines.append("What the earlier stages established:")
        lines.append(format_prior_documents(StageDigest(prior_stages=ctx.prior_stages)))
    if ctx.outline.strip():
        lines += ["", "THE OUTLINE:", ctx.outline.strip()]
    if ctx.manuscript.strip():
        label = ctx.manuscript_label.strip()
        lines += [
            "",
            f"THE CHAPTERS AS DRAFTED{f' ({label})' if label else ''}:",
            *([f"When you refer to these chapters, name them as {label}."] if label else []),
            "--- BEGIN MANUSCRIPT ---",
            ctx.manuscript.strip(),
            "--- END MANUSCRIPT ---",
        ]
    elif ctx.manuscript_label.strip():
        # The chapters are the stage on screen (12 Dec hand pass: on Drafting with nothing saved the chat called them
        # "version #1 of the Drafting stage, the only saved version so far").
        label = ctx.manuscript_label.strip()
        lines += [
            "",
            f"THE CHAPTERS ON SCREEN ARE: {label}. When you refer to them, name them as {label}; "
            "never call them a saved version they are not.",
        ]
    versions = format_versions(ctx.versions)
    if versions:
        lines += ["", versions]
    measured = format_measured(ctx.measured, ctx.measured_version)
    if measured:
        lines += ["", measured]
    lines += ["", COUNT_RULE]
    files = format_files(ctx.files)
    if files:
        lines += ["", files]
    lines += ["", format_go_run(ctx.go_run, ctx.go_run_read)]
    cost = format_project_cost(ctx.project_cost)
    if cost:
        lines += ["", cost]
    lines += ["", WHAT_CHAT_CAN_CHANGE]
    lines += ["", format_buttons(ctx.buttons), "", NEVER_PASTE_RULE]
    changes = format_changes(ctx.changes)
    if changes:
        lines += ["", changes]
    return "\n".join(lines)


# --------------------------------------------------------------------------
# Button names in free text
# --------------------------------------------------------------------------
#
# Go's `params.control` was already checked against the page, but the words
# around it were not: "Press Generate Outline" reached the client on a stage
# with no such button (3 Oct call). Telling the model is not enough on its
# own, so what it writes for the user is checked here too.

_QUOTES = "\"'“”‘’"
_VERBS = r"(?i:press|click(?:\s+on)?|tap|hit|select|use)"
# "press 'X'" / "click “X” button"
_QUOTED = re.compile(
    # "use a 'Generate outline/results artifact' button" (Sean, 10 Oct, email 6.9).
    rf"\b({_VERBS})\s+(?:the\s+|an?\s+)?[{_QUOTES}]([^{_QUOTES}\n]{{2,60}})[{_QUOTES}](\s+button)?",
    re.IGNORECASE,
)
# "Press Generate Outline" — a run of capitalised words after the verb.
_TITLED = re.compile(
    rf"\b({_VERBS})\s+(?:the\s+|an?\s+)?((?:[A-Z][\w'/-]*)(?:\s+(?:the\s+|a\s+|to\s+|and\s+)?[A-Z][\w'/-]*){{0,5}})(\s+button)?",
)
_ARTICLES = re.compile(r"\b(the|a|an|this|your)\b", re.IGNORECASE)


def _norm(label: str) -> str:
    return " ".join(_ARTICLES.sub(" ", label.lower()).split())


def scrub_button_mentions(text: str, buttons: list | None, also: tuple[str, ...] = ()) -> str:
    """Rewrite any "press X" whose X is not a button on the page.

    A name that matches a real button but for case or an article ("Generate
    Outline" for "Generate the outline") is corrected to the page's words. Any
    other is replaced by its plain words, said not to be a button here — the
    user is never sent looking for something that does not exist.
    """
    if not text:
        return text
    real = {_norm(b.label): b.label for b in (buttons or []) if getattr(b, "label", "").strip()}
    # 17 Nov (Sean, iPad): the chat said press "Continue to Final register" "here"; it was
    # under "More", and he could not find it. A menu's button is said with its place.
    hidden = {
        _norm(b.label): b.where for b in (buttons or [])
        if getattr(b, "label", "").strip() and '"More"' in (getattr(b, "where", "") or "")
    }
    # Buttons that are always there for this caller (Go's own: Resume, Stop).
    real.update({_norm(label): label for label in also})

    def fix(m: re.Match) -> str:
        verb, name = m.group(1), m.group(2).strip()
        hit = real.get(_norm(name))
        if hit:
            where = hidden.get(_norm(name))
            said = m.string[m.end(): m.end() + 120].lower()
            if where and "more" not in said:
                return f'{verb} "{hit}" ({where})'
            return f'{verb} "{hit}"'
        words = name.lower()
        before = m.string[: m.start()].rstrip()
        if not before or before.endswith((".", "!", "?", ":", "\n")):
            words = words[0].upper() + words[1:]
        return f"{words} (there is no button for this on this page)"

    def fix_quoted(m: re.Match) -> str:
        # "use 'Stay within scope' as a constraint" quotes words, not a button.
        if m.group(1).lower() in ("use", "select") and not m.group(3) and _norm(m.group(2)) not in real:
            return m.group(0)
        return fix(m)

    out = _QUOTED.sub(fix_quoted, text)
    # Only capitalised runs that are not a real button's words; a sentence that
    # merely starts a clause ("Use Chapter 2 as…") is left alone unless it ends
    # in "button".
    def fix_titled(m: re.Match) -> str:
        name = m.group(2).strip()
        if _norm(name) in real:
            return f'{m.group(1)} "{real[_norm(name)]}"'
        if m.group(3) or m.group(1).lower().split()[0] in ("press", "click", "tap", "hit"):
            return fix(m)
        return m.group(0)

    return _TITLED.sub(fix_titled, out)
