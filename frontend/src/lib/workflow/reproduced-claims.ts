/**
 * "Independently reproduced" said where the validation rows say otherwise is a finding (L-508).
 *
 * The client, 9–11 Dec (Aster Exact Threshold): the narrative said the threshold was independently reproduced while
 * every Validation row read "Supported by prior evidence". Read in code: the rows' statuses are the record, and a
 * sentence claiming more than they hold is flagged on the row or the text that says it.
 */
import type { AuditFinding } from '@/types';
import { itemSchemaFor, parseItems, rendererHoldsItems, type StageItem } from '@/lib/workflow/stage-artifact';
import type { StageArtifactBundle } from '@/lib/workflow/digest';
import type { WorkflowTemplate } from '@/lib/workflow/types';

export const STATUS_WORD_DIFFERS = 'Status word differs from the record';

const REPRODUCED = 'independently_reproduced';
const SAYS = /\b(?:independently\s+(?:reproduced|re-?(?:ran|run|computed|calculated|verified))|reproduced\s+independently)\b/gi;
const NEGATED = /\b(?:not|never|no|nor|without|cannot|could not|wasn't|weren't|isn't|aren't|hasn't|haven't)\b[^.;\n]{0,25}$/i;

/** Whether `text` claims, without negating it, that something was independently reproduced. */
export function saysReproduced(text: string): string | null {
  for (const m of text.matchAll(SAYS)) {
    const before = text.slice(Math.max(0, (m.index ?? 0) - 40), m.index ?? 0);
    if (NEGATED.test(before)) continue;
    const start = Math.max(text.lastIndexOf('.', m.index ?? 0) + 1, text.lastIndexOf('\n', m.index ?? 0) + 1, 0);
    const end = [text.indexOf('.', (m.index ?? 0) + m[0].length), text.indexOf('\n', (m.index ?? 0) + m[0].length)].filter((i) => i >= 0);
    return text.slice(start, end.length ? Math.min(...end) + 1 : undefined).trim().slice(0, 240);
  }
  return null;
}

function statusLabel(schema: ReturnType<typeof itemSchemaFor>, item: StageItem): string {
  return schema.statuses?.find((s) => s.value === item.status)?.label ?? (item.status || 'undecided');
}

export function reproducedClaimFindings(
  template: Pick<WorkflowTemplate, 'stages'>,
  bundles: Record<string, StageArtifactBundle>,
  stageId: string,
  content: string
): AuditFinding[] {
  const at = template.stages.findIndex((s) => s.id === stageId);
  const stage = template.stages[at];
  if (!stage) return [];
  const own = itemSchemaFor(stage);
  const isValidation = (s: typeof stage) => rendererHoldsItems(s.renderer) && (itemSchemaFor(s).statuses ?? []).some((o) => o.value === REPRODUCED);
  if (isValidation(stage)) {
    const rows = parseItems(content) ?? [];
    return rows
      .filter((r) => r.status !== REPRODUCED)
      .flatMap((r) => {
        const said = saysReproduced(own.fields.map((f) => r[f.key] ?? '').join('\n'));
        return said ? [{ row: r, said }] : [];
      })
      .slice(0, 4)
      .map(({ row, said }, i) => ({
        id: `reproduced-row-${i + 1}`,
        category: STATUS_WORD_DIFFERS,
        summary: `Row ${row.id} says "${said}" but its status is ${statusLabel(own, row)}.`,
        suggested_change: `Make the row's words match its status, ${statusLabel(own, row)}, or record a run that re-ran it.`,
      }));
  }
  const said = saysReproduced(content);
  if (!said) return [];
  const validation = template.stages.slice(0, at).filter(isValidation).at(-1);
  const head = validation ? bundles[validation.id]?.versions.at(-1) : undefined;
  const rows = head ? parseItems(head.content) ?? [] : [];
  if (!validation || !head || !rows.length || rows.some((r) => r.status === REPRODUCED)) return [];
  const schema = itemSchemaFor(validation);
  const counts = new Map<string, number>();
  for (const r of rows) counts.set(statusLabel(schema, r), (counts.get(statusLabel(schema, r)) ?? 0) + 1);
  const label = validation.short_label || validation.label;
  return [{
    id: 'reproduced-text-1',
    category: STATUS_WORD_DIFFERS,
    summary: `Says "${said}", but ${label} v${head.version_number} records no result as independently reproduced (${[...counts].map(([k, n]) => `${k} ×${n}`).join(', ')}).`,
    suggested_change: `Describe each result as ${label} v${head.version_number} records it.`,
  }];
}
