/**
 * backup-full.ts — full microX backup via bulk kind-0 dump requests.
 * Hardware finding: microX firmware 1.0.0 does NOT answer the All-Data Dump Request (0F);
 * bulk per-kind requests work and cover the entire memory. Output: captures/microx-backup-<date>.syx
 */
import { execFileSync } from 'node:child_process';
import { writeFileSync, mkdirSync } from 'node:fs';
import { splitSyx, parseDump, req } from '../../src/core/sysex';
import { patchesFromDump, patchName, slotCount } from '../../src/core/model';

const DEST = 'microX SOUND';
const SRC = 'microX';
const TOOL = new URL('../../tools/mac/sxprobe', import.meta.url).pathname;

const hexMsg = (bytes: Uint8Array) => [...bytes].map((b) => b.toString(16).padStart(2, '0')).join(' ');
const fromHex = (s: string) => Uint8Array.from(s.trim().split(/\s+/).map((h) => parseInt(h, 16)));

function probe(request: Uint8Array, quietSec = 4, maxSec = 150): Uint8Array[] {
  const out = execFileSync(TOOL, [DEST, SRC, String(quietSec), hexMsg(request)], {
    timeout: (maxSec + 30) * 1000,
    env: { ...process.env, SXPROBE_MAXSEC: String(maxSec) },
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
  });
  return out.split('\n').filter((l) => l.startsWith('RX ')).map((l) => fromHex(l.slice(3)));
}

mkdirSync('captures', { recursive: true });
const ch = 0;
const steps: [string, Uint8Array][] = [
  ['global', req.global(ch)],
  ['programs (all)', req.program(ch, 0, 0, 0)],
  ['combinations (all)', req.combination(ch, 0, 0, 0)],
  ['multis (all)', req.multi(ch, false, 0)],
  ['drumkits (all)', req.drumkit(ch, false, 0)],
  ['arp patterns (all)', req.arpPattern(ch, false, 0)],
  ['ext.control (all)', req.extControl(ch, false, 0)],
];

const all: number[] = [];
let failures = 0;
for (const [label, request] of steps) {
  const t0 = Date.now();
  process.stdout.write(`requesting ${label}... `);
  const replies = probe(request);
  const stream = replies.length === 1 ? replies[0] : concatBytes(replies);
  const msgs = splitSyx(stream);
  let parsed = 0;
  let bytes = 0;
  let detail = '';
  try {
    for (const m of msgs) {
      bytes += m.length;
      const d = parseDump(m);
      const patches = patchesFromDump(d);
      parsed += patches.length;
      if (!detail && patches.length) detail = `e.g. "${patchName(patches[0])}"`;
    }
    for (const m of msgs) all.push(...m);
    console.log(`ok — ${msgs.length} msg, ${bytes} bytes, ${parsed} objects, ${((Date.now() - t0) / 1000).toFixed(1)}s ${detail}`);
  } catch (e) {
    failures++;
    console.log(`FAIL — ${msgs.length} msgs but parse error: ${(e as Error).message}`);
  }
}

function concatBytes(arr: Uint8Array[]): Uint8Array {
  const total = arr.reduce((n, a) => n + a.length, 0);
  const out = new Uint8Array(total);
  let off = 0;
  for (const a of arr) { out.set(a, off); off += a.length; }
  return out;
}

if (all.length) {
  const file = `captures/microx-backup-${new Date().toISOString().slice(0, 10)}.syx`;
  writeFileSync(file, Uint8Array.from(all));
  console.log(`\nbackup written: ${file} (${all.length} bytes)`);
}
console.log(failures ? `${failures} FAILURES` : 'BACKUP COMPLETE — all kinds captured');
