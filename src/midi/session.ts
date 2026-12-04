/**
 * Backup session: full-memory capture using bulk per-kind dump requests.
 *
 * Hardware-validated on microX fw 1.0.0: the All-Data Dump Request (func 0F) gets NO reply,
 * but kind-0 bulk requests ("all programs", "all combinations", ...) each return the full set
 * as one large concatenated dump message. Web MIDI may deliver large messages in chunks,
 * so we reassemble by F0..F7 framing. The synth also needs several seconds before the first
 * byte of a big dump — timeouts must be generous.
 */
import { MidiLink } from './link';
import { req, splitSyx, parseDump } from '../core/sysex';
import { patchesFromDump } from '../core/model';

export class SysexAssembler {
  private buf: number[] = [];
  private inSysex = false;

  /** Feed raw MIDI bytes; returns every complete F0..F7 message completed by this chunk. */
  feed(data: Uint8Array): Uint8Array[] {
    const done: Uint8Array[] = [];
    for (const b of data) {
      if (b >= 0xf8) continue; // interleaved realtime bytes are legal inside SysEx; drop them
      if (b === 0xf0) {
        this.buf = [b];
        this.inSysex = true;
      } else if (this.inSysex) {
        this.buf.push(b);
        if (b === 0xf7) {
          done.push(Uint8Array.from(this.buf));
          this.buf = [];
          this.inSysex = false;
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
  state: 'waiting' | 'receiving' | 'done' | 'failed';
  error?: string;
}

export interface BackupResult {
  /** raw .syx file content: every captured dump message concatenated */
  syx: Uint8Array;
  counts: Record<string, number>;
}

const STEPS: { label: string; kind: string; build: (ch: number) => Uint8Array }[] = [
  { label: 'Global settings', kind: 'global', build: (ch) => req.global(ch) },
  { label: 'Programs (A–E)', kind: 'program', build: (ch) => req.program(ch, 0, 0, 0) },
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

/** Capture one bulk dump: send the request, collect messages until `quietMs` of silence. */
function captureBulk(link: MidiLink, request: Uint8Array, quietMs: number, firstByteMs: number): Promise<Uint8Array[]> {
  return new Promise((resolve, reject) => {
    const asm = new SysexAssembler();
    const msgs: Uint8Array[] = [];
    let gotAny = false;
    let quietTimer: ReturnType<typeof setTimeout> | null = null;
    const firstTimer = setTimeout(() => {
      if (!gotAny) {
        off();
        reject(new Error('no reply — synth silent'));
      }
    }, firstByteMs);
    const finish = () => {
      off();
      resolve(msgs);
    };
    const armQuiet = () => {
      if (quietTimer) clearTimeout(quietTimer);
      quietTimer = setTimeout(finish, quietMs);
    };
    const off = link.onMessage((data) => {
      for (const msg of asm.feed(data)) {
        gotAny = true;
        clearTimeout(firstTimer);
        msgs.push(msg);
        armQuiet();
      }
    });
    link.send(request);
  });
}

/**
 * Full backup. Reports per-step progress; tolerant of one dropped request per step
 * (hardware quirk: back-to-back bulk requests occasionally get ignored, so we retry once).
 */
export async function runBackup(
  link: MidiLink,
  channel: number,
  onProgress: (p: BackupStepProgress) => void,
): Promise<BackupResult> {
  const captured: Uint8Array[] = [];
  const counts: Record<string, number> = {};
  for (const [i, step] of STEPS.entries()) {
    const report = (state: BackupStepProgress['state'], objects = 0, bytes = 0, error?: string) =>
      onProgress({ step: step.label, index: i, totalSteps: STEPS.length, objects, bytes, state, error });
    report('waiting');
    let msgs: Uint8Array[] = [];
    let error: string | undefined;
    for (let attempt = 0; attempt < 2 && !msgs.length; attempt++) {
      if (attempt) await sleep(2500);
      try {
        msgs = await captureBulk(link, step.build(channel), 4000, 12000);
      } catch (e) {
        error = (e as Error).message;
      }
    }
    if (!msgs.length) {
      report('failed', 0, 0, error ?? 'no data');
      continue;
    }
    report('receiving');
    let objects = 0;
    let bytes = 0;
    try {
      for (const m of msgs.length === 1 ? splitSyx(msgs[0]) : msgs) {
        bytes += m.length;
        objects += patchesFromDump(parseDump(m)).length;
        captured.push(m);
      }
      counts[step.kind] = objects;
      report('done', objects, bytes);
    } catch (e) {
      report('failed', 0, bytes, (e as Error).message);
    }
    await sleep(1200); // let the synth breathe between bulk dumps
  }
  return { syx: concat(captured), counts };
}
