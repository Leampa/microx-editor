/**
 * Step sequencer — data model.
 *
 * Self-contained module: no imports from src/core or src/midi. The host app
 * injects MIDI output and a clock (see engine.ts `SeqHost`), which is what makes
 * the sequencer reusable in other apps.
 *
 * See docs/step-sequencer-design.md for the architecture and roadmap.
 */

export interface SeqNote {
  /** 0..127 */
  note: number;
  /** 1..127 */
  velocity: number;
  /** length in steps; fractions allowed for sub-step gates */
  gate: number;
  /** micro-timing offset in fractions of a step (-0.5..0.5) — reserved for nudge */
  offset?: number;
}

export interface SeqPattern {
  /** 1..64 steps */
  length: number;
  /** steps per beat: 4 = 16ths (default), 2 = 8ths, 8 = 32ths */
  stepsPerBeat: number;
  /** step index → notes starting on that step (a step may hold a chord) */
  events: Record<number, SeqNote[]>;
}

export interface SeqState {
  pattern: SeqPattern;
  /** bpm, 20..300 */
  tempo: number;
  /** 0..75 (%), delays odd steps */
  swing: number;
}

export const SEQ_LIMITS = {
  maxSteps: 64,
  minTempo: 20,
  maxTempo: 300,
  maxSwing: 75,
} as const;

export function emptyPattern(length = 16, stepsPerBeat = 4): SeqPattern {
  return { length, stepsPerBeat, events: {} };
}

export function initialState(): SeqState {
  return { pattern: emptyPattern(), tempo: 120, swing: 0 };
}

/** Deep copy — the engine and UI must never share mutable note arrays with a stored copy. */
export function clonePattern(p: SeqPattern): SeqPattern {
  const events: Record<number, SeqNote[]> = {};
  for (const [k, list] of Object.entries(p.events)) {
    events[Number(k)] = list.map((n) => ({ ...n }));
  }
  return { length: p.length, stepsPerBeat: p.stepsPerBeat, events };
}

/** Drop events beyond the length and clamp fields into spec. */
export function normalizePattern(p: SeqPattern): SeqPattern {
  const length = Math.min(Math.max(Math.round(p.length) || 16, 1), SEQ_LIMITS.maxSteps);
  const stepsPerBeat = [1, 2, 4, 8].includes(p.stepsPerBeat) ? p.stepsPerBeat : 4;
  const events: Record<number, SeqNote[]> = {};
  for (const [k, list] of Object.entries(p.events)) {
    const step = Number(k);
    if (!Number.isInteger(step) || step < 0 || step >= length) continue;
    const notes = list
      .filter((n) => n.note >= 0 && n.note <= 127 && n.velocity >= 1 && n.velocity <= 127 && n.gate > 0)
      .map((n) => ({ ...n }));
    if (notes.length) events[step] = notes;
  }
  return { length, stepsPerBeat, events };
}

export function serializePattern(p: SeqPattern): string {
  return JSON.stringify({ v: 1, ...normalizePattern(p) });
}

export function parsePattern(json: string): SeqPattern | null {
  try {
    const raw = JSON.parse(json) as Partial<SeqPattern>;
    if (typeof raw !== 'object' || raw === null || typeof raw.length !== 'number') return null;
    return normalizePattern({
      length: raw.length,
      stepsPerBeat: raw.stepsPerBeat ?? 4,
      events: (raw.events as SeqPattern['events']) ?? {},
    });
  } catch {
    return null;
  }
}

/** Toggle/merge helpers shared by the grid UI and the recorder. */

export function notesAt(p: SeqPattern, step: number): SeqNote[] {
  return p.events[step] ?? [];
}

export function hasNote(p: SeqPattern, step: number, note: number): boolean {
  return (p.events[step] ?? []).some((n) => n.note === note);
}

export function addNote(p: SeqPattern, step: number, note: SeqNote): SeqPattern {
  const next = clonePattern(p);
  const list = next.events[step] ?? [];
  const existing = list.findIndex((n) => n.note === note.note);
  if (existing >= 0) list[existing] = { ...note };
  else list.push({ ...note });
  next.events[step] = list;
  return next;
}

export function removeNote(p: SeqPattern, step: number, note: number): SeqPattern {
  const next = clonePattern(p);
  const list = (next.events[step] ?? []).filter((n) => n.note !== note);
  if (list.length) next.events[step] = list;
  else delete next.events[step];
  return next;
}
