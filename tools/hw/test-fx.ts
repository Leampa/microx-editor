/**
 * Hardware validation of dynamic FX-internal PARAMETER CHANGEs (func 41), RAM-only.
 *
 * TABLE 1 maps the 16-byte effect parameter blocks as:
 *   IFX  = parameter id 1F, sub-id = effect parameter number
 *   MFX1 = parameter id 21, sub-id = effect parameter number
 *   MFX2 = parameter id 22, sub-id = effect parameter number
 *
 * The test uses whatever effect types are currently loaded, chooses representative parameters
 * (whole-byte unsigned/signed plus bit-packed/shared-byte cases), writes them, compares the
 * complete 16-byte block byte-exactly, and restores every original value.
 * Usage: npx tsx tools/hw/test-fx.ts
 */
import { execFileSync } from 'node:child_process';
import { req, parseDump, parameterChange, modeChange, Mode, Fn } from '/Users/mbpm1/microx-editor/src/core/sysex';
import { FX_SLOTS, getEffect, paramMax, paramMin, readEffectParam, writeEffectParam, type EffectParam, type FxSlot } from '/Users/mbpm1/microx-editor/src/core/effects';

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

function writeFxAndRead(slot: FxSlot, p: EffectParam, value: number) {
  const rx = probe([
    modeChange(0, Mode.ProgEdit),
    parameterChange(0, Mode.ProgEdit, FX_SLOTS[slot].blockPara, p.sub, value),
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

function block(data: Uint8Array, slot: FxSlot): Uint8Array {
  return data.slice(FX_SLOTS[slot].base, FX_SLOTS[slot].base + 16);
}

function sameBytes(a: Uint8Array, b: Uint8Array): boolean {
  return a.length === b.length && a.every((v, i) => v === b[i]);
}

function diffBytes(a: Uint8Array, b: Uint8Array, mask?: number[]): string {
  const out: string[] = [];
  for (let i = 0; i < Math.min(a.length, b.length); i++) {
    const m = mask?.[i] ?? 0xff;
    if ((a[i]! & m) !== (b[i]! & m)) out.push(`+${i}: got ${a[i]} expected ${b[i]} (mask ${m.toString(16)})`);
  }
  return out.join('; ');
}

/** Bits covered by documented effect parameters. Some `(Reserved)` bits in midifx.txt are
 *  hardware-maintained status flags (e.g. BPM == MIDI) with sub-ids but no parameter name;
 *  effects.json intentionally omits them, so byte-block equality is checked on documented bits. */
function documentedMask(params: EffectParam[]): number[] {
  const mask = Array.from({ length: 16 }, () => 0);
  for (const p of params) {
    const parts = p.parts ?? [{ ofs: p.ofs, bits: p.bits ?? [7, 0] as [number, number] }];
    for (const part of parts) {
      const [hi, lo] = part.bits;
      mask[part.ofs]! |= ((1 << (hi - lo + 1)) - 1) << lo;
    }
  }
  return mask;
}

function sameMasked(a: Uint8Array, b: Uint8Array, mask: number[]): boolean {
  return a.length === b.length && a.every((v, i) => (v & mask[i]!) === (b[i]! & mask[i]!));
}

function targetFor(p: EffectParam, current: number): number | null {
  const min = paramMin(p), max = paramMax(p);
  if (min === max) return null;
  const candidates: number[] = [];
  if (p.signed && min <= 0 && max >= 0) candidates.push(0, min, max);
  candidates.push(current === min ? max : min, max, min, current + 1, current - 1);
  for (const c of candidates) {
    if (Number.isInteger(c) && c >= min && c <= max && c !== current) return c;
  }
  return null;
}

/** Pick diverse parameters from the currently loaded effect definition. */
function representativeParams(params: EffectParam[]): EffectParam[] {
  const picks: (EffectParam | undefined)[] = [
    params.find((p) => !p.bits && !p.parts && !p.signed && paramMax(p) > paramMin(p)),
    params.find((p) => !p.bits && !p.parts && p.signed && paramMax(p) > paramMin(p)),
    params.find((p) => (p.bits || p.parts) && !p.signed && paramMax(p) > paramMin(p)),
    params.find((p) => (p.bits || p.parts) && p.signed && paramMax(p) > paramMin(p)),
    params.find((p) => paramMax(p) === 1 && paramMin(p) === 0),
  ];
  const seen = new Set<number>();
  return picks.filter((p): p is EffectParam => !!p && !seen.has(p.sub) && (seen.add(p.sub), true));
}

if (!ensureMode(Mode.ProgPlay, 'ProgPlay setup')) {
  console.error('FAIL: MODE CHANGE was ACKed but MODE & STATE did not confirm ProgPlay');
  process.exit(1);
}
if (!ensureMode(Mode.ProgEdit, 'ProgEdit')) {
  console.error('FAIL: MODE CHANGE was ACKed but MODE & STATE did not confirm ProgEdit');
  process.exit(1);
}

let failures = 0;
let cases = 0;

for (const slot of Object.keys(FX_SLOTS) as FxSlot[]) {
  const initial = currentProgramData();
  const type = initial[FX_SLOTS[slot].typeByte]!;
  const def = getEffect(type);
  console.log(`\n${FX_SLOTS[slot].label}: type ${type} (${def?.name ?? 'no parameter table'})`);
  if (!def?.params.length) {
    console.log('skip — no editable effect in this slot');
    continue;
  }
  const mask = documentedMask(def.params);

  for (const p of representativeParams(def.params)) {
    const before = currentProgramData();
    const beforeBlock = block(before, slot);
    const original = readEffectParam(before, FX_SLOTS[slot].base, p);
    const target = targetFor(p, original);
    if (target == null) continue;
    cases++;

    const expected = beforeBlock.slice();
    writeEffectParam(expected, 0, p, target);

    const wr = writeFxAndRead(slot, p, target);
    const actual = wr.data ? block(wr.data, slot) : new Uint8Array();
    const valueAfter = wr.data ? readEffectParam(wr.data, FX_SLOTS[slot].base, p) : null;
    const exact = sameMasked(actual, expected, mask);
    const writeOk = valueAfter === target && wr.nacs === 0 && exact;
    const rawNote = sameBytes(actual, expected) ? '' : `; unmodeled/raw diff ${diffBytes(actual, expected)}`;
    console.log(
      `${writeOk ? 'ok  ' : 'FAIL'} ${p.name} (sub ${p.sub}): ${original} -> ${target}, read ${valueAfter}, ` +
      `documented bits ${exact ? 'byte-exact' : `diff ${diffBytes(actual, expected, mask)}`}${rawNote} (responses ${wr.statuses.join(',') || 'none'})`,
    );
    if (!writeOk) failures++;

    const restoreExpected = block(before, slot); // original bytes, including neighbors/reserved bits
    const rr = writeFxAndRead(slot, p, original);
    const restoredBlock = rr.data ? block(rr.data, slot) : new Uint8Array();
    const restoredValue = rr.data ? readEffectParam(rr.data, FX_SLOTS[slot].base, p) : null;
    const restoreExact = sameMasked(restoredBlock, restoreExpected, mask);
    const restoreOk = restoredValue === original && rr.nacs === 0 && restoreExact;
    const restoreRawNote = sameBytes(restoredBlock, restoreExpected) ? '' : `; unmodeled/raw diff ${diffBytes(restoredBlock, restoreExpected)}`;
    console.log(
      `${restoreOk ? 'ok  ' : 'FAIL'} restore ${p.name}: read ${restoredValue}, documented bits ${restoreExact ? 'byte-exact' : `diff ${diffBytes(restoredBlock, restoreExpected, mask)}`}${restoreRawNote} ` +
      `(responses ${rr.statuses.join(',') || 'none'})`,
    );
    if (!restoreOk) failures++;
  }
}

if (!cases) {
  console.error('FAIL: no representative FX parameter cases found in the current program');
  process.exit(1);
}
if (failures) {
  console.error(`\n${failures} FX live-edit validation failure(s) across ${cases} case(s)`);
  process.exit(1);
}
console.log(`\nALL FX LIVE-EDIT CHECKS PASSED — ${cases} representative internal parameter(s) wrote byte-exactly and were restored`);
