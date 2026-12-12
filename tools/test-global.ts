/** Offline tests for the GLOBAL dump decoder. Run: npx tsx tools/test-global.ts */
import { readFileSync } from 'node:fs';
import { libraryFromSyx } from '../src/core/library';
import { decodeGlobal } from '../src/core/globalView';

let failures = 0;
function ok(cond: boolean, label: string): void {
  if (cond) console.log(`ok - ${label}`);
  else { console.log(`NOT OK - ${label}`); failures++; }
}

const lib = libraryFromSyx(readFileSync('captures/microx-backup-web.syx'));
const g = lib.patches.find((p) => p.kind === 'global');
ok(!!g && g.data.length === 850, 'capture holds an 850-byte global patch');
if (g) {
  const v = decodeGlobal(g.data);
  ok(v.masterTune === 0 && Math.abs(v.masterTuneHz - 440) < 0.001, `master tune 0 cents = 440 Hz (got ${v.masterTune}, ${v.masterTuneHz.toFixed(2)})`);
  ok(v.keyTranspose === 0, 'key transpose 0');
  ok(v.velocityCurve === 4, `velocity curve 4 (Normal) (got ${v.velocityCurve})`);
  ok(v.progAutoArp && v.combiAutoArp && v.octaveKeys, 'auto arp ×2 + octave keys on (bitfield 0x38)');
  ok(!v.convertPosition || v.convertPosition === 'PreMIDI', `convert position PreMIDI (got ${v.convertPosition})`);
  ok(v.multiMode === 'for Ext-Seq', `multi mode decoded (got ${v.multiMode})`);
  ok(v.footSwAssignName === 'OFF' && v.footPedalAssignName === 'OFF', 'foot assign names decode (OFF/OFF)');
  ok(v.userScaleOctave.length === 12 && v.userScaleOctave.every((x) => x === 0), 'octave user scale: 12 zero offsets');
  ok(v.userScaleAllNotes.length === 128 && v.userScaleAllNotes.every((x) => x === 0), 'all-notes user scale: 128 zero offsets');
  ok(v.programCategoryNames.length === 16 && v.programCategoryNames[0] === 'Keyboard' && v.programCategoryNames[5] === 'Brass', 'program category names match factory stock');
  ok(v.combinationCategoryNames.length === 16 && v.combinationCategoryNames[2]?.startsWith('Bell/Mallet'), 'combi category names match factory stock');
  // round-trip sanity of the ASCII trim
  ok(!v.programCategoryNames.some((n) => n.length > 16), 'category names trimmed to <=16 chars');
}
// bit-level decode coverage with synthetic data
{
  const d = new Uint8Array(850);
  d[0] = 0xce; // -50
  d[1] = 0x0c; // +12
  d[4] = 0x01 | 0x02 | 0x04 | 0x40;
  d[5] = 0x11; d[6] = 0x12;
  const v = decodeGlobal(d);
  ok(v.masterTune === -50 && v.masterTuneHz < 440, 'synthetic: master tune −50 cents lowers Hz');
  ok(v.keyTranspose === 12, 'synthetic: transpose +12');
  ok(v.footSwPolarity === '+' && v.damperPolarity === '+', 'synthetic: polarities +');
  ok(v.convertPosition === 'PostMIDI' && v.multiMode === 'for Master', 'synthetic: PostMIDI/for Master');
  ok(v.footSwAssignName === 'TAP TEMPO' && v.footPedalAssignName === 'KNOB 4', 'synthetic: foot assign endpoints named');
}

console.log(failures ? `\n${failures} check(s) FAILED` : '\nall global-decoder checks passed');
process.exit(failures ? 1 : 0);
