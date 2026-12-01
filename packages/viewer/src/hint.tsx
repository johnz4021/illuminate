// First-time hints: a small bubble pointing at a control people missed on their first maps (testers didn't notice the
// walkthrough, or the Before / After switch on a map of a change). Each hint is shown once, ever: it is remembered as
// seen as soon as it appears, and on that map it stays until the control is used or the bubble is closed. At most one
// is on screen: the walkthrough's comes first, on the first map of someone who has never taken one (it is how any map is
// read); the version switch's (a change or a proposal) shows once that is put away or the walkthrough has run.
import { useEffect, useState } from 'react';

export type HintId = 'walkthrough' | 'versions';
export const HINTS_KEY = 'illuminate-hints-seen';

// localStorage can be missing or refuse (private mode): then a hint simply shows again on a later visit.
const stored = (): string | null => {
  try { return localStorage.getItem(HINTS_KEY); } catch { return null; }
};
const store = (value: string) => {
  try { localStorage.setItem(HINTS_KEY, value); } catch { /* shown again next time */ }
};

/** The hints already shown, from what is stored (anything unreadable counts as none). */
export function seenHints(raw: string | null): HintId[] {
  if (!raw) return [];
  try {
    const v: unknown = JSON.parse(raw);
    return Array.isArray(v) ? v.filter((x): x is HintId => x === 'walkthrough' || x === 'versions') : [];
  } catch {
    return [];
  }
}

/** Whether hint `id` has been shown before. */
export const hintSeen = (id: HintId): boolean => seenHints(stored()).includes(id);

/**
 * Whether to show hint `id` on this map, and how to put it away. `wanted` says the map calls for it (it may become
 * true later, once the check report is in); the hint shows if it was never shown before.
 */
export function useHint(id: HintId, wanted: boolean): [boolean, () => void] {
  const [shown, setShown] = useState(false);
  useEffect(() => {
    if (!wanted || shown) return;
    const seen = seenHints(stored());
    if (seen.includes(id)) return;
    store(JSON.stringify([...seen, id]));
    setShown(true);
  }, [id, wanted, shown]);
  const [done, setDone] = useState(false);
  return [shown && !done, () => setDone(true)];
}

/** The bubble, placed by its parent (`.hint-up` sits above the control, `.hint-down` below it). */
export function Hint({ text, place, onClose }: { text: string; place: 'up' | 'down'; onClose: () => void }) {
  return (
    <div className={`hint hint-${place}`} role="note">
      <span>{text}</span>
      <button className="hint-close" aria-label="Close the hint" onClick={onClose}>×</button>
    </div>
  );
}
