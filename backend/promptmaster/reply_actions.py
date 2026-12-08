"""A side-chat answer, compressed into a few things the user can do about it.

The side chat used to turn every bullet of a reply into its own Apply button:
a good explanation of why eleven works were unverified became "Apply all 14
recommended fixes" (the client's 1 Oct feedback, items 13 and 34: "Conversation
can be rich. Actions should be compressed into a small number of clear,
meaningful buttons"). The splitting was a Markdown list parser, so it could
not tell a point from an action.

This asks for the actions directly: at most four, each one a change the user
would recognise as a single decision. On a table stage an action is a set of
row changes rather than a prose rewrite (item 15). Nothing here changes the
project: the client shows the buttons, previews what one would do, and writes
only on the user's click.
"""

from __future__ import annotations

import re
from typing import Literal

from pydantic import BaseModel, Field

from .conversation import _shared_system
from .fact_filters import about_another_item, from_user, is_decision_line, record_kind, records_nothing, the_change
from .llm_client import OpenRouterClient
from .project_context import facts_block
from .schemas import PMInput

MAX_ACTIONS = 4
MAX_ROWS_PER_ACTION = 30
MAX_FACTS_PER_ACTION = 12


class TableField(BaseModel):
    key: str
    label: str = ""


class TableStatus(BaseModel):
    value: str
    label: str = ""
    requires_reason: bool = False


class ActionTable(BaseModel):
    """The stage's table as the model may change it: its columns, the statuses a
    user could choose, and the rows by id."""
    item_label: str = "row"
    fields: list[TableField] = Field(default_factory=list, max_length=12)
    statuses: list[TableStatus] = Field(default_factory=list, max_length=12)
    rows: list[dict[str, str]] = Field(default_factory=list, max_length=60)


class RowUpdate(BaseModel):
    id: str
    status: str = ""
    reason: str = ""
    fields: dict[str, str] = Field(default_factory=dict)


class FactToRecord(BaseModel):
    statement: str = Field(max_length=2_000)
    subject: str = Field(default="", max_length=200)
    kind: Literal["fact", "requirement"] = "fact"
    #: The accepted fact this one gives a new value for, exactly as listed: the
    #: browser records it as superseding that fact, so history keeps was/now
    #: rather than two current values (Sean, 14 Oct, SUMMIT).
    replaces: str = Field(default="", max_length=2_000)
    #: What someone else reported or claimed, recorded because the user asked: it says
    #: what was said, not what is true, so it stays out of the work unless asked (5 Nov).
    reported: bool = False


class OtherStageTable(BaseModel):
    """Another stage's table, sent only when the user's question names that stage (L-481, the client's
    Regge project: "turn this into a Claim ledger entry" asked on another stage got nothing)."""
    stage: str = Field(max_length=200)
    table: ActionTable


class ReplyAction(BaseModel):
    label: str
    kind: Literal["revise", "row_updates", "add_rows", "record_facts", "add_rows_to"]
    #: `add_rows_to`: the other stage the rows are for, exactly as named under OTHER TABLES.
    stage: str = ""
    #: `revise`: what to change about the draft, as one instruction.
    instruction: str = ""
    #: `row_updates`: changes to existing rows.
    updates: list[RowUpdate] = Field(default_factory=list)
    #: `add_rows`: new rows, by field key.
    rows: list[dict[str, str]] = Field(default_factory=list)
    #: `record_facts`: facts or requirements the USER supplied, to be recorded
    #: as accepted project facts once the user confirms them (6 Oct, email 4).
    facts: list[FactToRecord] = Field(default_factory=list)


_REPLY_ACTIONS_INSTRUCTION = (
    "TURN AN ANSWER INTO ACTIONS. Below is a question the user asked about "
    "their work and the answer they were given. Offer the few things they "
    "could now DO about it, as buttons.\n\n"
    "Rules:\n"
    f"- At most {MAX_ACTIONS} actions; fewer is better. Zero is a fine answer "
    "when the reply only explained something and nothing needs to change.\n"
    "- One action is one decision the user would recognise, not one sentence "
    "of the answer. Group related points into a single action.\n"
    "- The label is what the button says: an imperative of at most six words "
    "(\"Mark all sources unverified\", \"Update the Mid-Market hypothesis\"). "
    "No full stops, no \"Apply\".\n"
    "- Never invent an action the answer does not support.\n"
)

_PROSE_KINDS = (
    "The work is a written draft. Every action has kind \"revise\" and an "
    "\"instruction\": one or two sentences saying exactly what to change, "
    "specific enough to carry out without the conversation.\n"
)

_TABLE_KINDS = (
    "The work is a TABLE, listed below with each row's id. Change rows, not "
    "prose:\n"
    "- kind \"row_updates\": \"updates\" is a list of {\"id\", and any of "
    "\"status\", \"reason\", \"fields\": {key: new text}}. Use only ids that "
    "are listed, only statuses that are listed, and give a \"reason\" where "
    "the status requires one. Change only what the answer supports.\n"
    "- kind \"add_rows\": \"rows\" is a list of new rows, each an object of "
    "the listed field keys, and \"status\" (a listed status) only when the user asked for the row to have it.\n"
    "Do not use kind \"revise\" for a table.\n"
)

_FACTS_KIND = (
    "\nFACTS THE USER SUPPLIED: when THE USER'S message gives facts or requirements "
    "for the project — figures, dates, durations, conditions, a changed rule — or asks "
    "to update the project's facts, also offer kind \"record_facts\": \"facts\" is a "
    "list of {\"statement\", \"subject\", \"kind\": \"fact\" | \"requirement\"}, one "
    "per fact, each in the user's own words and figures. Only what the user wrote — "
    "never what the answer inferred or suggested. Label it like \"Record these 3 facts\". "
    "Nothing is recorded until the user confirms.\n"
    "- Leave out anything already among the accepted facts below, and filler such as "
    "\"all other facts remain unchanged\".\n"
    "- Where a statement gives a new value for an accepted fact, add \"replaces\": that "
    "fact's statement copied exactly as listed.\n"
    "- An instruction about how to handle THIS request (\"before recording anything, "
    "explain…\", \"don't revise yet\", \"first calculate…\") is not a fact or a "
    "requirement: never record it.\n"
    "- A request, suggestion or proposal by someone in the project (\"Luis asks to count "
    "those days\") is recorded as a fact about the request, never as a requirement: "
    "nobody has approved it.\n"
    "- Text the user pasted for you to review (an incoming message, a report, a handoff, "
    "someone's claim about what they did) is not something the user supplied as true. Do not "
    "offer to record it, or what they say they have not approved or authorised, unless they "
    "ask you to. If they ask, record it as what was said and add \"reported\": true.\n"
)

_OTHER_KIND = (
    "\nENTRIES FOR ANOTHER STAGE: only when THE USER asked for an entry, row or item in one of "
    "the stages listed under OTHER TABLES (\"turn this into a Claim ledger entry\"), offer kind "
    "\"add_rows_to\": \"stage\" is that stage's name exactly as listed, and \"rows\" is a list "
    "of new rows using that table's field keys, each taken from the answer and the material it "
    "quotes, with where it came from in a field that holds evidence or sources when there is one. "
    "Never a status. Label it like \"Add 1 entry to Claim ledger\". Nothing is saved until the "
    "user reviews it.\n"
)

_SHAPE = (
    "Return JSON only:\n"
    '{"actions": [{"label": "...", "kind": "revise", "instruction": "..."}, '
    '{"label": "...", "kind": "row_updates", "updates": [{"id": "...", "status": "...", "reason": "...", "fields": {}}]}, '
    '{"label": "...", "kind": "add_rows", "rows": [{}]}, '
    '{"label": "...", "kind": "record_facts", "facts": [{"statement": "...", "subject": "...", "kind": "fact", "replaces": "", "reported": false}]}]}'
)


def _table_lines(table: ActionTable) -> list[str]:
    lines = ["Columns: " + ", ".join(f"{f.key} ({f.label or f.key})" for f in table.fields)]
    if table.statuses:
        lines.append(
            "Statuses: "
            + ", ".join(f"{s.value} ({s.label or s.value}{'; needs a reason' if s.requires_reason else ''})" for s in table.statuses)
        )
    for row in table.rows:
        rid = row.get("id", "")
        cells = "; ".join(f"{k}: {str(v)[:160]}" for k, v in row.items() if k != "id" and str(v).strip())
        lines.append(f"- id={rid}: {cells}")
    return lines


_NAME_STOP = {"and", "the", "of", "for", "to", "a", "an", "in", "on", "with", "by", "or", "stage", "next"}


def _stem(word: str) -> str:
    return word[:-1] if len(word) > 4 and word.endswith("s") and not word.endswith("ss") else word


def asked_for_stage(question: str, stage: str) -> bool:
    """The user's own words name the stage: its whole name, or two of its words ("the claim ledger" for
    "Claim inventory and evidence ledger"; one word when that is all the name has). Mirrors
    `namesStage` in the browser's `lib/workflow/other-stage-rows.ts`."""
    name = _norm(stage)
    asked = f" {_norm(question)} "
    if len(name) >= 4 and f" {name} " in asked:
        return True
    words = {_stem(w) for w in name.split() if len(w) >= 3 and w not in _NAME_STOP}
    said = {_stem(w) for w in asked.split()}
    return bool(words) and len(words & said) >= min(2, len(words))


def build_reply_actions_prompt(
    inputs: PMInput, stage_label: str, question: str, reply: str, table: ActionTable | None,
    other_stages: list[str] | None = None, other_tables: list[OtherStageTable] | None = None,
) -> tuple[str, str]:
    """Build (system, user). Pure."""
    kinds = _TABLE_KINDS if table else _PROSE_KINDS
    others = [o for o in (other_tables or []) if asked_for_stage(question, o.stage)]
    system = _shared_system(
        inputs, [], f"{_REPLY_ACTIONS_INSTRUCTION}\n{kinds}{_FACTS_KIND}{_OTHER_KIND if others else ''}\n{_SHAPE}"
    )
    parts = [f"STAGE: {stage_label or '(unnamed)'}", f"OBJECTIVE: {inputs.objective or '(none)'}", ""]
    if other_stages:
        parts += [
            "Every revise, row_updates or add_rows action changes THIS stage only. A change another stage needs ("
            + ", ".join(other_stages[:20])
            + ") is not one of those; leave it out"
            + (", except as add_rows_to for a stage under OTHER TABLES that the user asked for." if others else "."),
            "",
        ]
    facts = facts_block(inputs)
    if facts:
        parts += [facts, ""]
    if table:
        parts.append(f"THE TABLE (one {table.item_label} per row):")
        parts += _table_lines(table)
        parts.append("")
    if others:
        parts.append("OTHER TABLES (stages the user named; add_rows_to only):")
        for o in others[:3]:
            parts.append(f"STAGE \"{o.stage}\" (one {o.table.item_label} per row):")
            parts += _table_lines(o.table.model_copy(update={"statuses": [], "rows": o.table.rows[-20:]}))
        parts.append("")
    parts += [
        "--- THE USER ASKED ---",
        question.strip() or "(no question recorded)",
        "--- THE ANSWER THEY WERE GIVEN ---",
        reply.strip(),
        "--- END ---",
        "",
        "Offer the actions.",
    ]
    return system, "\n".join(parts)


def _clean_label(value: object) -> str:
    label = " ".join(str(value or "").split()).rstrip(".")
    return label[:60]


def _names_another_stage(label: str, others: list[str] | None) -> bool:
    """A button on this stage that says it changes another one (17 Nov, Sean: "Apply pending
    fixes to manuscript text" on a prose stage, which could only revise that prose)."""
    text = f" {_norm(label)} "
    return any(len(_norm(o)) >= 5 and f" {_norm(o)} " in text for o in (others or []))


def _new_rows(rows: object, field_keys: set[str], statuses: dict[str, TableStatus] | None = None) -> list[dict[str, str]]:
    out = []
    for r in (rows if isinstance(rows, list) else [])[:MAX_ROWS_PER_ACTION]:
        if not isinstance(r, dict):
            continue
        row = {k: str(v).strip() for k, v in r.items() if k in field_keys and str(v).strip()}
        # A listed status the user asked the new row to have ("add it as accepted", 28 Nov
        # production pass: the button said "as accepted" and the row was saved undecided).
        status = str(r.get("status") or "").strip()
        if row and statuses and status in statuses and not statuses[status].requires_reason:
            row["status"] = status
        if row:
            out.append(row)
    return out


def parse_reply_actions(
    raw: object, table: ActionTable | None, question: str = "", known_facts: list[str] | None = None,
    other_stages: list[str] | None = None, other_tables: list[OtherStageTable] | None = None,
) -> list[ReplyAction]:
    """Keep only actions that can be carried out as stated.

    A table action that names a row which is not there, or a status the table
    does not have, is dropped row by row; an action left with nothing to do is
    dropped whole. A prose action on a table (and the reverse) is dropped: sent
    on, it would be a table rewritten as text.
    """
    if not isinstance(raw, dict) or not isinstance(raw.get("actions"), list):
        return []
    known_ids = {r.get("id") for r in (table.rows if table else [])}
    statuses = {s.value: s for s in (table.statuses if table else [])}
    field_keys = {f.key for f in (table.fields if table else [])}
    out: list[ReplyAction] = []
    for item in raw["actions"]:
        if len(out) >= MAX_ACTIONS:
            break
        if not isinstance(item, dict):
            continue
        label = _clean_label(item.get("label"))
        kind = item.get("kind")
        if not label:
            continue
        if kind == "record_facts":
            facts = parse_record_facts(item, question, known_facts)
            if facts:
                out.append(ReplyAction(label=label, kind="record_facts", facts=facts))
        elif kind == "revise" and not table:
            instruction = str(item.get("instruction") or "").strip()
            if instruction and not _names_another_stage(label, other_stages):
                out.append(ReplyAction(label=label, kind="revise", instruction=instruction[:1_500]))
        elif kind == "row_updates" and table:
            updates: list[RowUpdate] = []
            for u in (item.get("updates") or [])[:MAX_ROWS_PER_ACTION]:
                if not isinstance(u, dict) or u.get("id") not in known_ids:
                    continue
                status = str(u.get("status") or "").strip()
                reason = str(u.get("reason") or "").strip()
                if status and status not in statuses:
                    status = ""
                if status and statuses[status].requires_reason and not reason:
                    status = ""
                fields = {
                    k: str(v).strip() for k, v in (u.get("fields") or {}).items()
                    if isinstance(u.get("fields"), dict) and k in field_keys and str(v).strip()
                }
                if status or fields:
                    updates.append(RowUpdate(id=u["id"], status=status, reason=reason if status else "", fields=fields))
            if updates:
                out.append(ReplyAction(label=label, kind="row_updates", updates=updates))
        elif kind == "add_rows" and table:
            rows = _new_rows(item.get("rows"), field_keys, statuses)
            if rows:
                out.append(ReplyAction(label=label, kind="add_rows", rows=rows))
        elif kind == "add_rows_to":
            # Only a stage the user named, whose table was sent; its own columns; never a status.
            named = _norm(str(item.get("stage") or ""))
            target = next(
                (o for o in (other_tables or []) if _norm(o.stage) == named and asked_for_stage(question, o.stage)), None
            )
            if target:
                rows = _new_rows(item.get("rows"), {f.key for f in target.table.fields})
                if rows:
                    out.append(ReplyAction(label=label, kind="add_rows_to", stage=target.stage, rows=rows))
    return out


def _norm(text: str) -> str:
    return " ".join(re.sub(r"[^\w$%]+", " ", text.lower()).split())


def parse_record_facts(item: dict, question: str, known: list[str] | None = None) -> list[FactToRecord]:
    """The facts to offer for recording, each checked in code: the user's own
    words, not already recorded, not filler, and not an instruction about how
    to handle this request. A request stays a fact, never a requirement."""
    seen = {_norm(k) for k in (known or [])}
    by_norm = {_norm(k): k for k in (known or [])}
    facts: list[FactToRecord] = []
    for f in (item.get("facts") or [])[:MAX_FACTS_PER_ACTION]:
        if not isinstance(f, dict):
            continue
        statement = the_change(" ".join(str(f.get("statement") or "").split())[:2_000])
        if not statement or not from_user(statement, question):
            continue
        if _norm(statement) in seen or records_nothing(statement):
            continue
        seen.add(_norm(statement))
        kind = record_kind(f.get("kind"), statement)
        # Only a fact that is listed can be replaced; anything else is a new fact.
        replaces = by_norm.get(_norm(" ".join(str(f.get("replaces") or "").split())), "")
        # A statement about one item does not replace another item's fact, or one about
        # every item of the kind (L-270): it is recorded beside it, as a new fact.
        if replaces and about_another_item(statement, replaces):
            replaces = ""
        # The user's decision changes only when they decide again (L-278): a statement
        # that gives a new value for the chosen option is recorded beside it.
        if replaces and is_decision_line(replaces):
            replaces = ""
        facts.append(FactToRecord(
            statement=statement, subject=" ".join(str(f.get("subject") or "").split())[:200], kind=kind, replaces=replaces,
            reported=f.get("reported") is True,
        ))
    return facts


async def suggest_reply_actions(
    client: OpenRouterClient, model: str | None, inputs: PMInput, stage_label: str,
    question: str, reply: str, table: ActionTable | None, other_stages: list[str] | None = None,
    other_tables: list[OtherStageTable] | None = None,
) -> list[ReplyAction]:
    system, user = build_reply_actions_prompt(inputs, stage_label, question, reply, table, other_stages, other_tables)
    raw, _usage = await client.generate_json(prompt=user, system=system, temperature=0.2, max_tokens=2_000, model=model)
    known = [f.statement for f in (inputs.facts or [])]
    return parse_reply_actions(raw, table, question, known, other_stages, other_tables)
