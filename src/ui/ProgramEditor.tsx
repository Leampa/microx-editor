/**
 * Spec-driven program editor: renders controls straight from the official Korg table
 * (spec.json), so coverage is complete by construction — every documented parameter
 * gets a control, grouped exactly as the synth's own pages.
 */
import { useMemo, useReducer, useState } from 'react';
import { PatchEditor } from '../core/editor';
import { SPEC, isParam, type ParamField } from '../core/spec';
import { EFFECTS } from '../core/effects';
import { patchName } from '../core/model';

const paraLabel = (p: unknown) => Array.isArray(p) ? (p as number[]).join(',') : '';

const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
const noteName = (n: number) => `${NOTE_NAMES[n % 12]}${Math.floor(n / 12) - 1}`;

type Page = 'COMMON' | 'OSC1' | 'OSC2' | 'FX' | 'ARP';

function pageOf(section: string): Page {
  if (section.startsWith('OSCILLATOR 1')) return 'OSC1';
  if (section.startsWith('OSCILLATOR 2')) return 'OSC2';
  if (section.includes('EFFECT')) return 'FX';
  if (section.startsWith('ARPEGGIATOR')) return 'ARP';
  return 'COMMON';
}

function FieldControl({ editor, field }: { editor: PatchEditor; field: ParamField }) {
  const [, force] = useReducer((x) => x + 1, 0);
  // re-render when any edit happens (cheap enough for one editor session)
  useMemo(() => editor.subscribe(() => force()), [editor]);
  const value = editor.getField(field);
  const ui = field.ui as any;
  const set = (v: number) => {
    try {
      editor.setField(field, v, { coalesce: true });
    } catch { /* out-of-range keystrokes while typing — ignore */ }
  };

  if (ui.type === 'enum') {
    return (
      <label className="param">
        <span className="pname" title={`byte ${field.byte} · para ${paraLabel(field.para)}`}>{field.name}</span>
        <select value={value} onChange={(e) => set(Number(e.target.value))}>
          {ui.options.map(([v, label]: [number, string]) => <option key={v} value={v}>{label}</option>)}
        </select>
      </label>
    );
  }
  if (ui.type === 'effectType') {
    return (
      <label className="param">
        <span className="pname">{field.name}</span>
        <select value={value} onChange={(e) => set(Number(e.target.value))}>
          <option value={0}>0: No Effect</option>
          {Object.entries(EFFECTS).map(([id, fx]) => <option key={id} value={id}>{id}: {fx.name}</option>)}
        </select>
      </label>
    );
  }
  if (ui.type === 'note') {
    return (
      <label className="param">
        <span className="pname">{field.name}</span>
        <select value={value} onChange={(e) => set(Number(e.target.value))}>
          {Array.from({ length: (ui.max ?? 127) - (ui.min ?? 0) + 1 }, (_, i) => (ui.min ?? 0) + i).map((n) => (
            <option key={n} value={n}>{noteName(n)}</option>
          ))}
        </select>
      </label>
    );
  }
  // num / piecewise / raw fallback: slider when range is reasonable, always a number input
  const min = ui.min ?? (ui.signed ? -(2 ** ((field.width ?? 8) - 1)) : 0);
  const max = ui.max ?? 2 ** (field.width ?? 8) - 1;
  return (
    <label className="param">
      <span className="pname" title={`byte ${field.byte} · para ${paraLabel(field.para)}`}>{field.name}</span>
      <span className="numwrap">
        {max - min <= 128 && (
          <input type="range" min={min} max={max} value={value} onChange={(e) => set(Number(e.target.value))} />
        )}
        <input type="number" min={min} max={max} value={value} onChange={(e) => set(Number(e.target.value))} />
      </span>
    </label>
  );
}

export default function ProgramEditor({ editor }: { editor: PatchEditor }) {
  const [page, setPage] = useState<Page>('COMMON');
  const [, force] = useReducer((x) => x + 1, 0);
  useMemo(() => editor.subscribe(() => force()), [editor]);

  const groups = useMemo(() => {
    const params = (SPEC.tables.program.fields as ParamField[]).filter((f) => isParam(f));
    const byPage = new Map<Page, Map<string, ParamField[]>>();
    for (const f of params) {
      const p = pageOf(f.section);
      if (!byPage.has(p)) byPage.set(p, new Map());
      const sections = byPage.get(p)!;
      if (!sections.has(f.section)) sections.set(f.section, []);
      sections.get(f.section)!.push(f);
    }
    return byPage;
  }, []);

  return (
    <div className="editor">
      <div className="row editor-head">
        <input
          className="patchname"
          value={patchName(editor.patch)}
          onChange={(e) => editor.setName(e.target.value.toUpperCase())}
          maxLength={16}
        />
        <button disabled={!editor.canUndo} onClick={() => editor.undo()} title={editor.undoLabel}>⟲ undo</button>
        <button disabled={!editor.canRedo} onClick={() => editor.redo()} title={editor.redoLabel}>⟳ redo</button>
        {editor.dirty && <span className="dim">modified (edit buffer)</span>}
      </div>
      <nav className="tabs">
        {(['COMMON', 'OSC1', 'OSC2', 'FX', 'ARP'] as Page[]).map((p) => (
          <button key={p} className={p === page ? 'tab active' : 'tab'} onClick={() => setPage(p)}>{p}</button>
        ))}
      </nav>
      {[...(groups.get(page) ?? new Map()).entries()].map(([section, fields]) => (
        <section className="card" key={section}>
          <h3>{section}</h3>
          <div className="grid">
            {fields.map((f: ParamField) => <FieldControl key={f.id + (f.repeat ?? '')} editor={editor} field={f} />)}
          </div>
        </section>
      ))}
    </div>
  );
}
