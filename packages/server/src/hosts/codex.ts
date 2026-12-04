// illuminate in Codex. Codex starts the same MCP server as Claude Code (it names itself "codex-mcp-client" in the
// initialize request; host.ts), and here it works differently:
// - the map opens in the default browser. A chat that passed its id (`thread_id`, or the desktop app's
//   `_meta.threadId`) is paired: questions are asked on the map, and work started there reaches the chat as a queued
//   turn (`codex queue`, codex-queue.ts) carrying a ticket that `illuminate_next` claims. That is the job
//   `illuminate_listen` does in Claude Code, which Codex can't do: it has no background calls and drops notifications
//   it doesn't know. A later chat that opens or makes a map takes the pairing over;
// - without pairing (no chat id, a Codex too old to take queued turns, or no CLI with `queue` found), the person asks
//   in the chat, and the page says why when they can change it (`whyChat`); `illuminate_ask` takes
//   what is selected on the page, and the checked reply comes back for Codex to post there (codex-reply.ts). A paired
//   chat can ask that way too;
// - no call waits longer than about 40 s (Codex's tool timeout), and `illuminate_next` is how Codex carries on waiting;
// - a request longer than Codex keeps of a tool result comes in parts (`illuminate_more`).
import { randomUUID } from 'node:crypto';
import type { BridgeRequest } from '../bridge';
import type { AgentHost } from '../host';
import type { IlluminateServer } from '../server';
import { browserLink, local, requestText, TELL_ABOUT_MAP, text, withHostTools, type ChannelKit, type Extra, type HostAdapter, type ToolDef } from './common';
import { findQueueCommand, QUEUE_SINCE, queueRequest, takesQueuedTurns } from './codex-queue';
import { chatReply } from './codex-reply';

export const CODEX_CLIENT = 'codex-mcp-client';

export const CODEX: AgentHost = {
  id: 'codex',
  name: 'Codex',
  page: { name: 'Codex', asks: 'chat', sharesSelection: true },
  claimed: 'Codex is working on this in the Codex chat',
  waiting: 'Waiting for Codex to pick this up',
  // Without a paired chat, Codex can't be woken from the page, so this is said as soon as it's clear nobody has it.
  notPickedUp: 'Codex can\'t see work started on this page. In the Codex chat, say "carry on with illuminate", and it will pick this up.',
  neverPickedUp: 'Codex never picked this up, so nothing was answered. Ask in the Codex chat instead.',
  nudgeMs: 1_500,
  // Codex's documented default tool timeout is 60 s; progress doesn't extend it.
  waitMs: 40_000,
  releaseTag: 'codex',
};

/** Codex once a chat is paired: questions on the page, and a queued turn may wait behind one already running. */
const PAIRED: AgentHost = {
  ...CODEX,
  page: { name: 'Codex', asks: 'page', sharesSelection: true },
  nudgeMs: 30_000,
  notPickedUp: 'Waiting for Codex. If the chat is idle, say “carry on with illuminate” there.',
};

/** Codex's part of the channel's instructions (sent to every client, so each agent's part is headed). */
export const CODEX_INSTRUCTIONS = [
  'In Codex (no illuminate_listen there):',
  '- For page questions, get the current chat UUID with printenv CODEX_THREAD_ID. Pass it as thread_id to illuminate_map or illuminate_open if available. A queued map message names a ticket: call illuminate_next with that ticket.',
  '- Pass `repo`, the absolute path of the project, to illuminate_map and illuminate_open. illuminate opens their default browser. Give them the link in case the tab didn\'t appear. A question sent from the map gets its checked answer on the map.',
  '- When the person asks about the map in the chat (the map, a box or arrow, what they selected, a walkthrough step), call illuminate_ask with their question and the page\'s current URL if you know it. illuminate adds what they selected on the page.',
  '- A long request comes in parts: read every part with illuminate_more before you start. If a result says illuminate is still working, or the person says to carry on with illuminate, call illuminate_next.',
];

const OWN_TOOLS: ToolDef[] = [
  {
    name: 'illuminate_ask',
    description: 'Ask illuminate a question the person asked in this chat about an illuminate map that is open in the browser. illuminate adds what they have selected on the page and starts the answer; returns the first piece of work for you to do. Post the checked reply in the chat when instructed.',
    annotations: local('Ask about the open map'),
    inputSchema: {
      type: 'object',
      properties: {
        question: { type: 'string', maxLength: 2000, description: 'The person\'s question, in their own words.' },
        url: { type: 'string', description: 'The map page\'s current URL in the browser (http://127.0.0.1:…/m/…), if you know it.' },
      },
      required: ['question'],
    },
  },
  {
    name: 'illuminate_more',
    description: 'Read the next part of an illuminate request that came in parts. Read every part before you start on it.',
    annotations: local('Read the rest of a request', true),
    inputSchema: {
      type: 'object',
      properties: {
        request_id: { type: 'string' },
        part: { type: 'number', description: 'Which part (2 for the second). Leave out for the next one.' },
      },
      required: ['request_id'],
    },
  },
];

/** How the shared tools read in Codex. */
function inCodex(tool: ToolDef): ToolDef {
  const props = { ...(tool.inputSchema.properties as Record<string, unknown>) };
  if (tool.name === 'illuminate_next') {
    return {
      ...tool,
      description: 'Get the next piece of work illuminate has for you, waiting up to 40 seconds for it. Call it when a result says illuminate is still working, when a queued turn supplies a ticket, or when the person says to carry on with illuminate.',
      inputSchema: { ...tool.inputSchema, properties: { ...props, ticket: { type: 'string', description: 'The opaque ticket from a queued Illuminate message. Pass it exactly.' } } },
    };
  }
  if (tool.name === 'illuminate_map' || tool.name === 'illuminate_open') {
    props.thread_id = { type: 'string', description: 'Pass the current chat UUID from printenv CODEX_THREAD_ID in your shell to enable questions on the map. Omit if unavailable.' };
  }
  // The folder Codex starts illuminate in isn't always the project's, so Codex is asked to name the repo.
  if (!props.repo) return tool;
  return { ...tool, inputSchema: { ...tool.inputSchema, properties: { ...props, repo: { type: 'string', description: 'The absolute path of the repo you are working in. Pass it every time.' } } } };
}

/** The tools as Codex sees them: no listening, and two tools of its own. */
export const CODEX_TOOLS: ToolDef[] = withHostTools(OWN_TOOLS, inCodex);

/**
 * A long text cut into parts of at most `max` characters, at line ends where it can be (a line longer than a part,
 * such as a big output schema, is cut where it must be). Joined back with newlines it is the text again, apart from
 * where a long line was cut.
 */
export function partsOf(t: string, max: number): string[] {
  const parts: string[] = [];
  let cur: string | null = null;
  for (const line of t.split('\n')) {
    let rest = line;
    while (rest.length > max) {
      if (cur !== null) parts.push(cur);
      cur = null;
      parts.push(rest.slice(0, max));
      rest = rest.slice(max);
    }
    if (cur !== null && cur.length + 1 + rest.length > max) {
      parts.push(cur);
      cur = null;
    }
    cur = cur === null ? rest : `${cur}\n${rest}`;
  }
  if (cur !== null) parts.push(cur);
  return parts;
}

/** How to update illuminate in Codex. */
export const codexUpdateAdvice = () =>
  'How to update depends on how they added illuminate to Codex; the README\'s Codex section says how. Don\'t change their setup yourself.';

/** What the page says when the chat's Codex is too old to be sent questions from it. */
export const tooOldOnPage = (version: string) =>
  `Asking on the map needs Codex ${QUEUE_SINCE} or later, and this is Codex ${version}. Update Codex and restart it to ask here.`;

export type QueueClient = { findCommand: typeof findQueueCommand; send: typeof queueRequest };

const CHAT_ID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

export function createCodex(kit: ChannelKit, o: { partChars: number; queue?: QueueClient }): HostAdapter {
  const queueClient = o.queue ?? { findCommand: findQueueCommand, send: queueRequest };
  /** The paired chat, and the Codex CLI that queues turns in it. */
  let queue: { command: string; thread: string } | null = null;
  let queueCommand: Promise<string | null> | undefined;
  /** No CLI with `codex queue` was found when a chat asked to pair. */
  let noQueueCommand = false;
  /** Tickets name this process, so one from another illuminate (an earlier run) is never mistaken for one of ours. */
  const instance = randomUUID();
  /** Requests that came in parts, and the next part to hand over. */
  const parts = new Map<string, { parts: string[]; next: number }>();

  /** The version of a Codex too old to be sent questions from the map, or null. */
  const tooOld = (): string | null => {
    const version = kit.client()?.version;
    return version && takesQueuedTurns(version) === false ? version : null;
  };

  /** Why the page can't send questions to the chat, when it is something the person can change. */
  function whyChat(): { page: string; agent: string; notPickedUp: string } | null {
    const old = tooOld();
    if (old) {
      return {
        page: tooOldOnPage(old),
        agent: `Their Codex is ${old}, and asking on the map needs Codex ${QUEUE_SINCE} or later. Tell them that in a sentence: until they update Codex and restart it, they ask about the map here in the chat.`,
        notPickedUp: `Codex ${old} can't be sent work from this page: that needs Codex ${QUEUE_SINCE} or later. Update Codex and restart it, or in the Codex chat say "carry on with illuminate".`,
      };
    }
    if (noQueueCommand) {
      return {
        page: `illuminate couldn't find Codex ${QUEUE_SINCE} or later on this machine to pass questions from here to the chat.`,
        agent: `illuminate couldn't find Codex ${QUEUE_SINCE} or later on this machine, so questions can't be asked on the map. Tell them that in a sentence: until then, they ask about the map here in the chat.`,
        notPickedUp: CODEX.notPickedUp,
      };
    }
    return null;
  }

  const settings = (): AgentHost => {
    if (queue) return PAIRED;
    const why = whyChat();
    return why ? { ...CODEX, page: { ...CODEX.page, whyChat: why.page }, notPickedUp: why.notPickedUp } : CODEX;
  };
  const whereToAsk = () => queue
    ? 'Ask questions on the map. The checked answers appear there.'
    : 'Ask in the Codex chat. Call illuminate_ask for their question.';

  const partText = (id: string, i: number, all: string[]) =>
    [
      `[illuminate request ${id}, part ${i + 1} of ${all.length}.${i + 1 < all.length ? ` Call illuminate_more with request_id "${id}" for part ${i + 2} before you start; the output schema is at the end of the last part.` : ' This is the last part.'}]`,
      '',
      all[i] ?? '',
    ].join('\n');

  /** A request as a tool result; one too long for a tool result comes in parts, the rest with illuminate_more. */
  const deliver = (r: BridgeRequest, after = ''): string => {
    const whole = `${requestText(r)}${after ? `\n\n${after}` : ''}`;
    if (whole.length <= o.partChars) return whole;
    const all = partsOf(whole, o.partChars);
    parts.set(r.id, { parts: all, next: 1 });
    return partText(r.id, 0, all);
  };

  const running = async () =>
    (await Promise.all([...kit.servers.values()].map((s) => s.catch(() => null)))).filter((s): s is IlluminateServer => !!s);

  /**
   * The page a question in the chat is about: the server and map its URL names, if it names one of illuminate's;
   * else the map whose page was used last, on any server running.
   */
  async function pageFor(url: unknown): Promise<{ server: IlluminateServer; mapId: string | null } | null> {
    const servers = await running();
    let at: URL | null = null;
    try {
      at = typeof url === 'string' && url ? new URL(url) : null;
    } catch {
      at = null;
    }
    const named = at && ['127.0.0.1', 'localhost'].includes(at.hostname) ? servers.find((s) => String(s.port) === at.port) : undefined;
    if (named && at) return { server: named, mapId: /^\/m\/([a-z0-9-]{1,80})\/?$/.exec(at.pathname)?.[1] ?? null };
    const latest = servers
      .map((server) => ({ server, seen: server.lastSeen() }))
      .filter((x) => x.seen)
      .sort((a, b) => b.seen!.at - a.seen!.at)[0];
    return latest ? { server: latest.server, mapId: null } : null;
  }

  /** Pages already open learn where questions are asked now. */
  const tellPages = async () => {
    const page = settings().page;
    await Promise.all([...kit.servers.values()].map((server) => server.then((s) => s.setPageAgent(page), () => {})));
  };

  /**
   * The chat that opens or makes a map is the one page questions go to, when its Codex takes queued turns and a CLI
   * that can queue them is found. A Codex too old for them is never paired: a queued turn would wait forever.
   */
  async function pair(thread: unknown) {
    if (typeof thread !== 'string' || !CHAT_ID.test(thread) || tooOld()) return;
    queueCommand ??= queueClient.findCommand();
    const command = await queueCommand;
    if (!command) {
      if (!noQueueCommand) {
        noQueueCommand = true;
        await tellPages();
      }
      return;
    }
    if (queue?.thread === thread) return;
    const alreadyPaired = !!queue;
    queue = { command, thread };
    if (!alreadyPaired) await tellPages();
  }

  async function ask(args: Record<string, unknown>, extra: Extra) {
    const question = String(args.question ?? '').trim();
    if (!question) return text('Pass the person\'s question.', true);
    const page = await pageFor(args.url);
    if (!page) return text('No illuminate map is open right now. To answer from a map, make one with illuminate_map, or open a saved one with illuminate_open.', true);
    const asked = page.server.askFromChat(question, page.mapId);
    // The answer runs asynchronously, so waiting now misses neither its first request nor an early failure.
    const first = await kit.whatNext(extra);
    const about = asked.selected.length ? ` about ${asked.selected.map((n) => `"${n}"`).join(', ')} (selected on the page)` : '';
    return { ...first, content: [{ type: 'text' as const, text: `Asked on the map "${asked.mapId}"${about}.\n` }, ...first.content] };
  }

  function more(args: Record<string, unknown>) {
    const id = String(args.request_id ?? '');
    const got = parts.get(id);
    if (!got) return text(`Request "${id}" didn't come in parts, or isn't waiting any more.`, true);
    const want = typeof args.part === 'number' ? Math.trunc(args.part) - 1 : got.next;
    if (want < 0 || want >= got.parts.length) return text(`Request ${id} has parts 1 to ${got.parts.length}.`, true);
    got.next = Math.min(want + 1, got.parts.length - 1);
    return text(partText(id, want, got.parts));
  }

  /** A queued turn's ticket: this process's id and the request's. */
  function claim(ticket: string) {
    const [source, id, suffix] = ticket.split('/');
    const request = source === instance && id && suffix === undefined ? kit.bridge.next(id) : null;
    return text(request ? deliver(request) : 'That map request has already been handled or expired.');
  }

  return {
    settings,
    tools: CODEX_TOOLS,
    announce(r) {
      // Unpaired, nothing can reach Codex: the map page tells the person what to say instead.
      const target = queue;
      if (!target) return;
      // Give the initiating MCP call a chance to claim synchronous work first.
      setImmediate(() => {
        if (!kit.bridge.unclaimed(r.id)) return;
        void queueClient.send(target.command, target.thread, `${instance}/${r.id}`).catch(() => {
          if (kit.bridge.unclaimed(r.id)) kit.bridge.fail(r.id, 'Could not queue the question. Ask again in the Codex chat.');
        });
      });
    },
    deliver,
    async beforeCall(name, args, extra) {
      if (name === 'illuminate_map' || name === 'illuminate_open') await pair(extra._meta?.threadId ?? args.thread_id);
    },
    async call(name, args, extra) {
      switch (name) {
        case 'illuminate_ask':
          return ask(args, extra);
        case 'illuminate_more':
          return more(args);
        case 'illuminate_listen':
          // Not offered in Codex: a waiting call there holds up the person's turn.
          return text('illuminate_listen isn\'t used in Codex. When the person asks about the map in the chat, call illuminate_ask.', true);
        case 'illuminate_next':
          return typeof args.ticket === 'string' ? claim(args.ticket) : null;
        default:
          return null;
      }
    },
    forget(id) {
      parts.delete(id);
    },
    closed() {},
    // This is also how Codex keeps waiting (calls here can't run long) while illuminate has work going.
    async idle(extra) {
      const busy = (await Promise.all([...kit.servers.values()].map((s) => s.then((x) => x.working(), () => false)))).some(Boolean);
      return busy ? kit.whatNext(extra) : text('Nothing is waiting right now.');
    },
    stillWorking: 'illuminate is still working on its side. Call illuminate_next to carry on: it waits for what comes next.',
    followUp: '',
    opening: (url) => [browserLink(url), whereToAsk()].join('\n'),
    // Why the page can't take questions is said once: here, or when a map is ready (not as it starts).
    opened: (url) => [browserLink(url), whereToAsk(), queue ? '' : whyChat()?.agent ?? ''],
    mapsListed: 200,
    mapReady: (url) => [
      url ? browserLink(url) : '',
      queue
        ? `${TELL_ABOUT_MAP} They can take the walkthrough, or select any box and ask about it there.`
        : `${TELL_ABOUT_MAP} They can take the walkthrough, or click a box or arrow on the map and ask about it here in the chat (then call illuminate_ask).`,
      queue ? '' : whyChat()?.agent ?? '',
    ].filter(Boolean),
    answered(e, root, a) {
      // Asked on the map: the answer is there.
      if (queue && !e.fromChat) return 'The checked answer is on the map. Acknowledge briefly.';
      const offer = a?.offer?.status === 'pending' ? a.offer : null;
      const askAbout = offer
        ? `Then ask the person in a sentence whether they want ${offer.existing ? `the map that already covers it ("${offer.existing.question}"), or ` : ''}a new map for "${offer.question}"; if they do, call illuminate_map with that question exactly as written, so the new map is linked to this one.`
        : '';
      // Answers saved before every reply came with an answer: only the offer.
      if (offer && !a?.concept) return `That question is about a different part of the app than this map shows. ${askAbout.replace(/^Then a/, 'A')}`;
      // Asked in the chat: the reply belongs there, so hand back the checked answer to post.
      if (a) {
        return [
          'illuminate checked the answer and lit up what it is about on the map. Post the reply between the lines to the person as your answer, unchanged: keep the code blocks and line numbers exactly as they are, and add nothing about the code that isn\'t in it.',
          ...(askAbout ? [`It also suggests a map of its own. ${askAbout}`] : []),
          '---',
          chatReply(root, a),
          '---',
        ].join('\n');
      }
      return `The answer to "${e.question}" is shown on the map. In the chat, say at most a sentence or two.`;
    },
    // Codex keeps only so much of a tool result, and the image matters more.
    pageText: (t) => t.slice(0, 4000),
    updateAdvice: codexUpdateAdvice,
  };
}
