import { describe, expect, it } from 'vitest';

import { addressedInText, quotedWording } from './quoted-wording';
import { serializeItems, type StageItem, type StageItemSchema } from './stage-artifact';
import { BOOK_V1 } from '@/lib/workflow';
import { rowsQuotingSame } from '@/lib/agent/same-wording';

/**
 * 8 Dec hand pass, a two-scene test book run by Go to "Objective met": every Critique and Continuity row quoted the
 * text in single quotes, as a finding written inside JSON does. Only double quotes were read, so no accepted fix
 * ever showed "Addressed in Editing v4", though ten of them were in the text.
 */
const schema = { fields: [{ key: 'finding' }, { key: 'severity' }] } as unknown as StageItemSchema;
// Editing v4, the passages the rows are about, word for word.
const EDITING_V4 = [
  'The shelter was empty, and the quay was his again.',
  'He turned back to the bench, and there it was, on the slats where the crowd had been sitting.',
  "The brass key was warm from somebody's pocket.",
  'He swept the shelter with the key in his left hand, because he did not want to put it down.',
  'Tomas opened his fingers and looked at the key under the pale face of the clock. Worn teeth. No ring.',
].join('\n\n');

describe('single-quoted wording is read as a quote', () => {
  it('one quote at a time, with an apostrophe inside a word', () => {
    // Critique c9's own finding: a short quote ("Worn teeth. No ring.") never runs on into the next one.
    expect(quotedWording("There is no source of light. Scene Two has 'With the quay dark behind him'. Tomas still reads 'Worn teeth. No ring.' 'under the pale face of the clock', and the clock is read at 11:10 in both scenes."))
      .toEqual(['with the quay dark behind him', 'under the pale face of the clock']);
    // Critique c2's: the closing mark after "Less." opens nothing.
    expect(quotedWording("Resolved: no longer applies to Drafting v3. 'Minutes ago. Less.', the walk along Marrow Quay and sweeping before the find are gone.")).toEqual([]);
    expect(quotedWording("Keep 'The brass key was warm from somebody's pocket.' exactly.")).toEqual(["the brass key was warm from somebody's pocket"]);
    expect(quotedWording('Keep ‘The brass key was warm from somebody’s pocket.’ exactly.')).toHaveLength(1);
    // Double quotes are read as before.
    expect(quotedWording('Scene Two opens with "He finished the shelter with the key in his left hand".')).toEqual(['he finished the shelter with the key in his left hand']);
  });

  it('an accepted fix whose wording is gone reads as addressed; one whose wording is still there does not', () => {
    const c12 = { id: 'c12', status: 'accepted', finding: "Scene Two opens with 'He finished the shelter with the key in his left hand', but Scene One starts no clean-up." };
    const c2 = { id: 'c2', status: 'accepted', finding: "Tomas now 'turned back to the bench, and there it was' before any sweeping." };
    const c9 = { id: 'c9', status: 'accepted', finding: "Scene Two has 'With the quay dark behind him'. Tomas still reads 'under the pale face of the clock'." };
    expect(addressedInText(c12 as never, schema, EDITING_V4)).toBe(true);
    expect(addressedInText(c2 as never, schema, EDITING_V4)).toBe(false);
    // One of its two quotes is still in the text: not addressed.
    expect(addressedInText(c9 as never, schema, EDITING_V4)).toBe(false);
    expect(addressedInText({ ...c12, status: 'open' } as never, schema, EDITING_V4)).toBe(false);
  });
});

describe('a finding on another stage quoting the same words in single quotes takes the same decision', () => {
  // The test book's Critique c3 and Continuity i3, word for word: both quote Scene One's hinge.
  const c3 = { id: 'c3', finding: "Scene One explains its own hinge: 'The clock insisted nothing had happened, that the evening had stopped where the message stopped it. The key in his hand said otherwise. Someone had been here. Time had passed through them and into the brass'.", severity: 'moderate', status: 'accepted' };
  const i3 = { id: 'i3', finding: "The clock-versus-key tension is argued twice in nearly the same words. Scene One has 'The clock insisted nothing had happened… The key in his hand said otherwise.' Scene Two repeats it with 'The key said otherwise, and kept saying it.'", severity: 'moderate', status: '' };
  const i9 = { id: 'i9', finding: "'the last light from the ticket office' arrives with no setup.", severity: 'minor', status: '' };
  const v = (stageId: string, items: unknown[]) => ({ artifact: null, versions: [{ id: `${stageId}-v1`, version_number: 1, content: serializeItems(items as StageItem[]), created_at: '2026-12-07T20:00:00Z' }] });

  it('Continuity i3 is found from Critique c3; i9 quotes other words', () => {
    const found = rowsQuotingSame(BOOK_V1, { critique: v('critique', [c3]), continuity: v('continuity', [i3, i9]) } as never, [{ stageId: 'critique', id: 'c3' }]);
    expect(found.map((r) => [r.stage.id, r.id, r.action])).toEqual([['continuity', 'i3', 'decide']]);
  });
});
