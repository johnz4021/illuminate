// Go inside a box or an area, over HTTP: only one the code finds has enough inside it opens; its map is made once, with
// the question typed (or one written from the box) and the kind of map chosen, and linked back to what it's the inside of.
import { join } from 'node:path';
import WebSocket from 'ws';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startServer, type IlluminateServer, type ServerEvent } from '../src/server';
import { CARE_MAP, cleanup, copyCareApp, scriptedAgent, waitFor } from './helpers';

const agent = scriptedAgent([() => CARE_MAP, () => CARE_MAP, () => CARE_MAP]);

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
const made = (id: string) => waitFor(() => events.find((e) => e.type === 'job' && e.job === 'make' && e.mapId === id && e.status === 'done'));
const insides = (id: string) => events.filter((e): e is Extract<ServerEvent, { type: 'insides' }> => e.type === 'insides' && e.mapId === id);

beforeAll(async () => {
  const root = copyCareApp();
  // The care app's functions are a few lines each: count every one, and open boxes that reach two.
  server = await startServer({ root, port: 0, agent, viewerDir: join(root, 'no-viewer'), openable: { min: 2, lines: 1 } });
  ws = new WebSocket(`ws://127.0.0.1:${server.port}/ws?t=${server.token}`);
  ws.on('message', (d) => events.push(JSON.parse(String(d))));
  await new Promise((r) => ws.once('open', r));
});
afterAll(async () => {
  ws.close();
  await server.close();
  cleanup();
});

describe('going inside a box', () => {
  it('says which boxes open, makes the inside of one once, and links it back to its box', async () => {
    const outer = (await api('POST', '/api/maps', { question: 'What happens when a patient converts?' })).body.id as string;
    await made(outer);
    const first = await api('GET', `/api/maps/${outer}`);
    expect(Object.keys(first.body.insides.open).sort()).toEqual(['s3', 's4']);
    expect(first.body.insides.made).toEqual({});

    expect((await api('POST', `/api/maps/${outer}/inside`, { box: 'u1' })).body.error).toMatch(/isn't enough inside "Check the rules"/);
    expect((await api('POST', `/api/maps/${outer}/inside`, { box: 'nope' })).status).toBe(400);

    const asked = await api('POST', `/api/maps/${outer}/inside`, { box: 's3' });
    expect(asked.status).toBe(202);
    const inner = asked.body.id as string;
    // Asked again while it's being made: the same map, not a second one.
    expect((await api('POST', `/api/maps/${outer}/inside`, { box: 's3' })).body.id).toBe(inner);
    await made(inner);

    const prompt = agent.calls[1]!.prompt;
    expect(prompt).toContain('## The question\n"What happens inside "Patient enrolled"?"');
    expect(prompt).toContain('## This map is the inside of one box on another map');
    expect(prompt).toContain('src/patients/service.ts#markConverted');

    expect((await api('GET', `/api/maps/${inner}`)).body.meta.parent).toEqual({ mapId: outer, question: 'What happens when a patient converts?', box: { id: 's3', name: 'Patient enrolled' } });
    expect((await api('GET', `/api/maps/${outer}`)).body.insides).toMatchObject({ made: { s3: inner }, making: {} });
    // The outer map's page heard it start and finish.
    await waitFor(() => insides(outer).find((e) => e.insides.made.s3 === inner));
    expect(insides(outer)[0]!.insides.making).toEqual({ s3: inner });
    // Once drawn, going inside again opens it, whatever is asked.
    expect(await api('POST', `/api/maps/${outer}/inside`, { box: 's3', question: 'something else', kind: 'journey' })).toEqual({ status: 200, body: { id: inner } });
  });

  it('opens a whole area too, with the question they typed and the kind of map they chose', async () => {
    const outer = (await api('GET', '/api/maps')).body.maps.find((m: { question: string }) => m.question === 'What happens when a patient converts?').id as string;
    const before = await api('GET', `/api/maps/${outer}`);
    expect(Object.keys(before.body.insides.areas.open)).toEqual(['patients']);
    expect((await api('POST', `/api/maps/${outer}/inside`, { area: 'automations' })).body.error).toMatch(/isn't enough in "Automations"/);

    const asked = await api('POST', `/api/maps/${outer}/inside`, { area: 'patients', question: 'What does staff go through when converting a patient?', kind: 'journey' });
    expect(asked.status).toBe(202);
    const inner = asked.body.id as string;
    await made(inner);
    const prompt = agent.calls[2]!.prompt;
    expect(prompt).toContain('## The question\n"What does staff go through when converting a patient?"');
    expect(prompt).toContain('## This map is the inside of one area on another map');
    expect(prompt).toContain('- "Server gets the request" (src/server/routes.ts#convertPatient)');
    expect(prompt).toContain('## The kind of map\nDraw this as a journey');
    expect((await api('GET', `/api/maps/${inner}`)).body.meta.parent).toMatchObject({ mapId: outer, area: { id: 'patients', name: 'Patients' } });
    expect((await api('GET', `/api/maps/${outer}`)).body.insides.areas).toMatchObject({ made: { patients: inner }, making: {} });
    // A box's inside and an area's are kept apart.
    expect((await api('GET', `/api/maps/${outer}`)).body.insides.made).toEqual({ s3: expect.any(String) });
  });
});
