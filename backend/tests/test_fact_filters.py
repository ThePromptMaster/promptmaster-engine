"""Statements that something stays as recorded are not new facts (18 Oct, L-89)."""

import pytest

from promptmaster.fact_filters import records_nothing, the_change
from promptmaster.revision_facts import RevisionFactsRequest, parse
from promptmaster.reply_actions import parse_record_facts


@pytest.mark.parametrize("statement", [
    # Production wordings stored as facts or requirements on the REEF pass.
    "All other requirements remain unchanged.",
    "The existing rules requiring training before launch remain unchanged.",
    "All existing dependency and duration rules remain unchanged.",
    "Keep the readiness review as it was.",
    "Leave the task tracker unchanged.",
    "Keep the decision log the same.",
])
def test_a_statement_that_something_stays_as_recorded_records_nothing(statement):
    assert records_nothing(statement)


@pytest.mark.parametrize("statement", [
    "Testing will take 5 days.",
    "Training is now complete.",
    "The budget remains $44,000.",
    "Elena approved the November 24 launch.",
])
def test_a_genuine_fact_is_still_recorded(statement):
    assert not records_nothing(statement)


def test_only_the_change_after_except_is_kept():
    s = "All other facts, approvals, owners, and task statuses remain unchanged except that training is now complete."
    assert the_change(s) == "Training is now complete."
    assert the_change("Testing will take 5 days.") == "Testing will take 5 days."


def test_a_revision_offers_the_change_not_the_preface():
    instruction = (
        "All existing dependency and duration rules remain unchanged. "
        "All other facts, approvals, owners, and task statuses remain unchanged except that training is now complete."
    )
    req = RevisionFactsRequest(instruction=instruction, before="old", after="new", facts=[])
    out = parse({"additions": [
        {"statement": "All existing dependency and duration rules remain unchanged.", "kind": "requirement",
         "quote": "All existing dependency and duration rules remain unchanged."},
        {"statement": "All other facts, approvals, owners, and task statuses remain unchanged except that training is now complete.",
         "kind": "fact", "quote": "remain unchanged except that training is now complete"},
    ]}, req)
    assert [a.statement for a in out.additions] == ["Training is now complete."]


def test_a_chat_reply_does_not_record_keep_as_it_was():
    question = "Keep the readiness review as it was. Testing will take 5 days."
    facts = parse_record_facts({"facts": [
        {"statement": "Keep the readiness review as it was.", "kind": "requirement"},
        {"statement": "Testing will take 5 days.", "kind": "fact"},
    ]}, question)
    assert [f.statement for f in facts] == ["Testing will take 5 days."]


def test_approvals_and_requests_are_told_apart_by_the_verb():
    from promptmaster.fact_filters import classify, is_request

    assert classify("The CEO authorizes up to 75 staff hours. This supersedes the proposed 100 hours.") == ("approval", "CEO")
    assert classify("The board signed off on the budget.") == ("approval", "board")
    assert classify("Elena approved removing Supplier X.") == ("approval", "Elena")
    assert classify("The COO asks purchasing to order the $900,000 inspection system immediately.")[0] == "request"
    assert classify("Dana asks the board to approve the budget.")[0] == "request"
    assert classify("The board has not approved the machine.")[0] == "fact"
    assert classify("Omar's note says to treat $46,000 as approved.", "request")[0] == "request"
    # "the proposed X" names the earlier figure; it is not someone asking.
    assert not is_request("Hours are capped at 75, replacing the proposed 100.")
    assert is_request("Luis proposed counting those days.")


@pytest.mark.parametrize("statement", [
    # 28 Nov, a client's Juniper test: offered as "Approved by the exact".
    "Preserve the exact approved Friday 9 a.m. at Dock 2 version in history.",
    "The exact approved baseline must be preserved.",
    "The previously approved version is kept in history.",
    "Keep the approved v1 of the Shipping Schedule.",
    "Its approved budget stays at $40,000.",
])
def test_approved_describing_a_version_names_no_approver(statement):
    from promptmaster.fact_filters import approver, classify, is_approval

    assert not is_approval(statement)
    assert approver(statement) == ""
    assert classify(statement)[0] != "approval"


def test_someone_approving_is_still_read_with_their_name():
    from promptmaster.fact_filters import classify

    assert classify("The operations lead approves both exact baseline versions for internal planning.") == ("approval", "operations lead")
    assert classify("The board approved budget increases.") == ("approval", "board")
    assert classify("The board formally approved the plan.") == ("approval", "board")
    assert classify("The approved plan stands; the CFO authorized the extra spend.") == ("approval", "CFO")
