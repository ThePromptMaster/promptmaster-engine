/**
 * Go mode's persistence (B1). Every step is written BEFORE its action runs
 * and closed after, so a refresh mid-step finds it and never replays it.
 * The database enforces what the client cannot be trusted with: authorization
 * for Checkpoint / Autonomous, one running run per project, final terminal
 * states, and honest execution labels.
 */
import { createClient } from './client';
import type {
  AgentRun,
  AgentRunStatus,
  AgentStep,
  AgentStepStatus,
  BlockKind,
  ExecutionLabel,
  ExecutionPolicy,
  SandboxRun,
} from '@/types/agent';
import { noteServerTime, serverNow } from './server-clock';

export async function createAgentRun(args: {
  projectId: string;
  userId: string;
  policy: ExecutionPolicy;
  authorizationId: string | null;
  budgetSteps: number;
  leaseHolder: string;
  /** The used-up run this one continues (B4). */
  continuesRunId?: string | null;
  /** The loop started this window itself; the database counts these against the authorization. */
  autoContinued?: boolean;
}): Promise<AgentRun> {
  const { data, error } = await createClient()
    .from('agent_runs')
    .insert({
      project_id: args.projectId,
      user_id: args.userId,
      policy: args.policy,
      authorization_id: args.authorizationId,
      budget_steps: args.budgetSteps,
      lease_holder: args.leaseHolder,
      heartbeat_at: new Date().toISOString(),
      continues_run_id: args.continuesRunId ?? null,
      ...(args.autoContinued ? { auto_continued: true } : {}),
    })
    .select('*')
    .single();
  if (error) throw error;
  return data as AgentRun;
}

/** One run as the database has it now (18 Nov: a loop told its run had ended reads why). */
export async function getAgentRun(runId: string): Promise<AgentRun | null> {
  const { data, error } = await createClient().from('agent_runs').select('*').eq('id', runId).maybeSingle();
  if (error) throw error;
  return (data as AgentRun | null) ?? null;
}

/** The project's live run, if any — what a refreshed tab resumes. */
export async function getLiveAgentRun(projectId: string): Promise<AgentRun | null> {
  const { data, error } = await createClient()
    .from('agent_runs')
    .select('*')
    .eq('project_id', projectId)
    .in('status', ['running', 'awaiting_decision', 'blocked'])
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) throw error;
  return (data as AgentRun | null) ?? null;
}

export async function updateAgentRun(
  runId: string,
  patch: Partial<Pick<AgentRun, 'status' | 'stop_reason' | 'steps_used' | 'cost_usd' | 'lease_holder' | 'heartbeat_at' | 'ended_at' | 'needs'>>
): Promise<void> {
  const { error } = await createClient().from('agent_runs').update(patch).eq('id', runId);
  if (error) throw error;
}

export async function endAgentRun(runId: string, status: AgentRunStatus, reason: string, needs: AgentRun['needs'] = null): Promise<void> {
  await updateAgentRun(runId, { status, stop_reason: reason, ended_at: new Date().toISOString(), needs });
}

export async function listAgentSteps(runId: string): Promise<AgentStep[]> {
  const { data, error } = await createClient().from('agent_steps').select('*').eq('run_id', runId).order('idx');
  if (error) throw error;
  return (data ?? []) as AgentStep[];
}

/**
 * The steps of the windows this run continues, oldest first — so a reload, or
 * a new day, does not lose what the earlier windows did. At most `maxRuns`
 * windows back: the planner is shown the recent ones, and the project's
 * decisions reach it another way (lib/agent/memory.ts).
 */
export async function listChainSteps(run: Pick<AgentRun, 'continues_run_id'>, maxRuns = 4): Promise<AgentStep[]> {
  const windows: AgentStep[][] = [];
  let parentId = run.continues_run_id;
  for (let i = 0; i < maxRuns && parentId; i += 1) {
    const { data, error } = await createClient().from('agent_runs').select('id, continues_run_id').eq('id', parentId).maybeSingle();
    if (error || !data) break;
    windows.unshift(await listAgentSteps(data.id as string));
    parentId = (data.continues_run_id as string | null) ?? null;
  }
  return windows.flat();
}

/** What the windows before this run cost: `cost_usd` is per window, and a run's story is all of them. */
export async function earlierWindowsCost(run: Pick<AgentRun, 'continues_run_id'>, maxRuns = 4): Promise<number> {
  let total = 0;
  let parentId = run.continues_run_id;
  for (let i = 0; i < maxRuns && parentId; i += 1) {
    const { data, error } = await createClient().from('agent_runs').select('cost_usd, continues_run_id').eq('id', parentId).maybeSingle();
    if (error || !data) break;
    const cost = Number(data.cost_usd);
    if (Number.isFinite(cost)) total += cost;
    parentId = (data.continues_run_id as string | null) ?? null;
  }
  return total;
}

export async function startAgentStep(step: {
  runId: string;
  userId: string;
  projectId: string;
  idx: number;
  stageId: string;
  mode: string;
  actionKey: string;
  params: Record<string, unknown>;
  rationale: string;
  expectedOutcome: string;
  needsDecision: boolean;
  decisionQuestion: string | null;
}): Promise<AgentStep> {
  const sent = Date.now();
  const { data, error } = await createClient()
    .from('agent_steps')
    .insert({
      run_id: step.runId,
      user_id: step.userId,
      project_id: step.projectId,
      idx: step.idx,
      stage_id: step.stageId,
      mode: step.mode,
      action_key: step.actionKey,
      params: step.params,
      rationale: step.rationale,
      expected_outcome: step.expectedOutcome,
      needs_decision: step.needsDecision,
      decision_question: step.decisionQuestion,
    })
    .select('*')
    .single();
  if (error) throw error;
  // The database stamped `started_at`: that is its clock, read against this device's.
  noteServerTime((data as AgentStep).started_at, sent, Date.now());
  return data as AgentStep;
}

export async function finishAgentStep(
  stepId: string,
  outcome: {
    status: Exclude<AgentStepStatus, 'running'>;
    label: ExecutionLabel | null;
    output?: string;
    blockKind?: BlockKind | null;
    toolsUsed?: string[];
    changes?: AgentStep['changes'];
    params?: Record<string, unknown>;
    costUsd?: number | null;
  }
): Promise<AgentStep> {
  const { data, error } = await createClient()
    .from('agent_steps')
    .update({
      status: outcome.status,
      execution_label: outcome.label,
      output: outcome.output ?? '',
      block_kind: outcome.blockKind ?? null,
      tools_used: outcome.toolsUsed ?? [],
      changes: outcome.changes ?? {},
      ...(outcome.params ? { params: outcome.params } : {}),
      cost_usd: outcome.costUsd ?? null,
      // On the database's clock, like the start and like every version it is compared with.
      finished_at: serverNow(),
    })
    .eq('id', stepId)
    .select('*')
    .single();
  if (error) throw error;
  return data as AgentStep;
}

export async function getSandboxRun(id: string): Promise<SandboxRun | null> {
  const { data, error } = await createClient().from('sandbox_runs').select('*').eq('id', id).maybeSingle();
  if (error) throw error;
  return (data as SandboxRun | null) ?? null;
}

/** The ids of the project's sandbox runs that ran to a clean exit (L-118). */
export async function listCleanRunIds(projectId: string): Promise<string[]> {
  const { data, error } = await createClient()
    .from('sandbox_runs')
    .select('id')
    .eq('project_id', projectId)
    .eq('status', 'ok')
    .eq('exit_code', 0)
    .eq('timed_out', false);
  if (error) throw error;
  return ((data ?? []) as { id: string }[]).map((r) => r.id);
}

/**
 * The project's runs that executed, numbered oldest first, the newest forty (L-508): what every writer and check is
 * told Go ran. The opening of each script and up to 6,000 characters of what it printed.
 */
export async function listRunRecords(projectId: string, limit = 40): Promise<import('@/lib/data/runs-for-request').RunRecord[]> {
  const { data, error, count } = await createClient()
    .from('sandbox_runs')
    .select('id, created_at, exit_code, status, timed_out, code, stdout, agent_steps(stage_id)', { count: 'exact' })
    .eq('project_id', projectId)
    .or('exit_code.not.is.null,timed_out.eq.true')
    .order('created_at', { ascending: false })
    .limit(limit);
  if (error) throw error;
  const rows = (data ?? []) as unknown as { id: string; created_at: string; exit_code: number | null; status: string; timed_out: boolean; code: string; stdout: string; agent_steps: { stage_id: string } | { stage_id: string }[] | null }[];
  const total = count ?? rows.length;
  return rows.map((r, i) => {
    const step = Array.isArray(r.agent_steps) ? r.agent_steps[0] : r.agent_steps;
    return {
      id: r.id, number: total - i, stage_id: step?.stage_id ?? '', created_at: r.created_at, exit_code: r.exit_code,
      status: r.status, timed_out: r.timed_out, code: (r.code ?? '').slice(0, 600), stdout: (r.stdout ?? '').slice(0, 6_000),
    };
  }).reverse();
}

/**
 * What the project's latest clean runs printed, newest first, for the next
 * script to build on: a script sees only /data, so a value an earlier run
 * printed read as missing data (26 Oct, connective constant). Ten, as many
 * as one Go run may make (SANDBOX_MAX_PER_RUN), so a computation split over
 * a whole run can be put back together.
 */
export async function listRecentRunOutputs(projectId: string, limit = 10): Promise<{ when: string; stdout: string }[]> {
  const { data, error } = await createClient()
    .from('sandbox_runs')
    .select('created_at, stdout')
    .eq('project_id', projectId)
    .eq('status', 'ok')
    .eq('exit_code', 0)
    .eq('timed_out', false)
    .order('created_at', { ascending: false })
    .limit(limit);
  if (error) throw error;
  return ((data ?? []) as { created_at: string; stdout: string }[])
    .filter((r) => r.stdout.trim())
    .map((r) => ({ when: r.created_at.slice(0, 16).replace('T', ' '), stdout: r.stdout.slice(0, 6_000) }));
}

/** Park a step for the user's approval, or pick it back up after it. */
export async function setAgentStepStatus(stepId: string, status: 'awaiting_decision' | 'running'): Promise<void> {
  const { error } = await createClient().from('agent_steps').update({ status }).eq('id', stepId);
  if (error) throw error;
}

/** The project's most recent run, finished or not — what reopening the page shows. */
export async function getLatestAgentRun(projectId: string): Promise<AgentRun | null> {
  const { data, error } = await createClient()
    .from('agent_runs')
    .select('*')
    .eq('project_id', projectId)
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) throw error;
  return (data as AgentRun | null) ?? null;
}

/**
 * The further windows an authorization still allows without asking (13 Oct):
 * the number authorised, less the windows already started on their own. Read
 * from the record, so a reload does not forget what the user authorised.
 */
export async function autoWindowsLeft(run: Pick<AgentRun, 'authorization_id' | 'policy'>): Promise<number> {
  if (run.policy !== 'autonomous' || !run.authorization_id) return 0;
  const supabase = createClient();
  const { data: rec, error } = await supabase.from('recommendations').select('scope').eq('id', run.authorization_id).maybeSingle();
  if (error || !rec) return 0;
  const allowed = Number((rec.scope as { auto_continue_windows?: unknown } | null)?.auto_continue_windows ?? 0);
  if (!Number.isFinite(allowed) || allowed <= 0) return 0;
  const { count } = await supabase
    .from('agent_runs')
    .select('id', { count: 'exact', head: true })
    .eq('authorization_id', run.authorization_id)
    .eq('auto_continued', true);
  return Math.max(0, allowed - (count ?? 0));
}

/**
 * Where Go's runs stopped for the user or got stuck, oldest first (L-377): the timeline says so, so
 * the next person can see why work paused without opening the Go panel.
 */
export async function listRunStops(projectId: string, limit = 40): Promise<{ at: string; status: string; reason: string }[]> {
  const { data, error } = await createClient()
    .from('agent_runs')
    .select('status, stop_reason, ended_at, created_at')
    .eq('project_id', projectId)
    .in('status', ['awaiting_decision', 'blocked', 'failed'])
    .order('created_at', { ascending: false })
    .limit(limit);
  if (error) throw error;
  return ((data ?? []) as { status: string; stop_reason: string | null; ended_at: string | null; created_at: string }[])
    .filter((r) => (r.stop_reason ?? '').trim())
    .map((r) => ({ at: r.ended_at ?? r.created_at, status: r.status, reason: r.stop_reason ?? '' }))
    .reverse();
}
