// A map as a standalone SVG for documentation: drawn from the same layout and arrow paths as the page (layout.ts,
// paths.ts), with a transparent background, in light or dark. A static picture can't be pointed at, so a label with no
// room for its words becomes a number on its arrow, listed under the diagram. The footer says what the check proved, as
// the top bar does. Pure: the same map, report and options always make the same SVG.
import { placeLabels, type LabelInput } from './labels';
import { labelWidth, layoutMap, loopsBack, type Layout, type Splits } from './layout';
import { boxAt, linkGeometry, type Link } from './paths';
import { samplePath } from './score';
import type { CheckReport, CodeMap } from './types';
import { captionOf, marksIn, type Change, type Ghost, type Proposed, type Version } from './views';

export type ExportTheme = 'light' | 'dark';
export type ExportOptions = {
  theme: ExportTheme;
  /** List each box's explanation under the diagram, for a picture that has to stand on its own. */
  notes?: boolean;
  /** When it was checked, as shown in the footer (e.g. "Nov 29, 2026"). */
  checkedOn?: string;
  /** Which version to draw, on a map of a change or with a proposal (views.ts); the page's version by default. */
  version?: Version;
  /** Only the diagram: no list under it and no footer (a preview, not a picture that has to stand on its own). */
  bare?: boolean;
  /** Boxes shown as their kinds (answers' `split`): drawn as a frame around them, as on the page. */
  frames?: readonly string[];
};

const THEMES = {
  light: { ink: '#1e2421', muted: '#69716c', line: '#8b938d', area: 'rgba(30,36,33,0.035)', areaLine: '#dcdfd8', box: '#ffffff', chip: '#f3f4f1', chipLine: '#dcdfd8', ok: '#2d7a55', dead: '#cf4a33', ai: '#6b4bb0', changed: '#a8620c', label: 'rgba(251,251,249,0.94)', action: '#eef5f4' },
  dark: { ink: '#eef1ee', muted: '#9da7a2', line: '#7d8782', area: 'rgba(238,241,238,0.04)', areaLine: '#3b4344', box: '#23292a', chip: '#2d3435', chipLine: '#3b4344', ok: '#5fbf8f', dead: '#ef7a63', ai: '#a98be0', changed: '#e3a24f', label: 'rgba(35,41,42,0.94)', action: '#26393a' },
} as const;
/** The ways through a map names, in the colours the page gives them (journey.css), in the order they are given out. */
const BRANCH = { light: ['#2f6bd3', '#c23b7c', '#12838c', '#5d6b80', '#8a5a3b'], dark: ['#7ea8f5', '#ef8bbb', '#5ec4cc', '#a3afc0', '#cf9e7c'] } as const;
const FONT = `'Instrument Sans', ui-sans-serif, system-ui, -apple-system, 'Segoe UI', sans-serif`;
const MONO = `ui-monospace, 'SF Mono', Menlo, Consolas, monospace`;
const KIND: Record<string, string> = { entry: 'Where it starts', store: 'Saved data', external: 'Outside the app', job: 'Background job', screen: 'Screen', action: 'Action', choice: 'Choice' };
// What the page calls things (graph.tsx), so a picture says the same.
const PROPOSAL: Record<Proposed['kind'], Record<Proposed['state'], string>> = { add: { pending: 'Proposed', done: 'Now in the code' }, change: { pending: 'Would change', done: 'Changed' }, remove: { pending: 'Would be removed', done: 'Removed' } };
const QUIET: Record<Proposed['kind'], string> = { add: 'New', change: 'Changed', remove: 'Removed' };
const CHANGE: Record<Change, { label: string; mark: string }> = { added: { label: 'Added', mark: '+' }, changed: { label: 'Changed', mark: '~' }, removed: { label: 'Removed', mark: '−' } };
const GHOST: Record<Ghost, string> = { later: 'Not there yet', gone: 'Gone', unbuilt: 'Not built yet', other: 'Other option', dropped: 'Would go', off: 'Switched off' };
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
  const journey = map.view === 'journey';

  // The version drawn (views.ts): what isn't in it is a faint outline, proposals and changes look as on the page.
  const version: Version = o.version ?? { when: 'both', plan: 'both' };
  const marks = marksIn(map, report, version);
  /** A proposal's look; without a check report, what the map proposes, still to be built. */
  const proposalAt = (id: string, proposed?: { kind: Proposed['kind'] }): Proposed | null => (report ? marks.proposal(id) : proposed ? { kind: proposed.kind, state: 'pending' } : null);
  const changeColour = (c: Change | null) => (c === 'added' ? t.ok : c === 'removed' ? t.dead : c === 'changed' ? t.changed : null);
  const seen = { ghost: false, off: false, change: new Set<Change>() };

  // Ways through: each named one in its colour, as on the page (a box by its own name, an arrow by its own or its ends').
  const ways = layout.branches ?? [];
  const colourOf = (name: string | undefined) => (name && ways.includes(name) ? BRANCH[o.theme][ways.indexOf(name) % BRANCH[o.theme].length]! : null);
  const nodeWay = (id: string) => colourOf(map.nodes.find((n) => n.id === id)?.branch);
  const linkWay = (l: Link) => {
    const e = map.edges.find((x) => `e:${x.id}` === l.id);
    if (!e) return null;
    return colourOf(e.branch ?? map.nodes.find((n) => n.id === e.to)?.branch ?? map.nodes.find((n) => n.id === e.from)?.branch);
  };

  // A journey's stages: each one's name over its first box (on the main path when it has branches), as on the page.
  const stageAt = new Map<string, string>();
  if (journey) {
    const off = (n: { branch?: string }) => (ways.length && n.branch ? 1 : 0);
    for (const a of map.areas) {
      const first = map.nodes
        .filter((n) => n.area === a.id && layout.nodes[n.id])
        .sort((x, y) => off(x) - off(y) || layout.nodes[x.id]!.x - layout.nodes[y.id]!.x || layout.nodes[x.id]!.y - layout.nodes[y.id]!.y)[0];
      if (first) stageAt.set(first.id, a.label);
    }
  }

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
  for (const { n, y } of boxes) if (stageAt.has(n.id)) ys.push(y - 26);
  for (const g of geometry.values()) for (const p of samplePath(g.d, 12)) xs.push(p.x), ys.push(p.y);
  // And every label with its words, which can sit past the end of its arrow's line (on one down the map's side).
  for (const l of inputs) {
    const at = placed[l.id];
    if (at === 'dot' || (at && 'dot' in at)) continue;
    const p = at ?? l.at;
    xs.push(p.x - l.w / 2, p.x + l.w / 2);
    ys.push(p.y - LABEL_H / 2, p.y + LABEL_H / 2);
  }
  const minX = Math.min(...xs) - PAD;
  const minY = Math.min(...ys) - PAD;
  const width = Math.max(...xs) - minX + PAD;
  const diagramH = Math.max(...ys) - minY + PAD;

  const body: string[] = [];
  // The arrowheads go here once every arrow is drawn and their colours are known.
  const defsAt = body.length;
  body.push('');
  if (!flat) {
    for (const [id, a] of Object.entries(layout.areas)) {
      const label = map.areas.find((x) => x.id === id)?.label ?? '';
      body.push(`<rect x="${r1(a.x)}" y="${r1(a.y)}" width="${r1(a.w)}" height="${r1(a.h)}" rx="18" fill="${t.area}" stroke="${t.areaLine}"/>`);
      body.push(`<text x="${r1(a.x + 16)}" y="${r1(a.y + 26)}" font-size="12.5" font-weight="600" fill="${t.muted}">${esc(label)}</text>`);
    }
  }
  // Arrowheads, one per colour used.
  const markers = new Map<string, string>();
  const markerFor = (colour: string) => {
    if (!markers.has(colour)) markers.set(colour, `arrow-${o.theme}-${markers.size}`);
    return markers.get(colour)!;
  };
  // Arrows under the boxes, as on the page. A missing connection is about the code now, so it isn't in the before.
  const drawnLinks = links.filter((l) => !(l.absence && marks.when === 'before'));
  const linkLook = new Map<string, { colour: string; faint: boolean; mark: string }>();
  for (const l of drawnLinks) {
    const g = geometry.get(l.id);
    if (!g) continue;
    const eid = l.id.startsWith('e:') ? l.id.slice(2) : null;
    const edge = eid ? map.edges.find((x) => x.id === eid) : undefined;
    const ghost = (eid ? marks.ghost(eid) : null) ?? marks.ghost(l.from) ?? marks.ghost(l.to);
    const prop = eid && !ghost ? proposalAt(eid, edge?.proposed) : null;
    const change = eid && !ghost ? marks.drawnAs(marks.changeOf(eid)) : null;
    const pending = !!prop && prop.state === 'pending' && !prop.quiet;
    if (ghost === 'off') seen.off = true;
    else if (ghost) seen.ghost = true;
    if (change) seen.change.add(change);
    const loop = !!eid && back.has(eid);
    const way = l.absence || ghost ? null : linkWay(l);
    const colour = ghost ? t.line : l.absence ? t.dead : pending ? way ?? t.ai : changeColour(change) ?? way ?? (loop ? t.ink : t.line);
    const dash = ghost ? ' stroke-dasharray="4 4"' : l.absence ? ' stroke-dasharray="6 5"' : loop ? ' stroke-dasharray="0.1 6" stroke-linecap="round"' : !l.ok || pending || change === 'removed' ? ' stroke-dasharray="5 4"' : '';
    const mark = (prop?.kind === 'add' && pending) ? '+ ' : change ? `${CHANGE[change].mark} ` : '';
    linkLook.set(l.id, { colour, faint: !!ghost, mark });
    body.push(`<path data-link="${esc(l.id)}" d="${g.d}" fill="none" stroke="${colour}" stroke-width="${loop ? 2.2 : way || change ? 1.8 : 1.5}"${dash}${ghost ? ' opacity="0.45"' : ''} marker-end="url(#${markerFor(colour)})"/>`);
  }
  for (const { n, x, y, w, h } of boxes) {
    const ok = report?.nodes[n.id]?.status !== 'unconfirmed';
    const ghost = marks.ghost(n.id);
    const prop = ghost ? null : proposalAt(n.id, n.proposed);
    const change = ghost ? null : marks.drawnAs(marks.changeOf(n.id));
    const pending = !!prop && prop.state === 'pending' && !prop.quiet;
    if (ghost === 'off') seen.off = true;
    else if (ghost) seen.ghost = true;
    if (change) seen.change.add(change);
    const way = ghost ? null : nodeWay(n.id);
    const stroke = ghost ? t.line : changeColour(change) ?? way ?? (pending ? t.ai : t.ink);
    const badge = ghost ? GHOST[ghost] : prop ? (prop.quiet && prop.state === 'pending' ? QUIET[prop.kind] : PROPOSAL[prop.kind][prop.state]) : change ? (change === 'changed' && marks.when === 'before' ? 'Changes later' : CHANGE[change].label) : null;
    const badgeColour = ghost ? t.muted : prop ? way ?? t.ai : changeColour(change) ?? t.muted;
    const nameColour = ghost ? t.muted : t.ink;
    const strike = change === 'removed' ? ' text-decoration="line-through"' : '';
    const boxDash = ghost ? ' stroke-dasharray="4 4"' : pending || !ok ? ' stroke-dasharray="5 4"' : n.kind === 'external' ? ' stroke-dasharray="2 3"' : '';
    body.push(ghost ? '<g opacity="0.55">' : '<g>');
    if (o.frames?.includes(n.id)) {
      // A box shown as its kinds: a frame with its name on top; its kinds are boxes of their own, drawn inside it.
      body.push(`<rect data-box="${esc(n.id)}" x="${r1(x)}" y="${r1(y)}" width="${r1(w)}" height="${r1(h)}" rx="16" fill="none" stroke="${stroke}" stroke-width="1.4" stroke-dasharray="6 4"/>`);
      body.push(`<text x="${r1(x + 14)}" y="${r1(y + 22)}" font-size="13" font-weight="700" fill="${nameColour}">${esc(n.name)}<tspan font-weight="400" fill="${t.muted}"> · one of these</tspan></text>`);
      body.push('</g>');
      continue;
    }
    if (journey) {
      // A journey shows only the person's steps: a screen is a card, an action a pill, a choice a diamond. No code.
      const dash = boxDash;
      const fill = ghost ? 'none' : n.kind === 'action' ? t.action : t.box;
      const tint = way ? `<rect x="${r1(x)}" y="${r1(y)}" width="${r1(w)}" height="${r1(h)}" rx="${n.kind === 'action' ? r1(h / 2) : 12}" fill="${way}" fill-opacity="0.07"/>` : '';
      if (n.kind === 'choice') {
        body.push(`<polygon data-box="${esc(n.id)}" points="${r1(x + w / 2)},${r1(y)} ${r1(x + w)},${r1(y + h / 2)} ${r1(x + w / 2)},${r1(y + h)} ${r1(x)},${r1(y + h / 2)}" fill="${ghost ? 'none' : t.box}" stroke="${stroke}" stroke-width="1.6"${dash}/>`);
        if (way) body.push(`<polygon points="${r1(x + w / 2)},${r1(y)} ${r1(x + w)},${r1(y + h / 2)} ${r1(x + w / 2)},${r1(y + h)} ${r1(x)},${r1(y + h / 2)}" fill="${way}" fill-opacity="0.09"/>`);
      } else {
        body.push(`<rect data-box="${esc(n.id)}" x="${r1(x)}" y="${r1(y)}" width="${r1(w)}" height="${r1(h)}" rx="${n.kind === 'action' ? r1(h / 2) : 12}" fill="${fill}" stroke="${stroke}" stroke-width="${way ? 2 : 1.4}"${dash}/>`);
        if (tint) body.push(tint);
      }
      // The name in the middle, wrapped to the box (a diamond's middle is narrower).
      const room = n.kind === 'choice' ? w * 0.6 : w - 24;
      const lines = wrapWords(n.name, Math.max(8, Math.floor(room / 7.6)), n.kind === 'choice' ? 3 : Math.max(1, Math.floor((h - 12) / 17)));
      const tags = [badge, ok || ghost ? null : '?'].filter(Boolean).join(' · ');
      const note = n.kind === 'external' ? 'Outside the app' : '';
      const rows = lines.length + (tags ? 1 : 0) + (note ? 1 : 0);
      let ty = y + h / 2 - ((rows - 1) * 17) / 2 + 5;
      if (tags) {
        body.push(`<text x="${r1(x + w / 2)}" y="${r1(ty)}" text-anchor="middle" font-size="10.5" font-weight="600" fill="${badge ? badgeColour : t.dead}">${esc(tags)}</text>`);
        ty += 17;
      }
      for (const line of lines) {
        body.push(`<text x="${r1(x + w / 2)}" y="${r1(ty)}" text-anchor="middle" font-size="${n.kind === 'choice' ? 13 : 14}" font-weight="600" fill="${nameColour}"${strike}>${esc(line)}</text>`);
        ty += 17;
      }
      if (note) body.push(`<text x="${r1(x + w / 2)}" y="${r1(ty)}" text-anchor="middle" font-size="10.5" fill="${t.muted}">${note}</text>`);
      const stage = stageAt.get(n.id);
      if (stage) body.push(`<text x="${r1(x + 2)}" y="${r1(y - 10)}" font-size="11.5" font-weight="600" letter-spacing="0.5" fill="${t.muted}">${esc(stage.toUpperCase())}</text>`);
      body.push('</g>');
      continue;
    }
    body.push(`<rect data-box="${esc(n.id)}" x="${r1(x)}" y="${r1(y)}" width="${r1(w)}" height="${r1(h)}" rx="12" fill="${ghost ? 'none' : t.box}" stroke="${stroke}" stroke-width="${way || change ? 1.8 : 1.4}"${boxDash}/>`);
    // A way through shows as a band of its colour along the top, as on the page.
    if (way) body.push(`<path d="M ${r1(x + 1)} ${r1(y + 12)} Q ${r1(x + 1)} ${r1(y + 1)} ${r1(x + 12)} ${r1(y + 1)} L ${r1(x + w - 12)} ${r1(y + 1)} Q ${r1(x + w - 1)} ${r1(y + 1)} ${r1(x + w - 1)} ${r1(y + 12)} L ${r1(x + w - 1)} ${r1(y + 5)} L ${r1(x + 1)} ${r1(y + 5)} Z" fill="${way}" fill-opacity="0.7"/>`);
    // A kind inside a frame is shorter: its name and code line, no heading.
    const compact = h < 80;
    const head = compact ? null : badge ?? KIND[n.kind];
    let ty = y + (compact ? 24 : 22);
    if (head) {
      body.push(`<text x="${r1(x + 14)}" y="${r1(ty)}" font-size="10.5"${badge ? ' font-weight="600"' : ''} fill="${badge ? badgeColour : t.muted}">${esc(head)}</text>`);
      ty += 18;
    }
    const name = change === 'changed' && marks.when === 'before' && n.nameBefore ? n.nameBefore : n.name;
    for (const line of wrapWords(name, Math.floor((w - 28) / 8.4), h > 80 ? 2 : 1)) {
      body.push(`<text x="${r1(x + 14)}" y="${r1(ty)}" font-size="14.5" font-weight="600" fill="${nameColour}"${strike}>${esc(line)}</text>`);
      ty += 18;
    }
    // In Before or After, a box that changed says what it did then or does now in place of its code line, as on the page.
    const delta = change === 'changed' && marks.when !== 'both' ? (marks.when === 'before' ? n.before : n.after) ?? null : null;
    if (h >= 80 && delta) {
      const word = marks.when === 'before' ? 'WAS' : 'NOW';
      const text = delta.length > 34 ? `${delta.slice(0, 33)}…` : delta;
      const chipW = Math.min(w - 28, text.length * 6.4 + 46);
      const cy = y + h - 30;
      body.push(`<rect x="${r1(x + 14)}" y="${r1(cy)}" width="${r1(chipW)}" height="20" rx="10" fill="${t.chip}" stroke="${t.changed}" stroke-opacity="0.5"/>`);
      body.push(`<text x="${r1(x + 22)}" y="${r1(cy + 14)}" font-size="11" fill="${t.ink}"><tspan font-size="9.5" font-weight="600" letter-spacing="0.4" fill="${t.changed}">${word}</tspan> ${esc(text)}</text>`);
    } else if (h >= 80 || compact) {
      const at = n.evidence[0];
      const sub = n.symbol ? n.symbol.slice(n.symbol.indexOf('#') + 1) : at ? `${at.file.split('/').pop()}:${at.line}` : 'not in the code yet';
      const mark = (prop?.kind === 'add' && pending) || ghost === 'unbuilt' || ghost === 'other' ? '+' : change && ok ? CHANGE[change].mark : ok ? '✓' : '?';
      const text = sub.length > 30 ? `${sub.slice(0, 29)}…` : sub;
      const chipW = Math.min(w - 28, (text.length + 2) * 6.6 + 16);
      const cy = y + h - (compact ? 26 : 30);
      body.push(`<rect x="${r1(x + 14)}" y="${r1(cy)}" width="${r1(chipW)}" height="20" rx="10" fill="${t.chip}" stroke="${t.chipLine}"/>`);
      body.push(`<text x="${r1(x + 22)}" y="${r1(cy + 14)}" font-size="10.5" font-family="${MONO}" fill="${t.muted}"><tspan fill="${mark === '?' ? t.dead : mark === '+' && !change ? t.ai : changeColour(change) ?? t.ok}">${mark}</tspan> ${esc(text)}</text>`);
    }
    body.push('</g>');
  }
  // Labels on top: the words where they fit, a number where they don't.
  for (const l of inputs) {
    const link = links.find((k) => k.id === l.id)!;
    const look = linkLook.get(l.id);
    if (!look) continue;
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
    const words = `${look.mark}${link.label}${link.ok ? '' : ' ?'}`;
    body.push(`<rect x="${r1(p.x - l.w / 2)}" y="${r1(p.y - LABEL_H / 2 + 1)}" width="${r1(l.w)}" height="${LABEL_H - 2}" rx="6" fill="${t.label}"/>`);
    body.push(`<text x="${r1(p.x)}" y="${r1(p.y + 4)}" text-anchor="middle" font-size="12" fill="${link.absence ? t.dead : look.faint ? t.muted : look.colour !== t.line && look.colour !== t.ink ? look.colour : t.muted}"${look.faint ? ' opacity="0.6"' : ''}>${esc(words)}</text>`);
  }

  // Under the diagram: the numbered labels, what the dotted and dashed lines mean, each box's explanation if asked.
  const list: { mark?: number; text: string; tone: 'ink' | 'muted' | 'dead'; ways?: boolean; bold?: boolean }[] = [];
  // Which version this is, when the map has more than one: a picture pasted elsewhere can't say otherwise.
  const caption = o.version ? captionOf(map, report, o.version) : null;
  if (caption) list.push({ text: caption, tone: 'ink', bold: true });
  if (ways.length) list.push({ text: '', tone: 'ink', ways: true });
  numbered.forEach((id, i) => {
    const l = links.find((k) => k.id === id)!;
    list.push({ mark: i + 1, text: `${name.get(l.from)} → ${name.get(l.to)}: ${l.absence ? map.absences.find((a) => `a:${a.id}` === id)?.claim ?? l.label : l.label}`, tone: l.absence ? 'dead' : 'ink' });
  });
  const keys: string[] = [];
  if (links.some((l) => l.id.startsWith('e:') && back.has(l.id.slice(2)))) keys.push('dotted arrows go back to an earlier step (a loop)');
  if (links.some((l) => l.absence)) keys.push('red dashed arrows are missing connections');
  if (links.some((l) => !l.ok) || map.nodes.some((n) => report?.nodes[n.id]?.status === 'unconfirmed')) keys.push('? marks what the checker couldn\'t find in the code');
  if (seen.ghost) keys.push('faint outlines aren\'t in this version');
  if (seen.off) keys.push('faint outlines are on ways through left out of this picture');
  if (seen.change.size) keys.push([...seen.change].map((c) => `${c === 'added' ? 'green' : c === 'changed' ? 'amber' : 'red'}: ${c}`).join(', ') + (report?.since?.commit ? ` since ${report.since.commit.slice(0, 7)}` : ''));
  if (map.nodes.some((n) => n.proposed) || links.some((l) => l.proposed)) keys.push(ways.length ? 'dashed parts are proposed, not built (in their way\'s colour)' : 'purple dashed parts are proposed, not built');
  if (keys.length) list.push({ text: `Key: ${keys.join(' · ')}`, tone: 'muted' });
  if (o.notes) {
    for (const n of map.nodes) {
      const text = n.explain?.concept?.trim();
      if (text) for (const [i, line] of wrapWords(`${n.name}: ${text}`, Math.max(40, Math.floor((width - 2 * PAD) / 7)), 6).entries()) list.push({ text: i ? `   ${line}` : line, tone: 'muted' });
    }
  }
  if (o.bare) list.length = 0;
  const listTop = minY + diagramH + 4;
  list.forEach((row, i) => {
    const y = listTop + 14 + i * LINE;
    if (row.ways) {
      // "Ways through: ▭ Main path ▭ Picks a box …", each swatch in its colour.
      let x = minX + PAD;
      body.push(`<text x="${r1(x)}" y="${r1(y)}" font-size="12.5" font-weight="600" fill="${t.ink}">Ways through</text>`);
      x += 96;
      const left = new Set(version.off ?? []);
      for (const [label, colour] of [[journey ? 'Main path' : 'Shared', t.ink] as const, ...ways.map((wName, k) => [left.has(wName) ? `${wName} (left out)` : wName, BRANCH[o.theme][k % BRANCH[o.theme].length]!] as const)]) {
        body.push(`<rect x="${r1(x)}" y="${r1(y - 10)}" width="12" height="12" rx="3" fill="${colour}" fill-opacity="${colour === t.ink ? 0 : 0.18}" stroke="${colour}" stroke-width="1.5"/>`);
        body.push(`<text x="${r1(x + 18)}" y="${r1(y)}" font-size="12.5" fill="${t.ink}">${esc(label)}</text>`);
        x += 18 + label.length * 7 + 22;
      }
      return;
    }
    if (row.mark) {
      body.push(`<circle cx="${r1(minX + PAD + 9)}" cy="${r1(y - 4)}" r="9" fill="${t.box}" stroke="${t[row.tone]}" stroke-width="1.1"/><text x="${r1(minX + PAD + 9)}" y="${r1(y)}" text-anchor="middle" font-size="11" font-weight="700" fill="${t[row.tone]}">${row.mark}</text>`);
      body.push(`<text x="${r1(minX + PAD + 26)}" y="${r1(y)}" font-size="12.5" fill="${t[row.tone]}">${esc(row.text)}</text>`);
    } else body.push(`<text x="${r1(minX + PAD)}" y="${r1(y)}" font-size="12.5"${row.bold ? ' font-weight="600"' : ''} fill="${t[row.tone]}">${esc(row.text)}</text>`);
  });
  const footY = listTop + 14 + list.length * LINE + (list.length ? 12 : 0);
  if (!o.bare) body.push(`<text x="${r1(minX + PAD)}" y="${r1(footY)}" font-size="11" fill="${t.muted}">${esc(proven(report, o.checkedOn))}</text>`);
  const height = o.bare ? listTop - minY : footY - minY + 14;
  body[defsAt] = `<defs>${[...markers].map(([colour, id]) => `<marker id="${id}" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0 0 L10 5 L0 10 z" fill="${colour}"/></marker>`).join('')}</defs>`;

  return [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${r1(minX)} ${r1(minY)} ${r1(width)} ${r1(height)}" width="${Math.ceil(width)}" height="${Math.ceil(height)}" font-family="${FONT}">`,
    `<title>${esc(map.question)}</title>`,
    ...body,
    '</svg>',
  ].join('\n');
}

/** The map as the page lays it out (`layoutMap`, what answers added included), as an SVG. */
export async function exportSvg(map: CodeMap, report: CheckReport | null, added: ReadonlySet<string>, o: ExportOptions, splits: Splits | null = null): Promise<string> {
  return renderSvg(map, report, await layoutMap(map, [], added, new Set(), splits), { ...o, ...(splits ? { frames: Object.keys(splits.into) } : {}) });
}
