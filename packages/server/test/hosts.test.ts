// Each agent's behaviour lives in its own file under src/hosts/, and nothing else asks which agent is connected: the
// channel asks its host adapter, and the page is told what it needs (`asks`, `sharesSelection`).
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const repo = fileURLToPath(new URL('../../../', import.meta.url));

function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    return statSync(p).isDirectory() ? sources(p) : /\.tsx?$/.test(name) ? [p] : [];
  });
}

/** Code that branches on which agent it is (comments aside). */
const ASKS_WHICH_AGENT = /\.id\s*===?\s*'(codex|claude-code)'|codex\(\)|name\s*===?\s*'(Codex|Claude)'/;
const code = (src: string) => src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');

describe('the agents stay apart', () => {
  it('only src/hosts/ and host.ts tell Claude Code and Codex apart', () => {
    const allowed = (p: string) => p.includes(`${join('server', 'src', 'hosts')}`) || p.endsWith(join('server', 'src', 'host.ts'));
    const files = [...sources(join(repo, 'packages/server/src')), ...sources(join(repo, 'packages/viewer/src'))].filter((p) => !allowed(p));
    const offenders = files.filter((p) => ASKS_WHICH_AGENT.test(code(readFileSync(p, 'utf8')))).map((p) => relative(repo, p));
    expect(offenders).toEqual([]);
  });
});
