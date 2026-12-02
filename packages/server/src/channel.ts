// illuminate as an MCP server a coding agent starts over stdio, so the person's own agent session does the reading and
// writing (on their own sign-in) instead of a separate Agent SDK session with its own key.
//
// The local illuminate server runs inside this process with a bridge `Agent` (bridge.ts), and work reaches the agent
// in tool results: `illuminate_map` and `illuminate_submit` wait for the next request, so making a map (draft, check,
// repair) runs within one turn. Only the person's browser can start work, and the page needs illuminate's token.
//
// This file is the plumbing both agents share. How work started on the page reaches the agent between turns, which
// tools it has, and what it is told all differ between Claude Code and Codex, and live in `hosts/` (claude-code.ts,
// codex.ts): nothing here asks which agent is connected.
import * as fs from 'node:fs';
import * as path from 'node:path';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js';
import { createBridge, type Bridge } from './bridge';
import { openBrowser } from './browser';
import type { Answer } from './explainer';
import { hostIdOf, type AgentHost, type HostId } from './host';
import { CLAUDE_CODE_INSTRUCTIONS, CLAUDE_CODE_TOOLS, createClaudeCode } from './hosts/claude-code';
import { CODEX_INSTRUCTIONS, CODEX_TOOLS, createCodex, type QueueClient } from './hosts/codex';
import { text, type ChannelKit, type Extra, type HostAdapter, type Text, type ToolDef } from './hosts/common';
import { capture, listScreens, type Shooter } from './screens';
import { startServer, type IlluminateServer, type ServerEvent } from './server';
import { createStore } from './store';
import { VERSION, checkForUpdate, updateMessage, type InstalledVia, type Newer } from './updates';

export { requestText } from './hosts/common';
export { partsOf } from './hosts/codex';

export type ChannelOptions = {
  /** The repo maps are about unless a tool call names another (Claude Code passes CLAUDE_PROJECT_DIR). */
  root: string;
  /** How a link is opened in the browser (tests pass a no-op). */
  open?: (url: string) => void;
  /** In Codex, how turns are queued in a paired chat (tests pass a stand-in; npm test never runs `codex`). */
  queue?: QueueClient;
  /** How long `illuminate_map` and `illuminate_submit` wait for what comes next before handing the turn back (default 90 s; 40 s in Codex). */
  waitMs?: number;
  /** In Codex, the longest text one tool result carries before a request is split into parts (default 28,000 characters). */
  partChars?: number;
  /** How a page is screenshotted (tests pass a stand-in for the browser). */
  shoot?: Shooter;
  /** How often a waiting call sends progress (default 30 s). */
  heartbeatMs?: number;
  /** How long one `illuminate_listen` call waits before returning so Claude can start another (default 25 min). */
  listenMs?: number;
  /** How many quiet listening calls in a row before illuminate stops listening (default 5, about two hours). */
  quietListens?: number;
  /** How long after the last illuminate tab closes the page's server stops (default 5 s, enough for a reload). */
  afterLastTabMs?: number;
  /** Port for the local server (default 4317, or the next free one). */
  port?: number;
  /** How illuminate was installed (the plugin passes `--via plugin`), which decides how an update is suggested. */
  via?: InstalledVia;
  /** Whether a newer version is out (default: ask npm, at most once a day; tests pass a stand-in). */
  checkUpdate?: () => Promise<Newer | null>;
};

// One text for every client: the instructions are sent before illuminate knows which agent connected, so each agent's
// part is headed (and the tool results, which do know, say the rest).
export const CHANNEL_INSTRUCTIONS = [
  'illuminate draws checked, interactive maps of how this codebase works, in the person\'s browser. You do the reading and writing; illuminate checks every claim against the code before it shows anything.',
  '- When the person asks how something works across files ("what happens when…", "how does X reach Y", "what did this change do"), what someone sees or goes through in the app (a user journey), or how a change would look before it\'s made ("how would we add…", "plan…"), or asks for a map, diagram or walkthrough, call illuminate_map with their question in their own words.',
  '- A map can hold proposals: boxes and arrows that aren\'t in the code yet, or that would change or go, drawn on top of the code as it is. The request explains how. illuminate works out from the code which proposals are done, so after you build a change you proposed on a map, the person can reopen that map to see it.',
  '- A map can show a change that was made: "what did you just change?", "what did the last commit do?". The request explains how. You draw the code as it is now and name the commit to compare with; illuminate works out from the two versions what is new, different or gone. Use it when the person wants to see what a task changed.',
  '- illuminate gives you work as requests in tool results. Each request says what to do and the JSON to return. Explore the code with Read, Grep and Glob, then call illuminate_submit with the request_id and your output. If the result holds another request, do that one too. If you can\'t finish one, call illuminate_fail.',
  '- A picture of the screen can ground a map for people who don\'t read code. Use your judgement: when a flow starts from something the person sees (a button, a form, a page) a screen on that box helps; for backend-only questions leave screens out. illuminate_screens lists what this repo can show; illuminate_capture screenshots a page already running on this machine, or an HTML file in the repo, and shows you the result. Look at it before using it: if it shows a login page, an error or the wrong state, don\'t use it. Never start the app yourself to get a screenshot. When nothing is running, a map can still show a wireframe of the page drawn from the code; the request explains how.',
  '- While working on an illuminate request, don\'t edit files or run commands that change anything, and never read secret files (.env, keys). A fix is only proposed; illuminate applies it after the person approves it on the map.',
  '- Answers are shown on the map. In the chat or terminal, say at most a sentence or two.',
  ...CLAUDE_CODE_INSTRUCTIONS,
  ...CODEX_INSTRUCTIONS,
].join('\n');

const TOOLS_BY_HOST: Record<HostId, ToolDef[]> = { 'claude-code': CLAUDE_CODE_TOOLS, codex: CODEX_TOOLS };

/** The tools as this agent sees them. */
export function toolsFor(host: AgentHost): ToolDef[] {
  return TOOLS_BY_HOST[host.id];
}

/** The port a page server asks for first. */
const PORT = 4317;

export function createChannel(o: ChannelOptions) {
  const open = o.open ?? openBrowser;
  const heartbeatMs = o.heartbeatMs ?? 30_000;
  const servers = new Map<string, Promise<IlluminateServer>>();
  /** Listeners for "something finished", so a waiting tool call can say so. */
  const finished = new Set<(message: string) => void>();
  const lastReport = new Map<string, { confirmed: number; claims: number; hidden: string[] }>();
  /** The latest answer on each map, for what the agent is told once it's checked. */
  const lastAnswer = new Map<string, Answer>();

  const mcp = new Server(
    { name: 'illuminate', version: VERSION ?? '0.0.0-dev' },
    { capabilities: { experimental: { 'claude/channel': {} }, tools: {} }, instructions: CHANNEL_INSTRUCTIONS },
  );

  // Each agent's behaviour, made once the shared machinery below exists. Which one is used is decided per call, since
  // the agent is only known once its client has connected.
  let hosts: Record<HostId, HostAdapter> | null = null;
  const host = (): HostAdapter => hosts![hostIdOf(mcp.getClientVersion())];
  const waitMs = () => o.waitMs ?? host().settings().waitMs;

  const bridge: Bridge = createBridge({ host: () => host().settings(), announce: (r) => host().announce(r) });

  const rootOf = (repo: unknown): string => {
    const dir = path.resolve(o.root, typeof repo === 'string' && repo.trim() ? repo : '.');
    if (!fs.existsSync(dir) || !fs.statSync(dir).isDirectory()) throw new Error(`No such folder: ${dir}`);
    return fs.realpathSync(dir);
  };

  const serverFor = (root: string): Promise<IlluminateServer> => {
    let s = servers.get(root);
    if (!s) {
      s = startServer({
        root,
        port: o.port ?? PORT,
        agent: bridge.agent,
        page: host().settings().page,
        // Stop, or closing the last tab, stops the page's server. The MCP server itself stays connected, so the next
        // illuminate tool call starts a new page server.
        autoStop: { afterLastTabMs: o.afterLastTabMs ?? 5_000 },
        onStop: () => {
          servers.delete(root);
          if (!servers.size) host().closed();
        },
        onEvent: (e) => void onEvent(root, e),
      });
      s.catch(() => servers.delete(root));
      servers.set(root, s);
    }
    return s;
  };

  async function onEvent(root: string, e: ServerEvent) {
    if (e.type === 'map') lastReport.set(e.mapId, {
      confirmed: e.report.summary.confirmed,
      claims: e.report.summary.claims,
      hidden: Object.entries(e.report.screens ?? {}).filter(([, c]) => c.status !== 'confirmed').map(([id, c]) => `${id} (${c.reasons.join('; ')})`),
    });
    if (e.type === 'answer') lastAnswer.set(e.mapId, e.answer);
    if (e.type !== 'job' || e.status === 'started') return;
    const h = host();
    let message: string;
    if (e.status === 'failed') message = [`illuminate couldn't finish "${e.question}": ${e.error ?? 'unknown error'}`, h.followUp].filter(Boolean).join('\n');
    else if (e.job === 'make') {
      const s = await servers.get(root);
      const r = lastReport.get(e.mapId);
      message = [
        `The map for "${e.question}" is ready${r ? `: ${r.confirmed} of ${r.claims} claims confirmed against the code` : ''}.`,
        r?.hidden.length ? `Screens left out because they didn't check out: ${r.hidden.join(', ')}.` : '',
        ...h.mapReady(s ? s.pageUrl(e.mapId) : null),
        h.followUp,
      ].filter(Boolean).join('\n');
    } else message = h.answered(e, root, lastAnswer.get(e.mapId));
    for (const f of [...finished]) f(message);
  }

  /**
   * Progress notifications while a call waits. Claude Code's docs say they count as activity, but a backgrounded call
   * was still dropped after 30 quiet minutes, so `illuminate_listen` also returns on its own (hosts/claude-code.ts).
   * Only possible when the call came with a progress token. Returns the function that stops them.
   */
  function keepAlive(extra: Extra): () => void {
    const token = extra._meta?.progressToken;
    if (token === undefined) return () => {};
    let progress = 0;
    const beat = setInterval(() => {
      void extra
        .sendNotification({ method: 'notifications/progress', params: { progressToken: token, progress: ++progress, message: 'Waiting for the map' } })
        .catch(() => {});
    }, heartbeatMs);
    beat.unref?.();
    return () => clearInterval(beat);
  }

  /** After handing something in: the next request, or what finished, or (after a while) that nothing is needed yet. */
  async function whatNext(extra: Extra): Promise<Text> {
    const ac = new AbortController();
    const stop = keepAlive(extra);
    const onAbort = () => ac.abort();
    extra.signal.addEventListener('abort', onAbort, { once: true });
    let onFinish: ((m: string) => void) | null = null;
    const done = new Promise<string>((resolve) => {
      onFinish = resolve;
      finished.add(resolve);
    });
    const timer = new Promise<null>((resolve) => setTimeout(() => resolve(null), waitMs()).unref?.());
    try {
      const winner = await Promise.race([
        bridge.waitForNext(ac.signal).then((r) => (r ? { request: r } : null)),
        done.then((message) => ({ message })),
        timer,
      ]);
      if (winner && 'request' in winner) return text(host().deliver(winner.request));
      if (winner && 'message' in winner) return text(winner.message);
      return text(host().stillWorking);
    } finally {
      stop();
      extra.signal.removeEventListener('abort', onAbort);
      ac.abort();
      if (onFinish) finished.delete(onFinish);
    }
  }

  const kit: ChannelKit = {
    bridge,
    servers,
    whatNext,
    keepAlive,
    notify: (n) => mcp.notification(n),
    client: () => mcp.getClientVersion(),
  };
  hosts = {
    'claude-code': createClaudeCode(kit, { listenMs: o.listenMs ?? 25 * 60_000, quietListens: o.quietListens ?? 5 }),
    codex: createCodex(kit, { partChars: o.partChars ?? 28_000, queue: o.queue }),
  };

  // A newer version is mentioned once, with the first map of the session, if the check answers within a moment.
  let updateChecked = false;
  const updateNote = async (): Promise<string | null> => {
    if (updateChecked) return null;
    updateChecked = true;
    const check = o.checkUpdate ?? (() => checkForUpdate({ tag: host().settings().releaseTag }));
    const newer = await Promise.race([check(), new Promise<null>((r) => setTimeout(() => r(null), 1500).unref?.())]);
    const via = o.via ?? 'mcp';
    return newer ? updateMessage(newer, via, host().updateAdvice(via)) : null;
  };

  mcp.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: host().tools.map((t) => ({ ...t })) as never }));

  mcp.setRequestHandler(CallToolRequestSchema, async (req, extra): Promise<Text> => {
    const args = (req.params.arguments ?? {}) as Record<string, unknown>;
    const h = host();
    try {
      await h.beforeCall(req.params.name, args, extra);
      const own = await h.call(req.params.name, args, extra);
      if (own) return own;
      switch (req.params.name) {
        case 'illuminate_map': {
          const question = String(args.question ?? '').trim();
          if (!question) return text('Pass the person\'s question.', true);
          const server = await serverFor(rootOf(args.repo));
          const id = server.startMap(question);
          // The job runs asynchronously, so listening now misses neither the first request nor an early failure.
          const next = whatNext(extra);
          const url = server.pageUrl(id);
          open(url);
          const [first, update] = await Promise.all([next, updateNote()]);
          return {
            ...first,
            content: [
              { type: 'text', text: `${h.opening(url)}\n` },
              ...first.content,
              ...(update ? [{ type: 'text' as const, text: update }] : []),
            ],
          };
        }
        case 'illuminate_next': {
          const r = bridge.next();
          return r ? text(h.deliver(r)) : await h.idle(extra);
        }
        case 'illuminate_submit': {
          const id = String(args.request_id ?? '');
          // What follows (a repair round, the check's result) only happens once this handler yields to the event loop,
          // so listening right after submitting misses nothing.
          const r = bridge.submit(id, args.output);
          if (r.ok) {
            h.forget?.(id);
            return await whatNext(extra);
          }
          return text(`That output for ${id} can't be used yet. Fix these and call illuminate_submit again:\n${r.problems.map((p) => `- ${p}`).join('\n')}`, true);
        }
        case 'illuminate_fail': {
          const id = String(args.request_id ?? '');
          h.forget?.(id);
          const ok = bridge.fail(id, String(args.reason ?? 'no reason given'));
          return text(ok ? 'Told the person on the map.' : 'No such request is waiting.');
        }
        case 'illuminate_screens': {
          const root = rootOf(args.repo);
          const port = (await servers.get(root))?.port;
          return text(await listScreens(root, { skipPorts: port ? [port] : [] }));
        }
        case 'illuminate_capture': {
          const root = rootOf(args.repo);
          const target = typeof args.url === 'string' && args.url ? { url: args.url } : typeof args.file === 'string' && args.file ? { file: args.file } : null;
          if (!target) return text('Pass `url` (a page on this machine) or `file` (an .html file in the repo).', true);
          const stop = keepAlive(extra);
          try {
            const r = await capture(root, target, o.shoot);
            if (!r.ok) return text(r.reason, true);
            const c = r.result.capture;
            const labels = [...new Set(c.elements.map((e) => `${e.tag} "${e.text}"`))].slice(0, 40);
            return {
              content: [
                {
                  type: 'text',
                  text: [
                    `Captured as ${c.id}${c.title ? ` ("${c.title}")` : ''}. Look at the image below before using it.`,
                    `To show it on a box: "screen": { "kind": "capture", "capture": "${c.id}", "highlight": "<label of the thing this box is about>" }. A highlight must be one of the labels below and also appear in the code the box cites; leave it out if nothing fits.`,
                    '',
                    labels.length ? `Labelled things visible:\n${labels.map((l) => `  - ${l}`).join('\n')}` : 'Nothing labelled is visible on it.',
                    '',
                    `Text on the page: ${h.pageText(r.result.text) || '(none)'}`,
                  ].join('\n'),
                },
                { type: 'image', data: r.result.png.toString('base64'), mimeType: 'image/png' },
              ],
            };
          } finally {
            stop();
          }
        }
        case 'illuminate_open': {
          const root = rootOf(args.repo);
          const server = await serverFor(root);
          const mapId = typeof args.map_id === 'string' && args.map_id ? args.map_id : undefined;
          const url = server.pageUrl(mapId);
          open(url);
          const maps = createStore(root).list().slice(0, h.mapsListed);
          return text([...h.opened(url).filter(Boolean), '', maps.length ? 'Saved maps:' : 'No maps saved in this repo yet.', ...maps.map((m) => `${m.id}  ${m.question}`)].join('\n'));
        }
        default:
          return text(`Unknown tool: ${req.params.name}`, true);
      }
    } catch (err) {
      return text(err instanceof Error ? err.message : String(err), true);
    }
  });

  return {
    mcp,
    bridge,
    async close() {
      for (const s of servers.values()) await s.then((x) => x.close()).catch(() => {});
      servers.clear();
      await mcp.close();
    },
  };
}

/** `illume channel`: serve the channel over stdio until the agent closes it. stdout belongs to MCP, so logs go to stderr. */
export async function runChannel(o: Omit<ChannelOptions, 'root'> & { root?: string }) {
  console.log = console.error;
  console.info = console.error;
  const channel = createChannel({ ...o, root: o.root ?? process.env.CLAUDE_PROJECT_DIR ?? process.cwd() });
  let stopping = false;
  const stop = () => {
    if (stopping) return;
    stopping = true;
    void channel.close().finally(() => process.exit(0));
  };
  channel.mcp.onclose = stop;
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
  await channel.mcp.connect(new StdioServerTransport());
}
