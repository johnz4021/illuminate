// Which version of a map is on show, and how each box and arrow looks in it. A map of a change shows the code before,
// after, or both; a map with a proposal shows the code now, with the change (or one of its options), or both (plan.ts).
// What isn't part of the version shown stays as a shadow, so the map keeps its shape. The page (graph.tsx) and the
// export (export.ts) both draw from these, so a picture of a version is what the page shows for it.
import { planGhost, planLabel, planMarks, planViews, type Plan } from './plan';
import type { CheckReport, CodeMap } from './types';

export type When = 'both' | 'before' | 'after';
export type Change = 'added' | 'changed' | 'removed';
/**
 * Not in the version shown: added after it (`later`), removed before it (`gone`), a proposal's shadow (plan.ts), or on a
 * way through switched off in the key (`off`).
 */
export type Ghost = 'later' | 'gone' | 'unbuilt' | 'other' | 'dropped' | 'off';
/** A proposal as drawn; `quiet` when it is shown as part of the code with the change made (drawn solid, plain badge). */
export type Proposed = { kind: 'add' | 'change' | 'remove'; state: 'pending' | 'done'; quiet?: boolean };

/**
 * A version a map can be shown in: on a map of a change, `when`; on a map with a proposal, `plan`. `off`: ways through
 * switched off in the key, drawn as shadows.
 */
export type Version = { when: When; plan: Plan; off?: readonly string[] };
export type VersionChoice = { id: string; version: Version; label: string; title: string };

/** Whether a map compares the code with a commit. */
export const compares = (report: CheckReport | null): boolean => !!report?.since?.commit;

/** The versions of a proposal this map can show (none when nothing is still proposed). */
export function plansOf(map: CodeMap, report: CheckReport | null): Plan[] {
  return planViews(map, (kind, id) => (kind === 'node' ? report?.nodes[id] : report?.edges[id])?.proposal?.state === 'pending');
}

/**
 * The versions a map can be pictured in, in the order its switch offers them: Before / After / Both on a map of a
 * change, the proposal's versions on a map with one, none otherwise.
 */
export function versionsOf(map: CodeMap, report: CheckReport | null): VersionChoice[] {
  if (compares(report)) {
    const at = report!.since!.commit!.slice(0, 7);
    return [
      { id: 'before', version: { when: 'before', plan: 'both' }, label: 'Before', title: `The code as it was at ${at}` },
      { id: 'after', version: { when: 'after', plan: 'both' }, label: 'After', title: 'The code as it is now' },
      { id: 'both', version: { when: 'both', plan: 'both' }, label: 'Both', title: `What changed since ${at}` },
    ];
  }
  return plansOf(map, report).map((plan) => {
    const l = planLabel(plan);
    return { id: plan, version: { when: 'both', plan }, label: l.label, title: l.heading };
  });
}

/** How each box and arrow of a map looks in a version: its shadow, its proposal's look and its change mark, if any. */
export function marksIn(map: CodeMap, report: CheckReport | null, version: Version) {
  const when: When = compares(report) ? version.when : 'both';
  const plans = plansOf(map, report);
  const plan: Plan = plans.includes(version.plan) ? version.plan : 'both';
  const changeOf = (id: string): Change | null => report?.nodes[id]?.change?.kind ?? report?.edges[id]?.change?.kind ?? null;
  /** The way through a box or arrow is on, for a proposal's options: an arrow's own, or a box's at its end. */
  const wayOf = (id: string): string | null => {
    const n = map.nodes.find((x) => x.id === id);
    if (n) return n.branch ?? null;
    const e = map.edges.find((x) => x.id === id);
    const end = (nid: string | undefined) => map.nodes.find((x) => x.id === nid)?.branch;
    return e?.branch ?? end(e?.to) ?? end(e?.from) ?? null;
  };
  const proposalOf = (id: string) => report?.nodes[id]?.proposal ?? report?.edges[id]?.proposal ?? null;
  const off = new Set(version.off ?? []);
  const switchedOff = (id: string): Ghost | null => {
    const way = off.size ? wayOf(id) : null;
    return way && off.has(way) ? 'off' : null;
  };
  return {
    when,
    plan,
    changeOf,
    proposalOf,
    wayOf,
    /** A proposal's look, unless the version shown leaves it out (as the code is now, or another option). */
    proposal: (id: string): Proposed | null => {
      const pr = proposalOf(id);
      return pr && planMarks(plan, pr, wayOf(id)) ? { ...pr, quiet: plan !== 'both' } : null;
    },
    /** What isn't part of the version shown stays on the map as a shadow. */
    ghost: (id: string): Ghost | null => (when === 'before' && changeOf(id) === 'added' ? 'later' : when === 'after' && changeOf(id) === 'removed' ? 'gone' : planGhost(plan, proposalOf(id), wayOf(id)) ?? switchedOff(id)),
    /** In a single version nothing is "added" or "removed": it is simply there, or a shadow. What changed keeps its mark. */
    drawnAs: (kind: Change | null): Change | null => (when === 'both' || kind === 'changed' ? kind : null),
  };
}

/** What a version is called under a picture of it, so a picture pasted somewhere says which version it shows. */
export function captionOf(map: CodeMap, report: CheckReport | null, version: Version): string | null {
  const choice = versionsOf(map, report).find((v) => v.version.when === version.when && v.version.plan === version.plan);
  if (!choice) return null;
  if (compares(report)) return `${choice.label}: ${choice.title}`;
  const plan = choice.version.plan;
  return plan === 'now' ? 'Now: the code as it is' : plan === 'proposed' ? 'With the change' : plan === 'both' ? 'Both: the change drawn on top of the code' : `With ${plan.slice('option:'.length)}`;
}
