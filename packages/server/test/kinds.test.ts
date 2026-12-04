// What a person's own words say about the map they want: read by code, so it wins over Claude's guess.
import { describe, expect, it } from 'vitest';
import { asksForNewMap, kindOf, namedKind } from '../src/kinds';

describe('kinds of map in their words', () => {
  it('reads the kind of map a question names', () => {
    expect(namedKind('show this as a user journey')).toBe('journey');
    expect(namedKind('what does the person go through, screen by screen?')).toBe('journey');
    expect(namedKind('a UX diagram of sign-up')).toBe('journey');
    expect(namedKind('draw a timeline of the payment and its webhook')).toBe('timeline');
    expect(namedKind('a flowchart of the backend')).toBe('flow');
    expect(namedKind('what happens inside Check the rules?')).toBeNull();
    // "flow" alone is too common a word to be a request ("how does the money flow").
    expect(namedKind('how does the money flow to the seller?')).toBeNull();
  });

  it('reads whether they ask for a map of its own', () => {
    expect(asksForNewMap('make a new map of the login')).toBe(true);
    expect(asksForNewMap('can I get a separate graph for this?')).toBe(true);
    expect(asksForNewMap('give this a map of its own')).toBe(true);
    expect(asksForNewMap('what happens next on this map?')).toBe(false);
    expect(asksForNewMap('is this new?')).toBe(false);
  });

  it('says what kind a map is drawn as', () => {
    expect(kindOf({ view: 'journey' })).toBe('journey');
    expect(kindOf({ view: 'timeline' })).toBe('timeline');
    expect(kindOf({})).toBe('flow');
  });
});
