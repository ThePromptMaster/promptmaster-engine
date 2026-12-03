/**
 * What Go carries into a repair of the deliverable, of the rows a review carried forward and what the
 * objective check found unmet (L-418). Pure.
 *
 * A finding the user deferred stays open work, listed as such, but is not Go's to fix: a client's The
 * Amber Compass (1 Dec) deferred a major Critique finding, and Go kept reopening Drafting, saving new
 * manuscript versions and reopening every review after it.
 */
export function rowsGoRepairs(
  details: readonly { text: string; source?: string }[],
  /** The carried rows as text, for a context with no row details. */
  carriedText: readonly string[],
  checkUnmet: readonly string[]
): string[] {
  const userDeferred = details.filter((r) => r.source === 'user').map((r) => r.text.slice(0, 80).toLowerCase());
  const deferredByUser = (text: string) => {
    const t = text.slice(0, 80).toLowerCase();
    return userDeferred.some((d) => t.includes(d.slice(0, 50)) || d.includes(t.slice(0, 50)));
  };
  return [
    ...(details.length ? details.filter((r) => r.source !== 'user').map((r) => r.text) : carriedText),
    ...checkUnmet.filter((u) => !deferredByUser(u)),
  ];
}
