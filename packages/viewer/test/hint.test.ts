// First-time hints: which have been shown is kept in localStorage, and anything unreadable there counts as none.
import { describe, expect, it } from 'vitest';
import { seenHints } from '../src/hint';

describe('the hints already shown', () => {
  it('reads the stored list, keeping only hints that exist', () => {
    expect(seenHints(JSON.stringify(['versions', 'walkthrough', 'other', 3]))).toEqual(['versions', 'walkthrough']);
  });

  it('treats nothing stored, or something unreadable, as none shown', () => {
    expect(seenHints(null)).toEqual([]);
    expect(seenHints('not json')).toEqual([]);
    expect(seenHints('{"versions":true}')).toEqual([]);
  });
});
