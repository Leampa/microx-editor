/**
 * Whitelisted, byte-exact GLOBAL editing (TABLE 4 of the MIDI implementation).
 * A global dump write is PERSISTENT in the synth's memory (hardware-verified:
 * survives power cycles) — unlike patch edits which are RAM-only. Only the
 * fields below may ever be written; everything else in the 850-byte dump is
 * copied verbatim from a freshly read baseline.
 */
import { buildDump, Fn } from './sysex';
import { FOOT_SW_ASSIGN_NAMES, FOOT_PEDAL_ASSIGN_NAMES } from './globalView';

export interface GlobalEditField {
  key: string;
  byte: number;
  /** bit mask for fields inside byte 4; absent for whole-byte fields */
  mask?: number;
  min: number;
  max: number;
  label: string;
  /** formats a raw stored value for display */
  format?: (v: number) => string;
}

export const GLOBAL_EDIT_FIELDS: readonly GlobalEditField[] = [
  { key: 'masterTune', byte: 0, min: -50, max: 50, label: 'Master tune', format: (v) => `${v > 0 ? '+' : ''}${v} ct` },
  { key: 'keyTranspose', byte: 1, min: -12, max: 12, label: 'Key transpose', format: (v) => `${v > 0 ? '+' : ''}${v}` },
  { key: 'velocityCurve', byte: 2, min: 0, max: 7, label: 'Velocity curve', format: (v) => `${v + 1}${v === 3 ? ' (Normal)' : ''}` },
  { key: 'footSwPolarity', byte: 4, mask: 0x01, min: 0, max: 1, label: 'Foot SW polarity', format: (v) => (v ? '(+) Open at receive' : '(−) KORG Standard') },
  { key: 'damperPolarity', byte: 4, mask: 0x02, min: 0, max: 1, label: 'Damper polarity', format: (v) => (v ? '(+) Open at receive' : '(−) KORG Standard') },
  { key: 'progAutoArp', byte: 4, mask: 0x08, min: 0, max: 1, label: 'Prog auto arp', format: (v) => (v ? 'On' : 'Off') },
  { key: 'combiAutoArp', byte: 4, mask: 0x10, min: 0, max: 1, label: 'Combi auto arp', format: (v) => (v ? 'On' : 'Off') },
  { key: 'octaveKeys', byte: 4, mask: 0x20, min: 0, max: 1, label: 'Octave keys', format: (v) => (v ? 'Use Prog/Combi/Multi octave' : 'Not used') },
  { key: 'footSwAssign', byte: 5, min: 0, max: 0x11, label: 'Foot SW assign', format: (v) => FOOT_SW_ASSIGN_NAMES[v] ?? `#${v}` },
  { key: 'footPedalAssign', byte: 6, min: 0, max: 0x12, label: 'Foot pedal assign', format: (v) => FOOT_PEDAL_ASSIGN_NAMES[v] ?? `#${v}` },
];

export type GlobalEditKey = (typeof GLOBAL_EDIT_FIELDS)[number]['key'];

const fieldByKey = new Map<string, GlobalEditField>(GLOBAL_EDIT_FIELDS.map((f) => [f.key, f]));

/** signed bytes 0..2 are stored as two's complement */
function readField(data: Uint8Array, f: GlobalEditField): number {
  if (f.mask != null) return (data[f.byte] & f.mask) !== 0 ? 1 : 0;
  const raw = data[f.byte];
  return f.byte <= 2 && raw >= 0x80 ? raw - 256 : raw;
}

export function readGlobalField(data: Uint8Array, key: GlobalEditKey): number {
  const f = fieldByKey.get(key);
  if (!f) throw new RangeError(`unknown global field ${key}`);
  return readField(data, f);
}

/**
 * Copies `base` verbatim and changes ONLY whitelisted bytes/bits.
 * Throws RangeError on unknown keys or out-of-range values.
 */
export function applyGlobalEdits(base: Uint8Array, edits: Partial<Record<GlobalEditKey, number>>): Uint8Array {
  if (base.length < 850) throw new RangeError('global data must be the internal 850 bytes');
  const out = base.slice();
  for (const [key, value] of Object.entries(edits)) {
    if (value == null) continue;
    const f = fieldByKey.get(key);
    if (!f) throw new RangeError(`global field '${key}' is not editable`);
    if (!Number.isInteger(value) || value < f.min || value > f.max) {
      throw new RangeError(`${f.label}: value ${value} out of range ${f.min}..${f.max}`);
    }
    if (f.mask != null) {
      out[f.byte] = value ? out[f.byte] | f.mask : out[f.byte] & ~f.mask;
    } else {
      out[f.byte] = value < 0 ? (value + 256) & 0xff : value;
    }
  }
  return out;
}

export interface GlobalDiffEntry { key: string; label: string; from: number; to: number; format: (v: number) => string }

/** diffs two internal global dumps across the whitelisted fields only */
export function diffGlobal(base: Uint8Array, next: Uint8Array): GlobalDiffEntry[] {
  const out: GlobalDiffEntry[] = [];
  for (const f of GLOBAL_EDIT_FIELDS) {
    const a = readField(base, f);
    const b = readField(next, f);
    if (a !== b) out.push({ key: f.key, label: f.label, from: a, to: b, format: f.format ?? ((v) => `${v}`) });
  }
  return out;
}

/** builds the func-51 dump message for the internal 850 bytes — header is a single 0 byte, like the synth's own dump */
export function buildGlobalWriteMessage(next: Uint8Array, channel: number): Uint8Array {
  return buildDump({ channel, fn: Fn.GlobalDump, header: Uint8Array.from([0]), data: next });
}
