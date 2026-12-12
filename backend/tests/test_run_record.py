"""What Go ran is on record for every writer and check (11 Dec, L-508–L-510).

Shaped on the client's research runs: a threshold script run before Validation had a draft, a check that called the
attached CSV invented, a data request set aside, and the side chat searching email for a run's output.
"""
from promptmaster.account_search import brief_forbids_external, project_holds
from promptmaster.project_context import context_block, page_controls_block, runs_block
from promptmaster.schemas import DataFileBrief, PMInput, RunBrief, StageDescriptor, StageDigest
from promptmaster.stage import _parse_items
from promptmaster.stage_evaluation import build_stage_evaluation_prompt


def _inputs(**kw) -> PMInput:
    return PMInput(objective="Find the queue threshold.", mode="architect", **kw)


RUN = RunBrief(ref="X1", stage="Experiment", when="10 Dec 2026 12:26 UTC", exit_code=0,
               first_line="Threshold sweep over the queue log", output="threshold=0.42\nqueue_len_p95=17")


def test_runs_reach_every_prompt_with_the_rule():
    block = context_block(_inputs(runs=[RUN]))
    assert "CODE PROMPTMASTER RAN FOR THIS PROJECT" in block
    assert "[X1] Experiment, 10 Dec 2026 12:26 UTC, ran cleanly: Threshold sweep over the queue log" in block
    assert "threshold=0.42" in block
    assert "never write, report or flag that no code was run" in block


def test_a_failed_and_a_timed_out_run_say_so():
    text = runs_block(_inputs(runs=[RunBrief(ref="X2", exit_code=1), RunBrief(ref="X3", exit_code=None)]))
    assert "[X2] failed, exit code 1" in text
    assert "[X3] hit the time limit" in text


def test_no_runs_no_block():
    assert runs_block(_inputs()) == ""


def test_page_controls_are_named_as_real_buttons():
    block = page_controls_block(_inputs(page_controls=["Attach a data file (in the Data panel: gives the code a file to read)"]))
    assert "BUTTONS ON THE USER'S PAGE" in block
    assert "- Attach a data file (in the Data panel: gives the code a file to read)" in block
    assert "never flag it" in block


def test_stage_check_is_told_the_data_files():
    digest = StageDigest(data_files=[DataFileBrief(name="queue.csv", columns=["t", "len"], sample=[["0", "3"]], rows=400)])
    _system, user = build_stage_evaluation_prompt(_inputs(), StageDescriptor(id="analysis", label="Analysis"), "Uses queue.csv.", digest)
    assert "THE PROJECT'S DATA FILES" in user
    assert "/data/queue.csv — 400 rows; columns: t, len" in user


def test_version_like_row_ids_are_renamed_on_a_first_draft_only():
    raw = {"items": [{"id": "v10", "text": "a"}, {"id": "r2", "text": "b"}]}
    assert [i.id for i in _parse_items(raw, None, first_draft=True)] == ["R10", "r2"]
    assert [i.id for i in _parse_items(raw, None, first_draft=False)] == ["v10", "r2"]


def test_the_chat_is_shown_the_runs_and_steps_as_project_holdings():
    holds = project_holds(["Pause at Experiment."], "Draft.", runs=["[X1] Experiment: sweep\nthreshold=0.42"], steps=["Experiment: run_computation — ran"])
    assert "CODE GO RAN, AND WHAT IT PRINTED:\n[X1] Experiment: sweep\nthreshold=0.42" in holds
    assert "GO'S LATEST STEPS:\nExperiment: run_computation — ran" in holds


def test_no_external_actions_turns_account_search_off():
    assert brief_forbids_external(_inputs(constraints="No external actions. Use only the attached log."))
    assert brief_forbids_external(_inputs(constraints="Do not contact external parties."))
    assert not brief_forbids_external(_inputs(constraints="Keep it under 500 words."))


def test_the_chat_is_told_the_brief_rules_account_search_out():
    from promptmaster.account_search import CHAT_ACCOUNTS_RULED_OUT, chat_accounts_line
    from promptmaster.schemas import AccountUse

    ruled_out = _inputs(constraints="Use only the attached queue log. No external actions.")
    assert chat_accounts_line("on", AccountUse(), ruled_out) == CHAT_ACCOUNTS_RULED_OUT
    assert "never suggest asking again" in CHAT_ACCOUNTS_RULED_OUT
    assert chat_accounts_line("on", AccountUse(), _inputs()) != CHAT_ACCOUNTS_RULED_OUT
