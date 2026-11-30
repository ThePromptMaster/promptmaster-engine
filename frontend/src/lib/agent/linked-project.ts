/**
 * A separate deliverable the user chose to keep apart, made by Go as its own project (L-369).
 *
 * 29 Nov, Sean's Pine Bell: Go asked how to add Jo's next-shift checklist without reopening the
 * approved handoff, and he chose "Write the checklist as a separate page, and leave the approved
 * handoff untouched". Go saved an identical handoff revision, then recorded "A person must create and
 * save the separate internal project … and link it to this one" as a task in the real world. The
 * acceptance test: "Create a separate, openable checklist from the approved handoff, link it back to
 * the originating requirement, and mark that requirement fulfilled once the checklist exists.
 * Preserve the approved handoff version."
 *
 * The user's choice is the instruction: nothing leaves the account, so Go makes it. The new project
 * is the one-stage quick workflow, its brief written from the question and the answer, the project
 * it came from linked as its [R1] (a copy of the approved text), and its first draft saved. The
 * project it came from records a fact naming it, which carries the requirement out.
 */
import { createClient } from '@/lib/supabase/client';
import { createArtifact, appendVersion } from '@/lib/supabase/versions';
import { createProject } from '@/lib/supabase/projects';
import { appendWorkflowEvent, getLatestTemplate } from '@/lib/supabase/workflow';
import { addReference } from '@/lib/supabase/references';
import { api } from '@/lib/api/client';
import { generationContent, generationRequest } from '@/lib/workflow/stage-requests';
import { projectState } from '@/lib/workflow/engine';
import type { ReferenceMaterial } from '@/lib/workflow/references';
import type { Project, ProjectFact } from '@/types/project';

/** Not planner-selectable: the project Go made because the user chose it (L-369). */
export const CREATE_LINKED_STEP = 'create_linked_project';

/** "As a separate page", "its own project", "a new project", "Use the new-project option". */
const SEPARATE =
  /\b(?:as\s+)?(?:a\s+)?separate\s+(?:internal\s+)?(?:page|project|document|record|checklist|file|deliverable)\b|\b(?:its|their)\s+own\s+(?:saved\s+)?(?:page|project|document|record)\b|\bnew[- ]project\b|\b(?:create|make|save|start)\s+(?:and\s+(?:save|link)\s+)?(?:a\s+)?(?:new|separate)\s+(?:internal\s+)?project\b/i;
/** An answer that turns the separate route down. */
const NOT_SEPARATE = /\b(?:don['’]?t|do\s+not|not|never|no)\s+(?:as\s+)?(?:a\s+)?(?:separate|new|its own)\b|\binstead of (?:a\s+)?(?:separate|new)\b/i;
/**
 * An answer that places the work in this document: "add it as a separate checklist after the handoff",
 * "inside the handoff, right after the main table" (Go's own options, 30 Nov production pass). A
 * section of the same record is not a project of its own.
 */
const IN_THIS_DOCUMENT = /\b(?:after|before|below|above|under|inside|within|into|at\s+the\s+(?:end|start|top|bottom)\s+of|to\s+the\s+end\s+of)\s+(?:the|this|that|it|its|my|our)\b(?!\s+(?:new|separate)\b)/i;

/** The user's answer chose to make the work its own project or page. */
export function choosesSeparateProject(answer: string): boolean {
  // "Its own project" or "a new project" is a project wherever it is said to sit.
  const ownProject = /\b(?:its|their)\s+own\s+(?:saved\s+)?project\b|\bnew[- ]project\b|\b(?:new|separate)\s+(?:internal\s+)?project\b/i.test(answer);
  return SEPARATE.test(answer) && !NOT_SEPARATE.test(answer) && (ownProject || !IN_THIS_DOCUMENT.test(answer));
}

/** "The next-shift checklist for Jo still needs to be written…" → "next-shift checklist for Jo". */
const STILL_NEEDED = /\b(?:the\s+)?([a-z][\w'’ -]{2,80}?)\s+(?:still\s+)?(?:needs|has|is\s+yet)\s+to\s+be\s+(?:written|created|made|added|drafted|produced)\b/i;
/** "…named Pine Bell — Next-shift checklist for Jo, with …". */
const NAMED = /\bnamed\s+["“']?([^"”'\n.,;]{3,120}?)["”']?(?:,|\.|;|\s+with\b|\s+and\b|$)/i;
/** "Separate next-shift checklist for Jo giving …" as a requirement. */
const SEPARATE_ITEM = /\bseparate\s+(?:internal\s+)?([a-z][\w'’ -]{2,80}?)(?:\s+(?:giving|with|for\s+the|that|showing|listing)\b|[.,;:]|$)/i;

export interface LinkedBrief {
  title: string;
  /** What the new project writes: "next-shift checklist for Jo". */
  deliverable: string;
  objective: string;
  constraints: string;
}

/**
 * The new project's brief, from the question Go asked, the user's answer, and the requirement it
 * carries out (an accepted requirement that names a separate deliverable). Null when no deliverable
 * can be named from them.
 */
export function linkedBrief(input: {
  project: Pick<Project, 'title' | 'constraints'>;
  question: string;
  answer: string;
  facts: readonly Pick<ProjectFact, 'statement' | 'kind' | 'retired_at'>[] | null | undefined;
  /** The record it is made from, as the user sees it: "Final handoff v3". */
  source: string;
}): LinkedBrief | null {
  const requirement = (input.facts ?? []).find((f) => !f.retired_at && SEPARATE_ITEM.test(f.statement))?.statement ?? '';
  const named = NAMED.exec(input.answer)?.[1]?.trim() ?? '';
  const needed = STILL_NEEDED.exec(input.question)?.[1]?.trim() ?? '';
  const fromRequirement = SEPARATE_ITEM.exec(requirement)?.[1]?.trim() ?? '';
  const deliverable = (needed || fromRequirement || named.replace(/^.*?[—–-]\s*/, '')).replace(/^(?:the|a|an)\s+/i, '');
  if (!deliverable) return null;
  const title = named || `${input.project.title.trim() || 'Untitled project'} — ${deliverable.charAt(0).toUpperCase()}${deliverable.slice(1)}`;
  const objective = [
    `Write the ${deliverable} as its own record, from [R1] (${input.project.title.trim() || 'the project it came from'}, ${input.source}).`,
    requirement ? `What it must give: ${requirement}` : '',
    'Use only what [R1] and this brief state; add nothing they do not.',
  ].filter(Boolean).join(' ');
  return { title: title.slice(0, 200), deliverable, objective, constraints: input.project.constraints ?? '' };
}

export interface LinkedProjectResult {
  projectId: string;
  title: string;
  /** The first draft saved, or null when the draft could not be written (the project still exists). */
  versionNumber: number | null;
}

/**
 * Make the project: quick workflow, the brief, [R1] linked to the project it came from (a copy taken
 * now, so the approved text it was made from is kept with it), and its first draft. Throws when the
 * project cannot be made; a failed draft leaves the project to draft itself when it is opened.
 */
export async function createLinkedProject(input: {
  from: Pick<Project, 'id' | 'user_id' | 'model' | 'mode' | 'folder_id' | 'language'>;
  brief: LinkedBrief;
  /** The material [R1] holds, for the first draft (the copy `addReference` saves is the same text). */
  source: ReferenceMaterial;
  signal?: AbortSignal;
}): Promise<LinkedProjectResult> {
  const template = await getLatestTemplate('quick');
  if (!template) throw new Error('The one-stage workflow could not be read.');
  const stage = template.stages[0];
  const created = await createProject(
    {
      title: input.brief.title, objective: input.brief.objective, constraints: input.brief.constraints,
      workflow: template.key, model: input.from.model, mode: input.from.mode,
      ...(input.from.folder_id ? { folder_id: input.from.folder_id } : {}),
      ...(input.from.language ? { language: input.from.language } : {}),
    },
    input.from.user_id
  );
  const { error } = await createClient().from('projects').update({ workflow_template_id: (template as { id?: string }).id, stage: stage?.id ?? '' }).eq('id', created.id);
  if (error) throw error;
  await appendWorkflowEvent(created.id, input.from.user_id, { type: 'project_created', stage_id: stage?.id ?? '' });
  await addReference(input.from.user_id, created.id, input.from.id);
  if (!stage) return { projectId: created.id, title: created.title, versionNumber: null };

  // The first draft, written now, so the record exists when it is opened.
  try {
    const project = { ...created, references: [{ ...input.source, referenceId: '', snapshotAt: new Date().toISOString() }], facts: [] } as unknown as Project;
    const state = projectState(template, [{ type: 'project_created', stage_id: stage.id, created_at: new Date().toISOString() } as never]);
    const res = await api.generateStageArtifact({ ...generationRequest(project, template, state, {}, stage, ''), web_access: 'off' }, input.signal);
    const content = generationContent(stage, res);
    if (!content.trim() || res.finish_reason === 'length') return { projectId: created.id, title: created.title, versionNumber: null };
    const artifact = await createArtifact(created.id, input.from.user_id, 'output', stage.label, stage.id);
    const saved = await appendVersion(artifact, {
      content, source_operation: 'agent_draft', model: res.model_used || input.from.model || '', mode: input.from.mode,
      instruction: input.brief.objective, change_summary: 'Drafted by Go from the project it was made from ([R1]).', finish_reason: res.finish_reason ?? null,
    });
    return { projectId: created.id, title: created.title, versionNumber: saved.version_number };
  } catch (e) {
    if ((e as Error)?.name === 'AbortError') throw e;
    return { projectId: created.id, title: created.title, versionNumber: null };
  }
}

/** The fact the project it came from keeps: what was made, where, and from which version. */
export function linkedFactStatement(result: LinkedProjectResult, deliverable: string, source: string): string {
  const what = deliverable.charAt(0).toUpperCase() + deliverable.slice(1);
  return `${what}: saved as its own project, "${result.title}"${result.versionNumber ? ` (v${result.versionNumber})` : ''}, made from ${source} and linked to it as [R1]; ${source} is left as it is.`;
}

/** The fact records work saved in another project: it changes nothing here, so it reopens nothing. */
export function recordsWorkElsewhere(f: Pick<ProjectFact, 'source_ref'>): boolean {
  return (f.source_ref as { via?: unknown } | null | undefined)?.via === LINKED_VIA;
}

/** How the fact says where it came from. */
export const LINKED_VIA = 'linked_project';
