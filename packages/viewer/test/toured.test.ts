import { describe, expect, it } from 'vitest';
import { parseToured, startsTour, withToured } from '../src/toured';

describe('the maps whose walkthrough was taken', () => {
  it('reads nothing from a missing or broken value', () => {
    expect(parseToured(null)).toEqual([]);
    expect(parseToured('not json')).toEqual([]);
    expect(parseToured('{"a":1}')).toEqual([]);
    expect(parseToured('["a", 2, "b"]')).toEqual(['a', 'b']);
  });

  it('adds a map once, as the newest', () => {
    expect(withToured(['a', 'b'], 'c')).toEqual(['a', 'b', 'c']);
    expect(withToured(['a', 'b', 'c'], 'a')).toEqual(['b', 'c', 'a']);
  });

  it('drops the oldest past the cap', () => {
    expect(withToured(['a', 'b', 'c'], 'd', 3)).toEqual(['b', 'c', 'd']);
  });

  it('starts the walkthrough by itself only on a map whose walkthrough was never taken here', () => {
    expect(startsTour([], 'm1', 4, false)).toBe(true);
    expect(startsTour(['m0'], 'm1', 4, false)).toBe(true);
    expect(startsTour(['m1'], 'm1', 4, false)).toBe(false); // reopened
    expect(startsTour([], 'm1', 0, false)).toBe(false); // no walkthrough
    expect(startsTour([], 'm1', 4, true)).toBe(false); // arriving through a box's inside
  });
});
