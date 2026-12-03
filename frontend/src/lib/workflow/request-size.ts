/**
 * How much process a request needs, as the browser uses it (11 Nov). Pure.
 *
 * A client, 8 Nov: the two start buttons "should determine how someone starts,
 * while the actual request determines the depth and workflow". The backend
 * decides the depth (`POST /api/size-request`); this says what each way in does
 * with it. Concise is the one-stage workflow with its final check, whichever
 * button was pressed. Anything larger is a designed workflow: at once on the
 * planning route, and offered around the first draft on the quick one — offered,
 * not done, because re-pinning a project's workflow is the user's press.
 */

import { statedStages } from './stated-stages';

export type RequestDepth = 'concise' | 'standard' | 'full';

export interface RequestSize {
  depth: RequestDepth;
  reason: string;
  by: 'rule' | 'model' | 'default';
  /** Emails to a list (26 Nov): the start uses the Outreach workflow as it stands. */
  outreach?: boolean;
}

/** The one-stage workflow serves it. */
export function isConcise(size: Pick<RequestSize, 'depth'> | null | undefined): boolean {
  return size?.depth === 'concise';
}

/**
 * The conversation's brief lists two or more deliverables (its "Deliverables: a; b"
 * line). 19 Nov, a client: a five-deliverable launch plan, "full project workflow"
 * asked for, opened the one-stage view because one piece was "under 150 words".
 */
export function listsSeveralDeliverables(material: string): boolean {
  const line = /^\s*Deliverables:\s*(.+)$/im.exec(material);
  if (line && line[1].split(';').filter((part) => part.trim()).length >= 2) return true;
  return MADE_SEVERAL.test(material) || SEPARATELY_APPROVED.test(material);
}

const COUNT = String.raw`\b(?:two|three|four|five|six|seven|eight|nine|ten|[2-9])\s+(?:[\w-]+,?\s+){0,3}?`;
/**
 * Several records being made (28 Nov, Sean's Juniper: "Create and save two independently viewable
 * versioned records"), as `request_size.several_deliverables` reads them (L-344). Only when they are
 * being made: "compare the two plans" is one memo.
 */
const MADE_SEVERAL = new RegExp(
  COUNT + String.raw`(?:documents|deliverables|outputs)\b` +
    String.raw`|\b(?:create|save|write|prepare|draft|produce|make|build|keep|deliver)\w*\b[^.\n]{0,40}?` + COUNT +
    String.raw`(?:records|reports|memos|notices|letters|schedules|plans)\b`,
  'i'
);
/** Records kept, versioned or approved one by one: each is its own stage with its own approval (L-344). */
const SEPARATELY_APPROVED =
  /\bindependently\s+(?:[\w-]+,?\s+){0,2}?(?:versioned|viewable|openable|approved|saved|kept)\b|\bseparate(?:ly)?\s+(?:[\w-]+\s+){0,2}?(?:approv\w*|version(?:s|ed)?|sign-?offs?)\b|\beach\s+with\s+(?:its|their)\s+own\s+(?:[\w-]+\s+){0,2}?(?:approval|version(?:s|ing)?|sign-?off)\b|\bapproves?\s+(?:both|each)\b|\bfresh\s+approval\s+of\s+(?:that|the|each)\s+record\b/i;

/**
 * The request requires someone's approval of the work (L-366, 29 Nov, Sean's Copper Fern: "Require
 * my explicit approval of the exact memo version at the final checkpoint" got the one-stage
 * workflow, which has no approval to give). As `request_size.requires_approval` reads it.
 */
const REQUIRES_APPROVAL =
  /\b(?:require|requires|required|need|needs|needed|get|obtain|wait\s+for|stop\s+for|pause\s+for)\s+(?:(?:my|our|the|an?|his|her|their|[A-Za-z][\w-]*(?:'s|’s))\s+){0,2}(?:(?:explicit|written|formal|final|human|manual|personal|separate|own|express)\s+){0,3}(?:approval|sign-?off)\b|^\s*approvals?\s+wanted\s*:\s*\S|\b(?:approval|sign-?off)\s+(?:is|are)\s+(?:required|needed|mandatory)\b|\bapproval\s+of\s+(?:the\s+)?exact\b|\bexact[- ]version\s+approval\b|\b(?:approval|sign-?off)\s+(?:at|before)\s+(?:the\s+)?(?:final\s+)?checkpoint\b/im;

export function requiresApproval(material: string): boolean {
  return REQUIRES_APPROVAL.test(material);
}

/**
 * The one-stage workflow serves this start: concise, not a brief of several deliverables, no
 * approval required, and no stages of its own named (L-400, the client's Cedar Span: four stages shown in
 * the conversation opened as a Quick answer).
 */
export function oneStageFor(size: Pick<RequestSize, 'depth'> | null | undefined, material: string): boolean {
  return isConcise(size) && !listsSeveralDeliverables(material) && !requiresApproval(material) && !statedStages(material).length;
}

/**
 * A first draft whose request is more than one sitting is taken toward the
 * full process. A size that could not be read ("default") moves nothing: only
 * a rule or a reading does.
 */
export function outgrowsOneStage(size: RequestSize | null | undefined): boolean {
  return Boolean(size) && size!.by !== 'default' && size!.depth !== 'concise';
}

/**
 * The depth the designer is told. A concise request is not designed, and a
 * size that could not be read tells the designer nothing: it designs as before.
 */
export function designDepth(size: Pick<RequestSize, 'depth' | 'by'> | null | undefined): 'standard' | 'full' | undefined {
  if (!size || size.by === 'default') return undefined;
  return size.depth === 'standard' || size.depth === 'full' ? size.depth : undefined;
}

/** One size per project and request: a changed objective is sized again. */
export function sizeKey(projectId: string, request: string): string {
  let h = 0;
  for (let i = 0; i < request.length; i += 1) h = (h * 31 + request.charCodeAt(i)) | 0;
  return `pm.size.${projectId}.${(h >>> 0).toString(36)}`;
}

export function readSize(key: string): RequestSize | null {
  try {
    const raw = window.sessionStorage.getItem(key);
    const parsed = raw ? (JSON.parse(raw) as RequestSize) : null;
    return parsed && ['concise', 'standard', 'full'].includes(parsed.depth) ? parsed : null;
  } catch {
    return null;
  }
}

export function keepSize(key: string, size: RequestSize): void {
  try {
    window.sessionStorage.setItem(key, JSON.stringify(size));
  } catch {
    // A convenience only: without it the request is sized again.
  }
}
