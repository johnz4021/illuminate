// How hard a laid-out map is to read, measured on the arrows as the map draws them (paths.ts) and the labels as they
// get placed (labels.ts). Used to choose between candidate layouts (`layoutMap`). Pure geometry: the same map and layout
// always score the same. Lower is better.
import { placeLabels, type LabelInput, type Rect } from './labels';
import { labelWidth, type Layout } from './layout';
import { boxAt, linkGeometry, type Link } from './paths';
import type { CodeMap } from './types';

type P = { x: number; y: number };

/** What makes a laid-out map hard to read, and the score that weighs them. */
export type LayoutScore = {
  /** Places where two arrows cross. */
  crossings: number;
  /** Arrows that pass under a box that isn't one of their own two. */
  under: number;
  /** Pairs of arrows that run on top of each other for a stretch. */
  stacked: number;
  /** Labels with no room for their words (drawn as "⋯"). */
  hidden: number;
  /** Labels that sit on a box or another label. */
  clash: number;
  /** Arrows that take a long way round: well over twice as long as the way between their boxes. */
  detours: number;
  /** How much the map has to shrink to fit a laptop screen (1: not at all). */
  fit: number;
  score: number;
};

/** What a map looks like drawn, for measuring: its boxes, area titles, arrows and labels, in the map's coordinates. */
export type Scene = {
  boxes: (Rect & { id: string })[];
  titles: Rect[];
  arrows: { id: string; from: string; to: string; d: string }[];
  labels: Rect[];
  hidden: number;
  width: number;
  height: number;
};

/** Points every few pixels along an SVG path made of M, L, Q, C and A commands (as paths.ts makes them). */
export function samplePath(d: string, step = 4): P[] {
  const toks = d.match(/[MLQCA]|-?\d*\.?\d+(?:e-?\d+)?/g) ?? [];
  const out: P[] = [];
  let i = 0;
  let cur: P = { x: 0, y: 0 };
  let cmd = '';
  const num = () => Number(toks[i++]);
  const push = (f: (t: number) => P, len: number) => {
    const n = Math.max(2, Math.ceil(len / step));
    for (let k = 1; k <= n; k++) out.push(f(k / n));
  };
  while (i < toks.length) {
    if (/^[MLQCA]$/.test(toks[i]!)) cmd = toks[i++]!;
    if (cmd === 'M') {
      cur = { x: num(), y: num() };
      out.push(cur);
      cmd = 'L';
    } else if (cmd === 'L') {
      const a = cur;
      const b = { x: num(), y: num() };
      push((t) => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t }), Math.hypot(b.x - a.x, b.y - a.y));
      cur = b;
    } else if (cmd === 'Q') {
      const a = cur;
      const c = { x: num(), y: num() };
      const b = { x: num(), y: num() };
      push((t) => ({ x: (1 - t) ** 2 * a.x + 2 * (1 - t) * t * c.x + t * t * b.x, y: (1 - t) ** 2 * a.y + 2 * (1 - t) * t * c.y + t * t * b.y }), Math.hypot(c.x - a.x, c.y - a.y) + Math.hypot(b.x - c.x, b.y - c.y));
      cur = b;
    } else if (cmd === 'C') {
      const a = cur;
      const c1 = { x: num(), y: num() };
      const c2 = { x: num(), y: num() };
      const b = { x: num(), y: num() };
      push((t) => {
        const u = 1 - t;
        return { x: u ** 3 * a.x + 3 * u * u * t * c1.x + 3 * u * t * t * c2.x + t ** 3 * b.x, y: u ** 3 * a.y + 3 * u * u * t * c1.y + 3 * u * t * t * c2.y + t ** 3 * b.y };
      }, Math.hypot(c1.x - a.x, c1.y - a.y) + Math.hypot(c2.x - c1.x, c2.y - c1.y) + Math.hypot(b.x - c2.x, b.y - c2.y));
      cur = b;
    } else if (cmd === 'A') {
      // An elliptical arc with no rotation, from its endpoints to its centre (SVG spec, appendix F.6.5).
      let rx = Math.abs(num());
      let ry = Math.abs(num());
      num();
      const large = num();
      const sweep = num();
      const b = { x: num(), y: num() };
      const a = cur;
      const x1 = (a.x - b.x) / 2;
      const y1 = (a.y - b.y) / 2;
      const lam = (x1 * x1) / (rx * rx) + (y1 * y1) / (ry * ry);
      if (lam > 1) {
        rx *= Math.sqrt(lam);
        ry *= Math.sqrt(lam);
      }
      const sign = large === sweep ? -1 : 1;
      const co = sign * Math.sqrt(Math.max(0, (rx * rx * ry * ry - rx * rx * y1 * y1 - ry * ry * x1 * x1) / (rx * rx * y1 * y1 + ry * ry * x1 * x1)));
      const cxp = (co * rx * y1) / ry;
      const cyp = (-co * ry * x1) / rx;
      const cx = cxp + (a.x + b.x) / 2;
      const cy = cyp + (a.y + b.y) / 2;
      const angle = (ux: number, uy: number, vx: number, vy: number) => Math.atan2(ux * vy - uy * vx, ux * vx + uy * vy);
      const t1 = angle(1, 0, (x1 - cxp) / rx, (y1 - cyp) / ry);
      let dt = angle((x1 - cxp) / rx, (y1 - cyp) / ry, (-x1 - cxp) / rx, (-y1 - cyp) / ry);
      if (!sweep && dt > 0) dt -= 2 * Math.PI;
      else if (sweep && dt < 0) dt += 2 * Math.PI;
      push((t) => ({ x: cx + rx * Math.cos(t1 + dt * t), y: cy + ry * Math.sin(t1 + dt * t) }), Math.abs(dt) * Math.max(rx, ry));
      cur = b;
    } else i++;
  }
  return out;
}

const LABEL_H = 24;
const DOT_SIZE = { w: 26, h: 18 };

/** A map as it would be drawn with this layout, for measuring. Labels are sized from their words. */
export function sceneOf(map: CodeMap, layout: Layout, links: readonly (Link & { label?: string })[]): Scene {
  const boxes = map.nodes.flatMap((n) => {
    const b = boxAt(map, layout, n.id);
    return b ? [{ id: n.id, ...b }] : [];
  });
  const titles = Object.values(layout.areas).map((a) => ({ x: a.x, y: a.y, w: Math.min(a.w, 280), h: 40 }));
  const geometry = linkGeometry(map, layout, links);
  const arrows = [...geometry].map(([id, g]) => ({ id, from: g.from, to: g.to, d: g.d }));
  const inputs: LabelInput[] = [];
  for (const l of links) {
    const g = geometry.get(l.id);
    if (!g || !l.label) continue;
    const pts = samplePath(g.d, 6);
    inputs.push({
      id: l.id,
      w: labelWidth(l.label),
      h: LABEL_H,
      at: { x: g.at[0], y: g.at[1] },
      along: (t) => {
        const p = pts[Math.min(pts.length - 1, Math.max(0, Math.round(t * (pts.length - 1))))];
        return p ?? null;
      },
      keep: l.id.startsWith('a:'),
    });
  }
  const placed = placeLabels(inputs, boxes, titles);
  let hidden = 0;
  const labels: Rect[] = [];
  for (const l of inputs) {
    const at = placed[l.id];
    if (at === 'dot' || (at && 'dot' in at)) {
      hidden++;
      const p = at === 'dot' ? l.at : at;
      labels.push({ x: p.x - DOT_SIZE.w / 2, y: p.y - DOT_SIZE.h / 2, ...DOT_SIZE });
    } else {
      const p = at ?? l.at;
      labels.push({ x: p.x - l.w / 2, y: p.y - l.h / 2, w: l.w, h: l.h });
    }
  }
  const all = [...boxes, ...Object.values(layout.areas)];
  const width = Math.max(0, ...all.map((b) => b.x + b.w)) - Math.min(0, ...all.map((b) => b.x));
  const height = Math.max(0, ...all.map((b) => b.y + b.h)) - Math.min(0, ...all.map((b) => b.y));
  return { boxes, titles, arrows, labels, hidden, width, height };
}

/** Room at each end of an arrow that isn't measured: where it meets its boxes, arrows naturally come together. */
const END = 16;
/** The room a map has on a laptop screen: the page's width, and its height between the top bar and the dock. */
const SCREEN = { w: 1400, h: 620 };
export const WEIGHTS = { under: 4, stacked: 3, hidden: 3, clash: 3, crossings: 2, detours: 1.5, fit: 20, unreadable: 40 };
/**
 * Shrunk below this, a map's words are too small to read (box names 9px, their code 7px), which no tidiness makes up for: every bit further
 * costs `unreadable` on top of `fit`. A map wrapped onto rows with a few crossings beats one strip at a third of its size.
 */
export const READABLE = 0.6;

export function measureScene(s: Scene): LayoutScore {
  const inside = (p: P, b: Rect, m = 3) => p.x > b.x + m && p.x < b.x + b.w - m && p.y > b.y + m && p.y < b.y + b.h - m;
  const arrows = s.arrows.map((a) => {
    const pts = samplePath(a.d);
    let total = 0;
    for (let i = 1; i < pts.length; i++) total += Math.hypot(pts[i]!.x - pts[i - 1]!.x, pts[i]!.y - pts[i - 1]!.y);
    const middle: P[] = [];
    let run = 0;
    for (let i = 0; i < pts.length; i++) {
      if (i) run += Math.hypot(pts[i]!.x - pts[i - 1]!.x, pts[i]!.y - pts[i - 1]!.y);
      if (run > END && run < total - END) middle.push(pts[i]!);
    }
    const xs = middle.map((p) => p.x);
    const ys = middle.map((p) => p.y);
    const bounds = middle.length ? { x0: Math.min(...xs), x1: Math.max(...xs), y0: Math.min(...ys), y1: Math.max(...ys) } : null;
    return { ...a, pts: middle, total, bounds };
  });

  let under = 0;
  for (const a of arrows) if (s.boxes.some((b) => b.id !== a.from && b.id !== a.to && a.pts.some((p) => inside(p, b)))) under++;

  const cross = (a: P, b: P, c: P, d: P): P | null => {
    const den = (b.x - a.x) * (d.y - c.y) - (b.y - a.y) * (d.x - c.x);
    if (Math.abs(den) < 1e-9) return null;
    const t = ((c.x - a.x) * (d.y - c.y) - (c.y - a.y) * (d.x - c.x)) / den;
    const u = ((c.x - a.x) * (b.y - a.y) - (c.y - a.y) * (b.x - a.x)) / den;
    return t > 0 && t < 1 && u > 0 && u < 1 ? { x: a.x + t * (b.x - a.x), y: a.y + t * (b.y - a.y) } : null;
  };
  const crossings: P[] = [];
  let stacked = 0;
  for (let i = 0; i < arrows.length; i++) {
    for (let j = i + 1; j < arrows.length; j++) {
      const A = arrows[i]!;
      const B = arrows[j]!;
      if (!A.bounds || !B.bounds || A.bounds.x1 < B.bounds.x0 - 4 || B.bounds.x1 < A.bounds.x0 - 4 || A.bounds.y1 < B.bounds.y0 - 4 || B.bounds.y1 < A.bounds.y0 - 4) continue;
      for (let a = 1; a < A.pts.length; a++) {
        for (let b = 1; b < B.pts.length; b++) {
          const p = cross(A.pts[a - 1]!, A.pts[a]!, B.pts[b - 1]!, B.pts[b]!);
          if (p && !crossings.some((q) => Math.hypot(q.x - p.x, q.y - p.y) < 10)) crossings.push(p);
        }
      }
      let close = 0;
      for (const p of A.pts) if (B.pts.some((q) => Math.abs(q.x - p.x) < 3.5 && Math.abs(q.y - p.y) < 3.5)) close++;
      if (close * 4 > 40) stacked++;
    }
  }

  const hit = (a: Rect, b: Rect) => a.x < b.x + b.w - 1 && b.x < a.x + a.w - 1 && a.y < b.y + b.h - 1 && b.y < a.y + a.h - 1;
  let clash = 0;
  s.labels.forEach((l, i) => {
    if (s.boxes.some((b) => hit(l, b)) || s.labels.some((m, j) => j !== i && hit(l, m))) clash++;
  });

  const centre = (id: string) => {
    const b = s.boxes.find((x) => x.id === id);
    return b ? { x: b.x + b.w / 2, y: b.y + b.h / 2 } : null;
  };
  let detours = 0;
  for (const a of arrows) {
    const p = centre(a.from);
    const q = centre(a.to);
    if (!p || !q) continue;
    const direct = Math.max(Math.hypot(q.x - p.x, q.y - p.y) - 110, 40);
    if (a.total > 2.5 * direct && a.total - direct > 300) detours++;
  }

  const fit = Math.min(1, SCREEN.w / Math.max(1, s.width), SCREEN.h / Math.max(1, s.height));
  const w = WEIGHTS;
  const score = w.under * under + w.stacked * stacked + w.hidden * s.hidden + w.clash * clash + w.crossings * crossings.length + w.detours * detours + w.fit * (1 - fit) + w.unreadable * Math.max(0, READABLE - fit);
  return { crossings: crossings.length, under, stacked, hidden: s.hidden, clash, detours, fit: Math.round(fit * 100) / 100, score: Math.round(score * 10) / 10 };
}

/** The score of a map laid out this way. */
export function scoreLayout(map: CodeMap, layout: Layout, links: readonly (Link & { label?: string })[]): LayoutScore {
  return measureScene(sceneOf(map, layout, links));
}
