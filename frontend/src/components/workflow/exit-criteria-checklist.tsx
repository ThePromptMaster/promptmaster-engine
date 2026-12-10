'use client';

import { DiffText, useWordDiff } from './revised-preview';
import { useLocale, useT } from '@/lib/i18n/i18n-provider';
import { shownCheckText } from '@/lib/i18n/check-text';
import { templateWord } from '@/lib/i18n/templates';
import { useMemo, useState } from 'react';

import type { DecisionOffer } from '@/lib/workflow/decision-options';
import { approvalPending as isApprovalPending } from '@/lib/workflow/engine';
import { figureChanges } from '@/lib/workflow/figure-changes';
import type { CriterionResult, OpenFindingRow } from '@/lib/workflow/types';

import { DecisionChoices } from './agent/decision-options';
import type { ApprovalWording } from '@/lib/workflow/left-to-go-approvals';

interface Props {
  criteria: CriterionResult[];
  /**
   * Authored-manual ids. Kept for callers that predate `CriterionResult.manual`;
   * the result's own flag wins, since it also covers degraded criteria.
   */
  manualIds?: Set<string>;
  /** `overCheck`: given anyway over what the check of its version said, or with the check unable to run (L-461). */
  /**
   * `versionId`: the version this press was drawn for (L-488, a client's Birch Hall: the button read "Approve v8"
   * and its label "Approve version 7"; Oak Hall: Go asked about v9 and the tick saved v10). The write refuses a
   * version that is no longer the stage's current one.
   */
  onToggleManual: (id: string, checked: boolean, reason?: string, opts?: { overCheck?: boolean; versionId?: string; upstreamAnyway?: boolean }) => void;
  /**
   * An approval the check of its version holds (L-428): being checked first, or what the check found.
   * Given anyway, it is given with what the check said as its reason.
   */
  held?: { criterionId: string; version: number; checking?: boolean; says?: string; upstream?: readonly { label: string; version_number: number }[]; overCheck?: boolean } | null;
  onDismissHeld?: () => void;
  /**
   * The options an approval that is a decision offers, by criterion id (12
   * Nov). With options, the approval is given by choosing one, not by the box.
   */
  offers?: Record<string, DecisionOffer>;
  /** Give the approval with what was decided. */
  onDecide?: (id: string, choice: string) => Promise<void>;
  /** What was decided with an approval already given, by criterion id. */
  decided?: Record<string, string>;
  /** Undecided major findings: approving past one asks why (8 Nov). */
  openMajors?: readonly OpenFindingRow[];
  /** The stage's current version number: what an approval is given on. */
  headVersion?: number;
  /** The current version's id, sent with every approval press (L-488). */
  headVersionId?: string;
  /** A sign-off recorded as not applying to this version, which the user says does apply after all (18 Nov). */
  onDoesApply?: (id: string) => void;
  /** An approval left to Go by the brief or an answer, which the user takes back as theirs (19 Nov). */
  onTakeBack?: (id: string) => void;
  /** On the last stage: what still holds up the finish on other stages, counted beside this stage's own (18 Nov). */
  openElsewhere?: number;
  /** Viewing a stage that cannot be worked on from here: boxes shown, not clickable. */
  readOnly?: boolean;
  /**
   * Fold to one summary line unless something needs the user (3 Oct call:
   * on check stages "it's all right there in front of you"). Open by default
   * whenever the stage has a box only the user can tick.
   */
  collapsible?: boolean;
  /**
   * Approvals Go committed under "Routine decisions: handle them for me", with
   * what its check found (5 Oct). The history says committed under the policy,
   * never approved by the user.
   */
  committedByPolicy?: Record<string, string>;
  /**
   * Approvals given on an earlier version than the one now current, by
   * criterion id (`approvedVersions`): "approved v3 · current v4".
   */
  approvedVersions?: Record<string, ApprovedVersion>;
  /**
   * On the workflow's last stage: finish from here once every box that is the
   * user's is ticked, rather than at the foot of the page under More (Sean,
   * 22 Oct: "it's hard to know that that is the last step to get to this page").
   */
  onFinish?: () => void;
  /** Finishing now would leave work open on other stages: the button says so (18 Nov). */
  finishOverride?: boolean;
  /**
   * Decline a reserved approval on the stage's current version, saying who decided (28 Nov,
   * Sean's Northline; L-347). Offered only for one not yet given.
   */
  onDecline?: (id: string, by: string, note: string) => Promise<void>;
  /** Take back a decline recorded on this version. */
  onUndoDecline?: (id: string) => void;
  /** Whose decision each reserved approval is ("the committee"), for the decline's "who decided". */
  approvers?: Record<string, string>;
  /**
   * A re-approval may be given or declined while the stage is only being viewed (a peer's acceptance
   * pass, 28 Nov: on a finished Committee in Re-approve, Decline needed "Edit this stage" first).
   */
  reapprovable?: boolean;
  /**
   * The version on screen when it is an earlier one than the stage holds (L-410): approvals are given on
   * the version the reviewer is reading, so they wait until the current one is opened.
   */
  viewingVersion?: number;
  /** Opens the current version, from the button that replaces an approval while an earlier one is read. */
  onOpenCurrent?: () => void;
  /**
   * Set while the stage waits for its recheck after a change (L-437, a client's Maple library move: the box
   * stayed enabled on v2, which still listed the boxes the change had swapped): why, in plain words.
   * Nothing is approved until the version is updated and checked.
   */
  staleReason?: string | null;
  /** Rechecks the stage now, from the note that replaces its approval. */
  onRecheck?: () => void;
  /**
   * The current version while a check of it runs, the page's or Go's (L-460, a client's Maple fixture: the box
   * for v2 was enabled while Go was "Checking Inventory"): nothing is approved until the check is done.
   */
  checkingVersion?: number | null;
  /**
   * Said in place of the check's line while Go writes this stage's next version (L-504, 10 Dec hand pass: the box
   * read "Checking v16…" while Go revised Final handoff to v17).
   */
  revisingText?: string | null;
  /** The current version when no check has read it (L-460): a tick checks it first, and approves only if it passes. */
  uncheckedVersion?: number | null;
  /**
   * What each approval records, by criterion (L-450, the client's North Pier): a permission to send, which the
   * user carries out, and another party's approval it does not record. Absent: an approval, nothing sent.
   */
  wording?: Record<string, ApprovalWording>;
}

/**
 * The ticked approvals that were given on an earlier version than the
 * stage's current one (19 Oct, Research › Method: Go saved a newer version
 * after the user approved, and nothing said which one the tick was for). Pure.
 */
export function approvedVersions(
  versions: readonly { id: string; version_number: number; content?: string; change_summary?: string | null }[],
  given: Readonly<Record<string, string>> = {}
): Record<string, ApprovedVersion> {
  const head = versions.at(-1);
  if (!head) return {};
  const out: Record<string, ApprovedVersion> = {};
  for (const [criterion, versionId] of Object.entries(given)) {
    if (versionId === head.id) continue;
    const approved = versions.find((v) => v.id === versionId);
    if (!approved) continue;
    // 17 Nov (Sean): "my approval was on v7 while the plan had moved to v9. If I
    // need to reapprove a new version, I'd like to see what changed and what I'm
    // approving." Each later version's own line, and the text then and now.
    const since = versions
      .filter((v) => v.version_number > approved.version_number)
      .map((v) => `v${v.version_number}: ${(v.change_summary ?? '').split('\n')[0].trim().slice(0, 200) || '(no note on this version)'}`);
    out[criterion] = {
      approved: approved.version_number,
      current: head.version_number,
      since,
      ...(approved.content !== undefined && head.content !== undefined ? { before: approved.content, after: head.content } : {}),
    };
  }
  return out;
}

export interface ApprovedVersion {
  approved: number;
  current: number;
  /** One line per version after the approved one: "v8: Applied 6 points from the stage check." */
  since?: string[];
  /** The approved text and the current one, for the changes between them. */
  before?: string;
  after?: string;
}

/** What changed between the version approved and the current one, closed until opened. */
function ApprovalChanges({ v, byGo = false, criterionId }: { v: ApprovedVersion; byGo?: boolean; criterionId: string }) {
  const t = useT();
  const changed = v.before !== undefined && v.after !== undefined && v.before !== v.after;
  const { parts, added, removed } = useWordDiff(changed ? v.before! : '', changed ? v.after! : '');
  // The figures and formulas that changed, each line as approved and as it is now (L-394).
  const figures = useMemo(() => (changed ? figureChanges(v.before!, v.after!, 10) : []), [changed, v.before, v.after]);
  if (!v.since?.length && !changed) return null;
  return (
    <details data-approval-changes={criterionId} className="mt-1 text-label text-[var(--on-surface-variant)]">
      {/* Go's approval is never called the user's (L-378, 29 Nov, Sean's Cedar Span: "The comparison says
          'the version you approved,' though Go made the approval under its routine policy"). */}
      <summary className="cursor-pointer">{t(byGo ? 'cl.whatChangedGo' : 'cl.whatChanged', { approved: v.approved })}{changed ? ` · +${added} −${removed}` : ''}</summary>
      {v.since?.length ? (
        <ul className="mt-1 list-disc space-y-0.5 ps-5">
          {v.since.map((line) => <li key={line}>{line}</li>)}
        </ul>
      ) : null}
      {figures.length > 0 && (
        <div data-approval-figures className="mt-2 space-y-1.5">
          <p className="font-medium text-[var(--on-surface)]">{t('cl.figuresChanged', { approved: v.approved, current: v.current })}</p>
          <ul className="space-y-1.5">
            {figures.map((f) => (
              <li key={`${f.before}→${f.after}`} className="rounded-lg bg-[var(--surface-container-lowest)] px-3 py-1.5">
                <span className="block text-[var(--on-surface-variant)]">{`v${v.approved}: ${f.before}`}</span>
                <span className="block text-[var(--on-surface)]">{`v${v.current}: ${f.after}`}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
      {changed && <DiffText parts={parts} testId="approval-diff" className="mt-2 max-h-[40vh]" />}
    </details>
  );
}

/**
 * What this stage still expects (FR-04).
 *
 * Shown continuously beside the work rather than revealed when the user tries
 * to leave — a checklist you only see at the exit is a gate, not guidance.
 *
 * Two groups (C1, Sean 28 Sep item 9): what PromptMaster checks for you as
 * you work, and what only you can decide. A criterion authored as a check
 * that cannot be computed here lands in the second group and says so, rather
 * than sitting as a circle nobody can fill. Each open row says whether it is
 * required — the stage stays open until the required ones are done — or
 * optional.
 */
export function ExitCriteriaChecklist({
  viewingVersion,
  onOpenCurrent,
  staleReason = null,
  onRecheck,
  checkingVersion = null,
  revisingText = null,
  uncheckedVersion = null,
  wording = {},
  criteria,
  manualIds = new Set(),
  onToggleManual,
  held = null,
  onDismissHeld,
  readOnly = false,
  collapsible = false,
  committedByPolicy = {},
  approvedVersions: olderApprovals = {},
  onFinish,
  finishOverride = false,
  openMajors = [],
  headVersion,
  headVersionId,
  openElsewhere = 0,
  onDoesApply,
  onTakeBack,
  offers = {},
  onDecide,
  decided = {},
  onDecline,
  onUndoDecline,
  approvers = {},
  reapprovable = false,
}: Props) {
  // A box only the user can tick is never folded away, ticked or not.
  const t = useT();
  const locale = useLocale();
  const needsYou = criteria.some((c) => c.manual ?? manualIds.has(c.id));
  const [open, setOpen] = useState<boolean | null>(null);
  const [askingWhy, setAskingWhy] = useState<string | null>(null);
  const [why, setWhy] = useState('');
  const [deciding, setDeciding] = useState<string | null>(null);
  const [decideError, setDecideError] = useState<string | null>(null);
  const [declining, setDeclining] = useState<string | null>(null);
  const [declineBy, setDeclineBy] = useState('');
  const [declineNote, setDeclineNote] = useState('');
  const [declineError, setDeclineError] = useState<string | null>(null);
  if (criteria.length === 0) return null;
  // Until the user toggles it, follow whether it needs them.
  const expanded = !collapsible || (open ?? needsYou);

  const withKind = criteria.map((c) => ({ c, manual: c.manual ?? manualIds.has(c.id) }));
  const checked = withKind.filter((r) => !r.manual);
  const yours = withKind.filter((r) => r.manual);
  const met = criteria.filter((c) => c.satisfied).length;
  const required = criteria.filter((c) => c.blocking).length;
  const optional = criteria.length - required;
  const requiredOpen = criteria.some((c) => c.blocking && !c.satisfied);
  // The work is done as far as PromptMaster can tell, and the only thing
  // open is the user's say-so. Said in words, because "complete" beside an
  // unticked required box read as a contradiction (1 Oct, item 7).
  const approvalPending = isApprovalPending(withKind.map((r) => ({ ...r.c, manual: r.manual })));
  // An earlier version is on screen: nothing is approved from here until the current one is opened (L-410,
  // a client's Oak Hall, Maple Room and Birch Studio: the box said it would approve v4 while v3 was read).
  const viewingOlder = viewingVersion !== undefined && headVersion !== undefined && viewingVersion !== headVersion;
  // A stage waiting for its recheck is not approved as it stands (L-437): its text may say what the change replaced.
  const awaitingRecheck = staleReason !== null && staleReason !== undefined;
  // A check of the current version is running (L-460): its approval waits for what the check says.
  const checkingNow = checkingVersion !== null && checkingVersion !== undefined && !viewingOlder && !awaitingRecheck;
  const blocked = viewingOlder || awaitingRecheck || checkingNow;
  const locked = readOnly || blocked;

  const row = ({ c, manual }: { c: CriterionResult; manual: boolean }) => {
    const Row = manual ? 'label' : 'div';
    // A decision still to make, with the options the stage puts to the user:
    // choosing one gives the approval, so the bare box does not.
    const offer = manual && !c.satisfied && !locked && c.authority !== 'delegable' && onDecide ? offers[c.id] : undefined;
    const choosing = Boolean(offer && !offer.loading && offer.options.length);
    // Declined on an earlier version than the stage holds now: the current one is decided here (L-488).
    const declinedOlder = Boolean(manual && c.declined && headVersion !== undefined && c.declined.versionNumber < headVersion && c.authority !== 'delegable');
    return (
      <li key={c.id} id={manual ? `approval-${c.id}` : undefined} data-approval-target={manual ? c.id : undefined} tabIndex={manual ? -1 : undefined}>
        <Row className={`flex items-start gap-2.5 text-body ${manual && !locked ? 'cursor-pointer' : ''}`}>
          {manual && c.declined ? (
            <span aria-hidden className="material-symbols-outlined mt-px text-[18px] text-[var(--pm-tertiary)]">{'cancel'}</span>
          ) : manual ? (
            <input
              type="checkbox"
              checked={c.satisfied}
              disabled={locked || choosing}
              onChange={(e) => {
                // Met because it does not apply: unticking says it does, and puts it back to you.
                if (!e.target.checked && c.notApplicable !== undefined) onDoesApply?.(c.id);
                else if (e.target.checked && openMajors.length && c.authority !== 'delegable') setAskingWhy(c.id);
                else onToggleManual(c.id, e.target.checked, undefined, { versionId: headVersionId });
              }}
              className="mt-0.5 h-4 w-4 shrink-0 accent-[var(--pm-primary)]"
            />
          ) : (
            <span
              aria-hidden
              className={`material-symbols-outlined mt-px text-[18px] ${
                c.satisfied ? 'text-[var(--pm-secondary)]' : 'text-[var(--on-surface-variant)] opacity-60'
              }`}
            >
              {c.satisfied ? 'check_circle' : 'radio_button_unchecked'}
            </span>
          )}

          <span className={c.satisfied ? 'text-[var(--on-surface-variant)]' : 'text-[var(--on-surface)]'}>
            {shownCheckText(locale, c.label)}
            {/* Say what is actually missing — "3 of 5" beats a red cross. */}
            {!c.satisfied && c.detail && (
              <span className="ms-2 text-label text-[var(--on-surface-variant)]">{shownCheckText(locale, c.detail)}</span>
            )}
            {!c.satisfied && (
              <span
                className={`ms-2 text-label uppercase tracking-wide ${
                  c.blocking ? 'text-[var(--pm-tertiary)]' : 'text-[var(--on-surface-variant)]'
                }`}
              >
                {c.blocking ? t('cl.required') : t('cl.optional')}
              </span>
            )}
            {c.degraded && !c.satisfied && (
              <span className="mt-0.5 block text-label leading-snug text-[var(--on-surface-variant)]">
                {t('cl.cantCheck')}
              </span>
            )}
            {manual && c.authority === 'delegable' && !c.satisfied && (
              <span className="ms-2 text-label uppercase tracking-wide text-[var(--on-surface-variant)]">{t('cl.routine')}</span>
            )}
            {c.leftToGo && (
              <span data-left-to-go className="mt-0.5 block text-label leading-snug text-[var(--on-surface-variant)]">
                {c.leftToGo.source === 'brief' ? t('cl.leftByBrief', { quote: c.leftToGo.quote }) : t('cl.leftByAnswer', { quote: c.leftToGo.quote })}
                {/* Who decides is the project's, not this stage's: offered on a stage not reached yet too. */}
                {onTakeBack && !c.satisfied && (
                  <button
                    type="button"
                    onClick={(e) => {
                      e.preventDefault();
                      onTakeBack(c.id);
                    }}
                    className="ms-2 underline underline-offset-2 hover:text-[var(--on-surface)]"
                  >
                    {t('cl.mineToDecide')}
                  </button>
                )}
              </span>
            )}
            {c.satisfied && olderApprovals[c.id] && (
              <span data-approved-version className="ms-2 text-label text-[var(--pm-tertiary)]">
                {t('cl.approvedVersion', { approved: olderApprovals[c.id].approved, current: olderApprovals[c.id].current })}
              </span>
            )}
            {manual && olderApprovals[c.id] && <ApprovalChanges v={olderApprovals[c.id]} byGo={Boolean(committedByPolicy[c.id])} criterionId={c.id} />}
            {c.satisfied && decided[c.id] && (
              <span data-decided className="mt-0.5 block text-label leading-snug text-[var(--on-surface-variant)]">
                {t('cl.decided', { choice: decided[c.id] })}
              </span>
            )}
            {/* Declined on a version, by whom and why (28 Nov, L-347): decided, not approved. */}
            {c.declined && (
              <span data-declined className="mt-0.5 block text-label leading-snug text-[var(--pm-tertiary)]">
                {t('cl.declined', { version: c.declined.versionNumber })}
                {c.declined.by ? ` ${t('cl.declinedBy', { by: c.declined.by })}` : ''}
                {c.declined.via === 'review' ? ` ${t('cl.declinedReview')}` : ''}
                {c.declined.note ? ` — ${c.declined.note}` : ''}
                {!locked && onUndoDecline && c.declined.via === 'project' && (
                  <button
                    type="button"
                    onClick={(e) => {
                      e.preventDefault();
                      onUndoDecline(c.id);
                    }}
                    className="ms-2 underline underline-offset-2 hover:text-[var(--on-surface)]"
                  >
                    {t('cl.undoDecline')}
                  </button>
                )}
              </span>
            )}
            {/* A version written after the decline is a new text to decide on (L-488, a client's Oak Hall: v4 declined,
                Go wrote v5 and asked for its approval, and the stage still said only "Declined"). The decline stays on
                its version; the current one is approved or declined here. */}
            {declinedOlder && headVersion !== undefined && c.declined && (
              <span data-declined-newer className="mt-0.5 block text-label leading-snug text-[var(--on-surface-variant)]">
                {t('cl.declinedNewer', { version: c.declined.versionNumber, current: headVersion })}
                {!locked && declining !== c.id && (
                  <button
                    type="button"
                    data-approve-after-decline
                    aria-label={t('cl.approveVersionAria', { version: headVersion })}
                    onClick={(e) => {
                      e.preventDefault();
                      onToggleManual(c.id, true, undefined, { versionId: headVersionId });
                    }}
                    className="ms-2 rounded bg-[var(--pm-primary)] px-2 py-0.5 text-label font-semibold text-[var(--on-primary)]"
                  >
                    {t('cl.approveVersion', { version: headVersion })}
                  </button>
                )}
              </span>
            )}
            {/* Also on a re-approval (28 Nov, Northline: approved v3, now v5): the new text can be declined. */}
            {/* On the stage being worked too (L-377, 29 Nov, Sean's Copper Fern: "I had to uncheck the earlier
                approval before ticking it again"): one press approves the version now current. */}
            {manual && olderApprovals[c.id] && (locked ? (reapprovable && !blocked) : !c.satisfied) && !c.declined && c.authority !== 'delegable' && declining !== c.id && (
              <button
                type="button"
                data-reapprove-now
                aria-label={t('cl.approveVersionAria', { version: olderApprovals[c.id].current })}
                onClick={(e) => {
                  e.preventDefault();
                  onToggleManual(c.id, true, undefined, { versionId: headVersionId });
                }}
                className="ms-2 rounded bg-[var(--pm-primary)] px-2 py-0.5 text-label font-semibold text-[var(--on-primary)]"
              >
                {t('cl.approveVersion', { version: olderApprovals[c.id].current })}
              </button>
            )}
            {manual && (!c.satisfied || olderApprovals[c.id] || declinedOlder) && (!c.declined || declinedOlder) && (!locked || ((reapprovable && !blocked) && olderApprovals[c.id])) && onDecline && c.authority !== 'delegable' && declining !== c.id && (
              <button
                type="button"
                data-decline
                onClick={(e) => {
                  e.preventDefault();
                  setDeclining(c.id);
                  setDeclineBy(approvers[c.id] ?? '');
                  setDeclineNote('');
                  setDeclineError(null);
                }}
                className="ms-2 text-label underline underline-offset-2 text-[var(--on-surface-variant)] hover:text-[var(--on-surface)]"
              >
                {t('cl.decline')}
              </button>
            )}
            {c.satisfied && c.notApplicable !== undefined && (
              <span data-not-applicable className="mt-0.5 block text-label leading-snug text-[var(--on-surface-variant)]">
                {t('cl.notApplicable', { quote: c.notApplicable })}
                {!locked && onDoesApply && (
                  <button
                    type="button"
                    onClick={(e) => {
                      e.preventDefault();
                      onDoesApply(c.id);
                    }}
                    className="ms-2 underline underline-offset-2 hover:text-[var(--on-surface)]"
                  >
                    {t('cl.doesApply')}
                  </button>
                )}
              </span>
            )}
            {c.satisfied && committedByPolicy[c.id] !== undefined && (
              <span className="mt-0.5 block text-label leading-snug text-[var(--on-surface-variant)]">
                {t('cl.committed', { what: committedByPolicy[c.id] })}
              </span>
            )}
            {!c.satisfied && c.hint && (
              <span className="mt-0.5 block text-label leading-snug text-[var(--on-surface-variant)]">{templateWord(locale, c.hint)}</span>
            )}
            {manual && !c.satisfied && !locked && c.authority !== 'delegable' && headVersion !== undefined && (
              <span data-approves-version className="mt-0.5 block text-label leading-snug text-[var(--on-surface-variant)]">
                {wording[c.id]?.sends ? t('cl.permitsSendVersion', { n: headVersion }) : t('cl.approvesVersion', { n: headVersion })}
                {wording[c.id]?.party ? ` ${t('ap.outsideParty', { party: wording[c.id].party! })}` : ''}
              </span>
            )}
            {manual && !c.satisfied && checkingNow && !c.declined && held?.criterionId !== c.id && (
              <span data-approval-checking role="status" className="mt-1 block text-label leading-snug text-[var(--on-surface-variant)]">
                {revisingText ?? t('ap.checkingNow', { n: checkingVersion! })}
              </span>
            )}
            {manual && !c.satisfied && !locked && !c.declined && uncheckedVersion !== null && uncheckedVersion !== undefined && uncheckedVersion === headVersion && c.authority !== 'delegable' && held?.criterionId !== c.id && (
              <span data-approval-unchecked className="mt-1 block text-label leading-snug text-[var(--on-surface-variant)]">
                {t('cl.checksFirst', { n: uncheckedVersion })}
              </span>
            )}
            {manual && !c.satisfied && viewingOlder && !readOnly && onOpenCurrent && (
              <button
                type="button"
                data-open-current
                onClick={(e) => { e.preventDefault(); onOpenCurrent(); }}
                className="mt-1 block rounded-lg bg-[var(--surface-container-high)] px-2.5 py-1 text-label text-[var(--pm-primary)] hover:bg-[var(--surface-container-highest)]"
              >
                {t('cl.openToApprove', { shown: viewingVersion!, n: headVersion! })}
              </button>
            )}
            {manual && (!c.satisfied || olderApprovals[c.id]) && awaitingRecheck && !viewingOlder && !c.declined && (
              <span data-awaiting-recheck className="mt-1 block text-label leading-snug text-[var(--on-surface-variant)]">
                {staleReason?.trim()
                  ? t('ap.awaitingRecheckWhy', { n: headVersion ?? 0, reason: staleReason.trim().replace(/\.$/, '') })
                  : t('ap.awaitingRecheck', { n: headVersion ?? 0 })}
                {onRecheck && (
                  <button
                    type="button"
                    data-recheck-now
                    onClick={(e) => { e.preventDefault(); onRecheck(); }}
                    className="ms-2 rounded-lg bg-[var(--surface-container-high)] px-2.5 py-1 text-label text-[var(--pm-primary)] hover:bg-[var(--surface-container-highest)]"
                  >
                    {t('ws.recheckNow')}
                  </button>
                )}
              </span>
            )}
          </span>
        </Row>
        {offer && (offer.loading || choosing) && (
          <div className="ms-6">
            <DecisionChoices
              offer={offer}
              busy={deciding !== null}
              recordLabel={t('cl.recordDecision')}
              onChoose={(choice) => {
                if (!onDecide) return;
                setDeciding(c.id);
                setDecideError(null);
                onDecide(c.id, choice)
                  .catch((e: unknown) => setDecideError(e instanceof Error && e.message ? e.message : t('nyc.failed')))
                  .finally(() => setDeciding(null));
              }}
            />
            {decideError && deciding === null && (
              <p role="alert" className="mt-2 text-label text-[var(--pm-tertiary)]">{decideError}</p>
            )}
          </div>
        )}
        {askingWhy === c.id && !locked && (
          <div data-major-open className="ms-6 mt-2 rounded-lg bg-[var(--surface-container)] px-3 py-2">
            <p className="text-label text-[var(--on-surface)]">
              {t('cl.majorOpen', { list: openMajors.slice(0, 3).map((r) => `${r.id}: "${r.text}"`).join('; ') })}
            </p>
            <textarea
              value={why}
              onChange={(e) => setWhy(e.target.value)}
              rows={2}
              maxLength={1000}
              className="mt-1 w-full rounded-lg bg-[var(--surface-container-lowest)] px-3 py-2 text-body text-[var(--on-surface)]"
            />
            <div className="mt-2 flex items-center gap-3">
              <button
                type="button"
                disabled={!why.trim()}
                onClick={() => {
                  onToggleManual(c.id, true, why.trim(), { versionId: headVersionId });
                  setAskingWhy(null);
                  setWhy('');
                }}
                className="rounded-lg bg-[var(--pm-primary)] px-3 py-1.5 text-label font-semibold text-[var(--on-primary)] disabled:opacity-50"
              >
                {t('cl.approveAnyway')}
              </button>
              <button type="button" onClick={() => setAskingWhy(null)} className="text-label text-[var(--on-surface-variant)]">
                {t('cl.notYet')}
              </button>
            </div>
          </div>
        )}
        {held?.criterionId === c.id && (
          <div data-approval-held className="ms-6 mt-2 rounded-lg bg-[var(--surface-container)] px-3 py-2" role={held.checking ? 'status' : 'alert'}>
            {held.checking ? (
              <p className="text-label text-[var(--on-surface-variant)]">{t('cl.checkingFirst', { n: held.version })}</p>
            ) : (
              <>
                <p className="text-label text-[var(--on-surface)]">
                  {held.upstream?.length
                    ? t('cl.heldUpstream', { n: held.version, records: held.upstream.map((u) => `${u.label} v${u.version_number}`).join(', ') })
                    : t('cl.heldByCheck', { n: held.version, says: held.says ?? '' })}
                </p>
                <div className="mt-2 flex items-center gap-3">
                  {!locked && (
                  <button
                    type="button"
                    data-approve-over-check
                    onClick={(e) => {
                      e.preventDefault();
                      // Dismissed first: the press may hold it again at once, for an earlier record still awaiting
                      // approval (9 Dec hand pass: dismissed after, that second hold was cleared as it was set, and
                      // Approve anyway over a check recorded nothing and said nothing).
                      onDismissHeld?.();
                      if (held.upstream?.length) {
                        // Given anyway while an earlier record waits: recorded with what was open (L-490).
                        const open = held.upstream.map((u) => `${u.label} v${u.version_number}`).join(', ');
                        onToggleManual(c.id, true, `Approved v${held.version} while ${open} still awaited approval`.slice(0, 300), { upstreamAnyway: true, versionId: headVersionId, ...(held.overCheck ? { overCheck: true } : {}) });
                      } else onToggleManual(c.id, true, `Approved v${held.version} over its check, which said ${held.says ?? ''}`.slice(0, 300), { overCheck: true, versionId: headVersionId });
                    }}
                    className="rounded-lg bg-[var(--surface-container-high)] px-3 py-1.5 text-label font-semibold text-[var(--on-surface)]"
                  >
                    {t('cl.approveOverCheck')}
                  </button>
                  )}
                  <button type="button" onClick={(e) => { e.preventDefault(); onDismissHeld?.(); }} className="text-label text-[var(--on-surface-variant)]">
                    {t('cl.fixFirst')}
                  </button>
                </div>
              </>
            )}
          </div>
        )}
        {declining === c.id && onDecline && (
          <div data-decline-form className="ms-6 mt-2 rounded-lg bg-[var(--surface-container)] px-3 py-2">
            <label className="block text-label text-[var(--on-surface-variant)]">
              {t('cl.declineBy')}
              <input
                value={declineBy}
                onChange={(e) => setDeclineBy(e.target.value)}
                maxLength={120}
                className="mt-1 w-full rounded-lg bg-[var(--surface-container-lowest)] px-3 py-1.5 text-body text-[var(--on-surface)]"
              />
            </label>
            <label className="mt-2 block text-label text-[var(--on-surface-variant)]">
              {t('cl.declineNote')}
              <textarea
                value={declineNote}
                onChange={(e) => setDeclineNote(e.target.value)}
                rows={2}
                maxLength={600}
                className="mt-1 w-full rounded-lg bg-[var(--surface-container-lowest)] px-3 py-2 text-body text-[var(--on-surface)]"
              />
            </label>
            <div className="mt-2 flex items-center gap-3">
              <button
                type="button"
                data-decline-save
                aria-label={t('cl.declineSaveAria', { version: headVersion ?? '' })}
                onClick={() => {
                  setDeclineError(null);
                  void onDecline(c.id, declineBy.trim(), declineNote.trim())
                    .then(() => setDeclining(null))
                    .catch((e: unknown) => setDeclineError(e instanceof Error && e.message ? e.message : t('nyc.failed')));
                }}
                className="rounded-lg bg-[var(--pm-primary)] px-3 py-1.5 text-label font-semibold text-[var(--on-primary)]"
              >
                {t('cl.declineSave', { version: headVersion ?? '' })}
              </button>
              <button type="button" onClick={() => setDeclining(null)} className="text-label text-[var(--on-surface-variant)]">
                {t('cl.declineCancel')}
              </button>
            </div>
            {declineError && <p role="alert" className="mt-2 text-label text-[var(--pm-tertiary)]">{declineError}</p>}
          </div>
        )}
      </li>
    );
  };

  const group = (title: string, caption: string, rows: typeof withKind, label: string) => (
    <section aria-label={label}>
      <h4 className="flex flex-wrap items-baseline gap-x-2 text-label uppercase tracking-wide text-[var(--on-surface-variant)]">
        {title}
        <span aria-hidden>·</span>
        <span className="normal-case tracking-normal">{caption}</span>
      </h4>
      <ul className="mt-2 space-y-2">{rows.map(row)}</ul>
    </section>
  );

  return (
    <section className="rounded-xl bg-[var(--surface-container-low)] px-5 py-4">
      <header className="mb-1 flex items-baseline justify-between">
        <h3 className="text-title text-[var(--on-surface)]">
          {collapsible ? (
            <button
              type="button"
              aria-expanded={expanded}
              onClick={() => setOpen(!expanded)}
              className="inline-flex items-center gap-1"
            >
              <span aria-hidden className="material-symbols-outlined text-[20px] text-[var(--on-surface-variant)]">
                {expanded ? 'expand_less' : 'expand_more'}
              </span>
              {t('cl.title')}
            </button>
          ) : (
            t('cl.title')
          )}
        </h3>
        <span className="text-label text-[var(--on-surface-variant)]">
          {t('cl.done', { met, total: criteria.length })}
          {openElsewhere > 0 && t('cl.openElsewhere', { n: openElsewhere })}
          {requiredOpen && !expanded && t('cl.requiredOpen')}
          {readOnly && t('cl.viewingOnly')}
        </span>
      </header>
      <div hidden={!expanded}>
      <p className="mb-3 text-label text-[var(--on-surface-variant)]">
        {t('cl.counts', { required })}{optional > 0 ? t('cl.countsOptional', { optional }) : ''}
        {approvalPending
          ? t('cl.approvalPending')
          : requiredOpen
          ? t('cl.canMoveOn')
          : optional > 0 && met < criteria.length
            ? t('cl.restYours')
            : '.'}
      </p>

      <div className="space-y-4">
        {checked.length > 0 && group(t('cl.verified'), t('cl.verifiedCaption'), checked, t('cl.verifiedLabel'))}
        {yours.length > 0 &&
          group(
            t('cl.youApprove'),
            yours.some((r) => r.c.authority === 'delegable')
              ? t('cl.youApproveRoutine')
              : t('cl.youApproveOnly'),
            yours,
            t('cl.forYou')
          )}
        {onFinish && !readOnly && yours.length > 0 && yours.every((r) => r.c.satisfied) && (
          <button
            type="button"
            onClick={onFinish}
            data-finish-override={finishOverride || undefined}
            className={`inline-flex items-center gap-2 rounded-xl px-5 py-2.5 text-title transition-opacity hover:opacity-90 ${
              finishOverride ? 'bg-[var(--surface-container-highest)] text-[var(--on-surface)]' : 'bg-[var(--pm-primary)] text-[var(--on-primary)]'
            }`}
          >
            <span aria-hidden className="material-symbols-outlined text-[20px]">task_alt</span>
            {finishOverride ? t('na.overrideFinish') : t('cl.finishNow')}
          </button>
        )}
      </div>
      </div>
    </section>
  );
}
