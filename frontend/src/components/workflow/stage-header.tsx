'use client';

import type { ChecksOnStage } from '@/lib/workflow/checks-on-stage';
import type { MessageKey } from '@/lib/i18n/messages/en';
import { useT } from '@/lib/i18n/i18n-provider';
import { useState } from 'react';

import { MODE_DISPLAY } from '@/lib/constants';
import { shownModeName } from '@/lib/i18n/stage';
import type { StageDefinition, StageStatus } from '@/lib/workflow/types';
import type { Thinking } from '@/lib/workflow/stage-mode';
import { OWN_ROLE, ThinkingSelect } from './thinking-select';
import { listMyRoles, type MyRole } from '@/lib/supabase/my-presets';

const STATUS_LABEL: Partial<Record<StageStatus, MessageKey>> = {
  complete: 'stageHead.complete',
  completed_with_artifact: 'stageHead.complete',
  blocked: 'stageHead.stuck',
  skipped: 'stageHead.skipped',
  // 12 Oct (Sean): one name for one state, everywhere — rail, header, notice.
  stale: 'stageHead.stale',
};

interface Props {
  stage: StageDefinition;
  status: StageStatus;
  skippedReason?: string;
  /** 1-based position, for orientation within a 13-stage workflow. */
  position?: { index: number; total: number };
  onPickMode?: (mode: string) => void;
  /** The project's current mode, so the card in use is marked. */
  currentMode?: string;
  /** Moved past with something required still open. */
  leftOpen?: boolean;
  /** The stage the project is on. An open stage that is not, was left open or reopened. */
  isCurrent?: boolean;
  /**
   * PromptMaster has verified what it can and the only required thing open is
   * the user's approval; `hasDraft` says whether there is a draft to call complete.
   */
  approvalPending?: boolean;
  hasDraft?: boolean;
  /**
   * A done stage whose approval was given on an earlier version (L-362, 29 Nov, Sean's Oak Lantern:
   * "the stage header says Complete" with v1 approved and v3 current): the versions it is between.
   */
  awaitingApproval?: { version: number; current: number } | null;
  /**
   * A version saved after the stage was finished that nothing has checked yet (L-408): the stage says
   * so rather than "Complete" (a client's Cedar Span: v2 read "Complete" while its check was pending).
   */
  uncheckedVersion?: number | null;
  /** Which version each check read, when Go's objective check has read one (L-507). */
  checks?: ChecksOnStage | null;
  /** How this stage is worked, and where that came from (26 Nov). */
  thinking?: Thinking;
  /** The select's value for the project: 'auto' when PromptMaster chooses. */
  thinkingChoice?: string;
  /** Change how PromptMaster thinks; only on the current stage. */
  onPickThinking?: (value: string, own?: { name: string; preamble: string; tone: string }) => void;
}

export function StageHeader({ stage, status, skippedReason, position, onPickMode, currentMode, leftOpen, isCurrent = true, approvalPending = false, hasDraft = false, awaitingApproval = null, uncheckedVersion = null, checks = null, thinking, thinkingChoice, onPickThinking }: Props) {
  const t = useT();
  const [showGuidance, setShowGuidance] = useState(true);
  const [changingThinking, setChangingThinking] = useState(false);
  const [ownRoles, setOwnRoles] = useState<MyRole[]>([]);
  const modeName = thinking ? shownModeName(thinking.mode, MODE_DISPLAY[thinking.mode]?.display_name ?? thinking.mode) : '';
  const thinkingLine = !thinking
    ? null
    : thinking.source === 'custom'
      ? thinking.name ? t('think.customNamed', { name: thinking.name }) : t('think.custom')
      : thinking.source === 'yours'
        ? t('think.yours', { mode: modeName })
        : thinking.source === 'step'
          ? thinking.reason ? t('think.stepWhy', { mode: modeName, reason: thinking.reason }) : t('think.step', { mode: modeName })
          : t('think.default', { mode: modeName });
  // The header said nothing for an open stage, so the rail's "open" tag was
  // the only place a left-open stage was named (1 Oct, item 1).
  const done = status === 'complete' || status === 'completed_with_artifact';
  const statusLabel =
    done && (awaitingApproval || approvalPending)
      ? t('stageHead.awaitingApproval')
      : done && uncheckedVersion
      ? t(checks?.objective === uncheckedVersion ? 'stageHead.stageCheckNotRun' : 'stageHead.notChecked', { version: uncheckedVersion })
      : status === 'in_progress' && !isCurrent ? t(leftOpen ? 'stageHead.leftOpen' : 'stageHead.reopened') : STATUS_LABEL[status] ? t(STATUS_LABEL[status]!) : undefined;
  const statusWhy = done && awaitingApproval ? t('stageHead.awaitingApprovalWhy', { version: awaitingApproval.version, current: awaitingApproval.current }) : undefined;

  // The check said "Draft completeness: complete" while the stage stayed open,
  // and only the checklist's caption said why (2 Oct, item 3).
  const approvalLabel =
    approvalPending && status === 'in_progress' ? t(hasDraft ? 'stageHead.draftApproval' : 'stageHead.approval') : null;

  return (
    <header className="mb-8">
      {position && (
        <div className="mb-1.5 text-label uppercase tracking-wider text-[var(--on-surface-variant)]">
          {t('stageHead.position', { index: position.index, total: position.total })}
        </div>
      )}

      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <h2 className="text-headline text-[var(--on-surface)]">{stage.label}</h2>
        {statusLabel && (
          <span
            title={statusWhy}
            data-awaiting-approval={statusWhy ? 'true' : undefined}
            className={`rounded-full bg-[var(--surface-container-high)] px-2.5 py-0.5 text-label uppercase tracking-wide ${statusWhy ? 'text-[var(--pm-tertiary)]' : 'text-[var(--on-surface-variant)]'}`}
          >
            {statusLabel}
          </span>
        )}
        {approvalLabel && (
          <span
            title={t('stageHead.approvalWhy')}
            className="rounded-full bg-[var(--surface-container-high)] px-2.5 py-0.5 text-label uppercase tracking-wide text-[var(--pm-tertiary)]"
          >
            {approvalLabel}
          </span>
        )}
        {!stage.required && status !== 'skipped' && (
          <span className="text-label uppercase tracking-wide text-[var(--on-surface-variant)] opacity-70">
            {t('stageHead.optional')}
          </span>
        )}
      </div>

      {checks && (
        <p data-checks-on-stage className="mt-1 text-label text-[var(--on-surface-variant)]">
          {t('stageHead.checks', { stage: checks.stage ? `v${checks.stage}` : t('stageHead.checkNotRun'), objective: checks.objective })}
        </p>
      )}

      {status === 'skipped' && skippedReason && (
        <p className="mt-2 text-body text-[var(--on-surface-variant)]">{t('stageHead.skippedWhy', { reason: skippedReason })}</p>
      )}

      {showGuidance && stage.entry_guidance && (
        // A left rule rather than another grey card: the guidance and the exit
        // criteria were the same tone, so the eye had nothing to rank them by.
        <div className="mt-4 flex items-start gap-3 border-s-2 border-[var(--pm-primary)] ps-4">
          <p className="max-w-[60ch] flex-1 text-body leading-relaxed text-[var(--on-surface-variant)]">
            {stage.entry_guidance}
          </p>
          <button
            onClick={() => setShowGuidance(false)}
            aria-label={t('stageHead.hideGuidance')}
            className="-mt-1 shrink-0 rounded-md p-1 text-[var(--on-surface-variant)] transition-colors hover:bg-[var(--surface-container-high)] hover:text-[var(--on-surface)]"
          >
            <span className="material-symbols-outlined text-[18px]">close</span>
          </button>
        </div>
      )}

      {stage.recommended_modes.length > 0 && (
        <div className="mt-5">
          {/* Label above rather than beside: alongside a two-line chip it sat
              at the chip's vertical centre and read as misaligned. */}
          <div className="mb-2 text-label uppercase tracking-wider text-[var(--on-surface-variant)]">
            {onPickMode ? t('stageHead.pickMode') : t('stageHead.suited')}
          </div>
          <div className="flex flex-wrap gap-2">
            {stage.recommended_modes.map((rec) => {
              const inUse = currentMode === rec.mode;
              return (
              <button
                key={rec.mode}
                // These looked like buttons and did nothing: onPickMode was
                // never passed. Picking one now sets the mode every generation
                // on this project is shaped by.
                onClick={() => onPickMode?.(rec.mode)}
                disabled={!onPickMode}
                aria-pressed={onPickMode ? inUse : undefined}
                className={`min-w-[220px] max-w-[380px] flex-1 rounded-xl px-4 py-3 text-start transition-colors disabled:cursor-default ${
                  inUse
                    ? 'bg-[var(--surface-container-high)] ring-2 ring-[var(--pm-primary)]/50'
                    : 'bg-[var(--surface-container-low)] hover:bg-[var(--surface-container-high)]'
                }`}
              >
                <span className="flex items-center justify-between gap-2 text-title text-[var(--on-surface)]">
                  {shownModeName(rec.mode, MODE_DISPLAY[rec.mode]?.display_name ?? rec.mode)}
                  {inUse && (
                    <span className="text-label font-normal text-[var(--pm-primary)]">{t('stageHead.inUse')}</span>
                  )}
                </span>
                {/* The reason matters more than the label — a recommendation
                    without one is just another thing telling you what to do. */}
                <span className="mt-0.5 block text-label leading-snug text-[var(--on-surface-variant)]">
                  {rec.reason}
                </span>
              </button>
              );
            })}
          </div>
        </div>
      )}

      {/* Every stage says how it is worked, and the current one can change it (26 Nov, Sean:
          "an option to choose what way to think or have PromptMaster whatever it thinks best"). */}
      {thinkingLine && (
        <div data-thinking className="mt-3 flex flex-wrap items-center gap-x-2 gap-y-1.5 text-label text-[var(--on-surface-variant)]">
          <span aria-hidden className="material-symbols-outlined text-[16px]">psychology</span>
          <span>{thinkingLine}</span>
          {onPickThinking && !changingThinking && (
            <button
              type="button"
              data-thinking-change
              onClick={() => {
                setChangingThinking(true);
                // The user's own roles, read when the picker opens (L-482).
                listMyRoles().then(setOwnRoles, () => setOwnRoles([]));
              }}
              className="rounded-md px-1.5 py-0.5 font-semibold text-[var(--pm-primary)] hover:bg-[var(--surface-container-low)]"
            >
              {t('think.change')}
            </button>
          )}
          {onPickThinking && changingThinking && (
            <span className="flex w-full flex-wrap items-center gap-2">
              <ThinkingSelect
                value={thinkingChoice ?? 'auto'}
                withCustom={thinking?.source === 'custom'}
                ownRoles={ownRoles.filter((r) => !r.archived_at)}
                ariaLabel={t('think.label')}
                onChange={(v) => {
                  const own = v.startsWith(OWN_ROLE) ? ownRoles.find((r) => `${OWN_ROLE}${r.id}` === v) : undefined;
                  if (v.startsWith(OWN_ROLE) && !own) return;
                  onPickThinking(v, own ? { name: own.name, preamble: own.preamble, tone: own.tone } : undefined);
                  setChangingThinking(false);
                }}
                className="min-w-0 max-w-full flex-1 rounded-lg bg-[var(--surface-container-low)] px-3 py-2 text-body text-[var(--on-surface)] outline-none focus:ring-2 focus:ring-[var(--pm-primary)]/40"
              />
              <button
                type="button"
                onClick={() => setChangingThinking(false)}
                className="rounded-md px-2 py-1 font-semibold text-[var(--on-surface-variant)] hover:bg-[var(--surface-container-low)]"
              >
                {t('think.done')}
              </button>
            </span>
          )}
        </div>
      )}
    </header>
  );
}
