// What the page shows around the inside of a box or an area. On the outer map, its bubble says what's inside it: a
// preview to go into, that it's being drawn, or a button to draw it, with the kind of map (only on boxes and areas the
// code finds have enough inside them). On the inside, the outer map's arrows into and out of it sit faintly at the
// edges, beside where the inside map starts and ends, so you can see where you are.
import { useEffect, useState } from 'react';
import { useStore } from '@xyflow/react';
import { api, pageUrl } from './api';
import { asksInChat } from './asking';
import { exportSvg } from './export';
import { navigate } from './nav';
import { crossing, type SubLink } from './submap';
import type { CodeMap, Insides, MapKind, PageAgent } from './types';

/**
 * How the map Claude would draw is shown, in the person's words: nothing for the usual map, a few words for the others.
 * The kind is Claude's call (or what their question asked for), never a choice put to them.
 */
export const shownAs = (kind: MapKind | null | undefined): string =>
  kind === 'journey' ? ', shown as what someone sees and does, screen by screen' : kind === 'timeline' ? ', shown as who hands off to whom, in turn' : '';

/** The same, as a few words after a button's name ("· screen by screen"); nothing for the usual map. */
export const kindTag = (kind: MapKind | null | undefined): string =>
  kind === 'journey' ? ' · screen by screen' : kind === 'timeline' ? ' · who does what, in turn' : '';

/** A long question cut to fit on a button, at a word. */
export const short = (text: string, max = 60): string => {
  if (text.length <= max) return text;
  const cut = text.slice(0, max);
  return `${cut.slice(0, Math.max(cut.lastIndexOf(' '), max / 2)).replace(/[\s,;:.]+$/, '')}…`;
};

/** The map inside a box, small and without its footer, in the box's bubble. */
function Preview({ child, onOpen }: { child: string; onOpen: () => void }) {
  const [shot, setShot] = useState<{ src: string; steps: number } | null>(null);
  useEffect(() => {
    let live = true;
    void api.get(child).then(async (p) => {
      if (!p.map) return;
      const dark = matchMedia('(prefers-color-scheme: dark)').matches;
      const svg = await exportSvg(p.map, p.report, new Set(), { theme: dark ? 'dark' : 'light', bare: true });
      if (live) setShot({ src: `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`, steps: p.map.nodes.length });
    }, () => {});
    return () => { live = false; };
  }, [child]);
  return (
    <>
      <button className="inside-thumb" onClick={onOpen} title="Go inside">
        {shot ? <img src={shot.src} alt="" /> : <span className="muted small">Drawing a preview…</span>}
      </button>
      <div className="inside-foot">
        <span className="muted small">{shot ? `${shot.steps} steps` : ''}</span>
        <button className="pill-btn" onClick={onOpen}>Go inside ⤵</button>
      </div>
    </>
  );
}

/**
 * What's inside a box or an area (`area`), in its bubble or under a reply: drawn (a preview and Go inside), being
 * drawn, or a button to draw it. One the code finds too small to open shows nothing. Clicking is the person's call;
 * what the map looks like is Claude's: a question typed about it (`question`) becomes the inside map's question, and
 * `kind` is the kind of map that question asked for or Claude thought best.
 */
export function InsideCard({ mapId, box, area = false, name, insides, agent, question, kind, inBubble = false, onOpen }: {
  mapId: string;
  box: string;
  area?: boolean;
  name: string;
  insides: Insides | null;
  agent: PageAgent;
  question?: string;
  kind?: MapKind | null;
  /** In the box's own bubble, where its name is already the title, so the button doesn't repeat it. */
  inBubble?: boolean;
  onOpen: () => void;
}) {
  const [error, setError] = useState<string | null>(null);
  const [asking, setAsking] = useState(false);
  const set = area ? insides?.areas : insides;
  const made = set?.made[box];
  const making = set?.making[box];
  if (!made && !making && !set?.open[box]) return null;
  const draw = () => {
    setAsking(true);
    setError(null);
    api.inside(mapId, { ...(area ? { area: box } : { box }), ...(question ? { question } : {}), ...(kind ? { kind } : {}) })
      .then(() => setAsking(false), (e: Error) => { setAsking(false); setError(e.message); });
  };
  return (
    <div className="inside-preview">
      {made ? (
        <Preview child={made} onOpen={onOpen} />
      ) : making || asking ? (
        <div className="inside-making">
          <span className="pulse">{agent.name} is drawing what's inside…</span>
          {making && <button className="link-btn small" onClick={() => navigate(pageUrl(making))}>Watch it being drawn</button>}
        </div>
      ) : asksInChat(agent) ? (
        // Nothing would pick up work started on this page: it's asked for in the chat, like any new map.
        <p className="muted small">To see what's inside, ask in the {agent.name} chat: “What happens {area ? 'in' : 'inside'} "{name}"?”</p>
      ) : (
        <button className="suggest-btn" onClick={draw} title="Claude draws a map of everything inside it, in about a minute">
          ⤵ {inBubble ? "Draw what's inside" : `Map inside “${short(name, 40)}”`}{kindTag(kind)}<span className="muted"> · ~1 min</span>
        </button>
      )}
      {error && <div className="warn small">{error}</div>}
    </div>
  );
}

/**
 * Where on screen the inside map starts and ends: the middle height of its first box (the leftmost) and of its last
 * (the rightmost). A journey's main path and a timeline's lanes run left to right, so the outer map's arrows sit beside
 * where things come in and go on, whatever kind of map it is.
 */
function useEnds(): { first: number | null; last: number | null } {
  return useStore((st) => {
    const [, ty, zoom] = st.transform;
    let first: { x: number; y: number } | null = null;
    let last: { x: number; y: number } | null = null;
    for (const n of st.nodeLookup.values()) {
      if (n.type === 'area' || n.hidden) continue;
      const at = n.internals.positionAbsolute;
      const w = n.measured.width ?? 0;
      const y = (at.y + (n.measured.height ?? 0) / 2) * zoom + ty;
      if (!first || at.x < first.x || (at.x === first.x && y < first.y)) first = { x: at.x, y };
      if (!last || at.x + w > last.x || (at.x + w === last.x && y < last.y)) last = { x: at.x + w, y };
    }
    const clamp = (v: number) => Math.max(70, Math.min(st.height - 70, v));
    return { first: first ? Math.round(clamp(first.y)) : null, last: last ? Math.round(clamp(last.y)) : null };
  }, (a, b) => a.first === b.first && a.last === b.last);
}

/** The outer map's arrows into and out of the box or area this map is the inside of, at the left and right edges. */
export function EdgeContext({ outer, into: link, onOut }: { outer: CodeMap; into: SubLink; onOut: () => void }) {
  const name = (id: string) => outer.nodes.find((n) => n.id === id)?.name ?? id;
  const { into, out } = crossing(outer, link);
  const ends = useEnds();
  const at = (y: number | null) => (y === null ? undefined : { top: `${y}px` });
  return (
    <>
      {into.length > 0 && (
        <div className="context-side left" style={at(ends.first)}>
          <div className="eyebrow">Comes in from</div>
          {into.map((e) => (
            <button key={e.id} className="context-chip" onClick={onOut} title="Back out to the map this is the inside of">
              <span className="context-name">{name(e.from)}</span>
              <span className="context-label">{e.label} →</span>
            </button>
          ))}
        </div>
      )}
      {out.length > 0 && (
        <div className="context-side right" style={at(ends.last)}>
          <div className="eyebrow">Goes on to</div>
          {out.map((e) => (
            <button key={e.id} className="context-chip" onClick={onOut} title="Back out to the map this is the inside of">
              <span className="context-label">→ {e.label}</span>
              <span className="context-name">{name(e.to)}</span>
            </button>
          ))}
        </div>
      )}
    </>
  );
}

/**
 * Maps next to this one rather than inside it: the map it was made from, on the left ("Came from"), and the maps made
 * from it, on the right. Like an inside map's arrows in and out, they sit faintly at the canvas's edges, at a size that
 * reads whatever the zoom; `low` moves the right ones down, under an inside map's own. Pointing at one that starts from
 * boxes here (`near`) lights them, the same way pointing at a box does.
 */
/** Light (or stop lighting) boxes on the map, as pointing at them does (`pointAt` in graph.tsx): a class, not state. */
function light(ids: string[] | undefined, on: boolean) {
  for (const id of ids ?? []) {
    for (const el of document.querySelectorAll(`.react-flow__node[data-id="${CSS.escape(id)}"] .step`)) el.classList.toggle('pointed', on);
  }
}

export function RelatedEdges({ from, grown, low = false, onGo }: {
  from: { mapId: string; question: string } | null;
  grown: { id: string; question: string; title?: string; near?: string[] }[];
  low?: boolean;
  onGo: (mapId: string, way: 'back' | 'on') => void;
}) {
  return (
    <>
      {from && (
        <div className="context-side left">
          <div className="eyebrow">Came from</div>
          <button className="context-chip" onClick={() => onGo(from.mapId, 'back')} title={from.question}>
            <span className="context-label">← Map</span>
            <span className="context-name">{short(from.question, 70)}</span>
          </button>
        </div>
      )}
      {grown.length > 0 && (
        <div className={`context-side right related${low ? ' low' : ''}`}>
          <div className="eyebrow">Related maps</div>
          {grown.map((m) => (
            <button key={m.id} className="context-chip" onClick={() => onGo(m.id, 'on')} title={m.question} onMouseEnter={() => light(m.near, true)} onMouseLeave={() => light(m.near, false)} onFocus={() => light(m.near, true)} onBlur={() => light(m.near, false)}>
              <span className="context-label">Map →</span>
              <span className="context-name">{m.title ?? short(m.question, 70)}</span>
            </button>
          ))}
        </div>
      )}
    </>
  );
}

/** Room kept free at the sides of the inside map for the outer map's arrows. */
export const sideRoom = (outer: CodeMap | null, into: SubLink) => {
  const c = outer ? crossing(outer, into) : { into: [], out: [] };
  return { left: c.into.length ? 170 : 0, right: c.out.length ? 170 : 0 };
};
