// Chapters: a long area map wrapped onto rows, like lines of text, so it uses the height of the screen as well as its
// width. The areas keep the order the left-to-right layout gives them, and a row only ever breaks between two areas.
// Each row is laid out and routed on its own (by the caller's routed layout), and the arrows that go from one row to
// another are routed here: in straight runs around the boxes and area titles, through the gaps between rows and areas,
// each with its own spot on its boxes and its own lane, kept off the runs other arrows already use. One more candidate
// for `chooseLayout`, scored like the others, so a map only gets chapters when they read better.
import type { Box, Layout, Point, Route } from './layout';
import type { CodeMap } from './types';

type Link = { id: string; from: string; to: string };
type ExtraEdge = Link;
type RowLayout = (map: CodeMap, extra: readonly ExtraEdge[]) => Promise<Layout>;

/** A laptop's map area, the same one the scorer measures against. */
const SCREEN = { w: 1400, h: 620 };
/** Between two areas in a row. */
const GAP_X = 72;
/** Between two rows, before lanes for arrows widen it. */
const GUTTER = 56;
/** Between two arrows running side by side. */
const LANE = 14;
/** How far an arrow keeps from a box or an area's title. */
const CLEAR = 10;
/** An arrow's first and last straight bit, out of its box. */
const STUB = CLEAR + 4;
/** What a turn costs, in pixels of length. */
const TURN = 60;
/** Leaving or arriving by a box's side, when the row is above or below. */
const SIDE = 150;
/** Per pixel run inside an area that neither end is in. */
const AREA = 2;
/** Crossing an arrow already there. */
const CROSS = 120;
/** Running along an arrow already there (per pixel, plus once). */
const ALONG = 20;
const ALONG_ONCE = 1000;
/** Where on a box's top or bottom an arrow may meet it, and what each spot costs (the middle is best). */
const SPOTS: [number, number][] = [[0.5, 0], [0.3, 8], [0.7, 8], [0.15, 16], [0.85, 16]];

type Seg = { x0: number; y0: number; x1: number; y1: number };
type End = { p: Point; dir: [number, number]; cost: number };

const seg = (a: Point, b: Point): Seg => ({ x0: Math.min(a[0], b[0]), y0: Math.min(a[1], b[1]), x1: Math.max(a[0], b[0]), y1: Math.max(a[1], b[1]) });
const flat = (s: Seg) => s.y0 === s.y1;
const segsOf = (pts: readonly Point[]): Seg[] => pts.slice(1).map((p, i) => seg(pts[i]!, p));

/** A small binary heap of [cost, key], cheapest first. */
class Heap {
  private items: [number, number][] = [];
  get size() { return this.items.length; }
  push(item: [number, number]) {
    const a = this.items;
    a.push(item);
    for (let i = a.length - 1; i > 0; ) {
      const up = (i - 1) >> 1;
      if (a[up]![0] <= a[i]![0]) break;
      [a[up], a[i]] = [a[i]!, a[up]!];
      i = up;
    }
  }
  pop(): [number, number] {
    const a = this.items;
    const top = a[0]!;
    const last = a.pop()!;
    if (a.length) {
      a[0] = last;
      for (let i = 0; ; ) {
        const l = 2 * i + 1, r = l + 1;
        let m = i;
        if (l < a.length && a[l]![0] < a[m]![0]) m = l;
        if (r < a.length && a[r]![0] < a[m]![0]) m = r;
        if (m === i) break;
        [a[m], a[i]] = [a[i]!, a[m]!];
        i = m;
      }
    }
    return top;
  }
}

const DIRS: [number, number][] = [[1, 0], [-1, 0], [0, 1], [0, -1]];
const dirIndex = (v: [number, number]) => DIRS.findIndex(([a, b]) => a === v[0] && b === v[1]);

/**
 * The cheapest path in straight runs from one of `starts` to one of `goals`, on a grid of the lines along the blocks'
 * edges (kept `CLEAR` away) and the lanes given. Costs: length, turns, crossing or running along arrows in `used`, and
 * running through `foreign` areas. Null when no path gets through.
 */
export function routeAround(starts: End[], goals: End[], blocks: readonly Box[], used: readonly Seg[], lanesX: readonly number[], lanesY: readonly number[], foreign: readonly Box[]): Point[] | null {
  const cost = (s: Seg) => {
    let c = 0;
    for (const a of foreign) {
      const ox = Math.min(s.x1, a.x + a.w) - Math.max(s.x0, a.x);
      const oy = Math.min(s.y1, a.y + a.h) - Math.max(s.y0, a.y);
      if (ox >= 0 && oy >= 0) c += AREA * Math.max(ox, oy);
    }
    for (const u of used) {
      if (flat(s) && flat(u) && Math.abs(s.y0 - u.y0) < LANE - 1) {
        const o = Math.min(s.x1, u.x1) - Math.max(s.x0, u.x0);
        if (o > 0) c += ALONG_ONCE + o * ALONG;
      } else if (!flat(s) && !flat(u) && Math.abs(s.x0 - u.x0) < LANE - 1) {
        const o = Math.min(s.y1, u.y1) - Math.max(s.y0, u.y0);
        if (o > 0) c += ALONG_ONCE + o * ALONG;
      } else if (flat(s) !== flat(u)) {
        const [h, v] = flat(s) ? [s, u] : [u, s];
        if (v.x0 > h.x0 && v.x0 < h.x1 && h.y0 > v.y0 && h.y0 < v.y1) c += CROSS;
      }
    }
    return c;
  };
  const out = (e: End): Point => [e.p[0] + e.dir[0] * STUB, e.p[1] + e.dir[1] * STUB];
  const into = (e: End): Point => [e.p[0] - e.dir[0] * STUB, e.p[1] - e.dir[1] * STUB];
  const X = [...new Set([...starts.map((e) => out(e)[0]), ...goals.map((e) => into(e)[0]), ...lanesX, ...blocks.flatMap((b) => [b.x - CLEAR, b.x + b.w + CLEAR])])].sort((a, b) => a - b);
  const Y = [...new Set([...starts.map((e) => out(e)[1]), ...goals.map((e) => into(e)[1]), ...lanesY, ...blocks.flatMap((b) => [b.y - CLEAR, b.y + b.h + CLEAR])])].sort((a, b) => a - b);
  const xi = new Map(X.map((x, i) => [x, i]));
  const yi = new Map(Y.map((y, i) => [y, i]));
  const blocked = (x: number, y: number) => blocks.some((b) => x > b.x - CLEAR + 0.5 && x < b.x + b.w + CLEAR - 0.5 && y > b.y - CLEAR + 0.5 && y < b.y + b.h + CLEAR - 0.5);
  const cuts = (s: Seg) => blocks.some((b) => s.x0 < b.x + b.w + CLEAR - 0.5 && s.x1 > b.x - CLEAR + 0.5 && s.y0 < b.y + b.h + CLEAR - 0.5 && s.y1 > b.y - CLEAR + 0.5);
  const cell = (i: number, j: number) => i * Y.length + j;
  const key = (i: number, j: number, d: number) => cell(i, j) * 4 + d;

  const dist = new Map<number, number>();
  const prev = new Map<number, number>();
  const startAt = new Map<number, End>();
  const open = new Heap();
  for (const e of starts) {
    const [x, y] = out(e);
    const k = key(xi.get(x)!, yi.get(y)!, dirIndex(e.dir));
    const c = e.cost + cost(seg(e.p, [x, y]));
    if (c < (dist.get(k) ?? Infinity)) {
      dist.set(k, c);
      startAt.set(k, e);
      open.push([c, k]);
    }
  }
  const goalAt = new Map<number, End & { extra: number }>();
  for (const e of goals) {
    const at = into(e);
    const k = cell(xi.get(at[0])!, yi.get(at[1])!);
    const extra = e.cost + cost(seg(at, e.p));
    if (extra < (goalAt.get(k)?.extra ?? Infinity)) goalAt.set(k, { ...e, extra });
  }
  let found = -1;
  let foundGoal: End | null = null;
  let best = Infinity;
  while (open.size) {
    const [c, k] = open.pop();
    if (c > (dist.get(k) ?? Infinity)) continue;
    if (c >= best) break;
    const d = k % 4;
    const ij = (k - d) / 4;
    const i = Math.floor(ij / Y.length);
    const j = ij % Y.length;
    const g = goalAt.get(ij);
    if (g) {
      const fin = c + g.extra + (DIRS[d]![0] === g.dir[0] && DIRS[d]![1] === g.dir[1] ? 0 : TURN);
      if (fin < best) [best, found, foundGoal] = [fin, k, g];
    }
    for (let nd = 0; nd < 4; nd++) {
      const [dx, dy] = DIRS[nd]!;
      if (dx === -DIRS[d]![0] && dy === -DIRS[d]![1]) continue;
      const ni = i + dx;
      const nj = j + dy;
      if (ni < 0 || nj < 0 || ni >= X.length || nj >= Y.length) continue;
      const a: Point = [X[i]!, Y[j]!];
      const b: Point = [X[ni]!, Y[nj]!];
      if (blocked(b[0], b[1]) && !goalAt.has(cell(ni, nj))) continue;
      const s = seg(a, b);
      if (cuts(s)) continue;
      const nc = c + Math.abs(b[0] - a[0]) + Math.abs(b[1] - a[1]) + (nd !== d ? TURN : 0) + cost(s);
      const nk = key(ni, nj, nd);
      if (nc < (dist.get(nk) ?? Infinity)) {
        dist.set(nk, nc);
        prev.set(nk, k);
        open.push([nc, nk]);
      }
    }
  }
  if (found < 0 || !foundGoal) return null;
  const pts: Point[] = [];
  let first = found;
  for (let k: number | undefined = found; k !== undefined; k = prev.get(k)) {
    const ij = (k - (k % 4)) / 4;
    pts.unshift([X[Math.floor(ij / Y.length)]!, Y[ij % Y.length]!]);
    first = k;
  }
  const all: Point[] = [startAt.get(first)!.p, ...pts, foundGoal.p];
  // Only the corners: points in the middle of a straight run go.
  return all.filter((q, n) => {
    if (n === 0 || n === all.length - 1) return true;
    const [p, r] = [all[n - 1]!, all[n + 1]!];
    return !((p[0] === q[0] && q[0] === r[0]) || (p[1] === q[1] && q[1] === r[1]));
  });
}

/** Areas cut onto rows, in order, breaking only between areas: the cut that shrinks least on a laptop (fewer rows on a tie). */
export function packRows(order: readonly string[], size: (id: string) => { w: number; h: number }): string[][] {
  const pack = (limit: number) => {
    const rows: string[][] = [[]];
    let x = 0;
    for (const id of order) {
      const w = size(id).w;
      if (rows[rows.length - 1]!.length && x + GAP_X + w > limit) {
        rows.push([]);
        x = 0;
      }
      x += (rows[rows.length - 1]!.length ? GAP_X : 0) + w;
      rows[rows.length - 1]!.push(id);
    }
    return rows;
  };
  const rowW = (r: string[]) => r.reduce((s, id) => s + size(id).w, 0) + GAP_X * (r.length - 1);
  const total = rowW([...order]);
  let best: { rows: string[][]; scale: number } | null = null;
  for (let limit = Math.max(...order.map((id) => size(id).w)); limit <= total + 1; limit += 40) {
    const rows = pack(limit);
    const w = Math.max(...rows.map(rowW));
    const h = rows.reduce((s, r) => s + Math.max(...r.map((id) => size(id).h)), 0) + (GUTTER + 30) * (rows.length - 1);
    const scale = Math.min(SCREEN.w / w, SCREEN.h / h, 1);
    if (!best || scale > best.scale + 0.01 || (Math.abs(scale - best.scale) <= 0.01 && rows.length < best.rows.length)) best = { rows, scale };
  }
  return best?.rows ?? [[...order]];
}

/**
 * The map in chapters, from its left-to-right routed layout (`across`), laying each row out with `layoutRow`. Null when
 * the map fits best on one row: then it is the left-to-right layout already.
 */
export async function layoutChapters(map: CodeMap, all: readonly Link[], extra: readonly ExtraEdge[], across: Layout, layoutRow: RowLayout): Promise<Layout | null> {
  const order = Object.entries(across.areas).sort(([, a], [, b]) => a.x - b.x || a.y - b.y).map(([id]) => id);
  if (order.length < 2) return null;
  const rows = packRows(order, (id) => across.areas[id]!);
  if (rows.length < 2) return null;

  const areaOf = new Map(map.nodes.map((n) => [n.id, n.area]));
  const rowOfArea = new Map(rows.flatMap((r, i) => r.map((id) => [id, i] as const)));
  const rowOf = (node: string) => rowOfArea.get(areaOf.get(node) ?? '') ?? 0;

  const laid: Layout[] = [];
  for (const r of rows) {
    const inRow = new Set(map.nodes.filter((n) => r.includes(n.area)).map((n) => n.id));
    const has = (l: { from: string; to: string }) => inRow.has(l.from) && inRow.has(l.to);
    const sub: CodeMap = {
      ...map,
      areas: map.areas.filter((a) => r.includes(a.id)),
      nodes: map.nodes.filter((n) => inRow.has(n.id)),
      edges: map.edges.filter(has),
      absences: map.absences.filter((a) => !a.between || has(a.between)),
    };
    // Two areas next to each other in a row with no arrow from one to the other would be stacked; a link the row
    // doesn't draw keeps them side by side, in order.
    const chain: ExtraEdge[] = [];
    for (let k = 1; k < r.length; k++) {
      const [left, right] = [r[k - 1]!, r[k]!];
      if (all.some((l) => areaOf.get(l.from) === left && areaOf.get(l.to) === right)) continue;
      const by = (id: string) => across.nodes[id]?.x ?? 0;
      const last = map.nodes.filter((n) => n.area === left).sort((a, b) => by(b.id) - by(a.id))[0];
      const first = map.nodes.filter((n) => n.area === right).sort((a, b) => by(a.id) - by(b.id))[0];
      if (last && first) chain.push({ id: `chapters-chain-${k}`, from: last.id, to: first.id });
    }
    const l = await layoutRow(sub, [...extra.filter(has), ...chain]);
    for (const c of chain) delete l.routes?.[`x:${c.id}`];
    laid.push(l);
  }

  // Rows one under the other; the gap below a row widens with the arrows that pass through it.
  const wrapping = all.filter((l) => rowOf(l.from) !== rowOf(l.to));
  const areas: Record<string, Box> = {};
  const nodes: Record<string, Box> = {};
  const routes: Record<string, Route> = {};
  const lanesY: number[] = [];
  let y = 0;
  laid.forEach((l, i) => {
    for (const [id, a] of Object.entries(l.areas)) areas[id] = { ...a, y: a.y + y };
    Object.assign(nodes, l.nodes);
    for (const [id, r] of Object.entries(l.routes ?? {})) {
      routes[id] = { ...r, points: r.points.map(([px, py]) => [px, py + y] as Point), ...(r.at ? { at: [r.at[0], r.at[1] + y] as Point } : {}) };
    }
    const through = Math.max(1, wrapping.filter((c) => Math.min(rowOf(c.from), rowOf(c.to)) <= i && Math.max(rowOf(c.from), rowOf(c.to)) > i).length);
    const gap = GUTTER + (through - 1) * LANE;
    const top = y + l.height;
    for (let k = -1; k <= through; k++) lanesY.push(top + GUTTER / 2 + k * LANE);
    y += l.height + gap;
  });

  const at = (id: string): Box => {
    const a = areas[areaOf.get(id) ?? '']!;
    const b = nodes[id]!;
    return { x: a.x + b.x, y: a.y + b.y, w: b.w, h: b.h };
  };
  const titles = map.areas.flatMap((a) => {
    const b = areas[a.id];
    return b ? [{ x: b.x + 8, y: b.y + 6, w: Math.min(b.w - 16, a.label.length * 7 + 16), h: 26 }] : [];
  });
  const blocks = [...Object.keys(nodes).map(at), ...titles];
  const width = Math.max(...Object.values(areas).map((a) => a.x + a.w));
  // Lanes down both sides of the map and down the gaps beside each area.
  const lanesX: number[] = [];
  for (let k = -2; k <= 2; k++) {
    lanesX.push(-24 + k * LANE, width + 24 + k * LANE);
    for (const a of Object.values(areas)) lanesX.push(a.x - GAP_X / 2 + k * LANE, a.x + a.w + GAP_X / 2 + k * LANE);
  }
  const used = Object.values(routes).flatMap((r) => segsOf(r.points));

  // Arrows to the next row first, and the shortest of those first, so the simplest get the straightest ways.
  const span = (l: Link) => Math.abs(rowOf(l.to) - rowOf(l.from));
  const across2 = (l: Link) => Math.abs(at(l.from).x - at(l.to).x);
  for (const l of [...wrapping].sort((a, b) => span(a) - span(b) || across2(a) - across2(b) || (a.id < b.id ? -1 : 1))) {
    const s = at(l.from);
    const t = at(l.to);
    const down = rowOf(l.to) > rowOf(l.from);
    const starts: End[] = [
      ...SPOTS.map(([f, c]): End => ({ p: [s.x + s.w * f, down ? s.y + s.h : s.y], dir: [0, down ? 1 : -1], cost: c })),
      { p: [s.x, s.y + s.h / 2], dir: [-1, 0], cost: SIDE },
      { p: [s.x + s.w, s.y + s.h / 2], dir: [1, 0], cost: SIDE },
    ];
    const goals: End[] = [
      ...SPOTS.map(([f, c]): End => ({ p: [t.x + t.w * f, down ? t.y : t.y + t.h], dir: [0, down ? 1 : -1], cost: c })),
      { p: [t.x, t.y + t.h / 2], dir: [1, 0], cost: SIDE },
      { p: [t.x + t.w, t.y + t.h / 2], dir: [-1, 0], cost: SIDE },
    ];
    const foreign = Object.entries(areas).filter(([id]) => id !== areaOf.get(l.from) && id !== areaOf.get(l.to)).map(([, a]) => a);
    const pts = routeAround(starts, goals, blocks, used, lanesX, lanesY, foreign);
    if (!pts) continue; // drawn the usual way, as a curve between the two boxes
    used.push(...segsOf(pts));
    // The label goes on the longest run, a level one if there is a fair one.
    let label = 0;
    let longest = -1;
    for (let i = 1; i < pts.length; i++) {
      const level = pts[i]![1] === pts[i - 1]![1];
      const d = Math.abs(pts[i]![0] - pts[i - 1]![0]) + Math.abs(pts[i]![1] - pts[i - 1]![1]);
      if ((level ? d : d / 3) > longest) [longest, label] = [level ? d : d / 3, i - 1];
    }
    const [p, q] = [pts[label]!, pts[label + 1]!];
    routes[l.id] = { points: pts, label, at: [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2] };
  }
  const boxes = Object.values(areas);
  return { areas, nodes, routes, width: Math.max(...boxes.map((a) => a.x + a.w)), height: Math.max(...boxes.map((a) => a.y + a.h)) };
}
