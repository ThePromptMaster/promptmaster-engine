/**
 * L-481, the client's 6 Dec email on roles: "think as a Critic for one question, or as my own Mathematical
 * Referee, without changing the project". The chat says which role it thinks in; a role picked for the next
 * question is sent once and then put down; one for the conversation stays; the user's own role is sent as a
 * persona; a new role is saved to their roles; and the project is never patched.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import { ChatPanel } from './chat-panel';
import type { ArtifactVersion, Project } from '@/types/project';

const chatMessage = vi.fn();
const saved: Record<string, unknown>[] = [];
vi.mock('@/lib/api/client', () => ({
  api: { chatMessage: (...args: unknown[]) => chatMessage(...args), checkConflicts: vi.fn(async () => ({ conflicts: [] })) },
  ApiError: class ApiError extends Error {},
}));
vi.mock('@/lib/supabase/conversation', () => ({
  loadStageChat: vi.fn(async () => []),
  saveStageChatMessage: vi.fn(async (msg: Record<string, unknown>) => {
    saved.push(msg);
    return { ...msg, id: `m${saved.length}`, created_at: '2026-12-08T00:00:00Z', thinkingAs: msg.thinking_as ?? null };
  }),
  markStageChatApplied: vi.fn(async () => {}),
  markStageChatDiscarded: vi.fn(async () => {}),
}));
vi.mock('@/lib/supabase/sources', () => ({ saveSources: vi.fn(async () => []) }));
vi.mock('@/lib/supabase/facts', () => ({ supersedeFact: vi.fn(), listProjectFacts: vi.fn(async () => []) }));
vi.mock('@/lib/supabase/recommendations', () => ({ listRecommendations: vi.fn(async () => []), insertRecommendation: vi.fn(), recordDecision: vi.fn() }));
const REFEREE = { id: 'cm1', user_id: 'u1', name: 'Mathematical Referee', preamble: 'Check every step of a proof as a referee would.', tone: 'Exact', created_at: '', updated_at: '' };
const createCustomMode = vi.fn(async (input: { name: string; preamble: string; tone: string }, _userId: string) => ({ ...REFEREE, id: 'cm2', ...input }));
vi.mock('@/lib/supabase/my-presets', () => ({ listMyRoles: vi.fn(async () => [REFEREE, { ...REFEREE, id: 'cm9', name: 'Archived role', archived_at: '2026-12-01T00:00:00Z' }]) }));
vi.mock('@/lib/supabase/custom-modes', () => ({
  listCustomModes: vi.fn(async () => [REFEREE]),
  createCustomMode: (input: { name: string; preamble: string; tone: string }, userId: string) => createCustomMode(input, userId),
}));

const PROJECT = { id: 'p1', user_id: 'u1', title: 'Regge', objective: 'Referee the proof.', audience: '', constraints: '', output_format: '', mode: 'architect', model: 'm', stage: 'objective' } as unknown as Project;
const HEAD = { id: 'v1', version_number: 1, content: '# Objective\n\nReferee the 1-to-5 Hessian proof.' } as unknown as ArtifactVersion;

function panel() {
  render(
    <ChatPanel
      project={PROJECT}
      stageMode="analyst"
      stageRole={{ name: 'Analyst', chosenBy: 'stage' }}
      stageId="objective"
      stageLabel="Objective"
      content={HEAD.content}
      headVersion={HEAD}
      appendStageVersion={vi.fn(async () => undefined)}
    />
  );
}

async function ask(text: string) {
  const user = userEvent.setup();
  await user.type(screen.getByLabelText('Ask a question'), text);
  await user.click(screen.getByRole('button', { name: 'Ask' }));
  await waitFor(() => expect(chatMessage).toHaveBeenCalledTimes(chatMessage.mock.calls.length));
}

const sentMode = (n: number) => (chatMessage.mock.calls[n][0] as { inputs: Record<string, unknown> }).inputs;

beforeEach(() => {
  vi.clearAllMocks();
  saved.length = 0;
  sessionStorage.clear();
  chatMessage.mockResolvedValue({ assistant_message: { content: 'Step 3 does not follow.' } });
});

describe('a role for the side chat (L-481)', () => {
  it('says the stage\'s role; a Critic picked for the next question is sent once, then the stage\'s again', async () => {
    const user = userEvent.setup();
    panel();
    expect(screen.getByText(/Thinking as Analyst/)).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Change' }));
    await user.click(screen.getByRole('button', { name: 'Critic' }));
    expect(screen.getByText(/Thinking as Critic/)).toBeTruthy();

    await ask('Is step 3 sound?');
    await waitFor(() => expect(chatMessage).toHaveBeenCalledTimes(1));
    expect(sentMode(0).mode).toBe('critic');
    await waitFor(() => expect(screen.getByText(/Thinking as Analyst/)).toBeTruthy());
    expect(saved.find((m) => m.role === 'assistant')?.thinking_as).toBe('Critic');
    await screen.findByText('as Critic');

    await ask('And step 4?');
    await waitFor(() => expect(chatMessage).toHaveBeenCalledTimes(2));
    expect(sentMode(1).mode).toBe('analyst');
    // The project itself is never changed by a role.
    expect(PROJECT.mode).toBe('architect');
  });

  it('the user\'s own role, for the conversation, is sent as a persona and stays', async () => {
    const user = userEvent.setup();
    panel();
    await user.click(screen.getByRole('button', { name: 'Change' }));
    await user.click(screen.getByRole('radio', { name: 'For this conversation' }));
    await user.click(await screen.findByRole('button', { name: 'Mathematical Referee' }));
    await ask('Referee step 3.');
    await waitFor(() => expect(chatMessage).toHaveBeenCalledTimes(1));
    expect(sentMode(0)).toMatchObject({ mode: 'custom', custom_name: 'Mathematical Referee', custom_preamble: 'Check every step of a proof as a referee would.', custom_tone: 'Exact' });
    await ask('Now step 4.');
    await waitFor(() => expect(chatMessage).toHaveBeenCalledTimes(2));
    expect(sentMode(1).custom_name).toBe('Mathematical Referee');
    expect(screen.getByText(/Thinking as Mathematical Referee/)).toBeTruthy();
  });

  it('a new role is saved to the user\'s roles and used', async () => {
    const user = userEvent.setup();
    panel();
    await user.click(screen.getByRole('button', { name: 'Change' }));
    await user.click(screen.getByRole('button', { name: /New role/ }));
    await user.type(screen.getByLabelText('Name'), 'Skeptical Editor');
    await user.type(screen.getByLabelText('How it thinks'), 'Question every claim.');
    await user.click(screen.getByRole('button', { name: 'Save and use' }));
    await waitFor(() => expect(createCustomMode).toHaveBeenCalledWith({ name: 'Skeptical Editor', preamble: 'Question every claim.', tone: '' }, 'u1'));
    expect(screen.getByText(/Thinking as Skeptical Editor/)).toBeTruthy();
  });
  it('an entry added from a reply records the role that reply was thought in (L-481)', async () => {
    const user = userEvent.setup();
    const onRunAction = vi.fn<(action: unknown, role?: unknown) => Promise<void>>(async () => undefined);
    const action = { label: 'Add 1 entry to Claim ledger', kind: 'add_rows_to' as const, stage: 'Claim ledger', rows: [{ claim: 'L3 equals 7/12' }] };
    render(
      <ChatPanel
        project={PROJECT}
        stageMode="analyst"
        stageRole={{ name: 'Analyst', chosenBy: 'stage' }}
        stageId="objective"
        stageLabel="Objective"
        content={HEAD.content}
        headVersion={HEAD}
        appendStageVersion={vi.fn(async () => undefined)}
        suggestActions={vi.fn(async () => [action])}
        previewRows={() => [{ id: 'n1', added: true, title: '', lines: ['Claim: L3 equals 7/12'] }] as never}
        onRunAction={onRunAction}
      />
    );
    await user.click(screen.getByRole('button', { name: 'Change' }));
    await user.click(screen.getByRole('button', { name: 'Critic' }));
    await ask('Turn Lemma 3 into a ledger entry.');
    await user.click(await screen.findByRole('button', { name: 'Add 1 entry to Claim ledger' }));
    await user.click(await screen.findByRole('button', { name: /Add 1 entry to Claim ledger/ }));
    await waitFor(() => expect(onRunAction).toHaveBeenCalledTimes(1));
    expect(onRunAction.mock.calls[0][1]).toMatchObject({ name: 'Critic', mode: 'critic', chosen_by: 'you' });
  });
});
