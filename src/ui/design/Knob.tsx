/**
 * Rotary knob — hardware-style control.
 *
 * Gestures:
 *   vertical drag    fast/coarse adjustment (full range ≈ 150 px)
 *   horizontal drag  fine/slow adjustment  (full range ≈ 1500 px)
 *   Shift (drag)     extra fine — both axes scaled down
 *   wheel            steps accumulate from scroll distance (≈2 per notch;
 *                    fractional trackpad deltas are never lost)
 *   ArrowUp/Right    +step · ArrowDown/Left −step
 *   PageUp/PageDown  ±10 steps · Home min · End max
 *   double-click     reset to defaultValue (bipolar: center, else min)
 *
 * Values are always quantized to `step` in integer step-space and rounded to
 * the step's decimal precision, so repeated adjustments never drift and NaN
 * input can never propagate.
 */
import { useEffect, useId, useLayoutEffect, useRef } from 'react';
import type { KeyboardEvent, PointerEvent as ReactPointerEvent, ReactNode } from 'react';

/** useLayoutEffect on the client, useEffect during SSR (avoids the server warning) */
const useIsoLayoutEffect = typeof window !== 'undefined' ? useLayoutEffect : useEffect;

export interface KnobProps {
  value: number;
  onChange: (value: number) => void;
  /** fired once when a gesture settles (drag end / wheel or keys idle 400 ms) */
  onCommit?: (value: number) => void;
  min?: number;
  max?: number;
  step?: number;
  /** diameter in px (default 56) */
  size?: number;
  label?: ReactNode;
  unit?: string;
  format?: (value: number) => string;
  /** center-zero style: value arc grows from 12 o'clock, detent tick drawn */
  bipolar?: boolean;
  defaultValue?: number;
  disabled?: boolean;
  id?: string;
  title?: string;
}

const SWEEP = 270; // degrees of rotation, centered on 12 o'clock
const START = -SWEEP / 2;

function decimalsOf(step: number): number {
  const s = String(step);
  const exp = /e-(\d+)$/i.exec(s);
  if (exp) return Math.min(8, parseInt(exp[1], 10));
  const dot = s.indexOf('.');
  return dot === -1 ? 0 : Math.min(8, s.length - dot - 1);
}

function polar(cx: number, cy: number, r: number, deg: number): [number, number] {
  const rad = (deg * Math.PI) / 180;
  return [cx + r * Math.sin(rad), cy - r * Math.cos(rad)];
}

function arcPath(cx: number, cy: number, r: number, fromDeg: number, toDeg: number): string {
  const [sx, sy] = polar(cx, cy, r, fromDeg);
  const [ex, ey] = polar(cx, cy, r, toDeg);
  const large = Math.abs(toDeg - fromDeg) > 180 ? 1 : 0;
  const sweep = toDeg >= fromDeg ? 1 : 0;
  return `M ${sx.toFixed(2)} ${sy.toFixed(2)} A ${r} ${r} 0 ${large} ${sweep} ${ex.toFixed(2)} ${ey.toFixed(2)}`;
}

export function Knob(props: KnobProps): ReactNode {
  const {
    onChange,
    onCommit,
    size = 56,
    label,
    unit,
    format,
    bipolar = false,
    defaultValue,
    disabled = false,
    id,
    title,
  } = props;

  // ---- sanitized parameter space -----------------------------------------
  const min = typeof props.min === 'number' && Number.isFinite(props.min) ? props.min : 0;
  const max = typeof props.max === 'number' && Number.isFinite(props.max) && props.max > min ? props.max : min + 1;
  const step = typeof props.step === 'number' && Number.isFinite(props.step) && props.step > 0 ? props.step : 1;
  const decimals = decimalsOf(step);
  const pow = 10 ** decimals;
  const range = max - min;

  const quantize = (raw: number): number => {
    if (!Number.isFinite(raw)) return min;
    const steps = Math.round((raw - min) / step);
    const clampedSteps = Math.min(Math.max(steps, 0), Math.round(range / step));
    const v = Math.round((min + clampedSteps * step) * pow) / pow;
    return Math.min(Math.max(v, min), max);
  };

  const value = quantize(Number.isFinite(props.value) ? props.value : min);

  // bipolar detent: gentle magnetic snap around the (quantized) center
  const center = quantize((min + max) / 2);
  const detent = (raw: number): number => {
    if (!bipolar) return quantize(raw);
    if (Math.abs(raw - center) <= step * 0.45) return center;
    return quantize(raw);
  };

  // ---- value + commit plumbing --------------------------------------------
  // Refs are written only inside event handlers and effects — never during
  // render — keeping the component React-Compiler safe. `emitted` tracks the
  // newest value this control produced (or was synced back to), which is what
  // the commit callback and the native wheel listener read.
  const emitted = useRef(value);
  const commitTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const emit = (raw: number) => {
    const next = detent(raw);
    if (next !== emitted.current) {
      emitted.current = next;
      onChange(next);
    }
    return next;
  };
  const commitNow = () => {
    if (commitTimer.current) {
      clearTimeout(commitTimer.current);
      commitTimer.current = null;
    }
    onCommit?.(emitted.current);
  };
  const scheduleCommit = () => {
    if (!onCommit) return;
    if (commitTimer.current) clearTimeout(commitTimer.current);
    commitTimer.current = setTimeout(() => {
      commitTimer.current = null;
      onCommit(emitted.current);
    }, 400);
  };

  // mirror for the native wheel listener (attached once per disabled state),
  // synced after every render commit so the listener never sees stale closures
  const mirror = useRef({ emit, scheduleCommit, step, value });
  useIsoLayoutEffect(() => {
    emitted.current = value; // external value changes resync the tracker
    mirror.current = { emit, scheduleCommit, step, value };
  });
  useEffect(
    () => () => {
      if (commitTimer.current) clearTimeout(commitTimer.current);
    },
    [],
  );

  // ---- pointer drag ---------------------------------------------------------
  const drag = useRef<{ pointerId: number; startX: number; startY: number; startValue: number } | null>(null);
  const rootRef = useRef<HTMLDivElement>(null);

  const onPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (disabled || e.button !== 0) return;
    e.preventDefault();
    e.currentTarget.focus();
    drag.current = { pointerId: e.pointerId, startX: e.clientX, startY: e.clientY, startValue: value };
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      /* capture unsupported — drag still works within the element */
    }
  };

  const onPointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    if (!d || e.pointerId !== d.pointerId) return;
    const dy = d.startY - e.clientY; // up = increase
    const dx = e.clientX - d.startX;
    const fine = e.shiftKey ? 0.12 : 1;
    const delta = ((dy / 150) * range + (dx / 1500) * range) * fine;
    emit(d.startValue + delta);
  };

  const endDrag = (e: ReactPointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    if (!d || e.pointerId !== d.pointerId) return;
    drag.current = null;
    commitNow();
  };

  // ---- wheel (native listener: React's synthetic wheel events are passive) --
  const wheelAccum = useRef(0);
  useEffect(() => {
    const el = rootRef.current;
    if (!el || disabled) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const m = mirror.current;
      const unitPx = e.deltaMode === 1 ? 16 : 1; // lines → px
      wheelAccum.current += -e.deltaY * unitPx;
      const steps = Math.trunc(wheelAccum.current / 48);
      if (steps !== 0) {
        wheelAccum.current -= steps * 48;
        m.emit(m.value + steps * m.step);
        m.scheduleCommit();
      }
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [disabled]);

  // ---- keyboard -------------------------------------------------------------
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (disabled) return;
    let handled = true;
    switch (e.key) {
      case 'ArrowUp':
      case 'ArrowRight':
        emit(value + step);
        break;
      case 'ArrowDown':
      case 'ArrowLeft':
        emit(value - step);
        break;
      case 'PageUp':
        emit(value + step * 10);
        break;
      case 'PageDown':
        emit(value - step * 10);
        break;
      case 'Home':
        emit(min);
        break;
      case 'End':
        emit(max);
        break;
      default:
        handled = false;
    }
    if (handled) {
      e.preventDefault();
      scheduleCommit();
    }
  };

  const resetValue = quantize(
    defaultValue !== undefined && Number.isFinite(defaultValue) ? defaultValue : bipolar ? center : min,
  );
  const onDoubleClick = () => {
    if (disabled) return;
    emit(resetValue);
    commitNow();
  };

  // ---- visuals ----------------------------------------------------------------
  const frac = range > 0 ? (value - min) / range : 0;
  const angle = START + frac * SWEEP;
  const centerFrac = range > 0 ? (center - min) / range : 0.5;
  const centerAngle = START + centerFrac * SWEEP;

  const C = 50; // viewBox center (100×100)
  const ringR = 44;
  const bodyR = 32;
  const arcFrom = bipolar ? Math.min(centerAngle, angle) : START;
  const arcTo = bipolar ? Math.max(centerAngle, angle) : angle;
  const showValueArc = Math.abs(arcTo - arcFrom) > 0.5;
  const gradId = useId();

  const [px1, py1] = polar(C, C, bodyR * 0.34, angle);
  const [px2, py2] = polar(C, C, bodyR * 0.88, angle);
  const ticks = bipolar ? [START, centerAngle, START + SWEEP] : [START, START + SWEEP];

  const text = format ? format(value) : `${value.toFixed(decimals)}${unit ? ` ${unit}` : ''}`;
  const autoId = useId();
  const labelId = `${id ?? autoId}-label`;
  const stringLabel = typeof label === 'string' ? label : undefined;

  return (
    <div className={`mx-knob-field${disabled ? ' mx-disabled' : ''}`} title={title}>
      {label !== undefined && (
        <div className="mx-knob-label" id={labelId}>
          {label}
        </div>
      )}
      <div
        ref={rootRef}
        id={id}
        className="mx-knob"
        style={{ width: size, height: size }}
        role="slider"
        tabIndex={disabled ? -1 : 0}
        aria-disabled={disabled || undefined}
        aria-label={stringLabel ?? (label === undefined ? title : undefined)}
        aria-labelledby={stringLabel !== undefined || label === undefined ? undefined : labelId}
        aria-valuemin={min}
        aria-valuemax={max}
        aria-valuenow={value}
        aria-valuetext={text}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={endDrag}
        onPointerCancel={endDrag}
        onKeyDown={onKeyDown}
        onDoubleClick={onDoubleClick}
      >
        <svg width={size} height={size} viewBox="0 0 100 100" aria-hidden="true">
          <defs>
            <radialGradient id={gradId} cx="50%" cy="38%" r="72%">
              <stop offset="0%" style={{ stopColor: 'var(--mx-knob-cap)' }} />
              <stop offset="100%" style={{ stopColor: 'var(--mx-knob-body)' }} />
            </radialGradient>
          </defs>

          {/* tick marks */}
          {ticks.map((t) => {
            const [tx1, ty1] = polar(C, C, ringR + 1, t);
            const [tx2, ty2] = polar(C, C, ringR + 5, t);
            const major = bipolar && Math.abs(t - centerAngle) < 0.01;
            return (
              <line
                key={t}
                x1={tx1}
                y1={ty1}
                x2={tx2}
                y2={ty2}
                className={major ? 'mx-knob-tick mx-knob-tick-major' : 'mx-knob-tick'}
              />
            );
          })}

          {/* track + value arcs */}
          <path d={arcPath(C, C, ringR, START, START + SWEEP)} className="mx-knob-track" />
          {showValueArc && <path d={arcPath(C, C, ringR, arcFrom, arcTo)} className="mx-knob-value-arc" />}

          {/* body + cap + pointer */}
          <circle cx={C} cy={C} r={bodyR} fill={`url(#${gradId})`} className="mx-knob-body" />
          <circle cx={C} cy={C} r={bodyR * 0.62} className="mx-knob-cap" />
          <line x1={px1} y1={py1} x2={px2} y2={py2} className="mx-knob-pointer" />
        </svg>
      </div>
      <div className="mx-knob-readout">{text}</div>
    </div>
  );
}
