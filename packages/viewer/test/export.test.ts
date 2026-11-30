// Exporting a map as a picture for documentation.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { parseMap } from '@illuminate/core';
import { exportSvg, wrapWords } from '../src/export';
import type { CheckReport, CodeMap } from '../src/types';

const care = (() => {
  const r = parseMap(JSON.parse(readFileSync(fileURLToPath(new URL('../../core/test/fixtures/care-app.map.json', import.meta.url)), 'utf8')));
  if (!r.ok) throw new Error(r.problems.join('\n'));
  return r.map;
})();
const ok = (map: CodeMap): CheckReport => ({
  summary: { claims: map.nodes.length + map.edges.length, confirmed: map.nodes.length + map.edges.length, unconfirmed: 0 },
  nodes: Object.fromEntries(map.nodes.map((n) => [n.id, { status: 'confirmed' }])),
  edges: Object.fromEntries(map.edges.map((e) => [e.id, { status: 'confirmed' }])),
  absences: {},
}) as unknown as CheckReport;

describe('exporting a map as an SVG', () => {
  it('draws every box, every arrow and every area, on a transparent background', async () => {
    const svg = await exportSvg(care, ok(care), new Set(), { theme: 'light' });
    expect(svg.startsWith('<svg xmlns="http://www.w3.org/2000/svg"')).toBe(true);
    for (const n of care.nodes) expect(svg).toContain(`data-box="${n.id}"`);
    for (const e of care.edges) expect(svg).toContain(`data-link="e:${e.id}"`);
    for (const a of care.areas.filter((x) => care.nodes.some((n) => n.area === x.id))) expect(svg).toContain(`>${a.label}</text>`);
    // Nothing fills the whole picture: no background rectangle.
    expect(svg).not.toMatch(/<rect[^>]*width="100%"/);
    expect(svg).toContain(`<title>${care.question.replace(/&/g, '&amp;')}</title>`);
  });

  it('says what the check proved, and no more', async () => {
    const all = await exportSvg(care, ok(care), new Set(), { theme: 'light', checkedOn: 'Nov 29, 2026' });
    expect(all).toContain('every part is in the code · checked Nov 29, 2026');
    const off = ok(care);
    off.summary.confirmed -= 2;
    off.nodes[care.nodes[0]!.id] = { status: 'unconfirmed' } as never;
    const some = await exportSvg(care, off, new Set(), { theme: 'light' });
    expect(some).toContain("2 parts didn't match the code (marked ?)");
    expect(some).toContain('? marks what the checker couldn');
  });

  it('draws the missing connection in red and explains it in the key', async () => {
    expect(care.absences.length).toBeGreaterThan(0);
    const svg = await exportSvg(care, ok(care), new Set(), { theme: 'light' });
    expect(svg).toContain(`data-link="a:${care.absences[0]!.id}"`);
    expect(svg).toContain('red dashed arrows are missing connections');
  });

  it('lists each box\'s explanation under the map only when asked', async () => {
    const withNotes = await exportSvg(care, ok(care), new Set(), { theme: 'light', notes: true });
    const without = await exportSvg(care, ok(care), new Set(), { theme: 'light' });
    const explained = care.nodes.find((n) => n.explain?.concept)!;
    expect(withNotes).toContain(`${explained.name}:`);
    expect(without).not.toContain(`${explained.name}:`);
  });

  it('makes a dark version with light text, and the same picture every time', async () => {
    const light = await exportSvg(care, ok(care), new Set(), { theme: 'light' });
    const dark = await exportSvg(care, ok(care), new Set(), { theme: 'dark' });
    expect(dark).toContain('#eef1ee');
    expect(light).not.toContain('#eef1ee');
    expect(await exportSvg(care, ok(care), new Set(), { theme: 'light' })).toBe(light);
  });

  it('wraps a long name onto lines that fit a box', () => {
    expect(wrapWords('Every claim checked against the code before it is shown', 20, 2)).toEqual(['Every claim checked', 'against the code…']);
  });
});

describe('exporting a journey', () => {
  const journey = (() => {
    const raw = JSON.parse(readFileSync(fileURLToPath(new URL('../../core/test/fixtures/care-app.journey.json', import.meta.url)), 'utf8'));
    const r = parseMap(raw.map ?? raw);
    if (!r.ok) throw new Error(r.problems.join('\n'));
    return r.map;
  })();

  it('draws a choice as a diamond, an action as a pill and a screen as a card, without code', async () => {
    // One screen made a choice, so all three shapes are there.
    const screen = journey.nodes.find((x) => x.kind === 'screen')!;
    const r = parseMap({ ...journey, nodes: journey.nodes.map((n) => (n.id === screen.id ? { ...n, kind: 'choice' } : n)) });
    if (!r.ok) throw new Error(r.problems.join('\n'));
    const svg = await exportSvg(r.map, ok(r.map), new Set(), { theme: 'light' });
    expect(svg).toMatch(new RegExp(`<polygon data-box="${screen.id}"`));
    for (const n of journey.nodes.filter((x) => x.kind === 'action')) {
      const rect = new RegExp(`<rect data-box="${n.id}"[^>]*height="([\\d.]+)" rx="([\\d.]+)"`).exec(svg);
      expect(Number(rect![2])).toBeCloseTo(Number(rect![1]) / 2, 0);
    }
    // No code chips on a journey: the page shows the code only when a box is selected.
    expect(svg).not.toContain(`font-family="ui-monospace`);
  });

  it('names each stage over its first box, and colours each way through with a key', async () => {
    const svg = await exportSvg(journey, ok(journey), new Set(), { theme: 'light' });
    for (const a of journey.areas) expect(svg).toContain(`>${a.label.toUpperCase().replace(/&/g, '&amp;')}</text>`);
    const ways = [...new Set([...journey.nodes, ...journey.edges].flatMap((x) => (x.branch ? [x.branch] : [])))];
    expect(ways.length).toBeGreaterThan(1);
    expect(svg).toContain('>Ways through</text>');
    expect(svg).toContain('>Main path</text>');
    for (const w of ways) expect(svg).toContain(`>${w.replace(/&/g, '&amp;')}</text>`);
    expect(svg).toContain('#2f6bd3');
  });
});
