/** Offline tests for OSC2-chain availability rules. Run: npx tsx tools/test-availability.ts */
import { readFileSync } from 'node:fs';
import { libraryFromSyx } from '../src/core/library';
import { programAvailability, oscillatorMode } from '../src/core/availability';

let failures = 0;
function ok(cond: boolean, label: string): void {
  if (cond) console.log(`ok - ${label}`);
  else { console.log(`NOT OK - ${label}`); failures++; }
}

const lib = libraryFromSyx(readFileSync('captures/microx-backup-web.syx'));
const programs = lib.patches.filter((p) => p.kind === 'program' && p.index != null);
const counts = [0, 0, 0];
for (const p of programs) counts[oscillatorMode(p.data)]!++;
console.log(`info - oscillator mode counts Single/Double/Drums: ${counts.join('/')}`);
ok(counts[0] === 69 && counts[1] === 535 && counts[2] === 36, 'capture mode census matches 69/535/36');

const b051 = programs.find((p) => p.index === 179);
ok(!!b051, 'B051 (program index 179) present in capture');
if (b051) {
  ok(oscillatorMode(b051.data) === 0, 'B051 is Single');
  const av = programAvailability(b051.data);
  ok(!av.osc2 && !av.filter2 && !av.amp2, 'B051: osc2/filter2/amp2 all unavailable');
  ok(av.reasons.filter2?.includes('Single') === true, 'B051: filter2 reason mentions Single');
}
const double = programs.find((p) => oscillatorMode(p.data) === 1);
ok(!!double, 'a Double program exists in the capture');
if (double) {
  const av = programAvailability(double.data);
  ok(av.osc2 && av.filter2 && av.amp2, 'Double program: full chain available');
  ok(av.reasons.osc2 === null, 'Double program: no reasons');
}
const drums = programs.find((p) => oscillatorMode(p.data) === 2);
if (drums) {
  const av = programAvailability(drums.data);
  ok(av.osc2 && !av.filter2 && av.amp2, 'Drums program: Filter 2 ghosted (hardware-verified), osc2/amp2 stay available');
}

console.log(failures ? `\n${failures} check(s) FAILED` : '\nall availability checks passed');
process.exit(failures ? 1 : 0);
