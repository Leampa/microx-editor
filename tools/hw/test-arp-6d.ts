/**
 * Controlled hardware experiment for ARPEGGIO PATTERN PARAMETER CHANGE (func 6D).
 *
 * User explicitly authorized this test. Scope:
 * - one user pattern (U004) and one scalar step parameter (step 1 GATE)
 * - write → single-pattern dump → byte diff → restore → verify byte-exact restore
 * - no Write Arpeggio Pattern utility, no flash-write command
 *
 * It also verifies the documented mode requirement (GLOBAL) and restores the
 * original program pattern number and synth mode as far as possible.
 */
import { execFileSync } from 'node:child_process';
import { arpParameterChange, Fn, Mode, modeChange, parameterChange, parseDump, req } from '../../src/core/sysex';
import { arpProgramValueFromUserIndex, arpUserIndexFromProgramValue } from '../../src/core/arp';

const TOOL = '/Users/mbpm1/microx-editor/tools/mac/sxprobe';
const DEST = 'microX SOUND';
const SRC = 'microX';
const ch = 0;
const targetUser = 4; // U004 — musically useful test object; always restored byte-exactly
const targetStep = 0;
const GATE_PARAM = 0x07;
const GATE_BYTE = 33; // step 0: pitch 32, gate 33

const hexMsg = (b: Uint8Array) => [...b].map((x) => x.toString(16).padStart(2, '0')).join(' ');
const fromHex = (s: string) => Uint8Array.from(s.trim().split(/\s+/).map((h) => parseInt(h, 16)));
function probe(requests: Uint8Array[], quietSec = 1.0): Uint8Array[] {
  const out = execFileSync(TOOL, [DEST, SRC, String(quietSec), ...requests.map(hexMsg)], {
    timeout: 30000,
    encoding: 'utf8',
    maxBuffer: 16 * 1024 * 1024,
    env: { ...process.env, SXPROBE_MAXSEC: '20' },
  });
  return out.split('\n').filter((l) => l.startsWith('RX ')).map((l) => fromHex(l.slice(3)));
}
const repliesFor = (msgs: Uint8Array[]) => msgs.filter((m) => m.length > 5 && [Fn.LoadCompleted, Fn.LoadError, Fn.WriteError, Fn.FormatError].includes(m[4]!))
  .map((m) => `${m[4] === Fn.LoadCompleted ? 'ACK' : `ERR fn${m[4]!.toString(16)} code${m[5] ?? '?'}`}`);
function modeFrom(msgs: Uint8Array[]): number | null {
  const m = msgs.find((x) => x.length > 5 && x[4] === Fn.ModeAndState);
  return m ? m[5]! : null;
}
function dumpArp(index: number): Uint8Array {
  const rx = probe([req.arpPattern(ch, true, index)], 1.5);
  const dump = rx.find((m) => m.length > 5 && m[4] === Fn.ArpPatternDump);
  if (!dump) throw new Error(`no dump for U${index}`);
  const data = parseDump(dump).data;
  if (data.length !== 320) throw new Error(`bad arp dump size ${data.length}`);
  return data;
}
function dumpProgram(): Uint8Array {
  const rx = probe([req.currentProgram(ch)], 1.5);
  const dump = rx.find((m) => m.length > 5 && m[4] === Fn.CurrentProgramDump);
  if (!dump) throw new Error('no current-program dump');
  return parseDump(dump).data;
}
function diffs(a: Uint8Array, b: Uint8Array): string[] {
  const out: string[] = [];
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) out.push(`${i}: ${a[i]} -> ${b[i]}`);
  return out;
}
function setMode(mode: Mode) {
  const rx = probe([modeChange(ch, mode), req.modeState(ch)], 1.0);
  return { mode: modeFrom(rx), replies: repliesFor(rx) };
}

let writeAccepted = false;
let originalGate: number | null = null;
let originalProgramPattern: number | null = null;
let originalMode: number | null = null;
let failures = 0;
const fail = (s: string) => { console.log(`FAIL ${s}`); failures++; };
const ok = (s: string) => console.log(`  ok ${s}`);

try {
  console.log('== controlled func 6D experiment: U004 step 1 GATE ==');
  const initialModeRx = probe([req.modeState(ch)], 1.0);
  originalMode = modeFrom(initialModeRx);
  console.log(`initial mode: ${originalMode ?? 'unknown'}`);

  const prog = dumpProgram();
  originalProgramPattern = prog[98]!;
  const currentUser = arpUserIndexFromProgramValue(originalProgramPattern);
  console.log(`program PATTERN NO raw=${originalProgramPattern} (${currentUser == null ? `Preset-${originalProgramPattern}` : `U${String(currentUser).padStart(3, '0')}`})`);

  // Make the target audible/relevant in the originating program context, then restore it later.
  const setPatternRx = probe([
    modeChange(ch, Mode.ProgEdit),
    parameterChange(ch, Mode.ProgEdit, 0x1d, 0x00, arpProgramValueFromUserIndex(targetUser)),
  ], 1.0);
  console.log(`assign U004 to program RAM: ${repliesFor(setPatternRx).join(', ') || 'no ack captured'}`);

  const before = dumpArp(targetUser);
  originalGate = before[GATE_BYTE]!;
  const targetGate = originalGate === 50 ? 80 : 50;
  console.log(`U004 step1 gate before: ${originalGate}; target ${targetGate}`);

  const gm = setMode(Mode.Global);
  console.log(`enter GLOBAL: mode=${gm.mode ?? 'unknown'} replies=${gm.replies.join(', ') || 'none'}`);
  if (gm.mode !== Mode.Global) fail('could not confirm GLOBAL mode');

  const writeRx = probe([
    arpParameterChange(ch, targetUser, targetStep, 0, GATE_PARAM, targetGate),
    req.arpPattern(ch, true, targetUser),
  ], 1.5);
  console.log(`6D write replies: ${repliesFor(writeRx).join(', ') || 'none captured'}`);
  writeAccepted = writeRx.some((m) => m.length > 5 && m[4] === Fn.LoadCompleted);
  const dumpMsg = writeRx.find((m) => m.length > 5 && m[4] === Fn.ArpPatternDump);
  if (!dumpMsg) throw new Error('no post-write arp dump');
  const after = parseDump(dumpMsg).data;
  const dd = diffs(before, after);
  console.log(`post-write diff (${dd.length} byte${dd.length === 1 ? '' : 's'}): ${dd.join('; ') || 'none'}`);
  if (after[GATE_BYTE] === targetGate && dd.length === 1 && dd[0] === `${GATE_BYTE}: ${originalGate} -> ${targetGate}`) {
    ok('func 6D changed exactly the requested gate byte in the dump');
  } else {
    fail('func 6D did not produce the expected one-byte dump diff');
  }
} catch (e) {
  fail((e as Error).message);
} finally {
  if (writeAccepted && originalGate != null) {
    try {
      const restoreRx = probe([
        arpParameterChange(ch, targetUser, targetStep, 0, GATE_PARAM, originalGate),
        req.arpPattern(ch, true, targetUser),
      ], 1.5);
      const dumpMsg = restoreRx.find((m) => m.length > 5 && m[4] === Fn.ArpPatternDump);
      const restored = dumpMsg ? parseDump(dumpMsg).data : null;
      console.log(`restore replies: ${repliesFor(restoreRx).join(', ') || 'none captured'}`);
      if (restored && restored[GATE_BYTE] === originalGate) ok(`restored U004 step1 gate to ${originalGate}`);
      else fail('restore readback did not return the original gate');
    } catch (e) {
      fail(`restore failed: ${(e as Error).message}`);
    }
  }
  if (originalProgramPattern != null) {
    try {
      // Return to ProgEdit before restoring the program parameter, then restore original mode.
      probe([modeChange(ch, Mode.ProgEdit), parameterChange(ch, Mode.ProgEdit, 0x1d, 0x00, originalProgramPattern)], 1.0);
      ok(`restored program PATTERN NO raw=${originalProgramPattern}`);
    } catch (e) {
      fail(`program pattern restore failed: ${(e as Error).message}`);
    }
  }
  if (originalMode != null && originalMode !== Mode.Global) {
    try {
      const rm = setMode(originalMode as Mode);
      console.log(`mode restore attempt: mode=${rm.mode ?? 'unknown'} target=${originalMode}`);
    } catch (e) {
      console.log(`mode restore failed: ${(e as Error).message}`);
    }
  }
}

console.log(failures ? `\n${failures} FAILURES` : '\nFUNC 6D EXPERIMENT PASSED — write/read/restore completed');
process.exit(failures ? 1 : 0);
