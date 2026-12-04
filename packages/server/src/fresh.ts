// Whether a saved map can still be offered as the one that covers a question. Claude only names the map; this decides,
// with no model: a map that no longer matches the code, or whose code changed since it was drawn, is left out, and the
// suggestion becomes a new map instead (its question and title are already there).
import { check } from '@illuminate/core';
import { changedSince } from './git';
import type { StoredMap } from './store';

/**
 * True when every claim on the map still checks out and none of the files it cites changed since the commit it was
 * made at (uncommitted work counts as a change). A change can add a step the map doesn't show even when everything on
 * it still checks out. A map without a commit can't be shown to be current, so it isn't.
 */
export function stillCurrent(root: string, stored: StoredMap): boolean {
  if (!stored.meta.commit) return false;
  if (check(stored.map, root).summary.unconfirmed > 0) return false;
  const changed = changedSince(root, stored.meta.commit);
  if (!changed) return false;
  const cited = [...stored.map.nodes, ...stored.map.edges].flatMap((x) => x.evidence.map((e) => e.file));
  return !cited.some((f) => changed.has(f));
}
