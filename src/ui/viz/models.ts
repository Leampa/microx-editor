/**
 * Parametric visualizer models — pure functions turning stored microX parameter
 * values into normalized point arrays for the SVG visualizers. No React, no DOM.
 *
 * Everything here is an approximation of shape: the microX does not publish its
 * exact time/frequency scaling, so times are RELATIVE units and magnitudes are
 * normalized to -1..1 (bipolar) or 0..1 (unipolar). Never presented as a measurement.
 */

export interface VizPoint { x: number; y: number }
export interface VizMark { x: number; y: number; label: string }

/** Relative segment duration for a 0..99 time value — NOT seconds. */
export function timeUnits(v: number): number {
  const t = clamp(v, 0, 99) / 99;
  return 0.03 + t * t;
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, v));
}

/* ------------------------------------------------------------------------ */
/* Envelopes                                                                 */
/* ------------------------------------------------------------------------ */

export interface EgVals {
  start: number;
  attack: number;
  attackLevel: number;
  decay: number;
  breakPoint?: number;
  slope?: number;
  sustain?: number;
  release: number;
  releaseLevel: number;
}

export interface EgModel {
  points: VizPoint[];
  marks: VizMark[];
  /** true for bipolar envelopes (pitch/filter), false for amp */
  bipolar: boolean;
}

/** fixed visual width of the sustain hold, in the same relative units */
const HOLD = 0.35;

function norm99(v: number): number {
  return clamp(v, -99, 99) / 99;
}
function norm99u(v: number): number {
  return clamp(v, 0, 99) / 99;
}

/**
 * Envelope shape model.
 * - pitch: start →(A) attackLevel →(D) 0 → hold 0 →(R) releaseLevel. Bipolar.
 * - filter: start →(A) attackLevel →(D) breakPoint →(slope) sustain → hold →(R) releaseLevel. Bipolar.
 * - amp: same as filter but levels 0..99 and release falls to 0. Unipolar.
 */
export function egPoints(kind: 'pitch' | 'filter' | 'amp', vals: EgVals): EgModel {
  const bipolar = kind !== 'amp';
  const lv = bipolar ? norm99 : norm99u;

  // segment list: [width, targetLevel] — the starting point is the first segment's origin
  const segs: { w: number; y: number; label?: string }[] = [];
  if (kind === 'pitch') {
    segs.push({ w: timeUnits(vals.attack), y: lv(vals.attackLevel), label: 'A' });
    segs.push({ w: timeUnits(vals.decay), y: 0, label: 'D' });
    segs.push({ w: HOLD, y: 0, label: 'S' });
    segs.push({ w: timeUnits(vals.release), y: lv(vals.releaseLevel), label: 'R' });
  } else {
    const bp = kind === 'amp' ? norm99u(vals.breakPoint ?? 0) : norm99(vals.breakPoint ?? 0);
    const sus = kind === 'amp' ? norm99u(vals.sustain ?? 0) : norm99(vals.sustain ?? 0);
    const relEnd = kind === 'amp' ? 0 : norm99(vals.releaseLevel);
    segs.push({ w: timeUnits(vals.attack), y: lv(vals.attackLevel), label: 'A' });
    segs.push({ w: timeUnits(vals.decay), y: bp, label: 'D' });
    segs.push({ w: timeUnits(vals.slope ?? 0), y: sus, label: 'S' });
    segs.push({ w: HOLD, y: sus });
    segs.push({ w: timeUnits(vals.release), y: relEnd, label: 'R' });
  }

  const total = segs.reduce((a, s) => a + s.w, 0) || 1;
  const startY = bipolar ? norm99(vals.start) : norm99u(vals.start);
  const points: VizPoint[] = [{ x: 0, y: startY }];
  const marks: VizMark[] = [];
  let x = 0;
  let y = startY;
  for (const seg of segs) {
    x += seg.w / total;
    y = seg.y;
    points.push({ x: clamp(x, 0, 1), y });
    if (seg.label) marks.push({ x: clamp(x, 0, 1), y, label: seg.label });
  }
  // interpolation sampling for crisp SVG polylines is unnecessary — the segments are linear
  return { points, marks, bipolar };
}

/* ------------------------------------------------------------------------ */
/* LFO                                                                       */
/* ------------------------------------------------------------------------ */

/** deterministic PRNG so random shapes are stable across renders */
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function seedOf(name: string): number {
  let h = 2166136261;
  for (let i = 0; i < name.length; i++) {
    h ^= name.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

type LfoShape = (phase: number, rand: () => number) => number;

/**
 * Waveform family for a spec WAVEFORM option label, or null when the shape is
 * not confidently modelled — the UI must say so rather than draw a wrong shape.
 */
function shapeFor(labelRaw: string): LfoShape | null {
  const label = labelRaw.toLowerCase();
  if (label === 'sine') return (p) => Math.sin(p * 2 * Math.PI);
  if (label === 'square') return (p) => (p < 0.5 ? 1 : -1);
  if (label === 'triangle 0') return (p) => 1 - 4 * Math.abs(p - 0.5);
  if (label === 'triangle 90') return (p) => 4 * Math.abs((p + 0.25) % 1 - 0.5) - 1;
  if (label === 'saw 0') return (p) => 2 * p - 1;
  if (label === 'saw 180') return (p) => 1 - 2 * p;
  if (label === 'exponential triangle') {
    return (p) => {
      const tri = 1 - 4 * Math.abs(p - 0.5);
      return Math.sign(tri) * Math.abs(tri) ** 2;
    };
  }
  if (label === 'exponential saw up') {
    return (p) => {
      const saw = 2 * p - 1;
      return Math.sign(saw) * Math.abs(saw) ** 2;
    };
  }
  if (label === 'exponential saw down') {
    return (p) => {
      const saw = 1 - 2 * p;
      return Math.sign(saw) * Math.abs(saw) ** 2;
    };
  }
  const stepTri = /^step triangle-(\d+)$/.exec(label);
  if (stepTri) {
    const levels = Number(stepTri[1]);
    return (p) => {
      const tri = 1 - 4 * Math.abs(p - 0.5);
      return Math.round(((tri + 1) / 2) * (levels - 1)) / (levels - 1) * 2 - 1;
    };
  }
  const stepSaw = /^step saw-(\d+)$/.exec(label);
  if (stepSaw) {
    const levels = Number(stepSaw[1]);
    return (p) => Math.round(p * (levels - 1)) / (levels - 1) * 2 - 1;
  }
  if (/^random[123] \(s\/h\)$/.test(label)) {
    // stepped sample & hold: 8 random plateaus per cycle, stable per waveform name
    return (p, rand) => {
      void rand;
      const steps = 8;
      const idx = Math.floor(p * steps);
      const r = mulberry32(seedOf(labelRaw) + idx * 7919);
      return r() * 2 - 1;
    };
  }
  if (/^random[456] \(vector\)$/.test(label)) {
    // vector: linear glide between the same random plateaus
    return (p) => {
      const steps = 8;
      const f = p * steps;
      const idx = Math.floor(f);
      const frac = f - idx;
      const a = mulberry32(seedOf(labelRaw) + idx * 7919)() * 2 - 1;
      const b = mulberry32(seedOf(labelRaw) + (idx + 1) * 7919)() * 2 - 1;
      return a + (b - a) * frac;
    };
  }
  // 'guitar' and 'triangle random' are Korg-specific shapes we cannot model honestly
  return null;
}

export interface LfoModel {
  points: VizPoint[];
  cycles: number;
}

/**
 * LFO shape model. Window x 0..1 holds `1 + freq/99 * 7` cycles.
 * Delay: flat zero region of up to 30% of the window (proportional to delay/99).
 * Fade: linear amplitude ramp after the delay, up to 30% of the window.
 * Offset: center shift by offset/99 * 0.5, clamped so the trace stays in -1..1.
 * Returns null when the waveform is not modelled.
 */
export function lfoPoints(waveName: string, freq: number, offset: number, delay: number, fade: number): LfoModel | null {
  const shape = shapeFor(waveName);
  if (!shape) return null;
  const cycles = 1 + clamp(freq, 0, 99) / 99 * 7;
  const delayW = 0.3 * clamp(delay, 0, 99) / 99;
  const fadeW = 0.3 * clamp(fade, 0, 99) / 99;
  const shift = clamp(offset, -99, 99) / 99 * 0.5;
  const rand = mulberry32(seedOf(waveName));
  const N = 160;
  const points: VizPoint[] = [];
  for (let i = 0; i <= N; i++) {
    const x = i / N;
    let y = 0;
    if (x >= delayW) {
      const t = (x - delayW) / Math.max(1e-9, 1 - delayW);
      const phase = (t * cycles) % 1;
      const raw = shape(phase, rand);
      let amp = 1;
      if (fadeW > 0) {
        const into = x - delayW;
        amp = clamp(into / fadeW, 0, 1);
      }
      y = clamp(raw * amp + shift, -1, 1);
    }
    points.push({ x, y });
  }
  return { points, cycles };
}

/* ------------------------------------------------------------------------ */
/* Filter                                                                    */
/* ------------------------------------------------------------------------ */

/**
 * Approximate magnitude response, log-frequency x axis 0..1, magnitude y 0..~2.
 * type 0 LPF+RESO: 24 dB/oct-ish lowpass at cutoff freqA/99 with a resonance
 * peak proportional to reso/99. type 1 LPF+HPF: lowpass at freqA times highpass
 * at freqB (resonance not applicable there).
 */
export function filterCurve(type: 0 | 1, freqA: number, reso: number, freqB?: number): VizPoint[] {
  const N = 72;
  const xc = Math.max(0.02, clamp(freqA, 0, 99) / 99);
  const q = clamp(reso, 0, 99) / 99;
  const xb = Math.max(0.02, clamp(freqB ?? 0, 0, 99) / 99);
  const points: VizPoint[] = [];
  for (let i = 0; i <= N; i++) {
    const x = i / N;
    // approximate a 4-pole lowpass magnitude
    const lp = 1 / Math.sqrt(1 + (x / xc) ** 8);
    let y = lp;
    if (type === 0) {
      // resonance emphasis concentrated around the cutoff
      const width = 0.06 + 0.1 * (1 - q);
      const peak = 1 + q * 2.2 * Math.exp(-(((x - xc) / width) ** 2));
      y = lp * peak;
    } else {
      // 2-pole-ish highpass at filter B frequency
      const hp = (x / xb) ** 4 / Math.sqrt(1 + (x / xb) ** 8);
      y = lp * hp;
    }
    points.push({ x, y });
  }
  return points;
}
