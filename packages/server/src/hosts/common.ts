// What every host builds on: the tools both agents get, how a request reads as a tool result, and the shape of a host
// adapter. The channel (channel.ts) is the shared plumbing; each agent's own behaviour lives in its file here
// (claude-code.ts, codex.ts), and nothing outside `hosts/` asks which agent is connected.
import type { ServerNotification } from '@modelcontextprotocol/sdk/types.js';
import type { Bridge, BridgeRequest } from '../bridge';
import type { Answer } from '../explainer';
import type { AgentHost } from '../host';
import type { IlluminateServer, ServerEvent } from '../server';
import type { InstalledVia } from '../updates';

/**
 * Tool annotations. Codex asks the person before each MCP tool call unless a tool says it only reads, or that it
 * neither destroys anything nor reaches outside this machine (openai/codex `mcp_tool_call.rs`). illuminate's tools
 * write only under `.illuminate/` and talk only to this machine, so they say so; `readOnlyHint` only where it's true.
 */
export const local = (title: string, readOnly = false) => ({ title, readOnlyHint: readOnly, destructiveHint: false, idempotentHint: false, openWorldHint: false });

export type ToolDef = { name: string; description: string; inputSchema: Record<string, unknown>; annotations: ReturnType<typeof local> };

/** The tools every agent gets. Each host adds its own after `illuminate_fail` (`withHostTools`). */
export const SHARED_TOOLS: ToolDef[] = [
  {
    name: 'illuminate_map',
    description: 'Make a checked map that answers a question about how this codebase works, and open it in the person\'s browser. Returns the first piece of work for you to do.',
    annotations: local('Make a map'),
    inputSchema: {
      type: 'object',
      properties: {
        question: { type: 'string', maxLength: 300, description: 'The person\'s question, in their own words (300 characters at most).' },
        repo: { type: 'string', description: 'The repo root, if not the project Claude Code was started in.' },
      },
      required: ['question'],
    },
  },
  {
    name: 'illuminate_next',
    description: 'Get the next piece of work illuminate has for you (after an illuminate channel message).',
    annotations: local('Get the next request', true),
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'illuminate_submit',
    description: 'Hand in your output for an illuminate request. It is checked; if it can\'t be read you get the problems back to fix. Returns the next piece of work, if there is one.',
    annotations: local('Hand in a request'),
    inputSchema: {
      type: 'object',
      properties: {
        request_id: { type: 'string' },
        output: { type: 'object', description: 'JSON matching the request\'s schema.' },
      },
      required: ['request_id', 'output'],
    },
  },
  {
    name: 'illuminate_fail',
    description: 'Give up on an illuminate request, saying why in plain words. The person sees it on the map.',
    annotations: local('Give up on a request'),
    inputSchema: {
      type: 'object',
      properties: { request_id: { type: 'string' }, reason: { type: 'string' } },
      required: ['request_id', 'reason'],
    },
  },
  {
    name: 'illuminate_screens',
    description: 'List what this repo can show of its screens: local pages being served right now, HTML files, preview setups and image files. Costs nothing; call it when a picture of the screen might help a map or an answer.',
    annotations: local('List screens', true),
    inputSchema: { type: 'object', properties: { repo: { type: 'string' } } },
  },
  {
    name: 'illuminate_capture',
    description: 'Screenshot one page so it can be a box\'s `screen` on a map: a `url` served on this machine (http://localhost:…), or an HTML `file` in the repo. Returns the image for you to look at, the labelled things visible on it, and the capture id to put in the box\'s `screen`. Runs in a clean browser profile, so pages behind a login show their login page.',
    annotations: local('Screenshot a local page'),
    inputSchema: {
      type: 'object',
      properties: {
        url: { type: 'string', description: 'A page on this machine, e.g. http://localhost:3000/patients' },
        file: { type: 'string', description: 'Or: a repo-relative .html file' },
        repo: { type: 'string' },
      },
    },
  },
  {
    name: 'illuminate_open',
    description: 'Open saved maps in the person\'s browser: one map, or the list of all of them. Returns the maps saved in the repo.',
    annotations: local('Open saved maps'),
    inputSchema: {
      type: 'object',
      properties: {
        map_id: { type: 'string', description: 'A saved map\'s id; leave out for the list.' },
        repo: { type: 'string' },
      },
    },
  },
];

/** The shared tools as a host shows them (`adjust`), with its own tools after `illuminate_fail`. */
export function withHostTools(own: ToolDef[], adjust: (t: ToolDef) => ToolDef = (t) => t): ToolDef[] {
  const shared = SHARED_TOOLS.map(adjust);
  const at = shared.findIndex((t) => t.name === 'illuminate_fail') + 1;
  return [...shared.slice(0, at), ...own, ...shared.slice(at)];
}

/** A request as the agent reads it: what it's for, how to answer, the prompt, and the output schema. */
export function requestText(r: BridgeRequest): string {
  return [
    `## illuminate request ${r.id}: ${r.label}`,
    '',
    `When you're done, call illuminate_submit with request_id "${r.id}" and \`output\`: a JSON object matching the schema at the end. Don't edit any files.`,
    r.tools.length ? '' : 'Answer from what is in this request alone. Don\'t read the code for this one.',
    r.continues ? 'This follows on from your earlier work for illuminate in this conversation.' : '',
    '',
    '---',
    r.prompt,
    '---',
    '',
    '## Output schema (JSON Schema)',
    JSON.stringify(r.schema),
  ].filter((line, i, all) => line !== '' || all[i - 1] !== '').join('\n');
}

/** What the agent is told after illuminate opened a page in the browser. */
export const browserLink = (url: string) => `Opened in your browser. If the tab didn't appear, use this link: ${url}`;

/** Said in the tool result when a map is ready; the first half of it is the same for every agent. */
export const TELL_ABOUT_MAP = 'Tell the person in a sentence; the map does the explaining.';

/** The MCP request's extra information, as much of it as illuminate uses. */
export type Extra = {
  signal: AbortSignal;
  _meta?: { progressToken?: string | number; [key: string]: unknown };
  sendNotification: (n: ServerNotification) => Promise<void>;
};
export type Text = { content: ({ type: 'text'; text: string } | { type: 'image'; data: string; mimeType: string })[]; isError?: boolean };
export const text = (t: string, isError = false): Text => ({ content: [{ type: 'text', text: t }], ...(isError ? { isError } : {}) });

/** What the channel lends a host: the shared machinery its behaviour is built from. */
export type ChannelKit = {
  bridge: Bridge;
  /** Page servers started, by repo (some may still be starting, or have failed to). */
  servers: ReadonlyMap<string, Promise<IlluminateServer>>;
  /** Waits for the next request, or what finished, or hands the turn back after a while. */
  whatNext(extra: Extra): Promise<Text>;
  /** Progress notifications while a call waits; returns the function that stops them. */
  keepAlive(extra: Extra): () => void;
  /** Sends the MCP client a notification. */
  notify(n: ServerNotification): Promise<void>;
  /** The name and version the MCP client gave when it connected. */
  client(): { name?: string; version?: string } | undefined;
};

/** One agent's behaviour in the channel. */
export type HostAdapter = {
  /** What the bridge and page are told about this agent, as things stand now (pairing can change it). */
  settings(): AgentHost;
  /** The tools this agent sees. */
  tools: ToolDef[];
  /** New work, made while no tool call was waiting for it. */
  announce(r: BridgeRequest): void;
  /** A request as a tool result (`after` is said once the request is read). */
  deliver(r: BridgeRequest, after?: string): string;
  /** Before any tool call is handled. */
  beforeCall(name: string, args: Record<string, unknown>, extra: Extra): Promise<void>;
  /** This agent's own tools, or its own take on a shared one; null leaves the call to the channel. */
  call(name: string, args: Record<string, unknown>, extra: Extra): Promise<Text | null>;
  /** A request is finished with: handed in, or given up. */
  forget?(id: string): void;
  /** Every page server has stopped (Stop, or the last tab closed). */
  closed(): void;
  /** `illuminate_next` with no request waiting. */
  idle(extra: Extra): Promise<Text>;
  /** A waiting call handed the turn back with nothing to do yet. */
  stillWorking: string;
  /** Said after a map is ready, or after a job failed, so the agent picks up what comes next. */
  followUp: string;
  /** What `illuminate_map` says about the page it opened. */
  opening(url: string): string;
  /** What `illuminate_open` says about the page it opened. */
  opened(url: string): string[];
  /** How many saved maps `illuminate_open` lists (undefined: all). */
  mapsListed?: number;
  /** The lines about the page when a map is ready (its link, when the page is known, and where to ask). */
  mapReady(url: string | null): string[];
  /** What the agent is told once an answer is checked. */
  answered(e: Extract<ServerEvent, { type: 'job' }>, root: string, answer: Answer | undefined): string;
  /** A captured page's text, as much of it as a tool result should carry. */
  pageText(t: string): string;
  /** How to update illuminate, for an install made this way. */
  updateAdvice(via: InstalledVia): string;
};
