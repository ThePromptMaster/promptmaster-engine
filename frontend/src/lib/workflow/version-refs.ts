/**
 * The versions a text names, checked against the saved stages (28 Nov, Sean; L-341). Pure.
 *
 * Larkspur retest: "the saved status table inside Scorecard still said Outreach v2 was current.
 * Both places made clear that the replacement wording needed approval, but they pointed the
 * reviewer to different drafts. Can the status table pull the current version and approval status
 * directly from the saved Outreach stage?" Quartz: "Claude updated the rider notice to v6 but left
 * the staff handoff pointing to v5 … show the conflict as soon as someone opens the project."
 *
 * A text names a stage by its label ("Outreach Wording", "Outreach") and a version ("v2",
 * "version 2") on the same line. Where that line presents the version as current, pending or the
 * latest, and the stage's saved head is another number, the two disagree. A text's own version
 * label is its record's, which a stage's instructions may set, and is not read.
 */

import type { AuditFinding } from '@/types';
import type { Project } from '@/types/project';
import { approvalWords } from './digest';
import type { WorkflowTemplate } from './types';

export interface VersionConflict {
  /** The stage whose text names the version. */
  stageId: string;
  /** The line, as written (at most 220 characters). */
  line: string;
  /** The stage it names, and the number it gives. */
  names: { stageId: string; label: string; named: number };
  /** That stage's saved version, and its approval in words. */
  current: number;
  approval?: string;
  /**
   * older: an earlier version called current; missing: no such version; self: its own heading;
   * item: one part of the text calls an item's earlier version current while another names a later one.
   */
  kind: 'older' | 'missing' | 'self' | 'item';
}

type Bundles = Readonly<Record<string, { versions: readonly { id: string; version_number: number; content?: string | null }[] } | undefined>>;

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/** Words that present a version as the one in use. */
const AS_CURRENT = /\b(?:current|latest|pending|awaiting|in force|in use|now|this version|live)\b/i;
/** Words that present it as history. */
const AS_HISTORY = /\b(?:stale|superseded|history|historical|earlier|previous|former|formerly|retired|replaced|no longer|was|were|baseline record|archived)\b/i;
const VERSION_AFTER = /\b(?:v|version\s+)(\d{1,3})\b/i;
/**
 * The line without its quotations (L-480, the client's Juniper Room): "current" inside a quoted approval label
 * ("I approve the exact current Draft notice version shown here") or a quoted answer says nothing of the version.
 */
const unquoted = (line: string) => line.replace(/"[^"\n]*"|“[^”\n]*”/g, ' ');
/**
 * A line recording which version an approval was given on (L-480): that number is the approval's, and is never
 * brought up to the stage's newer one (Juniper's handoff, "Approved version: Draft notice v3", was the version the
 * answer named; renumbering it would claim an approval of v4 nobody gave).
 */
const APPROVAL_RECORD = /\b(?:approved\s+version|version\s+approved|(?:was|were|is)\s+approved|approved\s+(?:on|at|by|through|in|with)|approval\s+(?:on\s+record|given|recorded))\b/i;

/** The names a stage goes by, longest first: "Outreach Wording", "Outreach". */
function namesOf(stage: WorkflowTemplate['stages'][number]): string[] {
  return [...new Set([stage.label, stage.short_label].filter((x): x is string => Boolean(x && x.trim().length >= 4)).map((x) => x.trim()))].sort((a, b) => b.length - a.length);
}

/** The first version the line names after `at`, within the same table cell or the next one. */
function versionAfter(line: string, at: number): number | null {
  const rest = line.slice(at, at + 90);
  const m = VERSION_AFTER.exec(rest);
  if (!m) return null;
  // Not past a second cell boundary: "| Outreach | LRK-OW-001 v2 |" yes, a version three cells on no.
  if ((rest.slice(0, m.index).match(/\|/g) ?? []).length > 1) return null;
  return Number(m[1]);
}

export function versionConflicts(
  template: Pick<WorkflowTemplate, 'stages'>,
  bundles: Bundles,
  project: Partial<Pick<Project, 'manual_checks' | 'manual_check_versions'>>,
  stageId: string,
  /** The text to read; the stage's saved head when absent. */
  text?: string
): VersionConflict[] {
  const content = text ?? bundles[stageId]?.versions.at(-1)?.content ?? '';
  if (!content.trim()) return [];
  const out: VersionConflict[] = [];
  for (const raw of content.split('\n')) {
    const line = raw.trim();
    if (!line) continue;
    for (const stage of template.stages) {
      const head = bundles[stage.id]?.versions.at(-1)?.version_number;
      if (!head) continue;
      // A text's own version label is its record's, which a stage's instructions may set ("Mark this
      // record as version 1"); only what it says of other stages is read (28 Nov, production pass).
      if (stage.id === stageId) continue;
      let found: { at: number; label: string } | null = null;
      for (const name of namesOf(stage)) {
        const m = new RegExp(`(?<![\\p{L}\\p{N}])${escape(name)}(?![\\p{L}\\p{N}])`, 'iu').exec(line);
        if (m) {
          found = { at: m.index + m[0].length, label: name };
          break;
        }
      }
      if (!found) continue;
      const named = versionAfter(line, found.at);
      if (named === null) continue;
      if (named > head) {
        out.push({ stageId, line: line.slice(0, 220), names: { stageId: stage.id, label: found.label, named }, current: head, approval: approvalWords(stage as never, bundles[stage.id]?.versions as never, project), kind: 'missing' });
      } else if (named < head && AS_CURRENT.test(unquoted(line)) && !AS_HISTORY.test(unquoted(line)) && !APPROVAL_RECORD.test(unquoted(line))) {
        out.push({ stageId, line: line.slice(0, 220), names: { stageId: stage.id, label: found.label, named }, current: head, approval: approvalWords(stage as never, bundles[stage.id]?.versions as never, project), kind: 'older' });
      }
    }
  }
  out.push(...itemConflicts(stageId, content));
  return out;
}

/** "rider notice v5", "Rider notice wording v6": up to three words before the version. */
const ITEM_REF = /\b([A-Za-z][\w'-]*(?:\s+[A-Za-z][\w'-]*){0,2})\s+v(\d{1,3})\b/g;
const NOT_ITEM = /^(?:the|a|an|and|or|of|to|in|on|is|as|at|by|for|from|with|this|that|its|their|our|your|version|draft|text|wording|current|now|see|per|under)$/i;

function itemKey(words: string): string {
  const kept = words.toLowerCase().split(/\s+/).filter((w) => !NOT_ITEM.test(w) && !/^(?:wording|text|version|draft|copy)$/.test(w));
  return kept.slice(-2).join(' ');
}

/**
 * One item at two versions in the same text, both presented as in use (Quartz, 28 Nov: "the staff
 * handoff pointing to v5" after the rider notice became v6). The lower is the one out of step.
 */
function itemConflicts(stageId: string, content: string): VersionConflict[] {
  const seen = new Map<string, { n: number; line: string; label: string }[]>();
  for (const raw of content.split('\n')) {
    const line = raw.trim();
    if (!line || !AS_CURRENT.test(unquoted(line)) || AS_HISTORY.test(unquoted(line)) || APPROVAL_RECORD.test(unquoted(line))) continue;
    for (const m of unquoted(line).matchAll(ITEM_REF)) {
      const key = itemKey(m[1]);
      if (!key || key.length < 4) continue;
      const list = seen.get(key) ?? [];
      // Named by its own words, as the key reads them: "rider notice", not "riders rider notice".
      const words = m[1].trim().split(/\s+/);
      const label = words.slice(-Math.max(1, key.split(' ').length)).join(' ');
      list.push({ n: Number(m[2]), line: line.slice(0, 220), label });
      seen.set(key, list);
    }
  }
  const out: VersionConflict[] = [];
  for (const list of seen.values()) {
    const top = Math.max(...list.map((x) => x.n));
    for (const x of list) {
      if (x.n < top && !out.some((o) => o.line === x.line)) out.push({ stageId, line: x.line, names: { stageId, label: x.label, named: x.n }, current: top, kind: 'item' });
    }
  }
  return out;
}

export const VERSION_NAMED = 'Version named';

/** Each disagreement as a check finding, with the number and approval to write. */
export function versionRefFindings(conflicts: readonly VersionConflict[]): AuditFinding[] {
  return conflicts.slice(0, 8).map((c, i) => ({
    id: `version-ref-${i + 1}`,
    category: VERSION_NAMED,
    summary:
      c.kind === 'self'
        ? `The heading "${c.line}" names this text v${c.names.named}; it is saved as v${c.current}.`
        : c.kind === 'item'
          ? `"${c.line}" presents ${c.names.label} v${c.names.named} as in use, while this text also names v${c.current} as in use.`
        : `"${c.line}" names ${c.names.label} v${c.names.named}${c.kind === 'older' ? ' as current' : ''}; ${c.names.label} is saved as v${c.current}${c.approval ? `, ${c.approval}` : ''}.`,
    suggested_change:
      c.kind === 'self'
        ? `Call this text v${c.current}; earlier versions keep their own numbers.`
        : c.kind === 'item'
          ? `Make every part point to the same version of it (v${c.current}, if that is the current one); keep v${c.names.named} only as history.`
        : `Write ${c.names.label} v${c.current}${c.approval ? ` (${c.approval})` : ''} where this line names the version in use; keep v${c.names.named} only as history.`,
  }));
}

/**
 * The text with each version it names for another stage brought up to that stage's saved number,
 * in code (L-341: "pull the current version … directly from the saved Outreach stage"). Only the
 * number right after the stage's name on a line that calls it current; its own heading is left to
 * the writer, who is told the number it is saved as.
 */
export function refreshVersionRefs(text: string, conflicts: readonly VersionConflict[]): { text: string; changed: string[] } {
  const changed: string[] = [];
  const lines = text.split('\n');
  for (const c of conflicts) {
    if (c.kind !== 'older') continue;
    const i = lines.findIndex((l) => l.trim().slice(0, 220) === c.line);
    if (i < 0) continue;
    const m = new RegExp(`(?<![\\p{L}\\p{N}])${escape(c.names.label)}(?![\\p{L}\\p{N}])`, 'iu').exec(lines[i]);
    if (!m) continue;
    const from = m.index + m[0].length;
    const rest = lines[i].slice(from);
    const v = VERSION_AFTER.exec(rest.slice(0, 90));
    if (!v || Number(v[1]) !== c.names.named) continue;
    const at = from + v.index;
    const replaced = v[0].replace(String(c.names.named), String(c.current));
    lines[i] = lines[i].slice(0, at) + replaced + lines[i].slice(at + v[0].length);
    changed.push(`${c.names.label} v${c.names.named} → v${c.current}`);
  }
  return { text: lines.join('\n'), changed };
}

/**
 * A link to one saved version of a stage: opens the project on that stage, at that version (L-381). With
 * `origin` it is a full address, which a copy, a Word file or a Markdown file can be opened from outside the
 * app (L-449, the client's Cedar Span: "the links should be full URLs").
 */
export function versionHref(projectId: string, stageId: string, version: number, origin?: string | null): string {
  const path = `/projects/${projectId}?stage=${encodeURIComponent(stageId)}&v=${version}`;
  return origin && /^https?:\/\//.test(origin) ? `${origin.replace(/\/+$/, '')}${path}` : path;
}

/**
 * The text as read, with each "<Record> vN" another record of the project names turned into a link to that
 * saved version, and "(now vM)" after it when a newer version exists (L-381, 29 Nov, Sean's Cedar Ridge:
 * "Could the handoff link straight to the saved current records and the exact approved version? I'd also
 * like the brief to use the saved version reference so it stays in sync."). Display only: the saved text
 * is never changed. LaTeX and code are left as they are.
 */
export function withVersionLinks(
  text: string,
  input: {
    projectId: string;
    template: Pick<WorkflowTemplate, 'stages'>;
    /** Each stage's current version number. */
    current: Readonly<Record<string, number>>;
    /** The stage whose text this is: its own version label is its own. */
    ownStageId?: string;
    /** The app's address, for full links (L-449). */
    origin?: string | null;
  }
): string {
  if (!text || /\\(?:documentclass|begin\{)|```/.test(text)) return text;
  const targets = input.template.stages
    .filter((s) => s.id !== input.ownStageId && input.current[s.id])
    .flatMap((s) => namesOf(s).map((name) => ({ id: s.id, name })))
    .sort((a, b) => b.name.length - a.name.length);
  if (!targets.length) return text;
  const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const pattern = new RegExp(`(?<![\\[\\w])(${targets.map((t) => esc(t.name)).join('|')})(\\s+|\\s*\\|\\s*)(v|version\\s+)(\\d{1,3})\\b(?!\\])`, 'g');
  return text.replace(pattern, (whole, name: string, gap: string, prefix: string, num: string) => {
    const target = targets.find((t) => t.name.toLowerCase() === name.toLowerCase());
    if (!target) return whole;
    const n = Number(num);
    const now = input.current[target.id];
    if (!now || n > now) return whole;
    // In a table row ("Step dates | v3") only the version cell is the link: a link across the cell's bar breaks the
    // row (12 Dec hand pass, L-520: the print showed "[Step dates v3](…" as one broken cell).
    const href = versionHref(input.projectId, target.id, n, input.origin);
    const link = gap.includes('|') ? `${name}${gap}[${prefix}${num}](${href})` : `[${name}${gap}${prefix}${num}](${href})`;
    return n < now ? `${link} (now [v${now}](${versionHref(input.projectId, target.id, now, input.origin)}))` : link;
  });
}
