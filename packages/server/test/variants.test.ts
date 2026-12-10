// A box's kinds, drawn when they press its Kinds button: in its place when they are different steps in the same spot
// (each kind checked and joined to the map, or they stay beside it), as ways through, or not at all when they barely
// differ. Code's guess of which boxes stand for several kinds goes to Claude as a hint, and to the page, which offers
// the button.
import { join } from 'node:path';
import WebSocket from 'ws';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { CheckReport, CodeMap } from '@illuminate/core';
import { answerPrompt, makerPrompt } from '../src/prompts';
import { ANSWER_SCHEMA, validatorFor } from '../src/schemas';
import { startServer, type IlluminateServer, type ServerEvent } from '../src/server';
import { CARE_MAP, cleanup, copyCareApp, scriptedAgent, waitFor } from './helpers';

const RULES = 'src/automations/evaluate.ts';
// Shown in its place: a box per kind, each on its own way, joined to what the rules box joins to.
const kindBox = (id: string, name: string, line: number, text: string, area = 'automations') => ({ id, area, kind: 'step', name, branch: name, explain: { concept: name }, evidence: [{ file: RULES, line, text }] });
// Not `here`: the kinds are put in another area than the box's, so they can't stand in its place.
const inPlace = (here: boolean, [a, b] = here ? ['k1', 'k2'] : ['k3', 'k4']) => () => ({
  concept: 'They are separate rules, so each takes the place of the box.',
  refs: ['u1'],
  add: {
    nodes: [kindBox(a!, 'Conversion rules', 5, "trigger: 'converted'", here ? 'automations' : 'jobs'), kindBox(b!, 'Welcome email rule', 6, "rule.action === 'welcome_email'", here ? 'automations' : 'jobs')],
    edges: here
      ? [
          { id: `${a}e1`, from: 'j1', to: a!, kind: 'then', label: 'each night, checks', branch: 'Conversion rules', evidence: [{ file: 'src/jobs/nightly.ts', line: 10, text: 'await evaluateRules({ patientId: patient.id })' }] },
          { id: `${b}e2`, from: b!, to: 'u2', kind: 'then', label: 'queues', branch: 'Welcome email rule', evidence: [{ file: RULES, line: 6, text: 'await queueEmail(patientId, rule.template)' }] },
        ]
      : [{ id: 'ek3', from: 'u1', to: a!, kind: 'then', label: 'picks', evidence: [{ file: RULES, line: 5, text: "trigger: 'converted'" }] }],
  },
  split: { box: 'u1', into: [a!, b!] },
});
const agent = scriptedAgent([
  () => CARE_MAP,
  inPlace(true),
  inPlace(false),
  () => ({ concept: 'These rules barely differ: each looks up what set it off and queues an email.', refs: ['u1'] }),
  inPlace(true, ['k5', 'k6']), // asked in words, with no button
]);

let server: IlluminateServer;
let ws: WebSocket;
const events: ServerEvent[] = [];
const api = async (method: string, path: string, body?: unknown) => {
  const res = await fetch(`${server.url}${path}`, { method, headers: { 'x-illuminate-token': server.token, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: res.status, body: (await res.json()) as any };
};
const answers = () => events.filter((e): e is Extract<ServerEvent, { type: 'answer' }> => e.type === 'answer');

beforeAll(async () => {
  const root = copyCareApp();
  server = await startServer({ root, port: 0, agent, viewerDir: join(root, 'no-viewer') });
  ws = new WebSocket(`ws://127.0.0.1:${server.port}/ws?t=${server.token}`);
  ws.on('message', (d) => events.push(JSON.parse(String(d))));
  await new Promise((r) => ws.once('open', r));
});
afterAll(async () => {
  ws.close();
  await server.close();
  cleanup();
});

describe("a box's kinds, drawn with its Kinds button", () => {
  let mapId = '';

  it("shows a box's kinds in its place when they are steps in the same spot, keeping the box's own arrows", async () => {
    mapId = (await api('POST', '/api/maps', { question: 'What happens when a patient converts?' })).body.id;
    await waitFor(() => events.find((e) => e.type === 'job' && e.job === 'make' && e.status === 'done'));
    await api('POST', `/api/maps/${mapId}/ask`, { question: 'What kinds?', selection: { nodes: ['u1'] }, expand: 'kinds' });
    const a = (await waitFor(() => answers()[0])).answer;
    expect(a).toMatchObject({ kindsOf: 'u1', split: { box: 'u1', into: ['k1', 'k2'] }, added: expect.arrayContaining(['k1', 'k2', 'k1e1', 'k2e2']) });
    const p = agent.calls.at(-1)!.prompt;
    expect(p).toContain('## They pressed Show variations on "Check the rules" (u1)');
    expect((await api('GET', `/api/maps/${mapId}`)).body.map.nodes.map((n: { id: string }) => n.id)).toEqual(expect.arrayContaining(['u1', 'k1', 'k2'])); // the box stays in the map; only drawing gives way
  });

  it("draws kinds outside the box's area beside it instead", async () => {
    await api('POST', `/api/maps/${mapId}/ask`, { question: 'What kinds?', selection: { nodes: ['u1'] }, expand: 'kinds' });
    const a = (await waitFor(() => answers()[1])).answer;
    expect(a.split).toBeUndefined();
    expect(a.problems).toContainEqual(expect.stringContaining('Not drawn in place of "Check the rules": fewer than two of its kinds checked out in its area'));
  });

  it('draws nothing when the kinds barely differ, and says so', async () => {
    await api('POST', `/api/maps/${mapId}/ask`, { question: 'What kinds?', selection: { nodes: ['u1'] }, expand: 'kinds' });
    const a = (await waitFor(() => answers()[2])).answer;
    expect(a).toMatchObject({ kindsOf: 'u1', added: [], problems: [] });
    expect(a.split).toBeUndefined();
    expect(a.offer).toBeNull(); // the button asked about this box: no map of its own suggested instead
  });

  it('draws them the same when asked in words, and the button then knows the answer is about that box', async () => {
    await api('POST', `/api/maps/${mapId}/ask`, { question: 'show me the variations of this', selection: { nodes: ['u1'] } });
    const a = (await waitFor(() => answers()[3])).answer;
    expect(a).toMatchObject({ kindsOf: 'u1', split: { box: 'u1', into: ['k5', 'k6'] } });
    expect(agent.calls.at(-1)!.prompt).toContain('- `split`: when a box stands for several like things (kinds of request, agents, checks, modes) and the question is about them, show them in its place'); // the same tool, pressed or typed, saying first what it is for
    expect(agent.calls.at(-1)!.prompt).not.toContain('They pressed Show variations');
  });

  it('tells the page which boxes look like they stand for several kinds', async () => {
    const insides = (await api('GET', `/api/maps/${mapId}`)).body.insides;
    expect(insides.variants).toEqual({}); // nothing in the small care app picks between three or more like things
  });
});

describe('what Claude is told', () => {
  const map = { version: 1, question: 'q', areas: [{ id: 'a', label: 'A' }], nodes: [{ id: 'ag', area: 'a', kind: 'step', name: 'Agents do the work', evidence: [] }], edges: [], absences: [], tour: [] } as unknown as CodeMap;
  const report = { nodes: {}, edges: {}, absences: {} } as unknown as CheckReport;

  it('gives every answer variations as a tool with its drawing principles, and the button only says what was asked', () => {
    const p = answerPrompt(map, report, [], 'What are the variations?', '', []);
    for (const principle of [
      'keeps its own arrows, so add arrows only where one differs from the others',
      "don't repeat for each what they share",
      'only when it is reached from or leads to a different part of the map than the others',
      'More than about 5: group them into a few families by what they do or where they lead',
      'never more than 4, or 8 for a box\'s variations in `split`',
    ]) expect(p).toContain(principle);
    expect(p).not.toContain('which is one of three cases'); // no rules for which form to pick: that's Claude's call
    const pressed = answerPrompt(map, report, [], 'What variations?', '', [], [], false, {}, { kindsOf: 'ag' });
    expect(pressed).toContain('## They pressed Show variations on "Agents do the work" (ag)');
    expect(pressed).toContain('Drawing nothing is an answer too');
    expect(makerPrompt('How do the agents work?', '')).not.toContain('variants'); // maps are drawn plain
  });

  it("passes code's guess for the selected box as something to look at, not a fact", () => {
    const p = answerPrompt(map, report, [], 'What agents are there?', '', [], [], false, { ag: { names: ['growth', 'support', 'ops'], how: 'list' } });
    expect(p).toContain('"Agents do the work" (ag): its code picks between `growth`, `support`, `ops` (a list with an entry for each)');
    expect(p).toContain('This is a guess from the shape of the code');
    expect(answerPrompt(map, report, [], 'What agents are there?', '', [], [], true, { ag: { names: ['a', 'b', 'c'], how: 'list' } })).not.toContain('Kinds the code found');
  });

  it('lets an answer show a box in its place, and nothing else of the old list', () => {
    expect(validatorFor(ANSWER_SCHEMA)!.safeParse(inPlace(true)()).success).toBe(true);
    expect(validatorFor(ANSWER_SCHEMA)!.safeParse({ concept: 'x', split: { box: 'u1', into: ['k1'] } }).success).toBe(false); // two or more
  });
});
