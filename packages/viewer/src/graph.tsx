// The map itself: areas as containers, steps as boxes, labeled arrows, missing connections as red dashed arrows and a
// proposed fix as a green dashed one. Click to select (shift-click adds).
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  Background,
  BackgroundVariant,
  BaseEdge,
  EdgeLabelRenderer,
  Handle,
  MarkerType,
  Panel,
  Position,
  ReactFlow,
  getSmoothStepPath,
  useReactFlow,
  useStore,
  type Edge,
  type EdgeProps,
  type Node,
  type NodeProps,
} from '@xyflow/react';
import { placeLabels, type LabelInput, type LabelPlace, type Rect } from './labels';
import { cornered, linkPath, linkShapes, type Link } from './paths';
import { JOURNEY_ROW_GAP, layoutKey, layoutMap, loopCycle, loopsBack, NODE_H, NODE_W, rowOf, sides, type ExtraEdge, type Layout, type Route } from './layout';
import type { Sel, View } from './state';
import { ScreenThumb } from './screen';
import { planGhost, planLabel, type Plan } from './plan';
import { compares, marksIn, plansOf, type Change, type Ghost, type Proposed, type Version, type When } from './views';
import { Hint, useHint } from './hint';
import type { CheckReport, CodeMap, FixProposal, ScreenShow } from './types';
import type { Splits } from './layout';

const cls = (...xs: (string | false | null | undefined)[]) => xs.filter(Boolean).join(' ');

type StepData = {
  name: string;
  sub: string;
  kind: string;
  /** False only for a claim about the code that the checker couldn't confirm; a proposal is never that. */
  confirmed: boolean;
  /** Set when the box is a proposal: what it would do, and whether the code has caught up (the checker's verdict). */
  proposal: Proposed | null;
  /** It has a confirmed picture of the screen, shown when the box is selected or the walkthrough stops on it. */
  screen: boolean;
  selected: boolean;
  hl: boolean;
  dim: boolean;
  fresh: boolean;
  /** On a map of a change: how this box differs from the commit it is compared with (the checker's verdict). */
  change: Change | null;
  /** For a changed box: how many lines were added and removed, e.g. "+3 −1". */
  changeSize: string | null;
  /** In the Before or After view: this box isn't part of that version, so it is drawn as a shadow of itself. */
  ghost: Ghost | null;
  /** In the Before or After view a changed box is marked quietly (an edge and a small badge), and says which side this is. */
  quiet: 'before' | 'after' | null;
  /** In the Before or After view, for a box that changed: what it did then, or does now, in place of its code line. */
  delta: string | null;
  /** The way through this box is on, in its colour (see `branchFor`); none for what the ways share. */
  branch?: Branch | null;
  /** Set on a journey map: the box is drawn as part of a user flow, with no code on it. */
  journey?: { w: number; h: number; shape: 'screen' | 'action' | 'choice'; outside: boolean; stage: string | null; show: ScreenShow | null; branch: Branch | null };
  onClick: (additive: boolean) => void;
  /** The map of this box's inside is drawn (go in with a double-click), or being drawn. */
  inside?: 'made' | 'making';
  onOpen?: () => void;
  /** Pointing at the box lights what it's connected to (see `pointAt`). */
  onHover?: (on: boolean) => void;
  /** Drawn as a frame around its kinds (an answer's `split`): its name on top, its kinds inside, its own arrows on its sides. */
  frame?: { w: number; h: number };
  /** A kind inside a frame: shorter, just its name and code line. */
  compact?: boolean;
};
/** What a proposal is called on the map, by kind, while it is pending and once the code shows it done. */
const PROPOSAL: Record<Proposed['kind'], { pending: string; done: string; mark: string; title: string }> = {
  add: { pending: 'Proposed', done: 'Now in the code', mark: '+', title: 'Proposed: not in the code yet' },
  change: { pending: 'Would change', done: 'Changed', mark: '~', title: 'Proposed: this code would change' },
  remove: { pending: 'Would be removed', done: 'Removed', mark: '−', title: 'Proposed: this code would be removed' },
};
const proposalClass = (p: Proposed | null | undefined) => p && `proposal proposal-${p.kind} proposal-${p.state}${p.quiet && p.state === 'pending' ? ' proposal-quiet' : ''}`;
/** A proposal's badge in the version with the change made: what it is there, not what is proposed. */
const QUIET: Record<Proposed['kind'], string> = { add: 'New', change: 'Changed', remove: 'Removed' };
/** What a difference from the commit a map is compared with is called on the map. */
const CHANGE: Record<Change, { label: string; mark: string; title: string }> = {
  added: { label: 'Added', mark: '+', title: 'New since the commit this map is compared with' },
  changed: { label: 'Changed', mark: '~', title: 'Different from the commit this map is compared with' },
  removed: { label: 'Removed', mark: '−', title: 'Was in the code at the commit this map is compared with, and is gone now' },
};
const changeClass = (c: Change | null | undefined) => c && `change change-${c}`;
const GHOST: Record<Ghost, { label: string; title: string }> = {
  later: { label: 'Not there yet', title: 'Added after this version of the code' },
  gone: { label: 'Gone', title: 'Removed: it was in the code before, and isn’t now' },
  unbuilt: { label: 'Not built yet', title: 'Proposed: only there with the change' },
  other: { label: 'Other option', title: 'Part of another option of the change, not this one' },
  dropped: { label: 'Would go', title: 'Proposed to be removed: not there with the change' },
  off: { label: 'Switched off', title: 'On a way through you switched off in the key. Click it there to show it again.' },
};
/** "+3 −1" from a changed box's lines, so the size of the change shows without opening it. */
function changeSize(diff: readonly string[] | undefined): string | null {
  if (!diff?.length) return null;
  const added = diff.filter((l) => l.startsWith('+ ')).length;
  const removed = diff.filter((l) => l.startsWith('- ')).length;
  return [added && `+${added}`, removed && `−${removed}`].filter(Boolean).join(' ') || null;
}

const WHEN: [When, string, string][] = [
  ['before', 'Before', 'The code as it was at that commit; what was added since is a shadow'],
  ['after', 'After', 'The code as it is now; what was removed is a shadow'],
  ['both', 'Both', 'The code as it is now, with what was removed drawn in too'],
];

/** The key to a map of a change: which version is shown, and what each colour means in it. */
function ChangeKey({ commit, when, onWhen, hint }: { commit: string; when: When; onWhen: (w: When) => void; hint?: ReactNode }) {
  return (
    <div className="change-key">
      {hint}
      <div className="seg" role="group" aria-label="Which version of the code to show">
        {WHEN.map(([w, label, title]) => (
          <button key={w} className={cls('seg-btn', when === w && 'on')} title={title} aria-pressed={when === w} onClick={() => onWhen(w)}>{label}</button>
        ))}
      </div>
      <span className="change-key-title">{when === 'before' ? `The code at ${commit}` : when === 'after' ? 'The code now' : `Now, compared with ${commit}`}</span>
      {when === 'both' && <span className="key-item"><i className="key-swatch" />Same as before</span>}
      {when === 'both' && <span className="key-item"><i className="key-swatch key-added" />Added</span>}
      <span className="key-item"><i className={cls('key-swatch key-changed', when !== 'both' && 'key-quiet')} />{when === 'before' ? 'Changes later' : 'Changed'}</span>
      {when === 'both' && <span className="key-item"><i className="key-swatch key-removed" />Removed (only in the before)</span>}
      {when !== 'both' && <span className="key-item"><i className="key-swatch key-ghost" />{when === 'before' ? 'Not there yet' : 'Gone'}</span>}
    </div>
  );
}
/**
 * A map's ways through (`branch`), each in its own colour: a journey's branches, in the order they leave the main path,
 * and any other map's in the order they first appear, so the same map is coloured the same way every time. None is yellow (lit), red (missing or removed), green
 * (added), amber (changed) or violet (proposed). A sixth branch starts the colours again.
 */
const BRANCH_COLOURS = 5;
/** A branch's name and which of the colours it has (1 to `BRANCH_COLOURS`). */
type Branch = { name: string; colour: number };
const branchClass = (b: Branch | null | undefined) => b && `branch branch-${b.colour}`;

/**
 * The key to a map's ways through: what they share (a journey's main path), and each way in its colour. Each way is a
 * switch: one switched off stays on the map as a shadow, so nothing moves.
 */
/**
 * The ways through, named in their colours. Clicking one shows it alone (the others go faint, what they share stays) and
 * clicking it again shows them all; pointing at one lights its path. Switching ways off one by one was the first design,
 * for comparing a plan's options, but mostly people want to see one path, which meant clicking every other one.
 */
function BranchKey({ branches, journey, focus, onFocus, onPoint }: { branches: readonly Branch[]; journey: boolean; focus: string | null; onFocus: (name: string) => void; onPoint: (name: string, on: boolean) => void }) {
  return (
    <div className="change-key branch-key">
      <span className="change-key-title">Ways through</span>
      {journey
        ? <span className="key-item" title="What most people do, start to finish"><i className="key-swatch" />Main path</span>
        : <span className="key-item" title="On every way through"><i className="key-swatch" />Shared</span>}
      {branches.map((b) => {
        const alone = focus === b.name;
        return (
          <button
            key={b.name}
            className={cls('key-item', 'key-way', alone && 'key-focus', !!focus && !alone && 'key-off')}
            aria-pressed={alone}
            title={alone ? 'Show every way again' : `Show only "${b.name}"`}
            onClick={() => onFocus(b.name)}
            onMouseEnter={() => onPoint(b.name, true)}
            onMouseLeave={() => onPoint(b.name, false)}
          >
            <i className={cls('key-swatch', branchClass(b))} />{b.name}
          </button>
        );
      })}
    </div>
  );
}
/** The key to a map with a proposal: the code now, with the change (or each of its options), or both at once. */
function PlanKey({ views, plan, onPlan, shown, hint }: { views: readonly Plan[]; plan: Plan; onPlan: (p: Plan) => void; shown: ReadonlySet<string>; hint?: ReactNode }) {
  return (
    <div className="change-key plan-key">
      {hint}
      <div className="seg" role="group" aria-label="Which version of the proposal to show">
        {views.map((v) => {
          const { label, title } = planLabel(v);
          return <button key={v} className={cls('seg-btn', plan === v && 'on')} title={title} aria-pressed={plan === v} onClick={() => onPlan(v)}>{label}</button>;
        })}
      </div>
      <span className="change-key-title">{planLabel(plan).heading}</span>
      {shown.has('new') && <span className="key-item"><i className="key-swatch key-new" />New</span>}
      {shown.has('unbuilt') && <span className="key-item"><i className="key-swatch key-ghost" />Not built yet</span>}
      {shown.has('other') && <span className="key-item"><i className="key-swatch key-ghost" />Other option</span>}
      {shown.has('dropped') && <span className="key-item"><i className="key-swatch key-ghost" />Would go</span>}
    </div>
  );
}
type AreaData = {
  label: string;
  note: string | null;
  dim: boolean;
  selected?: boolean;
  /** Whether a map of what's in the area is drawn, or being drawn. */
  inside?: 'made' | 'making';
  /** Selecting the area (its title): it opens into a map of its own when the code finds enough in it. */
  onClick?: (additive: boolean) => void;
  onOpen?: () => void;
};
type LinkData = {
  label: string;
  /** An arrow back to an earlier step (`loopsBack`): an arc over the top of the boxes, or around their side when one is
   *  above the other, so a loop reads as one. */
  loop?: 'over' | 'side';
  /** Pointing at the arrow or its label lights what it joins, or its whole loop (see `pointAt`). */
  onHover?: (on: boolean) => void;
  /** Sideways bend in px, so arrows between the same two steps don't hide each other. */
  offset?: number;
  variant: 'edge' | 'absence' | 'ghost';
  /** On a wrapped journey, an arrow between rows runs along the gap between them, at this height. */
  wrapY?: number;
  /** On a journey with branches, the path the layout worked out for it. */
  route?: Route;
  /** On a journey with branches: the branch this arrow is on, drawn in its colour (none on the main path). */
  branch?: Branch | null;
  /** Where its label goes when its own spot would cover a box or another label (labels.ts); a dot when nowhere fits. */
  place?: LabelPlace;
  proposal?: Proposed | null;
  change?: Change | null;
  ghost?: Ghost | null;
  confirmed: boolean;
  hl: boolean;
  dim: boolean;
  selected: boolean;
  onClick?: (additive: boolean) => void;
};
type StepNodeT = Node<StepData, 'step'>;
type AreaNodeT = Node<AreaData, 'area'>;
type LinkEdgeT = Edge<LinkData, 'link'>;

/** What kind of box it is, in words, and the little mark drawn beside it. */
const KIND: Record<string, [label: string, mark: string]> = {
  entry: ['Where it starts', '▸'],
  store: ['Saved data', '▤'],
  external: ['Outside the app', '↗'],
  job: ['Background job', '◷'],
};

const SIDES = [['t', Position.Top], ['r', Position.Right], ['b', Position.Bottom], ['l', Position.Left]] as const;

/** A source and a target handle on every side, so an arrow can leave and enter by whichever sides face each other. */
function Handles() {
  return (
    <>
      {SIDES.map(([s, pos]) => <Handle key={`s${s}`} id={`s${s}`} type="source" position={pos} className="handle" isConnectable={false} />)}
      {SIDES.map(([s, pos]) => <Handle key={`t${s}`} id={`t${s}`} type="target" position={pos} className="handle" isConnectable={false} />)}
    </>
  );
}

function StepNode({ data }: NodeProps<StepNodeT>) {
  if (data.journey) return <JourneyNode data={data} />;
  if (data.frame) {
    // A box shown as its kinds: a frame with its name on top, its kinds (boxes of their own) inside. Its arrows attach
    // to the frame's sides, so they are drawn once whatever kind runs.
    return (
      <div
        className={cls('step-frame', 'nopan', branchClass(data.branch), data.selected && 'selected', data.hl && 'hl', data.dim && 'dim')}
        style={{ width: data.frame.w, height: data.frame.h }}
        onClick={(e) => {
          e.stopPropagation();
          data.onClick(e.shiftKey || e.metaKey);
        }}
        onMouseEnter={() => data.onHover?.(true)}
        onMouseLeave={() => data.onHover?.(false)}
      >
        <Handles />
        <div className="frame-title" title={data.name}>{data.name}<span className="frame-sub"> · one of these</span></div>
      </div>
    );
  }
  return (
    // `nopan`: pressing on a step must not start a canvas pan, or the pan can swallow the click.
    <div
      className={cls('step', 'nopan', `kind-${data.kind}`, data.compact && 'compact', !data.confirmed && 'unconfirmed', proposalClass(data.proposal), changeClass(data.change), data.quiet && 'quiet', data.ghost && 'ghost', branchClass(data.branch), data.selected && 'selected', data.hl && 'hl', data.dim && 'dim')}
      onClick={(e) => {
        e.stopPropagation();
        data.onClick(e.shiftKey || e.metaKey);
      }}
      onDoubleClick={(e) => {
        if (!data.onOpen) return;
        e.stopPropagation();
        data.onOpen();
      }}
      onMouseEnter={() => data.onHover?.(true)}
      onMouseLeave={() => data.onHover?.(false)}
    >
      <Handles />
      {/* Plain steps need no label; the other kinds say what they are. */}
      {!data.compact && (KIND[data.kind] || data.fresh || data.screen || data.proposal || data.change || data.ghost || data.inside) && (
        <div className="step-head">
          {data.ghost && <span className="badge-ghost" title={GHOST[data.ghost].title}>{GHOST[data.ghost].label}</span>}
          {data.proposal && <span className="badge-proposal">{data.proposal.quiet && data.proposal.state === 'pending' ? QUIET[data.proposal.kind] : PROPOSAL[data.proposal.kind][data.proposal.state]}</span>}
          {data.change && <span className="badge-change" title={CHANGE[data.change].title}>{data.quiet === 'before' ? 'Changes later' : CHANGE[data.change].label}{data.changeSize && !data.quiet && <span className="change-size"> {data.changeSize}</span>}</span>}
          {KIND[data.kind] && !data.proposal && !data.change && !data.ghost && <><i className="step-mark" aria-hidden="true">{KIND[data.kind]![1]}</i>{KIND[data.kind]![0]}</>}
          {data.screen && <span className="badge-screen" title="Select this step to see the screen">▣ Screen</span>}
          {data.inside === 'made' && <span className="badge-inside" title="Select this step to see what's inside, or double-click to go in">⤵ Map inside</span>}
          {data.inside === 'making' && <span className="badge-inside making" title="The map of what's inside this step is being drawn">Drawing inside…</span>}
          {data.fresh && <span className="badge-new">New</span>}
        </div>
      )}
      <div className="step-name" title={data.name}>{data.name}</div>
      {data.delta ? (
        <div className="step-code step-delta" title={data.quiet === 'before' ? `At that commit: ${data.delta}` : `Now: ${data.delta}`}>
          <span className="cmark">{data.quiet === 'before' ? 'was' : 'now'}</span>
          <span className="step-sub">{data.delta}</span>
        </div>
      ) : (
      <div className="step-code" title={data.proposal?.state === 'pending' ? PROPOSAL[data.proposal.kind].title : data.confirmed ? 'Confirmed against the code' : "The checker couldn't confirm this against the code"}>
        {(data.proposal?.state === 'pending' && data.proposal.kind === 'add') || data.ghost === 'unbuilt' || data.ghost === 'other'
          ? <span className="pmark">+</span>
          : data.proposal?.state === 'done' && data.proposal.kind !== 'add'
            ? <span className="pmark">{PROPOSAL[data.proposal.kind].mark}</span>
            : data.change && data.confirmed
            ? <span className="cmark">{CHANGE[data.change].mark}</span>
            : <span className={data.confirmed ? 'tick' : 'qmark'}>{data.confirmed ? '✓' : '?'}</span>}
        <span className="step-sub">{data.sub}</span>
      </div>
      )}
    </div>
  );
}


/** A box on a journey: only its words, shaped by what it is. The code behind it shows when it is selected. */
function JourneyNode({ data }: { data: StepData }) {
  const j = data.journey!;
  const p = data.proposal;
  return (
    <div
      className={cls('step', 'jstep', 'nopan', `j-${j.shape}`, j.show && 'j-pictured', j.outside && 'j-outside', !data.confirmed && 'unconfirmed', proposalClass(p), changeClass(data.change), data.quiet && 'quiet', data.ghost && 'ghost', branchClass(j.branch), data.selected && 'selected', data.hl && 'hl', data.dim && 'dim')}
      style={{ width: j.w, height: j.h }}
      onClick={(e) => {
        e.stopPropagation();
        data.onClick(e.shiftKey || e.metaKey);
      }}
      onMouseEnter={() => data.onHover?.(true)}
      onMouseLeave={() => data.onHover?.(false)}
    >
      <Handles />
      {j.stage && <div className="j-stage">{j.stage}</div>}
      {j.shape === 'choice' && (
        <svg className="j-diamond" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
          <polygon points="50,1 99,50 50,99 1,50" vectorEffect="non-scaling-stroke" />
        </svg>
      )}
      <div className="j-tags">
        {p && <span className="badge-proposal">{PROPOSAL[p.kind][p.state]}</span>}
        {data.ghost && <span className="badge-ghost" title={GHOST[data.ghost].title}>{GHOST[data.ghost].label}</span>}
        {data.change && <span className="badge-change" title={CHANGE[data.change].title}>{data.quiet === 'before' ? 'Changes later' : CHANGE[data.change].label}</span>}
        {!data.confirmed && <span className="j-q" title="The checker couldn't confirm this against the code">?</span>}
        {data.fresh && <span className="badge-new">New</span>}
      </div>
      {j.show && <ScreenThumb show={j.show} name={data.name} />}
      <div className="j-name" title={data.name}>{data.name}</div>
      {j.outside && j.shape !== 'choice' && <div className="j-note">Outside the app</div>}
    </div>
  );
}

function AreaNode({ data }: NodeProps<AreaNodeT>) {
  const title = (
    <>
      {data.label}
      {data.note && <span className="area-note"> {data.note}</span>}
      {data.inside === 'made' && <span className="badge-inside" title="Select the area to see what's in it, or double-click to go in">⤵ Map inside</span>}
      {data.inside === 'making' && <span className="badge-inside making" title="The map of what's in this area is being drawn">Drawing inside…</span>}
    </>
  );
  return (
    <div className={cls('area', data.dim && 'dim', data.selected && 'selected')}>
      {data.onClick ? (
        // Only the title takes clicks: the rest of the area is the map's empty space, for panning.
        <button
          type="button"
          className="area-label area-pick nopan"
          title="Select this area"
          onClick={(e) => { e.stopPropagation(); data.onClick!(e.shiftKey || e.metaKey); }}
          onDoubleClick={(e) => { if (!data.onOpen) return; e.stopPropagation(); data.onOpen(); }}
        >
          {title}
        </button>
      ) : (
        <div className="area-label">{title}</div>
      )}
    </div>
  );
}

function LinkEdge({ id, sourceX, sourceY, targetX, targetY, sourcePosition, targetPosition, markerEnd, data }: EdgeProps<LinkEdgeT>) {
  const [path, lx, ly] = !data || data.loop || data.route || data.wrapY === undefined
    ? linkPath(sourceX, sourceY, sourcePosition, targetX, targetY, targetPosition, { loop: data?.loop, route: data?.route, offset: data?.offset })
    : sourcePosition === Position.Right
    // Back up to an earlier row: out of the side, up to the gap between the rows, along it, and in from below.
    ? cornered([[sourceX, sourceY], [sourceX + 30, sourceY], [sourceX + 30, data.wrapY], [targetX, data.wrapY], [targetX, targetY]])
    : getSmoothStepPath({ sourceX, sourceY, sourcePosition, targetX, targetY, targetPosition, borderRadius: 18, centerY: data.wrapY });
  if (!data) return null;
  const moved = data.place && data.place !== 'dot' ? data.place : null;
  // A label with no room for its words is a small "⋯" pill on its arrow, showing its words when pointed at or selected.
  const dot = (data.place === 'dot' || (typeof data.place === 'object' && 'dot' in data.place)) && !data.selected;
  return (
    <>
      {data.selected && <path d={path} className="edge-halo" />}
      <BaseEdge id={id} path={path} markerEnd={markerEnd} interactionWidth={18} />
      <EdgeLabelRenderer>
        <div
          className={cls('link-label', dot && 'dot', `link-${data.variant}`, !data.confirmed && 'unconfirmed', proposalClass(data.proposal), changeClass(data.change), data.ghost && 'ghost', branchClass(data.branch), data.hl && 'hl', data.dim && 'dim', data.selected && 'selected', 'nodrag nopan')}
          data-id={id}
          data-x={lx}
          data-y={ly}
          title={dot ? data.label : undefined}
          onMouseEnter={data.onHover && (() => data.onHover!(true))}
          onMouseLeave={data.onHover && (() => data.onHover!(false))}
          style={{ transform: `translate(-50%, -50%) translate(${moved?.x ?? lx}px, ${moved?.y ?? ly}px)` }}
          onClick={(e) => {
            e.stopPropagation();
            data.onClick?.(e.shiftKey || e.metaKey);
          }}
        >
          {data.variant === 'absence' && <span className="gap-q" aria-hidden="true">?</span>}
          {data.proposal && !(data.proposal.quiet && data.proposal.state === 'pending' && data.proposal.kind === 'add') && <span className="pmark" title={data.proposal.state === 'done' ? PROPOSAL[data.proposal.kind].done : PROPOSAL[data.proposal.kind].title}>{data.proposal.state === 'done' && data.proposal.kind === 'add' ? '✓' : PROPOSAL[data.proposal.kind].mark}</span>}
          {data.change && <span className="cmark" title={CHANGE[data.change].title}>{CHANGE[data.change].mark}</span>}
          <span className="link-text">{data.label}</span>
          {!data.confirmed && data.variant === 'edge' && <span className="q"> ?</span>}
        </div>
      </EdgeLabelRenderer>
    </>
  );
}

const nodeTypes = { step: StepNode, area: AreaNode };
const edgeTypes = { link: LinkEdge };

export type GraphProps = {
  map: CodeMap;
  report: CheckReport | null;
  selection: Sel;
  view: View | null;
  fresh: string[];
  /** What answers added: laid out around the original map so its boxes don't move. */
  added: readonly string[];
  /** Boxes shown as their kinds, in their place (state.ts `splitsOf`). */
  splits?: Splits | null;
  ghost: FixProposal | null;
  /** The walkthrough is running: keep what it lights up clear of its bubble, bottom left. */
  touring: boolean;
  onSelect: (kind: keyof Sel, id: string, additive: boolean) => void;
  onClear: () => void;
  /** The version of the map on show (Before / After, or a proposal's), whenever it changes. */
  onVersion?: (version: Version) => void;
  /** Whether the switch may point itself out now (a first-time hint, hint.tsx): not while the walkthrough's hint is up or it runs. */
  hintable?: boolean;
  /** Boxes whose inside is drawn, or being drawn (submap.ts); going into a drawn one. */
  insides?: ReadonlyMap<string, 'made' | 'making'>;
  /** The same for areas, by area id. */
  areaInsides?: ReadonlyMap<string, 'made' | 'making'>;
  /** Go inside a box, or an area (`area`). */
  onOpen?: (id: string, area?: boolean) => void;
  /** Once, when the map is first laid out and fitted on screen. */
  onShown?: () => void;
  /** Room kept free at the sides of the whole-map view (a sub-map's arrows in and out sit there). */
  room?: { left: number; right: number };
};

/** Node ids a view is about: boxes directly, plus the ends of any arrows or gaps it names. */
function nodesOf(map: CodeMap, ids: readonly string[]): string[] {
  const out = new Set<string>();
  for (const id of ids) {
    if (map.nodes.some((n) => n.id === id)) out.add(id);
    const e = map.edges.find((x) => x.id === id);
    if (e) out.add(e.from).add(e.to);
    const a = map.absences.find((x) => x.id === id);
    if (a?.between) out.add(a.between.from).add(a.between.to);
  }
  return [...out];
}

/** Room the camera leaves on the left for the walkthrough bubble (its width plus a margin). */
const TOUR_ROOM = '440px';

const shortClaim = (claim: string) => (claim.length > 28 ? `${claim.slice(0, 26)}…` : claim);

export function MapGraph(p: GraphProps) {
  // A proposed fix's arrow is drawn only while both of its ends are (a hidden layer can hide one).
  const ghost = p.ghost?.connects && p.map.nodes.some((n) => n.id === p.ghost!.connects!.from) && p.map.nodes.some((n) => n.id === p.ghost!.connects!.to) ? p.ghost : null;
  const extra: ExtraEdge[] = useMemo(() => (ghost?.connects ? [{ id: ghost.id, from: ghost.connects.from, to: ghost.connects.to }] : []), [ghost]);
  // On a journey, a screen box with a confirmed picture shows it on the map, so it needs the room.
  const pictured = useMemo(
    () => (p.map.view === 'journey' ? p.map.nodes.filter((n) => n.kind !== 'action' && n.kind !== 'choice' && p.report?.screens?.[n.id]?.status === 'confirmed').map((n) => n.id) : []),
    [p.map, p.report],
  );
  const key = layoutKey(p.map, extra, p.added, pictured, p.splits ?? null);
  const [layout, setLayout] = useState<{ key: string; layout: Layout } | null>(null);
  const rf = useReactFlow();
  const [placed, setPlaced] = useState<{ key: string; at: Record<string, LabelPlace> }>({ key: '', at: {} });
  // On a map of a change: both versions at once, or only the code as it was, or only the code as it is now. Boxes keep
  // their places in all three, so flipping between Before and After shows what moved in and out.
  const [when, setWhen] = useState<When>('both');
  // The way through focused in the key (BranchKey): shown alone, the other ways drawn as shadows (views.ts), and the
  // export draws the same. A way that is no longer on the map (its answer hidden) focuses nothing.
  const [focusPick, setFocusWay] = useState<string | null>(null);
  const allWays = layout?.layout.branches ?? [];
  const focusWay = focusPick && allWays.includes(focusPick) ? focusPick : null;
  const off = useMemo(() => (focusWay ? allWays.filter((n) => n !== focusWay) : []), [focusWay, allWays.join('\u0000')]); // eslint-disable-line react-hooks/exhaustive-deps
  const focusOn = (name: string) => setFocusWay((f) => (f === name ? null : name));
  const comparing = compares(p.report);
  // On a map with a proposal: the code now, with the change (or one of its options), or both at once (`plan.ts`).
  const [planPick, setPlan] = useState<Plan>('both');
  const planIn = useMemo(() => plansOf(p.map, p.report), [p.map, p.report]);
  // The first map with versions (a change or a proposal) points out its switch, once (hint.tsx), after the walkthrough's hint.
  const [versionHint, versionHintDone] = useHint('versions', (p.hintable ?? true) && (!!p.report?.since?.commit || planIn.length > 0));
  // How each box and arrow looks in the version shown (views.ts, shared with the export).
  const marks = marksIn(p.map, p.report, { when, plan: planPick, off });
  const view: When = marks.when;
  const plan: Plan = marks.plan;
  const { changeOf, wayOf, proposalOf } = marks;
  const shownProposal = marks.proposal;
  const ghostOf = marks.ghost;
  const drawnAs = marks.drawnAs;
  // The page's Export menu offers this version first.
  const onVersion = p.onVersion;
  useEffect(() => onVersion?.({ when: view, plan, off }), [view, plan, off, onVersion]);
  // Labels' places for one layout (and the arrows shown in it); a new layout starts with labels where their arrows put them.
  const placeKey = JSON.stringify([layout?.key ?? null, view, plan, off, ghost?.id ?? null]);
  // What the proposal's key needs to explain in this version: new boxes, and each kind of shadow on the map.
  const planShown = new Set<string>();
  if (plan !== 'both') {
    for (const id of p.map.nodes.map((n) => n.id)) {
      const g = planGhost(plan, proposalOf(id), wayOf(id));
      if (g) planShown.add(g);
      else if (shownProposal(id)?.kind === 'add') planShown.add('new');
    }
  }

  useEffect(() => {
    let live = true;
    // A layout that fails keeps the last one on screen and says why in the console, rather than failing silently.
    void layoutMap(p.map, extra, new Set(p.added), new Set(pictured), p.splits ?? null).then(
      (l) => live && setLayout({ key, layout: l }),
      (err: unknown) => console.error('illuminate: the map could not be laid out', err),
    );
    return () => {
      live = false;
    };
    // The key captures everything the layout depends on.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  // Loops (`loopsBack`): arcs or rings on area maps; journeys and timelines route their own arrows.
  const loopIds = useMemo(() => (!layout || layout.layout.flat || layout.layout.lanes ? new Set<string>() : loopsBack(p.map)), [p.map, layout]);
  const cycles = useMemo(() => [...loopIds].flatMap((id) => loopCycle(p.map, id) ?? []), [loopIds, p.map]);
  const cycleOf = (edgeId: string) => cycles.find((c) => c.edges.includes(edgeId)) ?? null;
  // Pointing at something, after a short pause, lights just that box or arrow, or the whole round trip for any arrow
  // of a loop. Nothing else dims, and whatever else is lit (an answer's path, a walkthrough stop) stays as it is. It is
  // a class put straight on the elements, not React state: changing the arrows React Flow draws rebuilds every one of
  // them, and an arrow rebuilt under the cursor reads as the cursor leaving and coming back, so it would blink.
  const hoverTimer = useRef<number | undefined>(undefined);
  const pointedEls = useRef<Element[]>([]);
  const cycleOfRef = useRef(cycleOf);
  cycleOfRef.current = cycleOf;
  const pointAt = (kind: 'node' | 'edge', id: string, on: boolean) => {
    window.clearTimeout(hoverTimer.current);
    hoverTimer.current = window.setTimeout(() => {
      for (const el of pointedEls.current) el.classList.remove('pointed');
      pointedEls.current = [];
      if (!on) return;
      const c = kind === 'edge' ? cycleOfRef.current(id) : null;
      const nodes = c ? c.nodes : kind === 'node' ? [id] : [];
      const edges = c ? c.edges : kind === 'edge' ? [id] : [];
      const els = [
        ...nodes.flatMap((n) => [...document.querySelectorAll(`.react-flow__node[data-id="${CSS.escape(n)}"] .step`)]),
        ...edges.flatMap((e) => [...document.querySelectorAll(`.react-flow__edge[data-id="${CSS.escape(`e:${e}`)}"], .link-label[data-id="${CSS.escape(`e:${e}`)}"]`)]),
      ];
      for (const el of els) el.classList.add('pointed');
      pointedEls.current = els;
    }, on ? 150 : 80);
  };
  // Pointing at a way in the key lights its whole path: every box and arrow on it.
  const pointWay = (name: string, on: boolean) => {
    window.clearTimeout(hoverTimer.current);
    hoverTimer.current = window.setTimeout(() => {
      for (const el of pointedEls.current) el.classList.remove('pointed');
      pointedEls.current = [];
      if (!on) return;
      const els = [
        ...p.map.nodes.filter((n) => n.branch === name).flatMap((n) => [...document.querySelectorAll(`.react-flow__node[data-id="${CSS.escape(n.id)}"] .step`)]),
        ...p.map.edges.filter((e) => e.branch === name).flatMap((e) => [...document.querySelectorAll(`.react-flow__edge[data-id="${CSS.escape(`e:${e.id}`)}"], .link-label[data-id="${CSS.escape(`e:${e.id}`)}"]`)]),
      ];
      for (const el of els) el.classList.add('pointed');
      pointedEls.current = els;
    }, on ? 150 : 80);
  };
  useEffect(() => () => window.clearTimeout(hoverTimer.current), []);
  const selectedLoop = p.selection.edges.map(cycleOf).find((c) => !!c) ?? null;
  const hl = selectedLoop ? new Set([...selectedLoop.nodes, ...selectedLoop.edges]) : p.view?.highlight.length ? new Set(p.view.highlight) : null;
  const lit = useMemo(() => (hl ? new Set(nodesOf(p.map, [...hl])) : null), [hl, p.map]);
  const sel = p.selection;

  // The map's ways through (a journey's branches, two ways in, a proposal's options): each one's colour, in the order the
  // layout gave them out.
  const branches = useMemo((): Branch[] => (layout?.layout.branches ?? []).map((name, i) => ({ name, colour: (i % BRANCH_COLOURS) + 1 })), [layout]);
  // When the ways through are a proposal's options, their colours say which option a part belongs to. So a view of one
  // option colours only that option, and the code as it is now colours none; Both colours them all.
  const optionsShown = planIn.some((v) => v.startsWith('option:'));
  const wayShown = (name: string) => !optionsShown || plan === 'both' || plan === `option:${name}`;
  const branchNamed = (name: string | null | undefined): Branch | null => (name && wayShown(name) ? branches.find((b) => b.name === name) ?? null : null);
  const keyed = branches.filter((b) => wayShown(b.name));
  /**
   * The colour a box or arrow is drawn in, unless something it means matters more: a change, a shadow, or a claim the
   * checker couldn't confirm keeps its own look. A proposal keeps its colour, so the options of a change can be told
   * apart: it stays dashed and badged as proposed, in its way's colour. An arrow with no branch of its own takes the branch of a box
   * at its end, so the way into a branch and back out of it are drawn in its colour too.
   */
  const branchFor = (kind: 'node' | 'edge', id: string, plain: boolean): Branch | null => {
    if (!branches.length || !plain) return null;
    if (kind === 'node') return branchNamed(p.map.nodes.find((n) => n.id === id)?.branch);
    const e = p.map.edges.find((x) => x.id === id);
    const end = (nid: string | undefined) => p.map.nodes.find((n) => n.id === nid)?.branch;
    return branchNamed(e?.branch ?? end(e?.to) ?? end(e?.from));
  };

  const nodes = useMemo((): (StepNodeT | AreaNodeT)[] => {
    if (!layout) return [];
    const l = layout.layout;
    const reached = (areaId: string) => !lit || p.map.nodes.some((n) => n.area === areaId && lit.has(n.id));
    const areaNodes: AreaNodeT[] = p.map.areas.flatMap((a) => {
      const box = l.areas[a.id];
      if (!box) return [];
      return [{
        id: `area:${a.id}`,
        type: 'area' as const,
        position: { x: box.x, y: box.y },
        style: { width: box.w, height: box.h },
        // The size the layout gave it, so React Flow never hides it while waiting to measure it (see below).
        initialWidth: box.w,
        initialHeight: box.h,
        measured: { width: box.w, height: box.h },
        data: {
          label: a.label,
          note: null,
          dim: !reached(a.id) && !sel.areas.includes(a.id),
          selected: sel.areas.includes(a.id),
          ...(l.flat ? {} : { onClick: (additive: boolean) => p.onSelect('areas', a.id, additive) }),
          ...(p.areaInsides?.get(a.id) === 'made' ? { inside: 'made' as const, onOpen: () => p.onOpen?.(a.id, true) } : p.areaInsides?.get(a.id) === 'making' ? { inside: 'making' as const } : {}),
        },
        selectable: false,
        draggable: false,
        zIndex: 0,
      }];
    });
    // On a journey, the first box of each stage (the one furthest left) carries the stage's name: the first on the main
    // path when it has branches, so the names read along the main line.
    const stageAt = new Map<string, string>();
    if (l.flat) {
      const off = (n: { branch?: string }) => (l.branches && n.branch ? 1 : 0);
      for (const a of p.map.areas) {
        const first = p.map.nodes
          .filter((n) => n.area === a.id && l.nodes[n.id])
          .sort((x, y) => off(x) - off(y) || l.nodes[x.id]!.x - l.nodes[y.id]!.x || l.nodes[x.id]!.y - l.nodes[y.id]!.y)[0];
        if (first) stageAt.set(first.id, a.label);
      }
    }
    const stepNodes: StepNodeT[] = p.map.nodes.flatMap((n) => {
      const box = l.nodes[n.id];
      if (!box) return [];
      // A proposed addition may cite nothing and name no function yet.
      const at = n.evidence[0];
      const sub = n.symbol ? n.symbol.slice(n.symbol.indexOf('#') + 1) : at ? `${at.file.split('/').pop()}:${at.line}` : 'not in the code yet';
      const check = p.report?.nodes[n.id];
      const branch = branchFor('node', n.id, !!check && (check.status !== 'unconfirmed' || !!check.proposal) && !drawnAs(check.change?.kind ?? null) && !ghostOf(n.id));
      return [{
        id: n.id,
        type: 'step' as const,
        ...(l.flat ? {} : { parentId: `area:${n.area}`, extent: 'parent' as const }),
        position: { x: box.x, y: box.y },
        // React Flow hides a node until the browser has measured it, and a rebuilt node is measured again only when
        // its size changes. When an answer redrew the map while the tab wasn't being painted, boxes kept their size,
        // were never measured again, and stayed hidden: a blank map. The layout already knows every box's size.
        initialWidth: box.w,
        initialHeight: box.h,
        // Arrows need where each box's handles are, which React Flow measures from the page. A rebuilt node without
        // `measured` loses those, and is measured again only if React Flow saw it measured in between: an answer
        // rebuilds the boxes several times within milliseconds, so sometimes it didn't, and every arrow stayed gone.
        // With `measured`, a rebuilt node keeps its handles.
        measured: { width: box.w, height: box.h },
        data: {
          // A box that changed so much it had another name then shows that name in the Before view.
          name: view === 'before' && check?.change?.kind === 'changed' && n.nameBefore ? n.nameBefore : n.name,
          sub,
          kind: n.kind,
          confirmed: !!p.report && p.report.nodes[n.id]?.status !== 'unconfirmed',
          proposal: shownProposal(n.id),
          screen: p.report?.screens?.[n.id]?.status === 'confirmed',
          selected: sel.nodes.includes(n.id),
          hl: !!lit?.has(n.id),
          dim: !!lit && !lit.has(n.id) && !sel.nodes.includes(n.id), // what you picked is never dimmed: its bubble points at it
          fresh: p.fresh.includes(n.id),
          change: drawnAs(p.report?.nodes[n.id]?.change?.kind ?? null),
          changeSize: changeSize(p.report?.nodes[n.id]?.change?.diff),
          ghost: ghostOf(n.id),
          quiet: view === 'both' ? null : view,
          delta: view !== 'both' && check?.change?.kind === 'changed' ? (view === 'before' ? n.before : n.after) ?? null : null,
          branch,
          ...(l.flat && { journey: { w: box.w, h: box.h, shape: n.kind === 'choice' ? 'choice' as const : n.kind === 'action' ? 'action' as const : 'screen' as const, outside: n.kind === 'external', stage: stageAt.get(n.id) ?? null, show: pictured.includes(n.id) ? p.report?.screens?.[n.id]?.show ?? null : null, branch } }),
          onClick: (additive) => p.onSelect('nodes', n.id, additive),
          onHover: (on) => pointAt('node', n.id, on),
          ...(p.insides?.get(n.id) === 'made' ? { inside: 'made' as const, onOpen: () => p.onOpen?.(n.id) } : p.insides?.get(n.id) === 'making' ? { inside: 'making' as const } : {}),
          ...(p.splits?.into[n.id] && { frame: { w: box.w, h: box.h } }),
          ...(Object.values(p.splits?.into ?? {}).some((into) => into.includes(n.id)) && { compact: true }),
        },
        draggable: false,
        // A frame sits under the kinds drawn inside it.
        zIndex: p.splits?.into[n.id] ? 2 : 3,
      }];
    });
    return [...areaNodes, ...stepNodes];
  }, [layout, p.map, p.report, sel, lit, p.fresh, p.onSelect, pictured, view, plan, off, branches, p.insides, p.areaInsides, p.onOpen]);

  const edges = useMemo((): LinkEdgeT[] => {
    if (!layout) return [];
    const marker = (color: string) => ({ type: MarkerType.ArrowClosed, width: 16, height: 16, color });
    const on = (id: string) => !!hl?.has(id);
    // Arrows between rows of a wrapped journey share the gap between those rows; each gets its own height in it.
    const inGap = new Map<number, number>();
    const wrapY = (from: string, to: string): number | undefined => {
      const tops = layout.layout.rowTops;
      const a = rowOf(layout.layout, from);
      const b = rowOf(layout.layout, to);
      if (!tops || a === b) return undefined;
      // Down: the gap above the row it arrives in. Back up: the gap above the row it leaves.
      const lower = Math.max(a, b);
      const used = inGap.get(lower) ?? 0;
      inGap.set(lower, used + 1);
      return tops[lower]! - JOURNEY_ROW_GAP / 2 + (used % 2 ? 1 : -1) * Math.ceil(used / 2) * 18;
    };
    // How each arrow is drawn (paths.ts): loops as arcs where they fit, routed arrows along their routes, arrows between
    // the same two boxes bent apart. Worked out for exactly the arrows drawn here.
    const fixes = (a: { from: string; to: string }) => ghost?.connects?.from === a.from && ghost.connects.to === a.to;
    const drawnLinks: Link[] = [
      ...p.map.edges.map((e) => ({ id: `e:${e.id}`, from: e.from, to: e.to })),
      ...p.map.absences.flatMap((a) => (a.between && !fixes(a.between) ? [{ id: `a:${a.id}`, from: a.between.from, to: a.between.to }] : [])),
      ...(ghost?.connects ? [{ id: `x:${ghost.id}`, from: ghost.connects.from, to: ghost.connects.to }] : []),
    ];
    const shapes = linkShapes(p.map, layout.layout, drawnLinks);
    const shapeOf = (id: string) => shapes.get(id) ?? { sourceHandle: 'sb', targetHandle: 'tt', back: false };
    const out: LinkEdgeT[] = p.map.edges.map((e) => {
      const confirmed = !!p.report && p.report.edges[e.id]?.status !== 'unconfirmed';
      const shape = shapeOf(`e:${e.id}`);
      const loop = shape.loop;
      const proposal = shownProposal(e.id);
      const change = drawnAs(p.report?.edges[e.id]?.change?.kind ?? null);
      // An arrow is a shadow when it isn't in this version, or when a box at either end isn't.
      const shadow = ghostOf(e.id) ?? ghostOf(e.from) ?? ghostOf(e.to);
      const isHl = on(e.id) || (!!lit && lit.has(e.from) && lit.has(e.to) && !hl);
      const variant = 'edge' as const;
      const branch = branchFor('edge', e.id, !change && !shadow);
      return {
        id: `e:${e.id}`,
        source: e.from,
        target: e.to,
        sourceHandle: shape.sourceHandle,
        targetHandle: shape.targetHandle,
        type: 'link' as const,
        className: cls('link', `link-${variant}`, shape.back && 'link-loop', !confirmed && 'unconfirmed', proposalClass(proposal), changeClass(change), shadow && 'ghost', branchClass(branch), on(e.id) && 'hl', !!hl && !on(e.id) && 'dim', sel.edges.includes(e.id) && 'selected'),
        markerEnd: marker(shadow ? 'var(--line)' : branch ? `var(--branch-${branch.colour})` : loop ? 'var(--path)' : proposal?.state === 'pending' && proposal.kind !== 'remove' ? 'var(--ai)' : change === 'added' ? 'var(--ok)' : change === 'removed' ? 'var(--dead)' : on(e.id) ? 'var(--path)' : 'var(--line-strong)'),
        zIndex: 1,
        data: {
          label: e.label,
          loop,
          onHover: (on: boolean) => pointAt('edge', e.id, on),
          wrapY: wrapY(e.from, e.to),
          route: shape.route,
          offset: shape.offset,
          branch,
          variant,
          proposal,
          change,
          ghost: shadow,
          confirmed,
          hl: isHl,
          dim: !!hl && !on(e.id) && !sel.edges.includes(e.id),
          selected: sel.edges.includes(e.id),
          onClick: (additive) => p.onSelect('edges', e.id, additive),
        },
      };
    });
    for (const a of p.map.absences) {
      if (!a.between) continue;
      // While a fix for this gap is proposed, its green arrow takes the gap's place.
      if (fixes(a.between)) continue;
      const confirmed = p.report?.absences[a.id]?.status === 'confirmed';
      out.push({
        id: `a:${a.id}`,
        // A gap is about the code as it is now, so it isn't part of the before.
        hidden: view === 'before',
        source: a.between.from,
        target: a.between.to,
        sourceHandle: shapeOf(`a:${a.id}`).sourceHandle,
        targetHandle: shapeOf(`a:${a.id}`).targetHandle,
        type: 'link',
        className: cls('link', 'link-absence', !confirmed && 'unconfirmed', on(a.id) && 'hl', !!hl && !on(a.id) && 'dim', sel.absences.includes(a.id) && 'selected'),
        markerEnd: marker('var(--dead)'),
        zIndex: 1,
        data: {
          label: shortClaim(a.claim),
          route: shapeOf(`a:${a.id}`).route,
          offset: shapeOf(`a:${a.id}`).offset,
          variant: 'absence',
          confirmed,
          hl: on(a.id),
          dim: !!hl && !on(a.id) && !sel.absences.includes(a.id),
          selected: sel.absences.includes(a.id),
          onClick: (additive) => p.onSelect('absences', a.id, additive),
        },
      });
    }
    if (ghost?.connects) {
      out.push({
        id: `g:${ghost.id}`,
        source: ghost.connects.from,
        target: ghost.connects.to,
        sourceHandle: shapeOf(`x:${ghost.id}`).sourceHandle,
        targetHandle: shapeOf(`x:${ghost.id}`).targetHandle,
        type: 'link',
        className: 'link link-ghost',
        markerEnd: marker('var(--ok)'),
        zIndex: 2,
        data: { label: `+ ${ghost.connects.label}`, route: shapeOf(`x:${ghost.id}`).route, offset: shapeOf(`x:${ghost.id}`).offset, variant: 'ghost', confirmed: true, hl: true, dim: false, selected: false },
      });
    }
    // Labels moved off boxes and each other, once worked out for this layout (see the effect below).
    if (placed.key === placeKey) for (const e of out) if (e.data && placed.at[e.id]) e.data.place = placed.at[e.id];
    return out;
  }, [layout, p.map, p.report, sel, hl, lit, ghost, p.onSelect, view, plan, off, branches, placed, placeKey]);

  // Where labels go: once the map is drawn, each label is checked against the boxes, the area titles and the labels
  // placed before it, and moved along its arrow if it would cover one (labels.ts). Worked out again only when the
  // layout changes; until then labels sit where their arrows put them.
  useEffect(() => {
    if (!layout) return;
    let frame = 0;
    let handle = 0;
    const tick = () => {
      const els = [...document.querySelectorAll<HTMLElement>('.react-flow__edgelabel-renderer .link-label[data-id]')];
      const ready = els.length > 0 && els.every((el) => el.offsetWidth > 0) && rf.getNodes().every((n) => rf.getInternalNode(n.id)?.measured?.width);
      if (frame++ < 2 || !ready) {
        if (frame < 60) handle = requestAnimationFrame(tick);
        return;
      }
      const boxes: Rect[] = [];
      const titles: Rect[] = [];
      for (const n of rf.getNodes()) {
        const i = rf.getInternalNode(n.id);
        if (!i || n.hidden) continue;
        const at = i.internals.positionAbsolute;
        const w = i.measured.width ?? 0;
        const h = i.measured.height ?? 0;
        // A box whole; an area only where its title is, since labels may sit over an area's empty space.
        if (n.type === 'step') boxes.push({ x: at.x, y: at.y, w, h });
        else if (n.type === 'area') titles.push({ x: at.x, y: at.y, w: Math.min(w, 280), h: 40 });
      }
      const labels: LabelInput[] = els.map((el) => {
        const path = document.getElementById(el.dataset.id!) as SVGPathElement | null;
        const length = path?.getTotalLength?.() ?? 0;
        return {
          id: el.dataset.id!,
          w: el.offsetWidth,
          h: el.offsetHeight,
          at: { x: Number(el.dataset.x), y: Number(el.dataset.y) },
          // A missing connection is never shrunk to a dot.
          keep: el.dataset.id!.startsWith('a:'),
          along: (t) => {
            if (!path || !length) return null;
            const p = path.getPointAtLength(length * t);
            return { x: p.x, y: p.y };
          },
        };
      });
      setPlaced({ key: placeKey, at: placeLabels(labels, boxes, titles) });
    };
    handle = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(handle);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [placeKey]);

  // When the map area changes width (the panel comes and goes, or is dragged wider), keep what was in the middle in
  // the middle, rather than letting the panel slide over the right-hand side of the map.
  const paneWidth = useStore((st) => st.width);
  const lastWidth = useRef(0);
  useEffect(() => {
    const before = lastWidth.current;
    lastWidth.current = paneWidth;
    // During the walkthrough the camera fits the stop again instead (see viewKey), so the stop stays whole.
    if (!before || !paneWidth || before === paneWidth || p.touring) return;
    const vp = rf.getViewport();
    void rf.setViewport({ ...vp, x: vp.x + (paneWidth - before) / 2 });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [paneWidth]);

  // The camera follows the view: fly to what's in focus, or show the whole map. It waits (a frame at a time) until
  // React Flow has measured every box, or it would fit an empty canvas.
  // During the walkthrough the width counts too: opening the conversation beside it narrows the map, and the stop is
  // fitted again into what's left.
  // The room kept at the sides for an inside map's arrows in and out arrives once the outer map has loaded: fit again then.
  const viewKey = JSON.stringify([layout?.key, p.view?.focus, p.view?.highlight, p.touring, p.touring ? paneWidth : null, p.room?.left ?? 0, p.room?.right ?? 0]);
  const firstFit = useRef(true);
  useEffect(() => {
    if (!layout) return;
    const ids = p.view ? nodesOf(p.map, p.view.highlight.length ? p.view.highlight : p.view.focus ? [p.view.focus] : []) : [];
    let frame = 0;
    let handle = 0;
    const tick = () => {
      const ns = rf.getNodes();
      // Measurements live on React Flow's internal nodes, not on the (controlled) nodes we pass in.
      // Two frames at least, so a canvas that just changed width (the panel hides during the walkthrough) is measured.
      if (frame < 2 || !ns.length || !ns.every((n) => rf.getInternalNode(n.id)?.measured?.width)) {
        if (frame++ < 60) handle = requestAnimationFrame(tick);
        return;
      }
      const duration = firstFit.current ? 0 : 650;
      const first = firstFit.current;
      firstFit.current = false;
      // Keep clear of the dock along the bottom. Routed arrows (a journey with branches, or an area map laid out in one
      // pass) can run outside the boxes, and the camera only knows about boxes, so it leaves that much more room on each
      // side. Both are in the map's own coordinates: a journey's boxes, or an area map's area outlines.
      const extent = layout.layout.flat ? Object.values(layout.layout.nodes) : Object.values(layout.layout.areas);
      const points = Object.values(layout.layout.routes ?? {}).flatMap((r) => r.points);
      const ys = points.map((q) => q[1]);
      const xs = points.map((q) => q[0]);
      const top = Math.min(...extent.map((b) => b.y));
      const bottom = Math.max(...extent.map((b) => b.y + b.h));
      const over = points.length ? Math.max(0, top - Math.min(...ys)) : 0;
      const under = points.length ? Math.max(0, Math.max(...ys) - bottom) + 16 : 0;
      const besideLeft = points.length ? Math.max(0, Math.min(...extent.map((b) => b.x)) - Math.min(...xs)) : 0;
      const besideRight = points.length ? Math.max(0, Math.max(...xs) - Math.max(...extent.map((b) => b.x + b.w))) : 0;
      const keyRoom = layout.layout.branches?.length ? 56 : 0;
      const padding = ids.length
        ? ({ top: `${60 + keyRoom}px`, left: p.touring ? TOUR_ROOM : '60px', right: '60px', bottom: '150px' } as const)
        // top: the earlier-questions button, and on a journey with branches its key (and the stage names under it).
        : ({ top: `${64 + over + keyRoom}px`, left: `${32 + besideLeft + (p.room?.left ?? 0)}px`, right: `${32 + besideRight + (p.room?.right ?? 0)}px`, bottom: `${130 + under}px` } as const);
      void rf.fitView(ids.length ? { nodes: ids.map((n) => ({ id: n })), duration, padding, maxZoom: 1.15 } : { duration, padding, maxZoom: 1.1 }).then(() => {
        if (first) requestAnimationFrame(() => p.onShown?.());
      });
    };
    handle = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(handle);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [viewKey]);


  return (
    <ReactFlow
      className={layout?.layout.flat ? 'journey' : layout?.layout.lanes ? 'lanes' : undefined}
      nodes={nodes}
      edges={edges}
      // Layers as given, not raised for arrows into areas: areas at the bottom, then arrows, then boxes on top, so
      // an arrow can pass under a box but never across its words.
      zIndexMode="manual"
      nodeTypes={nodeTypes}
      edgeTypes={edgeTypes}
      // Steps select themselves (see StepNode); this handler only keeps React Flow from turning their pointer events off.
      onNodeClick={() => undefined}
      onEdgeClick={(e, edge) => {
        if (edge.id.startsWith('e:')) p.onSelect('edges', edge.id.slice(2), e.shiftKey || e.metaKey);
        if (edge.id.startsWith('a:')) p.onSelect('absences', edge.id.slice(2), e.shiftKey || e.metaKey);
      }}
      onEdgeMouseEnter={(_, edge) => { if (edge.id.startsWith('e:')) pointAt('edge', edge.id.slice(2), true); }}
      onEdgeMouseLeave={(_, edge) => { if (edge.id.startsWith('e:')) pointAt('edge', edge.id.slice(2), false); }}
      onPaneClick={p.onClear}
      panOnDrag
      elementsSelectable={false}
      nodesDraggable={false}
      nodesConnectable={false}
      minZoom={0.15}
      maxZoom={2}
    >
      <Background variant={BackgroundVariant.Dots} gap={22} size={1.3} />
      {(p.report?.since?.commit || planIn.length > 0 || branches.length > 0) && (
        // One panel for both keys, so they stack instead of covering each other.
        <Panel position="top-left">
          <div className="map-keys">
            {p.report?.since?.commit && <ChangeKey commit={p.report.since.commit.slice(0, 7)} when={view} onWhen={(w) => { versionHintDone(); setWhen(w); }} hint={versionHint && <Hint place="down" text="See the code before or after the change." onClose={versionHintDone} />} />}
            {planIn.length > 0 && <PlanKey views={planIn} plan={plan} onPlan={(v) => { versionHintDone(); setPlan(v); }} shown={planShown} hint={versionHint && !p.report?.since?.commit && <Hint place="down" text="See the code now, or with the change made." onClose={versionHintDone} />} />}
            {keyed.length > 0 && <BranchKey branches={keyed} journey={p.map.view === 'journey'} focus={focusWay} onFocus={focusOn} onPoint={pointWay} />}
          </div>
        </Panel>
      )}
    </ReactFlow>
  );
}
