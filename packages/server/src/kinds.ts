// The kinds of map, and what a person's own words say about the one they want. Claude picks the kind of a map it offers
// (a new map, or the inside of a box or area); when their question names one, or asks for a new map, that is read
// here, by code, and wins. People aren't asked to choose: the card says in plain words what will be drawn, and they
// steer it by asking ("show it as what the user sees").
import type { CodeMap } from '@illuminate/core';

export const MAP_KINDS = ['flow', 'journey', 'timeline'] as const;
/** `flow`: the usual map of steps across areas. `journey`: what a person sees and does. `timeline`: parties taking turns. */
export type MapKind = (typeof MAP_KINDS)[number];

const NAMED: readonly [MapKind, RegExp][] = [
  ['journey', /\b(user|ux|customer)[ -]?(journey|flow)s?\b|\bjourneys?\b|\bscreen[ -]by[ -]screen\b|\bux (diagram|map|graph)\b/i],
  ['timeline', /\btimelines?\b|\bsequence diagrams?\b|\bwho (talks|calls) (to )?whom\b/i],
  ['flow', /\bflow ?charts?\b|\b(data|control|code|backend) flow\b/i],
];

/** The kind of map their words name, if they name one ("as a journey", "a timeline of…"); null when they don't. */
export function namedKind(question: string): MapKind | null {
  for (const [kind, re] of NAMED) if (re.test(question)) return kind;
  return null;
}

/** Whether their words ask for a map of its own ("a new map", "a separate graph", "map it on its own"). */
export function asksForNewMap(question: string): boolean {
  return /\b(new|separate|another|fresh|its own|own)\s+(map|graph|diagram|chart)\b|\b(map|graph|diagram) of its own\b/i.test(question);
}

/** The kind a map is drawn as. */
export function kindOf(map: Pick<CodeMap, 'view'>): MapKind {
  return map.view === 'journey' ? 'journey' : map.view === 'timeline' ? 'timeline' : 'flow';
}

/** What the map maker is told when the kind of map is settled: what their question asked for, or what fit it best. */
export function kindSection(kind: MapKind): string[] {
  const how: Record<MapKind, string> = {
    flow: 'the usual map: steps across areas, in the order things happen, with no `view`. Not a journey or a timeline.',
    journey: 'a journey: set `"view": "journey"` and follow the journey rules below (what the person sees and does, screen by screen).',
    timeline: 'a timeline: set `"view": "timeline"` and follow the timeline rules below (one lane per party, in the order they take turns).',
  };
  return ['## The kind of map', `Draw this as ${how[kind]} It is what their question asked for, or what was judged to answer it best when it was offered to them, and they were told it would look like this.`];
}
