import { act, fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { SINGLE_OUTPUT_V1 } from '@/lib/workflow';
import type { Project, ProjectFact } from '@/types/project';

const generateSetup = vi.fn();
vi.mock('@/lib/api/client', () => ({
  api: {
    sizeRequest: vi.fn(() => Promise.reject(new Error('not sized'))),
    generateSetup: (...a: unknown[]) => generateSetup(...a),
    generateWorkflow: vi.fn(() => Promise.reject(new Error('no design'))),
  },
}));
vi.mock('@/lib/supabase/workflow', () => ({
  appendWorkflowEvent: vi.fn(),
  getLatestTemplate: vi.fn(() => Promise.resolve({ ...SINGLE_OUTPUT_V1, id: 't1' })),
  listWorkflowEvents: vi.fn(() => Promise.resolve([])),
  publishUserTemplate: vi.fn(),
}));
vi.mock('@/lib/supabase/versions', () => ({ appendVersion: vi.fn(), createArtifact: vi.fn() }));
vi.mock('@/lib/supabase/conversation', () => ({ loadStageChat: vi.fn(() => Promise.resolve([])), saveStageChatMessage: vi.fn() }));

import { TakeFullProcess } from './take-full-process';

const fact = (statement: string, created_at: string): ProjectFact =>
  ({ id: created_at, statement, created_at, retired_at: null, kind: 'fact', source_ref: {} }) as unknown as ProjectFact;
const project = (facts: ProjectFact[]): Project =>
  ({ id: 'p1', title: 'Granite Quay', objective: 'Granite Quay plan. Delivery is Thursday December 10, 2026.', constraints: '', audience: '', output_format: '', context: '', facts, web_access: 'on' }) as unknown as Project;

const deferred = () => {
  let resolve!: (v: unknown) => void;
  const promise = new Promise((r) => (resolve = r));
  return { promise, resolve };
};
const suggestion = { suggestion: { workflow: 'single_output', constraints: '', audience: '', output_format: '', mode: 'architect' } };

beforeEach(() => generateSetup.mockReset());

describe('the full process is prepared from the brief as it stands (L-430)', () => {
  it('a change saved while it was preparing prepares it once more, from the new facts', async () => {
    const first = deferred();
    generateSetup.mockReturnValueOnce(first.promise).mockResolvedValue(suggestion);
    const friday = fact('Delivery has moved to Friday, December 11, 2026, replacing Thursday, December 10, 2026.', '2026-12-05T13:50:00Z');
    const view = render(<TakeFullProcess project={project([])} stageId="answer" answer="A draft." onSwitched={() => undefined} />);
    fireEvent.click(screen.getByRole('button', { name: 'Take this into the full PromptMaster process' }));
    expect(generateSetup).toHaveBeenCalledTimes(1);
    // The fact lands while the first preparation is still running (5 Dec, production pass on Granite Quay).
    view.rerender(<TakeFullProcess project={project([friday])} stageId="answer" answer="A draft." onSwitched={() => undefined} />);
    expect(generateSetup).toHaveBeenCalledTimes(1);
    await act(async () => {
      first.resolve(suggestion);
      await first.promise;
    });
    await act(async () => undefined);
    expect(generateSetup).toHaveBeenCalledTimes(2);
    expect(String((generateSetup.mock.calls[1][0] as { material: string }).material)).toContain('Delivery has moved to Friday, December 11, 2026');
  });
});
