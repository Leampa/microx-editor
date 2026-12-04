import { readFileSync } from 'node:fs';
import { splitSyx, parseDump } from '../../src/core/sysex';
import { patchName, patchesFromDump } from '../../src/core/model';

const line = readFileSync('/tmp/allprogs.log', 'utf8').split('\n').find((l) => l.startsWith('RX '))!;
const bytes = Uint8Array.from(line.slice(3).trim().split(/\s+/).map((h) => parseInt(h, 16)));
console.log('total bytes:', bytes.length);
const msgs = splitSyx(bytes);
console.log('messages:', msgs.length);
const sizes = new Map<number, number>();
let bad = 0;
const names: string[] = [];
for (const m of msgs) {
  sizes.set(m.length, (sizes.get(m.length) ?? 0) + 1);
  try {
    const d = parseDump(m);
    if (d.kind !== 'program') bad++;
    else if (names.length < 3 || names.length >= 637) names.push(patchName(patchesFromDump(d)[0]));
  } catch { bad++; }
}
console.log('size histogram:', [...sizes.entries()]);
console.log('unparseable/non-program:', bad);
console.log('first names:', names.slice(0, 3), 'last names:', names.slice(-3));
