'use client';

/**
 * Share or hand off (the client's 6 Dec emails 11 and 12; L-484). One saved version, to one person, for one purpose:
 * deliver it, ask for a decision, bring someone up to speed, or correct something they already have.
 *
 * The message is written from the record (`lib/workflow/share-message.ts` says what it may state) and is the
 * person's to edit before anything leaves. The only link is one that always opens this exact version. It travels
 * by Copy, by the person's own email program, as a Word file, or through their connected Gmail on one confirmed
 * press. Each is recorded on the version as drafted or sent (`version_shared`); nothing here approves anything,
 * and Go has no path to it.
 */

import { useEffect, useMemo, useRef, useState } from 'react';

import { useAuth } from '@/hooks/use-auth';
import { api } from '@/lib/api/client';
import { manuscriptToDocx } from '@/lib/export/docx-export';
import { useLocale, useT } from '@/lib/i18n/i18n-provider';
import { downloadBlob } from '@/lib/utils';
import {
  approvalsOn, approvedEarlier, changesBetween, mailtoHref, oneAddress, pendingOn, receivedBefore, saysInternal,
  type SharePurpose,
} from '@/lib/workflow/share-message';
import { briefForSending, sendingBlocked } from '@/lib/workflow/send-authority';
import type { SharedRecord, SharedStatus } from '@/lib/workflow/shared-versions';
import type { StageDefinition, WorkflowEvent } from '@/lib/workflow/types';
import type { ArtifactVersion, Project } from '@/types/project';

export interface ShareRecordInput {
  to: string;
  status: Exclude<SharedStatus, 'recorded'>;
  how: string;
  link?: string;
  messageId?: string;
}

interface Props {
  project: Pick<Project, 'title' | 'objective' | 'audience' | 'constraints' | 'manual_checks' | 'manual_check_versions' | 'model'>;
  stage: Pick<StageDefinition, 'id' | 'label' | 'exit_criteria'>;
  stages: readonly Pick<StageDefinition, 'id' | 'exit_criteria'>[];
  /** The version on screen: what is shared. */
  version: Pick<ArtifactVersion, 'id' | 'version_number' | 'content'>;
  /**
   * That version as a document (`versionDocument`, L-517): its rows as a table, its approval line and the decision
   * the record holds. What the download writes and what the message is written from; the saved text when absent.
   */
  document?: string | null;
  /** The project's current facts, in the order recorded: a later one may forbid or allow sending (L-521). */
  facts?: readonly string[];
  /**
   * The finished work, when this stage is not it (12 Dec, the client's Birch Hall: Share on the finished project's
   * Summary handed off its review rows, not the badge note). Named, with a press that shares it instead.
   */
  finishedWork?: { label: string; onShare: () => void } | null;
  versions: readonly Pick<ArtifactVersion, 'id' | 'version_number' | 'change_summary' | 'content'>[];
  records: readonly SharedRecord[];
  events: readonly Pick<WorkflowEvent, 'type' | 'stage_id' | 'payload'>[];
  stageLabel: (id: string) => string;
  versionNumber: (stageId: string, versionId: string) => number | null;
  initialPurpose?: SharePurpose;
  /** Makes the link to this exact version; returns its address. */
  onCreateLink: (input: { name: string; email: string | null; openTo: 'link' | 'invited' }) => Promise<string>;
  onRecord: (input: ShareRecordInput) => Promise<void>;
  onClose: () => void;
}

const field = 'mt-1 w-full rounded-lg bg-[var(--surface-container-lowest)] px-3 py-1.5 text-body text-[var(--on-surface)] outline-none focus:ring-2 focus:ring-[var(--pm-primary)]/40';
const quiet = 'rounded-lg px-3 py-1.5 text-label font-semibold text-[var(--pm-primary)] hover:bg-[var(--surface-container-high)] disabled:opacity-50';
const solid = 'rounded-lg bg-[var(--pm-primary)] px-3 py-1.5 text-label font-semibold text-[var(--on-primary)] hover:opacity-90 disabled:opacity-50';

export function ShareDialog(props: Props) {
  const { project, stage, version, versions, records, events, stageLabel } = props;
  const t = useT();
  const locale = useLocale();
  // Only a signed-in account sends through its own connected mailbox; a guest copies or opens it in email.
  const { user } = useAuth();
  const canSend = Boolean(user && !user.is_anonymous);
  const label = `${stageLabel(stage.id)} v${version.version_number}`;
  const had = useMemo(() => receivedBefore(records, version.version_number), [records, version.version_number]);
  // What the user said about sending, read in code (L-521): no public link and no Send now while it forbids it.
  const blocked = useMemo(
    () => sendingBlocked({ brief: briefForSending(project), facts: props.facts, content: version.content }),
    [project, props.facts, version.content]
  );

  const [purpose, setPurpose] = useState<SharePurpose>(props.initialPurpose ?? 'deliver');
  const [name, setName] = useState(had?.to && !had.to.includes('@') ? had.to : '');
  const [email, setEmail] = useState(had?.to && had.to.includes('@') ? had.to : '');
  const [question, setQuestion] = useState('');
  const [withHistory, setWithHistory] = useState(false);
  const [excerpt, setExcerpt] = useState('');
  const [includeLink, setIncludeLink] = useState(() => !blocked);
  const [openTo, setOpenTo] = useState<'link' | 'invited'>(() => (blocked ? 'invited' : 'link'));
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [link, setLink] = useState<{ url: string; key: string } | null>(null);
  const [draft, setDraft] = useState<{ to: string; subject: string; body: string } | null>(null);
  const [mailbox, setMailbox] = useState<string | null | undefined>(undefined);
  const [confirming, setConfirming] = useState(false);
  const [done, setDone] = useState<string | null>(null);
  // A copied or opened draft sends nothing, so the actions stay: the person may still send it (8 Dec, production pass).
  const [drafted, setDrafted] = useState<string | null>(null);
  const [draftedFor, setDraftedFor] = useState<Set<string>>(() => new Set());
  const [threadUrl, setThreadUrl] = useState<string | null>(null);

  useEffect(() => {
    if (!canSend) return setMailbox(null);
    let live = true;
    api.outreachMailbox().then(
      (r) => live && setMailbox(r.mailboxes.find((m) => m.toolkit === 'gmail' && m.address)?.address ?? null),
      () => live && setMailbox(null)
    );
    return () => {
      live = false;
    };
  }, [canSend]);

  const approvals = useMemo(
    () => approvalsOn({ stage, version, project, events, stages: props.stages, versionNumber: props.versionNumber, stageLabel, you: t('sh.you'), go: t('sh.go') }),
    [stage, version, project, events, props.stages, props.versionNumber, stageLabel, t]
  );
  const pending = useMemo(() => pendingOn({ stage, version, project, stageLabel, notYet: t('sh.notYet') }), [stage, version, project, stageLabel, t]);
  const earlier = approvedEarlier(stage, version, project, versions);
  const internal = saysInternal(project);
  const day = (on: string) => {
    const d = new Date(`${on}T12:00:00`);
    try {
      return Number.isNaN(d.getTime()) ? on : new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'short', year: 'numeric' }).format(d);
    } catch {
      return on;
    }
  };

  const write = async () => {
    setBusy(true);
    setError(null);
    try {
      let url = '';
      // Never a public link to what is not to be shared, whatever the radio says.
      const open = blocked ? 'invited' : openTo;
      const key = `${open}:${email.trim().toLowerCase()}`;
      if (includeLink) {
        url = link && link.key === key ? link.url : await props.onCreateLink({ name, email: email.trim() || null, openTo: open });
        setLink({ url, key });
      }
      const from = purpose === 'correct' || purpose === 'update' ? had?.versionNumber ?? (purpose === 'update' ? version.version_number - 1 : 0) : 0;
      const changes = purpose === 'correct' || purpose === 'update' ? changesBetween(versions, from, version.version_number) : [];
      const r = await api.shareDraft({
        purpose,
        project_title: project.title || '',
        version_label: label,
        version_text: excerpt.trim() || props.document || version.content,
        recipient_name: name.trim(),
        sender_note: [note.trim(), excerpt.trim() ? t('sh.excerptSaid', { label }) : ''].filter(Boolean).join('\n'),
        question: purpose === 'decide' ? question.trim() : '',
        changes,
        approvals: approvals.map((a) => ({ record: a.through ? `${a.record} (${t('sh.through', { through: a.through })})` : a.record, approval: a.approval, by: a.by })),
        pending: withHistory || purpose === 'decide' ? pending : [],
        link: url,
        received_label: had && (purpose === 'correct' || purpose === 'update') ? t('sh.receivedLabel', { n: had.versionNumber, to: had.to, on: day(had.on) }) : '',
        model: project.model || undefined,
      });
      setDraft({ to: email.trim(), subject: r.subject, body: r.body });
    } catch (e) {
      setError(t('sh.error', { what: e instanceof Error ? e.message.replace(/\.$/, '') : String(e) }));
    } finally {
      setBusy(false);
    }
  };

  const record = async (input: ShareRecordInput) => {
    try {
      await props.onRecord(input);
    } catch (e) {
      setError(t('sh.error', { what: e instanceof Error ? e.message.replace(/\.$/, '') : String(e) }));
    }
  };
  const who = () => draft?.to.trim() || name.trim() || t('sh.someone');
  const linkInBody = Boolean(link && draft?.body.includes(link.url));

  /** Recorded once per recipient and way, however often it is pressed. */
  const recordDrafted = async (how: string) => {
    const key = `${who().toLowerCase()}|${how}`;
    if (draftedFor.has(key)) return;
    setDraftedFor((prev) => new Set(prev).add(key));
    await record({ to: who(), status: 'drafted', how, ...(linkInBody ? { link: link!.url } : {}) });
  };
  const copy = async () => {
    if (!draft) return;
    await navigator.clipboard.writeText(`${draft.subject}\n\n${draft.body}`);
    await recordDrafted(t('sh.howCopied'));
    setDrafted(t('sh.copied', { to: who() }));
  };
  const opened = async () => {
    await recordDrafted(t('sh.howEmailApp'));
    setDrafted(t('sh.opened', { to: who() }));
  };
  // The next person (L-501, the client, 8 Dec: "record multiple people … for other functions similar"): one message,
  // one link and one record each, every send confirmed on its own. What the message is for and the note stay.
  const another = () => {
    setName('');
    setEmail('');
    setLink(null);
    setDraft(null);
    setDone(null);
    setDrafted(null);
    setConfirming(false);
    setThreadUrl(null);
    setError(null);
    setOpenTo('link');
  };
  const anotherButton = (
    <button type="button" data-share-another onClick={another} className="inline-flex items-center gap-1 text-label font-semibold text-[var(--pm-primary)]">
      <span aria-hidden className="material-symbols-outlined text-[18px]">{'person_add'}</span>
      {t('sh.another')}
    </button>
  );
  const sending = useRef(false);
  const download = async () => {
    const blob = await manuscriptToDocx(props.document || version.content, label);
    downloadBlob(blob, `${label.replace(/[^\p{L}\p{N} ._-]/gu, '').trim() || 'version'}.docx`);
  };
  const send = async () => {
    // Read at the press, not from the render: a second press before the page redraws must not send twice.
    if (!draft || !mailbox || sending.current || blocked) return;
    const to = oneAddress(draft.to);
    if (!to) return setError(t(/[,;\s]\S+@/.test(draft.to.trim()) ? 'sh.oneAtATime' : 'sh.needOneEmail'));
    sending.current = true;
    setBusy(true);
    setError(null);
    try {
      const r = await api.shareSend({
        to, subject: draft.subject, body: draft.body, confirmed: true,
        brief: briefForSending(project), facts: [...(props.facts ?? [])], version_text: version.content.slice(0, 30_000),
      });
      await record({ to, status: 'sent', how: `Gmail (${r.sent_as})`, messageId: r.message_id, ...(linkInBody ? { link: link!.url } : {}) });
      setThreadUrl(r.thread_url || null);
      setDone(t('sh.sent', { to, address: r.sent_as, n: version.version_number }));
      setConfirming(false);
    } catch (e) {
      setError(t('sh.error', { what: e instanceof Error ? e.message.replace(/\.$/, '') : String(e) }));
    } finally {
      sending.current = false;
      setBusy(false);
    }
  };

  const purposes: SharePurpose[] = ['deliver', 'decide', 'update', 'correct'];

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-black/30 p-4" onClick={props.onClose}>
      <div
        role="dialog"
        aria-label={t('sh.title', { label })}
        data-share-dialog
        className="mt-8 w-full max-w-[720px] rounded-2xl bg-[var(--surface-container-lowest)] p-5 shadow-[0_8px_32px_rgba(25,28,30,0.18)]"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start gap-2">
          <h2 className="min-w-0 flex-1 text-title font-semibold text-[var(--on-surface)]">{t('sh.title', { label })}</h2>
          <button type="button" onClick={props.onClose} aria-label={t('sh.close')} className="rounded-lg p-1 text-[var(--on-surface-variant)] hover:bg-[var(--surface-container-low)]">
            <span aria-hidden className="material-symbols-outlined text-[18px]">close</span>
          </button>
        </div>

        {props.finishedWork && (
          <div data-share-not-work className="mt-3 flex flex-wrap items-center gap-2 rounded-xl bg-[var(--surface-container-low)] px-4 py-3 text-label text-[var(--on-surface)]">
            <p className="min-w-0 flex-1">{t('sh.notWork', { stage: `${label}`, work: props.finishedWork.label })}</p>
            <button type="button" data-share-work onClick={props.finishedWork.onShare} className={quiet}>
              {t('sh.shareWork', { work: props.finishedWork.label })}
            </button>
          </div>
        )}

        {/* What stands on this version, apart from what sending it means. */}
        <div data-share-status className="mt-3 space-y-1 rounded-xl bg-[var(--surface-container-low)] px-4 py-3 text-label text-[var(--on-surface)]">
          {approvals.length ? (
            approvals.map((a, i) => (
              <p key={i} data-share-approved className="flex items-start gap-1.5">
                <span aria-hidden className="material-symbols-outlined text-[16px] text-[var(--pm-secondary)]">verified</span>
                {a.through ? t('sh.approvedThrough', { through: a.through, record: a.record, approval: a.approval, by: a.by }) : t('sh.approved', { record: a.record, approval: a.approval, by: a.by })}
              </p>
            ))
          ) : (
            <p data-share-not-approved>{t('sh.notApproved', { n: version.version_number })}</p>
          )}
          {earlier && <p data-share-earlier className="text-[var(--pm-tertiary)]">{t('sh.approvedEarlier', { old: earlier, n: version.version_number })}</p>}
          {blocked ? (
            <p data-share-blocked className="font-medium text-[var(--pm-tertiary)]">{t(`sh.blocked.${blocked.source}` as const, { quote: blocked.quote })}</p>
          ) : (
            internal && <p data-share-internal className="text-[var(--pm-tertiary)]">{t('sh.internal')}</p>
          )}
          <p className="text-[var(--on-surface-variant)]">{t('sh.sendIsYours')}</p>
        </div>

        {!draft ? (
          <div className="mt-4 space-y-3">
            <fieldset>
              <legend className="text-label font-semibold text-[var(--on-surface)]">{t('sh.purpose')}</legend>
              {purposes.map((p) => (
                <label key={p} className="mt-1.5 flex items-start gap-2 text-label text-[var(--on-surface)]">
                  <input type="radio" name="share-purpose" data-share-purpose={p} checked={purpose === p} onChange={() => setPurpose(p)} disabled={busy || (p === 'correct' && !had)} className="mt-0.5" />
                  <span>
                    <span className="font-medium">{t(`sh.p.${p}` as const)}</span>
                    <span className="block text-[var(--on-surface-variant)]">
                      {p === 'correct' && !had ? t('sh.p.correctNone', { n: version.version_number }) : p === 'correct' && had ? t('sh.correctFrom', { n: had.versionNumber, to: had.to, on: day(had.on) }) : t(`sh.p.${p}Hint` as const)}
                    </span>
                  </span>
                </label>
              ))}
            </fieldset>
            <div className="grid gap-2 sm:grid-cols-2">
              <label className="block text-label text-[var(--on-surface-variant)]">
                {t('sh.name')}
                <input value={name} onChange={(e) => setName(e.target.value)} maxLength={120} disabled={busy} className={field} />
              </label>
              <label className="block text-label text-[var(--on-surface-variant)]">
                {t('sh.email')}
                <input type="email" data-share-email value={email} onChange={(e) => setEmail(e.target.value)} maxLength={254} disabled={busy} className={field} />
              </label>
            </div>
            {purpose === 'decide' && (
              <label className="block text-label text-[var(--on-surface-variant)]">
                {t('sh.question')}
                <input value={question} onChange={(e) => setQuestion(e.target.value)} maxLength={600} disabled={busy} className={field} />
                <span className="mt-1 block">{t('sh.decideApproval', { n: version.version_number })}</span>
              </label>
            )}
            <fieldset className="text-label text-[var(--on-surface)]">
              <legend className="font-semibold">{t('sh.content')}</legend>
              <label className="mt-1 flex items-center gap-2">
                <input type="radio" name="share-content" checked={!withHistory} onChange={() => setWithHistory(false)} disabled={busy} />
                {t('sh.c.only')}
              </label>
              <label className="mt-1 flex items-center gap-2">
                <input type="radio" name="share-content" data-share-history checked={withHistory} onChange={() => setWithHistory(true)} disabled={busy} />
                {t('sh.c.history')}
              </label>
            </fieldset>
            <label className="block text-label text-[var(--on-surface-variant)]">
              {t('sh.excerpt')}
              <textarea value={excerpt} onChange={(e) => setExcerpt(e.target.value)} rows={2} maxLength={20_000} disabled={busy} className={field} />
              <span className="mt-1 block">{t('sh.excerptHint', { n: version.version_number })}</span>
            </label>
            <div className="text-label text-[var(--on-surface)]">
              <label className="flex items-start gap-2">
                <input type="checkbox" data-share-link checked={includeLink} onChange={(e) => setIncludeLink(e.target.checked)} disabled={busy} className="mt-0.5" />
                {t('sh.link', { n: version.version_number })}
              </label>
              {includeLink && (
                <fieldset className="ms-6 mt-1">
                  <legend className="text-[var(--on-surface-variant)]">{t('sh.openTo')}</legend>
                  <label className="mt-1 flex items-center gap-2">
                    <input type="radio" name="share-open" data-share-anyone checked={openTo === 'link' && !blocked} onChange={() => setOpenTo('link')} disabled={busy || Boolean(blocked)} />
                    {blocked ? t('sh.open.linkOff') : t('sh.open.link')}
                  </label>
                  <label className="mt-1 flex items-center gap-2">
                    <input type="radio" name="share-open" data-share-invited checked={openTo === 'invited'} onChange={() => setOpenTo('invited')} disabled={busy || !oneAddress(email)} />
                    {oneAddress(email) ? t('sh.open.invited', { email: oneAddress(email)! }) : t('sh.open.needsEmail')}
                  </label>
                </fieldset>
              )}
              <p className="ms-6 mt-1 text-[var(--on-surface-variant)]">{t('sh.noLive')}</p>
            </div>
            <label className="block text-label text-[var(--on-surface-variant)]">
              {t('sh.note')}
              <textarea value={note} onChange={(e) => setNote(e.target.value)} rows={2} maxLength={2000} disabled={busy} className={field} />
            </label>
            <div className="flex flex-wrap items-center gap-2">
              <button type="button" data-share-write onClick={() => void write()} disabled={busy || (purpose === 'correct' && !had) || (openTo === 'invited' && includeLink && !oneAddress(email))} className={solid}>
                {busy ? t('sh.writing') : t('sh.write')}
              </button>
              <button type="button" onClick={() => void download()} disabled={busy} className={quiet}>
                {t('sh.download', { n: version.version_number })}
              </button>
            </div>
          </div>
        ) : (
          <div data-share-preview className="mt-4 space-y-3">
            <label className="block text-label text-[var(--on-surface-variant)]">
              {t('sh.to')}
              <input type="email" data-share-to value={draft.to} onChange={(e) => setDraft({ ...draft, to: e.target.value })} maxLength={254} disabled={busy || Boolean(done)} className={field} />
            </label>
            <label className="block text-label text-[var(--on-surface-variant)]">
              {t('sh.subject')}
              <input data-share-subject value={draft.subject} onChange={(e) => setDraft({ ...draft, subject: e.target.value })} maxLength={200} disabled={busy || Boolean(done)} className={field} />
            </label>
            <label className="block text-label text-[var(--on-surface-variant)]">
              {t('sh.body')}
              <textarea data-share-body value={draft.body} onChange={(e) => setDraft({ ...draft, body: e.target.value })} rows={10} maxLength={10_000} disabled={busy || Boolean(done)} className={field} />
            </label>
            {link && linkInBody && (
              <div data-share-links className="rounded-xl bg-[var(--surface-container-low)] px-4 py-2 text-label">
                <p className="font-semibold text-[var(--on-surface)]">{t('sh.links')}</p>
                <p className="mt-1 break-all text-[var(--on-surface-variant)]">
                  {link.url} · {t('sh.linkOpens', { label })}
                  {openTo === 'invited' ? ` · ${t('sh.open.invited', { email: oneAddress(email) ?? email })}` : ''}
                  {!done && (
                    <button type="button" data-share-take-out onClick={() => setDraft({ ...draft, body: draft.body.split(link.url).join('').replace(/\n{3,}/g, '\n\n').trim() })} className="ms-2 font-semibold text-[var(--pm-primary)]">
                      {t('sh.takeOut')}
                    </button>
                  )}
                </p>
              </div>
            )}
            {done ? (
              <div className="space-y-2">
                <p data-share-done role="status" className="text-label text-[var(--on-surface)]">
                  {done}
                  {threadUrl && (
                    <a href={threadUrl} target="_blank" rel="noreferrer" className="ms-2 font-semibold text-[var(--pm-primary)]">{t('sh.openThread')}</a>
                  )}
                </p>
                {anotherButton}
              </div>
            ) : (
              <>
                {drafted && (
                  <div className="flex flex-wrap items-center gap-3">
                    <p data-share-drafted role="status" className="text-label text-[var(--on-surface)]">{drafted}</p>
                    {anotherButton}
                  </div>
                )}
                {confirming && mailbox && !blocked ? (
                  <div data-share-confirm className="rounded-xl bg-[var(--surface-container-low)] px-4 py-3 text-label text-[var(--on-surface)]">
                    <p className="font-semibold">{t('sh.confirm', { to: oneAddress(draft.to) ?? draft.to, address: mailbox })}</p>
                    {internal && <p className="mt-1 text-[var(--pm-tertiary)]">{t('sh.internal')}</p>}
                    <div className="mt-2 flex gap-2">
                      <button type="button" data-share-send-confirm onClick={() => void send()} disabled={busy} className={solid}>
                        {busy ? t('sh.sending') : t('sh.confirmSend')}
                      </button>
                      <button type="button" onClick={() => setConfirming(false)} disabled={busy} className={quiet}>{t('sh.back')}</button>
                    </div>
                  </div>
                ) : (
                  <div className="flex flex-wrap items-center gap-2">
                    <button type="button" data-share-copy onClick={() => void copy()} className={solid}>{t('sh.copy')}</button>
                    <a href={mailtoHref(draft.to, draft.subject, draft.body)} data-share-mailto onClick={() => void opened()} className={quiet}>
                      {t('sh.openEmail')}
                    </a>
                    <button type="button" onClick={() => void download()} className={quiet}>{t('sh.download', { n: version.version_number })}</button>
                    {mailbox && blocked ? (
                      <span data-share-send-off className="text-label text-[var(--on-surface-variant)]">{t('sh.sendOff')}</span>
                    ) : mailbox ? (
                      <button
                        type="button"
                        data-share-send
                        onClick={() => (oneAddress(draft.to) ? setConfirming(true) : setError(t(/[,;\s]\S+@/.test(draft.to.trim()) ? 'sh.oneAtATime' : 'sh.needOneEmail')))}
                        className={quiet}
                      >
                        {t('sh.sendFrom', { address: mailbox })}
                      </button>
                    ) : mailbox === null && canSend ? (
                      <span className="text-label text-[var(--on-surface-variant)]">{t('sh.noMailbox')}</span>
                    ) : null}
                    <button type="button" onClick={() => { setDraft(null); setDrafted(null); }} className={quiet}>{t('sh.back')}</button>
                  </div>
                )}
              </>
            )}
          </div>
        )}
        {error && <p role="alert" className="mt-3 text-label text-[var(--pm-tertiary)]">{error}</p>}
      </div>
    </div>
  );
}
