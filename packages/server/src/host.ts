// Which coding agent is doing illuminate's model work through the channel. Claude Code and Codex both start
// `illume channel` as an MCP server; how each one works there lives in its own file under `hosts/`
// (claude-code.ts, codex.ts), and this is the one place that tells them apart.
// Codex's MCP client names itself "codex-mcp-client" in the initialize request (openai/codex, `codex-rs`).
import { CLAUDE_CODE } from './hosts/claude-code';
import { CODEX, CODEX_CLIENT } from './hosts/codex';
import type { PageAgent } from './server';

export { CLAUDE_CODE, CODEX, CODEX_CLIENT };

export type HostId = 'claude-code' | 'codex';

/** What the bridge and the map page are told about the agent. */
export type AgentHost = {
  id: HostId;
  /** The agent's name, as the person knows it. */
  name: string;
  /** What the map page is told: who is working, and where questions are asked. */
  page: PageAgent;
  /** Progress on the map once the agent has picked a request up. */
  claimed: string;
  /** Progress on the map while a request waits for the agent. */
  waiting: string;
  /** Said on the map when a request has waited `nudgeMs` with nobody picking it up. */
  notPickedUp: string;
  /** The error once nobody picked a request up at all. */
  neverPickedUp: string;
  /** How long a request waits unclaimed before the map says `notPickedUp`. */
  nudgeMs: number;
  /** How long a tool call waits for what comes next before handing the turn back. */
  waitMs: number;
  /** The npm tag a release for this agent's plugin only is published under (`npm publish --tag`). */
  releaseTag: string;
};

/** Which agent is behind an MCP client, from the client info it sent when it connected (Claude Code until then). */
export function hostIdOf(client: { name?: string } | undefined): HostId {
  return client?.name === CODEX_CLIENT ? 'codex' : 'claude-code';
}

/** The agent's settings, before anything about this connection (a paired Codex chat) changes them. */
export function hostOf(client: { name?: string } | undefined): AgentHost {
  return hostIdOf(client) === 'codex' ? CODEX : CLAUDE_CODE;
}
