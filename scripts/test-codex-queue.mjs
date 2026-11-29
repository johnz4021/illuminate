// Live queue integration test. Starts an isolated Codex app-server with a local
// Responses fixture. No account, API key or existing chat is used.
import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import { once } from 'node:events';
import { cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { setTimeout as delay } from 'node:timers/promises';
import { createInterface } from 'node:readline';

const root = fileURLToPath(new URL('../', import.meta.url));
const cli = process.argv[2] || 'codex';
await promisify(execFile)(cli, ['help', 'queue']);
const home = await mkdtemp(path.join(os.tmpdir(), 'illuminate-queue-'));
const fixtures = path.join(root, 'packages/core/test/fixtures');
const repo = path.join(home, 'care-app');
let ticket;
let completed = 0;
const model = http.createServer(async (req, res) => {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  ticket = Buffer.concat(chunks).toString().match(/ticket \\"([\da-f-]{36}\/r\d+)\\"/)?.[1];
  res.writeHead(200, { 'content-type': 'text/event-stream' });
  const events = [
    { type: 'response.created', response: { id: 'resp_1' } },
    { type: 'response.output_item.done', item: { type: 'message', id: 'msg_1', role: 'assistant', content: [{ type: 'output_text', text: 'Ready' }] } },
    { type: 'response.completed', response: { id: 'resp_1', status: 'completed', usage: { input_tokens: 1, output_tokens: 1, total_tokens: 2 } } },
  ];
  for (const event of events) res.write('event: ' + event.type + '\ndata: ' + JSON.stringify(event) + '\n\n');
  res.end();
});

async function until(read, label) {
  const end = Date.now() + 30000;
  do {
    const result = await read();
    if (result) return result;
    await delay(100);
  } while (Date.now() < end);
  throw Error('Timed out waiting for ' + label);
}

let server;
let lines;
try {
  await cp(path.join(fixtures, 'care-app'), repo, { recursive: true });
  model.listen(0, '127.0.0.1');
  await once(model, 'listening');
  await writeFile(path.join(home, 'config.toml'), [
    'model="gpt-5.4"', 'model_provider="fixture"', '[model_providers.fixture]',
    'name="fixture"', 'wire_api="responses"', 'base_url="http://127.0.0.1:' + model.address().port + '/v1"',
    '[mcp_servers.illuminate]', 'command=' + JSON.stringify(process.execPath),
    'args=' + JSON.stringify([path.join(root, 'packages/server/bin/illuminate.mjs'), 'channel']),
    'env={ CODEX_HOME=' + JSON.stringify(home) + ', PATH=' + JSON.stringify(path.isAbsolute(cli) ? path.dirname(cli) + path.delimiter + process.env.PATH : process.env.PATH) + ' }',
  ].join('\n'));
  server = spawn(cli, ['app-server', '--listen', 'stdio://'], {
    env: { ...process.env, CODEX_HOME: home }, stdio: ['pipe', 'pipe', 'ignore'],
  });
  lines = createInterface({ input: server.stdout });
  function send(message) {
    server.stdin.write(JSON.stringify(message) + '\n');
  }
  let seq = 0;
  const pending = new Map();
  lines.on('line', line => {
    const msg = JSON.parse(line);
    if (msg.method === 'turn/completed' && msg.params.turn.status === 'completed') completed++;
    const request = pending.get(msg.id);
    if (request) {
      pending.delete(msg.id);
      if (msg.error) request.reject(Error(JSON.stringify(msg.error)));
      else request.resolve(msg.result);
    }
  });
  function rpc(method, params) {
    const id = ++seq;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(Error('Timed out calling ' + method)), 30000);
      pending.set(id, { resolve: value => { clearTimeout(timer); resolve(value); }, reject: err => { clearTimeout(timer); reject(err); } });
      send({ id, method, params });
    });
  }
  await rpc('initialize', { clientInfo: { name: 'illuminate_test', version: '1' }, capabilities: { experimentalApi: true } });
  send({ method: 'initialized' });
  const { thread } = await rpc('thread/start', { cwd: repo });
  await rpc('turn/start', { threadId: thread.id, input: [{ type: 'text', text: 'Initialize this map session.' }] });
  await until(() => completed === 1, 'initial turn');
  async function tool(name, args) {
    const result = await rpc('mcpServer/tool/call', { threadId: thread.id, server: 'illuminate', tool: name, arguments: args });
    const text = result.content.map(item => item.text).join('\n');
    assert.ok(!result.isError, text);
    return text;
  }
  const submit = (work, output) => tool('illuminate_submit', { request_id: work.match(/illuminate request (r\d+)/)[1], output });
  const first = await tool('illuminate_map', { repo, thread_id: thread.id, question: 'What happens when a patient converts?' });
  const page = new URL(first.match(/http:\/\/127[^\s]+/)[0]);
  const api = new URL('/api/maps/' + page.pathname.split('/').pop(), page);
  const headers = { 'x-illuminate-token': page.searchParams.get('t'), 'content-type': 'application/json' };
  const readMap = async () => (await fetch(api, { headers })).json();
  await submit(first, JSON.parse(await readFile(path.join(fixtures, 'care-app.map.json'), 'utf8')));
  assert.equal((await readMap()).agent.asks, 'page');
  const question = 'Why is this step here?';
  assert.equal((await fetch(api + '/ask', {
    method: 'POST', headers, body: JSON.stringify({ question, selection: { nodes: ['s4'] } }),
  })).status, 202);
  await until(() => completed === 2 && ticket, 'queued map turn');
  const work = await tool('illuminate_next', { ticket });
  assert.ok(work.includes(question));
  await submit(work, { route: 'answer', concept: 'A conversion event is emitted.', refs: ['s4'] });
  assert.deepEqual((await readMap()).answers.at(-1).selection.nodes, ['s4']);
  assert.match(await tool('illuminate_next', { ticket }), /already been handled/);
  console.log('Passed: queued page question reached its Codex thread and Illuminate saved the checked answer.');
} finally {
  lines?.close();
  if (server && server.exitCode === null && server.signalCode === null) {
    const exited = once(server, 'exit');
    server.kill();
    await exited;
  }
  model.closeAllConnections();
  model.close();
  await rm(home, { recursive: true, force: true });
}
