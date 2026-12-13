/**
 * Metronome click for the step sequencer — local WebAudio, no MIDI involved.
 *
 * Inspired by the FM1-Control metronome (Sources/FM1App/Data/Audio/Metronome.swift):
 * a short percussive sine burst with a fast downward pitch bend (the "wood" recipe),
 * the downbeat a fifth higher and louder. Rendered here with plain WebAudio so the
 * click is independent of the synth — it is a reference for the player, not a sound
 * the microX has to produce.
 *
 * Timing: callers schedule clicks ahead of time using the engine's emission
 * timestamps (performance clock); we convert to the AudioContext clock so the
 * click is as precise as the note output.
 */
export class SeqMetronome {
  private ctx: AudioContext | null = null;
  /** 0..1 output level */
  level = 0.7;
  /** beat clicks slightly softer than the bar accent */
  private static RATIO_ACCENT = Math.pow(2, 7 / 12); // a fifth up, like FM1

  private ensure(): AudioContext | null {
    if (typeof AudioContext === 'undefined') return null;
    if (!this.ctx) {
      try {
        this.ctx = new AudioContext();
      } catch {
        return null;
      }
    }
    if (this.ctx.state === 'suspended') void this.ctx.resume();
    return this.ctx;
  }

  /** create/resume the context inside a user gesture so the first click does not block playback */
  prime(): void {
    this.ensure();
  }

  /**
   * Schedule a click. `perfAt`/`perfNow` are milliseconds on the performance clock;
   * `accent` marks the bar downbeat (higher + louder), plain beats are softer.
   */
  click(perfAt: number, perfNow: number, accent: boolean): void {
    if (perfAt < perfNow - 50) return;
    const ctx = this.ensure();
    if (!ctx) return;
    const t = ctx.currentTime + Math.max(0, (perfAt - perfNow) / 1000);
    const ratio = accent ? SeqMetronome.RATIO_ACCENT : 1;
    const peak = this.level * (accent ? 1 : 0.85);

    // wood block: sine burst bending down fast, ~35 ms decay
    const osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(1700 * ratio, t);
    osc.frequency.exponentialRampToValueAtTime(950 * ratio, t + 0.015);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(peak, t + 0.002);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.035);
    osc.connect(g).connect(ctx.destination);
    osc.start(t);
    osc.stop(t + 0.05);

    // transient tick, like the "click" component of the FM1 recipe
    const tick = ctx.createOscillator();
    tick.type = 'square';
    tick.frequency.setValueAtTime(3200 * ratio, t);
    const tg = ctx.createGain();
    tg.gain.setValueAtTime(peak * 0.25, t);
    tg.gain.exponentialRampToValueAtTime(0.0001, t + 0.006);
    tick.connect(tg).connect(ctx.destination);
    tick.start(t);
    tick.stop(t + 0.01);
  }

  dispose(): void {
    void this.ctx?.close().catch(() => undefined);
    this.ctx = null;
  }
}
