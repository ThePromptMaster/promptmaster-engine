'use client';

import { use, useEffect, useMemo, useState } from 'react';

import { MarkdownOutput } from '@/components/shared/markdown-output';
import { ProjectImagesProvider } from '@/components/shared/project-images';
import { toManuscriptMarkdown } from '@/lib/export/project-export';
import { getLatestTemplate, getTemplateById, listWorkflowEvents } from '@/lib/supabase/workflow';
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
  const loading = useProjectStore((s) => s.loading);
  const error = useProjectStore((s) => s.error);
  const loadProject = useProjectStore((s) => s.loadProject);
  const [template, setTemplate] = useState<WorkflowTemplate | null>(null);
  // The log, so the print view reads approvals as the page does (L-355); none is no reason not to print.
  const [events, setEvents] = useState<WorkflowEvent[]>([]);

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

  const markdown = useMemo(() => {
    if (!project || !template) return '';
    let state = initialState(template);
    try {
      state = projectState(template, events);
    } catch {
      // The status lines read approvals, not stage states: the initial state prints the same text.
    }
    return toManuscriptMarkdown({ project, template, state, events, stages, evaluations: {} });
  }, [project, template, stages, events]);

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
