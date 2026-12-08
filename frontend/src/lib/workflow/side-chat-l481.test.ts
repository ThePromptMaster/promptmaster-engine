/**
 * L-481, the client's 6 Dec emails on the side chat (the Regge project, 32d213b9): the chat could not read an
 * uploaded .md file; Objective, approved, still read "In progress" with "Check this stage" as its button; a
 * result worked out in the chat could not be turned into a Claim ledger entry; and the chat could not be asked
 * to think as a Critic, or as the user's own role, without changing the project. The stage names are Regge's.
 */
import { describe, expect, it } from 'vitest';

import { passagesFor, withFilePassages } from '@/lib/data/file-passages';
import { afterReply, roleFields, roleRecord, type ChatRolePick } from './chat-role';
import { nextStageAction, type NextActionInput } from './next-action';
import { namedStageTables, namesStage, targetStage } from './other-stage-rows';
import { serializeItems } from './stage-artifact';
import type { StageDefinition } from './types';

const REGGE = [
  ['objective_and_success_definiti', 'Objective and success definition', 'prose'],
  ['claim_inventory_and_evidence_l', 'Claim inventory and evidence ledger', 'list'],
  ['dependency_graph_and_conventio', 'Dependency graph and convention audit', 'prose'],
  ['bridge_routes_ranked', 'Bridge routes ranked', 'prose'],
  ['status_and_overclaim_check', 'Status and overclaim check', 'review'],
].map(([id, label, renderer]) => ({ id, label, renderer, expected_artifacts: [], exit_criteria: [], transitions: {}, group: 'planning', required: true }) as unknown as StageDefinition);

describe('7a: a document in the data panel is read for the question', () => {
  const PROOF = Array.from({ length: 400 }, (_, i) =>
    i === 211 ? 'The hinge Schur complement P has alpha_comp > 0 on the closed sphere.' : `Line ${i + 1} of the working notes on Regge calculus.`
  ).join('\n');

  it('a short file goes whole; a long one by the passages that share the question\'s words, with their lines', () => {
    expect(passagesFor('anything', 'One line.\nTwo lines.')).toEqual([{ lines: 'lines 1–2', text: 'One line.\nTwo lines.' }]);
    const found = passagesFor('What does the proof say about the Schur complement alpha_comp?', PROOF);
    expect(found[0].lines).toBe('lines 209–216');
    expect(found[0].text).toContain('alpha_comp > 0');
  });

  it('the chat context carries each passage under its file, and a file that cannot be read stays as it was', async () => {
    const context: { files: { name: string; note: string; passages?: string[] }[] } = { files: [{ name: 'proof.md', note: 'markdown, 400 lines' }, { name: 'data.csv', note: '3 columns' }] };
    const files = [{ id: 'f1', name: 'proof.md', path: 'u/p/proof.md' }, { id: 'f2', name: 'data.csv', path: 'u/p/data.csv' }];
    const out = await withFilePassages(context, files, 'Schur complement alpha_comp', async (f) => (f.id === 'f1' ? PROOF : null));
    expect(out.files[0].passages?.[0]).toMatch(/^\[proof\.md, lines 209–216\]\n/);
    expect(out.files[1]).toEqual({ name: 'data.csv', note: '3 columns' });
  });
});

describe('7b: a stage whose every requirement is met says so', () => {
  const approved: NextActionInput = {
    finished: false, busy: false, dirty: false, draftable: true, hasContent: true, evaluable: true,
    evaluated: false, evaluationClean: false, applyableFixes: 0, canAdvance: true, isLast: false,
    nextLabel: 'Claim inventory and evidence ledger', accepted: true,
  };

  it('approved and met: "Mark complete and continue to …", not "Check this stage"', () => {
    const a = nextStageAction(approved);
    expect(a.kind).toBe('continue');
    expect(a.label).toBe('Mark complete and continue to Claim inventory and evidence ledger');
    expect(a.reason).toBe('Everything this stage asks is done — mark it complete.');
  });

  it('not approved yet: the check is still offered first', () => {
    expect(nextStageAction({ ...approved, accepted: false }).kind).toBe('evaluate');
  });
});

describe('7c: entries for another stage the user names', () => {
  const ASK = 'Turn the closed spherical 1-to-5 Hessian result into a claim ledger entry.';

  it('a stage is named by its name or two of its words, never by one shared word', () => {
    expect(namesStage(ASK, 'Claim inventory and evidence ledger')).toBe(true);
    expect(namesStage('Is the claim sound?', 'Claim inventory and evidence ledger')).toBe(false);
    expect(namesStage(ASK, 'Bridge routes ranked')).toBe(false);
  });

  it('only a list or review stage the question names is sent, with its rows and no status', () => {
    const ledger = serializeItems([{ id: 'c1', item: 'Regge action is convex near flat', status: 'accepted', status_source: 'user' }]);
    const tables = namedStageTables(REGGE, 'objective_and_success_definiti', ASK, (id) => (id === 'claim_inventory_and_evidence_l' ? ledger : null));
    expect(tables.map((t) => t.stage)).toEqual(['Claim inventory and evidence ledger']);
    expect(tables[0].table.rows).toEqual([{ id: 'c1', item: 'Regge action is convex near flat' }]);
    expect(tables[0].table.statuses).toEqual([]);
    // The stage on screen is never "another stage", and a prose stage holds no rows.
    expect(namedStageTables(REGGE, 'claim_inventory_and_evidence_l', ASK, () => null)).toEqual([]);
    expect(namedStageTables(REGGE, 'objective_and_success_definiti', 'Add a bridge routes entry', () => null)).toEqual([]);
  });

  it('the action finds its stage by the name the backend returned', () => {
    expect(targetStage(REGGE, { label: 'Add 1 entry', kind: 'add_rows_to', stage: 'Claim inventory and evidence ledger', rows: [] })?.id).toBe('claim_inventory_and_evidence_l');
    expect(targetStage(REGGE, { label: 'x', kind: 'add_rows', rows: [] })).toBeNull();
  });
});

describe('8: a role for the side chat changes only what the chat sends', () => {
  const project = { mode: 'architect' as const, custom_name: '', custom_preamble: '', custom_tone: '' };
  const critic: ChatRolePick = { mode: 'critic', name: 'Critic', scope: 'next' };
  const referee: ChatRolePick = { mode: 'custom', name: 'Mathematical Referee', preamble: 'Check every step of a proof as a referee would.', tone: 'Exact, unsentimental', customId: 'cm1', scope: 'conversation' };

  it('no pick: the stage\'s mode; a built-in pick: its mode; the user\'s own: its persona', () => {
    expect(roleFields(null, 'analyst', project)).toEqual({ mode: 'analyst' });
    expect(roleFields(critic, 'analyst', project)).toEqual({ mode: 'critic' });
    expect(roleFields(referee, 'analyst', project)).toEqual({
      mode: 'custom', custom_name: 'Mathematical Referee', custom_preamble: 'Check every step of a proof as a referee would.', custom_tone: 'Exact, unsentimental',
    });
    // The project is not touched.
    expect(project).toEqual({ mode: 'architect', custom_name: '', custom_preamble: '', custom_tone: '' });
  });

  it('a pick for the next question is put down after the reply; one for the conversation stays', () => {
    expect(afterReply(critic)).toBeNull();
    expect(afterReply(referee)).toBe(referee);
  });

  it('what a version made from the chat records', () => {
    expect(roleRecord(null, 'analyst', 'stage', 'Analyst')).toEqual({ name: 'Analyst', mode: 'analyst', chosen_by: 'stage' });
    expect(roleRecord(referee, 'analyst', 'stage', 'Analyst')).toEqual({
      name: 'Mathematical Referee', mode: 'custom', chosen_by: 'you', how: 'Check every step of a proof as a referee would.', tone: 'Exact, unsentimental',
    });
  });
});
