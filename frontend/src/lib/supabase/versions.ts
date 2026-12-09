import { createClient } from './client';
import { evaluationStillHolds } from '@/lib/workflow/approval-check';
import type { InputsUsed } from '@/lib/folders/inputs-used';
import type { Artifact, ArtifactVersion, Evaluation } from '@/types/project';
import type { AuditFinding } from '@/types';
import { colourScheme, loadColours } from '@/lib/appearance/colours';

const ARTIFACT_COLUMNS = `
  id, user_id, project_id, kind, name, stage_id, summary, key_figures, current_version_id,
  version_count, long_form, outline_draft, revision, created_at, updated_at
`;

const VERSION_COLUMNS = `
  id, user_id, project_id, artifact_id, version_number, parent_version_id,
  source_operation, instruction, system_prompt, content, model, mode,
  change_summary, restored_from_version_id, finish_reason, user_rating,
  continuity_snapshot, colour_scheme, colour, background_colour, created_at
`;

const EVAL_COLUMNS = `
  id, user_id, project_id, version_id,
  alignment_score, alignment_explanation, drift_score, drift_explanation,
  clarity_score, clarity_explanation, completeness_status, completeness_reason,
  interpretation, findings, further_pass_needed, further_pass_reason,
  needs_realignment, evaluator_model, source, created_at
`;

// --- artifacts --------------------------------------------------------------

export async function listArtifacts(projectId: string): Promise<Artifact[]> {
  const supabase = createClient();
  const { data, error } = await supabase
    .from('artifacts')
    .select(ARTIFACT_COLUMNS)
    .eq('project_id', projectId)
    .order('created_at', { ascending: true });

  if (error) throw error;
  return (data ?? []) as unknown as Artifact[];
}

/** One artifact by id, fresh — or null if it is gone. */
export async function getArtifact(id: string): Promise<Artifact | null> {
  const supabase = createClient();
  const { data, error } = await supabase.from('artifacts').select(ARTIFACT_COLUMNS).eq('id', id).maybeSingle();
  if (error) throw error;
  return (data as unknown as Artifact | null) ?? null;
}

export async function createArtifact(
  projectId: string,
  userId: string,
  kind: Artifact['kind'] = 'output',
  name = 'Output',
  stageId: string | null = null
): Promise<Artifact> {
  const supabase = createClient();
  const { data, error } = await supabase
    .from('artifacts')
    .insert({ project_id: projectId, user_id: userId, kind, name, stage_id: stageId })
    .select(ARTIFACT_COLUMNS)
    .single();

  // 23505 on artifacts_project_stage_kind_uidx: someone else created this
  // stage's artifact between our read and our insert — a second tab, or React
  // running the opening effect twice. The row we wanted exists, so return it.
  // Surfacing this as an error is what showed "Could not open the outline."
  if ((error as { code?: string } | null)?.code === '23505' && stageId) {
    const { data: existing, error: readError } = await supabase
      .from('artifacts')
      .select(ARTIFACT_COLUMNS)
      .eq('project_id', projectId)
      .eq('stage_id', stageId)
      .eq('kind', kind)
      .maybeSingle();
    if (readError) throw readError;
    if (existing) return existing as unknown as Artifact;
  }

  if (error || !data) throw error ?? new Error('Failed to create artifact');
  return data as unknown as Artifact;
}

/**
 * Store what a stage concluded, so later stages can be told without being sent
 * the artifact itself. Written when a stage completes; see digest.ts.
 */
export async function saveArtifactSummary(
  artifactId: string,
  summary: string
): Promise<void> {
  const supabase = createClient();
  const { error } = await supabase
    .from('artifacts')
    .update({ summary })
    .eq('id', artifactId);
  if (error) throw error;
}

/** The figures a completed stage established, with the version they were read from. */
export async function saveArtifactFigures(
  artifactId: string,
  figures: { version_id: string; figures: { name: string; value: string; context: string }[] }
): Promise<void> {
  const supabase = createClient();
  const { error } = await supabase.from('artifacts').update({ key_figures: figures }).eq('id', artifactId);
  if (error) throw error;
}

/** Long-form state stays a JSONB blob on the artifact; see the M1 migration. */
export async function saveLongForm(
  artifactId: string,
  longForm: Artifact['long_form']
): Promise<void> {
  const supabase = createClient();
  const { error } = await supabase
    .from('artifacts')
    .update({ long_form: longForm })
    .eq('id', artifactId);
  if (error) throw error;
}

// --- versions ---------------------------------------------------------------

export async function listVersions(artifactId: string): Promise<ArtifactVersion[]> {
  const supabase = createClient();
  const { data, error } = await supabase
    .from('artifact_versions')
    .select(VERSION_COLUMNS)
    .eq('artifact_id', artifactId)
    .order('version_number', { ascending: true });

  if (error) throw error;
  return (data ?? []) as unknown as ArtifactVersion[];
}

export interface NewVersion {
  content: string;
  source_operation: string;
  instruction?: string;
  system_prompt?: string;
  model?: string;
  mode?: ArtifactVersion['mode'];
  change_summary?: string | null;
  finish_reason?: string | null;
  continuity_snapshot?: ArtifactVersion['continuity_snapshot'];
  restored_from_version_id?: string | null;
  /**
   * What the version was made with: workflow version, stage, model, facts, the
   * folders' rules and exceptions in force, documents (L-281). Filled in by
   * `appendStageVersion` when the caller gives none; written once.
   */
  inputs_used?: InputsUsed | null;
  /**
   * The content this version was made from. Never stored: the commit check
   * refuses the version when the stage has moved on since (6 Oct), so a held
   * revision or a Go step cannot overwrite a change made in between.
   */
  base_content?: string | null;
  /** The role it was thought in, recorded in `inputs_used` (L-481). Never a column of its own. */
  role?: InputsUsed['role'];
}

/**
 * Append a version; the database numbers it and moves the head.
 *
 * Writes the version BEFORE updating local state (callers rely on this): a
 * failed write must not leave the UI showing a version that does not exist.
 *
 * One statement. version_number, parent_version_id and the artifact's head are
 * set by triggers under a per-artifact lock (20260927000200), so the version
 * and the head cannot disagree. This used to be numbered from the cached
 * version_count and the head moved in a second UPDATE guarded on `revision` —
 * which every artifact write bumps, the outline's draft autosave included — so
 * an outline edited and then approved was written but never became the head,
 * and every retry collided on the same number. Two tabs appending now
 * serialise into two versions; history is append-only, so nothing is lost.
 */
export async function appendVersion(
  artifact: Artifact,
  version: NewVersion
): Promise<ArtifactVersion> {
  const supabase = createClient();

  const { data, error } = await supabase
    .from('artifact_versions')
    .insert({
      user_id: artifact.user_id,
      project_id: artifact.project_id,
      artifact_id: artifact.id,
      source_operation: version.source_operation,
      instruction: version.instruction ?? '',
      system_prompt: version.system_prompt ?? '',
      content: version.content,
      model: version.model ?? '',
      mode: version.mode ?? 'architect',
      change_summary: version.change_summary ?? null,
      finish_reason: version.finish_reason ?? null,
      continuity_snapshot: version.continuity_snapshot ?? null,
      restored_from_version_id: version.restored_from_version_id ?? null,
      ...(version.inputs_used ? { inputs_used: version.inputs_used } : {}),
      // The palette in force: this version keeps its colour when the palette changes (22 Oct).
      colour_scheme: typeof window === 'undefined' ? null : colourScheme(loadColours()),
    })
    .select(VERSION_COLUMNS)
    .single();

  if (error || !data) throw error ?? new Error('Failed to append version');
  return data as unknown as ArtifactVersion;
}

/**
 * FR-10 restore: append a new version carrying the old content, never mutate.
 *
 * Restore is undoable (restore the restore), nothing is lost, and
 * version_number stays linear — which matters because the version UI and the
 * backend's session-history formatting both assume it.
 *
 * The evaluation is copied forward rather than re-run: the content is
 * byte-identical, so a second evaluator call would cost money and could return
 * a different score for the same text, which reads to a user as a bug. Only
 * while it still holds, though (4 Dec, L-428, a client's Harbor Lantern: v1
 * restored as v6 after a fact changed showed v1's check and was approved on
 * it). When the brief, the facts or an earlier stage changed after that check
 * (`checkedAfter`), the restored version has no check until one reads it.
 */
export async function restoreVersion(
  artifact: Artifact,
  target: ArtifactVersion,
  /** The newest change a check of this stage reads; an older check is not copied. */
  checkedAfter?: string
): Promise<ArtifactVersion> {
  const created = await appendVersion(artifact, {
    content: target.content,
    source_operation: 'restore',
    instruction: `Restored version ${target.version_number}`,
    system_prompt: target.system_prompt,
    model: target.model,
    mode: target.mode,
    change_summary: `Restored version ${target.version_number}.`,
    restored_from_version_id: target.id,
    // The same text, made with the same inputs: its record comes with it, when the caller read it (L-281).
    ...(target.inputs_used !== undefined ? { inputs_used: target.inputs_used } : {}),
  });

  const previous = await getEvaluation(target.id);
  if (previous && evaluationStillHolds(previous.created_at, checkedAfter)) {
    await saveEvaluation(created, {
      alignment_score: previous.alignment_score,
      alignment_explanation: previous.alignment_explanation,
      drift_score: previous.drift_score,
      drift_explanation: previous.drift_explanation,
      clarity_score: previous.clarity_score,
      clarity_explanation: previous.clarity_explanation,
      completeness_status: previous.completeness_status,
      completeness_reason: previous.completeness_reason,
      interpretation: previous.interpretation,
      // Copied forward with the scores. The content is byte-identical, so a
      // restore that kept the ratings but dropped the findings explaining them
      // would read as the defects having been fixed.
      findings: previous.findings ?? [],
      evaluator_model: previous.evaluator_model,
      source: 'restored',
    });
  }

  return created;
}

export async function rateVersion(
  versionId: string,
  rating: 'positive' | 'negative' | null
): Promise<void> {
  const supabase = createClient();
  // The only column an update may change; a database trigger rejects the rest.
  const { error } = await supabase
    .from('artifact_versions')
    .update({ user_rating: rating })
    .eq('id', versionId);
  if (error) throw error;
}

/** Which of a version's two colours: its button (outline) or its background. */
export type VersionColourField = 'colour' | 'background_colour';

/**
 * A colour the user chose for a version, or null for the one it was made
 * with. Beside `user_rating`, the only columns the immutability trigger lets
 * change (20261119, 20261120).
 */
export async function setVersionColour(
  versionId: string,
  colour: string | null,
  field: VersionColourField = 'colour',
): Promise<void> {
  const supabase = createClient();
  const { error } = await supabase.from('artifact_versions').update({ [field]: colour }).eq('id', versionId);
  if (error) throw error;
}

/**
 * Whether these versions exist, and whether each holds anything. Go mode reads
 * this back after a step that claims to have saved one (1 Oct, item 4:
 * "succeeded" must mean the change is in the project).
 */
export async function checkVersions(ids: string[]): Promise<{ id: string; found: boolean; empty: boolean }[]> {
  if (!ids.length) return [];
  const supabase = createClient();
  const { data, error } = await supabase.from('artifact_versions').select('id, content').in('id', ids);
  if (error) throw error;
  const rows = new Map(((data ?? []) as { id: string; content: string | null }[]).map((r) => [r.id, r.content ?? '']));
  return ids.map((id) => ({ id, found: rows.has(id), empty: !(rows.get(id) ?? '').trim() }));
}

// --- evaluations ------------------------------------------------------------

export async function getEvaluation(versionId: string): Promise<Evaluation | null> {
  const supabase = createClient();
  const { data, error } = await supabase
    .from('evaluations')
    .select(EVAL_COLUMNS)
    .eq('version_id', versionId)
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle();

  if (error) throw error;
  return (data as unknown as Evaluation) ?? null;
}

/**
 * The latest checks of these versions, newest first (17 Nov hand pass). Loaded for a
 * stage whose newest version has no check, so the page can say which earlier version
 * the last check was of, and keep it folded rather than lose it on a reload.
 */
export async function recentEvaluationsOf(versionIds: readonly string[], limit = 3): Promise<Evaluation[]> {
  if (!versionIds.length) return [];
  const supabase = createClient();
  const { data, error } = await supabase
    .from('evaluations')
    .select(EVAL_COLUMNS)
    .in('version_id', [...versionIds])
    .order('created_at', { ascending: false })
    .limit(limit);

  if (error) throw error;
  return (data ?? []) as unknown as Evaluation[];
}

export async function listEvaluations(projectId: string): Promise<Evaluation[]> {
  const supabase = createClient();
  const { data, error } = await supabase
    .from('evaluations')
    .select(EVAL_COLUMNS)
    .eq('project_id', projectId)
    .order('created_at', { ascending: false });

  if (error) throw error;
  return (data ?? []) as unknown as Evaluation[];
}

/**
 * Findings are optional but typed.
 *
 * `findings` is Omit-ed and added back rather than left in place because the
 * column has a default and most writers have nothing to put there — the
 * four-call iteration pipeline produces no findings at all. What changed in
 * M4.1 is the type: it was `unknown[]`, which is what a slot nothing writes
 * looks like, and a caller could not have built a valid finding against it.
 */
export type NewEvaluation = Omit<
  Evaluation,
  'id' | 'user_id' | 'project_id' | 'version_id' | 'needs_realignment' | 'created_at' | 'findings'
> & { findings?: AuditFinding[] };

export async function saveEvaluation(
  version: ArtifactVersion,
  evaluation: NewEvaluation
): Promise<Evaluation> {
  const supabase = createClient();
  const { data, error } = await supabase
    .from('evaluations')
    .insert({
      user_id: version.user_id,
      project_id: version.project_id,
      version_id: version.id,
      ...evaluation,
      findings: evaluation.findings ?? [],
    })
    .select(EVAL_COLUMNS)
    .single();

  if (error || !data) throw error ?? new Error('Failed to save evaluation');
  return data as unknown as Evaluation;
}

/**
 * What a version was made with (L-281), read when it is asked for: it is not
 * loaded with the version list, where a long project would carry it for every
 * version. Null for versions saved before it was recorded.
 */
export async function getInputsUsed(versionId: string): Promise<InputsUsed | null> {
  const { data, error } = await createClient().from('artifact_versions').select('inputs_used').eq('id', versionId).maybeSingle();
  if (error) throw error;
  return ((data as { inputs_used?: InputsUsed | null } | null)?.inputs_used ?? null) as InputsUsed | null;
}

/**
 * What each of these versions read of the earlier stages (`inputs_used.read_versions`), by version id (L-493): only that
 * path is selected, never the whole `inputs_used`. Versions saved without it are left out.
 */
export async function readVersionsOf(versionIds: readonly string[]): Promise<Record<string, { stage: string; id: string; number: number }[]>> {
  const out: Record<string, { stage: string; id: string; number: number }[]> = {};
  if (!versionIds.length) return out;
  const { data, error } = await createClient()
    .from('artifact_versions')
    .select('id, read_versions:inputs_used->read_versions')
    .in('id', [...versionIds]);
  if (error) throw error;
  for (const row of (data ?? []) as unknown as { id: string; read_versions: unknown }[]) {
    if (!Array.isArray(row.read_versions)) continue;
    out[row.id] = row.read_versions.filter((r): r is { stage: string; id: string; number: number } => Boolean(r) && typeof r.stage === 'string' && typeof r.id === 'string' && typeof r.number === 'number')
      .map(({ stage, id, number }) => ({ stage, id, number }));
  }
  return out;
}

/** The folder key each of these versions was made under, by version id; versions without one are left out. */
export async function folderKeysOf(versionIds: readonly string[]): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  if (!versionIds.length) return out;
  const { data, error } = await createClient()
    .from('artifact_versions')
    .select('id, folder_key:inputs_used->requirements->>folder_key')
    .in('id', [...versionIds]);
  if (error) throw error;
  for (const row of (data ?? []) as unknown as { id: string; folder_key: string | null }[]) if (row.folder_key) out.set(row.id, row.folder_key);
  return out;
}
