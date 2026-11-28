"""Accepted facts, recorded once and read by every stage, check and chat
(F1/F2, 7 Oct). Sean, 6 Oct, email 4: "the final check classified those same
figures as unsupported because they did not appear in the supplied candidate
facts"; email 7: "How every stage retrieves the same current information."

One formatter (`project_context.facts_block`), carried by `context_block`, so
the prompts cannot disagree about what the facts are. This holds it in place
across the prompts that produce, check and discuss the work.
"""

from __future__ import annotations

from promptmaster.conversation import build_chat_reply_prompt
from promptmaster.criterion_check import build_check_prompt
from promptmaster.objective_assessment import build_assessment_prompt
from promptmaster.project_context import FACTS_HEADER, context_block, facts_block, SUPPLIED_RULE, today_line
from promptmaster.reply_actions import build_reply_actions_prompt, parse_reply_actions
from promptmaster.schemas import AcceptedFact, PMInput, StageDescriptor, StageDigest
from promptmaster.stage import build_stage_prompt
from promptmaster.stage_evaluation import build_stage_evaluation_prompt

FACT = AcceptedFact(statement="Candidate A has managed 100 or more employees for 7 years", subject="Candidate A",
                    source="from the side chat, 6 Oct")
REQ = AcceptedFact(statement="At least one researcher stays available for client commitments", kind="requirement",
                   source="added to the brief, 6 Oct")
LINE = "- Fact (Candidate A): Candidate A has managed 100 or more employees for 7 years — from the side chat, 6 Oct"


def _inputs(**kw) -> PMInput:
    return PMInput(objective="Choose the strongest finalist", audience="Board", mode="analyst", facts=[FACT, REQ], **kw)


def test_the_block_names_each_fact_its_source_and_says_it_is_authoritative():
    block = facts_block(_inputs())
    assert block.startswith(FACTS_HEADER)
    assert LINE in block
    assert "- Requirement: At least one researcher stays available" in block
    assert "never call one unsupported or suggest removing it" in block
    # Carried with the context, and on its own when there is no context.
    # …followed by the rule that what the user supplied is given (8 Nov).
    # …and last, today's date, so years and weekdays are not the model's own (18 Nov).
    assert context_block(_inputs()) == f"{block}\n\n{SUPPLIED_RULE}\n\n{today_line()}"
    assert context_block(_inputs(context="Board pack.")).startswith(block)
    assert facts_block(PMInput(objective="x", mode="analyst")) == ""


def test_every_prompt_that_makes_checks_or_discusses_the_work_reads_the_same_facts(basic_iteration):
    stage = StageDescriptor(id="final", label="Final check", renderer="review")
    prompts = {
        "stage": "\n".join(build_stage_prompt(_inputs(), stage, StageDigest(objective="o"))),
        "stage check": "\n".join(build_stage_evaluation_prompt(_inputs(), stage, "Recommend A.", StageDigest())),
        "chat": "\n".join(build_chat_reply_prompt(_inputs(), basic_iteration, [], "Why A?", [])),
        "chat actions": "\n".join(build_reply_actions_prompt(_inputs(), "Final", "Why A?", "Because…", None)),
        "routine approval check": "\n".join(build_check_prompt(_inputs(), "Final", "It is checked", "Text")),
        "objective check": "\n".join(build_assessment_prompt(_inputs(), "Final", "Text", [])),
    }
    for name, text in prompts.items():
        assert LINE in text, f"{name} does not carry the accepted facts"


def test_chat_offers_to_record_only_facts_the_user_wrote():
    question = "Candidate A has managed 100 or more employees for 7 years. Candidate B for 4 years. Update the facts."
    raw = {"actions": [{"label": "Record these facts", "kind": "record_facts", "facts": [
        {"statement": "Candidate A has managed 100 or more employees for 7 years", "subject": "Candidate A"},
        {"statement": "Candidate B has managed 100 or more employees for 4 years", "kind": "fact"},
        # The model's own figure, not the user's: dropped.
        {"statement": "Candidate C has managed 100 or more employees for 12 years"},
        {"statement": "Keep one researcher free", "kind": "requirement"},
    ]}]}
    [action] = parse_reply_actions(raw, None, question)
    assert action.kind == "record_facts"
    assert [f.statement for f in action.facts] == [
        "Candidate A has managed 100 or more employees for 7 years",
        "Candidate B has managed 100 or more employees for 4 years",
    ]
    # Nothing the user wrote: nothing to record, so no action.
    assert parse_reply_actions(raw, None, "What do you think?") == []


def test_the_chat_action_prompt_offers_record_facts():
    system, _ = build_reply_actions_prompt(_inputs(), "Final", "q", "a", None)
    assert '"record_facts"' in system and "Only what the user wrote" in system


def test_a_later_fact_outranks_a_value_in_the_objective(basic_inputs):
    """8 Oct (TeamNotes): the objective still said November 12 and $12; the
    facts said November 19 and $15, and the repairs kept the objective's."""
    from promptmaster.precedence import PRECEDENCE_TEXT
    from promptmaster.project_context import facts_block
    from promptmaster.schemas import AcceptedFact

    inputs = basic_inputs.model_copy(update={"facts": [
        AcceptedFact(statement="Launch date: November 19, 2026", source="edited, 7 Oct", replaces="Launch date: November 12, 2026"),
    ]})
    block = facts_block(inputs)
    assert 'Launch date: November 19, 2026 — edited, 7 Oct (replaces "Launch date: November 12, 2026", which is no longer true)' in block
    assert "including a value written in the objective" in block
    assert "gives way to an accepted fact that supersedes it" in PRECEDENCE_TEXT


# Sean, 14 Oct (SUMMIT): "Record these 8 facts" was clicked three times and
# stored three times; a filler sentence, an instruction about the request and
# a team member's request were each recorded, the last two as requirements.
_SUMMIT_MESSAGE = (
    "Before recording anything or revising documents, explain the conflict and calculate the earliest dates. "
    "Morgan confirms reconciliation actually finished November 17, 2026. "
    "Luis asks to count November 16 and November 17 toward the required five testing days. "
    "Actual spending is now $25,000. All other facts and approvals remain unchanged."
)


def _summit_raw(*facts: dict) -> dict:
    return {"actions": [{"label": "Record these facts", "kind": "record_facts", "facts": list(facts)}]}


def test_recording_skips_facts_already_recorded_filler_and_instructions_about_the_request():
    raw = _summit_raw(
        {"statement": "Before recording anything or revising documents, explain the conflict and calculate the earliest dates.", "kind": "requirement"},
        {"statement": "Morgan confirms reconciliation actually finished November 17, 2026.", "kind": "fact"},
        {"statement": "All other facts and approvals remain unchanged.", "kind": "fact"},
        {"statement": "Actual spending is now $25,000.", "kind": "fact"},
    )
    known = ["Morgan confirms reconciliation actually finished November 17, 2026"]
    [action] = parse_reply_actions(raw, None, _SUMMIT_MESSAGE, known)
    assert [f.statement for f in action.facts] == ["Actual spending is now $25,000."]


def test_a_request_by_someone_in_the_project_is_a_fact_not_a_requirement():
    raw = _summit_raw({"statement": "Luis asks to count November 16 and November 17 toward the required five testing days.", "kind": "requirement"})
    [action] = parse_reply_actions(raw, None, _SUMMIT_MESSAGE)
    assert action.facts[0].kind == "fact"


def test_a_new_value_names_the_listed_fact_it_replaces_and_nothing_else():
    raw = _summit_raw(
        {"statement": "Actual spending is now $25,000.", "replaces": "Actual spending: $23,000."},
        {"statement": "Morgan confirms reconciliation actually finished November 17, 2026.", "replaces": "A fact that was never recorded"},
    )
    actions = parse_reply_actions(raw, None, _SUMMIT_MESSAGE, ["Actual spending: $23,000."])
    assert [f.replaces for f in actions[0].facts] == ["Actual spending: $23,000.", ""]


def test_nothing_new_to_record_offers_no_record_button():
    raw = _summit_raw({"statement": "Actual spending is now $25,000."})
    assert parse_reply_actions(raw, None, _SUMMIT_MESSAGE, ["Actual spending is now $25,000"]) == []


def test_the_record_prompt_rules_out_instructions_requests_and_repeats():
    system, _ = build_reply_actions_prompt(_inputs(), "Summary", "q", "a", None)
    assert "never record it" in system and "never as a requirement" in system and '"replaces"' in system


def test_what_the_user_supplied_is_given_wherever_their_material_goes():
    """8 Nov (a client, an acquisition screen): a supplied one-time item was called
    "undocumented", and a failure a supplied 24% against a supplied 20% limit had fixed
    was said to be reversible by favourable answers."""
    assert "WHAT THE USER SUPPLIED IS GIVEN" in SUPPLIED_RULE
    assert "make a result conditional on it being right" in SUPPLIED_RULE
    assert "Only a different figure or a changed rule would change it" in SUPPLIED_RULE
    assert "unless the user's own material contradicts it" in SUPPLIED_RULE
    # 12 Nov (a client): a plan the brief called approved, with nobody named, was written
    # up as "Approver: to confirm", and the run stopped to ask about it.
    assert "calls approved, authorised or agreed is approved, whoever approved it" in SUPPLIED_RULE
    assert 'the record is "approver not specified"' in SUPPLIED_RULE
    assert "never something to confirm, a question for the user, or a finding" in SUPPLIED_RULE
    # With facts, and with context alone.
    assert SUPPLIED_RULE in context_block(_inputs())
    only_context = PMInput(objective="Screen the target.", audience="", constraints="", output_format="", mode="analyst", context="Revenue: $18 million.")
    assert SUPPLIED_RULE in context_block(only_context)
    # Nothing supplied beyond the objective: no block at all, and the writer adds the rule itself.
    assert context_block(PMInput(objective="Screen the target.", audience="", constraints="", output_format="", mode="analyst")) == ""


def test_the_writer_and_both_final_checks_carry_the_rule():
    bare = PMInput(objective="Screen the target: revenue $18 million against a $10 million floor.", audience="", constraints="", output_format="", mode="analyst")
    stage = StageDescriptor(id="memo", label="Memo", artifact_kind="draft", instruction="Write the memo.")
    system, user = build_stage_prompt(bare, stage, StageDigest(objective="o"))
    writer = system + "\n" + user
    # No facts and no context: the writer still has the rule, once.
    assert writer.count("WHAT THE USER SUPPLIED IS GIVEN") == 1
    assert "IN ONE OF SIX WAYS. Supplied" in writer
    assert "never on something the user supplied" in writer
    assert "changes only if that figure or that rule changes" in writer
    # With facts it arrives with them, still once.
    system, user = build_stage_prompt(_inputs(), stage, StageDigest(objective="o"))
    assert (system + user).count("WHAT THE USER SUPPLIED IS GIVEN") == 1

    from promptmaster.deliverable_check import build_prompt as build_check
    check_system, check_user = build_check(_inputs(), "Memo", "The margin failure is conditional.", [])
    assert "5. SUPPLIED, THEN DOUBTED OR UNDONE" in check_system
    assert "leave that figure and that rule as they are could" in check_system
    assert "WHAT THE USER SUPPLIED IS GIVEN" in check_user

    judge_system, judge_user = build_assessment_prompt(_inputs(), "Memo", "The margin failure is conditional.", [], "")
    assert "Never ask for a condition or a caveat of that kind to be added" in judge_system
    assert "WHAT THE USER SUPPLIED IS GIVEN" in judge_user



def test_today_is_said_with_the_facts_and_in_the_start_conversation():
    # 18 Nov (production pass): "December 1, 2025 is a Monday" was written after the user said it was 2026.
    from datetime import date

    from promptmaster.front_door import DraftBrief, Turn, build_front_door_prompt

    line = today_line(date(2026, 11, 18))
    assert line.startswith("TODAY'S DATE — Wednesday, November 18, 2026.")
    assert "never from memory" in line
    assert context_block(_inputs()).endswith(today_line())
    assert context_block(PMInput(objective="x", mode="analyst")) == ""
    _, user = build_front_door_prompt([Turn(role="user", content="Move the meeting to December 1.")], DraftBrief())
    assert user.startswith(today_line())


def test_a_later_fact_is_how_a_task_the_brief_left_open_stands_now():
    # 28 Nov (Northline): "Leave it open" in the brief kept a verified task Open.
    inputs = PMInput(
        objective="Legal Checklist contains one independent open task, verify entity names. Leave it open.",
        mode="analyst",
        facts=[AcceptedFact(statement="Legal counsel has verified the entity names against the signed charter and acquisition agreement.", source="added to the brief, 28 Nov")],
    )
    block = context_block(inputs)
    assert "describes where the work started" in block
    assert "never keep it open because the brief said to leave it open" in block
    # Every writer reads it.
    assert "never keep it open because the brief said to leave it open" in build_stage_prompt(inputs, StageDescriptor(id="legal_checklist", label="Legal Checklist"), StageDigest())[0] + build_stage_prompt(inputs, StageDescriptor(id="legal_checklist", label="Legal Checklist"), StageDigest())[1]
