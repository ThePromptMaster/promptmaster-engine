/**
 * L-478, the client's Amber Compass (6 Dec), from production: Drafting v13, v14 and v15 hold the same text
 * (md5 58e09dfe), saved before Revision and Editing; Editing v3 changed the ending, and the live chapters are
 * its text. Continuity v6, Critique v7 and Fact-check v5 were written after Drafting v13. The objective check
 * read Editing v3's text as "Drafting", was shown "Drafting v1–v15", and asked for the reviews on Drafting v15.
 */
import { describe, expect, it } from 'vitest';

import manuscripts from './__fixtures__/amber-compass-manuscripts.json';
import { BOOK_V1 } from './index';
import { deliverableDocument, manuscriptNaming, reviewCurrency } from './deliverable';
import { unchangedRevision } from './commit-check';
import type { Artifact, ArtifactVersion } from '@/types/project';

const EARLIER = '## 1. Scene One\n\nAn earlier text (b1063ef9).';
const PRE_EDIT = manuscripts.drafting_v15; // 58e09dfe
const EDITED = manuscripts.editing_v3; // 8071d0e2

const v = (stage: string, n: number, at: string, content: string, op = 'long_form_complete') =>
  ({ id: `${stage}-${n}`, version_number: n, created_at: `2026-12-06T${at}Z`, content, source_operation: op }) as unknown as ArtifactVersion;
const review = (stage: string, n: number, at: string) => v(stage, n, at, JSON.stringify({ kind: 'stage_items', items: [{ id: 'i1', finding: 'x', status: 'accepted' }] }), 'agent_revise');

function outlineOf(text: string) {
  return text.split(/^## \d+\. /m).filter((s) => s.trim()).map((chunk, i) => {
    const [title, ...rest] = chunk.split('\n');
    return { id: `s${i + 1}`, title: title.trim(), status: 'complete', content: rest.join('\n').trim() };
  });
}

function amber() {
  return {
    drafting: {
      artifact: { id: 'a-d', stage_id: 'drafting', long_form: { state: 'complete', outline: outlineOf(EDITED) } } as unknown as Artifact,
      versions: [v('drafting', 12, '21:25:30', EARLIER, 'manuscript_snapshot'), v('drafting', 13, '21:25:51', PRE_EDIT), v('drafting', 14, '21:27:09', PRE_EDIT, 'manuscript_snapshot'), v('drafting', 15, '21:29:11', PRE_EDIT, 'manuscript_snapshot')],
    },
    revision: { artifact: null, versions: [v('revision', 3, '21:18:55', EARLIER), v('revision', 4, '21:27:23', PRE_EDIT)] },
    editing: { artifact: null, versions: [v('editing', 2, '21:15:27', EARLIER), v('editing', 3, '21:29:34', EDITED)] },
    continuity: { artifact: null, versions: [review('continuity', 6, '21:27:01')] },
    critique: { artifact: null, versions: [review('critique', 7, '21:28:30')] },
    fact_check: { artifact: null, versions: [review('fact_check', 5, '21:29:03')] },
  };
}

describe('the live chapters are named by the saved version that holds them (L-478)', () => {
  it('Editing v3, not "Drafting"', () => {
    const doc = deliverableDocument(BOOK_V1, amber());
    expect(doc?.version).toBeNull();
    expect(doc?.named?.stage.id).toBe('editing');
    expect(doc?.named?.version.version_number).toBe(3);
  });

  it('the objective check is told which text it reads, and what the identical copies are', () => {
    const note = manuscriptNaming(BOOK_V1, amber(), deliverableDocument(BOOK_V1, amber()));
    expect(note).toContain('The text is the live manuscript, saved as Editing v3.');
    expect(note).toContain('Drafting v13–v15 are identical copies of an earlier text, from before Editing changed it');
    expect(note).toContain('not of Drafting v15');
  });
});

describe('each review says which draft it checked, by its text (L-478)', () => {
  it('the three reviews checked Drafting v13, and the manuscript is now Editing v3', () => {
    const rows = reviewCurrency(BOOK_V1, amber(), EDITED);
    expect(rows.map((r) => [r.stage.id, `${r.checked?.stage.id} v${r.checked?.version.version_number}`, r.same])).toEqual([
      ['continuity', 'drafting v13', false],
      ['critique', 'drafting v13', false],
      ['fact_check', 'drafting v13', false],
    ]);
    expect(rows[1].line).toBe('Critique checked Drafting v13; the manuscript has changed since: it is now Editing v3.');
  });

  it('an identical copy saved after a review leaves it current', () => {
    const rows = reviewCurrency(BOOK_V1, amber(), PRE_EDIT);
    expect(rows.every((r) => r.same)).toBe(true);
    expect(rows[2].line).toBe('Fact-checking and citation review checked Drafting v13, the same text as the manuscript now (Drafting v15).');
  });
});

describe('a review of an earlier text is history once a later review has read the text now (8 Dec)', () => {
  // 8 Dec, production pass on a two-scene book: Continuity, before Revision and Editing, checked an earlier draft;
  // Final review checked the text now; the objective check still failed the book on Continuity.
  const withFinal = () => ({ ...amber(), final_review: { artifact: null, versions: [review('final_review', 2, '21:31:00')] } });

  it('names the review that read the text now, and is not owed again', () => {
    const rows = reviewCurrency(BOOK_V1, withFinal(), EDITED);
    expect(rows.map((r) => [r.stage.id, r.same, r.coveredBy?.id ?? null])).toEqual([
      ['continuity', false, 'final_review'],
      ['critique', false, 'final_review'],
      ['fact_check', false, 'final_review'],
      ['final_review', true, null],
    ]);
    expect(rows[0].line).toBe('Continuity review or controlled expansion checked Drafting v13; the manuscript has changed since: it is now Editing v3, which Final review checked.');
  });

  it('is still owed when no review has read the text now', () => {
    expect(reviewCurrency(BOOK_V1, amber(), EDITED).every((r) => !r.same && !r.coveredBy)).toBe(true);
  });
});

describe('a copy of the manuscript identical to the current version is not saved (L-478)', () => {
  it('manuscript_snapshot of the same text is the version that stands', () => {
    expect(unchangedRevision({ id: 'd13', content: PRE_EDIT }, PRE_EDIT, 'manuscript_snapshot')).toBe(true);
    expect(unchangedRevision({ id: 'd13', content: PRE_EDIT }, EDITED, 'manuscript_snapshot')).toBe(false);
    // Other saves of the same text keep their rule: unchanged only over an approved version.
    expect(unchangedRevision({ id: 'd13', content: PRE_EDIT }, PRE_EDIT, 'agent_revise')).toBe(false);
    expect(unchangedRevision({ id: 'd13', content: PRE_EDIT }, PRE_EDIT, 'stage_edit')).toBe(false);
  });
});
