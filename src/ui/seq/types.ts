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
  /** per-lane MIDI channel override, stamped at merge time (0..15) — engine falls back to its own channel */
  ch?: number;
}

export interface SeqPattern {
  /** 1..64 steps */
  length: number;
  /** steps per beat: 4 = 16ths (default), 2 = 8ths, 8 = 32ths */
  stepsPerBeat: number;
  /** step index → notes starting on that step (a step may hold a chord) */
  events: Record<number, SeqNote[]>;
}

/** one note map inside a song — lanes share length/stepsPerBeat/tempo/swing, play together unless muted */
export interface SeqLane {
  name: string;
  muted?: boolean;
  solo?: boolean;
  /** MIDI channel 0..15 override — in COMBI mode each lane can drive a different timbre */
  ch?: number;
  /** step index → notes starting on that step */
  events: Record<number, SeqNote[]>;
}

/** multi-lane song: the lanes are parallel note maps over one shared loop */
export interface SeqSong {
  /** 1..64 steps */
  length: number;
  /** steps per beat: 4 = 16ths (default), 2 = 8ths, 8 = 32ths */
  stepsPerBeat: number;
  lanes: SeqLane[];
}

export const SEQ_MAX_LANES = 8;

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

/* ---- song (multi-lane) helpers -------------------------------------------------------------- */

export const LANE_NAMES = 'ABCDEFGH';

export function emptyLane(name: string): SeqLane {
  return { name, events: {} };
}

export function emptySong(length = 16, stepsPerBeat = 4): SeqSong {
  return { length, stepsPerBeat, lanes: [emptyLane('A')] };
}

/** single-lane view used by the editor/grid/recorder — shares the song's loop shape */
export function lanePattern(song: SeqSong, lane: SeqLane): SeqPattern {
  return { length: song.length, stepsPerBeat: song.stepsPerBeat, events: lane.events };
}

/** a lane is audible unless muted — and when any lane is soloed, only solo lanes are */
export function laneAudible(lane: SeqLane, anySolo: boolean): boolean {
  if (lane.muted) return false;
  return anySolo ? !!lane.solo : true;
}

/** merge the audible lanes into the single pattern the engine plays; lane channels stamp each note */
export function mergeSong(song: SeqSong): SeqPattern {
  const anySolo = song.lanes.some((l) => l.solo);
  const events: Record<number, SeqNote[]> = {};
  for (const lane of song.lanes) {
    if (!laneAudible(lane, anySolo)) continue;
    for (const [k, list] of Object.entries(lane.events)) {
      const step = Number(k);
      const stamped = list.map((n) => (lane.ch != null ? { ...n, ch: lane.ch } : n));
      events[step] = [...(events[step] ?? []), ...stamped];
    }
  }
  return { length: song.length, stepsPerBeat: song.stepsPerBeat, events };
}

/** normalize a song: loop shape + every lane's events inside it */
export function normalizeSong(song: SeqSong): SeqSong {
  const length = Math.min(Math.max(Math.round(song.length) || 16, 1), SEQ_LIMITS.maxSteps);
  const stepsPerBeat = [1, 2, 4, 8].includes(song.stepsPerBeat) ? song.stepsPerBeat : 4;
  const lanes = (Array.isArray(song.lanes) ? song.lanes : [])
    .slice(0, SEQ_MAX_LANES)
    .map((l, i) => {
      const lane: SeqLane = {
        name: typeof l?.name === 'string' && l.name ? l.name : LANE_NAMES[i] ?? `L${i + 1}`,
        events: normalizePattern({ length, stepsPerBeat, events: (l?.events as SeqPattern['events']) ?? {} }).events,
      };
      if (l?.muted) lane.muted = true;
      if (l?.solo) lane.solo = true;
      if (l?.ch != null && l.ch >= 0 && l.ch <= 15) lane.ch = l.ch;
      return lane;
    });
  if (!lanes.length) lanes.push(emptyLane('A'));
  return { length, stepsPerBeat, lanes };
}

/** song file format v2; parseSong also reads v1 single-map files (they become lane A) */
export function serializeSong(song: SeqSong): string {
  const s = normalizeSong(song);
  return JSON.stringify({ v: 2, length: s.length, stepsPerBeat: s.stepsPerBeat, lanes: s.lanes });
}

export function parseSong(json: string): SeqSong | null {
  try {
    const raw = JSON.parse(json) as { v?: number; length?: number; stepsPerBeat?: number; lanes?: SeqLane[]; events?: SeqPattern['events'] };
    if (typeof raw !== 'object' || raw === null || typeof raw.length !== 'number') return null;
    if (Array.isArray(raw.lanes)) {
      return normalizeSong({ length: raw.length, stepsPerBeat: raw.stepsPerBeat ?? 4, lanes: raw.lanes });
    }
    if (raw.events && typeof raw.events === 'object') {
      // v1 single-map migration
      return normalizeSong({ length: raw.length, stepsPerBeat: raw.stepsPerBeat ?? 4, lanes: [{ name: 'A', events: raw.events }] });
    }
    return null;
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
