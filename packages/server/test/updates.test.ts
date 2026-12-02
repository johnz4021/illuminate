// Saying when a newer illuminate is out: asked of npm at most once a day, said at most once a day, never in a checkout.
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { claudeCodeUpdateAdvice } from '../src/hosts/claude-code';
import { codexUpdateAdvice } from '../src/hosts/codex';
import { checkForUpdate, isNewer, newestFor, updateMessage } from '../src/updates';

const HOUR = 60 * 60 * 1000;
const dirs: string[] = [];
const cacheFile = () => {
  const d = mkdtempSync(join(tmpdir(), 'illuminate-update-'));
  dirs.push(d);
  return join(d, 'nested', 'update-check.json');
};
afterEach(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }); });

describe('update check', () => {
  it('compares versions as numbers', () => {
    expect(isNewer('0.10.0', '0.9.9')).toBe(true);
    expect(isNewer('1.0.0', '0.4.0')).toBe(true);
    expect(isNewer('0.4.0', '0.4.0')).toBe(false);
    expect(isNewer('0.3.9', '0.4.0')).toBe(false);
    expect(isNewer('0.5.0-beta.1', '0.4.0')).toBe(true);
  });

  it('says a newer version once, asks npm at most once a day, and says it again a day later', async () => {
    const file = cacheFile();
    let asked = 0;
    const latest = async () => { asked++; return { latest: '0.5.0' }; };
    const at = (now: number) => checkForUpdate({ current: '0.4.0', now, cacheFile: file, tags: latest, env: {} });
    expect(await at(0)).toEqual({ current: '0.4.0', latest: '0.5.0' });
    expect(await at(HOUR)).toBeNull(); // said already today
    expect(asked).toBe(1); // and npm wasn't asked again
    expect(await at(25 * HOUR)).toEqual({ current: '0.4.0', latest: '0.5.0' });
    expect(asked).toBe(2);
    expect(JSON.parse(readFileSync(file, 'utf8'))).toMatchObject({ tags: { latest: '0.5.0' }, toldVersion: '0.5.0' });
  });

  it('says a version that came out since, even on a day it already said one', async () => {
    const file = cacheFile();
    let version = '0.5.0';
    const at = (now: number) => checkForUpdate({ current: '0.4.0', now, cacheFile: file, tags: async () => ({ latest: version }), env: {} });
    expect(await at(0)).not.toBeNull();
    version = '0.6.0';
    expect(await at(2 * HOUR)).toBeNull(); // npm isn't asked again within the day
    expect(await at(25 * HOUR)).toEqual({ current: '0.4.0', latest: '0.6.0' });
  });

  it('stays quiet when up to date, offline, in a checkout, in CI, or when turned off', async () => {
    const latest = async () => ({ latest: '0.5.0' });
    expect(await checkForUpdate({ current: '0.5.0', cacheFile: cacheFile(), tags: latest, env: {} })).toBeNull();
    expect(await checkForUpdate({ current: '0.4.0', cacheFile: cacheFile(), tags: async () => { throw new Error('offline'); }, env: {} })).toBeNull();
    expect(await checkForUpdate({ current: undefined, cacheFile: cacheFile(), tags: latest, env: {} })).toBeNull();
    expect(await checkForUpdate({ current: '0.4.0', cacheFile: cacheFile(), tags: latest, env: { CI: 'true' } })).toBeNull();
    expect(await checkForUpdate({ current: '0.4.0', cacheFile: cacheFile(), tags: latest, env: { ILLUMINATE_NO_UPDATE_CHECK: '1' } })).toBeNull();
  });

  it('goes by the newer of latest and the plugin\'s own tag, and never by another plugin\'s', async () => {
    const tags = async () => ({ latest: '0.5.18', codex: '0.5.19', 'claude-code': '0.5.16' });
    const check = (current: string, tag?: string) => checkForUpdate({ current, tag, cacheFile: cacheFile(), tags, env: {} });
    // A release for Codex only: Codex is told, Claude Code and the CLI aren't.
    expect(await check('0.5.18', 'codex')).toEqual({ current: '0.5.18', latest: '0.5.19' });
    expect(await check('0.5.18', 'claude-code')).toBeNull();
    expect(await check('0.5.18')).toBeNull();
    // An old plugin tag is passed by latest.
    expect(await check('0.5.15', 'claude-code')).toEqual({ current: '0.5.15', latest: '0.5.18' });
    expect(newestFor({ latest: '0.5.18' }, 'codex')).toBe('0.5.18');
  });

  it('says how to update the way it was installed, and never to update without asking', () => {
    const n = { current: '0.4.0', latest: '0.5.0' };
    const plugin = updateMessage(n, 'plugin', claudeCodeUpdateAdvice('plugin'));
    expect(plugin).toContain('claude plugin marketplace update illuminate');
    expect(plugin).toContain('claude plugin update illuminate@illuminate');
    expect(plugin).toContain('only if they say yes');
    expect(plugin).toContain('"Plugin updated"');
    expect(updateMessage(n, 'mcp', claudeCodeUpdateAdvice('mcp'))).toContain('README');
    expect(updateMessage(n, 'cli')).toBe('A newer illuminate is out (0.5.0; this is 0.4.0). Update with: npm install -g @johnz4021/illuminate');
    // Codex: no Claude Code commands.
    const codex = updateMessage(n, 'plugin', codexUpdateAdvice());
    expect(codex).toContain('README\'s Codex section');
    expect(codex).not.toContain('claude plugin');
  });

  it('has each plugin run the version it says it is, and the published package no older than either', () => {
    const json = (p: string) => JSON.parse(readFileSync(new URL(`../../../${p}`, import.meta.url), 'utf8'));
    const claude = json('plugin/.claude-plugin/plugin.json');
    const codex = json('plugin/.codex-plugin/plugin.json');
    const codexMcp = json('plugin/.codex-mcp.json');
    const release = json('release/package.json');
    // The two plugins are released on their own (CLAUDE.md, Publishing), so each only has to agree with itself.
    const pinned = (args: string[]) => args.find((a) => a.startsWith('@johnz4021/illuminate@'))?.split('@').pop();
    expect(pinned(claude.mcpServers.illuminate.args)).toBe(claude.version);
    expect(pinned(codexMcp.mcpServers.illuminate.args)).toBe(codex.version);
    // The download-it-yourself command in the troubleshooting steps is Claude Code's.
    const text = (p: string) => readFileSync(new URL(`../../../${p}`, import.meta.url), 'utf8');
    for (const doc of ['INSTALL.md', 'plugin/skills/illuminate/SKILL.md']) {
      const pins = [...text(doc).matchAll(/@johnz4021\/illuminate@(\d[\w.-]*)/g)].map((m) => m[1]);
      expect(pins.length, doc).toBeGreaterThan(0);
      expect(new Set(pins), doc).toEqual(new Set([claude.version]));
    }
    expect(codex.name).toBe(claude.name);
    // Codex only takes a path here (an object inline makes the manifest invalid there).
    expect(codex.mcpServers).toBe('./.codex-mcp.json');
    // Apart from the version, both start the server the same way.
    const unpinned = (args: string[]) => args.map((a) => (a.startsWith('@johnz4021/illuminate@') ? '@johnz4021/illuminate' : a));
    expect(unpinned(codexMcp.mcpServers.illuminate.args)).toEqual(unpinned(claude.mcpServers.illuminate.args));
    expect(isNewer(claude.version, release.version)).toBe(false);
    expect(isNewer(codex.version, release.version)).toBe(false);
  });
});
