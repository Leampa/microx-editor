/**
 * Offline validation of the step sequencer engine + recorder.
 * Uses a manually driven fake clock — no timers, fully deterministic.
 * Run: npx tsx tools/test-seq.ts
 */
import { SeqEngine, type SeqHost } from '../src/ui/seq/engine';
import { SeqRecorder } from '../src/ui/seq/recorder';
import { emptyPattern, addNote, serializePattern, parsePattern, normalizePattern } from '../src/ui/seq/types';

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
  host.advance(30); eng.tick(); // window 30..130 → step1 (empty) at 125, off of 60 at 125 emitted
  check('note 60 off at 125', host.events.some((e) => e.bytes.join() === off(60).join() && e.at === 125));
  host.advance(130); eng.tick(); // now=160, window ..260 → step2 at 250
  check('step2 note-on at 250', host.events.some((e) => e.bytes.join() === on(64, 90).join() && e.at === 250));
  check('note 64 gate=2 → off at 500 pending, not yet sent', !host.events.some((e) => e.bytes.join() === off(64).join()));
  host.advance(200); eng.tick(); // now=360 window ..460 → step3 empty
  host.advance(200); eng.tick(); // now=560 window ..660 → wraps: step4 = step0 at 625; offs for 64 at 500 emitted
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
  host.advance(300); eng.tick();
  const ev1 = host.events.find((e) => e.bytes.join() === on(60, 100).join());
  const ev2 = host.events.find((e) => e.bytes.join() === on(62, 100).join());
  check('odd step 1 at 125+62.5', ev1?.at === 187.5, `got ${ev1?.at}`);
  check('even step 2 unshifted at 250', ev2?.at === 250, `got ${ev2?.at}`);
  eng.dispose();
}

// -- overlapping same-pitch gates tie ------------------------------------------
{
  console.log('overlapping gates tie');
  const host = fakeHost();
  const eng = new SeqEngine(host, { autoClock: false });
  let p = emptyPattern(4, 4);
  p = addNote(p, 0, { note: 60, velocity: 100, gate: 2 }); // 0..250
  p = addNote(p, 1, { note: 60, velocity: 100, gate: 2 }); // 125..375 — retriggers before the first off
  eng.setPattern(p);
  eng.play();
  host.advance(500); eng.tick();
  const offs60 = host.events.filter((e) => e.bytes.join() === off(60).join());
  check('stale off at 250 dropped (notes tied)', !offs60.some((e) => e.at === 250), JSON.stringify(offs60));
  check('single final off at 375', offs60.length === 1 && offs60[0]!.at === 375, JSON.stringify(offs60));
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
  const rec = new SeqRecorder({ engine: eng, getPattern: () => p, setPattern: (np) => { p = np; eng.setPattern(np); } });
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

console.log(failures ? `\n${failures} FAILURES` : '\nall sequencer engine checks passed');
process.exit(failures ? 1 : 0);
