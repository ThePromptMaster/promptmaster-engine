/**
 * Findings on other stages that ask about the same lines as the ones a user's answer decided (L-479). Pure.
 *
 * The client's Amber Compass (6 Dec): Go asked whether to cut "the hands of a woman who would walk out of here
 * with nothing and call it leaving. She did not want to be that woman getting onto the train." on Continuity i13
 * and Critique i8; the answer was "Yes, cut them". Final review i4 quoted the same lines and stayed open, and Go
 * asked again, stage by stage. A row whose own finding quotes the same wording as a decided row's finding is
 * answered by the same words of the user: decided the same way when nobody had, settled when it was carried.
 */
import { itemSchemaFor, parseItems } from '@/lib/workflow/stage-artifact';
import { findingText, quotedWording, sharesWording } from '@/lib/workflow/quoted-wording';
import type { StageArtifactBundle } from '@/lib/workflow/digest';
import type { StageDefinition, WorkflowTemplate } from '@/lib/workflow/types';

export interface SameWordingRow {
  stage: StageDefinition;
  id: string;
  /** Nobody decided it: it takes the same decision. Carried forward: it is settled by the answer. */
  action: 'decide' | 'settle';
}

/**
 * The open rows, on any stage with a table of findings, whose finding quotes the same wording as one of the
 * decided rows. Not a decided row itself, not one already settled or replaced, and not one decided otherwise.
 */
export function rowsQuotingSame(
  template: Pick<WorkflowTemplate, 'stages'>,
  bundles: Readonly<Record<string, Pick<StageArtifactBundle, 'versions'> | undefined>>,
  decided: readonly { stageId: string; id: string }[]
): SameWordingRow[] {
  const wording: string[] = [];
  for (const d of decided) {
    const stage = template.stages.find((s) => s.id === d.stageId);
    const row = stage ? parseItems(bundles[stage.id]?.versions.at(-1)?.content)?.find((i) => i.id === d.id) : undefined;
    if (stage && row) wording.push(...quotedWording(findingText(row, itemSchemaFor(stage))));
  }
  if (!wording.length) return [];
  const out: SameWordingRow[] = [];
  for (const stage of template.stages) {
    const items = parseItems(bundles[stage.id]?.versions.at(-1)?.content);
    if (!items) continue;
    const schema = itemSchemaFor(stage);
    if (!schema.statuses?.length) continue;
    for (const row of items) {
      if (decided.some((d) => d.stageId === stage.id && d.id === row.id)) continue;
      if (row.settled_by?.trim() || row.superseded_by?.trim()) continue;
      const status = (row.status ?? '').trim();
      if (status && status !== 'deferred') continue;
      if (!sharesWording(quotedWording(findingText(row, schema)), wording)) continue;
      out.push({ stage, id: row.id, action: status ? 'settle' : 'decide' });
    }
  }
  return out;
}
