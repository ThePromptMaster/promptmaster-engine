/**
 * A choice the document leaves open for the user, asked before its approval (4 Dec, L-422).
 *
 * A client's Marsh Point and Granite Quay tests (3 Dec). Two equally authoritative sources disagreed on
 * a pickup's dock and time; a schedule came out $410 over a hard cap. The handoff kept both pairs
 * unconfirmed and asked "Which source governs: Source A or Source B?"; the plan laid out "A. Approve
 * exception" and "B. Hold the cap". The briefs said "ask me which source governs" and "ask for the
 * budget decision". Go stopped on the document's sign-off instead, "I approve this handoff as it
 * stands", and the choice was never asked: "The source choice and document approval should be
 * separate."
 *
 * So before Go stops for a plain sign-off, the head is read once for a choice it leaves open that
 * the user's own words keep for them (`POST /api/agent/open-choice`). When there is one, the stop
 * asks it, with the options the text lays out. The answer is the user's decision of record (a fact),
 * the stage is reopened to write it in, and the approval is asked afterwards, of the version that
 * records it. Answering never approves anything. Pure, apart from the per-version cache.
 */
import type { NewFact } from '@/lib/supabase/facts';
import { asksForDecision, eligibleOptions, unstopped, type DecisionOption } from '@/lib/workflow/decision-options';
import { currentFacts } from '@/lib/workflow/facts';
import type { ProjectFact } from '@/types/project';
import { questionOf } from '@/lib/workflow/answers';
import type { NeedsUser } from './needs';

export interface OpenChoice {
  stageId: string;
  /** The version whose text leaves the choice open: the answer is about that text. */
  versionId: string;
  question: string;
  options: DecisionOption[];
  /** The user's own words that keep the choice for them. */
  keptBy: string;
}

/** What the stop carries, so the answer is recorded as this choice and never as an approval. */
export interface OpenChoiceAsked {
  stageId: string;
  versionId: string;
  options: string[];
  keptBy: string;
}

const STATEMENT_MAX = 2_000;

const norm = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}$]+/gu, ' ').trim();

/**
 * Whether the stop Go is about to make may first ask an open choice: the user's own sign-off
 * on a written stage, not worded as a choice (one so worded is asked with its options already,
 * `decision-options`), and not the earlier choice another stage waits on.
 */
export function mayAskOpenChoice(
  need: NeedsUser | null,
  stage: { id: string; renderer: string } | null | undefined,
  head: { id: string; content: string } | null | undefined
): boolean {
  if (!need || need.kind !== 'tick_criterion' || need.authority !== 'reserved' || !stage || !head?.content.trim()) return false;
  if (need.stageId !== stage.id || stage.renderer !== 'prose') return false;
  return !asksForDecision(need.label);
}

/**
 * The answer already on record for this choice: a current fact recorded from an open-choice
 * answer on this stage whose options are these. Asked again only when the user's answer is not
 * on record, so a revision that has not written it in yet never asks twice.
 */
export function answeredOpenChoice(
  facts: readonly ProjectFact[] | undefined,
  stageId: string,
  options: readonly Pick<DecisionOption, 'label'>[]
): ProjectFact | null {
  const now = new Set(options.map((o) => norm(o.label)));
  for (const f of [...currentFacts(facts as ProjectFact[] | undefined)].reverse()) {
    const ref = (f.source_ref ?? {}) as { open_choice?: unknown; stage_id?: unknown; options?: unknown };
    if (!ref.open_choice || ref.stage_id !== stageId) continue;
    const before = Array.isArray(ref.options) ? ref.options.filter((x): x is string => typeof x === 'string') : [];
    if (before.filter((l) => now.has(norm(l))).length >= Math.min(2, now.size)) return f;
  }
  return null;
}

/** The stop that asks it: the question, the options that may be chosen, and why any is not offered. */
export function openChoiceNeed(choice: OpenChoice, stageLabel: string): NeedsUser {
  const eligible = eligibleOptions(choice.options);
  const failing = choice.options.filter((o) => o.fails);
  const notOffered = failing.map((o) => ` ${o.label} is not offered: ${stageLabel} shows it fails "${unstopped(o.fails!.requirement)}" ("${unstopped(o.fails!.quote)}").`).join('');
  const question =
    `${choice.question.trim()}${notOffered} Your answer is recorded as your decision and written into ${stageLabel}. ` +
    'Approving the document is asked separately, of the version that records it.';
  return {
    kind: 'answer_question',
    question,
    ...(eligible.length >= 1 ? { choices: eligible.map((o) => o.label) } : {}),
    openChoice: { stageId: choice.stageId, versionId: choice.versionId, options: choice.options.map((o) => o.label), keptBy: choice.keptBy },
  };
}

/** The fact the answer records: the user's decision, with the choice it settles, never an approval. */
export function openChoiceAsFact(
  question: string,
  answer: string,
  asked: OpenChoiceAsked,
  ref: { run_id: string; step_id?: string }
): NewFact | null {
  const text = answer.replace(/\s+/g, ' ').trim();
  if (!text) return null;
  const q = questionOf(question).replace(/\s*Your answer is recorded as your decision[\s\S]*$/, '').trim();
  return {
    statement: `Decided by the user — asked "${q}", answered: ${text}`.slice(0, STATEMENT_MAX),
    subject: 'Decision',
    kind: 'fact',
    source_kind: 'user_edit',
    source_ref: {
      via: 'go answer', question: q, choice: text.slice(0, 400), open_choice: true,
      options: asked.options.slice(0, 4), kept_by: asked.keptBy.slice(0, 300),
      stage_id: asked.stageId, version_id: asked.versionId, ...ref,
    },
  };
}

/** What Go's revision of the stage is told once the user has chosen. */
export function openChoiceReason(question: string, answer: string): string {
  const q = questionOf(question).replace(/\s*Your answer is recorded as your decision[\s\S]*$/, '').trim();
  return `the user has answered the choice this stage left open ("${q.slice(0, 300)}"): "${answer.replace(/\s+/g, ' ').trim().slice(0, 400)}". Write it in as decided wherever the stage says the choice is open, unconfirmed or pending, and carry it through what depends on it here: the option chosen is now the instruction, and the others are recorded as not chosen. Never write that the document is approved: its approval is the user's, asked separately. Change nothing else.`;
}

// Read once per version for the whole page: a paused run that is reopened asks the same question
// without another call, and a new version is read again.
const read = new Map<string, OpenChoice | null>();
const reading = new Map<string, Promise<OpenChoice | null>>();

/** What was read for a version, if it has been: a typed answer is checked against its options. */
export function cachedOpenChoice(stageId: string, versionId: string): OpenChoice | null {
  return read.get(`${stageId}:${versionId}`) ?? null;
}

export function forgetOpenChoices(): void {
  read.clear();
  reading.clear();
}

/** The open choice on one version, read once. Never throws: a failed read is no choice. */
export async function openChoiceOn(
  stageId: string,
  versionId: string,
  fetch: () => Promise<{ question: string; kept_by: string; options: DecisionOption[] } | null | undefined>
): Promise<OpenChoice | null> {
  const key = `${stageId}:${versionId}`;
  if (read.has(key)) return read.get(key) ?? null;
  let pending = reading.get(key);
  if (!pending) {
    pending = fetch()
      .then((r) => {
        const options = Array.isArray(r?.options) ? r!.options.filter((o) => o?.label && o?.quote).slice(0, 4) : [];
        const got = r?.question?.trim() && options.length >= 2 ? { stageId, versionId, question: r.question.trim(), options, keptBy: r.kept_by ?? '' } : null;
        read.set(key, got);
        return got;
      })
      .catch(() => {
        read.set(key, null);
        return null;
      })
      .finally(() => reading.delete(key));
    reading.set(key, pending);
  }
  return pending;
}

/** The choice the user already made on this stage, in their words, for the approval card (L-433). */
export function choiceMadeOn(facts: readonly ProjectFact[] | undefined, stageId: string): string | null {
  for (const f of [...currentFacts(facts as ProjectFact[] | undefined)].reverse()) {
    const ref = (f.source_ref ?? {}) as { open_choice?: unknown; stage_id?: unknown; choice?: unknown; criterion_id?: unknown };
    if (typeof ref.choice !== 'string' || !ref.choice.trim()) continue;
    // An open choice answered, or the stage's own decision approval given by choosing an option.
    const here = ref.open_choice ? ref.stage_id === stageId : typeof ref.criterion_id === 'string' && ref.criterion_id.startsWith(`${stageId}.`);
    if (here) return ref.choice.trim().slice(0, 300);
  }
  return null;
}
