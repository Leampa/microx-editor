/**
 * StepSequencer — transport + grid, self-contained.
 *
 * The host injects MIDI out and a clock (`host` prop) plus the incoming note
 * streams for live recording. Owns pattern/tempo/swing state; persists the
 * pattern in localStorage so a browser refresh doesn't lose a sketch.
 *
 * Tempo can be externally bound (e.g. to the program TEMPO the arpeggiator uses):
 * `tempoValue` pushes external changes in, `onTempoChange` pushes local edits out.
 * The binding is loop-safe because both sides converge on equality.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { SeqEngine, type SeqHost } from './engine';
import { SeqRecorder } from './recorder';
import { SeqMetronome } from './metronome';
import { SeqGrid, noteName, type SeqGridSelection } from './SeqGrid';
import { addNote, emptyPattern, normalizePattern, notesAt, parsePattern, removeNote, serializePattern, type SeqPattern } from './types';

export interface StepSequencerProps {
  host: SeqHost;
  /** incoming note-ons for live recording (host app stream; `at`/`perfAt` — perfAt must share the host clock) */
  noteOnEvents: { note: number; velocity: number; at: number; perfAt?: number }[];
  /** incoming note-offs for recording note durations */
  noteOffEvents?: { note: number; at: number; perfAt?: number }[];
  /** external tempo binding (e.g. program TEMPO). Changes push into the sequencer. */
  tempoValue?: number;
  /** local tempo edits pushed outward (e.g. write the program TEMPO field) */
  onTempoChange?: (bpm: number) => void;
  /** offered once as the initial tempo when unbound — the sequencer owns it afterwards */
  initialTempo?: number;
  /** MIDI channel 0..15 */
  channel?: number;
  storageKey?: string;
}

const PAINT_LENS = [0.5, 1, 2, 4];

export function StepSequencer({ host, noteOnEvents, noteOffEvents, tempoValue, onTempoChange, initialTempo, channel = 0, storageKey = 'minix-sync:seq' }: StepSequencerProps): ReactNode {
  const [pattern, setPatternState] = useState<SeqPattern>(() => {
    try {
      const raw = localStorage.getItem(storageKey);
      const p = raw ? parsePattern(raw) : null;
      return p ?? emptyPattern();
    } catch {
      return emptyPattern();
    }
  });
  const [tempo, setTempo] = useState(tempoValue ?? initialTempo ?? 120);
  const [swing, setSwing] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [recording, setRecording] = useState(false);
  const [paintVelocity, setPaintVelocity] = useState(100);
  const [paintLen, setPaintLen] = useState(1);
  const [mode, setMode] = useState<'paint' | 'edit'>('paint');
  const [selection, setSelection] = useState<SeqGridSelection | null>(null);
  const [clickOn, setClickOn] = useState(true);
  const [zoom, setZoom] = useState(26);
  const [playhead, setPlayhead] = useState<number | null>(null);

  const patternRef = useRef(pattern);
  patternRef.current = pattern;
  const tempoRef = useRef(tempo);
  tempoRef.current = tempo;

  const engine = useMemo(() => new SeqEngine(host, { channel }), [host, channel]);
  const recorder = useMemo(() => new SeqRecorder({
    engine,
    getPattern: () => patternRef.current,
    setPattern: (p) => setPatternState(normalizePattern(p)),
  }), [engine]);
  const metro = useMemo(() => new SeqMetronome(), []);

  useEffect(() => () => { engine.dispose(); metro.dispose(); }, [engine, metro]);
  useEffect(() => { engine.setPattern(pattern); }, [engine, pattern]);
  useEffect(() => { engine.setTempo(tempo); }, [engine, tempo]);
  useEffect(() => { engine.setSwing(swing); }, [engine, swing]);

  // external tempo binding: synth → sequencer (loop-safe: converges on equality)
  useEffect(() => {
    if (tempoValue != null && tempoValue !== tempoRef.current) {
      setTempo(Math.min(Math.max(tempoValue, 20), 300));
    }
  }, [tempoValue]);

  const changeTempo = (bpm: number) => {
    const v = Math.min(Math.max(Math.round(bpm) || 120, 20), 300);
    setTempo(v);
    onTempoChange?.(v);
  };

  useEffect(() => {
    try {
      localStorage.setItem(storageKey, serializePattern(pattern));
    } catch {
      /* quota — the sketch simply won't persist */
    }
  }, [pattern, storageKey]);

  // metronome: clicks on beat boundaries while the transport runs, accent on the bar start.
  // engine.onStep fires at emission time with the precise target timestamp, so the WebAudio
  // click can be scheduled on the audio clock ahead of time — same accuracy as the notes.
  useEffect(() => {
    if (!clickOn) return;
    return engine.onStep((step, _abs, time) => {
      if (step % patternRef.current.stepsPerBeat !== 0) return;
      metro.click(time, host.now(), step === 0);
    });
  }, [engine, metro, clickOn, host]);

  // live recording: consume only new events (the arrays grow monotonically per host).
  // perfAt (performance clock) is what the engine positions understand; `at` is the
  // wall clock used by other visualizers.
  const consumedOnRef = useRef(0);
  useEffect(() => {
    if (!recording) {
      consumedOnRef.current = noteOnEvents.length;
      return;
    }
    for (let i = consumedOnRef.current; i < noteOnEvents.length; i++) {
      const ev = noteOnEvents[i]!;
      recorder.handleNoteOn(ev.note, ev.velocity, ev.perfAt ?? ev.at);
    }
    consumedOnRef.current = noteOnEvents.length;
  }, [noteOnEvents, recording, recorder]);

  const consumedOffRef = useRef(0);
  useEffect(() => {
    const offs = noteOffEvents ?? [];
    if (!recording) {
      consumedOffRef.current = offs.length;
      return;
    }
    for (let i = consumedOffRef.current; i < offs.length; i++) {
      const ev = offs[i]!;
      recorder.handleNoteOff(ev.note, ev.perfAt ?? ev.at);
    }
    consumedOffRef.current = offs.length;
  }, [noteOffEvents, recording, recorder]);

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
    if (recording) {
      // closing the transport finalizes held notes at their provisional length
      recorder.disarm();
      setRecording(false);
    }
  };

  const selNote = selection ? notesAt(pattern, selection.step).find((n) => n.note === selection.note) : undefined;

  // delete/backspace removes the selected note while editing
  const onEditKey = (e: React.KeyboardEvent) => {
    if ((e.key === 'Delete' || e.key === 'Backspace') && selection) {
      e.preventDefault();
      setPatternState(removeNote(patternRef.current, selection.step, selection.note));
      setSelection(null);
    } else if (e.key === 'Escape') {
      setSelection(null);
    }
  };

  return (
    <div className="seq-root" onKeyDown={onEditKey}>
      <div className="seq-transport">
        <button type="button" className={`seq-play${playing ? ' seq-active' : ''}`} onClick={togglePlay} aria-label={playing ? 'Pause' : 'Play'}>
          {playing ? '❚❚' : '▶'}
        </button>
        <button type="button" className="seq-stop" onClick={stop} aria-label="Stop">■</button>
        <button
          type="button"
          className={`seq-rec${recording ? ' seq-active' : ''}`}
          aria-pressed={recording}
          title="Overdub recording: incoming keyboard notes are quantized onto steps while playing. How long you hold each key becomes the note length — chords record whole."
          onClick={() => {
            const on = !recording;
            setRecording(on);
            if (on) recorder.arm();
            else recorder.disarm(host.now());
          }}
        >
          ● rec
        </button>
        <button
          type="button"
          className={`seq-click${clickOn ? ' seq-active' : ''}`}
          aria-pressed={clickOn}
          title="Metronome: local WebAudio click on each beat, accented on the bar start. Not sent to the synth."
          onClick={() => setClickOn((v) => !v)}
        >
          click
        </button>
        <label className="seq-ctl">tempo
          <input type="number" min={20} max={300} value={tempo} onChange={(e) => changeTempo(Number(e.target.value))} />
          {onTempoChange && <span className="seq-val seq-templink" title="Bound to the program TEMPO the arpeggiator uses — edits sync both ways (RAM only)">⇄arp</span>}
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
        <span className="seq-ctl" role="group" aria-label="grid mode">
          <button type="button" className={`seq-mode${mode === 'paint' ? ' seq-active' : ''}`} onClick={() => setMode('paint')} title="paint mode: click or drag to add/erase notes">paint</button>
          <button type="button" className={`seq-mode${mode === 'edit' ? ' seq-active' : ''}`} onClick={() => setMode('edit')} title="edit mode: click a note to select it, then adjust length/velocity below">edit</button>
        </span>
        <label className="seq-ctl">len
          <select value={paintLen} onChange={(e) => setPaintLen(Number(e.target.value))} title="brush length in steps for newly painted notes">
            {PAINT_LENS.map((l) => <option key={l} value={l}>{l}</option>)}
          </select>
        </label>
        <label className="seq-ctl">paint vel
          <input type="range" min={1} max={127} value={paintVelocity} onChange={(e) => setPaintVelocity(Number(e.target.value))} />
          <span className="seq-val">{paintVelocity}</span>
        </label>
        <label className="seq-ctl">zoom
          <input type="range" min={16} max={48} value={zoom} onChange={(e) => setZoom(Number(e.target.value))} />
        </label>
        <button type="button" className="seq-clear" onClick={() => { setPatternState({ ...patternRef.current, events: {} }); setSelection(null); }}>clear</button>
      </div>
      {mode === 'edit' && selNote && selection && (
        <div className="seq-editpanel" role="group" aria-label="note edit">
          <span className="seq-editname">{noteName(selNote.note)} · step {selection.step + 1}</span>
          <label className="seq-ctl">length
            <input
              type="number" min={0.25} max={pattern.length} step={0.25} value={selNote.gate}
              onChange={(e) => {
                const gate = Math.min(Math.max(Number(e.target.value) || 1, 0.25), pattern.length);
                setPatternState(addNote(patternRef.current, selection.step, { ...selNote, gate }));
              }}
            />
            <span className="seq-val">steps</span>
          </label>
          <label className="seq-ctl">vel
            <input
              type="range" min={1} max={127} value={selNote.velocity}
              onChange={(e) => setPatternState(addNote(patternRef.current, selection.step, { ...selNote, velocity: Number(e.target.value) }))}
            />
            <span className="seq-val">{selNote.velocity}</span>
          </label>
          <button type="button" className="seq-clear" onClick={() => { setPatternState(removeNote(patternRef.current, selection.step, selection.note)); setSelection(null); }}>delete</button>
          <button type="button" className="seq-mode" onClick={() => setSelection(null)}>deselect</button>
        </div>
      )}
      {mode === 'edit' && !selNote && <p className="seq-rechint">edit mode — click a note to select it; length and velocity appear here. Delete key removes it.</p>}
      {recording && !playing && <p className="seq-rechint">recording is armed — press ▶; notes you play are quantized onto steps (overdub), key-held time becomes note length. The click track is your reference.</p>}
      {recording && playing && <p className="seq-rechint seq-reclive" role="status">● recording — overdubbing onto the loop</p>}
      <SeqGrid
        pattern={pattern}
        onPattern={setPatternState}
        playhead={playhead}
        paintVelocity={paintVelocity}
        paintLen={paintLen}
        mode={mode}
        selected={selection}
        onSelect={setSelection}
        stepWidth={zoom}
      />
    </div>
  );
}
