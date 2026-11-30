// A map as a standalone SVG for documentation: drawn from the same layout and arrow paths as the page (layout.ts,
// paths.ts), with a transparent background, in light or dark. A static picture can't be pointed at, so a label with no
// room for its words becomes a number on its arrow, listed under the diagram. The footer says what the check proved, as
// the top bar does. Pure: the same map, report and options always make the same SVG.
import { placeLabels, type LabelInput } from './labels';
import { labelWidth, layoutMap, loopsBack, type Layout } from './layout';
import { boxAt, linkGeometry, type Link } from './paths';
import { samplePath } from './score';
import type { CheckReport, CodeMap } from './types';

export type ExportTheme = 'light' | 'dark';
export type ExportOptions = {
  theme: ExportTheme;
  /** List each box's explanation under the diagram, for a picture that has to stand on its own. */
  notes?: boolean;
  /** When it was checked, as shown in the footer (e.g. "Nov 29, 2026"). */
  checkedOn?: string;
};

const THEMES = {
  light: { ink: '#1e2421', muted: '#69716c', line: '#8b938d', area: 'rgba(30,36,33,0.035)', areaLine: '#dcdfd8', box: '#ffffff', chip: '#f3f4f1', chipLine: '#dcdfd8', ok: '#2d7a55', dead: '#cf4a33', ai: '#6b4bb0', label: 'rgba(251,251,249,0.94)' },
  dark: { ink: '#eef1ee', muted: '#9da7a2', line: '#7d8782', area: 'rgba(238,241,238,0.04)', areaLine: '#3b4344', box: '#23292a', chip: '#2d3435', chipLine: '#3b4344', ok: '#5fbf8f', dead: '#ef7a63', ai: '#a98be0', label: 'rgba(35,41,42,0.94)' },
} as const;
const FONT = `'Instrument Sans', ui-sans-serif, system-ui, -apple-system, 'Segoe UI', sans-serif`;
const MONO = `ui-monospace, 'SF Mono', Menlo, Consolas, monospace`;
const KIND: Record<string, string> = { entry: 'Where it starts', store: 'Saved data', external: 'Outside the app', job: 'Background job', screen: 'Screen', action: 'Action', choice: 'Choice' };
const PROPOSED: Record<string, string> = { add: 'Proposed', change: 'Would change', remove: 'Would go' };
const LABEL_H = 24;
const PAD = 24;
const LINE = 20;

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const r1 = (n: number) => Math.round(n * 10) / 10;

/** Words wrapped to lines of at most `chars` characters, at most `max` lines (the last cut with …). */
export function wrapWords(text: string, chars: number, max: number): string[] {
  const lines: string[] = [];
  let line = '';
  for (const w of text.split(/\s+/).filter(Boolean)) {
    if (`${line} ${w}`.trim().length <= chars) line = `${line} ${w}`.trim();
    else {
      if (line) lines.push(line);
      line = w.length > chars ? `${w.slice(0, chars - 1)}…` : w;
    }
  }
  if (line) lines.push(line);
  if (lines.length > max) {
    lines.length = max;
    lines[max - 1] = `${lines[max - 1]!.slice(0, chars - 1)}…`;
  }
  return lines;
}

/** What the check proved, in words, for the footer (the same claim as the top bar, and no more). */
function proven(report: CheckReport | null, checkedOn?: string): string {
  const when = checkedOn ? ` · checked ${checkedOn}` : '';
  if (!report) return `Made with illuminate${when}`;
  const off = report.summary.claims - report.summary.confirmed;
  return off ? `Made with illuminate · ${off} part${off === 1 ? '' : 's'} didn't match the code (marked ?)${when}` : `Made with illuminate · every part is in the code${when}`;
}

/** The map as an SVG, laid out with `layout` (as `layoutMap` lays it out for the page). */
export function renderSvg(map: CodeMap, report: CheckReport | null, layout: Layout, o: ExportOptions): string {
  const t = THEMES[o.theme];
  const flat = !!layout.flat;
  const boxes = map.nodes.flatMap((n) => {
    const b = boxAt(map, layout, n.id);
    return b ? [{ n, ...b }] : [];
  });
  const name = new Map(map.nodes.map((n) => [n.id, n.name]));
  const links: (Link & { label: string; absence: boolean; ok: boolean; proposed: boolean })[] = [
    ...map.edges.map((e) => ({ id: `e:${e.id}`, from: e.from, to: e.to, label: e.label, absence: false, ok: report?.edges[e.id]?.status !== 'unconfirmed', proposed: !!e.proposed })),
    ...map.absences.flatMap((a) => (a.between ? [{ id: `a:${a.id}`, from: a.between.from, to: a.between.to, label: a.claim.length > 28 ? `${a.claim.slice(0, 26)}…` : a.claim, absence: true, ok: true, proposed: false }] : [])),
  ];
  const geometry = linkGeometry(map, layout, links);
  const back = flat || layout.lanes ? new Set<string>() : loopsBack(map);

  // Labels, placed as the page places them; a label with no room becomes a number.
  const titles = flat ? [] : Object.values(layout.areas).map((a) => ({ x: a.x, y: a.y, w: Math.min(a.w, 280), h: 40 }));
  const inputs: LabelInput[] = [];
  for (const l of links) {
    const g = geometry.get(l.id);
    if (!g || !l.label) continue;
    const pts = samplePath(g.d, 6);
    inputs.push({ id: l.id, w: labelWidth(l.label), h: LABEL_H, at: { x: g.at[0], y: g.at[1] }, along: (f) => pts[Math.min(pts.length - 1, Math.max(0, Math.round(f * (pts.length - 1))))] ?? null, keep: l.absence });
  }
  const placed = placeLabels(inputs, boxes, titles);
  const numbered: string[] = [];

  // The picture's extent: boxes, areas and every arrow's path.
  const xs: number[] = [];
  const ys: number[] = [];
  for (const b of [...boxes, ...(flat ? [] : Object.values(layout.areas))]) xs.push(b.x, b.x + b.w), ys.push(b.y, b.y + b.h);
  for (const g of geometry.values()) for (const p of samplePath(g.d, 12)) xs.push(p.x), ys.push(p.y);
  const minX = Math.min(...xs) - PAD;
  const minY = Math.min(...ys) - PAD;
  const width = Math.max(...xs) - minX + PAD;
  const diagramH = Math.max(...ys) - minY + PAD;

  const body: string[] = [];
  body.push(`<defs>${(['line', 'ink', 'dead', 'ai'] as const).map((c) => `<marker id="arrow-${o.theme}-${c}" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0 0 L10 5 L0 10 z" fill="${t[c]}"/></marker>`).join('')}</defs>`);
  if (!flat) {
    for (const [id, a] of Object.entries(layout.areas)) {
      const label = map.areas.find((x) => x.id === id)?.label ?? '';
      body.push(`<rect x="${r1(a.x)}" y="${r1(a.y)}" width="${r1(a.w)}" height="${r1(a.h)}" rx="18" fill="${t.area}" stroke="${t.areaLine}"/>`);
      body.push(`<text x="${r1(a.x + 16)}" y="${r1(a.y + 26)}" font-size="12.5" font-weight="600" fill="${t.muted}">${esc(label)}</text>`);
    }
  }
  // Arrows under the boxes, as on the page.
  for (const l of links) {
    const g = geometry.get(l.id);
    if (!g) continue;
    const loop = l.id.startsWith('e:') && back.has(l.id.slice(2));
    const colour = l.absence ? 'dead' : l.proposed ? 'ai' : loop ? 'ink' : 'line';
    const dash = l.absence ? ' stroke-dasharray="6 5"' : loop ? ' stroke-dasharray="0.1 6" stroke-linecap="round"' : !l.ok || l.proposed ? ' stroke-dasharray="5 4"' : '';
    body.push(`<path data-link="${esc(l.id)}" d="${g.d}" fill="none" stroke="${t[colour]}" stroke-width="${loop ? 2.2 : 1.5}"${dash} marker-end="url(#arrow-${o.theme}-${colour})"/>`);
  }
  for (const { n, x, y, w, h } of boxes) {
    const ok = report?.nodes[n.id]?.status !== 'unconfirmed';
    const dash = n.proposed ? ' stroke-dasharray="5 4"' : !ok ? ' stroke-dasharray="5 4"' : n.kind === 'external' ? ' stroke-dasharray="2 3"' : '';
    body.push(`<rect data-box="${esc(n.id)}" x="${r1(x)}" y="${r1(y)}" width="${r1(w)}" height="${r1(h)}" rx="12" fill="${t.box}" stroke="${n.proposed ? t.ai : t.ink}" stroke-width="1.4"${dash}/>`);
    const head = n.proposed ? PROPOSED[n.proposed.kind] : KIND[n.kind];
    let ty = y + 22;
    if (head) {
      body.push(`<text x="${r1(x + 14)}" y="${r1(ty)}" font-size="10.5" fill="${n.proposed ? t.ai : t.muted}">${esc(head)}</text>`);
      ty += 18;
    }
    for (const line of wrapWords(n.name, Math.floor((w - 28) / 8.4), h > 80 ? 2 : 1)) {
      body.push(`<text x="${r1(x + 14)}" y="${r1(ty)}" font-size="14.5" font-weight="600" fill="${t.ink}">${esc(line)}</text>`);
      ty += 18;
    }
    if (h >= 80) {
      const at = n.evidence[0];
      const sub = n.symbol ? n.symbol.slice(n.symbol.indexOf('#') + 1) : at ? `${at.file.split('/').pop()}:${at.line}` : 'not in the code yet';
      const mark = n.proposed?.kind === 'add' ? '+' : ok ? '✓' : '?';
      const text = sub.length > 30 ? `${sub.slice(0, 29)}…` : sub;
      const chipW = Math.min(w - 28, (text.length + 2) * 6.6 + 16);
      const cy = y + h - 30;
      body.push(`<rect x="${r1(x + 14)}" y="${r1(cy)}" width="${r1(chipW)}" height="20" rx="10" fill="${t.chip}" stroke="${t.chipLine}"/>`);
      body.push(`<text x="${r1(x + 22)}" y="${r1(cy + 14)}" font-size="10.5" font-family="${MONO}" fill="${t.muted}"><tspan fill="${mark === '?' ? t.dead : mark === '+' ? t.ai : t.ok}">${mark}</tspan> ${esc(text)}</text>`);
    }
  }
  // Labels on top: the words where they fit, a number where they don't.
  for (const l of inputs) {
    const link = links.find((k) => k.id === l.id)!;
    const at = placed[l.id];
    if (at === 'dot' || (at && 'dot' in at)) {
      const p = at === 'dot' ? l.at : at;
      numbered.push(l.id);
      const k = numbered.length;
      body.push(`<circle cx="${r1(p.x)}" cy="${r1(p.y)}" r="10" fill="${t.box}" stroke="${link.absence ? t.dead : t.ink}" stroke-width="1.2"/>`);
      body.push(`<text x="${r1(p.x)}" y="${r1(p.y + 4.5)}" text-anchor="middle" font-size="12" font-weight="700" fill="${link.absence ? t.dead : t.ink}">${k}</text>`);
      continue;
    }
    const p = at ?? l.at;
    const words = `${link.label}${link.ok ? '' : ' ?'}`;
    body.push(`<rect x="${r1(p.x - l.w / 2)}" y="${r1(p.y - LABEL_H / 2 + 1)}" width="${r1(l.w)}" height="${LABEL_H - 2}" rx="6" fill="${t.label}"/>`);
    body.push(`<text x="${r1(p.x)}" y="${r1(p.y + 4)}" text-anchor="middle" font-size="12" fill="${link.absence ? t.dead : t.muted}">${esc(words)}</text>`);
  }

  // Under the diagram: the numbered labels, what the dotted and dashed lines mean, each box's explanation if asked.
  const list: { mark?: number; text: string; tone: 'ink' | 'muted' | 'dead' }[] = [];
  numbered.forEach((id, i) => {
    const l = links.find((k) => k.id === id)!;
    list.push({ mark: i + 1, text: `${name.get(l.from)} → ${name.get(l.to)}: ${l.absence ? map.absences.find((a) => `a:${a.id}` === id)?.claim ?? l.label : l.label}`, tone: l.absence ? 'dead' : 'ink' });
  });
  const keys: string[] = [];
  if (links.some((l) => l.id.startsWith('e:') && back.has(l.id.slice(2)))) keys.push('dotted arrows go back to an earlier step (a loop)');
  if (links.some((l) => l.absence)) keys.push('red dashed arrows are missing connections');
  if (links.some((l) => !l.ok) || map.nodes.some((n) => report?.nodes[n.id]?.status === 'unconfirmed')) keys.push('? marks what the checker couldn\'t find in the code');
  if (map.nodes.some((n) => n.proposed) || links.some((l) => l.proposed)) keys.push('purple dashed parts are proposed, not built');
  if (keys.length) list.push({ text: `Key: ${keys.join(' · ')}`, tone: 'muted' });
  if (o.notes) {
    for (const n of map.nodes) {
      const text = n.explain?.concept?.trim();
      if (text) for (const [i, line] of wrapWords(`${n.name}: ${text}`, Math.max(40, Math.floor((width - 2 * PAD) / 7)), 6).entries()) list.push({ text: i ? `   ${line}` : line, tone: 'muted' });
    }
  }
  const listTop = minY + diagramH + 4;
  list.forEach((row, i) => {
    const y = listTop + 14 + i * LINE;
    if (row.mark) {
      body.push(`<circle cx="${r1(minX + PAD + 9)}" cy="${r1(y - 4)}" r="9" fill="${t.box}" stroke="${t[row.tone]}" stroke-width="1.1"/><text x="${r1(minX + PAD + 9)}" y="${r1(y)}" text-anchor="middle" font-size="11" font-weight="700" fill="${t[row.tone]}">${row.mark}</text>`);
      body.push(`<text x="${r1(minX + PAD + 26)}" y="${r1(y)}" font-size="12.5" fill="${t[row.tone]}">${esc(row.text)}</text>`);
    } else body.push(`<text x="${r1(minX + PAD)}" y="${r1(y)}" font-size="12.5" fill="${t[row.tone]}">${esc(row.text)}</text>`);
  });
  const footY = listTop + 14 + list.length * LINE + (list.length ? 12 : 0);
  body.push(`<text x="${r1(minX + PAD)}" y="${r1(footY)}" font-size="11" fill="${t.muted}">${esc(proven(report, o.checkedOn))}</text>`);
  const height = footY - minY + 14;

  return [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${r1(minX)} ${r1(minY)} ${r1(width)} ${r1(height)}" width="${Math.ceil(width)}" height="${Math.ceil(height)}" font-family="${FONT}">`,
    `<title>${esc(map.question)}</title>`,
    ...body,
    '</svg>',
  ].join('\n');
}

/** The map as the page lays it out (`layoutMap`, what answers added included), as an SVG. */
export async function exportSvg(map: CodeMap, report: CheckReport | null, added: ReadonlySet<string>, o: ExportOptions): Promise<string> {
  return renderSvg(map, report, await layoutMap(map, [], added), o);
}
