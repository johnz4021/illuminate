// Choosing a layout: each candidate is laid out and scored on what makes a map hard to read, and the best one is drawn.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { parseMap } from '@illuminate/core';
import { chooseLayout, layoutMap, layoutRouted, type Box, type Layout } from '../src/layout';
import { boxAt } from '../src/paths';
import { measureScene, READABLE, samplePath, scoreLayout, WEIGHTS, type Scene } from '../src/score';
import type { CodeMap } from '../src/types';

const cites = [{ file: 'src/a.ts', line: 1, text: 'x' }];
const build = (areas: string[], nodes: [string, string, string?][], edges: [string, string][]): CodeMap => {
  const r = parseMap({
    version: 1,
    question: 'q',
    areas: areas.map((id) => ({ id, label: id })),
    nodes: nodes.map(([id, area, kind]) => ({ id, area, name: id, evidence: cites, ...(kind ? { kind } : {}) })),
    edges: edges.map(([from, to], i) => ({ id: `e${i}`, from, to, kind: 'then', label: 'then', evidence: cites })),
  });
  if (!r.ok) throw new Error(r.problems.join('\n'));
  return r.map;
};
const care = (() => {
  const r = parseMap(JSON.parse(readFileSync(fileURLToPath(new URL('../../core/test/fixtures/care-app.map.json', import.meta.url)), 'utf8')));
  if (!r.ok) throw new Error(r.problems.join('\n'));
  return r.map;
})();
// A busy map across three areas: a fan-out, a loop back, and arrows between every area.
const busy = build(['in', 'work', 'check'], [
  ['ask', 'in', 'entry'], ['start', 'work'], ['scan', 'work'], ['draft', 'work'], ['fix', 'work'],
  ['read', 'check'], ['ids', 'check'], ['links', 'check'], ['cites', 'check'], ['best', 'check'],
], [
  ['ask', 'start'], ['start', 'scan'], ['scan', 'draft'], ['draft', 'read'], ['read', 'ids'], ['read', 'links'], ['read', 'cites'],
  ['ids', 'best'], ['links', 'best'], ['cites', 'best'], ['best', 'fix'], ['fix', 'draft'], ['start', 'best'],
]);
// A long flow: six areas one after another, each two steps, so laid out left to right it is far wider than a screen.
const long = build(
  Array.from({ length: 6 }, (_, i) => `stage${i}`),
  Array.from({ length: 6 }, (_, i) => [[`s${i}a`, `stage${i}`], [`s${i}b`, `stage${i}`]] as [string, string][]).flat(),
  Array.from({ length: 11 }, (_, i) => [`s${i >> 1}${i % 2 ? 'b' : 'a'}`, `s${(i + 1) >> 1}${(i + 1) % 2 ? 'b' : 'a'}`] as [string, string]),
);
const linksOf = (map: CodeMap) => map.edges.map((e) => ({ id: `e:${e.id}`, from: e.from, to: e.to, label: e.label }));
const overlap = (a: Box, b: Box) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

describe('measuring a drawn map', () => {
  it('follows straight runs and arcs', () => {
    const line = samplePath('M 0 0 L 100 0');
    expect(line[line.length - 1]).toEqual({ x: 100, y: 0 });
    // Half an ellipse over the top from (0,0) to (200,0), 80 high.
    const arc = samplePath('M 0 0 A 100 80 0 0 1 200 0');
    expect(Math.min(...arc.map((p) => p.y))).toBeCloseTo(-80, 0);
    expect(arc[arc.length - 1]!.x).toBeCloseTo(200, 0);
  });

  it('counts an arrow under a box, two arrows that cross, two that run on top of each other, and hidden labels', () => {
    const box = (id: string, x: number, y: number) => ({ id, x, y, w: 100, h: 60 });
    const scene: Scene = {
      boxes: [box('a', 0, 0), box('mid', 300, 0), box('b', 600, 0), box('c', 300, 300), box('d', 300, -300)],
      titles: [],
      arrows: [
        { id: 'under', from: 'a', to: 'b', d: 'M 100 30 L 600 30' },
        { id: 'up', from: 'c', to: 'd', d: 'M 250 360 L 250 -240' },
        { id: 'same1', from: 'c', to: 'b', d: 'M 400 330 L 650 330 L 650 60' },
        { id: 'same2', from: 'c', to: 'b', d: 'M 400 330 L 650 330 L 650 60' },
      ],
      labels: [],
      hidden: 2,
      width: 700,
      height: 660,
    };
    const s = measureScene(scene);
    expect(s.under).toBe(1);
    expect(s.crossings).toBe(1);
    expect(s.stacked).toBe(1);
    expect(s.hidden).toBe(2);
  });

  it('counts shrinking past where words can be read as worse than a few crossings', () => {
    const at = (fit: number): Scene => ({ boxes: [], titles: [], arrows: [], labels: [], hidden: 0, width: 1400 / fit, height: 100 });
    const [a, b, c] = [measureScene(at(0.8)).score, measureScene(at(READABLE)).score, measureScene(at(0.4)).score];
    expect(c - b).toBeGreaterThan(2 * (b - a));
    // A map shrunk to a third, tidy, against the same map wrapped onto rows at 0.7 with five crossings.
    expect(measureScene(at(0.32)).score).toBeGreaterThan(measureScene(at(0.7)).score + 5 * WEIGHTS.crossings);
  });
});

describe('the routed layout', () => {
  it('keeps every box inside its area, with no two boxes on top of each other', async () => {
    const l = await layoutRouted(busy, [], 'DOWN');
    const boxes = busy.nodes.map((n) => boxAt(busy, l, n.id)!);
    for (const n of busy.nodes) {
      const b = l.nodes[n.id]!;
      const a = l.areas[n.area]!;
      expect(b.x).toBeGreaterThanOrEqual(0);
      expect(b.y).toBeGreaterThanOrEqual(0);
      expect(b.x + b.w).toBeLessThanOrEqual(a.w + 0.5);
      expect(b.y + b.h).toBeLessThanOrEqual(a.h + 0.5);
    }
    for (const [i, a] of boxes.entries()) for (const b of boxes.slice(i + 1)) expect(overlap(a, b)).toBe(false);
  });

  it('routes every arrow around the boxes, each on a line of its own, with room for every label', async () => {
    for (const direction of ['DOWN', 'RIGHT'] as const) {
      const l = await layoutRouted(busy, [], direction);
      expect(Object.keys(l.routes ?? {}).sort()).toEqual(busy.edges.map((e) => `e:${e.id}`).sort());
      const s = scoreLayout(busy, l, linksOf(busy));
      expect(s.under).toBe(0);
      expect(s.stacked).toBe(0);
      expect(s.hidden).toBe(0);
    }
  });

  it('draws every arrow in straight runs that meet the sides of its boxes square on', async () => {
    for (const direction of ['DOWN', 'RIGHT'] as const) {
      const l = await layoutRouted(busy, [], direction);
      for (const e of busy.edges) {
        const pts = l.routes![`e:${e.id}`]!.points;
        for (let i = 1; i < pts.length; i++) {
          const [a, b] = [pts[i - 1]!, pts[i]!];
          expect(Math.abs(a[0] - b[0]) < 0.5 || Math.abs(a[1] - b[1]) < 0.5).toBe(true);
        }
        // Each end lies on its own box's outline.
        for (const [end, id] of [[pts[0]!, e.from], [pts[pts.length - 1]!, e.to]] as const) {
          const b = boxAt(busy, l, id)!;
          const onX = Math.abs(end[0] - b.x) < 0.5 || Math.abs(end[0] - (b.x + b.w)) < 0.5;
          const onY = Math.abs(end[1] - b.y) < 0.5 || Math.abs(end[1] - (b.y + b.h)) < 0.5;
          expect(onX || onY).toBe(true);
        }
      }
    }
  });

  it('puts where it starts first', async () => {
    const l = await layoutRouted(busy, [], 'DOWN');
    const ask = boxAt(busy, l, 'ask')!;
    for (const n of busy.nodes.filter((x) => x.id !== 'ask')) expect(ask.y).toBeLessThanOrEqual(boxAt(busy, l, n.id)!.y);
  });
});

describe('choosing the layout', () => {
  it('draws the candidate with the lowest score, and says how each scored', async () => {
    for (const map of [care, busy]) {
      const l = await chooseLayout(map, []);
      const scores = Object.entries(l.chosen!.scores).map(([name, s]) => [name, s!.score] as const);
      expect(scores.map(([name]) => name)).toEqual(expect.arrayContaining(['columns', 'routed-down', 'routed-right']));
      expect(l.chosen!.scores[l.chosen!.name]!.score).toBe(Math.min(...scores.map(([, s]) => s)));
    }
  });

  it('keeps the compact columns for a map that is already clean, and routes a busy one', async () => {
    expect((await layoutMap(care)).chosen?.name).toBe('columns');
    const busyPick = await layoutMap(busy);
    expect(busyPick.chosen?.name).not.toBe('columns');
    expect(busyPick.chosen!.scores[busyPick.chosen!.name]!.score).toBeLessThan(busyPick.chosen!.scores.columns!.score);
  });

  it('always chooses the same way for the same map', async () => {
    const a = await layoutMap(busy);
    const b = await layoutMap(busy);
    expect(b.chosen).toEqual(a.chosen);
    expect(b.nodes).toEqual(a.nodes);
  });

  it('keeps a routed map\'s boxes and arrows where they were when an answer adds to it', async () => {
    const before = await layoutMap(busy);
    expect(before.chosen?.name).not.toBe('columns');
    const r = parseMap({ ...busy, nodes: [...busy.nodes, { id: 'more', area: 'check', name: 'more', evidence: cites }], edges: [...busy.edges, { id: 'more-e', from: 'best', to: 'more', kind: 'then', label: 'then', evidence: cites }] });
    if (!r.ok) throw new Error(r.problems.join('\n'));
    const after: Layout = await layoutMap(r.map, [], new Set(['more', 'more-e']));
    expect(after.chosen?.name).toBe(before.chosen?.name);
    for (const n of busy.nodes) expect(boxAt(r.map, after, n.id)).toEqual(boxAt(busy, before, n.id));
    // The arrows the map had keep their routes; the new one is drawn the usual way.
    for (const e of busy.edges) expect(after.routes?.[`e:${e.id}`]).toEqual(before.routes?.[`e:${e.id}`]);
    expect(after.routes?.['e:more-e']).toBeUndefined();
  });
});

describe('chapters: a long map wrapped onto rows', () => {
  it('wraps a long flow onto rows, breaking only between areas, and is chosen for it', async () => {
    const l = await layoutMap(long);
    expect(l.chosen?.name).toBe('chapters');
    expect(l.chosen!.scores.chapters!.fit).toBeGreaterThan(l.chosen!.scores['routed-right']!.fit);
    // Each area is whole on one row, and the rows go top to bottom in the flow's order.
    const tops = [...new Set(Object.values(l.areas).map((a) => Math.round(a.y)))];
    expect(tops.length).toBeGreaterThan(1);
    const order = long.areas.map((a) => l.areas[a.id]!);
    for (let i = 1; i < order.length; i++) {
      const [a, b] = [order[i - 1]!, order[i]!];
      expect(b.y > a.y + 1 || (Math.abs(b.y - a.y) <= 1 && b.x > a.x)).toBe(true);
    }
    for (const n of long.nodes) {
      const b = boxAt(long, l, n.id)!;
      const a = l.areas[n.area]!;
      expect(b.x >= a.x && b.y >= a.y && b.x + b.w <= a.x + a.w && b.y + b.h <= a.y + a.h).toBe(true);
    }
  });

  it('routes the arrows between rows around every box, each on a line of its own', async () => {
    const l = await layoutMap(long);
    const s = scoreLayout(long, l, linksOf(long));
    expect(s.under).toBe(0);
    expect(s.stacked).toBe(0);
    for (const e of long.edges) {
      const r = l.routes?.[`e:${e.id}`];
      expect(r, e.id).toBeDefined();
      // Straight runs only.
      for (let i = 1; i < r!.points.length; i++) {
        const [p, q] = [r!.points[i - 1]!, r!.points[i]!];
        expect(Math.abs(p[0] - q[0]) < 1 || Math.abs(p[1] - q[1]) < 1).toBe(true);
      }
    }
  });

  it('is no candidate for a map that fits on one row', async () => {
    const l = await chooseLayout(care, []);
    expect(l.chosen!.scores.chapters).toBeUndefined();
  });

  it('always wraps the same way, and keeps its boxes and arrows when an answer adds to it', async () => {
    const a = await layoutMap(long);
    const b = await layoutMap(long);
    expect(b.areas).toEqual(a.areas);
    expect(b.routes).toEqual(a.routes);
    const r = parseMap({ ...long, nodes: [...long.nodes, { id: 'more', area: 'stage5', name: 'more', evidence: cites }], edges: [...long.edges, { id: 'more-e', from: 's5b', to: 'more', kind: 'then', label: 'then', evidence: cites }] });
    if (!r.ok) throw new Error(r.problems.join('\n'));
    const after = await layoutMap(r.map, [], new Set(['more', 'more-e']));
    expect(after.chosen?.name).toBe('chapters');
    for (const n of long.nodes) expect(boxAt(r.map, after, n.id)).toEqual(boxAt(long, a, n.id));
  });
});
