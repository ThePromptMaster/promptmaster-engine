/**
 * Whether an approval given on one version stands for another (L-488). Pure.
 *
 * Until 9 Dec an approval stood for any later version with its exact text. A client's Larch run (8 Dec):
 * Version 3 was checked and approved, the project finished, then "record LW-24" was changed to "job LW-24"
 * as v4, and its check flagged the change. v3's words were put back as v5 (by hand) and as v7 (a suggested
 * fix kept). The checklist said 2 of 2, ordinary Finish opened, and the status line read "Written v5 ·
 * checked v4 · approved v3". "For a workflow that explicitly requires checking and approving the current
 * revision, the version stamps, checklist, and Finish decision should agree."
 *
 * So an approval carries only across versions that all kept the approved text: the same version, or an
 * identical save straight after it. Text that went away and came back is a new revision, checked and
 * approved as one.
 */
export interface TextVersion {
  id: string;
  content?: string | null;
}

export function approvalStandsOn(
  versions: readonly TextVersion[],
  approvedId: string | null | undefined,
  target: TextVersion | null | undefined
): boolean {
  if (!approvedId || !target) return false;
  if (approvedId === target.id) return true;
  const a = versions.findIndex((v) => v.id === approvedId);
  const b = versions.findIndex((v) => v.id === target.id);
  if (a < 0 || b < 0) return false;
  const text = versions[a].content ?? '';
  const [from, to] = a < b ? [a, b] : [b, a];
  return versions.slice(from, to + 1).every((v) => (v.content ?? '') === text);
}
