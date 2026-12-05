/**
 * Arpeggio-pattern model: pure parser/serializer for the X50/microX arp pattern object
 * (Korg MIDI Implementation TABLE 8 — 320 bytes, 251 slots, no edit buffer).
 *
 * Layout: bytes 0-15 ASCII name; byte 16 bitfields (bits 0-1 OCTAVE MOTION, bits 2-3 TYPE,
 * bit 4 TONE MODE, bit 5 FIXED NOTE MODE — bits 6-7 undocumented); byte 17 LENGTH (1-48);
 * bytes 18-19 reserved; bytes 20-31 the twelve template tone note numbers;
 * bytes 32-319 forty-eight steps x 6 bytes: signed PITCH OFFSET (-48..48), GATE
 * (0 = Off, 1-100 percent, 101 = Legato), VELOCITY (1-127, 128 = Key), signed FLAM (-99..99),
 * TONE8-11 bitmask in the low nibble, TONE0-7 bitmask byte. Signed bytes are two's complement.
 *
 * Roundtrip is byte-exact for any input: encode starts from a copy of the raw bytes captured
 * at decode time, so undocumented bits (byte 16 bits 6-7, the high nibble of each TONE8-11
 * byte, reserved bytes 18-19, anything else) survive verbatim. No MIDI, no flash logic —
 * this module is pure data.
 */
import { toSigned, fromSigned } from './fields';
import { SysexError } from './sysex';
import { encodeName, NAME_LEN, type Patch } from './model';

export const ARP_PATCH_SIZE = 320;
export const ARP_STEP_COUNT = 48;
export const ARP_TONE_COUNT = 12;
export const ARP_STEP_SIZE = 6;
export const ARP_STEPS_OFFSET = 32;
export const ARP_TONES_OFFSET = 20;
export const ARP_LENGTH_OFFSET = 17;
export const ARP_FLAGS_OFFSET = 16;
export const ARP_RESERVED_OFFSET = 18;

/** Special values exactly as documented in the official table. */
export const GATE_OFF = 0;
export const GATE_LEGATO = 101;
export const VELOCITY_KEY = 128;
export const PITCH_MIN = -48, PITCH_MAX = 48;
export const FLAM_MIN = -99, FLAM_MAX = 99;
export const LENGTH_MIN = 1, LENGTH_MAX = 48;

/** Spec option labels (TABLE 8) — index is the stored value. */
export const ARP_TYPE_LABELS = ['As Played', 'As Played(Fill)', 'Running Up', 'Up&Down'] as const;
export const OCTAVE_MOTION_LABELS = ['Up', 'Down', 'Both', 'Parallel'] as const;
export const TONE_MODE_LABELS = ['Normal', 'Fixed Note'] as const;
export const FIXED_NOTE_MODE_LABELS = ['As Played', 'All Tones'] as const;

/** One sequencer step. `toneMask` bit t (0-11) selects template tone t. */
export interface ArpStep {
  /** signed semitone offset, documented -48..48 */
  pitch: number;
  /** 0 = Off, 1-100 = percent, 101 = Legato */
  gate: number;
  /** 1-127, or 128 = Key (use the played velocity) */
  velocity: number;
  /** signed timing offset, documented -99..99 */
  flam: number;
  /** 12-bit tone bitmask: bit 0 = tone 0 … bit 11 = tone 11 */
  toneMask: number;
}

export interface ArpPattern {
  /** decoded ASCII name, trailing spaces trimmed (re-encoded space-padded to 16) */
  name: string;
  /** bits 2-3 of byte 16: 0 As Played, 1 As Played(Fill), 2 Running Up, 3 Up&Down */
  type: number;
  /** bits 0-1 of byte 16: 0 Up, 1 Down, 2 Both, 3 Parallel */
  octaveMotion: number;
  /** bit 4 of byte 16: 0 Normal, 1 Fixed Note */
  toneMode: number;
  /** bit 5 of byte 16: 0 As Played, 1 All Tones */
  fixedNoteMode: number;
  /** documented 1-48; steps at index >= length do not play */
  length: number;
  /** the twelve template tone note numbers (0-127 documented) */
  tones: number[];
  /** all 48 steps — data beyond `length` is real data on the synth and is preserved */
  steps: ArpStep[];
  /** reserved bytes 18-19, verbatim */
  reserved: Uint8Array;
  /**
   * Original bytes as decoded — encode() copies them first so undocumented bits survive.
   * Absent on freshly constructed patterns (encode then starts from zeroes).
   */
  readonly raw?: Uint8Array;
}

// --- decode / encode --------------------------------------------------------------------------

const stepOffset = (s: number) => ARP_STEPS_OFFSET + s * ARP_STEP_SIZE;

function needSize(data: Uint8Array): void {
  if (data.length !== ARP_PATCH_SIZE) {
    throw new SysexError(`arp pattern needs exactly ${ARP_PATCH_SIZE} bytes, got ${data.length}`);
  }
}

/** Decode one 320-byte arp pattern buffer into a typed object. Throws SysexError on wrong size. */
export function decodeArp(data: Uint8Array): ArpPattern {
  needSize(data);
  let name = '';
  for (let i = 0; i < NAME_LEN; i++) {
    const c = data[i]!;
    name += c >= 0x20 && c < 0x7f ? String.fromCharCode(c) : '?';
  }
  const flags = data[ARP_FLAGS_OFFSET]!;
  const tones: number[] = [];
  for (let t = 0; t < ARP_TONE_COUNT; t++) tones.push(data[ARP_TONES_OFFSET + t]!);
  const steps: ArpStep[] = [];
  for (let s = 0; s < ARP_STEP_COUNT; s++) {
    const o = stepOffset(s);
    steps.push({
      pitch: toSigned(data[o]!, 8),
      gate: data[o + 1]!,
      velocity: data[o + 2]!,
      flam: toSigned(data[o + 3]!, 8),
      toneMask: ((data[o + 4]! & 0x0f) << 8) | data[o + 5]!,
    });
  }
  return {
    name: name.trimEnd(),
    type: (flags >> 2) & 3,
    octaveMotion: flags & 3,
    toneMode: (flags >> 4) & 1,
    fixedNoteMode: (flags >> 5) & 1,
    length: data[ARP_LENGTH_OFFSET]!,
    tones,
    steps,
    reserved: data.slice(ARP_RESERVED_OFFSET, ARP_RESERVED_OFFSET + 2),
    raw: data.slice(),
  };
}

function byteRange(value: number, min: number, max: number, what: string): void {
  if (!Number.isInteger(value) || value < min || value > max) {
    throw new RangeError(`${what}: ${value} cannot be encoded in its byte (needs ${min}..${max})`);
  }
}

/**
 * Serialise back to exactly 320 bytes. Starts from the raw capture when present, so every
 * undocumented bit is preserved; then writes all documented fields. Throws RangeError when a
 * value cannot physically fit its byte (or the name is not printable ASCII), and SysexError
 * for structurally wrong arrays.
 */
export function encodeArp(p: ArpPattern): Uint8Array {
  if (p.tones.length !== ARP_TONE_COUNT) throw new SysexError(`arp pattern needs ${ARP_TONE_COUNT} tones, got ${p.tones.length}`);
  if (p.steps.length !== ARP_STEP_COUNT) throw new SysexError(`arp pattern needs ${ARP_STEP_COUNT} steps, got ${p.steps.length}`);
  const out = p.raw && p.raw.length === ARP_PATCH_SIZE ? p.raw.slice() : new Uint8Array(ARP_PATCH_SIZE);

  out.set(encodeName(p.name), 0);
  byteRange(p.type, 0, 3, 'TYPE');
  byteRange(p.octaveMotion, 0, 3, 'OCTAVE MOTION');
  byteRange(p.toneMode, 0, 1, 'TONE MODE');
  byteRange(p.fixedNoteMode, 0, 1, 'FIXED NOTE MODE');
  // bits 6-7 of byte 16 are undocumented: preserved from raw, never written
  out[ARP_FLAGS_OFFSET] = (out[ARP_FLAGS_OFFSET]! & 0xc0) |
    ((p.type & 3) << 2) | (p.octaveMotion & 3) | ((p.toneMode & 1) << 4) | ((p.fixedNoteMode & 1) << 5);
  byteRange(p.length, 0, 0xff, 'LENGTH');
  out[ARP_LENGTH_OFFSET] = p.length;
  if (p.reserved.length === 2) out.set(p.reserved, ARP_RESERVED_OFFSET);

  for (let t = 0; t < ARP_TONE_COUNT; t++) {
    byteRange(p.tones[t]!, 0, 0xff, `TONE ${t} NOTE NO`);
    out[ARP_TONES_OFFSET + t] = p.tones[t]!;
  }
  for (let s = 0; s < ARP_STEP_COUNT; s++) {
    const st = p.steps[s]!;
    const o = stepOffset(s);
    byteRange(st.pitch, -128, 127, `step ${s + 1} PITCH OFFSET`);
    byteRange(st.gate, 0, 0xff, `step ${s + 1} GATE`);
    byteRange(st.velocity, 0, 0xff, `step ${s + 1} VELOCITY`);
    byteRange(st.flam, -128, 127, `step ${s + 1} FLAM`);
    byteRange(st.toneMask, 0, 0xfff, `step ${s + 1} tone mask`);
    out[o] = fromSigned(st.pitch, 8) & 0xff;
    out[o + 1] = st.gate;
    out[o + 2] = st.velocity;
    out[o + 3] = fromSigned(st.flam, 8) & 0xff;
    // high nibble of the TONE8-11 byte is undocumented: preserved from raw, never written
    out[o + 4] = (out[o + 4]! & 0xf0) | ((st.toneMask >> 8) & 0x0f);
    out[o + 5] = st.toneMask & 0xff;
  }
  return out;
}

/** Decode the arp pattern in a patch. Throws SysexError unless kind is `arpPattern`. */
export function arpFromPatch(patch: Patch): ArpPattern {
  if (patch.kind !== 'arpPattern') throw new SysexError(`cannot read an arp pattern out of a ${patch.kind} patch`);
  return decodeArp(patch.data);
}

/** A copy of `base` whose data is the encoded pattern (index/kind untouched). */
export function patchWithArp(base: Patch, pattern: ArpPattern): Patch {
  if (base.kind !== 'arpPattern') throw new SysexError(`cannot write an arp pattern into a ${base.kind} patch`);
  return { ...base, data: encodeArp(pattern) };
}

/** Deep copy. The raw capture is kept so the copy stays byte-faithful. */
export function cloneArp(p: ArpPattern): ArpPattern {
  return {
    ...p,
    tones: p.tones.slice(),
    steps: p.steps.map((s) => ({ ...s })),
    reserved: p.reserved.slice(),
    raw: p.raw?.slice(),
  };
}

// --- tone mask helpers ------------------------------------------------------------------------

/** Whether template tone t (0-11) sounds on this step. */
export const stepToneActive = (step: ArpStep, tone: number): boolean => ((step.toneMask >> tone) & 1) === 1;
export const maskHas = (mask: number, tone: number): boolean => ((mask >> tone) & 1) === 1;
export const maskSet = (mask: number, tone: number, on: boolean): number =>
  on ? mask | (1 << tone) : mask & ~(1 << tone);
export const maskFlip = (mask: number, tone: number): number => mask ^ (1 << tone);
/** Number of simultaneous tones (the step's polyphony). */
export function maskCount(mask: number): number {
  let n = 0;
  for (let t = 0; t < ARP_TONE_COUNT; t++) if ((mask >> t) & 1) n++;
  return n;
}

// --- program PATTERN NO. mapping ---------------------------------------------------------------

/**
 * Program byte 98 is not the user-pattern index directly. Documented choices are
 * Preset-0…4 followed by U000…U250: raw 0-4 select ROM presets, raw 5 selects U000.
 * Backup dumps contain only the 251 user patterns, so ROM presets have no offline grid object.
 */
export const arpUserIndexFromProgramValue = (raw: number): number | null => raw >= 5 && raw <= 255 ? raw - 5 : null;
export const arpProgramValueFromUserIndex = (index: number): number => {
  if (!Number.isInteger(index) || index < 0 || index > 250) throw new RangeError(`user arp index ${index} outside U000…U250`);
  return index + 5;
};
export const arpProgramValueLabel = (raw: number): string => raw >= 0 && raw <= 4 ? `Preset-${raw}` : `U${String(raw - 5).padStart(3, '0')}`;

// --- input-note → tone assignment --------------------------------------------------------------

/**
 * Documented TYPE behavior when a step references more tones than the number of input notes.
 * Returns the input-note index feeding a tone, or null when that tone cannot sound.
 * Examples from the manual for three input notes:
 * AsPlayed 0,1,2,rest · Fill 0,1,2,2 · RunningUp 0,1,2,0 · Up&Down 0,1,2,1.
 */
export function arpToneSourceIndex(tone: number, inputCount: number, type: number): number | null {
  if (inputCount <= 0 || tone < 0) return null;
  if (tone < inputCount) return tone;
  if (type === 1) return inputCount - 1; // As Played (Fill): repeat last/highest input
  if (type === 2) return tone % inputCount; // Running Up
  if (type === 3) {
    if (inputCount === 1) return 0;
    const period = inputCount * 2 - 2;
    const r = tone % period;
    return r < inputCount ? r : period - r;
  }
  return null; // As Played / unknown: unassigned tones do not sound
}


/** Input notes in the order the arpeggiator assigns them to T0..T11. */
export function orderedArpInputNotes(inputNotes: readonly number[], sort: boolean): number[] {
  return sort ? [...inputNotes].sort((a, b) => a - b) : [...inputNotes];
}

export interface ArpStepToneResolution {
  tone: number;
  /** the tone bit is selected in this step */
  selected: boolean;
  /** after tone selection, gate, input count, TYPE and Fixed Note trigger rules */
  audible: boolean;
  /** input-note index feeding this tone in Normal mode, when applicable */
  sourceIndex: number | null;
  /** pitch before this step's PITCH OFFSET */
  baseNote: number | null;
  /** baseNote + step PITCH OFFSET — the pitch generated in the base octave */
  note: number | null;
  reason: string;
}

/**
 * Resolve one step into concrete base-octave pitches for the currently held input notes.
 * This deliberately does not flatten the program-level OCTAVE expansion into the result:
 * Up/Down/Both spread octave copies over repeated playback and Parallel sounds them together,
 * so octave copies are a runtime layer around this base step rather than independent grid cells.
 */
export function resolveArpStep(
  pattern: ArpPattern,
  stepIndex: number,
  inputNotes: readonly number[],
  sort: boolean,
): ArpStepToneResolution[] {
  const step = pattern.steps[stepIndex];
  if (!step) throw new RangeError(`step ${stepIndex + 1} outside 1..${ARP_STEP_COUNT}`);
  const input = orderedArpInputNotes(inputNotes, sort);
  const out: ArpStepToneResolution[] = [];
  for (let tone = 0; tone < ARP_TONE_COUNT; tone += 1) {
    const selected = maskHas(step.toneMask, tone);
    let sourceIndex: number | null = null;
    let baseNote: number | null = null;
    let reason = '';
    if (!selected) reason = 'tone off';
    else if (step.gate === GATE_OFF) reason = 'gate Off';
    else if (!input.length) reason = 'no input notes';

    if (!reason && pattern.toneMode === 1) {
      if (pattern.fixedNoteMode === 0 && tone >= input.length) {
        reason = 'Trigger As Played: fewer input notes than this tone index';
      } else {
        baseNote = pattern.tones[tone]!;
      }
    } else if (!reason) {
      sourceIndex = arpToneSourceIndex(tone, input.length, pattern.type);
      if (sourceIndex == null) reason = `${ARP_TYPE_LABELS[pattern.type] ?? `type ${pattern.type}`}: tone has no input note`;
      else baseNote = input[sourceIndex] ?? null;
      if (baseNote == null && !reason) reason = 'input note missing';
    }

    const note = baseNote == null ? null : baseNote + step.pitch;
    out.push({
      tone,
      selected,
      audible: selected && !reason,
      sourceIndex,
      baseNote,
      note,
      reason: reason || 'sounds',
    });
  }
  return out;
}

/** Unique audible base-octave pitches of one step, in ascending pitch order. */
export function resolveArpStepNotes(
  pattern: ArpPattern,
  stepIndex: number,
  inputNotes: readonly number[],
  sort: boolean,
): number[] {
  return [...new Set(resolveArpStep(pattern, stepIndex, inputNotes, sort).filter((r) => r.audible && r.note != null).map((r) => r.note!))]
    .sort((a, b) => a - b);
}

// --- step predicates --------------------------------------------------------------------------

/** A step with no tones selected is a rest — nothing can sound regardless of gate. */
export const isStepEmpty = (step: ArpStep): boolean => step.toneMask === 0;
/** A step actually produces sound: tones selected and gate not Off. */
export const isStepAudible = (step: ArpStep): boolean => step.toneMask !== 0 && step.gate !== GATE_OFF;

// --- labels -----------------------------------------------------------------------------------

const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
/** MIDI note number to name, microX/Korg convention (0 = C-1, 60 = C4, 127 = G9). */
export function noteName(n: number): string {
  if (!Number.isInteger(n) || n < 0 || n > 127) return String(n);
  return `${NOTE_NAMES[n % 12]}${Math.floor(n / 12) - 1}`;
}

export function gateLabel(gate: number): string {
  if (gate === GATE_OFF) return 'Off';
  if (gate === GATE_LEGATO) return 'Legato';
  return `${gate}%`;
}
export function velocityLabel(velocity: number): string {
  return velocity === VELOCITY_KEY ? 'Key' : String(velocity);
}
export const arpTypeLabel = (v: number) => ARP_TYPE_LABELS[v] ?? `?${v}`;
export const octaveMotionLabel = (v: number) => OCTAVE_MOTION_LABELS[v] ?? `?${v}`;
export const toneModeLabel = (v: number) => TONE_MODE_LABELS[v] ?? `?${v}`;
export const fixedNoteModeLabel = (v: number) => FIXED_NOTE_MODE_LABELS[v] ?? `?${v}`;

// --- analysis ---------------------------------------------------------------------------------

export interface ArpStats {
  length: number;
  /** audible steps inside the pattern length */
  activeSteps: number;
  /** steps inside the length that sound nothing (no tones or gate Off) */
  restSteps: number;
  /** audible steps beyond the pattern length — dead data the synth keeps around */
  beyondLengthActive: number;
  /** activeSteps / length */
  density: number;
  /** bitmask of the tones used at least once inside the length */
  toneUseMask: number;
  tonesUsed: number;
  /** maximum simultaneous tones on any in-length step */
  polyphonyMax: number;
  pitchMin: number;
  pitchMax: number;
  velocityMin: number;
  velocityMax: number;
  usesKeyVelocity: boolean;
  legatoSteps: number;
  flamSteps: number;
}

/** Basic musical stats, computed over the steps inside the pattern length. */
export function analyzeArp(p: ArpPattern): ArpStats {
  const len = Math.max(0, Math.min(ARP_STEP_COUNT, p.length));
  let active = 0, rest = 0, beyond = 0, useMask = 0, poly = 0;
  let pMin = 127, pMax = -128, vMin = 255, vMax = 0, keyVel = false, legato = 0, flam = 0;
  p.steps.forEach((st, i) => {
    const inLen = i < len;
    if (!isStepAudible(st)) {
      if (inLen) rest++;
      return;
    }
    if (!inLen) { beyond++; return; }
    active++;
    useMask |= st.toneMask;
    poly = Math.max(poly, maskCount(st.toneMask));
    pMin = Math.min(pMin, st.pitch);
    pMax = Math.max(pMax, st.pitch);
    if (st.velocity === VELOCITY_KEY) keyVel = true;
    else { vMin = Math.min(vMin, st.velocity); vMax = Math.max(vMax, st.velocity); }
    if (st.gate === GATE_LEGATO) legato++;
    if (st.flam !== 0) flam++;
  });
  if (active === 0) { pMin = 0; pMax = 0; vMin = 0; vMax = 0; }
  else if (vMin > vMax) { vMin = vMax = 0; } // every active step uses Key velocity
  return {
    length: p.length,
    activeSteps: active,
    restSteps: rest,
    beyondLengthActive: beyond,
    density: len > 0 ? active / len : 0,
    toneUseMask: useMask,
    tonesUsed: maskCount(useMask),
    polyphonyMax: poly,
    pitchMin: pMin,
    pitchMax: pMax,
    velocityMin: vMin,
    velocityMax: vMax,
    usesKeyVelocity: keyVel,
    legatoSteps: legato,
    flamSteps: flam,
  };
}

/** Values outside the documented spec ranges (not encoding errors — the synth does it too). */
export function validateArp(p: ArpPattern): string[] {
  const out: string[] = [];
  if (!Number.isInteger(p.length) || p.length < LENGTH_MIN || p.length > LENGTH_MAX) {
    out.push(`LENGTH ${p.length} outside ${LENGTH_MIN}..${LENGTH_MAX}`);
  }
  p.tones.forEach((n, t) => { if (n < 0 || n > 127) out.push(`TONE ${t} NOTE NO ${n} outside 0..127`); });
  p.steps.forEach((st, s) => {
    if (st.pitch < PITCH_MIN || st.pitch > PITCH_MAX) out.push(`step ${s + 1} PITCH OFFSET ${st.pitch} outside ${PITCH_MIN}..${PITCH_MAX}`);
    if (st.gate < 0 || st.gate > GATE_LEGATO) out.push(`step ${s + 1} GATE ${st.gate} outside 0..${GATE_LEGATO}`);
    if (st.velocity < 1 || st.velocity > VELOCITY_KEY) out.push(`step ${s + 1} VELOCITY ${st.velocity} outside 1..${VELOCITY_KEY}`);
    if (st.flam < FLAM_MIN || st.flam > FLAM_MAX) out.push(`step ${s + 1} FLAM ${st.flam} outside ${FLAM_MIN}..${FLAM_MAX}`);
  });
  return out;
}

// --- func 6D live-update mapping ---------------------------------------------------------------

/** TABLE 8 parameter numbers used by ARPEGGIO PATTERN PARAMETER CHANGE (func 6D). */
export const ARP6D = {
  TYPE: 0x00,
  OCTAVE_MOTION: 0x01,
  LENGTH: 0x02,
  TONE_MODE: 0x03,
  FIXED_NOTE_MODE: 0x04,
  TONE_NOTE: 0x05,
  STEP_PITCH: 0x06,
  STEP_GATE: 0x07,
  STEP_VELOCITY: 0x08,
  STEP_FLAM: 0x09,
  /** tone-bit parameters are contiguous: 0x0a = T0 … 0x15 = T11 (hardware-validated) */
  TONE_BIT_BASE: 0x0a,
} as const;

export interface ArpParamUpdate {
  param: number;
  step: number;
  tone: number;
  value: number;
  /** stable coalescing key within one pattern */
  key: string;
  label: string;
}

const arpUpdate = (param: number, value: number, label: string, step = 0, tone = 0): ArpParamUpdate => ({
  param, value, step, tone, label, key: `${step}:${tone}:${param}`,
});

/**
 * Compute the minimum func-6D parameter writes transforming one decoded pattern into another.
 * Name/reserved bytes have no documented func-6D parameter and intentionally never produce updates.
 */
export function diffArpPatterns(before: ArpPattern, after: ArpPattern): ArpParamUpdate[] {
  const out: ArpParamUpdate[] = [];
  if (before.type !== after.type) out.push(arpUpdate(ARP6D.TYPE, after.type, `TYPE=${after.type}`));
  if (before.octaveMotion !== after.octaveMotion) out.push(arpUpdate(ARP6D.OCTAVE_MOTION, after.octaveMotion, `OCTAVE MOTION=${after.octaveMotion}`));
  if (before.length !== after.length) out.push(arpUpdate(ARP6D.LENGTH, after.length, `LENGTH=${after.length}`));
  if (before.toneMode !== after.toneMode) out.push(arpUpdate(ARP6D.TONE_MODE, after.toneMode, `TONE MODE=${after.toneMode}`));
  if (before.fixedNoteMode !== after.fixedNoteMode) out.push(arpUpdate(ARP6D.FIXED_NOTE_MODE, after.fixedNoteMode, `FIXED NOTE MODE=${after.fixedNoteMode}`));

  for (let t = 0; t < ARP_TONE_COUNT; t++) {
    if (before.tones[t] !== after.tones[t]) out.push(arpUpdate(ARP6D.TONE_NOTE, after.tones[t]!, `T${t} NOTE=${after.tones[t]}`, 0, t));
  }

  for (let s = 0; s < ARP_STEP_COUNT; s++) {
    const a = before.steps[s]!, b = after.steps[s]!;
    if (a.pitch !== b.pitch) out.push(arpUpdate(ARP6D.STEP_PITCH, b.pitch, `step ${s + 1} PITCH=${b.pitch}`, s));
    if (a.gate !== b.gate) out.push(arpUpdate(ARP6D.STEP_GATE, b.gate, `step ${s + 1} GATE=${b.gate}`, s));
    if (a.velocity !== b.velocity) out.push(arpUpdate(ARP6D.STEP_VELOCITY, b.velocity, `step ${s + 1} VELOCITY=${b.velocity}`, s));
    if (a.flam !== b.flam) out.push(arpUpdate(ARP6D.STEP_FLAM, b.flam, `step ${s + 1} FLAM=${b.flam}`, s));
    const changed = (a.toneMask ^ b.toneMask) & 0xfff;
    for (let t = 0; t < ARP_TONE_COUNT; t++) {
      if ((changed >> t) & 1) {
        const on = ((b.toneMask >> t) & 1) !== 0;
        out.push(arpUpdate(ARP6D.TONE_BIT_BASE + t, on ? 1 : 0, `step ${s + 1} T${t}=${on ? 'on' : 'off'}`, s, t));
      }
    }
  }
  return out;
}
