/** Library: parse a .syx backup into a searchable patch collection. */
import { splitSyx, parseDump, buildDump, frame, Fn } from './sysex';
import { patchesFromDump, patchName, type Patch } from './model';
import type { DeviceModel } from './device';

export interface Library {
  patches: Patch[];
  counts: Record<string, number>;
}

export function libraryFromSyx(bytes: Uint8Array, device: DeviceModel = 'microX'): Library {
  const patches: Patch[] = [];
  const counts: Record<string, number> = {};
  for (const msg of splitSyx(bytes)) {
    let dump;
    try { dump = parseDump(msg); } catch { continue; }
    if (dump.kind === 'all') continue;
    const list = patchesFromDump(dump, device);
    patches.push(...list);
    counts[dump.kind] = (counts[dump.kind] ?? 0) + list.length;
  }
  return { patches, counts };
}

/** Slot label: A000-style for banked kinds, plain number otherwise. */
export function slotLabelOf(p: Patch): string {
  if (p.index == null) return 'edit buffer';
  if (p.kind === 'program' || p.kind === 'combination') {
    const bank = String.fromCharCode(65 + Math.floor(p.index / 128));
    return `${bank}${String(p.index % 128).padStart(3, '0')}`;
  }
  return String(p.index).padStart(3, '0');
}

/**
 * Build the edit-buffer dump message for a patch — sending this to the synth loads it
 * into the edit buffer (RAM only, never flash). Func numbers mirror the "current" dumps.
 */
export function editBufferDump(p: Patch, channel: number): Uint8Array {
  const fnByKind: Partial<Record<Patch['kind'], number>> = {
    program: Fn.CurrentProgramDump,
    combination: Fn.CurrentCombinationDump,
    multi: Fn.CurrentMultiDump,
  };
  const fn = fnByKind[p.kind];
  if (fn == null) throw new Error(`${p.kind} has no edit buffer`);
  return buildDump({ channel, fn, header: Uint8Array.from([0]), data: p.data });
}

export { patchName, frame, Fn };
