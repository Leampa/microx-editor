/**
 * Step sequencer playback engine — lookahead scheduler.
 *
 * A 25 ms tick scans a 100 ms lookahead window; every step whose start time falls
 * inside the window is emitted with its precise target timestamp. Hosts that honor
 * timestamps (Web MIDI `output.send(data, ts)`) get sample-accurate-ish timing; hosts
 * that ignore them still get low jitter because events are emitted close to their
 * target time and never more than one window early.
 *
 * Pattern edits are read at emission time, so they apply within one window.
 * The engine never keeps pattern references — pass a fresh pattern object or use
 * `updatePattern` with your immutable update.
 */
import type { SeqPattern } from './types';
import { SEQ_LIMITS } from './types';

export interface SeqHost {
  /** send MIDI bytes; `at` (ms, same clock as now()) is the intended time */
  send(bytes: Uint8Array, at?: number): void;
  /** monotonic milliseconds */
  now(): number;
}

export interface SeqEngineOptions {
  /** MIDI channel 0..15 (default 0) */
  channel?: number;
  /** ms between scheduler ticks (default 25) */
  tickMs?: number;
  /** lookahead window in ms (default 100) */
  lookaheadMs?: number;
  /** test hooks: disable the internal interval and drive `tick()` manually */
  autoClock?: boolean;
  /** create the clock only when resumeClock() is called (React effect ownership) */
  deferClock?: boolean;
}

const clampTempo = (t: number) => Math.min(Math.max(t, SEQ_LIMITS.minTempo), SEQ_LIMITS.maxTempo);
const clampSwing = (s: number) => Math.min(Math.max(s, 0), SEQ_LIMITS.maxSwing);

export class SeqEngine {
  private host: SeqHost;
  private channel: number;
  private tickMs: number;
  private lookaheadMs: number;

  private pattern: SeqPattern = { length: 16, stepsPerBeat: 4, events: {} };
  private tempo = 120;
  private swing = 0;

  playing = false;

  /** scheduling anchors: `anchorStep` starts at `anchorTime` */
  private anchorStep = 0;
  private anchorTime = 0;
  /** next step index (absolute, unbounded — modulo length at emission) */
  private nextStep = 0;
  /** absolute time of the next step boundary */
  private nextStepTime = 0;
  /** pending note-offs: sorted by time */
  private offs: { time: number; note: number; ch: number }[] = [];
  /** currently sounding notes, for stop() cleanup */
  private active = new Set<string>(); // 'note:ch' — lanes may use different channels
  private timer: ReturnType<typeof setInterval> | null = null;
  private worker: Worker | null = null;
  private latestOnTime = -Infinity;
  private clockEnabled: boolean;
  private stepListeners = new Set<(step: number, absoluteStep: number, time: number) => void>();

  constructor(host: SeqHost, opts: SeqEngineOptions = {}) {
    this.host = host;
    this.channel = opts.channel ?? 0;
    this.tickMs = opts.tickMs ?? 25;
    this.lookaheadMs = opts.lookaheadMs ?? 100;
    this.clockEnabled = opts.autoClock !== false;
    if (this.clockEnabled && !opts.deferClock) this.startClock();
  }

  /** restart the scheduler clock after an idempotent strict-mode effect cleanup */
  resumeClock(): void {
    if (this.clockEnabled && !this.timer && !this.worker) this.startClock();
  }

  /* Web MIDI output timestamps are already queued in the future, so the scheduler
   * must survive background-tab timer throttling. Chrome still runs one-shot
   * worker timers at a much finer grain; use a tiny inline worker where available. */
  private startClock(): void {
    if (typeof Worker !== 'undefined' && typeof Blob !== 'undefined' && typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function') {
      try {
        const src = `setInterval(()=>postMessage(0),${this.tickMs});`;
        const url = URL.createObjectURL(new Blob([src], { type: 'text/javascript' }));
        const worker = new Worker(url);
        URL.revokeObjectURL(url);
        worker.onmessage = () => this.tick();
        this.worker = worker;
        return;
      } catch {
        /* fall through to the main-thread timer */
      }
    }
    this.timer = setInterval(() => this.tick(), this.tickMs);
  }

  dispose(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    this.worker?.terminate();
    this.worker = null;
    this.panic();
  }

  /** ms duration of one step at the current tempo */
  get stepMs(): number {
    return 60000 / (this.tempo * this.pattern.stepsPerBeat);
  }

  setPattern(p: SeqPattern): void {
    this.pattern = p;
    // drop note-offs that no longer exist in the pattern? No — gates already
    // emitted must finish or the synth hangs. They expire naturally.
  }

  setTempo(bpm: number): void {
    const t = clampTempo(bpm);
    if (t === this.tempo) return;
    // re-anchor so the position stays continuous across the change
    if (this.playing) {
      const now = this.host.now();
      const pos = this.position(now);
      this.anchorStep = pos;
      this.anchorTime = now;
      const stepIndex = Math.floor(pos);
      const frac = pos - stepIndex;
      // reschedule the next boundary with the NEW step duration
      this.nextStep = Math.max(this.nextStep, stepIndex + (frac > 0 ? 1 : 0));
      this.nextStepTime = now + (this.nextStep - pos) * (60000 / (t * this.pattern.stepsPerBeat));
    }
    this.tempo = t;
  }

  setSwing(percent: number): void {
    this.swing = clampSwing(percent);
  }

  /** swing shift in ms for an absolute step index — odd steps are delayed */
  private swingMs(absStep: number): number {
    return absStep % 2 === 1 ? (this.swing / 100) * this.stepMs : 0;
  }

  /** continuous position in steps (float), modulo-aware callers use % length */
  position(now: number): number {
    if (!this.playing) return this.anchorStep;
    if (this.stepMs <= 0) return this.anchorStep;
    return this.anchorStep + (now - this.anchorTime) / this.stepMs;
  }

  play(): void {
    if (this.playing) return;
    this.playing = true;
    const now = this.host.now();
    // resume from the anchor (pause position) — start of the containing step
    const startStep = Math.floor(this.anchorStep);
    this.anchorStep = startStep;
    this.anchorTime = now;
    this.nextStep = startStep;
    this.nextStepTime = now;
    this.tick();
  }

  pause(): void {
    if (!this.playing) return;
    this.anchorStep = this.position(this.host.now());
    this.playing = false;
    this.panic();
  }

  stop(): void {
    this.playing = false;
    this.anchorStep = 0;
    this.nextStep = 0;
    this.panic();
  }

  /** silence every sounding note immediately and clear pending offs */
  private panic(): void {
    const now = this.host.now();
    // outputs queue timestamped messages and Chrome cannot clear that queue: send
    // one immediate off plus another just after the newest scheduled note-on.
    const afterQueued = Math.max(now, this.latestOnTime) + 1;
    for (const key of this.active) {
      const [note, ch] = key.split(':').map(Number);
      this.host.send(Uint8Array.from([0x80 | ch!, note, 0]), now);
      this.host.send(Uint8Array.from([0x80 | ch!, note, 0]), afterQueued);
    }
    this.active.clear();
    this.offs = [];
  }

  /** listeners fire at emission time with the precise (swing-adjusted) target timestamp — usable to schedule audio */
  onStep(fn: (step: number, absoluteStep: number, time: number) => void): () => void {
    this.stepListeners.add(fn);
    return () => this.stepListeners.delete(fn);
  }

  private emitOn(absStep: number, time: number, skipNotes = false): void {
    const step = ((absStep % this.pattern.length) + this.pattern.length) % this.pattern.length;
    const t = time + this.swingMs(absStep);
    // listeners run BEFORE this step's notes are read: a song-mode chain swaps the
    // pattern at bar boundaries inside a listener and the new lane takes effect here
    for (const fn of this.stepListeners) {
      try {
        fn(step, absStep, t);
      } catch {
        /* a UI listener must never break playback */
      }
    }
    if (skipNotes) return;
    // an off landing exactly on this step must leave the queue before the new on:
    // hosts honoring timestamps would otherwise order on-before-off at the same ms
    this.emitOffs(t);
    const notes = this.pattern.events[step];
    if (!notes?.length) return;
    for (const n of notes) {
      // lane channels: a note may carry its own channel (COMBI timbres), else the engine's
      const ch = n.ch != null ? n.ch & 0x0f : this.channel;
      // a still-pending off for this pitch+channel belongs to an earlier, overlapping
      // gate (long gates, or swing pushing an odd step into the next one). Dropping it
      // leaves the note-on unpaired — the synth stacks voices and the note hangs — and
      // keeping it would cut the new attack short. A step sequencer must retrigger:
      // release the previous instance 1 ms before the new attack instead.
      const overlapping = this.offs.filter((o) => o.note === n.note && o.ch === ch);
      if (overlapping.length) {
        const early = t - 1;
        for (const o of overlapping) this.host.send(Uint8Array.from([0x80 | ch, o.note, 0]), early);
        this.offs = this.offs.filter((o) => !(o.note === n.note && o.ch === ch));
      }
      this.host.send(Uint8Array.from([0x90 | ch, n.note, n.velocity]), t);
      this.latestOnTime = Math.max(this.latestOnTime, t);
      this.active.add(`${n.note}:${ch}`);
      const offTime = t + n.gate * this.stepMs;
      // insert sorted by time
      const entry = { time: offTime, note: n.note, ch };
      const idx = this.offs.findIndex((o) => o.time > offTime);
      if (idx === -1) this.offs.push(entry);
      else this.offs.splice(idx, 0, entry);
    }
  }

  private emitOffs(until: number): void {
    while (this.offs.length && this.offs[0]!.time <= until) {
      const off = this.offs.shift()!;
      // only release notes no newer on has retriggered — check if the same note
      // is scheduled to sound again before this off (same-step retrigger overlap)
      this.host.send(Uint8Array.from([0x80 | off.ch, off.note, 0]), off.time);
      this.active.delete(`${off.note}:${off.ch}`);
    }
  }

  /** one scheduler pass — public for tests (autoClock: false) */
  tick(): void {
    if (!this.playing) return;
    const now = this.host.now();
    const windowEnd = now + this.lookaheadMs;
    while (this.nextStepTime <= windowEnd) {
      // after a throttled background tick, do not fire a burst of stale notes;
      // the listeners still run so musical structure (chain boundaries) advances
      const target = this.nextStepTime + this.swingMs(this.nextStep);
      this.emitOn(this.nextStep, this.nextStepTime, target < now - 50);
      this.nextStep += 1;
      this.nextStepTime += this.stepMs;
    }
    this.emitOffs(windowEnd);
    // keep the continuous anchor roughly in sync with emitted boundaries
    this.anchorStep = this.nextStep - (this.nextStepTime - this.host.now()) / this.stepMs;
    this.anchorTime = this.host.now();
  }
}
