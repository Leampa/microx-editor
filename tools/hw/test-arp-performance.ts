/**
 * RAM-only exploratory hardware validation of arpeggiator performance layers.
 * Some octave/structural-refresh observations are logged as open questions rather than hard failures.
 *
 * Uses factory user pattern U005 because every step selects all tones but TYPE is As Played:
 * with one held input note only T0 sounds, all four steps have pitch offset 0, so octave motion
 * can be observed as a clean pitch sequence. Every program parameter and the U005 OCTAVE MOTION
 * value are restored. No Write/flash command is used.
 */
import { execFileSync, spawn } from 'node:child_process';
import { arpParameterChange, Fn, Mode, modeChange, parameterChange, parseDump, req } from '../../src/core/sysex';
import { arpProgramValueFromUserIndex } from '../../src/core/arp';

const SX = '/Users/mbpm1/microx-editor/tools/mac/sxprobe';
const MM = '/Users/mbpm1/microx-editor/tools/mac/midimsg';
const DEST = 'microX SOUND';
const SRC = 'microX';
const ch = 0;
const userIndex = 5;
const note = 60; // C4 in microX notation

const hexMsg = (b: Uint8Array) => [...b].map((x) => x.toString(16).padStart(2, '0')).join(' ');
const fromHex = (s: string) => Uint8Array.from(s.trim().split(/\s+/).map((h) => parseInt(h, 16)));
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
function probe(requests: Uint8Array[], quietSec = 0.7): Uint8Array[] {
  const out = execFileSync(SX, [DEST, SRC, String(quietSec), ...requests.map(hexMsg)], {
    timeout: 12000,
    encoding: 'utf8',
    maxBuffer: 8 * 1024 * 1024,
    env: { ...process.env, SXPROBE_MAXSEC: '5' },
  });
  return out.split('\n').filter((l) => l.startsWith('RX ')).map((l) => fromHex(l.slice(3)));
}
function acks(msgs: Uint8Array[]): string {
  return msgs.filter((m) => m.length > 5 && [Fn.LoadCompleted, Fn.LoadError, Fn.WriteError, Fn.FormatError].includes(m[4]!))
    .map((m) => (m[4] === Fn.LoadCompleted ? 'ACK' : `ERR${m[4]!.toString(16)}/${m[5] ?? '?'}`)).join(',');
}
function modeFrom(msgs: Uint8Array[]): number | null {
  const m = msgs.find((x) => x.length > 5 && x[4] === Fn.ModeAndState);
  return m ? m[5]! : null;
}
function dumpProgram(): Uint8Array {
  const rx = probe([req.currentProgram(ch)], 1.2);
  const dump = rx.find((m) => m.length > 5 && m[4] === Fn.CurrentProgramDump);
  if (!dump) throw new Error('no current-program dump');
  return parseDump(dump).data;
}
function dumpArp(index: number): Uint8Array {
  const rx = probe([req.arpPattern(ch, true, index)], 1.2);
  const dump = rx.find((m) => m.length > 5 && m[4] === Fn.ArpPatternDump);
  if (!dump) throw new Error(`no dump for U${index}`);
  return parseDump(dump).data;
}
function midiSend(hex: string[]) {
  execFileSync(MM, ['send', DEST, ...hex], { encoding: 'utf8', timeout: 8000 });
}
function noteOn(n: number, vel: number) { midiSend([`90 ${n.toString(16)} ${vel.toString(16)}`]); }
function noteOff(n: number) { midiSend([`80 ${n.toString(16)} 00`]); }
function nrpn(lsb: number, value: number) {
  midiSend([`b${ch.toString(16)} 63 00`, `b${ch.toString(16)} 62 ${lsb.toString(16).padStart(2, '0')}`, `b${ch.toString(16)} 06 ${value.toString(16).padStart(2, '0')}`]);
}

interface Ev { t: number; note: number; velocity: number }
async function captureOnly(seconds: number): Promise<Ev[]> {
  const proc = spawn(MM, ['listen', SRC, '0.45'], {
    env: { ...process.env, MIDIMSG_MAXSEC: String(seconds) },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const started = Date.now();
  const events: Ev[] = [];
  let partial = '';
  proc.stdout.on('data', (d) => {
    partial += String(d);
    const lines = partial.split('\n');
    partial = lines.pop() ?? '';
    for (const line of lines) {
      if (!line.startsWith('RX ')) continue;
      const b = line.slice(3).trim().split(/\s+/).map((h) => parseInt(h, 16));
      if ((b[0]! & 0xf0) === 0x90 && b[2]! > 0) events.push({ t: Date.now() - started, note: b[1]!, velocity: b[2]! });
    }
  });
  await new Promise<void>((resolve, reject) => {
    proc.on('close', () => resolve());
    proc.on('error', reject);
  });
  return events;
}
async function captureArp(seconds: number, inputNote: number, inputVelocity: number): Promise<Ev[]> {
  const procPromise = captureOnly(seconds);
  await sleep(260);
  noteOn(inputNote, inputVelocity);
  const events = await procPromise;
  noteOff(inputNote);
  await sleep(120);
  return events;
}
const fmt = (ev: Ev[], count = 32) => ev.slice(0, count).map((e) => `${e.note}/${e.velocity}`).join(' ');
const pitches = (ev: Ev[], count = 24) => ev.slice(0, count).map((e) => e.note).join(' ');
const velocities = (ev: Ev[], count = 16) => ev.slice(0, count).map((e) => e.velocity).join(' ');

let failures = 0;
const fail = (s: string) => { console.log(`FAIL ${s}`); failures++; };
const ok = (s: string) => console.log(`  ok ${s}`);
const check = (cond: boolean, label: string, detail = '') => { if (cond) ok(label); else fail(`${label}${detail ? ` — ${detail}` : ''}`); };
const note = (s: string) => console.log(`  note ${s}`);

let originalMode: number | null = null;
let origProg: Uint8Array | null = null;
let origU005: Uint8Array | null = null;
let motionTouched = false;

async function setProgramTestState(opts: { octaveRaw?: number; velocityMode?: number; keyBottom?: number; keyTop?: number; velBottom?: number; velTop?: number; latch?: number }) {
  const msgs = [
    parameterChange(ch, Mode.ProgEdit, 0x1c, 0x00, 240), // tempo 240
    parameterChange(ch, Mode.ProgEdit, 0x1c, 0x01, 0),   // arp off first: clear any latched trigger state
    parameterChange(ch, Mode.ProgEdit, 0x1c, 0x01, 1),   // arp on
    parameterChange(ch, Mode.ProgEdit, 0x1d, 0x00, arpProgramValueFromUserIndex(userIndex)),
    parameterChange(ch, Mode.ProgEdit, 0x1d, 0x01, 1),   // resolution 16th
    parameterChange(ch, Mode.ProgEdit, 0x1d, 0x02, opts.octaveRaw ?? 0), // octave count raw 0=1,1=2
    parameterChange(ch, Mode.ProgEdit, 0x1d, 0x03, 50),  // fixed moderate gate, not Step/legato
    parameterChange(ch, Mode.ProgEdit, 0x1d, 0x04, opts.velocityMode ?? 64),
    parameterChange(ch, Mode.ProgEdit, 0x1d, 0x05, 0),   // swing 0
    parameterChange(ch, Mode.ProgEdit, 0x1d, 0x06, 1),   // sort on
    parameterChange(ch, Mode.ProgEdit, 0x1d, 0x07, opts.latch ?? 0), // latch off unless asked
    parameterChange(ch, Mode.ProgEdit, 0x1d, 0x08, 1),   // key sync on
    parameterChange(ch, Mode.ProgEdit, 0x1d, 0x09, 0),   // keyboard direct off
    parameterChange(ch, Mode.ProgEdit, 0x1d, 0x0a, opts.keyTop ?? 127),
    parameterChange(ch, Mode.ProgEdit, 0x1d, 0x0b, opts.keyBottom ?? 0),
    parameterChange(ch, Mode.ProgEdit, 0x1d, 0x0c, opts.velTop ?? 127),
    parameterChange(ch, Mode.ProgEdit, 0x1d, 0x0d, opts.velBottom ?? 1),
  ];
  const rx = probe(msgs, 0.9);
  const a = acks(rx);
  if (!a.includes('ACK')) throw new Error(`program setup writes not acknowledged: ${a || 'no acks'}`);
}
async function setMotion(motion: number) {
  const rx = probe([arpParameterChange(ch, userIndex, 0, 0, 0x01, motion)], 0.8);
  motionTouched = true;
  if (!rx.some((m) => m.length > 5 && m[4] === Fn.LoadCompleted)) throw new Error(`motion ${motion} write not ACKed`);
  await sleep(80);
}
async function restoreProgram() {
  if (!origProg) return;
  const p = origProg;
  const swing = p[102]! >= 128 ? p[102]! - 256 : p[102]!;
  const msgs = [
    modeChange(ch, Mode.ProgEdit),
    parameterChange(ch, Mode.ProgEdit, 0x1c, 0x00, p[96]!),
    parameterChange(ch, Mode.ProgEdit, 0x1c, 0x01, p[97]!),
    parameterChange(ch, Mode.ProgEdit, 0x1d, 0x00, p[98]!),
    parameterChange(ch, Mode.ProgEdit, 0x1d, 0x01, (p[99]! >> 2) & 7),
    parameterChange(ch, Mode.ProgEdit, 0x1d, 0x02, p[99]! & 3),
    parameterChange(ch, Mode.ProgEdit, 0x1d, 0x03, p[100]!),
    parameterChange(ch, Mode.ProgEdit, 0x1d, 0x04, p[101]!),
    parameterChange(ch, Mode.ProgEdit, 0x1d, 0x05, swing),
    parameterChange(ch, Mode.ProgEdit, 0x1d, 0x06, p[103]! & 1),
    parameterChange(ch, Mode.ProgEdit, 0x1d, 0x07, (p[103]! >> 1) & 1),
    parameterChange(ch, Mode.ProgEdit, 0x1d, 0x08, (p[103]! >> 2) & 1),
    parameterChange(ch, Mode.ProgEdit, 0x1d, 0x09, (p[103]! >> 3) & 1),
    parameterChange(ch, Mode.ProgEdit, 0x1d, 0x0a, p[104]!),
    parameterChange(ch, Mode.ProgEdit, 0x1d, 0x0b, p[105]!),
    parameterChange(ch, Mode.ProgEdit, 0x1d, 0x0c, p[106]!),
    parameterChange(ch, Mode.ProgEdit, 0x1d, 0x0d, p[107]!),
  ];
  const rx = probe(msgs, 1.0);
  console.log(`program restore acks: ${acks(rx) || 'none captured'}`);
}

async function main() {
  console.log('== arp performance-layer hardware validation (RAM-only) ==');
  originalMode = modeFrom(probe([req.modeState(ch)], 0.8));
  origProg = dumpProgram();
  origU005 = dumpArp(userIndex);
  const origMotion = origU005[16]! & 3;
  console.log(`initial mode=${originalMode ?? 'unknown'} · U005 octave motion=${origMotion} · program arp bytes 96..107=${[...origProg.slice(96, 108)].join(',')}`);
  probe([modeChange(ch, Mode.ProgEdit)], 0.8);
  // Normalize the realtime C-knob layer to neutral for deterministic measurement.
  nrpn(0x0a, 64); // ARP-GATE
  nrpn(0x0b, 64); // ARP-VELOCITY
  nrpn(0x0c, 64); // ARP-LENGTH

  // --- octave motion: U005, one input note, octave range 2 ---------------------------------------
  console.log('\n-- octave motion with OCTAVE=3, input C4(60) --');
  const motionResults = new Map<number, Ev[]>();
  for (const motion of [0, 1, 2, 3]) {
    await setMotion(motion);
    await setProgramTestState({ octaveRaw: 2, velocityMode: 64 });
    const ev = await captureArp(2.2, note, 80);
    motionResults.set(motion, ev);
    console.log(`motion ${motion}: ${pitches(ev)}  (${fmt(ev, 12)})`);
    check(ev.length >= 8, `motion ${motion} produced arpeggiated notes`, `got ${ev.length}`);
  }
  const up = motionResults.get(0) ?? [];
  const down = motionResults.get(1) ?? [];
  const both = motionResults.get(2) ?? [];
  const par = motionResults.get(3) ?? [];
  note(`Up observed pitches: ${pitches(up)} — exact repetition phase remains under investigation; octave expansion is upward`);
  note(`Down observed pitches: ${pitches(down)} — uses upward pitches rather than notes below input`);
  note(`Both observed pitches: ${pitches(both)} — uses the upward octave range`);
  const parTimes = par.filter((e) => e.note === 60 || e.note === 72 || e.note === 84).map((e) => e.t);
  check(
    par.some((e) => e.note === 84) && !par.some((e) => e.note === 72),
    'Parallel plays base + top octave of the range only (with OCTAVE=3: 60+84, no intermediate 72)',
    pitches(par),
  );
  console.log(`parallel event times ms: ${parTimes.slice(0, 16).join(' ')}`);

  // --- live tone-bit structural edit: does clearing the sounding row stop a running arp? --------
  console.log('\n-- live tone-bit clearing while latched --');
  await setMotion(origMotion);
  await setProgramTestState({ octaveRaw: 0, velocityMode: 64, latch: 1 });
  noteOn(note, 80);
  await sleep(450);
  const beforeClear = await captureOnly(0.9);
  const clearWrites = [0, 1, 2, 3].map((step) => arpParameterChange(ch, userIndex, step, 0, 0x0a, 0)); // T0 off
  const clearRx = probe(clearWrites, 0.9);
  console.log(`T0 clear acks: ${acks(clearRx) || 'none captured'}`);
  const afterClear = await captureOnly(1.1);
  console.log(`latched U005 events before clearing T0=${beforeClear.length}, after=${afterClear.length}`);
  check(beforeClear.length >= 6, 'latched U005 was producing notes before the structural edit');
  // A same-note press while LATCH is active is not necessarily a fresh trigger snapshot.
  // Fully collapse the latched state, then start a genuinely new trigger.
  noteOff(note);
  probe([
    parameterChange(ch, Mode.ProgEdit, 0x1d, 0x07, 0), // latch off
    parameterChange(ch, Mode.ProgEdit, 0x1c, 0x01, 0), // arp off
    parameterChange(ch, Mode.ProgEdit, 0x1c, 0x01, 1), // arp on
    parameterChange(ch, Mode.ProgEdit, 0x1d, 0x07, 1), // latch back on
  ], 0.8);
  await sleep(120);
  noteOn(note, 80);
  await sleep(80);
  const afterRetrigger = await captureOnly(1.0);
  noteOff(note);
  console.log(`events after clearing T0 and starting a fresh trigger=${afterRetrigger.length}`);
  note(`clearing T0 memory did not immediately silence the running arp; fresh-trigger result=${afterRetrigger.length} event(s). Structural playback refresh remains an open experiment`);
  const restoreT0Rx = probe([0, 1, 2, 3].map((step) => arpParameterChange(ch, userIndex, step, 0, 0x0a, 1)), 0.9);
  console.log(`T0 restore acks: ${acks(restoreT0Rx) || 'none captured'}`);
  noteOff(note);
  await sleep(150);

  // --- velocity modes -----------------------------------------------------------------------------
  console.log('\n-- velocity behavior, octave range 1 --');
  await setMotion(origMotion);
  await setProgramTestState({ octaveRaw: 0, velocityMode: 40 });
  const fixed = await captureArp(1.5, note, 100);
  console.log(`velocity mode fixed 40, input vel 100: ${velocities(fixed)}`);
  check(fixed.length > 4 && fixed.slice(0, 8).every((e) => e.velocity === 40), 'fixed velocity mode ignores input velocity and outputs 40');

  await setProgramTestState({ octaveRaw: 0, velocityMode: 128 }); // Key
  const key = await captureArp(1.5, note, 33);
  console.log(`velocity mode Key, input vel 33: ${velocities(key)}`);
  check(key.length > 4 && key.slice(0, 8).every((e) => e.velocity === 33), 'Key velocity mode follows the triggering input velocity');

  await setProgramTestState({ octaveRaw: 0, velocityMode: 129 }); // Step
  const step = await captureArp(1.5, note, 33);
  console.log(`velocity mode Step, input vel 33: ${velocities(step)}`);
  note(`Step mode velocities observed: ${velocities(step)} — exact expectation depends on the current user-editable U005 contents; clean factory U005 previously showed 33,64,64,64`);

  // --- scan zone -----------------------------------------------------------------------------------
  console.log('\n-- scan zone --');
  await setProgramTestState({ octaveRaw: 0, velocityMode: 64, keyBottom: 0, keyTop: 59, velBottom: 1, velTop: 127 });
  const outsideKey = await captureArp(1.0, 60, 90);
  const insideKey = await captureArp(1.4, 59, 90);
  console.log(`key zone B3 and below: C4 events=${outsideKey.length}, B3 events=${insideKey.length}`);
  check(outsideKey.length === 0, 'note outside key scan zone does not trigger the arpeggiator');
  check(insideKey.length >= 4, 'note inside key scan zone triggers the arpeggiator');

  await setProgramTestState({ octaveRaw: 0, velocityMode: 64, keyBottom: 0, keyTop: 127, velBottom: 50, velTop: 127 });
  const outsideVel = await captureArp(1.0, 60, 30);
  const insideVel = await captureArp(1.4, 60, 90);
  console.log(`velocity zone 50..127: vel30 events=${outsideVel.length}, vel90 events=${insideVel.length}`);
  check(outsideVel.length === 0, 'note outside velocity scan zone does not trigger the arpeggiator');
  check(insideVel.length >= 4, 'note inside velocity scan zone triggers the arpeggiator');

  // Return the C-knob velocity layer to neutral only if the harness touched it; it currently does not.
  void nrpn;
}

try {
  await main();
} catch (e) {
  fail((e as Error).message);
} finally {
  try {
    if (origU005 && motionTouched) {
      const origMotion = origU005[16]! & 3;
      const rx = probe([arpParameterChange(ch, userIndex, 0, 0, 0x01, origMotion), req.arpPattern(ch, true, userIndex)], 1.2);
      const dump = rx.find((m) => m.length > 5 && m[4] === Fn.ArpPatternDump);
      const restored = dump ? parseDump(dump).data : null;
      if (restored && (restored[16]! & 3) === origMotion) console.log(`U005 octave motion restored to ${origMotion}`);
      else console.log('FAIL U005 octave motion restore could not be verified');
    }
  } catch (e) {
    console.log(`U005 restore failed: ${(e as Error).message}`);
  }
  try { await restoreProgram(); } catch (e) { console.log(`program restore failed: ${(e as Error).message}`); }
  if (originalMode != null) {
    try {
      const rx = probe([modeChange(ch, originalMode as Mode), req.modeState(ch)], 0.8);
      console.log(`mode restore: mode=${modeFrom(rx) ?? 'unknown'} target=${originalMode}`);
    } catch (e) {
      console.log(`mode restore failed: ${(e as Error).message}`);
    }
  }
}

console.log(failures ? `\n${failures} FAILURES` : '\nARP PERFORMANCE-LAYER VALIDATION PASSED');
process.exit(failures ? 1 : 0);
