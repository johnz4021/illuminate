// Going inside a box and back: a map works out how it was arrived at, so it can finish the movement (zooming in from the
// box, or back out into it), whether by the page's own buttons or the browser's back and forward.
import { describe, expect, it, vi } from 'vitest';

// The module links to pages through the API client, which reads the page's address when it loads.
vi.stubGlobal('location', { search: '', pathname: '/' });
vi.stubGlobal('sessionStorage', { getItem: () => null, setItem: () => undefined });
const { arrivalAt, crossing, leftMap } = await import('../src/submap');

const link = { parent: 'outer', box: 'maker', child: 'inner' };

describe('arriving at a map', () => {
  it('zooms in when it is the inside of the map just left, and out when that map was the inside of one of its boxes', () => {
    leftMap('outer');
    expect(arrivalAt('inner', link, [])).toEqual({ kind: 'in', link });
    leftMap('inner');
    expect(arrivalAt('outer', null, [link])).toEqual({ kind: 'out', link });
  });

  it('just appears when it came from anywhere else', () => {
    leftMap('somewhere-else');
    expect(arrivalAt('inner', link, [])).toBeNull();
    expect(arrivalAt('outer', null, [link])).toBeNull();
  });
});

describe("the outer map's arrows at an inside map's edges", () => {
  const outer = {
    nodes: [{ id: 'a', area: 'x' }, { id: 'b', area: 'y' }, { id: 'c', area: 'y' }, { id: 'd', area: 'z' }],
    edges: [{ id: 'ab', from: 'a', to: 'b' }, { id: 'bc', from: 'b', to: 'c' }, { id: 'cd', from: 'c', to: 'd' }],
  } as never;
  it('takes the arrows into and out of a box, or across the border of an area', () => {
    const ids = (c: { into: { id: string }[]; out: { id: string }[] }) => ({ into: c.into.map((e) => e.id), out: c.out.map((e) => e.id) });
    expect(ids(crossing(outer, { box: 'b' }))).toEqual({ into: ['ab'], out: ['bc'] });
    expect(ids(crossing(outer, { box: 'y', area: true }))).toEqual({ into: ['ab'], out: ['cd'] });
  });
});
