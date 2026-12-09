/**
 * Editor-reading wiring for the parametric visualizers — each block finds its
 * spec fields by section+name and reads values off the live PatchEditor.
 * Null-safe: a missing spec field renders nothing rather than crashing.
 */
import type { ReactNode } from 'react';
import type { PatchEditor } from '../../core/editor';
import { SPEC, isParam, type ParamField } from '../../core/spec';
import type { EgVals } from './models';
import { EnvelopeViz, FilterViz, LfoViz } from './ParameterVisualizer';

const params = SPEC.tables.program.fields.filter(isParam);

function pf(section: string, name: string): ParamField | undefined {
  return params.find((f) => f.section === section && f.name === name);
}

function gv(editor: PatchEditor, section: string, name: string): number | null {
  const f = pf(section, name);
  if (!f) return null;
  try {
    return editor.getField(f);
  } catch {
    return null;
  }
}

function readEg(editor: PatchEditor, section: string): EgVals | null {
  const names: [keyof EgVals, string][] = [
    ['start', 'START LEVEL'],
    ['attack', 'ATTACK TIME'],
    ['attackLevel', 'ATTACK LEVEL'],
    ['decay', 'DECAY TIME'],
    ['breakPoint', 'BREAK POINT LEVEL'],
    ['slope', 'SLOPE TIME'],
    ['sustain', 'SUSTAIN LEVEL'],
    ['release', 'RELEASE TIME'],
    ['releaseLevel', 'RELEASE LEVEL'],
  ];
  const vals: Partial<EgVals> = {};
  for (const [key, name] of names) {
    const v = gv(editor, section, name);
    if (v == null) {
      // break point/slope/sustain do not exist on the pitch EG; amp EG has no RELEASE
      // LEVEL (its release always falls to zero) — those may be absent
      if (key === 'breakPoint' || key === 'slope' || key === 'sustain') continue;
      if (key === 'releaseLevel') { vals.releaseLevel = 0; continue; }
      return null;
    }
    vals[key] = v;
  }
  return vals as EgVals;
}

export function FilterVizBlock({ editor, osc }: { editor: PatchEditor; osc: 1 | 2 }): ReactNode {
  const base = `OSCILLATOR ${osc} FILTER`;
  const type = gv(editor, base, 'TYPE');
  const freqA = gv(editor, `${base} A`, 'FREQUENCY');
  const reso = gv(editor, base, 'RESONANCE');
  const freqB = gv(editor, `${base} B`, 'FREQUENCY');
  const eg = readEg(editor, `${base} EG`);
  if (type == null || freqA == null || reso == null || !eg) return null;
  return (
    <>
      <FilterViz type={type === 1 ? 1 : 0} freqA={freqA} reso={reso} freqB={freqB ?? 0} label={`OSC${osc} FILTER`} />
      <EnvelopeViz kind="filter" vals={eg} label={`OSC${osc} FILTER EG`} />
    </>
  );
}

export function AmpVizBlock({ editor }: { editor: PatchEditor }): ReactNode {
  const eg1 = readEg(editor, 'OSCILLATOR 1 AMPLIFIER EG');
  const eg2 = readEg(editor, 'OSCILLATOR 2 AMPLIFIER EG');
  if (!eg1) return null;
  return <EnvelopeViz kind="amp" vals={eg1} vals2={eg2 ?? undefined} label="AMP EG" />;
}

function LfoVizOne({ editor, section, label }: { editor: PatchEditor; section: string; label: string }): ReactNode {
  const wave = gv(editor, section, 'WAVEFORM');
  const freq = gv(editor, section, 'FREQUENCY');
  const offset = gv(editor, section, 'OFFSET');
  const delay = gv(editor, section, 'DELAY');
  const fade = gv(editor, section, 'FADE');
  if (wave == null || freq == null || offset == null || delay == null || fade == null) return null;
  const field = pf(section, 'WAVEFORM');
  const options = field?.ui.type === 'enum' ? field.ui.options : undefined;
  const waveName = options?.find((o) => o[0] === wave)?.[1] ?? `wave ${wave}`;
  return <LfoViz waveName={waveName} freq={freq} offset={offset} delay={delay} fade={fade} label={label} />;
}

export function ModVizBlock({ editor }: { editor: PatchEditor }): ReactNode {
  const pitchEg = readEg(editor, 'PITCH EG');
  if (!pitchEg) return null;
  return (
    <>
      <EnvelopeViz kind="pitch" vals={pitchEg} label="PITCH EG" />
      <LfoVizOne editor={editor} section="OSCILLATOR 1 LFO 1" label="OSC1 LFO1" />
      <LfoVizOne editor={editor} section="OSCILLATOR 1 LFO 2" label="OSC1 LFO2" />
    </>
  );
}
