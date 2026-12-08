import type { StageDefinition } from '@/lib/workflow/types';

/**
 * Go's reason for marking a stage complete is the planner's own words, saved as the event's reason and shown in
 * Timeline. A sentence there that says the user confirmed or approved the stage is checked against the record.
 *
 * 8 Dec hand pass, a test story under "Handle them for me": the user pressed "Fix it first" on Revision v4, Go
 * repaired it and committed the stage's routine approval on v5 itself, then marked it complete with "You have
 * confirmed the current revision. It applies the findings you accepted, …". Timeline showed that as fact.
 */
const SAYS_USER_APPROVED = /\byou(?:'ve|\s+have)?\s+(?:already\s+|now\s+|just\s+)?(?:confirmed|approved|ticked|signed\s+off)\b/i;

type Event = { type: string; actor?: string | null; payload?: unknown };

export function attributedRationale(
  rationale: string,
  stage: Pick<StageDefinition, 'exit_criteria'>,
  events: readonly Event[],
  versionId: string | undefined,
  versionNumber: number | undefined
): string | undefined {
  const sentences = rationale.split(/(?<=[.!?])\s+/);
  if (!sentences.some((s) => SAYS_USER_APPROVED.test(s))) return rationale;
  const ids = new Set(stage.exit_criteria.filter((c) => c.check === 'manual').map((c) => c.id));
  // The latest record of each of the stage's approvals: whose it is, and on which version.
  const last = new Map<string, { user: boolean; version: unknown }>();
  for (const e of events) {
    const p = (e.payload ?? {}) as { criterion_id?: unknown; version_id?: unknown; evidence_version_id?: unknown };
    if (typeof p.criterion_id !== 'string' || !ids.has(p.criterion_id)) continue;
    if (e.type === 'approval_given') last.set(p.criterion_id, { user: e.actor === 'user', version: p.version_id });
    else if (e.type === 'criterion_committed') last.set(p.criterion_id, { user: false, version: p.evidence_version_id });
  }
  const onThis = [...last].filter(([, l]) => !versionId || l.version === versionId);
  if (onThis.some(([, l]) => l.user)) return rationale;
  const label = (id: string) => stage.exit_criteria.find((c) => c.id === id)?.label ?? id;
  const gos = onThis.map(([id]) => `“${label(id)}”`);
  const said = gos.length
    ? `Go confirmed ${gos.join(' and ')}${versionNumber ? ` on v${versionNumber}` : ''} itself, under “Handle them for me”.`
    : '';
  let replaced = false;
  const kept = sentences.flatMap((s) => {
    if (!SAYS_USER_APPROVED.test(s)) return [s];
    if (replaced || !said) return [];
    replaced = true;
    return [said];
  });
  return kept.join(' ').trim() || undefined;
}
