'use client';

/**
 * Which role the side chat thinks in, and a way to change it (L-481, the client's 6 Dec email on roles).
 * Built-in roles, the user's own (`custom_modes`), or a new one; for the next question or for this
 * conversation. Only the side chat changes: the project's way of thinking, Ask/Change it and Go stay.
 */

import { useState } from 'react';

import { useT } from '@/lib/i18n/i18n-provider';
import { createCustomMode } from '@/lib/supabase/custom-modes';
import { listMyRoles } from '@/lib/supabase/my-presets';
import type { ChatRolePick } from '@/lib/workflow/chat-role';
import type { MessageKey } from '@/lib/i18n/messages/en';
import type { CustomMode, ModeType } from '@/types';

const SOURCE = { stage: 'crole.srcStage', project: 'crole.srcProject', next: 'crole.srcNext', conversation: 'crole.srcConversation' } as const;

const BUILT_IN: Exclude<ModeType, 'custom'>[] = ['architect', 'critic', 'cold_critic', 'analyst', 'clarity', 'coach', 'therapist'];

interface Props {
  /** The role in force now, by name, and why. */
  current: { name: string; source: 'stage' | 'project' | 'next' | 'conversation' };
  /** The role the user picked, if any. */
  picked: ChatRolePick | null;
  onPick: (role: ChatRolePick | null) => void;
  userId: string;
  readOnly?: boolean;
}

export function ChatRoleBar({ current, picked, onPick, userId, readOnly = false }: Props) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const [scope, setScope] = useState<ChatRolePick['scope']>('next');
  const [own, setOwn] = useState<CustomMode[] | null>(null);
  const [making, setMaking] = useState(false);
  const [form, setForm] = useState({ name: '', preamble: '', tone: '' });
  const [failed, setFailed] = useState(false);
  const [saving, setSaving] = useState(false);

  const show = () => {
    setOpen(true);
    // An archived role is kept for the record, not offered (L-482).
    if (own === null) listMyRoles().then((all) => setOwn(all.filter((r) => !r.archived_at)), () => setOwn([]));
  };
  const pick = (role: Omit<ChatRolePick, 'scope'>) => {
    onPick({ ...role, scope });
    setOpen(false);
    setMaking(false);
  };
  const save = async () => {
    if (!form.name.trim() || saving) return;
    setSaving(true);
    setFailed(false);
    try {
      const made = await createCustomMode({ name: form.name, preamble: form.preamble, tone: form.tone }, userId);
      setOwn((prior) => [made, ...(prior ?? [])]);
      setForm({ name: '', preamble: '', tone: '' });
      pick({ mode: 'custom', name: made.name, preamble: made.preamble, tone: made.tone, customId: made.id });
    } catch {
      setFailed(true);
    } finally {
      setSaving(false);
    }
  };

  const chip = 'rounded-lg bg-[var(--surface-container-high)] px-2.5 py-1 text-label font-semibold text-[var(--on-surface)] hover:bg-[var(--surface-container-highest)]';

  return (
    <div data-chat-role className="px-5 pt-2 text-label text-[var(--on-surface-variant)]">
      <p className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <span aria-hidden className="material-symbols-outlined text-[16px]">psychology</span>
        <span data-chat-role-current>
          {t('crole.thinkingAs', { name: current.name })}{' '}
          <span className="opacity-80">({t(SOURCE[current.source])})</span>
        </span>
        {!readOnly && !open && (
          <button type="button" onClick={show} className="font-semibold text-[var(--pm-primary)] hover:underline">
            {t('crole.change')}
          </button>
        )}
        {!readOnly && picked && !open && (
          <button type="button" onClick={() => onPick(null)} className="font-semibold text-[var(--pm-primary)] hover:underline">
            {t('crole.back')}
          </button>
        )}
      </p>
      {open && (
        <div role="dialog" aria-label={t('crole.change')} className="mt-2 space-y-3 rounded-xl bg-[var(--surface-container-low)] px-3 py-3">
          <fieldset className="flex flex-wrap gap-3">
            <legend className="sr-only">{t('crole.howLong')}</legend>
            {(['next', 'conversation'] as const).map((s) => (
              <label key={s} className="flex cursor-pointer items-center gap-1.5 text-[var(--on-surface)]">
                <input type="radio" name="chat-role-scope" checked={scope === s} onChange={() => setScope(s)} className="accent-[var(--pm-primary)]" />
                {t(s === 'next' ? 'crole.forNext' : 'crole.forConversation')}
              </label>
            ))}
          </fieldset>
          <div>
            <p className="mb-1 uppercase tracking-wide">{t('crole.builtIn')}</p>
            <div className="flex flex-wrap gap-1.5">
              {BUILT_IN.map((m) => (
                <button key={m} type="button" className={chip} onClick={() => pick({ mode: m, name: t(`mode.${m}` as MessageKey) })}>
                  {t(`mode.${m}` as MessageKey)}
                </button>
              ))}
            </div>
          </div>
          <div>
            <p className="mb-1 uppercase tracking-wide">{t('crole.yours')}</p>
            {own === null ? (
              <p>{t('crole.loading')}</p>
            ) : own.length === 0 ? (
              <p>{t('crole.none')}</p>
            ) : (
              <div className="flex flex-wrap gap-1.5">
                {own.map((r) => (
                  <button key={r.id} type="button" className={chip} title={r.preamble} onClick={() => pick({ mode: 'custom', name: r.name, preamble: r.preamble, tone: r.tone, customId: r.id })}>
                    {r.name}
                  </button>
                ))}
              </div>
            )}
          </div>
          {making ? (
            <div className="space-y-2">
              <label className="block">
                <span className="mb-0.5 block">{t('crole.name')}</span>
                <input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} maxLength={80} className="w-full rounded-lg bg-[var(--surface-container-lowest)] px-2 py-1 text-[var(--on-surface)]" />
              </label>
              <label className="block">
                <span className="mb-0.5 block">{t('crole.how')}</span>
                <textarea value={form.preamble} onChange={(e) => setForm({ ...form, preamble: e.target.value })} rows={3} maxLength={2000} className="w-full rounded-lg bg-[var(--surface-container-lowest)] px-2 py-1 text-[var(--on-surface)]" />
              </label>
              <label className="block">
                <span className="mb-0.5 block">{t('crole.tone')}</span>
                <input value={form.tone} onChange={(e) => setForm({ ...form, tone: e.target.value })} maxLength={200} className="w-full rounded-lg bg-[var(--surface-container-lowest)] px-2 py-1 text-[var(--on-surface)]" />
              </label>
              {failed && <p role="alert" className="text-[var(--pm-error)]">{t('crole.saveFailed')}</p>}
              <div className="flex gap-2">
                <button type="button" onClick={() => void save()} disabled={!form.name.trim() || saving} className="rounded-lg bg-[var(--pm-primary)] px-3 py-1 font-semibold text-[var(--on-primary)] disabled:opacity-50">
                  {t('crole.save')}
                </button>
                <button type="button" onClick={() => setMaking(false)} className={chip}>{t('crole.cancel')}</button>
              </div>
            </div>
          ) : (
            <button type="button" onClick={() => setMaking(true)} className="flex items-center gap-1 font-semibold text-[var(--pm-primary)] hover:underline">
              <span aria-hidden className="material-symbols-outlined text-[16px]">add</span>
              {t('crole.new')}
            </button>
          )}
          <p>{t('crole.note')}</p>
          <button type="button" onClick={() => setOpen(false)} className={chip}>{t('crole.close')}</button>
        </div>
      )}
    </div>
  );
}
