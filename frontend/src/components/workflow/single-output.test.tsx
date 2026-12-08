/**
 * The single-output workflow, walked end to end through the workspace.
 *
 * This is the test that had to exist before /session could be deleted. The old
 * flow was five hand-written phase components and a 450-line store; the claim
 * this replaces it with is that the same five steps fall out of a template and
 * two renderers. A test that asserted on fixtures shaped to agree would prove
 * nothing, so everything here is real: the shipped `SINGLE_OUTPUT_V1`, the real
 * `projectState` projection over an event log the test appends to, the real
 * exit-criteria evaluation, and the real renderers. Only Supabase and the
 * model are faked, and they are faked as stores rather than as canned answers —
 * a version appended in stage three is genuinely there in stage five.
 */

import { describe, expect, it, vi, beforeEach } from 'vitest';
import { useCallback, useState } from 'react';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

// --- the fakes, declared before the component that reaches for them ---------

const events: WorkflowEvent[] = [];

const listWorkflowEvents = vi.fn(async () => events.map((e) => ({ ...e })));
const appendWorkflowEvent = vi.fn(
  async (
    projectId: string,
    userId: string,
    event: Partial<WorkflowEvent> & { type: string; stage_id: string }
  ) => {
    // The database assigns seq (a trigger); the fake does what it does.
    const seq = events.length + 1;
    events.push({
      id: `e${seq}`,
      project_id: projectId,
      user_id: userId,
      seq,
      created_at: `2026-09-07T00:00:${String(seq).padStart(2, '0')}Z`,
      to_stage_id: null,
      reason: null,
      ...event,
    } as WorkflowEvent);
  }
);

// The workspace's "From your accounts" panel asks who is signed in.
vi.mock('@/hooks/use-auth', () => ({ useAuth: () => ({ user: { id: 'u1' }, isGuest: false, loading: false }) }));
vi.mock('@/lib/supabase/workflow', () => ({
  // No newer workflow version in these tests.
  getLatestTemplate: async () => null,
  listWorkflowEvents: (...args: unknown[]) =>
    (listWorkflowEvents as unknown as (...a: unknown[]) => unknown)(...args),
  appendWorkflowEvent: (...args: unknown[]) =>
    (appendWorkflowEvent as unknown as (...a: unknown[]) => unknown)(...args),
}));

// An approving answer kept as a fact is retired by the approval it gave (L-480); the spy sees it.
const retireFact = vi.fn(async (_id: string, _reason: string) => undefined);
vi.mock('@/lib/supabase/facts', async (original) => ({
  ...(await original<typeof import('@/lib/supabase/facts')>()),
  retireFact: (id: string, reason: string) => retireFact(id, reason),
}));

vi.mock('@/lib/supabase/versions', () => ({
  getInputsUsed: vi.fn(async () => null),
  folderKeysOf: vi.fn(async () => new Map()),
  saveLongForm: vi.fn(async () => undefined),
}));

/** One model call per stage, answering with something recognisably that stage's. */
const generateStageArtifact = vi.fn(
  async (req: { stage: { id: string }; item_schema: unknown }) => ({
    content: `Generated for the ${req.stage.id} stage.`,
    items: req.item_schema
      ? [{ id: `${req.stage.id}-1`, statement: `A point raised at ${req.stage.id}.` }]
      : [],
    finish_reason: 'stop',
  })
);

vi.mock('@/lib/api/client', () => ({
  api: { generateStageArtifact: (...a: unknown[]) => generateStageArtifact(...(a as [never])) },
  ApiError: class ApiError extends Error {},
}));

// The reader beside the work loads another project; here it is a stub that
// hands a section to the side chat, so the slot's tabs are what is tested.
vi.mock('./project-reader-pane', () => ({
  ProjectReaderPane: ({ onSendToChat }: { onSendToChat: (text: string) => void }) => (
    <button type="button" onClick={() => onSendToChat('> A quoted section\n\nFrom "Other" — Draft\n\n')}>
      stub: send a section
    </button>
  ),
}));

import { WorkflowWorkspace } from './workflow-workspace';
import { SINGLE_OUTPUT_V1 } from '@/lib/workflow';
import type { WorkflowEvent } from '@/lib/workflow/types';
import type { Artifact, ArtifactVersion, Project } from '@/types/project';
import type { NewVersion } from '@/lib/supabase/versions';
import { useProjectStore, type StageBundle } from '@/stores/project-store';

// --- a project, and a store for the artifacts it grows ----------------------

function newProject(): Project {
  return {
    id: 'p1',
    user_id: 'u1',
    title: 'A memo',
    objective: '',
    audience: '',
    constraints: '',
    output_format: '',
    mode: 'architect',
    custom_name: '',
    custom_preamble: '',
    custom_tone: '',
    model: 'test/model',
    session_facts: [],
    active_stack_id: null,
    constraint_presets: [],
    format_presets: [],
    workflow: 'single_output',
    workflow_template_id: 'tpl-1',
    stage: 'input',
    status: 'active',
    manual_checks: {},
    revision: 1,
    archived_at: null,
    deleted_at: null,
    legacy_session_id: null,
    created_at: '2026-09-07T00:00:00Z',
    updated_at: '2026-09-07T00:00:00Z',
  };
}

/**
 * The workspace's Supabase side, in memory.
 *
 * Held in React state rather than a module variable so that appending a
 * version re-renders the workspace exactly as the real store does — the
 * auto-draft effect keys off the bundle map, and a mutation it never sees
 * would make the test pass for the wrong reason.
 */
function Harness({ template = SINGLE_OUTPUT_V1 }: { template?: typeof SINGLE_OUTPUT_V1 }) {
  const [project, setProject] = useState<Project>(newProject);
  const [bundles, setBundles] = useState<Record<string, StageBundle>>({});
  const [nonce, setNonce] = useState(0);

  const onPatchProject = useCallback(
    (patch: Partial<Project>) => setProject((p) => ({ ...p, ...patch })),
    []
  );

  const ensureStageArtifact = useCallback(async (stageId: string, name: string) => {
    const artifact: Artifact = {
      id: `a-${stageId}`,
      user_id: 'u1',
      project_id: 'p1',
      kind: 'output',
      name,
      stage_id: stageId,
      summary: null,
      current_version_id: null,
      version_count: 0,
      long_form: null,
      created_at: '2026-09-07T00:00:00Z',
      updated_at: '2026-09-07T00:00:00Z',
    } as Artifact;
    setBundles((b) => (b[stageId] ? b : { ...b, [stageId]: { artifact, versions: [] } }));
    return artifact;
  }, []);

  const appendStageVersion = useCallback(
    async (stageId: string, name: string, version: NewVersion) => {
      const artifact = await ensureStageArtifact(stageId, name);
      let created: ArtifactVersion;
      setBundles((b) => {
        const held = b[stageId] ?? { artifact, versions: [] };
        created = {
          id: `${stageId}-v${held.versions.length + 1}`,
          user_id: 'u1',
          project_id: 'p1',
          artifact_id: artifact.id,
          version_number: held.versions.length + 1,
          parent_version_id: held.versions.at(-1)?.id ?? null,
          instruction: '',
          system_prompt: '',
          restored_from_version_id: null,
          user_rating: null,
          continuity_snapshot: null,
          created_at: '2026-09-07T00:00:00Z',
          ...version,
        } as ArtifactVersion;
        return {
          ...b,
          [stageId]: { artifact: held.artifact, versions: [...held.versions, created] },
        };
      });
      setNonce((n) => n + 1);
      return created!;
    },
    [ensureStageArtifact]
  );

  return (
    <WorkflowWorkspace
      key={nonce === -1 ? 'never' : 'stable'}
      project={project}
      artifact={null}
      versions={[]}
      stages={bundles}
      template={{ ...template, id: 'tpl-1' } as never}
      onPatchProject={onPatchProject}
      appendStageVersion={appendStageVersion}
      restoreStageVersion={async () => {}}
      setStageSummary={async () => {}}
      ensureStageArtifact={ensureStageArtifact}
      onReload={() => {}}
    />
  );
}

/** The transition bar, which is the only place a stage can be left from. */
function transitionBar() {
  return screen.getByRole('group', { name: 'Stage actions' });
}

/**
 * Move on. Since PM-06 the move is the primary button only when it is the
 * suggested next step; otherwise it is under "More".
 */
async function advance(user: ReturnType<typeof userEvent.setup>) {
  const direct = within(transitionBar()).queryByRole('button', { name: /^(Continue to|Finish)/ });
  if (direct) {
    await user.click(direct);
    return;
  }
  await user.click(within(transitionBar()).getByRole('button', { name: /^More/ }));
  await user.click(screen.getByRole('menuitem', { name: /^(Continue to|Finish)/ }));
}

beforeEach(() => {
  events.length = 0;
  vi.clearAllMocks();
  // The workspace reads the event log from the project store and writes
  // through it (A4); the store's writer needs an open project, and reads the
  // same fake table the mocked module serves.
  useProjectStore.setState({ projectId: 'p1', project: newProject(), events: [] });
});

describe('the single-output workflow walks its five stages in the workspace', () => {
  it('carries a project from a blank objective to a finished output', async () => {
    const user = userEvent.setup();
    render(<Harness />);

    // --- 1. Input -----------------------------------------------------------
    // The objective editor is the one thing the legacy Input phase had that the
    // workspace did not; without it this blocking criterion could never be met.
    expect(await screen.findByRole('heading', { name: /Objective and setup/ })).toBeInTheDocument();
    expect(screen.getByText('Objective is stated')).toBeInTheDocument();
    expect(within(transitionBar()).getByText(/1 item outstanding/)).toBeInTheDocument();

    await user.type(
      screen.getByLabelText('Objective'),
      'Explain the migration to the board.'
    );

    await waitFor(() =>
      expect(within(transitionBar()).getByText(/Ready to move on/)).toBeInTheDocument()
    );

    // "No stage opens blank": entering Input drafted something to react to.
    await waitFor(() =>
      expect(screen.getByText(/Generated for the input stage/)).toBeInTheDocument()
    );

    await advance(user);

    // --- 2. Review ----------------------------------------------------------
    expect(await screen.findByRole('heading', { name: /Review the plan/ })).toBeInTheDocument();
    // The full setup panel belongs to the stage that asks for it; every other
    // stage carries the project brief, collapsed to one line (PM-10).
    expect(screen.queryByRole('region', { name: 'Project setup' })).not.toBeInTheDocument();
    expect(screen.getByText('Project brief')).toBeInTheDocument();

    await user.click(screen.getByRole('checkbox', { name: /I have read the plan and it asks for what I want/ }));
    await advance(user);

    // --- 3. Output ----------------------------------------------------------
    expect(await screen.findByRole('heading', { name: /Output and evaluation/ })).toBeInTheDocument();

    // The stage's own auto-draft satisfies its blocking `artifact_non_empty`
    // criterion — nothing in the test writes the artifact by hand.
    await waitFor(() =>
      expect(screen.getByText(/Generated for the output stage/)).toBeInTheDocument()
    );
    await waitFor(() =>
      expect(within(transitionBar()).getByText(/Ready to move on/)).toBeInTheDocument()
    );

    await advance(user);

    // --- 4. Realign — offered every time, taken only when it is needed -------
    expect(await screen.findByRole('heading', { name: /Realignment/ })).toBeInTheDocument();
    await user.click(within(transitionBar()).getByRole('button', { name: /^More/ }));
    await user.click(screen.getByRole('menuitem', { name: 'Skip this stage' }));
    await user.click(screen.getByRole('button', { name: 'Alignment and drift are already good' }));
    await user.click(screen.getByRole('button', { name: /^Skip stage$/ }));

    // --- 5. Summary ---------------------------------------------------------
    expect(await screen.findByRole('heading', { name: /Final review/ })).toBeInTheDocument();
    await user.click(screen.getByRole('checkbox', { name: /I accept this output as finished/ }));
    await advance(user);

    // PM-14: Finish first says what is being finished — the deliverable is the
    // question, not whether every box is ticked.
    const summary = await screen.findByRole('region', { name: 'Finish the project' });
    expect(summary).toHaveTextContent(/The deliverable \(Output\) is done/);
    // 6 Oct: the review's finding is still unresolved, so finishing names it.
    // 8 Oct (C3): Summary's table says its rows are optional and this one says
    // nothing is missing, so it is listed as optional and needs no reason.
    expect(within(summary).getByRole('group', { name: 'Optional, left as they are' })).toHaveTextContent(
      'Summary: 1 optional finding not yet accepted or rejected'
    );
    await user.click(within(summary).getByRole('button', { name: 'Finish project' }));

    // PM-03: Finish used to record the stage and change nothing else, so the
    // button looked dead. Now the project says it is done, and can be reopened.
    expect(await screen.findByText('This project is finished')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Finish$/ })).not.toBeInTheDocument();

    // The event log is the record, and it is the log the walk actually wrote.
    // PM-13: stages whose requirements were met are marked complete (with
    // their version as evidence where they have one); finishing the project is
    // its own event.
    // Each approval ticked on the way is recorded on its version too (L-377).
    expect(events.filter((e) => e.type === 'approval_given').length).toBeGreaterThan(0);
    expect(events.filter((e) => e.type !== 'approval_given').map((e) => [e.type, e.stage_id])).toEqual([
      ['stage_marked_complete', 'input'],
      ['stage_marked_complete', 'review'],
      ['stage_marked_complete', 'output'],
      ['stage_skipped', 'realign'],
      ['stage_marked_complete', 'summary'],
      ['project_finalized', 'summary'],
    ]);
    expect(events.find((e) => e.stage_id === 'output')!.payload).toHaveProperty('evidence_version_id');
    expect(events.find((e) => e.type === 'stage_skipped')!.reason).toBe(
      'Alignment and drift are already good'
    );

    // And the output survived the walk: browsing back to it shows the artifact.
    await user.click(screen.getByRole('button', { name: /Output/ }));
    expect(await screen.findByText(/Generated for the output stage/)).toBeInTheDocument();
  }, 30000);

  it('says so when a transition fails, instead of looking like a dead button', async () => {
    // PM-03's other half: the insert that failed was never reported, because the
    // bar did not await it and the workspace had no catch.
    const user = userEvent.setup();
    render(<Harness />);
    await user.type(await screen.findByLabelText('Objective'), 'Explain the migration.');
    await waitFor(() =>
      expect(within(transitionBar()).getByText(/Ready to move on/)).toBeInTheDocument()
    );

    appendWorkflowEvent.mockRejectedValueOnce(new Error('duplicate key value violates unique constraint'));
    await advance(user);

    expect(await screen.findByRole('alert')).toHaveTextContent(/didn't go through.*Nothing was changed/);
    expect(events).toHaveLength(0);

    // And trying again works: the failure left nothing half-written.
    await advance(user);
    await waitFor(() => expect(events.map((e) => e.type)).toEqual(['stage_marked_complete']));
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  }, 30000);

  it('opens an imported project where its cursor says it got to', async () => {
    // Every project migrated from /session has a `projects.stage` and no
    // events. Starting them at stage one would file a finished output behind a
    // rail entry the user has no reason to click.
    render(<Harness />);
    expect(await screen.findByRole('heading', { name: /Objective and setup/ })).toBeInTheDocument();

    const { projectState, getStage } = await import('@/lib/workflow/engine');
    const resumed = projectState(SINGLE_OUTPUT_V1, [], 'summary');
    expect(resumed.current_stage_id).toBe('summary');
    // The cursor is all we know, so it is all we assert: nothing is back-filled
    // as complete.
    expect(resumed.stages.output?.status ?? 'not_started').toBe('not_started');
    expect(getStage(SINGLE_OUTPUT_V1, resumed.current_stage_id)!.renderer).toBe('review');
  });
});

describe('another project beside this one (client feedback, 21 Oct, email 4)', () => {
  it('reads in the chat\'s slot without unmounting the chat, and a quoted section lands in the composer unsent', async () => {
    const user = userEvent.setup();
    window.sessionStorage.clear();
    render(<Harness />);
    await screen.findByRole('heading', { name: /Objective and setup/ });

    const chatSlot = screen.getByTestId('chat-slot');
    const composer = within(chatSlot).getByRole('textbox');
    await user.type(composer, 'my half-typed question');

    await user.click(screen.getByRole('button', { name: 'Open another project' }));
    expect(screen.getByRole('tab', { name: /Reading/ })).toHaveAttribute('aria-selected', 'true');
    // Hidden, not gone: the draft is still there.
    expect(screen.getByTestId('chat-slot')).toHaveClass('hidden');
    expect(within(screen.getByTestId('chat-slot')).getByRole('textbox')).toHaveValue('my half-typed question');

    const callsBefore = generateStageArtifact.mock.calls.length;
    await user.click(screen.getByRole('button', { name: 'stub: send a section' }));
    expect(screen.getByRole('tab', { name: /Side chat/ })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByTestId('chat-slot')).not.toHaveClass('hidden');
    const value = (within(screen.getByTestId('chat-slot')).getByRole('textbox') as HTMLTextAreaElement).value;
    expect(value).toContain('my half-typed question');
    expect(value).toContain('> A quoted section');
    expect(value).toContain('From "Other" — Draft');
    // Put in the composer, not sent: nothing was asked of the model.
    expect(generateStageArtifact.mock.calls.length).toBe(callsBefore);
    expect(JSON.parse(window.sessionStorage.getItem('pm.reader.p1') ?? '{}')).toMatchObject({ open: true, tab: 'chat' });
  });
});


describe('an approving answer kept as a fact is retired by the approval it gave (8 Dec hand pass)', () => {
  it('reads the facts the store keeps beside the project', async () => {
    const user = userEvent.setup();
    const asked = 'Shall I mark the summary done? It needs your approval: I accept this output as finished.';
    // A Willow rebuild: "I approve v2 (11:45 a.m.) for the final handoff" was kept as a fact before L-480, and the
    // approval it gave, ticked later, left it live: the facts were read from the stored project, which has none.
    useProjectStore.setState({
      facts: [{
        id: 'f-old', project_id: 'p1', user_id: 'u1', statement: `Decided by the user — asked "${asked}", answered: I approve the summary, I accept this output as finished`,
        kind: 'decision', source_ref: { via: 'go answer', question: asked, stage_id: 'summary' }, created_at: '2026-12-08T01:01:00Z', retired_at: null,
      } as never],
    });
    render(<Harness />);
    await user.type(await screen.findByLabelText('Objective'), 'Explain the migration to the board.');
    await waitFor(() => expect(within(transitionBar()).getByText(/Ready to move on/)).toBeInTheDocument());
    await waitFor(() => expect(screen.getByText(/Generated for the input stage/)).toBeInTheDocument());
    await advance(user);
    await user.click(await screen.findByRole('checkbox', { name: /I have read the plan and it asks for what I want/ }));
    await advance(user);
    expect(await screen.findByRole('heading', { name: /Output and evaluation/ })).toBeInTheDocument();
    await waitFor(() => expect(within(transitionBar()).getByText(/Ready to move on/)).toBeInTheDocument());
    await advance(user);
    await user.click(within(transitionBar()).getByRole('button', { name: /^More/ }));
    await user.click(screen.getByRole('menuitem', { name: 'Skip this stage' }));
    await user.click(screen.getByRole('button', { name: 'Alignment and drift are already good' }));
    await user.click(screen.getByRole('button', { name: /^Skip stage$/ }));
    expect(await screen.findByRole('heading', { name: /Final review/ })).toBeInTheDocument();
    expect(retireFact).not.toHaveBeenCalled();
    await user.click(screen.getByRole('checkbox', { name: /I accept this output as finished/ }));
    await waitFor(() => expect(events.some((e) => e.type === 'approval_given' && e.stage_id === 'summary')).toBe(true));
    await waitFor(() => expect(retireFact).toHaveBeenCalledWith('f-old', expect.stringMatching(/^Replaced by your approval of .+ v\d+\.$/)));
  });
});
