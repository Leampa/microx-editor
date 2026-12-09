/**
 * Combination (TABLE 2) helpers: timbre decoding, labels, byte-level writers and
 * the COMBI-mode PARAMETER CHANGE addressing.
 *
 * Hardware/doc facts (X50/microX MIDI Implementation, TABLE 2 + TABLE 5):
 * - A combination's internal data is 544 bytes; timbre i (0-based) occupies the
 *   28-byte block at 128 + i*28 (T1 = 128..155, T8 = 324..351).
 * - PARAMETER CHANGE (func 41) numbering differs per mode: in COMBI PLAY (TABLE 5)
 *   timbre ids are 0..7 and only subs 00-03 (bank/program, pan, volume, status)
 *   are accepted; in COMBI EDIT (TABLE 2) timbre ids are 1..8 with the full
 *   00-2B range — only verified-on-paper until probed live.
 * - Sub 00 is a combined bank*128+program value (0..0x2FF = A000..G128); the dump
 *   stores bank and program as separate bytes.
 */
import { Mode, parameterChange, SysexError } from './sysex';

export const COMBI_SIZE = 544;
export const COMBI_TIMBRE_BASE = 128;
export const COMBI_TIMBRE_SIZE = 28;
export const COMBI_TIMBRE_COUNT = 8;

/** Byte offsets inside one 28-byte timbre block. */
export const TB = {
  progNo: 0, progBank: 1, chanStat: 2, bankMsb: 3, bankLsb: 4,
  volume: 5, bendRange: 6, transpose: 7, detuneMsb: 8, detuneLsb: 9,
  delay: 10, pan: 11, send1: 12, send2: 13, drumkitIfx: 15, bus: 16,
  midiFilter: 17, assignFilter: 18, osc: 19, portamento: 20,
  keyTop: 21, keyBottom: 22, keySlope: 23, velTop: 24, velBottom: 25, velSlope: 26,
} as const;

/** TABLE-5/2 sub ids shared by both combi modes for the editable timbre params. */
export const CombiTimbreSub = { bankProgram: 0, pan: 1, volume: 2, status: 3 } as const;

/**
 * TABLE-2 timbre sub ids beyond the play set — accepted in COMBI EDIT only
 * (timbre ids 1-8). Channel, transpose, zones, arp assign, sends, etc.
 */
export const CombiTimbreEditSub = {
  channel: 0x04, portamento: 0x09, transpose: 0x0a, detune: 0x0b, bendRange: 0x0c, delayStart: 0x0d,
  keyTop: 0x1f, keyBottom: 0x22, velTop: 0x23, velBottom: 0x26,
  arpAssign: 0x27, busSelect: 0x28, send1: 0x29, send2: 0x2a, drumkitIfx: 0x2b,
} as const;

export interface CombiTimbre {
  /** 0-based timbre index (display = T1..T8) */
  index: number;
  /** +0  program number 0..127 */
  programNo: number;
  /** +1  program bank: 0-4 = A-E, 5 = G, 6 = g(d) */
  programBank: number;
  /** +2 b0-b4  MIDI channel: 0-15 = ch1-16, 16 = global channel */
  channel: number;
  /** +2 b5-b7  status: 0 INT, 1 Off, 2 EXT, 3 EX2 */
  status: number;
  bankSelectMsb: number;
  bankSelectLsb: number;
  volume: number;
  /** raw byte: 0xE7 = PROG, else signed -24..24 */
  bendRange: number;
  /** signed -24..24 */
  transpose: number;
  /** signed cents -1200..1200 */
  detune: number;
  delayStart: number;
  /** 0 = RND, 1..127 = L001..R127 (64 = center) */
  pan: number;
  send1: number;
  send2: number;
  drumkitIfx: number;
  busSelect: number;
  /** +19 b0-b1: 0 Program, 1 Poly, 2 Mono, 3 Mono Legato */
  forceOscMode: number;
  /** +19 b2-b3: 0 BOTH, 1 OSC1, 2 OSC2 */
  oscSelect: number;
  /** +19 b4-b5: 0 OFF, 1 A, 2 B */
  arpAssign: number;
  /** +19 b6 */
  useProgScale: boolean;
  /** 0xFF = PRG, 0 = Off, 1..127 */
  portamento: number;
  keyTop: number;
  keyBottom: number;
  velTop: number;
  velBottom: number;
}

const s8 = (b: number) => (b >= 0x80 ? b - 256 : b);
const s16 = (hi: number, lo: number) => {
  const v = (hi << 8) | lo;
  return v >= 0x8000 ? v - 0x10000 : v;
};

function timbreOffset(data: Uint8Array, index: number): number {
  if (index < 0 || index >= COMBI_TIMBRE_COUNT) throw new RangeError(`timbre ${index} outside 0..7`);
  const off = COMBI_TIMBRE_BASE + index * COMBI_TIMBRE_SIZE;
  if (off + COMBI_TIMBRE_SIZE > data.length) throw new RangeError('data too short for a combination');
  return off;
}

export function readTimbre(data: Uint8Array, index: number): CombiTimbre {
  const off = timbreOffset(data, index);
  const cs = data[off + TB.chanStat]!;
  const osc = data[off + TB.osc]!;
  return {
    index,
    programNo: data[off + TB.progNo]!,
    programBank: data[off + TB.progBank]!,
    channel: cs & 0x1f,
    status: (cs >> 5) & 7,
    bankSelectMsb: data[off + TB.bankMsb]!,
    bankSelectLsb: data[off + TB.bankLsb]!,
    volume: data[off + TB.volume]!,
    bendRange: data[off + TB.bendRange]!,
    transpose: s8(data[off + TB.transpose]!),
    detune: s16(data[off + TB.detuneMsb]!, data[off + TB.detuneLsb]!),
    delayStart: data[off + TB.delay]!,
    pan: data[off + TB.pan]!,
    send1: data[off + TB.send1]!,
    send2: data[off + TB.send2]!,
    drumkitIfx: data[off + TB.drumkitIfx]! & 7,
    busSelect: data[off + TB.bus]!,
    forceOscMode: osc & 3,
    oscSelect: (osc >> 2) & 3,
    arpAssign: (osc >> 4) & 3,
    useProgScale: (osc & 0x40) !== 0,
    portamento: data[off + TB.portamento]!,
    keyTop: data[off + TB.keyTop]!,
    keyBottom: data[off + TB.keyBottom]!,
    velTop: data[off + TB.velTop]!,
    velBottom: data[off + TB.velBottom]!,
  };
}

export function combiTimbres(data: Uint8Array): CombiTimbre[] {
  return Array.from({ length: COMBI_TIMBRE_COUNT }, (_, i) => readTimbre(data, i));
}

// --- writers (dump bytes; validation mirrors the doc ranges) ---------------------------------------------------

const put = (data: Uint8Array, off: number, rel: number, v: number, min: number, max: number, what: string) => {
  if (!Number.isInteger(v) || v < min || v > max) throw new RangeError(`${what}: ${v} outside ${min}..${max}`);
  data[off + rel] = v;
};

/** Combined n,00 value: bank*128 + program (0..0x2FF — bank g(d)=6 cannot be encoded). */
export function bankProgramValue(bank: number, prog: number): number {
  if (bank < 0 || bank > 5) throw new RangeError(`bank ${bank} not encodable in the combined bank/program value (0..5 = A..G)`);
  if (prog < 0 || prog > 127) throw new RangeError(`program ${prog} outside 0..127`);
  return bank * 128 + prog;
}

/**
 * Apply one TABLE-5/TABLE-2 timbre sub parameter (00-03) to dump bytes.
 * Used both for local edits before transmission and to mirror inbound func 41.
 */
export function applyTimbreParam(data: Uint8Array, timbre: number, sub: number, value: number): void {
  const off = timbreOffset(data, timbre);
  switch (sub) {
    case CombiTimbreSub.bankProgram: {
      if (value < 0 || value > 0x2ff) throw new RangeError(`bank/program ${value} outside 0..0x2FF`);
      put(data, off, TB.progNo, value & 0x7f, 0, 127, 'program');
      put(data, off, TB.progBank, value >> 7, 0, 6, 'program bank');
      break;
    }
    case CombiTimbreSub.pan: put(data, off, TB.pan, value, 0, 127, 'pan'); break;
    case CombiTimbreSub.volume: put(data, off, TB.volume, value, 0, 127, 'volume'); break;
    case CombiTimbreSub.status:
      if (value < 0 || value > 3) throw new RangeError(`status ${value} outside 0..3`);
      data[off + TB.chanStat] = (data[off + TB.chanStat]! & 0x1f) | (value << 5);
      break;
    default: throw new RangeError(`timbre sub ${sub} is not handled (only 00-03)`);
  }
}

/**
 * Apply one TABLE-2 timbre edit parameter (subs 04+) to dump bytes.
 * COMBI EDIT numbering — mirrors outbound func 41 and inbound echoes.
 */
export function applyTimbreEditParam(data: Uint8Array, timbre: number, sub: number, value: number): void {
  const off = timbreOffset(data, timbre);
  const E = CombiTimbreEditSub;
  switch (sub) {
    case E.channel:
      if (value < 0 || value > 0x10) throw new RangeError(`channel ${value} outside 0..16`);
      data[off + TB.chanStat] = (data[off + TB.chanStat]! & 0xe0) | value;
      return;
    case E.portamento: put(data, off, TB.portamento, value, 0, 0xff, 'portamento'); return;
    case E.transpose:
      if (value < -24 || value > 24) throw new RangeError(`transpose ${value} outside -24..24`);
      data[off + TB.transpose] = value & 0xff;
      return;
    case E.detune:
      if (value < -1200 || value > 1200) throw new RangeError(`detune ${value} outside -1200..1200`);
      data[off + TB.detuneMsb] = (value >> 8) & 0xff;
      data[off + TB.detuneLsb] = value & 0xff;
      return;
    case E.bendRange: put(data, off, TB.bendRange, value, 0, 0xff, 'bend range'); return;
    case E.delayStart: put(data, off, TB.delay, value, 0, 0xff, 'delay start'); return;
    case E.keyTop: put(data, off, TB.keyTop, value, 0, 127, 'key zone top'); return;
    case E.keyBottom: put(data, off, TB.keyBottom, value, 0, 127, 'key zone bottom'); return;
    case E.velTop: put(data, off, TB.velTop, value, 0, 127, 'vel zone top'); return;
    case E.velBottom: put(data, off, TB.velBottom, value, 0, 127, 'vel zone bottom'); return;
    case E.arpAssign:
      if (value < 0 || value > 2) throw new RangeError(`arp assign ${value} outside 0..2`);
      data[off + TB.osc] = (data[off + TB.osc]! & ~0x30) | (value << 4);
      return;
    case E.busSelect: put(data, off, TB.bus, value, 0, 0x0f, 'bus select'); return;
    case E.send1: put(data, off, TB.send1, value, 0, 127, 'send 1'); return;
    case E.send2: put(data, off, TB.send2, value, 0, 127, 'send 2'); return;
    case E.drumkitIfx:
      if (value < 0 || value > 7) throw new RangeError(`drumkit IFX ${value} outside 0..7`);
      data[off + TB.drumkitIfx] = (data[off + TB.drumkitIfx]! & 0xf8) | value;
      return;
    default: throw new RangeError(`timbre edit sub ${sub} is not handled`);
  }
}

/** Direct byte writer for fields without a func-41 path yet (local dump edits/tests). */
export function writeTimbreBytes(data: Uint8Array, timbre: number, rel: number, value: number): void {
  data[timbreOffset(data, timbre) + rel] = value & 0xff;
}

// --- combi-level arpeggiator block ----------------------------------------------------------------------------
//
// TABLE 2 dump layout: byte 79 = LENGTH control, 94/95 = GATE/VELOCITY controls,
// 96 = TEMPO, 97 = SWITCH/RUN A/RUN B flags, 98-107 = ARPEGGIATOR A, 108-117 = B
// (10 bytes each: pattern, octave|resolution, gate, velocity, swing,
// sort|latch|keySync|keyboard flags, top/bottom key, top/bottom velocity).
// PARAMETER CHANGE ids shift by mode — COMBI PLAY (TABLE 5): common 08, A 09, B 0A;
// COMBI EDIT (TABLE 2): common 09, A 0A, B 0B. Sub numbers are shared, but PLAY only
// accepts common 00-06 and unit 00-02/06-09; 03-05 and 0A-0D are EDIT-only.

export const COMBI_ARP = {
  lenCtl: 79, gateCtl: 94, velCtl: 95, tempo: 96, flags: 97,
  unitA: 98, unitB: 108, unitSize: 10,
} as const;

export type CombiArpGroup = 'common' | 'a' | 'b';

/** Sub ids within the common group (id 08 play / 09 edit). */
export const CombiArpCommonSub = {
  tempo: 0, sw: 1, runA: 2, runB: 3, gateCtl: 4, velCtl: 5, lenCtl: 6,
} as const;

/** Sub ids within an arp unit (A = 09 play/0A edit, B = 0A play/0B edit). */
export const CombiArpUnitSub = {
  pattern: 0, resolution: 1, octave: 2, gate: 3, velocity: 4, swing: 5,
  sort: 6, latch: 7, keySync: 8, keyboard: 9,
  topKey: 0x0a, bottomKey: 0x0b, topVel: 0x0c, bottomVel: 0x0d,
} as const;

/** COMBI PLAY (TABLE 5) accepts exactly these unit subs — the rest need COMBI EDIT. */
export const COMBI_PLAY_UNIT_SUBS: readonly number[] = [
  CombiArpUnitSub.pattern, CombiArpUnitSub.resolution, CombiArpUnitSub.octave,
  CombiArpUnitSub.sort, CombiArpUnitSub.latch, CombiArpUnitSub.keySync, CombiArpUnitSub.keyboard,
];

export interface CombiArpUnit {
  /** raw byte: 0-4 = presets P0-P4, 5-255 = U000-U250 (PLAY range is 0-220 → U215) */
  pattern: number;
  /** 0-3 = 1-4 octaves */
  octave: number;
  /** 0-5: 16T, 16, 8T, 8, 4T, 4 */
  resolution: number;
  /** 0-100 %, 101 = Step (per-step pattern gates) */
  gate: number;
  /** 1-127, 128 = Key (played velocity), 129 = Step */
  velocity: number;
  /** -100..100 */
  swing: number;
  sort: boolean;
  latch: boolean;
  keySync: boolean;
  keyboard: boolean;
  topKey: number;
  bottomKey: number;
  topVel: number;
  bottomVel: number;
}

export interface CombiArp {
  /** 40-240 */
  tempo: number;
  sw: boolean;
  runA: boolean;
  runB: boolean;
  /** realtime-control knob offsets -64..63 */
  gateCtl: number;
  velCtl: number;
  lenCtl: number;
  a: CombiArpUnit;
  b: CombiArpUnit;
}

const combiArpUnitOffset = (unit: 'a' | 'b') => (unit === 'a' ? COMBI_ARP.unitA : COMBI_ARP.unitB);

function readArpUnit(data: Uint8Array, base: number): CombiArpUnit {
  const f1 = data[base + 1]!, f5 = data[base + 5]!;
  return {
    pattern: data[base]!,
    octave: f1 & 3,
    resolution: (f1 >> 2) & 7,
    gate: data[base + 2]!,
    velocity: data[base + 3]!,
    swing: s8(data[base + 4]!),
    sort: (f5 & 1) !== 0,
    latch: (f5 & 2) !== 0,
    keySync: (f5 & 4) !== 0,
    keyboard: (f5 & 8) !== 0,
    topKey: data[base + 6]!,
    bottomKey: data[base + 7]!,
    topVel: data[base + 8]!,
    bottomVel: data[base + 9]!,
  };
}

/** Parse the combi-level arpeggiator block (offsets 79, 94-117). */
export function combiArp(data: Uint8Array): CombiArp {
  if (data.length < COMBI_ARP.unitB + COMBI_ARP.unitSize) throw new RangeError('data too short for a combination');
  const flags = data[COMBI_ARP.flags]!;
  return {
    tempo: data[COMBI_ARP.tempo]!,
    sw: (flags & 1) !== 0,
    runA: (flags & 2) !== 0,
    runB: (flags & 4) !== 0,
    gateCtl: s8(data[COMBI_ARP.gateCtl]!),
    velCtl: s8(data[COMBI_ARP.velCtl]!),
    lenCtl: s8(data[COMBI_ARP.lenCtl]!),
    a: readArpUnit(data, COMBI_ARP.unitA),
    b: readArpUnit(data, COMBI_ARP.unitB),
  };
}

const setBit = (data: Uint8Array, off: number, bit: number, on: boolean) => {
  data[off] = on ? data[off]! | bit : data[off]! & ~bit;
};

/**
 * Apply one arp parameter (common or unit sub) to dump bytes — mirrors the doc ranges.
 * Used for local edits before transmission and to mirror inbound func 41.
 */
export function applyCombiArpParam(data: Uint8Array, group: CombiArpGroup, sub: number, value: number): void {
  if (data.length < COMBI_ARP.unitB + COMBI_ARP.unitSize) throw new RangeError('data too short for a combination');
  const S = CombiArpCommonSub;
  if (group === 'common') {
    switch (sub) {
      case S.tempo: put(data, 0, COMBI_ARP.tempo, value, 40, 240, 'arp tempo'); return;
      case S.sw: setBit(data, COMBI_ARP.flags, 1, value !== 0); return;
      case S.runA: setBit(data, COMBI_ARP.flags, 2, value !== 0); return;
      case S.runB: setBit(data, COMBI_ARP.flags, 4, value !== 0); return;
      case S.gateCtl: case S.velCtl: case S.lenCtl: {
        if (value < -64 || value > 63) throw new RangeError(`arp ctrl ${value} outside -64..63`);
        const off = sub === S.gateCtl ? COMBI_ARP.gateCtl : sub === S.velCtl ? COMBI_ARP.velCtl : COMBI_ARP.lenCtl;
        data[off] = value & 0xff;
        return;
      }
      default: throw new RangeError(`combi arp common sub ${sub} is not handled`);
    }
  }
  const base = combiArpUnitOffset(group);
  const U = CombiArpUnitSub;
  switch (sub) {
    case U.pattern: put(data, base, 0, value, 0, 0xff, 'arp pattern'); return;
    case U.resolution:
      if (value < 0 || value > 5) throw new RangeError(`arp resolution ${value} outside 0..5`);
      data[base + 1] = (data[base + 1]! & ~0x1c) | (value << 2);
      return;
    case U.octave:
      if (value < 0 || value > 3) throw new RangeError(`arp octave ${value} outside 0..3`);
      data[base + 1] = (data[base + 1]! & ~3) | value;
      return;
    case U.gate: put(data, base, 2, value, 0, 101, 'arp gate'); return;
    case U.velocity: put(data, base, 3, value, 0, 129, 'arp velocity'); return;
    case U.swing:
      if (value < -100 || value > 100) throw new RangeError(`arp swing ${value} outside -100..100`);
      data[base + 4] = value & 0xff;
      return;
    case U.sort: setBit(data, base + 5, 1, value !== 0); return;
    case U.latch: setBit(data, base + 5, 2, value !== 0); return;
    case U.keySync: setBit(data, base + 5, 4, value !== 0); return;
    case U.keyboard: setBit(data, base + 5, 8, value !== 0); return;
    case U.topKey: put(data, base, 6, value, 0, 127, 'arp top key'); return;
    case U.bottomKey: put(data, base, 7, value, 0, 127, 'arp bottom key'); return;
    case U.topVel: put(data, base, 8, value, 0, 127, 'arp top velocity'); return;
    case U.bottomVel: put(data, base, 9, value, 0, 127, 'arp bottom velocity'); return;
    default: throw new RangeError(`combi arp unit sub ${sub} is not handled`);
  }
}

// --- PARAMETER CHANGE -----------------------------------------------------------------------------------------

/**
 * func 41 for a timbre parameter. `combiMode` must be the synth's real mode:
 * COMBI PLAY addresses timbres 0-7 (TABLE 5), COMBI EDIT addresses 1-8 (TABLE 2).
 */
export function combiTimbreParamChange(channel: number, combiMode: number, timbre: number, sub: number, value: number): Uint8Array {
  if (combiMode !== Mode.CombiPlay && combiMode !== Mode.CombiEdit) throw new SysexError(`not a combi mode: ${combiMode}`);
  if (timbre < 0 || timbre >= COMBI_TIMBRE_COUNT) throw new RangeError(`timbre ${timbre} outside 0..7`);
  const id = combiMode === Mode.CombiEdit ? timbre + 1 : timbre;
  return parameterChange(channel, combiMode, id, sub, value);
}

/**
 * func 41 for a combi-level arp parameter. Group ids shift by mode like timbre ids:
 * COMBI PLAY uses 08 common / 09 A / 0A B (TABLE 5); COMBI EDIT 09 / 0A / 0B (TABLE 2).
 */
export function combiArpParamChange(channel: number, combiMode: number, group: CombiArpGroup, sub: number, value: number): Uint8Array {
  if (combiMode !== Mode.CombiPlay && combiMode !== Mode.CombiEdit) throw new SysexError(`not a combi mode: ${combiMode}`);
  const base = combiMode === Mode.CombiPlay ? 0x08 : 0x09;
  const id = group === 'common' ? base : group === 'a' ? base + 1 : base + 2;
  return parameterChange(channel, combiMode, id, sub, value);
}

/** Inverse mapping for inbound func 41: group id → which arp block it targets. */
export function combiArpGroupFromId(combiMode: number, id: number): CombiArpGroup | null {
  const base = combiMode === Mode.CombiPlay ? 0x08 : combiMode === Mode.CombiEdit ? 0x09 : -1;
  if (base < 0) return null;
  return id === base ? 'common' : id === base + 1 ? 'a' : id === base + 2 ? 'b' : null;
}

// --- labels ---------------------------------------------------------------------------------------------------

export const TIMBRE_STATUS = ['INT', 'Off', 'EXT', 'EX2'] as const;

/** +1 bank byte → label: 0-4 = A-E, 5 = G, 6 = g(d). */
export function programBankLabel(bank: number): string {
  if (bank >= 0 && bank <= 4) return 'ABCDE'[bank]!;
  if (bank === 5) return 'G';
  if (bank === 6) return 'g(d)';
  return `?${bank}`;
}

/** "D069"-style slot reference; GM banks number their slots 001-128. */
export function timbreProgramRef(t: Pick<CombiTimbre, 'programBank' | 'programNo'>): string {
  const no = t.programBank >= 5 ? t.programNo + 1 : t.programNo;
  return `${programBankLabel(t.programBank)}${String(no).padStart(3, '0')}`;
}

/** raw channel byte → label: 0-15 = "1".."16", 16 = "Gbl". */
export function timbreChannelLabel(ch: number): string {
  return ch === 0x10 ? 'Gbl' : ch <= 15 ? String(ch + 1) : `?${ch}`;
}

/** The channel a timbre actually answers on (16 = follows the global channel). */
export function timbreEffectiveChannel(t: Pick<CombiTimbre, 'channel'>, globalChannel: number): number {
  return t.channel === 0x10 ? globalChannel : t.channel <= 15 ? t.channel : -1;
}

export function panLabel(v: number): string {
  if (v === 0) return 'RND';
  if (v === 64) return 'C';
  return v < 64 ? `L${v}` : `R${v}`;
}

export function transposeLabel(v: number): string {
  return v > 0 ? `+${v}` : String(v);
}

/** PITCH BEND RANGE raw byte → label (0xE7 = follow the program's own range). */
export function bendRangeLabel(raw: number): string {
  return raw === 0xe7 ? 'PROG' : transposeLabel(s8(raw));
}

const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
export const noteName = (n: number) => `${NOTE_NAMES[n % 12]}${Math.floor(n / 12) - 1}`;

export function keyZoneLabel(t: Pick<CombiTimbre, 'keyBottom' | 'keyTop'>): string {
  return `${noteName(t.keyBottom)}-${noteName(t.keyTop)}`;
}

export function velZoneLabel(t: Pick<CombiTimbre, 'velBottom' | 'velTop'>): string {
  return `${t.velBottom}-${t.velTop}`;
}

// --- arp labels ------------------------------------------------------------------------------------------------

export const ARP_RESOLUTION_LABELS = ['16T', '16', '8T', '8', '4T', '4'] as const;
export const ARP_OCTAVE_LABELS = ['1', '2', '3', '4'] as const;

/** +19 b4-b5 → label for the timbre's arpeggiator assignment. */
export function arpAssignLabel(v: number): string {
  return v === 1 ? 'A' : v === 2 ? 'B' : '—';
}

/** combi arp GATE byte → label (101 = per-step pattern gates). */
export function arpGateLabel(v: number): string {
  return v === 101 ? 'Step' : `${v}%`;
}

/** combi arp VELOCITY byte → label (128 = played key, 129 = per-step values). */
export function arpVelocityLabel(v: number): string {
  return v === 128 ? 'Key' : v === 129 ? 'Step' : String(v);
}
