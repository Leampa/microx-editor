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
  /** true → the grid shows the drum-kit row map (populated keys + names) instead of the chromatic piano */
  drums?: boolean;
  /** step index → notes starting on that step */
  events: Record<number, SeqNote[]>;
}

/** one step of the song-mode chain: play THIS SET of lanes together for N loops, then move on.
 *  Multi-lane blocks merge their lanes (per-lane channel stamps still apply). */
export interface SeqChainBlock {
  /** indices into SeqSong.lanes — the lanes that sound together during this step.
   *  An empty set is a legal rest: the section stays silent for its repeats. */
  lanes: number[];
  /** how many times this step's loop plays before advancing (1..64) — belongs to the step, not the lane */
  repeats: number;
  /** optional user label (section name like "intro" / "verse") */
  name?: string;
}

/** multi-lane song: the lanes are parallel note maps over one shared loop.
 *  mode 'layers' (default): all audible lanes play together.
 *  mode 'song': the chain plays one lane at a time, each for its repeat count, then loops. */
export interface SeqSong {
  /** 1..64 steps */
  length: number;
  /** steps per beat: 4 = 16ths (default), 2 = 8ths, 8 = 32ths */
  stepsPerBeat: number;
  lanes: SeqLane[];
  /** optional transport metadata stored in song files (bpm, 20..300) */
  tempo?: number;
  /** optional transport metadata stored in song files (percent, 0..75) */
  swing?: number;
  mode?: 'layers' | 'song';
  /** ordered playback list for song mode — empty chain falls back to layers behavior */
  chain?: SeqChainBlock[];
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

/** merge the given lanes into one pattern — per-lane channel overrides stamp each note */
export function mergeLanes(song: SeqSong, idxs: number[]): SeqPattern {
  const events: Record<number, SeqNote[]> = {};
  for (const i of idxs) {
    const lane = song.lanes[i];
    if (!lane) continue;
    for (const [k, list] of Object.entries(lane.events)) {
      const step = Number(k);
      const stamped = list.map((n) => (lane.ch != null ? { ...n, ch: lane.ch } : n));
      events[step] = [...(events[step] ?? []), ...stamped];
    }
  }
  return { length: song.length, stepsPerBeat: song.stepsPerBeat, events };
}

/** merge the audible lanes into the single pattern the engine plays; lane channels stamp each note */
export function mergeSong(song: SeqSong): SeqPattern {
  const anySolo = song.lanes.some((l) => l.solo);
  return mergeLanes(song, song.lanes.map((l, i) => ({ l, i })).filter(({ l }) => laneAudible(l, anySolo)).map(({ i }) => i));
}

/** what a song-mode chain step sounds like: its lanes merged (mute/solo do not apply in song mode) */
export function chainBlockPattern(song: SeqSong, block: SeqChainBlock): SeqPattern {
  return mergeLanes(song, block.lanes);
}

/** Lane events are valid through the sequencer's maximum length even when the current
 *  loop is shorter. Unlike normalizePattern, this deliberately preserves notes beyond
 *  the active length: shrinking 64→32 must hide steps 32+, not destroy them, because
 *  number-input editing passes through intermediate values and users often revert. */
function normalizeLaneEvents(raw: SeqPattern['events']): SeqLane['events'] {
  const events: SeqLane['events'] = {};
  for (const [k, list] of Object.entries(raw ?? {})) {
    const step = Number(k);
    if (!Number.isInteger(step) || step < 0 || step >= SEQ_LIMITS.maxSteps) continue;
    const notes = list
      .filter((n) => n.note >= 0 && n.note <= 127 && n.velocity >= 1 && n.velocity <= 127 && n.gate > 0)
      .map((n) => ({ ...n }));
    if (notes.length) events[step] = notes;
  }
  return events;
}

/** normalize a song: loop shape + every lane's events inside the maximum editable range */
export function normalizeSong(song: SeqSong): SeqSong {
  const length = Math.min(Math.max(Math.round(song.length) || 16, 1), SEQ_LIMITS.maxSteps);
  const stepsPerBeat = [1, 2, 4, 8].includes(song.stepsPerBeat) ? song.stepsPerBeat : 4;
  const laneCount = Array.isArray(song.lanes) ? song.lanes.length : 0;
  const chain = (Array.isArray(song.chain) ? song.chain : [])
    .map((b) => {
      // v2 compat: single-lane blocks {lane, repeats} migrate to {lanes:[lane], repeats}
      const rawLanes = Array.isArray(b?.lanes) ? b.lanes : b && 'lane' in (b as object) ? [(b as unknown as { lane: number }).lane] : [];
      const lanes = [...new Set(rawLanes.map((x) => Math.round(x)))].filter((x) => x >= 0 && x < laneCount);
      const name = typeof b?.name === 'string' && b.name.trim() ? b.name.trim().slice(0, 16) : undefined;
      return { lanes, repeats: Math.min(Math.max(Math.round(b?.repeats ?? 1) || 1, 1), 64), name };
    });
  const lanes = (Array.isArray(song.lanes) ? song.lanes : [])
    .slice(0, SEQ_MAX_LANES)
    .map((l, i) => {
      const lane: SeqLane = {
        name: typeof l?.name === 'string' && l.name ? l.name : LANE_NAMES[i] ?? `L${i + 1}`,
        events: normalizeLaneEvents((l?.events as SeqPattern['events']) ?? {}),
      };
      if (l?.muted) lane.muted = true;
      if (l?.solo) lane.solo = true;
      if (l?.ch != null && l.ch >= 0 && l.ch <= 15) lane.ch = l.ch;
      if (l?.drums) lane.drums = true;
      return lane;
    });
  if (!lanes.length) lanes.push(emptyLane('A'));
  const out: SeqSong = { length, stepsPerBeat, lanes };
  if (typeof song.tempo === 'number' && Number.isFinite(song.tempo)) out.tempo = Math.min(Math.max(song.tempo, SEQ_LIMITS.minTempo), SEQ_LIMITS.maxTempo);
  if (typeof song.swing === 'number' && Number.isFinite(song.swing)) out.swing = Math.min(Math.max(song.swing, 0), SEQ_LIMITS.maxSwing);
  if (song.mode === 'song') out.mode = 'song';
  if (chain.length) out.chain = chain;
  return out;
}

/* ---- song-mode chain playback (pure — the component and tests share it) --------------------- */

export interface ChainPos {
  /** index into the chain */
  entry: number;
  /** loops of the current entry left to play, including the current one */
  barsLeft: number;
}

/** start of a chain run: first entry, all its repeats pending */
export function chainStart(chain: SeqChainBlock[]): ChainPos | null {
  return chain.length ? { entry: 0, barsLeft: chain[0]!.repeats } : null;
}

/** position staged while the transport is stopped or paused; pause keeps the
 * current section position, stop restages the cue (or the chain start) */
export function chainStagePosition(chain: SeqChainBlock[], current: ChainPos | null, paused: boolean, cue: number | null): ChainPos | null {
  if (paused && current) return current;
  if (cue != null && cue >= 0 && cue < chain.length && chain[cue]) return { entry: cue, barsLeft: chain[cue]!.repeats };
  return chainStart(chain);
}

/**
 * Called when a full loop of the current entry has played (a new bar boundary is emitted).
 * Consumes one repeat; when the entry is exhausted it advances — wrapping at the end,
 * so the chain itself is an infinite loop.
 */
export function chainAdvance(chain: SeqChainBlock[], pos: ChainPos): ChainPos {
  const barsLeft = pos.barsLeft - 1;
  if (barsLeft > 0) return { ...pos, barsLeft };
  const entry = (pos.entry + 1) % chain.length;
  return { entry, barsLeft: chain[entry]!.repeats };
}

/** song file format v3; parseSong also reads v2 lane files and v1 single-map files */
export function serializeSong(song: SeqSong): string {
  const s = normalizeSong(song);
  return JSON.stringify({ v: 3, length: s.length, stepsPerBeat: s.stepsPerBeat, tempo: s.tempo, swing: s.swing, lanes: s.lanes, mode: s.mode, chain: s.chain });
}

export function parseSong(json: string): SeqSong | null {
  try {
    const raw = JSON.parse(json) as { v?: number; length?: number; stepsPerBeat?: number; tempo?: number; swing?: number; lanes?: SeqLane[]; events?: SeqPattern['events']; mode?: SeqSong['mode']; chain?: SeqChainBlock[] };
    if (typeof raw !== 'object' || raw === null || typeof raw.length !== 'number') return null;
    if (Array.isArray(raw.lanes)) {
      return normalizeSong({ length: raw.length, stepsPerBeat: raw.stepsPerBeat ?? 4, tempo: raw.tempo, swing: raw.swing, lanes: raw.lanes, mode: raw.mode as SeqSong['mode'], chain: raw.chain as SeqSong['chain'] });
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


/** Parse a slots object defensively: only string-valued own entries of a plain object survive. */
export function parseSlots(raw: string | null): Record<string, string> {
  if (!raw) return {};
  try {
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return {};
    const out: Record<string, string> = {};
    for (const [key, value] of Object.entries(parsed as Record<string, unknown>)) {
      if (key !== '__proto__' && typeof value === 'string') out[key] = value;
    }
    return out;
  } catch {
    return {};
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
