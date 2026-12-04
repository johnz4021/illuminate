// Going inside a box and back out: the box's outline grows to fill the canvas and the map of its inside appears in it;
// going out, the canvas shrinks back into the box. Back and forward in the browser get the arriving half of the same
// movement. An area opens the same way. Which box or area opens into which map is the server's to say (`insides` on a
// map, `parent.box` or `parent.area` on the inside).
import { pageUrl } from './api';
import { navigate } from './nav';
import type { CodeMap, MapEdge } from './types';

/** A box (`box` on the map `parent`; with `area`, an area of it) and the map of its inside (`child`). */
export type SubLink = { parent: string; box: string; child: string; area?: boolean };

/**
 * The outer map's arrows into and out of what a link opens: one box, or every box of an area (an arrow between two of
 * its boxes is inside it, not into it).
 */
export function crossing(outer: Pick<CodeMap, 'nodes' | 'edges'>, link: Pick<SubLink, 'box' | 'area'>): { into: MapEdge[]; out: MapEdge[] } {
  const inside = new Set(link.area ? outer.nodes.filter((n) => n.area === link.box).map((n) => n.id) : [link.box]);
  return {
    into: outer.edges.filter((e) => inside.has(e.to) && !inside.has(e.from)),
    out: outer.edges.filter((e) => inside.has(e.from) && !inside.has(e.to)),
  };
}

const DURATION = 520;
const EASE = 'cubic-bezier(0.45, 0, 0.2, 1)';
const reduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

type Arrival = { kind: 'in' | 'out'; link: SubLink };
let pending: Arrival | null = null;
let lastMap: string | null = null;
let frame: HTMLElement | null = null;
/** The inside map we just went into, so going back out steps back in history instead of adding to it. */
let entered: string | null = null;

const canvasRect = () => document.querySelector('.canvas')?.getBoundingClientRect() ?? null;
/** The box, or the area's outline, that a link opens from. */
const boxEl = (link: SubLink) => link.area
  ? document.querySelector<HTMLElement>(`.react-flow__node[data-id="${CSS.escape(`area:${link.box}`)}"] .area`)
  : document.querySelector<HTMLElement>(`.react-flow__node[data-id="${CSS.escape(link.box)}"] .step`);
const renderer = () => document.querySelector<HTMLElement>('.canvas .react-flow__renderer');
const rect = (r: DOMRect) => ({ left: `${r.left}px`, top: `${r.top}px`, width: `${r.width}px`, height: `${r.height}px` });

function makeFrame(r: DOMRect, filled: boolean): HTMLElement {
  frame?.remove();
  const f = document.createElement('div');
  f.className = filled ? 'zoom-frame filled' : 'zoom-frame';
  Object.assign(f.style, rect(r));
  document.body.append(f);
  frame = f;
  return f;
}

function dropFrame(fade = 200) {
  const f = frame;
  frame = null;
  if (!f) return;
  if (!fade) { f.remove(); return; }
  void f.animate([{ opacity: 1 }, { opacity: 0 }], { duration: fade, fill: 'forwards' }).finished.then(() => f.remove());
}

/** The map's drawing, zoomed about a point on screen (the box's middle): the camera moving in or out. */
function zoomMap(from: number, to: number, about: DOMRect | null, fade: [number, number]) {
  const el = renderer();
  if (!el) return null;
  const r = el.getBoundingClientRect();
  if (about) el.style.transformOrigin = `${about.left + about.width / 2 - r.left}px ${about.top + about.height / 2 - r.top}px`;
  return el.animate(
    [{ transform: `scale(${from})`, opacity: fade[0] }, { transform: `scale(${to})`, opacity: fade[1] }],
    { duration: DURATION, easing: EASE, fill: 'forwards' },
  );
}

/** Into the map inside a box: its outline grows to fill the canvas while the map zooms in behind it. */
export async function goInto(link: SubLink) {
  const box = boxEl(link);
  const c = canvasRect();
  pending = { kind: 'in', link };
  entered = link.child;
  if (!box || !c || reduced()) { navigate(pageUrl(link.child)); return; }
  const b = box.getBoundingClientRect();
  const f = makeFrame(b, false);
  zoomMap(1, 2.4, b, [1, 0]);
  await f.animate(
    [{ ...rect(b), borderRadius: '16px', backgroundColor: 'var(--surface)' }, { ...rect(c), borderRadius: '0px', backgroundColor: 'var(--bg)' }],
    { duration: DURATION, easing: EASE, fill: 'forwards' },
  ).finished;
  f.classList.add('filled');
  navigate(pageUrl(link.child));
}

/** Out to the map this one is inside of: this map shrinks away, and the next one zooms out from the box. */
export async function goOut(link: SubLink) {
  const c = canvasRect();
  pending = { kind: 'out', link };
  const back = () => {
    if (entered === link.child) { entered = null; history.back(); } else navigate(pageUrl(link.parent));
  };
  if (!c || reduced()) { back(); return; }
  const f = makeFrame(c, true);
  zoomMap(1, 0.85, null, [1, 0]);
  await f.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 220, fill: 'forwards' }).finished;
  back();
}

/**
 * How this map was arrived at: from the map it is the inside of (`into`), or from the inside of one of its boxes
 * (`insides`), by our own buttons or by back and forward. Called once the map is loaded, so both are known.
 */
export function arrivalAt(mapId: string, into: SubLink | null, insides: readonly SubLink[]): Arrival | null {
  const p = pending;
  pending = null;
  if (p && (p.kind === 'in' ? p.link.child : p.link.parent) === mapId) return p;
  if (into && lastMap === into.parent) return { kind: 'in', link: into };
  const out = insides.find((l) => l.child === lastMap);
  return out ? { kind: 'out', link: out } : null;
}

/** Arriving at a map that turned out to have no movement to finish: take away the frame the last one left. */
export function noArrival() {
  dropFrame(0);
}

export function leftMap(mapId: string) {
  lastMap = mapId;
  if (entered && mapId === entered) entered = null; // left the inside some other way
}

/** Once the arriving map is laid out and fitted: finish the movement. */
export function settle(a: Arrival) {
  const c = canvasRect();
  if (!c || reduced()) { dropFrame(0); return; }
  if (a.kind === 'in') {
    zoomMap(0.55, 1, null, [0, 1]);
    dropFrame(320);
    return;
  }
  // Out: the canvas shrinks back into the box it came from, and the map zooms out around it.
  const box = boxEl(a.link);
  if (!box) { dropFrame(); return; }
  const b = box.getBoundingClientRect();
  const f = frame ?? makeFrame(c, true);
  zoomMap(2.4, 1, b, [0, 1]);
  void f.animate(
    [{ ...rect(c), borderRadius: '0px', backgroundColor: 'var(--bg)' }, { ...rect(b), borderRadius: '16px', backgroundColor: 'transparent' }],
    { duration: DURATION, easing: EASE, fill: 'forwards' },
  ).finished.then(() => {
    dropFrame(160);
    box.classList.add('came-from');
    window.setTimeout(() => box.classList.remove('came-from'), 1400);
  });
}
