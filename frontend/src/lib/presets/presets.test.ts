/**
 * L-482, the client's 6 Dec email on presets: "use only attached sources" as a constraint, a table as an output
 * format, applied to another project only after its preview, and an older version's record unchanged by a later
 * edit to the preset.
 */
import { describe, expect, it } from 'vitest';

import { buildInputsUsed } from '@/lib/folders/inputs-used';
import { applyPreview, presetFields, presetsInUse, withConstraint, type Preset } from './presets';

const preset = (over: Partial<Preset>): Preset => ({ id: 'p', type: 'constraint', label: '', name: null, payload: {}, archived_at: null, ...over });

const SOURCES = preset({ id: 'c1', type: 'constraint', label: 'Use only the attached sources; say when something is not in them.', name: 'Attached sources only' });
const TABLE = preset({ id: 'f1', type: 'format', label: 'A table with one row per item: item, finding, evidence, source.' });
const REFEREE = preset({
  id: 'k1', type: 'combo', label: 'Referee pack',
  payload: { constraints: 'Check every step of every proof.', output_format: 'Numbered referee report.', role: { mode: 'custom', name: 'Mathematical Referee', preamble: 'Reads like a journal referee.', tone: 'exacting', custom_id: 'r1' } },
});

const project = { constraints: 'Keep it under two pages.', output_format: 'A memo.', mode: 'analyst' as const, custom_name: '', stage_modes: 'stage' as const };

describe('what a preset sets', () => {
  it('a constraint adds a rule beside the ones there; a format replaces the format', () => {
    expect(presetFields(SOURCES)).toEqual({ constraints: SOURCES.label });
    expect(presetFields(TABLE)).toEqual({ output_format: TABLE.label });
    expect(withConstraint('Keep it under two pages.', SOURCES.label)).toBe(`Keep it under two pages.\n${SOURCES.label}`);
    // Already said: nothing is added twice.
    expect(withConstraint(`Keep it short.\n${SOURCES.label}`, SOURCES.label)).toBe(`Keep it short.\n${SOURCES.label}`);
    expect(withConstraint('', SOURCES.label)).toBe(SOURCES.label);
  });

  it('a combination sets each of its fields, and its role only when asked', () => {
    expect(presetFields(REFEREE)).toMatchObject({ constraints: 'Check every step of every proof.', output_format: 'Numbered referee report.', role: { name: 'Mathematical Referee' } });
  });
});

describe('the preview is the patch', () => {
  it('only the table, applied to another project: the format changes, nothing else', () => {
    const { rows, patch } = applyPreview(project, presetFields(TABLE), { withRole: false, roleNow: 'PromptMaster chooses' });
    expect(rows).toEqual([{ field: 'output_format', now: 'A memo.', after: TABLE.label, changed: true }]);
    expect(patch).toEqual({ output_format: TABLE.label });
  });

  it('the same format again changes nothing, and the preview says so', () => {
    const { rows, patch } = applyPreview({ ...project, output_format: TABLE.label }, presetFields(TABLE), { withRole: false, roleNow: '' });
    expect(rows[0].changed).toBe(false);
    expect(patch).toEqual({});
  });

  it('a combination\'s role is the user\'s choice for every step, and only with the box ticked', () => {
    const without = applyPreview(project, presetFields(REFEREE), { withRole: false, roleNow: 'PromptMaster chooses' });
    expect(without.rows.map((r) => r.field)).toEqual(['constraints', 'output_format']);
    expect(without.patch).not.toHaveProperty('mode');
    const withRole = applyPreview(project, presetFields(REFEREE), { withRole: true, roleNow: 'PromptMaster chooses' });
    expect(withRole.rows.at(-1)).toEqual({ field: 'role', now: 'PromptMaster chooses', after: 'Mathematical Referee', changed: true });
    expect(withRole.patch).toMatchObject({ mode: 'custom', stage_modes: 'project', custom_name: 'Mathematical Referee', custom_preamble: 'Reads like a journal referee.', custom_tone: 'exacting' });
  });
});

describe('a version keeps the brief and the presets as they were when it was written', () => {
  const build = (p: typeof project & { objective: string; audience: string }, presets: Preset[]) =>
    buildInputsUsed({
      template: null, stage: { id: 's', label: 'Draft' }, model: 'm', facts: [], inherited: null, inFolder: false, context: '',
      brief: p, presets: presetsInUse(p, presets),
    });

  it('names the presets the brief holds, and an edit to the preset later changes nothing recorded', () => {
    const p = { ...project, objective: 'Assess the vendors.', audience: 'The board.', constraints: `Keep it short.\n${SOURCES.label}`, output_format: TABLE.label };
    const used = build(p, [SOURCES, TABLE]);
    expect(used.settings).toEqual({
      objective: 'Assess the vendors.', audience: 'The board.', constraints: `Keep it short.\n${SOURCES.label}`, output_format: TABLE.label,
      presets: ['Attached sources only', TABLE.label],
    });
    // The preset is edited afterwards: the record was copied when the version was saved.
    const edited = { ...SOURCES, label: 'Use only the attached sources.', name: 'Sources (edited)' };
    expect(presetsInUse(p, [edited, TABLE])).toEqual([TABLE.label]);
    expect(used.settings?.presets).toEqual(['Attached sources only', TABLE.label]);
  });

  it('an archived preset is not named', () => {
    const p = { ...project, objective: '', audience: '', output_format: TABLE.label };
    expect(presetsInUse(p, [{ ...TABLE, archived_at: '2026-12-08T00:00:00Z' }])).toEqual([]);
  });
});


describe('audience presets (L-499)', () => {
  it('adds one audience per line, never twice, and replaces a bare "General"', async () => {
    const { withAudience, audiencesOf, presetsInUse } = await import('./presets');
    expect(withAudience('Finance team', 'Site supervisors')).toBe('Finance team\nSite supervisors');
    expect(withAudience('Finance team\nsite supervisors', 'Site supervisors')).toBe('Finance team\nsite supervisors');
    expect(withAudience('General', 'Site supervisors')).toBe('Site supervisors');
    expect(withAudience('', 'Site supervisors')).toBe('Site supervisors');
    expect(audiencesOf('- Finance team\n\n2. Site supervisors')).toEqual(['Finance team', 'Site supervisors']);
    const board = { id: 'a', type: 'audience' as const, label: 'Site supervisors', name: 'Supervisors', payload: {}, archived_at: null };
    expect(presetsInUse({ audience: 'Finance team\nSite supervisors' }, [board])).toEqual(['Supervisors']);
    expect(presetsInUse({ audience: 'Finance team' }, [board])).toEqual([]);
  });
});
