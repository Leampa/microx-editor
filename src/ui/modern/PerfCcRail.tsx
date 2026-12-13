import { useEffect, useState } from 'react';
import { PatchEditor } from '../../core/editor';
import { SPEC, isParam, type ParamField } from '../../core/spec';
import { Knob } from '../design/Knob';
import { InfoButton } from '../design/InfoButton';

export const PERF_RESET: Record<number, number> = {
  70: 64, 71: 64, 72: 64, 73: 64, 74: 127, 75: 64, 76: 64, 77: 64, 78: 64, 79: 64,
};
export const PERF_LABELS: Record<number, string> = {
  70: 'SUSTAIN', 71: 'RESO/HPF', 72: 'EG REL', 73: 'EG ATT', 74: 'CUTOFF', 75: 'EG DEC', 76: 'LFO SPD', 77: 'LFO INT', 78: 'LFO DLY', 79: 'EG INT',
};

const BANK_A = [
  { cc: 74, label: 'LPF CUTOFF' },
  { cc: 71, label: 'RESO/HPF' },
  { cc: 79, label: 'EG INT' },
  { cc: 72, label: 'EG RELEASE' },
];
const KNOB_ASSIGN_NAMES = ['KNOB 1 ASSIGN TYPE', 'KNOB 2 ASSIGN', 'KNOB 3 ASSIGN', 'KNOB 4 ASSIGN'];
const ARP_C = [
  { key: 'gate', label: 'ARP GATE' },
  { key: 'velocity', label: 'ARP VELOCITY' },
  { key: 'length', label: 'ARP LENGTH' },
];
function programParam(section: string, name: string): ParamField | undefined {
  return SPEC.tables.program.fields.find((f): f is ParamField => isParam(f) && f.section === section && f.name === name);
}
const TEMPO_FIELD = programParam('ARPEGGIATOR PARAMETERS', 'TEMPO');


interface Assignment { label: string; cc: number | null }

function shortAssign(label: string): string {
  return label.replace(/^MIDI /, '').replace('Knob Mod.', 'KnobM').replace('Pitch LFO1 ', 'LFO1 ');
}

function bankBAssignments(editor: PatchEditor | null): Assignment[] {
  return KNOB_ASSIGN_NAMES.map((name, i) => {
    const f = programParam('COMMON PARAMETERS', name);
    if (!editor || !f || f.ui.type !== 'enum') return { label: `Knob ${i + 1}`, cc: null };
    const raw = editor.getField(f);
    const label = f.ui.options.find((o) => o[0] === raw)?.[1] ?? `assign ${raw}`;
    const m = /CC#(\d+)/.exec(label);
    return { label: shortAssign(label), cc: m ? Number(m[1]) : null };
  });
}

function CcTile({ label, cc, values, onReset }: { label: string; cc: number | null; values: Record<number, number>; onReset: (cc: number, value: number) => void }) {
  if (cc == null) {
    return <div className="perf-tile disabled"><div className="perf-title">{label}</div><div className="perf-empty">no MIDI CC</div></div>;
  }
  const reset = PERF_RESET[cc] ?? 64;
  const seen = Object.prototype.hasOwnProperty.call(values, cc);
  const value = values[cc] ?? reset;
  const active = seen && value !== reset;
  return (
    <div className={`perf-tile${active ? ' active' : ''}${seen ? '' : ' unseen'}`}>
      <div className="perf-title" title={`CC${cc} · ${label}`}>{label}</div>
      <Knob value={value} min={0} max={127} onChange={(v) => onReset(cc, v)} label={`CC${cc}`} size={39} bipolar={reset === 64} format={() => seen ? String(value) : '—'} />
      <button type="button" className={active ? 'hot' : ''} onClick={() => onReset(cc, reset)} title={`send CC${cc}=${reset}`}>reset</button>
    </div>
  );
}

function NrpnTile({ label, ctrlKey, arpCtl, onSend }: { label: string; ctrlKey: string; arpCtl: Record<string, number>; onSend: (key: string, value: number) => void }) {
  const reset = 64;
  const seen = Object.prototype.hasOwnProperty.call(arpCtl, ctrlKey);
  const value = arpCtl[ctrlKey] ?? reset;
  const active = seen && value !== reset;
  return (
    <div className={`perf-tile${active ? ' active' : ''}${seen ? '' : ' unseen'}`}>
      <div className="perf-title" title={`NRPN arpeggiator ${label}`}>{label}</div>
      <Knob value={value} min={0} max={127} onChange={(v) => onSend(ctrlKey, v)} label="NRPN" size={39} bipolar format={() => seen ? String(value) : '—'} />
      <div className="perf-actions">
        <button type="button" className={active ? 'hot' : ''} onClick={() => onSend(ctrlKey, reset)} title={`send NRPN ${label}=64`}>reset</button>
      </div>
    </div>
  );
}

function TempoTile({ editor }: { editor: PatchEditor | null }) {
  if (!editor || !TEMPO_FIELD) return <div className="perf-tile disabled"><div className="perf-title">TEMPO</div><div className="perf-empty">open a patch</div></div>;
  const value = editor.getField(TEMPO_FIELD);
  return (
    <div className="perf-tile">
      <div className="perf-title">TEMPO</div>
      <Knob value={value} min={40} max={240} onChange={(v) => editor.setField(TEMPO_FIELD, v, { coalesce: true })} label="BPM" size={39} />
      <span className="perf-note">program param</span>
    </div>
  );
}

export interface PerfCcRailProps {
  editor: PatchEditor | null;
  values: Record<number, number>;
  arpCtl: Record<string, number>;
  onReset: (cc: number, value: number) => void;
  onSendArpNrpn: (key: string, value: number) => void;
}

const NARROW_MQ = '(max-width: 900px)';
const narrowNow = () => typeof window !== 'undefined' && window.matchMedia(NARROW_MQ).matches;

/** Floating realtime-control panel: 4 physical knob positions × A/B/C banks. */
export default function PerfCcRail({ editor, values, arpCtl, onReset, onSendArpNrpn }: PerfCcRailProps) {
  // Form-factor default: open side rail on wide layouts, collapsed handle on
  // narrow ones — the full-width panel would otherwise bury or shove the modules.
  const [isNarrow, setIsNarrow] = useState(narrowNow);
  const [open, setOpen] = useState(() => !narrowNow());
  const [manualClosed, setManualClosed] = useState(false);
  const [side, setSide] = useState<'left' | 'right'>('right');
  const [wide, setWide] = useState(false);
  const bankB = bankBAssignments(editor);

  const activeCount =
    BANK_A.filter(({ cc }) => values[cc] != null && values[cc] !== (PERF_RESET[cc] ?? 64)).length +
    bankB.filter(({ cc }) => cc != null && values[cc] != null && values[cc] !== (PERF_RESET[cc] ?? 64)).length +
    ARP_C.filter(({ key }) => arpCtl[key] != null && arpCtl[key] !== 64).length;

  const hasActivity = Object.keys(values).length > 0 || Object.keys(arpCtl).length > 0;

  useEffect(() => {
    const mq = window.matchMedia(NARROW_MQ);
    const onChange = () => {
      // Crossing the breakpoint resets to that form factor's default; manual
      // toggles afterwards win until the next crossing.
      setIsNarrow(mq.matches);
      setOpen(!mq.matches);
      setManualClosed(false);
    };
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);

  useEffect(() => {
    // Activity auto-opens the desktop rail; on narrow layouts the handle already
    // badges the active count, and opening would push the module grid downward.
    if (!manualClosed && hasActivity && !isNarrow) setOpen(true);
  }, [values, arpCtl, manualClosed, hasActivity, isNarrow]);

  if (!editor && !hasActivity) return null;

  const resetActive = () => {
    for (const { cc } of BANK_A) if (values[cc] != null) onReset(cc, PERF_RESET[cc] ?? 64);
    for (const { cc } of bankB) if (cc != null && values[cc] != null) onReset(cc, PERF_RESET[cc] ?? 64);
    for (const { key } of ARP_C) if (arpCtl[key] != null) onSendArpNrpn(key, 64);
  };

  if (!open) {
    return (
      <button
        type="button"
        className={`perf-handle ${side}${activeCount ? ' active' : ''}`}
        onClick={() => { setOpen(true); setManualClosed(false); }}
        title="Open realtime controls"
      ><span>PERF</span><span className="perf-handle-long">Realtime controls</span>{activeCount ? <em>{activeCount}</em> : null}<span className="perf-caret" aria-hidden="true">▸</span></button>
    );
  }

  return (
    <aside className={`perf-panel ${side}${wide ? ' wide' : ''}`} aria-label="Realtime controls">
      <div className="perf-panel-head">
        <strong>REALTIME CONTROLS</strong>
        <InfoButton>
          Bank A is fixed: CC74/71/79/72. Bank B is read from the current patch's Knob B Assign fields. The patch stores assignments, not current knob positions, so B values appear only after movement or web input.
          Bank C uses NRPN for ARP gate/velocity/length; CC6 is only the Data Entry byte and is intentionally hidden.
          Tempo is a program parameter, not an NRPN performance offset.
        </InfoButton>
        <button type="button" onClick={() => setWide((w) => !w)} title="toggle panel width">{wide ? 'compact' : 'wide'}</button>
        <button type="button" onClick={() => setSide((x) => x === 'right' ? 'left' : 'right')} title="move to the other side">⇄</button>
        <button type="button" onClick={resetActive} title="reset every realtime control that has been touched">reset active</button>
        <button type="button" onClick={() => { setOpen(false); setManualClosed(true); }} title="close panel">×</button>
      </div>
      <div className="perf-banks">
        <section className="perf-bank"><h4>A · fixed tone</h4><div className="perf-row">{BANK_A.map((x) => <CcTile key={x.cc} label={x.label} cc={x.cc} values={values} onReset={onReset} />)}</div></section>
        <section className="perf-bank"><h4>B · patch assigned</h4><div className="perf-row">{bankB.map((x, i) => <CcTile key={`${i}:${x.cc}`} label={x.label} cc={x.cc} values={values} onReset={onReset} />)}</div></section>
        <section className="perf-bank"><h4>C · arpeggiator</h4><div className="perf-row">{ARP_C.map((x) => <NrpnTile key={x.key} label={x.label} ctrlKey={x.key} arpCtl={arpCtl} onSend={onSendArpNrpn} />)}<TempoTile editor={editor} /></div></section>
      </div>
    </aside>
  );
}
