import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { RefusedApprovalNote } from './refused-approval-note';
import { QuestionQueue } from './question-queue';
import type { QueueEntry } from '@/lib/agent/user-queue';
import type { RefusedApproval } from '@/lib/workflow/refused-approval';

/**
 * The client's Silver Alder, 11 Dec: "Approve and resume" on Go's card did nothing visible; the approval was held by
 * its check's findings, shown only in the stage's own checklist (L-506).
 */
const held: RefusedApproval = {
  stageId: 'outreach_variant_a', criterionId: 'outreach_variant_a.approved', versionId: 'v4', version: 4,
  why: 'Its check of v4 found 2 problems, for example: "No supplied fact gives that time"', anyway: 'check',
};

describe('an approval that recorded nothing says why where it was pressed (L-506)', () => {
  it('names the version, what held it, and what can still be done', async () => {
    const onOpen = vi.fn();
    const onAnyway = vi.fn(async () => true);
    render(<RefusedApprovalNote refused={held} stageName="Outreach Variant A" onOpen={onOpen} onAnyway={onAnyway} />);
    expect(screen.getByRole('alert').textContent).toBe(
      'Not approved: Outreach Variant A v4. Its check of v4 found 2 problems, for example: "No supplied fact gives that time".Open Outreach Variant A v4Approve anyway, over the check'
    );
    fireEvent.click(screen.getByText('Open Outreach Variant A v4'));
    expect(onOpen).toHaveBeenCalled();
    fireEvent.click(screen.getByText('Approve anyway, over the check'));
    await waitFor(() => expect(onAnyway).toHaveBeenCalledTimes(1));
  });

  it('offers no "anyway" for what cannot be given from here', () => {
    render(<RefusedApprovalNote refused={{ ...held, anyway: null, why: 'v4 has not been checked. Approve it on its stage, where the check runs first' }} stageName="Outreach Variant A" onAnyway={async () => true} />);
    expect(screen.queryByText(/Approve anyway/)).toBeNull();
  });

  it('the queue shows it under the approval it belongs to', () => {
    const entry: QueueEntry = { key: 'a', items: [{ id: 'a', kind: 'approval', stageId: 'outreach_variant_a', stageLabel: 'Outreach Variant A', text: 'I approve the wording', criterionId: 'outreach_variant_a.approved', holdsUp: [], blocksFinish: true }] };
    render(
      <QuestionQueue
        entries={[entry]} onAnswer={async () => undefined}
        refusedFor={(c, s) => (c === held.criterionId && s === held.stageId ? <RefusedApprovalNote refused={held} stageName="Outreach Variant A" /> : null)}
      />
    );
    expect(screen.getByRole('alert').textContent).toContain('Not approved: Outreach Variant A v4.');
  });
});
