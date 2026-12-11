/**
 * Backup session: full-memory capture using bulk per-kind dump requests.
 *
 * Hardware-validated on microX fw 1.0.0: the All-Data Dump Request (func 0F) gets NO reply,
 * but kind-0 bulk requests ("all programs", "all combinations", ...) each return the full set
 * as one large concatenated dump message. Web MIDI may deliver large messages in chunks,
 * so we reassemble by F0..F7 framing. Timing is byte-based: large dumps can take far longer
 * than the first-message timeout once bytes are flowing.
 */
import { MidiLink } from './link';
import { req, splitSyx, parseDump, parseFrame, isDumpFn } from '../core/sysex';
import { patchesFromDump, slotCount, tableSize, type PatchKind } from '../core/model';
import { GEOMETRY, type DeviceModel } from '../core/device';

export class SysexAssembler {
  private buf: number[] = [];
  private sysexOpen = false;

  get pendingBytes(): number { return this.buf.length; }
  get inSysex(): boolean { return this.sysexOpen; }

  /** Feed raw MIDI bytes; returns every complete F0..F7 message completed by this chunk. */
  feed(data: Uint8Array): Uint8Array[] {
    const done: Uint8Array[] = [];
    for (const b of data) {
      if (b >= 0xf8) continue; // interleaved realtime bytes are legal inside SysEx; drop them
      if (b === 0xf0) {
        this.buf = [b];
        this.sysexOpen = true;
      } else if (this.sysexOpen) {
        this.buf.push(b);
        if (b === 0xf7) {
          done.push(Uint8Array.from(this.buf));
          this.buf = [];
          this.sysexOpen = false;
        }
      }
    }
    return done;
  }
}

export interface BackupStepProgress {
  step: string;
  index: number;
  totalSteps: number;
  objects: number;
  bytes: number;
  state: 'waiting' | 'receiving' | 'done' | 'partial' | 'failed';
  error?: string;
}

export interface BackupResult {
  /** raw .syx file content: every captured dump message concatenated */
  syx: Uint8Array;
  counts: Record<string, number>;
  complete: boolean;
  problems: string[];
}

export interface BackupTiming {
  quietMs: number;
  firstByteMs: number;
  stallMs: number;
  retryDelayMs: number;
  breatheMs: number;
}

export interface BackupOptions {
  device: DeviceModel;
  signal?: AbortSignal;
  timing?: Partial<BackupTiming>;
}

const DEFAULT_TIMING: BackupTiming = {
  quietMs: 4000,
  firstByteMs: 12000,
  stallMs: 6000,
  retryDelayMs: 2500,
  breatheMs: 1200,
};

const STEPS: { label: string; kind: PatchKind; build: (ch: number) => Uint8Array }[] = [
  { label: 'Global settings', kind: 'global', build: (ch) => req.global(ch) },
  { label: 'Programs', kind: 'program', build: (ch) => req.program(ch, 0, 0, 0) },
  { label: 'Combinations', kind: 'combination', build: (ch) => req.combination(ch, 0, 0, 0) },
  { label: 'Multis', kind: 'multi', build: (ch) => req.multi(ch, false, 0) },
  { label: 'Drum kits', kind: 'drumkit', build: (ch) => req.drumkit(ch, false, 0) },
  { label: 'Arpeggio patterns', kind: 'arpPattern', build: (ch) => req.arpPattern(ch, false, 0) },
  { label: 'Ext. control setups', kind: 'extControl', build: (ch) => req.extControl(ch, false, 0) },
];

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function concat(arr: Uint8Array[]): Uint8Array {
  const total = arr.reduce((n, a) => n + a.length, 0);
  const out = new Uint8Array(total);
  let off = 0;
  for (const a of arr) { out.set(a, off); off += a.length; }
  return out;
}

function dumpMessage(msg: Uint8Array): boolean {
  try {
    return isDumpFn(parseFrame(msg).fn);
  } catch {
    return false;
  }
}

/**
 * Capture one bulk dump. Byte activity — not completed messages — drives every timeout;
 * foreign/non-dump SysEx is ignored, and a trailing partial frame is never dropped silently.
 */
export function captureBulk(
  link: MidiLink,
  request: Uint8Array,
  accept: (msg: Uint8Array) => boolean = dumpMessage,
  timing: Partial<Pick<BackupTiming, 'quietMs' | 'firstByteMs' | 'stallMs'>> = {},
  signal?: AbortSignal,
): Promise<Uint8Array[]> {
  const quietMs = timing.quietMs ?? DEFAULT_TIMING.quietMs;
  const firstByteMs = timing.firstByteMs ?? DEFAULT_TIMING.firstByteMs;
  const stallMs = timing.stallMs ?? DEFAULT_TIMING.stallMs;
  return new Promise((resolve, reject) => {
    const asm = new SysexAssembler();
    const msgs: Uint8Array[] = [];
    let sawByte = false;
    let settled = false;
    let quietTimer: ReturnType<typeof setTimeout> | null = null;
    let stallTimer: ReturnType<typeof setTimeout> | null = null;
    let off = () => undefined as void;

    const cleanup = () => {
      clearTimeout(firstTimer);
      if (quietTimer) clearTimeout(quietTimer);
      if (stallTimer) clearTimeout(stallTimer);
      signal?.removeEventListener('abort', onCancel);
      off();
    };
    const fail = (error: Error) => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(error);
    };
    const finish = () => {
      if (settled) return;
      if (asm.inSysex || asm.pendingBytes > 0) {
        fail(new Error('dump stalled — truncated transfer'));
        return;
      }
      settled = true;
      cleanup();
      resolve(msgs);
    };
    const onCancel = () => fail(new Error('cancelled'));
    const armStall = () => {
      if (stallTimer) clearTimeout(stallTimer);
      stallTimer = setTimeout(() => {
        if (asm.inSysex || asm.pendingBytes > 0) fail(new Error('dump stalled — truncated transfer'));
        else if (!msgs.length) fail(new Error('no dump — only unrelated MIDI traffic'));
      }, stallMs);
    };
    const armQuiet = () => {
      if (!msgs.length) return;
      if (quietTimer) clearTimeout(quietTimer);
      quietTimer = setTimeout(finish, quietMs);
    };
    const firstTimer = setTimeout(() => {
      if (!sawByte) fail(new Error('no reply — synth silent'));
    }, firstByteMs);

    off = link.onMessage((data) => {
      if (settled || data.length === 0) return;
      // realtime bytes (notably the microX's continuous MIDI clock) are transport noise,
      // not dump activity; counting them would make the quiet detector unreachable
      if (!data.some((b) => b < 0xf8)) return;
      sawByte = true;
      clearTimeout(firstTimer);
      armStall();
      for (const msg of asm.feed(data)) {
        if (accept(msg)) {
          msgs.push(msg);
        }
      }
      if (msgs.length) armQuiet();
    });
    signal?.addEventListener('abort', onCancel, { once: true });
    if (signal?.aborted) {
      onCancel();
      return;
    }
    try {
      link.send(request);
    } catch (e) {
      fail(e instanceof Error ? e : new Error(String(e)));
    }
  });
}

interface StepCapture {
  msgs: Uint8Array[];
  objects: number;
  bytes: number;
  skipped: number;
}

function countObjects(msg: Uint8Array, kind: PatchKind, device: DeviceModel): number {
  const dump = parseDump(msg);
  if (dump.kind !== kind) throw new Error(`unexpected ${dump.kind} dump`);
  try {
    return patchesFromDump(dump, device).length;
  } catch (e) {
    // an under-count is recoverable as a partial backup if the payload is still slot-aligned;
    // malformed bank/single-object headers are not given that benefit
    const allShape = kind === 'global'
      || (kind === 'program' || kind === 'combination' ? ((dump.header[1]! >> 4) & 3) === 0
        : kind === 'arpPattern' ? (dump.header[0]! & 0x40) === 0
        : dump.header[0] === 0);
    if (allShape && dump.data.length > 0 && dump.data.length % tableSize(kind) === 0) return dump.data.length / tableSize(kind);
    throw e;
  }
}

function parseStepMessages(rawMsgs: Uint8Array[], kind: PatchKind, device: DeviceModel): StepCapture {
  const msgs: Uint8Array[] = [];
  let objects = 0;
  let bytes = 0;
  let skipped = 0;
  for (const raw of rawMsgs) {
    for (const msg of splitSyx(raw)) {
      bytes += msg.length;
      try {
        objects += countObjects(msg, kind, device);
        msgs.push(msg);
      } catch {
        skipped++;
      }
    }
  }
  return { msgs, objects, bytes, skipped };
}

/**
 * Full backup. Reports per-step progress; tolerant of one dropped/truncated request per step.
 * Short object counts are retried once and then preserved as partial data instead of disappearing.
 */
export async function runBackup(
  link: MidiLink,
  channel: number,
  onProgress: (p: BackupStepProgress) => void,
  opts: BackupOptions,
): Promise<BackupResult> {
  const timing = { ...DEFAULT_TIMING, ...opts.timing };
  const geometry = GEOMETRY[opts.device];
  const steps = STEPS.filter((s) => s.kind !== 'extControl' || geometry.hasExtControl);
  const captured: Uint8Array[] = [];
  const counts: Record<string, number> = {};
  const problems: string[] = [];

  for (const [i, step] of steps.entries()) {
    if (opts.signal?.aborted) throw new Error('cancelled');
    const expected = slotCount(step.kind, opts.device);
    const report = (state: BackupStepProgress['state'], objects = 0, bytes = 0, error?: string) =>
      onProgress({ step: step.label, index: i, totalSteps: steps.length, objects, bytes, state, error });
    report('waiting');
    let best: StepCapture | null = null;
    let lastError = 'no data';
    let cancelled: Error | null = null;

    for (let attempt = 0; attempt < 2; attempt++) {
      if (opts.signal?.aborted) {
        cancelled = new Error('cancelled');
        break;
      }
      if (attempt) await sleep(timing.retryDelayMs);
      try {
        const raw = await captureBulk(link, step.build(channel), dumpMessage, timing, opts.signal);
        report('receiving');
        const parsed = parseStepMessages(raw, step.kind, opts.device);
        if (!best || Math.abs(parsed.objects - expected) < Math.abs(best.objects - expected)) best = parsed;
        if (parsed.objects === expected) break;
        lastError = `got ${parsed.objects} of ${expected}`;
      } catch (e) {
        if ((e as Error).message === 'cancelled') {
          cancelled = e as Error;
          break;
        }
        lastError = (e as Error).message;
      }
    }
    if (cancelled) throw cancelled;

    if (best && best.objects > 0) {
      captured.push(...best.msgs);
      counts[step.kind] = best.objects;
      if (best.objects === expected) {
        report('done', best.objects, best.bytes);
      } else {
        const problem = `got ${best.objects} of ${expected}`;
        problems.push(`${step.label}: ${problem}`);
        report('partial', best.objects, best.bytes, problem);
      }
    } else {
      problems.push(`${step.label}: ${lastError}`);
      report('failed', 0, best?.bytes ?? 0, lastError);
    }
    await sleep(timing.breatheMs);
  }
  return { syx: concat(captured), counts, complete: problems.length === 0, problems };
}
