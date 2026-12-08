'use client';

import { alreadyRecorded, factReplaced, sourceChangeFact, type SourceChange } from '@/lib/workflow/source-change';
import { useLocale, useT } from '@/lib/i18n/i18n-provider';
import { useState } from 'react';

import { recordFacts, retireFact, supersedeFact } from '@/lib/supabase/facts';
import { currentFacts, retiredFacts } from '@/lib/workflow/facts';
import { projectReplacements } from '@/lib/folders/inheritance';
import { InheritedFactsLine } from './inherited-facts-line';
import { useLevelName } from '@/components/folders/level-name';
import type { Project, ProjectFact } from '@/types/project';

/**
 * The project's accepted facts and requirements (F3, 7 Oct).
 *
 * Sean, 6 Oct: "Accepted evidence is recorded once with its source and
 * provenance. Every affected artifact and check reads the same current
 * evidence." This is that record, on every stage: each fact with where it
 * came from; add one, change one (the old one is kept in the history), or
 * take one out. Every prompt is sent the current list, and a change reopens
 * the finished work that relied on it.
 */
/**
 * Where a fact came from, in the interface's language. Prompts are sent the
 * English `factSource`; this is the chip a person reads.
 */
function shownSource(f: ProjectFact, t: ReturnType<typeof useT>, locale: string): string {
  const name = typeof f.source_ref?.name === 'string' ? f.source_ref.name : '';
  const base =
    f.source_kind === 'file' && name
      ? t('facts.src.fileNamed', { name })
      : f.source_kind === 'chat' && f.source_ref?.via === 'front door'
        ? t('facts.src.frontDoor')
        : f.source_ref?.delegated
          ? t('facts.src.delegated')
        : f.source_ref?.via === 'source_system' && typeof f.source_ref?.system === 'string'
          ? t('facts.src.system', { system: f.source_ref.system })
        : f.source_ref?.via === 'go answer'
          ? t('facts.src.goAnswer')
          : f.source_ref?.via === 'revision'
            ? t('facts.src.revision')
            : t(`facts.src.${f.source_kind}`);
  const d = new Date(f.created_at);
  const when = Number.isNaN(d.getTime()) ? '' : d.toLocaleDateString(locale, { day: 'numeric', month: 'short' });
  return `${base}${when ? `, ${when}` : ''}${f.accepted_by === 'policy' ? t('facts.src.policy') : ''}${f.origin === 'model_assumed' && !f.source_ref?.delegated ? t('facts.src.assumed') : ''}${f.source_ref?.reported ? t('facts.src.reported') : ''}`;
}

export function ProjectFacts({
  project,
  onChanged,
  readOnly = false,
  onUseStandard,
}: {
  project: Pick<Project, 'id' | 'user_id' | 'facts' | 'folder_id' | 'inherited' | 'sample_source'>;
  onChanged: () => void | Promise<void>;
  readOnly?: boolean;
  /** A folder's document template taken as the standard to match (24 Nov). */
  onUseStandard?: (text: string, source: NonNullable<Project['sample_source']>) => void;
}) {
  const t = useT();
  const locale = useLocale();
  const factSource = (f: ProjectFact) => shownSource(f, t, locale);
  const levelName = useLevelName();
  const current = currentFacts(project.facts);
  const history = retiredFacts(project.facts);
  // Which of these replace a default of the project's folders (Sean, 23 Nov).
  const replacing = projectReplacements(project.inherited);
  const fromFolders = project.inherited?.inForce.length ?? 0;
  // Open whenever there are facts, until the user folds it themselves.
  const [toggled, setToggled] = useState<boolean | null>(null);
  const open = toggled ?? (current.length > 0 || fromFolders > 0);
  const [adding, setAdding] = useState('');
  const [kind, setKind] = useState<ProjectFact['kind']>('fact');
  const [editing, setEditing] = useState<{ id: string; text: string } | null>(null);
  // A changed fact is shown with what it affects before anything is reopened, unless the user says otherwise (L-483).
  const [previewChange, setPreviewChange] = useState(true);
  const [showHistory, setShowHistory] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // A change read from another system (28 Nov, Sean's ERP question; L-349).
  const [change, setChange] = useState<SourceChange | null>(null);

  const act = async (work: () => Promise<unknown>) => {
    setBusy(true);
    setError(null);
    try {
      await work();
      await onChanged();
    } catch (e) {
      setError(e instanceof Error && e.message ? e.message : t('facts.saveError'));
    } finally {
      setBusy(false);
    }
  };

  const field =
    'w-full rounded-lg bg-[var(--surface-container-lowest)] px-3 py-2 text-body text-[var(--on-surface)] outline-none focus:ring-2 focus:ring-[var(--pm-primary)]/40';
  const quiet = 'rounded px-1.5 py-0.5 text-label font-semibold text-[var(--pm-primary)] hover:bg-[var(--surface-container-high)] disabled:opacity-40';

  return (
    <section aria-label={t('facts.label')} data-facts-panel className="mb-6 rounded-xl bg-[var(--surface-container-low)] px-5 py-3">
      <button
        type="button"
        onClick={() => setToggled(!open)}
        aria-expanded={open}
        className="flex w-full items-center gap-2 text-start text-title text-[var(--on-surface)]"
      >
        <span aria-hidden className="material-symbols-outlined text-[18px]">fact_check</span>
        {t('facts.title')}
        <span className="text-label text-[var(--on-surface-variant)]">
          {current.length ? t('facts.count', { count: current.length }) : t('facts.none')}
          {fromFolders ? ` · ${t('frules.fromFoldersCount', { count: fromFolders })}` : ''}
        </span>
        <span aria-hidden className="material-symbols-outlined ms-auto text-[18px]">{open ? 'expand_less' : 'expand_more'}</span>
      </button>

      {open && (
        <div className="mt-3">
          <InheritedFactsLine project={project} inherited={project.inherited} readOnly={readOnly} onChanged={onChanged} onUseStandard={onUseStandard} />
          {current.length > 0 && (
            <ul aria-label={t('facts.list')} className="space-y-2">
              {current.map((f) => (
                <li key={f.id} data-fact-id={f.id} className="text-body text-[var(--on-surface)]">
                  {editing?.id === f.id ? (
                    <div className="flex flex-col gap-2">
                      <textarea
                        value={editing.text}
                        onChange={(e) => setEditing({ id: f.id, text: e.target.value.slice(0, 2_000) })}
                        rows={2}
                        aria-label={t('facts.changeLabel')}
                        className={field}
                      />
                      <label className="flex items-start gap-2 text-label text-[var(--on-surface-variant)]">
                        <input type="checkbox" data-preview-impact checked={previewChange} onChange={(e) => setPreviewChange(e.target.checked)} className="mt-0.5" />
                        {t('imp.previewFirst')}
                      </label>
                      <div className="flex gap-2">
                        <button
                          type="button"
                          disabled={busy || !editing.text.trim() || editing.text.trim() === f.statement}
                          onClick={() => void act(async () => {
                            await supersedeFact(project, f, editing.text, previewChange ? { preview_impact: true } : undefined);
                            setEditing(null);
                          })}
                          className="rounded-lg bg-[var(--pm-primary)] px-3 py-1 text-label text-[var(--on-primary)] disabled:opacity-40"
                        >
                          {t('facts.save')}
                        </button>
                        <button type="button" onClick={() => setEditing(null)} className={quiet}>
                          {t('facts.cancel')}
                        </button>
                      </div>
                    </div>
                  ) : (
                    <>
                      {f.origin === 'model_assumed' && (
                        <span className="me-1 rounded bg-[var(--surface-container-highest)] px-1.5 py-0.5 text-label text-[var(--on-surface-variant)]">{t('facts.assumed')}</span>
                      )}
                      {f.kind === 'requirement' && <span className="font-semibold">{t('facts.requirement')}</span>}
                      {f.subject ? `${f.subject}: ` : ''}
                      {f.statement}
                      <span className="ms-2 text-label text-[var(--on-surface-variant)]">{factSource(f)}</span>
                      {replacing.get(f.id) && (
                        <span className="mt-0.5 block text-label text-[var(--on-surface-variant)]">
                          {t('frules.replaces', { level: levelName(replacing.get(f.id)!.level), statement: replacing.get(f.id)!.fact.statement })}
                        </span>
                      )}
                      {!readOnly && (
                        <>
                          <button type="button" disabled={busy} onClick={() => setEditing({ id: f.id, text: f.statement })} className={`ms-2 ${quiet}`}>
                            {t('facts.change')}
                          </button>
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => void act(() => retireFact(f.id, 'taken out by the user'))}
                            className={quiet}
                          >
                            {t('facts.takeOut')}
                          </button>
                        </>
                      )}
                    </>
                  )}
                </li>
              ))}
            </ul>
          )}

          {!readOnly && (
            <div className="mt-3 flex flex-col gap-2">
              <textarea
                value={adding}
                onChange={(e) => setAdding(e.target.value.slice(0, 2_000))}
                rows={2}
                aria-label={t('facts.addLabel')}
                placeholder={t('facts.addHint')}
                className={field}
              />
              <div className="flex flex-wrap items-center gap-2">
                <select
                  value={kind}
                  onChange={(e) => setKind(e.target.value as ProjectFact['kind'])}
                  aria-label={t('facts.kind')}
                  className="rounded-lg bg-[var(--surface-container-lowest)] px-2 py-1 text-label text-[var(--on-surface)]"
                >
                  <option value="fact">{t('facts.kind.fact')}</option>
                  <option value="requirement">{t('facts.kind.requirement')}</option>
                </select>
                <button
                  type="button"
                  disabled={busy || !adding.trim()}
                  onClick={() => void act(async () => {
                    await recordFacts(project, [{ statement: adding, kind, source_kind: 'brief' }]);
                    setAdding('');
                  })}
                  className="rounded-lg bg-[var(--pm-primary)] px-3 py-1 text-label text-[var(--on-primary)] disabled:opacity-40"
                >
                  {busy ? t('facts.saving') : t('facts.add')}
                </button>
                {!change && (
                  <button
                    type="button"
                    data-source-change-open
                    onClick={() => setChange({ system: '', record: '', field: '', previous: '', value: '', observedOn: new Date().toISOString().slice(0, 10) })}
                    className={quiet}
                  >
                    {t('sc.open')}
                  </button>
                )}
              </div>
              {change && (
                <div data-source-change className="mt-1 grid grid-cols-1 gap-2 rounded-lg bg-[var(--surface-container)] p-3 sm:grid-cols-2">
                  {([
                    ['system', 'sc.system'],
                    ['record', 'sc.record'],
                    ['field', 'sc.field'],
                    ['observedOn', 'sc.observed'],
                    ['previous', 'sc.previous'],
                    ['value', 'sc.value'],
                  ] as const).map(([key, label]) => (
                    <label key={key} className="block text-label text-[var(--on-surface-variant)]">
                      {t(label)}
                      <input
                        type={key === 'observedOn' ? 'date' : 'text'}
                        value={change[key]}
                        onChange={(e) => setChange({ ...change, [key]: e.target.value.slice(0, 200) })}
                        className={`${field} mt-1`}
                      />
                    </label>
                  ))}
                  <p className="text-label text-[var(--on-surface-variant)] sm:col-span-2">{t('sc.note')}</p>
                  <div className="flex items-center gap-3 sm:col-span-2">
                    <button
                      type="button"
                      data-source-change-save
                      disabled={busy || !change.system.trim() || !change.record.trim() || !change.field.trim() || !change.value.trim()}
                      onClick={() => void act(async () => {
                        if (alreadyRecorded(project.facts, change)) throw new Error(t('sc.repeat'));
                        const earlier = factReplaced(project.facts, change);
                        const fact = sourceChangeFact(change);
                        // The statement names the field: the replaced fact's subject is not kept (Cobalt pass,
                        // 29 Nov: "Supplier delivery date: ERP PO-4471: Supplier delivery date changed …").
                        if (earlier) await supersedeFact(project, { ...earlier, subject: null }, fact.statement, fact.source_ref ?? {}, 'user_edit');
                        else await recordFacts(project, [fact]);
                        setChange(null);
                      })}
                      className="rounded-lg bg-[var(--pm-primary)] px-3 py-1 text-label text-[var(--on-primary)] disabled:opacity-40"
                    >
                      {busy ? t('facts.saving') : t('sc.save')}
                    </button>
                    <button type="button" onClick={() => setChange(null)} className={quiet}>{t('sc.cancel')}</button>
                  </div>
                </div>
              )}
            </div>
          )}

          {error && (
            <p role="alert" className="mt-2 text-label text-[var(--pm-error)]">{error}</p>
          )}

          {history.length > 0 && (
            <div className="mt-3">
              <button type="button" onClick={() => setShowHistory((v) => !v)} className={quiet}>
                {showHistory ? t('facts.hideHistory') : t('facts.history', { count: history.length })}
              </button>
              {showHistory && (
                <ul aria-label={t('facts.earlier')} className="mt-1 space-y-1 text-label text-[var(--on-surface-variant)]">
                  {history.map((f) => (
                    <li key={f.id}>
                      <s>{f.statement}</s> — {factSource(f)}; {f.retired_reason === 'superseded' ? t('facts.replaced') : t('facts.takenOut')}
                      {f.retired_at ? ` ${new Date(f.retired_at).toLocaleDateString(locale, { day: 'numeric', month: 'short' })}` : ''}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}
        </div>
      )}
    </section>
  );
}
