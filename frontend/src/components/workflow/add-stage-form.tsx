'use client';

import { useState } from 'react';

import { useT } from '@/lib/i18n/i18n-provider';

/**
 * Add a stage to a running project, as the user's own change (L-441). A client asked twice for a stage
 * between two others and was told there was no button to add it (6 Dec, Sable Pier): this is that button.
 * The stage goes after the one chosen (the stage on screen, unless they pick another), is worked in order,
 * and is a record in every export, like a stage asked for in a requirement.
 */
export function AddStageForm({
  stages,
  defaultAfter,
  onAdd,
}: {
  /** The workflow's stages in order: the new one goes after one of them. */
  stages: readonly { id: string; label: string }[];
  /** The stage on screen. */
  defaultAfter: string;
  onAdd: (input: { title: string; after: string; work: string }) => Promise<void>;
}) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const [title, setTitle] = useState('');
  const [after, setAfter] = useState(defaultAfter);
  const [work, setWork] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!open) {
    return (
      <button
        type="button"
        data-add-stage
        onClick={() => {
          setAfter(stages.some((s) => s.id === defaultAfter) ? defaultAfter : stages.at(-1)?.id ?? '');
          setOpen(true);
        }}
        className="mt-3 flex w-full items-center gap-2 rounded-lg px-3 py-2 text-start text-label text-[var(--on-surface-variant)] hover:bg-[var(--surface-container-low)]"
      >
        <span aria-hidden className="material-symbols-outlined text-[18px]">{'add'}</span>
        {t('rail.addStage')}
      </button>
    );
  }

  const submit = async () => {
    if (!title.trim() || !after) return;
    setBusy(true);
    setError(null);
    try {
      await onAdd({ title: title.trim(), after, work: work.trim() });
      setOpen(false);
      setTitle('');
      setWork('');
    } catch (e) {
      setError(e instanceof Error && e.message ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <form
      data-add-stage-form
      className="mt-3 space-y-2 rounded-xl bg-[var(--surface-container-low)] px-3 py-3 text-label"
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
    >
      <label className="block">
        <span className="text-[var(--on-surface-variant)]">{t('rail.addStageName')}</span>
        <input
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          maxLength={80}
          className="mt-1 w-full rounded-lg bg-[var(--surface-container-lowest)] px-2 py-1.5 text-body text-[var(--on-surface)]"
        />
      </label>
      <label className="block">
        <span className="text-[var(--on-surface-variant)]">{t('rail.addStageAfter')}</span>
        <select
          value={after}
          onChange={(e) => setAfter(e.target.value)}
          className="mt-1 w-full rounded-lg bg-[var(--surface-container-lowest)] px-2 py-1.5 text-body text-[var(--on-surface)]"
        >
          {stages.map((s) => (
            <option key={s.id} value={s.id}>{s.label}</option>
          ))}
        </select>
      </label>
      <label className="block">
        <span className="text-[var(--on-surface-variant)]">{t('rail.addStageWork')}</span>
        <textarea
          value={work}
          onChange={(e) => setWork(e.target.value)}
          rows={3}
          maxLength={1_500}
          className="mt-1 w-full rounded-lg bg-[var(--surface-container-lowest)] px-2 py-1.5 text-body text-[var(--on-surface)]"
        />
      </label>
      {error && <p role="alert" className="text-[var(--pm-error)]">{error}</p>}
      <div className="flex items-center gap-2">
        <button
          type="submit"
          disabled={busy || !title.trim()}
          className="rounded-lg bg-[var(--pm-primary)] px-3 py-1.5 text-[var(--on-primary)] disabled:opacity-50"
        >
          {t('rail.addStageSubmit')}
        </button>
        <button type="button" onClick={() => setOpen(false)} className="px-2 py-1.5 text-[var(--on-surface-variant)]">
          {t('rail.addStageCancel')}
        </button>
      </div>
    </form>
  );
}
