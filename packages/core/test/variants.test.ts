// A box can stand for several like things (agents, kinds of message, plans). Code suggests which boxes do and what the
// things are called; Claude decides how to draw them, and the checker confirms whatever it draws.
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { parseMap, type CodeMap } from '../src/format';
import { variantsOf } from '../src/inside';

const root = mkdtempSync(join(tmpdir(), 'illuminate-variants-'));
afterAll(() => rmSync(root, { recursive: true, force: true }));
const put = (file: string, text: string) => {
  mkdirSync(dirname(join(root, file)), { recursive: true });
  writeFileSync(join(root, file), text);
};

put('src/agents.ts', `export function agentDefs() {
  return [
    { id: 'growth', prompt: 'Find new people to talk to' },
    { id: 'support', prompt: 'Answer what people ask' },
    { id: 'ops', prompt: 'Keep the lights on' },
  ];
}
`);
put('src/tools.ts', `export function runTool(name: string) {
  switch (name) {
    case 'search':
      return 1;
    case 'post':
      return 2;
    case 'reply':
      return 3;
  }
  return 0;
}
`);
put('src/checks.ts', `export function checkAll(x: number) {
  checkName(x);
  checkSize(x);
  checkColour(x);
}
function checkName(x: number) {
  const a = x + 1;
  const b = a + 1;
  const c = b + 1;
  return c;
}
function checkSize(x: number) {
  const a = x + 2;
  const b = a + 2;
  const c = b + 2;
  return c;
}
function checkColour(x: number) {
  const a = x + 3;
  const b = a + 3;
  const c = b + 3;
  return c;
}
`);
put('src/page.ts', `export function render(p: { status: string }) {
  if (p.status === 'loading') return 'wait';
  if (p.status === 'ready') return 'go';
  if (p.status === 'error') return 'oops';
  return '';
}
`);

const box = (id: string, file: string, symbol: string, line: number, text: string, extra: Record<string, unknown> = {}) => ({
  id, area: 'a', name: id, symbol: `${file}#${symbol}`, evidence: [{ file, line, text }], ...extra,
});
const mapOf = (nodes: unknown[], extra: Record<string, unknown> = {}): CodeMap => {
  const r = parseMap({ version: 1, question: 'q', areas: [{ id: 'a', label: 'App' }], nodes, edges: [], absences: [], tour: [], ...extra });
  if (!r.ok) throw new Error(r.problems.join('\n'));
  return r.map;
};
const BOXES = [
  box('agents', 'src/agents.ts', 'agentDefs', 1, 'export function agentDefs()'),
  box('tools', 'src/tools.ts', 'runTool', 1, 'export function runTool('),
  box('checks', 'src/checks.ts', 'checkAll', 1, 'export function checkAll('),
  box('page', 'src/page.ts', 'render', 1, 'export function render('),
];

describe('which boxes stand for several kinds', () => {
  it('finds a list of named entries, a switch on names, and sibling functions, with their names', () => {
    expect(variantsOf(mapOf(BOXES), root)).toEqual({
      agents: { names: ['growth', 'support', 'ops'], how: 'list' },
      tools: { names: ['search', 'post', 'reply'], how: 'cases' },
      checks: { names: ['checkName', 'checkSize', 'checkColour'], how: 'functions' },
    });
  });

  it('leaves out states a thing goes through, journeys and proposals', () => {
    expect(variantsOf(mapOf(BOXES), root).page).toBeUndefined(); // status: loading, ready, error are states, not kinds
    expect(variantsOf(mapOf(BOXES, { view: 'journey' }), root)).toEqual({});
    const proposed = { ...BOXES[1]!, proposed: { kind: 'change' } };
    expect(Object.keys(variantsOf(mapOf([BOXES[0], proposed, BOXES[2]]), root))).toEqual(['agents', 'checks']);
  });

  it('is the same every time', () => {
    expect(variantsOf(mapOf(BOXES), root)).toEqual(variantsOf(mapOf(BOXES), root));
  });
});
