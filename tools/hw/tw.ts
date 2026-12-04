import { execFileSync } from 'node:child_process';
import { req, parseDump, parameterChange, modeChange, Mode } from '/Users/mbpm1/microx-editor/src/core/sysex';
const TOOL = '/Users/mbpm1/microx-editor/tools/mac/sxprobe';
const hexMsg = (b: Uint8Array) => [...b].map((x) => x.toString(16).padStart(2, '0')).join(' ');
const fromHex = (s: string) => Uint8Array.from(s.trim().split(/\s+/).map((h) => parseInt(h, 16)));
function probe(requests: Uint8Array[], quietSec = 2.0): Uint8Array[] {
  const out = execFileSync(TOOL, ['microX SOUND', 'microX', String(quietSec), ...requests.map(hexMsg)], {
    timeout: 30000, encoding: 'utf8', maxBuffer: 16 * 1024 * 1024, env: { ...process.env, SXPROBE_MAXSEC: '25' } });
  return out.split('\n').filter((l) => l.startsWith('RX ')).map((l) => fromHex(l.slice(3)));
}
function pan(): number {
  const r = probe([req.currentProgram(0)]);
  const d = r.find((m) => m.length > 5 && m[4] === 0x40);
  return parseDump(d!).data[36]!;
}
// single-session: write then immediately dump in the same MIDI session
const r = probe([modeChange(0, Mode.ProgEdit), parameterChange(0, Mode.ProgEdit, 0x1e, 0x02, 100), req.currentProgram(0)]);
const acks = r.filter((m) => m.length >= 5 && m[4] === 0x23).length;
const dump = r.find((m) => m.length > 5 && m[4] === 0x40);
console.log('acks:', acks, '| PAN in same-session dump:', dump ? parseDump(dump).data[36] : 'no dump');
console.log('independent re-read:', pan());
