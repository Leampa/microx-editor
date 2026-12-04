import { execFileSync } from 'node:child_process';
import { req, parseDump, parameterChange, modeChange, Mode } from '/Users/mbpm1/microx-editor/src/core/sysex';
const TOOL = '/Users/mbpm1/microx-editor/tools/mac/sxprobe';
const hexMsg = (b: Uint8Array) => [...b].map((x) => x.toString(16).padStart(2, '0')).join(' ');
const fromHex = (s: string) => Uint8Array.from(s.trim().split(/\s+/).map((h) => parseInt(h, 16)));
function probe(requests: Uint8Array[]): Uint8Array[] {
  const out = execFileSync(TOOL, ['microX SOUND', 'microX', '2.0', ...requests.map(hexMsg)], {
    timeout: 30000, encoding: 'utf8', maxBuffer: 16 * 1024 * 1024, env: { ...process.env, SXPROBE_MAXSEC: '25' } });
  return out.split('\n').filter((l) => l.startsWith('RX ')).map((l) => fromHex(l.slice(3)));
}
const r = probe([
  modeChange(0, Mode.ProgEdit),
  parameterChange(0, Mode.ProgEdit, 0x07, 0x00, 0),   // cutoff -> 0
  req.currentProgram(0),
]);
const dump = r.find((m) => m.length > 5 && m[4] === 0x40)!;
console.log('cutoff byte after write 0:', parseDump(dump).data[198], '| nacs:', r.filter((m) => m[4] === 0x24).length, 'acks:', r.filter((m) => m[4] === 0x23).length);
const r2 = probe([parameterChange(0, Mode.ProgEdit, 0x07, 0x00, 99), req.currentProgram(0)]);
const dump2 = r2.find((m) => m.length > 5 && m[4] === 0x40)!;
console.log('cutoff byte after write 99:', parseDump(dump2).data[198]);
