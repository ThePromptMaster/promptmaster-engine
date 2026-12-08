/** L-483: the user sees what a change affects and chooses what to update; nothing applies before the press. */
import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import type { ChangeImpact, ImpactStage } from '@/lib/workflow/change-impact';
import { ChangeImpactPanel } from './change-impact-panel';

const entry = (stage_id: string, over: Partial<ImpactStage> = {}): ImpactStage => ({
  stage_id, reason: 'r', how: 'quotes', label: stage_id, quote: `${stage_id} opens at 9:00 a.m.`, wouldRead: `${stage_id} opens at 11:45 a.m.`,
  approvals: [], shared: [], movedTo: null, version_id: `${stage_id}-v1`, version_number: 1, ...over,
});
const names: Record<string, string> = { setup: 'Setup plan', briefing: 'Staff briefing', notice: 'Draft notice', stock: 'Stock checklist' };
const stageName = (id: string) => names[id] ?? id;

function impact(over: Partial<Record<string, Partial<ImpactStage>>> = {}): ChangeImpact {
  return {
    affected: [
      entry('setup', over.setup),
      entry('briefing', { how: 'inferred', quote: undefined, wouldRead: null, reason: 'It plans staff arrival around the opening.', ...over.briefing }),
      entry('notice', { approvals: [{ label: 'I approve this notice for the door', version_number: 3 }], shared: [{ to: 'Front desk', on: '2026-12-08', versionNumber: 3 }], version_number: 3, ...over.notice }),
    ],
    usable: [{ stage_id: 'stock', label: 'Stock checklist', version_number: 1 }],
  };
}

describe('what this change affects', () => {
  it('shows each stage, how it was found, the approval it reopens, who has it, and what stays usable', () => {
    render(<ChangeImpactPanel impact={impact()} was={['Opens at 9:00 a.m.']} now={['Opens at 11:45 a.m.']} stageName={stageName} onUpdate={vi.fn()} onKeep={vi.fn()} updating={false} />);
    expect(screen.getByText('“setup opens at 9:00 a.m.”')).toBeInTheDocument();
    expect(screen.getByText('Would read: setup opens at 11:45 a.m.')).toBeInTheDocument();
    expect(screen.getByText('inferred: confirm')).toBeInTheDocument();
    expect(screen.getByText('It plans staff arrival around the opening.')).toBeInTheDocument();
    expect(screen.getByText('Updating it reopens your approval “I approve this notice for the door” (given on v3)')).toBeInTheDocument();
    expect(screen.getByText('Already received: Front desk (v3, 2026-12-08)')).toBeInTheDocument();
    expect(screen.getByText('Stock checklist v1')).toBeInTheDocument();
  });

  it('two of three: the one left is passed back as left as it is', async () => {
    const onUpdate = vi.fn();
    render(<ChangeImpactPanel impact={impact()} was={[]} now={[]} stageName={stageName} onUpdate={onUpdate} onKeep={vi.fn()} updating={false} />);
    const user = userEvent.setup();
    await user.click(screen.getAllByRole('checkbox')[1]);
    expect(screen.getByText(/Left as they are, by you: Staff briefing/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Update selected (2)' }));
    expect(onUpdate).toHaveBeenCalledOnce();
    const [chosen, left] = onUpdate.mock.calls[0] as [ImpactStage[], ImpactStage[]];
    expect(chosen.map((a) => a.stage_id)).toEqual(['setup', 'notice']);
    expect(left.map((a) => a.stage_id)).toEqual(['briefing']);
  });

  it('a stage that changed since it was judged needs a second press', async () => {
    const onUpdate = vi.fn();
    render(<ChangeImpactPanel impact={impact({ setup: { movedTo: 2 } })} was={[]} now={[]} stageName={stageName} onUpdate={onUpdate} onKeep={vi.fn()} updating={false} />);
    expect(screen.getByText('Changed since you looked: v1 → v2')).toBeInTheDocument();
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Changed since you looked: review, then press again' }));
    expect(onUpdate).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: 'Update selected (3)' }));
    expect(onUpdate).toHaveBeenCalledOnce();
  });
});
