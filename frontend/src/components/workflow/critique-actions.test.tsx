import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import type { ProjectFact } from '@/types/project';
import { supersededFactValues } from '@/lib/workflow/facts';
import { groupFindings } from '@/lib/workflow/finding-groups';
import birch from '@/lib/workflow/finding-groups.fixture.json';

import { CritiqueActions } from './critique-actions';

const SEATS = { id: 'a', statement: '- Confirmed 3 p.m. update. Each session now has exactly 15 participant seats, replacing the earlier figure of 20. There are still 34 people and two sessions. No extra room or session has been approved.', created_at: '2026-11-27T23:15:38Z', retired_at: null, supersedes: null } as unknown as ProjectFact;
const points = birch.findings.map((f) => ({ id: f.id, text: f.summary, change: f.suggested_change }));

describe('Act on this check: findings from one change, by passage, each button saying what it fixes (L-395, Sean 29 Nov, Birch Room)', () => {
  it('one button for the change, one per passage, none reading a bare "Apply"', () => {
    const onApply = vi.fn();
    render(<CritiqueActions title="Act on this check" points={points} busy={false} onApply={onApply} groups={groupFindings(birch.findings, birch.content, supersededFactValues([SEATS]))} />);
    expect(screen.getByText('16 findings from one change of fact')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /Apply all 16 for this change \(20 → 15\)/ }));
    expect(onApply).toHaveBeenLastCalledWith(birch.findings.map((f) => f.id), true);
    expect(document.querySelectorAll('[data-apply-place]')).toHaveLength(6);
    fireEvent.click(screen.getByRole('button', { name: /Apply 2 fixes to “Total capacity: two sessions of/ }));
    expect(onApply).toHaveBeenLastCalledWith(['f1', 'stale-conclusion-1'], true);
    expect(screen.queryByRole('button', { name: /^auto_fix_high\s*Apply$/ })).toBeNull();
  });

  it('without groups, each point\'s button names its fix', () => {
    const onApply = vi.fn();
    render(<CritiqueActions title="Act on this check" points={points.slice(0, 2)} busy={false} onApply={onApply} />);
    fireEvent.click(screen.getByRole('button', { name: /Apply: State total capacity as 2 × 15 = 30 seats\./ }));
    expect(onApply).toHaveBeenLastCalledWith(['f1'], true);
  });
});
