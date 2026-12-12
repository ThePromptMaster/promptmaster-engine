'use client';

import { inputsChangedAt } from '@/lib/workflow/approval-check';
import { lastBriefChangeAt } from '@/lib/agent/policy';
import { create } from 'zustand';
import { modeForStage } from '@/lib/workflow/stage-mode';
import { listProjectFiles } from '@/lib/supabase/project-files';
import { listProjectFacts } from '@/lib/supabase/facts';
import { readInherited, type InheritedSource } from '@/lib/supabase/folder-rules';
import { resolveInherited } from '@/lib/folders/inheritance';
import { buildInputsUsed, type InputsUsed } from '@/lib/folders/inputs-used';
import { knownPresets, presetsInUse } from '@/lib/presets/presets';
import { listMyPresets } from '@/lib/supabase/my-presets';
import { stageRoleRecord } from '@/lib/workflow/stage-mode';
import { listProjectSources } from '@/lib/supabase/sources';
import { listCleanRunIds, listRunRecords } from '@/lib/supabase/agent';
import type { RunRecord } from '@/lib/data/runs-for-request';
import { listReferences, loadReferenceMaterial } from '@/lib/supabase/references';
import type { ReferenceMaterial } from '@/lib/workflow/references';
import type { WebFound } from '@/lib/workflow/web-found';
import type { StageFigures } from '@/lib/workflow/figures';

import {
  getProject,
  updateProject,
} from '@/lib/supabase/projects';
import {
  appendVersion as appendVersionRow,
  createArtifact,
  getEvaluation,
  recentEvaluationsOf,
  listArtifacts,
  listVersions,
  rateVersion as rateVersionRow,
  setVersionColour as setVersionColourRow,
  type VersionColourField,
  restoreVersion as restoreVersionRow,
  getInputsUsed,
  saveArtifactSummary,
  saveArtifactFigures,
  saveEvaluation,
  type NewEvaluation,
  type NewVersion,
} from '@/lib/supabase/versions';
import { OUTLINE_ARTIFACT_KIND } from '@/lib/supabase/outline';
import { checkCommit, unchangedRevision, RefusedRevision } from '@/lib/workflow/commit-check';
import { removedByUser, withoutRemoved } from '@/lib/workflow/removed-text';
import { withoutSourcesList } from '@/lib/workflow/sources';
import { listRecommendations, supersedePending, type Recommendation } from '@/lib/supabase/recommendations';
import { listTasks, type ProjectTask } from '@/lib/supabase/tasks';
import {
  appendWorkflowEvent,
  listWorkflowEvents,
  type NewWorkflowEvent,
} from '@/lib/supabase/workflow';
import type { WorkflowEvent, WorkflowTemplate } from '@/lib/workflow/types';
import { laterDoneStages, laterOf, projectState } from '@/lib/workflow/engine';
import { onlyConfirmsProposals } from '@/lib/workflow/stage-artifact';
import { onlyRewords } from '@/lib/workflow/rewording';
import { onlyRecordsCarriedOut } from '@/lib/workflow/triage';
import { onlySettles } from '@/lib/workflow/settled-rows';
import { isFailedEvaluation } from '@/lib/workflow/evaluation-failure';
import {
  ProjectConflictError,
  type Artifact,
  type ArtifactVersion,
  type Evaluation,
  type Project,
  type ProjectFact,
  type ProjectSource,
  type ProjectReference,
  type ProjectFile,
  type ProjectPatch,
} from '@/types/project';

/**
 * The open project.
 *
 * Built as a new store rather than an extension of the legacy session store,
 * which was ~450 lines of flat session fields that both flows would have had
 * to carry. That store is gone now, along with the flow it drove; this is the
 * only one left.
 *
 * One store instance holding one project, not a map of projects. The UI shows
 * one project at a time, and multi-project concurrency comes free from browser
 * tabs — a store-per-project design would buy a React context and a hook
 * threaded through every consumer for no user-visible gain.
 */

const DEBOUNCE_MS = 800;

/** Events after which the stage they name has been left, one way or another. */
const STAGE_LEAVING = new Set<string>([
  'stage_completed',
  'stage_marked_complete',
  'stage_advanced',
  'stage_skipped',
  'stage_returned',
]);

export type SaveState = 'idle' | 'saving' | 'saved' | 'conflict' | 'error';

/** One stage's artifact and its whole version history. */
export interface StageBundle {
  artifact: Artifact | null;
  versions: ArtifactVersion[];
}

interface ProjectState {
  projectId: string | null;
  project: Project | null;
  artifact: Artifact | null;
  versions: ArtifactVersion[];
  /**
   * Every stage's artifact, keyed by stage id.
   *
   * `artifact`/`versions` above remain the single-output project's pane and
   * the legacy /session path; this map is what a thirteen-stage Book reads.
   * Both point at the same rows — a stage bundle is not a copy.
   */
  stages: Record<string, StageBundle>;
  evaluations: Record<string, Evaluation>;

  /**
   * The workflow event log — the record stage state is projected from — and
   * the recommendations and tasks, loaded with the project and re-read here.
   *
   * These used to be fetched by the workspace and its hooks, each on its own
   * schedule: events in a `useState` with seven ad-hoc reloads, recommendations
   * once per project. Surfaces then disagreed about what had happened (Sean,
   * 28 Sep: "the individual components … do not always seem to know what the
   * other components have already done"). One row set, one place to refresh.
   *
   * `events` is null until the first load, so a consumer can tell "no events"
   * from "not read yet" and not generate against an empty log.
   */
  events: WorkflowEvent[] | null;
  /**
   * The template the open project is pinned to, set by the workspace. The
   * store needs it for one thing: knowing which stages a save invalidates
   * (`stage_version_saved`, H1b).
   */
  template: WorkflowTemplate | null;
  setTemplate(template: WorkflowTemplate | null): void;
  /**
   * Set when the log could not be read and there is none on hand. `events`
   * then stays null rather than becoming `[]`: an empty log projects to "every
   * stage not started", which a user reads as their project having been reset,
   * and generation, Go and transitions would all act on it.
   */
  eventsError: string | null;
  recommendations: Recommendation[];
  tasks: ProjectTask[];
  /** Data files attached to the project; read by code the project runs. */
  files: ProjectFile[];
  /** Accepted facts and requirements, current and retired (F1, 7 Oct). */
  facts: ProjectFact[];
  /** Saved web sources, current and retired (20 Oct). */
  sources: ProjectSource[];
  /** The project's sandbox runs that exited cleanly, by id (L-118). */
  codeRuns: string[];
  /** The runs that executed, numbered, for every writer and check (L-508). */
  runRecords: RunRecord[];
  /** The user's other projects this one draws on, and what was read of them (client, 21 Oct, email 5). */
  references: ProjectReference[];
  referenceMaterial: ReferenceMaterial[];
  /** Re-read the references and their material, after one is added or removed. */
  reloadReferences: () => Promise<void>;
  /**
   * What the project's folders hand down, as read (Sean, 23 Nov); null until
   * read. A failed read keeps what was last read, never "no folder rules".
   */
  inheritedSource: InheritedSource | null;
  /** Re-read the folders' rules and documents, after one is changed from the workspace. */
  reloadInherited: () => Promise<void>;
  /** The latest web search a writer made on this project (22 Oct), for the stage it was made from. */
  lastWeb: WebFound | null;

  /** Which version the UI is *displaying*. Never implies a restore. */
  activeVersionId: string | null;

  loading: boolean;
  error: string | null;

  /** A boolean cannot express "conflict", and FR-21 requires the user to see one. */
  saveState: SaveState;
  conflict: { serverProject: Project | null; localPatch: ProjectPatch } | null;

  /**
   * `background: true` re-reads the project in place: no skeleton, and edits
   * still waiting on the debounce are kept and re-applied over what loads.
   * The workspace reloads after approvals and after each drafted section; a
   * foreground reload there swapped the whole page for the loading skeleton —
   * header and footer vanished, scroll, chat and the stage being viewed all
   * reset — and silently dropped any edit typed in the last 800ms (Sean's
   * "see very top and bottom after I press save").
   */
  loadProject: (id: string, options?: { background?: boolean }) => Promise<void>;
  closeProject: () => void;

  /** Optimistic local edit, flushed after a debounce. */
  patchProject: (patch: ProjectPatch) => void;
  /** Force the pending patch out now (tab hide, navigation, sign-out). */
  flush: () => Promise<void>;

  appendVersion: (version: NewVersion, evaluation?: NewEvaluation) => Promise<ArtifactVersion>;
  restoreVersion: (versionId: string) => Promise<void>;

  /** Create this stage's artifact if it has none yet. Idempotent. */
  ensureStageArtifact: (stageId: string, name: string) => Promise<Artifact>;
  /**
   * Append a version to a specific stage's artifact, creating it if needed.
   *
   * The optional evaluation mirrors `appendVersion` — a caller that produced
   * content and its scores in one operation writes both here, rather than
   * appending and then discovering there is no seam to attach scores through.
   */
  appendStageVersion: (
    stageId: string,
    name: string,
    version: NewVersion,
    evaluation?: NewEvaluation,
    /**
     * A new head retires the pending recommendations raised on the old one
     * (A5). A caller applying some of them passes their ids here, because
     * they are accepted *after* the version lands and a superseded row can
     * no longer be accepted.
     */
    options?: {
      keepRecommendations?: readonly string[];
      /**
       * The later stage this save is made for: Revision or Editing saving the
       * manuscript it is about to rewrite. The stages between the two gave
       * that stage its findings; applying them does not reopen them (13 Oct,
       * Sean's screenplay: Revision's rewrite reopened Continuity, whose
       * recheck reopened Revision, and Drafting reached v7 in one run).
       */
      writtenFor?: string;
      /** Only what was missing was written (a chapter's lost ending): the stages after it are not reopened. */
      keepLaterStages?: boolean;
    }
  ) => Promise<ArtifactVersion>;
  restoreStageVersion: (stageId: string, versionId: string) => Promise<void>;

  /**
   * Append a workflow event and re-read the log, so every consumer sees the
   * same record the database holds (including anything the server wrote in
   * the meantime — drafted sections, Go mode's moves). Returns the fresh log.
   */
  appendEvent: (event: NewWorkflowEvent) => Promise<WorkflowEvent[]>;
  /** Re-read the event log without writing. Returns the fresh log. */
  refreshEvents: () => Promise<WorkflowEvent[]>;
  /** Re-read everything in place — the background reload, by its real name. */
  refresh: () => Promise<void>;
  reloadRecommendations: () => Promise<void>;
  /** Reflect a row just written or resolved without a round trip. */
  upsertRecommendation: (row: Recommendation) => void;
  /** Reflect rows the database just retired. */
  markSuperseded: (ids: readonly string[]) => void;
  /** Retire a stage's pending proposals after its head moved; `keep` are being accepted. */
  retireStageProposals: (stageId: string, keep?: readonly string[]) => Promise<void>;
  upsertTask: (task: ProjectTask) => void;
  /** Reflect sources just saved, and the search that found them, without a round trip (22 Oct). */
  addSources: (rows: readonly ProjectSource[], search?: WebFound | null) => void;
  /** Reflect a sandbox run that just exited cleanly (L-118). */
  noteCodeRun: (runId: string) => void;
  noteRunRecord: (run: Omit<RunRecord, 'number'>) => void;

  /**
   * Attach an evaluation to a stage version that already exists.
   *
   * Evaluating is not editing: the content is unchanged, so it must not append
   * a version. `artifact_versions` is append-only content history, and a
   * version whose only difference from its parent is that someone pressed
   * Evaluate would be noise in every history view forever.
   */
  recordStageEvaluation: (
    stageId: string,
    versionId: string,
    evaluation: NewEvaluation
  ) => Promise<Evaluation>;
  /** Record what a stage concluded, for the digest later stages generate against. */
  setStageSummary: (stageId: string, summary: string) => Promise<void>;
  /** Record the figures a completed stage established (lib/workflow/figures.ts). */
  setStageFigures: (stageId: string, figures: StageFigures) => Promise<void>;

  rateVersion: (versionId: string, rating: 'positive' | 'negative' | null) => Promise<void>;
  /** A colour the user chose for a version — its button, or its background (null: the one it was made with), saved and shown wherever the version is. */
  setVersionColour: (versionId: string, colour: string | null, field?: VersionColourField) => Promise<void>;
  setActiveVersion: (versionId: string | null) => void;

  resolveConflict: (choice: 'reload' | 'keep-mine') => Promise<void>;
  /** "Retry now" on a failed save: send it immediately, with a fresh set of automatic retries behind it. */
  retrySave: () => Promise<void>;
}

/**
 * The event was written, but the log could not be re-read afterwards. Distinct
 * from a failed write: telling the user "nothing was changed" here invites a
 * retry that records the same move twice (4 Oct).
 */
export class EventRecordedError extends Error {
  constructor(cause?: unknown) {
    super(
      `Recorded, but the page could not catch up${cause instanceof Error && cause.message ? ` (${cause.message})` : ''}.`
    );
    this.name = 'EventRecordedError';
  }
}

// Module-level rather than store state: a timer and an in-flight patch are
// machinery, not something a component should re-render on.
let timer: ReturnType<typeof setTimeout> | null = null;
let pendingPatch: ProjectPatch = {};
// The flush currently talking to the server. A second flush waits for it
// rather than racing it: two requests carrying the same starting revision make
// the second one a conflict with the first, and the user saw "This project was
// changed in another tab" with only one tab open.
let inFlight: Promise<void> | null = null;

// A failed save retries on its own (4 Oct): it used to sit at "Not saved"
// until the next keystroke or tab switch, which a user who had stopped typing
// never produced. Bounded, so a server that is down is not hammered.
const RETRY_DELAYS_MS = [2_000, 5_000, 15_000];
let retryAttempt = 0;

function clearTimer() {
  if (timer) {
    clearTimeout(timer);
    timer = null;
  }
}

/**
 * The references and what each brings (client, 21 Oct, email 5). One that
 * cannot be read is kept, said as unread, rather than dropped without notice.
 */
async function readReferences(projectId: string): Promise<{ references: ProjectReference[]; referenceMaterial: ReferenceMaterial[] }> {
  const references = await listReferences(projectId);
  const referenceMaterial = await Promise.all(
    references.map((r) =>
      loadReferenceMaterial(r).catch(
        (): ReferenceMaterial => ({
          referenceId: r.id, projectId: r.referenced_project_id, title: 'A project that could not be read', objective: '',
          deliverable: '', text: '', facts: [], deleted: false, updatedAt: '',
        })
      )
    )
  );
  return { references, referenceMaterial };
}

/** Operations whose text the user wrote or chose themselves: nothing is taken out of those. */
const USER_TEXT: ReadonlySet<string> = new Set(['stage_edit', 'restore', 'outline_edit']);

export function keptOut(stages: Record<string, StageBundle>, version: NewVersion): NewVersion {
  if (USER_TEXT.has(version.source_operation)) return version;
  const removed = removedByUser({ stages: Object.keys(stages).map((id) => ({ id, label: id })) } as never, stages);
  // Only the user's own instruction can ask for a removed sentence back.
  const said = version.source_operation === 'chat_instruct' || version.source_operation === 'chat_save' ? (version.instruction ?? '') : '';
  const out = withoutRemoved(version.content, removed, said);
  if (!out.dropped.length) return version;
  const note = `Kept out ${out.dropped.length === 1 ? 'a sentence' : `${out.dropped.length} sentences`} you removed earlier.`;
  return { ...version, content: out.text, change_summary: version.change_summary ? `${version.change_summary} ${note}` : note };
}

/**
 * A Sources list the model wrote into a version it saves is dropped, here
 * where every stage version is saved (31 Oct, Sean: a book carried a 40-row
 * sources table more than once). PromptMaster lists the sources a text cites
 * beneath it. The user's own text is left exactly as they wrote it.
 */
export function withoutModelSourcesList(version: NewVersion): NewVersion {
  if (USER_TEXT.has(version.source_operation) || /^\s*[{[]/.test(version.content)) return version;
  const content = withoutSourcesList(version.content);
  return content === version.content ? version : { ...version, content };
}

/** What a stage version is being made with, from the store as it stands (L-281). Never throws. */
function inputsUsedNow(state: ProjectState, stageId: string, model: string | undefined): InputsUsed | null {
  try {
    const { project, template, facts, inheritedSource, referenceMaterial, stages } = state;
    if (!project) return null;
    const stage = template?.stages.find((s) => s.id === stageId);
    const inherited = inheritedSource
      ? resolveInherited({ ...inheritedSource, folderId: project.folder_id, projectFacts: facts, projectId: project.id })
      : undefined;
    return buildInputsUsed({
      template: template ? { id: (template as { id?: string }).id ?? project.workflow_template_id ?? '', key: template.key, version: template.version, name: template.name } : null,
      stage: { id: stageId, label: stage?.label ?? stageId, instruction: stage?.entry_prompt_hint ?? '' },
      model: model || project.model || '',
      facts,
      inherited,
      inFolder: Boolean(project.folder_id),
      context: project.context,
      references: referenceMaterial,
      earlier: template
        ? template.stages.slice(0, Math.max(0, template.stages.findIndex((x) => x.id === stageId))).map((x) => ({ stage: x.id, version: stages[x.id]?.versions.at(-1) }))
        : [],
      brief: project,
      presets: presetsInUse(project, knownPresets()),
      role: stage ? stageRoleRecord(project, stage) : undefined,
    });
  } catch {
    return null;
  }
}

export const useProjectStore = create<ProjectState>()((set, get) => ({
  projectId: null,
  project: null,
  artifact: null,
  versions: [],
  stages: {},
  evaluations: {},
  events: null,
  eventsError: null,
  template: null,
  recommendations: [],
  tasks: [],
  files: [],
  facts: [],
  sources: [],
  codeRuns: [],
  runRecords: [],
  references: [],
  referenceMaterial: [],
  inheritedSource: null,
  lastWeb: null,
  activeVersionId: null,
  loading: false,
  error: null,
  saveState: 'idle',
  conflict: null,

  async loadProject(id, options) {
    // A background reload asked for by a project the user has since left (a
    // late chat or Go callback) is dropped: it switched the store back to the
    // old project under the new one's page, and the side chat showed another
    // subject (25 Oct, Sean).
    if (options?.background && get().projectId !== null && get().projectId !== id) return;
    const background = Boolean(options?.background) && get().projectId === id && get().project !== null;
    if (background) {
      // Let an in-progress save land first, so what loads includes it.
      if (inFlight) await inFlight.catch(() => undefined);
    } else {
      clearTimer();
      pendingPatch = {};
      retryAttempt = 0;
      // Another project's row is not shown, or worked on, under this one's page
      // while it loads (18 Nov): the page paired it with the old workflow.
      const switching = get().projectId !== id;
      set({ loading: true, error: null, projectId: id, saveState: 'idle', conflict: null, ...(switching ? { project: null } : {}) });
    }

    // The person's presets, by name, for what each version records it was made with (L-482): known before a
    // version is saved, not only once a preset list has been opened. Never waited on; a failed read names none.
    if (!background) void listMyPresets().catch(() => undefined);

    try {
      const project = await getProject(id);
      if (get().projectId !== id) return;
      if (!project) {
        set({ loading: false, error: 'Project not found.', project: null });
        return;
      }

      // A missing recommendations or tasks row set must not take the project
      // down: the derived half of the panel still works. Events do not fail to
      // an empty log — that reads as a reset project (4 Oct). They stay null,
      // or keep the log already on hand on a background reload, and say so.
      const [artifacts, loadedEvents, recommendations, tasks, files, facts, sources, referenced, codeRuns, inheritedSource, runRecords] = await Promise.all([
        listArtifacts(id),
        listWorkflowEvents(id).catch(() => null),
        listRecommendations(id).catch(() => [] as Recommendation[]),
        listTasks(id).catch(() => [] as ProjectTask[]),
        listProjectFiles(id).catch(() => [] as ProjectFile[]),
        // Not [] on a failed read: prompts built from no facts would read as
        // the facts having been withdrawn. Keep what was last read.
        listProjectFacts(id).catch(() => (get().projectId === id ? get().facts : [])),
        listProjectSources(id).catch(() => (get().projectId === id ? get().sources : [])),
        // Like facts: a failed read keeps what was last read, never "no references".
        readReferences(id).catch(() =>
          get().projectId === id ? { references: get().references, referenceMaterial: get().referenceMaterial } : { references: [], referenceMaterial: [] }
        ),
        // Like facts: a failed read keeps what was last read, never "nothing has run".
        listCleanRunIds(id).catch(() => (get().projectId === id ? get().codeRuns : [])),
        // Like facts: a failed read keeps what was last read, never "no folder rules".
        readInherited(project.folder_id, true, project.id).catch(() => (get().projectId === id ? get().inheritedSource : null)),
        // Like facts: a failed read keeps the runs last read (L-508).
        listRunRecords(id).catch(() => (get().projectId === id ? get().runRecords : [])),
      ]);

      // A Book project has thirteen artifacts, not one. Load them all and index
      // by stage; picking `kind === 'output'` could only ever describe a
      // single-output project, which is the shape this replaces.
      const stages: Record<string, StageBundle> = {};
      const allVersions = await Promise.all(
        artifacts.map(async (a) => ({ artifact: a, versions: await listVersions(a.id) }))
      );
      for (const bundle of allVersions) {
        const stageId = bundle.artifact.stage_id;
        if (!stageId) continue;
        // A derived-outline workflow puts TWO artifacts on its drafting stage:
        // the outline it approves, and the paper it writes. The outline is a
        // companion to the stage rather than its output, so it never claims the
        // bundle — letting it win would make the drafting renderer read an
        // outline as its manuscript and every exit criterion answer about the
        // wrong row.
        const held = stages[stageId];
        if (held && bundle.artifact.kind === OUTLINE_ARTIFACT_KIND) continue;
        if (held && held.artifact?.kind !== OUTLINE_ARTIFACT_KIND) continue;
        stages[stageId] = bundle;
      }

      const artifact = artifacts.find((a) => a.kind === 'output') ?? artifacts[0] ?? null;
      const versions = allVersions.find((b) => b.artifact.id === artifact?.id)?.versions ?? [];

      const evaluations: Record<string, Evaluation> = {};
      // Only head versions' evaluations are needed to render; the rest load
      // lazily when the user opens version history.
      //
      // Every stage's head, not just the project artifact's. The 65 imported
      // projects carry 128 evaluation rows against stage artifacts, and loading
      // only the project-level one left every score invisible on exactly the
      // projects that have them.
      const heads = new Set<string>();
      const projectHead = versions[versions.length - 1];
      if (projectHead) heads.add(projectHead.id);
      for (const bundle of Object.values(stages)) {
        const head = bundle.versions[bundle.versions.length - 1];
        if (head) heads.add(head.id);
      }
      // And the version each standing approval was given on (7 Dec production pass, L-461): an approval given
      // before the check rule is judged by that version's check, and once a later version is written it is not a
      // head. Without it a copy's "approved v6" read "without a check" though v6 was checked before it.
      for (const [criterionId, versionId] of Object.entries(project?.manual_check_versions ?? {})) {
        if (versionId && project?.manual_checks?.[criterionId]) heads.add(versionId);
      }

      // In parallel: this is one round trip per stage, and a thirteen-stage
      // Book would otherwise serialise thirteen of them behind each other.
      const loaded = await Promise.all(
        [...heads].map(async (id) => [id, await getEvaluation(id)] as const)
      );
      for (const [id, evaluation] of loaded) {
        if (evaluation) evaluations[id] = evaluation;
      }
      // A stage whose newest version has no check, or one that did not run: its last
      // check of an earlier version, for the page to show folded under that version
      // (17 Nov hand pass: only heads were loaded, so after a reload the line saying
      // "not checked yet; the last check was of v2" never appeared).
      const unchecked = Object.values(stages).filter((b) => {
        const head = b.versions.at(-1);
        return head && b.versions.length > 1 && (!evaluations[head.id] || isFailedEvaluation(evaluations[head.id]));
      });
      const earlier = await Promise.all(
        unchecked.map((b) => recentEvaluationsOf(b.versions.slice(0, -1).map((v) => v.id)).catch(() => [] as Evaluation[]))
      );
      for (const evaluation of earlier.flat()) {
        if (evaluation.version_id && !evaluations[evaluation.version_id]) evaluations[evaluation.version_id] = evaluation;
      }
      const head = projectHead;
      const events = loadedEvents ?? (background ? get().events : null);
      // Another project was opened while this one loaded: its load wins.
      if (get().projectId !== id) return;

      set({
        // Unsaved local edits stay on screen over the freshly loaded row; the
        // pending flush will send them with the new revision.
        // A background read that left before a save landed carries an older
        // revision: the newer copy stays, or the next save meets "changed in
        // another tab" with one tab open (2 Nov).
        project: background
          ? (get().project?.revision ?? -1) > project.revision
            ? get().project!
            : { ...project, ...pendingPatch }
          : project,
        artifact,
        versions,
        stages,
        evaluations,
        events,
        eventsError: events === null ? "This project's history could not be loaded." : null,
        recommendations,
        tasks,
        files,
        facts,
        sources,
        codeRuns,
        runRecords,
        ...referenced,
        inheritedSource,
        activeVersionId: head?.id ?? null,
        loading: false,
        // A reload that worked clears a refresh failure; a save failure keeps
        // its own state and label.
        ...(get().saveState === 'error' ? {} : { error: null }),
      });
    } catch (err) {
      if (get().projectId !== id) return;
      set({ loading: false, error: err instanceof Error ? err.message : 'Failed to load project.' });
    }
  },

  closeProject() {
    clearTimer();
    pendingPatch = {};
    retryAttempt = 0;
    set({
      projectId: null,
      project: null,
      artifact: null,
      versions: [],
      stages: {},
      evaluations: {},
      events: null,
      eventsError: null,
      recommendations: [],
      tasks: [],
      files: [],
      facts: [],
  sources: [],
      codeRuns: [],
      runRecords: [],
      references: [],
      referenceMaterial: [],
      inheritedSource: null,
      lastWeb: null,
      activeVersionId: null,
      saveState: 'idle',
      conflict: null,
      error: null,
    });
  },

  async appendEvent(event) {
    const { project } = get();
    if (!project) throw new Error('No project open.');
    await appendWorkflowEvent(project.id, project.user_id, event);
    // Leaving a stage retires the proposals raised on it — "Move on to
    // Drafting" has nothing to say once the project is in Revision (A5). A
    // failure here is not a failure of the event: the panel hides such rows
    // anyway, and the next stage move tries again.
    const retire =
      STAGE_LEAVING.has(event.type)
        ? supersedePending(project.id, { stageId: event.stage_id })
        : event.type === 'project_finalized'
          ? supersedePending(project.id, { kind: 'stage_transition' })
          : Promise.resolve([]);
    const [events, retired] = await Promise.all([
      get().refreshEvents().catch((err) => {
        throw new EventRecordedError(err);
      }),
      retire.catch(() => [] as string[]),
    ]);
    if (retired.length) get().markSuperseded(retired);
    return events;
  },

  setTemplate(template) {
    set({ template });
  },

  markSuperseded(ids) {
    if (!ids.length) return;
    const gone = new Set(ids);
    set((s) => ({
      recommendations: s.recommendations.map((r) =>
        gone.has(r.id) && r.status === 'pending' ? { ...r, status: 'superseded' as const } : r
      ),
    }));
  },

  async refreshEvents() {
    const { projectId } = get();
    if (!projectId) return [];
    const events = await listWorkflowEvents(projectId);
    // Only if the same project is still open: a reload that lands after the
    // user has moved on must not file one project's log under another.
    if (get().projectId === projectId) set({ events, eventsError: null });
    return events;
  },

  async refresh() {
    const { projectId } = get();
    if (projectId) await get().loadProject(projectId, { background: true });
  },

  async reloadReferences() {
    const id = get().projectId;
    if (!id) return;
    const referenced = await readReferences(id);
    if (get().projectId === id) set(referenced);
  },

  async reloadInherited() {
    const id = get().projectId;
    const folderId = get().project?.folder_id;
    if (!id) return;
    const inheritedSource = await readInherited(folderId, true, id);
    if (get().projectId === id) set({ inheritedSource });
  },

  async reloadRecommendations() {
    const { projectId } = get();
    if (!projectId) return;
    const [recommendations, tasks] = await Promise.all([listRecommendations(projectId), listTasks(projectId)]);
    if (get().projectId === projectId) set({ recommendations, tasks });
  },

  upsertRecommendation(row) {
    set((s) => ({
      recommendations: s.recommendations.some((r) => r.id === row.id)
        ? s.recommendations.map((r) => (r.id === row.id ? row : r))
        : [...s.recommendations, row],
    }));
  },

  addSources(rows, search) {
    set((s) => ({
      sources: [...s.sources, ...rows.filter((r) => !s.sources.some((o) => o.id === r.id))],
      ...(search !== undefined ? { lastWeb: search } : {}),
    }));
  },

  noteCodeRun(runId) {
    set((s) => (s.codeRuns.includes(runId) ? {} : { codeRuns: [...s.codeRuns, runId] }));
  },

  noteRunRecord(run) {
    set((s) => (s.runRecords.some((r) => r.id === run.id)
      ? {}
      : { runRecords: [...s.runRecords, { ...run, number: (s.runRecords.at(-1)?.number ?? 0) + 1 }] }));
  },

  upsertTask(task) {
    set((s) => ({
      tasks: s.tasks.some((t) => t.id === task.id)
        ? s.tasks.map((t) => (t.id === task.id ? task : t))
        : [...s.tasks, task],
    }));
  },

  patchProject(patch) {
    const { project } = get();
    if (!project) return;

    // Optimistic locally so typing stays responsive; the flush reconciles.
    set({ project: { ...project, ...patch }, saveState: 'saving' });
    // Accumulate field patches rather than whole snapshots — sending the whole
    // object on a debounce is a lost-update generator when two fields are
    // edited in different tabs.
    pendingPatch = { ...pendingPatch, ...patch };

    clearTimer();
    timer = setTimeout(() => void get().flush(), DEBOUNCE_MS);
  },

  async retrySave() {
    retryAttempt = 0;
    await get().flush();
  },

  async flush() {
    clearTimer();
    // Serialise: wait for the save already on the wire, then send what has
    // accumulated since, against the revision that save produced.
    while (inFlight) await inFlight.catch(() => undefined);

    const { project } = get();
    const patch = pendingPatch;
    if (!project || Object.keys(patch).length === 0) return;

    pendingPatch = {};
    const request = updateProject(project.id, patch, project.revision);
    inFlight = request.then(
      () => undefined,
      () => undefined
    );
    try {
      const updated = await request;
      // Characters typed while the request was out are still in pendingPatch;
      // replacing the project with the server row alone made the text jump back.
      retryAttempt = 0;
      set({ project: { ...updated, ...pendingPatch }, saveState: 'saved', error: null });
      if (Object.keys(pendingPatch).length > 0) set({ saveState: 'saving' });
    } catch (err) {
      if (err instanceof ProjectConflictError) {
        // Never resolve automatically: the local edit is what the user just
        // typed, and the server copy is someone else's work.
        set({
          saveState: 'conflict',
          conflict: { serverProject: err.current, localPatch: patch },
        });
        return;
      }
      // Keep the patch so the next flush retries it rather than dropping the edit.
      pendingPatch = { ...patch, ...pendingPatch };
      set({ saveState: 'error', error: err instanceof Error ? err.message : 'Save failed.' });
      const delay = RETRY_DELAYS_MS[retryAttempt];
      if (delay !== undefined && !timer) {
        retryAttempt += 1;
        timer = setTimeout(() => void get().flush(), delay);
      }
    } finally {
      inFlight = null;
    }
  },

  async appendVersion(version, evaluation) {
    const { artifact } = get();
    if (!artifact) throw new Error('No artifact open.');

    // Write before touching local state: a failed write must not leave the UI
    // showing a version that does not exist.
    const created = await appendVersionRow(artifact, version);

    let saved: Evaluation | null = null;
    if (evaluation) saved = await saveEvaluation(created, evaluation);

    set((s) => ({
      artifact: {
        ...artifact,
        current_version_id: created.id,
        version_count: created.version_number,
        revision: artifact.revision + 1,
      },
      versions: [...s.versions, created],
      activeVersionId: created.id,
      evaluations: saved ? { ...s.evaluations, [created.id]: saved } : s.evaluations,
    }));

    return created;
  },

  async ensureStageArtifact(stageId, name) {
    const { stages, project } = get();
    const existing = stages[stageId]?.artifact;
    if (existing) return existing;
    if (!project) throw new Error('No project open.');

    const created = await createArtifact(project.id, project.user_id, 'output', name, stageId);
    set((s) => ({ stages: { ...s.stages, [stageId]: { artifact: created, versions: [] } } }));
    return created;
  },

  async appendStageVersion(stageId, name, rawVersion, evaluation, options) {
    const artifact = await get().ensureStageArtifact(stageId, name);
    // What the user removed stays out of every version the user did not write
    // themselves (28 Oct, HarborDesk: a removed sentence came back). Here, the
    // one place every stage version is saved, so no path can bring it back.
    const kept = withoutModelSourcesList(keptOut(get().stages, rawVersion));
    // The version records the mode the stage is worked in (26 Nov): callers passed
    // the project's, which was wrong whenever PromptMaster chose per step. A stage
    // the pinned template does not hold (one added while running) keeps the caller's.
    const { project: owner, template: pinned } = get();
    const ofStage = pinned?.stages.find((s) => s.id === stageId);
    const version = owner && ofStage ? { ...kept, mode: modeForStage(owner, ofStage) } : kept;
    // Read the artifact back out of the store rather than reusing the one
    // above: version_count and revision move with every append, and a stale
    // copy would write version 2 twice.
    const current = get().stages[stageId]?.artifact ?? artifact;

    // A revision is a proposal until it passes the commit check: nothing
    // empty or wrong-shaped becomes the stage's current work (4 Oct, Options).
    const head = get().stages[stageId]?.versions.find((v) => v.id === current.current_version_id);
    // No change, no new version (L-365): the version that stands is returned, and nothing is reopened.
    const approvedOn = Object.entries(owner?.manual_check_versions ?? {}).filter(([id]) => owner?.manual_checks?.[id]).map(([, v]) => v as string);
    if (head && unchangedRevision(head, version.content, version.source_operation, approvedOn) && (version.base_content === undefined || (version.base_content ?? '') === (head.content ?? ''))) {
      return head;
    }
    const refused = checkCommit({
      before: head?.content,
      after: version.content,
      operation: version.source_operation,
      ...(version.base_content !== undefined ? { base: version.base_content } : {}),
      ...(head?.source_operation ? { beforeOperation: head.source_operation } : {}),
      ...(version.instruction ? { instruction: version.instruction } : {}),
    });
    if (refused) {
      // The attempt stays in the history (5 Oct): what tried to save, and why
      // not. Best effort — the refusal stands whether or not it is recorded.
      const byGo = version.source_operation.startsWith('agent_');
      // The version the revision was made from, not the head it met: they
      // differ exactly when the refusal is "the stage changed meanwhile".
      const versions = get().stages[stageId]?.versions ?? [];
      const base = version.base_content !== undefined ? [...versions].reverse().find((v) => (v.content ?? '') === (version.base_content ?? '')) : head;
      void get()
        .appendEvent({
          type: 'revision_refused',
          stage_id: stageId,
          actor: byGo ? 'system' : 'user',
          reason: refused,
          payload: {
            operation: version.source_operation,
            base_version_id: base?.id ?? null,
            head_version_id: head?.id ?? null,
            // What was refused, so a later look can tell a real loss from a
            // guard that misread a restructure (18 Oct, Theory of Everything).
            refused_content: version.content.slice(0, 40_000),
          },
        })
        .catch(() => undefined);
      throw new RefusedRevision(refused);
    }

    // What it was made with, recorded with it (Sean, 23 Nov: "see the prompt version, source
    // transcript, and requirements applied"; L-281). A caller that knows better passes its own.
    const used = version.inputs_used !== undefined ? version.inputs_used : inputsUsedNow(get(), stageId, version.model);
    const created = await appendVersionRow(current, { ...version, inputs_used: used && version.role ? { ...used, role: version.role } : used });

    let saved: Evaluation | null = null;
    if (evaluation) saved = await saveEvaluation(created, evaluation);

    // A new head: the fixes proposed for the old text are about text that
    // no longer exists (A5). The rows the caller is about to accept stay.
    void get().retireStageProposals(stageId, options?.keepRecommendations);

    set((s) => {
      const bundle = s.stages[stageId] ?? { artifact: current, versions: [] };
      return {
        stages: {
          ...s.stages,
          [stageId]: {
            artifact: {
              ...current,
              current_version_id: created.id,
              version_count: created.version_number,
              revision: current.revision + 1,
            },
            versions: [...bundle.versions, created],
          },
        },
        evaluations: saved ? { ...s.evaluations, [created.id]: saved } : s.evaluations,
      };
    });

    // H1b (Sean, 7 Oct, workshop): a revised Output left the final review
    // presenting v1 as current. A save reopens the done work after this stage,
    // which was built on the version just replaced. Best effort: the version
    // is saved either way, and a failure here is logged, not thrown at a
    // caller that would then report the save as failed.
    const { template, events } = get();
    if (template && events) {
      const drafted = new Set(Object.entries(get().stages).filter(([, b]) => b.versions.at(-1)?.content?.trim()).map(([id]) => id));
      // Confirming proposals changes no row a later stage read (L-66): on the
      // sequence-proof replay, confirming 15 statuses on two finished tables
      // would have reopened every stage after them.
      // Nor does a version that only rewords the last (25 Oct): each repair
      // Go made reopened the stages after the one it repaired.
      const state = projectState(template, events);
      // Nor does one that only records review rows the deliverable already
      // carries out (4 Nov): reopening the deliverable would revise it again.
      // Nor does one that only says a row is settled by the user's answer (12 Nov).
      // Nor does one that holds the same text as the version it follows (L-478): nothing anyone read changed.
      // A stage repaired after a change is the exception: what was built on it is checked again with the change
      // known, as before (D6, 8 Oct), even when the repair kept the wording.
      const sameText = Boolean(head) && (head?.content ?? '') === version.content && state.stages[stageId]?.status !== 'stale';
      const later = options?.keepLaterStages || sameText || onlyConfirmsProposals(head?.content, version.content) || onlyRewords(head?.content, version.content) || onlyRecordsCarriedOut(head?.content, version.content) || onlySettles(head?.content, version.content)
        ? []
        : laterDoneStages(template, state, laterOf(template, stageId, options?.writtenFor), drafted);
      // A reopened draft in progress is answered by this version (13 Oct); the
      // event is what says so, even when nothing after it is affected.
      const answersReopen = state.stages[stageId]?.status === 'stale' && state.stages[stageId]?.stale?.was === 'in_progress';
      // 17 Nov (Hidden Innovation): with the stages after it already reopened,
      // no event was written, and their reason went on saying "(now v1)" beside
      // a current v2; Go then told the user v1 was the latest. The event names the
      // version, and the projection updates the reason it already gives.
      // The same text again names no new version to them (L-478): their reasons keep the version that changed.
      const laterStale = !sameText && template.stages.slice(template.stages.findIndex((s) => s.id === stageId) + 1).some((s) => state.stages[s.id]?.status === 'stale');
      if (later.length || answersReopen || laterStale) {
        await get()
          .appendEvent({
            type: 'stage_version_saved',
            stage_id: stageId,
            actor: version.source_operation.startsWith('agent_') ? 'system' : 'user',
            payload: { version_id: created.id, version_number: created.version_number, prior_version_id: head?.id ?? null, affected: later },
          })
          .catch((err) => console.error('[H1b] could not record the save for recheck', err));
      }
    }

    return created;
  },

  async recordStageEvaluation(stageId, versionId, evaluation) {
    const bundle = get().stages[stageId];
    const version = bundle?.versions.find((v) => v.id === versionId);
    if (!version) throw new Error('That version is no longer open.');

    const saved = await saveEvaluation(version, evaluation);
    set((s) => ({ evaluations: { ...s.evaluations, [versionId]: saved } }));
    return saved;
  },

  async retireStageProposals(stageId, keep) {
    const { project } = get();
    if (!project) return;
    const retired = await supersedePending(project.id, { stageId, except: keep }).catch(() => [] as string[]);
    if (retired.length) get().markSuperseded(retired);
  },

  async restoreStageVersion(stageId, versionId) {
    const bundle = get().stages[stageId];
    const target = bundle?.versions.find((v) => v.id === versionId);
    if (!bundle?.artifact || !target) throw new Error('Version not found.');

    // Restore appends rather than mutating, so restoring is itself undoable.
    // Its record of what it was made with comes with it (L-281); read here, not loaded with the list.
    // Its check comes with it only when nothing that check read has changed since (L-428).
    const { template: tpl, events: log, project: p, stages: all } = get();
    const changedAt = inputsChangedAt(
      tpl?.stages.map((x) => x.id) ?? [], stageId,
      (id) => all[id]?.versions.at(-1)?.created_at,
      lastBriefChangeAt(log ?? [], p?.facts ?? [])
    );
    const created = await restoreVersionRow(bundle.artifact, { ...target, inputs_used: await getInputsUsed(target.id).catch(() => null) }, changedAt);
    void get().retireStageProposals(stageId);
    set((s) => ({
      stages: {
        ...s.stages,
        [stageId]: {
          artifact: {
            ...bundle.artifact!,
            current_version_id: created.id,
            version_count: created.version_number,
            revision: bundle.artifact!.revision + 1,
          },
          versions: [...bundle.versions, created],
        },
      },
    }));

    // H1c (9 Oct): a restore changes the stage as much as a save does, so the
    // done work after it — built on the version replaced — is reopened the
    // same way (H1b). Restoring the version that is already current changes nothing.
    const head = bundle.versions.at(-1);
    const { template, events } = get();
    if (template && events && head && head.content !== target.content) {
      const drafted = new Set(Object.entries(get().stages).filter(([, b]) => b.versions.at(-1)?.content?.trim()).map(([id]) => id));
      const later = laterDoneStages(template, projectState(template, events), stageId, drafted);
      if (later.length) {
        await get()
          .appendEvent({
            type: 'stage_version_saved',
            stage_id: stageId,
            actor: 'user',
            payload: { version_id: created.id, version_number: created.version_number, prior_version_id: head.id, affected: later, restored_from_version_id: target.id },
          })
          .catch((err) => console.error('[H1c] could not record the restore for recheck', err));
      }
    }
  },

  async setStageSummary(stageId, summary) {
    const bundle = get().stages[stageId];
    if (!bundle?.artifact) return;
    if ((bundle.artifact.summary ?? '') === summary) return;

    await saveArtifactSummary(bundle.artifact.id, summary);
    set((s) => {
      const current = s.stages[stageId];
      if (!current?.artifact) return {};
      return {
        stages: {
          ...s.stages,
          [stageId]: { ...current, artifact: { ...current.artifact, summary } },
        },
      };
    });
  },

  async setStageFigures(stageId, figures) {
    const bundle = get().stages[stageId];
    if (!bundle?.artifact) return;
    await saveArtifactFigures(bundle.artifact.id, figures);
    set((s) => {
      const current = s.stages[stageId];
      if (!current?.artifact) return {};
      return { stages: { ...s.stages, [stageId]: { ...current, artifact: { ...current.artifact, key_figures: figures } } } };
    });
  },

  async restoreVersion(versionId) {
    const { artifact, versions } = get();
    const target = versions.find((v) => v.id === versionId);
    if (!artifact || !target) throw new Error('Version not found.');

    const created = await restoreVersionRow(artifact, { ...target, inputs_used: await getInputsUsed(target.id).catch(() => null) });
    const evaluation = await getEvaluation(created.id);

    set((s) => ({
      artifact: {
        ...artifact,
        current_version_id: created.id,
        version_count: created.version_number,
        revision: artifact.revision + 1,
      },
      versions: [...s.versions, created],
      activeVersionId: created.id,
      evaluations: evaluation ? { ...s.evaluations, [created.id]: evaluation } : s.evaluations,
    }));
  },

  async rateVersion(versionId, rating) {
    await rateVersionRow(versionId, rating);
    set((s) => ({
      versions: s.versions.map((v) => (v.id === versionId ? { ...v, user_rating: rating } : v)),
    }));
  },

  async setVersionColour(versionId, colour, field = 'colour') {
    await setVersionColourRow(versionId, colour, field);
    const paint = (vs: ArtifactVersion[]) =>
      vs.some((v) => v.id === versionId) ? vs.map((v) => (v.id === versionId ? { ...v, [field]: colour } : v)) : vs;
    set((s) => ({
      versions: paint(s.versions),
      stages: Object.fromEntries(Object.entries(s.stages).map(([id, b]) => [id, { ...b, versions: paint(b.versions) }])),
    }));
  },

  setActiveVersion(versionId) {
    // Viewing only. Restoring is a separate, explicit action that appends —
    // conflating them would make browsing history mutate the project.
    set({ activeVersionId: versionId });
  },

  async resolveConflict(choice) {
    const { conflict, projectId } = get();
    if (!conflict || !projectId) return;

    if (choice === 'reload') {
      set({ conflict: null, saveState: 'idle' });
      await get().loadProject(projectId);
      return;
    }

    // keep-mine: re-apply the local patch on top of the current server
    // revision. This is a deliberate overwrite, chosen by the user.
    const server = conflict.serverProject ?? (await getProject(projectId));
    if (!server) {
      set({ error: 'This project was deleted elsewhere.', conflict: null, saveState: 'error' });
      return;
    }
    pendingPatch = { ...conflict.localPatch, ...pendingPatch };
    set({ project: { ...server, ...conflict.localPatch }, conflict: null, saveState: 'saving' });
    await get().flush();
  },
}));

/** Ensure a project has an output artifact; used when opening a fresh project. */
export async function ensureOutputArtifact(
  projectId: string,
  userId: string
): Promise<Artifact> {
  const artifacts = await listArtifacts(projectId);
  const existing = artifacts.find((a) => a.kind === 'output');
  if (existing) return existing;
  return createArtifact(projectId, userId, 'output', 'Output');
}
