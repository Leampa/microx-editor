/**
 * Demo mode data — programmatically generated example objects for the offline
 * "explore the demo" experience.
 *
 * These are NOT Korg factory presets: every patch is built from the spec tables
 * with plausible synth-101 values so visitors can evaluate the editor, librarian,
 * combi view, arp grid and sequencer without hardware — and without redistributing
 * the factory ROM data. Names are prefixed DEMO so nobody mistakes them for
 * factory content if they push one into a real synth's RAM edit buffer.
 */
import { SPEC, isParam, type ParamField } from '../../core/spec';
import { PatchEditor } from '../../core/editor';
import { encodeName, newPatch, type Patch } from '../../core/model';
import { patchWithArp, type ArpPattern, type ArpStep } from '../../core/arp';
import { COMBI_TIMBRE_BASE, COMBI_TIMBRE_SIZE, TB } from '../../core/combi';
import type { Library } from '../../core/library';

const programFields = SPEC.tables.program.fields.filter(isParam);

function pf(section: string, name: string): ParamField {
  const f = programFields.find((x) => x.section === section && x.name === name && x.repeat == null);
  if (!f) throw new Error(`spec field not found: ${section} · ${name}`);
  return f;
}

type Tweaks = [section: string, name: string, value: number][];

/**
 * Valid, audible-if-pushed starting point: zeroed data plus the fields that need
 * non-zero values to be in range (velocity zones, pans, tempo) and the musical
 * defaults that make a patch actually make sound (oscillator/amp levels up,
 * sustaining amp EG, open filter, centered pan).
 */
function initProgram(ed: PatchEditor): void {
  const defaults: Tweaks = [
    // oscillator levels + full velocity range
    ['OSCILLATOR 1', 'HI LEVEL', 127],
    ['OSCILLATOR 1', 'LOW LEVEL', 127],
    ['OSCILLATOR 1', 'VEL M.SAMPLE SW', 1],
    ['OSCILLATOR 1', 'VEL ZONE BOTTOM', 1],
    ['OSCILLATOR 1', 'VEL ZONE TOP', 127],
    ['OSCILLATOR 2', 'VEL M.SAMPLE SW', 1],
    ['OSCILLATOR 2', 'VEL ZONE BOTTOM', 1],
    ['OSCILLATOR 2', 'VEL ZONE TOP', 127],
    // amp: level up, sustaining envelope
    ['OSCILLATOR 1 AMPLIFIER', 'LEVEL', 127],
    ['OSCILLATOR 1 AMPLIFIER EG', 'ATTACK TIME', 5],
    ['OSCILLATOR 1 AMPLIFIER EG', 'DECAY TIME', 45],
    ['OSCILLATOR 1 AMPLIFIER EG', 'SUSTAIN LEVEL', 90],
    ['OSCILLATOR 1 AMPLIFIER EG', 'RELEASE TIME', 30],
    // filter: open lowpass, gentle resonance
    ['OSCILLATOR 1 FILTER A', 'FREQUENCY', 99],
    ['OSCILLATOR 1 FILTER', 'RESONANCE', 15],
    // pans centered (documented center is 64)
    ['OSCILLATOR 1 OUTPUT', 'PAN', 64],
    ['OSCILLATOR 2 OUTPUT', 'PAN', 64],
    ['INSERT EFFECT PARAMETERS', 'PAN', 64],
    // arpeggiator in-range defaults
    ['ARPEGGIATOR PARAMETERS', 'TEMPO', 120],
    ['ARPEGGIATOR PARAMETERS', 'VELOCITY', 100],
    ['ARPEGGIATOR PARAMETERS', 'TOP VELOCITY', 127],
    ['ARPEGGIATOR PARAMETERS', 'BOTTOM VELOCITY', 1],
    ['ARPEGGIATOR PARAMETERS', 'GATE', 50],
    ['ARPEGGIATOR PARAMETERS', 'TOP KEY', 127],
  ];
  for (const [section, name, value] of defaults) {
    try {
      ed.setField(pf(section, name), value);
    } catch {
      /* a missing/renamed spec field must never break demo generation */
    }
  }
}

function makeProgram(index: number, name: string, category: number, tweaks: Tweaks): Patch {
  const ed = new PatchEditor(newPatch('program', index));
  initProgram(ed);
  // musical effects baseline: chorus + plate reverb active so the Effects module and its
  // type-dependent parameter blocks render the way a real patched program does
  ed.data[56] = 16; // MFX1 type: 16 = St. Chorus
  ed.data[57] = 1;  // MFX1 on
  ed.data[76] = 55; // MFX2 type: 55 = Reverb Dry Plate
  ed.data[77] = 1;  // MFX2 on
  ed.setName(name);
  try {
    ed.setField(pf('COMMON PARAMETERS', 'CATEGORY'), category);
  } catch { /* category out of range — leave default */ }
  for (const [section, name, value] of tweaks) {
    try {
      ed.setField(pf(section, name), value);
    } catch {
      /* individual tweak invalid for this spec revision — skip, never fail */
    }
  }
  return ed.patch;
}

function makeCombi(index: number, name: string, timbres: { programIndex: number; pan?: number; volume?: number; keyBottom?: number; keyTop?: number }[]): Patch {
  const p = newPatch('combination', index);
  p.data.set(encodeName(name), 0);
  // every timbre starts Off (status 1 in bits 5-7 of chanStat, channel = global 16) —
  // otherwise zeroed rows would read as phantom INT timbres pointing at A000
  for (let i = 0; i < 8; i++) {
    const off = COMBI_TIMBRE_BASE + i * COMBI_TIMBRE_SIZE;
    p.data[off + TB.chanStat] = 16 | (1 << 5);
    p.data[off + TB.pan] = 64;
  }
  for (let i = 0; i < timbres.length && i < 8; i++) {
    const t = timbres[i]!;
    const off = COMBI_TIMBRE_BASE + i * COMBI_TIMBRE_SIZE;
    p.data[off + TB.progNo] = t.programIndex % 128;
    p.data[off + TB.progBank] = Math.floor(t.programIndex / 128);
    // channel 16 = global channel, status 0 = INT
    p.data[off + TB.chanStat] = 16;
    p.data[off + TB.volume] = t.volume ?? 100;
    p.data[off + TB.pan] = t.pan ?? 64;
    p.data[off + TB.keyBottom] = t.keyBottom ?? 0;
    p.data[off + TB.keyTop] = t.keyTop ?? 127;
    p.data[off + TB.velBottom] = 1;
    p.data[off + TB.velTop] = 127;
    p.data[off + TB.bendRange] = 0xe7; // PROG — follow the program's own bend range
    p.data[off + TB.portamento] = 0xff; // PRG
  }
  return p;
}

function makeArp(index: number, name: string, length: number, steps: { pitch: number; gate?: number; velocity?: number }[]): Patch {
  const tone = 60; // template tone C4 — pitch offsets apply on top in fixed-note-off usage
  const pattern: ArpPattern = {
    name,
    type: 0,
    octaveMotion: 0,
    toneMode: 0,
    fixedNoteMode: 0,
    length,
    tones: [tone, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
    steps: Array.from({ length: 48 }, (_, s): ArpStep => {
      const def = steps[s];
      return def
        ? { pitch: def.pitch, gate: def.gate ?? 96, velocity: def.velocity ?? 100, flam: 0, toneMask: 1 }
        : { pitch: 0, gate: 0, velocity: 0, flam: 0, toneMask: 0 };
    }),
    reserved: new Uint8Array(2),
  };
  return patchWithArp(newPatch('arpPattern', index), pattern);
}

function makeNamedShell(kind: 'drumkit' | 'multi' | 'extControl', index: number, name: string): Patch {
  const p = newPatch(kind, index);
  p.data.set(encodeName(name), 0);
  return p;
}

/**
 * Factory-like GLOBAL data for the demo — matches TABLE 4 stock values: master tune/transpose 0,
 * velocity curve index 3 (curve 4 "Normal"), both auto-arps + octave keys on (bitfield 0x38),
 * foot assigns off, flat user scales, factory category names, the documented reserved tail.
 */
export function makeDemoGlobal(): Patch {
  const p = newPatch('global', null);
  const d = p.data;
  d[0] = 0; // master tune 0 cents
  d[1] = 0; // key transpose 0
  d[2] = 3; // velocity curve 4 (Normal)
  d[3] = 2; // reserved aftertouch curve — documented recommended value
  d[4] = 0x38; // prog auto arp + combi auto arp + octave keys on, polarities negative (KORG standard)
  d[5] = 0; // foot sw assign OFF
  d[6] = 0; // foot pedal assign OFF
  // user scales stay zeroed (flat)
  const progCats = ['Keyboard', 'Organ', 'Bell/Mallet', 'Strings', 'Vocal/Airy', 'Brass', 'Woodwind/Reed', 'Guitar/Plucked', 'Bass', 'SlowSynth', 'FastSynth', 'LeadSynth', 'MotionSynth', 'SE', 'Hit/Arpg', 'Drums'];
  const combiCats = ['Keyboard', 'Organ', 'Bell/Mallet/Perc', 'Strings', 'Vocal/Airy', 'Brass', 'Woodwind/Reed', 'Guitar/Plucked', 'Bass', 'SlowSynth', 'FastSynth', 'LeadSynth', 'MotionSynth', 'SE', 'Hit/Arpg', 'Drums'];
  const writeName = (off: number, name: string) => {
    const padded = name.padEnd(16, ' ').slice(0, 16);
    for (let i = 0; i < 16; i++) d[off + i] = padded.charCodeAt(i);
  };
  progCats.forEach((n, i) => writeName(328 + i * 16, n));
  combiCats.forEach((n, i) => writeName(584 + i * 16, n));
  // documented recommended reserved tail 840..849
  [0x7f, 0x00, 0x00, 0x00, 0x0c, 0x7f, 0x7f, 0x00, 0x00, 0x0c].forEach((b, i) => { d[840 + i] = b; });
  return p;
}

/**
 * Believable MULTI for the demo: 16 tracks on channels 1-16, BTH status, volumes 100,
 * pans centered, key/velocity zones full-range, programs pointing at the demo library.
 */
function makeDemoMulti(index: number, name: string): Patch {
  const p = newPatch('multi', index);
  p.data.set(encodeName(name), 0);
  p.data[96] = 120; // combi-shared arp tempo
  const demoPrograms = [4, 0, 2, 1, 3, 5, 128, 129, 512, 513, 4, 0, 2, 1, 3, 5];
  for (let t = 0; t < 16; t++) {
    const base = 128 + t * 28; // TRACK n PARAMETER stride, measured from the spec table
    const prog = demoPrograms[t] ?? 0;
    p.data[base + 0] = prog % 128; // PROGRAM NO.
    p.data[base + 1] = Math.floor(prog / 128); // PROGRAM BANK
    p.data[base + 2] = (t & 0x0f) | (2 << 5); // channel t+1 (low bits) + status BTH (2) in bits 5-7
    p.data[base + 5] = 100; // VOLUME
    p.data[base + 11] = 64; // PAN center
    p.data[base + 21] = 127; // KEY Z TOP
    p.data[base + 22] = 0; // KEY Z BOTTOM
    p.data[base + 24] = 127; // VEL Z TOP
    p.data[base + 25] = 1; // VEL Z BOTTOM
    p.data[base + 16] = 1; // BUS SELECT L/R
  }
  return p;
}

export interface DemoLibrary extends Library {
  /** the program the demo opens in the editor — a feature-rich one (arp on, double osc) */
  featuredProgram: Patch;
  /** populates the combination module so visitors can evaluate the timbre table offline */
  featuredCombination: Patch;
  /** factory-like global settings so the Global module renders populated offline */
  featuredGlobal: Patch;
}

/** Build the whole demo library. Pure data — deterministic, no randomness, no factory content. */
export function buildDemoLibrary(): DemoLibrary {
  const programs: Patch[] = [
    // bank A — the core tour set
    makeProgram(0, 'DEMO ANALOG BASS', 8, [
      ['COMMON PARAMETERS', 'OSCILLATOR MODE', 0],
      ['OSCILLATOR 1 PITCH', 'OCTAVE', -1],
      ['OSCILLATOR 1 FILTER A', 'FREQUENCY', 52],
      ['OSCILLATOR 1 FILTER', 'RESONANCE', 30],
      ['OSCILLATOR 1 FILTER A', 'EG INTENSITY', 35],
      ['OSCILLATOR 1 AMPLIFIER EG', 'SUSTAIN LEVEL', 99],
      ['OSCILLATOR 1 AMPLIFIER EG', 'RELEASE TIME', 12],
    ]),
    makeProgram(1, 'DEMO SAW LEAD', 11, [
      ['COMMON PARAMETERS', 'OSCILLATOR MODE', 1],
      ['OSCILLATOR 1 FILTER A', 'FREQUENCY', 72],
      ['OSCILLATOR 1 FILTER', 'RESONANCE', 24],
      ['OSCILLATOR 1 AMPLIFIER EG', 'ATTACK TIME', 2],
      ['OSCILLATOR 1 AMPLIFIER EG', 'SUSTAIN LEVEL', 95],
      ['INSERT EFFECT PARAMETERS', 'Effect Type', 20],
    ]),
    makeProgram(2, 'DEMO WARM PAD', 3, [
      ['COMMON PARAMETERS', 'OSCILLATOR MODE', 1],
      ['OSCILLATOR 1 AMPLIFIER EG', 'ATTACK TIME', 45],
      ['OSCILLATOR 1 AMPLIFIER EG', 'RELEASE TIME', 60],
      ['OSCILLATOR 1 FILTER A', 'FREQUENCY', 64],
      ['OSCILLATOR 1 FILTER', 'RESONANCE', 8],
      ['MASTER EFFECT PARAMETERS', 'MFX1 Effect Type', 52],
    ]),
    makeProgram(3, 'DEMO EP KEYS', 0, [
      ['OSCILLATOR 1 AMPLIFIER EG', 'ATTACK TIME', 0],
      ['OSCILLATOR 1 AMPLIFIER EG', 'DECAY TIME', 55],
      ['OSCILLATOR 1 AMPLIFIER EG', 'SUSTAIN LEVEL', 60],
      ['OSCILLATOR 1 FILTER A', 'FREQUENCY', 80],
      ['MASTER EFFECT PARAMETERS', 'MFX1 Effect Type', 16],
    ]),
    makeProgram(4, 'DEMO ARP COMP', 14, [
      ['COMMON PARAMETERS', 'OSCILLATOR MODE', 1],
      ['ARPEGGIATOR PARAMETERS', 'SWITCH', 1],
      ['ARPEGGIATOR PARAMETERS', 'PATTERN NO.', 5], // resolves to a factory preset index range — arp module explains
      ['ARPEGGIATOR PARAMETERS', 'LATCH', 1],
      ['OSCILLATOR 1 AMPLIFIER EG', 'SUSTAIN LEVEL', 99],
      ['OSCILLATOR 1 FILTER A', 'FREQUENCY', 68],
    ]),
    makeProgram(5, 'DEMO DRUMS', 15, [
      ['COMMON PARAMETERS', 'OSCILLATOR MODE', 2],
      ['OSCILLATOR 1', 'HI SAMPLE NO.', 0],
    ]),
    // bank B — sequencer-oriented pair
    makeProgram(128, 'DEMO SEQ BASS', 8, [
      ['OSCILLATOR 1 PITCH', 'OCTAVE', -1],
      ['OSCILLATOR 1 FILTER A', 'FREQUENCY', 58],
      ['OSCILLATOR 1 AMPLIFIER EG', 'SUSTAIN LEVEL', 85],
      ['ARPEGGIATOR PARAMETERS', 'SWITCH', 1],
    ]),
    makeProgram(129, 'DEMO STRINGS', 3, [
      ['COMMON PARAMETERS', 'OSCILLATOR MODE', 1],
      ['OSCILLATOR 1 AMPLIFIER EG', 'ATTACK TIME', 30],
      ['OSCILLATOR 1 AMPLIFIER EG', 'SUSTAIN LEVEL', 99],
      ['OSCILLATOR 1 FILTER A', 'FREQUENCY', 74],
    ]),
    // bank E — shows off the microX-only fifth bank in the librarian
    makeProgram(512, 'DEMO E PAD', 9, [
      ['COMMON PARAMETERS', 'OSCILLATOR MODE', 1],
      ['OSCILLATOR 1 AMPLIFIER EG', 'ATTACK TIME', 60],
      ['OSCILLATOR 1 AMPLIFIER EG', 'RELEASE TIME', 70],
      ['OSCILLATOR 1 FILTER', 'RESONANCE', 20],
    ]),
    makeProgram(513, 'DEMO E PLUCK', 7, [
      ['OSCILLATOR 1 AMPLIFIER EG', 'ATTACK TIME', 0],
      ['OSCILLATOR 1 AMPLIFIER EG', 'SUSTAIN LEVEL', 20],
      ['OSCILLATOR 1 AMPLIFIER EG', 'DECAY TIME', 35],
      ['OSCILLATOR 1 FILTER A', 'FREQUENCY', 85],
    ]),
  ];

  const combinations: Patch[] = [
    makeCombi(0, 'DEMO LAYER KEYS', [
      { programIndex: 3, pan: 54 },
      { programIndex: 2, pan: 74, volume: 82 },
    ]),
    makeCombi(1, 'DEMO BASS/LEAD', [
      { programIndex: 0, keyTop: 59 },
      { programIndex: 1, keyBottom: 60, volume: 96 },
    ]),
  ];

  const arpPatterns: Patch[] = [
    makeArp(0, 'DEMO UP/DOWN 8', 8, [
      { pitch: 0 }, { pitch: 7 }, { pitch: 12 }, { pitch: 19 },
      { pitch: 24 }, { pitch: 19 }, { pitch: 12 }, { pitch: 7 },
    ]),
    makeArp(1, 'DEMO GATE 16', 16, [
      { pitch: 0, velocity: 110 }, { pitch: 0, gate: 40, velocity: 70 }, { pitch: 12, velocity: 90 }, { pitch: 0, gate: 40, velocity: 70 },
      { pitch: 7, velocity: 100 }, { pitch: 0, gate: 40, velocity: 70 }, { pitch: 12, velocity: 95 }, { pitch: 0, gate: 40, velocity: 70 },
      { pitch: 0, velocity: 110 }, { pitch: 0, gate: 40, velocity: 70 }, { pitch: 19, velocity: 90 }, { pitch: 0, gate: 40, velocity: 70 },
      { pitch: 12, velocity: 100 }, { pitch: 7, velocity: 85 }, { pitch: 12, velocity: 90 }, { pitch: 24, velocity: 100 },
    ]),
    makeArp(2, 'DEMO OCTAVE POP', 8, [
      { pitch: 0, velocity: 105 }, { pitch: 12, velocity: 80 }, { pitch: 0, velocity: 95 }, { pitch: 12, velocity: 80 },
      { pitch: 7, velocity: 105 }, { pitch: 19, velocity: 80 }, { pitch: 12, velocity: 95 }, { pitch: 24, velocity: 90 },
    ]),
  ];

  const drumkits: Patch[] = [makeNamedShell('drumkit', 0, 'DEMO KIT')];
  const multis: Patch[] = [makeDemoMulti(0, 'DEMO MULTI')];
  const globals: Patch[] = [makeDemoGlobal()];

  const patches = [...programs, ...combinations, ...arpPatterns, ...drumkits, ...multis, ...globals];
  const counts: Record<string, number> = {};
  for (const p of patches) counts[p.kind] = (counts[p.kind] ?? 0) + 1;

  return { patches, counts, device: 'microX', skipped: 0, featuredProgram: programs[4]!, featuredCombination: combinations[0]!, featuredGlobal: globals[0]! };
}
