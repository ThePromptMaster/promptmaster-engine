/**
 * L-477, the client's Amber Compass (6 Dec): with Drafting v1 chosen in the Timeline, the reader said "v1" and
 * showed the edits made much later. So did Copy, Markdown, Word and the print view. A long-form stage's text
 * lives in its chapters, which are always current; the chosen version is the saved copy. The texts below are
 * the client's own, read from production: Drafting v1 ends "…as she stepped aboard.", the live book (Editing v3)
 * ends "…and the door closed behind her."
 */
import { describe, expect, it } from 'vitest';

import manuscripts from '@/lib/workflow/__fixtures__/amber-compass-manuscripts.json';
import { markdownToBlocks } from './docx-export';
import { chosenStageDocument, toManuscriptMarkdown, toMarkdown, type ExportBundle } from './project-export';
import { BOOK_V1, SINGLE_OUTPUT_V1, initialState } from '@/lib/workflow';
import { deliverableStage } from '@/lib/workflow/engine';
import { deliverableDocument } from '@/lib/workflow/deliverable';
import type { Artifact, ArtifactVersion, Project } from '@/types/project';

const V1_ENDING = 'The station clock read 6:42 as she stepped aboard.';
const LIVE_ENDING = 'She stepped up, and the door closed behind her.';

const version = (id: string, n: number, content: string, source_operation = 'long_form_complete') =>
  ({ id, version_number: n, content, source_operation, created_at: '2026-12-06T16:00:00Z', model: 'm', mode: 'architect', change_summary: null }) as unknown as ArtifactVersion;

/** "## 1. Title\n\nbody\n\n## 2. …" back into the chapters the artifact holds. */
function outlineOf(text: string) {
  return text
    .split(/^## \d+\. /m)
    .filter((s) => s.trim())
    .map((chunk, i) => {
      const [title, ...rest] = chunk.split('\n');
      return { id: `s${i + 1}`, title: title.trim(), status: 'complete', content: rest.join('\n').trim(), revision: 1 };
    });
}

const project = { id: 'p1', user_id: 'u', title: 'The Amber Compass', objective: '', audience: '', constraints: '', output_format: '', mode: 'architect', routine_decisions: 'ask', manual_checks: {}, manual_check_versions: {}, facts: [], sources: [] } as unknown as Project;

const FINAL_REVIEW = JSON.stringify({ kind: 'stage_items', items: [{ id: 'i4', item: 'Scene Two still says the lights were off.', where: 'Scene Two', status: 'deferred', reason: 'Left for the next draft.', status_source: 'user' }] });

/** The book as the page holds it: the live chapters are Editing v3's, Drafting holds v1 and v15. */
function amber(): ExportBundle {
  const drafting = manuscripts.drafting_v15;
  return {
    project,
    template: BOOK_V1,
    state: initialState(BOOK_V1),
    events: [],
    evaluations: {},
    stages: {
      drafting: {
        artifact: { id: 'a-d', stage_id: 'drafting', kind: 'output', long_form: { state: 'complete', outline: outlineOf(manuscripts.editing_v3) } } as unknown as Artifact,
        versions: [version('d1', 1, manuscripts.drafting_v1), version('d15', 15, drafting, 'manuscript_snapshot')],
      },
      editing: { artifact: null, versions: [version('e3', 3, manuscripts.editing_v3)] },
      final_review: { artifact: null, versions: [version('fr1', 1, FINAL_REVIEW, 'stage_draft')] },
    },
  };
}

/** What the page hands the reader and the exports once a version is chosen (workflow-workspace `readerBundle`). */
function chosen(b: ExportBundle, stageId: string, n: number): ExportBundle {
  const own = b.stages[stageId];
  return { ...b, stages: { ...b.stages, [stageId]: { ...own, versions: own.versions.filter((v) => v.version_number <= n), latest_version: own.versions.at(-1)?.version_number } } };
}

describe('a chosen earlier version of a book is what every output shows (L-477)', () => {
  it('the current book is the live chapters, as before', () => {
    const doc = deliverableDocument(BOOK_V1, amber().stages as never);
    expect(doc?.text).toContain(LIVE_ENDING);
  });

  it('Drafting v1 chosen: the document is the saved v1, not the live chapters', () => {
    const b = chosen(amber(), 'drafting', 1);
    const doc = deliverableDocument(BOOK_V1, b.stages as never);
    expect(doc?.version?.id).toBe('d1');
    expect(doc?.text).toContain(V1_ENDING);
    expect(doc?.text).not.toContain(LIVE_ENDING);
  });

  it('the reader, Copy and print (chosenStageDocument, else toManuscriptMarkdown) hold v1', () => {
    const b = chosen(amber(), 'drafting', 1);
    const shown = chosenStageDocument(b, 'drafting') || toManuscriptMarkdown(b);
    expect(shown).toContain(V1_ENDING);
    expect(shown).not.toContain(LIVE_ENDING);
  });

  it('Word is built from the same text', () => {
    const blocks = JSON.stringify(markdownToBlocks(toManuscriptMarkdown(chosen(amber(), 'drafting', 1))));
    expect(blocks).toContain('as she stepped aboard');
    expect(blocks).not.toContain('the door closed behind her');
  });

  it('the Markdown record prints v1 under Drafting and says which version it is', () => {
    const md = toMarkdown(chosen(amber(), 'drafting', 1));
    expect(md).toContain(V1_ENDING);
    expect(md).not.toContain(LIVE_ENDING);
    expect(md).toContain('The chapters as saved in Drafting v1 (long_form_complete), the version chosen; v15 is current.');
  });

  it('a later long-form stage chosen at its version is read the same way', () => {
    const b = chosen({ ...amber(), stages: { ...amber().stages, editing: { artifact: null, versions: [version('e1', 1, manuscripts.drafting_v1), version('e3', 3, manuscripts.editing_v3)] } } }, 'editing', 1);
    expect(toManuscriptMarkdown(b)).toContain(V1_ENDING);
  });

  it('the book alone never carries the open issues; the Markdown record does, and not under an earlier version', () => {
    expect(toManuscriptMarkdown(amber())).not.toContain('Open issues carried forward');
    expect(toMarkdown(amber())).toContain('## Open issues carried forward');
    expect(toMarkdown(chosen(amber(), 'drafting', 1))).not.toContain('Open issues carried forward');
  });
});

describe('a short document chosen at v1 is unchanged (the client\'s Willow Room control)', () => {
  it('prints the v1 notice', () => {
    const t = SINGLE_OUTPUT_V1;
    const first = deliverableStage(t)!;
    const b: ExportBundle = {
      project, template: t, state: initialState(t), events: [], evaluations: {},
      stages: { [first.id]: { artifact: null, versions: [version('w1', 1, 'The Willow Room opens at 9:00 a.m.', 'stage_draft'), version('w3', 3, 'The Willow Room opens at 11:45 a.m.', 'stage_draft')] } },
    };
    const c = chosen(b, first.id, 1);
    const shown = chosenStageDocument(c, first.id) || toManuscriptMarkdown(c);
    expect(shown).toContain('9:00 a.m.');
    expect(shown).not.toContain('11:45');
  });
});
