// What the model must return, as JSON Schema for structured output. Derived from the map format's zod schemas, so the
// two can't drift. Output is still validated with zod (and the map with `parseMap`) after it comes back.
import { z } from 'zod';
import { Absence, Area, Branch, CodeMap, Edge, Evidence, Node, Proposal, Screen } from '@illuminate/core';

/** Keywords some structured-output validators reject; zod and `parseMap` enforce them after the fact anyway. */
const STRIP = new Set(['$schema', '$id', 'pattern', 'default', 'format']);

function sanitize(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sanitize);
  if (!value || typeof value !== 'object') return value;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value)) if (!STRIP.has(k)) out[k] = sanitize(v);
  return out;
}

export function toSchema(schema: z.ZodType): Record<string, unknown> {
  return sanitize(z.toJSONSchema(schema, { io: 'input' })) as Record<string, unknown>;
}

export const RawFix = z.object({
  summary: z.string().min(1).max(600),
  /** Exact-text replacements: `find` is copied from the file and occurs exactly once. */
  edits: z.array(z.object({ file: z.string().min(1), find: z.string().min(1), replace: z.string() })).max(12).default([]),
  creates: z.array(z.object({ file: z.string().min(1), content: z.string() })).max(6).default([]),
  /** The connection the fix creates between two boxes; `evidenceText` must appear in the new code. */
  connects: z
    .object({ from: z.string(), to: z.string(), label: z.string().min(1).max(60), evidenceFile: z.string().min(1), evidenceText: z.string().min(1).max(200) })
    .optional(),
});

/**
 * A line of code an answer points at: a citation like any other (`text` is on that line), with what the answer says
 * about it. The checker decides whether it is shown.
 */
export const RawNote = Evidence.extend({ note: z.string().min(1).max(300) });

/**
 * A box as Claude writes it: the map format's node, but only the plain explanation. The format still allows `how` and
 * `code` (older maps have them), but the map shows the code itself, so Claude isn't asked for them.
 */
const WrittenNode = Node.extend({ explain: z.object({ concept: z.string() }).partial().optional() });

/** The map as Claude writes it (see `WrittenNode`); read back with `parseMap` against the full format. */
const WrittenMap = CodeMap.extend({ nodes: z.array(WrittenNode).min(1) });

export const RawAnswer = z.object({
  /** The answer, as short Markdown shaped to the question (see `ANSWER_STYLE`). The map does the explaining; this says what's lit. */
  concept: z.string().min(1),
  /** Ids of the boxes, arrows and missing connections the answer relies on. */
  refs: z.array(z.string()).default([]),
  /** New things found while exploring, with evidence, same rules as the map. */
  add: z
    .object({ areas: z.array(Area).optional(), nodes: z.array(WrittenNode).optional(), edges: z.array(Edge).optional(), absences: z.array(Absence).optional() })
    .optional(),
  moves: z.object({ focus: z.string().optional(), highlight: z.array(z.string()).optional() }).optional(),
  /** Lines of code the answer points at, each with a note, when the question is about what the code itself says. */
  notes: z.array(RawNote).max(8).optional(),
  /** Pictures of the screen for boxes on the map (existing ones, or ones in `add`), when the question is about what the person sees. */
  screens: z.array(z.object({ node: z.string(), screen: Screen })).max(4).optional(),
  /** Boxes or arrows already on the map that a suggested change would alter or remove (new ones go in `add`, marked there). */
  propose: z.array(z.object({ id: z.string(), proposed: Proposal })).max(12).optional(),
  /**
   * Boxes and arrows already on the map that a way through this answer draws passes through, with that way's name (new
   * ones carry their own `branch`). Drawing only, like `branch`: the checker ignores it, and hiding the answer undoes it.
   */
  ways: z.array(z.object({ id: z.string(), branch: Branch })).max(24).optional(),
  /**
   * A box on the map shown as the several like things it stands for, in its place: `into` names the boxes in `add` (one
   * per kind) that take its place while the answer is shown. Drawing only; the boxes and their arrows are checked.
   */
  split: z.object({ box: z.string(), into: z.array(z.string()).min(2).max(8) }).optional(),
  fix: RawFix.optional(),
  /** Whether Claude read any code for this answer (only labels the reply: "From the map" or "Looked in the code"). */
  readCode: z.boolean().optional(),
  /**
   * A map of its own, suggested under the answer (never instead of it): for a different part of the app, or the whole
   * inside of one box or area on this map (`box`, `area`). The code decides what it becomes: Go inside when the box or
   * area can open, else the offer of a new map, or of a saved one (`existingMap`) that already covers it.
   */
  suggest: z
    .object({
      question: z.string().min(1).max(300),
      /** A name for it, a few words, shown on its button. */
      title: z.string().min(1).max(60).optional(),
      box: z.string().optional(),
      area: z.string().optional(),
      /** Boxes on this map a new map would start from, lead on from, or go deeper into: the two maps link to each other there. */
      near: z.array(z.string()).max(6).optional(),
      existingMap: z.string().optional(),
      kind: z.enum(['flow', 'journey', 'timeline']).optional(),
    })
    .optional(),
});

/** A repair round's changes: corrected or new items (complete, keyed by id) and ids to drop. Applied with `patchMap`. */
export const RawMapPatch = z.object({
  areas: z.array(Area).default([]),
  nodes: z.array(WrittenNode).default([]),
  edges: z.array(Edge).default([]),
  absences: z.array(Absence).default([]),
  remove: z.array(z.string()).default([]),
});

export type RawFix = z.output<typeof RawFix>;
export type RawAnswer = z.output<typeof RawAnswer>;

export const MAP_SCHEMA = toSchema(WrittenMap);
export const MAP_PATCH_SCHEMA = toSchema(RawMapPatch);
export const ANSWER_SCHEMA = toSchema(RawAnswer);

/** The zod schema behind each output schema, to validate output that didn't come through structured output (the channel). */
const VALIDATORS = new Map<Record<string, unknown>, z.ZodType>([
  [MAP_SCHEMA, WrittenMap],
  [MAP_PATCH_SCHEMA, RawMapPatch],
  [ANSWER_SCHEMA, RawAnswer],
]);
export const validatorFor = (schema: Record<string, unknown>): z.ZodType | null => VALIDATORS.get(schema) ?? null;
