'use client';

import { changeWindow } from '@/lib/data/context-for-request';
import { useEffect, useRef, useState, type MutableRefObject } from 'react';

import { api } from '@/lib/api/client';
import { recordsWorkElsewhere } from '@/lib/agent/linked-project';
import { replacedByApproval } from '@/lib/workflow/approval-covers';
import { BRIEF_FIELDS, answeredOnStages, finishedConclusions, leftToGo, oneManuscriptRepair, onlyFromTheChat, presentationOnly, previewFirst, withGoFacts, type WatchedField } from '@/lib/workflow/brief-change';
import type { ImpactEntry } from '@/lib/workflow/change-impact';
import { decisionsSetAside, setAsideLater, setAsideReason, type SetAsideDecision } from '@/lib/workflow/approvals';
import { factLine, factsText } from '@/lib/workflow/facts';
import { recordStages } from '@/lib/workflow/record-set';
import { replacementOf, rewordedOnly, stagesExtendingSeries, stagesNamedIn, stagesStatingReplaced, stagesUsingFacts, statementsOf } from '@/lib/workflow/fact-dependencies';
import type { StageArtifactBundle } from '@/lib/workflow/digest';
import type { NewWorkflowEvent } from '@/lib/supabase/workflow';
import { onlyWithdrawsUnaddedStages, stageRequestTexts, withAskedWords } from '@/lib/workflow/added-stages';
import type { WorkflowEvent, WorkflowState, WorkflowTemplate } from '@/lib/workflow/types';
import type { Project, ProjectFact } from '@/types/project';

/** How long a field must stay unchanged before its change is judged: typing is not a change. */
const SETTLE_MS = 2_500;
/** How long a revision's mark holds: its setup change is saved within seconds of it. */
const CARRIED_MS = 120_000;
/** How much of each version a brief_changed event keeps, for reading the brief back. */
const BRIEF_TEXT_KEPT = 20_000;

const WATCHED: readonly WatchedField[] = [...BRIEF_FIELDS, 'facts'];

/**
 * The facts as the watcher compares them. A record of work Go saved as its own project changes nothing here
 * (L-369), and an approving answer retired by the approval it gave reads as still there (L-480): neither is a
 * change to judge. `retiring` is a fact being retired now, read as gone before the reload brings it.
 */
function watchedFacts(facts: readonly ProjectFact[] | undefined, retiring?: string): string {
  return factsText((facts ?? []).filter((f) => !recordsWorkElsewhere(f)).map((f) =>
    f.id === retiring ? { ...f, retired_at: f.retired_at ?? new Date().toISOString() }
      : replacedByApproval(f) ? { ...f, retired_at: null } : f));
}

function watched(project: Project): Record<WatchedField, string> {
  return {
    ...(Object.fromEntries(BRIEF_FIELDS.map((f) => [f, project[f] ?? ''])) as Record<(typeof BRIEF_FIELDS)[number], string>),
    facts: watchedFacts(project.facts),
  };
}

/**
 * A saved change to the brief reopens only the finished work that relied on it
 * (Sean, 5 Oct). Watches the brief fields; once one has settled on a new value,
 * a wording-only edit is recorded and reopens nothing, and anything else is
 * judged against what each finished stage concluded, then recorded. The page
 * re-reads the log, and the projection marks the named stages for a recheck.
 */
export function useBriefChange({
  project,
  template,
  state,
  bundles,
  stageId,
  appendEvent,
  enabled,
  revisedWith,
  onDecisionSetAside,
  events,
  setAsideNow,
}: {
  project: Project;
  template: WorkflowTemplate;
  state: WorkflowState;
  bundles: Record<string, StageArtifactBundle>;
  stageId: string;
  /** The project's log: which stages the user asked for, and in what words (L-457). */
  events?: readonly WorkflowEvent[] | null;
  appendEvent: (event: NewWorkflowEvent) => Promise<unknown>;
  enabled: boolean;
  /**
   * The stage a side-chat revision was just applied to, set as the setup
   * change that came with it is saved: that stage already carries the change
   * and is not reopened for it (18 Nov, East Dock).
   */
  revisedWith?: MutableRefObject<{ stageId: string; at: number } | null>;
  /**
   * Untick a decision a fact change set aside (L-272), before the event that
   * reopens its stage, so Go's recheck finds the approval not given and asks.
   */
  onDecisionSetAside?: (decision: SetAsideDecision) => Promise<unknown>;
  /**
   * Filled with what sets a decision aside when the user takes up a change they previewed (L-483): its fact is
   * retired, and that retirement is not read as another change.
   */
  setAsideNow?: MutableRefObject<((decision: SetAsideDecision) => Promise<void>) | null>;
}) {
  const baseline = useRef<Record<WatchedField, string> | null>(null);
  /** When the brief was last edited away from the baseline. */
  const changedAt = useRef<string | null>(null);
  const latest = useRef({ project, template, state, bundles, stageId, appendEvent, onDecisionSetAside, events });
  latest.current = { project, template, state, bundles, stageId, appendEvent, onDecisionSetAside, events };
  const values = watched(project);
  const key = WATCHED.map((f) => values[f]).join('\u0000');
  if (setAsideNow) {
    setAsideNow.current = async (d: SetAsideDecision) => {
      const { onDecisionSetAside: setAside, project: p } = latest.current;
      if (!setAside) return;
      await setAside(d);
      if (baseline.current) {
        baseline.current = {
          ...baseline.current,
          facts: watchedFacts(p.facts, d.factId),
        };
      }
    };
  }
  // Between a change and its event: the page says it is being worked out
  // rather than showing nothing (Sean, 14 Oct: "I couldn't tell whether it
  // had worked").
  const [judging, setJudging] = useState(false);

  useEffect(() => {
    if (!baseline.current) {
      baseline.current = watched(project);
      return;
    }
    if (!enabled) return;
    setJudging(WATCHED.some((f) => values[f] !== baseline.current![f]));
    // The latest edit: a stage finished before it was finished on older text.
    const now = watched(project);
    if (WATCHED.some((f) => now[f] !== baseline.current![f])) changedAt.current = new Date().toISOString();
    const timer = setTimeout(() => {
      const { project: p, template: t, state: s, bundles: b, stageId: at, appendEvent: append, onDecisionSetAside: setAside, events: log } = latest.current;
      const was = baseline.current!;
      const is = watched(p);
      const changed = WATCHED.filter((f) => is[f] !== was[f]);
      if (!changed.length) {
        setJudging(false);
        return;
      }
      baseline.current = is;
      const mark = revisedWith?.current ?? null;
      if (revisedWith) revisedWith.current = null;
      const carried = mark && Date.now() - mark.at < CARRIED_MS ? mark.stageId : null;
      const since = changedAt.current ?? new Date().toISOString();
      changedAt.current = null;
      // What Go recorded meanwhile and what the user added are two changes, Go's first
      // (28 Nov, Sean, Northline; L-359): the page saw Go's "Chosen by Go" fact only with his
      // own, and his change named Go's decision. Each is judged and recorded on its own.
      const withGo = withGoFacts(was.facts, is.facts, p.facts);
      const goLines = new Set(withGo.split('\n'));
      const steps = changed.flatMap((field) =>
        field === 'facts' && withGo !== was.facts && withGo !== is.facts
          ? [
              { field, before: was.facts, after: withGo, facts: (p.facts ?? []).filter((f) => f.retired_at || goLines.has(factLine(f))) },
              { field, before: withGo, after: is.facts, facts: p.facts },
            ]
          : [{ field, before: was[field], after: is[field], facts: p.facts }]
      );
      void (async () => {
        for (const step of steps) {
          const { field, before, after } = step;
          // The text before and after rides on the event, so a previous brief
          // can be read back (6 Oct: "previous versions remain available").
          const texts = { before: before.slice(0, BRIEF_TEXT_KEPT), after: after.slice(0, BRIEF_TEXT_KEPT) };
          if (presentationOnly(before, after)) {
            await append({ type: 'brief_changed', stage_id: at, payload: { field, kind: 'wording', presentation_only: true, affected: [], ...texts } });
            continue;
          }
          // A stage already waiting for its recheck is judged again too (28 Nov, Sean, Helix Birch;
          // L-339): its warning went on saying "the role is now remote" after D5 restored Milwaukee.
          // A stage the user asked for goes with the words that still ask for it (L-457).
          const requests = stageRequestTexts(p.facts, log, { objective: p.objective, constraints: p.constraints, output_format: p.output_format });
          const stages = withAskedWords(finishedConclusions(t, s, b, since, false, true).filter((st) => st.stage_id !== carried), t, requests);
          // A new decision that continues a series a stage records reopens that stage, read in code
          // (L-338: Brief v5 restated Q1–Q8, and Q9 and Q10 were judged to concern only later stages).
          const added = field === 'facts' ? statementsOf(after).filter((f) => !statementsOf(before).includes(f)) : [];
          const written = added.length
            ? finishedConclusions(t, s, b, since, true, true).filter((st) => st.stage_id !== carried).map((st) => ({ stage_id: st.stage_id, label: st.label, text: b[st.stage_id]?.versions.at(-1)?.content ?? '' }))
            : [];
          const extending = added.length ? stagesExtendingSeries(added, written) : [];
          // A draft still stating a value the new fact names as replaced is reopened, read in code (L-396).
          const stating = added.length ? stagesStatingReplaced(added, written) : [];
          // A requirement that names stages reopens each of them (L-405, Maple Room: "In both Setup plan and
          // Final handoff, label that milestone …" reopened only Setup plan).
          const named = added.length ? stagesNamedIn(added, written) : [];
          const series = [...extending, ...stating, ...named].filter((x, i, all) => all.findIndex((y) => y.stage_id === x.stage_id) === i);
          const withSeries = <A extends { stage_id: string }>(list: readonly A[]) => [...list, ...series.filter((x) => !list.some((a) => a.stage_id === x.stage_id))];
          // A fact changed or taken out (L-52): what used the old value is in
          // the text. Only those stages reopen, each with the sentence; the
          // change is recorded even when nothing is finished yet.
          if (field === 'facts') {
            const kept = new Set(statementsOf(after));
            // A fact only reworded, every value the same, is judged below like an added one (27 Nov).
            const removed = statementsOf(before).filter((f) => !kept.has(f) && !rewordedOnly(f, replacementOf(f, p.facts ?? [])));
            if (removed.length) {
              const affected = withSeries(stagesUsingFacts(
                removed,
                finishedConclusions(t, s, b, since, true, true).filter((st) => st.stage_id !== carried).map((st) => ({ stage_id: st.stage_id, label: st.label, text: b[st.stage_id]?.versions.at(-1)?.content ?? '' }))
              ));
              // Shown first and chosen by the user (L-483): what states the old value, read in code, and what a
              // model judges relies on it, marked inferred. Nothing reopens and no decision is set aside yet.
              if (previewFirst(before, step.facts)) {
                const tag = (a: { stage_id: string; reason: string }, how: ImpactEntry['how']): ImpactEntry => {
                  const head = b[a.stage_id]?.versions.at(-1);
                  return { stage_id: a.stage_id, reason: a.reason, how, ...(head ? { version_id: head.id, version_number: head.version_number } : {}) };
                };
                const proposed = affected.map((a) => tag(a, 'quotes'));
                const aside = setAside ? decisionsSetAside(p, removed) : [];
                for (const d of aside) {
                  const entry = { ...tag({ stage_id: d.stageId, reason: setAsideReason(d) }, 'quotes'), decision: d.choice };
                  const idx = proposed.findIndex((a) => a.stage_id === d.stageId);
                  if (idx >= 0) proposed[idx] = { ...proposed[idx], decision: d.choice };
                  else proposed.push(entry);
                }
                const rest = stages.filter((st) => !proposed.some((a) => a.stage_id === st.stage_id));
                if (rest.length) {
                  try {
                    const judged = await api.assessChange({ field, ...changeWindow(before, after), stages: rest, model: p.model });
                    for (const a of judged.affected) if (!proposed.some((x) => x.stage_id === a.stage_id)) proposed.push(tag(a, 'inferred'));
                  } catch {
                    // What code found is still shown; a model's guess is not needed to choose.
                  }
                }
                await append({
                  type: 'brief_changed', stage_id: at,
                  payload: {
                    field, kind: 'fact', presentation_only: false, affected: [], method: 'fact_match', changed_facts: removed, now_facts: added,
                    offered: true, impact_preview: true, ...(proposed.length ? { proposed } : {}), ...(aside.length ? { pending_set_aside: aside } : {}),
                    ...texts,
                  },
                });
                continue;
              }
              // A decision whose option the change concerns no longer stands (L-272): its
              // approval is taken back first, then its stage reopens with the reason, and
              // Go asks again with the options.
              const aside = setAside ? decisionsSetAside(p, removed) : [];
              const order = t.stages.map((st) => st.id);
              for (const d of aside) {
                try {
                  await setAside!(d);
                  // Its fact was retired with it: the reload that follows is not another
                  // change (22 Nov, production pass: it reopened every stage a second time).
                  baseline.current = {
                    ...baseline.current!,
                    facts: watchedFacts(p.facts, d.factId),
                  };
                } catch {
                  // The approval stays; the stage still reopens below and says why.
                }
                const reason = setAsideReason(d);
                const idx = affected.findIndex((a) => a.stage_id === d.stageId);
                if (idx >= 0) affected[idx] = { stage_id: d.stageId, reason };
                else affected.push({ stage_id: d.stageId, reason });
                // The work after it is told too: a final memo repaired for the price alone
                // went on saying "FINAL. Approved option: Option B" (22 Nov, production pass).
                const from = order.indexOf(d.stageId);
                for (const [i, a] of affected.entries()) {
                  if (a.stage_id === d.stageId || order.indexOf(a.stage_id) < from) continue;
                  affected[i] = { ...a, reason: `${a.reason} ${setAsideLater(d)}` };
                }
              }
              await append({
                type: 'brief_changed', stage_id: at,
                payload: {
                  // One manuscript is repaired once, in its latest stage (8 Dec).
                  field, kind: 'fact', presentation_only: false, affected: oneManuscriptRepair(affected, t, b, s), method: 'fact_match', changed_facts: removed,
                  ...(aside.length ? { decisions_set_aside: aside } : {}),
                  ...texts,
                },
              });
              continue;
            }
          }
          // Taking back the request for a stage the workflow never gained (L-457): nothing was built on it, so only
          // work that names that stage is reopened, read in code, and no model is asked.
          const withdrawn = field !== 'facts' ? onlyWithdrawsUnaddedStages(before, after, t) : null;
          if (withdrawn) {
            const naming = finishedConclusions(t, s, b, since, true, true)
              .filter((st) => st.stage_id !== carried)
              .flatMap((st) => {
                const text = (b[st.stage_id]?.versions.at(-1)?.content ?? '').toLowerCase();
                const named = withdrawn.find((title) => text.includes(title.toLowerCase()));
                return named ? [{ stage_id: st.stage_id, reason: `It names ${named}, which your change no longer asks for.` }] : [];
              });
            await append({
              type: 'brief_changed', stage_id: at,
              payload: { field, kind: 'fact', presentation_only: false, affected: naming, method: 'stage_request_withdrawn', withdrawn_stages: withdrawn, ...texts },
            });
            continue;
          }
          if (!stages.length) {
            // A fact is recorded even when nothing is finished yet (27 Nov, Alder rerun on production:
            // one added while Go drafted the first stage left no event, so the version Go saved from
            // the facts before it could not be told apart, L-322). Nothing reopens: there is nothing
            // finished, and a draft saved from before it is caught by what Go saves next.
            if (field === 'facts') {
              const onlyOffered = onlyFromTheChat(before, step.facts) || previewFirst(before, step.facts);
              await append({ type: 'brief_changed', stage_id: at, payload: { field, kind: 'fact', presentation_only: false, affected: onlyOffered ? [] : series, ...(onlyOffered && series.length ? { proposed: series } : {}), ...(onlyOffered ? { offered: true } : {}), ...texts } });
            } else {
              // So is an edit of the brief itself, with what it said before (L-430, a client's Granite Quay:
              // the delivery date changed in the objective of a quick answer, and its history kept nothing).
              await append({ type: 'brief_changed', stage_id: at, payload: { field, kind: 'intent', presentation_only: false, affected: [], ...texts } });
            }
            continue;
          }
          try {
            const impact = await api.assessChange({ field, ...changeWindow(before, after), stages, model: p.model });
            // An answer given to Go is judged against every finished stage, and
            // the stage it was given on is then left to Go, which acts on it
            // there (4 Nov).
            const writers = new Set(t.stages.filter((st) => st.renderer === 'prose' || st.renderer === 'long_form').map((st) => st.id));
            const records = new Set((recordStages(t, p) ?? []).map((st) => st.id));
            const judged = leftToGo(impact.affected, field === 'facts' ? answeredOnStages(before, step.facts, t.stages.map((st) => st.id), writers, records) : null);
            // One manuscript is repaired once, in its latest stage (8 Dec).
            const affected = oneManuscriptRepair(withSeries(judged.affected), t, b, s);
            const left = judged.left;
            // Recorded from a side-chat reply: offered, and nothing reopens until the user says so (5 Nov).
            const onlyOffered = field === 'facts' && (onlyFromTheChat(before, step.facts) || previewFirst(before, step.facts));
            // Offered: each entry says how it was found and which version it was judged on (L-483).
            const proposed: ImpactEntry[] = affected.map((a) => {
              const head = b[a.stage_id]?.versions.at(-1);
              return { stage_id: a.stage_id, reason: a.reason, how: series.some((x) => x.stage_id === a.stage_id) ? 'quotes' : 'inferred', ...(head ? { version_id: head.id, version_number: head.version_number } : {}) };
            });
            await append({
              type: 'brief_changed', stage_id: at,
              payload: {
                field, kind: impact.kind, presentation_only: false, affected: onlyOffered ? [] : affected, ...(onlyOffered && affected.length ? { proposed, now_facts: added } : {}), ...(onlyOffered ? { offered: true } : {}),
                ...(left.length ? { left_to_go: left } : {}),
                calculations_hold: impact.calculations_hold, had_computed: stages.some((st) => st.computed),
                ...texts,
              },
            });
          } catch {
            // Not being able to judge it is no reason to reopen everything:
            // the change stands, and only what code finds is marked.
            if (series.length && !onlyFromTheChat(before, step.facts)) {
              await append({ type: 'brief_changed', stage_id: at, payload: { field, kind: 'fact', presentation_only: false, affected: oneManuscriptRepair(series, t, b, s), method: 'decision_series', ...texts } }).catch(() => undefined);
            }
          }
        }
      })().finally(() => setJudging(false));
    }, SETTLE_MS);
    return () => clearTimeout(timer);
    // The brief's values are the trigger; everything else is read fresh.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, enabled]);
  return judging;
}
