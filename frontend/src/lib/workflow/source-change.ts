/**
 * A change read from another system, recorded as a fact with where it came from (28 Nov, Sean's
 * ERP question; L-349). Pure.
 *
 * "Say a supplier delivery date moves in an ERP. Could PromptMaster take in that change, show where
 * it came from, and flag the launch plan and sign-off that relied on the old date? … For a first
 * test, I'd use one read-only update and run it through the same Latest Update and reapproval flow."
 *
 * The fact says the system, the record and the field in its own words, so every reader that shows a
 * fact (Latest update, the timeline, the Facts panel, every prompt) shows where it came from; a
 * record id like PO-4471 is read as an id (`sourceIds`), so what cites it reopens; and the fact that
 * held the old value is superseded, so nothing reads both. A connector later writes the same fact.
 */

import type { ProjectFact } from '@/types/project';
import type { NewFact } from '@/lib/supabase/facts';
import { currentFacts } from './facts';

export interface SourceChange {
  /** "ERP", "SAP", "NetSuite". */
  system: string;
  /** The record in that system: "PO-4471". */
  record: string;
  /** "Supplier delivery date". */
  field: string;
  /** The value before, as the system showed it; "" when not known. */
  previous: string;
  /** The value now. */
  value: string;
  /** When it was read, YYYY-MM-DD. */
  observedOn: string;
}

const clean = (s: string, n: number) => s.replace(/\s+/g, ' ').trim().slice(0, n);

export function sourceChangeStatement(c: SourceChange): string {
  const from = clean(c.previous, 200);
  const when = clean(c.observedOn, 10);
  return `${clean(c.system, 60)} ${clean(c.record, 80)}: ${clean(c.field, 120)} ${from ? `changed from ${from} to` : 'is now'} ${clean(c.value, 200)}${when ? ` (read from ${clean(c.system, 60)} on ${when})` : ''}.`;
}

/** What the fact remembers of where it came from; the fields a connector sends (docs/source-changes.md). */
export function sourceRef(c: SourceChange): Record<string, unknown> {
  return {
    via: 'source_system',
    system: clean(c.system, 60),
    record: clean(c.record, 80),
    field: clean(c.field, 120),
    previous: clean(c.previous, 200),
    value: clean(c.value, 200),
    observed_on: clean(c.observedOn, 10),
    // A connector that reads the same change twice records it once.
    key: `${clean(c.system, 60)}|${clean(c.record, 80)}|${clean(c.field, 120)}|${clean(c.value, 200)}`.toLowerCase(),
  };
}

const words = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

/**
 * The current fact this change replaces: the newest one that names the same record and field, or
 * the record and the old value. Null when none does: the change is recorded as a new fact.
 */
export function factReplaced(facts: readonly ProjectFact[] | null | undefined, c: SourceChange): ProjectFact | null {
  const record = words(c.record);
  const field = words(c.field);
  const previous = words(c.previous);
  const found = [...currentFacts(facts as ProjectFact[] | undefined)].reverse().find((f) => {
    const text = words(f.statement);
    if (!record || !text.includes(record)) return false;
    const ref = (f.source_ref ?? {}) as { via?: unknown; field?: unknown };
    if (ref.via === 'source_system' && typeof ref.field === 'string' && words(ref.field) === field) return true;
    return Boolean((field && text.includes(field)) || (previous && text.includes(previous)));
  });
  return found ?? null;
}

/** The same change already recorded (a repeat read): nothing new to record. */
export function alreadyRecorded(facts: readonly ProjectFact[] | null | undefined, c: SourceChange): boolean {
  const key = sourceRef(c).key;
  return currentFacts(facts as ProjectFact[] | undefined).some((f) => (f.source_ref as { key?: unknown } | null)?.key === key);
}

export function sourceChangeFact(c: SourceChange): NewFact {
  // No subject: the statement names the field already, and a subject is printed before it
  // ("Supplier delivery date: ERP PO-4471: Supplier delivery date changed …", Cobalt hand pass).
  return { statement: sourceChangeStatement(c), subject: null, kind: 'fact', source_kind: 'user_edit', source_ref: sourceRef(c) };
}
