# Step sequencer — design foundation (2026-12-05)

User direction: a powerful, fully visual step sequencer for the web app. It must be
**encapsulated and reusable in other apps** (no dependency on the microX core), support
**live recording from the keyboard** (MIDI in → quantized steps), and sequence playback
through MIDI out. Deep implementation is planned for a future session; this document fixes
the architecture so the work can grow without rewrites.

## Non-goals / safety

- The sequencer only sends/receives **channel MIDI** (note on/off). It never touches SysEx,
  never writes device memory. It is composition/performance tooling, not patch editing.
- No audio: this is a MIDI sequencer. Any future audio preview would be a separate,
  explicitly opted-in WebAudio layer.

## Reusability contract

`src/ui/seq/` must not import from `src/core/` or `src/midi/`. The host injects everything:

```ts
interface SeqHost {
  /** send a MIDI message; `at` is an optional performance.now-style timestamp —
      hosts that support timed output (Web MIDI MIDIOutput.send(data, ts)) may honor it */
  send(bytes: Uint8Array, at?: number): void;
  /** monotonic clock in ms (performance.now in the browser) */
  now(): number;
}
```

Everything else (tempo, pattern data, transport state) lives inside the module. The microX
host adapter is thin: it maps `link.send` + `performance.now`, feeds incoming note-on events
for recording, and offers the program TEMPO as an initial value only.

## Data model (`types.ts`)

```ts
interface SeqNote {
  note: number;       // 0..127
  velocity: number;   // 1..127
  /** length in steps; fractions allowed for sub-step gates later */
  gate: number;
  /** micro-timing offset in fractions of a step, -0.5..0.5 (future nudge) */
  offset?: number;
}

interface SeqPattern {
  /** 1..64 steps */
  length: number;
  /** steps per beat: 4 = 16th notes (default), 2 = 8ths, 8 = 32ths */
  stepsPerBeat: number;
  /** events keyed by step index — a step may hold a chord */
  events: Record<number, SeqNote[]>;
}

interface SeqState {
  pattern: SeqPattern;
  tempo: number;      // bpm 20..300
  swing: number;      // 0..75 (%), delays odd steps
  muted: boolean;
}
```

- Chords are first-class (a step holds a note list) — the microX is a polyphonic synth.
- Gate is in step units so patterns stay resolution-independent.
- Serialization is plain JSON (`serializePattern`/`parsePattern`) for future file
  export/import and sharing — same philosophy as the session persistence feature.

## Engine (`engine.ts`)

Classic lookahead scheduler (the Chris Wilson pattern), independent of rendering:

- `setInterval` tick every 25 ms, lookahead window 100 ms.
- For every step crossing inside the window, emit note-ons with a precise target timestamp;
  note-offs are emitted when their end time crosses the window (derived from gate length,
  so they survive tempo-independent legato/staccato shapes).
- Swing shifts odd-numbered steps by `swing%` of a step.
- Hosts honoring timestamps (Web MIDI `output.send(data, ts)`) get tight timing; hosts that
  ignore them get ~0 jitter anyway because events are emitted close to their target time
  inside a small window, never early by more than the lookahead.
- Transport controls: play/stop/pause, repositioning, loop = pattern length.
- Tempo changes apply at the next step boundary — no drift, no double-fires.
- The engine is pure TypeScript with an injected clock — testable offline with a fake clock
  (`tools/test-seq.ts` asserts event ordering, swing timing, gate lengths, edge cases like
  length shrinking below the playhead).

## Live recording (`recorder.ts`)

- Arm recording while the transport runs. Incoming note-ons are quantized to the nearest
  step boundary (configurable: nearest step / ahead-only for no-latency feel).
- Modes: **overdub** (new notes merge into existing step content) and **replace** (first
  note after the playhead clears the steps it passes — classic groovebox behavior).
  v1 implements overdub; replace is documented and stubbed.
- Recorded velocity = played velocity; gate defaults to 1 step or the observed note length
  if the note-off arrives before the next quantization point (v2).
- Recording is in-memory only; nothing leaves the browser.

## UI (`SeqGrid.tsx` + `StepSequencer.tsx`)

Piano-roll/groovebox hybrid, rows = pitch (chromatic within the used/visible range),
columns = steps:

- click toggles a note at default velocity; drag across cells paints;
- vertical drag on an existing cell edits velocity (column fill height = velocity);
- horizontal drag on a cell edge edits gate (v2 — v1: step-click cycling or +/- buttons);
- row labels show real note names (Korg convention `0=C-1`, `60=C4`, matching the arp grid);
- playhead column follows the engine, straight-time (swing makes it approximate — same
  honesty rule as the arp viewer);
- zoom: horizontal density (steps per screen) + vertical range controls;
- group visual accent every `stepsPerBeat` steps (beat lines), stronger every bar;
- empty/active cell states must be unambiguous in all three themes;
- keyboard accessible cell focus + space toggle (v2 full editing).

Transport bar: play/stop, record arm, tempo (tap tempo v2), steps-per-beat, pattern length,
swing, clear pattern, future: copy/paste/shift, pattern slots, undo.

## Integration into mIniX Sync (modern mode)

- New module `seq` "Step sequencer" in the modern workspace (draggable/hideable like the rest).
- Sends to the synth on the global channel — plays the patch live, and can also drive the
  arpeggiator input for hybrid seq→arp experiments.
- Records from the physical keyboard (the incoming note stream the app already monitors).
- Initial tempo offered from the program TEMPO field; the sequencer owns its own tempo after
  that (it is not a patch parameter).

## Implemented after v1 (2026-12-05, same session)
- **Duration capture**: recorder tracks note-offs per pitch; held time becomes the gate (0.25-step quantization),
  chords land together, loop-wrap durations work, user edits while holding win over the recorded length,
  disarm/stop finalizes held notes.
- **Metronome**: `metronome.ts` — local WebAudio wood-click (FM1-inspired: sine burst + fast pitch bend,
  downbeat a fifth up), scheduled on the audio clock from the engine's emission timestamps, beats only,
  bar accent. Never touches MIDI.
- **Sustained notes in the grid**: gates render as tails spanning their covered cells.
- **Edit mode**: click selects a note; length/velocity edit panel; Delete key removes; brush `len` control
  for painting long notes directly.
- **Tempo binding**: `tempoValue`/`onTempoChange` props — wired to the program TEMPO (byte 96, 40..240)
  the arpeggiator uses, so panel/dial tempo changes and sequencer tempo edits follow each other (RAM-only
  func 41, loop-safe equality convergence). Engine `onStep` listeners now receive the emission timestamp.
- CLOCK FIX: note events now carry `perfAt` (performance clock) alongside the wall-clock `at` — recording
  quantization was broken before because the two clocks were mixed.

## Roadmap

- v1 (this foundation): types, engine, recorder (overdub), working grid, transport, host wiring.
- v2: gate editing by drag, replace mode, undo, copy/paste/shift, pattern slots, tap tempo,
  MIDI clock out/in (24ppqn sync — needs hardware validation for microX clock behavior),
  note-length-aware recording.
- v3: extraction into a standalone package/repo for reuse in other apps (the user explicitly
  wants this — keep the host contract stable from day one).
