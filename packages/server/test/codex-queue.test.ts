// Which Codex can be sent questions from the map: a chat's own Codex has to be new enough to run a queued turn.
import { describe, expect, it } from 'vitest';
import { QUEUE_SINCE, takesQueuedTurns } from '../src/hosts/codex-queue';

describe('which Codex takes queued turns', () => {
  it('is 0.149.0 or later, from the version Codex gives when it connects', () => {
    expect(QUEUE_SINCE).toBe('0.149.0');
    expect(takesQueuedTurns('0.139.0')).toBe(false);
    expect(takesQueuedTurns('0.148.0')).toBe(false);
    expect(takesQueuedTurns('0.149.0')).toBe(true);
    expect(takesQueuedTurns('0.173.0')).toBe(true);
    expect(takesQueuedTurns('0.171.0-alpha.13.2')).toBe(true);
    expect(takesQueuedTurns('1.0.0')).toBe(true);
  });

  it('leaves a version it can\'t read to the search for a CLI', () => {
    expect(takesQueuedTurns('0')).toBeNull();
    expect(takesQueuedTurns(undefined)).toBeNull();
  });
});
