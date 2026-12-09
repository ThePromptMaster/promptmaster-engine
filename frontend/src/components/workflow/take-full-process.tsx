'use client';

import { errorMessage } from '@/lib/data/clean-text';
/**
 * "Take this into the full PromptMaster process" (Sean, 26 Oct): a Quick
 * answer project re-pinned, in place, to a workflow designed for the work —
 * or the standard one the setup picks — with the answer as the first version
 * of its deliverable. The chat, files, sources and facts are the project's
 * and stay with it; the Answer stage's chat is copied to the first stage, so
 * the user carries on talking where they were.
 *
 * The writes are ordered so a failure part-way leaves a working project: the
 * new workflow, the answer and the chat first (extra rows nobody reads yet),
 * then the `workflow_switched` event, then the pin. Until the pin moves, the
 * project is still the quick answer it was.
 */

import { useEffect, useRef, useState } from 'react';

import { api } from '@/lib/api/client';
import { useT } from '@/lib/i18n/i18n-provider';
import { useWorkflowWords } from '@/components/projects/workflow-picker';
import { templateFromDesign } from '@/lib/workflow/custom';
import { validateTemplate } from '@/lib/workflow/validate';
import { approvalsFromText, designFromStages, keepsStatedStages, statedStages } from '@/lib/workflow/stated-stages';
import { CARRIED_FROM_QUICK } from '@/lib/workflow/digest';
import { carriedCopies, carriedShares, carryTarget, preparedKey, switchBrief, withoutReplaced } from '@/lib/workflow/quick';
import { factsText, currentFacts } from '@/lib/workflow/facts';
import { sentencesStatingReplaced } from '@/lib/workflow/fact-dependencies';
import { designDepth, keepSize, outgrowsOneStage, readSize, sizeKey, type RequestSize } from '@/lib/workflow/request-size';
import { appendWorkflowEvent, getLatestTemplate, listWorkflowEvents, publishUserTemplate } from '@/lib/supabase/workflow';
import { appendVersion, createArtifact } from '@/lib/supabase/versions';
import { loadStageChat, saveStageChatMessage } from '@/lib/supabase/conversation';
import type { WorkflowTemplate } from '@/lib/workflow/types';
import type { ArtifactVersion, Project } from '@/types/project';
import type { SetupSuggestion } from '@/types';

type Choice = { template: WorkflowTemplate & { id: string }; designed: boolean };

interface Props {
  project: Project;
  /** The Answer stage, whose chat comes along. */
  stageId: string;
  /** The answer as it stands: the head version on the Answer stage. */
  answer: string;
  /** Every saved version of the answer, carried in order so its history stays readable (L-356). */
  versions?: readonly ArtifactVersion[];
  /** After the switch: the workspace reloads onto the new workflow. */
  onSwitched: () => void;
}

export function TakeFullProcess({ project, stageId, answer, versions, onSwitched }: Props) {
  const t = useT();
  const words = useWorkflowWords();
  const [open, setOpen] = useState(false);
  const [choices, setChoices] = useState<Choice[] | null>(null);
  const [suggestion, setSuggestion] = useState<SetupSuggestion | null>(null);
  const [picked, setPicked] = useState(0);
  const [busy, setBusy] = useState<'preparing' | 'switching' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const web = project.web_access ?? 'on';

  // The request decides how much process it gets, whichever button started it
  // (11 Nov, a client). A first draft of a request that is more than one
  // sitting has the full process set up around it, ready for one press: the
  // press stays the user's, because re-pinning a workflow moves the project's
  // stages. Sized once per objective, so a changed objective is sized again.
  const [size, setSize] = useState<RequestSize | null>(null);
  const request = project.objective.trim();
  useEffect(() => {
    if (!request) return;
    const key = sizeKey(project.id, request);
    const kept = readSize(key);
    if (kept) {
      setSize(kept);
      return;
    }
    let live = true;
    void api
      .sizeRequest({ description: [request, project.context?.trim()].filter(Boolean).join('\n\n').slice(0, 20_000) })
      .then((found) => {
        keepSize(key, found);
        if (live) setSize(found);
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [project.id, request, project.context]);
  const outgrown = outgrowsOneStage(size);
  /** Whether the workflow picked has a written stage the draft becomes the first version of. */
  const carries = Boolean(choices?.[picked] && carryTarget(choices[picked].template));
  const offered = useRef(false);
  useEffect(() => {
    if (!outgrown || offered.current || !answer.trim()) return;
    offered.current = true;
    void prepare();
    // Offered once, when the size is known and there is a draft to carry.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [outgrown, answer]);

  // What it was prepared from (L-430, a client's Granite Quay: prepared on opening, then the delivery date
  // changed, and the switch saved the constraints and stage instructions written for the old date).
  const facts = factsText(project.facts);
  const key = preparedKey(project.objective, answer, facts);
  const [preparedFor, setPreparedFor] = useState<string | null>(null);
  useEffect(() => {
    if (!choices || preparedFor === key || busy) return;
    setChoices(null);
    setSuggestion(null);
    if (open) void prepare();
    // Prepared again when what it reads has changed, and when a change landed while it was preparing
    // (5 Dec, production pass on Granite Quay: the fact and the objective edit were saved a moment apart,
    // the second while the first re-prepare ran, and Continue had to prepare once more).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, busy]);

  async function prepare() {
    setOpen(true);
    if (choices && preparedFor === key) return;
    setBusy('preparing');
    setError(null);
    setPreparedFor(key);
    const brief = switchBrief(project.objective, answer, undefined, facts);
    // The stages the request names are the workflow, word for word, as on the start screen (L-400; 9 Dec hand pass:
    // "Stages: Draft release packet, Final release packet." was designed as Draft packet → Check draft → Final packet).
    const asked = [project.objective, project.constraints, project.output_format].filter(Boolean).join('\n');
    const stages = statedStages(asked);
    const approvals = stages.length ? approvalsFromText(asked, stages) : [];
    const suffix = () => crypto.randomUUID().replace(/-/g, '').slice(0, 10);
    const fromStages = () => {
      const made = templateFromDesign(designFromStages(stages, approvals, project.objective.trim()), suffix());
      return validateTemplate(made).length ? null : made;
    };
    try {
      // The same pair the start screen offers (23 Oct): a workflow designed for
      // the work by default, the standard one the setup picks beside it.
      const [setup, designed] = await Promise.all([
        api.generateSetup({ objective: project.objective.trim(), material: brief, web_access: web }),
        api
          .generateWorkflow({
            description: brief, objective: project.objective.trim().slice(0, 8_000), web_access: web,
            ...(designDepth(size) ? { depth: designDepth(size) } : {}),
            ...(stages.length ? { stages, approvals } : {}),
          })
          .then(({ workflow }) => {
            const made = templateFromDesign(workflow, suffix());
            if (validateTemplate(made).length) return stages.length ? fromStages() : null;
            return stages.length && !keepsStatedStages(made, stages, approvals) ? fromStages() : made;
          })
          .catch(() => (stages.length ? fromStages() : null)),
      ]);
      const standard = (await getLatestTemplate(setup.suggestion.workflow)) ?? (await getLatestTemplate('single_output'));
      const found: Choice[] = [
        ...(designed ? [{ template: { ...designed, id: '' }, designed: true }] : []),
        ...(standard ? [{ template: standard, designed: false }] : []),
      ];
      if (!found.length) throw new Error(t('start.createFailed'));
      setSuggestion(setup.suggestion);
      setChoices(found);
      setPicked(0);
    } catch (e) {
      setError(t('quick.takeFullFailed', { reason: errorMessage(e) || String(e) }));
    } finally {
      setBusy(null);
    }
  }

  async function confirm() {
    const choice = choices?.[picked];
    if (!choice) return;
    // Prepared from an earlier brief: prepared again, and pressed again once the user has seen it.
    if (preparedFor !== key) {
      setChoices(null);
      void prepare();
      return;
    }
    setBusy('switching');
    setError(null);
    try {
      let target = choice.template;
      if (choice.designed) {
        const { id: _unsaved, ...design } = target;
        void _unsaved;
        target = await publishUserTemplate(design, project.user_id, { listed: false });
      }
      const first = target.stages[0]?.id ?? '';
      const carry = carryTarget(target);
      // Every version of the answer, oldest first, the head last (28 Nov, Juniper: only the
      // head was carried, and the earlier version could no longer be opened).
      const copied = new Map<string, { id: string; version_number: number }>();
      if (carry && answer.trim()) {
        const artifact = await createArtifact(project.id, project.user_id, 'output', carry.label, carry.id);
        const copies = carriedCopies(versions?.length ? versions : []);
        if (!copies.length || copies.at(-1)!.content !== answer) {
          copies.push({ from: '', number: 0, content: answer, change_summary: 'The quick answer, carried into the full process.' });
        }
        for (const copy of copies) {
          const saved = await appendVersion(artifact, { content: copy.content, source_operation: CARRIED_FROM_QUICK, change_summary: copy.change_summary });
          if (copy.from) copied.set(copy.from, { id: saved.id, version_number: saved.version_number });
        }
      }
      // Who already received which version of the answer (L-289), read before the switch.
      const earlier = copied.size ? await listWorkflowEvents(project.id).catch(() => []) : [];
      if (first) {
        for (const m of await loadStageChat(project.id, stageId)) {
          await saveStageChatMessage({
            project_id: project.id,
            stage_id: first,
            iteration_number: 1,
            role: m.role,
            content: m.content,
            mode: m.mode,
          }).catch(() => undefined);
        }
      }
      await appendWorkflowEvent(project.id, project.user_id, {
        type: 'workflow_switched',
        stage_id: first,
        payload: {
          from_template_id: project.workflow_template_id ?? null,
          to_template_id: target.id,
          deliverable_stage_id: carry?.id ?? null,
          ...(copied.size ? { carried_versions: [...copied].map(([from, to]) => ({ from, to: to.id, number: to.version_number })) } : {}),
        },
      });
      // Recorded again on the copies, after the switch, so the project still shows them.
      if (carry) {
        for (const share of carriedShares(earlier, stageId, carry.id, copied)) {
          await appendWorkflowEvent(project.id, project.user_id, { type: 'version_shared', stage_id: share.stage_id, actor: 'user', payload: share.payload }).catch(() => undefined);
        }
      }
      const { createClient } = await import('@/lib/supabase/client');
      // The setup the quick answer never had, where the project has none of its own.
      const setup = suggestion
        ? {
            ...(project.audience?.trim() && project.audience !== 'General' ? {} : { audience: suggestion.audience || 'General' }),
            // Never a value a fact has replaced: the facts say the new one in every prompt (L-430).
            ...(project.constraints?.trim() ? {} : { constraints: withoutReplaced(suggestion.constraints, sentencesStatingReplaced(currentFacts(project.facts).map((f) => f.statement), suggestion.constraints).map((sentence) => ({ sentence }))) }),
            ...(project.output_format?.trim() ? {} : { output_format: suggestion.output_format }),
            mode: suggestion.mode,
          }
        : {};
      const { error: pinError } = await createClient()
        .from('projects')
        .update({ workflow: target.key, workflow_template_id: target.id, stage: first, ...setup })
        .eq('id', project.id);
      if (pinError) throw pinError;
      onSwitched();
    } catch (e) {
      setError(t('quick.takeFullFailed', { reason: errorMessage(e) || String(e) }));
      setBusy(null);
    }
  }

  return (
    <section
      aria-label={t('quick.takeFullTitle')}
      className="mb-6 rounded-2xl bg-[var(--surface-container-low)] px-5 py-4"
    >
      {!open ? (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="text-body text-[var(--on-surface-variant)]">{t('quick.takeFullNote')}</p>
          <button
            type="button"
            onClick={() => void prepare()}
            disabled={!answer.trim()}
            className="inline-flex items-center gap-2 rounded-xl bg-[var(--pm-primary)] px-5 py-2.5 text-label font-semibold text-[var(--on-primary)] transition-opacity hover:opacity-90 disabled:opacity-40"
          >
            <span aria-hidden className="material-symbols-outlined text-[18px]">account_tree</span>
            {t('quick.takeFull')}
          </button>
        </div>
      ) : (
        <div>
          <h2 className="text-title text-[var(--on-surface)]">{outgrown ? t('quick.sizedTitle') : t('quick.takeFullTitle')}</h2>
          {outgrown && (
            <p data-sized={size?.depth} className="mt-1 text-body text-[var(--on-surface)]">{t('quick.sizedIntro', { reason: size?.reason ?? '' })}</p>
          )}
          {/* Said only where it is true (11 Nov, production): a workflow that writes in
              chapters has no stage the draft can become the first version of. */}
          {choices && (
            <p data-carries={carries ? 'yes' : 'no'} className="mt-1 text-body text-[var(--on-surface-variant)]">
              {carries ? t('quick.takeFullIntro') : t('quick.carriesNot')}
            </p>
          )}
          {busy === 'preparing' && (
            <p role="status" className="mt-3 text-body text-[var(--on-surface-variant)]">{t('start.workingSetup')}</p>
          )}
          {choices && (
            <div role="radiogroup" aria-label={t('quick.takeFullTitle')} className="mt-4 grid gap-3 sm:grid-cols-2">
              {choices.map((c, i) => (
                <button
                  key={c.template.id || 'designed'}
                  type="button"
                  role="radio"
                  aria-checked={picked === i}
                  onClick={() => setPicked(i)}
                  className={`rounded-xl px-4 py-3 text-start transition-colors ${
                    picked === i
                      ? 'bg-[var(--surface-container-lowest)] shadow-[0_2px_8px_rgba(0,0,0,0.08)] ring-2 ring-[var(--pm-primary)]'
                      : 'bg-[var(--surface-container-high)] hover:bg-[var(--surface-container-highest)]'
                  }`}
                >
                  <span className="block text-label uppercase tracking-wider text-[var(--on-surface-variant)]">
                    {c.designed ? t('quick.recommended') : t('quick.standard')}
                  </span>
                  <span className="mt-1 block text-title text-[var(--on-surface)]">{words.name(c.template)}</span>
                  <span className="mt-1 block text-label text-[var(--on-surface-variant)]">
                    {c.template.stages.map((s) => s.short_label || s.label).join(' → ')}
                  </span>
                </button>
              ))}
            </div>
          )}
          {error && (
            <p role="alert" className="mt-3 rounded-lg bg-[var(--error-container)] px-3 py-2 text-label text-[var(--on-error-container)]">{error}</p>
          )}
          <div className="mt-4 flex flex-wrap justify-end gap-2">
            <button
              type="button"
              onClick={() => setOpen(false)}
              disabled={busy === 'switching'}
              className="rounded-lg px-4 py-2 text-label text-[var(--on-surface-variant)] hover:bg-[var(--surface-container-high)]"
            >
              {t('quick.cancel')}
            </button>
            {choices && (
              <button
                type="button"
                onClick={() => void confirm()}
                disabled={busy !== null}
                className="rounded-lg bg-[var(--pm-primary)] px-4 py-2 text-label font-semibold text-[var(--on-primary)] disabled:opacity-40"
              >
                {busy === 'switching' ? t('quick.takeFullWorking') : t('quick.takeFullConfirm', { name: words.name(choices[picked].template) })}
              </button>
            )}
            {!choices && error && (
              <button
                type="button"
                onClick={() => void prepare()}
                disabled={busy !== null}
                className="rounded-lg bg-[var(--surface-container-high)] px-4 py-2 text-label text-[var(--on-surface)]"
              >
                {t('start.retry')}
              </button>
            )}
          </div>
        </div>
      )}
    </section>
  );
}
