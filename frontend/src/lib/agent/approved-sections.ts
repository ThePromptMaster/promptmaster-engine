/**
 * The section an approval names in an earlier version, compared in code with
 * the text being judged (28 Nov, Sean, Northline Fixtures; L-329). Pure.
 *
 * "Final review couldn't compare v4's outreach wording against approved Output
 * v2, even though v2 was visible in Timeline. I compared the rendered message
 * text and it matched exactly. Can the verifier open the specific historical
 * version named in an approval and check the approved section before marking
 * the objective met?" The objective check was shown earlier versions only when
 * the deliverable itself said "Output v2", and then only their first 3,000
 * characters; the approval was a fact ("D5 … the OUTREACH message wording as it
 * appears in saved Output v2"), and OUTREACH began at character 1,226 of a long
 * packet. Here the facts are read for the versions they name, and each named
 * section is compared line by line: a model is told the result, never asked to
 * compare two long texts itself.
 */

import type { WorkflowTemplate } from '@/lib/workflow/types';

export interface ApprovedComparison {
  /** The section's name as its heading gives it: "OUTREACH". */
  section: string;
  /** The stage and version the approval names. */
  stage: string;
  version: number;
  /** The version being judged, when known. */
  current: number | null;
  identical: boolean;
  /** Note lines that differ and were set aside: a quoted internal header, "not part of the message". */
  notesAside: string[];
  /** The first lines that differ, "v2: …" and "v4: …". */
  differences: string[];
}

interface Heading {
  at: number;
  level: number;
  /** The heading's own name: "OUTREACH" in "## OUTREACH — Candidate outreach draft". */
  name: string;
  title: string;
}

const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

function headingsOf(text: string): Heading[] {
  return text.split('\n').flatMap((line, at) => {
    const m = /^(#{1,6})\s+(.+?)\s*#*\s*$/.exec(line);
    if (!m) return [];
    const title = m[2].replace(/[*_`]/g, '').trim();
    const name = title.split(/\s+[—–-]\s+|:\s/)[0].trim();
    return [{ at, level: m[1].length, name, title }];
  });
}

/**
 * The lines under the heading whose name is `name`, up to the next heading of
 * the same or a higher level, or null when no heading has that name.
 */
export function sectionUnder(text: string, name: string): string | null {
  const lines = text.split('\n');
  const all = headingsOf(text);
  const want = name.trim().toLowerCase();
  const h = all.find((x) => x.name.toLowerCase() === want || x.title.toLowerCase() === want);
  if (!h) return null;
  const next = all.find((x) => x.at > h.at && x.level <= h.level);
  return lines.slice(h.at, next ? next.at : lines.length).join('\n');
}

/** The sections of `text` that `statement` names, by their heading's own name (three letters or more). */
export function sectionsNamed(text: string, statement: string): string[] {
  const names = headingsOf(text).filter((h) => h.level > 1 && h.name.length >= 3).map((h) => h.name);
  return [...new Set(names.filter((n) => new RegExp(`(?:^|[^\\p{L}\\p{N}])${escape(n)}(?:$|[^\\p{L}\\p{N}])`, 'iu').test(statement)))];
}

/** A sentence that gives an approval. */
const APPROVES = /\b(?:approv(?:al|ed|es|e)|signed|signs? off|sign-off)\b/i;
/** One that says something is not approved. */
const NOT_APPROVED = /\b(?:unapproved|not (?:yet )?approved|without approval|excluded|does not cover|do(?:es)? not extend)\b/i;

/**
 * A line that annotates the section rather than being part of it: a quoted
 * note, one marked "not part of the message", or a line that is only a bold
 * status label ("**Draft: not approved, not sent.**" becoming "**Wording
 * approved (D5, Output v3 text). Not sent.**" — 28 Nov, production rerun of
 * Northline: the wording was the same and only that label had changed).
 */
const isNote = (line: string) =>
  /^>/.test(line) ||
  /\bnot part of (?:the )?(?:message|text|email|letter|wording)\b/i.test(line) ||
  (/^\*\*[^*]+\*\*$/.test(line.trim()) && /\b(?:draft|approv\w*|not (?:yet )?sent|sent|unsent|version \d+|status)\b/i.test(line));

const lineSet = (section: string) =>
  section
    .split('\n')
    .map((l) => l.replace(/\s+/g, ' ').trim())
    .filter((l) => l && !/^[-*_]{3,}$/.test(l));

const clip = (l: string) => (l.length > 160 ? `${l.slice(0, 159)}…` : l);

/**
 * Every section an approval names in an earlier version of a stage, compared
 * with the same section of `content` (the text being judged). Only sentences
 * that give an approval and name a stage's version ("Output v2") are read, and
 * only the sections of that version whose heading the sentence names.
 */
export function approvedComparisons(
  template: Pick<WorkflowTemplate, 'stages'>,
  bundles: Readonly<Record<string, { versions: readonly { id: string; version_number: number; content?: string | null }[] } | undefined>>,
  content: string,
  current: { id?: string | null; version_number?: number | null } | null | undefined,
  statements: readonly string[]
): ApprovedComparison[] {
  const out: ApprovedComparison[] = [];
  // Read a sentence at a time: "BRIEF and SCREEN in Output v2 remain unapproved"
  // beside D5's approval of OUTREACH in Output v2 names no approved section.
  const sentences = statements.flatMap((st) => st.split(/(?<=[.!?])\s+(?=[A-Z(])/)).filter((x) => APPROVES.test(x) && !NOT_APPROVED.test(x));
  for (const statement of sentences) {
    for (const s of template.stages) {
      const labels = [...new Set([s.short_label, s.label].filter((l): l is string => !!l))];
      if (!labels.length) continue;
      const re = new RegExp(`\\b(?:${labels.map(escape).join('|')})\\s+v(\\d{1,3})\\b`, 'gi');
      for (const m of statement.matchAll(re)) {
        const n = Number(m[1]);
        const v = bundles[s.id]?.versions.find((x) => x.version_number === n);
        if (!v?.content || (current?.id && v.id === current.id)) continue;
        for (const name of sectionsNamed(v.content, statement)) {
          const label = s.short_label || s.label;
          if (out.some((c) => c.section === name && c.stage === label && c.version === n)) continue;
          const was = sectionUnder(v.content, name);
          const now = sectionUnder(content, name);
          if (!was) continue;
          const a = lineSet(was);
          const b = now ? lineSet(now) : [];
          const body = (ls: string[]) => ls.filter((l) => !isNote(l));
          const same = (x: string[], y: string[]) => x.length === y.length && x.every((l, i) => l === y[i]);
          const identical = !!now && same(body(a), body(b));
          const cur = current?.version_number ?? null;
          const tagNow = cur ? `v${cur}` : 'now';
          const notesAside = identical ? [...a.filter((l) => isNote(l) && !b.includes(l)), ...b.filter((l) => isNote(l) && !a.includes(l))].map(clip) : [];
          const differences = identical
            ? []
            : !now
              ? [`${tagNow}: no section named ${name}`]
              : [
                ...body(a).filter((l) => !body(b).includes(l)).slice(0, 3).map((l) => `v${n}: ${clip(l)}`),
                ...body(b).filter((l) => !body(a).includes(l)).slice(0, 3).map((l) => `${tagNow}: ${clip(l)}`),
              ];
          out.push({ section: name, stage: label, version: n, current: cur, identical, notesAside, differences });
        }
      }
    }
  }
  return out;
}

/** One line for the objective check and the record. */
export function comparisonLine(c: ApprovedComparison, judged: string): string {
  const now = c.current ? `${judged} v${c.current}` : judged;
  const head = `${c.section} in ${now} compared in code with ${c.stage} v${c.version}, the version an approval names`;
  if (c.identical) {
    return `${head} — identical word for word${c.notesAside.length ? `, apart from its internal note line${c.notesAside.length === 1 ? '' : 's'}` : ''}`;
  }
  return `${head} — differs: ${c.differences.join(' | ')}`;
}

export interface SectionChange {
  /** The section's heading name: "Rider notice" in "## 3. Rider notice". */
  name: string;
  state: 'same' | 'changed' | 'added' | 'removed';
}

/** A heading's name without its numbering: "3. Rider notice" → "Rider notice". */
const plainName = (name: string) => name.replace(/^(?:\d+[.)]\s*|[A-Z][.)]\s+|part\s+\d+[.:)]?\s*|section\s+\d+[.:)]?\s*)/i, '').trim();

/**
 * The parts of a text: its sections at the level that divides it (the smallest heading level with two
 * or more headings, below a lone title), each by its plain name. Empty when it has fewer than two.
 */
function partsOf(text: string): { name: string; body: string[] }[] {
  const all = headingsOf(text);
  const levels = [...new Set(all.map((h) => h.level))].sort((a, b) => a - b);
  const level = levels.find((l) => all.filter((h) => h.level === l).length >= 2);
  if (level === undefined) return [];
  const lines = text.split('\n');
  const heads = all.filter((h) => h.level === level);
  return heads.map((h, i) => {
    const next = heads[i + 1];
    // A section runs to the next heading at its level, or to a heading above it.
    const above = all.find((x) => x.at > h.at && x.level < level);
    const end = Math.min(next ? next.at : lines.length, above ? above.at : lines.length);
    return { name: plainName(h.title.split(/\s+[—–-]\s+/)[0]) || h.title, body: lineSet(lines.slice(h.at + 1, end).join('\n')).filter((l) => !isNote(l)) };
  });
}

/**
 * Each part of `after` against the same part of `before`, by its heading's name, in code (28 Nov,
 * Sean, Quartz; L-342): "I changed only 'launches' to 'service begins.' … Go … asked me to reapprove
 * the entire pack. … when only the notice changes, ask me to approve the new notice and keep the
 * unrelated approvals in force." A note line or a bold status label is not a change. Empty when
 * either text has no parts to compare.
 */
export function sectionChanges(before: string, after: string): SectionChange[] {
  const was = partsOf(before);
  const now = partsOf(after);
  if (!was.length || !now.length) return [];
  const key = (n: string) => n.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
  const out: SectionChange[] = now.map((p) => {
    const old = was.find((w) => key(w.name) === key(p.name));
    if (!old) return { name: p.name, state: 'added' };
    const same = old.body.length === p.body.length && old.body.every((l, i) => l === p.body[i]);
    return { name: p.name, state: same ? 'same' : 'changed' };
  });
  for (const w of was) if (!now.some((p) => key(p.name) === key(w.name))) out.push({ name: w.name, state: 'removed' });
  return out;
}

/** What changed, by section, since the version an approval was given on (L-342). */
export interface ApprovalSections {
  /** The version the approval was given on. */
  since: number;
  /** Sections changed, added or taken out since: what is to approve. */
  changed: string[];
  /** Sections word for word as approved: still approved. */
  unchanged: string[];
}

/** The sections changed since the earliest version among `approvedOn`, or undefined when the text has none. */
export function sectionsSinceApproval(
  versions: readonly { id: string; content?: string | null; version_number?: number }[],
  approvedOn: readonly string[]
): ApprovalSections | undefined {
  const head = versions.at(-1);
  const on = versions.filter((v) => approvedOn.includes(v.id)).sort((a, b) => (a.version_number ?? 0) - (b.version_number ?? 0))[0];
  if (!head?.content || !on?.content || typeof on.version_number !== 'number') return undefined;
  const parts = sectionChanges(on.content, head.content);
  const changed = parts.filter((p) => p.state !== 'same').map((p) => p.name);
  const unchanged = parts.filter((p) => p.state === 'same').map((p) => p.name);
  // Only worth saying when some of it still stands and some changed.
  if (!changed.length || !unchanged.length) return undefined;
  return { since: on.version_number, changed, unchanged };
}
