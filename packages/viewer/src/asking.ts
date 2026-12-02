// Where a question about the map is asked: in the map's own question box, or in the agent's chat (`asks`). An agent
// that takes questions in its chat (`sharesSelection`) is told what is selected here, so a question there is about it.
// The page never asks which agent it is: the server says what it needs to know.
import type { FixState, Sel } from './state';
import type { Answer, PageAgent } from './types';

export const DEFAULT_AGENT: PageAgent = { name: 'Claude', asks: 'page' };

/**
 * Once the server has said questions are taken on the page they stay there for this connection: an HTTP response sent
 * before the agent paired can arrive after the socket said so, and mustn't send questions back to the chat. The
 * page's own default (`DEFAULT_AGENT`, before the server has said anything) always gives way.
 */
export function updatedAgent(current: PageAgent, incoming?: PageAgent): PageAgent {
  return current !== DEFAULT_AGENT && current.asks === 'page' && incoming?.asks === 'chat' ? current : incoming ?? current;
}

export const asksInChat = (agent: PageAgent): boolean => agent.asks === 'chat';

/**
 * What the question box says in place of taking a question, when questions are asked in the agent's chat, and why,
 * when the person can change it (their agent is too old to be asked from the page).
 */
export function chatHint(agent: PageAgent, selected: number, step: string | null): { title: string; detail: string; why?: string } {
  return {
    title: `Ask in the ${agent.name} chat`,
    ...(agent.whyChat ? { why: agent.whyChat } : {}),
    detail: selected
      ? `${agent.name} will see what you selected here.`
      : step
        ? `${agent.name} will know you're on the step “${step}”.`
        : `${agent.name} will see what you select here.`,
  };
}

/** What the page tells illuminate about itself, or null when questions are only asked on the page. */
export function selectionReport(agent: PageAgent, selection: Sel, step: string | null): { selection: Sel; step: string | null } | null {
  return agent.sharesSelection || asksInChat(agent) ? { selection, step } : null;
}

/**
 * Whether an answer still needs the conversation beside the map when the reply is in the agent's chat (Codex): only
 * when there is something to do on the page, a fix to approve or undo, or the offer of a new map to take up.
 */
export function needsPage(a: Answer, fixes: Record<string, FixState>): boolean {
  if (a.offer?.status === 'pending') return true;
  const f = a.fix ? fixes[a.fix.id] : undefined;
  return !!f && (f.status === 'proposed' || f.status === 'applying' || f.status === 'failed' || (f.status === 'applied' && f.undoable));
}

/** The answers the conversation beside the map shows: all of them, or in the agent's chat only those needing the page. */
export function answersOnPage(agent: PageAgent, answers: Answer[], fixes: Record<string, FixState>): Answer[] {
  return asksInChat(agent) ? answers.filter((a) => needsPage(a, fixes)) : answers;
}
