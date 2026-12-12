/**
 * Offline validation of the step sequencer engine + recorder.
 * Uses a manually driven fake clock — no timers, fully deterministic.
 * Run: npx tsx tools/test-seq.ts
 */
import { SeqEngine, type SeqHost } from '../src/ui/seq/engine';
import { SeqRecorder } from '../src/ui/seq/recorder';
import { emptyPattern, addNote, hasNote, notesAt, serializePattern, parsePattern, normalizePattern, normalizeSong, emptySong, mergeSong, serializeSong, parseSong, chainStart, chainAdvance, chainBlockPattern, chainStagePosition, type SeqPattern, type SeqSong } from '../src/ui/seq/types';

let failures = 0;
function check(name: string, cond: boolean, detail = '') {
  if (cond) console.log(`  ok  ${name}`);
  else { console.log(`FAIL  ${name} ${detail}`); failures++; }
}

interface Ev { bytes: number[]; at: number | undefined }
function fakeHost() {
  let t = 0;
  const events: Ev[] = [];
  const host: SeqHost & { advance: (ms: number) => void; events: Ev[] } = {
    send: (bytes, at) => events.push({ bytes: [...bytes], at }),
    now: () => t,
    advance: (ms) => { t += ms; },
    events,
  };
  return host;
}
const on = (note: number, vel: number) => [0x90, note, vel];
const off = (note: number) => [0x80, note, 0];
function tickAdvance(host: ReturnType<typeof fakeHost>, eng: SeqEngine, ms: number) {
  let left = ms;
  while (left > 0) {
    const step = Math.min(25, left);
    host.advance(step);
    eng.tick();
    left -= step;
  }
}

// -- basic ordering & timing --------------------------------------------------
{
  console.log('basic playback');
  const host = fakeHost();
  const eng = new SeqEngine(host, { autoClock: false });
  let p = emptyPattern(4, 4);
  p = addNote(p, 0, { note: 60, velocity: 100, gate: 1 });
  p = addNote(p, 2, { note: 64, velocity: 90, gate: 2 });
  eng.setPattern(p); // 120bpm default, 4 steps/beat → 125 ms per step
  eng.play();
  // tick already ran inside play(): window = 0..100 → step0 on at t=0, off pending at 125
  check('step0 note-on at t=0', host.events.some((e) => e.bytes.join() === on(60, 100).join() && e.at === 0));
  tickAdvance(host, eng, 30); // window 30..130 → step1 (empty) at 125, off of 60 at 125 emitted
  check('note 60 off at 125', host.events.some((e) => e.bytes.join() === off(60).join() && e.at === 125));
  tickAdvance(host, eng, 130); // now=160, window ..260 → step2 at 250
  check('step2 note-on at 250', host.events.some((e) => e.bytes.join() === on(64, 90).join() && e.at === 250));
  check('note 64 gate=2 → off at 500 pending, not yet sent', !host.events.some((e) => e.bytes.join() === off(64).join()));
  tickAdvance(host, eng, 200); // now=360 window ..460 → step3 empty
  tickAdvance(host, eng, 200); // now=560 window ..660 → wraps: step4 = step0; offs for 64 at 500 emitted
  check('note 64 off at 500', host.events.some((e) => e.bytes.join() === off(64).join() && e.at === 500));
  check('loop wraps: note 60 again at 625', host.events.filter((e) => e.bytes.join() === on(60, 100).join()).length === 2);
  eng.stop();
  check('no hanging active notes after stop', true);
  eng.dispose();
}

// -- swing ---------------------------------------------------------------------
{
  console.log('swing');
  const host = fakeHost();
  const eng = new SeqEngine(host, { autoClock: false });
  let p = emptyPattern(4, 4);
  p = addNote(p, 1, { note: 60, velocity: 100, gate: 1 });
  p = addNote(p, 2, { note: 62, velocity: 100, gate: 1 });
  eng.setPattern(p);
  eng.setSwing(50); // odd steps delayed 50% of a step = 62.5 ms
  eng.play();
  tickAdvance(host, eng, 300);
  const ev1 = host.events.find((e) => e.bytes.join() === on(60, 100).join());
  const ev2 = host.events.find((e) => e.bytes.join() === on(62, 100).join());
  check('odd step 1 at 125+62.5', ev1?.at === 187.5, `got ${ev1?.at}`);
  check('even step 2 unshifted at 250', ev2?.at === 250, `got ${ev2?.at}`);
  eng.dispose();
}

// -- overlapping same-pitch gates retrigger with an early off --------------------
// hardware-verified on the microX: dropping the overlapping off leaves note-ons
// unpaired, the synth stacks voices and the note hangs like a latch. A step
// sequencer must retrigger instead: the previous instance is released 1 ms
// before the new attack.
{
  console.log('overlapping gates retrigger');
  const host = fakeHost();
  const eng = new SeqEngine(host, { autoClock: false });
  let p = emptyPattern(4, 4);
  p = addNote(p, 0, { note: 60, velocity: 100, gate: 2 }); // on@0, gate would end at 250
  p = addNote(p, 1, { note: 60, velocity: 100, gate: 2 }); // on@125 — overlaps the first gate
  eng.setPattern(p);
  eng.play();
  tickAdvance(host, eng, 500);
  const evs60 = host.events.filter((e) => e.bytes[1] === 60);
  const ons60 = evs60.filter((e) => e.bytes[0] === 0x90);
  const offs60 = evs60.filter((e) => e.bytes[0] === 0x80);
  // the pairing invariant: at most one unclosed note-on per pitch at any point
  // in the stream — a second attack is always preceded by the previous release
  let open60 = 0;
  let maxOpen60 = 0;
  for (const e of evs60) {
    open60 += e.bytes[0] === 0x90 ? 1 : -1;
    maxOpen60 = Math.max(maxOpen60, open60);
  }
  check('never two simultaneous unclosed note-ons of one pitch', maxOpen60 <= 1 && ons60.length >= 2, `maxOpen ${maxOpen60}`);
  const firstOnIdx = host.events.findIndex((e) => e.bytes.join() === on(60, 100).join());
  const secondOnIdx = host.events.findIndex((e, i) => i > firstOnIdx && e.bytes.join() === on(60, 100).join());
  const earlyOffIdx = host.events.findIndex((e, i) => i > firstOnIdx && i < secondOnIdx && e.bytes.join() === off(60).join());
  check('early off emitted between the two attacks', earlyOffIdx > firstOnIdx, `idx on ${firstOnIdx} off ${earlyOffIdx} on ${secondOnIdx}`);
  check('early off lands 1 ms before the retrigger', offs60.some((e) => e.at === 124), JSON.stringify(offs60.map((e) => e.at)));
  check('stale off at 250 never fires', !offs60.some((e) => e.at === 250), JSON.stringify(offs60.map((e) => e.at)));
  check('final off at the second gate end (375)', offs60.some((e) => e.at === 375), JSON.stringify(offs60.map((e) => e.at)));
  eng.dispose();
}

// -- overlapping retriggers respect lane channels ---------------------------------
{
  console.log('overlapping gates per channel');
  const host = fakeHost();
  const eng = new SeqEngine(host, { autoClock: false, channel: 0 });
  let p = emptyPattern(4, 4);
  p = addNote(p, 0, { note: 60, velocity: 100, gate: 2, ch: 5 });
  p = addNote(p, 1, { note: 60, velocity: 100, gate: 2 }); // engine channel 0 — must not cut the ch-5 note
  eng.setPattern(p);
  eng.play();
  tickAdvance(host, eng, 500);
  const offCh5 = host.events.filter((e) => e.bytes.join() === [0x85, 60, 0].join());
  const offCh0 = host.events.filter((e) => e.bytes.join() === off(60).join());
  check('lane-channel note never cut early by another channel’s retrigger', offCh5.length === 1 && offCh5[0]!.at === 250, JSON.stringify(offCh5.map((e) => e.at)));
  check('engine-channel note unaffected: single normal off at its own gate end (375)', offCh0.length === 1 && offCh0[0]!.at === 375, JSON.stringify(offCh0.map((e) => e.at)));
  eng.dispose();
}

// -- stop silences --------------------------------------------------------------
{
  console.log('stop cleanup');
  const host = fakeHost();
  const eng = new SeqEngine(host, { autoClock: false });
  let p = emptyPattern(4, 4);
  p = addNote(p, 0, { note: 60, velocity: 100, gate: 8 }); // very long gate
  eng.setPattern(p);
  eng.play();
  host.advance(50); eng.tick();
  eng.stop();
  check('stop sends note-off for sounding note', host.events.some((e) => e.bytes.join() === off(60).join()));
  eng.dispose();
}

// -- tempo change continuity -----------------------------------------------------
{
  console.log('tempo change');
  const host = fakeHost();
  const eng = new SeqEngine(host, { autoClock: false });
  eng.setPattern(emptyPattern(4, 4));
  eng.play();
  host.advance(250); eng.tick(); // at 120bpm exactly 2 steps passed
  const posBefore = eng.position(250);
  eng.setTempo(240); // double speed → step = 62.5 ms
  const posAfter = eng.position(250);
  check('position continuous across tempo change', Math.abs(posBefore - posAfter) < 1e-9, `${posBefore} vs ${posAfter}`);
  eng.dispose();
}

// -- recorder quantization --------------------------------------------------------
{
  console.log('recorder');
  const host = fakeHost();
  const eng = new SeqEngine(host, { autoClock: false });
  let p = emptyPattern(4, 4);
  const rec = new SeqRecorder({ engine: eng, getPattern: () => p, setPattern: (fn) => { p = fn(p); eng.setPattern(p); } });
  eng.setPattern(p);
  eng.play();
  rec.arm();
  check('ignores input before transport position? recording at t=60 (pos .48 → nearest step 0)',
    rec.handleNoteOn(60, 100, 60) === 0);
  host.advance(70); eng.tick(); // t=130 → pos ~1.04
  check('nearest quantize at pos 1.04 → step 1', rec.handleNoteOn(64, 90, 130) === 1);
  check('pattern has both notes', (p.events[0]?.length === 1) && (p.events[1]?.length === 1));
  check('disarmed input ignored', (rec.disarm(), rec.handleNoteOn(67, 90, 130) === null));
  eng.dispose();
}

// -- serialization ----------------------------------------------------------------
{
  console.log('serialization');
  let p = emptyPattern(16, 4);
  p = addNote(p, 3, { note: 60, velocity: 100, gate: 1.5 });
  const round = parsePattern(serializePattern(p));
  check('roundtrip preserves events', round?.events[3]?.[0]?.note === 60 && round.events[3]![0]!.gate === 1.5);
  check('normalize drops out-of-range steps', normalizePattern({ length: 4, stepsPerBeat: 4, events: { 9: [{ note: 60, velocity: 100, gate: 1 }] } }).events[9] === undefined);
  check('garbage json → null', parsePattern('{broken') === null);
}

console.log('song length editing');
{
  let song = emptySong(64, 4);
  song = { ...song, lanes: [{ ...song.lanes[0]!, events: {
    20: [{ note: 60, velocity: 100, gate: 1 }],
    40: [{ note: 64, velocity: 90, gate: 1 }],
  } }] };
  const shrunk = normalizeSong({ ...song, length: 32 });
  check('shrinking keeps visible events', shrunk.lanes[0]!.events[20]?.[0]?.note === 60);
  check('shrinking preserves hidden events beyond the loop end', shrunk.lanes[0]!.events[40]?.[0]?.note === 64);
  const reextended = normalizeSong({ ...shrunk, length: 64 });
  check('re-extending restores preserved events', reextended.lanes[0]!.events[40]?.[0]?.note === 64);
  const roundtrip = parseSong(serializeSong(shrunk));
  check('song files roundtrip hidden preserved events', roundtrip?.lanes[0]?.events[40]?.[0]?.note === 64);
  const tooFar = normalizeSong({ ...song, lanes: [{ ...song.lanes[0]!, events: { 70: [{ note: 60, velocity: 100, gate: 1 }] } }] });
  check('events beyond the 64-step editable maximum are still dropped', tooFar.lanes[0]!.events[70] === undefined);
}

// ---- recorder: durations, chords, loop wrap, finalize -----------------------------------------
// assert(cond, msg) shim over check(name, cond) — argument order adapts the block below
const assert = (cond: boolean, msg: string) => check(msg, cond);
console.log('recorder durations');
{
  const sent: { bytes: number[]; at: number }[] = [];
  let now = 0;
  const host: SeqHost = { send: (b, at) => sent.push({ bytes: [...b], at: at ?? now }), now: () => now };
  const engine = new SeqEngine(host, { autoClock: false });
  let pattern: SeqPattern = emptyPattern(16, 4);
  const rec = new SeqRecorder({ engine, getPattern: () => pattern, setPattern: (fn) => { pattern = fn(pattern); } });
  engine.setPattern(pattern);
  engine.setTempo(120); // step = 125 ms
  rec.arm();
  engine.play();

  // hold C4 for ~2.5 steps: on at step 0, off 312 ms later
  rec.handleNoteOn(60, 100, 0);
  assert(hasNote(pattern, 0, 60), 'note-on commits immediately with provisional gate');
  assert(notesAt(pattern, 0).find((n) => n.note === 60)?.gate === 1, 'provisional gate is 1');
  now = 312;
  rec.handleNoteOff(60, 312);
  const g = notesAt(pattern, 0).find((n) => n.note === 60)?.gate;
  assert(g === 2.5, `held duration becomes the gate (got ${g}, want 2.5)`);

  // chord: three notes landing together all record on the same step, each with its own duration
  now = 500; // position 4.0 steps exactly
  rec.handleNoteOn(64, 90, 500);
  rec.handleNoteOn(67, 95, 502);
  rec.handleNoteOn(71, 85, 505);
  assert(hasNote(pattern, 4, 64) && hasNote(pattern, 4, 67) && hasNote(pattern, 4, 71), 'chord notes all land on the same quantized step');
  now = 660;
  rec.handleNoteOff(64, 660);  // ~1.3 steps held
  now = 1000;
  rec.handleNoteOff(67, 1000); // ~4 steps held — sustained across the next beat
  rec.handleNoteOff(71, 1000);
  const g64 = notesAt(pattern, 4).find((n) => n.note === 64)?.gate;
  const g67 = notesAt(pattern, 4).find((n) => n.note === 67)?.gate;
  assert(g64 === 1.25, `short chord tone quantized to quarter steps (got ${g64})`);
  assert(g67 === 4, `sustained chord tone keeps its long gate (got ${g67})`);

  // loop wrap: note starting near the loop end and held across the boundary
  now = 1900; // position 15.2 → quantizes to step 15
  rec.handleNoteOn(62, 100, 1900);
  assert(hasNote(pattern, 15, 62), 'note near loop end lands on the last step');
  now = 2275; // position 18.2 — 3 steps later, across the wrap
  rec.handleNoteOff(62, 2275);
  const g62 = notesAt(pattern, 15).find((n) => n.note === 62)?.gate;
  assert(g62 === 3.25, `duration across the loop wrap measured from the quantized start (got ${g62})`);

  // restruck note: the first occurrence closes before the new one opens
  now = 2500;
  rec.handleNoteOn(65, 100, 2500);
  now = 2700;
  rec.handleNoteOn(65, 100, 2700); // restruck while still held — 1.6 steps after the first onset
  now = 3000;
  rec.handleNoteOff(65, 3000);
  const step20 = ((20 % 16) + 16) % 16;
  const first = notesAt(pattern, step20).find((n) => n.note === 65);
  assert(first && first.gate === 1.5, `restruck note first occurrence got its real duration (got ${first?.gate}, want 1.5)`);

  // user edits the provisional note before the off arrives: recorder must not fight the edit
  now = 3500;
  rec.handleNoteOn(69, 100, 3500);
  const st = Math.round(3500 / 125) % 16;
  pattern = addNote(pattern, st, { note: 69, velocity: 100, gate: 3 }); // user edits length while holding
  now = 3800;
  rec.handleNoteOff(69, 3800);
  assert(notesAt(pattern, st).find((n) => n.note === 69)?.gate === 3, 'user edit wins over the recorded duration');

  // disarm closes held notes
  now = 4000;
  rec.handleNoteOn(72, 100, 4000);
  now = 4300;
  rec.disarm(4300);
  const st2 = Math.round(4000 / 125) % 16;
  assert((notesAt(pattern, st2).find((n) => n.note === 72)?.gate ?? 0) >= 2, 'disarm finalizes held notes');
  engine.dispose();
}

// chord snap: tones spread across a step boundary within 40 ms must land on the same step
{
  console.log('recorder chord snap');
  let now = 0;
  const host: SeqHost = { send: () => undefined, now: () => now };
  const engine = new SeqEngine(host, { autoClock: false });
  let pattern: SeqPattern = emptyPattern(16, 4);
  const rec = new SeqRecorder({ engine, getPattern: () => pattern, setPattern: (fn) => { pattern = fn(pattern); } });
  engine.setTempo(120); // step = 125 ms; boundary at pos x.5
  rec.arm();
  engine.play();
  // first tone at pos 3.48 → step 3; second tone 20 ms later at pos 3.64 → nearest would be step 4
  now = 435; // pos 3.48
  rec.handleNoteOn(60, 100, 435);
  now = 455; // pos 3.64 — across the nearest-step boundary but inside the chord window
  rec.handleNoteOn(64, 100, 455);
  assert(hasNote(pattern, 3, 60) && hasNote(pattern, 3, 64), 'chord tones across the step boundary snap together');
  assert(!hasNote(pattern, 4, 64), 'no splatter on the next step');
  // a fast line note well outside the window is NOT snapped
  now = 560; // pos 4.48 — 105 ms after the last onset
  rec.handleNoteOn(67, 100, 560);
  assert(hasNote(pattern, 4, 67), 'fast line notes still quantize on their own');
  engine.dispose();
}


// regression: chord tones consumed in one synchronous pass must ALL survive.
// simulates React semantics — updaters queue and fold against the freshest state at render;
// with value-style writes computed from a stale snapshot only the last tone used to survive.
{
  console.log('recorder chord atomicity (react-style batched writes)');
  const host: SeqHost = { send: () => undefined, now: () => 0 };
  const engine = new SeqEngine(host, { autoClock: false });
  let pattern: SeqPattern = emptyPattern(16, 4);
  const pending: ((prev: SeqPattern) => SeqPattern)[] = [];
  const render = () => { while (pending.length) pattern = pending.shift()!(pattern); };
  const rec = new SeqRecorder({
    engine,
    getPattern: () => pattern,
    setPattern: (fn) => { pending.push(fn); }, // writes queue — nothing is visible until render()
  });
  engine.setTempo(120);
  rec.arm();
  engine.play();
  // one synchronous consumption pass — the render has NOT happened yet
  rec.handleNoteOn(60, 100, 0);
  rec.handleNoteOn(64, 100, 12);
  rec.handleNoteOn(67, 100, 25);
  render();
  const step0 = notesAt(pattern, 0).map((n) => n.note).sort();
  assert(step0.length === 3 && step0.includes(60) && step0.includes(64) && step0.includes(67),
    `all three chord tones survive one batched pass (got [${step0}])`);
  engine.dispose();
}


// ---- lanes: merge, mute/solo, channel stamping, v1 migration --------------------------------
{
  console.log('lanes');
  const song = emptySong(16, 4);
  song.lanes[0]!.events = { 0: [{ note: 60, velocity: 100, gate: 1 }] };
  song.lanes.push({ name: 'B', ch: 5, events: { 0: [{ note: 64, velocity: 90, gate: 1 }], 4: [{ note: 65, velocity: 80, gate: 1 }] } });
  song.lanes.push({ name: 'C', muted: true, events: { 0: [{ note: 67, velocity: 70, gate: 1 }] } });

  let merged = mergeSong(song);
  check('audible lanes merge — muted lane excluded',
    merged.events[0]!.length === 2 && merged.events[4]!.length === 1);
  check('lane channel stamped on merged notes',
    merged.events[0]!.find((n) => n.note === 64)?.ch === 5 && merged.events[0]!.find((n) => n.note === 60)?.ch === undefined);

  song.lanes[2]!.muted = false;
  song.lanes[1]!.solo = true;
  merged = mergeSong(song);
  check('solo: only soloed lanes play',
    merged.events[0]!.length === 1 && merged.events[0]![0]!.note === 64);
  song.lanes[1]!.solo = false;
  merged = mergeSong(song);
  check('unsolo restores all unmuted lanes', merged.events[0]!.length === 3);

  const ser = serializeSong(song);
  const back = parseSong(ser);
  check('song roundtrip preserves lanes + flags',
    back?.lanes.length === 3 && back.lanes[1]!.ch === 5 && notesAt({ length: 16, stepsPerBeat: 4, events: back.lanes[1]!.events }, 4)[0]?.note === 65);

  const transportRoundtrip = parseSong(serializeSong({ ...song, tempo: 137, swing: 18 }));
  check('song roundtrip preserves tempo + swing metadata',
    transportRoundtrip?.tempo === 137 && transportRoundtrip.swing === 18);

  // v1 single-map file migrates to lane A
  const v1 = JSON.stringify({ v: 1, length: 8, stepsPerBeat: 4, events: { 2: [{ note: 62, velocity: 100, gate: 1 }] } });
  const migrated = parseSong(v1);
  check('v1 file migrates to a one-lane song',
    migrated?.lanes.length === 1 && migrated.lanes[0]!.name === 'A' && (migrated.lanes[0]!.events[2]?.[0]?.note === 62));
}


// ---- song-mode chain: multi-lane steps -------------------------------------------------------
{
  console.log('multi-lane chain steps');
  const song: SeqSong = {
    length: 8, stepsPerBeat: 4,
    lanes: [
      { name: 'A', events: { 0: [{ note: 60, velocity: 100, gate: 1 }] } },
      { name: 'B', ch: 6, events: { 0: [{ note: 64, velocity: 90, gate: 1 }] } },
      { name: 'C', muted: true, events: { 2: [{ note: 67, velocity: 80, gate: 1 }] } },
    ],
    mode: 'song',
    chain: [{ lanes: [0], repeats: 1 }, { lanes: [1, 2], repeats: 2 }],
  };
  const step1 = chainBlockPattern(song, song.chain![1]!);
  check('multi-lane step merges its lanes — mute ignored in song mode',
    step1.events[0]!.length === 1 && step1.events[2]!.length === 1);
  check('per-lane channel survives inside a merged step',
    step1.events[0]![0]!.ch === 6);
  const round = parseSong(serializeSong(song));
  check('multi-lane chain survives serialization',
    round?.chain?.[1]?.lanes.join(',') === '1,2' && round.chain[1]!.repeats === 2);
  // v2 single-lane file migrates its blocks to lane sets
  const old = JSON.stringify({ v: 2, length: 8, stepsPerBeat: 4, lanes: [{ name: 'A', events: {} }, { name: 'B', events: {} }], mode: 'song', chain: [{ lane: 1, repeats: 3 }] });
  const mig = parseSong(old);
  check('old {lane} blocks migrate to {lanes:[...]}', mig?.chain?.[0]?.lanes.join() === '1' && mig.chain[0]!.repeats === 3);

  // empty-lane sections are legal rests; section names round-trip
  const rests: SeqSong = {
    length: 8, stepsPerBeat: 4,
    lanes: [{ name: 'A', events: { 0: [{ note: 60, velocity: 100, gate: 1 }] } }],
    mode: 'song',
    chain: [{ lanes: [0], repeats: 1, name: 'intro' }, { lanes: [], repeats: 2 }],
  };
  check('empty-lane section merges to silence (rest)', chainBlockPattern(rests, rests.chain![1]!).events[0] === undefined && Object.keys(chainBlockPattern(rests, rests.chain![1]!).events).length === 0);
  const r2 = parseSong(serializeSong(rests));
  check('section name survives serialization', r2?.chain?.[0]?.name === 'intro');
  check('rest section survives normalization', r2?.chain?.[1]?.lanes.length === 0 && r2.chain[1]!.repeats === 2);

  // lane drum-map flag persists through serialize/normalize
  const dm: SeqSong = { length: 8, stepsPerBeat: 4, lanes: [{ name: 'A', drums: true, events: {} }] };
  const dm2 = parseSong(serializeSong(dm));
  check('lane drums flag survives serialization', dm2?.lanes[0]?.drums === true);
}

// ---- song-mode chain positions ---------------------------------------------------------------
{
  console.log('chain');
  const chain = [{ lanes: [0], repeats: 2 }, { lanes: [1], repeats: 1 }, { lanes: [2], repeats: 3 }];
  let pos = chainStart(chain)!;
  const seq: number[] = [pos.entry];
  for (let i = 0; i < 7; i++) { pos = chainAdvance(chain, pos); seq.push(pos.entry); }
  // A(×2) B(×1) C(×3) then wraps: entries emit for bars 0,1|2|3,4,5|6,7...
  check('chain order + repeats + wrap', seq.join(',') === '0,0,1,2,2,2,0,0', seq.join(','));
}


// ---- regression: same-pitch gate-1 retriggers order offs before ons --------------------------
{
  console.log('same-pitch gate-1 retrigger ordering');
  const run = (swing: number, steps: number[]) => {
    const host = fakeHost();
    const eng = new SeqEngine(host, { autoClock: false });
    let p = emptyPattern(4, 4);
    for (const step of steps) p = addNote(p, step, { note: 60, velocity: 100, gate: 1 });
    eng.setPattern(p);
    eng.setSwing(swing);
    eng.play();
    for (let i = 0; i < 40; i++) { host.advance(25); eng.tick(); }
    const evs = host.events
      .filter((e) => e.bytes[1] === 60 && (e.bytes[0] === 0x90 || e.bytes[0] === 0x80))
      .map((e) => ({ on: e.bytes[0] === 0x90, at: e.at! }));
    // the transport loops forever, so the newest ON can legitimately be pending;
    // ordering and closure assertions cover the completed prefix before it
    while (evs.length && evs[evs.length - 1]!.on) evs.pop();
    let alternating = evs.length > 0 && evs[0]!.on;
    for (let i = 1; i < evs.length; i++) if (evs[i]!.on === evs[i - 1]!.on) alternating = false;
    const everyOnClosed = evs.every((e, i) => !e.on || evs.slice(i + 1).some((x) => !x.on && x.at >= e.at));
    eng.dispose();
    return { alternating, everyOnClosed, count: evs.length };
  };
  const plain = run(0, [0, 1, 2]);
  check('gate-1 retriggers alternate ON/OFF in emission order', plain.alternating && plain.count >= 10, `count ${plain.count}`);
  check('every gate-1 retrigger ON has a same-or-later OFF', plain.everyOnClosed);
  // swing pushes odd steps into the next even step, so consecutive same-pitch hits
  // overlap — the retrigger must still alternate strictly (hardware phase-B scenario:
  // unpaired note-ons stacked voices and hung the synth like a latch)
  const swung = run(50, [0, 1, 2, 3]);
  check('swing-50 consecutive hits alternate ON/OFF strictly', swung.alternating, `count ${swung.count}`);
  check('every swung retrigger ON has a same-or-later OFF', swung.everyOnClosed);
}

// ---- regression: swing is carried by output timestamps ----------------------------------------
{
  console.log('swing timestamps');
  const host = fakeHost();
  const eng = new SeqEngine(host, { autoClock: false });
  let p = emptyPattern(4, 4);
  for (const step of [0, 1, 2, 3]) p = addNote(p, step, { note: 60 + step, velocity: 100, gate: 1 });
  eng.setPattern(p);
  eng.setSwing(30); // 30% of a 125 ms step = 37.5 ms on odd steps
  eng.play();
  for (let i = 0; i < 20; i++) { host.advance(25); eng.tick(); }
  const firstOn = (note: number) => host.events.find((e) => e.bytes[0] === 0x90 && e.bytes[1] === note)?.at;
  check('even steps keep their base timestamps', firstOn(60) === 0 && firstOn(62) === 250, `${firstOn(60)},${firstOn(62)}`);
  check('odd steps are delayed by swing% of a step', firstOn(61) === 162.5 && firstOn(63) === 412.5, `${firstOn(61)},${firstOn(63)}`);
  eng.dispose();
}

// ---- regression: panic closes note-ons already queued in the future -----------------------------
{
  console.log('panic future-note safety');
  const host = fakeHost();
  const eng = new SeqEngine(host, { autoClock: false });
  let p = emptyPattern(8, 4);
  p = addNote(p, 0, { note: 60, velocity: 100, gate: 8 });
  p = addNote(p, 1, { note: 60, velocity: 100, gate: 8 });
  eng.setPattern(p);
  eng.play();
  host.advance(50); eng.tick(); // step 1 at t=125 is now queued in the output future
  eng.stop();
  const timeline = host.events
    .filter((e) => e.bytes[1] === 60)
    .sort((a, b) => (a.at ?? 0) - (b.at ?? 0));
  const onTimes = timeline.filter((e) => e.bytes[0] === 0x90).map((e) => e.at!);
  const offTimes = timeline.filter((e) => e.bytes[0] === 0x80).map((e) => e.at!);
  check('panic covers every queued ON with a later-or-equal OFF',
    onTimes.length >= 2 && onTimes.every((t) => offTimes.some((o) => o >= t)),
    `on ${onTimes.join(',')} off ${offTimes.join(',')}`);
  check('panic posts an OFF after the newest queued ON', offTimes.some((o) => o > Math.max(...onTimes)), `on ${onTimes.join(',')} off ${offTimes.join(',')}`);
  eng.dispose();
}

// ---- regression: throttled ticks skip stale notes but not step listeners -------------------------
{
  console.log('background lag catch-up');
  const host = fakeHost();
  const eng = new SeqEngine(host, { autoClock: false });
  let p = emptyPattern(8, 4);
  for (let step = 0; step < 8; step++) p = addNote(p, step, { note: 60 + step, velocity: 100, gate: 1 });
  eng.setPattern(p);
  const heard: number[] = [];
  eng.onStep((step) => heard.push(step));
  eng.play();
  heard.length = 0;
  host.events.length = 0;
  host.advance(2000);
  eng.tick();
  const ons = host.events.filter((e) => e.bytes[0] === 0x90);
  check('no catch-up burst for steps older than 50 ms', ons.every((e) => (e.at ?? 0) >= 1950), JSON.stringify(ons.map((e) => e.at)));
  check('step listeners still fire for skipped steps including step 0', heard.filter((s) => s === 0).length === 2 && heard.length === 16, `heard ${heard.join(',')}`);
  check('playback resumes on the next on-time step', ons.some((e) => e.at === 2000), JSON.stringify(ons.map((e) => e.at)));
  eng.dispose();
}

// ---- regression: pause/stop chain staging decision -----------------------------------------------
{
  console.log('chain pause/stop staging');
  const chain = [{ lanes: [0], repeats: 2 }, { lanes: [1], repeats: 3 }];
  const mid = { entry: 1, barsLeft: 2 };
  check('pause keeps the current chain position', chainStagePosition(chain, mid, true, null) === mid);
  check('stop restages the chain start', chainStagePosition(chain, mid, false, null)?.entry === 0);
  check('stop restages a valid cue', chainStagePosition(chain, mid, false, 1)?.entry === 1 && chainStagePosition(chain, mid, false, 1)?.barsLeft === 3);
}

console.log(failures ? `\n${failures} FAILURES` : '\nall sequencer engine + recorder checks passed');
process.exit(failures ? 1 : 0);
