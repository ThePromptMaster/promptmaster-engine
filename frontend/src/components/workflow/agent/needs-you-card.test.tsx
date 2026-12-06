import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { NeedsYouCard } from './needs-you-card';

describe('NeedsYouCard: carry on with other work first (Q2c, production 9 Oct)', () => {
  const need = { kind: 'tick_criterion', stageId: 'analysis', criterionId: 'ana.verdicts', label: 'I accept the verdicts', authority: 'reserved' } as const;

  it('an approval card offers to carry on with other work first, and asks again only if nothing can proceed', () => {
    const onCarryOn = vi.fn();
    render(<NeedsYouCard need={need} stageLabel={(id) => id} onAction={async () => undefined} onCarryOn={onCarryOn} />);
    fireEvent.click(screen.getByRole('button', { name: 'Carry on with other work first' }));
    expect(onCarryOn).toHaveBeenCalledTimes(1);
  });

  it('is not offered where nothing was passed for it', () => {
    render(<NeedsYouCard need={need} stageLabel={(id) => id} onAction={async () => undefined} />);
    expect(screen.queryByRole('button', { name: 'Carry on with other work first' })).toBeNull();
  });
});

describe('NeedsYouCard: an approval that is a decision offers its options (12 Nov, "Where am I supposed to select A?")', () => {
  const need = { kind: 'tick_criterion', stageId: 'cap', criterionId: 'cap.approved', label: 'I approve this decision on the cap.', authority: 'reserved' } as const;
  const offer = {
    loading: false, question: 'Raise the cap to $195,000, or keep $180,000?',
    options: [
      { label: 'Option A: raise the cap to $195,000 for both searches', quote: 'Option A: raise the cap to $195,000 per hire for both searches.' },
      { label: 'Option B: keep the $180,000 cap', quote: 'Option B: keep the approved cap of $180,000 per hire.' },
    ],
  };

  it('shows each option as a button in place of the bare approval, and choosing one gives it', async () => {
    const onChoose = vi.fn(async () => undefined);
    const onAction = vi.fn(async () => undefined);
    render(<NeedsYouCard need={need} stageLabel={(id) => id} onAction={onAction} offer={offer} onChoose={onChoose} />);
    expect(screen.getByText('Raise the cap to $195,000, or keep $180,000?')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Approve and resume' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Option A: raise the cap to $195,000 for both searches' }));
    expect(onChoose).toHaveBeenCalledWith('Option A: raise the cap to $195,000 for both searches');
    expect(onAction).not.toHaveBeenCalled();
  });

  it('takes a decision that is none of the options', () => {
    const onChoose = vi.fn(async () => undefined);
    render(<NeedsYouCard need={need} stageLabel={(id) => id} onAction={async () => undefined} offer={offer} onChoose={onChoose} />);
    const record = screen.getByRole('button', { name: 'Record my decision and resume' }) as HTMLButtonElement;
    expect(record.disabled).toBe(true);
    fireEvent.change(screen.getByLabelText('Or say what you decide instead'), { target: { value: 'Raise it for the Controller search only' } });
    fireEvent.click(record);
    expect(onChoose).toHaveBeenCalledWith('Raise it for the Controller search only');
  });

  it('holds the approval back while the options are being read', () => {
    render(<NeedsYouCard need={need} stageLabel={(id) => id} onAction={async () => undefined} offer={{ loading: true, question: '', options: [] }} onChoose={async () => undefined} />);
    expect(screen.getByText('Reading the options this stage puts to you…')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Approve and resume' })).toBeNull();
  });

  it('with no options read, keeps the approval and takes what was decided with it', () => {
    const onChoose = vi.fn(async () => undefined);
    const onAction = vi.fn(async () => undefined);
    const { unmount } = render(<NeedsYouCard need={need} stageLabel={(id) => id} onAction={onAction} offer={{ loading: false, question: '', options: [] }} onChoose={onChoose} />);
    fireEvent.click(screen.getByRole('button', { name: 'Approve and resume' }));
    expect(onAction).toHaveBeenCalledTimes(1);
    unmount();
    render(<NeedsYouCard need={need} stageLabel={(id) => id} onAction={onAction} offer={{ loading: false, question: '', options: [] }} onChoose={onChoose} />);
    fireEvent.change(screen.getByLabelText('What you decide (optional). It is recorded with your approval.'), { target: { value: 'Option A' } });
    fireEvent.click(screen.getByRole('button', { name: 'Approve and resume' }));
    expect(onChoose).toHaveBeenCalledWith('Option A');
    expect(onAction).toHaveBeenCalledTimes(1);
  });

  it('a plain sign-off with no options is the one button it was', () => {
    const plain = { ...need, label: 'I accept this decision package as final.' };
    render(<NeedsYouCard need={plain} stageLabel={(id) => id} onAction={async () => undefined} offer={{ loading: false, question: '', options: [] }} onChoose={async () => undefined} />);
    expect(screen.getByRole('button', { name: 'Approve and resume' })).toBeTruthy();
    expect(screen.queryByLabelText('What you decide (optional). It is recorded with your approval.')).toBeNull();
  });

  it('a finding still undecided elsewhere is settled first, as before', () => {
    const withRow = { ...need, openRows: [{ id: 'i5', text: 'Untested assumption', severity: 'major', stageId: 'check', stageLabel: 'Check' }] };
    render(<NeedsYouCard need={withRow as never} stageLabel={(id) => id} onAction={async () => undefined} offer={offer} onChoose={async () => undefined} />);
    expect(screen.queryByRole('button', { name: 'Option A: raise the cap to $195,000 for both searches' })).toBeNull();
  });
});

describe('NeedsYouCard: a finding carried forward as unmet can be settled from the stop (12 Nov)', () => {
  const need = {
    kind: 'objective_check', stageId: 'records', finding: 'work_open',
    items: ['Coverage check: carried forward, still unmet — "The no-absence assumption is untested."'],
    carried: [{ stageId: 'check', stageLabel: 'Coverage check', id: 'i5', text: 'The no-absence assumption is untested.', note: 'There are no additional absences to account for.' }],
  } as const;

  it('shows the note recorded on it and offers to settle it, work on it again, or stop', () => {
    render(<NeedsYouCard need={need as never} stageLabel={() => 'Current records'} onAction={async () => undefined} />);
    expect(screen.getByText(/Your note on i5: "There are no additional absences to account for\."/)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'It is settled: carry on' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Have Go work on it again' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Stop here' })).toBeTruthy();
  });

  it('sends the typed answer with "It is settled", and nothing with the other buttons', () => {
    const onAction = vi.fn(async () => undefined);
    render(<NeedsYouCard need={need as never} stageLabel={() => 'Current records'} onAction={onAction} />);
    fireEvent.change(screen.getByLabelText('Your answer to it (optional). It is recorded as a fact of the project.'), { target: { value: 'None expected this week.' } });
    fireEvent.click(screen.getByRole('button', { name: 'It is settled: carry on' }));
    expect(onAction).toHaveBeenCalledWith('settle_row', 'None expected this week.');
  });

  it('several carried rows keep the two buttons they had: the table is where each is decided', () => {
    const many = { ...need, items: [...need.items, 'Check: carried forward, still unmet — "Budget not shown."'], carried: [...need.carried, { ...need.carried[0], id: 'i6' }] };
    render(<NeedsYouCard need={many as never} stageLabel={() => 'Current records'} onAction={async () => undefined} />);
    expect(screen.queryByRole('button', { name: 'It is settled: carry on' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Carry on with the open work' })).toBeTruthy();
  });
});

describe('NeedsYouCard: a card that will not resume does not say it will (19 Nov)', () => {
  const need = { kind: 'tick_criterion', stageId: 'package', criterionId: 'package.approved', label: 'I approve the package', authority: 'reserved' } as const;
  it('says Approve while something else still waits, and Approve and resume otherwise', () => {
    const { unmount } = render(<NeedsYouCard need={need} stageLabel={(id) => id} onAction={async () => undefined} pausesAfter />);
    expect(screen.getByRole('button', { name: 'Approve' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Approve and resume' })).toBeNull();
    unmount();
    render(<NeedsYouCard need={need} stageLabel={(id) => id} onAction={async () => undefined} />);
    expect(screen.getByRole('button', { name: 'Approve and resume' })).toBeTruthy();
  });
  it('the decision button drops "and resume" too', () => {
    const offer = { loading: false, question: 'A or B?', options: [{ label: 'Vendor A', quote: 'Vendor A' }, { label: 'Vendor B', quote: 'Vendor B' }] };
    render(<NeedsYouCard need={need} stageLabel={(id) => id} onAction={async () => undefined} offer={offer} onChoose={async () => undefined} pausesAfter />);
    expect(screen.getByRole('button', { name: 'Record my decision' })).toBeTruthy();
  });
});

describe('NeedsYouCard: the approval card links to what changed since the approved version (L-394, Sean 29 Nov, Copper Fern)', () => {
  const need = { kind: 'tick_criterion', stageId: 'memo', criterionId: 'memo.approved', label: 'I approve this exact memo version', authority: 'reserved' } as const;

  it('names the version approved, who approved it and how many figures changed, and opens the comparison', () => {
    const onOpen = vi.fn();
    render(<NeedsYouCard need={need} stageLabel={(id) => id} onAction={async () => undefined} compare={{ approved: 4, byGo: false, figures: 5, onOpen }} />);
    fireEvent.click(screen.getByRole('button', { name: 'What changed since v4, the version you approved · 5 figures changed' }));
    expect(onOpen).toHaveBeenCalledTimes(1);
  });

  it('an approval Go gave under the routine policy is said as Go\'s', () => {
    render(<NeedsYouCard need={need} stageLabel={(id) => id} onAction={async () => undefined} compare={{ approved: 2, byGo: true, figures: 0, onOpen: () => undefined }} />);
    expect(screen.getByRole('button', { name: 'What changed since v2, the version Go approved under your routine policy' })).toBeTruthy();
  });

  it('a first approval has nothing to compare', () => {
    render(<NeedsYouCard need={need} stageLabel={(id) => id} onAction={async () => undefined} />);
    expect(document.querySelector('[data-go-compare]')).toBeNull();
  });
});

// L-437, a client's Maple Annex (6 Dec): v2 on screen, v3 current, and "Approve and resume" approved v3.
describe('NeedsYouCard: an approval that cannot be given from what is on screen', () => {
  const need = { kind: 'tick_criterion', stageId: 'final_handoff', criterionId: 'final_handoff.approved', label: 'I approve this draft handoff as it stands', authority: 'reserved' } as const;

  it('offers only to open the version it is for, and never acts', () => {
    const onAction = vi.fn(async () => undefined);
    const open = vi.fn();
    render(<NeedsYouCard need={need} stageLabel={(id) => id} onAction={onAction} onDecline={async () => undefined} approvalBlocked={{ label: 'You are reading v2. Open v3 to approve it', open }} />);
    expect(screen.queryByRole('button', { name: /Approve/ })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Decline' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'You are reading v2. Open v3 to approve it' }));
    expect(open).toHaveBeenCalledTimes(1);
    expect(onAction).not.toHaveBeenCalled();
  });

  it('says a stage awaiting its recheck is approved only once updated and checked', () => {
    const open = vi.fn();
    render(<NeedsYouCard need={need} stageLabel={(id) => id} onAction={async () => undefined} approvalBlocked={{ label: 'v2 is awaiting a recheck: two boxes swapped batches. Approval opens once it is updated and checked.', open }} />);
    fireEvent.click(screen.getByRole('button', { name: /awaiting a recheck/ }));
    expect(open).toHaveBeenCalledTimes(1);
  });
});

describe('a stage the user asked for (L-443, 6 Dec hand pass)', () => {
  it('names the stage and says Resume holds, never "do this stage after all"', () => {
    const need = { kind: 'add_stage', stageId: 'final_handoff', title: 'Loading check', stageKind: 'prose', work: 'Check the loading.', asked: true } as never;
    render(<NeedsYouCard need={need} stageLabel={(id) => id} onAction={async () => undefined} />);
    expect(screen.getByText(/You asked for a separate “Loading check” stage/)).toBeInTheDocument();
    expect(screen.getByText('Resume keeps Go stopped here until the stage is added.')).toBeInTheDocument();
    expect(screen.queryByText(/do this stage after all/)).toBeNull();
  });

  it('a stage Go only suggests keeps the Resume hint', () => {
    const need = { kind: 'add_stage', stageId: 'final_handoff', title: 'Risk review', stageKind: 'prose', work: 'Review risks.' } as never;
    render(<NeedsYouCard need={need} stageLabel={(id) => id} onAction={async () => undefined} />);
    expect(screen.getByText('Or press Resume to do this stage after all.')).toBeInTheDocument();
  });
});
