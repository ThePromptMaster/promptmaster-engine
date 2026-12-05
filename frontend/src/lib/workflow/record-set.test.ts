import { describe, expect, it } from 'vitest';

import { markdownToBlocks } from '@/lib/export/docx-export';
import { nestHeadings, toJson, toManuscriptMarkdown, toMarkdown, type ExportBundle } from '@/lib/export/project-export';
import { namedAs, recordStages } from './record-set';
import { recordStatus } from './record-status';
import { recordFlags } from './record-flags';
import { BOOK_V1 } from './templates/book.v1';
import { SINGLE_OUTPUT_V1 } from './templates/single-output.v1';
import { initialState } from './engine';
import type { StageDefinition, WorkflowTemplate } from './types';
import type { ArtifactVersion, Project } from '@/types/project';

/**
 * 28 Nov (Sean, Northline): "Read the full set of deal records", Export → PDF and Word
 * showed only the Legal Checklist, and no export said Committee v3 was still pending
 * approval while its v1 approval stood in history (L-355).
 */
const APPROVE = 'committee_recommendation.approved';
const stage = (id: string, label: string, approval = false, renderer: StageDefinition['renderer'] = 'prose') =>
  ({
    id, label, short_label: label, required: true, renderer, group: 'drafting', entry_guidance: '', expected_artifacts: [{ kind: 'output' }], recommended_modes: [], skip_reasons: [], transitions: {},
    exit_criteria: [
      { id: `${id}.written`, label: `${label} is written`, check: 'auto', rule: { type: 'artifact_non_empty' }, blocking: true },
      ...(approval ? [{ id: APPROVE, label: 'I approve this baseline recommendation for internal planning only', check: 'manual', authority: 'reserved' }] : []),
    ],
  }) as unknown as StageDefinition;

const NORTHLINE = {
  key: 'custom_5cbe6ab96b', version: 1, name: 'Northline', nouns: { deliverable: 'set of deal records' },
  stages: [stage('valuation', 'Valuation'), stage('investment_memo', 'Investment Memo'), stage('committee_recommendation', 'Committee Recommendation', true), stage('legal_checklist', 'Legal Checklist')],
} as unknown as WorkflowTemplate;

const OBJECTIVE =
  'Fictional Northline PE handoff test. Save four independently openable, versioned records: Valuation, Investment Memo, Committee Recommendation, and Legal Checklist. Baseline adjusted EBITDA $12m includes an accepted $2m add-back; multiple 8x; net debt $16m; equity bid $72m. Committee approves the exact baseline recommendation for internal planning only while implied equity value covers the bid. Legal Checklist contains one independent open task, verify entity names. Leave it open. Keep prior versions and approval scope. No external action. Create the baseline only.';

const v = (id: string, n: number, content: string, source_operation = 'agent_revise') => ({ id, version_number: n, content, source_operation, created_at: '2026-11-28T13:40:00Z', model: 'm', change_summary: null }) as unknown as ArtifactVersion;
const at = (...versions: ArtifactVersion[]) => ({ artifact: null, versions });

function northline(project: Partial<Project> = {}): ExportBundle {
  return {
    project: {
      id: 'p', user_id: 'u', title: 'Northline — four-record PE handoff', objective: OBJECTIVE, output_format: '', audience: 'General', mode: 'architect', routine_decisions: 'handle',
      manual_checks: {}, manual_check_versions: { [APPROVE]: 'c1' }, facts: [], sources: [],
      ...project,
    } as unknown as Project,
    template: NORTHLINE,
    state: initialState(NORTHLINE),
    events: [],
    stages: {
      valuation: at(v('v1', 1, '# Northline PE: Valuation\n\n## Result\n\nImplied equity value: $80m.', 'agent_draft'), v('v3', 3, '# Northline PE: Valuation\n\n## Result\n\nImplied equity value: $64m.')),
      investment_memo: at(v('m3', 3, '# Northline PE: Investment Memo\n\nThe valuation supports the $62m bid.')),
      committee_recommendation: at(v('c1', 1, '# Northline PE: Committee Recommendation\n\nThe committee approves the $72m bid.', 'agent_draft'), v('c3', 3, '# Northline PE: Committee Recommendation\n\n## Recommendation\n\nThe $62m bid passes the valuation test.')),
      legal_checklist: at(v('l4', 4, '# Northline PE: Legal Checklist\n\n## Tasks\n\n| # | Task | Status |\n|---|---|---|\n| 1 | Verify entity names | Open |')),
    },
    evaluations: {},
  };
}

describe('the records a project delivers (L-355)', () => {
  it('Northline: the four records the brief names, in workflow order', () => {
    expect(recordStages(NORTHLINE, { objective: OBJECTIVE })?.map((s) => s.id)).toEqual(['valuation', 'investment_memo', 'committee_recommendation', 'legal_checklist']);
  });

  it('a brief that names one stage, or none, is one document', () => {
    expect(recordStages(NORTHLINE, { objective: 'Write the Valuation for Northline.' })).toBeNull();
    expect(recordStages(NORTHLINE, { objective: '' })).toBeNull();
  });

  it('two names in one sentence that asks for no separate records are not a set', () => {
    expect(recordStages(NORTHLINE, { objective: 'Use the Valuation and the Legal Checklist to brief me in one memo.' })).toBeNull();
  });

  it('a book and the single-output workflow keep their one document', () => {
    expect(recordStages(BOOK_V1, { objective: 'Write two separately approved records: Research and Drafting.' })).toBeNull();
    expect(recordStages(SINGLE_OUTPUT_V1, { objective: 'Review it and give me the Output.' })).toBeNull();
  });
});

describe('a record’s saved approval, in one line (L-355)', () => {
  const committee = NORTHLINE.stages[2];
  const versions = northline().stages.committee_recommendation.versions;

  it('given on v1, taken back when Go went back to the stage: approved on v1, v3 pending', () => {
    const s = recordStatus(committee, versions, { manual_checks: {}, manual_check_versions: { [APPROVE]: 'c1' } });
    expect(s.kind).toBe('reapprove');
    expect(s.line).toBe('v3 current · approved on v1 (an earlier version) · v3 pending approval');
  });

  it('still ticked on v1 while v3 is current reads the same: the rail says Re-approve', () => {
    expect(recordStatus(committee, versions, { manual_checks: { [APPROVE]: true }, manual_check_versions: { [APPROVE]: 'c1' } }).kind).toBe('reapprove');
  });

  it('given on the current version: approved', () => {
    expect(recordStatus(committee, versions, { manual_checks: { [APPROVE]: true }, manual_check_versions: { [APPROVE]: 'c3' } }).line).toBe('v3 current · approved');
  });

  it('never given: pending; a record that asks none says so', () => {
    expect(recordStatus(committee, versions, { manual_checks: {}, manual_check_versions: {} }).line).toBe('v3 current · pending approval');
    expect(recordStatus(NORTHLINE.stages[0], northline().stages.valuation.versions, {}).line).toBe('v3 current · no approval asked');
  });

  it('a delegable approval Go handles is said as Go’s, never as the user’s (28 Nov hand pass)', () => {
    const delegable = { ...committee, exit_criteria: committee.exit_criteria.map((c) => (c.check === 'manual' ? { ...c, authority: 'delegable' } : c)) } as StageDefinition;
    expect(recordStatus(delegable, versions, { routine_decisions: 'handle' }).line).toBe('v3 current · routine approval left to Go, not given yet');
    expect(recordStatus(delegable, versions, { routine_decisions: 'handle', manual_checks: { [APPROVE]: true }, manual_check_versions: { [APPROVE]: 'c3' } }).line).toBe('v3 current · approved by Go (a routine approval left to it)');
    expect(recordStatus(delegable, versions, { routine_decisions: 'handle', manual_checks: { [APPROVE]: true }, manual_check_versions: { [APPROVE]: 'c1' } }).line).toBe('v3 current · approved by Go on v1 (routine) · v3 awaiting Go\'s re-approval');
    expect(recordStatus(delegable, versions, { routine_decisions: 'ask' }).kind).toBe('pending');
  });
});

describe('the full set, in every document export (L-355)', () => {
  const doc = toManuscriptMarkdown(northline());

  it('has all four records, in order, each under its own heading with its status', () => {
    const heads = [...doc.matchAll(/^## (.+)$/gm)].map((m) => m[1]);
    expect(heads).toEqual(['Valuation', 'Investment Memo', 'Committee Recommendation', 'Legal Checklist']);
    expect(doc).toContain('## Committee Recommendation\n\n_v3 current · approved on v1 (an earlier version) · v3 pending approval_');
    expect(doc).toContain('## Valuation\n\n_v3 current · no approval asked_');
    expect(doc).toContain('Implied equity value: $64m.');
    expect(doc).not.toContain('$80m');
    expect(doc).toContain('| Verify entity names | Open |');
  });

  it('opens with a table of the records, their versions and approvals', () => {
    // Each version a link to the saved version, and whether the record is ready to use (L-378, L-381).
    expect(doc).toContain('| Record | Version shown | Approval | Ready |');
    expect(doc).toMatch(/\| Committee Recommendation \| \[v3\]\([^)]*v=3\) \| approved on v1 \(an earlier version\) · v3 pending approval \(\[open v1\]\([^)]*v=1\)\) \| Not yet: awaiting approval \|/);
    expect(doc).toMatch(/\| Legal Checklist \| \[v4\]\([^)]*v=4\) \| no approval asked \| Ready \|/);
  });

  it("a record's own headings sit under its heading, and the document has one title", () => {
    expect(doc.match(/^# /gm)).toHaveLength(1);
    expect(doc).toContain('### Northline PE: Legal Checklist\n\n#### Tasks');
  });

  it('Markdown and JSON carry the same approval status', () => {
    expect(toMarkdown(northline())).toContain('_Approval: approved on v1 (an earlier version) · v3 pending approval_');
    const json = JSON.parse(toJson(northline()));
    expect(json.project.manual_check_versions).toEqual({ [APPROVE]: 'c1' });
    expect(json.workflow_template.stages[2].approval_status).toMatchObject({ kind: 'reapprove', current: 3, approved_on: 1 });
  });

  it('Word gets the same: a heading per record and its status line', () => {
    const blocks = markdownToBlocks(doc);
    expect(blocks.flatMap((b) => (b.kind === 'h1' ? [b.text] : []))).toEqual(['Valuation', 'Investment Memo', 'Committee Recommendation', 'Legal Checklist']);
    expect(blocks.some((b) => 'text' in b && b.text === 'v3 current · approved on v1 (an earlier version) · v3 pending approval')).toBe(true);
  });

  it('a record not written yet is still listed', () => {
    const b = northline();
    b.stages.legal_checklist = at();
    expect(toManuscriptMarkdown(b)).toContain('## Legal Checklist\n\n_not written yet_\n\n_Not written yet._');
  });
});

describe('nested headings', () => {
  it('leaves code fences alone and never goes past six', () => {
    expect(nestHeadings('# A\n```\n# not a heading\n```\n###### deep')).toBe('### A\n```\n# not a heading\n```\n###### deep');
  });
});

describe('a brief typed in a hurry still names its records (L-355 follow-up)', () => {
  it('a letter off in a long word still names the stage', () => {
    const typed = 'Fictional Northline PE handoff test. Save four indepndently openable, versioned records: Valuation, Invetment Memo, Committee Recommendation, and Legal Checlist. Leaveit open.';
    expect(recordStages(NORTHLINE, { objective: typed })?.map((s) => s.id)).toEqual(['valuation', 'investment_memo', 'committee_recommendation', 'legal_checklist']);
    expect(namedAs('Legal Checklist', typed)).toBe('Legal Checlist');
  });

  it('short words must match exactly, and two letters off is another word', () => {
    expect(namedAs('Investment Memo', 'the Investment Mema')).toBeNull();
    expect(namedAs('Valuation', 'the Valuaton record')).toBe('Valuaton');
    expect(namedAs('Valuation', 'the Vluaton record')).toBeNull();
  });
});

describe('a record that says an approval holds is flagged in the packet (L-361)', () => {
  const MEMO_V3 = '# Northline PE: Investment Memo\n\n## Conclusion\n\nAt baseline, the valuation supports the $62m bid. The committee\'s internal-planning approval holds only while implied equity value covers the bid, and that condition is met.';
  const withMemo = (extra: Partial<Project> = {}) => {
    const b = northline(extra);
    b.stages.investment_memo = at(v('m3', 3, MEMO_V3));
    return b;
  };

  it('while Committee v3 waits for re-approval, the memo carries a flag under its status', () => {
    const doc = toManuscriptMarkdown(withMemo());
    expect(doc).toContain(`**Flag:** this record says "The committee's internal-planning approval holds only while implied equity value covers the bid, and that condition is met.", but Committee Recommendation v3 is pending approval (approved on v1 only).`);
    // Under the memo, not under another record.
    const memo = doc.slice(doc.indexOf('## Investment Memo'), doc.indexOf('## Committee Recommendation'));
    expect(memo).toContain('**Flag:**');
    expect(toMarkdown(withMemo())).toContain('**Flag:** this record says');
  });

  it('once declined, the flag says so, and the status line reads declined', () => {
    const b = withMemo();
    b.events = [{ type: 'approval_declined', stage_id: 'committee_recommendation', actor: 'user', created_at: '2026-11-28T14:03:35Z', payload: { criterion_id: APPROVE, version_id: 'c3', version_number: 3, by: 'Investment committee', note: '', via: 'project' } }] as never;
    const doc = toManuscriptMarkdown(b);
    expect(doc).toContain('but Committee Recommendation was declined on v3 (Investment committee).');
    expect(doc).toMatch(/_v3 current · declined on v3 \(Investment committee, 28 Nov\) · approved on v1 \(an earlier version\)_/);
  });

  it('approved on the current version: nothing to flag', () => {
    expect(toManuscriptMarkdown(withMemo({ manual_checks: { [APPROVE]: true }, manual_check_versions: { [APPROVE]: 'c3' } }))).not.toContain('**Flag:**');
  });
});

describe('what is not flagged (L-361 follow-up, 28 Nov hand pass)', () => {
  const pending = [{ stage: 'Committee Recommendation', approval: 'I approve', approver: 'the committee', given_on: 3, current: 4, declined_on: 4, declined_by: 'Investment committee' }];

  it('a sentence that denies the decision', () => {
    expect(recordFlags('This record does not state or imply that the committee has approved anything.', pending)).toEqual([]);
  });

  it("the brief's own rule, restated", () => {
    const brief = 'Committee approves the exact baseline recommendation for internal planning only while implied equity value covers the bid.';
    expect(recordFlags('Committee approves the exact baseline recommendation for internal planning only while implied equity value covers the bid.', pending, brief)).toEqual([]);
    expect(recordFlags('The committee has approved the baseline recommendation for internal planning only.', pending, brief)).toHaveLength(1);
  });

  it("a review's table quoting a record is not flagged in the Markdown record", () => {
    const b = northline();
    const review = { ...stage('baseline_check', 'Check'), renderer: 'review' } as StageDefinition;
    b.template = { ...NORTHLINE, stages: [...NORTHLINE.stages, review] } as WorkflowTemplate;
    b.stages.baseline_check = at(v('k1', 1, '[{"id":"i9","item":"v4 now reads \\"The committee has approved this exact baseline recommendation\\"","status":"accepted"}]'));
    expect(toMarkdown(b)).not.toContain('**Flag:**');
  });
});
