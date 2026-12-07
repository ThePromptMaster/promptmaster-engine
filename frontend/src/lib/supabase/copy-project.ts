import { createClient } from './client';
import { dbError } from './errors';

/**
 * Make a copy of a project and keep the original (31 Oct: "should it be more
 * like a copy thing rather than combining them so you have the original
 * project too as well kind of like the versions").
 *
 * The database copies every row in one transaction (`copy_project`,
 * 20261124000000_copy_project.sql) and says which stored files the copy's rows
 * now name; they are copied here, under the user's own storage policy. A file
 * that will not copy is named, not hidden: the copy is still made, and the
 * caller says which files it is missing.
 */

export interface CopyObject {
  bucket: string;
  from: string;
  to: string;
}

export interface ProjectCopy {
  projectId: string;
  /** Stored files the copy names but could not be copied. */
  missing: string[];
}

export async function copyProject(projectId: string): Promise<ProjectCopy> {
  const supabase = createClient();
  const { data, error, status } = await supabase.rpc('copy_project', { src: projectId });
  // As an Error that says why (L-464): postgrest's plain object was dropped by the page, which read only
  // "The copy could not be made." over the database's reason.
  if (error) throw dbError(error, status);
  const result = (data ?? {}) as { project_id?: string; objects?: CopyObject[] };
  if (!result.project_id) throw new Error('The copy could not be made.');
  const missing: string[] = [];
  for (const o of result.objects ?? []) {
    if (!o?.from || !o?.to || o.from === o.to) continue;
    const { error: copyError } = await supabase.storage.from(o.bucket).copy(o.from, o.to);
    if (copyError) missing.push(o.to.split('/').pop() ?? o.to);
  }
  return { projectId: result.project_id, missing };
}

const COPY_SUFFIX = /(\s\(copy\)(?:\s\(copy\))*)$/;

/** A title split into its base and the " (copy)" that copy_project appends, so the list can truncate the base and still show the suffix. */
export function copyTitle(title: string | null | undefined): { base: string; suffix: string } {
  const t = title ?? '';
  const m = COPY_SUFFIX.exec(t);
  return m ? { base: t.slice(0, m.index), suffix: m[1].trimStart() } : { base: t, suffix: '' };
}
