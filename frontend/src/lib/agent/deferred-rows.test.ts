import { describe, expect, it } from 'vitest';

import { rowsGoRepairs } from './deferred-rows';
import { clampFoldersWidth, FOLDERS_WIDTH } from '@/components/projects/folders-aside';

describe('a finding the user deferred is not Go\'s to fix (L-418, The Amber Compass)', () => {
  const deferred = { text: 'The ending resolves the ticket mystery too quickly for the reader to feel the stakes.', source: 'user' };
  const routine = { text: 'Chapter 2 calls the ferry by two names.', source: 'model' };

  it('carries the routine row and not the user\'s deferral, from the review or the objective check', () => {
    expect(rowsGoRepairs([deferred, routine], [], [])).toEqual([routine.text]);
    expect(rowsGoRepairs([deferred], [], ['Carried forward unresolved: The ending resolves the ticket mystery too quickly for the reader to feel the stakes.'])).toEqual([]);
    expect(rowsGoRepairs([deferred], [], ['The word limit is exceeded.'])).toEqual(['The word limit is exceeded.']);
  });
});

describe('the folders column keeps a readable width (L-419)', () => {
  it('clamps what was stored or dragged', () => {
    expect(clampFoldersWidth('9999')).toBe(FOLDERS_WIDTH.max);
    expect(clampFoldersWidth(10)).toBe(FOLDERS_WIDTH.min);
    expect(clampFoldersWidth('nonsense')).toBe(FOLDERS_WIDTH.initial);
  });
});
