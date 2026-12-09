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

/** Direct byte writer for fields without a func-41 path yet (local dump edits/tests). */
export function writeTimbreBytes(data: Uint8Array, timbre: number, rel: number, value: number): void {
  data[timbreOffset(data, timbre) + rel] = value & 0xff;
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
