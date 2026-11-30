"""L-374: a review's decided finding is read again when the text it reviewed has changed."""

from __future__ import annotations

from promptmaster.findings_recheck import FindingToRecheck, FindingsRecheckRequest, build_prompt, parse

TEXT = "... \\bibitem{BahrDittrich2009} B. Bahr. \\bibitem{Asante2018} Asante et al. \\end{thebibliography}\n\\end{document}"
REQ = FindingsRecheckRequest(stage_label="Revised manuscript", text=TEXT, findings=[
    FindingToRecheck(id="r7", text="The bibliography is cut after BahrDittrich2009, so later entries and \\end{document} are missing."),
    FindingToRecheck(id="r2", text="Theorem 2 overclaims convergence."),
])


def test_the_prompt_sends_the_findings_and_the_whole_current_text():
    system, prompt = build_prompt(REQ)
    assert "no longer apply" in system
    assert "[r7]" in prompt and "\\end{document}" in prompt


def test_a_resolved_finding_is_kept_only_with_a_quote_in_the_text():
    out = parse({"resolved": [
        {"id": "r7", "quote": "\\end{thebibliography}\n\\end{document}"},
        {"id": "r2", "quote": "Theorem 2 now states a bound"},  # not in the text
        {"id": "zz", "quote": "\\end{document}"},  # not a finding asked about
    ]}, REQ)
    assert [r.id for r in out.resolved] == ["r7"]


def test_garbage_resolves_nothing():
    assert parse("x", REQ).resolved == []
    assert parse({"resolved": "x"}, REQ).resolved == []
