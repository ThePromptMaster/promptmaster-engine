/**
 * L-517, the client's Birch Hall and Pine Dock (10 Dec): Share's "Download (Word)" wrote a version's saved text, so a
 * review stage went out as `{"kind":"stage_items"…}` with no approval line, and the share message, written from the
 * same text, said one thing while the version said another. `versionDocument` is one version as a reader gets it.
 */
import { describe, expect, it } from 'vitest';

import { chosenStageDocument, versionDocument, type ExportBundle } from './project-export';
import { SINGLE_OUTPUT_V1, initialState } from '@/lib/workflow';
import type { ArtifactVersion, Project } from '@/types/project';

const version = (id: string, n: number, content: string) =>
  ({ id, version_number: n, content, source_operation: 'stage_draft', created_at: `2026-12-0${n}T10:00:00Z`, model: 'm', mode: 'architect', change_summary: null }) as unknown as ArtifactVersion;

const rows = (status: string) =>
  JSON.stringify({ kind: 'stage_items', items: [{ id: 'i1', item: 'The cover note names the wrong hall.', where: 'Cover note', status, reason: 'Fixed in the note.', status_source: 'user' }] });

function bundle(approvedOn: string | null): ExportBundle {
  const project = {
    id: 'p1', user_id: 'u', title: 'Hall booking', objective: 'Book the hall', audience: '', constraints: '', output_format: '', mode: 'architect',
    routine_decisions: 'ask', facts: [], sources: [],
    manual_checks: approvedOn ? { 'summary.accepted': true } : {},
    manual_check_versions: approvedOn ? { 'summary.accepted': approvedOn } : {},
  } as unknown as Project;
  return {
    project,
    template: SINGLE_OUTPUT_V1,
    state: initialState(SINGLE_OUTPUT_V1),
    events: [],
    evaluations: {},
    origin: 'https://example.test',
    stages: {
      output: { artifact: null, versions: [version('o1', 1, 'The hall is booked for the 14th.')] },
      summary: { artifact: null, versions: [version('s1', 1, rows('open')), version('s2', 2, rows('accepted'))] },
    },
  };
}

describe('one version as a document (L-517)', () => {
  it('a review version is a table with its approval line, never its JSON', () => {
    const doc = versionDocument(bundle('s2'), 'summary', 's2')!;
    expect(doc).not.toContain('"kind"');
    expect(doc).not.toContain('stage_items');
    expect(doc).toContain('The cover note names the wrong hall.');
    expect(doc).toMatch(/\|.*\|/);
    expect(doc).toMatch(/approved/i);
    expect(doc).toContain('# Summary v2'.replace('Summary', SINGLE_OUTPUT_V1.stages.find((s) => s.id === 'summary')!.label));
  });

  it('carries a full link to the exact version', () => {
    const doc = versionDocument(bundle('s2'), 'summary', 's2')!;
    expect(doc).toContain('https://example.test/projects/p1?stage=summary&v=2');
  });

  it('an earlier version reads as itself, not as the current one', () => {
    const doc = versionDocument(bundle('s2'), 'summary', 's1')!;
    expect(doc).toContain('v1');
    expect(doc).not.toMatch(/approved v1/i);
    expect(doc).toContain('https://example.test/projects/p1?stage=summary&v=1');
  });

  it('a version not yet approved says so', () => {
    const doc = versionDocument(bundle(null), 'summary', 's2')!;
    expect(doc).toMatch(/awaiting|pending|not approved/i);
  });

  it('nothing for a version the stage does not hold', () => {
    expect(versionDocument(bundle('s2'), 'summary', 'o1')).toBeNull();
    expect(versionDocument(bundle('s2'), 'nope', 's2')).toBeNull();
  });

  it('the deliverable itself, which chosenStageDocument leaves to the whole document, is a document too', () => {
    expect(chosenStageDocument(bundle('s2'), 'output')).toBeNull();
    expect(versionDocument(bundle('s2'), 'output', 'o1')).toContain('The hall is booked for the 14th.');
  });
});
