/**
 * Patch-driven availability of the OSC2 chain (Oscillator 2, Filter 2, Amp 2).
 *
 * Hardware evidence (video capture 2026-12-11, PROG PAGE MENU): the microX panel ghosts
 * Filter 2 when COMMON PARAMETERS › OSCILLATOR MODE is Single. The OSC2 bytes still exist
 * in the dump (a copy of OSC1) but are unused.
 *
 * DRUMS_MODE_AVAILABILITY_UNVERIFIED: what the panel ghosts in Drums mode has not been
 * captured on hardware yet — until then Drums keeps the full chain available.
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
  // Double (1): full chain. Drums (2): kept available — see file header note.
  return { osc2: true, filter2: true, amp2: true, reasons: { osc2: null, filter2: null, amp2: null } };
}
