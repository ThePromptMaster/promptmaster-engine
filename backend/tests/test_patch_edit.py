"""L-372: a targeted change to a long document is a set of exact edits, never a rewrite."""

from __future__ import annotations

from unittest.mock import AsyncMock

from fastapi.testclient import TestClient

from deps import get_client
from main import app
from promptmaster.patch_edit import PatchEditRequest, build_prompt, parse
from promptmaster.schemas import PMInput

DOC = (
    "\\section{Results}\nThe bound holds.\n\n\\paragraph{Summary of findings\nand confidence.} We are confident.\n\n"
    "```latex\n\n\\begin{thebibliography}{9}\n\\bibitem{a} A.\n\\bibitem{b} B.\n\\end{thebibliography}\n\\end{document}\n"
)
REQ = PatchEditRequest(inputs=PMInput(objective="Make the paper publishable", mode="architect"), text=DOC,
                       instruction="Repair the broken heading and remove the stray ```latex line, leaving every other word unchanged.")


def test_the_prompt_asks_for_exact_edits_never_a_rewrite():
    system, prompt = build_prompt(REQ)
    assert "never by rewriting it" in system and "rewrite_needed" in system
    assert "\\end{document}" in prompt


def test_edits_that_occur_exactly_once_are_kept():
    out = parse({"edits": [
        {"find": "\\paragraph{Summary of findings\nand confidence.}", "replace": "\\paragraph{Summary of findings and confidence.}"},
        {"find": "```latex\n", "replace": ""},
    ], "note": "Rejoined the heading; removed the stray line."}, REQ)
    assert len(out.edits) == 2 and not out.rewrite_needed


def test_an_edit_that_cannot_be_placed_exactly_means_a_rewrite():
    assert parse({"edits": [{"find": "\\bibitem", "replace": ""}]}, REQ).rewrite_needed  # occurs twice
    assert parse({"edits": [{"find": "not in the text", "replace": "x"}]}, REQ).rewrite_needed
    assert parse({"rewrite_needed": True, "edits": []}, REQ).rewrite_needed
    assert parse("nonsense", REQ).rewrite_needed


def test_the_endpoint_reports_a_rewrite_when_the_call_fails():
    stub = AsyncMock()
    stub.generate_json = AsyncMock(side_effect=RuntimeError("down"))
    app.dependency_overrides[get_client] = lambda: stub
    try:
        res = TestClient(app).post("/api/patch-edit", json=REQ.model_dump())
    finally:
        app.dependency_overrides.clear()
    assert res.status_code == 200
    assert res.json()["rewrite_needed"] is True
