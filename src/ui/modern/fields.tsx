import { useEffect, useReducer, useState, type MouseEvent as ReactMouseEvent } from 'react';
import type { PatchEditor } from '../../core/editor';
import type { ParamField } from '../../core/spec';
import { DMOD_SOURCES, EFFECTS, FX_SLOTS, getEffect, paramMax, paramMin, readEffectParam, type EffectParam, type FxSlot } from '../../core/effects';
import { Knob } from '../design/Knob';
import { Switch } from '../design/Switch';
import { InfoButton } from '../design/InfoButton';
import { modSourceLabel } from '../modSources';

export function useEditorVersion(editor: PatchEditor) {
  const [version, bump] = useReducer((x) => x + 1, 0);
  useEffect(() => editor.subscribe(() => bump()), [editor]);
  return version;
}

const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
const noteName = (n: number) => `${NOTE_NAMES[n % 12]}${Math.floor(n / 12) - 1}`;
const short = (name: string) => name
  .replace('A.M.SOURCE', 'AMS').replace('INT BY A.M.', 'AMS INT').replace('INT BY ', '')
  .replace('FREQUENCY', 'FREQ').replace('VELOCITY', 'VEL').replace('KEYBOARD', 'KBD')
  .replace('OSCILLATOR', 'OSC').replace('RESONANCE', 'RESO').replace('AMPLIFIER', 'AMP');

function rangeOf(field: ParamField) {
  const ui = field.ui as { min?: number; max?: number; signed?: boolean };
  const w = field.width ?? 8;
  return {
    min: ui.min ?? (ui.signed ? -(2 ** (w - 1)) : 0),
    // spec errata: X50 tops samples at 469, microX exposes 641. The width already permits it.
    max: field.name.includes('SAMPLE NO.') ? Math.max(ui.max ?? 0, 641) : ui.max ?? (ui.signed ? 2 ** (w - 1) - 1 : 2 ** w - 1),
  };
}
function isOnOff(ui: unknown): ui is { type: 'enum'; options: [number, string][] } {
  const u = ui as { type?: string; options?: [number, string][] };
  return u.type === 'enum' && !!u.options && u.options.length === 2 && /off/i.test(u.options[0]![1]) && /on/i.test(u.options[1]![1]);
}

/**
 * Mark the field as truncated only when its knob label is ACTUALLY ellipsized —
 * the hover-expansion CSS is scoped to `.trunc` so well-fitting labels never flash
 * an overlay, and slider rows (always wide enough) never opt in at all.
 */
function markTruncation(e: ReactMouseEvent<HTMLElement>): void {
  const field = e.currentTarget;
  const label = field.querySelector('.knoblab-text, .mx-knob-label');
  // horizontal overflow covers single-line truncation; vertical overflow covers
  // labels clamped by the two-line box (e.g. REALTIME CONTROLS MSB)
  field.classList.toggle('trunc', !!label && (label.scrollWidth > label.clientWidth + 1 || label.scrollHeight > label.clientHeight + 1));
}

/** Compact spec-driven control. Knobs cover normal musical ranges; long/rare ranges use slider+number. */
export function SmartField({ editor, field, compact = false }: { editor: PatchEditor; field: ParamField; compact?: boolean }) {
  // parent workspaces subscribe once and re-render the module tree; subscribing here would
  // mean hundreds of listeners on a fully expanded program.
  const value = editor.getField(field);
  const ui = field.ui as Record<string, unknown> & { type: string; options?: [number, string][]; min?: number; max?: number; unit?: string; specials?: [number, string][] };
  const set = (v: number) => { try { editor.setField(field, v, { coalesce: true }); } catch { /* typing outside width */ } };
  const label = short(field.name);
  const title = `${field.name} · byte ${field.byte}${Array.isArray(field.para) ? ` · para ${field.para.join(',')}` : ''}`;
  const perfHint = /CUTOFF|FREQUENCY|RESONANCE|EG INTENSITY|ATTACK|DECAY|SUSTAIN|RELEASE|LFO/i.test(field.name)
    ? 'If this control seems inert, check PERF CC: the realtime knobs modulate on top of the stored value and can cap the audible range.'
    : undefined;

  if (isOnOff(ui)) {
    return <span className="mfield switchfield" title={title}><span className="mflabel">{label}</span><Switch checked={value !== 0} onChange={(v) => set(v ? ui.options![1]![0] : ui.options![0]![0])} aria-label={label} /></span>;
  }
  if (ui.type === 'enum' && ui.options) {
    return (
      <label className="mfield" title={title}><span className="mflabel">{label}</span>
        <select value={value} onChange={(e) => set(Number(e.target.value))}>{ui.options.map(([v, s]) => <option key={v} value={v}>{modSourceLabel(s)}</option>)}</select>
      </label>
    );
  }
  if (ui.type === 'effectType') {
    return (
      <label className="mfield widefield" title={title}><span className="mflabel">{label}</span>
        <select value={value} onChange={(e) => set(Number(e.target.value))}>
          <option value={0}>0: No Effect</option>{Object.entries(EFFECTS).map(([id, fx]) => <option key={id} value={id}>{id}: {fx.name}</option>)}
        </select>
      </label>
    );
  }
  if (ui.type === 'note') {
    const r = rangeOf(field);
    return (
      <label className="mfield" title={title}><span className="mflabel">{label}</span>
        <select value={value} onChange={(e) => set(Number(e.target.value))}>
          {Array.from({ length: r.max - r.min + 1 }, (_, i) => r.min + i).map((n) => <option key={n} value={n}>{noteName(n)}</option>)}
        </select>
      </label>
    );
  }

  const r = rangeOf(field);
  const special = ui.specials?.find(([v]) => v === value)?.[1];
  const format = (v: number) => ui.specials?.find(([x]) => x === v)?.[1] ?? `${v}${typeof ui.unit === 'string' ? ui.unit : ''}`;
  if (!compact && r.max - r.min <= 130) {
    // column layout: label row (ellipsized text + info button) above the knob —
    // never clipped, and the info popover must be able to escape the cell
    return (
      <span className="mfield knobfield" title={title} onMouseEnter={markTruncation}>
        <span className="mflabel knoblab-row">
          <span className="knoblab-text">{label}</span>
          {perfHint && <InfoButton>{perfHint}</InfoButton>}
        </span>
        <Knob value={value} min={r.min} max={r.max} onChange={set} title={label} size={47} bipolar={r.min < 0} format={format} />
      </span>
    );
  }
  const sliderText = special ?? format(value);
  return (
    <label className="mfield sliderfield" title={title}>
      <span className="mflabel"><span className="mf-text">{label}</span>{perfHint && <InfoButton>{perfHint}</InfoButton>}</span>
      <span className="mfslider"><input type="range" min={r.min} max={r.max} value={value} onChange={(e) => set(Number(e.target.value))} />
      <input type="number" min={r.min} max={r.max} value={value} onChange={(e) => set(Number(e.target.value))} /></span>
      {sliderText !== String(value) && <span className="mfvalue">{sliderText}</span>}
    </label>
  );
}

/** Classify a field into its display band: choice controls, dense knobs, or wide sliders. */
function bandOf(f: ParamField): 'choice' | 'knob' | 'slider' {
  const ui = f.ui as { type: string; options?: [number, string][] };
  if (ui.type === 'enum' || ui.type === 'note' || ui.type === 'effectType' || isOnOff(f.ui)) return 'choice';
  const r = rangeOf(f);
  return r.max - r.min <= 130 ? 'knob' : 'slider';
}

/**
 * Visual families inside one spec section — the CLUSTER_RULES answer the "which effect
 * does this belong to" question the flat grid could not: knobs carry a small group
 * caption (MFX1 / MFX2 / master EQ / …) and bands gain whitespace between unlike
 * controls, the same signal-path clustering commercial synth editors use.
 */
const CLUSTER_RULES: [RegExp, string][] = [
  [/^MFX1\b/i, 'MFX1'],
  [/^MFX2\b/i, 'MFX2'],
  [/^MFX CHAIN/i, 'fx chain'],
  [/^MASTER EQ/i, 'master EQ'],
  [/^SW ?1/i, 'SW1'],
  [/^SW ?2/i, 'SW2'],
  [/^KNOB \d/i, 'knob assigns'],
  [/^REALTIME/i, 'knob assigns'],
  [/^SCALE|^CATEGORY|^RANDOM/i, 'scale · misc'],
  [/^OSCILLATOR MODE|^ASSIGN\b|^LEGATO|^PRIORITY|^SINGLE TRIGGER|^HOLD\b|^BUS SELECT|^USE DKIT/i, 'voice'],
  [/^RIFF|^ARP\.|^ARP |^OCTAVE/i, 'performance'],
];

function clusterOf(name: string): string | null {
  for (const [re, label] of CLUSTER_RULES) if (re.test(name)) return label;
  return null;
}

/**
 * Stable family grouping: all fields of one family render together under one caption,
 * ordered by first occurrence — the spec byte order interleaves families (mfx types,
 * on/off switches, chain controls) and consecutive-run grouping would fragment them.
 * Ungrouped fields keep their relative order in a trailing-position run.
 */
function clusterRuns(fields: ParamField[]): { label: string | null; fields: ParamField[] }[] {
  const order: (string | null)[] = [];
  const byLabel = new Map<string | null, ParamField[]>();
  for (const f of fields) {
    const label = clusterOf(f.name);
    if (!byLabel.has(label)) {
      byLabel.set(label, []);
      order.push(label);
    }
    byLabel.get(label)!.push(f);
  }
  return order.map((label) => ({ label, fields: byLabel.get(label)! }));
}

export function SpecModule({ editor, sections, empty = 'No mapped parameters' }: { editor: PatchEditor; sections: [string, ParamField[]][]; empty?: string }) {
  const [active, setActive] = useState(0);
  if (!sections.length) return <p className="dim">{empty}</p>;
  const idx = Math.min(active, sections.length - 1);
  const [name, fields] = sections[idx]!;
  // three readability bands per section, spec order preserved inside each band:
  // choices (switches/enums/notes) — knobs (musical ranges) — sliders (wide ranges)
  const choices = fields.filter((f) => bandOf(f) === 'choice');
  const knobs = fields.filter((f) => bandOf(f) === 'knob');
  const sliders = fields.filter((f) => bandOf(f) === 'slider');
  const key = (f: ParamField) => `${f.id}:${f.byte}:${f.repeat ?? 0}`;
  return (
    <div className="specmodule">
      {sections.length > 1 && <nav className="minitabs">{sections.map(([s], i) => <button type="button" key={s} className={i === idx ? 'active' : ''} onClick={() => setActive(i)}>{s}</button>)}</nav>}
      <div className="spec-bands">
        {([
          ['choices', choices, 'mf-band mf-band-choices'],
          ['knobs', knobs, 'mf-band mf-band-knobs'],
          ['sliders', sliders, 'mf-band mf-band-sliders modern-fields'],
        ] as const).map(([band, bandFields, cls]) => {
          if (!bandFields.length) return null;
          const runs = clusterRuns(bandFields);
          const clustered = runs.filter((r) => r.label).length >= 2;
          return (
            <div key={band} className={cls}>
              {runs.map((run, ri) => (
                <span key={ri} className="mf-cluster-contents" style={{ display: 'contents' }}>
                  {clustered && run.label && <span className="mf-cluster-head">{run.label}</span>}
                  {run.fields.map((f) => <SmartField key={key(f)} editor={editor} field={f} />)}
                </span>
              ))}
            </div>
          );
        })}
      </div>
      <div className="dim section-count">{name}: {fields.length} parameters</div>
    </div>
  );
}

// --- dynamic effect-block parameters ---------------------------------------------------------------

function fxValueText(p: EffectParam, v: number): string {
  // In midifx.txt several BPM fields use their lowest raw value as the MIDI-sync sentinel
  // (commonly 39 or 43 depending on the effect) rather than as a literal BPM number.
  if (/^BPM\b/i.test(p.name) && v === paramMin(p) && /^MIDI~/i.test(p.text)) return 'MIDI';
  return p.signed && v > 0 ? `+${v}` : String(v);
}

function isFxSwitch(p: EffectParam): boolean {
  return paramMin(p) === 0 && paramMax(p) === 1 && /off/i.test(p.text);
}

function isFxSource(p: EffectParam): boolean {
  return /(?:^|: )src(?:e)?$/i.test(p.name) && paramMin(p) === 0 && paramMax(p) === 31;
}

/** Control for one parameter inside the 16-byte type-dependent effect block. */
export function FxParamControl({ editor, slot, param }: { editor: PatchEditor; slot: FxSlot; param: EffectParam }) {
  const cfg = FX_SLOTS[slot];
  const value = readEffectParam(editor.data, cfg.base, param);
  const min = paramMin(param), max = paramMax(param);
  const set = (v: number) => {
    try { editor.setEffectParam(slot, param, v, { coalesce: true }); } catch { /* ignore intermediate invalid typing */ }
  };
  const title = `${cfg.label}: ${param.name} · sub ${param.sub} · raw ${min}..${max}${param.text ? ` · ${param.text}` : ''}`;
  const label = param.name.replace(/\s*\[[^\]]+\]\s*/g, '');

  if (isFxSwitch(param)) {
    return <span className="mfield switchfield" title={title}><span className="mflabel">{label}</span><Switch checked={value !== 0} onChange={(v) => set(v ? 1 : 0)} aria-label={label} /></span>;
  }

  if (isFxSource(param)) {
    return (
      <label className="mfield widefield" title={title}><span className="mflabel">{label}</span>
        <select value={value} onChange={(e) => set(Number(e.target.value))}>
          {Object.entries(DMOD_SOURCES).map(([id, name]) => <option key={id} value={id}>{name}</option>)}
        </select>
      </label>
    );
  }

  const format = (v: number) => fxValueText(param, v);
  if (max - min <= 130) {
    return (
      <span className="mfield knobfield" title={title} onMouseEnter={markTruncation}>
        <Knob value={value} min={min} max={max} onChange={set} label={label} size={47} bipolar={min < 0} format={format} />
      </span>
    );
  }
  return (
    <label className="mfield sliderfield" title={title}>
      <span className="mflabel">{label}</span>
      <span className="mfslider"><input type="range" min={min} max={max} value={value} onChange={(e) => set(Number(e.target.value))} />
      <input type="number" min={min} max={max} value={value} onChange={(e) => set(Number(e.target.value))} /></span>
      <span className="mfvalue">{format(value)}</span>
    </label>
  );
}

const FX_ORDER: FxSlot[] = ['ifx', 'mfx1', 'mfx2'];

/** Modern-mode editor for the type-dependent IFX/MFX parameter blocks. */
export function FxSuite({ editor }: { editor: PatchEditor }) {
  const [active, setActive] = useState<FxSlot>('ifx');
  const cfg = FX_SLOTS[active];
  const type = editor.data[cfg.typeByte]!;
  const def = getEffect(type);
  return (
    <div className="fx-suite">
      <nav className="minitabs fx-tabs">
        {FX_ORDER.map((slot) => {
          const c = FX_SLOTS[slot];
          const t = editor.data[c.typeByte]!;
          return <button type="button" key={slot} className={slot === active ? 'active' : ''} onClick={() => setActive(slot)}>{c.label} · {t === 0 ? 'off' : getEffect(t)?.name ?? `unknown ${t}`}</button>;
        })}
      </nav>
      <div className="fxslot-head">
        <strong>{cfg.label}</strong>
        <span>{type === 0 ? 'No Effect' : `${type}: ${def?.name ?? 'Unknown effect'}`}</span>
        <InfoButton>
          These are the type-dependent internal effect parameters. They sync live through the hardware-validated
          IFX=1F/MFX1=21/MFX2=22 parameter-change blocks. Values are raw effect units when effects.json has no
          display scaling metadata; source menus use the official dynamic-modulation source names.
        </InfoButton>
      </div>
      {def?.params.length ? (
        <div className="modern-fields fx-params">{def.params.map((p) => <FxParamControl key={`${active}:${p.sub}`} editor={editor} slot={active} param={p} />)}</div>
      ) : (
        <p className="dim">No effect in this slot — choose a type in the setup controls above.</p>
      )}
    </div>
  );
}
