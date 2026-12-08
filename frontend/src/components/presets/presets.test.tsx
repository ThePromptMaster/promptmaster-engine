/**
 * L-482: a preset is applied only from its preview, which shows each field now and after; Apply sends the
 * patch the preview was made from. The helper's examples are grouped by industry and by task, a pointer shows
 * a preview, and "Use this example" fills the start box with the goal and its stages.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import { PresetFieldTools } from './preset-field-tools';
import { MyPresets } from './my-presets';
import { ExamplesPanel } from '@/components/examples/examples-panel';

vi.mock('@/hooks/use-auth', () => ({ useAuth: () => ({ user: { id: 'u1' }, loading: false }) }));
const TABLE = { id: 'f1', type: 'format', label: 'A table: item, finding, evidence, source.', name: 'Findings table', payload: {}, archived_at: null };
const SOURCES = { id: 'c1', type: 'constraint', label: 'Use only the attached sources.', name: null, payload: {}, archived_at: null };
const OLD = { id: 'c2', type: 'constraint', label: 'An archived rule.', name: null, payload: {}, archived_at: '2026-12-01T00:00:00Z' };
const createMyPreset = vi.fn(async (_u: string, input: Record<string, unknown>) => ({ id: 'new', name: null, payload: {}, archived_at: null, ...input }));
const archiveMyPreset = vi.fn(async () => {});
vi.mock('@/lib/supabase/my-presets', () => ({
  listMyPresets: vi.fn(async () => [TABLE, SOURCES, OLD]),
  listMyRoles: vi.fn(async () => [{ id: 'r1', name: 'Mathematical Referee', preamble: 'Reads like a referee.', tone: 'exacting', created_at: '', updated_at: '', archived_at: null }]),
  createMyPreset: (u: string, input: Record<string, unknown>) => createMyPreset(u, input),
  updateMyPreset: vi.fn(),
  archiveMyPreset: (...a: unknown[]) => archiveMyPreset(...(a as [])),
  archiveMyRole: vi.fn(),
}));
vi.mock('@/lib/supabase/custom-modes', () => ({ createCustomMode: vi.fn(), updateCustomMode: vi.fn() }));

const project = { constraints: 'Keep it under two pages.', output_format: 'A memo.', mode: 'analyst' as const, stage_modes: 'stage' as const };

beforeEach(() => {
  createMyPreset.mockClear();
  archiveMyPreset.mockClear();
});

describe('Use a preset', () => {
  it('shows the format now and after, and applies only that on Apply', async () => {
    const onPatch = vi.fn();
    render(<PresetFieldTools field="output_format" project={project} onPatch={onPatch} hasWork roleNow="PromptMaster chooses" />);
    await userEvent.click(screen.getByRole('button', { name: 'Use a preset' }));
    // Constraints are not offered for the format; archived ones never are.
    await waitFor(() => expect(screen.getByRole('button', { name: /Findings table/ })).toBeTruthy());
    expect(screen.queryByText('Use only the attached sources.')).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: /Findings table/ }));
    const dialog = screen.getByRole('dialog');
    expect(dialog.textContent).toContain('A memo.');
    expect(dialog.textContent).toContain(TABLE.label);
    expect(dialog.textContent).toContain('Finished work will be checked against this change');
    expect(onPatch).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole('button', { name: 'Apply' }));
    expect(onPatch).toHaveBeenCalledWith({ output_format: TABLE.label });
  });

  it('Save as preset saves the field as it stands', async () => {
    render(<PresetFieldTools field="constraints" project={project} onPatch={vi.fn()} hasWork={false} roleNow="" />);
    await userEvent.click(screen.getByRole('button', { name: 'Save as preset' }));
    await waitFor(() => expect(createMyPreset).toHaveBeenCalledWith('u1', { type: 'constraint', label: 'Keep it under two pages.' }));
  });
});

describe('My presets', () => {
  it('lists each kind, keeps archived ones apart, and archives without deleting', async () => {
    render(<MyPresets userId="u1" onClose={vi.fn()} />);
    await waitFor(() => expect(screen.getByText('Mathematical Referee')).toBeTruthy());
    expect(screen.getByText('Findings table')).toBeTruthy();
    expect(screen.getByText('1 archived')).toBeTruthy();
    const row = screen.getByText('Use only the attached sources.').closest('li')!;
    fireEvent.click(row.querySelector('button:last-of-type')!);
    await waitFor(() => expect(archiveMyPreset).toHaveBeenCalledWith('c1', true));
  });
});

describe('Examples in the helper', () => {
  it('groups by industry and by task, previews on hover, and fills the start box', async () => {
    const assign = vi.fn();
    Object.defineProperty(window, 'location', { value: { ...window.location, assign }, writable: true });
    render(<ExamplesPanel onClose={vi.fn()} />);
    expect(screen.getByText('Private equity')).toBeTruthy();
    fireEvent.mouseEnter(screen.getByRole('button', { name: 'Plan a rollout across sites' }));
    const preview = document.querySelector('[data-example-preview="ops_rollout"]')!;
    expect(preview.textContent).toContain('The go-live date moves');
    expect(preview.textContent).toContain('Staffing');
    await userEvent.click(screen.getByRole('tab', { name: 'By task' }));
    expect(screen.getByText('Check figures')).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: 'Plan a rollout across sites' }));
    await userEvent.click(screen.getByRole('button', { name: 'Use this example' }));
    expect(sessionStorage.getItem('pm.start.goal')).toContain('Use these stages: Scope, Timeline, Staffing, Rollout plan.');
    expect(assign).toHaveBeenCalledWith('/projects/new');
  });
});
