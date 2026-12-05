/**
 * backup-full.ts — full microX backup via bulk kind-0 dump requests.
 * Hardware finding: microX firmware 1.0.0 does NOT answer the All-Data Dump Request (0F);
 * bulk per-kind requests work and cover the entire memory. Output: captures/microx-backup-<date>.syx
 */
import { execFileSync } from 'node:child_process';
import { writeFileSync, mkdirSync } from 'node:fs';
import { splitSyx, parseDump, req, isDumpFn, type DumpKind } from '../../src/core/sysex';
import { patchesFromDump, patchName, slotCount } from '../../src/core/model';

const DEST = 'microX SOUND';
const SRC = 'microX';
const TOOL = new URL('../../tools/mac/sxprobe', import.meta.url).pathname;

const hexMsg = (bytes: Uint8Array) => [...bytes].map((b) => b.toString(16).padStart(2, '0')).join(' ');
const fromHex = (s: string) => Uint8Array.from(s.trim().split(/\s+/).map((h) => parseInt(h, 16)));
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function probe(request: Uint8Array, quietSec = 8, maxSec = 150): Uint8Array[] {
  const out = execFileSync(TOOL, [DEST, SRC, String(quietSec), hexMsg(request)], {
    timeout: (maxSec + 30) * 1000,
    env: { ...process.env, SXPROBE_MAXSEC: String(maxSec) },
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
  });
  return out.split('\n').filter((l) => l.startsWith('RX ')).map((l) => fromHex(l.slice(3)));
}

function concatBytes(arr: Uint8Array[]): Uint8Array {
  const total = arr.reduce((n, a) => n + a.length, 0);
  const out = new Uint8Array(total);
  let off = 0;
  for (const a of arr) { out.set(a, off); off += a.length; }
  return out;
}

async function main() {
  mkdirSync('captures', { recursive: true });
  const ch = 0;
  const steps: [string, DumpKind | null, Uint8Array][] = [
    ['global', null, req.global(ch)],
    ['programs (all)', 'program', req.program(ch, 0, 0, 0)],
    ['combinations (all)', 'combination', req.combination(ch, 0, 0, 0)],
    ['multis (all)', 'multi', req.multi(ch, false, 0)],
    ['drumkits (all)', 'drumkit', req.drumkit(ch, false, 0)],
    ['arp patterns (all)', 'arpPattern', req.arpPattern(ch, false, 0)],
    ['ext.control (all)', 'extControl', req.extControl(ch, false, 0)],
  ];

  const captured: Uint8Array[] = [];
  let failures = 0;
  for (const [label, kind, request] of steps) {
    const t0 = Date.now();
    process.stdout.write(`requesting ${label}... `);
    let replies = probe(request);
    if (!replies.length) {
      // hardware quirk: rapid-fire bulk requests can be dropped — back off and retry once
      await sleep(3000);
      replies = probe(request);
    }
    const stream = concatBytes(replies);
    const msgs = splitSyx(stream);
    try {
      let parsed = 0;
      let bytes = 0;
      let detail = '';
      const dumpMsgs = msgs.filter((m) => isDumpFn(m[4] ?? -1));
      for (const m of dumpMsgs) {
        bytes += m.length;
        const d = parseDump(m);
        const patches = patchesFromDump(d);
        parsed += patches.length;
        if (!detail && patches.length) detail = `e.g. "${patchName(patches[0])}"`;
        captured.push(m);
      }
      const expected = kind ? slotCount(kind, 'microX') : null;
      const countNote = expected != null ? ` (expected ${expected}${parsed === expected ? ' ✓' : ' ✗'})` : '';
      console.log(`ok — ${msgs.length} msg, ${bytes} bytes, ${parsed} objects${countNote}, ${((Date.now() - t0) / 1000).toFixed(1)}s ${detail}`);
      if (expected != null && parsed !== expected) failures++;
    } catch (e) {
      failures++;
      console.log(`FAIL — ${msgs.length} msgs, parse error: ${(e as Error).message}`);
    }
    await sleep(1500); // let the synth breathe between bulk dumps
  }

  if (captured.length) {
    const file = `captures/microx-backup-${new Date().toISOString().slice(0, 10)}.syx`;
    writeFileSync(file, concatBytes(captured));
    console.log(`\nbackup written: ${file} (${captured.reduce((n, m) => n + m.length, 0)} bytes, ${captured.length} messages)`);
  }
  console.log(failures ? `${failures} FAILURES` : 'BACKUP COMPLETE — all kinds captured and validated');
  process.exit(failures ? 1 : 0);
}
main();
