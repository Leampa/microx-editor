/**
 * LCD-styled parametric visualizers — small inline SVGs drawn from stored
 * parameter values. No animation, no timers: pure useMemo geometry.
 * Every panel carries the "parametric estimate · not audio" caption.
 */
import { useMemo, useSyncExternalStore, useCallback } from 'react';
import type { ReactNode } from 'react';
import { egPoints, lfoPoints, filterCurve, type EgVals, type VizPoint, type VizMark } from './models';
import { InfoButton } from '../design/InfoButton';
import './viz.css';

const W = 200;
const H = 64;

function pathFrom(points: VizPoint[], yMap: (y: number) => number): string {
  return points.map((p, i) => `${i === 0 ? 'M' : 'L'}${(p.x * W).toFixed(1)},${yMap(p.y).toFixed(1)}`).join(' ');
}

function VizFrame({ children, caption, ariaLabel }: { children: ReactNode; caption?: string; ariaLabel: string }): ReactNode {
  return (
    <figure className="viz-frame">
      <svg
        viewBox={`0 0 ${W} ${H}`}
        className="viz-svg"
        role="img"
        aria-label={ariaLabel}
        preserveAspectRatio="none"
      >
        {children}
      </svg>
      <figcaption className="viz-caption">{caption ?? 'parametric estimate · not audio'}</figcaption>
    </figure>
  );
}

const zeroLine = (bipolar: boolean) => {
  const y = bipolar ? H / 2 : H - 6;
  return <line x1={0} y1={y} x2={W} y2={y} className="viz-zero" vectorEffect="non-scaling-stroke" />;
};

export interface EnvelopeVizProps {
  kind: 'pitch' | 'filter' | 'amp';
  vals: EgVals;
  /** optional second envelope drawn dashed (amp OSC1 vs OSC2) */
  vals2?: EgVals;
  label?: string;
}

export function EnvelopeViz({ kind, vals, vals2, label }: EnvelopeVizProps): ReactNode {
  const model = useMemo(() => egPoints(kind, vals), [kind, vals]);
  const model2 = useMemo(() => (vals2 ? egPoints(kind, vals2) : null), [kind, vals2]);
  const yMap = useMemo(() => {
    const pad = 6;
    return model.bipolar
      ? (y: number) => H / 2 - (y * (H / 2 - pad))
      : (y: number) => H - pad - y * (H - pad * 2);
  }, [model.bipolar]);
  const aria = `${label ?? kind + ' envelope'}: attack ${vals.attack}, decay ${vals.decay}, release ${vals.release} — parametric estimate, not audio`;
  return (
    <VizFrame ariaLabel={aria}>
      {zeroLine(model.bipolar)}
      {model2 && (
        <path d={pathFrom(model2.points, yMap)} className="viz-line viz-line-secondary" vectorEffect="non-scaling-stroke" />
      )}
      <path d={pathFrom(model.points, yMap)} className="viz-line" vectorEffect="non-scaling-stroke" />
      {model.marks.map((m: VizMark, i) => (
        <text key={i} x={Math.min(W - 8, Math.max(3, m.x * W - 2))} y={H - 2} className="viz-mark">
          {m.label}
        </text>
      ))}
      {label && <text x={3} y={9} className="viz-title">{label}</text>}
      {model2 && (
        <>
          <text x={W - 62} y={9} className="viz-legend">OSC1 —</text>
          <text x={W - 62} y={18} className="viz-legend viz-legend-dash">OSC2 - -</text>
        </>
      )}
    </VizFrame>
  );
}

export interface LfoVizProps {
  waveName: string;
  freq: number;
  offset: number;
  delay: number;
  fade: number;
  label?: string;
}

export function LfoViz({ waveName, freq, offset, delay, fade, label }: LfoVizProps): ReactNode {
  const model = useMemo(() => lfoPoints(waveName, freq, offset, delay, fade), [waveName, freq, offset, delay, fade]);
  const yMap = useMemo(() => {
    const pad = 5;
    return (y: number) => H / 2 - y * (H / 2 - pad);
  }, []);
  if (!model) {
    return (
      <VizFrame ariaLabel={`${label ?? 'LFO'}: waveform ${waveName} — shape not modelled`}>
        <line x1={0} y1={H / 2} x2={W} y2={H / 2} className="viz-zero" vectorEffect="non-scaling-stroke" />
        <text x={W / 2} y={H / 2 - 6} className="viz-unmodelled" textAnchor="middle">shape not modelled</text>
        {label && <text x={3} y={9} className="viz-title">{label}</text>}
      </VizFrame>
    );
  }
  const aria = `${label ?? 'LFO'}: ${waveName}, frequency ${freq} — parametric estimate, not audio`;
  return (
    <VizFrame ariaLabel={aria}>
      {zeroLine(true)}
      <path d={pathFrom(model.points, yMap)} className="viz-line" vectorEffect="non-scaling-stroke" />
      {label && <text x={3} y={9} className="viz-title">{label}</text>}
    </VizFrame>
  );
}

export interface FilterVizProps {
  type: 0 | 1;
  freqA: number;
  reso: number;
  freqB?: number;
  label?: string;
}

export function FilterViz({ type, freqA, reso, freqB, label }: FilterVizProps): ReactNode {
  const points = useMemo(() => filterCurve(type, freqA, reso, freqB), [type, freqA, reso, freqB]);
  const maxY = useMemo(() => Math.max(1.05, ...points.map((p) => p.y)), [points]);
  const yMap = useMemo(() => {
    const pad = 6;
    return (y: number) => H - pad - (y / maxY) * (H - pad * 2);
  }, [maxY]);
  const aria = `${label ?? 'filter'}: type ${type === 0 ? 'LPF+RESO' : 'LPF+HPF'}, frequency ${freqA}, resonance ${reso} — parametric estimate, not audio`;
  return (
    <VizFrame ariaLabel={aria}>
      <line x1={0} y1={H - 6} x2={W} y2={H - 6} className="viz-zero" vectorEffect="non-scaling-stroke" />
      <path d={pathFrom(points, yMap)} className="viz-line" vectorEffect="non-scaling-stroke" />
      {label && <text x={3} y={9} className="viz-title">{label}</text>}
      {type === 1 && <text x={W - 4} y={9} className="viz-note" textAnchor="end">reso n/a in LPF+HPF</text>}
    </VizFrame>
  );
}

/* ------------------------------------------------------------------------ */
/* VizPanel — collapsible wrapper, open state persisted per module id         */
/* ------------------------------------------------------------------------ */

const VIZ_KEY = 'minix-sync:viz';

function readVizPrefs(): Record<string, boolean> {
  try {
    const raw = localStorage.getItem(VIZ_KEY);
    if (!raw) return {};
    const p: unknown = JSON.parse(raw);
    if (typeof p !== 'object' || p === null) return {};
    const out: Record<string, boolean> = {};
    for (const [k, v] of Object.entries(p as Record<string, unknown>)) {
      if (typeof v === 'boolean') out[k] = v;
    }
    return out;
  } catch {
    return {};
  }
}

const vizListeners = new Set<() => void>();
let vizCache: Record<string, boolean> | null = null;

function vizSnapshot(): Record<string, boolean> {
  if (!vizCache) vizCache = readVizPrefs();
  return vizCache;
}

function setVizOpen(moduleId: string, open: boolean): void {
  const next = { ...vizSnapshot(), [moduleId]: open };
  vizCache = next;
  try {
    localStorage.setItem(VIZ_KEY, JSON.stringify(next));
  } catch {
    /* quota — session-only then */
  }
  for (const l of vizListeners) l();
}

function useVizOpen(moduleId: string): [boolean, (v: boolean) => void] {
  const prefs = useSyncExternalStore(
    (l) => { vizListeners.add(l); return () => vizListeners.delete(l); },
    vizSnapshot,
  );
  // default: shown
  const open = prefs[moduleId] ?? true;
  const set = useCallback((v: boolean) => setVizOpen(moduleId, v), [moduleId]);
  return [open, set];
}

export function VizPanel({ moduleId, trio = false, children }: { moduleId: string; trio?: boolean; children: ReactNode }): ReactNode {
  const [open, setOpen] = useVizOpen(moduleId);
  return (
    <div className="viz-panel">
      <div className="viz-panel-head">
        <button
          type="button"
          className="viz-toggle"
          aria-expanded={open}
          onClick={() => setOpen(!open)}
        >
          Curves {open ? '▾' : '▸'}
        </button>
        <InfoButton title="Parametric curves">
          Drawn from the stored parameter values. Web MIDI carries no audio, so this is an
          approximation of the shape, not a measurement. Realtime PERF knobs (CC) are not included.
        </InfoButton>
      </div>
      {open && <div className={`viz-panel-body${trio ? ' viz-trio' : ''}`}>{children}</div>}
    </div>
  );
}
