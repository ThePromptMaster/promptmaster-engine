/**
 * Starting points by industry and by task (L-482; the client, 6 Dec: "examples in the helper, by industry and
 * by task, each with a preview, and Use this example opens the start screen filled in and editable"). Pure.
 *
 * A starting point is words, not a project: "Use this example" puts its goal and its stages into the start box,
 * where the person changes anything before they start. The stages go in as "Use these stages: A, B, C.", which
 * the setup reads as stated stages and the designer keeps word for word (L-400). Every word is the dictionary's
 * (`sp.<key>.*` in `areas/examples.ts`), so the goal arrives in the person's own language.
 *
 * The seven prepared samples (`cards.ts`) are listed in their industries too, opened as they are.
 */
import type { ExampleKey } from './cards';

export const INDUSTRIES = ['pe', 'search', 'ops', 'research', 'finance', 'product'] as const;
export const TASKS = ['decide', 'assess', 'plan', 'write', 'check', 'brief'] as const;
export type Industry = (typeof INDUSTRIES)[number];
export type Task = (typeof TASKS)[number];

export interface StartingPoint {
  key: string;
  industry: Industry;
  task: Task;
  icon: string;
}

export const STARTING_POINTS: readonly StartingPoint[] = [
  { key: 'pe_screen', industry: 'pe', task: 'assess', icon: 'filter_alt' },
  { key: 'pe_memo', industry: 'pe', task: 'decide', icon: 'request_quote' },
  { key: 'search_spec', industry: 'search', task: 'plan', icon: 'badge' },
  { key: 'search_short', industry: 'search', task: 'assess', icon: 'group' },
  { key: 'ops_sop', industry: 'ops', task: 'write', icon: 'checklist' },
  { key: 'ops_rollout', industry: 'ops', task: 'plan', icon: 'local_shipping' },
  { key: 'res_lit', industry: 'research', task: 'write', icon: 'menu_book' },
  { key: 'res_study', industry: 'research', task: 'plan', icon: 'science' },
  { key: 'fin_var', industry: 'finance', task: 'check', icon: 'query_stats' },
  { key: 'fin_board', industry: 'finance', task: 'brief', icon: 'summarize' },
  { key: 'prod_prd', industry: 'product', task: 'plan', icon: 'description' },
  { key: 'prod_feedback', industry: 'product', task: 'decide', icon: 'forum' },
];

/** The prepared samples, placed in an industry and a task so they sit beside the starting points. */
export const SAMPLE_PLACES: Record<ExampleKey, { industry: Industry; task: Task }> = {
  deal_screening: { industry: 'pe', task: 'assess' },
  investment_memo: { industry: 'pe', task: 'decide' },
  business_analysis: { industry: 'finance', task: 'check' },
  slide_deck: { industry: 'product', task: 'brief' },
  meeting_briefing: { industry: 'search', task: 'brief' },
  vendor_choice: { industry: 'ops', task: 'decide' },
  ops_plan: { industry: 'ops', task: 'plan' },
};

export type Grouping = 'industry' | 'task';

/** The starting points and samples under one industry or task, in catalogue order. */
export function pointsUnder(by: Grouping, value: Industry | Task): { points: StartingPoint[]; samples: ExampleKey[] } {
  const fits = (p: { industry: Industry; task: Task }) => (by === 'industry' ? p.industry === value : p.task === value);
  return {
    points: STARTING_POINTS.filter(fits),
    samples: (Object.keys(SAMPLE_PLACES) as ExampleKey[]).filter((k) => fits(SAMPLE_PLACES[k])),
  };
}

/** The stage names a starting point lists, as the dictionary gives them ("A, B, C"). */
export function stageNames(stages: string): string[] {
  return stages.split(/\s*,\s*/).map((s) => s.trim()).filter(Boolean);
}

/**
 * The words "Use this example" puts in the start box: the goal, then the stages as the setup reads stated
 * stages ("Use these stages: A, B, C."). `useStages` is the dictionary's own lead-in, so a goal in another
 * language keeps its words; the English one is what `stated-stages.ts` reads in any language's box.
 */
export function startText(goal: string, stages: string, useStages = 'Use these stages'): string {
  const names = stageNames(stages);
  const list = names.length ? `\n${useStages}: ${names.join(', ')}.` : '';
  return `${goal.trim()}${list}`;
}
