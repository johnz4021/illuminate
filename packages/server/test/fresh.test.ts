// A saved map is offered as the one that covers a question only while it is still current: everything on it checks
// out, and none of the files it cites changed since the commit it was made at. Decided by code, never by Claude.
import { execFileSync } from 'node:child_process';
import { appendFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import WebSocket from 'ws';
import { afterAll, describe, expect, it } from 'vitest';
import { parseMap } from '@illuminate/core';
import { stillCurrent } from '../src/fresh';
import { startServer, type ServerEvent } from '../src/server';
import type { StoredMap } from '../src/store';
import { CARE_MAP, cleanup, copyCareApp, scriptedAgent, waitFor } from './helpers';

afterAll(cleanup);

const git = (dir: string, ...args: string[]) =>
  execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', ...args], { cwd: dir, stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim();

/** The care app committed, with its map saved at that commit. */
function saved(): { root: string; stored: StoredMap } {
  const root = copyCareApp();
  git(root, 'init', '-q');
  git(root, 'add', '-A');
  git(root, 'commit', '-q', '-m', 'the care app');
  const r = parseMap(CARE_MAP);
  if (!r.ok) throw new Error(r.problems.join('\n'));
  const now = new Date().toISOString();
  const stored: StoredMap = { meta: { id: 'care', question: r.map.question, createdAt: now, updatedAt: now, commit: git(root, 'rev-parse', 'HEAD'), makerSession: null, explainerSession: null, cost: 0 }, map: r.map };
  return { root, stored };
}

describe('stillCurrent', () => {
  it('is current when nothing it cites changed, even if other files did', () => {
    const { root, stored } = saved();
    expect(stillCurrent(root, stored)).toBe(true);
    writeFileSync(join(root, 'NOTES.md'), 'unrelated\n'); // untracked, not cited
    appendFileSync(join(root, 'src/db.ts'), '\n// unrelated\n'); // changed, not cited
    expect(stillCurrent(root, stored)).toBe(true);
  });

  it("isn't once a file it cites changed, committed or not, though every claim still checks out", () => {
    const { root, stored } = saved();
    appendFileSync(join(root, 'src/email/send.ts'), '\n// a new step could be here\n');
    expect(stillCurrent(root, stored)).toBe(false); // uncommitted
    git(root, 'commit', '-qam', 'edit');
    expect(stillCurrent(root, stored)).toBe(false); // committed since
  });

  it("isn't when a claim no longer checks out, or when it has no commit to compare with", () => {
    const { root, stored } = saved();
    const broken = { ...stored, map: { ...stored.map, nodes: stored.map.nodes.map((n, i) => (i === 0 ? { ...n, symbol: 'src/ui/PatientHeader.tsx#Nope' } : n)) } };
    expect(stillCurrent(root, broken)).toBe(false);
    expect(stillCurrent(root, { ...stored, meta: { ...stored.meta, commit: null } })).toBe(false);
    expect(stillCurrent(root, { ...stored, meta: { ...stored.meta, commit: 'f'.repeat(40) } })).toBe(false); // a commit git doesn't have
  });
});

describe('a suggestion that names a saved map', () => {
  it('offers the saved map while it is current, and a new map (the same suggestion) once its code changed', async () => {
    const { root } = saved();
    const covers = () => ({ concept: 'Emails go out from the queue.', suggest: { question: 'How does the welcome email get sent?', title: 'Sending the email', existingMap: first } });
    let first = '';
    const agent = scriptedAgent([() => CARE_MAP, () => CARE_MAP, covers, covers]);
    const server = await startServer({ root, port: 0, agent, viewerDir: join(root, 'no-viewer') });
    const events: ServerEvent[] = [];
    const ws = new WebSocket(`ws://127.0.0.1:${server.port}/ws?t=${server.token}`);
    ws.on('message', (d) => events.push(JSON.parse(String(d))));
    await new Promise((r) => ws.once('open', r));
    const api = async (path: string, body: unknown) => (await fetch(`${server.url}${path}`, { method: 'POST', headers: { 'x-illuminate-token': server.token, 'content-type': 'application/json' }, body: JSON.stringify(body) })).json() as Promise<any>;
    const made = (id: string) => waitFor(() => events.find((e) => e.type === 'job' && e.job === 'make' && e.mapId === id && e.status === 'done'));
    const answers = () => events.filter((e): e is Extract<ServerEvent, { type: 'answer' }> => e.type === 'answer');
    try {
      first = (await api('/api/maps', { question: 'What happens when a patient converts?' })).id;
      await made(first);
      const second = (await api('/api/maps', { question: 'Where does the welcome email come from?' })).id;
      await made(second);

      await api(`/api/maps/${second}/ask`, { question: 'and how is it sent?', selection: {} });
      expect((await waitFor(() => answers()[0])).answer.offer).toMatchObject({ title: 'Sending the email', existing: { id: first } });

      appendFileSync(join(root, 'src/email/send.ts'), '\n// changed since the map was drawn\n');
      await api(`/api/maps/${second}/ask`, { question: 'and how is it sent?', selection: {} });
      expect((await waitFor(() => answers()[1])).answer.offer).toMatchObject({ question: 'How does the welcome email get sent?', title: 'Sending the email', existing: null });
    } finally {
      ws.close();
      await server.close();
    }
  });
});
