import { describe, expect, it } from 'vitest';

import { FRAMING_KINDS, nextStageAction, type NextActionInput } from './next-action';

const base: NextActionInput = {
  finished: false,
  busy: false,
  dirty: false,
  draftable: true,
  hasContent: true,
  evaluable: true,
  evaluated: true,
  evaluationClean: true,
  applyableFixes: 0,
  canAdvance: true,
  isLast: false,
  nextLabel: 'Audience',
};

const kind = (overrides: Partial<NextActionInput>) => nextStageAction({ ...base, ...overrides }).kind;

describe('nextStageAction — one primary action per stage (PM-06)', () => {
  it('lets a panel-driven stage name its own step instead of "Continue anyway"', () => {
    // Drafting showed "Continue to Continuity anyway" beside a "Start drafting"
    // button; the outline showed "Continue to Approval" beside "Save and approve".
    const drafting = { draftable: false, hasContent: false, canAdvance: false };
    const step = { label: 'Start drafting', reason: 'Writes each section.' };
    expect(nextStageAction({ ...base, ...drafting, panelStep: step })).toMatchObject({
      kind: 'panel',
      label: 'Start drafting',
    });
    expect(kind({ ...drafting, panelStep: { ...step, busy: true } })).toBe('none');
    // Once the panel has nothing left to do, moving on is the step again.
    expect(kind({ ...drafting, canAdvance: true, panelStep: null })).toBe('continue');
    // Unsaved edits still come first.
    expect(kind({ ...drafting, dirty: true, panelStep: step })).toBe('save');
  });

  it('walks draft -> check -> fix -> continue, as a careful user would', () => {
    expect(kind({ hasContent: false, evaluated: false })).toBe('draft');
    expect(kind({ evaluated: false })).toBe('evaluate');
    expect(kind({ evaluationClean: false, applyableFixes: 2 })).toBe('apply_fixes');
    expect(kind({})).toBe('continue');
  });

  it('puts unsaved edits first: nothing else counts until they are saved', () => {
    expect(kind({ dirty: true, hasContent: false })).toBe('save');
    expect(kind({ dirty: true, evaluated: false })).toBe('save');
  });

  it('never suggests drafting a checkpoint stage (Outline approval)', () => {
    expect(kind({ draftable: false, hasContent: false, evaluable: false, evaluated: false })).toBe('continue');
  });

  it('suggests nothing while busy or once the project is finished', () => {
    expect(kind({ busy: true })).toBe('none');
    expect(kind({ finished: true })).toBe('none');
  });

  it('finishes the project on the last stage', () => {
    expect(nextStageAction({ ...base, isLast: true })).toMatchObject({ kind: 'finish', label: 'Finish project' });
  });

  // Sean, 22 Oct: tick accept, then scroll down and find "Finish" under More.
  it('once the work is accepted on the last stage, Finish comes before checking or fixing it', () => {
    const unchecked = { ...base, isLast: true, evaluable: true, evaluated: false };
    expect(kind(unchecked)).toBe('evaluate');
    expect(nextStageAction({ ...unchecked, accepted: true })).toMatchObject({ kind: 'finish', label: 'Finish project', reason: expect.stringMatching(/You accepted it/) });
    expect(kind({ ...base, isLast: true, applyableFixes: 2, evaluationClean: false, accepted: true })).toBe('finish');
    // Before the last stage, an accepted stage whose every requirement is met is marked complete and left
    // (L-481, the client's Regge project, 6 Dec: Objective was approved and the button was still a check;
    // since L-460 an approval rests on a check of its version anyway). Not on an empty stage.
    expect(nextStageAction({ ...unchecked, isLast: false, accepted: true })).toMatchObject({ kind: 'continue', label: 'Mark complete and continue to Audience' });
    expect(kind({ ...unchecked, accepted: true, draftable: true, hasContent: false })).toBe('draft');
  });

  // L-440, a client's Sable Pier (6 Dec): Final handoff v2 declined, and the bar said "You accepted it".
  it('says a declined approval was declined, never accepted, and finishing is an override', () => {
    const declined = { ...base, isLast: true, accepted: false, declined: { version: 2, note: 'Add a separate Condition check stage.' } };
    const action = nextStageAction(declined);
    expect(action).toMatchObject({ kind: 'finish', label: 'Override and finish' });
    expect(action.reason).toBe('You declined v2: Add a separate Condition check stage. Revise it, or finish with a reason.');
    expect(action.reason).not.toMatch(/accepted/);
    expect(nextStageAction({ ...declined, declined: { version: 2, note: '' } }).reason).toBe('You declined v2. Revise it, or finish with a reason.');
  });

  it('names the next stage, and calls it an override when required items are open', () => {
    expect(nextStageAction(base).label).toBe('Continue to Audience');
    expect(nextStageAction({ ...base, canAdvance: false }).label).toBe('Override and continue to Audience');
  });

  it('says plainly when nothing needs another pass (PM-25)', () => {
    expect(nextStageAction(base).reason).toMatch(/nothing here needs another pass/i);
    expect(nextStageAction({ ...base, evaluated: false, evaluable: false }).reason).not.toMatch(/another pass/);
  });

  it('does not push fixes on a clean evaluation', () => {
    expect(kind({ applyableFixes: 1, evaluationClean: true })).toBe('continue');
  });
});

describe('a draft that was cut off (PM-11)', () => {
  it('suggests finishing it before judging it', () => {
    expect(nextStageAction({ ...base, evaluated: false, truncated: true }).kind).toBe('continue_writing');
    expect(nextStageAction({ ...base, truncated: true }).label).toBe('Continue writing');
  });

  it('still lets unsaved edits go first', () => {
    expect(nextStageAction({ ...base, truncated: true, dirty: true }).kind).toBe('save');
  });
});

describe('PM-25: no further AI pass needed', () => {
  it('says so, with the reason, instead of inviting another pass', () => {
    const action = nextStageAction({ ...base, evaluated: true, evaluationClean: true, noFurtherPassReason: 'It meets the bar.' });
    expect(action.kind).toBe('continue');
    expect(action.reason).toBe('No further AI pass needed — It meets the bar.');
  });

  it('keeps the old wording when the evaluator was not asked', () => {
    const action = nextStageAction({ ...base, evaluated: true, evaluationClean: true });
    expect(action.reason).toBe('Looks good — nothing here needs another pass.');
  });
});

describe('PM-23: why the next step is the next step', () => {
  it('explains a check from the facts that chose it', () => {
    const a = nextStageAction({ ...base, evaluated: false, unmetRequired: ['Says who it is for'] });
    expect(a.kind).toBe('evaluate');
    expect(a.because).toEqual([
      'The current version has not been checked.',
      'A check scores it against your objective and this stage’s requirements, and suggests specific fixes.',
      'Still open: Says who it is for.',
    ]);
  });

  it('explains fixes and moving on', () => {
    expect(nextStageAction({ ...base, evaluationClean: false, applyableFixes: 2 }).because?.[0]).toBe('2 suggested fixes are waiting from the last check.');
    const move = nextStageAction({ ...base, canAdvance: false, unmetRequired: ['A', 'B'] });
    expect(move.because).toContain('Still open: A; B.');
    expect(move.because).toContain('You can override and move on: it needs your reason, and the stage stays open.');
  });

  it('gives no reasons when there is nothing to do', () => {
    expect(nextStageAction({ ...base, finished: true }).because).toBeUndefined();
  });

  it('on a stage that only frames the work, moving on leads once its required items are met (10 Oct)', () => {
    // Single output's Input and Review: "Check this stage" was the main button
    // with every required item met, and moving on was under a menu.
    const framing = { framing: true, evaluated: false };
    expect(nextStageAction({ ...base, ...framing })).toMatchObject({ kind: 'continue', label: 'Continue to Audience' });
    expect(nextStageAction({ ...base, ...framing }).because).toContain('This stage has not been checked; you can still check it from More.');
    // A required item still open: the check is still the useful next step.
    expect(kind({ ...framing, canAdvance: false })).toBe('evaluate');
    // Drafting, saving and finishing a cut-off draft still come first.
    expect(kind({ ...framing, hasContent: false })).toBe('draft');
    expect(kind({ ...framing, dirty: true })).toBe('save');
    expect(kind({ ...framing, truncated: true })).toBe('continue_writing');
    // A check the user did run is still acted on.
    expect(kind({ framing: true, evaluated: true, evaluationClean: false, applyableFixes: 2 })).toBe('apply_fixes');
    // The deliverable is not a framing stage: there the check still leads.
    expect(kind({ evaluated: false })).toBe('evaluate');
    expect([...FRAMING_KINDS].sort()).toEqual(['objective_statement', 'prompt', 'research_question']);
  });
});
