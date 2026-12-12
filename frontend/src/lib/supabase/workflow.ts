import { createClient } from './client';
import { dbError } from './errors';
import { OBJECTIVE_CHANGES, objectiveUnmet } from '@/lib/workflow/objective';
import type { StageDefinition, WorkflowEvent, WorkflowTemplate } from '@/lib/workflow/types';
import { liveEvents } from '@/lib/workflow/engine';

interface TemplateRow {
  id: string;
  key: string;
  version: number;
  name: string;
  description: string;
  definition: {
    outline_stage: WorkflowTemplate['outline_stage'];
    derived_outline?: WorkflowTemplate['derived_outline'];
    nouns?: WorkflowTemplate['nouns'];
    inquiry?: boolean;
    execution?: WorkflowTemplate['execution'];
    fixed_stages?: boolean;
    used_as_is?: boolean;
    stages: StageDefinition[];
  };
}

export function toTemplate(row: TemplateRow): WorkflowTemplate & { id: string } {
  return {
    id: row.id,
    key: row.key,
    version: row.version,
    name: row.name,
    description: row.description,
    outline_stage: row.definition.outline_stage,
    derived_outline: row.definition.derived_outline,
    ...(row.definition.nouns ? { nouns: row.definition.nouns } : {}),
    ...(row.definition.inquiry ? { inquiry: true } : {}),
    ...(row.definition.execution ? { execution: row.definition.execution } : {}),
    ...(row.definition.fixed_stages ? { fixed_stages: true } : {}),
    ...(row.definition.used_as_is ? { used_as_is: true } : {}),
    stages: row.definition.stages,
  };
}

/**
 * What a template's row holds besides its columns. Every field a reader uses
 * has to be here and in `toTemplate`: until 6 Nov `execution` was in neither,
 * so the success criterion set when a workflow was designed was gone as soon as
 * the project pinned it, and neither Go's planner nor its objective check saw it.
 */
export function definitionOf(template: WorkflowTemplate): TemplateRow['definition'] {
  return {
    outline_stage: template.outline_stage,
    // A copy of a workflow that derives its outline keeps how (24 Nov, folder copies).
    ...(template.derived_outline ? { derived_outline: template.derived_outline } : {}),
    ...(template.nouns ? { nouns: template.nouns } : {}),
    ...(template.inquiry ? { inquiry: true } : {}),
    ...(template.execution ? { execution: template.execution } : {}),
    ...(template.fixed_stages ? { fixed_stages: true } : {}),
    ...(template.used_as_is ? { used_as_is: true } : {}),
    stages: template.stages,
  };
}

const TEMPLATE_COLUMNS = 'id, key, version, name, description, definition';

/**
 * Load the exact template version a project pinned.
 *
 * Deliberately by id, not by key: a project must keep running the workflow it
 * started on even after an administrator publishes a revision, or a book
 * halfway through drafting would have its stages change underneath it.
 */
export async function getTemplateById(
  id: string
): Promise<(WorkflowTemplate & { id: string }) | null> {
  const supabase = createClient();
  const { data, error, status } = await supabase
    .from('workflow_templates')
    .select(TEMPLATE_COLUMNS)
    .eq('id', id)
    .maybeSingle();

  if (error) throw dbError(error, status);
  return data ? toTemplate(data as unknown as TemplateRow) : null;
}

/**
 * The names the project list shows for the templates its projects pin, with
 * each stage's short label. By id, with no listed or status filter: a workflow
 * designed for one project is unlisted, and one may since have been archived,
 * and both still need a name rather than their `custom_` key (28 Oct).
 */
export async function templateNamesById(
  ids: readonly string[]
): Promise<Map<string, { name: string; stages: Record<string, string> }>> {
  const unique = [...new Set(ids)];
  if (!unique.length) return new Map();
  const supabase = createClient();
  const { data, error, status } = await supabase
    .from('workflow_templates')
    .select('id, name, stages:definition->stages')
    .in('id', unique);
  if (error) throw dbError(error, status);
  return new Map(
    ((data ?? []) as unknown as { id: string; name: string; stages: StageDefinition[] | null }[]).map((row) => [
      row.id,
      {
        name: row.name,
        stages: Object.fromEntries((row.stages ?? []).map((s) => [s.id, s.short_label || s.label])),
      },
    ])
  );
}

/** Latest published version of a template. Used when starting a new project. */
export async function getLatestTemplate(
  key: string
): Promise<(WorkflowTemplate & { id: string }) | null> {
  const supabase = createClient();
  const { data, error, status } = await supabase
    .from('workflow_templates')
    .select(TEMPLATE_COLUMNS)
    .eq('key', key)
    .eq('status', 'published')
    .order('version', { ascending: false })
    .limit(1)
    .maybeSingle();

  if (error) throw dbError(error, status);
  return data ? toTemplate(data as unknown as TemplateRow) : null;
}

/**
 * Keep only the highest version of each template key, in first-seen key order.
 *
 * Every revision is a new published row, so without this the picker listed
 * Book v1 beside Book v2 — and defaulted a new project onto whichever came
 * first, which was the stale one.
 */
export function latestPerKey<T extends { key: string; version: number }>(rows: T[]): T[] {
  const latest = new Map<string, T>();
  for (const row of rows) {
    const held = latest.get(row.key);
    if (!held || row.version > held.version) latest.set(row.key, row);
  }
  return [...latest.values()];
}

/**
 * Publish a workflow the user designed (3 Oct call). Inserted published and
 * never changed afterwards, exactly like a system template; RLS admits only
 * the user's own `custom_` keys. Validate it first (`validateTemplate`).
 */
export async function publishUserTemplate(
  template: WorkflowTemplate,
  ownerId: string,
  /** `listed: false` — designed for one project, not offered on the start screen (24 Oct). */
  { listed = true, copiedFromId = null }: { listed?: boolean; /** The version a copy was made from (24 Nov). */ copiedFromId?: string | null } = {}
): Promise<WorkflowTemplate & { id: string }> {
  const supabase = createClient();
  const { data, error, status } = await supabase
    .from('workflow_templates')
    .insert({
      key: template.key,
      version: template.version,
      name: template.name,
      description: template.description,
      definition: definitionOf(template),
      status: 'published',
      listed,
      is_system: false,
      owner_id: ownerId,
      ...(copiedFromId ? { copied_from_id: copiedFromId } : {}),
      published_at: new Date().toISOString(),
    })
    .select(TEMPLATE_COLUMNS)
    .single();
  if (error) throw dbError(error, status);
  return toTemplate(data as unknown as TemplateRow);
}

/**
 * The latest published version of every template the start screen offers.
 * A preset the user removed from the list (archived) or a workflow designed
 * for one project and not saved as a preset (`listed = false`) is not offered
 * (Sean, 23 Oct: "the number of my workflow presets are getting outrageous").
 */
export async function listTemplates(): Promise<(WorkflowTemplate & { id: string })[]> {
  const supabase = createClient();
  const { data, error, status } = await supabase
    .from('workflow_templates')
    .select(TEMPLATE_COLUMNS)
    .eq('status', 'published')
    .eq('listed', true)
    .order('key')
    .order('version', { ascending: false });

  if (error) throw dbError(error, status);
  return latestPerKey(((data ?? []) as unknown as TemplateRow[]).map(toTemplate));
}

/** The user's presets removed from the list, latest version of each, to put back. */
export async function listRemovedTemplates(): Promise<(WorkflowTemplate & { id: string })[]> {
  const supabase = createClient();
  const { data, error, status } = await supabase
    .from('workflow_templates')
    .select(TEMPLATE_COLUMNS)
    .eq('status', 'archived')
    .eq('is_system', false)
    .order('key')
    .order('version', { ascending: false });

  if (error) throw dbError(error, status);
  return latestPerKey(((data ?? []) as unknown as TemplateRow[]).map(toTemplate));
}

/**
 * Remove a preset from the start screen, or put it back: every version of
 * the key, so an older one does not surface in its place. Nothing is deleted
 * — a project pinned to it keeps its workflow — and the database lets the
 * owner change only this (`20261113000000_workflow_template_listing.sql`).
 */
export async function setTemplateRemoved(key: string, removed: boolean): Promise<void> {
  if (!key.startsWith('custom_')) throw new Error('Only a workflow you designed can be removed from the list.');
  const supabase = createClient();
  const { error, status } = await supabase
    .from('workflow_templates')
    .update({ status: removed ? 'archived' : 'published', ...(removed ? {} : { listed: true }) })
    .eq('key', key)
    .eq('is_system', false);
  if (error) throw dbError(error, status);
}

// --- events -----------------------------------------------------------------

export interface EventRow {
  seq: number;
  type: WorkflowEvent['type'];
  stage_id: string;
  to_stage_id: string | null;
  actor: 'user' | 'system';
  reason: string | null;
  payload: Record<string, unknown> | null;
  agent_run_id?: string | null;
  created_at: string;
}

/**
 * The project's events since it last changed workflow (`liveEvents`): every
 * reader — the projection, outstanding work, Go — works on the workflow the
 * project is on now. `listAllWorkflowEvents` is the whole record.
 */
export async function listWorkflowEvents(projectId: string): Promise<WorkflowEvent[]> {
  return liveEvents(await listAllWorkflowEvents(projectId));
}

export async function listAllWorkflowEvents(projectId: string): Promise<WorkflowEvent[]> {
  const supabase = createClient();
  const { data, error, status } = await supabase
    .from('workflow_events')
    .select('seq, type, stage_id, to_stage_id, actor, reason, payload, agent_run_id, created_at')
    .eq('project_id', projectId)
    .order('seq', { ascending: true });

  if (error) throw dbError(error, status);
  return toEvents((data ?? []) as unknown as EventRow[]);
}

/** Rows of `workflow_events` as the engine reads them. */
export function toEvents(rows: readonly EventRow[]): WorkflowEvent[] {
  return rows.map((r) => ({
    type: r.type,
    stage_id: r.stage_id,
    to_stage_id: r.to_stage_id ?? undefined,
    actor: r.actor,
    reason: r.reason ?? undefined,
    payload: r.payload ?? undefined,
    ...(r.agent_run_id ? { agent_run_id: r.agent_run_id } : {}),
    created_at: r.created_at,
  }));
}

export interface NewWorkflowEvent {
  type: WorkflowEvent['type'];
  stage_id: string;
  to_stage_id?: string;
  reason?: string;
  actor?: 'user' | 'system';
  payload?: Record<string, unknown>;
  /**
   * The accepted recommendation this transition acted on — FR-02's proposal
   * boundary, now on the log that is actually read.
   *
   * Set only when the user advanced by pressing Accept on a `stage_transition`
   * recommendation, which is the one path where a model's suggestion leads to
   * a state change. The database validates it: the proposal must exist, belong
   * to this user and already be `accepted`, and `actor` must be 'user'. So an
   * unaccepted proposal cannot be cited, and a citation cannot be used to dress
   * up a system-actor transition as a user decision.
   */
  proposal_id?: string | null;
  /**
   * Go mode (B1): the agent run acting. Only with actor 'system', and only for
   * the stage moves the run's accepted policy allows — the database checks.
   */
  agent_run_id?: string | null;
}

/**
 * Append an event.
 *
 * `seq` is not sent: a BEFORE INSERT trigger assigns max+1 under a per-project
 * lock (migration 20260926000000). The browser used to allocate it from its
 * last read of the log, which collided with sections the drain had written in
 * the meantime — and that is how Finish came to do nothing (PM-03).
 */
export async function appendWorkflowEvent(
  projectId: string,
  userId: string,
  event: NewWorkflowEvent
): Promise<void> {
  const supabase = createClient();
  const { error, status } = await supabase.from('workflow_events').insert({
    project_id: projectId,
    user_id: userId,
    type: event.type,
    stage_id: event.stage_id,
    to_stage_id: event.to_stage_id ?? null,
    actor: event.actor ?? 'user',
    reason: event.reason ?? null,
    payload: event.payload ?? {},
    proposal_id: event.proposal_id ?? null,
    agent_run_id: event.agent_run_id ?? null,
  });
  if (error) throw dbError(error, status);
}


/**
 * Projects whose latest objective check said the objective is not met (7 Oct,
 * L-55): the projects list shows them as paused. One query for all of them;
 * a later "met" clears it.
 */
export async function pausedProjectIds(projectIds: readonly string[]): Promise<Set<string>> {
  if (!projectIds.length) return new Set();
  const supabase = createClient();
  // The same rule as the workspace (`objectiveUnmet`): a later change, answer
  // or new version makes a "not met" something to check again, not a pause
  // (13 Oct, Sean: a resolved blocker must clear "throughout the interface").
  const { data, error, status } = await supabase
    .from('workflow_events')
    .select('project_id, type, payload, created_at, seq')
    .in('type', ['objective_assessed', ...OBJECTIVE_CHANGES])
    .in('project_id', projectIds as string[])
    .order('seq', { ascending: true });
  if (error) throw dbError(error, status);
  const byProject = new Map<string, WorkflowEvent[]>();
  for (const row of (data ?? []) as (WorkflowEvent & { project_id: string })[]) {
    byProject.set(row.project_id, [...(byProject.get(row.project_id) ?? []), row]);
  }
  return new Set([...byProject].filter(([, events]) => objectiveUnmet(events)).map(([id]) => id));
}

/**
 * What the project list says needs someone (L-377, 29 Nov, Sean's Copper Fern and Cedar Span: "The
 * project card gave no indication approval was pending"; "A Needs attention label on the project card
 * would make the blocker discoverable before opening it"). A finished project closed with approvals
 * still to give; an open one whose latest Go run stopped for the user or got stuck, with why.
 */
export async function projectAttention(projectIds: readonly string[]): Promise<Map<string, { kind: 'closed_pending' | 'needs_attention'; why: string }>> {
  const out = new Map<string, { kind: 'closed_pending' | 'needs_attention'; why: string }>();
  if (!projectIds.length) return out;
  const supabase = createClient();
  const [{ data: events }, { data: runs }] = await Promise.all([
    supabase.from('workflow_events').select('project_id, type, payload, seq').in('type', ['project_finalized', 'project_reopened']).in('project_id', projectIds as string[]).order('seq', { ascending: true }),
    supabase.from('agent_runs').select('project_id, status, stop_reason, needs, created_at').in('project_id', projectIds as string[]).order('created_at', { ascending: false }).limit(400),
  ]);
  const last = new Map<string, { type: string; payload: Record<string, unknown> | null }>();
  for (const e of (events ?? []) as { project_id: string; type: string; payload: Record<string, unknown> | null }[]) last.set(e.project_id, e);
  for (const [id, e] of last) {
    const open = Array.isArray(e.payload?.open_approvals) ? (e.payload!.open_approvals as unknown[]).filter((x): x is string => typeof x === 'string') : [];
    if (e.type === 'project_finalized' && open.length) out.set(id, { kind: 'closed_pending', why: open.join('; ') });
  }
  type Run = { project_id: string; status: string; stop_reason: string | null; needs: Record<string, unknown> | null };
  const latest: Run[] = [];
  const seen = new Set<string>();
  for (const r of (runs ?? []) as Run[]) {
    if (seen.has(r.project_id)) continue;
    seen.add(r.project_id);
    if (out.has(r.project_id) || last.get(r.project_id)?.type === 'project_finalized') continue;
    if ((r.status === 'awaiting_decision' || r.status === 'blocked') && (r.stop_reason ?? '').trim()) latest.push(r);
  }
  // A stop for an approval the user has since given on the version Go asked about is answered: the
  // project waits only for Resume (30 Nov production pass: Copper Fern, approved on v8 by a tick, still
  // read "Needs attention").
  const asked = latest.filter((r) => r.needs?.kind === 'tick_criterion' && typeof r.needs.criterionId === 'string' && typeof r.needs.checkedVersionId === 'string');
  const given = new Map<string, Record<string, string>>();
  if (asked.length) {
    const { data: rows } = await supabase.from('projects').select('id, manual_check_versions').in('id', asked.map((r) => r.project_id));
    for (const p of (rows ?? []) as { id: string; manual_check_versions: Record<string, string> | null }[]) given.set(p.id, p.manual_check_versions ?? {});
  }
  for (const r of latest) {
    const answered = r.needs?.kind === 'tick_criterion' && given.get(r.project_id)?.[String(r.needs.criterionId)] === r.needs.checkedVersionId;
    if (!answered) out.set(r.project_id, { kind: 'needs_attention', why: (r.stop_reason ?? '').slice(0, 300) });
  }
  return out;
}
