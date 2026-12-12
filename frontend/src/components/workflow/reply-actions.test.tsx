/**
 * L-523 (11 Dec, the client's Copper Lantern): "Change it" showed every changed row read-only with one "Save 3
 * rows". Each row can be left out, and its new text written over before it is saved.
 */
import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';

import { ReplyActions } from './reply-actions';
import type { ReplyAction } from '@/types';

const ACTION: ReplyAction = {
  label: 'Update rows i1, i2 and i3', kind: 'row_updates',
  updates: [
    { id: 'i1', fields: { suggested_change: 'Say "Fact-check v3".' } },
    { id: 'i2', fields: { suggested_change: 'Name the source year.' } },
    { id: 'i3', fields: { suggested_change: 'Drop the second quote.' } },
  ],
};
const preview = (a: ReplyAction) =>
  (a.updates ?? []).map((u) => ({
    id: u.id, title: `Row ${u.id}`, added: false, lines: [`Suggested change: … → ${u.fields?.suggested_change}`],
    edits: Object.entries(u.fields ?? {}).map(([key, value]) => ({ key, label: 'Suggested change', value })),
  }));

describe('Change it, one row at a time (L-523)', () => {
  it('saves only the row kept, in the words the user wrote', async () => {
    const onRun = vi.fn(async () => {});
    render(<ReplyActions actions={[ACTION]} loading={false} previewRows={preview} onRun={onRun} onDismiss={() => {}} />);
    fireEvent.click(screen.getByText('Update rows i1, i2 and i3'));
    expect(screen.getByText('Save as a new version (3 rows)')).toBeInTheDocument();
    fireEvent.click(document.querySelector('[data-row-pick="i2"]')!);
    fireEvent.click(document.querySelector('[data-row-pick="i3"]')!);
    expect(screen.getByText('Save as a new version (1 row)')).toBeInTheDocument();
    fireEvent.change(document.querySelector('[data-row-field="i1:suggested_change"]')!, { target: { value: 'Say "Fact-check v3 (current)".' } });
    fireEvent.click(document.querySelector('[data-row-save]')!);
    await waitFor(() => expect(onRun).toHaveBeenCalledTimes(1));
    expect(onRun).toHaveBeenCalledWith({ ...ACTION, updates: [{ id: 'i1', fields: { suggested_change: 'Say "Fact-check v3 (current)".' } }] });
  });

  it('with every row left out, nothing can be saved', () => {
    render(<ReplyActions actions={[ACTION]} loading={false} previewRows={preview} onRun={vi.fn()} onDismiss={() => {}} />);
    fireEvent.click(screen.getByText('Update rows i1, i2 and i3'));
    for (const id of ['i1', 'i2', 'i3']) fireEvent.click(document.querySelector(`[data-row-pick="${id}"]`)!);
    expect((document.querySelector('[data-row-save]') as HTMLButtonElement).disabled).toBe(true);
  });
});
