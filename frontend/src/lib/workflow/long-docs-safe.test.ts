import { describe, expect, it } from 'vitest';

import { applyEdits, integrityLoss } from './integrity';
import { checkCommit } from './commit-check';
import { reviewedStage } from './context';
import { buildInputsUsed } from '@/lib/folders/inputs-used';
import { sameWork, stepTimeLimitMs } from '@/lib/agent/perform';
import { stageControls } from './stage-controls';
import type { WorkflowTemplate } from './types';

// Regge S2, in miniature: a manuscript whose v4 was cut mid-bibliography.
const refs = Array.from({ length: 12 }, (_, i) => `\\bibitem{r${i}} Author ${i}, ''Title ${i},'' Journal (20${10 + i}).`).join('\n');
const v3 = `\\section{Introduction}\nWe study the curved axial measure on the S2 slice and its matched response in detail here.\n\n\\paragraph{Summary of findings\nand confidence.} The bound holds on the slice, and we are confident in it for these reasons.\n\n\`\`\`latex\n\n\\section{Results}\nTheorem 4 holds for every admissible realisation considered in this paper and its appendix.\n\n\\begin{thebibliography}{99}\n${refs}\n\\end{thebibliography}\n\n\\paragraph{arXiv submission note.} Category gr-qc; cross-list hep-th; comments: 12 pages.\n\\end{document}\n`;
const ask = 'Make one small repair only: rejoin the broken \\paragraph{Summary of findings and confidence.} heading, remove the stray ```latex line, and leave every other word unchanged.';

describe('a rewrite that lost the ending is refused (L-371, Regge S2)', () => {
  it('v4 cut mid-bibliography: lost \\end{document}, entries and the ending', () => {
    const v4 = v3.slice(0, v3.indexOf('\\bibitem{r7}'));
    const loss = integrityLoss(v3, v4, ask);
    expect(loss?.reason).toContain('\\end{document}');
    expect(loss?.reason).toContain('bibliography entries');
    expect(checkCommit({ before: v3, after: v4, operation: 'chat_instruct', instruction: ask })).toContain('was not saved');
  });
  it('the repair itself is not refused, and a user\'s own edit never is', () => {
    const fixed = v3.replace('Summary of findings\nand confidence.', 'Summary of findings and confidence.').replace('```latex\n', '');
    expect(integrityLoss(v3, fixed, ask)).toBeNull();
    expect(checkCommit({ before: v3, after: v3.slice(0, 200), operation: 'stage_edit', instruction: ask })).toBeNull();
  });
  it('an instruction about the references or the ending may change them', () => {
    const fewer = v3.replace(/\\bibitem\{r11\}[^\n]*\n/, '');
    expect(integrityLoss(v3, fewer, 'Remove the reference r11 from the bibliography.')).toBeNull();
  });
});

describe('a targeted change is made as exact edits (L-372)', () => {
  it('each edit is placed where its text occurs once; nothing else moves', () => {
    const out = applyEdits(v3, [
      { find: '\\paragraph{Summary of findings\nand confidence.}', replace: '\\paragraph{Summary of findings and confidence.}' },
      { find: '```latex\n', replace: '' },
    ]);
    expect(out).not.toBeNull();
    expect(out!.endsWith('\\end{document}\n')).toBe(true);
    expect(out!.length).toBe(v3.length - '```latex\n'.length - 1 + 1);
  });
  it('an edit that cannot be placed exactly makes no change', () => {
    expect(applyEdits(v3, [{ find: '\\bibitem', replace: '' }])).toBeNull();
    expect(applyEdits(v3, [{ find: 'not there', replace: 'x' }])).toBeNull();
    expect(applyEdits(v3, [])).toBeNull();
  });
});

describe('a review is pinned to what it reads, and Go does not loop (L-374–L-376)', () => {
  const template = { key: 'custom', stages: [
    { id: 'objective', renderer: 'prose' }, { id: 'manuscript', renderer: 'prose' }, { id: 'referee', renderer: 'review' },
  ] } as unknown as WorkflowTemplate;
  it('the referee reviews the manuscript', () => {
    expect(reviewedStage(template, template.stages[2])?.id).toBe('manuscript');
  });
  it('a version records the earlier versions it read, with a hash', () => {
    const used = buildInputsUsed({ template: null, stage: { id: 'referee', label: 'Referee' }, model: 'm', facts: [], inherited: null, inFolder: false, context: '', earlier: [{ stage: 'manuscript', version: { id: 'v8', version_number: 8, content: v3 } }] });
    expect(used.read_versions).toEqual([{ stage: 'manuscript', id: 'v8', number: 8, hash: expect.any(String) }]);
  });
  it('the same work twice is the same way back', () => {
    expect(sameWork('Restore the missing ending of the bibliography and \\end{document} from v3', 'Restore the bibliography ending and \\end{document} from version 3')).toBe(true);
    expect(sameWork('Restore the missing ending of the bibliography', 'Narrow the claims in Theorem 4 to what the certificate shows')).toBe(false);
  });
  it('a step on a long text has longer, and every step has a limit', () => {
    expect(stepTimeLimitMs('evaluate_stage', 50_000)).toBe(12 * 60_000);
    expect(stepTimeLimitMs('revise_stage', 50_000)).toBe(30 * 60_000);
    expect(stepTimeLimitMs('revise_stage', 5_000)).toBe(20 * 60_000);
  });
  it('Restore vN is a control Go and the chat may name', () => {
    const controls = stageControls({ more: [], options: [], earlierVersions: [1, 2, 3] });
    expect(controls.map((c) => c.id)).toEqual(expect.arrayContaining(['restore-v3']));
  });
});

describe('a changed paragraph is not a lost one (30 Nov production pass, Cedar Span Final pack)', () => {
  const ask = 'Only change what the delivery move requires; leave every other line unchanged.';
  const para = (i: number, date: string) => `Step ${i}: on ${date} the crew of four completes the work planned for this step, records the readings in the shift log, and hands the line to the next step without any external contact or dispatch of finished goods.`;
  const before = [1, 2, 3, 4, 5, 6].map((i) => para(i, `Tuesday, March ${i + 1}, 2027`)).join('\n\n');
  it('a repair that moves every date keeps every paragraph', () => {
    const after = [1, 2, 3, 4, 5, 6].map((i) => para(i, `Friday, March ${i + 4}, 2027`)).join('\n\n');
    expect(integrityLoss(before, after, ask)).toBeNull();
  });
  it('dropping paragraphs under a targeted instruction is still refused', () => {
    const notes = ['The forklift charger in Bay 2 needs its quarterly inspection signed before Friday.', 'Visitors must sign in at the north gate and wear the orange vests kept in the cabinet.', 'Spare label rolls are stored on the top shelf of the packing room, left of the printer.'];
    const full = `${before}\n\n${notes.join('\n\n')}`;
    expect(integrityLoss(full, before, ask, { usersOwnWords: true })?.reason).toContain('3 paragraphs the instruction did not name');
    // Go's own repair instruction says "only" too; the paragraph rule is the user's words only (1 Dec, Alder Dock).
    expect(integrityLoss(full, before, ask)).toBeNull();
    expect(checkCommit({ before: full, after: before, operation: 'agent_revise', instruction: ask })).toBeNull();
    expect(checkCommit({ before: full, after: before, operation: 'chat_instruct', instruction: ask })).toContain('3 paragraphs');
  });
});

describe('a quoted brief is not a current statement (1 Dec production pass, Alder Dock)', () => {
  it('a blockquote introduced as the user\'s words is left out; an unintroduced one and plain text are still read', async () => {
    const { leftoverMentions, supersededValues } = await import('./fact-values');
    const s = supersededValues('Delivery is Tuesday 09:00 at Dock 2.', 'Delivery is Tuesday 10:30 at Dock 2.');
    const quoted = 'The objective below is quoted exactly as originally supplied. Its delivery time of 09:00 is superseded and is not current.\n\n> Build the pack. Delivery is Tuesday 09:00 at Dock 2. Crew reports 60 minutes before delivery.\n\nAll current times below use 10:30.';
    expect(leftoverMentions(quoted, s)).toEqual([]);
    expect(leftoverMentions('Schedule notes.\n\n> Delivery is Tuesday 09:00 at Dock 2.', s).length).toBeGreaterThan(0);
    expect(leftoverMentions('Delivery is Tuesday 09:00 at Dock 2.', s).length).toBeGreaterThan(0);
  });
});
