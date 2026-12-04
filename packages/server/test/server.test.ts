// The local server end to end over HTTP and WebSocket, with a scripted Claude: make a map, ask, approve a fix, undo.
import * as http from 'node:http';
import { existsSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import WebSocket from 'ws';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startServer, type IlluminateServer, type ServerEvent } from '../src/server';
import { CARE_MAP, LISTENER_FIX, cleanup, copyCareApp, scriptedAgent, waitFor } from './helpers';

let server: IlluminateServer;
let root: string;
const events: ServerEvent[] = [];
let ws: WebSocket;

const agent = scriptedAgent([
  () => CARE_MAP,
  // First question: one request, answered with the code.
  () => ({
    concept: 'Nothing listens for the announcement, so the rules never run from here.',
    refs: ['miss'],
    moves: { focus: 's4', highlight: ['s4', 'miss'] },
    notes: [
      { file: 'src/patients/service.ts', line: 6, text: "bus.emit('patient.converted'", note: 'The announcement goes out here, with the patient id.' },
      { file: 'src/patients/service.ts', line: 2, text: 'bus.on(', note: 'Made up: no line says this.' },
    ],
  }),
  // Second: a change request.
  () => ({ concept: 'Add a listener.', refs: ['miss'], fix: LISTENER_FIX }),
]);

const api = async (method: string, path: string, body?: unknown, headers: Record<string, string> = {}) => {
  const res = await fetch(`${server.url}${path}`, {
    method,
    headers: { 'x-illuminate-token': server.token, 'content-type': 'application/json', ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: res.status, body: (await res.json()) as any };
};

beforeAll(async () => {
  root = copyCareApp();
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

describe('the illuminate server', () => {
  let mapId = '';

  it('makes a map from a question and streams progress', async () => {
    const r = await api('POST', '/api/maps', { question: 'What happens when a patient converts?' });
    expect(r).toEqual({ status: 202, body: { id: 'patient-converts' } });
    mapId = r.body.id;
    await waitFor(() => events.find((e) => e.type === 'job' && e.job === 'make' && e.status === 'done'));
    expect(events.filter((e) => e.type === 'progress').map((e) => (e as { text: string }).text)).toEqual(
      expect.arrayContaining(['Scanning the code for ways in, routes and tables', 'Reading src/patients/service.ts', '15 of 15 claims confirmed']),
    );
    const got = await api('GET', `/api/maps/${mapId}`);
    expect(got.body.report.summary).toEqual({ claims: 15, confirmed: 15, unconfirmed: 0, proposals: { pending: 0, done: 0 } });
    expect(existsSync(join(root, '.illuminate/maps/patient-converts.json'))).toBe(true);
    expect((await api('GET', '/api/maps')).body.maps.map((m: any) => m.id)).toEqual(['patient-converts']);
  });

  it('refuses a question longer than a map can hold, before starting', async () => {
    const r = await api('POST', '/api/maps', { question: `Why ${'really '.repeat(60)}?` });
    expect(r.status).toBe(400);
    expect(r.body.error).toContain('300 or fewer');
    expect((await api('GET', '/api/maps')).body.making).toEqual([]);
  });

  it('answers a question about a selection', async () => {
    expect((await api('POST', `/api/maps/${mapId}/ask`, { question: 'What does this do?', selection: { nodes: ['s4'] } })).status).toBe(202);
    const a = await waitFor(() => events.find((e) => e.type === 'answer'));
    expect(a).toMatchObject({ mapId, answer: { refs: [{ id: 'miss', status: 'confirmed' }], moves: { focus: 's4' } } });
    expect((a as Extract<ServerEvent, { type: 'answer' }>).answer.ms).toEqual(expect.any(Number)); // the page says how long it took
    const started = events.find((e) => e.type === 'job' && e.job === 'ask' && e.status === 'started');
    expect(started).toMatchObject({ at: expect.any(Number) }); // the page's timer counts from here
    expect(agent.calls).toHaveLength(2); // one request for the question
    expect(agent.calls[1]!.resume).toBeNull(); // each question starts fresh: the request carries the conversation
  });

  it('shows the code behind a box, and behind the notes on an answer, checked as it is served', async () => {
    const box = await api('GET', `/api/maps/${mapId}/code?item=s3`);
    expect(box.status).toBe(200);
    expect(box.body).toMatchObject({ when: 'now', missing: 0, root: realpathSync(root) });
    expect(box.body.blocks[0]).toMatchObject({ file: 'src/patients/service.ts', name: 'markConverted', whole: true, cited: [5] });
    expect((await api('GET', `/api/maps/${mapId}/code?item=nope`)).status).toBe(404);
    expect((await api('GET', `/api/maps/${mapId}/code?item=s3&when=before`)).status).toBe(404); // not a map of a change

    const got = await api('GET', `/api/maps/${mapId}`);
    const a = got.body.answers[0];
    // The note whose line isn't in the code was dropped when the answer came in, and the answer says so.
    expect(a.notes).toEqual([{ file: 'src/patients/service.ts', line: 6, text: "bus.emit('patient.converted'", note: 'The announcement goes out here, with the patient id.' }]);
    expect(a.problems).toEqual([expect.stringContaining("A note on the code wasn't shown")]);
    const code = await api('GET', `/api/maps/${mapId}/answers/${a.id}/code`);
    expect(code.body.blocks[0]).toMatchObject({ name: 'markConverted', cited: [6], notes: [{ line: 6, note: 'The announcement goes out here, with the patient id.' }] });
    expect((await api('GET', `/api/maps/${mapId}/answers/ans-none/code`)).status).toBe(404);
  });

  it('proposes a fix, applies it only on approval, re-checks the map, and undoes it', async () => {
    await api('POST', `/api/maps/${mapId}/ask`, { question: 'Make the email go out right away', selection: { absences: ['miss'] } });
    const a = await waitFor(() => events.filter((e) => e.type === 'answer')[1] as Extract<ServerEvent, { type: 'answer' }> | undefined);
    expect(agent.calls[2]!.resume).toBeNull();
    const fixId = a.answer.fix!.id;
    expect(existsSync(join(root, 'src/automations/listeners.ts'))).toBe(false);

    const ok = await api('POST', `/api/maps/${mapId}/fixes/${fixId}/approve`);
    expect(ok.body).toMatchObject({ edgeId: 'fx1', closed: ['miss'], files: ['src/automations/listeners.ts'], summary: { unconfirmed: 0 } });
    expect(existsSync(join(root, 'src/automations/listeners.ts'))).toBe(true);
    const after = await api('GET', `/api/maps/${mapId}`);
    expect(after.body.map.edges.map((e: any) => e.id)).toContain('fx1');
    expect(after.body.map.absences).toEqual([]);
    expect(after.body.fixes).toEqual({ [fixId]: { status: 'applied', edgeId: 'fx1', closed: ['miss'], undoable: true } }); // a reload can still offer Undo

    expect((await api('POST', `/api/maps/${mapId}/fixes/${fixId}/undo`)).status).toBe(200);
    expect(existsSync(join(root, 'src/automations/listeners.ts'))).toBe(false);
    const undone = await api('GET', `/api/maps/${mapId}`);
    expect(undone.body.map.absences.map((x: any) => x.id)).toEqual(['miss']);
    expect(undone.body.report.absences.miss.status).toBe('confirmed');
    expect(undone.body.fixes).toEqual({ [fixId]: { status: 'proposed' } }); // undone fixes can be approved again
  });

  it('keeps the questions, answers and fixes across a restart; Undo only lasts while the server runs', async () => {
    const again = await startServer({ root, port: 0, agent, viewerDir: join(root, 'no-viewer') });
    try {
      const get = async (s: IlluminateServer) => (await fetch(`${s.url}/api/maps/${mapId}`, { headers: { 'x-illuminate-token': s.token } })).json() as Promise<any>;
      const before = await get(again);
      expect(before.answers.map((a: any) => [a.question, a.source])).toEqual([['What does this do?', 'code'], ['Make the email go out right away', 'code']]);
      const fixId = before.answers[1].fix.id;
      expect(before.fixes).toEqual({ [fixId]: { status: 'proposed' } }); // it was undone before the restart, so it can be approved again
      const ok = await fetch(`${again.url}/api/maps/${mapId}/fixes/${fixId}/approve`, { method: 'POST', headers: { 'x-illuminate-token': again.token } });
      expect(ok.status).toBe(200);
      expect((await get(again)).fixes[fixId]).toMatchObject({ status: 'applied', undoable: true });
      await again.close();

      const third = await startServer({ root, port: 0, agent, viewerDir: join(root, 'no-viewer') });
      expect((await get(third)).fixes[fixId]).toMatchObject({ status: 'applied', undoable: false });
      await third.close();
    } finally {
      await again.close();
    }
  });

  it('refuses requests without the token, from other hosts or origins, and sockets without the token', async () => {
    expect((await fetch(`${server.url}/api/maps`)).status).toBe(401);
    expect((await api('POST', '/api/maps', { question: 'x' }, { origin: 'https://evil.example' })).status).toBe(403);
    const wrongHost = await new Promise<number>((resolve) => {
      http.get({ host: '127.0.0.1', port: server.port, path: '/api/maps', headers: { host: 'evil.example', 'x-illuminate-token': server.token } }, (res) => resolve(res.statusCode ?? 0));
    });
    expect(wrongHost).toBe(403);
    const refused = await new Promise<boolean>((resolve) => {
      const bad = new WebSocket(`ws://127.0.0.1:${server.port}/ws?t=wrong`);
      bad.on('open', () => resolve(false));
      bad.on('error', () => resolve(true));
    });
    expect(refused).toBe(true);
  });

  it('explains how to build the viewer when it is missing', async () => {
    const res = await fetch(`${server.url}/m/${mapId}?t=${server.token}`);
    expect(await res.text()).toContain('npm run build');
  });
});
