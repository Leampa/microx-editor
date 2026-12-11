/**
 * Offline validation of backup capture integrity and X50/microX library detection.
 * Run: npx tsx tools/test-backup.ts
 */
import { runBackup, captureBulk, type BackupStepProgress, type BackupTiming } from '../src/midi/session';
import type { MidiLink } from '../src/midi/link';
import { buildDump, frame, Fn, splitSyx } from '../src/core/sysex';
import { tableSize, slotCount, type PatchKind } from '../src/core/model';
import { libraryFromSyx, detectDeviceFromMessages } from '../src/core/library';
import { parseDeviceInquiry } from '../src/core/device';

let failures = 0;
function check(name: string, cond: boolean, detail = '') {
  if (cond) console.log(`  ok  ${name}`);
  else { console.log(`FAIL  ${name} ${detail}`); failures++; }
}

const timing: BackupTiming = { quietMs: 20, firstByteMs: 80, stallMs: 30, retryDelayMs: 5, breatheMs: 1 };
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

const FN_BY_KIND: Record<PatchKind, number> = {
  global: Fn.GlobalDump,
  program: Fn.ProgramDump,
  combination: Fn.CombinationDump,
  multi: Fn.MultiDump,
  drumkit: Fn.DrumkitDump,
  arpPattern: Fn.ArpPatternDump,
  extControl: Fn.ExtControlDump,
};
const REQ_BY_KIND: Record<PatchKind, number> = {
  global: Fn.GlobalDumpRequest,
  program: Fn.ProgramDumpRequest,
  combination: Fn.CombinationDumpRequest,
  multi: Fn.MultiDumpRequest,
  drumkit: Fn.DrumkitDumpRequest,
  arpPattern: Fn.ArpPatternDumpRequest,
  extControl: Fn.ExtControlDumpRequest,
};

function bulkDump(kind: PatchKind, count?: number, channel = 0): Uint8Array {
  const n = count ?? slotCount(kind, 'microX');
  const header = kind === 'global' ? [0] : [0, 0, 0];
  return buildDump({ channel, fn: FN_BY_KIND[kind], header: Uint8Array.from(header), data: new Uint8Array(tableSize(kind) * n) });
}
function x50BulkDump(kind: PatchKind, channel = 0): Uint8Array {
  return bulkDump(kind, slotCount(kind, 'X50'), channel);
}
function concat(parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) { out.set(p, at); at += p.length; }
  return out;
}
function chunksOf(msg: Uint8Array, sizes = [3, 17, 2, 31000, 8, 24000]): Uint8Array[] {
  const out: Uint8Array[] = [];
  let at = 0, i = 0;
  while (at < msg.length) {
    const n = sizes[i++ % sizes.length]!;
    out.push(msg.slice(at, at + n));
    at += n;
  }
  return out;
}

type Behavior = 'normal' | 'drop-first' | 'truncate-first' | 'truncate-always' | 'foreign' | 'hang';
class FakeLink {
  listeners = new Set<(data: Uint8Array) => void>();
  sent: Uint8Array[] = [];
  behavior = new Map<number, Behavior>();
  counts = new Map<number, number>();
  responses = new Map<number, Uint8Array>();
  throwOnSend = false;

  send(bytes: Uint8Array): void {
    if (this.throwOnSend) throw new Error('output exploded');
    this.sent.push(bytes.slice());
    const fn = bytes[4]!;
    const n = (this.counts.get(fn) ?? 0) + 1;
    this.counts.set(fn, n);
    const behavior = this.behavior.get(fn) ?? 'normal';
    const response = this.responses.get(fn);
    if (!response || behavior === 'drop-first' && n === 1 || behavior === 'hang') return;
    if (behavior === 'truncate-first' && n === 1 || behavior === 'truncate-always') {
      const part = response.slice(0, Math.max(2, Math.floor(response.length / 3)));
      this.deliver(part, 1);
      return;
    }
    if (behavior === 'foreign') {
      this.deliver(frame(0, Fn.ParameterChange, [2, 0, 1, 0, 0, 0, 1]), 1);
      this.deliver(frame(0, Fn.ModeAndState, [2, 0, 0]), 4);
      for (const at of [2, 6, 12, 20, 30]) setTimeout(() => this.emit(Uint8Array.from([0xf8])), at);
      this.deliver(response, 10);
    } else {
      this.deliver(response, 1);
    }
  }
  private deliver(msg: Uint8Array, startDelay: number) {
    chunksOf(msg).forEach((chunk, i) => setTimeout(() => this.emit(chunk), startDelay + i));
  }
  emit(chunk: Uint8Array) { for (const fn of [...this.listeners]) fn(chunk); }
  onMessage(fn: (data: Uint8Array) => void): () => void {
    this.listeners.add(fn);
    return () => { this.listeners.delete(fn); };
  }
}
const asLink = (fake: FakeLink) => fake as unknown as MidiLink;

function scriptedLink(device: 'microX' | 'X50' = 'microX'): FakeLink {
  const fake = new FakeLink();
  for (const kind of Object.keys(FN_BY_KIND) as PatchKind[]) {
    fake.responses.set(REQ_BY_KIND[kind], device === 'X50' ? x50BulkDump(kind) : bulkDump(kind));
  }
  return fake;
}
async function run(fake: FakeLink, device: 'microX' | 'X50' = 'microX', signal?: AbortSignal) {
  const steps: BackupStepProgress[] = [];
  const result = await runBackup(asLink(fake), 0, (p) => { steps[p.index] = p; }, { device, signal, timing });
  return { result, steps };
}

async function main() {
console.log('full microX backup');
{
  const fake = scriptedLink('microX');
  const { result, steps } = await run(fake, 'microX');
  const want = { global: 1, program: 640, combination: 384, multi: 128, drumkit: 40, arpPattern: 251, extControl: 64 };
  check('all object counts complete', JSON.stringify(result.counts) === JSON.stringify(want), JSON.stringify(result.counts));
  check('complete=true and no problems', result.complete && result.problems.length === 0, result.problems.join(';'));
  check('all seven steps done', steps.length === 7 && steps.every((s) => s.state === 'done'), steps.map((s) => s.state).join(','));
}

console.log('full X50 backup');
{
  const fake = scriptedLink('X50');
  const { result, steps } = await run(fake, 'X50');
  check('X50 has 512 programs and complete=true', result.counts.program === 512 && result.complete, JSON.stringify(result.counts));
  check('no extControl request sent', !fake.sent.some((m) => m[4] === Fn.ExtControlDumpRequest));
  check('X50 backup has six steps', steps.length === 6);
}

console.log('dropped first request');
{
  const fake = scriptedLink();
  fake.behavior.set(Fn.ProgramDumpRequest, 'drop-first');
  const { result, steps } = await run(fake);
  check('dropped request retried successfully', result.complete && result.counts.program === 640);
  check('program request sent twice', fake.counts.get(Fn.ProgramDumpRequest) === 2, String(fake.counts.get(Fn.ProgramDumpRequest)));
  check('program step ultimately done', steps[1]?.state === 'done');
}

console.log('mid-dump stall');
{
  const fake = scriptedLink();
  fake.behavior.set(Fn.ProgramDumpRequest, 'truncate-first');
  const { result, steps } = await run(fake);
  check('truncated first dump retried then complete', result.complete && result.counts.program === 640);
  check('truncation attempt retried', fake.counts.get(Fn.ProgramDumpRequest) === 2, String(fake.counts.get(Fn.ProgramDumpRequest)));
  check('program step done after retry', steps[1]?.state === 'done');
}
{
  const fake = scriptedLink();
  fake.behavior.set(Fn.DrumkitDumpRequest, 'truncate-always');
  const { result, steps } = await run(fake);
  check('permanent truncation is not silently complete', !result.complete && result.problems.some((p) => p.includes('Drum kits')), result.problems.join(';'));
  check('permanent truncation reports failed/partial step', steps[4]?.state === 'failed' || steps[4]?.state === 'partial', steps[4]?.state);
  check('truncated bytes are absent when no complete object arrived', result.counts.drumkit == null, JSON.stringify(result.counts));
}

console.log('foreign SysEx');
{
  const fake = scriptedLink();
  fake.behavior.set(Fn.ProgramDumpRequest, 'foreign');
  const { result } = await run(fake);
  check('func-41 and mode-state frames are ignored', result.complete && result.counts.program === 640);
}

console.log('under-count backup');
{
  const fake = scriptedLink();
  fake.responses.set(Fn.ProgramDumpRequest, bulkDump('program', 600));
  const { result, steps } = await run(fake);
  check('600 of 640 programs becomes partial', steps[1]?.state === 'partial' && steps[1].objects === 600, JSON.stringify(steps[1]));
  check('under-count makes backup incomplete', !result.complete && result.problems.some((p) => p.includes('got 600 of 640')), result.problems.join(';'));
  check('partial program data is preserved', result.counts.program === 600);
}

console.log('cancellation');
{
  const fake = scriptedLink();
  fake.behavior.set(Fn.GlobalDumpRequest, 'hang');
  const ac = new AbortController();
  const promise = run(fake, 'microX', ac.signal);
  setTimeout(() => ac.abort(), 5);
  let message = '';
  try { await promise; } catch (e) { message = (e as Error).message; }
  check('abort rejects cancelled', message === 'cancelled', message);
  check('abort removes capture listener', fake.listeners.size === 0, String(fake.listeners.size));
}

console.log('synchronous send failure');
{
  const fake = new FakeLink();
  fake.throwOnSend = true;
  let message = '';
  try { await captureBulk(asLink(fake), frame(0, Fn.GlobalDumpRequest, [0]), undefined, timing); } catch (e) { message = (e as Error).message; }
  check('send throw rejects capture', message === 'output exploded', message);
  check('send throw removes listener', fake.listeners.size === 0, String(fake.listeners.size));
}

console.log('library autodetect');
{
  const x50 = concat([x50BulkDump('global'), x50BulkDump('program'), x50BulkDump('combination')]);
  const libX50 = libraryFromSyx(x50);
  check('512-program file detects X50', libX50.device === 'X50' && libX50.counts.program === 512, `${libX50.device}/${libX50.counts.program}`);
  const micro = concat([bulkDump('global'), bulkDump('program'), bulkDump('combination')]);
  const libMicro = libraryFromSyx(micro);
  check('640-program file detects microX', libMicro.device === 'microX' && libMicro.counts.program === 640, `${libMicro.device}/${libMicro.counts.program}`);
  const combi = bulkDump('combination');
  const corrupt = combi.slice();
  corrupt[6] = (1 << 4) | 7; // valid frame, impossible combination bank
  const withBad = concat([bulkDump('global'), corrupt, bulkDump('drumkit')]);
  const libBad = libraryFromSyx(withBad);
  check('corrupt message skipped while neighbors load', libBad.skipped === 1 && libBad.counts.global === 1 && libBad.counts.drumkit === 40, `skipped=${libBad.skipped} counts=${JSON.stringify(libBad.counts)}`);
}

console.log('detect-device edge cases');
{
  check('extControl dump implies microX', detectDeviceFromMessages([bulkDump('extControl')]) === 'microX');
  const bankE = buildDump({ channel: 0, fn: Fn.ProgramDump, header: Uint8Array.from([0, (1 << 4) | 4, 0]), data: new Uint8Array(tableSize('program') * 128) });
  check('program bank E implies microX', detectDeviceFromMessages([bankE]) === 'microX');
  const allMicro = buildDump({ channel: 0, fn: Fn.AllDump, header: Uint8Array.from([1, 0]), data: new Uint8Array(0) });
  check('all-dump microX bit implies microX', detectDeviceFromMessages([allMicro]) === 'microX');
  check('unknown/default stays microX', detectDeviceFromMessages([frame(0, Fn.ModeAndState, [2, 0, 0])]) === 'microX');
}

console.log('device inquiry mapping');
{
  const inquiry = (member: number) => Uint8Array.from([0xf0, 0x7e, 0x00, 0x06, 0x02, 0x42, 0x7a, 0x00, member, 0x00, 1, 0, 0, 4, 0xf7]);
  check('member 0x09 is microX', parseDeviceInquiry(inquiry(0x09))?.model === 'microX');
  check('member 0x01 is X50', parseDeviceInquiry(inquiry(0x01))?.model === 'X50');
  check('member 0x05 is rejected', parseDeviceInquiry(inquiry(0x05)) === null);
}

console.log(failures ? `\n${failures} FAILURES` : '\nall backup integrity checks passed');
process.exit(failures ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(1); });
