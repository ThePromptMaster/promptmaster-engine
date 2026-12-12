/**
 * Whether the user's own words forbid sending this work (11 Dec, client QA, Silver Alder; L-521): "Authorized to send
 * stays No … Keep all records internal, do not send, share, or contact anyone." The share dialog still offered
 * "Anyone with the link" and Send now. Read in code, never by a model, and the same rule runs on the backend
 * (`promptmaster/send_authority.py`) so the send route refuses what the dialog would not offer. To send, the user
 * changes the brief or records a later fact ("Authorized to send: Yes"); there is no override button.
 *
 * A conditional ("do not send until the director approves") is not a ban: an approval decides that (L-450).
 * Saying the project is internal only warns (`saysInternal`).
 */

/** The words that forbid sending, quoted as written, and where they are. */
export interface SendBlock {
  quote: string;
  source: 'brief' | 'fact' | 'version';
}

const CONDITIONAL = /\b(?:until|unless|before|without|except|once|after|pending|prior to)\b/i;
const AUTH_NO = /\bauthori[sz]ed\s+to\s+(?:send|share)\b[^.\n]{0,24}?\b(?:no|false)\b|\bnot\s+authori[sz]ed\s+to\s+(?:send|share|distribute)\b/i;
const AUTH_YES = /\bauthori[sz]ed\s+to\s+(?:send|share)\b[^.\n]{0,24}?\b(?:yes|true)\b|\bsending\s+is\s+(?:now\s+)?(?:authori[sz]ed|allowed|approved)\b/i;
const NOT = String.raw`\b(?:do not|don'?t|never|must not|should not|may not|cannot|can'?t|is not to|are not to)\b`;
const VERB = String.raw`(?:send|share|distribute|publish)(?:ing)?`;
// What follows the verb: the end of the clause, another verb in the list, or the work itself. "Do not share personal
// data" is not a ban on sharing the work.
const OBJECT = String.raw`(?=\s*(?:[,.;:)!]|$)|\s+(?:or|and|nor)\b|\s+(?:anything|any|it|this|them|out|externally|outside|to anyone|with anyone|anyone)\b|\s+(?:the|these|those|this|that|any|our|my)\s+(?:drafts?|documents?|records?|memos?|versions?|files?|outputs?|deliverables?|handoffs?|emails?|messages?|letters?|reports?|work)\b)`;
const FORBID = new RegExp(String.raw`${NOT}(?:[^.\n;]{0,60}?[\s,])?${VERB}${OBJECT}`, 'i');
const NOTHING = /\bnothing\s+(?:is|will be|gets|may be|should be|must be|can be)\s+(?:sent|shared)\b|\bsend\s+nothing\b|\bno\s+(?:sending|distribution|send step)\b/i;
const HEADING = /\bdo\s+not\s+(?:send|share|distribute)\b/i;

function sentences(text: string): string[] {
  return text.split(/(?<=[.!?])\s+|\n+/).map((s) => s.trim()).filter(Boolean);
}

/** One sentence's verdict: it forbids sending, allows it, or says nothing about it. */
export function sendingSaid(sentence: string): 'blocks' | 'allows' | null {
  if (AUTH_YES.test(sentence)) return 'allows';
  if (AUTH_NO.test(sentence)) return 'blocks';
  if (CONDITIONAL.test(sentence)) return null;
  return FORBID.test(sentence) || NOTHING.test(sentence) ? 'blocks' : null;
}

/** The version's own heading says not to send it ("DRAFT — DO NOT SEND"): the first lines and any heading. */
function versionSays(content: string | null | undefined): string | null {
  if (!content) return null;
  const lines = content.split('\n');
  const opening = lines.slice(0, 6);
  const headings = lines.filter((l) => /^\s*(?:#{1,6}\s|\*\*[^*]+\*\*\s*$)/.test(l));
  for (const line of [...opening, ...headings]) {
    if (HEADING.test(line)) return line.replace(/^[#*\s]+|[*\s]+$/g, '').trim();
  }
  return null;
}

/**
 * What forbids sending: the newest of the facts (in the order recorded) that says anything about it, else the brief,
 * else the version's own heading. Null when nothing does, or when the newest word allows it.
 */
export function sendingBlocked(input: {
  brief: readonly (string | null | undefined)[];
  facts?: readonly string[];
  content?: string | null;
}): SendBlock | null {
  for (const fact of [...(input.facts ?? [])].reverse()) {
    const said = sentences(fact).map((s) => ({ s, v: sendingSaid(s) })).filter((x) => x.v);
    const last = said.at(-1);
    if (last) return last.v === 'blocks' ? { quote: last.s, source: 'fact' } : null;
  }
  let block: SendBlock | null = null;
  for (const s of sentences(input.brief.filter(Boolean).join('\n'))) {
    const v = sendingSaid(s);
    if (v === 'allows') return null;
    if (v === 'blocks' && !block) block = { quote: s, source: 'brief' };
  }
  if (block) return block;
  const heading = versionSays(input.content);
  return heading ? { quote: heading, source: 'version' } : null;
}

/** The project's brief as the send rule reads it: the same fields on both sides. */
export function briefForSending(project: { objective?: string | null; constraints?: string | null; audience?: string | null; output_format?: string | null }): string[] {
  return [project.objective, project.constraints, project.audience, project.output_format].filter((s): s is string => Boolean(s && s.trim()));
}
