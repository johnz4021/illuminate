// Which maps the person has taken the walkthrough of. Testers missed the walkthrough and read the map alone, which is
// harder (a pointer to it, once, didn't fix that); once they took it, it helped. So it starts by itself the first time
// a map opens here (its first stop, the overview, answers their question), and never again on that map: reopening a
// map, switching maps or coming back from home leaves it as it is. Kept in localStorage as a short list of map ids,
// newest last, capped so it can't grow forever.
export const TOURED_KEY = 'illuminate-toured';
export const TOURED_CAP = 100;

/** The stored list, or an empty one if it's missing or not a list of ids (someone edited it, an older format). */
export function parseToured(raw: string | null): string[] {
  if (!raw) return [];
  try {
    const v: unknown = JSON.parse(raw);
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

/** The list with this map added as the newest, dropping the oldest past the cap. */
export function withToured(list: readonly string[], mapId: string, cap = TOURED_CAP): string[] {
  return [...list.filter((x) => x !== mapId), mapId].slice(-cap);
}


/**
 * Whether the walkthrough starts by itself as this map opens: it has one, and it hasn't been taken here before. Not on
 * arriving through a box's inside, in or out (submap.ts): that movement has its own camera.
 */
export function startsTour(toured: readonly string[], mapId: string, stops: number, arriving: boolean): boolean {
  return stops > 0 && !arriving && !toured.includes(mapId);
}
