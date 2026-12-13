/**
 * Guarded write of whitelisted GLOBAL settings (persistent in the synth).
 * Protocol: hold wire → fresh read → baseline compare → write once → ACK check
 * → verify readback → restore on mismatch. Never mode-changes, never retries
 * the write itself (a duplicated write of persistent memory is worse than a
 * reported failure).
 */
import type { MidiLink } from './link';
import { requestReply } from './link';
import { req, parseFrame, Fn, parseDump } from '../core/sysex';
import { applyGlobalEdits, diffGlobal, buildGlobalWriteMessage, type GlobalEditKey } from '../core/globalEdit';

export type GlobalWriteResult =
  | { status: 'written'; readback: Uint8Array; previous: Uint8Array; previousMessage: Uint8Array }
  | { status: 'changed-on-synth'; fresh: Uint8Array }
  | { status: 'no-diff' }
  | { status: 'rejected'; reason: string }
  | { status: 'write-failed'; reason: string; previous: Uint8Array; previousMessage: Uint8Array }
  | { status: 'verify-failed'; restore: 'restored' | 'restore-failed'; previous: Uint8Array; previousMessage: Uint8Array };

export interface GlobalWriteOpts {
  backingUp?: boolean;
  timeoutMs?: number;
  /** invoked after the fresh-read/baseline/no-diff checks, right before the write is
   *  sent — return false to abort (used to trigger the pre-write backup download). */
  onBeforeWrite?: (freshMessage: Uint8Array) => boolean;
  /** hardware quirk: a 0x51 write sent immediately after a global dump transfer is
   *  silently dropped — wait at least this long after any dump/ACK before the next
   *  write or read. 600 ms default; hardware-verified minimum is ~400 ms. */
  settleMs?: number;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

const isGlobalDump = (msg: Uint8Array) => {
  try { return parseFrame(msg).fn === Fn.GlobalDump; } catch { return false; }
};
const ackType = (msg: Uint8Array): 'ack' | 'nak' | null => {
  try {
    const fn = parseFrame(msg).fn;
    if (fn === Fn.LoadCompleted) return 'ack';
    if (fn === Fn.LoadError || fn === Fn.FormatError) return 'nak';
  } catch { /* not a korg frame */ }
  return null;
};

/**
 * @param baselineBytes the internal 850 bytes the user reviewed/edited FROM —
 *        the write aborts if the synth's current bytes differ in ANY byte.
 */
export async function writeGlobal(
  link: MidiLink,
  channel: number,
  baselineBytes: Uint8Array,
  edits: Partial<Record<GlobalEditKey, number>>,
  opts: GlobalWriteOpts = {},
): Promise<GlobalWriteResult> {
  let next: Uint8Array;
  try {
    next = applyGlobalEdits(baselineBytes, edits);
  } catch (e) {
    return { status: 'rejected', reason: (e as Error).message };
  }
  return writeGlobalBytes(link, channel, baselineBytes, next, opts);
}

/**
 * Shared engine: fresh-read → baseline compare → optional pre-write hook →
 * single write → ACK → verify → one restore attempt. `next` is the full target
 * memory; callers are responsible for how it was produced (whitelist edits or
 * a synth-originated restore dump).
 */
export async function writeGlobalBytes(
  link: MidiLink,
  channel: number,
  baselineBytes: Uint8Array,
  next: Uint8Array,
  opts: GlobalWriteOpts = {},
): Promise<GlobalWriteResult> {
  const timeoutMs = opts.timeoutMs ?? 3000;
  const settleMs = opts.settleMs ?? 600;
  if (opts.backingUp) return { status: 'rejected', reason: 'A backup is running — wait for it to finish first.' };
  const release = link.hold();
  try {
    // fresh read — the baseline must still be what the user saw
    let freshMsg: Uint8Array;
    try {
      freshMsg = await requestReply(link, req.global(channel), isGlobalDump, timeoutMs, { retries: 1 });
    } catch {
      return { status: 'rejected', reason: 'Could not read the current GLOBAL memory from the synth.' };
    }
    const fresh = parseDump(freshMsg).data;
    if (fresh.length !== baselineBytes.length || fresh.some((b, i) => b !== baselineBytes[i])) {
      return { status: 'changed-on-synth', fresh };
    }
    if (next.length !== fresh.length) return { status: 'rejected', reason: 'target dump has the wrong length' };
    if (diffGlobal(fresh, next).length === 0 && fresh.every((b, i) => b === next[i])) return { status: 'no-diff' };
    if (opts.onBeforeWrite && !opts.onBeforeWrite(freshMsg)) {
      return { status: 'rejected', reason: 'Pre-write backup download could not be triggered — write aborted before anything was sent.' };
    }
    // hardware drops a write sent hot on the heels of the dump transfer — let the wire settle
    if (settleMs > 0) await sleep(settleMs);

    const previous = fresh.slice();
    const previousMessage = freshMsg.slice();

    // single write, no retries — an un-ACKed write may still have landed in persistent memory
    const writeMsg = buildGlobalWriteMessage(next, channel);
    let ack: 'ack' | 'nak' | null = null;
    try {
      const reply = await requestReply(link, writeMsg, (m) => ackType(m) != null, timeoutMs);
      ack = ackType(reply);
    } catch {
      return { status: 'write-failed', reason: 'No reply to the write — the synth may not have received it. Not retried by design; read the global memory again before retrying.', previous, previousMessage };
    }
    if (ack !== 'ack') {
      return { status: 'write-failed', reason: 'The synth rejected the write (NAK). Nothing was retried.', previous, previousMessage };
    }

    // verify byte-for-byte — settle again: the write ACK is itself wire traffic
    if (settleMs > 0) await sleep(settleMs);
    let readback: Uint8Array | null = null;
    try {
      readback = parseDump(await requestReply(link, req.global(channel), isGlobalDump, timeoutMs, { retries: 1 })).data;
    } catch { readback = null; }
    if (readback && readback.length === next.length && readback.every((b, i) => b === next[i])) {
      return { status: 'written', readback, previous, previousMessage };
    }

    // verification failed — try exactly ONE restore of the pre-write dump
    let restored = false;
    try {
      if (settleMs > 0) await sleep(settleMs);
      const restoreMsg = buildGlobalWriteMessage(previous, channel);
      const rAck = await requestReply(link, restoreMsg, (m) => ackType(m) != null, timeoutMs);
      if (ackType(rAck) === 'ack') {
        if (settleMs > 0) await sleep(settleMs);
        const rb2 = parseDump(await requestReply(link, req.global(channel), isGlobalDump, timeoutMs, { retries: 1 })).data;
        restored = rb2.length === previous.length && rb2.every((b, i) => b === previous[i]);
      }
    } catch { restored = false; }
    return { status: 'verify-failed', restore: restored ? 'restored' : 'restore-failed', previous, previousMessage };
  } finally {
    release();
  }
}
