"""The send rule, held to the same cases as the browser's (`send-authority.test.ts`; L-521)."""

import json
from pathlib import Path
import pytest

from promptmaster.send_authority import sending_blocked, sending_said

CASES = json.loads((Path(__file__).parent / "fixtures" / "send_authority_cases.json").read_text())


@pytest.mark.parametrize("sentence,verdict", CASES["sentences"])
def test_each_sentence(sentence, verdict):
    assert sending_said(sentence) == verdict


@pytest.mark.parametrize("case", CASES["projects"], ids=[c["name"] for c in CASES["projects"]])
def test_each_project(case):
    block = sending_blocked(case["brief"], case["facts"], case["content"])
    assert (block.quote if block else None) == case["quote"]

