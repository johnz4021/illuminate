// The path every arrow on an area map takes, worked out from the layout alone: which sides of its boxes it joins, whether
// it is a loop drawn as an arc, a routed arrow, or one of several between the same two boxes bent apart. The map draws
// arrows with these (graph.tsx), and the layout scores a candidate layout with them (score.ts), so what is scored is
// what is drawn.
import { Position, getBezierPath } from '@xyflow/react';
import { loopsBack, NODE_H, NODE_W, sides, type Layout, type Point, type Route, type Side } from './layout';
import type { CodeMap } from './types';

/**
 * An arrow back to an earlier step, drawn as half an ellipse so it reads as a loop, not a step: up over the boxes (or
 * out to the right of two boxes stacked in a column) and back down. Returns its path and where its label goes (the top
 * of the arc, or its far side).
 */
export function loopPath(sx: number, sy: number, tx: number, ty: number, how: 'over' | 'side'): [string, number, number] {
  if (how === 'over') {
    const rx = Math.max(Math.abs(tx - sx) / 2, 40);
    const ry = Math.max(70, Math.min(170, Math.abs(tx - sx) * 0.32));
    // Over the top: clockwise on screen when going right, anticlockwise when going back left.
    const sweep = sx < tx ? 1 : 0;
    return [`M ${sx} ${sy} A ${rx} ${ry} 0 0 ${sweep} ${tx} ${ty}`, (sx + tx) / 2, (sy + ty) / 2 - ry];
  }
  const ry = Math.max(Math.abs(ty - sy) / 2, 40);
  const rx = Math.max(60, Math.min(150, Math.abs(ty - sy) * 0.32));
  // Out to the right: clockwise when going down, anticlockwise when going back up.
  const sweep = sy < ty ? 1 : 0;
  return [`M ${sx} ${sy} A ${rx} ${ry} 0 0 ${sweep} ${tx} ${ty}`, Math.max(sx, tx) + rx, (sy + ty) / 2];
}

/** A curve bent `offset` px to one side of the straight line, with its label at the bend. */
export function bentPath(sx: number, sy: number, tx: number, ty: number, offset: number): [string, number, number] {
  const len = Math.hypot(tx - sx, ty - sy) || 1;
  const nx = -(ty - sy) / len;
  const ny = (tx - sx) / len;
  const cx = (sx + tx) / 2 + nx * offset * 2;
  const cy = (sy + ty) / 2 + ny * offset * 2;
  return [`M ${sx} ${sy} Q ${cx} ${cy} ${tx} ${ty}`, (sx + tx) / 2 + nx * offset, (sy + ty) / 2 + ny * offset];
}

/**
 * A path through these points with rounded corners, and where its label goes: `at` when the layout placed it, else the
 * middle of segment `seg` when given, else the middle of its longest level stretch.
 */
export function cornered(points: Point[], r = 18, seg?: number, at?: Point): [string, number, number] {
  let d = `M ${points[0]![0]} ${points[0]![1]}`;
  for (let i = 1; i < points.length - 1; i++) {
    const [px, py] = points[i - 1]!;
    const [x, y] = points[i]!;
    const [nx, ny] = points[i + 1]!;
    const a = Math.min(r, Math.hypot(x - px, y - py) / 2);
    const b = Math.min(r, Math.hypot(nx - x, ny - y) / 2);
    // Which way each run goes; a difference under a pixel is the same line, not a turn.
    const dir = (v: number) => (Math.abs(v) < 1 ? 0 : Math.sign(v));
    const ux = dir(x - px), uy = dir(y - py), vx = dir(nx - x), vy = dir(ny - y);
    d += ` L ${x - ux * a} ${y - uy * a} Q ${x} ${y} ${x + vx * b} ${y + vy * b}`;
  }
  const last = points[points.length - 1]!;
  d += ` L ${last[0]} ${last[1]}`;
  if (at) return [d, at[0], at[1]];
  const [p, q] = seg !== undefined ? [points[seg], points[seg + 1]] : [];
  if (p && q) return [d, (p[0] + q[0]) / 2, (p[1] + q[1]) / 2];
  let best: [number, number, number] = [0, points[0]![0], points[0]![1]];
  for (let i = 1; i < points.length; i++) {
    const [px, py] = points[i - 1]!;
    const [x, y] = points[i]!;
    if (py === y && Math.abs(x - px) > best[0]) best = [Math.abs(x - px), (px + x) / 2, y];
  }
  return [d, best[1], best[2]];
}

/** How an arrow is drawn, apart from where its boxes are. */
export type Shape = { loop?: 'over' | 'side'; route?: Route; offset?: number };

/** An arrow's path between two handle points, and where its label goes. */
export function linkPath(sx: number, sy: number, sourcePosition: Position, tx: number, ty: number, targetPosition: Position, shape: Shape): [string, number, number] {
  if (shape.loop) return loopPath(sx, sy, tx, ty, shape.loop);
  if (shape.route) return cornered(shape.route.points, 18, shape.route.label, shape.route.at);
  if (shape.offset) return bentPath(sx, sy, tx, ty, shape.offset);
  const [d, lx, ly] = getBezierPath({ sourceX: sx, sourceY: sy, sourcePosition, targetX: tx, targetY: ty, targetPosition });
  return [d, lx, ly];
}

export type Link = { id: string; from: string; to: string };
export type LinkShape = Shape & { sourceHandle: string; targetHandle: string; back: boolean };

/**
 * How each arrow of an area map is drawn: by link id (`e:`, `a:`, `x:`). An arrow back to an earlier step (`back`) is
 * dotted. A loop drawn as a ring keeps its usual path; otherwise a loop arrow gets a round arc only where one stays clear
 * of the boxes (over two boxes in a row, beside two in a column). An arrow the layout routed takes its route. Arrows that
 * join the same two boxes, either way round, bend apart so each line and label stays visible.
 */
export function linkShapes(map: CodeMap, layout: Layout, links: readonly Link[]): Map<string, LinkShape> {
  const back = layout.flat || layout.lanes ? new Set<string>() : loopsBack(map);
  const centre = (id: string) => {
    const n = map.nodes.find((x) => x.id === id);
    const b = layout.nodes[id];
    const a = n ? layout.areas[n.area] : undefined;
    return b ? { x: (a?.x ?? 0) + b.x + b.w / 2, y: (a?.y ?? 0) + b.y + b.h / 2 } : { x: 0, y: 0 };
  };
  const ringOf = new Map((layout.rings ?? []).flatMap((r, i) => r.map((id) => [id, i] as const)));
  const inRing = (l: Link) => ringOf.has(l.from) && ringOf.get(l.from) === ringOf.get(l.to);
  const out = new Map<string, LinkShape>();
  for (const l of links) {
    const isBack = l.id.startsWith('e:') && back.has(l.id.slice(2));
    const route = layout.routes?.[l.id];
    let loop: 'over' | 'side' | undefined;
    if (isBack && !route && !inRing(l)) {
      const dx = Math.abs(centre(l.to).x - centre(l.from).x);
      const dy = Math.abs(centre(l.to).y - centre(l.from).y);
      loop = dx < NODE_W * 0.75 ? 'side' : dy < NODE_H / 2 ? 'over' : undefined;
    }
    const [a, b] = loop === 'over' ? ['t', 't'] : loop === 'side' ? ['r', 'r'] : sides(map, layout, l.from, l.to);
    out.set(l.id, { sourceHandle: `s${a}`, targetHandle: `t${b}`, back: isBack, ...(loop ? { loop } : {}), ...(route ? { route } : {}) });
  }
  const byPair = new Map<string, string[]>();
  for (const l of links) {
    const key = [l.from, l.to].sort().join('|');
    byPair.set(key, [...(byPair.get(key) ?? []), l.id]);
  }
  for (const group of byPair.values()) {
    // A routed arrow already has a path of its own.
    if (group.length < 2 || group.some((id) => out.get(id)?.route)) continue;
    group.forEach((id, i) => {
      const s = out.get(id);
      if (s) s.offset = (i - (group.length - 1) / 2) * 44;
    });
  }
  return out;
}

const POSITION: Record<Side, Position> = { t: Position.Top, r: Position.Right, b: Position.Bottom, l: Position.Left };

/** A box where the map draws it: area boxes are absolute, node boxes relative to their area (except a flat layout). */
export function boxAt(map: CodeMap, layout: Layout, id: string): { x: number; y: number; w: number; h: number } | null {
  const b = layout.nodes[id];
  if (!b) return null;
  const area = layout.flat ? undefined : layout.areas[map.nodes.find((n) => n.id === id)?.area ?? ''];
  return { x: (area?.x ?? 0) + b.x, y: (area?.y ?? 0) + b.y, w: b.w, h: b.h };
}

/** Where a handle on this side of a box sits: the middle of that side. */
function handleAt(box: { x: number; y: number; w: number; h: number }, side: Side): [number, number] {
  return side === 't' ? [box.x + box.w / 2, box.y] : side === 'b' ? [box.x + box.w / 2, box.y + box.h] : side === 'l' ? [box.x, box.y + box.h / 2] : [box.x + box.w, box.y + box.h / 2];
}

/** Every arrow's path as the map draws it, and the spot its label starts from, by link id. */
export function linkGeometry(map: CodeMap, layout: Layout, links: readonly Link[]): Map<string, { d: string; at: [number, number]; from: string; to: string }> {
  const shapes = linkShapes(map, layout, links);
  const out = new Map<string, { d: string; at: [number, number]; from: string; to: string }>();
  for (const l of links) {
    const s = shapes.get(l.id)!;
    const a = boxAt(map, layout, l.from);
    const b = boxAt(map, layout, l.to);
    if (!a || !b) continue;
    const sa = s.sourceHandle.slice(1) as Side;
    const sb = s.targetHandle.slice(1) as Side;
    const [sx, sy] = handleAt(a, sa);
    const [tx, ty] = handleAt(b, sb);
    const [d, lx, ly] = linkPath(sx, sy, POSITION[sa], tx, ty, POSITION[sb], s);
    out.set(l.id, { d, at: [lx, ly], from: l.from, to: l.to });
  }
  return out;
}
