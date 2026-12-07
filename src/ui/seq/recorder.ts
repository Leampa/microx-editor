/**
 * Live recording for the step sequencer.
 *
 * While armed and the transport runs, incoming note-ons are quantized onto steps
 * and merged into the pattern (overdub). Note-offs are tracked per pitch so the
 * recorded gate matches how long the key was held — chords land on the same step
 * because every simultaneous note-on quantizes to it.
 * Recording is in-memory only. Replace mode is part of the design but not implemented.
 *
 * CLOCK: `atMs` must be the same clock as the engine host (performance.now()).
 */
import type { SeqEngine } from './engine';
import type { SeqPattern } from './types';
import { addNote } from './types';

export type QuantizeMode = 'nearest' | 'ahead';

export interface SeqRecorderOptions {
  engine: SeqEngine;
  /** returns the current pattern (host owns the state) — used for length/structure reads only */
  getPattern: () => SeqPattern;
  /**
   * Commit a pattern update. MUST be a functional updater applied against the freshest
   * host state (React's setState updater form): chord tones arrive within milliseconds
   * and are consumed in one synchronous pass, so value-style writes computed from a
   * render-time snapshot overwrite each other and only one note of a chord survives.
   */
  setPattern: (updater: (prev: SeqPattern) => SeqPattern) => void;
  quantize?: QuantizeMode;
  /** provisional gate for a note-on whose note-off has not arrived yet, in steps (default 1) */
  gateSteps?: number;
}

/** duration quantization: quarter steps, minimum one quarter step */
const quantizeGate = (steps: number) => Math.max(0.25, Math.round(steps * 4) / 4);

export class SeqRecorder {
  armed = false;
  private opts: SeqRecorderOptions;
  /** pitch → quantized start of the still-held note */
  private open = new Map<number, { step: number; absOn: number; velocity: number }>();
  /** chord snap: the last committed onset — notes arriving within the window share its step */
  private lastOn: { abs: number; atMs: number } | null = null;

  constructor(opts: SeqRecorderOptions) {
    this.opts = opts;
  }

  arm(): void {
    this.armed = true;
  }

  /** disarm and close every still-held note at the current position */
  disarm(atMs?: number): void {
    this.armed = false;
    if (atMs != null) {
      for (const note of [...this.open.keys()]) this.closeNote(note, atMs);
    }
    this.open.clear();
  }

  private quantizeStep(pos: number): number {
    const quantize = this.opts.quantize ?? 'nearest';
    return quantize === 'nearest' ? Math.round(pos) : Math.ceil(pos - 1e-9);
  }

  /**
   * Feed a note-on. Returns the step it landed on, or null when ignored
   * (not armed, transport stopped, out of range). The note is committed
   * immediately with a provisional gate so the player sees it; the gate is
   * corrected when the matching note-off arrives.
   */
  handleNoteOn(note: number, velocity: number, atMs: number): number | null {
    if (!this.armed || !this.opts.engine.playing) return null;
    const pos = this.opts.engine.position(atMs);
    if (!Number.isFinite(pos) || pos < 0) return null;
    const len = this.opts.getPattern().length;
    // chord snap: real-world chord tones spread a few ms apart and plain nearest-step
    // quantization splatters them across a step boundary. Notes within the window of the
    // previous onset land on ITS step, so a chord records whole. 40 ms is well below a
    // 16th at any playable tempo (125 ms at 120 bpm), so fast lines are unaffected.
    const CHORD_WINDOW_MS = 40;
    const abs = this.lastOn && atMs - this.lastOn.atMs <= CHORD_WINDOW_MS ? this.lastOn.abs : this.quantizeStep(pos);
    this.lastOn = { abs, atMs };
    const step = ((abs % len) + len) % len;
    const vel = Math.min(Math.max(Math.round(velocity) || 100, 1), 127);
    // a re-struck pitch that is still open closes first, so its gate is not lost
    if (this.open.has(note)) this.closeNote(note, atMs);
    const gate = this.opts.gateSteps ?? 1;
    this.opts.setPattern((prev) => addNote(prev, step, { note, velocity: vel, gate }));
    this.open.set(note, { step, absOn: abs, velocity: vel });
    return step;
  }

  /** feed a note-off: the held note's gate becomes the quantized held duration */
  handleNoteOff(note: number, atMs: number): void {
    if (!this.open.has(note)) return;
    this.closeNote(note, atMs);
  }

  private closeNote(note: number, atMs: number): void {
    const o = this.open.get(note);
    if (!o) return;
    this.open.delete(note);
    // position() is continuous and unbounded, so durations across the loop wrap just work
    const pos = this.opts.engine.playing ? this.opts.engine.position(atMs) : o.absOn + (this.opts.gateSteps ?? 1);
    if (!Number.isFinite(pos)) return;
    const gate = quantizeGate(pos - o.absOn);
    const provisional = this.opts.gateSteps ?? 1;
    this.opts.setPattern((prev) => {
      const existing = (prev.events[o.step] ?? []).find((n) => n.note === note);
      // only update if the provisional note is still there untouched — the user may have
      // edited or erased it in the meantime and we must not fight that
      if (existing && existing.gate === provisional) {
        return addNote(prev, o.step, { ...existing, gate });
      }
      return prev;
    });
  }
}
