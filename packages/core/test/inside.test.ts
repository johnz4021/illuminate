// Which boxes can open into a map of their inside: found from the code facts, the same every time, never by a model.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { parseMap, type CodeMap } from '../src/format';
import { openable, openableAreas } from '../src/inside';

const APP = fileURLToPath(new URL('./fixtures/care-app', import.meta.url));
const MAP_JSON = JSON.parse(readFileSync(fileURLToPath(new URL('./fixtures/care-app.map.json', import.meta.url)), 'utf8'));
const care = (raw: Record<string, unknown> = MAP_JSON): CodeMap => {
  const r = parseMap(raw);
  if (!r.ok) throw new Error(r.problems.join('\n'));
  return r.map;
};
// The fixture's functions are a few lines each; these options count every function, so the small app can be measured.
const ALL = { min: 1, lines: 1 };

describe('which boxes can open', () => {
  it("follows a box's function through what it calls, counting only what isn't on the map already", () => {
    const o = openable(care(), APP, ALL);
    // The rules call the email queue and the sender, but both are boxes of their own.
    expect(o.u1).toEqual({ reach: 1, functions: ['src/db.ts#db.where'], lines: 4 });
    expect(o.s3!.functions).toEqual(['src/db.ts#db.update', 'src/events/bus.ts#bus.emit']);

    const without = { ...MAP_JSON, nodes: MAP_JSON.nodes.filter((n: { id: string }) => n.id !== 'u2' && n.id !== 'u3'), edges: MAP_JSON.edges.filter((e: { from: string; to: string }) => !['u2', 'u3'].includes(e.from) && !['u2', 'u3'].includes(e.to)), tour: [] };
    expect(openable(care(without), APP, ALL).u1!.functions).toEqual(['src/db.ts#db.where', 'src/jobs/queue.ts#queueEmail', 'src/email/send.ts#sendEmail']);
  });

  it('opens only boxes that reach enough, or are long themselves', () => {
    expect(Object.keys(openable(care(), APP, { min: 2, lines: 1 })).sort()).toEqual(['s3', 's4']);
    expect(openable(care(), APP)).toEqual({}); // a small app: nothing worth a map of its own
    expect(Object.keys(openable(care(), APP, { min: 99, long: 5 }))).toEqual(['j1']);
  });

  it('never opens a journey, a map of a change, or a proposal', () => {
    expect(openable(care({ ...MAP_JSON, since: 'HEAD' }), APP, ALL)).toEqual({});
    const proposed = { ...MAP_JSON, nodes: MAP_JSON.nodes.map((n: { id: string }) => (n.id === 's3' ? { ...n, proposed: { kind: 'change' } } : n)) };
    expect(openable(care(proposed), APP, ALL).s3).toBeUndefined();
  });

  it('opens an area of two or more boxes on what they reach together', () => {
    // Patients: the save and the announcement are reached by its boxes together. Events has one box; Automations reaches one.
    expect(openableAreas(care(), APP, { min: 2, lines: 1 })).toEqual({ patients: { reach: 2, functions: ['src/db.ts#db.update', 'src/events/bus.ts#bus.emit'], lines: 12 } });
    expect(Object.keys(openableAreas(care(), APP, ALL)).sort()).toEqual(['automations', 'patients']);
    expect(openableAreas(care(), APP)).toEqual({});
    expect(openableAreas(care({ ...MAP_JSON, view: 'journey' }), APP, ALL)).toEqual({});
  });

  it('is the same every time', () => {
    expect(openable(care(), APP, ALL)).toEqual(openable(care(), APP, ALL));
  });
});
