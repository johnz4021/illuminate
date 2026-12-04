// Exporting a map as a picture for documentation.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { parseMap } from '@illuminate/core';
import { exportSvg, wrapWords } from '../src/export';
import { versionsOf } from '../src/views';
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

describe('exporting a version of the map', () => {
  // A map of a change: one box new since the commit, one changed, one arrow removed.
  const [added, changed] = [care.nodes[1]!, care.nodes[2]!];
  const removedEdge = care.edges[0]!;
  const changeReport = (): CheckReport => {
    const r = ok(care) as unknown as { since: unknown; nodes: Record<string, { change?: unknown }>; edges: Record<string, { change?: unknown }> };
    r.since = { ref: 'HEAD~1', commit: 'abcdef1234567', date: null, subject: null };
    r.nodes[added.id]!.change = { kind: 'added' };
    r.nodes[changed.id]!.change = { kind: 'changed' };
    r.edges[removedEdge.id]!.change = { kind: 'removed' };
    return r as unknown as CheckReport;
  };
  const boxGroup = (svg: string, id: string) => {
    const at = svg.indexOf(`data-box="${id}"`);
    return svg.slice(svg.lastIndexOf('<g', at), svg.indexOf('</g>', at));
  };

  it('offers Before, After and Both on a map of a change, a proposal\'s versions on a map with one, and none otherwise', () => {
    expect(versionsOf(care, changeReport()).map((v) => v.label)).toEqual(['Before', 'After', 'Both']);
    expect(versionsOf(care, ok(care))).toEqual([]);
  });

  it('leaves a way through switched off as a faint outline, and says so', async () => {
    const ways = { ...care, nodes: care.nodes.map((n) => (n.id === 'j1' ? { ...n, branch: 'Nightly' } : n)) };
    const svg = await exportSvg(ways, ok(ways), new Set(), { theme: 'light', version: { when: 'both', plan: 'both', off: ['Nightly'] } });
    expect(boxGroup(svg, 'j1')).toContain('Switched off');
    expect(svg).toContain('Nightly (left out)');
    expect(svg).toContain('faint outlines are on ways through left out of this picture');
    expect(svg).not.toContain("faint outlines aren't in this version");
  });

  it('draws the before with what was added since as a faint outline, and says which version it is', async () => {
    const svg = await exportSvg(care, changeReport(), new Set(), { theme: 'light', version: { when: 'before', plan: 'both' } });
    expect(boxGroup(svg, added.id)).toContain('opacity="0.55"');
    expect(boxGroup(svg, added.id)).toContain('Not there yet');
    expect(boxGroup(svg, changed.id)).toContain('Changes later');
    expect(svg).toContain('Before: The code as it was at abcdef1');
    expect(svg).toContain("faint outlines aren't in this version");
    // A missing connection is about the code now: not in the before.
    expect(svg).not.toContain(`data-link="a:${care.absences[0]!.id}"`);
  });

  it('says what a changed box did then in the before and does now in the after, and leaves its code line in both', async () => {
    const described: CodeMap = { ...care, nodes: care.nodes.map((n) => (n.id === changed.id ? { ...n, before: 'Only saved the note', after: 'Saves the note and tells the team' } : n)) };
    const before = await exportSvg(described, changeReport(), new Set(), { theme: 'light', version: { when: 'before', plan: 'both' } });
    expect(boxGroup(before, changed.id)).toContain('>WAS</tspan> Only saved the note');
    expect(before).not.toContain('Saves the note and tells the team');
    const after = await exportSvg(described, changeReport(), new Set(), { theme: 'light', version: { when: 'after', plan: 'both' } });
    expect(boxGroup(after, changed.id)).toContain('>NOW</tspan> Saves the note and tells the team');
    const both = await exportSvg(described, changeReport(), new Set(), { theme: 'light', version: { when: 'both', plan: 'both' } });
    expect(both).not.toContain('>NOW</tspan>');
    expect(both).not.toContain('>WAS</tspan>');
  });

  it("names a changed box by its old name in the before, when it had another, and by its name now otherwise", async () => {
    const renamed: CodeMap = { ...care, nodes: care.nodes.map((n) => (n.id === changed.id ? { ...n, nameBefore: 'Only saved the note' } : n)) };
    const before = await exportSvg(renamed, changeReport(), new Set(), { theme: 'light', version: { when: 'before', plan: 'both' } });
    expect(boxGroup(before, changed.id)).toContain('>Only saved the note</text>');
    expect(boxGroup(before, changed.id)).not.toContain(`>${changed.name}</text>`);
    for (const when of ['after', 'both'] as const) {
      const svg = await exportSvg(renamed, changeReport(), new Set(), { theme: 'light', version: { when, plan: 'both' } });
      expect(boxGroup(svg, changed.id)).toContain(`>${changed.name}</text>`);
      expect(svg).not.toContain('Only saved the note');
    }
  });

  it('draws both with each change in its colour and named', async () => {
    const svg = await exportSvg(care, changeReport(), new Set(), { theme: 'light', version: { when: 'both', plan: 'both' } });
    expect(boxGroup(svg, added.id)).toContain('>Added</text>');
    expect(boxGroup(svg, added.id)).toContain('#2d7a55');
    expect(boxGroup(svg, changed.id)).toContain('>Changed</text>');
    expect(svg).toContain('since abcdef1');
    expect(svg).toContain('Both: What changed since abcdef1');
  });

  it('draws a proposal as a shadow as the code is now, solid and new with the change, dashed on top in both', async () => {
    const r = parseMap({ ...care, nodes: [...care.nodes, { id: 'idea', area: care.nodes[0]!.area, name: 'Welcome rule', proposed: { kind: 'add' }, symbol: 'src/rules.ts#welcome' }], edges: [...care.edges, { id: 'to-idea', from: care.nodes[0]!.id, to: 'idea', kind: 'then', label: 'would start', proposed: { kind: 'add' } }] });
    if (!r.ok) throw new Error(r.problems.join('\n'));
    const report = ok(r.map) as unknown as { nodes: Record<string, { proposal?: unknown }>; edges: Record<string, { proposal?: unknown }> };
    report.nodes.idea!.proposal = { kind: 'add', state: 'pending' };
    report.edges['to-idea']!.proposal = { kind: 'add', state: 'pending' };
    const rep = report as unknown as CheckReport;
    expect(versionsOf(r.map, rep).map((v) => v.label)).toEqual(['Now', 'With the change', 'Both']);
    const now = await exportSvg(r.map, rep, new Set(), { theme: 'light', version: { when: 'both', plan: 'now' } });
    expect(boxGroup(now, 'idea')).toContain('Not built yet');
    const withIt = await exportSvg(r.map, rep, new Set(), { theme: 'light', version: { when: 'both', plan: 'proposed' } });
    expect(boxGroup(withIt, 'idea')).toContain('>New</text>');
    expect(boxGroup(withIt, 'idea')).not.toContain('stroke-dasharray');
    const both = await exportSvg(r.map, rep, new Set(), { theme: 'light', version: { when: 'both', plan: 'both' } });
    expect(boxGroup(both, 'idea')).toContain('>Proposed</text>');
    expect(boxGroup(both, 'idea')).toContain('stroke-dasharray="5 4"');
  });
});
