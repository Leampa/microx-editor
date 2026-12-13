/**
 * Page maps for the GLOBAL and MULTI panel modes (video analysis 2026-12-11), mirroring
 * the hardware LCD vocabulary. These views are READ-ONLY: GLOBAL has no PARAMETER CHANGE
 * in the protocol and MULTI editing requires a mode the app never forces.
 */

export interface SystemTab {
  id: string;
  label: string;
  title: string;
}

export interface SystemPage {
  id: string;
  index: number;
  label: string;
  menuLabel: string;
  tabs: readonly SystemTab[];
}

const tabs = (defs: [id: string, label: string][]): readonly SystemTab[] =>
  defs.map(([id, label]) => ({ id, label, title: label }));

export const GLOBAL_PAGES: readonly SystemPage[] = [
  { id: 'g-system', index: 0, label: 'System', menuLabel: 'System', tabs: tabs([['basic', 'Basic'], ['pref', 'Pref.'], ['foot', 'Foot']]) },
  { id: 'g-midi', index: 1, label: 'MIDI', menuLabel: 'MIDI', tabs: tabs([['midi', 'MIDI']]) },
  { id: 'g-scale', index: 2, label: 'User Scale', menuLabel: 'User Scale', tabs: tabs([['octave', 'Octave'], ['all', 'All']]) },
  { id: 'g-catname', index: 3, label: 'Category Name', menuLabel: 'Category Name', tabs: tabs([['p0', 'P.0..7'], ['p8', 'P.8..15'], ['c0', 'C.0..7'], ['c8', 'C.8..15']]) },
  { id: 'g-dkit', index: 4, label: 'DKit', menuLabel: 'DKit', tabs: tabs([['high', 'High'], ['low', 'Low'], ['voice', 'Voice']]) },
  { id: 'g-arp', index: 5, label: 'Arp.Pattern', menuLabel: 'Arp.Pattern', tabs: tabs([['setup', 'Setup'], ['edit', 'Edit']]) },
  { id: 'g-extctrl', index: 6, label: 'Ext.Control', menuLabel: 'Ext.Control', tabs: tabs([['a', 'A'], ['b', 'B'], ['c', 'C']]) },
];

export const MULTI_PAGES: readonly SystemPage[] = [
  { id: 'm-play', index: 0, label: 'Play', menuLabel: 'Play', tabs: tabs([['multi', 'Multi'], ['prog8', 'Prog..8'], ['prog16', 'Prog..16'], ['mix8', 'Mix..8'], ['mix16', 'Mix..16'], ['extctrl', 'Ext.Ctrl']]) },
  { id: 'm-ta', index: 1, label: 'Tone Adjust', menuLabel: 'Tone Adjust', tabs: tabs([['ta1', 'TA1..8'], ['ta2', 'TA1..16'], ['ta3', 'TA2..'], ['ta4', 'TA3..']]) },
  { id: 'm-track', index: 2, label: 'Track Param', menuLabel: 'Track Param', tabs: tabs([['midi8', 'MIDI..8'], ['midi16', 'MIDI..16'], ['osc8', 'OSC..8'], ['osc16', 'OSC..16'], ['pitch8', 'Pitch..8'], ['pitch16', 'Pitch..16'], ['othr8', 'othr..8'], ['othr16', 'othr..16']]) },
  { id: 'm-mf1', index: 3, label: 'MIDI Filter1', menuLabel: 'MIDI Filter1', tabs: tabs([['m11', 'M1-1..8'], ['m12', 'M1-1..16'], ['m13', 'M1-2..'], ['m14', 'M1-3..']]) },
  { id: 'm-mf2', index: 4, label: 'MIDI Filter2', menuLabel: 'MIDI Filter2', tabs: tabs([['m21', 'M2-1..8'], ['m22', 'M2-1..16'], ['m23', 'M2-2..'], ['m24', 'M2-3..']]) },
  { id: 'm-keyz', index: 5, label: 'Key Zone', menuLabel: 'Key Zone', tabs: tabs([['key8', 'Key..8'], ['key16', 'Key..16'], ['slp8', 'Slp..8'], ['slp16', 'Slp..16'], ['review', 'Review']]) },
  { id: 'm-velz', index: 6, label: 'Vel Zone', menuLabel: 'Vel Zone', tabs: tabs([['vel8', 'Vel..8'], ['vel16', 'Vel..16'], ['slp8', 'Slp..8'], ['slp16', 'Slp..16'], ['review', 'Review']]) },
  { id: 'm-arp', index: 7, label: 'Arp/Ctrls', menuLabel: 'Arp/Ctrls', tabs: tabs([['set8', 'Set..8'], ['set16', 'Set..16'], ['arpa', 'Arp.A'], ['arpb', 'Arp.B'], ['zone', 'Zone'], ['controls', 'Controls']]) },
  { id: 'm-ifx', index: 8, label: 'InsertFX', menuLabel: 'InsertFX', tabs: tabs([['bus8', 'BUS..8'], ['bus16', 'BUS..16'], ['setup', 'Setup'], ['ifx', 'IFX']]) },
  { id: 'm-mfx', index: 9, label: 'MasterFX', menuLabel: 'MasterFX', tabs: tabs([['setup', 'Setup'], ['mfx1', 'MFX1'], ['mfx2', 'MFX2'], ['meq', 'MEQ']]) },
];
