/**
 * Human-readable labels for the Korg AMS (Alternate Modulation Source) enum.
 * The spec carries the panel strings verbatim — Triton-era abbreviations written
 * for a two-line LCD ("JS+Y:CC#01", "KnobMod1 [+]", "Flt KTrk +/+"). One shared
 * list feeds ~55 modulation-source parameters, so a single presentation-layer
 * map covers every dropdown without touching the spec data.
 *
 * Semantics verified against the Korg Triton/microX parameter guides:
 * - JS X is the joystick horizontal axis = pitch bend; +Y/-Y are up/down
 * - "JS±Y & AT/2" combines joystick and aftertouch, aftertouch at half depth
 * - KnobMod:#1x knobs are bipolar (12 o'clock = 0, left negative, right positive);
 *   the [+] variants are positive-only (far left = 0) — both need the realtime
 *   knobs assigned to B-mode on the synth
 * - Ribbon/Slider sources belong to the Triton hardware the list was inherited
 *   from — neither exists on the microX/X50
 *
 * Labels are front-loaded so a truncated closed select still reads meaningfully.
 * Unmapped labels pass through unchanged.
 */
const AMS_LABELS: Record<string, string> = {
  'Flt KTrk +/+': 'Filter key tracking +/+',
  'Flt KTrk +/-': 'Filter key tracking +/-',
  'Flt KTrk 0/+': 'Filter key tracking 0/+',
  'Flt KTrk +/0': 'Filter key tracking +/0',
  'Amp KTrk +/+': 'Amp key tracking +/+',
  'Amp KTrk +/-': 'Amp key tracking +/-',
  'Amp KTrk 0/+': 'Amp key tracking 0/+',
  'Amp KTrk +/0': 'Amp key tracking +/0',
  'Note Number': 'Note number (keyboard position)',
  'Poly After': 'Poly aftertouch (per-key pressure)',
  'After Touch': 'Channel aftertouch',
  'JS X': 'Joystick left/right (pitch bend)',
  'JS+Y:CC#01': 'Joystick up (CC#01 · mod wheel)',
  'JS-Y:CC#02': 'Joystick down (CC#02)',
  'JS+Y & AT/2': 'Joystick up + aftertouch at half depth',
  'JS-Y & AT/2': 'Joystick down + aftertouch at half depth',
  'Pedal:CC#04': 'Foot pedal (CC#04)',
  'Ribbon:CC#16': 'Ribbon (CC#16) — not on microX/X50',
  'Slider:CC#18': 'Value slider (CC#18) — not on microX/X50',
  'KnobMod1:#17': 'Knob 1 bipolar (CC#17 · B-mode)',
  'KnobMod2:#19': 'Knob 2 bipolar (CC#19 · B-mode)',
  'KnobMod3:#20': 'Knob 3 bipolar (CC#20 · B-mode)',
  'KnobMod4:#21': 'Knob 4 bipolar (CC#21 · B-mode)',
  'KnobMod1 [+]': 'Knob 1 positive-only (CC#17 · B-mode)',
  'KnobMod2 [+]': 'Knob 2 positive-only (CC#19 · B-mode)',
  'KnobMod3 [+]': 'Knob 3 positive-only (CC#20 · B-mode)',
  'KnobMod4 [+]': 'Knob 4 positive-only (CC#21 · B-mode)',
  'Damper:#64': 'Damper / sustain pedal (CC#64)',
  'Porta.SW:#65': 'Portamento switch (CC#65)',
  'Sostenuto:#66': 'Sostenuto pedal (CC#66)',
  'Soft:CC#67': 'Soft pedal (CC#67)',
  'SW 1:CC#80': 'Switch 1 (CC#80)',
  'SW 2:CC#81': 'Switch 2 (CC#81)',
  'Foot SW:#82': 'Foot switch (CC#82)',
  'MIDI:CC#83': 'MIDI CC#83',
  'Tempo': 'Tempo (MIDI clock)',
};

/** Display label for a spec enum option — friendly AMS names where known. */
export function modSourceLabel(label: string): string {
  return AMS_LABELS[label] ?? label;
}
