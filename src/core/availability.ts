/**
 * Patch-driven availability of the OSC2 chain (Oscillator 2, Filter 2, Amp 2).
 *
 * Hardware evidence (video capture 2026-12-11, PROG PAGE MENU): the microX panel ghosts
 * Filter 2 when COMMON PARAMETERS › OSCILLATOR MODE is Single. The OSC2 bytes still exist
 * in the dump (a copy of OSC1) but are unused.
 *
 * DRUMS MODE (hardware-verified 2026-12-12, video VID_20261212_221138, "STANDARD KIT"
 * bank g(d)): the panel page menu ghosts Filter 2 in Drums mode too. The amp entry is
 * merged into a single "Amp 1/2" page — the hardware keeps amp editing available, so
 * the app does too. No osc entry exists in the page menu at all, so Oscillator 2
 * availability has no hardware evidence either way and stays available.
 */
import { SPEC, isParam } from './spec';
import { getRaw } from './fields';

export interface ChainAvailability {
  osc2: boolean;
  filter2: boolean;
  amp2: boolean;
  reasons: Record<'osc2' | 'filter2' | 'amp2', string | null>;
}

const oscModeField = SPEC.tables.program.fields.filter(isParam).find((f) => f.name === 'OSCILLATOR MODE');

/** 0 Single / 1 Double / 2 Drums, straight from the program dump; defaults to Double when unknown. */
export function oscillatorMode(data: Uint8Array): number {
  if (!oscModeField) return 1;
  return getRaw(data, oscModeField);
}

export function programAvailability(data: Uint8Array): ChainAvailability {
  const mode = oscillatorMode(data);
  if (mode === 0) {
    const reason = 'Oscillator Mode is Single — OSC 2 is not used';
    return { osc2: false, filter2: false, amp2: false, reasons: { osc2: reason, filter2: reason, amp2: reason } };
  }
  if (mode === 2) {
    const reason = 'Oscillator Mode is Drums — Filter 2 is ghosted on the panel (hardware-verified)';
    return { osc2: true, filter2: false, amp2: true, reasons: { osc2: null, filter2: reason, amp2: null } };
  }
  return { osc2: true, filter2: true, amp2: true, reasons: { osc2: null, filter2: null, amp2: null } };
}
