/** Hardware validation of PARAMETER CHANGE (func 41): write PAN, re-read edit buffer, compare byte 36. */
import { execFileSync } from 'node:child_process';
import { req, parseDump, parameterChange, Mode } from '../../src/core/sysex';

const TOOL = new URL('../../tools/mac/sxprobe', import.meta.url).pathname;
const hexMsg = (b: Uint8Array) => [...b].map((x) => x.toString(16).padStart(2, '0')).join(' ');
const fromHex = (s: string) => Uint8Array.from(s.trim().split(/\s+/).map((h) => parseInt(h, 16)));

function probe(requests: Uint8Array[], quietSec = 2.5): Uint8Array[] {
  const out = execFileSync(TOOL, ['microX SOUND', 'microX', String(quietSec), ...requests.map(hexMsg)], {
    timeout: 30000, encoding: 'utf8', maxBuffer: 16 * 1024 * 1024,
    env: { ...process.env, SXPROBE_MAXSEC: '25' },
  });
  return out.split('\n').filter((l) => l.startsWith('RX ')).map((l) => fromHex(l.slice(3)));
}

const PAN_BYTE = 36;
function dumpPan(): number {
  const replies = probe([req.currentProgram(0)]);
  const dump = replies.find((m) => m.length > 5 && m[4] === 0x40);
  if (!dump) throw new Error('no edit buffer dump');
  return parseDump(dump).data[PAN_BYTE]!;
}

// KEY FINDING: parameter changes are NAC'd unless the synth is in the matching EDIT mode
import { modeChange } from '../../src/core/sysex';
probe([modeChange(0, Mode.ProgEdit)]);
console.log('switched to ProgEdit mode');

const before = dumpPan();
console.log(`PAN before: ${before}`);

for (const mode of [Mode.ProgEdit] as const) {
  const target = before === 0 ? 100 : 0;
  // TABLE 1 lists PAN as hex 1E,02. 0x30 was a stale harness typo (decimal 48),
  // which the synth correctly rejects as non-existent.
  probe([parameterChange(0, mode, 0x1e, 0x02, target)]);
  const after = dumpPan();
  console.log(`mode ${mode === Mode.ProgEdit ? 'ProgEdit' : 'ProgPlay'}: wrote ${target}, read back ${after} — ${after === target ? 'WRITE CONFIRMED ✓' : 'no effect'}`);
  if (after === target) {
    // restore original value in the same mode
    probe([parameterChange(0, mode, 0x1e, 0x02, before)]);
    console.log(`restored to ${before}: readback ${dumpPan()}`);
    break;
  }
}
