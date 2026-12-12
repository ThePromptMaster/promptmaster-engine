"""A required exact phrase is judged in code (L-525, the client's Juniper Room, 11 Dec)."""

from promptmaster.saved_text_checks import disproved_phrase, exact_phrases, holds_phrase
from promptmaster.stage_evaluation import parse_stage_evaluation

BRIEF = "Include Saturday at 9:00 a.m., south entrance, and the exact phrase “ask for the yellow binder.” Save this first draft."
DRAFT = 'At the desk, give your name and "ask for the yellow binder," which holds your station.'
COMMA = 'The quoted phrase reads "ask for the yellow binder," with the comma inside the quotation marks, so the quoted text is not the exact phrase alone.'


def test_the_phrase_is_read_without_its_closing_punctuation():
    assert exact_phrases(BRIEF) == ["ask for the yellow binder"]
    assert holds_phrase(DRAFT, "ask for the yellow binder")
    assert not holds_phrase("Ask for the blue binder.", "ask for the yellow binder")


def test_a_punctuation_finding_on_a_phrase_held_word_for_word_is_dropped():
    assert disproved_phrase(COMMA, DRAFT, BRIEF)
    # The draft that changed a word keeps the finding.
    assert not disproved_phrase(COMMA, 'Please "ask for a yellow binder," at the desk.', BRIEF)
    # A finding about something else is not touched.
    assert not disproved_phrase("The note says the binder holds your station, schedule and contacts.", DRAFT, BRIEF)
    assert not disproved_phrase(COMMA, DRAFT, "Draft a welcome note.")


def test_the_stage_check_drops_it_and_keeps_the_rest():
    result = {
        "alignment": {"score": "High", "explanation": "x"}, "drift": {"score": "Low", "explanation": "x"}, "clarity": {"score": "High", "explanation": "x"},
        "findings": [
            {"id": "f2", "summary": COMMA, "category": "constraints", "suggested_change": "Move the comma outside the closing quotation mark."},
            {"id": "f3", "summary": "The note says the binder holds your station, schedule and contacts; nothing supplied says so.", "category": "constraints", "suggested_change": "Drop the contents."},
        ],
    }
    parsed = parse_stage_evaluation(result, DRAFT, brief=BRIEF, draft=DRAFT)
    assert [f.id for f in parsed.evaluation.findings] == ["f3"]
