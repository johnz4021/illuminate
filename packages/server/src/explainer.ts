// Answering a question about a map, in one request. Claude gets the map, the code around its citations and the
// conversation, with read-only tools, and answers straight away when that is enough, reading only what is missing. The
// answer always comes; anything with it (more drawn on the map, a way through, a planned change, a fix, a map of its own)
// is an optional extra the code checks: what it adds must pass the checker or it isn't drawn, a requested change comes
// back as a validated fix proposal (never an edit), and a suggested map becomes Go inside or the offer of a new map.
import * as crypto from 'node:crypto';
import { addToMap, check, checkNotes, createBaseReader, createRepoReader, mapIds, openable, openableAreas, parseMap, removeFromMap, settledProposals, variantsOf, type CheckReport, type CodeMap, type CodeNote, type OpenableOptions, type Status } from '@illuminate/core';
import type { Agent, Progress } from './agent';
import { proposeFix, type FixProposal } from './fixes';
import { asksForNewMap, namedKind, type MapKind } from './kinds';
import { answerPrompt, type EarlierTurn, type SelectionLine } from './prompts';
import { ANSWER_SCHEMA, RawAnswer } from './schemas';

export type Selection = { nodes?: string[]; edges?: string[]; absences?: string[]; areas?: string[] };
export type RefStatus = { id: string; status: Status | 'unknown' };
export type Answer = {
  id: string;
  question: string;
  selection: Selection;
  /** The answer, in a few plain sentences. (Answers saved before replies were trimmed may also carry `how` and `code`.) */
  concept: string;
  refs: RefStatus[];
  moves: { focus: string | null; highlight: string[] };
  /** Ids drawn on the map because of this answer (all confirmed, or proposals the checker placed). */
  added: string[];
  /** Boxes and arrows already on the map that this answer marked as to change or remove. Missing on answers saved before proposals existed. */
  proposed?: string[];
  /** Boxes whose picture of the screen this answer set (all confirmed). Missing on answers saved before screens existed. */
  screens?: string[];
  /**
   * Boxes and arrows already on the map that a way through this answer drew passes through, and that way's name. Drawn
   * only while the answer's layer is shown (the page applies them; the saved map is unchanged). Drawing only, so the
   * checker ignores it, like `branch`. Missing on answers saved before ways could be added.
   */
  ways?: { id: string; branch: string }[];
  /**
   * The box whose variations this answer is about: asked for with its Show variations button, or drawn in its place
   * however it was asked (`split`). The button then shows or hides what this answer drew, rather than asking again.
   */
  kindsOf?: string;
  /**
   * A box shown as its kinds, in its place: while this answer's layer is shown, the box is drawn as a frame around the
   * boxes in `into` (all added by this answer, confirmed, in its area), keeping its own arrows. Drawing only, like `ways`.
   */
  split?: { box: string; into: string[] };
  /**
   * Lines of code the answer points at, each with what it says about that line. Only ones the checker found are kept,
   * and they are checked again whenever they are shown. Missing on answers saved before notes existed.
   */
  notes?: CodeNote[];
  /** What was found but not drawn, and why; problems with a proposed fix. */
  problems: string[];
  fix: FixProposal | null;
  /** `map`: answered from the map and the code it cites. `code`: Claude read more of the code. Only labels the reply. */
  source: 'map' | 'code';
  /**
   * Set when a map of the whole inside of a box on this map was suggested (and the box can open): the box. Under the
   * answer, the reply offers to go inside (draw it, or open it once drawn); nothing is drawn until they do.
   */
  inside?: string;
  /** Like `inside`, for a whole area on this map: the area, whose inside is a map of its own. */
  insideArea?: string;
  /**
   * The kind of map offered (a new map, or an inside): the one their words named, else Claude's pick. Said in plain
   * words on the offer, and drawn that way if they take it. Missing on answers saved before kinds existed.
   */
  kind?: MapKind;
  /**
   * A new map suggested under the answer (or a saved one that covers it), made only if they take it up. Answers saved
   * before every reply came with an answer have an empty `concept`: the offer was all there was, with an answer in words
   * as the other choice.
   */
  offer?: Offer | null;
  cost: number;
  /** How long it took, from the question to the reply (missing on answers saved before it was kept). */
  ms?: number;
};
export type Offer = {
  /** The question as a new map would ask it. */
  question: string;
  /** A few words naming it, for its button (older offers have none: the question is cut short instead). */
  title?: string;
  /** A saved map that already covers it. */
  existing: { id: string; question: string } | null;
  status: 'pending' | 'mapped' | 'answered';
  /** The map made for it, once they said yes. */
  mapId: string | null;
  /** They asked for a map of its own (rather than asking about another part of the app). */
  asked?: boolean;
  /** Boxes on this map it touches: once made, they link to it (missing when it touches none). */
  near?: string[];
};
export type AnswerOptions = {
  root: string;
  map: CodeMap;
  selection: Selection;
  question: string;
  agent: Agent;
  session: string | null;
  model?: string;
  /** The conversation so far on this map, oldest first. */
  earlier?: readonly EarlierTurn[];
  /** Other maps saved in this repo, so a suggestion can point at one that already covers the question. */
  otherMaps?: readonly { id: string; question: string }[];
  /** Answer in words from the code, drawing nothing: for a question about a different part of the app. */
  wordsOnly?: boolean;
  /** Asked with a box's Kinds button (the selected box): draw its kinds, as their differences call for. */
  expand?: 'kinds';
  /** How much a box must have inside it to open (`openable` in core); its defaults otherwise. */
  openable?: OpenableOptions;
  onProgress?: (p: Progress | { kind: 'status'; text: string }) => void;
  signal?: AbortSignal;
};

const EXCERPT_RADIUS = 4;
const MAX_EXCERPTS = 40;
const MAX_EXCERPT_CHARS = 30_000;

/**
 * The code around each line the map cites, read through the secret-refusing reader: what the selection cites first,
 * then the rest of the map, until the budget runs out. Plain code, no model.
 */
export function citedExcerpts(root: string, map: CodeMap, selection: Selection): string {
  const repo = createRepoReader(root);
  const picked = new Set([...(selection.nodes ?? []), ...(selection.edges ?? [])]);
  // Removed code is cited as it was at the commit the map is compared with, so that is where its lines are read.
  const base = map.since && [...map.nodes, ...map.edges].some((x) => x.removed) ? createBaseReader(root, map.since) : null;
  const items = [...map.nodes, ...map.edges].map((x) => ({ id: x.id, evidence: x.evidence, was: !!x.removed }));
  items.sort((a, b) => Number(picked.has(b.id)) - Number(picked.has(a.id)));
  const seen = new Set<string>();
  const out: string[] = [];
  let size = 0;
  for (const item of items) {
    for (const e of item.evidence) {
      const key = `${item.was ? 'was:' : ''}${e.file}:${e.line}`;
      if (seen.has(key) || out.length >= MAX_EXCERPTS) continue;
      seen.add(key);
      if (item.was && !base) continue;
      const read = (item.was ? base! : repo).read(e.file);
      if (!read.ok) continue;
      const lines = read.text.split('\n');
      const from = Math.max(1, e.line - EXCERPT_RADIUS);
      const to = Math.min(lines.length, e.line + EXCERPT_RADIUS);
      const body = lines.slice(from - 1, to).map((l, i) => `${String(from + i).padStart(5)} | ${l}`).join('\n');
      const block = `${e.file}:${from}-${to} (${item.was ? 'removed since; as it was, ' : ''}cited by ${item.id})\n${body}`;
      if (size + block.length > MAX_EXCERPT_CHARS) return out.join('\n\n');
      out.push(block);
      size += block.length;
    }
  }
  return out.join('\n\n');
}

function selectionLines(map: CodeMap, s: Selection): SelectionLine[] {
  const nodes = new Map(map.nodes.map((n) => [n.id, n]));
  const label = (id: string) => nodes.get(id)?.name ?? id;
  return [
    ...(s.areas ?? []).flatMap((id) => {
      const a = map.areas.find((x) => x.id === id);
      return a ? [{ id, label: `area "${a.label}" (all of its boxes: ${map.nodes.filter((n) => n.area === id).map((n) => `"${n.name}"`).join(', ')})` }] : [];
    }),
    ...(s.nodes ?? []).filter((id) => nodes.has(id)).map((id) => ({ id, label: `box "${label(id)}"` })),
    ...(s.edges ?? []).flatMap((id) => {
      const e = map.edges.find((x) => x.id === id);
      return e ? [{ id, label: `arrow "${e.label}" from "${label(e.from)}" to "${label(e.to)}"` }] : [];
    }),
    ...(s.absences ?? []).flatMap((id) => {
      const a = map.absences.find((x) => x.id === id);
      return a ? [{ id, label: `missing connection: ${a.claim}` }] : [];
    }),
  ];
}

/** The notes an answer may show: the ones whose line the checker found. The rest are said, not shown. */
function notesOf(root: string, raw: readonly CodeNote[] | undefined): { notes: CodeNote[]; problems: string[] } {
  const r = checkNotes(root, raw ?? []);
  return { notes: r.notes, problems: r.dropped.map((d) => `A note on the code wasn't shown, its line isn't there: ${d}`) };
}

function statusOf(report: CheckReport, id: string): RefStatus['status'] {
  const c = report.nodes[id] ?? report.edges[id] ?? report.absences[id];
  return c ? c.status : 'unknown';
}

export async function answer(o: AnswerOptions): Promise<{ answer: Answer; map: CodeMap; report: CheckReport; sessionId: string | null }> {
  const before = check(o.map, o.root);
  const selection = selectionLines(o.map, o.selection);
  // What their own words say wins over Claude's: a kind of map they named, or asking for a map of its own.
  const started = Date.now();
  const named = namedKind(o.question);
  const wantsMap = !o.wordsOnly && asksForNewMap(o.question);
  // What the code guesses each selected box stands for several of, for Claude to look at (and drop when it's wrong).
  const guessed = o.wordsOnly ? {} : variantsOf(o.map, o.root, o.openable);
  const kindsBox = !o.wordsOnly && o.expand === 'kinds' ? o.selection.nodes?.find((id) => o.map.nodes.some((n) => n.id === id)) : undefined;
  const candidates = Object.fromEntries((o.selection.nodes ?? []).flatMap((id) => (guessed[id] ? [[id, guessed[id]!] as const] : [])));

  // One request: the map, the code around its citations and the conversation, with read-only tools. Claude answers
  // straight away when that is enough and reads only what is missing. A fresh session each time: the prompt carries
  // the conversation, and resuming would add the whole map and its code to the session again on every turn.
  o.onProgress?.({ kind: 'status', text: 'Answering' });
  let read = 0;
  const res = await o.agent({
    prompt: answerPrompt(o.map, before, selection, o.question, citedExcerpts(o.root, o.map, o.selection), o.earlier ?? [], o.otherMaps ?? [], o.wordsOnly, candidates, kindsBox ? { kindsOf: kindsBox } : {}),
    label: `Answering "${o.question}"`,
    schema: ANSWER_SCHEMA,
    cwd: o.root,
    resume: null,
    model: o.model,
    onProgress: (p) => {
      if (p.kind !== 'status') read++;
      o.onProgress?.(p);
    },
    signal: o.signal,
  });
  const parsed = RawAnswer.safeParse(res.output);
  if (!parsed.success) throw new Error(`Claude's answer couldn't be read: ${parsed.error.issues.slice(0, 3).map((i) => i.message).join('; ')}`);
  // An answer in words draws nothing, proposes nothing and suggests nothing, whatever came back.
  const raw = o.wordsOnly ? { ...parsed.data, add: undefined, fix: undefined, screens: undefined, propose: undefined, ways: undefined, suggest: undefined, split: undefined } : parsed.data;

  const problems: string[] = [];
  let map = o.map;
  let added: string[] = [];
  if (raw.add) {
    const merged = addToMap(o.map, raw.add);
    if (merged.ok) {
      const old = mapIds(o.map);
      added = [...mapIds(merged.map)].filter((id) => !old.has(id));
      map = merged.map;
    } else {
      problems.push(...merged.problems.map((p) => `Not added to the map: ${p}`));
    }
  }

  // A new box may have come with its own screen; if that one didn't check out, say so (the box is still drawn).
  let report = check(map, o.root);
  for (const id of added) {
    const c = report.screens[id];
    if (c && c.status !== 'confirmed') problems.push(`No screen shown for "${map.nodes.find((n) => n.id === id)?.name ?? id}": ${c.reasons.join('; ')}`);
  }
  // A proposal the code already settles was misread (adding what exists): like an unconfirmed claim, it isn't drawn.
  const misread = new Set(settledProposals(report).map((p) => p.id));
  const failed = added.filter((id) => statusOf(report, id) === 'unconfirmed' || misread.has(id));
  if (failed.length) {
    for (const id of failed) {
      const c = report.nodes[id] ?? report.edges[id] ?? report.absences[id];
      problems.push(misread.has(id) ? `Not drawn, ${id} was proposed as new but the code already has it` : `Not drawn, couldn't confirm ${id}: ${c?.reasons.join('; ') ?? 'unknown'}`);
    }
    map = removeFromMap(map, new Set(failed));
    report = check(map, o.root);
    const live = mapIds(map);
    added = added.filter((id) => live.has(id));
  }

  // Marking what's already on the map as to change or remove. It only sticks on a claim the checker confirms: a
  // proposal about code that isn't there says nothing.
  const marked: string[] = [];
  for (const p of raw.propose ?? []) {
    const name = map.nodes.find((n) => n.id === p.id)?.name ?? p.id;
    if (p.proposed.kind === 'add' || added.includes(p.id)) {
      problems.push(`Not marked as a proposal: "${name}" (new boxes and arrows carry their own \`proposed\`)`);
      continue;
    }
    if (statusOf(report, p.id) !== 'confirmed' || !(report.nodes[p.id] ?? report.edges[p.id])) {
      problems.push(`Not marked as a proposal: "${name}" isn't a confirmed box or arrow on this map`);
      continue;
    }
    const mark = <T extends { id: string }>(items: T[]): T[] => items.map((x) => (x.id === p.id ? { ...x, proposed: p.proposed } : x));
    const next = parseMap({ ...map, nodes: mark(map.nodes), edges: mark(map.edges) });
    if (!next.ok) {
      problems.push(`Not marked as a proposal: ${next.problems.join('; ')}`);
      continue;
    }
    map = next.map;
    marked.push(p.id);
  }
  if (marked.length) report = check(map, o.root);

  // Screens the answer puts on boxes, old or new. They come after proposals are marked, since a proposed screen needs
  // its box marked. One the checker can't confirm is taken back off (the box keeps whatever screen it had), and the
  // answer says so.
  const wanted = (raw.screens ?? []).filter((s) => {
    if (map.nodes.some((n) => n.id === s.node)) return true;
    problems.push(`No screen shown: there is no box "${s.node}"`);
    return false;
  });
  const screenOn = (m: CodeMap, id: string, screen: (typeof wanted)[number]['screen'] | undefined): CodeMap =>
    ({ ...m, nodes: m.nodes.map((n) => (n.id === id ? { ...n, screen } : n)) });
  const screened: string[] = [];
  for (const s of wanted) {
    const withIt = parseMap(screenOn(map, s.node, s.screen));
    const c = withIt.ok ? check(withIt.map, o.root).screens[s.node] : null;
    if (withIt.ok && c?.status === 'confirmed') {
      map = withIt.map;
      screened.push(s.node);
    } else {
      const why = withIt.ok ? c?.reasons.join('; ') ?? 'unknown' : withIt.problems.join('; ');
      problems.push(`No screen shown for "${map.nodes.find((n) => n.id === s.node)?.name ?? s.node}": ${why}`);
    }
  }
  if (screened.length) report = check(map, o.root);

  // A box shown as its kinds, in its place: the box becomes a frame around them and keeps its own arrows, so only what
  // differs between the kinds needs arrows of its own. Only when it is a confirmed box of the map as it was, and its kinds
  // are boxes this answer added that checked out, in its area. Otherwise its kinds stay where additions go, beside it.
  let split: Answer['split'];
  if (raw.split) {
    const box = o.map.nodes.find((n) => n.id === raw.split!.box);
    // Each kind stands where the box stood, so it must be in the box's area.
    const into = [...new Set(raw.split.into)].filter((id) => added.includes(id) && map.nodes.some((n) => n.id === id && n.area === box?.area));
    const why = !box || box.proposed || box.removed || statusOf(report, box.id) !== 'confirmed'
      ? `"${box?.name ?? raw.split.box}" isn't a confirmed box on this map`
      : into.length < 2
        ? 'fewer than two of its kinds checked out in its area'
        : null;
    if (why) problems.push(`Not drawn in place of "${box?.name ?? raw.split.box}": ${why}; its kinds are drawn beside it`);
    else split = { box: box!.id, into };
  }

  // A way through what was already drawn: it marks boxes and arrows that are on the map (not ones it added, which carry
  // their own) and on no other way. The map itself isn't changed; the page draws them while this answer is shown.
  const ways: { id: string; branch: string }[] = [];
  for (const w of raw.ways ?? []) {
    const item = map.nodes.find((n) => n.id === w.id) ?? map.edges.find((e) => e.id === w.id);
    const branch = w.branch.trim();
    if (!item || added.includes(w.id)) {
      if (!item) problems.push(`Not drawn on the way "${branch}": there is no box or arrow "${w.id}"`);
      continue;
    }
    if (item.branch && item.branch !== branch) {
      problems.push(`Not drawn on the way "${branch}": "${'name' in item ? item.name : item.label}" is already on "${item.branch}"`);
      continue;
    }
    if (!item.branch && !ways.some((x) => x.id === w.id)) ways.push({ id: w.id, branch });
  }

  let fix: FixProposal | null = null;
  if (raw.fix) {
    const proposed = proposeFix(o.root, map, raw.fix);
    if (proposed.ok) fix = proposed.proposal;
    else problems.push(...proposed.problems.map((p) => `The proposed fix can't be applied: ${p}`));
  }

  const noted = notesOf(o.root, raw.notes);
  problems.push(...noted.problems);

  // A map of its own, under the answer: Go inside when it names a box or area that can open, else the offer of a new
  // map (or of a saved one that covers it). Asking for a map always gets one; otherwise there's none when the reply
  // already drew on this map, or when the box or area named has too little inside it to be a map of its own.
  const one = (ids: readonly string[] | undefined) => (ids?.length === 1 ? ids[0] : undefined);
  const suggest = raw.suggest ?? (wantsMap ? { question: o.question, box: one(o.selection.nodes), area: one(o.selection.areas) } : undefined);
  let inside: string | undefined;
  let insideArea: string | undefined;
  let offer: Offer | null = null;
  if (suggest && (wantsMap || !added.length)) {
    const box = suggest.box ? map.nodes.find((n) => n.id === suggest.box) : undefined;
    const area = !box && suggest.area ? map.areas.find((a) => a.id === suggest.area) : undefined;
    if (box && openable(map, o.root, o.openable)[box.id]) inside = box.id;
    else if (area && openableAreas(map, o.root, o.openable)[area.id]) insideArea = area.id;
    else if (wantsMap || (!box && !area)) {
      const existing = (o.otherMaps ?? []).find((m) => m.id === suggest.existingMap) ?? null;
      const title = 'title' in suggest ? suggest.title?.trim() : undefined;
      // Where it touches this map: the boxes Claude names, else what they selected, else the one box the answer is
      // about (its focus, or the first box it lights or relies on). One box is enough to link from.
      const isBox = (id: string | null | undefined): id is string => !!id && map.nodes.some((n) => n.id === id);
      const named = ('near' in suggest ? suggest.near ?? [] : []).filter(isBox);
      const picked = (o.selection.nodes ?? []).filter(isBox);
      const about = [raw.moves?.focus, ...(raw.moves?.highlight ?? []), ...raw.refs].find(isBox);
      const near = [...new Set(named.length ? named : picked.length ? picked : about ? [about] : [])];
      offer = { question: suggest.question.trim() || o.question, ...(title ? { title } : {}), ...(near.length ? { near } : {}), existing, status: 'pending', mapId: null, ...(wantsMap ? { asked: true } : {}) };
    }
  }
  const kind = inside || insideArea || offer ? named ?? suggest?.kind : undefined;

  const live = mapIds(map);
  const result: Answer = {
    id: `ans-${crypto.randomBytes(4).toString('hex')}`,
    question: o.question,
    selection: o.selection,
    concept: raw.concept,
    refs: [...new Set(raw.refs)].map((id) => ({ id, status: statusOf(report, id) })),
    moves: {
      focus: raw.moves?.focus && live.has(raw.moves.focus) ? raw.moves.focus : null,
      highlight: (raw.moves?.highlight ?? []).filter((id) => live.has(id)),
    },
    added,
    proposed: marked,
    screens: screened.filter((id) => live.has(id)),
    ...(ways.length ? { ways } : {}),
    // The box whose variations this answer is about: asked with its button, or drawn in its place however it was asked,
    // so the button in its bubble shows or hides this answer.
    ...(kindsBox || split ? { kindsOf: kindsBox ?? split!.box } : {}),
    ...(split ? { split } : {}),
    notes: noted.notes,
    problems,
    fix,
    // Claude Code doesn't report the files Claude read, so its own word counts too; it only labels the reply.
    source: read > 0 || raw.readCode ? 'code' : 'map',
    ...(inside ? { inside } : {}),
    ...(insideArea ? { insideArea } : {}),
    ...(kind ? { kind } : {}),
    offer,
    cost: res.cost ?? 0,
    ms: Date.now() - started,
  };
  return { answer: result, map, report, sessionId: o.session };
}
