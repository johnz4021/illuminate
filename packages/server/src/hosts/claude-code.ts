// illuminate in Claude Code. Work reaches Claude in tool results, so no channel flag is needed:
// - `illuminate_map` and `illuminate_submit` wait for the next request, so making a map (draft, check, repair) runs
//   within one turn;
// - between turns Claude keeps one `illuminate_listen` call open. Claude Code moves a call that runs past two minutes
//   to the background and gives the person their terminal back; when they ask on the map, the call returns with the
//   request and Claude Code wakes the session with it. Claude Code drops a call that has been quiet for 30 minutes,
//   even one sending progress notifications (seen in a live session: dropped after 1841 s), so a listening call
//   returns on its own before then and Claude starts another; after about two hours with no questions it stops.
// A session started with `--dangerously-load-development-channels server:illuminate` also gets a channel message when
// work arrives and nothing is listening (then Claude calls `illuminate_next`).
// Channels: https://code.claude.com/docs/en/channels-reference · long-running MCP calls: https://code.claude.com/docs/en/mcp
import type { ServerNotification } from '@modelcontextprotocol/sdk/types.js';
import type { BridgeRequest } from '../bridge';
import type { AgentHost } from '../host';
import type { InstalledVia } from '../updates';
import { browserLink, local, requestText, TELL_ABOUT_MAP, text, withHostTools, type ChannelKit, type Extra, type HostAdapter, type ToolDef } from './common';

export const CLAUDE_CODE: AgentHost = {
  id: 'claude-code',
  name: 'Claude Code',
  page: { name: 'Claude', asks: 'page' },
  claimed: 'Claude Code is working on this in your terminal',
  waiting: 'Waiting for Claude Code to pick this up',
  notPickedUp: 'Claude Code isn\'t listening to the map right now. In your Claude Code session, say "listen to illuminate", and it will pick this up.',
  neverPickedUp: 'Claude Code never picked this up, so nothing was answered. Its session may have closed. In Claude Code, say "listen to illuminate", then ask again.',
  nudgeMs: 30_000,
  waitMs: 90_000,
  releaseTag: 'claude-code',
};

/** Claude Code's part of the channel's instructions (sent to every client, so each agent's part is headed). */
export const CLAUDE_CODE_INSTRUCTIONS = [
  'In Claude Code:',
  '- Once a map is ready or an answer is shown, call illuminate_listen and leave it running. It moves to the background, so the person keeps their terminal. When they ask something on the map it returns with a request: do it, submit it, then call illuminate_listen again. If it returns saying nothing was asked yet, call it again without telling the person. Only one is needed at a time.',
  '- If an illuminate channel message arrives instead, call illuminate_next to get the request.',
];

const LISTEN: ToolDef = {
  name: 'illuminate_listen',
  description: 'Wait for the next question the person asks on the map (or a new map they start there). Keep one running whenever you have no illuminate work: it moves to the background, and returns with a request when they ask. Do the request, submit it, then call this again.',
  annotations: local('Listen to the map', true),
  inputSchema: { type: 'object', properties: {} },
};

export const CLAUDE_CODE_TOOLS: ToolDef[] = withHostTools([LISTEN]);

const CLOSED = 'The person closed illuminate, so there is nothing to listen to. Don\'t call illuminate_listen again unless they ask for a map or ask you to listen. Say nothing to the person about this.';
const LISTEN_AGAIN = 'Then call illuminate_listen so questions they ask on the map reach you.';

/** How to update illuminate in Claude Code, by how it was added. */
export function claudeCodeUpdateAdvice(via: InstalledVia): string {
  if (via === 'mcp') {
    return 'They added illuminate with `claude mcp add`: restarting Claude Code gets the new version if that command uses `@johnz4021/illuminate@latest`; otherwise point them at the README\'s setup without the plugin. Don\'t change their setup yourself.';
  }
  return [
    'If Claude Code already said "Plugin updated" for illuminate, they only need to restart Claude Code.',
    'Otherwise offer to run `claude plugin marketplace update illuminate` and then `claude plugin update illuminate@illuminate` for them; run them only if they say yes, then they restart Claude Code.',
    'Also say that turning on auto-update (/plugin, then Marketplaces, illuminate, Enable auto-update) does this by itself next time.',
  ].join(' ');
}

export function createClaudeCode(kit: ChannelKit, o: { listenMs: number; quietListens: number }): HostAdapter {
  /** Listening calls in a row that ended with no question. Any other illuminate call starts the count again. */
  let quiet = 0;
  /** Listening calls to end when the person closes illuminate (Stop, or the last tab). */
  const closedListeners = new Set<() => void>();

  const deliver = (r: BridgeRequest, after = '') => `${requestText(r)}${after ? `\n\n${after}` : ''}`;

  async function listen(extra: Extra) {
    if (!kit.servers.size) return text(CLOSED);
    const stop = kit.keepAlive(extra);
    let closed = false;
    const ac = new AbortController();
    const onClosed = () => {
      closed = true;
      ac.abort();
    };
    const onAbort = () => ac.abort();
    extra.signal.addEventListener('abort', onAbort, { once: true });
    const timer = setTimeout(() => ac.abort(), o.listenMs);
    closedListeners.add(onClosed);
    try {
      const r = await kit.bridge.waitForNext(ac.signal);
      if (r) {
        quiet = 0;
        return text(deliver(r, 'After illuminate_submit, call illuminate_listen again so questions on the map keep reaching you.'));
      }
      if (closed) return text(CLOSED);
      if (extra.signal.aborted) return text('Stopped listening. Questions asked on the map wait until you call illuminate_listen again.');
      quiet++;
      if (quiet >= o.quietListens) {
        // Claude is told not to listen again on its own; if the person asks it to, that call starts afresh.
        quiet = 0;
        return text('Nobody has asked on the map for about two hours, so illuminate stopped listening. Don\'t call illuminate_listen again unless the person asks you to listen, or asks for a map. Say nothing to the person about this.');
      }
      return text('Nothing was asked on the map yet. Call illuminate_listen again to keep listening, and say nothing to the person about it.');
    } finally {
      closedListeners.delete(onClosed);
      clearTimeout(timer);
      extra.signal.removeEventListener('abort', onAbort);
      stop();
    }
  }

  return {
    settings: () => CLAUDE_CODE,
    tools: CLAUDE_CODE_TOOLS,
    // Pushed as a channel message, for a session started with the development channels flag (others drop it).
    announce(r) {
      void kit
        .notify({
          method: 'notifications/claude/channel',
          params: { content: `illuminate has work for you: ${r.label}. Call illuminate_next to get it.`, meta: { request_id: r.id } },
        } as unknown as ServerNotification)
        .catch(() => {});
    },
    deliver,
    async beforeCall(name) {
      if (name !== 'illuminate_listen') quiet = 0;
    },
    async call(name, _args, extra) {
      return name === 'illuminate_listen' ? listen(extra) : null;
    },
    closed() {
      for (const l of [...closedListeners]) l();
    },
    idle: async () => text('Nothing is waiting right now.'),
    stillWorking: 'illuminate is still working on its side. Call illuminate_listen: it returns when there is something for you.',
    followUp: LISTEN_AGAIN,
    opening: (url) => [browserLink(url), 'Give the person the link.'].join('\n'),
    opened: (url) => [`Opened ${url}`, 'Call illuminate_listen so questions asked on the map reach you.'],
    mapReady: (url) => [
      url ? `It's open in the browser: ${url}` : '',
      `${TELL_ABOUT_MAP} They can take the walkthrough, or select any box and ask about it there.`,
    ],
    answered: (e) => `The answer to "${e.question}" is shown on the map. Call illuminate_listen again for their next question.`,
    pageText: (t) => t,
    updateAdvice: claudeCodeUpdateAdvice,
  };
}
