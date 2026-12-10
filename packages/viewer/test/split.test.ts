// A box shown as its kinds, in its place: while the answer that split it is shown, the box is a frame around its kinds,
// stacked where it stood, keeping its own arrows; only what was below it in its area moves down. Hiding the answer
// draws it as itself again.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { check, parseMap, type CodeMap } from '@illuminate/core';
import { exportSvg } from '../src/export';
import { FRAME, layoutMap, NODE_H } from '../src/layout';
import { addedIds, initialState, reducer, splitsOf, visibleMap, type State } from '../src/state';
import type { Answer } from '../src/types';

const APP = fileURLToPath(new URL('../../core/test/fixtures/care-app', import.meta.url));
const raw = JSON.parse(readFileSync(fileURLToPath(new URL('../../core/test/fixtures/care-app.map.json', import.meta.url)), 'utf8'));
const parse = (m: unknown): CodeMap => {
  const r = parseMap(m);
  if (!r.ok) throw new Error(r.problems.join('\n'));
  return r.map;
};
const RULES = 'src/automations/evaluate.ts';
const first = parse(raw);
// The map after an answer split "Check the rules" (u1) into two kinds, with the arrows where they differ.
const map = parse({
  ...raw,
  nodes: [
    ...raw.nodes,
    { id: 'k1', area: 'automations', name: 'Conversion rules', branch: 'Conversion rules', evidence: [{ file: RULES, line: 5, text: "trigger: 'converted'" }] },
    { id: 'k2', area: 'automations', name: 'Welcome email rule', branch: 'Welcome email rule', evidence: [{ file: RULES, line: 6, text: "rule.action === 'welcome_email'" }] },
  ],
  edges: [
    ...raw.edges,
    { id: 'ek1', from: 'j1', to: 'k1', kind: 'then', label: 'checks', evidence: [{ file: 'src/jobs/nightly.ts', line: 10, text: 'await evaluateRules' }] },
    { id: 'ek2', from: 'k2', to: 'u2', kind: 'then', label: 'queues', evidence: [{ file: RULES, line: 6, text: 'await queueEmail' }] },
  ],
});
const answer: Answer = {
  id: 'a1', question: 'What kinds?', selection: { nodes: ['u1'] }, concept: 'c', refs: [], moves: { focus: null, highlight: [] },
  added: ['k1', 'k2', 'ek1', 'ek2'], problems: [], fix: null, source: 'code', cost: 0, kindsOf: 'u1', split: { box: 'u1', into: ['k1', 'k2'] },
};
const meta = { id: 'm', question: map.question, createdAt: '', updatedAt: '', commit: null, makerSession: null, explainerSession: null, cost: 0 };
const ready = (): State => reducer(initialState('m'), { type: 'loaded', payload: { meta, map, report: check(map, APP), job: null, failure: null, answers: [answer] } });

describe('a box shown as its kinds', () => {
  it('stays on the map with its own arrows, as a frame around its kinds, while the answer is shown', () => {
    let s = ready();
    const shown = visibleMap(s)!;
    expect(shown.nodes.map((n) => n.id)).toEqual(expect.arrayContaining(['u1', 'k1', 'k2']));
    expect(shown.edges.map((e) => e.id)).toEqual(expect.arrayContaining(['eu12', 'ej'])); // drawn once, on the frame
    expect(splitsOf(s)).toEqual({ into: { u1: ['k1', 'k2'] } });

    s = reducer(s, { type: 'layer', answerId: 'a1', visible: false });
    expect(splitsOf(s)).toBeNull();
    expect(visibleMap(s)!.nodes.map((n) => n.id)).toEqual(first.nodes.map((n) => n.id));
  });

  it('draws the box as a frame where it was, its kinds stacked inside, moving only what was below it in its area', async () => {
    const s = ready();
    const before = await layoutMap(first);
    const after = await layoutMap(visibleMap(s)!, [], new Set(addedIds(s)), new Set(), splitsOf(s));
    const was = before.nodes.u1!;
    const frame = after.nodes.u1!;
    expect(frame).toEqual({ x: was.x - FRAME.side, y: was.y, w: was.w + 2 * FRAME.side, h: FRAME.top + 2 * FRAME.kind + FRAME.gap + FRAME.bottom });
    // The variations inside are shorter than a box, so many of them don't stretch the map.
    expect(after.nodes.k1).toEqual({ x: was.x, y: was.y + FRAME.top, w: was.w, h: FRAME.kind });
    expect(after.nodes.k2).toEqual({ x: was.x, y: was.y + FRAME.top + FRAME.kind + FRAME.gap, w: was.w, h: FRAME.kind });
    expect(FRAME.kind).toBeLessThan(NODE_H);
    const grew = frame.h - was.h;
    expect(after.nodes.u2!.y).toBe(before.nodes.u2!.y + grew); // below it in its area: moved down
    for (const id of ['s1', 's2', 's3', 's4', 'j1']) expect(after.nodes[id]).toEqual(before.nodes[id]); // elsewhere: where it was
    expect(after.areas.automations!.h).toBe(before.areas.automations!.h + grew);
  });

  it('draws only the newest answer for a box, and showing an older one hides the newer', () => {
    const again: Answer = { ...answer, id: 'a2', question: 'Ask again' };
    let s = reducer(initialState('m'), { type: 'loaded', payload: { meta, map, report: check(map, APP), job: null, failure: null, answers: [answer, again] } });
    expect(s.hidden).toEqual(['a1']); // asked again: the newer one wins
    s = reducer(s, { type: 'layer', answerId: 'a1', visible: true });
    expect(s.hidden).toEqual(['a2']);
    // A new answer arriving for the box replaces whatever was shown.
    s = reducer(s, { type: 'event', event: { type: 'answer', mapId: 'm', answer: { ...answer, id: 'a3' } } });
    expect(s.hidden.sort()).toEqual(['a1', 'a2']);
  });

  it('draws an arrow its variations share once, from the frame, naming each', () => {
    const shared = { ...answer, added: [...answer.added, 'ek3'] };
    const withShared = parse({ ...JSON.parse(JSON.stringify(map)), edges: [...map.edges, { id: 'ek3', from: 'k1', to: 'u2', kind: 'then', label: 'also queues', evidence: [{ file: RULES, line: 6, text: 'await queueEmail' }] }] });
    const s = reducer(initialState('m'), { type: 'loaded', payload: { meta, map: withShared, report: check(withShared, APP), job: null, failure: null, answers: [shared] } });
    const toQueue = visibleMap(s)!.edges.filter((e) => e.to === 'u2' && ['u1', 'k1', 'k2'].includes(e.from));
    // k1 and k2 both lead to "Queue the email": drawn once, from the frame, with both labels (the frame's own arrow too).
    expect(toQueue.map((e) => [e.from, e.label])).toEqual([['u1', 'if a rule matches'], ['u1', 'queues · also queues']]);
    expect(withShared.edges.map((e) => e.id)).toContain('ek3'); // the map itself keeps every arrow
  });

  it('draws the frame in the export too, with its name on top', async () => {
    const s = ready();
    const svg = await exportSvg(visibleMap(s)!, check(visibleMap(s)!, APP), new Set(addedIds(s)), { theme: 'light', bare: true }, splitsOf(s));
    expect(svg).toContain('data-box="u1"');
    expect(svg).toContain('Check the rules<tspan font-weight="400"');
    expect(svg).toContain('one of these');
  });
});
