import { createClient } from './client';
import { listProjectFacts } from './facts';
import { getLatestTemplate, getTemplateById } from './workflow';
import { currentFacts } from '@/lib/workflow/facts';
import { deliverableDocument } from '@/lib/workflow/deliverable';
import { deliverableStage } from '@/lib/workflow/engine';
import { formatManuscript } from '@/lib/workflow/digest';
import { manuscriptArtifactFor } from '@/lib/workflow/context';
import { recordStatus } from '@/lib/workflow/record-status';
import { REFERENCE_MAX, type ReferenceMaterial } from '@/lib/workflow/references';
import type { WorkflowTemplate } from '@/lib/workflow/types';
import type { Artifact, ProjectReference, ReferenceSnapshot } from '@/types/project';

/**
 * The user's other projects a project draws on (client, 21 Oct, email 5).
 * The rows live in `project_references`.
 *
 * Since 31 Oct a reference is a copy, taken when it is added ("more like a
 * copy thing rather than combining them so you have the original project too
 * as well kind of like the versions"): what the other project brings is kept
 * on the row with the time it was taken, and the work keeps drawing on that
 * until the user updates it from the original. The original is only read.
 */

const COLUMNS = 'id, project_id, user_id, referenced_project_id, include_facts, position, created_at, snapshot, snapshot_at';

export async function listReferences(projectId: string): Promise<ProjectReference[]> {
  const { data, error } = await createClient()
    .from('project_references')
    .select(COLUMNS)
    .eq('project_id', projectId)
    .order('position', { ascending: true })
    .order('created_at', { ascending: true });
  if (error) throw error;
  return (data ?? []) as ProjectReference[];
}

export async function addReference(userId: string, projectId: string, referencedProjectId: string): Promise<ProjectReference> {
  const { data, error } = await createClient()
    .from('project_references')
    .insert({ user_id: userId, project_id: projectId, referenced_project_id: referencedProjectId })
    .select(COLUMNS)
    .single();
  if (error || !data) throw error ?? new Error('The reference could not be added.');
  const row = data as ProjectReference;
  // Taken now, as it is now. A failure leaves the reference reading the
  // original until the next open stores it.
  return (await takeSnapshot(row).catch(() => null)) ?? row;
}

/** What a live read is kept as: every current fact, whatever the switch says now. */
function snapshotOf(m: ReferenceMaterial): ReferenceSnapshot {
  return { title: m.title, objective: m.objective, deliverable: m.deliverable, text: m.text, facts: m.facts, updatedAt: m.updatedAt, version: m.version ?? null, approval: m.approval ?? null };
}

/**
 * Read the original again and keep it on the reference ("Update from the
 * original"). Returns the row as saved, or null when the original is gone or
 * in the trash — a snapshot is never replaced by nothing.
 */
export async function takeSnapshot(ref: ProjectReference): Promise<ProjectReference | null> {
  const live = await loadLiveMaterial({ ...ref, include_facts: true });
  if (live.deleted) return null;
  const saved = await takeSnapshotFrom(ref, live);
  if (!saved) throw new Error('The reference could not be updated.');
  return saved;
}

/** The material a snapshot holds, with the reference's own facts switch applied. */
export function materialFromSnapshot(ref: ProjectReference & { snapshot: ReferenceSnapshot }): ReferenceMaterial {
  const s = ref.snapshot;
  return {
    referenceId: ref.id,
    projectId: ref.referenced_project_id,
    title: s.title || 'Untitled project',
    objective: s.objective ?? '',
    deliverable: s.deliverable ?? '',
    text: s.text ?? '',
    facts: ref.include_facts ? (s.facts ?? []) : [],
    deleted: false,
    updatedAt: s.updatedAt ?? '',
    snapshotAt: ref.snapshot_at ?? null,
    version: s.version ?? null,
    approval: s.approval ?? null,
  };
}

/**
 * What a reference brings: its snapshot when it has one; otherwise — a
 * reference made before 31 Oct — the original as it is, kept as the
 * snapshot from now on.
 */
export async function loadReferenceMaterial(ref: ProjectReference): Promise<ReferenceMaterial> {
  if (ref.snapshot) return materialFromSnapshot(ref as ProjectReference & { snapshot: ReferenceSnapshot });
  const live = await loadLiveMaterial({ ...ref, include_facts: true });
  if (live.deleted) return live;
  const saved = await takeSnapshotFrom(ref, live).catch(() => null);
  return saved ? materialFromSnapshot(saved as ProjectReference & { snapshot: ReferenceSnapshot }) : { ...live, facts: ref.include_facts ? live.facts : [] };
}

async function takeSnapshotFrom(ref: ProjectReference, live: ReferenceMaterial): Promise<ProjectReference | null> {
  const { data, error } = await createClient()
    .from('project_references')
    .update({ snapshot: snapshotOf(live), snapshot_at: new Date().toISOString() })
    .eq('id', ref.id)
    .select(COLUMNS)
    .single();
  return error || !data ? null : (data as ProjectReference);
}

export async function removeReference(id: string): Promise<void> {
  const { error } = await createClient().from('project_references').delete().eq('id', id);
  if (error) throw error;
}

export async function setReferenceFacts(id: string, includeFacts: boolean): Promise<void> {
  const { error } = await createClient().from('project_references').update({ include_facts: includeFacts }).eq('id', id);
  if (error) throw error;
}

// Templates are immutable once published: one read per id per page.
const templates = new Map<string, Promise<WorkflowTemplate | null>>();
function templateFor(row: { workflow: string; workflow_template_id: string | null }): Promise<WorkflowTemplate | null> {
  const key = row.workflow_template_id ?? `latest:${row.workflow}`;
  if (!templates.has(key)) {
    const load = row.workflow_template_id ? getTemplateById(row.workflow_template_id) : getLatestTemplate(row.workflow);
    templates.set(key, load.catch((e) => {
      templates.delete(key);
      throw e;
    }));
  }
  return templates.get(key)!;
}

/**
 * The referenced project's deliverable as it stands now (its head version, or
 * the manuscript's written chapters) and its current facts. Lean on purpose —
 * a handful of reads, not the whole project.
 */
export async function loadLiveMaterial(ref: ProjectReference): Promise<ReferenceMaterial> {
  const supabase = createClient();
  const { data: row, error } = await supabase
    .from('projects')
    .select('id, title, objective, workflow, workflow_template_id, deleted_at, updated_at, manual_checks, manual_check_versions, routine_decisions')
    .eq('id', ref.referenced_project_id)
    .maybeSingle();
  if (error) throw error;
  const base: ReferenceMaterial = {
    referenceId: ref.id,
    projectId: ref.referenced_project_id,
    title: (row?.title as string) || 'Untitled project',
    objective: (row?.objective as string) ?? '',
    deliverable: '',
    text: '',
    facts: [],
    deleted: !row || Boolean(row.deleted_at),
    updatedAt: (row?.updated_at as string) ?? '',
  };
  if (base.deleted || !row) return base;

  const template = await templateFor(row as { workflow: string; workflow_template_id: string | null });
  let stage = template ? deliverableStage(template) : undefined;
  const [{ data: artifacts }, facts] = await Promise.all([
    supabase
      .from('artifacts')
      .select('id, stage_id, kind, current_version_id, long_form, summary')
      .eq('project_id', ref.referenced_project_id),
    ref.include_facts ? listProjectFacts(ref.referenced_project_id).catch(() => []) : Promise.resolve([]),
  ]);
  let text = '';
  let version: number | null = null;
  let approval: string | null = null;
  if (template && stage) {
    const bundles = Object.fromEntries(
      ((artifacts ?? []) as unknown as Artifact[]).filter((a) => a.stage_id).map((a) => [a.stage_id!, { artifact: a, versions: [] }])
    );
    const artifact = manuscriptArtifactFor(template, stage, bundles);
    if (stage.renderer === 'long_form') {
      // The other project's delivered text (5 Nov): a stage after the chapters
      // may finish them, so its latest version is read before deciding.
      const after = template.stages.slice(template.stages.map((s) => s.renderer).lastIndexOf('long_form') + 1).filter((s) => s.required && s.renderer === 'prose');
      const heads = after.map((s) => bundles[s.id]?.artifact?.current_version_id).filter((id): id is string => Boolean(id));
      const { data: versions } = heads.length
        ? await supabase.from('artifact_versions').select('id, version_number, content, artifact_id').in('id', heads)
        : { data: [] };
      for (const s of after) {
        const b = bundles[s.id];
        const head = (versions ?? []).find((v: { id: string }) => v.id === b?.artifact?.current_version_id);
        if (b && head) bundles[s.id] = { ...b, versions: [head as unknown as (typeof b.versions)[number]] };
      }
      const doc = deliverableDocument(template, bundles);
      stage = doc?.stage ?? stage;
      text = doc && doc.stage.renderer !== 'long_form' ? doc.text : formatManuscript(artifact?.long_form?.outline ?? [], REFERENCE_MAX * 2);
    } else if (artifact?.current_version_id) {
      // Every version of the deliverable, oldest first: the head is the text, and the approval is read
      // as the rail reads it (L-368).
      const { data: all } = await supabase
        .from('artifact_versions')
        .select('id, version_number, content, source_operation')
        .eq('artifact_id', artifact.id)
        .order('version_number', { ascending: true });
      const versions = (all ?? []) as { id: string; version_number: number; content: string; source_operation: string }[];
      const head = versions.find((v) => v.id === artifact.current_version_id) ?? versions.at(-1);
      text = head?.content ?? '';
      if (head) {
        version = head.version_number;
        const status = recordStatus(stage, versions.filter((v) => v.version_number <= head.version_number), row as never);
        approval = status.kind === 'none' ? null : status.approval;
      }
    }
    if (!text.trim() && artifact?.summary) text = artifact.summary;
  }
  return {
    ...base,
    deliverable: stage?.label ?? '',
    text,
    facts: currentFacts(facts).map((f) => f.statement),
    version,
    approval,
  };
}

/**
 * The projects that use this one as a source (L-369): a project Go made from this one, or one the user
 * linked it into. Read so the project it came from links to what was made of it.
 */
export async function listUsedBy(projectId: string): Promise<{ id: string; title: string; deleted: boolean }[]> {
  const supabase = createClient();
  const { data, error } = await supabase.from('project_references').select('project_id').eq('referenced_project_id', projectId);
  if (error) throw error;
  const ids = [...new Set((data ?? []).map((r: { project_id: string }) => r.project_id))];
  if (!ids.length) return [];
  const { data: projects, error: e2 } = await supabase.from('projects').select('id, title, deleted_at').in('id', ids);
  if (e2) throw e2;
  return (projects ?? []).map((p: { id: string; title: string | null; deleted_at: string | null }) => ({ id: p.id, title: p.title || 'Untitled project', deleted: Boolean(p.deleted_at) }));
}
