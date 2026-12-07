/**
 * The one saved text a project delivers (5 Nov, a six-chapter book test). Pure.
 *
 * A designed workflow can write the chapters on a long-form stage and then finish
 * them on a prose stage: "Finished book and review note". `deliverableStage` says
 * the chapters are the deliverable, which is right for Book and Research, where
 * Revision and Editing rewrite them in place. Here it meant two copies. The review's
 * corrections went into the finished stage, while the export, the objective check
 * and "Have Go fix it" all used the chapters. The client's download had Sam approving
 * 2:30; Go, describing the finished stage, said 2pm on three conditions.
 *
 * What holds the work is read from the text, not the stage's name: a later required
 * prose stage is the deliverable only if it holds the work. A stage that only holds
 * a note goes after the chapters. Between the two it may be a partial retype (a long
 * book does not fit one prose stage), so the chapters stay, with a notice. Either
 * way nothing written is lost, and nothing is printed twice.
 */
import { manuscriptArtifactFor } from './context';
import { formatManuscript, type StageArtifactBundle } from './digest';
import { deliverableStage } from './engine';
import type { StageDefinition, WorkflowTemplate } from './types';
import { outreachExcerpt } from '@/lib/outreach/go-work';

/** A later prose stage holding at least this share of the chapters' words holds the work. */
export const HOLDS_THE_WORK = 0.8;
/** Under this share it is a note on the work, not a copy of it. */
export const ONLY_A_NOTE = 0.15;
/** A tightened copy: at least this share of the words, with every chapter under its own heading. */
export const TIGHTENED_COPY = 0.5;

/**
 * Whether every chapter stands on a heading line of `text` (9 Nov, production:
 * Go shortened a finished eight-document package to its word target, it fell
 * under `HOLDS_THE_WORK`, and the longer chapters behind it were judged instead).
 */
function headsEveryChapter(text: string, titles: readonly string[]): boolean {
  if (titles.length < 2) return false;
  const plain = (t: string) => t.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
  const headings = text.split('\n').filter((line) => /^\s*(?:#{1,6}\s|\*\*)/.test(line)).map(plain);
  return titles.every((title) => {
    const want = plain(title.replace(/^\s*\d+[.)]\s*/, ''));
    return Boolean(want) && headings.some((h) => h.includes(want));
  });
}

type Head = StageArtifactBundle['versions'][number];

export interface DeliverableDocument {
  /** The stage the project delivers: what is judged, and what a repair reopens. */
  stage: StageDefinition;
  /** The saved version that is exactly this text; null when no version is. */
  version: Head | null;
  text: string;
  /** A later stage shorter than the chapters but more than a note: the chapters are delivered, and this is said. */
  partial?: { label: string; chapters: string };
}

const wordsIn = (text: string) => text.split(/\s+/).filter(Boolean).length;

function headWithText(bundles: Record<string, StageArtifactBundle>, stageId: string): Head | null {
  const head = bundles[stageId]?.versions.at(-1);
  return head && (head.content ?? '').trim() ? head : null;
}

/** A stage's versions, cut on the page to an earlier one chosen there (L-382): `latest_version` is its current one. */
type MaybeChosen = StageArtifactBundle & { latest_version?: number | null };

/**
 * The saved version of a long-form stage chosen on the page, when it is an earlier one (L-477, the client's
 * Amber Compass: Drafting v1 chosen, and the reader, Copy, Markdown, Word and print all held the edits made
 * later). A long-form stage's text lives in its chapters, which are always current; a chosen version is
 * read from the saved copy, which is the same chapters in the same form (`formatManuscript`).
 */
export function chosenLongFormVersion(
  template: WorkflowTemplate,
  bundles: Record<string, MaybeChosen>
): { stage: StageDefinition; version: Head } | null {
  for (const stage of template.stages) {
    if (stage.renderer !== 'long_form') continue;
    const own = bundles[stage.id];
    const shown = own?.versions.at(-1);
    if (!own || !shown || own.latest_version === undefined || own.latest_version === null) continue;
    if (shown.version_number === own.latest_version || !(shown.content ?? '').trim()) continue;
    return { stage, version: shown };
  }
  return null;
}

export function deliverableDocument(template: WorkflowTemplate, bundles: Record<string, MaybeChosen>): DeliverableDocument | null {
  const base = deliverableStage(template);
  if (!base) return null;
  if (base.renderer === 'outreach') {
    // The emails as they would go out, each with its earlier-contact finding: never the saved JSON.
    const head = bundles[base.id]?.versions.at(-1) ?? null;
    return { stage: base, version: head, text: head?.content ? outreachExcerpt(template, base, bundles) : '' };
  }
  if (base.renderer !== 'long_form') {
    const head = bundles[base.id]?.versions.at(-1) ?? null;
    return { stage: base, version: head, text: head?.content ?? '' };
  }
  // An earlier version chosen on the page is the document, whatever came after it (L-477).
  const chosen = chosenLongFormVersion(template, bundles);
  if (chosen) return { stage: chosen.stage, version: chosen.version, text: chosen.version.content };
  const outline = manuscriptArtifactFor(template, base, bundles)?.long_form?.outline ?? [];
  const chapters = formatManuscript(outline, Number.POSITIVE_INFINITY);
  const saved = bundles[base.id]?.versions.at(-1);
  const manuscript: DeliverableDocument = { stage: base, version: saved && saved.content === chapters ? saved : null, text: chapters };

  const lastLongForm = template.stages.map((s) => s.renderer).lastIndexOf('long_form');
  const later = template.stages
    .slice(lastLongForm + 1)
    .filter((s) => s.required && s.renderer === 'prose' && headWithText(bundles, s.id))
    .reverse();
  if (!later.length) return manuscript;

  const total = wordsIn(chapters);
  const share = (s: StageDefinition) => (total ? wordsIn(headWithText(bundles, s.id)!.content) / total : 1);
  const titles = outline.map((s) => s.title);
  const holder = later.find((s) => share(s) >= HOLDS_THE_WORK || (share(s) >= TIGHTENED_COPY && headsEveryChapter(headWithText(bundles, s.id)!.content, titles)));
  if (holder) {
    const head = headWithText(bundles, holder.id)!;
    return { stage: holder, version: head, text: head.content };
  }
  const last = later[0];
  if (share(last) < ONLY_A_NOTE) {
    return { stage: base, version: null, text: `${chapters}\n\n## ${last.label}\n\n${headWithText(bundles, last.id)!.content.trim()}` };
  }
  return { ...manuscript, partial: { label: last.label, chapters: base.label } };
}

/**
 * Whether this stage's own text holds the work, so the manuscript is the earlier
 * draft it replaced. Told to its writer: labelled "work from this text", the first
 * draft brought its problems back into the corrected one.
 */
export function holdsTheWork(template: WorkflowTemplate, bundles: Record<string, StageArtifactBundle>, stageId: string): boolean {
  const base = deliverableStage(template);
  return base?.renderer === 'long_form' && stageId !== base.id && deliverableDocument(template, bundles)?.stage.id === stageId;
}
