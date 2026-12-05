/**
 * Live-output validation for func 6D. The object dump does not reflect GLOBAL-mode
 * memory edits immediately, and this harness additionally observes the arpeggiator's actual
 * MIDI output. RAM-only; every program parameter and the arp step value are restored.
 *
 * Test: U004 step 1 VELOCITY 60 -> 10 -> 60. U004 step 1 uses T0, so one held input
 * note is enough. Program GATE/VELOCITY are temporarily set to Step so pattern values apply.
 */
import { execFileSync, spawn } from 'node:child_process';
import { arpParameterChange, Fn, Mode, modeChange, parameterChange, parseDump, req } from '../../src/core/sysex';
import { arpProgramValueFromUserIndex } from '../../src/core/arp';

const SX = '/Users/mbpm1/microx-editor/tools/mac/sxprobe';
const MM = '/Users/mbpm1/microx-editor/tools/mac/midimsg';
const DEST = 'microX SOUND';
const SRC = 'microX';
const ch = 0;
const userIndex = 4;
const step = 0;
const tone = 0;
const VEL_PARAM = 0x08;
const origStepVel = 60;
const testStepVel = 10;

const hexMsg = (b: Uint8Array) => [...b].map((x) => x.toString(16).padStart(2, '0')).join(' ');
const fromHex = (s: string) => Uint8Array.from(s.trim().split(/\s+/).map((h) => parseInt(h, 16)));
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
function probe(requests: Uint8Array[], quietSec = 0.8): Uint8Array[] {
  const out = execFileSync(SX, [DEST, SRC, String(quietSec), ...requests.map(hexMsg)], {
    timeout: 12000,
    encoding: 'utf8',
    maxBuffer: 8 * 1024 * 1024,
    env: { ...process.env, SXPROBE_MAXSEC: '6' },
  });
  return out.split('\n').filter((l) => l.startsWith('RX ')).map((l) => fromHex(l.slice(3)));
}
const acks = (msgs: Uint8Array[]) => msgs.filter((m) => m.length > 5 && [Fn.LoadCompleted, Fn.LoadError, Fn.WriteError, Fn.FormatError].includes(m[4]!))
  .map((m) => (m[4] === Fn.LoadCompleted ? 'ACK' : `ERR${m[4]!.toString(16)}/${m[5] ?? '?'}`));
function modeFrom(msgs: Uint8Array[]): number | null {
  const m = msgs.find((x) => x.length > 5 && x[4] === Fn.ModeAndState);
  return m ? m[5]! : null;
}
function dumpProgram(): Uint8Array {
  const rx = probe([req.currentProgram(ch)]);
  const dump = rx.find((m) => m.length > 5 && m[4] === Fn.CurrentProgramDump);
  if (!dump) throw new Error('no current-program dump');
  return parseDump(dump).data;
}
function midiSend(hex: string[]) {
  execFileSync(MM, ['send', DEST, ...hex], { encoding: 'utf8', timeout: 8000 });
}
async function captureArp(seconds: number, note = 60): Promise<{ note: number; velocity: number }[]> {
  const proc = spawn(MM, ['listen', SRC, '0.8'], {
    env: { ...process.env, MIDIMSG_MAXSEC: String(seconds) },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let out = '';
  proc.stdout.on('data', (d) => { out += d; });
  await sleep(250);
  midiSend([`90 ${note.toString(16)} 64`]);
  await new Promise<void>((resolve, reject) => {
    proc.on('close', () => resolve());
    proc.on('error', reject);
  });
  midiSend([`80 ${note.toString(16)} 00`]);
  const events: { note: number; velocity: number }[] = [];
  for (const line of out.split('\n')) {
    if (!line.startsWith('RX ')) continue;
    const b = line.slice(3).trim().split(/\s+/).map((h) => parseInt(h, 16));
    if ((b[0]! & 0xf0) === 0x90 && b[2]! > 0) events.push({ note: b[1]!, velocity: b[2]! });
  }
  return events;
}
const fmtEvents = (ev: { note: number; velocity: number }[]) => ev.slice(0, 24).map((e) => `${e.note}/${e.velocity}`).join(' ');

let originalMode: number | null = null;
let orig: { tempo: number; arp: number; pattern: number; octRes: number; gate: number; velocity: number; swing: number; ctl103: number } | null = null;
let failures = 0;
const fail = (s: string) => { console.log(`FAIL ${s}`); failures++; };
const ok = (s: string) => console.log(`  ok ${s}`);

async function main() {
  console.log('== live-output func 6D validation: U004 step1 VELOCITY ==');
  originalMode = modeFrom(probe([req.modeState(ch)]));
  const prog = dumpProgram();
  orig = {
    tempo: prog[96]!, arp: prog[97]!, pattern: prog[98]!, octRes: prog[99]!,
    gate: prog[100]!, velocity: prog[101]!, swing: prog[102]!, ctl103: prog[103]!,
  };
  console.log('original arp program bytes:', orig, `mode=${originalMode ?? 'unknown'}`);

  // Put the program in a deterministic, audible test state. All restored below.
  const setup = probe([
    modeChange(ch, Mode.ProgEdit),
    parameterChange(ch, Mode.ProgEdit, 0x1c, 0x00, 240), // tempo 240
    parameterChange(ch, Mode.ProgEdit, 0x1c, 0x01, 1),   // arp on
    parameterChange(ch, Mode.ProgEdit, 0x1d, 0x00, arpProgramValueFromUserIndex(userIndex)),
    parameterChange(ch, Mode.ProgEdit, 0x1d, 0x01, 1),   // resolution 16th
    parameterChange(ch, Mode.ProgEdit, 0x1d, 0x03, 101), // gate = Step
    parameterChange(ch, Mode.ProgEdit, 0x1d, 0x04, 129), // velocity = Step
    parameterChange(ch, Mode.ProgEdit, 0x1d, 0x05, 0),   // swing 0
  ]);
  console.log('setup writes:', acks(setup).join(', ') || 'none captured');

  console.log('capturing baseline arp MIDI output (2s)...');
  const before = await captureArp(2);
  console.log('before:', fmtEvents(before));
  if (!before.some((e) => e.velocity === origStepVel)) fail(`baseline did not contain velocity ${origStepVel}`);
  else ok(`baseline contains step velocity ${origStepVel}`);

  const gm = probe([modeChange(ch, Mode.Global), req.modeState(ch)]);
  console.log(`enter GLOBAL: mode=${modeFrom(gm) ?? 'unknown'} acks=${acks(gm).join(', ') || 'none'}`);
  const sel = probe([parameterChange(ch, Mode.Global, 0x7c, 0x00, arpProgramValueFromUserIndex(userIndex))]);
  console.log(`select U004 inside GLOBAL arp editor:`, acks(sel).join(', ') || 'no ack captured');
  const wr = probe([arpParameterChange(ch, userIndex, step, tone, VEL_PARAM, testStepVel)]);
  console.log(`6D velocity ${origStepVel}->${testStepVel}:`, acks(wr).join(', ') || 'no ack captured');

  console.log('capturing edited arp MIDI output (2s)...');
  const after = await captureArp(2);
  console.log('after: ', fmtEvents(after));
  if (after.some((e) => e.velocity === testStepVel)) ok(`live output contains edited velocity ${testStepVel} — func 6D affects the running pattern`);
  else fail(`live output did not contain edited velocity ${testStepVel}`);

  const rst = probe([arpParameterChange(ch, userIndex, step, tone, VEL_PARAM, origStepVel)]);
  console.log(`6D restore ${testStepVel}->${origStepVel}:`, acks(rst).join(', ') || 'no ack captured');
}

try {
  await main();
} catch (e) {
  fail((e as Error).message);
} finally {
  if (orig) {
    try {
      const restore = probe([
        modeChange(ch, Mode.ProgEdit),
        parameterChange(ch, Mode.ProgEdit, 0x1c, 0x00, orig.tempo),
        parameterChange(ch, Mode.ProgEdit, 0x1c, 0x01, orig.arp),
        parameterChange(ch, Mode.ProgEdit, 0x1d, 0x00, orig.pattern),
        parameterChange(ch, Mode.ProgEdit, 0x1d, 0x01, (orig.octRes >> 2) & 7),
        parameterChange(ch, Mode.ProgEdit, 0x1d, 0x03, orig.gate),
        parameterChange(ch, Mode.ProgEdit, 0x1d, 0x04, orig.velocity),
        parameterChange(ch, Mode.ProgEdit, 0x1d, 0x05, orig.swing >= 128 ? orig.swing - 256 : orig.swing),
      ]);
      console.log('program restore writes:', acks(restore).join(', ') || 'none captured');
    } catch (e) {
      console.log('program restore failed:', (e as Error).message);
    }
  }
  if (originalMode != null) {
    try {
      const rx = probe([modeChange(ch, originalMode as Mode), req.modeState(ch)]);
      console.log(`mode restore: mode=${modeFrom(rx) ?? 'unknown'} target=${originalMode}`);
    } catch (e) {
      console.log('mode restore failed:', (e as Error).message);
    }
  }
}
console.log(failures ? `\n${failures} FAILURES` : '\nFUNC 6D LIVE VALIDATION PASSED');
process.exit(failures ? 1 : 0);
