/**
 * Offline validation of the arp-pattern core (src/core/arp.ts) against the real backup.
 * Run from the repo root:  npx tsx tools/test-arp.ts
 *
 * Verifies: exactly 251 arp patterns, 320-byte data each, encode(decode(x)) byte equality
 * for every one of them (including reserved bytes 18-19 and undocumented bits), explicit
 * errors on bad input sizes, and that typed edits preserve every unrelated byte.
 * Prints compact musical stats about the factory patterns.
 */
import { readFileSync } from 'node:fs';
import { libraryFromSyx } from '../src/core/library';
import { patchName } from '../src/core/model';
import {
  ARP_PATCH_SIZE, ARP_STEP_COUNT,
  analyzeArp, arpFromPatch, arpToneSourceIndex, cloneArp, decodeArp, encodeArp, maskFlip,
  resolveArpStep, resolveArpStepNotes,
  ARP_TYPE_LABELS, OCTAVE_MOTION_LABELS,
} from '../src/core/arp';

let failures = 0;
const check = (ok: boolean, label: string, detail = '') => {
  if (!ok) { failures++; console.log(`FAIL  ${label}${detail ? ` — ${detail}` : ''}`); }
  return ok;
};

const bytes = new Uint8Array(readFileSync('captures/microx-backup-web.syx'));
const lib = libraryFromSyx(bytes);
const arps = lib.patches.filter((p) => p.kind === 'arpPattern');

// --- counts & sizes ----------------------------------------------------------------------------
check(arps.length === 251, 'arp pattern count', `expected 251, got ${arps.length}`);
console.log(`arp patterns: ${arps.length} ${arps.length === 251 ? 'ok' : 'FAIL'}`);
const allSizes = arps.every((p) => p.data.length === ARP_PATCH_SIZE);
check(allSizes, 'every data buffer is 320 bytes');
console.log(`data size:    ${allSizes ? '320 bytes each ok' : 'FAIL'}`);

// --- roundtrip: encode(decode(x)) must be byte-exact for all 251 --------------------------------
let rtFail = 0;
let firstRtFail = '';
for (const p of arps) {
  const back = encodeArp(decodeArp(p.data));
  if (back.length !== p.data.length || !back.every((v, i) => v === p.data[i])) {
    rtFail++;
    if (!firstRtFail) {
      const diffs: string[] = [];
      for (let i = 0; i < p.data.length; i++) if (back[i] !== p.data[i]) diffs.push(`byte ${i}: ${p.data[i]} -> ${back[i]}`);
      firstRtFail = `${patchName(p)}: ${diffs.slice(0, 5).join(', ')}`;
    }
  }
}
check(rtFail === 0, 'encode(decode(x)) byte-exact for all 251', firstRtFail);
console.log(`roundtrip:    ${rtFail === 0 ? 'byte-exact on all 251 ok' : `FAIL (${rtFail} patterns)`}`);

// --- patch-level helpers ------------------------------------------------------------------------
const viaPatch = arpFromPatch(arps[0]!);
check(viaPatch.name === patchName(arps[0]!), 'arpFromPatch name matches patchName');
check(viaPatch.steps.length === ARP_STEP_COUNT, 'decodes all 48 steps');

// --- invalid sizes must throw explicit errors ----------------------------------------------------
for (const bad of [0, 319, 321, 640]) {
  let threw = '';
  try { decodeArp(new Uint8Array(bad)); } catch (e) { threw = (e as Error).message; }
  check(threw.includes('320'), `decode of ${bad} bytes throws explicit size error`, threw || 'no error thrown');
}
{
  let threw = '';
  try { arpFromPatch({ kind: 'program', index: 0, data: new Uint8Array(ARP_PATCH_SIZE) }); } catch (e) { threw = (e as Error).message; }
  check(threw.length > 0, 'arpFromPatch rejects a non-arp patch');
}
{
  // encodability: tone mask is 12 bits — anything more must throw, never truncate silently
  let threw = '';
  const evil = cloneArp(decodeArp(arps[0]!.data));
  evil.steps[0]!.toneMask = 0x1fff;
  try { encodeArp(evil); } catch (e) { threw = (e as Error).message; }
  check(threw.length > 0, 'encode rejects a tone mask wider than 12 bits');
}

// --- typed edits must preserve every unrelated byte (reserved, undocumented bits) -----------------
{
  // synthetic worst case: reserved bytes non-zero, byte16 high bits set, TONE8-11 high nibble set
  const hostile = arps[0]!.data.slice();
  hostile[16]! |= 0xc0;
  hostile[18] = 195; hostile[19] = 116;
  hostile[32 + 4] |= 0xf0; // high nibble of step 1 TONE8-11 byte
  const d0 = decodeArp(hostile);
  check(encodeArp(d0).every((v, i) => v === hostile[i]), 'undocumented bits survive a plain roundtrip');

  const draft = cloneArp(d0);
  draft.steps[3]!.toneMask = maskFlip(draft.steps[3]!.toneMask, 5);
  draft.type = 3;
  draft.length = 8;
  const out = encodeArp(draft);
  const changed: number[] = [];
  for (let i = 0; i < out.length; i++) if (out[i] !== hostile[i]) changed.push(i);
  // expected: byte 16 (type), byte 17 (length), and step 3's tone-mask byte(s) at 32+3*6+{4,5}
  const expected = [16, 17, 32 + 3 * 6 + 4, 32 + 3 * 6 + 5];
  const unexpected = changed.filter((b) => !expected.includes(b));
  check(unexpected.length === 0, 'typed edit touches only the edited bytes', `unexpected changes at ${unexpected.join(',')}`);
  check(changed.length > 0, 'typed edit actually changed bytes (non-vacuous test)');
  check(out[17] === 8, 'length edit applied');
  check(((out[16]! >> 2) & 3) === 3, 'type edit applied');
  check(out[32 + 3 * 6 + 5] !== hostile[32 + 3 * 6 + 5], 'tone flip applied to the TONE0-7 byte');
  check(out[18] === 195 && out[19] === 116, 'reserved bytes 18-19 preserved through edits');
  check((out[16]! & 0xc0) === 0xc0, 'byte 16 undocumented bits preserved through edits');
  check((out[32 + 4]! & 0xf0) === 0xf0, 'TONE8-11 high nibble preserved through edits');
  check((out[16]! & 3) === (hostile[16]! & 3), 'octave motion untouched by type edit');
}

// --- documented tone-input semantics --------------------------------------------------------------
{
  // Manual example, three input notes and a step referencing T3:
  // AsPlayed rest · Fill input2 · RunningUp input0 · Up&Down input1.
  check(arpToneSourceIndex(3, 3, 0) === null, 'TYPE As Played leaves T3 unassigned with three inputs');
  check(arpToneSourceIndex(3, 3, 1) === 2, 'TYPE Fill maps T3 to the last input');
  check(arpToneSourceIndex(3, 3, 2) === 0, 'TYPE Running Up wraps T3 to the first input');
  check(arpToneSourceIndex(3, 3, 3) === 1, 'TYPE Up&Down bounces T3 back to input 1');
  check(arpToneSourceIndex(4, 3, 3) === 0, 'TYPE Up&Down continues the bounce to input 0 at T4');
}
{
  // Concrete factory-pattern example that often looks mysterious in the grid:
  // U004 step 3 is T3 with PITCH +7. With C4/E4/G4 and TYPE Up&Down,
  // T3 resolves to E3 and therefore sounds B3 — not because there is a hidden row.
  const u004 = decodeArp(arps.find((p) => p.index === 4)!.data);
  const r = resolveArpStep(u004, 2, [60, 64, 67], true)[3]!;
  check(r.audible && r.sourceIndex === 1 && r.baseNote === 64 && r.note === 71, 'U004 step3 T3 resolves input E4 +7 to B4', JSON.stringify(r));
  check(JSON.stringify(resolveArpStepNotes(u004, 2, [60, 64, 67], true)) === JSON.stringify([71]), 'U004 step3 resolved pitch list is exactly B4');
}
{
  // Fixed Note triggering: As Played is gated by the number of held keys; All Tones is not.
  const fixed = cloneArp(decodeArp(arps.find((p) => p.index === 4)!.data));
  fixed.toneMode = 1;
  fixed.fixedNoteMode = 0;
  fixed.tones[0] = 36;
  fixed.tones[1] = 38;
  fixed.steps[0]!.toneMask = 0b11;
  fixed.steps[0]!.pitch = 0;
  fixed.steps[0]!.gate = 100;
  let rr = resolveArpStep(fixed, 0, [60], true);
  check(rr[0]!.audible && !rr[1]!.audible, 'Fixed Trigger As Played: one key enables only T0 of T0+T1');
  fixed.fixedNoteMode = 1;
  rr = resolveArpStep(fixed, 0, [60], true);
  check(rr[0]!.audible && rr[1]!.audible && rr[0]!.note === 36 && rr[1]!.note === 38, 'Fixed Trigger All Tones: one key enables all selected fixed tones');
}

// --- decode/edit never produces spec-invalid encodings --------------------------------------------
{
  const d = decodeArp(arps[0]!.data);
  const re = decodeArp(encodeArp(d));
  check(JSON.stringify({ ...re, raw: null, reserved: [...re.reserved] }) === JSON.stringify({ ...d, raw: null, reserved: [...d.reserved] }), 'decode->encode->decode is a fixed point');
}

// --- compact factory stats -----------------------------------------------------------------------
const patterns = arps.map((p) => decodeArp(p.data));
const lenHist = new Map<number, number>();
let fixedNote = 0;
const typeHist = new Array(4).fill(0) as number[];
const octHist = new Array(4).fill(0) as number[];
let densitySum = 0, activeTotal = 0, lenTotal = 0, dormant = 0, keyVel = 0, legatoUsers = 0, flamUsers = 0, polySum = 0;
for (const a of patterns) {
  lenHist.set(a.length, (lenHist.get(a.length) ?? 0) + 1);
  if (a.toneMode === 1) fixedNote++;
  typeHist[a.type]!++;
  octHist[a.octaveMotion]!++;
  const st = analyzeArp(a);
  densitySum += st.density;
  activeTotal += st.activeSteps;
  lenTotal += Math.min(a.length, ARP_STEP_COUNT);
  dormant += st.beyondLengthActive;
  if (st.usesKeyVelocity) keyVel++;
  if (st.legatoSteps > 0) legatoUsers++;
  if (st.flamSteps > 0) flamUsers++;
  polySum += st.polyphonyMax;
}

console.log('\n--- factory pattern stats (251 patterns) ---');
const lenSorted = [...lenHist.entries()].sort((a, b) => b[1] - a[1]);
console.log('length distribution:', [...lenHist.entries()].sort((a, b) => a[0] - b[0]).map(([l, n]) => `${l}:${n}`).join(' '));
console.log('most common lengths:  ', lenSorted.slice(0, 3).map(([l, n]) => `${l} steps ×${n}`).join(', '));
console.log('fixed-note (drum-style):', fixedNote, `/ ${patterns.length}`);
console.log('type:                 ', ARP_TYPE_LABELS.map((l, i) => `${l} ×${typeHist[i]}`).join(', '));
console.log('octave motion:        ', OCTAVE_MOTION_LABELS.map((l, i) => `${l} ×${octHist[i]}`).join(', '));
console.log(`activity:              ${activeTotal}/${lenTotal} in-length steps audible (mean density ${(densitySum / patterns.length * 100).toFixed(0)}%)`);
console.log(`mean max polyphony:    ${(polySum / patterns.length).toFixed(1)} tones/step · key-velocity users ${keyVel} · legato users ${legatoUsers} · flam users ${flamUsers}`);
console.log(`dormant data:          ${dormant} audible steps sit beyond their pattern length (kept byte-exact)`);
console.log('first patterns:       ', arps.slice(0, 6).map((p) => patchName(p)).join(' · '));

console.log(failures === 0 ? '\nall arp core checks passed' : `\n${failures} FAILURES`);
process.exitCode = failures === 0 ? 0 : 1;
