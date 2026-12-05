import type { ArtifactVersion } from '@/types/project';
import { deliverableStage } from './engine';
import { sharedPayload, sharedVersions } from './shared-versions';
import type { WorkflowEvent, WorkflowTemplate } from './types';

/**
 * Quick answer → the full process (Sean, 26 Oct: "a clear button to take that
 * same work into the full PromptMaster process … Everything carries over so
 * you're building on what you already made").
 *
 * Pure: what the switch writes is decided here, and `take-full-process.tsx`
 * only performs it.
 */

/** A project on the Quick answer workflow, which can be taken into a full one. */
export function isQuickAnswer(template: Pick<WorkflowTemplate, 'key'>): boolean {
  return template.key === 'quick';
}

/** How much of the answer goes to the workflow designer and the setup. */
const ANSWER_FOR_DESIGN = 4_000;

/**
 * What the designer and the setup are told: the ask, and the answer so far,
 * so the workflow fits the work already made rather than the ask alone.
 */
export function switchBrief(objective: string, answer: string, max = 8_000, facts = ''): string {
  const draft = answer.trim();
  // Only the opening of a long draft fits here, and it has to say so. Shown cut
  // with no word about it, the setup read the draft as unfinished and wrote
  // "it stops partway through Day 4, so continue from there" into the project's
  // constraints; every stage after was told to continue a draft that was whole
  // (12 Nov, production).
  const cut = draft.length > ANSWER_FOR_DESIGN;
  const so_far = draft
    ? `A first draft of the whole piece already exists${cut ? ' (it is finished; only its opening fits here)' : ''}. Build on it:\n` +
      draft.slice(0, ANSWER_FOR_DESIGN) +
      (cut ? '\n[The draft goes on from here to its end. It is complete, not cut off: nothing has to be continued or supplied.]' : '')
    : '';
  // The facts the user has given since, which outrank the ask and the draft (4 Dec, L-430, a client's Granite
  // Quay: delivery moved from Thursday to Friday before the switch, and the constraints and every stage's
  // instruction it wrote still said Thursday).
  const said = facts.trim()
    ? `What the user has said since, which replaces anything above or in the draft that disagrees (write the values below, never the ones they replace):\n${facts.trim().slice(0, 2_000)}`
    : '';
  // The note about the cut outranks the last lines of the opening when room is short.
  const head = [objective.trim(), said].filter(Boolean).join('\n\n');
  return [head, so_far].filter(Boolean).join('\n\n').slice(0, Math.max(max, head.length + so_far.length));
}

/** What the full process is prepared from: a change to any of it prepares it again (L-430). */
export function preparedKey(objective: string, answer: string, facts: string): string {
  return [objective.trim(), answer.trim(), facts.trim()].join('\n\u0000\n');
}

/**
 * The setup's constraints without a sentence that still states a value a fact replaced (L-430). The facts
 * travel with every request and say the new value; a constraint saying the old one would contradict them
 * on every stage.
 */
export function withoutReplaced(constraints: string, replaced: readonly { sentence: string }[]): string {
  let out = constraints;
  for (const r of replaced) {
    const sentence = r.sentence.trim();
    if (sentence && out.includes(sentence)) out = out.replace(sentence, ' ');
  }
  return out.replace(/[ \t]+([.;,])/g, '$1').replace(/^[\s;.,]+/, '').replace(/[ \t]{2,}/g, ' ').trim();
}

/**
 * Where the answer goes in the new workflow: the stage that holds its
 * deliverable, when that is a single draft. A manuscript (`long_form`) is
 * written section by section, so the answer cannot stand as its first
 * version: nothing is carried, and the new workflow starts from its own first
 * stage (the Answer stage is not in it, so its versions are not shown).
 */
export function carryTarget(template: WorkflowTemplate): { id: string; label: string } | null {
  const stage = deliverableStage(template);
  return stage && stage.renderer === 'prose' ? { id: stage.id, label: stage.label } : null;
}

/** A version of the quick answer, as the carried stage's version (L-356). */
export interface CarriedCopy {
  /** The quick answer's version this copies. */
  from: string;
  number: number;
  content: string;
  change_summary: string;
}

/** When a version was saved, as the copy names it: "28 Nov 16:53 UTC". */
function savedAt(iso: string | null | undefined): string {
  const d = iso ? new Date(iso) : null;
  if (!d || Number.isNaN(d.getTime())) return '';
  const month = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][d.getUTCMonth()];
  const two = (n: number) => String(n).padStart(2, '0');
  return `${d.getUTCDate()} ${month} ${two(d.getUTCHours())}:${two(d.getUTCMinutes())} UTC`;
}

/**
 * Every version of the quick answer, oldest first, to save as the carried stage's
 * versions (28 Nov, Sean, Juniper: "before conversion I could open both saved
 * versions, but afterward Final records showed only 'v1 · current'. The older
 * Friday version was still described in the draft."). Only the head was carried;
 * the Answer stage is not in the new workflow, so v1 could no longer be opened.
 * The last copy is the head, so a carried draft still reads as one (`digest.ts`).
 */
export function carriedCopies(
  versions: readonly Pick<ArtifactVersion, 'id' | 'version_number' | 'content' | 'created_at' | 'change_summary'>[]
): CarriedCopy[] {
  return [...versions]
    .sort((a, b) => a.version_number - b.version_number)
    .filter((v) => (v.content ?? '').trim())
    .map((v) => {
      const when = savedAt(v.created_at);
      const why = (v.change_summary ?? '').split('\n')[0].trim().slice(0, 200);
      return {
        from: v.id,
        number: v.version_number,
        content: v.content,
        change_summary: `Your quick answer v${v.version_number}${when ? `, saved ${when}` : ''}, carried into the full process.${why ? ` ${why}` : ''}`,
      };
    });
}

/**
 * The user's records of who received a quick-answer version (`version_shared`, L-289),
 * recorded again on the copy of that version: the projection reads only events after the
 * switch, so a record left on the Answer stage would vanish with it.
 */
export function carriedShares(
  events: readonly WorkflowEvent[],
  fromStageId: string,
  toStageId: string,
  copies: ReadonlyMap<string, { id: string; version_number: number }>
): { stage_id: string; payload: Record<string, unknown> }[] {
  return (sharedVersions([...events])[fromStageId] ?? []).flatMap((r) => {
    const to = copies.get(r.versionId);
    if (!to) return [];
    return [{
      stage_id: toStageId,
      payload: {
        ...sharedPayload({ recordId: r.recordId, versionId: to.id, versionNumber: to.version_number, to: r.to, on: r.on, how: r.how, note: r.note, notSending: r.notSending }),
        carried_from: r.versionId,
      },
    }];
  });
}
