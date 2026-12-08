'use client';

import { contextForRequest } from '@/lib/data/context-for-request';
import { materialWithInherited } from '@/lib/folders/inheritance';
import { keepFound, webAccessOf } from '@/lib/workflow/web-found';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useT } from '@/lib/i18n/i18n-provider';
import { tr } from '@/lib/i18n/store';

import { DerivedOutlineNotice } from './derived-outline-notice';
import { OutlineEditor } from './outline-editor';
import { OutlineHistory } from './outline-history';
import { derivedOutlineDrift, type OutlineForm } from '@/lib/workflow/derived-outline';
import { api } from '@/lib/api/client';
import {
  applyItemRegeneration,
  countNamedSections,
  emptyDocument,
  outlineHistory,
  parseOutlineDocument,
  staleDrafts,
} from '@/lib/outline/model';
import { approveOutline, generateOutlineDraft, loadOutline, stagesAfterPlan } from '@/lib/outline/actions';
import type { WorkflowTemplate } from '@/lib/workflow/types';
import { applyOutlineEdit } from '@/lib/outline/use-outline-draft';
import {
  approvedOutlineVersionId,
  commitOutlineVersion,
  outlineApprovals,
  saveOutlineDraft,
} from '@/lib/supabase/outline';
import type { OutlineDocument, OutlineItem, SectionDraftBinding } from '@/types/outline';
import type { Artifact, ArtifactVersion, Project } from '@/types/project';
import type { PanelStepReporter } from '@/lib/workflow/next-action';
import { useReportPanelStep } from '@/components/workflow/use-report-panel-step';
import type { PMInput } from '@/types';
import type { WorkflowEvent } from '@/lib/workflow/types';

/**
 * The outline stage, wired.
 *
 * Deliberately loads its own artifact rather than reading one from the project
 * store: the store's artifact loading is being reshaped to index artifacts by
 * stage, and an outline stage that owns its own (project, stage, 'outline') row
 * needs nothing from that work to be correct.
 *
 * `derived` is the only thing separating a Book outline from a Research one,
 * and it changes where the starting point comes from — not what happens
 * afterwards. Derived or hand-built, the outline is committed as an ordinary
 * artifact version, approved by an ordinary `outline_approved` event, and drafted
 * by the same job queue. There is no second path downstream of this component,
 * which is what lets Research inherit FR-05 resumption for free.
 */

const DRAFT_SAVE_DELAY_MS = 800;

interface Props {
  project: Project;
  stageId: string;
  events: WorkflowEvent[];
  /** Called after an approval, so the workspace can re-read the event log. */
  onEventsChanged?: () => void | Promise<unknown>;
  /** The workflow, so a plan knows what later stages do and leaves it to them (5 Nov). */
  template?: Pick<WorkflowTemplate, 'stages'>;
  /** The earlier stages' current text: a generated plan follows the parts they set out (1 Dec second pass). */
  governing?: string;
  /** Prose already written, per outline item. Owned by the drafting surface. */
  drafts?: SectionDraftBinding[];
  onRewriteSection?: (itemId: string) => void;
  /**
   * Derived mode (`outline_stage: 'derived'`).
   *
   * A pure function of the template and the stages already completed. Supplied
   * as a callback rather than a value so the panel can re-run it — that is what
   * makes "the source stage changed" answerable without a model call.
   */
  derive?: (form?: OutlineForm['id']) => OutlineItem[];
  /** The forms the write-up can take, when the workflow offers more than one. */
  forms?: OutlineForm[];
  /** Which form an existing outline is in, from its sections. */
  formOf?: (items: OutlineItem[]) => OutlineForm['id'];
  /** The form to start from when there is no outline yet. */
  defaultForm?: OutlineForm['id'];
  /**
   * Called after an approval, with the version and the document it pinned.
   *
   * The outline lives in `artifact_versions`; drafting reads
   * `artifacts.long_form`. Approving has to materialise one into the other, and
   * the caller owns that write because it owns the drafting artifact.
   */
  onApproved?: (version: ArtifactVersion, doc: OutlineDocument) => void | Promise<void>;
  /**
   * The number of named sections on screen, reported as the user edits
   * (PM-01). The panel keeps its own state — the unsaved draft in
   * `outline_draft` plus its own version list — so without this the stage's
   * "outline has sections" criterion read a count the workspace never had,
   * and stayed at 0 however many sections were visible.
   */
  onItemCountChange?: (count: number) => void;
  /**
   * The outline on screen while it differs from the saved one (null once saved or discarded): the side chat
   * reads it, so "Which section is weakest?" is asked of the outline the user sees (8 Dec).
   */
  onDraftChange?: (draft: OutlineDocument | null) => void;
  /** Report the panel's next step to the stage bar (PM-06). */
  onPanelStep?: PanelStepReporter;
  readOnly?: boolean;
  /** Changes when something other than this panel wrote a version (Go mode); the panel re-reads. */
  refreshToken?: number;
}

function inputsFor(project: Project): PMInput {
  return {
    objective: project.objective,
    audience: project.audience,
    constraints: project.constraints,
    output_format: project.output_format,
    context: contextForRequest(materialWithInherited(project.context ?? '', project.inherited), [project.objective, project.title, 'outline chapters sections contents structure'].join('\n')).context,
    ...(project.sample_output?.trim() ? { sample_output: project.sample_output } : {}),
    ...(project.third_party?.length ? { third_party: project.third_party } : {}),
    mode: project.mode,
    custom_name: project.custom_name,
    custom_preamble: project.custom_preamble,
    custom_tone: project.custom_tone,
    session_facts: project.session_facts,
  };
}

export function OutlineStagePanel({
  project,
  stageId,
  template,
  governing,
  events,
  onEventsChanged,
  drafts = [],
  onRewriteSection,
  derive,
  forms = [],
  formOf,
  defaultForm = 'full',
  onApproved,
  onItemCountChange,
  onDraftChange,
  onPanelStep,
  readOnly = false,
  refreshToken = 0,
}: Props) {
  const t = useT();
  const [artifact, setArtifact] = useState<Artifact | null>(null);
  const [versions, setVersions] = useState<ArtifactVersion[]>([]);
  const [draft, setDraft] = useState<OutlineDocument | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [regeneratingItemId, setRegeneratingItemId] = useState<string | null>(null);
  const [regeneratingAll, setRegeneratingAll] = useState(false);
  // The form to lay the write-up out in. Follows the outline once there is one.
  const [chosenForm, setForm] = useState<OutlineForm['id'] | null>(null);

  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  // Read inside the load effect without making the derivation a dependency of
  // it: re-deriving is cheap and deterministic, but re-fetching the artifact
  // every time the parent re-renders is not.
  const defaultFormRef = useRef(defaultForm);
  defaultFormRef.current = defaultForm;
  const deriveRef = useRef(derive);
  useEffect(() => {
    deriveRef.current = derive;
  }, [derive]);

  // The first load shows the skeleton; a later one (the store caught up with
  // a version something else wrote — Go mode's outline) is silent, and never
  // replaces a draft the user is typing into.
  const loadedOnce = useRef(false);
  /**
   * The working copy is the untouched derivation, not the user's edits. When
   * a version then appears from elsewhere (Go mode built the same outline),
   * the copy gives way to it; kept, it read "Unsaved changes" over an
   * outline the user had never touched.
   */
  const seededRef = useRef(false);
  useEffect(() => {
    let live = true;
    const silent = loadedOnce.current;
    if (!silent) setLoading(true);
    loadOutline({ id: project.id, user_id: project.user_id }, stageId)
      .then(async ({ artifact: found, versions: rows, draft: saved }) => {
        if (!live) return;
        loadedOnce.current = true;
        setArtifact(found);
        setVersions(rows);
        if (silent) {
          if (seededRef.current && rows.length > 0) {
            seededRef.current = false;
            setDraft(saved);
          } else setDraft((current) => current ?? saved);
          return;
        }

        // The derivation is the starting point on a stage that has never been
        // opened. It is NOT written to the database here: it is a pure function
        // of work already recorded, so re-deriving it on the next visit gives
        // the same document, and a draft row for something nobody has touched
        // is a row that can go stale on its own.
        const seed = deriveRef.current;
        if (!saved && rows.length === 0 && seed) {
          const items = seed(defaultFormRef.current);
          seededRef.current = items.length > 0;
          setDraft(items.length ? { ...emptyDocument(), items } : null);
        } else {
          setDraft(saved);
        }
      })
      .catch((e: unknown) => live && setError(e instanceof Error ? e.message : tr('ol.couldNotOpen')))
      .finally(() => live && !silent && setLoading(false));
    return () => {
      live = false;
    };
  }, [project.id, project.user_id, stageId, refreshToken]);

  useEffect(
    () => () => {
      if (saveTimer.current) clearTimeout(saveTimer.current);
    },
    []
  );

  const approvals = useMemo(() => outlineApprovals(events), [events]);
  const approvedVersionId = useMemo(() => approvedOutlineVersionId(events), [events]);
  const approvedIds = useMemo(() => new Set(approvals.map((a) => a.outline_version_id)), [approvals]);

  const head = versions.at(-1) ?? null;
  const headDocument = useMemo(
    () => (head ? parseOutlineDocument(head.content) : emptyDocument()),
    [head]
  );
  const headApproved = head ? approvedIds.has(head.id) : false;
  const doc = draft ?? headDocument;

  const form: OutlineForm['id'] = chosenForm ?? (doc.items.length && formOf ? formOf(doc.items) : defaultForm);
  const namedSections = countNamedSections(doc);
  useEffect(() => {
    if (!loading) onItemCountChange?.(namedSections);
  }, [namedSections, loading, onItemCountChange]);
  useEffect(() => {
    if (loading || !onDraftChange) return;
    // After typing pauses: the workspace redraws on each report, and a title is typed a letter at a time.
    const timer = setTimeout(() => onDraftChange(draft), 400);
    return () => clearTimeout(timer);
  }, [draft, loading, onDraftChange]);
  // Gone from the page, it leaves nothing behind for the chat to read.
  useEffect(() => () => onDraftChange?.(null), [onDraftChange]);

  const approvedVersion = versions.find((v) => v.id === approvedVersionId) ?? null;
  const forkedFrom = draft?.forked_from_version_id
    ? (versions.find((v) => v.id === draft.forked_from_version_id)?.version_number ?? null)
    : null;

  /**
   * Has the work behind this outline moved since it was approved?
   *
   * Only asked once there IS an approved version — before that the outline is
   * still a draft and re-deriving it costs nothing to say. Reported, never
   * applied: silently re-deriving over an approved outline would pull the plan
   * out from under a half-written paper.
   */
  const drift = useMemo(() => {
    if (!derive || !approvedVersion) return null;
    // Re-derived in the form the approved outline is in: comparing a short
    // report with the paper form would report every section as changed.
    const approvedItems = parseOutlineDocument(approvedVersion.content).items;
    const report = derivedOutlineDrift(approvedItems, derive(formOf?.(approvedItems)));
    return report.stale ? report : null;
  }, [derive, approvedVersion, formOf]);

  const history = useMemo(() => outlineHistory(versions, approvals), [versions, approvals]);
  const stale = useMemo(
    () => staleDrafts(drafts, approvedVersionId, versions),
    [drafts, approvedVersionId, versions]
  );

  /** Persist the working copy. Debounced: typing must not be a write per keystroke. */
  const scheduleDraftSave = useCallback(
    (next: OutlineDocument | null) => {
      seededRef.current = false;
      if (!artifact) return;
      if (saveTimer.current) clearTimeout(saveTimer.current);
      saveTimer.current = setTimeout(() => {
        saveOutlineDraft(artifact, next).catch(() =>
          setError(tr('ol.notSaving'))
        );
      }, DRAFT_SAVE_DELAY_MS);
    },
    [artifact]
  );

  const edit = useCallback(
    (next: OutlineDocument) => {
      setDraft((current) => {
        const applied = applyOutlineEdit(
          { head: headDocument, headVersionId: head?.id ?? null, headApproved, draft: current },
          next
        );
        scheduleDraftSave(applied);
        return applied;
      });
    },
    [headDocument, head, headApproved, scheduleDraftSave]
  );

  /** Commit the working copy as a version. Returns the version, or the head if nothing changed. */
  const commit = useCallback(
    async (summary: string): Promise<ArtifactVersion | null> => {
      if (!artifact) return null;
      if (!draft) return head;

      const created = await commitOutlineVersion(artifact, draft, {
        sourceOperation: 'outline_edit',
        changeSummary: summary,
        model: project.model,
        mode: project.mode,
      });
      setVersions((v) => [...v, created]);
      setArtifact((a) =>
        a
          ? {
              ...a,
              current_version_id: created.id,
              version_count: created.version_number,
              outline_draft: null,
            }
          : a
      );
      setDraft(null);
      if (saveTimer.current) clearTimeout(saveTimer.current);
      return created;
    },
    [artifact, draft, head, project.model, project.mode]
  );

  const handleSaveDraft = useCallback(async () => {
    setBusy(true);
    setError(null);
    try {
      await commit(`${(draft ?? headDocument).items.length} sections`);
    } catch (e) {
      setError(e instanceof Error ? e.message : tr('ol.couldNotSave'));
    } finally {
      setBusy(false);
    }
  }, [commit, draft, headDocument]);

  const handleApprove = useCallback(async () => {
    setBusy(true);
    setError(null);
    try {
      // Approval always pins a saved version. Approving unsaved edits would
      // bind drafting to something that exists only in this tab.
      const version = await commit('Approved outline');
      if (!version) throw new Error(tr('ol.saveBeforeApprove'));

      // The same call Go mode makes (B2a): the event, then the materialisation,
      // so a failure to materialise leaves an approval that can be retried.
      await approveOutline({
        project: { id: project.id, user_id: project.user_id },
        stageId,
        version,
        materialise: async (doc) => {
          await onApproved?.(version, doc);
        },
      });
      await onEventsChanged?.();
    } catch (e) {
      setError(e instanceof Error ? e.message : tr('ol.couldNotApprove'));
    } finally {
      setBusy(false);
    }
  }, [commit, project.id, project.user_id, stageId, onEventsChanged, onApproved]);

  const handleRegenerateAll = useCallback(async () => {
    setRegeneratingAll(true);
    setError(null);
    try {
      // The same call Go mode's generate_outline makes (B2a). Derived outlines
      // re-derive and never call a model; either way the merge keeps a section
      // that has left the outline in the orphan tray with its prose intact.
      edit(await generateOutlineDraft({ project, doc, drafts, derive: derive ? () => derive(form) : undefined, stageId, template, governing }));
    } catch (e) {
      setError(e instanceof Error ? e.message : tr('ol.couldNotRegen'));
    } finally {
      setRegeneratingAll(false);
    }
  }, [project, doc, drafts, edit, derive, form, stageId, template, governing]);

  const handleRegenerateItem = useCallback(
    async (itemId: string) => {
      const index = doc.items.findIndex((i) => i.id === itemId);
      if (index === -1) return;

      setRegeneratingItemId(itemId);
      setError(null);
      try {
        // Derived: take this item's brief from a fresh derivation, matched by
        // id rather than position. Positions move when the user reorders; the
        // id is what the section is.
        if (derive) {
          const fresh = derive(formOf?.(doc.items) ?? form).find((i) => i.id === itemId);
          if (!fresh) {
            throw new Error(tr('ol.noStageFeedsThis'));
          }
          edit(
            applyItemRegeneration(doc, itemId, { title: fresh.title, abstract: fresh.abstract })
          );
          return;
        }
        // One item, one call. The outline endpoint is the only generator that
        // exists today, so an alternative for this position is taken from a
        // fresh outline of the same length and everything else is left alone —
        // including the item's id, so its prose stays attached. Swaps for an
        // item-scoped generator without touching anything above this line.
        const res = await api.generateOutline({
          inputs: inputsFor(project),
          suggested_section_count: doc.items.length,
          model: project.model,
          web_access: webAccessOf(project),
          later_stages: stagesAfterPlan(template, stageId),
        });
        await keepFound(project, res, { stageId });
        const { outline } = res;
        const fresh = outline[index];
        if (!fresh) throw new Error(tr('ol.shorter'));
        edit(applyItemRegeneration(doc, itemId, { title: fresh.title, abstract: fresh.abstract }));
      } catch (e) {
        setError(e instanceof Error ? e.message : tr('ol.couldNotRegenSection'));
      } finally {
        setRegeneratingItemId(null);
      }
    },
    [doc, project, edit, derive, formOf, form, stageId, template]
  );

  const handleDiscardDraft = useCallback(() => {
    setDraft(null);
    scheduleDraftSave(null);
  }, [scheduleDraftSave]);

  // PM-06: approving is this stage's step. The stage bar used to offer
  // "Continue to Approval" beside an unsaved outline's "Save and approve".
  useReportPanelStep(
    onPanelStep,
    stageId,
    readOnly
      ? null
      : loading || busy || regeneratingAll
        ? { label: '', reason: '', busy: true }
        : namedSections === 0
          ? {
              label: t('ol.generate'),
              reason: t('ol.generateReason'),
              run: () => void handleRegenerateAll(),
            }
          : draft !== null || !headApproved
            ? {
                label: draft !== null ? t('ol.saveApprove') : t('ol.approveThis'),
                reason: t('ol.approveReason'),
                run: () => void handleApprove(),
              }
            : null
  );

  if (loading) {
    return (
      <p className="rounded-2xl bg-[var(--surface-container-lowest)] px-6 py-10 text-center text-body text-[var(--on-surface-variant)]">
        {t('ol.opening')}
      </p>
    );
  }

  return (
    <div className="space-y-4">
      {error && (
        <p
          role="alert"
          className="rounded-xl bg-[var(--surface-container-low)] px-5 py-3 text-body text-[var(--pm-error)]"
        >
          {error}
        </p>
      )}

      {drift && (
        <DerivedOutlineNotice
          drift={drift}
          onRederive={readOnly ? undefined : handleRegenerateAll}
          busy={regeneratingAll || busy}
        />
      )}

      {forms.length > 1 && !readOnly && (
        <div className="rounded-xl bg-[var(--surface-container-low)] px-5 py-4">
          <p className="mb-2 text-label uppercase tracking-wide text-[var(--on-surface-variant)]">{t('ol.form')}</p>
          <div role="radiogroup" aria-label={t('ol.form')} className="flex flex-wrap gap-2">
            {forms.map((f) => (
              <button
                key={f.id}
                role="radio"
                aria-checked={form === f.id}
                onClick={() => setForm(f.id)}
                className={`min-w-[220px] flex-1 rounded-lg px-4 py-2.5 text-start transition-colors ${
                  form === f.id
                    ? 'bg-[var(--pm-primary)] text-[var(--on-primary)]'
                    : 'bg-[var(--surface-container-highest)] text-[var(--on-surface)] hover:opacity-90'
                }`}
              >
                <span className="block text-title">{t('ol.formSections', { label: f.label, n: f.sections.length })}</span>
                <span className="mt-0.5 block text-label opacity-90">{f.description}</span>
              </button>
            ))}
          </div>
          {doc.items.length > 0 && formOf && formOf(doc.items) !== form && (
            <p className="mt-2 text-label text-[var(--on-surface-variant)]">
              {t('ol.otherForm')}
            </p>
          )}
        </div>
      )}

      <OutlineEditor
        document={doc}
        onChange={edit}
        readOnly={readOnly}
        drafts={drafts}
        staleDrafts={stale}
        onRewriteSection={onRewriteSection}
        isDraft={draft !== null}
        headVersionNumber={head?.version_number ?? null}
        approvedVersionNumber={approvedVersion?.version_number ?? null}
        forkedFromVersionNumber={forkedFrom}
        busy={busy}
        onSaveDraft={handleSaveDraft}
        onDiscardDraft={handleDiscardDraft}
        onApprove={handleApprove}
        onRegenerateAll={handleRegenerateAll}
        onRegenerateItem={handleRegenerateItem}
        regeneratingItemId={regeneratingItemId}
        regeneratingAll={regeneratingAll}
      />

      <OutlineHistory history={history} approvedVersionId={approvedVersionId} />
    </div>
  );
}
