"""The record a check's decision rests on reaches every check of a stage (L-505, Silver Alder, 11 Dec)."""

from __future__ import annotations

from promptmaster.claim_support import ClaimSupportRequest, build_prompt, parse
from promptmaster.criterion_check import build_check_prompt
from promptmaster.record_history import RECORD_RULE, history_block
from promptmaster.schemas import StageDescriptor, StageDigest
from promptmaster.stage_evaluation import build_stage_evaluation_prompt

# As the browser builds it from Silver Alder's log (`check-record.ts`).
HISTORY = [
    "Outreach Variant A's saved versions (6, oldest first):\n- v1: saved 10 Dec 2026 12:26 UTC, go mode draft",
    "Approvals and declines on record (oldest first):\n"
    '- Outreach Variant A v1: approved by you on 10 Dec 2026 12:26 UTC — "I approve the wording of this version of Outreach Variant A"\n'
    '- Outreach Variant A v3: approved by you on 10 Dec 2026 12:42 UTC — "I approve the wording of this version of Outreach Variant A"',
    "The earlier versions this text cites, as saved:\n\nOutreach Variant A v3:\nThe internal base range for this role is $260,000–$300,000.",
]
V6 = "| Wording approval, v3 | The user approved the wording of v3 at 12:42 UTC. That wording quoted $260,000–$300,000. |"


def test_the_block_says_what_is_supported():
    block = history_block(HISTORY)
    assert block.startswith("THE RECORD:\n")
    assert "approved by you on 10 Dec 2026 12:26 UTC" in block
    assert block.endswith(RECORD_RULE)
    assert "never call it unsupported" in RECORD_RULE
    assert history_block([]) == "" and history_block(None) == ""


def test_the_stage_check_is_sent_the_record_before_the_artifact(basic_inputs):
    stage = StageDescriptor(id="outreach_variant_a", label="Outreach Variant A", renderer="prose")
    _, user = build_stage_evaluation_prompt(basic_inputs, stage, V6, StageDigest(), history=HISTORY)
    assert user.index("THE RECORD:") < user.index("--- BEGIN STAGE ARTIFACT UNDER EVALUATION ---")
    assert "Outreach Variant A v3:\nThe internal base range for this role is $260,000–$300,000." in user
    _, without = build_stage_evaluation_prompt(basic_inputs, stage, V6, StageDigest())
    assert "THE RECORD" not in without


def test_the_routine_approval_check_is_sent_the_record(basic_inputs):
    _, user = build_check_prompt(basic_inputs, "Outreach Variant A", "I approve the wording", V6, history=HISTORY)
    assert user.index("THE RECORD:") < user.index("THE APPROVAL, as the user would state it")
    _, without = build_check_prompt(basic_inputs, "Outreach Variant A", "I approve the wording", V6)
    assert "THE RECORD" not in without


def test_the_claim_check_is_sent_the_record_and_keeps_nothing_it_shows():
    req = ClaimSupportRequest(stage_label="Outreach Variant A", text=V6, supplied="ACCEPTED FACTS:\n- The base range is $275,000–$315,000.", record=HISTORY)
    system, prompt = build_prompt(req)
    assert "THE RECORD:" in prompt and 'said of <stage> vN' in system
    # A model that calls the record's own wording unsupported is overruled in code: the quote is in the record.
    raw = {"claims": [{"quote": "The internal base range for this role is $260,000–$300,000", "supplied": "", "why": "not supplied"}]}
    text_req = ClaimSupportRequest(stage_label="x", text="The internal base range for this role is $260,000–$300,000.", supplied="ACCEPTED FACTS:\n- other", record=HISTORY)
    assert parse(raw, text_req).claims == []
    no_record = ClaimSupportRequest(stage_label="x", text="The internal base range for this role is $260,000–$300,000.", supplied="ACCEPTED FACTS:\n- other")
    assert len(parse(raw, no_record).claims) == 1
    # Without a record the prompt is as it was.
    system0, prompt0 = build_prompt(no_record)
    assert "THE RECORD" not in prompt0 and "said of <stage> vN" not in system0
