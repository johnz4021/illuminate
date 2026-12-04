// A way through drawn by an answer: new boxes carry their own `branch`, and boxes already on the map that the way
// passes through are named in `ways`. Those are kept on the answer (the page draws them while it's shown), never
// written into the map.
import { afterAll, describe, expect, it } from 'vitest';
import { parseMap } from '@illuminate/core';
import { answer } from '../src/explainer';
import { CARE_MAP, cleanup, copyCareApp, scriptedAgent } from './helpers';

afterAll(cleanup);

const careMap = (branchOn?: string) => {
  const raw = structuredClone(CARE_MAP);
  if (branchOn) raw.nodes = raw.nodes.map((n: any) => (n.id === branchOn ? { ...n, branch: 'Nightly' } : n));
  const r = parseMap(raw);
  if (!r.ok) throw new Error(r.problems.join('\n'));
  return r.map;
};
describe('ways through in an answer', () => {
  it('keeps the existing boxes and arrows a way passes through, and leaves the map as it was', async () => {
    const root = copyCareApp();
    const agent = scriptedAgent([() => ({
      concept: 'The nightly job reaches the same rules.',
      refs: ['j1', 'u1'],
      ways: [
        { id: 'j1', branch: 'Nightly' },
        { id: 'ej', branch: 'Nightly' },
        { id: 'j1', branch: 'Nightly' },
        { id: 'nope', branch: 'Nightly' },
      ],
    })]);
    const r = await answer({ root, map: careMap(), selection: {}, question: 'How is it different at night?', agent, session: null });
    expect(r.answer.ways).toEqual([{ id: 'j1', branch: 'Nightly' }, { id: 'ej', branch: 'Nightly' }]);
    expect(r.answer.problems).toEqual(['Not drawn on the way "Nightly": there is no box or arrow "nope"']);
    expect(r.map).toEqual(careMap());
    expect(agent.calls[0]!.prompt).toContain('go in `ways` as');
  });

  it("doesn't move a box from one way to another", async () => {
    const root = copyCareApp();
    const agent = scriptedAgent([() => ({ concept: 'x', refs: [], ways: [{ id: 'j1', branch: 'Daytime' }, { id: 'j1', branch: 'Nightly' }] })]);
    const r = await answer({ root, map: careMap('j1'), selection: {}, question: 'q', agent, session: null });
    expect(r.answer.ways).toBeUndefined();
    expect(r.answer.problems).toEqual(['Not drawn on the way "Daytime": "Nightly job · 2:00 am" is already on "Nightly"']);
  });

  it('answers, and offers to go inside a box that has enough inside it, drawing nothing until they do', async () => {
    const root = copyCareApp();
    const agent = scriptedAgent([() => ({ concept: 'It saves the patient and announces it.', refs: ['s3'], suggest: { question: 'What happens inside "Patient enrolled"?', box: 's3' } })]);
    const r = await answer({ root, map: careMap(), selection: {}, question: 'walk me through Patient enrolled', agent, session: null, openable: { min: 2, lines: 1 } });
    expect(r.answer).toMatchObject({ inside: 's3', concept: 'It saves the patient and announces it.', added: [], offer: null });
    expect(r.map).toEqual(careMap());
    expect(agent.calls).toHaveLength(1);
  });

  it('leaves the answer on its own when the box has too little inside it to be a map of its own', async () => {
    const root = copyCareApp();
    const agent = scriptedAgent([() => ({ concept: 'It reads the rules.', refs: ['u1'], suggest: { question: 'What happens inside "Check the rules"?', box: 'u1' } })]);
    const r = await answer({ root, map: careMap(), selection: {}, question: 'what does Check the rules do inside?', agent, session: null, openable: { min: 2, lines: 1 } });
    expect(r.answer).toMatchObject({ concept: 'It reads the rules.', offer: null });
    expect(r.answer.inside).toBeUndefined();
  });

  it('offers the inside of a whole area, with the kind of map Claude picks', async () => {
    const root = copyCareApp();
    const agent = scriptedAgent([() => ({ concept: 'Staff converts, the server enrols them.', suggest: { question: 'What happens in Patients?', area: 'patients', kind: 'flow' } })]);
    const r = await answer({ root, map: careMap(), selection: { areas: ['patients'] }, question: 'walk me through this area', agent, session: null, openable: { min: 2, lines: 1 } });
    expect(r.answer).toMatchObject({ insideArea: 'patients', kind: 'flow' });
    expect(r.answer.inside).toBeUndefined();
    expect(agent.calls[0]!.prompt).toContain('area "Patients" (all of its boxes: "Staff clicks Convert", "Server gets the request", "Patient enrolled")');
  });

  it('follows the kind of map their words name over Claude\'s, and always suggests a map of its own when they ask for one', async () => {
    const root = copyCareApp();
    let agent = scriptedAgent([() => ({ concept: 'It enrols them.', suggest: { question: 'What happens inside "Patient enrolled"?', box: 's3', kind: 'flow' } })]);
    let r = await answer({ root, map: careMap(), selection: {}, question: 'show Patient enrolled as a user journey', agent, session: null, openable: { min: 2, lines: 1 } });
    expect(r.answer).toMatchObject({ inside: 's3', kind: 'journey' });

    // Claude answered without suggesting one: asking for a new map still gets one, about what they asked.
    agent = scriptedAgent([() => ({ concept: 'They are read one by one.' })]);
    r = await answer({ root, map: careMap(), selection: { nodes: ['u1'] }, question: 'make a new map of how the rules get checked', agent, session: null, openable: { min: 2, lines: 1 } });
    expect(r.answer.offer).toMatchObject({ question: 'make a new map of how the rules get checked', status: 'pending', asked: true });
    expect(r.answer.concept).toBe('They are read one by one.');
    expect(agent.calls).toHaveLength(1);
    expect(r.map).toEqual(careMap());
  });

  it('asks for more detail on the map to be drawn on it, not on a new map', async () => {
    const root = copyCareApp();
    const agent = scriptedAgent([() => ({ concept: 'It checks the rules.' })]);
    await answer({ root, map: careMap(), selection: {}, question: 'q', agent, session: null });
    expect(agent.calls[0]!.prompt).toContain('More detail on something already on the map');
  });
});
