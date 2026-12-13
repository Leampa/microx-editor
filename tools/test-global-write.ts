/**
 * Offline validation of the guarded GLOBAL write protocol.
 * Run: npx tsx tools/test-global-write.ts
 */
import { readFileSync } from 'node:fs';
import { writeGlobal, type GlobalWriteResult } from '../src/midi/globalWrite';
import type { MidiLink } from '../src/midi/link';
import { splitSyx, parseDump, parseFrame, frame, Fn, req } from '../src/core/sysex';
import { applyGlobalEdits, diffGlobal, buildGlobalWriteMessage, readGlobalField } from '../src/core/globalEdit';

let failures = 0;
function check(name: string, cond: boolean, detail = '') {
  if (cond) console.log(`  ok  ${name}`);
  else { console.log(`FAIL  ${name} ${detail}`); failures++; }
}

// byte-exact rebuild of the real capture
const captureMsgs = splitSyx(readFileSync('captures/microx-backup-web.syx'));
const realGlobalMsg = captureMsgs.find((m) => { try { return parseFrame(m).fn === Fn.GlobalDump; } catch { return false; } })!;
const realGlobal = parseDump(realGlobalMsg);
const realChannel = parseFrame(realGlobalMsg).channel;

type WriteBehavior = 'ack-apply' | 'nak' | 'ignore' | 'timeout';
class FakeGlobalLink {
  listeners = new Set<(data: Uint8Array) => void>();
  sent: Uint8Array[] = [];
  state: Uint8Array;          // the synth's current persistent global memory
  writeBehavior: WriteBehavior = 'ack-apply';
  holds = 0;
  writes = 0;
  reads = 0;

  constructor(initial: Uint8Array) { this.state = initial.slice(); }

  sentAt: number[] = [];
  readReplyAt: number[] = [];
  ackAt: number[] = [];

  send(bytes: Uint8Array): void {
    this.sent.push(bytes.slice());
    this.sentAt.push(Date.now());
    let f;
    try { f = parseFrame(bytes); } catch { return; }
    if (f.fn === Fn.GlobalDumpRequest) {
      this.reads++;
      const msg = buildGlobalWriteMessage(this.state, realChannel);
      setTimeout(() => { this.readReplyAt.push(Date.now()); this.emit(msg); }, 1);
    } else if (f.fn === Fn.GlobalDump) {
      this.writes++;
      if (this.writeBehavior === 'timeout') return;
      if (this.writeBehavior === 'nak') {
        setTimeout(() => this.emit(frame(realChannel, Fn.LoadError, [0])), 1);
        return;
      }
      if (this.writeBehavior === 'ack-apply') {
        this.state = parseDump(bytes).data.slice();
      } // 'ignore': silently drop — verification will fail
      setTimeout(() => { this.ackAt.push(Date.now()); this.emit(frame(realChannel, Fn.LoadCompleted, [0])); }, 1);
    }
  }
  emit(chunk: Uint8Array) { for (const fn of [...this.listeners]) fn(chunk); }
  onMessage(fn: (data: Uint8Array) => void): () => void {
    this.listeners.add(fn);
    return () => { this.listeners.delete(fn); };
  }
  hold(): () => void {
    this.holds++;
    return () => { this.holds--; };
  }
  get isHeld() { return this.holds > 0; }
  lastRequestAt = 0;
  readonly lastRequestAtByFn = new Map<number, number>();
}
const asLink = (fake: FakeGlobalLink) => fake as unknown as MidiLink;
const writes51 = (fake: FakeGlobalLink) =>
  fake.sent.filter((m) => { try { return parseFrame(m).fn === Fn.GlobalDump; } catch { return false; } });

const base = realGlobal.data;
const timing = { timeoutMs: 500, settleMs: 40 };

async function main() {
console.log('byte-exact rebuild');
{
  const rebuilt = buildGlobalWriteMessage(base, realChannel);
  check('unmodified rebuild is byte-identical to the capture', rebuilt.length === realGlobalMsg.length && rebuilt.every((b, i) => b === realGlobalMsg[i]),
    `len ${rebuilt.length} vs ${realGlobalMsg.length}`);
}

console.log('whitelist edits hit only the intended bytes');
{
  const cases: [Partial<Record<string, number>>, Record<number, number>][] = [
    [{ masterTune: -30 }, { 0: 226 }],
    [{ masterTune: 30 }, { 0: 30 }],
    [{ keyTranspose: -12 }, { 1: 244 }],
    [{ keyTranspose: 5 }, { 1: 5 }],
    [{ velocityCurve: 0 }, { 2: 0 }],
    [{ velocityCurve: 7 }, { 2: 7 }],
    [{ footSwPolarity: 1 }, { 4: base[4]! | 0x01 }],
    [{ progAutoArp: 0 }, { 4: base[4]! & ~0x08 }],
    [{ combiAutoArp: 0 }, { 4: base[4]! & ~0x10 }],
    [{ octaveKeys: 0 }, { 4: base[4]! & ~0x20 }],
    [{ damperPolarity: 1 }, { 4: base[4]! | 0x02 }],
    [{ footSwAssign: 0x11 }, { 5: 0x11 }],
    [{ footPedalAssign: 0x10 }, { 6: 0x10 }],
  ];
  let allOk = true;
  for (const [edits, want] of cases) {
    const next = applyGlobalEdits(base, edits as never);
    const diffs: Record<number, number> = {};
    for (let i = 0; i < base.length; i++) if (next[i] !== base[i]) diffs[i] = next[i]!;
    if (JSON.stringify(diffs) !== JSON.stringify(want)) { allOk = false; console.log(`   mismatch for ${JSON.stringify(edits)}: got ${JSON.stringify(diffs)} want ${JSON.stringify(want)}`); }
  }
  check('13 edit cases touch exactly the expected byte/bits', allOk);
  const combined = applyGlobalEdits(base, { progAutoArp: 0, footSwPolarity: 1, keyTranspose: 2 });
  check('bit fields coexist in byte 4', (combined[4]! & 0x08) === 0 && (combined[4]! & 0x01) !== 0 && (combined[4]! & 0x30) === (base[4]! & 0x30));
  check('diffGlobal reports the three changes', diffGlobal(base, combined).length === 3);
}

console.log('validation');
{
  for (const bad of [
    () => applyGlobalEdits(base, { masterTune: 51 }),
    () => applyGlobalEdits(base, { masterTune: -51 }),
    () => applyGlobalEdits(base, { keyTranspose: 13 }),
    () => applyGlobalEdits(base, { velocityCurve: 8 }),
    () => applyGlobalEdits(base, { footSwAssign: 0x12 }),
    () => applyGlobalEdits(base, { footPedalAssign: 0x13 }),
    () => applyGlobalEdits(base, { footSwPolarity: 2 }),
    () => applyGlobalEdits(base, { evil: 1 } as never),
  ]) {
    try { bad(); check('RangeError thrown', false, 'no throw'); }
    catch (e) { if (!(e instanceof RangeError)) check('RangeError type', false, String(e)); }
  }
  check('8 out-of-range / non-whitelisted edits all throw RangeError', true);
}

console.log('happy path');
{
  const fake = new FakeGlobalLink(base);
  const result = await writeGlobal(asLink(fake), realChannel, base, { keyTranspose: 2, footSwAssign: 0x11 }, timing);
  check('status written', result.status === 'written', result.status);
  check('exactly one write sent', fake.writes === 1, `${fake.writes}`);
  check('reads: fresh + verify = 2', fake.reads === 2, `${fake.reads}`);
  const sent = writes51(fake)[0]!;
  const sentData = parseDump(sent).data;
  const diffs: number[] = [];
  for (let i = 0; i < base.length; i++) if (sentData[i] !== base[i]) diffs.push(i);
  check('write differs only at bytes 1 and 5', JSON.stringify(diffs) === JSON.stringify([1, 5]), diffs.join(','));
  check('synth state updated', readGlobalField(fake.state, 'keyTranspose') === 2 && readGlobalField(fake.state, 'footSwAssign') === 0x11);
  check('hold released', fake.holds === 0, `${fake.holds}`);
  if (result.status === 'written') check('previous message preserved', result.previousMessage.length === realGlobalMsg.length);
  // settle ordering: write goes out >= settleMs after the fresh-read reply; verify read after the ACK
  const writeIdx = fake.sent.findIndex((m) => { try { return parseFrame(m).fn === Fn.GlobalDump; } catch { return false; } });
  const tWrite = fake.sentAt[writeIdx]!;
  const tReadReply = fake.readReplyAt[0]!;
  check('write settled >= settleMs after fresh-read reply', tWrite - tReadReply >= 35, `${tWrite - tReadReply}ms`);
  const verifyIdx = fake.sent.findIndex((m, i) => i > writeIdx && (() => { try { return parseFrame(m).fn === Fn.GlobalDumpRequest; } catch { return false; } })());
  const tVerify = fake.sentAt[verifyIdx]!;
  check('verify read settled >= settleMs after write ACK', tVerify - fake.ackAt[0]! >= 35, `${tVerify - fake.ackAt[0]!}ms`);
}

console.log('baseline mismatch aborts before any write');
{
  const fake = new FakeGlobalLink(base);
  fake.state[1] = 9; // panel changed key transpose since the UI read
  const result = await writeGlobal(asLink(fake), realChannel, base, { keyTranspose: 2 }, timing);
  check('status changed-on-synth', result.status === 'changed-on-synth', result.status);
  check('zero writes sent', fake.writes === 0, `${fake.writes}`);
  check('hold released', fake.holds === 0);
  if (result.status === 'changed-on-synth') check('fresh bytes returned for reload', result.fresh[1] === 9);
}

console.log('NAK aborts without retry');
{
  const fake = new FakeGlobalLink(base);
  fake.writeBehavior = 'nak';
  const result = await writeGlobal(asLink(fake), realChannel, base, { keyTranspose: 2 }, timing);
  check('status write-failed', result.status === 'write-failed', result.status);
  check('exactly one write attempt', fake.writes === 1, `${fake.writes}`);
  check('synth memory untouched', fake.state.every((b, i) => b === base[i]));
  check('hold released', fake.holds === 0);
}

console.log('write timeout aborts without retry');
{
  const fake = new FakeGlobalLink(base);
  fake.writeBehavior = 'timeout';
  const result = await writeGlobal(asLink(fake), realChannel, base, { keyTranspose: 2 }, timing);
  check('status write-failed', result.status === 'write-failed', result.status);
  check('exactly one write attempt', fake.writes === 1, `${fake.writes}`);
  check('hold released', fake.holds === 0);
}

console.log('verify mismatch triggers one restore');
{
  const fake = new FakeGlobalLink(base);
  // first write silently ignored, restore write applies
  let writeCount = 0;
  const origSend = fake.send.bind(fake);
  fake.send = (bytes: Uint8Array) => {
    try {
      if (parseFrame(bytes).fn === Fn.GlobalDump) {
        writeCount++;
        fake.writeBehavior = writeCount === 1 ? 'ignore' : 'ack-apply';
      }
    } catch { /* not a frame */ }
    origSend(bytes);
  };
  const result = await writeGlobal(asLink(fake), realChannel, base, { keyTranspose: 2 }, timing) as GlobalWriteResult;
  check('status verify-failed', result.status === 'verify-failed', result.status);
  check('restore applied', result.status === 'verify-failed' && result.restore === 'restored');
  check('two writes total (write + restore)', fake.writes === 2, `${fake.writes}`);
  check('synth memory restored to original', fake.state.every((b, i) => b === base[i]));
  check('hold released', fake.holds === 0);
}

console.log('no-op edits refused');
{
  const fake = new FakeGlobalLink(base);
  const result = await writeGlobal(asLink(fake), realChannel, base, { keyTranspose: readGlobalField(base, 'keyTranspose') }, timing);
  check('status no-diff', result.status === 'no-diff', result.status);
  check('zero writes sent', fake.writes === 0);
}

console.log('backup running refused without touching the wire');
{
  const fake = new FakeGlobalLink(base);
  const result = await writeGlobal(asLink(fake), realChannel, base, { keyTranspose: 2 }, { ...timing, backingUp: true });
  check('status rejected', result.status === 'rejected', result.status);
  check('nothing sent at all', fake.sent.length === 0, `${fake.sent.length}`);
}

console.log('request helper matches what the backup uses');
{
  check('req.global frame is fn 0x0e', req.global(realChannel)[4] === Fn.GlobalDumpRequest);
}

if (failures) { console.error(`${failures} FAILURES`); process.exit(1); }
console.log('all global-write checks passed');
}
await main();
