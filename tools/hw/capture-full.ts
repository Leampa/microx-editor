/**
 * capture-full.ts — M2 validation: object dumps of every kind + the complete All-data backup.
 * Validates the microX All-dump layout (which unlike the X50 includes Ext.Control setups)
 * against real hardware and saves the backup as a .syx file in captures/.
 */
import { execFileSync } from 'node:child_process';
import { writeFileSync, mkdirSync } from 'node:fs';
import { parseDump, req, isDumpFn } from '../../src/core/sysex';
import { patchesFromDump, patchName, slotLabel, type Patch } from '../../src/core/model';
import { allSize } from '../../src/core/model';
import { SPEC } from '../../src/core/spec';

const DEST = process.argv[2] ?? 'microX SOUND';
const SRC = process.argv[3] ?? 'microX';
const TOOL = new URL('../../tools/mac/sxprobe', import.meta.url).pathname;

const hexMsg = (bytes: number[] | Uint8Array) =>
  [...bytes].map((b) => b.toString(16).padStart(2, '0')).join(' ');
const fromHex = (s: string) => Uint8Array.from(s.trim().split(/\s+/).map((h) => parseInt(h, 16)));

function probe(requests: Uint8Array[], quietSec = 2.5, maxSec = 30): Uint8Array[] {
  const args = [DEST, SRC, String(quietSec), ...requests.map((r) => hexMsg(r))];
  const out = execFileSync(TOOL, args, {
    timeout: (maxSec + 30) * 1000,
    env: { ...process.env, SXPROBE_MAXSEC: String(maxSec) },
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
  });
  const msgs: Uint8Array[] = [];
  for (const line of out.split('\n')) {
    if (!line.startsWith('RX ')) continue;
    msgs.push(fromHex(line.slice(3)));
  }
  return msgs;
}

let failures = 0;
const check = (label: string, ok: boolean, detail = '') => {
  console.log(`${ok ? '  ok ' : 'FAIL '} ${label}${detail ? ' — ' + detail : ''}`);
  if (!ok) failures++;
};

mkdirSync('captures', { recursive: true });

console.log('== single-object dumps of every kind ==');
const singles: [string, Uint8Array, number][] = [
  ['global', req.global(0), SPEC.tables.global.size],
  ['drumkit 0', req.drumkit(0, true, 0), SPEC.tables.drumkit.size],
  ['arp pattern 0', req.arpPattern(0, true, 0), SPEC.tables.arp_pattern.size],
  ['ext.control 0 (microX only)', req.extControl(0, true, 0), SPEC.tables.ext_control.size],
  ['combination A000', req.combination(0, 2, 0, 0), SPEC.tables.combination.size],
  ['multi 0', req.multi(0, true, 0), SPEC.tables.multi.size],
];
{
  const msgs = probe(singles.map((s) => s[1]), 3.0, 20);
  const dumps = msgs.filter((m) => isDumpFn(m[4] ?? -1));
  check('6 dump replies', dumps.length === 6, `got ${dumps.length}`);
  dumps.forEach((dump, i) => {
    const d = parseDump(dump);
    const [, , expected] = singles[i]!;
    check(`${singles[i]![0]}: ${expected} bytes`, d.data.length === expected, `got ${d.data.length}`);
  });
}

console.log('== complete all-data backup (the big one, ~1 MB over USB-MIDI) ==');
{
  const t0 = Date.now();
  const msgs = probe([req.all(0)], 4.0, 120);
  const secs = ((Date.now() - t0) / 1000).toFixed(1);
  const dump = msgs.find((m) => isDumpFn(m[4] ?? -1) && m[4] === 0x50);
  check('got all-data dump', !!dump, `${msgs.length} messages in ${secs}s`);
  if (dump) {
    writeFileSync('captures/all-backup.syx.hex', hexMsg(dump));
    const raw = Buffer.from(dump);
    writeFileSync('captures/all-backup.syx', raw);
    const d = parseDump(dump);
    check('device bit says microX', (d.header[0]! & 1) === 1, `header byte 0x${d.header[0]?.toString(16)}`);
    const need = allSize('microX');
    check(`internal size = microX layout (${need})`, d.data.length === need, `got ${d.data.length} in ${secs}s`);
    try {
      const patches = patchesFromDump(d);
      const byKind = new Map<string, number>();
      for (const p of patches) byKind.set(p.kind, (byKind.get(p.kind) ?? 0) + 1);
      console.log('  patches per kind:', Object.fromEntries(byKind));
      check('extControl present (microX layout)', byKind.get('extControl') === 64, `got ${byKind.get('extControl')}`);
      check('640 programs (bank E!)', byKind.get('program') === 640, `got ${byKind.get('program')}`);
      const named = patches.filter((p) => p.kind === 'program').slice(0, 5);
      for (const p of named) console.log(`  e.g. ${slotLabel(p.kind, p.index)} “${patchName(p)}”`);
    } catch (e) {
      check('splits into patches', false, (e as Error).message);
    }
  }
}

console.log(failures === 0 ? '\nALL M2 CHECKS PASSED' : `\n${failures} FAILURES`);
process.exit(failures === 0 ? 0 : 1);
