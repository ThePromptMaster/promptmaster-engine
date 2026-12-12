/**
 * What a text says about an amount or item, checked against what the user
 * supplied (4 Nov, Sean, support-software memo: "all $3,380 of option B's
 * upfront payment" called nonrefundable, when the supplied facts said only
 * the $2,880 annual subscription was, and gave no terms for the $500 setup
 * fee; the check and a manual recheck both passed it).
 *
 * The figures were right, so no figure check could see it. Whether a term is
 * attached to the right thing is a reading, so the backend makes one small
 * call (`/api/claim-support`) with each stage check of a written stage, when
 * the project has supplied material, and returns each claim as a verbatim
 * quote — held in code there against the text and the supplied passage.
 */
import { runsForRequest, runsText } from '@/lib/data/runs-for-request';
import type { AuditFinding } from '@/types';
import type { Project, ProjectFact } from '@/types/project';
import { api } from '@/lib/api/client';
import { dependentClaimFindings, dependentClaimsFor } from './dependent-claims';
import { factsForRequest } from './facts';
import { materialWithInherited } from '@/lib/folders/inheritance';

export interface UnsupportedClaim {
  quote: string;
  supplied: string;
  why: string;
}

/** What the check is given of the project: the brief and what was supplied with it. */
export type SuppliedProject = Pick<Project, 'context' | 'facts' | 'approvals' | 'inherited'> & Partial<Pick<Project, 'objective' | 'audience' | 'constraints' | 'output_format' | 'references' | 'decisions_pending' | 'runs'>>;

/** Each linked project's text and facts, at most this much, as the check reads them. */
const LINKED_MAX = 12_000;

/**
 * The projects the user linked as sources, as the checks read them ([R1]…; L-367, 29 Nov, Sean's
 * Pine Bell: the alignment review saw the linked handoff, and the same check's claim support called
 * Bay 3's Friday clearance unsupported, the handoff being the very source of it).
 */
export function linkedMaterial(references: SuppliedProject['references']): string {
  const live = (references ?? []).filter((r) => !r.deleted);
  if (!live.length) return '';
  return `LINKED PROJECTS (the user's own work, linked as sources; what they state is supplied):\n${live
    .map((r, i) => {
      const facts = r.facts.filter((f) => f.trim()).map((f) => `- ${f}`).join('\n');
      return `[R${i + 1}] ${r.title}${r.deliverable ? ` — ${r.deliverable}` : ''}\n${r.text.slice(0, LINKED_MAX)}${facts ? `\nIts facts:\n${facts}` : ''}`;
    })
    .join('\n\n')}`;
}

/**
 * What the user supplied, as the check reads it: their request (the brief's own fields too), the
 * accepted facts, and the approvals they gave themselves (19 Nov, Sean, Scanner Readiness: "The
 * staff announcement is approved (v1)." was flagged as saying more than the supplied facts).
 *
 * 28 Nov, Sean, Quartz Transit (L-335): "the checker flagged the stock checklist's internal
 * clearance as unsupported even though I explicitly granted it in the original brief." The grant
 * was in the constraints ("Stock checklist is already cleared for internal use"), and the check was
 * sent the material and the facts, never the brief: every check from Brief v1 to Final pack v12
 * raised it, and Go overrode it five times.
 */
/**
 * An approval given on an earlier version than the stage's current one, said as such (1 Dec second pass,
 * Pine Bell: "Final handoff for Jo v4: approved by the user" was read as approving v5, the check called
 * v5's "Decision pending" unsupported, and Go wrote "Points to watch are approved as final" into it).
 */
function earlierVersion(a: { version?: number; current?: number }): string {
  return a.version && a.current && a.current !== a.version
    ? ` — given on v${a.version}, an earlier version; v${a.current} is current and has not been approved`
    : '';
}

/**
 * The earlier record an approval approves, with its words (L-480, the client's Willow Room: the claim check was told
 * "Human approval v3: approved by the user" and never that it approved Draft notice v3's "The Willow Room opens at
 * 11:45 a.m.", so a finding built on an older 9:00 a.m. fact was applied over the approved sentence).
 */
function approvesAlso(a: { covers?: string[]; covers_text?: string[]; given_at?: string }): string {
  if (!a.covers?.length) return '';
  const what = a.covers.map((c, i) => (a.covers_text?.[i] ? `${c}, which says: "${a.covers_text[i]}"` : c)).join('; ');
  return ` — it approves ${what}${a.given_at ? ` (given ${a.given_at.slice(0, 16).replace('T', ' ')} UTC; it outranks any earlier fact or answer about that record)` : ''}`;
}

/**
 * What a check is sent of the record besides the supplied material (L-505): the stage's versions, every approval and
 * decline, the earlier text the work cites (`checkRecord`), and which version of a stage each fact was said of.
 */
export interface CheckRecordInput {
  history: string[];
  /** " (recorded …, said of Fact-check v2; Fact-check is now v3)", or "" (`factSaidOf`). */
  saidOf?: (fact: Pick<ProjectFact, 'statement' | 'created_at'>) => string;
}

export function suppliedMaterial(project: SuppliedProject, saidOf?: CheckRecordInput['saidOf']): string {
  // A folder's rules and documents are the user's too (Sean, 23 Nov).
  const own = new Map((project.facts ?? []).map((f) => [f.statement, f]));
  const facts = factsForRequest(project.facts, project.inherited).map((f) => {
    const fact = own.get(f.statement);
    return `- ${f.statement}${fact && saidOf ? saidOf(fact) : ''}`;
  });
  const approvals = (project.approvals ?? [])
    .filter((a) => !a.by_policy)
    .map((a) => `- ${a.stage}${a.version ? ` v${a.version}` : ''}: approved by the user ("${a.approval}")${a.choice ? `, choosing: ${a.choice}` : ''}${earlierVersion(a)}${approvesAlso(a)}`);
  // The workflow's own approvals still to be given (8 Dec production pass, a Willow Room copy: the check called the
  // handoff's "Handoff approval: Approval pending." unsupported because nothing it was sent named that approval, and Go
  // asked for the approval over a finding it could not fix; L-480).
  const pending = (project.decisions_pending ?? [])
    .filter((d) => !d.declined_on)
    .map((d) => `- ${d.stage}: "${d.approval}" — ${d.given_on ? `approved on v${d.given_on} only; the current version awaits it` : 'not given yet'}`);
  const brief = (
    [
      ['Objective', project.objective],
      ['Audience', project.audience],
      ['Constraints', project.constraints],
      ['Output format', project.output_format],
    ] as const
  )
    .map(([k, v]) => [k, (v ?? '').replace(/\s+/g, ' ').trim()] as const)
    .filter(([, v]) => v && v.toLowerCase() !== 'general')
    .map(([k, v]) => `${k}: ${v}`);
  return [
    brief.length ? `THE REQUEST:\n${brief.join('\n')}` : '',
    materialWithInherited(project.context ?? '', project.inherited).trim(),
    facts.length ? `ACCEPTED FACTS:\n${facts.join('\n')}` : '',
    approvals.length ? `APPROVED BY THE USER:\n${approvals.join('\n')}` : '',
    pending.length ? `THE WORKFLOW'S APPROVALS NOT YET GIVEN (a record may say each is pending):\n${pending.join('\n')}` : '',
    // What code Go ran and what it printed: a statement citing a run is supported by it (L-508).
    runsText(runsForRequest(project.runs)),
    linkedMaterial(project.references),
  ]
    .filter(Boolean)
    .join('\n\n')
    .slice(0, 90_000);
}

/** The claims in `text` that say more than was supplied; none when nothing was supplied, or the check fails. */
export async function claimSupportFor(
  project: SuppliedProject & Pick<Project, 'model'>,
  stageLabel: string,
  text: string,
  signal?: AbortSignal,
  record?: CheckRecordInput
): Promise<UnsupportedClaim[]> {
  const supplied = suppliedMaterial(project, record?.saidOf);
  if (!supplied || !text.trim()) return [];
  try {
    const res = await api.claimSupport({
      stage_label: stageLabel, text: text.slice(0, 120_000), supplied,
      ...(record?.history.length ? { record: record.history } : {}),
      model: project.model || undefined,
    }, signal);
    return res.claims ?? [];
  } catch {
    return [];
  }
}

export const UNSUPPORTED_CLAIM = 'Says more than the supplied facts';

export function claimSupportFindings(claims: readonly UnsupportedClaim[]): AuditFinding[] {
  return claims.map((c, i) => ({
    id: `unsupported-claim-${i + 1}`,
    category: UNSUPPORTED_CLAIM,
    summary: `"${c.quote}" says more than the supplied facts${c.why ? `: ${c.why}` : ''}${c.supplied ? ` (Supplied: "${c.supplied}")` : ' (Nothing supplied states it.)'}`,
    suggested_change: 'State only what the supplied facts say about it, attached to the item they name; say plainly what they leave unknown. Keep every figure as it is.',
  }));
}

/**
 * The reading checks a written stage's check runs beside the scores, in
 * parallel: conclusions a changed fact undid (18 Oct) and terms attached to
 * the wrong thing (4 Nov). Each reports nothing when it cannot run.
 */
export async function writtenClaimFindings(
  project: SuppliedProject & Pick<Project, 'model'>,
  stageLabel: string,
  text: string,
  signal?: AbortSignal,
  /** The record the check's decision rests on (L-505). */
  record?: CheckRecordInput
): Promise<AuditFinding[]> {
  const [stale, unsupported] = await Promise.all([
    dependentClaimsFor(project, stageLabel, text, signal),
    claimSupportFor(project, stageLabel, text, signal, record),
  ]);
  return [...dependentClaimFindings(stale), ...claimSupportFindings(unsupported)];
}

/** A line that gives someone a step: "Owner: Maya", "led by Evan", "Maya runs check-in". */
const GIVES_A_STEP = /\b(?:owners?|owned by|responsible|accountable|assigned to|leads?|led by|runs?|facilitates?|delivers?|in charge of)\b/i;
/** A name: a capitalised word that does not open the line or a sentence. */
const NAMED = /(?:^|[^.!?:\s]\s+|\(|:\s*)[A-Z][a-z]{2,}\b/;
const lineKey = (l: string) => l.replace(/[*_`|]/g, ' ').replace(/\s+/g, ' ').trim().toLowerCase();

/**
 * The lines a revision added that give a named person a step (28 Nov, Sean, Flint; L-334): what
 * is read, before Go saves the revision, for duties nobody gave them. Pure.
 */
export function stepsGivenToPeople(before: string, after: string): string[] {
  const had = new Set(before.split('\n').map(lineKey).filter(Boolean));
  return after
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l && !had.has(lineKey(l)) && GIVES_A_STEP.test(l) && NAMED.test(l) && !/\b(?:proposed owner|owner:\s*to confirm)\b/i.test(l));
}

/**
 * The duties a revision gives named people that the supplied material does not give them: one
 * small call on the lines it added, only when it added any (L-334). None when the check fails.
 */
export async function dutiesNobodyGave(
  project: SuppliedProject & Pick<Project, 'model'>,
  stageLabel: string,
  before: string,
  after: string,
  signal?: AbortSignal
): Promise<UnsupportedClaim[]> {
  const lines = stepsGivenToPeople(before, after);
  if (!lines.length) return [];
  return claimSupportFor(project, stageLabel, lines.slice(0, 40).join('\n'), signal);
}
