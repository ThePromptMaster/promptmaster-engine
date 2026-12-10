import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import { approvedVersions, ExitCriteriaChecklist } from './exit-criteria-checklist';

const auto = { id: 'a', label: 'Every finding resolved or dismissed', satisfied: false, blocking: false };
const approve = { id: 'm', label: 'I approve this review', satisfied: false, blocking: true, manual: true };

describe('the checklist folds on a check stage (3 Oct call)', () => {
  it('is one line until opened when nothing needs the user', async () => {
    const user = userEvent.setup();
    render(<ExitCriteriaChecklist criteria={[auto]} onToggleManual={() => {}} collapsible />);
    expect(screen.getByText('Every finding resolved or dismissed')).not.toBeVisible();
    expect(screen.getByText(/0 of 1 done/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /To finish this stage/ }));
    expect(screen.getByText('Every finding resolved or dismissed')).toBeVisible();
  });

  it('stays open on a stage with a box only the user can tick', () => {
    render(<ExitCriteriaChecklist criteria={[auto, approve]} onToggleManual={() => {}} collapsible />);
    expect(screen.getByRole('checkbox', { name: /I approve this review/ })).toBeInTheDocument();
  });

  it('never folds where it is not asked to', () => {
    render(<ExitCriteriaChecklist criteria={[auto]} onToggleManual={() => {}} />);
    expect(screen.getByText('Every finding resolved or dismissed')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /To finish this stage/ })).not.toBeInTheDocument();
  });
});

describe('an approval says which version it was given on (19 Oct)', () => {
  const versions = [{ id: 'v3', version_number: 3 }, { id: 'v4', version_number: 4 }];

  it('only an approval given on an earlier version than the current one is listed', () => {
    expect(approvedVersions(versions, { m: 'v3', other: 'v4', gone: 'v1' })).toEqual({ m: { approved: 3, current: 4, since: ['v4: (no note on this version)'] } });
    expect(approvedVersions([], { m: 'v3' })).toEqual({});
  });

  it('the ticked box says "approved v3 · current v4"', () => {
    render(
      <ExitCriteriaChecklist
        criteria={[{ ...approve, satisfied: true }]}
        onToggleManual={() => {}}
        approvedVersions={approvedVersions(versions, { m: 'v3' })}
      />
    );
    expect(screen.getByText('approved v3 · current v4')).toBeInTheDocument();
  });
});

describe('finishing from the acceptance box (Sean, 22 Oct)', () => {
  const accept = { id: 'summary.accepted', label: 'I accept this output as finished', satisfied: false, blocking: false, manual: true };

  it('offers Finish beside the box once it is ticked, and not before', async () => {
    const onFinish = vi.fn();
    const { rerender } = render(<ExitCriteriaChecklist criteria={[accept]} onToggleManual={() => {}} onFinish={onFinish} />);
    expect(screen.queryByRole('button', { name: /Finish — see your finished work/ })).not.toBeInTheDocument();
    rerender(<ExitCriteriaChecklist criteria={[{ ...accept, satisfied: true }]} onToggleManual={() => {}} onFinish={onFinish} />);
    await userEvent.click(screen.getByRole('button', { name: /Finish — see your finished work/ }));
    expect(onFinish).toHaveBeenCalledOnce();
  });

  it('is not offered where the stage cannot be worked on', () => {
    render(<ExitCriteriaChecklist criteria={[{ ...accept, satisfied: true }]} onToggleManual={() => {}} onFinish={() => {}} readOnly />);
    expect(screen.queryByRole('button', { name: /Finish/ })).not.toBeInTheDocument();
  });
});

describe('an approval that is a decision is given by choosing (12 Nov)', () => {
  // A reserved approval carries no authority on its result: only a delegable one is marked.
  const decision = { id: 'cap.approved', label: 'I approve this decision on the cap.', satisfied: false, blocking: true, manual: true };
  const offers = {
    'cap.approved': {
      loading: false, question: 'Raise the cap or keep it?',
      options: [{ label: 'Option A: $195,000 for both searches', quote: 'Option A: raise the cap to $195,000.' }, { label: 'Option B: keep $180,000', quote: 'Option B: keep $180,000.' }],
    },
  };

  it('offers the options under the approval, and the bare box no longer gives it', async () => {
    const user = userEvent.setup();
    const onDecide = vi.fn(async () => undefined);
    const onToggleManual = vi.fn();
    render(<ExitCriteriaChecklist criteria={[decision]} onToggleManual={onToggleManual} offers={offers} onDecide={onDecide} />);
    expect((screen.getByRole('checkbox', { name: /I approve this decision on the cap/ }) as HTMLInputElement).disabled).toBe(true);
    await user.click(screen.getByRole('button', { name: 'Option B: keep $180,000' }));
    expect(onDecide).toHaveBeenCalledWith('cap.approved', 'Option B: keep $180,000');
    expect(onToggleManual).not.toHaveBeenCalled();
  });

  it('says what was decided once the approval is given', () => {
    render(<ExitCriteriaChecklist criteria={[{ ...decision, satisfied: true }]} onToggleManual={() => {}} offers={{}} decided={{ 'cap.approved': 'Option A: $195,000 for both searches' }} onDecide={async () => undefined} />);
    expect(screen.getByText('Decided: Option A: $195,000 for both searches')).toBeInTheDocument();
  });

  it('an approval with no options is the box it was, and a routine one is never offered options', async () => {
    const user = userEvent.setup();
    const onToggleManual = vi.fn();
    const routine = { ...decision, id: 'r', label: 'The figures match', authority: 'delegable' as const };
    render(<ExitCriteriaChecklist criteria={[decision, routine]} onToggleManual={onToggleManual} offers={{ r: offers['cap.approved'] }} onDecide={async () => undefined} />);
    expect(screen.queryByRole('button', { name: 'Option B: keep $180,000' })).not.toBeInTheDocument();
    await user.click(screen.getByRole('checkbox', { name: /I approve this decision on the cap/ }));
    expect(onToggleManual).toHaveBeenCalledWith('cap.approved', true, undefined, { versionId: undefined });
  });
});

describe('what changed since an approval on an earlier version (17 Nov, Sean: "I\'d like to see what changed and what I\'m approving")', () => {
  it('one line per later version, and the text then and now', () => {
    const vs = [
      { id: 'a', version_number: 7, content: 'Plan: use the measurement paper.', change_summary: 'Your choice recorded.' },
      { id: 'b', version_number: 8, content: 'Plan: use the measurement paper and available sources.', change_summary: 'Applied 6 points from the stage check.\nMore detail.' },
      { id: 'c', version_number: 9, content: 'Plan: use the measurement paper and available sources only.', change_summary: null },
    ];
    expect(approvedVersions(vs, { m: 'a' })).toEqual({
      m: {
        approved: 7, current: 9,
        since: ['v8: Applied 6 points from the stage check.', 'v9: (no note on this version)'],
        before: 'Plan: use the measurement paper.', after: 'Plan: use the measurement paper and available sources only.',
      },
    });
  });

  it('is offered under the ticked box, closed until opened', () => {
    const vs = [
      { id: 'a', version_number: 7, content: 'Old plan.', change_summary: 'x' },
      { id: 'b', version_number: 9, content: 'New plan.', change_summary: 'Applied 6 points.' },
    ];
    const { container } = render(
      <ExitCriteriaChecklist criteria={[{ ...approve, satisfied: true }]} onToggleManual={() => {}} approvedVersions={approvedVersions(vs, { m: 'a' })} />
    );
    const details = container.querySelector('[data-approval-changes]') as HTMLDetailsElement;
    expect(details).toBeTruthy();
    expect(details.open).toBe(false);
    expect(details.textContent).toContain('What changed since v7, the version you approved');
    expect(details.textContent).toContain('v9: Applied 6 points.');
  });
});

describe('the last stage while work is open elsewhere (18 Nov, Hidden Innovation)', () => {
  const given = { ...approve, satisfied: true };
  it('counts it beside the stage’s own, and the button says Override and finish', () => {
    render(<ExitCriteriaChecklist criteria={[given]} onToggleManual={() => {}} onFinish={() => {}} openElsewhere={2} finishOverride />);
    expect(screen.getByText(/1 of 1 done · 2 still open on other stages/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Override and finish/ })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /see your finished work/ })).not.toBeInTheDocument();
  });
  it('a sign-off that does not apply says why, and can be put back', async () => {
    const user = userEvent.setup();
    const onDoesApply = vi.fn();
    render(
      <ExitCriteriaChecklist
        criteria={[{ ...approve, id: 'brief.decision', label: 'I accept any new commitments this brief proposes', satisfied: true, notApplicable: 'No timeline, no fee and no number of candidates is proposed.' }]}
        onToggleManual={() => {}}
        onDoesApply={onDoesApply}
      />
    );
    expect(screen.getByText(/Not applicable to this version: “No timeline, no fee/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'It does propose one' }));
    expect(onDoesApply).toHaveBeenCalledWith('brief.decision');
  });
});

describe('an approval the brief left to Go says so, and can be taken back (19 Nov)', () => {
  it('shows the words that left it, and "This is mine to decide" takes it back', () => {
    const onTakeBack = vi.fn();
    render(
      <ExitCriteriaChecklist
        criteria={[{ id: 'rec.approved', label: 'I choose the vendor to recommend', satisfied: false, blocking: true, manual: true, authority: 'delegable', leftToGo: { quote: 'Keep warranty verification and actual purchase authorization pending.', source: 'brief' } }]}
        onToggleManual={() => undefined}
        onTakeBack={onTakeBack}
      />
    );
    expect(screen.getByText(/Left to Go by your brief: “Keep warranty verification/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'This is mine to decide' }));
    expect(onTakeBack).toHaveBeenCalledWith('rec.approved');
  });
});

it('offers "This is mine to decide" on a stage not reached yet (19 Nov production pass)', () => {
  const onTakeBack = vi.fn();
  render(
    <ExitCriteriaChecklist
      readOnly
      criteria={[{ id: 'rec.approved', label: 'I choose the vendor to recommend', satisfied: false, blocking: true, manual: true, authority: 'delegable', leftToGo: { quote: 'Keep purchase authorization pending.', source: 'brief' } }]}
      onToggleManual={() => undefined}
      onTakeBack={onTakeBack}
    />
  );
  fireEvent.click(screen.getByRole('button', { name: 'This is mine to decide' }));
  expect(onTakeBack).toHaveBeenCalledWith('rec.approved');
});

describe('declining a reserved approval (28 Nov, Sean’s Northline; L-347)', () => {
  const committee = { id: 'c', label: 'I approve this recommendation', satisfied: false, blocking: true, manual: true };
  it('is offered on an approval not given, and records who decided and why on the current version', async () => {
    const user = userEvent.setup();
    const onDecline = vi.fn(async () => {});
    render(<ExitCriteriaChecklist criteria={[committee]} onToggleManual={() => {}} onDecline={onDecline} approvers={{ c: 'the committee' }} headVersion={5} />);
    await user.click(screen.getByRole('button', { name: 'Decline' }));
    expect(screen.getByDisplayValue('the committee')).toBeInTheDocument();
    await user.type(screen.getByRole('textbox', { name: /Why/ }), 'No headroom');
    await user.click(screen.getByRole('button', { name: 'Record the decline on version 5' }));
    expect(onDecline).toHaveBeenCalledWith('c', 'the committee', 'No headroom');
  });
  it('is offered on a re-approval too: approved on v3, now v5', () => {
    render(
      <ExitCriteriaChecklist
        criteria={[{ ...committee, satisfied: true }]} onToggleManual={() => {}} onDecline={async () => {}}
        approvedVersions={{ c: { approved: 3, current: 5 } }} headVersion={5}
      />
    );
    expect(screen.getByRole('button', { name: 'Decline' })).toBeInTheDocument();
  });
  it('a declined approval says so, by whom and on which version, and is not a ticked box', () => {
    render(
      <ExitCriteriaChecklist
        criteria={[{ ...committee, satisfied: true, declined: { versionNumber: 3, by: 'Investment committee', note: 'No headroom', at: '', via: 'review' } }]}
        onToggleManual={() => {}} onDecline={async () => {}}
      />
    );
    expect(screen.queryByRole('checkbox')).not.toBeInTheDocument();
    expect(screen.getByText(/Declined on v3 by Investment committee in their review — No headroom/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Decline' })).not.toBeInTheDocument();
  });
});

describe('a decline stays on its version; a later one is decided on its own (L-488, Oak Hall)', () => {
  const handoff = { id: 'h', label: 'I approve this install handoff', satisfied: true, blocking: true, manual: true };
  const declined = { versionNumber: 4, by: '', note: 'Add a Lender clearance stage', at: '', via: 'project' as const };
  it('v5 written after the v4 decline: said, with Approve v5 and Decline', async () => {
    const user = userEvent.setup();
    const onToggleManual = vi.fn();
    render(<ExitCriteriaChecklist criteria={[{ ...handoff, declined }]} onToggleManual={onToggleManual} onDecline={async () => {}} headVersion={5} headVersionId="handoff-v5" />);
    expect(screen.getByText(/Declined on v4/)).toBeInTheDocument();
    expect(screen.getByText('v5 was written after that and waits for your decision.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Decline' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Approve version 5' }));
    expect(onToggleManual).toHaveBeenCalledWith('h', true, undefined, { versionId: 'handoff-v5' });
  });
  it('still on the declined version: nothing to decide', () => {
    render(<ExitCriteriaChecklist criteria={[{ ...handoff, declined }]} onToggleManual={() => {}} onDecline={async () => {}} headVersion={4} headVersionId="handoff-v4" />);
    expect(screen.queryByText(/waits for your decision/)).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Decline' })).not.toBeInTheDocument();
  });
  it('the box sends the version it was drawn for (Birch Hall: "Approve v8", labelled version 7)', async () => {
    const user = userEvent.setup();
    const onToggleManual = vi.fn();
    render(<ExitCriteriaChecklist criteria={[{ id: 'c', label: 'I accept this output as finished', satisfied: false, blocking: true, manual: true }]} onToggleManual={onToggleManual} headVersion={8} headVersionId="summary-v8" />);
    await user.click(screen.getByRole('checkbox'));
    expect(onToggleManual).toHaveBeenCalledWith('c', true, undefined, { versionId: 'summary-v8' });
  });
});

describe('a re-approval while the stage is only viewed (a peer\u2019s acceptance pass, 28 Nov)', () => {
  it('offers Approve v5 and Decline without editing the stage', async () => {
    const user = userEvent.setup();
    const onToggleManual = vi.fn();
    render(
      <ExitCriteriaChecklist
        criteria={[{ id: 'c', label: 'I approve this recommendation', satisfied: true, blocking: true, manual: true }]}
        onToggleManual={onToggleManual} onDecline={async () => {}} readOnly reapprovable
        approvedVersions={{ c: { approved: 3, current: 5 } }}
      />
    );
    expect(screen.getByRole('button', { name: 'Decline' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Approve version 5' }));
    expect(onToggleManual).toHaveBeenCalledWith('c', true, undefined, { versionId: undefined });
  });
  it('offers nothing on a viewed stage that is not awaiting re-approval', () => {
    render(<ExitCriteriaChecklist criteria={[{ id: 'c', label: 'I approve', satisfied: false, blocking: true, manual: true }]} onToggleManual={() => {}} onDecline={async () => {}} readOnly reapprovable />);
    expect(screen.queryByRole('button', { name: 'Decline' })).not.toBeInTheDocument();
  });
});

describe('no button but the version pill is named by a bare version (E2E, 29 Nov)', () => {
  it('the re-approval and decline buttons are named "version N", not "vN"', async () => {
    const user = userEvent.setup();
    render(
      <ExitCriteriaChecklist
        criteria={[{ id: 'c', label: 'I approve', satisfied: true, blocking: true, manual: true }]}
        onToggleManual={() => {}} onDecline={async () => {}} readOnly reapprovable headVersion={2}
        approvedVersions={{ c: { approved: 1, current: 2 } }}
      />
    );
    await user.click(screen.getByRole('button', { name: 'Decline' }));
    expect(screen.queryAllByRole('button', { name: /\bv2\b/ })).toHaveLength(0);
  });
});

// L-437, a client's Maple library move (6 Dec): after two boxes swapped batches the handoff read
// "Awaiting recheck", and its approval box was still enabled on v2, which listed the old assignments.
describe('a stage awaiting its recheck after a change', () => {
  const handoff = { id: 'crew_handoff.approved', label: 'I approve this handoff plan for the receiving librarian', satisfied: false, blocking: true, manual: true };

  it('offers no approval, says why, and offers the recheck', async () => {
    const user = userEvent.setup();
    const onToggleManual = vi.fn();
    const onRecheck = vi.fn();
    render(
      <ExitCriteriaChecklist
        criteria={[handoff]} onToggleManual={onToggleManual} onDecline={async () => {}} headVersion={2}
        staleReason="MRR-24 and MRR-25 swapped batches." onRecheck={onRecheck}
      />
    );
    expect(screen.getByRole('checkbox')).toBeDisabled();
    expect(screen.queryByRole('button', { name: 'Decline' })).not.toBeInTheDocument();
    expect(screen.getByText(/v2 is awaiting a recheck: MRR-24 and MRR-25 swapped batches\. Approval opens once it is updated and checked\./)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Recheck the changed stages' }));
    expect(onRecheck).toHaveBeenCalled();
    expect(onToggleManual).not.toHaveBeenCalled();
  });

  it('offers no re-approval on a viewed stage awaiting its recheck either', () => {
    render(
      <ExitCriteriaChecklist
        criteria={[{ ...handoff, satisfied: true }]} onToggleManual={() => {}} onDecline={async () => {}} readOnly reapprovable
        approvedVersions={{ [handoff.id]: { approved: 1, current: 2 } }} staleReason=""
      />
    );
    expect(screen.queryByRole('button', { name: 'Approve version 2' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Decline' })).not.toBeInTheDocument();
  });

  it('opens approval again once the stage is no longer waiting', () => {
    render(<ExitCriteriaChecklist criteria={[handoff]} onToggleManual={() => {}} headVersion={3} staleReason={null} />);
    expect(screen.getByRole('checkbox')).not.toBeDisabled();
  });
});

describe('what a tick records, said under the approval (L-450, the client\'s North Pier)', () => {
  const release = { id: 'release_handoff.approved', label: 'I approve this release handoff for NP-17 as it stands, marked HOLD until the customer approves proof R2 in writing.', satisfied: false, blocking: true, manual: true };

  it("an approval: nothing is sent, and the customer's approval is not recorded", () => {
    render(<ExitCriteriaChecklist criteria={[release]} onToggleManual={() => {}} headVersion={2} wording={{ [release.id]: { sends: false, party: 'the customer' } }} />);
    const line = document.querySelector('[data-approves-version]')!.textContent!;
    expect(line).toContain('Ticking records your approval on version 2. Nothing is sent.');
    expect(line).toContain("Ticking does not record the customer's approval");
  });

  it('a permission to send says the user sends it', () => {
    render(<ExitCriteriaChecklist criteria={[{ ...release, label: 'I approve sending v2 to the client' }]} onToggleManual={() => {}} headVersion={2} wording={{ [release.id]: { sends: true, party: null } }} />);
    expect(document.querySelector('[data-approves-version]')!.textContent).toBe('Ticking records your permission to send version 2. You send it; PromptMaster sends nothing.');
  });
});

/**
 * L-460, a client's Maple fixture (6 Dec, f633d46b): "Written v2, checked v1, Checking Inventory" with the box for
 * v2 enabled; and Final handoff v6, made by Apply, approved eight seconds later with no check of v6.
 */
describe('an approval waits for the check of its version', () => {
  const inventory = { id: 'inventory.approved', label: 'I approve this checked draft of the inventory', satisfied: false, blocking: true, manual: true };

  it('while the check runs, the box is locked and says so', async () => {
    const onToggleManual = vi.fn();
    render(<ExitCriteriaChecklist criteria={[inventory]} onToggleManual={onToggleManual} headVersion={2} checkingVersion={2} />);
    expect(screen.getByRole('checkbox')).toBeDisabled();
    expect(screen.getByText('Checking v2… approval opens when the check is done')).toBeInTheDocument();
    await userEvent.setup().click(screen.getByRole('checkbox'));
    expect(onToggleManual).not.toHaveBeenCalled();
  });

  it('while Go writes the next version, the locked box says Go is revising, not checking (L-504)', async () => {
    const onToggleManual = vi.fn();
    render(<ExitCriteriaChecklist criteria={[inventory]} onToggleManual={onToggleManual} headVersion={16} checkingVersion={16} revisingText="Go is revising Final handoff now; approve v16 or the version it writes once it stops" />);
    expect(screen.getByRole('checkbox')).toBeDisabled();
    expect(screen.getByText('Go is revising Final handoff now; approve v16 or the version it writes once it stops')).toBeInTheDocument();
    expect(screen.queryByText('Checking v16… approval opens when the check is done')).not.toBeInTheDocument();
    await userEvent.setup().click(screen.getByRole('checkbox'));
    expect(onToggleManual).not.toHaveBeenCalled();
  });

  it('a version no check has read: ticking checks it first, and says so before the press', async () => {
    const onToggleManual = vi.fn();
    const user = userEvent.setup();
    render(<ExitCriteriaChecklist criteria={[{ ...inventory, id: 'final_handoff.approved', label: 'I approve this final handoff as it stands' }]} onToggleManual={onToggleManual} headVersion={6} uncheckedVersion={6} />);
    expect(screen.getByText('v6 has not been checked yet. Ticking checks it first; your approval is saved only if the check passes.')).toBeInTheDocument();
    await user.click(screen.getByRole('checkbox'));
    expect(onToggleManual).toHaveBeenCalledWith('final_handoff.approved', true, undefined, { versionId: undefined });
  });

  it('approved anyway over what the check said: recorded as that, on purpose', async () => {
    const onToggleManual = vi.fn();
    const user = userEvent.setup();
    render(
      <ExitCriteriaChecklist
        criteria={[inventory]} onToggleManual={onToggleManual} headVersion={6}
        held={{ criterionId: inventory.id, version: 6, says: 'the check could not run' }}
      />
    );
    await user.click(screen.getByRole('button', { name: 'Approve anyway' }));
    expect(onToggleManual).toHaveBeenCalledWith(inventory.id, true, 'Approved v6 over its check, which said the check could not run', { overCheck: true, versionId: undefined });
  });
});

describe('an earlier record still awaiting approval holds this one (L-490, a client\'s Alder Park)', () => {
  const finalApproval = { id: 'final_release_packet.approved', label: 'I approve this release packet as it stands, with release blocked', satisfied: false, blocking: true, manual: true };
  const held = { criterionId: finalApproval.id, version: 4, upstream: [{ label: 'Draft release packet', version_number: 3 }] };
  it('names the open record, and Approve anyway records it with what was open', async () => {
    const onToggleManual = vi.fn();
    const user = userEvent.setup();
    render(<ExitCriteriaChecklist criteria={[finalApproval]} onToggleManual={onToggleManual} headVersion={4} headVersionId="f4" held={held} />);
    expect(screen.getByText('Not approved yet: v4 rests on work still awaiting approval: Draft release packet v3. Fix it first, or approve it anyway on purpose.')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Approve anyway' }));
    expect(onToggleManual).toHaveBeenCalledWith(finalApproval.id, true, 'Approved v4 while Draft release packet v3 still awaited approval', { upstreamAnyway: true, versionId: 'f4' });
  });
  it('Approve anyway over a check clears its hold before the press, so a hold the press sets stays (9 Dec hand pass)', async () => {
    const order: string[] = [];
    const user = userEvent.setup();
    render(
      <ExitCriteriaChecklist
        criteria={[finalApproval]} headVersion={4} headVersionId="f4"
        held={{ criterionId: finalApproval.id, version: 4, says: 'it is incomplete' }}
        onToggleManual={() => order.push('press')} onDismissHeld={() => order.push('dismiss')}
      />
    );
    await user.click(screen.getByRole('button', { name: 'Approve anyway' }));
    expect(order).toEqual(['dismiss', 'press']);
  });

  it('held after its check was overridden too, both are carried', async () => {
    const onToggleManual = vi.fn();
    const user = userEvent.setup();
    render(<ExitCriteriaChecklist criteria={[finalApproval]} onToggleManual={onToggleManual} headVersion={4} headVersionId="f4" held={{ ...held, overCheck: true }} />);
    await user.click(screen.getByRole('button', { name: 'Approve anyway' }));
    expect(onToggleManual).toHaveBeenCalledWith(finalApproval.id, true, expect.any(String), { upstreamAnyway: true, versionId: 'f4', overCheck: true });
  });
});

describe('the check a tick started holds every control of that approval (7 Dec production pass)', () => {
  it('Approve vN is not offered while "Checking v5 against the project…" runs', () => {
    const c = { id: 'final_handoff.approved', label: 'I approve this one-page setup handoff for the Maple Room', satisfied: false, blocking: true, manual: true };
    render(
      <ExitCriteriaChecklist
        criteria={[c]} onToggleManual={() => {}} onDecline={async () => {}} headVersion={5} checkingVersion={5}
        reapprovable approvedVersions={{ [c.id]: { approved: 4, current: 5 } }}
        held={{ criterionId: c.id, version: 5, checking: true }}
      />
    );
    expect(screen.getByRole('checkbox')).toBeDisabled();
    expect(screen.queryByRole('button', { name: /Approve v5|Approve version 5/ })).not.toBeInTheDocument();
    // The held message says it once; the general "Checking v5…" line is not repeated under it.
    expect(screen.queryByText('Checking v5… approval opens when the check is done')).not.toBeInTheDocument();
  });
});
