/**
 * StepSequencer — transport + grid, self-contained.
 *
 * The host injects MIDI out and a clock (`host` prop) plus the incoming note
 * stream for live recording. Owns pattern/tempo/swing state; persists the
 * pattern in localStorage so a browser refresh doesn't lose a sketch.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { SeqEngine, type SeqHost } from './engine';
import { SeqRecorder } from './recorder';
import { SeqGrid } from './SeqGrid';
import { emptyPattern, normalizePattern, parsePattern, serializePattern, type SeqPattern } from './types';

export interface StepSequencerProps {
  host: SeqHost;
  /** incoming note-ons for live recording (host app stream) */
  noteOnEvents: { note: number; velocity: number; at: number }[];
  /** offered once as the initial tempo (e.g. the program tempo) — the sequencer owns it afterwards */
  initialTempo?: number;
  /** MIDI channel 0..15 */
  channel?: number;
  storageKey?: string;
}

export function StepSequencer({ host, noteOnEvents, initialTempo, channel = 0, storageKey = 'minix-sync:seq' }: StepSequencerProps): ReactNode {
  const [pattern, setPatternState] = useState<SeqPattern>(() => {
    try {
      const raw = localStorage.getItem(storageKey);
      const p = raw ? parsePattern(raw) : null;
      return p ?? emptyPattern();
    } catch {
      return emptyPattern();
    }
  });
  const [tempo, setTempo] = useState(initialTempo ?? 120);
  const [swing, setSwing] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [recording, setRecording] = useState(false);
  const [paintVelocity, setPaintVelocity] = useState(100);
  const [zoom, setZoom] = useState(26);
  const [playhead, setPlayhead] = useState<number | null>(null);

  const patternRef = useRef(pattern);
  patternRef.current = pattern;

  const engine = useMemo(() => new SeqEngine(host, { channel }), [host, channel]);
  const recorder = useMemo(() => new SeqRecorder({
    engine,
    getPattern: () => patternRef.current,
    setPattern: (p) => setPatternState(normalizePattern(p)),
  }), [engine]);

  useEffect(() => () => engine.dispose(), [engine]);
  useEffect(() => { engine.setPattern(pattern); }, [engine, pattern]);
  useEffect(() => { engine.setTempo(tempo); }, [engine, tempo]);
  useEffect(() => { engine.setSwing(swing); }, [engine, swing]);
  useEffect(() => {
    try {
      localStorage.setItem(storageKey, serializePattern(pattern));
    } catch {
      /* quota — the sketch simply won't persist */
    }
  }, [pattern, storageKey]);

  // live recording: consume only new events (the array grows monotonically per host)
  const consumedRef = useRef(0);
  useEffect(() => {
    if (!recording) {
      consumedRef.current = noteOnEvents.length;
      return;
    }
    for (let i = consumedRef.current; i < noteOnEvents.length; i++) {
      const ev = noteOnEvents[i]!;
      recorder.handleNoteOn(ev.note, ev.velocity, ev.at);
    }
    consumedRef.current = noteOnEvents.length;
  }, [noteOnEvents, recording, recorder]);

  // smooth playhead via rAF straight from the engine position
  useEffect(() => {
    if (!playing) {
      setPlayhead(null);
      return;
    }
    let raf = 0;
    let last = -1;
    const loop = () => {
      const pos = engine.position(host.now());
      const step = Math.floor(pos * 8); // update at ~1/8-step resolution, cheap
      if (step !== last) {
        last = step;
        setPlayhead(pos);
      }
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [playing, engine, host]);

  const togglePlay = () => {
    if (playing) {
      engine.pause();
      setPlaying(false);
    } else {
      engine.play();
      setPlaying(true);
    }
  };
  const stop = () => {
    engine.stop();
    setPlaying(false);
  };

  return (
    <div className="seq-root">
      <div className="seq-transport">
        <button type="button" className={`seq-play${playing ? ' seq-active' : ''}`} onClick={togglePlay} aria-label={playing ? 'Pause' : 'Play'}>
          {playing ? '❚❚' : '▶'}
        </button>
        <button type="button" className="seq-stop" onClick={stop} aria-label="Stop">■</button>
        <button
          type="button"
          className={`seq-rec${recording ? ' seq-active' : ''}`}
          aria-pressed={recording}
          title="Overdub recording: incoming keyboard notes are quantized onto steps while playing"
          onClick={() => {
            const on = !recording;
            setRecording(on);
            if (on) recorder.arm();
            else recorder.disarm();
          }}
        >
          ● rec
        </button>
        <label className="seq-ctl">tempo
          <input type="number" min={20} max={300} value={tempo} onChange={(e) => setTempo(Math.min(Math.max(Number(e.target.value) || 120, 20), 300))} />
        </label>
        <label className="seq-ctl">steps
          <input type="number" min={1} max={64} value={pattern.length} onChange={(e) => {
            const length = Math.min(Math.max(Number(e.target.value) || 16, 1), 64);
            setPatternState(normalizePattern({ ...patternRef.current, length }));
          }} />
        </label>
        <label className="seq-ctl">swing
          <input type="range" min={0} max={75} value={swing} onChange={(e) => setSwing(Number(e.target.value))} />
          <span className="seq-val">{swing}%</span>
        </label>
        <label className="seq-ctl">paint vel
          <input type="range" min={1} max={127} value={paintVelocity} onChange={(e) => setPaintVelocity(Number(e.target.value))} />
          <span className="seq-val">{paintVelocity}</span>
        </label>
        <label className="seq-ctl">zoom
          <input type="range" min={16} max={48} value={zoom} onChange={(e) => setZoom(Number(e.target.value))} />
        </label>
        <button type="button" className="seq-clear" onClick={() => setPatternState({ ...patternRef.current, events: {} })}>clear</button>
      </div>
      {recording && !playing && <p className="seq-rechint">recording is armed — press ▶; notes you play are quantized onto steps (overdub)</p>}
      <SeqGrid pattern={pattern} onPattern={setPatternState} playhead={playhead} paintVelocity={paintVelocity} stepWidth={zoom} />
    </div>
  );
}
