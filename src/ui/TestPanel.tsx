/** Live-validation panel: a few hand-picked audible parameters with big sliders. */
import { useEffect, useReducer } from 'react';
import { PatchEditor } from '../core/editor';
import { SPEC, isParam, type ParamField } from '../core/spec';

function find(pred: (f: ParamField) => boolean): ParamField | undefined {
  return (SPEC.tables.program.fields as ParamField[]).filter((f) => isParam(f)).find(pred);
}

/** curated: unmistakably audible + covers unsigned/signed encodings */
const PICKS: { label: string; match: (f: ParamField) => boolean }[] = [
  { label: 'FILTER CUTOFF (plain 0-127)', match: (f) => f.section === 'OSCILLATOR 1 FILTER A' && /cutoff|frequency/i.test(f.name) },
  { label: 'RESONANCE (0-99)', match: (f) => f.byte === 192 },
  { label: 'FILTER EG INTENSITY (signed ±99)', match: (f) => f.byte === 204 },
  { label: 'AMP LEVEL / VOLUME', match: (f) => f.section.startsWith('OSCILLATOR 1 AMPLIFIER') && /level|volume/i.test(f.name) },
];

function BigSlider({ editor, field, label }: { editor: PatchEditor; field: ParamField; label: string }) {
  const [, force] = useReducer((x) => x + 1, 0);
  useEffect(() => editor.subscribe(() => force()), [editor]);
  const ui = field.ui as { min?: number; max?: number };
  const min = ui.min ?? 0, max = ui.max ?? 127;
  const v = editor.getField(field);
  return (
    <div style={{ margin: '10px 0' }}>
      <div><b>{label}</b> <span className="dim">— spec: {field.name}, byte {field.byte}, value {v}</span></div>
      <input type="range" style={{ width: '100%' }} min={min} max={max} value={v}
        onChange={(e) => editor.setField(field, Number(e.target.value), { coalesce: true })} />
      <div className="dim">{min} ←→ {max}</div>
    </div>
  );
}

export default function TestPanel({ editor }: { editor: PatchEditor }) {
  return (
    <div>
      <p className="dim">Move a slider, then play a NEW note — SysEx edits apply to voices started after the change.</p>
      {PICKS.map((p) => {
        const f = find(p.match);
        return f ? <BigSlider key={p.label} editor={editor} field={f} label={p.label} />
                 : <p key={p.label} className="dim">{p.label}: not found in spec</p>;
      })}
    </div>
  );
}
