/**
 * capture.ts — hardware validation driver.
 * Runs sxprobe (CoreMIDI CLI) for each request, parses RX hex lines, feeds them into the
 * REAL core codec (src/core) and validates sizes/structure against the official spec tables.
 * Usage: npx tsx tools/hw/capture.ts [destSubstring] [srcSubstring]
 */
import { execFileSync } from 'node:child_process';
import { writeFileSync, mkdirSync } from 'node:fs';
import { parseDump, req, isDumpFn, Fn } from '../../src/core/sysex';
import { patchesFromDump, patchName, SLOT_COUNT, tableSize } from '../../src/core/model';
import { SPEC } from '../../src/core/spec';

const DEST = process.argv[2] ?? 'microX SOUND';
const SRC = process.argv[3] ?? 'microX';
const TOOL = new URL('../../tools/mac/sxprobe', import.meta.url).pathname;

const hexMsg = (bytes: number[] | Uint8Array) =>
  [...bytes].map((b) => b.toString(16).padStart(2, '0')).join(' ');

function probe(requests: Uint8Array[], quietSec = 2.5, maxSec = 30): Uint8Array[] {
  const args = [DEST, SRC, String(quietSec), ...requests.map((r) => hexMsg(r))];
  const out = execFileSync(TOOL, args, {
    timeout: (maxSec + 20) * 1000,
    env: { ...process.env, SXPROBE_MAXSEC: String(maxSec) },
    encoding: 'utf8',
  });
  const msgs: Uint8Array[] = [];
  for (const line of out.split('\n')) {
    if (!line.startsWith('RX ')) continue;
    msgs.push(Uint8Array.from(line.slice(3).trim().split(/\s+/).map((h) => parseInt(h, 16))));
  }
  return msgs;
}

let failures = 0;
const check = (label: string, ok: boolean, detail = '') => {
  console.log(`${ok ? '  ok ' : 'FAIL '} ${label}${detail ? ' — ' + detail : ''}`);
  if (!ok) failures++;
};

console.log('== mode & state ==');
{
  const msgs = probe([req.modeState(0)]);
  check('got a reply', msgs.length > 0, `${msgs.length} messages`);
  if (msgs[0]) {
    check('fn = ModeAndState (0x42)', msgs[0][4] === Fn.ModeAndState, `fn=0x${msgs[0][4]?.toString(16)}`);
    console.log('  raw:', hexMsg(msgs[0]));
    mkdirSync('captures', { recursive: true });
    writeFileSync('captures/mode-state.hex', hexMsg(msgs[0]));
  }
}

console.log('== current program (edit buffer) ==');
{
  const msgs = probe([req.currentProgram(0)]);
  const dump = msgs.find((m) => isDumpFn(m[4] ?? -1));
  check('got a dump reply', !!dump);
  if (dump) {
    writeFileSync('captures/current-program.syx.hex', hexMsg(dump));
    const d = parseDump(dump);
    check('kind = currentProgram', d.kind === 'currentProgram', d.kind);
    const expected = SPEC.tables.program.size;
    check(`internal size = ${expected}`, d.data.length === expected, `got ${d.data.length}`);
    const patches = patchesFromDump(d);
    check('decodes to 1 patch', patches.length === 1);
    if (patches[0]) console.log(`  patch name: “${patchName(patches[0])}”`);
  }
}

console.log('== one stored program per bank (A000, plus E000 if microX) ==');
{
  // kind 2 = one program, bank b, number pp
  const msgs = probe([req.program(0, 2, 0, 0), req.program(0, 2, 4, 0)]);
  const dumps = msgs.filter((m) => isDumpFn(m[4] ?? -1));
  check('two program dumps', dumps.length === 2, `got ${dumps.length}`);
  for (const [i, dump] of dumps.entries()) {
    const d = parseDump(dump);
    const patches = patchesFromDump(d);
    if (patches[0]) console.log(`  dump ${i}: “${patchName(patches[0])}” (${d.data.length} bytes)`);
  }
}

console.log(failures === 0 ? '\nALL CHECKS PASSED' : `\n${failures} FAILURES`);
process.exit(failures === 0 ? 0 : 1);
