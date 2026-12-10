// A box's variations: the several like things it stands for (its agents, its kinds of message), drawn on the map when
// the person presses Show variations in the box's bubble, beside Draw what's inside and working like it. ("Kinds" in the
// code.) Claude draws them as
// much as their differences call for (ways through, in the box's place, or nothing when they barely differ: the reply
// says so), and code checks what it draws. Afterwards the same place shows or hides what was drawn.
import { asksInChat } from './asking';
import type { PageAgent, VariantCandidates } from './types';

/** The question Show variations asks, about one box (shown in the conversation as what was asked). */
export const kindsQuestion = (name: string) => `What variations of "${name}" are there, and how do they differ?`;

/** What an earlier press drew for a box: whether it is shown now, and whether it drew anything at all. */
export type KindsShown = { on: boolean; drew: boolean };

/**
 * In a box's bubble: Show variations, for a box the code guesses stands for several like things; Claude drawing them; or,
 * once drawn, Hide variations / Show variations, and Ask again (when nothing was drawn, only Ask again). A box with no guess and nothing
 * drawn shows nothing. In an agent's chat
 * (the page can't start work itself) it says what to ask there.
 */
export function KindsCard({ name, guess, shown, drawing, busy, agent, onPress, onAgain }: {
  name: string;
  guess: VariantCandidates | undefined;
  shown: KindsShown | null;
  /** Claude is drawing this box's kinds now. */
  drawing: boolean;
  /** Something else is running on this map, so a question would be refused. */
  busy: boolean;
  agent: PageAgent;
  /** Ask for its kinds (again, when nothing was drawn), or show or hide what was drawn. */
  onPress: () => void;
  /** Ask for its kinds again, after something was drawn (Claude may draw them another way). */
  onAgain: () => void;
}) {
  let body;
  if (drawing) body = <div className="inside-making"><span className="pulse">{agent.name} is drawing its variations…</span></div>;
  else if (shown?.drew) {
    body = (
      <div className="kinds-drawn">
        <button className="suggest-btn" onClick={onPress} title={shown.on ? 'Put the step back as it was' : 'Draw its variations on the map again'}>≡ {shown.on ? 'Hide variations' : 'Show variations'}</button>
        {!asksInChat(agent) && <button className="link-btn small" disabled={busy} onClick={onAgain}>Ask again</button>}
      </div>
    );
  }
  else if (shown) {
    body = (
      <p className="muted small">
        Its variations barely differ, so nothing was drawn: the reply says why.{' '}
        {!asksInChat(agent) && <button className="link-btn small" disabled={busy} onClick={onPress}>Ask again</button>}
      </p>
    );
  }
  else if (!guess) return null;
  else if (asksInChat(agent)) body = <p className="muted small">To see its variations, ask in the {agent.name} chat: “{kindsQuestion(name)}”</p>;
  else {
    const found = `${guess.names.slice(0, 6).join(', ')}${guess.names.length > 6 ? ', …' : ''}`;
    body = (
      <button className="suggest-btn" disabled={busy} onClick={onPress} title={`The code picks between ${found}. ${agent.name} draws them as their differences call for, each checked against the code.`}>
        ≡ Show variations<span className="muted"> · {guess.names.length} found</span>
      </button>
    );
  }
  return <div className="inside-preview">{body}</div>;
}
