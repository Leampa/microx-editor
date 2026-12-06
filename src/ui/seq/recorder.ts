/**
 * Live recording for the step sequencer.
 *
 * While armed and the transport runs, incoming note-ons are quantized onto steps
 * and merged into the pattern (overdub). Recording is in-memory only.
 * Replace mode is part of the design but not implemented in v1.
 */
import type { SeqEngine } from './engine';
import type { SeqPattern } from './types';
import { addNote } from './types';

export type QuantizeMode = 'nearest' | 'ahead';

export interface SeqRecorderOptions {
  engine: SeqEngine;
  /** returns the current pattern (host owns the state) */
  getPattern: () => SeqPattern;
  /** commit the updated pattern (host owns the state) */
  setPattern: (p: SeqPattern) => void;
  quantize?: QuantizeMode;
  /** default gate for recorded notes, in steps (default 1) */
  gateSteps?: number;
}

export class SeqRecorder {
  armed = false;
  private opts: SeqRecorderOptions;

  constructor(opts: SeqRecorderOptions) {
    this.opts = opts;
  }

  arm(): void {
    this.armed = true;
  }

  disarm(): void {
    this.armed = false;
  }

  /**
   * Feed a note-on. Returns the step it landed on, or null when ignored
   * (not armed, transport stopped, out of range).
   */
  handleNoteOn(note: number, velocity: number, atMs: number): number | null {
    if (!this.armed || !this.opts.engine.playing) return null;
    const pos = this.opts.engine.position(atMs);
    if (!Number.isFinite(pos) || pos < 0) return null;
    const len = this.opts.getPattern().length;
    const quantize = this.opts.quantize ?? 'nearest';
    // quantize in absolute-step space, then wrap into the pattern
    const abs = quantize === 'nearest' ? Math.round(pos) : Math.ceil(pos - 1e-9);
    const step = ((abs % len) + len) % len;
    const vel = Math.min(Math.max(Math.round(velocity) || 100, 1), 127);
    const gate = this.opts.gateSteps ?? 1;
    this.opts.setPattern(addNote(this.opts.getPattern(), step, { note, velocity: vel, gate }));
    return step;
  }
}
