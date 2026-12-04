// A question about a different part of the app, over HTTP: answered, with a new map suggested under the answer; the new
// map, linked back to this one, when they take it up; and an answer in words that draws nothing here, for offers saved
// before every reply came with an answer.
import { join } from 'node:path';
import WebSocket from 'ws';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ANSWER_SCHEMA } from '../src/schemas';
import { startServer, type IlluminateServer, type ServerEvent } from '../src/server';
import { CARE_MAP, cleanup, copyCareApp, scriptedAgent, waitFor } from './helpers';

// It carries on from the announcement (`near`); an id that isn't on the map is dropped.
const elsewhere = () => ({ concept: 'Invoices aren\'t part of this map.', suggest: { question: 'How do invoices get sent?', title: 'Sending invoices', near: ['s4', 'nope'] } });
const agent = scriptedAgent([
  () => CARE_MAP, // the first map
  elsewhere, // "and invoices?" on it
  () => CARE_MAP, // the new map they said yes to
  elsewhere, // asked again
  () => ({ concept: 'Nothing in this app sends invoices.' }), // …and this time answered in words
  () => CARE_MAP, // a map made with New map while on the first
  elsewhere, // asked once more, in the agent's chat
  () => CARE_MAP, // the map the agent starts for it
  () => CARE_MAP, // a map the agent starts for some other question
]);

let server: IlluminateServer;
let ws: WebSocket;
const events: ServerEvent[] = [];
const api = async (method: string, path: string, body?: unknown) => {
  const res = await fetch(`${server.url}${path}`, {
    method,
    headers: { 'x-illuminate-token': server.token, 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: res.status, body: (await res.json()) as any };
};
const answers = () => events.filter((e): e is Extract<ServerEvent, { type: 'answer' }> => e.type === 'answer');
const made = (id: string) => waitFor(() => events.find((e) => e.type === 'job' && e.job === 'make' && e.mapId === id && e.status === 'done'));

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

describe('a question about a different part of the app', () => {
  let mapId = '';

  it('answers, suggests a new map under the answer, and makes one linked back when they take it up', async () => {
    mapId = (await api('POST', '/api/maps', { question: 'What happens when a patient converts?' })).body.id;
    await made(mapId);
    await api('POST', `/api/maps/${mapId}/ask`, { question: 'and invoices?', selection: {} });
    const offered = (await waitFor(() => answers()[0])).answer;
    expect(offered.concept).toBe('Invoices aren\'t part of this map.');
    expect(offered.offer).toEqual({ question: 'How do invoices get sent?', title: 'Sending invoices', near: ['s4'], existing: null, status: 'pending', mapId: null });

    expect((await api('POST', `/api/maps/${mapId}/answers/${offered.id}/offer`, { choice: 'maybe' })).status).toBe(400);
    const yes = await api('POST', `/api/maps/${mapId}/answers/${offered.id}/offer`, { choice: 'map' });
    expect(yes.status).toBe(200);
    const newId = yes.body.id as string;
    await made(newId);
    const child = await api('GET', `/api/maps/${newId}`);
    expect(child.body.meta.question).toBe('How do invoices get sent?');
    expect(child.body.meta.parent).toEqual({ mapId, question: 'What happens when a patient converts?', near: [{ id: 's4', name: expect.any(String) }], title: 'Sending invoices' });

    const parent = await api('GET', `/api/maps/${mapId}`);
    expect(parent.body.answers[0].offer).toMatchObject({ status: 'mapped', mapId: newId }); // saved, so a reload shows it
    const door = { id: newId, question: 'How do invoices get sent?', title: 'Sending invoices', near: ['s4'] };
    expect(parent.body.insides.grown).toEqual([door]); // at the map's edge, lighting the box it carries on from when pointed at
    expect(events).toContainEqual(expect.objectContaining({ type: 'insides', mapId, insides: expect.objectContaining({ grown: [door] }) })); // open pages hear of it
    expect(events).toContainEqual(expect.objectContaining({ type: 'answerUpdate', mapId, answer: expect.objectContaining({ id: offered.id }) }));
    expect((await api('POST', `/api/maps/${mapId}/answers/${offered.id}/offer`, { choice: 'map' })).status).toBe(404); // only once
  });

  it('still answers in words from the code when asked to, drawing nothing on this map', async () => {
    const before = (await api('GET', `/api/maps/${mapId}`)).body.map;
    await api('POST', `/api/maps/${mapId}/ask`, { question: 'and invoices?', selection: {} });
    const offered = (await waitFor(() => answers()[1])).answer;
    expect((await api('POST', `/api/maps/${mapId}/answers/${offered.id}/offer`, { choice: 'words' })).status).toBe(200);
    const words = (await waitFor(() => answers()[2])).answer;
    expect(words).toMatchObject({ question: 'and invoices?', source: 'code', concept: 'Nothing in this app sends invoices.', added: [], offer: null });
    expect(agent.calls.at(-1)!.schema).toBe(ANSWER_SCHEMA);
    expect(agent.calls.at(-1)!.prompt).toContain('different part of the app');

    const after = await api('GET', `/api/maps/${mapId}`);
    expect(after.body.map).toEqual(before);
    expect(after.body.answers.map((a: any) => a.offer?.status ?? null)).toEqual(['mapped', 'answered', null]);
  });

  it('lists every map made from this one at its edge, with the boxes each starts from', async () => {
    const next = (await api('POST', '/api/maps', { question: 'What does staff see when converting a patient?', parent: mapId })).body.id as string;
    await made(next);
    expect((await api('GET', `/api/maps/${next}`)).body.meta.parent).toEqual({ mapId, question: 'What happens when a patient converts?' });
    const insides = (await api('GET', `/api/maps/${mapId}`)).body.insides;
    expect(insides.grown).toEqual(expect.arrayContaining([
      { id: next, question: 'What does staff see when converting a patient?' }, // tied to no box
      expect.objectContaining({ title: 'Sending invoices', near: ['s4'] }), // and the one from the suggestion
    ]));
  });

  it("links a map the agent starts for a suggestion taken up in its chat, and no other map it starts", async () => {
    await api('POST', `/api/maps/${mapId}/ask`, { question: 'and invoices?', selection: {} });
    const offered = (await waitFor(() => answers()[3])).answer;
    const viaChat = server.startMap('  how do invoices get sent?'); // Codex asked the person in the chat, then called illuminate_map
    await made(viaChat);
    expect((await api('GET', `/api/maps/${viaChat}`)).body.meta.parent).toEqual({ mapId, question: 'What happens when a patient converts?', near: [{ id: 's4', name: expect.any(String) }], title: 'Sending invoices' });
    expect((await api('GET', `/api/maps/${mapId}`)).body.answers.find((a: any) => a.id === offered.id).offer).toMatchObject({ status: 'mapped', mapId: viaChat });

    const other = server.startMap('How do invoices get sent?'); // nothing waiting for it now
    await made(other);
    expect((await api('GET', `/api/maps/${other}`)).body.meta.parent ?? null).toBeNull();
  });
});
