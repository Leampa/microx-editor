/**
 * StepSequencer — transport + grid + lanes, self-contained.
 *
 * A "song" is one shared loop (length, stepsPerBeat, tempo, swing) with up to
 * SEQ_MAX_LANES parallel note maps. All audible lanes play together; mute/solo
 * per lane; the active lane is the edit/record target. Lane channel overrides let
 * each lane drive a different COMBI timbre. The host injects MIDI out and a clock
 * plus the incoming note streams for live recording.
 *
 * Tempo can be externally bound (e.g. to the program TEMPO the arpeggiator uses):
 * `tempoValue` pushes external changes in, `onTempoChange` pushes local edits out.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { SeqEngine, type SeqHost } from './engine';
import { SeqRecorder } from './recorder';
import { SeqMetronome } from './metronome';
import { SeqGrid, noteName } from './SeqGrid';
import {
  addNote, chainAdvance, chainBlockPattern, chainStagePosition, emptySong, laneAudible, lanePattern, LANE_NAMES, mergeSong,
  normalizeSong, notesAt, parseSlots, parseSong, removeNote, SEQ_MAX_LANES, serializeSong,
  type ChainPos, type SeqChainBlock, type SeqLane, type SeqPattern, type SeqSong,
} from './types';
import { downloadBlob } from '../download';
import { FocusOverlay } from '../design/FocusOverlay';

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
  /** when the loaded program is a drum program, its kit's note map enables the
   *  per-lane "dr" toggle: the grid renders the kit's populated keys with the
   *  real sample names and choke-group tags instead of the chromatic piano */
  drumKit?: { name: string; rows: { note: number; label: string; low?: string; grp: number }[] } | null;
  /** per-lane kit resolution (COMBI): maps a lane's channel to its timbre's drum
   *  program's kit. Takes precedence over `drumKit`; return null for "no kit". */
  drumKitForLane?: (lane: SeqLane, index: number) => { name: string; rows: { note: number; label: string; low?: string; grp: number }[] } | null;
  storageKey?: string;
}

const PAINT_LENS = [0.5, 1, 2, 4];

/** apply a per-lane SeqPattern updater inside the song container */
function updateLane(song: SeqSong, idx: number, fn: (p: SeqPattern) => SeqPattern): SeqSong {
  return {
    ...song,
    lanes: song.lanes.map((l, i) => {
      if (i !== idx) return l;
      const next = fn(lanePattern(song, l));
      return { ...l, events: next.events };
    }),
  };
}

const laneHasNotes = (l: SeqLane) => Object.keys(l.events).length > 0;

function loadStoredSong(storageKey: string): SeqSong | null {
  try {
    const raw = localStorage.getItem(storageKey);
    return raw ? parseSong(raw) : null;
  } catch {
    return null;
  }
}

export function StepSequencer({ host, noteOnEvents, noteOffEvents, tempoValue, onTempoChange, initialTempo, channel = 0, drumKit = null, drumKitForLane, storageKey = 'minix-sync:seq' }: StepSequencerProps): ReactNode {
  const [song, setSongState] = useState<SeqSong>(() => loadStoredSong(storageKey) ?? emptySong());
  const [activeLane, setActiveLane] = useState(0);
  const [tempo, setTempo] = useState(() => loadStoredSong(storageKey)?.tempo ?? tempoValue ?? initialTempo ?? 120);
  const [swing, setSwing] = useState(() => loadStoredSong(storageKey)?.swing ?? 0);
  const [playing, setPlaying] = useState(false);
  const [recording, setRecording] = useState(false);
  const [paintVelocity, setPaintVelocity] = useState(100);
  const [paintLen, setPaintLen] = useState(1);
  const [mode, setMode] = useState<'paint' | 'edit'>('paint');
  const [selection, setSelection] = useState<Set<string>>(new Set());
  const [clickOn, setClickOn] = useState(true);
  const [clickVol, setClickVol] = useState(70);
  const [entryStep, setEntryStep] = useState(0);
  const [slotName, setSlotName] = useState('');
  const [slots, setSlots] = useState<Record<string, string>>(() => parseSlots(localStorage.getItem(`${storageKey}-slots`)));
  const [loadedSlot, setLoadedSlot] = useState('');
  const [slotMsg, setSlotMsg] = useState('');
  const [zoom, setZoom] = useState(26);
  const [vzoom, setVzoom] = useState(15);
  const [focusMode, setFocusMode] = useState(false);
  const [playhead, setPlayhead] = useState<number | null>(null);
  /** song mode: which chain block is currently emitting (UI highlight); -1 = none */
  const [chainNow, setChainNow] = useState(-1);

  const songRef = useRef(song);
  songRef.current = song;
  const tempoRef = useRef(tempo);
  tempoRef.current = tempo;
  const activeLaneRef = useRef(activeLane);
  activeLaneRef.current = activeLane;

  const serializeCurrentSong = () => serializeSong({ ...songRef.current, tempo: tempoRef.current, swing });
  const slotMsgTimerRef = useRef<ReturnType<typeof window.setTimeout> | null>(null);
  const showSlotMsg = (msg: string) => {
    setSlotMsg(msg);
    if (slotMsgTimerRef.current) window.clearTimeout(slotMsgTimerRef.current);
    slotMsgTimerRef.current = window.setTimeout(() => setSlotMsg(''), 6000);
  };
  useEffect(() => () => {
    if (slotMsgTimerRef.current) window.clearTimeout(slotMsgTimerRef.current);
  }, []);
  const persistSlots = (next: Record<string, string>) => {
    setSlots(next);
    try { localStorage.setItem(`${storageKey}-slots`, JSON.stringify(next)); } catch { /* quota */ }
  };

  /* In song mode the engine always plays ONE lane's loop. The chain defines which
   * lane plays for how many loops; at each emitted bar boundary (step 0) we consume
   * one repeat and, when the block is exhausted, swap the engine pattern to the next
   * block's lane. The swap lands inside the engine's emit listener — which runs before
   * that boundary step's notes are read, so the new lane takes effect on the seam itself. */
  const chainPosRef = useRef<ChainPos | null>(null);
  /** pending section jump while playing (fires at the next loop boundary) */
  const cueRef = useRef<number | null>(null);
  const [chainCue, setChainCue] = useState<number | null>(null);
  const pausedRef = useRef(false);
  const applyChainEntry = (pos: ChainPos | null) => {
    const chain = songRef.current.chain ?? [];
    const block = pos ? chain[pos.entry] : undefined;
    engine.setPattern(block ? chainBlockPattern(songRef.current, block) : mergeSong(songRef.current));
    setChainNow(block ? pos!.entry : -1);
  };
  const songMode = song.mode === 'song' && (song.chain?.length ?? 0) > 0;

  const engine = useMemo(() => new SeqEngine(host, { channel, deferClock: true }), [host, channel]);
  const recorder = useMemo(() => new SeqRecorder({
    engine,
    // recording always targets the ACTIVE lane
    getPattern: () => lanePattern(songRef.current, songRef.current.lanes[activeLaneRef.current]!),
    // functional updates are applied by React in order against the freshest state —
    // this is what makes chord recording correct even when all tones are consumed in one pass
    setPattern: (fn) => setSongState((prev) => normalizeSong(updateLane(prev, activeLaneRef.current, fn))),
  }), [engine]);
  const metro = useMemo(() => new SeqMetronome(), []);

  useEffect(() => {
    engine.resumeClock();
    return () => {
      engine.dispose();
      setPlaying(false);
      setRecording(false);
      recorder.disarm();
    };
  }, [engine, recorder]);
  useEffect(() => () => { metro.dispose(); }, [metro]);
  useEffect(() => {
    const panic = () => engine.stop();
    window.addEventListener('pagehide', panic);
    return () => window.removeEventListener('pagehide', panic);
  }, [engine]);
  useEffect(() => {
    const sm = song.mode === 'song' && (song.chain?.length ?? 0) > 0;
    if (!sm) {
      chainPosRef.current = null;
      setChainNow(-1);
      engine.setPattern(mergeSong(song));
    } else if (!playing) {
      // pause keeps the chain position but reapplies its lane pattern so edits show;
      // stop stages the cued section (if any) as where playback will start
      const staged = chainStagePosition(song.chain!, chainPosRef.current, pausedRef.current, chainCue);
      chainPosRef.current = staged;
      applyChainEntry(staged);
    }
    // while playing, the boundary listener owns pattern swaps
  }, [engine, song, playing, chainCue]);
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
      localStorage.setItem(storageKey, serializeSong({ ...song, tempo, swing }));
    } catch {
      /* quota — the sketch simply won't persist */
    }
  }, [song, tempo, swing, storageKey]);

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
      const spb = songRef.current.stepsPerBeat;
      if (step % spb !== 0) return;
      metro.click(time, host.now(), step % (spb * 4) === 0);
    });
  }, [engine, metro, clickOn, host]);

  // live recording: consume only new events, watermarked by the host's monotonic event id.
  // perfAt (performance clock) is what the engine positions understand; `at` is wall clock.
  const consumedOnRef = useRef<{ id: number; idx: number }>({ id: 0, idx: 0 });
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
        setSongState((prev) => normalizeSong(updateLane(prev, activeLaneRef.current, (lp) =>
          addNote(lp, entryStepRef.current, { note: ev.note, velocity: Math.min(Math.max(ev.velocity || 100, 1), 127), gate }))));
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
        setEntryStep((st) => (st + paintLenRef.current) % songRef.current.length);
      }
      consumedOffRef.current = { id: ev.id ?? 0, idx: i + 1 };
    }
  }, [noteOffEvents, recording, recorder]);

  const entryStepRef = useRef(entryStep);
  entryStepRef.current = entryStep;
  const paintLenRef = useRef(paintLen);
  paintLenRef.current = paintLen;

  /* ---- song-mode chain scheduling ------------------------------------------- */
  useEffect(() => {
    if (!songMode || !playing) return;
    return engine.onStep((step, _abs) => {
      if (step !== 0) return;
      const chain = songRef.current.chain ?? [];
      if (!chain.length || !chainPosRef.current) return;
      const pending = cueRef.current;
      if (pending != null && chain[pending]) {
        // cued section takes over at this boundary with its full repeat count
        chainPosRef.current = { entry: pending, barsLeft: chain[pending].repeats };
        cueRef.current = null;
        setChainCue(null);
      } else {
        chainPosRef.current = chainAdvance(chain, chainPosRef.current);
      }
      applyChainEntry(chainPosRef.current);
    });
  }, [engine, songMode, playing]);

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
      pausedRef.current = true;
      engine.pause();
      setPlaying(false);
    } else {
      pausedRef.current = false;
      if (clickOn) metro.prime();
      engine.play();
      setPlaying(true);
    }
  };
  const cueSection = (i: number) => {
    const chain = songRef.current.chain ?? [];
    const block = chain[i];
    if (!block || !songMode) return;
    if (playing) {
      // queued: the jump lands exactly on the next loop boundary
      cueRef.current = i;
      setChainCue(i);
    } else {
      // stopped: stage it as the start point — the pattern (and ghosts) update immediately
      chainPosRef.current = { entry: i, barsLeft: block.repeats };
      applyChainEntry(chainPosRef.current);
      setChainCue(i);
    }
  };

  const stop = () => {
    pausedRef.current = false;
    engine.stop();
    cueRef.current = null;
    if (songMode) {
      // stopping while already paused does not change `playing`, so restage explicitly
      const staged = chainStagePosition(songRef.current.chain ?? [], chainPosRef.current, false, chainCue);
      chainPosRef.current = staged;
      applyChainEntry(staged);
    }
    setPlaying(false);
    if (recording) {
      recorder.disarm();
      setRecording(false);
    }
  };

  /* ---- lane operations ---- */
  const lane = song.lanes[activeLane] ?? song.lanes[0]!;
  const pattern = lanePattern(song, lane);
  const hiddenNoteCount = song.lanes.reduce((acc, l) => acc + Object.entries(l.events).reduce((n, [step, list]) => (
    Number(step) >= song.length ? n + list.length : n
  ), 0), 0);

  const laneIdx = Math.min(activeLane, song.lanes.length - 1);

  const setLane = (idx: number, patch: Partial<SeqLane>) => {
    setSongState((prev) => normalizeSong({ ...prev, lanes: prev.lanes.map((l, i) => (i === idx ? { ...l, ...patch } : l)) }));
  };
  const addLane = () => {
    if (song.lanes.length >= SEQ_MAX_LANES) return;
    setSongState((prev) => {
      const name = LANE_NAMES.slice(0, SEQ_MAX_LANES).split('').find((n) => !prev.lanes.some((l) => l.name === n)) ?? `L${prev.lanes.length + 1}`;
      return normalizeSong({ ...prev, lanes: [...prev.lanes, { name, events: {} }] });
    });
    setActiveLane(song.lanes.length);
    setSelection(new Set());
  };
  const removeLane = (idx: number) => {
    if (song.lanes.length <= 1) return;
    const l = song.lanes[idx]!;
    if (laneHasNotes(l) && !window.confirm(`Remove lane ${l.name}? It has ${Object.keys(l.events).length} step(s) with notes.`)) return;
    setSongState((prev) => normalizeSong({ ...prev, lanes: prev.lanes.filter((_, i) => i !== idx) }));
    setActiveLane((a) => Math.max(0, Math.min(a >= idx ? a - 1 : a, song.lanes.length - 2)));
    setSelection(new Set());
  };
  const duplicateLane = (idx: number) => {
    if (song.lanes.length >= SEQ_MAX_LANES) return;
    const src = song.lanes[idx]!;
    setSongState((prev) => {
      const name = LANE_NAMES.slice(0, SEQ_MAX_LANES).split('').find((n) => !prev.lanes.some((l) => l.name === n)) ?? `L${prev.lanes.length + 1}`;
      const copy: SeqLane = { ...src, name, events: JSON.parse(JSON.stringify(src.events)) as SeqLane['events'] };
      const lanes = [...prev.lanes];
      lanes.splice(idx + 1, 0, copy);
      return normalizeSong({ ...prev, lanes });
    });
    setActiveLane(idx + 1);
    setSelection(new Set());
  };
  const renameLane = (idx: number) => {
    const name = window.prompt('Lane name', song.lanes[idx]!.name);
    if (name?.trim()) setLane(idx, { name: name.trim().slice(0, 8) });
  };

  // editing helpers target the active lane
  const editActiveLane = (fn: (p: SeqPattern) => SeqPattern) => setSongState((prev) => normalizeSong(updateLane(prev, laneIdx, fn)));

  // selection is a set of 'step:note' keys — single or multi (marquee / shift-click)
  const selEntries = [...selection].map((k) => {
    const [st, nt] = k.split(':').map(Number);
    return { step: st!, note: nt!, key: k };
  });
  const selNote = selEntries.length === 1 ? notesAt(pattern, selEntries[0]!.step).find((n) => n.note === selEntries[0]!.note) : undefined;
  const applyToSelection = (fn: (n: { note: number; velocity: number; gate: number }) => { note: number; velocity: number; gate: number }) => {
    editActiveLane((lp) => {
      let out = lp;
      for (const { step, note } of selEntries) {
        const cur = notesAt(out, step).find((n) => n.note === note);
        if (cur) out = addNote(out, step, fn(cur));
      }
      return out;
    });
  };
  const deleteSelection = () => {
    editActiveLane((lp) => {
      let out = lp;
      for (const { step, note } of selEntries) out = removeNote(out, step, note);
      return out;
    });
    setSelection(new Set());
  };

  const onEditKey = (e: React.KeyboardEvent) => {
    if ((e.key === 'Delete' || e.key === 'Backspace') && selection.size) {
      e.preventDefault();
      deleteSelection();
    } else if (e.key === 'Escape') {
      setSelection(new Set());
    }
  };

  /* ---- chain editing ---- */
  const setChain = (fn: (c: SeqChainBlock[]) => SeqChainBlock[]) => {
    setSongState((prev) => normalizeSong({ ...prev, chain: fn(prev.chain ?? []) }));
  };
  const setSongMode = (mode: 'layers' | 'song') => {
    setSongState((prev) => normalizeSong({ ...prev, mode, chain: prev.chain?.length ? prev.chain : prev.lanes.map((_, i) => ({ lanes: [i], repeats: 1 })) }));
  };

  const anySolo = song.lanes.some((l) => l.solo);
  // memoized: a fresh array every render makes SeqGrid's recenter effect refire
  // and yank the register window back onto the note content while scrolling
  const ghostRows = useMemo(
    () => song.lanes
      .map((l, i) => ({ l, i }))
      .filter(({ l, i }) => i !== laneIdx && laneAudible(l, anySolo))
      .map(({ l, i }) => ({ events: l.events, tint: i % 8 })),
    [song.lanes, laneIdx, anySolo],
  );

  // drum-kit row map for the active lane (when it's flagged and a kit is known).
  // In COMBI the kit follows the lane's timbre channel (drumKitForLane), not the editor program.
  const kitOf = (l: SeqLane, i: number) => (drumKitForLane ? drumKitForLane(l, i) : drumKit);
  const activeKit = kitOf(lane, laneIdx);

  // row-label audition: short note-on/off on the lane's own channel — in COMBI
  // that lands on the timbre the lane drives (e.g. a drum kit on ch3)
  const auditionNote = (note: number) => {
    const ch = (lane.ch ?? channel) & 0x0f;
    try {
      host.send(Uint8Array.from([0x90 | ch, note, 100]));
      window.setTimeout(() => host.send(Uint8Array.from([0x80 | ch, note, 0])), 140);
    } catch { /* offline host swallows sends already */ }
  };
  const rowSource = useMemo(() => {
    if (!lane.drums || !activeKit?.rows.length) return null;
    const byNote = new Map(activeKit.rows.map((r) => [r.note, r]));
    return {
      notes: activeKit.rows.map((r) => r.note),
      label: (n: number) => byNote.get(n)?.label ?? noteName(n),
      grp: (n: number) => byNote.get(n)?.grp ?? 0,
    };
  }, [lane.drums, activeKit]);

  const seqJsx = (
    <div className="seq-root" onKeyDown={onEditKey}>
      <div className="seq-lanebar" role="tablist" aria-label="sequencer lanes">
        {song.lanes.map((l, i) => (
          <span key={i} className={`seq-lane${i === laneIdx ? ' seq-active' : ''}${l.muted ? ' seq-muted' : ''}`}>
            <button
              type="button"
              className="seq-lanename"
              role="tab"
              aria-selected={i === laneIdx}
              draggable
              onDragStart={(e) => { e.dataTransfer.setData('application/x-seq-lane', String(i)); e.dataTransfer.effectAllowed = 'copy'; }}
              title={`lane ${l.name} — click to edit/record on it, double-click to rename${l.muted ? ' (muted)' : ''}`}
              onClick={() => { setActiveLane(i); setSelection(new Set()); }}
              onDoubleClick={() => renameLane(i)}
            >
              {l.name}{laneHasNotes(l) && <span className="seq-lanedot" aria-hidden="true" />}
            </button>
            <button type="button" className={`seq-minibtn${l.muted ? ' seq-on' : ''}`} title={l.muted ? 'unmute lane' : 'mute lane'} onClick={() => setLane(i, { muted: !l.muted })}>m</button>
            <button type="button" className={`seq-minibtn${l.solo ? ' seq-solo-on' : ''}`} title={l.solo ? 'unsolo lane' : 'solo lane (only soloed lanes play)'} onClick={() => setLane(i, { solo: !l.solo })}>s</button>
            <button
              type="button"
              className={`seq-minibtn${l.drums ? ' seq-dr-on' : ''}`}
              disabled={!kitOf(l, i)}
              title={kitOf(l, i) ? `drum map — grid shows the populated keys of "${kitOf(l, i)!.name}" with real sample names and choke-group tags` : 'drum map — load a drum program on the synth to enable (kit map follows the loaded patch; in COMBI it follows the lane channel\'s timbre)'}
              onClick={() => setLane(i, { drums: !l.drums })}
            >dr</button>
            <select
              value={l.ch ?? -1}
              title="MIDI channel for this lane — default follows the global channel; assign a different one to drive another timbre in COMBI mode"
              onChange={(e) => {
                const ch = e.target.value === '-1' ? undefined : Number(e.target.value);
                // auto-flag the drum map when the new channel lands on a drum timbre
                const kit = kitOf({ ...l, ch }, i);
                setLane(i, kit ? { ch, drums: true } : { ch });
              }}
            >
              <option value={-1}>ch·</option>
              {Array.from({ length: 16 }, (_, c) => <option key={c} value={c}>{c + 1}</option>)}
            </select>
            {i === laneIdx && (
              <>
                <button type="button" className="seq-minibtn" title="duplicate this lane into a new one (build variations fast)" onClick={() => duplicateLane(i)}>⧉</button>
                {song.lanes.length > 1 && <button type="button" className="seq-minibtn" title="remove this lane" onClick={() => removeLane(i)}>✕</button>}
              </>
            )}
          </span>
        ))}
        {song.lanes.length < SEQ_MAX_LANES && (
          <button type="button" className="seq-lane seq-laneadd" title={`add a lane (${song.lanes.length}/${SEQ_MAX_LANES}) — all lanes share the loop, tempo and swing`} onClick={addLane}>＋</button>
        )}
        {lane.drums && activeKit && (
          <span className="seq-kitname" title={`lane ${lane.name} maps "${activeKit.name}" — rows show populated keys only, colored tag = choke group`}>◈ {activeKit.name}</span>
        )}
        <span className="seq-songmode" role="group" aria-label="playback mode">
          <button type="button" className={`seq-mode${!songMode ? ' seq-active' : ''}`} title="layers mode: all audible lanes play the loop together" onClick={() => setSongMode('layers')}>layers</button>
          <button type="button" className={`seq-mode${songMode ? ' seq-active' : ''}`} title="song mode: the chain below plays one lane at a time, each for its repeat count — intro/verse/bridge sequencing" onClick={() => setSongMode('song')}>song</button>
        </span>
      </div>
      {song.mode === 'song' && (
        <div className="seq-chainbar" role="group" aria-label="song chain">
          <span className="seq-chainlabel">song</span>
          <div className="seq-sections" role="list">
            {(song.chain ?? []).map((b, i) => {
              const isNow = i === chainNow && playing;
              const isCue = i === chainCue;
              return (
                <div
                  key={i}
                  role="listitem"
                  className={`seq-section${isNow ? ' seq-chainnow' : ''}${isCue ? ' seq-seccue' : ''}`}
                  title={`section ${i + 1} — drop a lane here to add it; the lit section is playing`}
                  onDragOver={(e) => { if (e.dataTransfer.types.includes('application/x-seq-lane')) { e.preventDefault(); e.currentTarget.classList.add('seq-chaindrop'); } }}
                  onDragLeave={(e) => e.currentTarget.classList.remove('seq-chaindrop')}
                  onDrop={(e) => {
                    e.preventDefault();
                    e.currentTarget.classList.remove('seq-chaindrop');
                    const li = Number(e.dataTransfer.getData('application/x-seq-lane'));
                    if (Number.isInteger(li)) setChain((c) => c.map((x, j) => (j === i && !x.lanes.includes(li) ? { ...x, lanes: [...x.lanes, li].sort((a, b2) => a - b2) } : x)));
                  }}
                >
                  <div className="seq-sechead">
                    <button
                      type="button"
                      className={`seq-seccuebtn${isCue ? ' seq-on' : ''}`}
                      title={playing ? `cue section ${i + 1} — it takes over at the next loop boundary` : `start playback from section ${i + 1}`}
                      onClick={() => cueSection(i)}
                    >▶</button>
                    <input
                      className="seq-secname"
                      value={b.name ?? ''}
                      placeholder={`sec ${i + 1}`}
                      maxLength={12}
                      title="section name — intro, verse, bridge…"
                      onChange={(e) => setChain((c) => c.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)))}
                    />
                    <button type="button" title="remove this section" onClick={() => setChain((c) => c.filter((_, j) => j !== i))}>✕</button>
                  </div>
                  <div className="seq-seclanes">
                    {b.lanes.map((li) => (
                      <button
                        key={li}
                        type="button"
                        className="seq-seclane"
                        title={`remove lane ${song.lanes[li]?.name ?? '?'} from this section`}
                        onClick={() => setChain((c) => c.map((x, j) => (j === i ? { ...x, lanes: x.lanes.filter((v) => v !== li) } : x)))}
                      >
                        {song.lanes[li]?.name ?? '?'}
                      </button>
                    ))}
                    {!b.lanes.length && <span className="seq-secempty">rest — drop lanes</span>}
                  </div>
                  <div className="seq-secfoot">
                    {i > 0 && <button type="button" title="move earlier" onClick={() => setChain((c) => { const n = [...c]; [n[i - 1], n[i]] = [n[i]!, n[i - 1]!]; return n; })}>◀</button>}
                    <button type="button" title="fewer repeats" onClick={() => setChain((c) => c.map((x, j) => (j === i ? { ...x, repeats: Math.max(1, x.repeats - 1) } : x)))}>−</button>
                    <em>×{b.repeats}</em>
                    <button type="button" title="more repeats" onClick={() => setChain((c) => c.map((x, j) => (j === i ? { ...x, repeats: Math.min(64, x.repeats + 1) } : x)))}>+</button>
                    {i < (song.chain?.length ?? 0) - 1 && <button type="button" title="move later" onClick={() => setChain((c) => { const n = [...c]; [n[i], n[i + 1]] = [n[i + 1]!, n[i]!]; return n; })}>▶</button>}
                  </div>
                </div>
              );
            })}
            <button
              type="button"
              className="seq-section-add"
              title="add an empty section (it plays as a rest until you drop lanes on it) — or drop a lane here to create the section already filled"
              onClick={() => setChain((c) => [...c, { lanes: [], repeats: 1 }])}
              onDragOver={(e) => { if (e.dataTransfer.types.includes('application/x-seq-lane')) { e.preventDefault(); e.currentTarget.classList.add('seq-chaindrop'); } }}
              onDragLeave={(e) => e.currentTarget.classList.remove('seq-chaindrop')}
              onDrop={(e) => {
                e.preventDefault();
                e.currentTarget.classList.remove('seq-chaindrop');
                const li = Number(e.dataTransfer.getData('application/x-seq-lane'));
                if (Number.isInteger(li)) setChain((c) => [...c, { lanes: [li], repeats: 1 }]);
              }}
            >+ section</button>
          </div>
          <span className="dim seq-chainhint">{song.chain?.length ? 'loops the whole chain · ▶ cues a section for live' : 'add sections and drag lanes onto them to build the song order'}</span>
        </div>
      )}
      <div className="seq-transport">
        <button type="button" className={`seq-play${playing ? ' seq-active' : ''}`} onClick={togglePlay} aria-label={playing ? 'Pause' : 'Play'}>
          {playing ? '❚❚' : '▶'}
        </button>
        <button type="button" className="seq-stop" onClick={stop} aria-label="Stop">■</button>
        <button
          type="button"
          className={`seq-rec${recording ? ' seq-active' : ''}`}
          aria-pressed={recording}
          title={`Overdub/step recording into lane ${lane.name}: incoming keyboard notes land on the active lane`}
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
          title="Metronome: local WebAudio click on each beat, accented on each bar start. Not sent to the synth."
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
          <input type="number" min={1} max={64} value={song.length} onChange={(e) => {
            const length = Math.min(Math.max(Number(e.target.value) || 16, 1), 64);
            setSongState((prev) => normalizeSong({ ...prev, length }));
          }} />
          {hiddenNoteCount > 0 && <span className="seq-val" title={`${hiddenNoteCount} note${hiddenNoteCount === 1 ? ' is' : 's are'} preserved beyond the current loop end — raise steps to recover them`}>+{hiddenNoteCount} hidden</span>}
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
        <label className="seq-ctl" title="vertical zoom — row height; the wheel scrolls the register inside the map">v-zoom
          <input type="range" min={10} max={24} value={vzoom} onChange={(e) => setVzoom(Number(e.target.value))} />
        </label>
        <button type="button" className="seq-clear" onClick={() => { editActiveLane((lp) => ({ ...lp, events: {} })); setSelection(new Set()); }} title={`clear lane ${lane.name}`}>clear</button>
        {recording && !playing && (
          <span className="seq-entryctl" role="group" aria-label="step entry">
            step entry @ {entryStep + 1}
            <button type="button" className="seq-mode" title="rest: skip ahead without writing a note" onClick={() => setEntryStep((st) => (st + paintLen) % song.length)}>rest ▸</button>
            <button type="button" className="seq-mode" title="step back" onClick={() => setEntryStep((st) => (st - paintLen + song.length * 8) % song.length)}>◀</button>
          </span>
        )}
        <button
          type="button"
          className="seq-mode"
          title="focus mode: fullscreen grid editing"
          aria-label="expand sequencer grid to fullscreen focus mode"
          onClick={() => {
            // touch devices edit notes by finger — enter focus mode with a touch-friendly zoom
            if (window.matchMedia('(pointer: coarse)').matches) {
              setZoom((z) => Math.max(z, 32));
              setVzoom((z) => Math.max(z, 18));
            }
            setFocusMode(true);
          }}
        >⛶</button>
      </div>
      <div className="seq-slots">
        <select value={loadedSlot} onChange={(e) => {
          const name = e.target.value;
          if (!name) return;
          const s = parseSong(slots[name] ?? '');
          if (s) {
            setSongState(normalizeSong(s));
            if (s.tempo != null) setTempo(s.tempo);
            if (s.swing != null) setSwing(s.swing);
            setSelection(new Set());
            setActiveLane(0);
            setLoadedSlot(name);
          } else {
            showSlotMsg('Slot is invalid');
          }
        }} title="load a saved song slot (lanes included)">
          <option value="">load slot…</option>
          {Object.keys(slots).sort().map((n) => <option key={n} value={n}>{n}</option>)}
        </select>
        <input type="text" value={slotName} onChange={(e) => setSlotName(e.target.value)} placeholder="slot name" aria-label="slot name" />
        <button type="button" className="seq-mode" onClick={() => {
          const name = slotName.trim() || `sketch ${Object.keys(slots).length + 1}`;
          if (Object.prototype.hasOwnProperty.call(slots, name) && !window.confirm(`Overwrite slot "${name}"?`)) return;
          persistSlots({ ...slots, [name]: serializeCurrentSong() });
          setSlotName('');
          showSlotMsg(`Saved "${name}"`);
        }}>save</button>
        <button type="button" className="seq-mode" disabled={!loadedSlot || !Object.prototype.hasOwnProperty.call(slots, loadedSlot)} title="delete the currently loaded slot" onClick={() => {
          if (!loadedSlot || !window.confirm(`Delete slot "${loadedSlot}"?`)) return;
          const next = { ...slots };
          delete next[loadedSlot];
          persistSlots(next);
          showSlotMsg(`Deleted "${loadedSlot}"`);
          setLoadedSlot('');
        }}>delete</button>
        <button type="button" className="seq-mode" title="download the current sketch plus every slot as a full-fidelity Patch7A JSON file" onClick={() => {
          const now = new Date();
          const payload = { app: 'patch7a', kind: 'patch7a-seq', v: 2, exportedAt: now.toISOString(), current: serializeCurrentSong(), slots };
          const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
          downloadBlob(blob, `patch7a-seq-${now.toISOString().slice(0, 10)}.json`);
        }}>export</button>
        <label className="seq-mode seq-importlbl" title="load a Patch7A sequencer JSON file — slots merge, never delete; the archived current sketch can replace the active sketch">import
          <input type="file" accept="application/json,.json" className="mx-sr-only" onChange={(e) => {
            const f = e.target.files?.[0];
            e.target.value = '';
            if (!f) return;
            void f.text().then((text) => {
              let raw: { kind?: string; current?: unknown; slots?: unknown };
              try {
                raw = JSON.parse(text) as typeof raw;
              } catch {
                showSlotMsg('Not a Patch7A sequencer file');
                return;
              }
              if (raw.kind !== 'patch7a-seq' && raw.kind !== 'seq-patterns') {
                showSlotMsg('Not a Patch7A sequencer file');
                return;
              }
              const valid: Record<string, string> = {};
              let skipped = 0;
              if (raw.slots != null) {
                if (typeof raw.slots === 'object' && !Array.isArray(raw.slots)) {
                  for (const [n, ser] of Object.entries(raw.slots as Record<string, unknown>)) {
                    if (n !== '__proto__' && typeof ser === 'string' && parseSong(ser)) valid[n] = ser;
                    else skipped++;
                  }
                } else {
                  skipped = 1;
                }
              }
              const imported = Object.keys(valid).length;
              if (imported) persistSlots({ ...slots, ...valid });
              if (typeof raw.current === 'string') {
                const currentSong = parseSong(raw.current);
                if (currentSong && window.confirm('Load the file\'s current sketch, replacing the active sequencer sketch?')) {
                  setSongState(normalizeSong(currentSong));
                  if (currentSong.tempo != null) setTempo(currentSong.tempo);
                  if (currentSong.swing != null) setSwing(currentSong.swing);
                  setSelection(new Set());
                  setActiveLane(0);
                  setLoadedSlot('');
                }
              }
              const parts = [`Imported ${imported} slot${imported === 1 ? '' : 's'}`];
              if (skipped) parts.push(`skipped ${skipped} invalid`);
              showSlotMsg(parts.join(', '));
            });
          }} />
        </label>
        {slotMsg && <span className="seq-val seq-slotmsg" role="status">{slotMsg}</span>}
        <span className="seq-val dim" title="slots store the whole song — lanes, mutes, solos, channel assignments, tempo and swing">lanes + tempo saved inside slots</span>
      </div>
      {mode === 'edit' && selNote && selEntries.length === 1 && (
        <div className="seq-editpanel" role="group" aria-label="note edit">
          <span className="seq-editname">{noteName(selNote.note)} · {lane.name} · step {selEntries[0]!.step + 1}</span>
          <label className="seq-ctl">length
            <input
              type="number" min={0.25} max={song.length} step={0.25} value={selNote.gate}
              onChange={(e) => {
                const gate = Math.min(Math.max(Number(e.target.value) || 1, 0.25), song.length);
                editActiveLane((lp) => addNote(lp, selEntries[0]!.step, { ...selNote, gate }));
              }}
            />
            <span className="seq-val">steps</span>
          </label>
          <label className="seq-ctl">vel
            <input
              type="range" min={1} max={127} value={selNote.velocity}
              onChange={(e) => editActiveLane((lp) => addNote(lp, selEntries[0]!.step, { ...selNote, velocity: Number(e.target.value) }))}
            />
            <span className="seq-val">{selNote.velocity}</span>
          </label>
          <button type="button" className="seq-clear" onClick={deleteSelection}>delete</button>
          <button type="button" className="seq-mode" onClick={() => setSelection(new Set())}>deselect</button>
        </div>
      )}
      {mode === 'edit' && selEntries.length > 1 && (
        <div className="seq-editpanel" role="group" aria-label="multi-note edit">
          <span className="seq-editname">{selEntries.length} notes · {lane.name}</span>
          <label className="seq-ctl">set vel
            <input type="range" min={1} max={127} defaultValue={100}
              onChange={(e) => applyToSelection((n) => ({ ...n, velocity: Number(e.target.value) }))}
            />
          </label>
          <label className="seq-ctl">set len
            <input type="number" min={0.25} max={song.length} step={0.25} defaultValue={1}
              onChange={(e) => {
                const gate = Math.min(Math.max(Number(e.target.value) || 1, 0.25), song.length);
                applyToSelection((n) => ({ ...n, gate }));
              }}
            />
            <span className="seq-val">steps</span>
          </label>
          <button type="button" className="seq-clear" onClick={deleteSelection}>delete all</button>
          <button type="button" className="seq-mode" onClick={() => setSelection(new Set())}>deselect</button>
        </div>
      )}
      {mode === 'edit' && !selection.size && <p className="seq-rechint">edit mode — click a note on lane {lane.name} to select it; shift/ctrl+click adds more; drag on empty cells marquees a region. Delete key removes the selection.</p>}
      {recording && !playing && <p className="seq-rechint">recording armed, transport stopped — <strong>step entry into lane {lane.name}</strong>: keys write at the cursor (step {entryStep + 1}) with the brush length and advance on release; chords write whole. rest ▸ skips ahead; click a step number to reposition. Press ▶ instead for live overdub.</p>}
      {recording && playing && <p className="seq-rechint seq-reclive" role="status">● recording into lane {lane.name} — overdubbing onto the loop</p>}
      <SeqGrid
        pattern={pattern}
        onPattern={(lp) => editActiveLane(() => lp)}
        playhead={playhead}
        paintVelocity={paintVelocity}
        paintLen={paintLen}
        mode={mode}
        selected={selection}
        onSelectionChange={setSelection}
        stepWidth={zoom}
        rowHeight={vzoom}
        entryStep={recording && !playing ? entryStep : null}
        onEntryStep={recording && !playing ? setEntryStep : undefined}
        ghostLanes={ghostRows}
        rowSource={rowSource}
        onRowAudition={auditionNote}
      />
    </div>
  );

  return focusMode ? (
    <FocusOverlay title="step sequencer" onClose={() => setFocusMode(false)}>
      {seqJsx}
    </FocusOverlay>
  ) : seqJsx;
}
