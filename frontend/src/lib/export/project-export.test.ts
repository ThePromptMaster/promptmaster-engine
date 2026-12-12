/**
 * FR-20: the work comes back out, and it comes back out whole.
 *
 * The fixture is a real multi-stage project rather than a single stage with one
 * version, because every interesting property of this export is about what
 * happens across stages: template order, a deliberately skipped stage that must
 * not vanish, a stage nobody started that must not become an empty heading, and
 * a version history that must survive rather than be flattened to its head.
 */

import { describe, expect, it } from 'vitest';

import { carriedForward, exportFilename, toJson, toManuscriptMarkdown, toMarkdown, type ExportBundle } from './project-export';
import { BOOK_V1, SINGLE_OUTPUT_V1, projectState } from '@/lib/workflow';
import type { WorkflowEvent } from '@/lib/workflow/types';
import type { Artifact, ArtifactVersion, Evaluation, Project } from '@/types/project';

function version(
  id: string,
  content: string,
  n: number,
  extra: Partial<ArtifactVersion> = {}
): ArtifactVersion {
  return {
    id,
    user_id: 'u1',
    project_id: 'p1',
    artifact_id: `a-${id}`,
    version_number: n,
    parent_version_id: null,
    source_operation: 'stage_draft',
    instruction: '',
    system_prompt: '',
    content,
    model: 'anthropic/claude-sonnet',
    mode: 'architect',
    change_summary: null,
    restored_from_version_id: null,
    finish_reason: 'stop',
    user_rating: null,
    continuity_snapshot: null,
    created_at: '2026-09-04T00:00:00Z',
    ...extra,
  };
}

const PROJECT = {
  id: 'p1',
  user_id: 'u1',
  title: 'Governing AI-assisted work',
  objective: 'A field guide to governing AI-assisted work.',
  audience: 'Engineering leads',
  constraints: 'No vendor names.',
  output_format: 'Book, twelve chapters',
  mode: 'architect',
  custom_name: '',
  custom_preamble: '',
  custom_tone: '',
  model: 'anthropic/claude-sonnet',
  session_facts: [],
  active_stack_id: null,
  constraint_presets: [],
  format_presets: [],
  workflow: 'book',
  workflow_template_id: 'tpl-1',
  stage: 'research',
  status: 'active',
  manual_checks: {},
  revision: 7,
  archived_at: null,
  deleted_at: null,
  legacy_session_id: null,
  created_at: '2026-09-01T00:00:00Z',
  updated_at: '2026-09-04T00:00:00Z',
} as Project;

const EVALUATION: Evaluation = {
  id: 'e1',
  user_id: 'u1',
  project_id: 'p1',
  version_id: 'v-objective-2',
  alignment_score: 'High',
  alignment_explanation: 'Answers the stage.',
  drift_score: 'Low',
  drift_explanation: 'On target.',
  clarity_score: 'Medium',
  clarity_explanation: 'Some long sentences.',
  completeness_status: 'complete',
  completeness_reason: '',
  interpretation: null,
  findings: [
    { id: 'f1', category: 'clarity', summary: 'Paragraph two runs long.', suggested_change: 'Split it.' },
  ],
  needs_realignment: false,
  evaluator_model: 'anthropic/claude-sonnet',
  source: 'manual',
  created_at: '2026-09-04T00:00:00Z',
};

/** Two stages done, one skipped with a reason, the rest never started. */
function bundle(): ExportBundle {
  const events: WorkflowEvent[] = [
    {
      type: 'stage_completed',
      stage_id: 'objective',
      to_stage_id: 'audience',
      actor: 'user',
      created_at: '2026-09-02T00:00:00Z',
    },
    {
      type: 'stage_completed',
      stage_id: 'audience',
      to_stage_id: 'positioning',
      actor: 'user',
      created_at: '2026-09-03T00:00:00Z',
    },
    {
      type: 'stage_skipped',
      stage_id: 'positioning',
      to_stage_id: 'research',
      actor: 'user',
      reason: 'Not a commercial book',
      created_at: '2026-09-04T00:00:00Z',
    },
  ];

  return {
    project: PROJECT,
    template: BOOK_V1,
    state: projectState(BOOK_V1, events, PROJECT.stage),
    events,
    stages: {
      objective: {
        artifact: null,
        versions: [
          version('v-objective-1', 'A first, worse statement of the objective.', 1),
          version('v-objective-2', 'The objective, restated after review.', 2),
        ],
      },
      audience: {
        artifact: null,
        versions: [version('v-audience-1', 'Engineering leads who already ship AI-written work.', 1)],
      },
    },
    evaluations: { 'v-objective-2': EVALUATION },
  };
}

describe('Markdown export', () => {
  const md = toMarkdown(bundle());

  it('leads with the project and its setup', () => {
    expect(md).toMatch(/^# Governing AI-assisted work/);
    expect(md).toContain('**Objective:** A field guide to governing AI-assisted work.');
    expect(md).toContain('**Audience:** Engineering leads');
    expect(md).toContain('**Workflow:** ');
  });

  it('carries the head content of every stage that has any', () => {
    expect(md).toContain('The objective, restated after review.');
    expect(md).toContain('Engineering leads who already ship AI-written work.');
  });

  it('exports the head, not the history', () => {
    // The full history is the JSON export's job. A document that repeated
    // every superseded draft is not a document.
    expect(md).not.toContain('A first, worse statement of the objective.');
  });

  it('keeps stages in template order', () => {
    expect(md.indexOf('Engineering leads who already ship')).toBeGreaterThan(
      md.indexOf('The objective, restated after review.')
    );
  });

  it('records the skip and its reason rather than dropping the stage', () => {
    // "We deliberately did not do this, and here is why" is a finding. The
    // whole point of capturing a skip reason is that someone reads it later.
    expect(md).toContain('Skipped deliberately — Not a commercial book');
  });

  it('omits stages nobody started', () => {
    // Book has thirteen. A file that is mostly empty headings is a file nobody
    // scrolls to the bottom of.
    const headings = md.match(/^## /gm) ?? [];
    expect(headings.length).toBeLessThan(BOOK_V1.stages.length);
    expect(headings.length).toBeGreaterThanOrEqual(3);
  });

  it('attributes each stage under its content', () => {
    // The version is a link to itself (L-520).
    expect(md).toMatch(/\[version 2\]\([^)]*[?&]v=2\) of 2/);
    expect(md).toContain('model anthropic/claude-sonnet');
  });

  it('carries the scores, including that drift is inverted', () => {
    expect(md).toContain('alignment High');
    expect(md).toContain('drift Low');
    expect(md).toContain('drift is inverted: Low is good');
    expect(md).toContain('Paragraph two runs long.');
  });

  it('stamps each stage with its head version, and says to keep the stamps (17 Oct)', () => {
    expect(md).toContain('[PromptMaster objective v2 vobjecti]');
    expect(md).toContain('[PromptMaster audience v1 vaudienc]');
    expect(md).not.toContain('objective v1');
    expect(md).toMatch(/Keep the \[PromptMaster …\] stamps/);
  });

  it('is a document, not a wall of blank lines', () => {
    expect(md).not.toMatch(/\n{3}/);
    expect(md.endsWith('\n')).toBe(true);
  });
});

describe('JSON export', () => {
  const parsed = JSON.parse(toJson(bundle()));

  it('is the full record, not the current text', () => {
    const objective = parsed.stages.find((s: { stage_id: string }) => s.stage_id === 'objective');
    // artifact_versions is append-only precisely so the history is
    // trustworthy; flattening it here would throw away the evidence.
    expect(objective.versions).toHaveLength(2);
    expect(objective.versions[0].content).toContain('A first, worse statement');
  });

  it('carries the event log the stage state was derived from', () => {
    expect(parsed.workflow_events).toHaveLength(3);
    expect(parsed.workflow_events[2].reason).toBe('Not a commercial book');
  });

  it('records each stage status and skip reason', () => {
    const stages = parsed.workflow_template.stages as Array<{
      id: string;
      status: string;
      skipped_reason: string | null;
    }>;
    expect(stages.find((s) => s.id === 'positioning')?.status).toBe('skipped');
    expect(stages.find((s) => s.id === 'positioning')?.skipped_reason).toBe(
      'Not a commercial book'
    );
    expect(stages.find((s) => s.id === 'objective')?.status).toBe('complete');
  });

  it('attaches an evaluation to the version it scored', () => {
    const objective = parsed.stages.find((s: { stage_id: string }) => s.stage_id === 'objective');
    expect(objective.versions[0].evaluation).toBeNull();
    expect(objective.versions[1].evaluation.alignment.score).toBe('High');
    expect(objective.versions[1].evaluation.findings).toHaveLength(1);
  });

  it('pins the template version the project ran on', () => {
    expect(parsed.workflow_template.key).toBe('book');
    expect(parsed.workflow_template.version).toBe(BOOK_V1.version);
  });
});

describe('filenames', () => {
  it('is safe to write to a disk', () => {
    const name = exportFilename(PROJECT, 'md');
    expect(name).toMatch(/^governing-ai-assisted-work-\d{4}-\d{2}-\d{2}\.md$/);
  });

  it('survives a title made entirely of punctuation', () => {
    expect(exportFilename({ ...PROJECT, title: '///' }, 'json')).toMatch(
      /^project-\d{4}-\d{2}-\d{2}\.json$/
    );
  });
});

/**
 * A2 — the export used to print the head *version* of every stage, and a
 * long-form stage has none: a finished Book exported with "_Started, but
 * nothing was written._" under Drafting (Sean, 28 Sep, item 15).
 */
function bookWithChapters(): ExportBundle {
  const base = bundle();
  const drafted: WorkflowEvent[] = [
    ...base.events,
    { type: 'stage_skipped', stage_id: 'research', to_stage_id: 'outline', actor: 'user', created_at: '2026-09-05T00:00:00Z' },
    { type: 'stage_marked_complete', stage_id: 'outline', to_stage_id: 'outline_approval', actor: 'user', created_at: '2026-09-05T00:00:01Z' },
    { type: 'stage_marked_complete', stage_id: 'outline_approval', to_stage_id: 'drafting', actor: 'user', created_at: '2026-09-05T00:00:02Z' },
    { type: 'stage_marked_complete', stage_id: 'drafting', to_stage_id: 'continuity', actor: 'user', created_at: '2026-09-06T00:00:00Z', payload: { evidence_version_id: 'v-drafting-1' } },
    { type: 'stage_skipped', stage_id: 'continuity', to_stage_id: 'revision', actor: 'user', created_at: '2026-09-06T00:00:01Z' },
  ];
  const outline = [
    { id: 's1', title: 'Habitat', status: 'complete', content: 'Giraffes live on the savannah.', revision: 1, outline_version_id: 'ov1' },
    { id: 's2', title: 'Diet', status: 'complete', content: 'Acacia leaves, mostly.', revision: 2, outline_version_id: 'ov1' },
  ];
  return {
    ...base,
    events: drafted,
    state: projectState(BOOK_V1, drafted, 'revision'),
    stages: {
      ...base.stages,
      outline: { artifact: null, versions: [version('v-outline-1', '{"schema":1,"items":[{"title":"Habitat"},{"title":"Diet"}]}', 1, { source_operation: 'outline_edit' })] },
      drafting: {
        artifact: { id: 'a-drafting', stage_id: 'drafting', kind: 'output', name: 'Drafting', summary: null, version_count: 1, long_form: { state: 'complete', outline } } as unknown as Artifact,
        versions: [version('v-drafting-1', '## 1. Habitat\n\nGiraffes live on the savannah.\n\n## 2. Diet\n\nAcacia leaves, mostly.', 1, { source_operation: 'long_form_complete' })],
      },
      revision: { artifact: { id: 'a-revision', stage_id: 'revision', kind: 'output', name: 'Revision', summary: null, version_count: 0, long_form: null } as Artifact, versions: [] },
    },
  };
}

describe('Markdown export carries the manuscript (A2)', () => {
  const md = toMarkdown(bookWithChapters());

  it('prints the chapters under Drafting, from the live text', () => {
    expect(md).toContain('## 1. Habitat');
    expect(md).toContain('Giraffes live on the savannah.');
    expect(md).toContain('## 2. Diet');
    expect(md).not.toContain('Started, but nothing was written');
    expect(md).toContain('2 of 2 sections written');
    expect(md).toContain('last saved as version 1 (long_form_complete)');
  });

  it('says what Revision did instead of printing the book twice', () => {
    expect(md).toContain('## Revision');
    expect(md).toContain('Worked on the manuscript above');
    expect(md).toContain('A checkpoint: nothing is written at this stage');
    expect(md.match(/## 1\. Habitat/g)).toHaveLength(1);
  });

  it('a later stage holding the corrected work is what is delivered, not the chapters (5 Nov)', () => {
    const b = bookWithChapters();
    const later = { id: 'finished', label: 'Finished book', short_label: 'Finished', required: true, renderer: 'prose', exit_criteria: [], expected_artifacts: [], transitions: { default_next: null, allow_skip: false, allow_return_to: [] } };
    const body = Array.from({ length: 200 }, () => 'Corrected').join(' ');
    const finished = {
      ...b,
      template: { ...b.template, stages: [...b.template.stages.map((s) => (s.renderer === 'long_form' ? s : { ...s, renderer: s.renderer === 'prose' ? ('review' as const) : s.renderer })), later as never] },
      stages: { ...b.stages, finished: { artifact: null, versions: [{ id: 'f9', version_number: 9, content: `## Chapter 4\n\nSam approves 2pm. ${body}` } as never] } },
    };
    const doc = toManuscriptMarkdown(finished);
    expect(doc).toContain('Sam approves 2pm.');
    expect(doc).not.toContain('Acacia leaves, mostly.');
  });

  it('the manuscript alone is title plus chapters', () => {
    const doc = toManuscriptMarkdown(bookWithChapters());
    // The planning approvals this fixture never gave are said on one line above the chapters (L-467), and nothing else is.
    // What still waits elsewhere is said beside the document, never in it (L-492).
    expect(doc).toMatch(/^# Governing AI-assisted work\n\n## 1\. Habitat/);
    expect(doc).toContain('Acacia leaves, mostly.');
    expect(doc).not.toContain('**Objective:**');
    expect(toManuscriptMarkdown(bundle())).toBe('');
  });
});

describe('Carry forward goes out with the work (3 Oct, Research run)', () => {
  function withFinalReview(rows: Record<string, string>[]): ExportBundle {
    const b = bookWithChapters();
    b.stages.final_review = {
      artifact: null,
      versions: [version('fr1', JSON.stringify({ kind: 'stage_items', items: rows }), 1)],
    };
    return b;
  }
  const rows: Record<string, string>[] = [
    { id: 'f1', item: 'Primary-cause attribution', where: 'Unverified', status: 'deferred', reason: 'No driver-level cost data.', status_source: 'user' },
    { id: 'f2', item: 'Measurement artefact', where: 'Reconciled', status: 'accepted' },
    // A proposal the user never confirmed is not their decision.
    { id: 'f3', item: 'Mix shift', where: 'Open', status: 'deferred', reason: 'No SKU data.', status_source: 'proposed' },
  ];

  it('lists only the issues the user carried forward, with their reasons', () => {
    expect(carriedForward(withFinalReview(rows))).toEqual([{ item: 'Primary-cause attribution', reason: 'No driver-level cost data.' }]);
  });

  // L-477 (the client's Amber Compass, 6 Dec): Word is "the book alone", and it ended with the open issues.
  // They close the Markdown record instead; the book alone is the book.
  it('closes the Markdown record with them, never the document alone; nothing is added when none were carried', () => {
    const md = toMarkdown(withFinalReview(rows));
    expect(md).toMatch(/## Open issues carried forward\n\n- Primary-cause attribution — No driver-level cost data\.\n$/);
    expect(md).not.toMatch(/Mix shift — No SKU data/);
    expect(toManuscriptMarkdown(withFinalReview(rows))).not.toContain('carried forward');
    expect(toMarkdown(withFinalReview([rows[1]]))).not.toContain('Open issues carried forward');
  });
});

describe('the handoff lists only what is still open (8 Dec, a two-scene book on production)', () => {
  // Final review v11's rows, as saved.
  const rows = [
    {
      "id": "r5",
      "item": "Word limit 'under 900 words' is NOT VERIFIED. No code count of the novel's text is recorded. Code counts exist only for the Objective and purpose (297 words) and Positioning (618 words), so whether the text meets the limit is not shown.",
      "where": "Whole manuscript. Next step: run a word count of the novel's text against 'under 900 words'. Owner: to confirm.",
      "status": "deferred",
      "status_source": "policy",
      "reason": "The limit has no recorded count, so it cannot be marked met."
    },
    {
      "id": "r7",
      "item": "Accepted finding i13 is not applied. It said to cut the middle of three statements of the warmth merging. Scene Two still has all three:\n- 'He could not tell, any more, where the stranger's warmth stopped and his began.'\n- 'It was gone into him, or he into it'\n- 'the brass took his warmth instead… the way it had taken theirs.'\nCritique c5 kept the first, which points to cutting the second.",
      "where": "Scene Two paras 3, 6 and final. Next step: cut 'It was gone into him, or he into it,' and keep the rest of the sentence. Owner: to confirm.",
      "status": "deferred",
      "status_source": "policy",
      "reason": "An accepted fix is not reflected in the saved text."
    },
    {
      "id": "r10",
      "item": "The final acceptance of the novel's text is recorded as: Approval pending.",
      "where": "Final review decision.",
      "status": "deferred",
      "status_source": "policy",
      "reason": "The user has not yet accepted the manuscript as finished."
    },
    {
      "id": "r11",
      "item": "Recheck after Editing: the i13 cut, decided by the user as 'Go back to Editing and make the cut', is now in the text. I searched Scene Two for \"It was gone into him\" and \"or he into it\" and found neither. Two warmth-merging statements remain: 'He could not tell any more where the stranger's warmth stopped and his began.' and 'the brass took his warmth instead, slowly, the way it had taken…",
      "where": "Scene Two para 3 and final para; closes the work r7 records as open.",
      "status": "accepted",
      "status_source": "policy",
      "reason": "The middle statement is absent from the current saved text, so the decided cut is carried out."
    },
    {
      "id": "r12",
      "item": "No real places: 'Callow Street' in Scene One ('the guesthouse on Callow Street') was flagged in fact-check f3 as possibly matching a real street. The gazetteer or map search proposed there is recorded as 'Not checked'. Nothing in the record shows the name was compared against a real street list, so the objective's 'no real places' requirement has not been checked for this name.",
      "where": "Scene One para 2. Next step: search a gazetteer or map for 'Callow Street' and rename it if a real street matches. Owner: to confirm.",
      "status": "deferred",
      "status_source": "policy",
      "reason": "The only possible real-place match in the text was never checked against a source."
    },
    {
      "id": "r13",
      "item": "No real places: met. Recheck after Editing. Scene One now reads 'the bus stop and the guesthouse on Wrenhaven Row'. I searched both scenes for \"Callow Street\" and \"Callow\" and found neither. The user decided on 8 Dec to replace the real London street [S2] with 'Wrenhaven Row' and change nothing else. The saved searches [S6]–[S10] show Wrenhaven Way, Ct, Ln, Rd and Dr, and none named Row.",
      "where": "Scene One para 2. Replaces r12's open check. That check concerned 'Callow Street', which is no longer in the text. The map search for 'Wrenhaven Row' proposed in f5 is recorded as 'Not checked'.",
      "status": "deferred",
      "status_source": "policy",
      "reason": "A newer fix from a later review round. Go already merged one round of accepted fixes, so it is left open here instead of going back again. Accept it to have it applied."
    },
    {
      "id": "r14",
      "item": "Scope of the earlier reviews. Continuity review (v5) and Critique (v8) read earlier copies of the novel's text. Two Editing changes came after them: the cut of the middle merged-warmth line ('It was gone into him, or he into it') and the swap of 'Callow Street' for 'Wrenhaven Row'. The user decided on 8 Dec not to re-critique, because Final review checks the current text, Editing v4. This review…",
      "where": "Whole manuscript (Editing v4). User decision of 8 Dec: 'No. Final review has already checked the current text (Editing v4). Close the record on the text as it stands.'",
      "status": "deferred",
      "status_source": "policy",
      "reason": "Carried forward: a newer fix from a later review round. Go already merged one round of accepted fixes, so it is left open here instead of going back again. Accept it to have it applied."
    }
  ] as Record<string, string>[];
  it('leaves out a row a later row replaced or closed, and a requirement reported met', () => {
    const b = bookWithChapters();
    b.stages.final_review = { artifact: null, versions: [version('fr11', JSON.stringify({ kind: 'stage_items', items: rows }), 11)] };
    expect(carriedForward(b).map((o) => o.item.slice(0, 40))).toEqual([
      rows.find((r) => r.id === 'r5')!.item.slice(0, 40),
      rows.find((r) => r.id === 'r10')!.item.slice(0, 40),
      rows.find((r) => r.id === 'r14')!.item.slice(0, 40),
    ]);
  });
});

describe('JSON export carries the manuscript (A2)', () => {
  const parsed = JSON.parse(toJson(bookWithChapters()));

  it('includes each section with its status, revision and outline version', () => {
    const drafting = parsed.stages.find((s: { stage_id: string }) => s.stage_id === 'drafting');
    expect(drafting.artifact.long_form.state).toBe('complete');
    expect(drafting.artifact.long_form.sections.map((s: { title: string }) => s.title)).toEqual(['Habitat', 'Diet']);
    expect(drafting.artifact.long_form.sections[1]).toMatchObject({ status: 'complete', revision: 2, outline_version_id: 'ov1', content: 'Acacia leaves, mostly.' });
    // The snapshot is there too, as the version it is.
    expect(drafting.versions[0].source_operation).toBe('long_form_complete');
  });
});

describe('what leaves PromptMaster carries the version stamp (17 Oct)', () => {
  const single: ExportBundle = {
    project: { ...PROJECT, workflow: 'single_output' } as Project,
    template: SINGLE_OUTPUT_V1,
    state: projectState(SINGLE_OUTPUT_V1, [], 'output'),
    events: [],
    stages: {
      output: {
        artifact: null,
        versions: [
          version('11111111-0000-4000-8000-000000000000', 'The first status pack.', 1),
          version('2f3e4d5c-0000-4000-8000-000000000000', 'The status pack, as revised.', 2),
        ],
      },
    },
    evaluations: {},
  };

  // 28 Oct (Sean): the final documents carried internal version terms. The
  // document a reader gets (screen, Word, PDF, LaTeX) has no stamp; the
  // Markdown record keeps it, for a revision pasted back.
  it('the final document carries no version stamp; the Markdown record does', () => {
    expect(toManuscriptMarkdown(single)).toContain('The status pack, as revised.');
    expect(toManuscriptMarkdown(single)).not.toContain('[PromptMaster');
    expect(toMarkdown(single)).toContain('[PromptMaster output v2 2f3e4d5c]');
  });
});

describe('a row settled or superseded since it was deferred says so in the record (8 Dec hand pass)', () => {
  it('Continuity check i3 and Critique i3, settled by one answer, are not printed as only deferred', async () => {
    const { rowsAsMarkdown } = await import('./project-export');
    // The stage as production's designed workflow defines it.
    const stage = { id: 'continuity_check', label: 'Continuity check', renderer: 'review', expected_artifacts: [{ cardinality: 'one', kind: 'critique_report', primary: true }] };
    // Continuity check v5's row on production (360de522), as saved.
    const i3 = {
      id: 'i3', severity: 'major', status: 'deferred', status_source: 'user',
      finding: '"He put the key in his coat, against his chest, and switched off the lamps one by one along the quay." This casts Tomas as quay staff.',
      reason: 'I want to settle the last sentence together with the Critique review.',
      settled_by: 'Show his job early by extending the tide-tables sentence, e.g. "at the start of every shift', settled_source: 'fact',
    };
    const i5 = { id: 'i5', severity: 'minor', status: 'deferred', status_source: 'model', finding: 'A bench the draft has not placed.', reason: 'style only', superseded_by: 'No longer applies to Revision v5: “He turned back to the bench by the board.”' };
    const open = { id: 'i6', severity: 'minor', status: 'deferred', status_source: 'model', finding: 'The red letters add colour only.', reason: 'style only' };
    const table = rowsAsMarkdown(stage as never, JSON.stringify({ kind: 'stage_items', items: [i3, i5, open] }))!;
    expect(table).toContain('| Defer — I want to settle the last sentence together with the Critique review. · Settled by your answer: "Show his job early by extending the tide-tables sentence')
    expect(table).toContain('Defer — style only · Superseded by: No longer applies to Revision v5: “He turned back to the bench by the board.” |');
    expect(table).toMatch(/\| i6 \|[^\n]*\| Defer — style only \|$/m);
  });
});
