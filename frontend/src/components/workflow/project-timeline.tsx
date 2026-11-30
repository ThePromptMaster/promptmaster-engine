'use client';

import { useEffect, useMemo, useState } from 'react';
import { listRunStops } from '@/lib/supabase/agent';

import { colourOfVersion } from '@/lib/appearance/colours';
import { projectTimeline, type RunStop, type TimelineEntry } from '@/lib/workflow/timeline';
import type { WorkflowEvent, WorkflowTemplate } from '@/lib/workflow/types';
import type { ArtifactVersion } from '@/types/project';
import { useLocale, useT } from '@/lib/i18n/i18n-provider';
import { stageText, templateWord } from '@/lib/i18n/templates';
import { shownOperationLabel } from '@/lib/i18n/stage';

const DATE_LOCALE: Record<string, string> = { en: 'en-GB', es: 'es-ES', fr: 'fr-FR', pt: 'pt-BR' };

/**
 * The project's history, to look back at and reopen (14 Oct call: "can you
 * look up what you've done in the past?"). Every version of every stage, in
 * its version colour, and the decisions between them. Opening a version shows
 * it on its stage, where Restore already lives — nothing is changed from here.
 */
export function ProjectTimeline({
  template,
  events,
  stages,
  onOpen,
  projectId,
}: {
  /** Whose Go stops to read; none when absent. */
  projectId?: string;
  template: Pick<WorkflowTemplate, 'stages'> & { key?: string };
  events: readonly WorkflowEvent[];
  stages: Record<string, { versions: ArtifactVersion[] } | undefined>;
  onOpen: (stageId: string, versionId: string) => void;
}) {
  const [open, setOpen] = useState(false);
  // Which entries are opened to show what their change did (26 Nov, L-290).
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const t = useT();
  const locale = useLocale();
  const tag = DATE_LOCALE[locale] ?? 'en-GB';
  const TIME = new Intl.DateTimeFormat(tag, { hour: '2-digit', minute: '2-digit' });
  // Where Go stopped for the user, read when the timeline is opened (L-377).
  const [stops, setStops] = useState<RunStop[]>([]);
  useEffect(() => {
    if (!open || !projectId) return;
    let live = true;
    listRunStops(projectId).then((r) => live && setStops(r), () => undefined);
    return () => {
      live = false;
    };
  }, [open, projectId]);
  const entries = useMemo(() => projectTimeline(template, events, stages, stops), [template, events, stages, stops]);
  // A system stage's name in the interface's language; a custom one as written.
  const shownStage = (e: TimelineEntry) => {
    const stage = template.stages.find((s) => s.id === e.stageId);
    return stage ? stageText(locale, template.key, stage, 'label') : e.stageLabel;
  };
  const shownStageId = (id: string) => {
    const stage = template.stages.find((s) => s.id === id);
    return stage ? stageText(locale, template.key, stage, 'label') : id;
  };

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [open]);

  if (!entries.length) return null;
  const days = groupByDay(entries, new Intl.DateTimeFormat(tag, { weekday: 'short', day: 'numeric', month: 'short' }));

  return (
    <>
      <button
        onClick={() => setOpen(true)}
        className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--surface-container-low)] px-3 py-1.5 text-label text-[var(--on-surface-variant)] transition-colors hover:bg-[var(--surface-container-high)] hover:text-[var(--on-surface)]"
      >
        <span aria-hidden className="material-symbols-outlined text-[16px]">history</span>
        {t('timeline.button')}
      </button>

      {open && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={t('timeline.dialog')}
          className="fixed inset-0 z-40 flex justify-end bg-[rgba(25,28,30,0.35)]"
          onClick={(e) => e.target === e.currentTarget && setOpen(false)}
        >
          <div className="h-full w-full max-w-[460px] overflow-y-auto bg-[var(--surface-container-lowest)] px-6 py-5 shadow-[0_0_40px_rgba(25,28,30,0.12)]">
            <div className="mb-4 flex items-center gap-3">
              <h2 className="me-auto text-title text-[var(--on-surface)]">{t('timeline.button')}</h2>
              <button
                onClick={() => setOpen(false)}
                className="rounded-lg bg-[var(--surface-container-high)] px-3 py-1.5 text-label text-[var(--on-surface)]"
              >
                {t('timeline.close')}
              </button>
            </div>
            <p className="mb-4 text-label text-[var(--on-surface-variant)]">
              {t('timeline.explain')}
            </p>
            {days.map(([day, items]) => (
              <section key={day} aria-label={day} className="mb-5">
                <p className="mb-2 text-label uppercase tracking-wider text-[var(--on-surface-variant)]">{day}</p>
                <ol className="space-y-1.5">
                  {items.map((e) => (
                    <li key={e.key} className="flex items-start gap-3 rounded-lg px-2 py-1.5 hover:bg-[var(--surface-container-low)]">
                      {e.kind === 'version' ? (
                        <span aria-hidden className="mt-1.5 h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: colourOfVersion(e.versionNumber ?? 1, e.colourScheme, e.colour) }} />
                      ) : (
                        <span aria-hidden className="material-symbols-outlined mt-0.5 shrink-0 text-[16px] text-[var(--on-surface-variant)]">flag</span>
                      )}
                      <div className="min-w-0 flex-1">
                        <p className="text-label text-[var(--on-surface)]">
                          {e.stageLabel && <span className="font-semibold">{shownStage(e)} · </span>}
                          {e.kind === 'version' ? `v${e.versionNumber ?? 1} · ${shownOperationLabel(e.operation)}` : templateWord(locale, e.title)}
                          {e.current && <span className="ms-1 text-[var(--on-surface-variant)]">{t('timeline.current')}</span>}
                          {e.approved && <span data-timeline-approved className="ms-1 rounded bg-[var(--surface-container-high)] px-1.5 py-0.5 text-label text-[var(--pm-tertiary)]">{e.approved}</span>}
                        </p>
                        {e.detail && <p className="mt-0.5 line-clamp-2 text-label text-[var(--on-surface-variant)]">{e.detail}</p>}
                        {(e.change || e.reopenedStages) && (
                          <button
                            type="button"
                            data-timeline-more
                            aria-expanded={Boolean(expanded[e.key])}
                            onClick={() => setExpanded((x) => ({ ...x, [e.key]: !x[e.key] }))}
                            className="mt-0.5 inline-flex items-center gap-0.5 text-label text-[var(--pm-primary)]"
                          >
                            <span aria-hidden className="material-symbols-outlined text-[16px]">{expanded[e.key] ? 'expand_less' : 'expand_more'}</span>
                            {expanded[e.key] ? t('timeline.less') : t('timeline.more')}
                          </button>
                        )}
                        {expanded[e.key] && (
                          <div data-timeline-change className="mt-1 space-y-1 text-label text-[var(--on-surface-variant)]">
                            {e.change?.pairs.map((p, k) => (
                              <p key={`p${k}`}>
                                <span className="text-[var(--on-surface)]">{t('timeline.was')}</span> {p.from}
                                <br />
                                <span className="text-[var(--on-surface)]">{t('timeline.now')}</span> {p.to}
                              </p>
                            ))}
                            {e.change?.removed.map((r, k) => <p key={`r${k}`}><span className="text-[var(--on-surface)]">{t('timeline.removed')}</span> {r}</p>)}
                            {e.change?.added.map((a, k) => <p key={`a${k}`}><span className="text-[var(--on-surface)]">{t('timeline.added')}</span> {a}</p>)}
                            {e.change?.reopened.length ? (
                              <div>
                                <p className="text-[var(--on-surface)]">{t('timeline.reopened')}</p>
                                <ul className="list-disc ps-5">
                                  {e.change.reopened.map((r) => (
                                    <li key={r.stageId}>{r.reason ? `${shownStageId(r.stageId)}: ${r.reason}` : shownStageId(r.stageId)}</li>
                                  ))}
                                </ul>
                              </div>
                            ) : null}
                            {e.change?.setAside.map((c, k) => <p key={`s${k}`}><span className="text-[var(--on-surface)]">{t('timeline.setAside')}</span> {c}</p>)}
                            {e.reopenedStages?.length ? (
                              <p><span className="text-[var(--on-surface)]">{t('timeline.reopened')}</span> {e.reopenedStages.map(shownStageId).join(', ')}</p>
                            ) : null}
                          </div>
                        )}
                      </div>
                      <span className="shrink-0 text-label text-[var(--outline)]">{TIME.format(new Date(e.at))}</span>
                      {e.versionId && (
                        <button
                          onClick={() => {
                            onOpen(e.stageId, e.versionId!);
                            setOpen(false);
                          }}
                          aria-label={t('timeline.openLabel', { stage: shownStage(e), n: e.versionNumber ?? 1 })}
                          className="shrink-0 rounded-md bg-[var(--surface-container-high)] px-2 py-0.5 text-label text-[var(--on-surface)]"
                        >
                          {t('timeline.open')}
                        </button>
                      )}
                    </li>
                  ))}
                </ol>
              </section>
            ))}
          </div>
        </div>
      )}
    </>
  );
}

function groupByDay(entries: TimelineEntry[], DAY: Intl.DateTimeFormat): [string, TimelineEntry[]][] {
  const out: [string, TimelineEntry[]][] = [];
  for (const e of entries) {
    const day = DAY.format(new Date(e.at));
    const last = out.at(-1);
    if (last && last[0] === day) last[1].push(e);
    else out.push([day, [e]]);
  }
  return out;
}
