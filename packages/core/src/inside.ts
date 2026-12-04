// Which boxes of a map have an inside worth drawing as a map of its own: decided by the code, never by a model. A box's
// function (the one it names, or the one its first cited line is in) is followed through the calls the code facts
// know of, a couple of calls deep, counting the other functions in the repo it reaches that aren't on the map already
// (small helpers don't count). Enough of them, or a long function of its own (its steps are inside it), and the box can
// open ("Go inside"). An area opens on what its boxes reach together. It is not a claim about the code, so it isn't
// part of `check()`.
import type { SymbolFact } from '@illuminate/facts';
import { checkEvidence, DEFAULT_LINE_WINDOW, sidesOf, type Side } from './check';
import type { CodeMap, MapNode } from './format';

/** What a box that can open reaches: how many functions, and the first few of them (`file#name`). */
export type Inside = { reach: number; functions: string[]; lines: number };

export type OpenableOptions = {
  /** How many functions not already on the map it must reach (default 3). */
  min?: number;
  /** How many calls deep to follow (default 2). */
  depth?: number;
  /** A function counts only if it is at least this many lines long (default 5): small helpers aren't steps. */
  lines?: number;
  /** A box whose own function is at least this long can open whatever it calls (default 40): its steps are inside it. */
  long?: number;
};

const fileOf = (symbol: string) => symbol.slice(0, symbol.indexOf('#'));
/** `outer.inner` belongs to `outer`, as the checker reads it. */
const within = (id: string, symbol: string) => id === symbol || id.startsWith(`${symbol}.`);
const isFunction = (s: SymbolFact) => s.kind !== 'property' && s.kind !== 'type';

/** The function a box is about: the one it names, or the innermost one around its first cited line that's found. */
function functionOf(side: Side, node: MapNode): string | null {
  if (node.symbol) return node.symbol;
  for (const e of node.evidence) {
    const c = checkEvidence(side.repo, e, DEFAULT_LINE_WINDOW);
    const text = side.repo.text(e.file);
    const facts = side.facts.get(e.file);
    if (!c.ok || c.foundAt === null || text === null || !facts) continue;
    const starts = [0];
    for (let i = 0; i < text.length; i++) if (text[i] === '\n') starts.push(i + 1);
    const lineOf = (offset: number) => {
      let lo = 0;
      let hi = starts.length - 1;
      while (lo < hi) {
        const mid = (lo + hi + 1) >> 1;
        if (starts[mid]! <= offset) lo = mid;
        else hi = mid - 1;
      }
      return lo + 1;
    };
    const line = c.foundAt;
    const around = facts.symbols
      .filter(isFunction)
      .map((s) => ({ id: s.id, from: lineOf(s.span.start), to: lineOf(Math.max(s.span.start, s.span.end - 1)) }))
      .filter((s) => s.from <= line && line <= s.to)
      .sort((a, b) => a.to - a.from - (b.to - b.from))[0];
    if (around) return around.id;
  }
  return null;
}

type Reach = { fn: string; reached: string[]; lines: number };

/**
 * For each box with a function: the functions its code reaches, a couple of calls deep, that no box on the map shows
 * (small helpers left out), and how long its own function is. Journeys and maps of a change have none; nor do proposals
 * or removed boxes, which have no code of their own to follow.
 */
function reachOf(map: CodeMap, root: string, options: OpenableOptions): Map<string, Reach> {
  const out = new Map<string, Reach>();
  const depth = options.depth ?? 2;
  if (map.view === 'journey' || map.since) return out;
  const { now } = sidesOf({}, root);
  const onMap = map.nodes.flatMap((n) => (n.symbol ? [n.symbol] : []));
  const minLines = options.lines ?? 5;
  /** How many lines a function of the repo is, or null when the facts know no such function. */
  const size = new Map<string, number | null>();
  const linesOf = (id: string): number | null => {
    if (!size.has(id)) {
      const file = fileOf(id);
      const sym = now.facts.get(file)?.symbols.find((s) => s.id === id && isFunction(s));
      const text = sym ? now.repo.text(file) : null;
      size.set(id, sym && text !== null ? text.slice(sym.span.start, sym.span.end).split('\n').length : null);
    }
    return size.get(id)!;
  };
  const known = (id: string) => linesOf(id) !== null;
  /** The repo functions a function calls (settled against the files it calls into). */
  const callees = (fn: string): string[] => {
    const file = fileOf(fn);
    const raw = (now.facts.get(file)?.calls ?? []).filter((c) => within(c.from, fn) && c.to.includes('#') && !c.to.startsWith('vendor:'));
    const files = [...new Set(raw.map((c) => fileOf(c.to)))];
    return now.facts.calls(file, files).filter((c) => within(c.from, fn) && c.to.includes('#')).map((c) => c.to);
  };

  for (const node of map.nodes) {
    if (node.proposed || node.removed) continue;
    const fn = functionOf(now, node);
    if (!fn) continue;
    const reached: string[] = [];
    const seen = new Set<string>([fn]);
    let frontier = [fn];
    for (let d = 0; d < depth && frontier.length; d++) {
      const next: string[] = [];
      for (const f of frontier) {
        for (const to of callees(f)) {
          if (seen.has(to) || within(to, fn) || !known(to)) continue;
          seen.add(to);
          next.push(to);
          // What another box already shows isn't inside this one, and isn't followed further.
          if (onMap.some((s) => within(to, s))) continue;
          if (linesOf(to)! >= minLines) reached.push(to);
        }
      }
      frontier = next.filter((to) => !onMap.some((s) => within(to, s)));
    }
    out.set(node.id, { fn, reached, lines: linesOf(fn) ?? 0 });
  }
  return out;
}

/** The boxes of a map that can open, by id. */
export function openable(map: CodeMap, root: string, options: OpenableOptions = {}): Record<string, Inside> {
  const min = options.min ?? 3;
  const out: Record<string, Inside> = {};
  for (const [id, r] of reachOf(map, root, options)) {
    if (r.reached.length >= min || r.lines >= (options.long ?? 40)) out[id] = { reach: r.reached.length, functions: r.reached.slice(0, 12), lines: r.lines };
  }
  return out;
}

/**
 * The areas of a map that can open, by id: an area of two or more boxes whose code, taken together, reaches enough that
 * no box shows (the same count as for one box). An area is a bigger thing to open than a box, so its boxes' own code
 * counts too: `functions` lists what they reach, `lines` how long their functions are together.
 */
export function openableAreas(map: CodeMap, root: string, options: OpenableOptions = {}): Record<string, Inside> {
  const min = options.min ?? 3;
  const reach = reachOf(map, root, options);
  const out: Record<string, Inside> = {};
  for (const area of map.areas) {
    const boxes = map.nodes.filter((n) => n.area === area.id && reach.has(n.id));
    if (boxes.length < 2) continue;
    const reached = [...new Set(boxes.flatMap((n) => reach.get(n.id)!.reached))];
    const lines = boxes.reduce((sum, n) => sum + reach.get(n.id)!.lines, 0);
    if (reached.length >= min || boxes.some((n) => reach.get(n.id)!.lines >= (options.long ?? 40))) out[area.id] = { reach: reached.length, functions: reached.slice(0, 12), lines };
  }
  return out;
}
