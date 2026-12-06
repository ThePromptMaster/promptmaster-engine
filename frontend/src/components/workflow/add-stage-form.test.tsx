import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import { AddStageForm } from './add-stage-form';

// L-441, a client's Sable Pier (6 Dec): Go said there was no button on the page to add a stage.
describe('adding a stage by hand', () => {
  const stages = [{ id: 'inventory', label: 'Inventory' }, { id: 'draft_labels', label: 'Draft labels' }, { id: 'final_handoff', label: 'Final handoff' }];

  it('adds it after the stage on screen unless another is chosen, with what it should produce', async () => {
    const user = userEvent.setup();
    const onAdd = vi.fn(async () => {});
    render(<AddStageForm stages={stages} defaultAfter="draft_labels" onAdd={onAdd} />);
    await user.click(screen.getByRole('button', { name: 'Add a stage' }));
    expect(screen.getByRole('combobox', { name: 'After' })).toHaveValue('draft_labels');
    expect(screen.getByRole('button', { name: 'Add the stage' })).toBeDisabled();
    await user.type(screen.getByRole('textbox', { name: 'Name of the stage' }), 'Condition check');
    await user.type(screen.getByRole('textbox', { name: 'What it should produce (optional)' }), 'Record SP-17: bowl rim has a small chip.');
    await user.click(screen.getByRole('button', { name: 'Add the stage' }));
    expect(onAdd).toHaveBeenCalledWith({ title: 'Condition check', after: 'draft_labels', work: 'Record SP-17: bowl rim has a small chip.' });
    expect(screen.getByRole('button', { name: 'Add a stage' })).toBeInTheDocument();
  });

  it('says why when the stage cannot be added, and keeps what was typed', async () => {
    const user = userEvent.setup();
    render(<AddStageForm stages={stages} defaultAfter="inventory" onAdd={async () => { throw new Error('There is already a stage called Draft labels.'); }} />);
    await user.click(screen.getByRole('button', { name: 'Add a stage' }));
    await user.type(screen.getByRole('textbox', { name: 'Name of the stage' }), 'Draft labels');
    await user.click(screen.getByRole('button', { name: 'Add the stage' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('There is already a stage called Draft labels.');
    expect(screen.getByRole('textbox', { name: 'Name of the stage' })).toHaveValue('Draft labels');
  });
});
