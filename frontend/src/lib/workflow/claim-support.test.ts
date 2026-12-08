/**
 * 4 Nov (Sean, support-software memo): "B locks in $3,380, nonrefundable",
 * where only the $2,880 annual subscription was supplied as nonrefundable.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/api/client', () => ({ api: { claimSupport: vi.fn(), dependentClaims: vi.fn() } }));

import { api } from '@/lib/api/client';
import type { ProjectFact } from '@/types/project';
import { claimSupportFindings, claimSupportFor, dutiesNobodyGave, stepsGivenToPeople, suppliedMaterial, UNSUPPORTED_CLAIM, writtenClaimFindings } from './claim-support';

const context = 'Option B:\n- $500 one-time setup fee.\n- The annual subscription payment is nonrefundable.';
const fact = (statement: string): ProjectFact => ({ id: statement, statement, kind: 'fact', source_kind: 'brief' }) as unknown as ProjectFact;
const claim = { quote: 'B locks in $3,380, nonrefundable', supplied: 'The annual subscription payment is nonrefundable.', why: 'Only the $2,880 subscription is nonrefundable.' };

describe('terms checked against what the user supplied', () => {
  beforeEach(() => {
    vi.mocked(api.claimSupport).mockReset();
    vi.mocked(api.dependentClaims).mockReset();
  });

  it('reads the request and the accepted facts', () => {
    expect(suppliedMaterial({ context, facts: [fact('Available cash is $18,000.')] })).toBe(`${context}\n\nACCEPTED FACTS:\n- Available cash is $18,000.`);
    expect(suppliedMaterial({ context: '', facts: [] })).toBe('');
  });

  it('asks nothing when nothing was supplied', async () => {
    expect(await claimSupportFor({ context: '', facts: [], model: '' }, 'Final memo', 'Text.')).toEqual([]);
    expect(api.claimSupport).not.toHaveBeenCalled();
  });

  it('a claim becomes a finding that quotes both sides and keeps the figures', async () => {
    vi.mocked(api.claimSupport).mockResolvedValue({ claims: [claim] });
    const [f] = claimSupportFindings(await claimSupportFor({ context, facts: [], model: '' }, 'Final memo', 'B locks in $3,380, nonrefundable.'));
    expect(f.category).toBe(UNSUPPORTED_CLAIM);
    expect(f.summary).toBe('"B locks in $3,380, nonrefundable" says more than the supplied facts: Only the $2,880 subscription is nonrefundable. (Supplied: "The annual subscription payment is nonrefundable.")');
    expect(f.suggested_change).toContain('Keep every figure as it is.');
    expect(claimSupportFindings([{ ...claim, supplied: '' }])[0].summary).toContain('(Nothing supplied states it.)');
  });

  it('a failed check reports nothing', async () => {
    vi.mocked(api.claimSupport).mockRejectedValue(new Error('down'));
    expect(await claimSupportFor({ context, facts: [], model: '' }, 'Final memo', 'Text.')).toEqual([]);
  });

  it('runs beside the changed-fact check on a written stage', async () => {
    vi.mocked(api.claimSupport).mockResolvedValue({ claims: [claim] });
    const findings = await writtenClaimFindings({ context, facts: [], model: '' }, 'Final memo', 'B locks in $3,380, nonrefundable.');
    expect(findings.map((f) => f.category)).toEqual([UNSUPPORTED_CLAIM]);
    // No fact replaced anything, so the changed-fact check made no call.
    expect(api.dependentClaims).not.toHaveBeenCalled();
  });
});

describe('the user\'s own approvals are supplied (19 Nov, Scanner Readiness)', () => {
  it('"The staff announcement is approved (v1)" has something to stand on', () => {
    const text = suppliedMaterial({ context: 'Prepare readiness.', facts: [], approvals: [
      { stage: 'Announcement', approval: 'I approve this announcement', version: 1, current: 1 },
      { stage: 'Brief', approval: 'I approve this brief', version: 2, current: 2, by_policy: true },
    ] } as never);
    expect(text).toContain('APPROVED BY THE USER:\n- Announcement v1: approved by the user ("I approve this announcement")');
    expect(text).not.toContain('Brief v2');
  });
});

describe('the brief is supplied material (28 Nov, Sean, Quartz Transit; L-335)', () => {
  it('a clearance granted in the constraints reaches the check', () => {
    const text = suppliedMaterial({
      context: '',
      facts: [fact('Stock checklist: count 24 sealed map bundles and report any shortage.')],
      objective: 'Fictional Quartz Transit launch: a project with four distinct records.',
      audience: 'general',
      constraints: 'Stock checklist is already cleared for internal use: count 24 sealed map bundles and report any shortage.',
      output_format: '',
    });
    expect(text).toMatch(/^THE REQUEST:\nObjective: Fictional Quartz Transit launch/);
    expect(text).toContain('Constraints: Stock checklist is already cleared for internal use');
    // "general" says nothing, and an empty field is left out.
    expect(text).not.toMatch(/Audience|Output format/);
    expect(text).toContain('ACCEPTED FACTS:\n- Stock checklist: count 24');
  });
});

// 28 Nov (Sean, Flint; L-334): "I named two internal room leads, and the saved handoff assigned
// them to lead the actual sessions even though the facilitators were still unengaged." Plan v8 → v9.
describe('steps a revision gives named people are read before it is saved', () => {
  const v8 = [
    '| # | Action | Authority needed | Owner |',
    '| 7.4.3 | Stage the 22 eligible kits now: 12 for Cedar and 10 for Pine. | Permitted now under S3 | Owner: to confirm. S3 names "staff" but no individual. |',
    '- Two facilitators run the session at 10 a.m.: Facilitator 1 with Crew A in Cedar and Facilitator 2 in Pine.',
  ].join('\n');
  const v9 = [
    v8,
    '- **Training leads (S7):** Maya is the internal training lead for Cedar, and Evan is the internal training lead for Pine.',
    '| 7.4.3b | Brief the facilitators once engaged | Internal planning | Proposed owner: Maya for Cedar and Evan for Pine |',
    '| 7.4.12 | Lead the 10 a.m. session in each room: Cedar (Crew A) and Pine (Crew B) | Internal assignment under S7 | Owner: Maya (Cedar) and Evan (Pine), as recorded in S7 |',
  ].join('\n');

  it('only new lines that give a named person a step, never a proposal or an unchanged line', () => {
    const lines = stepsGivenToPeople(v8, v9);
    expect(lines).toContain('| 7.4.12 | Lead the 10 a.m. session in each room: Cedar (Crew A) and Pine (Crew B) | Internal assignment under S7 | Owner: Maya (Cedar) and Evan (Pine), as recorded in S7 |');
    expect(lines.some((l) => /Proposed owner/.test(l) || /^\| 7\.4\.3 /.test(l))).toBe(false);
    expect(stepsGivenToPeople(v9, v9)).toEqual([]);
  });

  it('one call on those lines; none when nothing new gives a step', async () => {
    vi.mocked(api.claimSupport).mockReset();
    const lead = { quote: 'Owner: Maya (Cedar) and Evan (Pine), as recorded in S7', supplied: 'Maya is the internal training lead for Cedar', why: 'S7 names them training leads, not session leads.' };
    vi.mocked(api.claimSupport).mockResolvedValue({ claims: [lead] });
    const project = { context: '', facts: [fact('S7: Maya is the internal training lead for Cedar, and Evan is the internal training lead for Pine.')], model: '' };
    expect(await dutiesNobodyGave(project, 'Plan', v8, v9)).toEqual([lead]);
    expect(vi.mocked(api.claimSupport).mock.calls[0][0].text).toContain('| 7.4.12 | Lead the 10 a.m. session');
    vi.mocked(api.claimSupport).mockClear();
    expect(await dutiesNobodyGave(project, 'Plan', v9, v9)).toEqual([]);
    expect(api.claimSupport).not.toHaveBeenCalled();
  });
});

// 8 Dec production pass, a Willow Room copy (L-480): "Handoff approval: Approval pending." was called unsupported,
// because the check was never told the workflow asks for that approval.
describe('the workflow\'s approvals still to be given are supplied', () => {
  it('names each with its stage, and says when one was given on an earlier version only', () => {
    const text = suppliedMaterial({
      context: '', facts: [], approvals: [], inherited: null,
      decisions_pending: [
        { stage: 'Final handoff', approval: 'I approve this final handoff', approver: '', given_on: 0, current: 3 },
        { stage: 'Human approval', approval: 'I approve the current draft of the notice', approver: '', given_on: 2, current: 3 },
      ],
    } as never);
    expect(text).toContain("THE WORKFLOW'S APPROVALS NOT YET GIVEN (a record may say each is pending):");
    expect(text).toContain('- Final handoff: "I approve this final handoff" — not given yet');
    expect(text).toContain('- Human approval: "I approve the current draft of the notice" — approved on v2 only; the current version awaits it');
  });
});
