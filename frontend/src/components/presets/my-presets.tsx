'use client';

/**
 * My presets (L-482): the user's roles, constraints, output formats and combinations, made, edited and archived
 * in one place. Nothing here touches a project: a preset is used from a project's brief, its way of thinking or
 * the side chat. Editing one later never changes what an earlier version recorded (`inputs_used.settings`).
 */

import { useEffect, useState } from 'react';

import { useT } from '@/lib/i18n/i18n-provider';
import type { MessageKey } from '@/lib/i18n/messages/en';
import { presetName, type Preset, type PresetRole, type PresetType } from '@/lib/presets/presets';
import { createCustomMode, updateCustomMode } from '@/lib/supabase/custom-modes';
import { archiveMyPreset, archiveMyRole, createMyPreset, listMyPresets, listMyRoles, updateMyPreset, type MyRole } from '@/lib/supabase/my-presets';
import type { ModeType } from '@/types';

export const BUILT_IN_ROLES: Exclude<ModeType, 'custom'>[] = ['architect', 'critic', 'cold_critic', 'analyst', 'clarity', 'coach', 'therapist'];

type Section = 'roles' | 'audience' | 'constraint' | 'format' | 'combo';
const SECTIONS: { key: Section; title: MessageKey }[] = [
  { key: 'roles', title: 'pre.roles' },
  { key: 'audience', title: 'pre.audiences' },
  { key: 'constraint', title: 'pre.constraints' },
  { key: 'format', title: 'pre.formats' },
  { key: 'combo', title: 'pre.combos' },
];

interface Draft {
  id: string | null;
  section: Section;
  name: string;
  text: string;
  how: string;
  tone: string;
  constraints: string;
  format: string;
  audience: string;
  role: string;
}

const blank = (section: Section): Draft => ({ id: null, section, name: '', text: '', how: '', tone: '', constraints: '', format: '', audience: '', role: '' });

const field = 'w-full rounded-lg bg-[var(--surface-container-high)] px-3 py-2 text-body text-[var(--on-surface)] outline-none focus:ring-2 focus:ring-[var(--pm-primary)]';
const quiet = 'rounded-lg px-2 py-1 text-label font-medium text-[var(--pm-primary)] hover:bg-[var(--surface-container-high)]';

/** The role a combination's select names: a built-in mode, or one of the user's own by id. */
export function roleFromChoice(choice: string, roles: readonly MyRole[], modeName: (m: ModeType) => string): PresetRole | null {
  if (!choice) return null;
  if (choice.startsWith('own:')) {
    const r = roles.find((x) => x.id === choice.slice(4));
    return r ? { mode: 'custom', name: r.name, preamble: r.preamble, tone: r.tone, custom_id: r.id } : null;
  }
  return { mode: choice as ModeType, name: modeName(choice as ModeType) };
}

export function MyPresets({ userId, onClose }: { userId: string; onClose: () => void }) {
  const t = useT();
  const [presets, setPresets] = useState<Preset[] | null>(null);
  const [roles, setRoles] = useState<MyRole[] | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [showArchived, setShowArchived] = useState<Section | null>(null);

  useEffect(() => {
    listMyPresets().then(setPresets, () => setPresets([]));
    listMyRoles().then(setRoles, () => setRoles([]));
  }, []);

  const modeName = (m: ModeType) => t(`mode.${m}` as MessageKey);

  const save = async () => {
    if (!draft || saving) return;
    const d = draft;
    const text = d.section === 'roles' ? d.name : d.section === 'combo' ? d.name : d.text;
    if (!text.trim()) return;
    setSaving(true);
    setError(null);
    try {
      if (d.section === 'roles') {
        const input = { name: d.name, preamble: d.how, tone: d.tone };
        const saved = d.id ? await updateCustomMode(d.id, input) : await createCustomMode(input, userId);
        setRoles((prior) => [...(prior ?? []).filter((r) => r.id !== saved.id), saved]);
      } else {
        const type: PresetType = d.section;
        const payload: Preset['payload'] = type === 'combo'
          ? { constraints: d.constraints.trim(), output_format: d.format.trim(), audience: d.audience.trim(), role: roleFromChoice(d.role, roles ?? [], modeName) }
          : {};
        const input = { label: type === 'combo' ? d.name : d.text, name: type === 'combo' ? null : d.name || null, payload };
        const saved = d.id ? await updateMyPreset(d.id, input) : await createMyPreset(userId, { type, ...input });
        setPresets((prior) => [...(prior ?? []).filter((p) => p.id !== saved.id), { ...saved, payload: saved.payload ?? {}, archived_at: saved.archived_at ?? null }]);
      }
      setDraft(null);
    } catch (e) {
      setError(t('pre.failed', { what: e instanceof Error ? e.message.replace(/\.$/, '') : String(e) }));
    } finally {
      setSaving(false);
    }
  };

  const archive = async (section: Section, id: string, archived: boolean) => {
    setError(null);
    try {
      if (section === 'roles') {
        await archiveMyRole(id, archived);
        setRoles((prior) => (prior ?? []).map((r) => (r.id === id ? { ...r, archived_at: archived ? new Date().toISOString() : null } : r)));
      } else {
        await archiveMyPreset(id, archived);
        setPresets((prior) => (prior ?? []).map((p) => (p.id === id ? { ...p, archived_at: archived ? new Date().toISOString() : null } : p)));
      }
    } catch (e) {
      setError(t('pre.failed', { what: e instanceof Error ? e.message.replace(/\.$/, '') : String(e) }));
    }
  };

  const edit = (section: Section, item: Preset | MyRole) => {
    if (section === 'roles') {
      const r = item as MyRole;
      setDraft({ ...blank('roles'), id: r.id, name: r.name, how: r.preamble, tone: r.tone });
      return;
    }
    const p = item as Preset;
    const role = p.payload.role;
    setDraft({
      ...blank(section), id: p.id, name: section === 'combo' ? p.label : p.name ?? '', text: p.label,
      constraints: p.payload.constraints ?? '', format: p.payload.output_format ?? '', audience: p.payload.audience ?? '',
      role: role ? (role.mode === 'custom' && role.custom_id ? `own:${role.custom_id}` : role.mode === 'custom' ? '' : role.mode) : '',
    });
  };

  const items = (section: Section): (Preset | MyRole)[] =>
    section === 'roles' ? roles ?? [] : (presets ?? []).filter((p) => p.type === section);
  const loading = presets === null || roles === null;

  const form = (d: Draft) => (
    <div data-preset-form className="mt-2 flex flex-col gap-2 rounded-xl bg-[var(--surface-container-low)] p-3">
      {(d.section === 'roles' || d.section === 'combo') && (
        <label className="text-label text-[var(--on-surface-variant)]">
          {t('pre.name')}
          <input className={field} value={d.name} maxLength={120} onChange={(e) => setDraft({ ...d, name: e.target.value })} />
        </label>
      )}
      {d.section === 'roles' && (
        <>
          <label className="text-label text-[var(--on-surface-variant)]">
            {t('pre.roleHow')}
            <textarea className={field} rows={3} value={d.how} maxLength={2000} onChange={(e) => setDraft({ ...d, how: e.target.value })} />
          </label>
          <label className="text-label text-[var(--on-surface-variant)]">
            {t('pre.roleTone')}
            <input className={field} value={d.tone} maxLength={200} onChange={(e) => setDraft({ ...d, tone: e.target.value })} />
          </label>
        </>
      )}
      {(d.section === 'constraint' || d.section === 'format' || d.section === 'audience') && (
        <>
          <label className="text-label text-[var(--on-surface-variant)]">
            {t('pre.text')}
            <textarea className={field} rows={2} value={d.text} maxLength={2000} onChange={(e) => setDraft({ ...d, text: e.target.value })} />
          </label>
          <label className="text-label text-[var(--on-surface-variant)]">
            {t('pre.name')}
            <input className={field} value={d.name} maxLength={120} onChange={(e) => setDraft({ ...d, name: e.target.value })} />
          </label>
        </>
      )}
      {d.section === 'combo' && (
        <>
          <label className="text-label text-[var(--on-surface-variant)]">
            {t('pre.role')}
            <select className={field} value={d.role} onChange={(e) => setDraft({ ...d, role: e.target.value })}>
              <option value="">{t('pre.noRole')}</option>
              {BUILT_IN_ROLES.map((m) => <option key={m} value={m}>{modeName(m)}</option>)}
              {(roles ?? []).filter((r) => !r.archived_at).map((r) => <option key={r.id} value={`own:${r.id}`}>{r.name}</option>)}
            </select>
          </label>
          <label className="text-label text-[var(--on-surface-variant)]">
            {t('pre.f.audience')}
            <textarea className={field} rows={2} value={d.audience} maxLength={2000} onChange={(e) => setDraft({ ...d, audience: e.target.value })} />
          </label>
          <label className="text-label text-[var(--on-surface-variant)]">
            {t('pre.f.constraints')}
            <textarea className={field} rows={2} value={d.constraints} maxLength={2000} onChange={(e) => setDraft({ ...d, constraints: e.target.value })} />
          </label>
          <label className="text-label text-[var(--on-surface-variant)]">
            {t('pre.f.output_format')}
            <textarea className={field} rows={2} value={d.format} maxLength={2000} onChange={(e) => setDraft({ ...d, format: e.target.value })} />
          </label>
        </>
      )}
      <div className="flex gap-2">
        <button type="button" onClick={() => void save()} disabled={saving} className="rounded-lg bg-[var(--pm-primary)] px-3 py-1.5 text-label font-medium text-[var(--on-primary)] disabled:opacity-60">
          {t('pre.save')}
        </button>
        <button type="button" onClick={() => setDraft(null)} className={quiet}>{t('pre.cancel')}</button>
      </div>
    </div>
  );

  const describe = (section: Section, item: Preset | MyRole): string => {
    if (section === 'roles') return (item as MyRole).preamble;
    const p = item as Preset;
    if (section === 'combo') {
      const parts = [p.payload.role?.name, p.payload.audience, p.payload.constraints, p.payload.output_format].filter(Boolean);
      return parts.join(' · ');
    }
    return p.name ? p.label : '';
  };
  const title = (section: Section, item: Preset | MyRole) => (section === 'roles' ? (item as MyRole).name : presetName(item as Preset));

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-black/30 p-4" onClick={onClose}>
      <div
        role="dialog"
        aria-label={t('pre.my')}
        data-my-presets
        className="mt-8 w-full max-w-[720px] rounded-2xl bg-[var(--surface-container-lowest)] p-5 shadow-[0_8px_32px_rgba(25,28,30,0.18)]"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start gap-2">
          <h2 className="min-w-0 flex-1 text-title font-semibold text-[var(--on-surface)]">{t('pre.my')}</h2>
          <button type="button" onClick={onClose} aria-label={t('pre.close')} className="rounded-lg p-1 text-[var(--on-surface-variant)] hover:bg-[var(--surface-container-low)]">
            <span aria-hidden className="material-symbols-outlined text-[18px]">close</span>
          </button>
        </div>
        <p className="mt-1 text-label text-[var(--on-surface-variant)]">{t('pre.intro')}</p>
        {error && <p role="alert" className="mt-2 text-label text-[var(--pm-error)]">{error}</p>}
        {loading ? (
          <p className="mt-4 text-label text-[var(--on-surface-variant)]">{t('pre.loading')}</p>
        ) : (
          SECTIONS.map(({ key, title: heading }) => {
            const all = items(key);
            const live = all.filter((i) => !i.archived_at);
            const archived = all.filter((i) => i.archived_at);
            return (
              <section key={key} data-preset-section={key} className="mt-4">
                <div className="flex items-center gap-2">
                  <h3 className="flex-1 text-label font-semibold uppercase tracking-wide text-[var(--on-surface-variant)]">{t(heading)}</h3>
                  <button type="button" onClick={() => setDraft(blank(key))} className={quiet}>
                    <span aria-hidden className="material-symbols-outlined me-1 align-middle text-[16px]">add</span>
                    {t('pre.add')}
                  </button>
                </div>
                {key === 'combo' && <p className="text-label text-[var(--on-surface-variant)]">{t('pre.combosHint')}</p>}
                {draft && draft.section === key && !draft.id && form(draft)}
                {live.length === 0 && !(draft && draft.section === key) && <p className="mt-1 text-label text-[var(--on-surface-variant)]">{t('pre.empty')}</p>}
                <ul className="mt-1 flex flex-col gap-1">
                  {live.map((item) => (
                    <li key={item.id} data-preset={title(key, item)} className="rounded-lg bg-[var(--surface-container-low)] px-3 py-2">
                      <div className="flex items-start gap-2">
                        <div className="min-w-0 flex-1">
                          <p className="text-body font-medium text-[var(--on-surface)]">{title(key, item)}</p>
                          {describe(key, item) && <p className="line-clamp-2 text-label text-[var(--on-surface-variant)]">{describe(key, item)}</p>}
                        </div>
                        <button type="button" onClick={() => edit(key, item)} className={quiet}>{t('pre.edit')}</button>
                        <button type="button" onClick={() => void archive(key, item.id, true)} className={quiet}>{t('pre.archive')}</button>
                      </div>
                      {draft && draft.id === item.id && form(draft)}
                    </li>
                  ))}
                </ul>
                {archived.length > 0 && (
                  <div className="mt-1">
                    <button type="button" onClick={() => setShowArchived(showArchived === key ? null : key)} className={quiet}>
                      {t('pre.archived', { count: archived.length })}
                    </button>
                    {showArchived === key && (
                      <ul className="mt-1 flex flex-col gap-1">
                        {archived.map((item) => (
                          <li key={item.id} data-preset-archived={title(key, item)} className="flex items-center gap-2 rounded-lg px-3 py-1 text-label text-[var(--on-surface-variant)]">
                            <span className="min-w-0 flex-1 truncate">{title(key, item)}</span>
                            <button type="button" onClick={() => void archive(key, item.id, false)} className={quiet}>{t('pre.restore')}</button>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                )}
              </section>
            );
          })
        )}
      </div>
    </div>
  );
}

/** "My presets", the one way in, on the projects list and the start screen. */
export function MyPresetsButton({ userId, className = '' }: { userId: string | null; className?: string }) {
  const t = useT();
  const [open, setOpen] = useState(false);
  if (!userId) return null;
  return (
    <>
      <button type="button" data-my-presets-open onClick={() => setOpen(true)} className={className || quiet}>
        <span aria-hidden className="material-symbols-outlined me-1 align-middle text-[18px]">tune</span>
        {t('pre.my')}
      </button>
      {open && <MyPresets userId={userId} onClose={() => setOpen(false)} />}
    </>
  );
}
