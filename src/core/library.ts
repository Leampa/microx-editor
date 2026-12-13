/** Library: parse a .syx backup into a searchable patch collection. */
import { splitSyx, parseDump, parseFrame, isDumpFn, buildDump, frame, Fn, KORG_ID, X50_FAMILY } from './sysex';
import { patchesFromDump, patchName, tableSize, type Patch } from './model';
import type { DeviceModel } from './device';

export interface Library {
  patches: Patch[];
  counts: Record<string, number>;
  device: DeviceModel;
  /** complete SysEx messages skipped because their dump payload was damaged or unparsable */
  skipped: number;
}

/** infer the device from dump geometry/content; microX remains the conservative default */
export function detectDeviceFromMessages(msgs: Uint8Array[]): DeviceModel {
  for (const msg of msgs) {
    try {
      const dump = parseDump(msg);
      if (dump.kind === 'extControl') return 'microX';
      if (dump.kind === 'all' && (dump.header[0]! & 1) === 1) return 'microX';
      if (dump.kind === 'program') {
        const selector = (dump.header[1]! >> 4) & 3;
        const bank = dump.header[1]! & 7;
        if (bank >= 4) return 'microX';
        if (selector === 0) {
          const slots = dump.data.length / tableSize('program');
          if (slots === 512) return 'X50';
          if (slots === 640) return 'microX';
        }
      }
    } catch {
      /* damaged messages do not participate in detection */
    }
  }
  return 'microX';
}

export function libraryFromSyx(bytes: Uint8Array, device?: DeviceModel): Library {
  const msgs = splitSyx(bytes);
  const resolvedDevice = device ?? detectDeviceFromMessages(msgs);
  const patches: Patch[] = [];
  const counts: Record<string, number> = {};
  let skipped = 0;
  for (const msg of msgs) {
    // valid messages from other manufacturers and non-dump X50 traffic are not damage;
    // only frames that should carry library data but fail to parse are counted
    if (msg.length < 5 || msg[1] !== KORG_ID || (msg[2]! & 0xf0) !== 0x30 || msg[3] !== X50_FAMILY) continue;
    try {
      if (!isDumpFn(parseFrame(msg).fn)) continue;
      const dump = parseDump(msg);
      if (dump.kind === 'all') continue;
      const list = patchesFromDump(dump, resolvedDevice);
      patches.push(...list);
      counts[dump.kind] = (counts[dump.kind] ?? 0) + list.length;
    } catch {
      skipped++;
    }
  }
  return { patches, counts, device: resolvedDevice, skipped };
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
