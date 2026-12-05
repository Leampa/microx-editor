/**
 * Classic-mode page map: the structure of the microX/X50 panel UI as seen on the
 * hardware LCD (reference: owner-shot videos of a working unit, Dec 2026), mapped
 * onto the spec.json `program` table so every editable parameter is reachable from
 * the same page/tab the device would show it on.
 *
 * Vocabulary:
 *  - PAGE    one of the 10 top-level PROG pages (0 Play … 9 Ed-MasterFX), cycled by
 *            the panel PAGE-/PAGE+ keys and direct-selectable in the PAGE MENU.
 *  - TAB     the bottom-row tabs inside a page (e.g. Ed-Filter1: Basic/Mod.1/Mod.2/lfoMod/EG).
 *            Tabs marked `right` sit at the far right of the tab row on the device
 *            (Ext.Ctrl, Audition, Controls).
 *  - GROUP   a bold-titled block inside a tab body ("Oscillator", "Voice Assign"…).
 *
 * Mapping rules are section-based: each group lists exact spec.json section names,
 * optionally filtered by field-name include/exclude lists, because the device does
 * not distribute fields 1:1 with the MIDI table sections (e.g. OCTAVE/TRANSPOSE/TUNE
 * live in 'OSCILLATOR x PITCH' in the table but on Ed-Basic on the panel; SEND1/2
 * live in 'OSCILLATOR x OUTPUT' but on the Ed-InsertFX BUS tab).
 *
 * The split is a careful v1 approximation — refinements belong here, not in the
 * components. `collectCoverage()` verifies no parameter fell through the cracks.
 */
import { SPEC, isParam, type ParamField } from '../../core/spec';

// --- types --------------------------------------------------------------------------------------

export type FxSlotId = 'ifx' | 'mfx1' | 'mfx2';

/** Selects fields of one spec section, optionally filtered by exact spec field names. */
export interface FieldRule {
  /** exact section name of spec.json, e.g. 'OSCILLATOR 1 FILTER A' */
  section: string;
  /** when present, only these field names (exact spec spelling) are taken */
  include?: readonly string[];
  /** drop these field names (applied after include) */
  exclude?: readonly string[];
}

/** A titled block inside a tab body. `fxSlot` renders the dynamic per-effect parameters instead. */
export interface FieldGroup {
  label?: string;
  rules?: readonly FieldRule[];
  /** dynamic effect-parameter block for an effect slot (the 16-byte area whose layout depends on the effect type) */
  fxSlot?: FxSlotId;
}

/** Renderers for the tabs that are not plain spec-field grids. */
export type PseudoKind =
  | 'program'   // PROG 0 Play Program Select: bank/category/big patch name/knob labels/tempo
  | 'pedit'     // Performance Editor: 8 macro sliders (not part of the program dump — inventory)
  | 'extctrl'   // Ext.Control: CC assignments live in separate ext-control objects — inventory
  | 'audition'  // panel audition riff trigger — not a parameter at all
  | 'inventory';// generic read-only placeholder

export interface ClassicTab {
  id: string;
  /** short bottom-tab label as printed on the device */
  label: string;
  /** context title used in the status bar ("Prog Basic", "ScanZone"…) */
  title: string;
  /** right-aligned special tab position (Ext.Ctrl / Audition / Controls on the hardware) */
  right?: boolean;
  pseudo?: PseudoKind;
  groups?: readonly FieldGroup[];
  /** explanation shown on inventory/placeholder tabs */
  note?: string;
}

export interface ClassicPage {
  id: string;
  /** 0-9, the PAGE-/+ order */
  index: number;
  /** status-bar page label: 'PROG 4:Ed-Filter1' uses `label` = 'Ed-Filter1' */
  label: string;
  /** label inside the PAGE MENU grid ('Filter1') */
  menuLabel: string;
  tabs: readonly ClassicTab[];
}

// --- section name constants (exact spec.json spelling) ------------------------------------------

const S = {
  ifx: 'INSERT EFFECT PARAMETERS',
  mfx: 'MASTER EFFECT PARAMETERS',
  arp: 'ARPEGGIATOR PARAMETERS',
  common: 'COMMON PARAMETERS',
  pitchEg: 'PITCH EG',
  osc1: 'OSCILLATOR 1',
  osc1lfo1: 'OSCILLATOR 1 LFO 1',
  osc1lfo2: 'OSCILLATOR 1 LFO 2',
  osc1pitch: 'OSCILLATOR 1 PITCH',
  osc1filter: 'OSCILLATOR 1 FILTER',
  osc1filterA: 'OSCILLATOR 1 FILTER A',
  osc1filterB: 'OSCILLATOR 1 FILTER B',
  osc1filterEg: 'OSCILLATOR 1 FILTER EG',
  osc1filterKtrk: 'OSCILLATOR 1 FILTER KEYBOARD TRACK',
  osc1amp: 'OSCILLATOR 1 AMPLIFIER',
  osc1ampEg: 'OSCILLATOR 1 AMPLIFIER EG',
  osc1ampKtrk: 'OSCILLATOR 1 AMPLIFIER KEYBOARD TRACK',
  osc1out: 'OSCILLATOR 1 OUTPUT',
  osc2: 'OSCILLATOR 2',
  osc2lfo1: 'OSCILLATOR 2 LFO 1',
  osc2lfo2: 'OSCILLATOR 2 LFO 2',
  osc2pitch: 'OSCILLATOR 2 PITCH',
  osc2filter: 'OSCILLATOR 2 FILTER',
  osc2filterA: 'OSCILLATOR 2 FILTER A',
  osc2filterB: 'OSCILLATOR 2 FILTER B',
  osc2filterEg: 'OSCILLATOR 2 FILTER EG',
  osc2filterKtrk: 'OSCILLATOR 2 FILTER KEYBOARD TRACK',
  osc2amp: 'OSCILLATOR 2 AMPLIFIER',
  osc2ampEg: 'OSCILLATOR 2 AMPLIFIER EG',
  osc2ampKtrk: 'OSCILLATOR 2 AMPLIFIER KEYBOARD TRACK',
  osc2out: 'OSCILLATOR 2 OUTPUT',
} as const;

// field-name fragments reused across rules (exact spec spelling)
const PITCH_BASIC = ['OCTAVE', 'TRANSPOSE', 'TUNE'] as const;
const PITCH_LFO = [
  'INT BY OSC-1 LFO 1', 'INT BY OSC-1 LFO 2',
  'LFO1 INT BY JS(+Y)', 'LFO2 INT BY JS(+Y)',
  'A.M.SOURCE(LFO1INT)', 'INT BY A.M.(LFO1INT)',
  'A.M.SOURCE(LFO2INT)', 'INT BY A.M.(LFO2INT)',
] as const;
const FILTER_AB_MOD1 = ['KBD TRACK INTENSITY', 'EG INTENSITY', 'EG VELOCITY', 'INT BY A.M.(EG)'] as const;
const FILTER_AB_MOD2 = ['A.M.SOURCE(MOD1)', 'INT BY A.M.(MOD1)', 'A.M.SOURCE(MOD2)', 'INT BY A.M.(MOD2)'] as const;
const FILTER_AB_LFO = [
  'INT BY LFO 1', 'INT BY LFO 2', 'LFO 1 BY JS(-Y)', 'LFO 2 BY JS(-Y)',
  'INT BY A.M.(LFO1)', 'INT BY A.M.(LFO2)',
] as const;
const AMP_MOD = [
  'A.M.SOURCE', 'INT BY A.M.', 'INT BY LFO 1', 'INT BY LFO 2',
  'A.M.SOURCE(LFO1)', 'INT BY A.M.(LFO1)', 'A.M.SOURCE(LFO2)', 'INT BY A.M.(LFO2)',
] as const;
const ARP_SETUP = [
  'TEMPO', 'SWITCH', 'PATTERN NO.', 'OCTAVE', 'RESOLUTION',
  'GATE', 'VELOCITY', 'SWING', 'SORT', 'LATCH', 'KEY SYNC.', 'KEYBOARD',
] as const;
const ARP_ZONE = ['TOP KEY', 'BOTTOM KEY', 'TOP VELOCITY', 'BOTTOM VELOCITY'] as const;
export const COMMON_CTRLS = [
  'SW 1 ASSIGN TYPE', 'SW1 TOGGLE/MOMENTARY', 'SW 1 ON/OFF',
  'SW 2 ASSIGN TYPE', 'SW2 TOGGLE/MOMENTARY', 'SW 2 ON/OFF',
  'KNOB 1 ASSIGN TYPE', 'REALTIME CONTROLS', 'REALTIME CONTROLS MSB',
  'KNOB 2 ASSIGN', 'KNOB 3 ASSIGN', 'KNOB 4 ASSIGN',
] as const;
const MFX_EQ = [
  'Master EQ Low Gain', 'Master EQ Mid Gain', 'Master EQ High Gain',
  'Master EQ Low Fc', 'Master EQ Mid Fc', 'Master EQ High Fc', 'Master EQ Mid Q',
  'Master EQ Low DMod', 'Master EQ High DMod',
] as const;

// --- the PROG page map ---------------------------------------------------------------------------

export const PROG_PAGES: readonly ClassicPage[] = [
  {
    id: 'play', index: 0, label: 'Play', menuLabel: 'Play',
    tabs: [
      {
        id: 'program', label: 'Program', title: 'Program', pseudo: 'program',
        groups: [
          { label: 'Tempo', rules: [{ section: S.arp, include: ['TEMPO'] }] },
          {
            label: 'Program', rules: [
              { section: S.common, include: ['CATEGORY'] },
              { section: S.common, include: ['KNOB 1 ASSIGN TYPE', 'KNOB 2 ASSIGN', 'KNOB 3 ASSIGN', 'KNOB 4 ASSIGN', 'REALTIME CONTROLS', 'REALTIME CONTROLS MSB'] },
            ],
          },
        ],
      },
      {
        id: 'pedit', label: 'P.Edit', title: 'Perform. Edit', pseudo: 'pedit',
        note: 'The Performance Editor on the panel is a macro layer (Octave/Stretch/OSC Bal/Level/Attack/Decay/IFX Bal/MFX Bal) that rewrites several synthesis parameters at once. It is not a parameter block of the program dump, so this v1 shows it read-only.',
      },
      {
        id: 'arp', label: 'Arp', title: 'Arp',
        groups: [
          {
            label: 'Arpeggiator',
            rules: [{ section: S.arp, include: ['TEMPO', 'SWITCH', 'PATTERN NO.', 'OCTAVE', 'RESOLUTION'] }],
          },
          {
            label: 'Control',
            rules: [{ section: S.arp, include: ['SORT', 'LATCH', 'KEY SYNC.', 'KEYBOARD', 'GATE', 'VELOCITY', 'SWING'] }],
          },
        ],
      },
      {
        id: 'extctrl', label: 'Ext.Ctrl', title: 'Ext.Control', right: true, pseudo: 'extctrl',
        note: 'Ext.Control assignments are separate objects (64 setups of 40 bytes, microX only) — they are not stored in the program dump. Editing them belongs to a future ext-control editor.',
      },
    ],
  },
  {
    id: 'ed-basic', index: 1, label: 'Ed-Basic', menuLabel: 'Basic',
    tabs: [
      {
        id: 'basic', label: 'Basic', title: 'Prog Basic',
        groups: [
          { label: 'Oscillator', rules: [{ section: S.common, include: ['OSCILLATOR MODE'] }] },
          {
            label: 'Voice Assign',
            rules: [{ section: S.common, include: ['ASSIGN', 'HOLD', 'SINGLE TRIGGER', 'LEGATO', 'PRIORITY'] }],
          },
          {
            label: 'Scale',
            rules: [{ section: S.common, include: ['SCALE TYPE', 'SCALE KEY', 'RANDOM INTENSITY'] }],
          },
        ],
      },
      {
        id: 'osc1', label: 'OSC1', title: 'OSC1',
        groups: [
          {
            label: 'OSC1 Multisample',
            rules: [
              { section: S.osc1, exclude: ['VEL M.SAMPLE SW', 'VEL ZONE BOTTOM', 'VEL ZONE TOP'] },
              { section: S.common, include: ['USE DKIT SETTING'] },
            ],
          },
          { label: 'Pitch', rules: [{ section: S.osc1pitch, include: PITCH_BASIC }] },
        ],
      },
      {
        id: 'osc2', label: 'OSC2', title: 'OSC2',
        groups: [
          {
            label: 'OSC2 Multisample',
            rules: [{ section: S.osc2, exclude: ['VEL M.SAMPLE SW', 'VEL ZONE BOTTOM', 'VEL ZONE TOP'] }],
          },
          { label: 'Pitch', rules: [{ section: S.osc2pitch, include: PITCH_BASIC }] },
        ],
      },
      {
        id: 'vzone', label: 'V.Zone', title: 'Vel.Zone',
        groups: [
          { label: 'OSC1', rules: [{ section: S.osc1, include: ['VEL M.SAMPLE SW', 'VEL ZONE BOTTOM', 'VEL ZONE TOP'] }] },
          { label: 'OSC2', rules: [{ section: S.osc2, include: ['VEL M.SAMPLE SW', 'VEL ZONE BOTTOM', 'VEL ZONE TOP'] }] },
        ],
      },
      {
        id: 'audition', label: 'Audition', title: 'Audition', right: true, pseudo: 'audition',
        note: 'Audition plays a riff (RIFF NO., stored with the master-effect block) on the panel. Triggering it is a panel function, not a parameter — the riff selection itself lives in Ed-MasterFX Setup.',
      },
    ],
  },
  {
    id: 'ed-pitch', index: 2, label: 'Ed-Pitch', menuLabel: 'Pitch',
    tabs: [
      {
        id: 'osc1', label: 'OSC1', title: 'OSC1',
        groups: [
          { label: 'Pitch', rules: [{ section: S.osc1pitch, exclude: [...PITCH_BASIC, ...PITCH_LFO, 'PORTAMENTO', 'PORTAMENTO FINGERED', 'PORTAMENTO TIME'] }] },
          { label: 'Portamento', rules: [{ section: S.osc1pitch, include: ['PORTAMENTO', 'PORTAMENTO FINGERED', 'PORTAMENTO TIME'] }] },
        ],
      },
      {
        id: 'osc1lfo', label: 'OS1lfo', title: 'OSC1 LFO mod',
        groups: [{ label: 'Pitch LFO Mod.', rules: [{ section: S.osc1pitch, include: PITCH_LFO }] }],
      },
      {
        id: 'osc2', label: 'OSC2', title: 'OSC2',
        groups: [
          { label: 'Pitch', rules: [{ section: S.osc2pitch, exclude: [...PITCH_BASIC, ...PITCH_LFO, 'PORTAMENTO', 'PORTAMENTO FINGERED', 'PORTAMENTO TIME'] }] },
          { label: 'Portamento', rules: [{ section: S.osc2pitch, include: ['PORTAMENTO', 'PORTAMENTO FINGERED', 'PORTAMENTO TIME'] }] },
        ],
      },
      {
        id: 'osc2lfo', label: 'OS2lfo', title: 'OSC2 LFO mod',
        groups: [{ label: 'Pitch LFO Mod.', rules: [{ section: S.osc2pitch, include: PITCH_LFO }] }],
      },
      {
        id: 'eg', label: 'EG', title: 'Pitch EG',
        groups: [{ label: 'Pitch EG', rules: [{ section: S.pitchEg }] }],
      },
    ],
  },
  {
    id: 'ed-lfos', index: 3, label: 'Ed-LFOs', menuLabel: 'LFOs',
    tabs: [
      { id: 'osc1lfo1', label: 'O1LF01', title: 'OSC1 LF01', groups: [{ label: 'OSC1 LFO1', rules: [{ section: S.osc1lfo1 }] }] },
      { id: 'osc1lfo2', label: '1 LF02', title: 'OSC1 LF02', groups: [{ label: 'OSC1 LFO2', rules: [{ section: S.osc1lfo2 }] }] },
      { id: 'osc2lfo1', label: '2 LF01', title: 'OSC2 LF01', groups: [{ label: 'OSC2 LFO1', rules: [{ section: S.osc2lfo1 }] }] },
      { id: 'osc2lfo2', label: '2 LF02', title: 'OSC2 LF02', groups: [{ label: 'OSC2 LFO2', rules: [{ section: S.osc2lfo2 }] }] },
    ],
  },
  ...filterPage(4, 'Ed-Filter1', 'Filter1', {
    filter: S.osc1filter, filterA: S.osc1filterA, filterB: S.osc1filterB,
    filterEg: S.osc1filterEg, filterKtrk: S.osc1filterKtrk, oscTag: 'Filter1',
  }),
  ...filterPage(5, 'Ed-Filter2', 'Filter2', {
    filter: S.osc2filter, filterA: S.osc2filterA, filterB: S.osc2filterB,
    filterEg: S.osc2filterEg, filterKtrk: S.osc2filterKtrk, oscTag: 'Filter2',
  }),
  {
    id: 'ed-amp', index: 6, label: 'Ed-Amp1/2', menuLabel: 'Amp1/2',
    tabs: [
      ...ampTabs('1', S.osc1amp, S.osc1ampEg, S.osc1ampKtrk, S.osc1out),
      ...ampTabs('2', S.osc2amp, S.osc2ampEg, S.osc2ampKtrk, S.osc2out),
    ],
  },
  {
    id: 'ed-arpctrls', index: 7, label: 'Ed-Arp/Ctrls', menuLabel: 'Arp/Controls',
    tabs: [
      {
        id: 'setup', label: 'Setup', title: 'Arp Setup',
        groups: [
          { label: 'Arpeggiator', rules: [{ section: S.arp, include: ARP_SETUP }] },
        ],
      },
      {
        id: 'zone', label: 'Zone', title: 'ScanZone',
        groups: [
          { label: 'Scan Zone', rules: [{ section: S.arp, include: ARP_ZONE }] },
        ],
      },
      {
        id: 'controls', label: 'Controls', title: 'Controls', right: true,
        groups: [
          {
            label: 'SW1/SW2',
            rules: [{
              section: S.common,
              include: ['SW 1 ASSIGN TYPE', 'SW1 TOGGLE/MOMENTARY', 'SW 1 ON/OFF', 'SW 2 ASSIGN TYPE', 'SW2 TOGGLE/MOMENTARY', 'SW 2 ON/OFF'],
            }],
          },
          {
            label: 'Knobs',
            rules: [{
              section: S.common,
              include: ['KNOB 1 ASSIGN TYPE', 'KNOB 2 ASSIGN', 'KNOB 3 ASSIGN', 'KNOB 4 ASSIGN', 'REALTIME CONTROLS', 'REALTIME CONTROLS MSB'],
            }],
          },
        ],
      },
    ],
  },
  {
    id: 'ed-insertfx', index: 8, label: 'Ed-InsertFX', menuLabel: 'Insert Effect',
    tabs: [
      {
        id: 'bus', label: 'BUS', title: 'BUS',
        groups: [
          { label: 'BUS Select', rules: [{ section: S.common, include: ['BUS SELECT'] }] },
          {
            label: 'MFX Send',
            rules: [
              { section: S.osc1out, include: ['SEND1 (TO MFX1)', 'SEND2 (TO MFX2)'] },
              { section: S.osc2out, include: ['SEND1 (TO MFX1)', 'SEND2 (TO MFX2)'] },
            ],
          },
        ],
      },
      {
        id: 'setup', label: 'Setup', title: 'IFX Setup',
        groups: [
          { label: 'Insert Effect', rules: [{ section: S.ifx }] },
        ],
      },
      {
        id: 'ifx', label: 'IFX', title: 'IFX',
        groups: [
          { label: 'IFX', fxSlot: 'ifx' },
        ],
      },
    ],
  },
  {
    id: 'ed-masterfx', index: 9, label: 'Ed-MasterFX', menuLabel: 'Master Effect',
    tabs: [
      {
        id: 'setup', label: 'Setup', title: 'Setup',
        groups: [
          { label: 'Master Effect', rules: [{ section: S.mfx, exclude: MFX_EQ }] },
        ],
      },
      { id: 'mfx1', label: 'MFX1', title: 'MFX1', groups: [{ label: 'MFX1', fxSlot: 'mfx1' }] },
      { id: 'mfx2', label: 'MFX2', title: 'MFX2', groups: [{ label: 'MFX2', fxSlot: 'mfx2' }] },
      {
        id: 'meq', label: 'MEQ', title: 'Master EQ',
        groups: [{ label: 'Master EQ', rules: [{ section: S.mfx, include: MFX_EQ }] }],
      },
    ],
  },
];

/** Ed-Filter1/2 are structurally identical — one factory, parameterized by oscillator sections. */
function filterPage(
  index: number, label: string, menuLabel: string,
  sec: { filter: string; filterA: string; filterB: string; filterEg: string; filterKtrk: string; oscTag: string },
): ClassicPage[] {
  const { filter, filterA, filterB, filterEg, filterKtrk, oscTag } = sec;
  return [{
    id: label.toLowerCase(), index, label, menuLabel,
    tabs: [
      {
        id: 'basic', label: 'Basic', title: 'Basic',
        groups: [
          { label: oscTag, rules: [{ section: filter, include: ['TYPE', 'TRIM', 'RESONANCE'] }] },
          { label: 'A', rules: [{ section: filterA, include: ['FREQUENCY'] }] },
          { label: 'B', rules: [{ section: filterB, include: ['FREQUENCY'] }] },
        ],
      },
      {
        id: 'mod1', label: 'Mod.1', title: 'Mod.1',
        groups: [
          { label: 'Keyboard Track', rules: [{ section: filterKtrk }] },
          {
            label: 'Filter EG',
            rules: [
              { section: filter, include: ['A.M.SOURCE(EG)'] },
              { section: filterA, include: FILTER_AB_MOD1 },
              { section: filterB, include: FILTER_AB_MOD1 },
            ],
          },
        ],
      },
      {
        id: 'mod2', label: 'Mod.2', title: 'Mod.2',
        groups: [
          {
            label: 'Modulation',
            rules: [
              { section: filter, include: ['A.M.SOURCE(RESO.)', 'INT BY A.M.(RESO.)'] },
              { section: filterA, include: FILTER_AB_MOD2 },
              { section: filterB, include: FILTER_AB_MOD2 },
            ],
          },
        ],
      },
      {
        id: 'lfomod', label: 'lfoMod', title: 'LFO Mod.',
        groups: [
          {
            label: 'Filter LF01/2 Modulation',
            rules: [
              { section: filter, include: ['A.M.SOURCE(LFO1)', 'A.M.SOURCE(LFO2)'] },
              { section: filterA, include: FILTER_AB_LFO },
              { section: filterB, include: FILTER_AB_LFO },
            ],
          },
        ],
      },
      {
        id: 'eg', label: 'EG', title: 'EG',
        groups: [{ label: 'Filter EG', rules: [{ section: filterEg }] }],
      },
    ],
  }];
}

/** The three tabs of one oscillator's amp block (Amp1/Mod./EG — twice on Ed-Amp1/2). */
function ampTabs(n: '1' | '2', amp: string, ampEg: string, ampKtrk: string, out: string): ClassicTab[] {
  return [
    {
      id: `amp${n}`, label: `Amp${n}`, title: 'Level/Pan',
      groups: [
        { label: `Amp${n}`, rules: [{ section: amp, include: ['LEVEL', 'INT BY VELOCITY'] }] },
        { label: 'Pan', rules: [{ section: out, exclude: ['SEND1 (TO MFX1)', 'SEND2 (TO MFX2)'] }] },
      ],
    },
    {
      id: `amp${n}mod`, label: 'Mod.', title: 'Mod.',
      groups: [
        { label: 'Keyboard Track', rules: [{ section: ampKtrk }] },
        { label: 'Amp Mod.', rules: [{ section: amp, include: AMP_MOD }] },
      ],
    },
    {
      id: `amp${n}eg`, label: 'EG', title: 'EG',
      groups: [{ label: `OSC${n} Amp EG`, rules: [{ section: ampEg }] }],
    },
  ];
}

// --- COMBI inventory hook (structure only — editing is program-only for now) ----------------------

/** Page-menu labels of the other modes, captured from the device PAGE MENU — future-mode hooks. */
export const COMBI_MENU: readonly { index: number; label: string; menuLabel: string }[] = [
  { index: 0, label: 'Play', menuLabel: 'Play' },
  { index: 1, label: 'Ed-ToneAdjust', menuLabel: 'Tone Adjust' },
  { index: 2, label: 'Ed-TimbreParam', menuLabel: 'Timbre Param' },
  { index: 3, label: 'Ed-MidiFilter1', menuLabel: 'MIDI Filter1' },
  { index: 4, label: 'Ed-MidiFilter2', menuLabel: 'MIDI Filter2' },
  { index: 5, label: 'Ed-KeyZone', menuLabel: 'Key Zone' },
  { index: 6, label: 'Ed-VelZone', menuLabel: 'Velocity Zone' },
  { index: 7, label: 'Ed-Arp/Ctrls', menuLabel: 'Arp/Controls' },
  { index: 8, label: 'Ed-InsertFX', menuLabel: 'Insert Effect' },
  { index: 9, label: 'Ed-MasterFX', menuLabel: 'Master Effect' },
];

/** Bottom tabs of PROG 0 Play's COMBI counterpart — recorded for the future combination mode. */
export const COMBI_PLAY_TABS = ['Combi', 'Prog', 'Mix', 'Arp.A', 'Arp.B', 'Ext.Ctrl'] as const;

// --- field resolution helpers ----------------------------------------------------------------------

let programFieldCache: ParamField[] | undefined;

/** All editable parameter fields of the program table, in table order. */
export function programFields(): ParamField[] {
  if (!programFieldCache) programFieldCache = (SPEC.tables.program.fields as ParamField[]).filter((f) => isParam(f));
  return programFieldCache;
}

/** Cache: section name -> fields in table order (sections are contiguous in the table). */
let bySectionCache: Map<string, ParamField[]> | undefined;
function fieldsBySection(): Map<string, ParamField[]> {
  if (!bySectionCache) {
    bySectionCache = new Map();
    for (const f of programFields()) {
      const arr = bySectionCache.get(f.section) ?? [];
      arr.push(f);
      bySectionCache.set(f.section, arr);
    }
  }
  return bySectionCache;
}

/** Resolve one rule to concrete spec fields. Unknown sections yield nothing (robust to spec drift). */
export function resolveRule(rule: FieldRule): ParamField[] {
  const pool = fieldsBySection().get(rule.section) ?? [];
  let out = pool;
  if (rule.include) {
    const wanted = new Set(rule.include);
    out = out.filter((f) => wanted.has(f.name));
    // keep include-list order only when it matters? No — table order is the device's natural order.
  }
  if (rule.exclude) {
    const drop = new Set(rule.exclude);
    out = out.filter((f) => !drop.has(f.name));
  }
  return out;
}

export interface ResolvedGroup {
  group: FieldGroup;
  fields: ParamField[];
}

/** Resolve a tab's groups to concrete fields, deduplicated per tab (first occurrence wins). */
export function groupsForTab(tab: ClassicTab): ResolvedGroup[] {
  const seen = new Set<string>();
  const out: ResolvedGroup[] = [];
  for (const group of tab.groups ?? []) {
    const fields: ParamField[] = [];
    for (const rule of group.rules ?? []) {
      for (const f of resolveRule(rule)) {
        const key = `${f.section}|${f.id}`;
        if (seen.has(key)) continue;
        seen.add(key);
        fields.push(f);
      }
    }
    out.push({ group, fields });
  }
  return out;
}

/** Flat list of all spec fields a tab exposes. */
export function fieldsForTab(tab: ClassicTab): ParamField[] {
  return groupsForTab(tab).flatMap((g) => g.fields);
}

export function pageByIndex(index: number): ClassicPage {
  return PROG_PAGES[((index % PROG_PAGES.length) + PROG_PAGES.length) % PROG_PAGES.length]!;
}

export function tabById(page: ClassicPage, id: string | undefined): ClassicTab {
  return page.tabs.find((t) => t.id === id) ?? page.tabs[0]!;
}

/** Where in the classic page structure does this spec field live? (first match) */
export function findFieldLocation(field: ParamField): { page: ClassicPage; tab: ClassicTab } | undefined {
  for (const page of PROG_PAGES) {
    for (const tab of page.tabs) {
      if (fieldsForTab(tab).some((f) => f.id === field.id && f.section === field.section)) return { page, tab };
    }
  }
  return undefined;
}

/** Every spec field covered by at least one tab — used by tests/tools to verify the map is complete. */
export function collectCoverage(): { covered: ParamField[]; missing: ParamField[] } {
  const hit = new Set<string>();
  for (const page of PROG_PAGES) {
    for (const tab of page.tabs) {
      for (const f of fieldsForTab(tab)) hit.add(`${f.section}|${f.id}`);
    }
  }
  const covered: ParamField[] = [];
  const missing: ParamField[] = [];
  for (const f of programFields()) {
    (hit.has(`${f.section}|${f.id}`) ? covered : missing).push(f);
  }
  return { covered, missing };
}
