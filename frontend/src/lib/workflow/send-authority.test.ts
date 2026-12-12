import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

import { briefSendsNothing } from './left-to-go-approvals';
import { sendingBlocked, sendingSaid } from './send-authority';

// The same cases the backend's rule is held to (backend/tests/test_send_authority.py): the dialog and the send route
// must never disagree about whether the brief forbids sending (L-521).
const CASES = JSON.parse(readFileSync(join(process.cwd(), '..', 'backend', 'tests', 'fixtures', 'send_authority_cases.json'), 'utf8')) as {
  sentences: [string, 'blocks' | 'allows' | null][];
  projects: { name: string; brief: string[]; facts: string[]; content: string; quote: string | null }[];
};

describe('what forbids sending, read in code (L-521, Silver Alder)', () => {
  it.each(CASES.sentences)('%s → %s', (sentence, verdict) => {
    expect(sendingSaid(sentence)).toBe(verdict);
  });

  it.each(CASES.projects)('$name', ({ brief, facts, content, quote }) => {
    expect(sendingBlocked({ brief, facts, content })?.quote ?? null).toBe(quote);
  });

  it('a brief that forbids sending and sharing also words no approval as a permission to send', () => {
    expect(briefSendsNothing('Keep all records internal, do not send, share, or contact anyone.')).toBe(true);
    expect(briefSendsNothing('Authorized to send stays No.')).toBe(true);
    expect(briefSendsNothing('Send the memo to the board on Friday.')).toBe(false);
  });
});
