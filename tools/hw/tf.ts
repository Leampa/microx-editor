/**
 * Hardware validation of live PARAMETER CHANGE (func 41), RAM-only.
 * Verifies representative TABLE 1 synthesis/FX mappings — including signed and multi-byte
 * parameters — and restores every original value.
 * Usage: npx tsx tools/hw/tf.ts
 */
import { execFileSync } from 'node:child_process';
import { req, parseDump, parameterChange, modeChange, Mode, Fn } from '/Users/mbpm1/microx-editor/src/core/sysex';
import { SPEC, isParam, type ParamField } from '/Users/mbpm1/microx-editor/src/core/spec';
import { getRaw, widthOf, toSigned, fromSigned } from '/Users/mbpm1/microx-editor/src/core/fields';

const TOOL = '/Users/mbpm1/microx-editor/tools/mac/sxprobe';
const hexMsg = (b: Uint8Array) => [...b].map((x) => x.toString(16).padStart(2, '0')).join(' ');
const fromHex = (s: string) => Uint8Array.from(s.trim().split(/\s+/).map((h) => parseInt(h, 16)));

function probe(requests: Uint8Array[], quietSec = 1.2): Uint8Array[] {
  const out = execFileSync(TOOL, ['microX SOUND', 'microX', String(quietSec), ...requests.map(hexMsg)], {
    timeout: 30000,
    encoding: 'utf8',
    maxBuffer: 16 * 1024 * 1024,
    env: { ...process.env, SXPROBE_MAXSEC: '20' },
  });
  return out.split('\n').filter((l) => l.startsWith('RX ')).map((l) => fromHex(l.slice(3)));
}

function modeFrom(rx: Uint8Array[]): number | null {
  const m = rx.find((x) => x.length > 5 && x[4] === Fn.ModeAndState);
  return m ? m[5]! : null;
}

function ensureMode(target: Mode, label: string): boolean {
  for (let attempt = 1; attempt <= 3; attempt++) {
    const rx = probe([modeChange(0, target), req.modeState(0)]);
    const mode = modeFrom(rx);
    console.log(`${label} attempt ${attempt}: mode=${mode ?? 'no reply'}`);
    if (mode === target) return true;
  }
  return false;
}

function dumpData(rx: Uint8Array[]): Uint8Array | null {
  const dump = rx.find((m) => m.length > 5 && m[4] === Fn.CurrentProgramDump);
  return dump ? parseDump(dump).data : null;
}

function currentProgramData(): Uint8Array {
  const data = dumpData(probe([req.currentProgram(0)]));
  if (!data) throw new Error('no current-program dump');
  return data;
}

function writeAndRead(id: number, sub: number, value: number) {
  const rx = probe([
    modeChange(0, Mode.ProgEdit),
    parameterChange(0, Mode.ProgEdit, id, sub, value),
    req.currentProgram(0),
  ]);
  const statuses = rx
    .filter((m) => m[4] === Fn.LoadCompleted || m[4] === Fn.LoadError)
    .map((m) => (m[4] === Fn.LoadCompleted ? 'ACK' : `NAC${m[5]}`));
  return {
    statuses,
    nacs: statuses.filter((s) => s.startsWith('NAC')).length,
    data: dumpData(rx),
  };
}

function specField(byte: number): ParamField {
  const f = (SPEC.tables.program.fields as ParamField[])
    .filter((x) => isParam(x))
    .find((x) => x.byte === byte && !x.bits);
  if (!f) throw new Error(`no whole-byte spec field at byte ${byte}`);
  return f;
}

interface Case {
  label: string;
  byte: number;
  id: number;
  sub: number;
  signed?: boolean;
  target: (value: number) => number;
}

const sampleTarget = (v: number) => (v < 641 ? v + 1 : v - 1);
const CASES: Case[] = [
  { label: 'post-IFX PAN', byte: 36, id: 0x1e, sub: 0x02, target: (v) => (v === 100 ? 0 : 100) },
  { label: 'RIFF NO (multi-byte)', byte: 58, id: 0x00, sub: 0x17, target: (v) => (v < 383 ? v + 1 : v - 1) },
  { label: 'OSC1 HI SAMPLE NO (multi-byte)', byte: 134, id: 0x02, sub: 0x01, target: sampleTarget },
  { label: 'OSC1 TUNE (signed multi-byte)', byte: 168, id: 0x05, sub: 0x02, signed: true, target: (v) => (v === -100 ? 0 : -100) },
  { label: 'OSC1 filter resonance', byte: 192, id: 0x06, sub: 0x02, target: (v) => (v === 0 ? 24 : 0) },
  { label: 'OSC1 filter cutoff', byte: 198, id: 0x07, sub: 0x00, target: (v) => (v === 0 ? 24 : 0) },
  { label: 'OSC1 filter EG intensity (signed)', byte: 204, id: 0x07, sub: 0x06, signed: true, target: (v) => (v === -10 ? 0 : -10) },
  { label: 'OSC1 amp level', byte: 250, id: 0x0b, sub: 0x00, target: (v) => (v === 0 ? 24 : 0) },
  { label: 'OSC2 HI SAMPLE NO (multi-byte)', byte: 288, id: 0x0f, sub: 0x01, target: sampleTarget },
  { label: 'OSC2 TUNE (signed multi-byte)', byte: 322, id: 0x12, sub: 0x02, signed: true, target: (v) => (v === -100 ? 0 : -100) },
];

if (!ensureMode(Mode.ProgPlay, 'ProgPlay setup')) {
  console.error('FAIL: MODE CHANGE was ACKed but MODE & STATE did not confirm ProgPlay');
  process.exit(1);
}
if (!ensureMode(Mode.ProgEdit, 'ProgEdit')) {
  console.error('FAIL: MODE CHANGE was ACKed but MODE & STATE did not confirm ProgEdit');
  process.exit(1);
}

const initial = currentProgramData();
let failures = 0;

for (const c of CASES) {
  const field = specField(c.byte);
  const width = widthOf(field);
  const originalRaw = getRaw(initial, field);
  const originalValue = c.signed ? toSigned(originalRaw, width) : originalRaw;
  const targetValue = c.target(originalValue);
  const expectedRaw = c.signed ? fromSigned(targetValue, width) : targetValue;

  const wr = writeAndRead(c.id, c.sub, targetValue);
  const afterRaw = wr.data ? getRaw(wr.data, field) : null;
  const writeOk = afterRaw === expectedRaw && wr.nacs === 0;
  console.log(
    `${writeOk ? 'ok  ' : 'FAIL'} ${c.label}: value ${originalValue} -> ${targetValue}, raw ${originalRaw} -> ${afterRaw} ` +
    `(expected ${expectedRaw}; responses ${wr.statuses.join(',') || 'none'})`,
  );
  if (!writeOk) failures++;

  const rr = writeAndRead(c.id, c.sub, originalValue);
  const restoredRaw = rr.data ? getRaw(rr.data, field) : null;
  const restoreOk = restoredRaw === originalRaw && rr.nacs === 0;
  console.log(
    `${restoreOk ? 'ok  ' : 'FAIL'} restore ${c.label}: raw ${restoredRaw} ` +
    `(expected ${originalRaw}; responses ${rr.statuses.join(',') || 'none'})`,
  );
  if (!restoreOk) failures++;
}

if (failures) {
  console.error(`${failures} live-edit validation failure(s)`);
  process.exit(1);
}
console.log('ALL LIVE-EDIT CHECKS PASSED — representative IDs write byte-exactly and originals were restored');
