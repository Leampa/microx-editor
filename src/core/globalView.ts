/**
 * Read-only decoder for the GLOBAL dump (TABLE 4 of the X50/microX MIDI implementation).
 * The protocol has no PARAMETER CHANGE for GLOBAL, so this table is view-only until a
 * global-dump write path is verified on hardware.
 *
 * USER SCALE (Octave) layout finding: TABLE 4 reserves bytes 8..199 ("12*16 bytes") for the
 * octave user scale, but the panel edits only 12 offsets (C..B) and both available hardware
 * captures have all-zero scale data, so the layout cannot be resolved from data. We decode
 * the first 12 bytes (8..19) as the 12 octave offsets C..B and treat 20..199 as reserved
 * padding — the only interpretation consistent with the panel UI. Revisit if a capture
 * with non-zero scale data appears.
 */
import { decodeValue } from './sysex';

export const FOOT_SW_ASSIGN_NAMES = [
  'OFF', 'FOOT SW:CC#82', 'PORTAMENTO SW:CC#65', 'SOSTENUTO:CC#66',
  'SOFT:CC#67', 'ARPEGGIO SW', 'PROGRAM UP', 'PROGRAM DOWN',
  'JS+Y/MOD.WHEEL:CC#01', 'JS-Y:CC#02', 'AFTERTOUCH', 'KNOB 1',
  'KNOB 2', 'KNOB 3', 'KNOB 4', 'SW 1',
  'SW 2', 'TAP TEMPO',
] as const;

export const FOOT_PEDAL_ASSIGN_NAMES = [
  'OFF', 'MASTER VOLUME', 'FOOT PEDAL:CC#04', 'PORTAMENTO TIME:CC#05',
  'VOLUME:CC#07', 'POST IFX PAN:CC#08', 'PAN:CC#10', 'EXPRESSION:CC#11',
  'FX CONTROL 1:CC#12', 'FX CONTROL 2:CC#13', 'MFX SEND 1:CC#93', 'MFX SEND 2:CC#91',
  'JS+Y/MOD.WHEEL:CC#01', 'JS-Y:CC#02', 'AFTERTOUCH', 'KNOB 1',
  'KNOB 2', 'KNOB 3', 'KNOB 4',
] as const;

export interface GlobalView {
  /** cents, −50..+50 */
  masterTune: number;
  /** 440 * 2^(cents/1200), for the panel-style Hz display */
  masterTuneHz: number;
  keyTranspose: number;
  /** 1..8 — the panel shows 4 as "Normal" */
  velocityCurve: number;
  footSwPolarity: '-' | '+';
  damperPolarity: '-' | '+';
  convertPosition: 'PreMIDI' | 'PostMIDI';
  progAutoArp: boolean;
  combiAutoArp: boolean;
  octaveKeys: boolean;
  multiMode: 'for Ext-Seq' | 'for Master';
  footSwAssign: number;
  footSwAssignName: string;
  footPedalAssign: number;
  footPedalAssignName: string;
  /** 12 signed cent offsets −99..+99 for C..B within the octave */
  userScaleOctave: number[];
  /** 128 signed cent offsets −99..+99, one per MIDI note */
  userScaleAllNotes: number[];
  programCategoryNames: string[];
  combinationCategoryNames: string[];
}

/** signed 8-bit two's complement, the encoding TABLE 4 uses for tune/scale values */
function s8(b: number): number {
  return b & 0x80 ? b - 0x100 : b;
}

function ascii(data: Uint8Array, off: number, len: number): string {
  return String.fromCharCode(...data.slice(off, off + len)).replace(/ +$/, '');
}

export function decodeGlobal(data: Uint8Array): GlobalView {
  if (data.length < 850) throw new Error(`global dump too short: ${data.length} bytes`);
  const flags = data[4]!;
  const footSw = data[5]!;
  const footPedal = data[6]!;
  const masterTune = s8(data[0]!);
  const programCategoryNames: string[] = [];
  const combinationCategoryNames: string[] = [];
  for (let i = 0; i < 16; i++) programCategoryNames.push(ascii(data, 328 + i * 16, 16));
  for (let i = 0; i < 16; i++) combinationCategoryNames.push(ascii(data, 584 + i * 16, 16));
  return {
    masterTune,
    masterTuneHz: 440 * Math.pow(2, masterTune / 1200),
    keyTranspose: s8(data[1]!),
    velocityCurve: (data[2]! & 0x7f) + 1,
    footSwPolarity: flags & 0x01 ? '+' : '-',
    damperPolarity: flags & 0x02 ? '+' : '-',
    convertPosition: flags & 0x04 ? 'PostMIDI' : 'PreMIDI',
    progAutoArp: !!(flags & 0x08),
    combiAutoArp: !!(flags & 0x10),
    octaveKeys: !!(flags & 0x20),
    multiMode: flags & 0x40 ? 'for Master' : 'for Ext-Seq',
    footSwAssign: footSw,
    footSwAssignName: FOOT_SW_ASSIGN_NAMES[footSw] ?? `0x${footSw.toString(16)}`,
    footPedalAssign: footPedal,
    footPedalAssignName: FOOT_PEDAL_ASSIGN_NAMES[footPedal] ?? `0x${footPedal.toString(16)}`,
    userScaleOctave: [...data.slice(8, 20)].map(s8),
    userScaleAllNotes: [...data.slice(200, 328)].map(s8),
    programCategoryNames,
    combinationCategoryNames,
  };
}

// re-exported so GLOBAL-adjacent UI can reuse the func-41 value codec without importing sysex internals
export { decodeValue };
