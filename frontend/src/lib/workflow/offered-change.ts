/**
 * The change the user recorded with "Show what this affects first", or a fact from the side chat, still offered
 * and not yet decided (L-483). Pure, with no imports of the engine, so the stage context can read it (L-505).
 */
import type { WorkflowEvent } from './types';
import type { ImpactEntry } from './change-impact';
import type { SetAsideDecision } from './approvals';

/** What a recorded fact may affect, offered and not yet decided. */
export interface ProposedChange {
  /** When the change was recorded: what deciding it refers to. */
  at: string;
  stageId: string;
  affected: ImpactEntry[];
  /** The facts as they were, and as they are (L-483). */
  was?: string[];
  now?: string[];
  /** Decisions that rested on the old value, set aside only for the stages the user chooses to update. */
  setAside?: SetAsideDecision[];
}

const strings = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []);

/** The latest change offered and not yet decided. Null once it is taken, kept on record, or overtaken by a stage it names going stale. */
export function proposedChange(events: readonly WorkflowEvent[]): ProposedChange | null {
  for (let i = events.length - 1; i >= 0; i -= 1) {
    const e = events[i];
    if (e.type !== 'brief_changed' || !Array.isArray(e.payload?.proposed) || !(e.payload.proposed as unknown[]).length) continue;
    const at = e.created_at ?? '';
    const decided = events.slice(i + 1).some((later) =>
      (later.type === 'brief_changed' && later.payload?.takes_up === at) ||
      (later.type === 'brief_change_dismissed' && later.payload?.change_at === at));
    if (decided) return null;
    const was = strings(e.payload.changed_facts);
    const now = strings(e.payload.now_facts);
    const setAside = Array.isArray(e.payload.pending_set_aside) ? (e.payload.pending_set_aside as SetAsideDecision[]) : [];
    return {
      at, stageId: e.stage_id, affected: e.payload.proposed as ProposedChange['affected'],
      ...(was.length ? { was } : {}), ...(now.length ? { now } : {}), ...(setAside.length ? { setAside } : {}),
    };
  }
  return null;
}

