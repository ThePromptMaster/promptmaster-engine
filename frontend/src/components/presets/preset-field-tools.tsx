'use client';

/**
 * "Use a preset" and "Save as preset" beside the brief's constraints and output format (L-482). A preset is
 * applied only from its preview, which shows each field now and after; the patch is the one the preview was made
 * from. Applied to a project with work, the brief changes as any edit to it does, and finished work is checked
 * against the change by the ordinary path (`use-brief-change.ts`): nothing here reopens or rewrites anything.
 */

import { useState } from 'react';

import { useAuth } from '@/hooks/use-auth';
import { useT } from '@/lib/i18n/i18n-provider';
import type { MessageKey } from '@/lib/i18n/messages/en';
import { applyPreview, presetFields, presetName, withAudience, type Preset } from '@/lib/presets/presets';
import { createMyPreset, listMyPresets } from '@/lib/supabase/my-presets';
import type { ModeType } from '@/types';

type Field = 'constraints' | 'output_format' | 'audience';

interface Props {
  field: Field;
  project: { constraints: string; output_format: string; audience?: string; mode: ModeType; custom_name?: string | null; stage_modes?: 'stage' | 'project' | null };
  onPatch: (patch: Record<string, unknown>) => void;
  /** Whether any stage has a version: the preview says finished work will be checked. */
  hasWork: boolean;
  /** How the project thinks now, by name, for a combination's role. */
  roleNow: string;
  readOnly?: boolean;
}

const quiet = 'rounded-lg px-2 py-1 text-label font-medium text-[var(--pm-primary)] hover:bg-[var(--surface-container-high)] disabled:opacity-50';

export function PresetFieldTools({ field, project, onPatch, hasWork, roleNow, readOnly = false }: Props) {
  const t = useT();
  const { user } = useAuth();
  const [list, setList] = useState<Preset[] | null>(null);
  const [open, setOpen] = useState(false);
  const [chosen, setChosen] = useState<Preset | null>(null);
  const [withRole, setWithRole] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const [adding, setAdding] = useState<string | null>(null);
  if (!user || readOnly) return null;

  const type = field === 'constraints' ? 'constraint' : field === 'audience' ? 'audience' : 'format';
  // L-499: an audience change after work exists makes the next revision a rewrite for the new readers (L-327).
  const rewriteNote = field === 'audience' && hasWork ? t('pre.audienceRewrites') : null;
  const addAudience = () => {
    const text = (adding ?? '').trim();
    if (!text) return;
    const after = withAudience(project.audience ?? '', text);
    if (after !== (project.audience ?? '')) onPatch({ audience: after });
    setAdding(null);
  };
  const usable = (list ?? []).filter((p) => !p.archived_at && (p.type === type || (p.type === 'combo' && presetFields(p)[field] !== undefined)));

  const show = () => {
    setNote(null);
    setOpen((o) => !o);
    if (list === null) listMyPresets().then(setList, () => setList([]));
  };

  const saveAs = async () => {
    // Several audiences are saved one preset each, so any of them can be used again on its own.
    const texts = field === 'audience'
      ? (project.audience ?? '').split('\n').map((l) => l.trim()).filter(Boolean)
      : [(project[field] ?? '').trim()].filter(Boolean);
    const text = texts[0] ?? '';
    if (!text) {
      setNote(t('pre.nothingToSave'));
      return;
    }
    try {
      const known = new Set((list ?? []).filter((p) => !p.archived_at && p.type === type).map((p) => p.label.trim().toLowerCase()));
      const made: Preset[] = [];
      for (const label of texts) {
        if (known.has(label.toLowerCase())) continue;
        made.push(await createMyPreset(user.id, { type, label }));
        known.add(label.toLowerCase());
      }
      setList((prior) => (prior ? [...prior, ...made] : prior));
      setNote(made.length > 1 ? t('pre.savedMany', { n: made.length }) : t('pre.savedAs'));
    } catch (e) {
      setNote(t('pre.failed', { what: e instanceof Error ? e.message.replace(/\.$/, '') : String(e) }));
    }
  };

  const fields = chosen ? presetFields(chosen) : null;
  const preview = chosen && fields ? applyPreview(project, fields, { withRole, roleNow }) : null;

  return (
    <div className="mt-1 flex flex-wrap items-center gap-1" data-preset-tools={field}>
      <button type="button" onClick={show} className={quiet} aria-expanded={open}>{t('pre.use')}</button>
      <button type="button" onClick={() => void saveAs()} className={quiet}>{t('pre.saveAs')}</button>
      {field === 'audience' && (
        <button type="button" data-audience-add-open onClick={() => setAdding((a) => (a === null ? '' : null))} className={quiet} aria-expanded={adding !== null}>
          {t('pre.addAudience')}
        </button>
      )}
      {note && <span className="text-label text-[var(--on-surface-variant)]" role="status">{note}</span>}
      {field === 'audience' && adding !== null && (
        <div className="flex w-full flex-wrap items-center gap-2" data-audience-add>
          <input
            type="text"
            value={adding}
            maxLength={300}
            aria-label={t('pre.addAudienceLabel')}
            placeholder={t('pre.addAudienceHint')}
            onChange={(e) => setAdding(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                addAudience();
              }
            }}
            className="min-w-[14rem] flex-1 rounded-lg bg-[var(--surface-container-lowest)] px-2 py-1 text-body text-[var(--on-surface)]"
          />
          <button type="button" data-audience-add-save onClick={addAudience} disabled={!adding.trim()} className={quiet}>{t('pre.addAudienceSave')}</button>
          {rewriteNote && <p className="w-full text-label text-[var(--on-surface-variant)]">{rewriteNote}</p>}
        </div>
      )}
      {open && (
        <div className="w-full rounded-xl bg-[var(--surface-container-low)] p-2" data-preset-list={field}>
          {list === null ? (
            <p className="text-label text-[var(--on-surface-variant)]">{t('pre.loading')}</p>
          ) : usable.length === 0 ? (
            <p className="text-label text-[var(--on-surface-variant)]">{t('pre.noneFor')}</p>
          ) : (
            <ul className="flex flex-col gap-1">
              {usable.map((p) => (
                <li key={p.id}>
                  <button
                    type="button"
                    data-preset-pick={presetName(p)}
                    onClick={() => {
                      setChosen(p);
                      setWithRole(false);
                      setOpen(false);
                    }}
                    className="block w-full rounded-lg px-2 py-1.5 text-start text-body text-[var(--on-surface)] hover:bg-[var(--surface-container-high)]"
                  >
                    {presetName(p)}
                    {p.type === 'combo' && <span className="ms-2 text-label text-[var(--on-surface-variant)]">{t('pre.combos')}</span>}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
      {chosen && preview && (
        <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-black/30 p-4" onClick={() => setChosen(null)}>
          <div
            role="dialog"
            aria-label={t('pre.previewTitle', { name: presetName(chosen) })}
            data-preset-preview
            className="mt-12 w-full max-w-[640px] rounded-2xl bg-[var(--surface-container-lowest)] p-5 shadow-[0_8px_32px_rgba(25,28,30,0.18)]"
            onClick={(e) => e.stopPropagation()}
          >
            <h2 className="text-title font-semibold text-[var(--on-surface)]">{t('pre.previewTitle', { name: presetName(chosen) })}</h2>
            {fields?.role && (
              <label className="mt-3 flex items-start gap-2 text-label text-[var(--on-surface)]">
                <input type="checkbox" checked={withRole} onChange={(e) => setWithRole(e.target.checked)} className="mt-0.5" />
                {t('pre.alsoRole', { name: fields.role.name })}
              </label>
            )}
            <table className="mt-3 w-full text-start text-label">
              <thead>
                <tr className="text-[var(--on-surface-variant)]">
                  <th className="py-1 pe-2 text-start font-medium">{t('pre.field')}</th>
                  <th className="py-1 pe-2 text-start font-medium">{t('pre.now')}</th>
                  <th className="py-1 text-start font-medium">{t('pre.after')}</th>
                </tr>
              </thead>
              <tbody>
                {preview.rows.map((r) => (
                  <tr key={r.field} data-preview-row={r.field} data-changed={r.changed ? 'yes' : 'no'} className="align-top">
                    <td className="py-1 pe-2 font-medium text-[var(--on-surface)]">{t(`pre.f.${r.field}` as MessageKey)}</td>
                    <td className="whitespace-pre-wrap py-1 pe-2 text-[var(--on-surface-variant)]">{r.now.trim() || t('pre.blank')}</td>
                    <td className="whitespace-pre-wrap py-1 text-[var(--on-surface)]">{r.changed ? r.after.trim() || t('pre.blank') : t('pre.unchanged')}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {hasWork && Object.keys(preview.patch).length > 0 && <p className="mt-3 text-label text-[var(--on-surface-variant)]">{t('pre.checkNote')}</p>}
            {hasWork && 'audience' in preview.patch && <p data-preset-audience-note className="mt-1 text-label text-[var(--on-surface-variant)]">{t('pre.audienceRewrites')}</p>}
            <div className="mt-4 flex gap-2">
              <button
                type="button"
                data-preset-apply
                disabled={Object.keys(preview.patch).length === 0}
                onClick={() => {
                  onPatch(preview.patch);
                  setChosen(null);
                }}
                className="rounded-lg bg-[var(--pm-primary)] px-3 py-1.5 text-label font-semibold text-[var(--on-primary)] disabled:opacity-50"
              >
                {t('pre.apply')}
              </button>
              <button type="button" onClick={() => setChosen(null)} className={quiet}>{t('pre.cancel')}</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
