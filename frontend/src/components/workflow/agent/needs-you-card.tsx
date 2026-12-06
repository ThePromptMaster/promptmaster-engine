'use client';

import { useLocale, useT } from '@/lib/i18n/i18n-provider';
import { useState } from 'react';

import { describeNeed, needHeading, needIsDecidedOnStage, type NeedContext, type NeedsUser, type StuckOption } from '@/lib/agent/needs';
import { asksForDecision, type DecisionOffer } from '@/lib/workflow/decision-options';
import { isMajorRow } from '@/lib/workflow/engine';

import { DecisionChoices } from './decision-options';

/**
 * "I need you to do this before I can continue" — with that exact action
 * right there (B4, Sean 28 Sep item 4). One card, one button; the bare
 * Resume is hidden while it shows, so Resume can never re-trip the same stop.
 */
export function NeedsYouCard({
  approvalBlocked = null,
  need,
  stageLabel,
  onAction,
  context,
  onCarryOn,
  nothingElse,
  meanwhile,
  offer = null,
  onChoose,
  pausesAfter = false,
  onDecline,
  approver = '',
  reviewWaiting = null,
  compare = null,
}: {
  need: NeedsUser;
  /**
   * What changed since the version approved before, opened beside the approval (L-394, 29 Nov, Sean's
   * Copper Fern: "Go's approval prompt should link to the comparison").
   */
  compare?: { approved: number; byGo: boolean; figures: number; onOpen: () => void } | null;
  /** A review link waiting on this approval: who has it, on which version, since when (L-348). */
  reviewWaiting?: { who: string; version: number; date: string } | null;
  /**
   * Decline the approval asked, on the version this stop asks about (28 Nov, Sean's Northline;
   * L-347): decided, not approved, and Go stops asking for it. Rejects with a message the card shows.
   */
  onDecline?: (by: string, note: string) => Promise<void>;
  /** Whose decision it is ("the committee"), the decline's "who decided" to begin with. */
  approver?: string;
  /**
   * The answer is recorded but the run stays paused, because something else on
   * the list still waits: the buttons say "Approve", not "Approve and resume" (19 Nov).
   */
  pausesAfter?: boolean;
  /**
   * The options the stage puts to the user for this approval (12 Nov: "Where am
   * I supposed to select A?"). Choosing one gives the approval and records which.
   */
  offer?: DecisionOffer | null;
  /** Give the approval with what was decided, and resume. Rejects with a message the card shows. */
  onChoose?: (choice: string) => Promise<void>;
  /**
   * Q2c (9 Oct, production): an approval Go stopped for may not be the only
   * thing left. "Carry on with other work first" resumes the run; Go checks
   * again whether anything can proceed without the approval, and asks again
   * — at no cost — only if nothing can.
   */
  onCarryOn?: () => void;
  /** An approval stop with nothing else Go can do meanwhile: said, instead of a button that comes straight back (4 Nov). */
  nothingElse?: boolean;
  /**
   * What can keep moving (26 Nov, L-291): the stages ready to use as they stand, and
   * those that come after this decision, already named in the interface's words.
   */
  meanwhile?: { ready: string; waiting: string } | null;
  stageLabel: (stageId: string) => string;
  /** Clear the need and resume. Rejects with a message the card shows. A stuck stage says which of its options was chosen. */
  onAction: (option?: StuckOption, note?: string) => Promise<void>;
  context?: NeedContext;
  /**
   * The approval cannot be given from what is on screen (L-410, L-437): an earlier version, another
   * stage, or a stage waiting for its recheck. The card takes the reviewer there instead, and records nothing.
   */
  approvalBlocked?: { label: string; open: () => void } | null;
}) {
  const t = useT();
  const locale = useLocale();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const described = describeNeed(need, stageLabel, context, locale);
  const { message, footer, detail } = described;
  // A card that will not resume does not promise to (19 Nov).
  const resumes = t('need.approveResume');
  const pausing = pausesAfter && need.kind === 'tick_criterion';
  const action = pausing && described.action === resumes ? t('qq.approve') : described.action;
  const options = pausing ? described.options?.map((o) => (o.label === resumes ? { ...o, label: t('qq.approve') } : o)) : described.options;
  // A failed repair can be told what to fix (8 Nov: "I could not find a way to
  // give a targeted correction for the failed validation").
  const [note, setNote] = useState('');
  const canTell = need.kind === 'repair_stuck' && !need.byHand;
  // An approval with a major finding still open asks why, and the reason is recorded (8 Nov).
  const [why, setWhy] = useState('');
  const needsWhy = need.kind === 'tick_criterion' && (need.openRows ?? []).some(isMajorRow);
  const approves = (option?: StuckOption) => need.kind === 'tick_criterion' && (!option || option === 'resume');
  const waitingForWhy = (option?: StuckOption) => needsWhy && approves(option) && !why.trim();
  // A carried finding can be answered where it is settled (12 Nov): the answer becomes a fact.
  const [rowAnswer, setRowAnswer] = useState('');
  const settles = need.kind === 'objective_check' && Boolean(options?.some((o) => o.id === 'settle_row'));
  const noteFor = (option?: StuckOption) =>
    (option === 'retry' ? note.trim() : option === 'settle_row' ? rowAnswer.trim() : needsWhy && approves(option) ? why.trim() : '') || undefined;
  const run = (option?: StuckOption) => {
    setBusy(true);
    setError(null);
    onAction(option, noteFor(option))
      .catch((e: unknown) => setError(e instanceof Error && e.message ? e.message : t('nyc.failed')))
      .finally(() => setBusy(false));
  };
  // An approval that is a decision, with nothing still undecided elsewhere:
  // its options are the buttons, and the plain approval shows only when the
  // stage offers none.
  const decides = need.kind === 'tick_criterion' && !options && Boolean(onChoose) && !(need.openRows ?? []).length;
  const deciding = decides ? offer : null;
  const readingOptions = Boolean(deciding?.loading);
  const hasOptions = Boolean(deciding && !deciding.loading && deciding.options.length);
  // No options read from the text, and the approval is worded as a decision: a place to say it.
  const [said, setSaid] = useState('');
  const canSay = decides && !readingOptions && !hasOptions && need.kind === 'tick_criterion' && asksForDecision(need.label);
  const [declining, setDeclining] = useState(false);
  const [declineBy, setDeclineBy] = useState(approver);
  const [declineNote, setDeclineNote] = useState('');
  const canDecline = need.kind === 'tick_criterion' && need.authority !== 'policy_ask' && Boolean(onDecline);
  const decline = () => {
    if (!onDecline) return;
    setBusy(true);
    setError(null);
    onDecline(declineBy.trim(), declineNote.trim())
      .then(() => setDeclining(false))
      .catch((e: unknown) => setError(e instanceof Error && e.message ? e.message : t('nyc.failed')))
      .finally(() => setBusy(false));
  };
  const choose = (choice: string) => {
    if (!onChoose) return;
    setBusy(true);
    setError(null);
    onChoose(choice)
      .catch((e: unknown) => setError(e instanceof Error && e.message ? e.message : t('nyc.failed')))
      .finally(() => setBusy(false));
  };
  return (
    <section aria-label={t('nyc.label')} className="rounded-xl bg-[var(--surface-container-highest)] px-5 py-4">
      <p data-need-heading className="text-label uppercase tracking-wide text-[var(--on-surface-variant)]">{t(({ suggestion: 'nyc.suggestion', repair: 'nyc.headRepair', decision: 'nyc.headDecision', waiting: 'nyc.needYou' } as const)[needHeading(need)])}</p>
      <p className="mt-1 text-body text-[var(--on-surface)]">{message}</p>
      {detail && <p data-need-detail className="mt-1 text-label text-[var(--on-surface-variant)]">{detail}</p>}
      {canTell && (
        <label className="mt-3 block">
          <span className="text-label text-[var(--on-surface-variant)]">{t('nyc.tellGoWhat')}</span>
          <textarea
            data-tell-go
            value={note}
            onChange={(e) => setNote(e.target.value)}
            disabled={busy}
            rows={2}
            maxLength={1000}
            placeholder={t('nyc.tellGoHint')}
            className="mt-1 w-full rounded-lg bg-[var(--surface-container-lowest)] px-3 py-2 text-body text-[var(--on-surface)] placeholder:text-[var(--on-surface-variant)] disabled:opacity-50"
          />
        </label>
      )}
      {needsWhy && (
        <label className="mt-3 block">
          <span className="text-label text-[var(--on-surface-variant)]">{t('need.majorReason')}</span>
          <textarea
            data-approve-why
            value={why}
            onChange={(e) => setWhy(e.target.value)}
            disabled={busy}
            rows={2}
            maxLength={1000}
            className="mt-1 w-full rounded-lg bg-[var(--surface-container-lowest)] px-3 py-2 text-body text-[var(--on-surface)] disabled:opacity-50"
          />
        </label>
      )}
      {settles && (
        <label className="mt-3 block">
          <span className="text-label text-[var(--on-surface-variant)]">{t('need.rowAnswer')}</span>
          <textarea
            data-row-answer
            value={rowAnswer}
            onChange={(e) => setRowAnswer(e.target.value)}
            disabled={busy}
            rows={2}
            maxLength={600}
            className="mt-1 w-full rounded-lg bg-[var(--surface-container-lowest)] px-3 py-2 text-body text-[var(--on-surface)] disabled:opacity-50"
          />
        </label>
      )}
      {need.kind === 'tick_criterion' && approvalBlocked ? (
        <div className="mt-3 flex flex-wrap items-center gap-3" data-open-current-card>
          <button
            type="button"
            onClick={approvalBlocked.open}
            className="rounded-lg bg-[var(--pm-primary)] px-4 py-2 text-title text-[var(--on-primary)]"
          >
            {approvalBlocked.label}
          </button>
        </div>
      ) : options ? (
        <div className="mt-3 flex flex-wrap items-center gap-3">
          {options.map((o, i) => (
            <button
              key={o.id}
              onClick={() => run(o.id)}
              disabled={busy || waitingForWhy(o.id)}
              className={
                i === 0
                  ? 'rounded-lg bg-[var(--pm-primary)] px-4 py-2 text-title text-[var(--on-primary)] disabled:opacity-50'
                  : 'rounded-lg bg-[var(--surface-container-low)] px-4 py-2 text-title text-[var(--on-surface)] disabled:opacity-50'
              }
            >
              {busy && i === 0 ? t('nyc.working') : o.id === 'retry' && canTell && note.trim() ? t('nyc.fixAndCheck') : o.label}
            </button>
          ))}
          {footer && <span className="basis-full text-label text-[var(--on-surface-variant)]">{footer}</span>}
        </div>
      ) : action ? (
        <>
        {deciding && (readingOptions || hasOptions) && (
          <DecisionChoices offer={deciding} busy={busy} onChoose={choose} recordLabel={pausing ? t('cl.recordDecision') : t('nyc.decideResume')} />
        )}
        {compare && need.kind === 'tick_criterion' && (
          <button
            type="button"
            data-go-compare
            onClick={compare.onOpen}
            className="mt-2 inline-flex items-center gap-1 text-start text-label text-[var(--pm-primary)] underline-offset-2 hover:underline"
          >
            <span aria-hidden className="material-symbols-outlined text-[16px]">{'difference'}</span>
            <span>
              {t(compare.byGo ? 'cl.whatChangedGo' : 'cl.whatChanged', { approved: compare.approved })}
              {compare.figures ? ` · ${t('cl.figuresCount', { count: compare.figures })}` : ''}
            </span>
          </button>
        )}
        {reviewWaiting && need.kind === 'tick_criterion' && (
          <p data-review-waiting className="mt-2 text-label text-[var(--on-surface-variant)]">
            {t('nyc.reviewWaiting', { who: reviewWaiting.who, version: reviewWaiting.version, date: reviewWaiting.date })}
          </p>
        )}
        {declining && (
          <div data-decline-form className="mt-3 rounded-lg bg-[var(--surface-container)] px-3 py-2">
            <label className="block text-label text-[var(--on-surface-variant)]">
              {t('cl.declineBy')}
              <input value={declineBy} onChange={(e) => setDeclineBy(e.target.value)} maxLength={120} disabled={busy}
                className="mt-1 w-full rounded-lg bg-[var(--surface-container-lowest)] px-3 py-1.5 text-body text-[var(--on-surface)]" />
            </label>
            <label className="mt-2 block text-label text-[var(--on-surface-variant)]">
              {t('cl.declineNote')}
              <textarea value={declineNote} onChange={(e) => setDeclineNote(e.target.value)} rows={2} maxLength={600} disabled={busy}
                className="mt-1 w-full rounded-lg bg-[var(--surface-container-lowest)] px-3 py-2 text-body text-[var(--on-surface)]" />
            </label>
            <div className="mt-2 flex items-center gap-3">
              <button type="button" data-decline-save onClick={decline} disabled={busy}
                className="rounded-lg bg-[var(--pm-primary)] px-3 py-1.5 text-label font-semibold text-[var(--on-primary)] disabled:opacity-50">
                {busy ? t('nyc.working') : t('cl.decline')}
              </button>
              <button type="button" onClick={() => setDeclining(false)} disabled={busy} className="text-label text-[var(--on-surface-variant)]">
                {t('cl.declineCancel')}
              </button>
            </div>
          </div>
        )}
        {canSay && (
          <label className="mt-3 block">
            <span className="text-label text-[var(--on-surface-variant)]">{t('nyc.sayDecision')}</span>
            <textarea
              data-say-decision
              value={said}
              onChange={(e) => setSaid(e.target.value)}
              disabled={busy}
              rows={2}
              maxLength={400}
              className="mt-1 w-full rounded-lg bg-[var(--surface-container-lowest)] px-3 py-2 text-body text-[var(--on-surface)] disabled:opacity-50"
            />
          </label>
        )}
        <div className="mt-3 flex flex-wrap items-center gap-3">
          {!readingOptions && !hasOptions && (
            <button
              onClick={() => (canSay && said.trim() ? choose(said.trim()) : run())}
              disabled={busy || waitingForWhy()}
              className="rounded-lg bg-[var(--pm-primary)] px-4 py-2 text-title text-[var(--on-primary)] disabled:opacity-50"
            >
              {busy ? t('nyc.working') : action}
            </button>
          )}
          {canDecline && !declining && (
            <button
              type="button"
              data-decline
              onClick={() => setDeclining(true)}
              disabled={busy}
              className="rounded-lg bg-[var(--surface-container-low)] px-4 py-2 text-title text-[var(--on-surface)] disabled:opacity-50"
            >
              {t('cl.decline')}
            </button>
          )}
          <span className="text-label text-[var(--on-surface-variant)]">
            {need.kind === 'next_round'
              ? t('nyc.orWriteUp')
              : need.kind === 'add_stage' && need.asked
              // A stage the user asked for: Resume holds here rather than doing without it (L-443).
              ? t('nyc.askedHolds')
              : need.kind === 'skip_stage' || need.kind === 'add_stage'
              ? t('nyc.orResume')
              : needIsDecidedOnStage(need)
                ? t('nyc.decideThere')
                : t('nyc.orYourself')}
          </span>
          {onCarryOn ? (
            <button
              onClick={onCarryOn}
              disabled={busy}
              className="rounded-lg bg-[var(--surface-container-low)] px-4 py-2 text-title text-[var(--on-surface)] disabled:opacity-50"
            >
              {t('nyc.carryOn')}
            </button>
          ) : nothingElse ? (
            <span data-nothing-else className="basis-full text-label text-[var(--on-surface-variant)]">{t('nyc.nothingElse')}</span>
          ) : null}
          {meanwhile && (meanwhile.ready || meanwhile.waiting) && (
            <span data-meanwhile className="basis-full space-y-0.5 text-label text-[var(--on-surface-variant)]">
              {meanwhile.ready && <span className="block">{t('nyc.readyNow', { list: meanwhile.ready })}</span>}
              {meanwhile.waiting && <span className="block">{t('nyc.waitingOn', { list: meanwhile.waiting })}</span>}
            </span>
          )}
        </div>
        </>
      ) : (
        <p className="mt-2 text-label text-[var(--on-surface-variant)]">{t('nyc.thenResume')}</p>
      )}
      {error && (
        <p role="alert" className="mt-2 text-label text-[var(--pm-tertiary)]">
          {error}
        </p>
      )}
    </section>
  );
}
