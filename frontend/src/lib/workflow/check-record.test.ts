import { describe, expect, it } from 'vitest';
import { checkRecord, claimRecord, decisionsOnRecord, factSaidOf, whenUtc } from './check-record';
import type { WorkflowEvent, WorkflowTemplate } from './types';
import type { StageArtifactBundle } from './digest';

/**
 * Shaped on a client's Silver Alder copy (11 Dec): an outreach draft whose v6 keeps an approval history of v1 and v3,
 * both approved by the user at 12:26 and 12:42 UTC. Each stage check of v4–v6 called that history unsupported.
 */
const version = (stage: string, n: number, at: string, content: string, op = 'agent_revise') => ({ id: `${stage}-${n}`, version_number: n, created_at: at, source_operation: op, content });
const outreachV6 = [
  '# DRAFT — DO NOT SEND',
  'The internal base range for this role is $275,000–$315,000.',
  '| Wording approval, v1 | The user approved the wording of v1 on 2026-12-10. That wording quoted $240,000–$280,000. |',
  '| Wording approval, v3 | The user approved the wording of v3 at 12:42 UTC. That wording quoted $260,000–$300,000. |',
].join('\n');
const template = {
  stages: [
    { id: 'screening', label: 'Screening Guide', short_label: 'Screening Guide', exit_criteria: [] },
    { id: 'outreach', label: 'Outreach Variant A', short_label: 'Outreach Variant A', exit_criteria: [] },
  ],
} as unknown as WorkflowTemplate;
const bundles: Record<string, StageArtifactBundle> = {
  outreach: {
    artifact: null,
    versions: [
      version('outreach', 1, '2026-12-10T12:26:11Z', 'The internal base range for this role is $240,000–$280,000.', 'agent_draft'),
      version('outreach', 2, '2026-12-10T12:30:04Z', 'The internal base range for this role is $250,000–$290,000.'),
      version('outreach', 3, '2026-12-10T12:30:37Z', 'The internal base range for this role is $260,000–$300,000.'),
      version('outreach', 4, '2026-12-11T02:21:45Z', 'The internal base range for this role is $275,000–$315,000.'),
      version('outreach', 5, '2026-12-11T02:24:44Z', 'The internal base range for this role is $275,000–$315,000. Approval pending.'),
      version('outreach', 6, '2026-12-11T02:29:14Z', outreachV6),
    ] as never,
  },
};
const approved = (n: number, at: string): WorkflowEvent => ({
  type: 'approval_given', stage_id: 'outreach', actor: 'user', created_at: at,
  payload: { criterion_id: 'outreach.approved', label: 'I approve the wording of this version of Outreach Variant A', version_id: `outreach-${n}`, version_number: n },
});
const events = [approved(1, '2026-12-10T12:26:31.428365+00:00'), approved(3, '2026-12-10T12:42:14.383763+00:00')];

describe('the record a check is sent (L-505, Silver Alder)', () => {
  it('names each approval with who gave it, on which version and when', () => {
    expect(decisionsOnRecord(template, bundles, events)).toEqual([
      '- Outreach Variant A v1: approved by you on 10 Dec 2026 12:26 UTC — "I approve the wording of this version of Outreach Variant A"',
      '- Outreach Variant A v3: approved by you on 10 Dec 2026 12:42 UTC — "I approve the wording of this version of Outreach Variant A"',
    ]);
  });

  it('lists the stage versions, and sends the earlier ones its approval history cites', () => {
    const blocks = checkRecord(template, bundles, events, 'outreach', outreachV6);
    expect(blocks[0]).toContain("Outreach Variant A's saved versions (6, oldest first)");
    expect(blocks[0]).toContain('- v1: saved 10 Dec 2026 12:26 UTC');
    expect(blocks[1]).toContain('Approvals and declines on record');
    // v6 names "v1" and "v3" by number alone: both texts go with it, and never v6 itself.
    const cited = blocks[2];
    expect(cited).toContain('Outreach Variant A v1:\nThe internal base range for this role is $240,000–$280,000.');
    expect(cited).toContain('Outreach Variant A v3:\nThe internal base range for this role is $260,000–$300,000.');
    expect(cited).not.toContain('Outreach Variant A v6:');
  });

  it('is nothing for a stage it does not know', () => {
    expect(checkRecord(template, bundles, events, 'nope', 'v1')).toEqual([]);
  });

  it('writes times in UTC', () => {
    expect(whenUtc('2026-12-10T12:42:14.383763+00:00')).toBe('10 Dec 2026 12:42 UTC');
    expect(whenUtc(null)).toBe('at an unrecorded time');
  });
});

/**
 * Shaped on a client's Copper Lantern Replay (11 Dec): Final Review v3 cites Fact-check v3, the current version; the
 * claim check, sent no digest, called its rows unsupported, and read Go's answer about Fact-check v1 as a requirement
 * on v3.
 */
describe('the claim check reads what Final Review cites (L-505, Copper Lantern Replay)', () => {
  const t = {
    stages: [
      { id: 'fact_check', label: 'Fact-check', short_label: 'Fact-check', exit_criteria: [] },
      { id: 'final_review', label: 'Final Review', short_label: 'Final Review', exit_criteria: [] },
    ],
  } as unknown as WorkflowTemplate;
  const rows = (extra: object[]) => JSON.stringify({ kind: 'stage_items', items: [
    { id: 'fc0-version', finding: 'Inspected the manuscript; no version label given.', status: 'deferred' },
    ...extra,
  ] });
  const b: Record<string, StageArtifactBundle> = {
    fact_check: { artifact: null, versions: [
      version('fact_check', 1, '2026-12-11T01:50:57Z', rows([]), 'agent_draft'),
      version('fact_check', 2, '2026-12-11T01:53:08Z', rows([])),
      version('fact_check', 3, '2026-12-11T01:54:36Z', rows([
        { id: 'fc7-inspected-version', finding: 'D2: the text inspected in this recheck is Manuscript, version 2.', status: 'accepted' },
        { id: 'fc9-count-v2', finding: 'B1/B2 for Manuscript v2: not verified.', status: 'rejected' },
      ])),
    ] as never },
    final_review: { artifact: null, versions: [
      version('final_review', 3, '2026-12-11T01:57:59Z', '| fc7 (inspected version) | Accepted | This review cites Manuscript v2 and Fact-check v3. |\n| fc9 (count for v2) | Rejected |'),
    ] as never },
  };
  const commit: WorkflowEvent = {
    type: 'criterion_committed', stage_id: 'fact_check', actor: 'system', created_at: '2026-12-11T01:54:43Z',
    payload: { policy: 'routine_decisions', reconfirmed: true, criterion_id: 'fact_check.approved', evidence_version_id: 'fact_check-3' },
  };
  const { history, saidOf } = claimRecord(t, b, [commit], 'final_review', b.final_review.versions[0].content);

  it('sends the current Fact-check it cites, with the rows the check called unsupported', () => {
    const cited = history.find((h) => h.startsWith('The versions this text cites'))!;
    expect(cited).toContain('Fact-check v3 fc7-inspected-version: [accepted] D2: the text inspected in this recheck is Manuscript, version 2.');
    expect(cited).toContain('Fact-check v3 fc9-count-v2: [rejected]');
  });

  it("dates Go's answer about Fact-check to the version it was said of", () => {
    const fact = { statement: 'Decided by the user — asked "The fact-check does not name the manuscript version. Redo it?", answered: Keep the fact-check as it stands', created_at: '2026-12-11T01:52:32.396622+00:00' };
    expect(saidOf(fact)).toBe(' (recorded 11 Dec 2026 01:52 UTC, said of Fact-check v1; Fact-check is now v3)');
    // Said of the current version, or naming no stage: nothing added.
    expect(factSaidOf({ ...fact, created_at: '2026-12-11T01:56:00Z' }, t, b)).toBe('');
    expect(factSaidOf({ statement: 'The launch is on 4 May.', created_at: fact.created_at }, t, b)).toBe('');
  });

  it('names the routine approval Go gave, apart from the user’s', () => {
    expect(history.find((h) => h.startsWith('Approvals and declines'))).toBe(
      'Approvals and declines on record (oldest first):\n- Fact-check v3: approved as a routine approval by Go on 11 Dec 2026 01:54 UTC'
    );
  });
});
