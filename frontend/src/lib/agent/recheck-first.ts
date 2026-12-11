/**
 * What changed in the stages before a reopened one (17 Nov). Pure.
 *
 * A change to an earlier stage reopens every finished stage after it, whatever
 * each one reads (`laterDoneStages`), and a reopened stage was always rewritten
 * whole. Sean (17 Nov): "a small change [should] get a quick check of the two
 * drafts it affects, while a bigger change gets a deeper review". So before
 * rewriting, the recheck looks at what changed in the earlier stages since this
 * one was reopened, and asks one small question (`assess-change`): did this
 * stage rely on it? If not, the stage is kept as it is and closed again.
 *
 * The change is read from the versions, not from the events that reopened the
 * stage: a stage is reopened by a save, by a completion on another version, or
 * by the user going back to edit an earlier stage ("Edit this stage"), and in
 * each case what matters is the earlier stage's text then and now.
 */

import type { StageArtifactBundle } from '@/lib/workflow/digest';
import type { WorkflowEvent, WorkflowTemplate } from '@/lib/workflow/types';

export interface UpstreamChange {
  stageId: string;
  label: string;
  before: { id: string; number: number; content: string };
  after: { id: string; number: number; content: string };
}

/**
 * Each earlier stage whose current text differs from what it held when the
 * target's current version was written (`baselineAt`), with both texts: what
 * this stage was built on, and what is there now. Not the moment it was
 * reopened: the save that reopens it lands a moment before the event that says
 * so, and was missed (17 Nov, production pass). Null when a
 * changed earlier stage cannot be read this way — a manuscript, whose text is
 * its chapters, or one with no version from before — so the target is rewritten
 * as before. An empty list when nothing earlier changed: the target was reopened
 * by something else (a brief or fact change), which is not judged here.
 */
export function upstreamChanges(
  template: Pick<WorkflowTemplate, 'stages'>,
  bundles: Record<string, StageArtifactBundle | undefined>,
  targetId: string,
  baselineAt: string
): UpstreamChange[] | null {
  const at = template.stages.findIndex((s) => s.id === targetId);
  if (at < 0) return null;
  const out: UpstreamChange[] = [];
  for (const stage of template.stages.slice(0, at)) {
    const versions = bundles[stage.id]?.versions ?? [];
    const head = versions.at(-1);
    if (!head) continue;
    const before = [...versions].reverse().find((v) => v.created_at <= baselineAt);
    if (!before) {
      // Written only after the target was: a change we cannot compare.
      if (head.created_at > baselineAt) return null;
      continue;
    }
    if (before.id === head.id || before.content === head.content) continue;
    if (stage.renderer === 'long_form') return null;
    out.push({
      stageId: stage.id,
      label: stage.label,
      before: { id: before.id, number: before.version_number, content: before.content },
      after: { id: head.id, number: head.version_number, content: head.content },
    });
  }
  return out;
}

/**
 * Whether a change to the brief or the facts since this stage's current version named it
 * (L-360). Such a stage is rewritten for that reason, never closed as it is because the
 * earlier stages that also changed are ones it did not rely on.
 *
 * 28 Nov, production hand pass (Northline rebuild): "Legal counsel has verified the entity
 * names" reopened Legal Checklist ("It lists 'Verify entity names' as Open … but legal
 * counsel has now verified …"). Legal was also waiting after three earlier records were
 * repaired, so the recheck asked whether it relied on those, heard no, and closed v1 with the
 * task still Open: Sean's Legal v4 outcome again, by another road. A change Go offered from
 * the side chat and the user has not taken (`offered`) reopens nothing, so it counts for nothing here.
 */
export function reopenedByBriefChange(
  events: readonly Pick<WorkflowEvent, 'type' | 'created_at' | 'payload'>[],
  targetId: string,
  since: string | null | undefined
): boolean {
  return events.some((e) => {
    if (e.type !== 'brief_changed' || (since && e.created_at <= since)) return false;
    const p = (e.payload ?? {}) as { affected?: unknown; offered?: unknown; presentation_only?: unknown };
    if (p.offered === true || p.presentation_only === true || !Array.isArray(p.affected)) return false;
    return p.affected.some((a) => (a as { stage_id?: unknown })?.stage_id === targetId);
  });
}

/** Quoted passages of a finding, at least twelve characters: what it says the checked text reads. */
const QUOTED = /“([^”]{12,})”|"([^"]{12,})"/g;

/**
 * Whether a check's own findings quote words a change to an earlier stage took out (1 Dec second pass,
 * Pine Bell: the Draft was edited to do what accepted finding i1 asked, "Thursday's Lot A clearance
 * applies." went, and the check was closed as it was, i1 still accepted against text that no longer
 * existed). Such a check is checked again, so its findings are verified against the new text, never
 * kept on a judgment that nothing relied on the change. Pure.
 */
export function findingsQuoteChange(findings: readonly string[], changes: readonly UpstreamChange[]): boolean {
  const gone = (quote: string) => changes.some((c) => c.before.content.includes(quote) && !c.after.content.includes(quote));
  return findings.some((f) => [...f.matchAll(QUOTED)].some((m) => gone((m[1] ?? m[2]).trim())));
}


/**
 * The text names a changed earlier stage at a version older than its current one (L-505, the client's Copper Lantern:
 * Final review v2 said "Fact-check v1" and was kept as it was after Fact-check v2, so the review on record described
 * a fact-check that no longer stood). Such a stage is rewritten, never kept: its own words say what it read.
 * `labels` gives each changed stage's names (label and short label); a number is read after "v" or "version".
 */
export function citesEarlierVersion(
  text: string,
  changes: readonly Pick<UpstreamChange, 'stageId' | 'after'>[],
  labels: (stageId: string) => readonly string[]
): { stageId: string; cited: number; current: number } | null {
  for (const c of changes) {
    for (const name of labels(c.stageId)) {
      const words = name.trim().split(/[\s\-–—_]+/).filter(Boolean).map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
      if (!words.length) continue;
      const re = new RegExp(`\\b${words.join('[\\s\\-–—_]*')}\\w*\\s*(?:\\(|,)?\\s*(?:v|version\\s*)(\\d+)\\b`, 'gi');
      for (const m of text.matchAll(re)) {
        const cited = Number(m[1]);
        if (cited > 0 && cited < c.after.number) return { stageId: c.stageId, cited, current: c.after.number };
      }
    }
  }
  return null;
}

/**
 * The names a text may call a stage by: its label, its short label, and the head of a longer label as a stem
 * ("Fact-checking and citation review" is "Fact-check v1" in a review's own words; Copper Lantern, L-505).
 */
export function stageNames(stage: { label: string; short_label?: string | null }): string[] {
  const head = stage.label.trim().split(/\s+/);
  const stem = head.length > 1 && head[0].length >= 5 ? head[0].replace(/(?:ing|s)$/i, '') : '';
  return [...new Set([stage.label, stage.short_label ?? '', stem].map((x) => x.trim()).filter((x) => x.length >= 4))];
}
