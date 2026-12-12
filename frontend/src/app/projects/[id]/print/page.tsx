'use client';

import { effectiveTemplate } from '@/lib/workflow/added-stages';
import { withApprovalsLeftToGo } from '@/lib/workflow/left-to-go-approvals';
import { use, useEffect, useMemo, useState } from 'react';

import { MarkdownOutput } from '@/components/shared/markdown-output';
import { ProjectImagesProvider } from '@/components/shared/project-images';
import { chosenStageDocument, toManuscriptMarkdown } from '@/lib/export/project-export';
import { exportParts, outwardParts, withInternalNote } from '@/lib/export/parts';
import { deliverableDocument } from '@/lib/workflow/deliverable';
import { getLatestTemplate, getTemplateById, listWorkflowEvents } from '@/lib/supabase/workflow';
import { readVersionsOf } from '@/lib/supabase/versions';
import { initialState, projectState } from '@/lib/workflow/engine';
import type { WorkflowEvent, WorkflowTemplate } from '@/lib/workflow/types';
import { useProjectStore } from '@/stores/project-store';
import { useT } from '@/lib/i18n/i18n-provider';

/**
 * The manuscript alone, on a page made to print (C4): the browser's own
 * "Save as PDF" is the PDF export. Each chapter starts a new page; the
 * button and the app chrome do not print.
 */
export default function PrintPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const t = useT();
  const project = useProjectStore((s) => s.project);
  const files = useProjectStore((s) => s.files);
  const stages = useProjectStore((s) => s.stages);
  // The checks the page holds, the version each standing approval was given on among them: without them every
  // approval printed "given without a check" (L-519, a client's Oak Hall v10, 10 Dec).
  const evaluations = useProjectStore((s) => s.evaluations);
  const loading = useProjectStore((s) => s.loading);
  const error = useProjectStore((s) => s.error);
  const loadProject = useProjectStore((s) => s.loadProject);
  const [pinned, setTemplate] = useState<WorkflowTemplate | null>(null);
  // The log, so the print view reads approvals as the page does (L-355); none is no reason not to print.
  const [events, setEvents] = useState<WorkflowEvent[]>([]);
  // What each stage's versions read, so the print names the version it was made from (L-493).
  const [reads, setReads] = useState<Record<string, { stage: string; id: string; number: number }[]>>({});
  const versionIds = useMemo(() => Object.values(stages ?? {}).flatMap((b) => (b?.versions ?? []).slice(-10).map((v) => v.id)).sort().join(','), [stages]);
  useEffect(() => {
    if (!versionIds) return;
    Promise.resolve().then(() => readVersionsOf(versionIds.split(','))).then(setReads).catch(() => setReads({}));
  }, [versionIds]);

  useEffect(() => {
    void loadProject(id);
    listWorkflowEvents(id).then(setEvents).catch(() => setEvents([]));
  }, [id, loadProject]);

  useEffect(() => {
    if (!project) return;
    const load = project.workflow_template_id ? getTemplateById(project.workflow_template_id) : getLatestTemplate(project.workflow);
    load.then(setTemplate).catch(() => setTemplate(null));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [project?.workflow_template_id, project?.workflow]);

  const printView = useMemo((): { text: string; part: string | null } => {
    if (!project || !pinned) return { text: '', part: null };
    // The workflow as the project runs it, stages added at the user's request in place (L-402): the
    // pinned version alone printed Oak Hall without its Lender clearance.
    const template = withApprovalsLeftToGo(effectiveTemplate(pinned, events), events);
    let state = initialState(template);
    try {
      state = projectState(template, events);
    } catch {
      // The status lines read approvals, not stage states: the initial state prints the same text.
    }
    // A version chosen on the page prints in place of the current one, and the print says so (L-382).
    const q = typeof window === 'undefined' ? null : new URLSearchParams(window.location.search);
    const chosenStage = q?.get('stage') ?? '';
    const chosenV = Number(q?.get('v'));
    const own = chosenStage ? stages[chosenStage] : undefined;
    const printed = own && chosenV && own.versions.some((v) => v.version_number === chosenV)
      ? { ...stages, [chosenStage]: { ...own, versions: own.versions.filter((v) => v.version_number <= chosenV), latest_version: own.versions.at(-1)?.version_number } }
      : stages;
    const note = printed !== stages && own
      ? `_Printed: ${template.stages.find((x) => x.id === chosenStage)?.label ?? chosenStage} v${chosenV}, the version chosen; v${own.versions.at(-1)?.version_number} is current._\n\n`
      : '';
    const bundle = { project, template, state, events, stages: printed, evaluations: evaluations ?? {}, origin: typeof window === 'undefined' ? undefined : window.location.origin, reads };
    // One part alone, as its reader gets it (L-434): its body, no title, label, note or status line.
    const parts = exportParts(deliverableDocument(template, printed as Parameters<typeof deliverableDocument>[1])?.text);
    const partAt = q?.get('part');
    const part = partAt !== null && partAt !== undefined ? outwardParts(parts).find((p) => String(p.index) === partAt) : undefined;
    if (part) return { text: part.body, part: part.label };
    // A chosen stage the document does not hold prints itself, so the body is what the note names (L-415).
    const doc = withInternalNote((printed !== stages && chosenStageDocument(bundle, chosenStage)) || toManuscriptMarkdown(bundle), parts);
    return { text: doc && note ? doc.replace(/^(# [^\n]*\n\n)(_Internal record[^\n]*\n\n)?/, `$1$2${note}`) : doc, part: null as string | null };
  }, [project, pinned, stages, events, reads, evaluations]);
  const markdown = printView.text;

  if (loading || (!project && !error)) return <p className="p-8 text-body">{t('print.loading')}</p>;
  if (error || !project) return <p className="p-8 text-body">{t('print.notFound')}</p>;

  return (
    <main className="mx-auto max-w-[720px] px-6 py-10 print:max-w-none print:px-0 print:py-0">
      {/* The app's own header would print above the title; only the manuscript prints. */}
      <style>{`@media print { header, button, .print-hide { display: none } article h2 { break-before: page } @page { margin: 2cm } }`}</style>
      <div className="print-hide mb-6 flex flex-wrap items-center gap-3">
        <button
          onClick={() => window.print()}
          className="rounded-lg bg-[var(--pm-primary)] px-4 py-2 text-title text-[var(--on-primary)]"
        >
          {t('print.print')}
        </button>
        <span className="text-label text-[var(--on-surface-variant)]">{t('print.hint')}</span>
        {printView.part && (
          <span data-print-part className="w-full text-label text-[var(--on-surface-variant)]">{t('print.partOnly', { label: printView.part })}</span>
        )}
      </div>
      {markdown ? (
        <ProjectImagesProvider files={files}>
          <MarkdownOutput content={markdown} />
        </ProjectImagesProvider>
      ) : (
        <p className="text-body text-[var(--on-surface-variant)]">{t('print.empty')}</p>
      )}
    </main>
  );
}
