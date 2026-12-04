/**
 * Backup session: requests the all-data dump and accumulates it.
 * The microX/X50 sends the whole memory as ONE big SysEx message (~1 MB, ~40 s over USB-MIDI);
 * Web MIDI may deliver it in several chunks — we reassemble by F0..F7 framing.
 */
import { MidiLink } from './link';

export class SysexAssembler {
  private buf: number[] = [];
  private inSysex = false;
  private completed: Uint8Array[] = [];

  feed(data: Uint8Array): Uint8Array[] {
    for (const b of data) {
      if (b >= 0xf8) continue; // realtime interleaves are legal; drop them
      if (b === 0xf0) {
        this.buf = [b];
        this.inSysex = true;
      } else if (this.inSysex) {
        this.buf.push(b);
        if (b === 0xf7) {
          this.completed.push(Uint8Array.from(this.buf));
          this.buf = [];
          this.inSysex = false;
        }
      }
    }
    const done = this.completed;
    this.completed = [];
    return done;
  }
}

export interface BackupProgress {
  bytes: number;
  done: boolean;
}

/** Request the all-data dump; reports progress as bytes accumulate. Resolves with the complete message. */
export function captureAllDump(
  link: MidiLink,
  request: Uint8Array,
  onProgress: (p: BackupProgress) => void,
  timeoutMs = 120_000,
): Promise<Uint8Array> {
  return new Promise((resolve, reject) => {
    const asm = new SysexAssembler();
    let bytes = 0;
    const timer = setTimeout(() => {
      off();
      reject(new Error('backup timed out — partial data only'));
    }, timeoutMs);
    const off = link.onMessage((data) => {
      for (const msg of asm.feed(data)) {
        if (msg.length > 5 && msg[4] === 0x50) {
          clearTimeout(timer);
          off();
          onProgress({ bytes: msg.length, done: true });
          resolve(msg);
          return;
        }
      }
      bytes += data.length;
      onProgress({ bytes, done: false });
    });
    link.send(request);
  });
}
