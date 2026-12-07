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
  /** incoming note-ons for live recording (host app stream; `at`/`perfAt` — perfAt must share the host clock;
   *  `id` is monotonic so consumption survives the host's array cap) */
  noteOnEvents: { id?: number; note: number; velocity: number; at: number; perfAt?: number }[];
  /** incoming note-offs for recording note durations */
  noteOffEvents?: { id?: number; note: number; at: number; perfAt?: number }[];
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
  const [clickVol, setClickVol] = useState(70);
  const [entryStep, setEntryStep] = useState(0);
  const [slotName, setSlotName] = useState('');
  const [slots, setSlots] = useState<Record<string, string>>(() => {
    try {
      return JSON.parse(localStorage.getItem(`${storageKey}-slots`) ?? '{}') as Record<string, string>;
    } catch {
      return {};
    }
  });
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
    // functional updates are applied by React in order against the freshest state —
    // this is what makes chord recording correct even when all tones are consumed in one pass
    setPattern: (fn) => setPatternState((prev) => normalizePattern(fn(prev))),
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

  // metronome: clicks on every beat while the transport runs — the bar accent is the
  // first beat of each 4/4 bar (stepsPerBeat × 4 steps), so the loop seam at 16/32/48
  // is always audible. engine.onStep fires at emission time with the precise target
  // timestamp, so the WebAudio click is scheduled on the audio clock ahead of time.
  useEffect(() => {
    metro.level = clickVol / 100;
  }, [metro, clickVol]);
  useEffect(() => {
    if (!clickOn) return;
    return engine.onStep((step, _abs, time) => {
      const spb = patternRef.current.stepsPerBeat;
      if (step % spb !== 0) return;
      metro.click(time, host.now(), step % (spb * 4) === 0);
    });
  }, [engine, metro, clickOn, host]);

  // live recording: consume only new events, watermarked by the host's monotonic event id —
  // the old index-based pointer misaligned permanently once the host array hit its 400-event
  // cap and shifted, which is what broke recording after some playing. Events without an id
  // fall back to array order (index watermark), correct for hosts that never slice.
  // perfAt (performance clock) is what the engine positions understand; `at` is wall clock.
  const consumedOnRef = useRef<{ id: number; idx: number }>({ id: 0, idx: 0 });
  // step-entry chord tracking: notes held together land on the entry step; the cursor
  // advances when the last key is released
  const entryHeldRef = useRef(new Set<number>());
  const playingRef = useRef(playing);
  playingRef.current = playing;
  useEffect(() => {
    const mark = consumedOnRef.current;
    if (!recording) {
      const last = noteOnEvents[noteOnEvents.length - 1];
      consumedOnRef.current = { id: last?.id ?? mark.id, idx: noteOnEvents.length };
      return;
    }
    let i = mark.idx;
    // resync when the array was sliced or restarted
    if (i > 0 && (i > noteOnEvents.length || (noteOnEvents[i - 1]?.id ?? -1) !== mark.id)) {
      i = noteOnEvents.findIndex((e) => (e.id ?? 0) > mark.id);
      if (i === -1) i = noteOnEvents.length;
    }
    for (; i < noteOnEvents.length; i++) {
      const ev = noteOnEvents[i]!;
      if ((ev.id ?? 0) <= mark.id && mark.id !== 0) continue;
      if (playingRef.current) {
        recorder.handleNoteOn(ev.note, ev.velocity, ev.perfAt ?? ev.at);
      } else {
        // step recording: write at the entry cursor, advance when the chord is released
        entryHeldRef.current.add(ev.note);
        const gate = paintLenRef.current;
        setPatternState((prev) => normalizePattern(addNote(prev, entryStepRef.current, { note: ev.note, velocity: Math.min(Math.max(ev.velocity || 100, 1), 127), gate })));
      }
      consumedOnRef.current = { id: ev.id ?? 0, idx: i + 1 };
    }
  }, [noteOnEvents, recording, recorder]);

  const consumedOffRef = useRef<{ id: number; idx: number }>({ id: 0, idx: 0 });
  useEffect(() => {
    const offs = noteOffEvents ?? [];
    const mark = consumedOffRef.current;
    if (!recording) {
      const last = offs[offs.length - 1];
      consumedOffRef.current = { id: last?.id ?? mark.id, idx: offs.length };
      return;
    }
    let i = mark.idx;
    if (i > 0 && (i > offs.length || (offs[i - 1]?.id ?? -1) !== mark.id)) {
      i = offs.findIndex((e) => (e.id ?? 0) > mark.id);
      if (i === -1) i = offs.length;
    }
    for (; i < offs.length; i++) {
      const ev = offs[i]!;
      if ((ev.id ?? 0) <= mark.id && mark.id !== 0) continue;
      if (playingRef.current) {
        recorder.handleNoteOff(ev.note, ev.perfAt ?? ev.at);
      } else if (entryHeldRef.current.delete(ev.note) && entryHeldRef.current.size === 0) {
        // last chord key released → advance the entry cursor by the brush length
        setEntryStep((st) => (st + paintLenRef.current) % patternRef.current.length);
      }
      consumedOffRef.current = { id: ev.id ?? 0, idx: i + 1 };
    }
  }, [noteOffEvents, recording, recorder]);

  const entryStepRef = useRef(entryStep);
  entryStepRef.current = entryStep;
  const paintLenRef = useRef(paintLen);
  paintLenRef.current = paintLen;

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
        <label className="seq-ctl">click vol
          <input type="range" min={0} max={100} value={clickVol} onChange={(e) => setClickVol(Number(e.target.value))} />
        </label>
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
        {recording && !playing && (
          <span className="seq-entryctl" role="group" aria-label="step entry">
            step entry @ {entryStep + 1}
            <button type="button" className="seq-mode" title="rest: skip ahead without writing a note" onClick={() => setEntryStep((st) => (st + paintLen) % pattern.length)}>rest ▸</button>
            <button type="button" className="seq-mode" title="step back" onClick={() => setEntryStep((st) => (st - paintLen + pattern.length * 8) % pattern.length)}>◀</button>
          </span>
        )}
      </div>
      <div className="seq-slots">
        <select value="" onChange={(e) => {
          const name = e.target.value;
          if (!name) return;
          const p = parsePattern(slots[name] ?? '');
          if (p) { setPatternState(normalizePattern(p)); setSelection(null); }
        }} title="load a saved pattern slot">
          <option value="">load slot…</option>
          {Object.keys(slots).sort().map((n) => <option key={n} value={n}>{n}</option>)}
        </select>
        <input type="text" value={slotName} onChange={(e) => setSlotName(e.target.value)} placeholder="slot name" aria-label="slot name" />
        <button type="button" className="seq-mode" onClick={() => {
          const name = slotName.trim() || `sketch ${Object.keys(slots).length + 1}`;
          const next = { ...slots, [name]: serializePattern(patternRef.current) };
          setSlots(next);
          try { localStorage.setItem(`${storageKey}-slots`, JSON.stringify(next)); } catch { /* quota */ }
          setSlotName('');
        }}>save</button>
        <button type="button" className="seq-mode" title="download all slots as a JSON file you can archive or share" onClick={() => {
          const payload = { app: 'minix-sync', kind: 'seq-patterns', v: 1, current: serializePattern(patternRef.current), slots };
          const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
          const a = document.createElement('a');
          a.href = URL.createObjectURL(blob);
          a.download = 'minix-seq-patterns.json';
          a.click();
          URL.revokeObjectURL(a.href);
        }}>export</button>
        <label className="seq-mode seq-importlbl" title="load slots from an exported JSON file — merges, never deletes">import
          <input type="file" accept="application/json,.json" style={{ display: 'none' }} onChange={(e) => {
            const f = e.target.files?.[0];
            e.target.value = '';
            if (!f) return;
            void f.text().then((text) => {
              try {
                const raw = JSON.parse(text) as { kind?: string; slots?: Record<string, string> };
                if (raw.kind !== 'seq-patterns' || typeof raw.slots !== 'object' || !raw.slots) return;
                // validate every slot before merging — garbage never reaches storage
                const valid: Record<string, string> = {};
                for (const [n, ser] of Object.entries(raw.slots)) {
                  if (parsePattern(ser)) valid[n] = ser;
                }
                const next = { ...slots, ...valid };
                setSlots(next);
                try { localStorage.setItem(`${storageKey}-slots`, JSON.stringify(next)); } catch { /* quota */ }
              } catch { /* not json — ignore */ }
            });
          }} />
        </label>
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
      {recording && !playing && <p className="seq-rechint">recording armed, transport stopped — <strong>step entry</strong>: keys you press write at the cursor (step {entryStep + 1}) with the brush length and advance on release; chords write whole. rest ▸ skips ahead; click a step number to reposition. Press ▶ instead for live overdub with the click track.</p>}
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
        entryStep={recording && !playing ? entryStep : null}
        onEntryStep={recording && !playing ? setEntryStep : undefined}
      />
    </div>
  );
}
