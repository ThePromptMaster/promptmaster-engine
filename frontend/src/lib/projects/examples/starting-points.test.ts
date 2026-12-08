/**
 * L-482: the helper's examples by industry and by task, and "Use this example" filling the start box so the
 * stages are kept as the request's own (L-400).
 */
import { describe, expect, it } from 'vitest';

import { en } from '@/lib/i18n/messages/en';
import { DICTIONARIES } from '@/lib/i18n/translate';
import { statedStages } from '@/lib/workflow/stated-stages';
import { EXAMPLE_CARDS } from './cards';
import { INDUSTRIES, TASKS, SAMPLE_PLACES, STARTING_POINTS, pointsUnder, stageNames, startText } from './starting-points';

const words = en as Record<string, string>;

describe('the catalogue', () => {
  it('two starting points per industry, every one with all its words', () => {
    for (const industry of INDUSTRIES) expect(pointsUnder('industry', industry).points).toHaveLength(2);
    for (const p of STARTING_POINTS) {
      for (const part of ['title', 'get', 'bring', 'shows', 'goal', 'stages']) expect(words[`sp.${p.key}.${part}`], `${p.key}.${part}`).toBeTruthy();
    }
  });

  it('every task has something under it, and every prepared sample has a place', () => {
    for (const task of TASKS) {
      const { points, samples } = pointsUnder('task', task);
      expect(points.length + samples.length, task).toBeGreaterThan(0);
    }
    expect(Object.keys(SAMPLE_PLACES).sort()).toEqual(EXAMPLE_CARDS.map((c) => c.key).sort());
  });

  it('every language names the same number of stages', () => {
    for (const [code, dict] of Object.entries(DICTIONARIES)) {
      for (const p of STARTING_POINTS) {
        expect(stageNames((dict as Record<string, string>)[`sp.${p.key}.stages`]), `${code} ${p.key}`).toHaveLength(stageNames(words[`sp.${p.key}.stages`]).length);
      }
    }
  });
});

describe('Use this example', () => {
  it('puts the goal in the box with its stages, which the setup reads as the request\'s own', () => {
    for (const p of STARTING_POINTS) {
      const text = startText(words[`sp.${p.key}.goal`], words[`sp.${p.key}.stages`]);
      expect(text.startsWith(words[`sp.${p.key}.goal`])).toBe(true);
      expect(statedStages(text), p.key).toEqual(stageNames(words[`sp.${p.key}.stages`]));
    }
  });

  it('the stages a translated goal carries are read too', () => {
    const es = DICTIONARIES.es as Record<string, string>;
    const text = startText(es['sp.ops_rollout.goal'], es['sp.ops_rollout.stages']);
    expect(statedStages(text)).toEqual(stageNames(es['sp.ops_rollout.stages']));
  });
});
