// Show variations, in a box's bubble beside Draw what's inside: offered where the code guesses the box stands for several
// like things, then "is drawing its kinds", then Hide / Show variations, or a note when nothing was worth drawing.
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { KindsCard, kindsQuestion, type KindsShown } from '../src/variants';
import type { PageAgent, VariantCandidates } from '../src/types';

const page = { name: 'Claude', asks: 'page' } as PageAgent;
const guess: VariantCandidates = { names: ['growth', 'support', 'ops'], how: 'list' };
const card = (o: { guess?: VariantCandidates; shown?: KindsShown | null; drawing?: boolean; agent?: PageAgent } = {}) =>
  renderToStaticMarkup(createElement(KindsCard, { name: 'Agents do the work', guess: o.guess, shown: o.shown ?? null, drawing: !!o.drawing, busy: false, agent: o.agent ?? page, onPress: () => undefined, onAgain: () => undefined }));

describe('Show variations', () => {
  it('is offered where the code guesses several variations, saying how many it found', () => {
    expect(card({ guess })).toContain('≡ Show variations');
    expect(card({ guess })).toContain('3 found');
    expect(card()).toBe(''); // no guess, nothing drawn: no button
  });

  it('says Claude is drawing them, then shows or hides what was drawn', () => {
    expect(card({ guess, drawing: true })).toContain('Claude is drawing its variations…');
    expect(card({ guess, shown: { on: true, drew: true } })).toContain('Hide variations');
    expect(card({ guess, shown: { on: false, drew: true } })).toContain('Show variations');
    expect(card({ guess, shown: { on: true, drew: true } })).toContain('Ask again'); // Claude may draw them another way
    expect(card({ shown: { on: true, drew: true } })).toContain('Hide variations'); // on the first kind, standing in for the box
  });

  it('says so when the kinds barely differ and nothing was drawn', () => {
    expect(card({ guess, shown: { on: false, drew: false } })).toContain('Its variations barely differ, so nothing was drawn');
    expect(card({ guess, shown: { on: false, drew: false } })).toContain('Ask again');
  });

  it("says what to ask in the agent's chat when the page can't start work", () => {
    expect(card({ guess, agent: { name: 'Codex', asks: 'chat' } as PageAgent })).toContain(`ask in the Codex chat: “${kindsQuestion('Agents do the work').replaceAll('"', '&quot;')}”`);
  });
});
