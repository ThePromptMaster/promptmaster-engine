import { createClient } from './client';
import { dbError } from './errors';
import { getTemplateById, toEvents, type EventRow } from './workflow';
import { allStagesDone, type ApprovalsOnRecord } from '@/lib/workflow/stages-done';

/**
 * Open projects whose every stage is done (L-526). Read only for projects whose cursor is on the pinned workflow's
 * last stage or an added one, which is where a project with every stage done stands; the rest are not read.
 */
export async function stagesDoneProjectIds(
  rows: readonly { id: string; status: string; stage?: string | null; workflow_template_id?: string | null }[],
  lastStageOf: (templateId: string) => string | undefined
): Promise<Set<string>> {
  const candidates = rows.filter((p) => p.status !== 'finalized' && p.workflow_template_id && p.stage && (p.stage === lastStageOf(p.workflow_template_id) || p.stage.startsWith('added_'))).slice(0, 20);
  if (!candidates.length) return new Set();
  const supabase = createClient();
  const { data, error, status } = await supabase
    .from('workflow_events')
    .select('project_id, seq, type, stage_id, to_stage_id, actor, reason, payload, agent_run_id, created_at')
    .in('project_id', candidates.map((p) => p.id))
    .order('seq', { ascending: true });
  if (error) throw dbError(error, status);
  const ids = candidates.map((p) => p.id);
  const [{ data: projects, error: pe, status: ps }, { data: artifacts, error: ae, status: as }] = await Promise.all([
    supabase.from('projects').select('id, manual_checks, manual_check_versions').in('id', ids),
    supabase.from('artifacts').select('project_id, stage_id, current_version_id').in('project_id', ids),
  ]);
  if (pe) throw dbError(pe, ps);
  if (ae) throw dbError(ae, as);
  const approvals = new Map<string, ApprovalsOnRecord>();
  for (const p of (projects ?? []) as { id: string; manual_checks: Record<string, boolean> | null; manual_check_versions: Record<string, string> | null }[]) {
    approvals.set(p.id, { ticked: p.manual_checks ?? {}, given: p.manual_check_versions ?? {}, heads: {} });
  }
  for (const a of (artifacts ?? []) as { project_id: string; stage_id: string; current_version_id: string | null }[]) {
    const held = approvals.get(a.project_id);
    if (held && a.current_version_id) held.heads[a.stage_id] = a.current_version_id;
  }
  const byProject = new Map<string, EventRow[]>();
  for (const r of (data ?? []) as unknown as (EventRow & { project_id: string })[]) byProject.set(r.project_id, [...(byProject.get(r.project_id) ?? []), r]);
  const templates = new Map(
    await Promise.all([...new Set(candidates.map((p) => p.workflow_template_id!))].map(async (id) => [id, await getTemplateById(id)] as const))
  );
  const out = new Set<string>();
  for (const p of candidates) {
    const template = templates.get(p.workflow_template_id!);
    const events = byProject.get(p.id);
    if (template && events?.length && approvals.has(p.id) && allStagesDone(template, toEvents(events), approvals.get(p.id))) out.add(p.id);
  }
  return out;
}
