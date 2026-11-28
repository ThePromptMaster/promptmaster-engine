import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

import { keepUnasked } from './preservation';

const fixture = (name: string) => readFileSync(join(__dirname, '__fixtures__', name), 'utf8');

// 28 Nov (Sean, Alder; L-333): "In v2 there was a four-kit shortage. After two
// kits arrived and demand fell, v3 correctly calculated one kit spare. But the
// same saved handoff still told the reader to choose an option for 'Covering
// the 4-kit shortfall.' The revision log explicitly said it kept that text
// because I hadn't asked to remove it." His saved handoff v1–v4 ("Change it"
// three times), and each revision as the model wrote it: the saved version with
// the lines the guard put back taken out again.
describe('the put-back respects what the revision settled (L-333)', () => {
  const v = (n: number) => fixture(`alder-handoff-v${n}.md`);
  const model = (n: number) => fixture(`alder-handoff-v${n}-model.md`);
  const asked = (n: number) => fixture(`alder-handoff-v${n}-instruction.txt`);

  it('v3: the shortfall the revision calls resolved is not put back', () => {
    const kept = keepUnasked(v(2), model(3), asked(3));
    expect(kept.text).not.toMatch(/Covering the 4-kit shortfall/);
    expect(kept.text).not.toMatch(/\| Shortfall \(34 − 30\) \| 4 \|/);
    expect(kept.restored).not.toContain('2. **Covering the 4-kit shortfall.** Choose one option:');
  });

  it('v2: the spare row the new shortfall row replaced is not put back, and the table stays whole', () => {
    const kept = keepUnasked(v(1), model(2), asked(2));
    expect(kept.text).not.toMatch(/\| Spare \(30 − 30\) \| 0 \|/);
    // A table is one block: no blank line between two of its rows.
    expect(kept.text).not.toMatch(/\|\s*\n\s*\n\s*\|/);
    // "Superseded: none." next to the revision's own "Superseded: D1 …" line is not put back either.
    expect(kept.text).not.toMatch(/\*\*Superseded:\*\* none\./);
  });

  it('v4: the spare the reopened shortfall replaced is not put back', () => {
    const kept = keepUnasked(v(3), model(4), asked(4));
    expect(kept.text).not.toMatch(/\| Spare \(32 − 31\) \| 1 \|/);
    expect(kept.text).not.toMatch(/\|\s*\n\s*\n\s*\|/);
  });

  it('a line about something the revision did not settle still comes back', () => {
    const before = '# Plan\n\n- Confirm 12 attendees.\n- Book the room for Friday.\n- **Shortfall:** 4 kits.\n';
    const after = '# Plan\n\n- Book the room for Friday at 10 a.m.\n- The kit shortfall is resolved: 1 kit spare.\n';
    const kept = keepUnasked(before, after, 'Move the room booking to 10 a.m.');
    expect(kept.restored).toContain('- Confirm 12 attendees.');
    expect(kept.restored).not.toContain('- **Shortfall:** 4 kits.');
  });

  it('a restored row goes back inside its table, never after a blank line', () => {
    const before = '| Item | Kits |\n|---|---|\n| On hand | 36 |\n| Training | 6 |\n| Needed | 30 |\n\nNext paragraph.\n';
    const after = '| Item | Kits |\n|---|---|\n| On hand | 36 |\n| Needed | 30 |\n\nNext paragraph.\n';
    const kept = keepUnasked(before, after, 'Update the Needed count.');
    expect(kept.text).toContain('| On hand | 36 |\n| Training | 6 |\n| Needed | 30 |');
  });
});
