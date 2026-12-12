"""Checks that verify the saved text instead of describing it (A1, 8 Oct).

Sean, 7 Oct (TeamNotes): a consistency check said "no mobile app" and "no
free trial" were missing from both documents, which stated them; it
questioned browser access the FAQ confirmed in question 4. Emails 2 and 5:
review text "described what the report should contain instead of checking
whether the saved output actually contained it", and claimed 26 combinations
covered where the saved output listed 25.

Two halves. The rule tells a check to look in the saved documents, quote the
words it looked for, and count rather than estimate. The guard, in code,
drops a claim that something is missing when the words it quotes are in the
saved text after all — the same kind of guard as extract-figures' verbatim
rule. A claim with no quote cannot be verified either way and is kept.
"""

from __future__ import annotations

import re

VERIFY_RULE = (
    "CHECK THE SAVED TEXT, DO NOT DESCRIBE IT. Every finding is about what the saved "
    "documents above actually say. Before you say something is missing, search the saved "
    "text for it; when you still say it is missing, put the exact words you looked for in "
    "double quotes. Before you claim a count or full coverage (\"all 26 combinations\", "
    "\"only feasible options\"), count the items in the saved text and give that count. "
    "Where the brief limits the work to supplied facts, flag any claim or benefit wording "
    "that no supplied fact supports (\"helps keep everyone aligned\", \"makes it easy\"). "
    # 12 Oct (Sean, Atlas): the user widened the evidence to S1–S7 with "Change
    # it"; the review held the report to the brief's S1–S5 and called the new
    # sources unsupported.
    "Supplied facts include the accepted facts and whatever an instruction the user applied "
    "supplies or permits: when an instruction widened the sources or evidence, work that uses "
    "them is supported, and a value or date it changed is the current one, not a conflict. "
    "Something an instruction removed or resolved is not a finding for being gone. "
    # Sean, 10 Oct (email 8): a general onboarding plan was faulted for "basic
    # workspace supplies and access" because nobody had supplied them.
    "A general recommendation the objective asks for (\"set up their laptop and accounts "
    "before day one\") is not an invented fact and is not a finding. What may not be "
    "invented is a specific the user did not give: a company name, a person, a policy, a "
    "figure, a date, a tool or product by name. "
    # 14 Oct (Sean, HARBOR and the workshop): the review accepted a forecast
    # listed as a confirmed decision, and a venue called selected that nobody chose.
    "Flag a reported figure (a forecast, actual spending, a count) listed as a decision or "
    "approval, an option called selected or chosen where no supplied fact says someone chose it, "
    "and an authority stated more widely than the facts give it. "
    # 20 Nov (Sean, warehouse rerun): 8 people with no session counted in "Total
    # planned"; "accept a plan with no margin" listed as his decision.
    "Flag a table whose total or count column counts rows the table is not about (people with no "
    "session counted as planned), a risk listed as a decision for the user to accept when the user "
    "did not ask for that, and an option that leaves out what it still needs that nobody has "
    "confirmed."
)

_MISSING = re.compile(
    r"\b(missing|absent|omit(?:s|ted)?|not (?:mention(?:ed)?|state[ds]?|include[ds]?|present|confirm(?:ed|s)?|shown|covered)|does not (?:mention|state|include|say|confirm)|doesn't (?:mention|state|include|say|confirm)|lacks?|no mention)\b",
    re.I,
)
_QUOTED = re.compile(r"[\"“”‘’']([^\"“”‘’']{3,120})[\"“”‘’']")


def _norm(text: str) -> str:
    return " ".join(re.sub(r"[*_`#>|\\]", " ", text).lower().split())


def disproved_missing(claim: str, saved_text: str) -> bool:
    """A claim that something is missing whose quoted words are in the saved text."""
    if not _MISSING.search(claim):
        return False
    quotes = [q.strip() for q in _QUOTED.findall(claim) if q.strip()]
    if not quotes:
        return False
    haystack = _norm(saved_text)
    return all(_norm(q) in haystack for q in quotes)


# ── The exact phrase the brief requires, judged in code (L-525) ─────────────────────────────────────────────
# 11 Dec, the client's Juniper Room: the brief asked for the exact phrase “ask for the yellow binder.” and the draft
# had "ask for the yellow binder," word for word. The check said the comma inside the quotation marks made it not the
# exact phrase, and Go applied that twice. Punctuation at the end of a quoted phrase belongs to the sentence around
# it, in the brief and in the draft alike.
_EXACT = re.compile(
    r"(?:exact\s+(?:phrase|words|wording|line|sentence|text)|word\s+for\s+word|verbatim)\s*[:,]?\s*[“\"‘']([^”\"’'\n]{3,200})[”\"’']",
    re.I,
)
_ABOUT_EXACTNESS = re.compile(
    r"\b(?:comma|period|full stop|punctuation|quotation marks?|quotes?|not (?:the )?exact(?:ly)?|exactly the|differs?|altered|changed)\b",
    re.I,
)
_TRAILING = re.compile(r"[\s.,;:!?]+$")


def _phrase_words(phrase: str) -> str:
    return " ".join(_TRAILING.sub("", phrase.replace("’", "'")).lower().split())


def exact_phrases(brief: str) -> list[str]:
    """The phrases the brief asks for word for word, each without the punctuation that closes it."""
    out: list[str] = []
    for m in _EXACT.finditer(brief or ""):
        words = _phrase_words(m.group(1))
        if words and words not in out:
            out.append(words)
    return out


def holds_phrase(text: str, phrase_words: str) -> bool:
    """The text has the phrase's words in order, whatever punctuation closes it."""
    pattern = r"\s+".join(re.escape(w) for w in phrase_words.split())
    return bool(re.search(rf"(?<![\w]){pattern}(?![\w])", (text or "").replace("’", "'"), re.I))


def disproved_phrase(claim: str, saved_text: str, brief: str) -> bool:
    """A finding that a required exact phrase is wrong, about a phrase the saved text holds word for word."""
    if not _ABOUT_EXACTNESS.search(claim):
        return False
    lowered = " ".join(claim.replace("’", "'").lower().split())
    return any(p in lowered and holds_phrase(saved_text, p) for p in exact_phrases(brief))
