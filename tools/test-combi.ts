/**
 * Offline validation of the combination timbre codec (src/core/combi.ts).
 * Field expectations are checked against the owner's real backup capture.
 * Run: npx tsx tools/test-combi.ts
 */
import { readFileSync } from 'node:fs';
import { parseDump, splitSyx, Fn, Mode } from '../src/core/sysex';
import {
  applyTimbreParam, bankProgramValue, bendRangeLabel, combiTimbreParamChange, combiTimbres,
  keyZoneLabel, panLabel, programBankLabel, readTimbre, timbreChannelLabel, timbreEffectiveChannel,
  timbreProgramRef, transposeLabel, velZoneLabel, COMBI_SIZE,
} from '../src/core/combi';

let failures = 0;
function check(name: string, cond: boolean, detail = '') {
  if (cond) console.log(`  ok  ${name}`);
  else { console.log(`FAIL  ${name} ${detail}`); failures++; }
}

// -- real-data verification: first combination of the owner's backup -----------
{
  console.log('real backup: combination timbres');
  const bytes = new Uint8Array(readFileSync(new URL('../captures/microx-backup-2026-12-05.syx', import.meta.url)));
  const dump = splitSyx(bytes).map(parseDump).find((d) => d.fn === Fn.CombinationDump);
  check('all-combinations dump present', !!dump);
  const data = dump!.data;
  check('384 combis of 544 bytes', data.length === 384 * COMBI_SIZE, `got ${data.length}`);

  const timbres = combiTimbres(data.slice(0, COMBI_SIZE)); // "Groovy Monsters"
  const t1 = timbres[0]!, t6 = timbres[5]!, t8 = timbres[7]!;
  check('T1 program D069', t1.programBank === 3 && t1.programNo === 69);
  check('T1 channel = global', t1.channel === 0x10);
  check('T1 status INT', t1.status === 0);
  check('T1 volume 127 / pan 64 (C)', t1.volume === 127 && t1.pan === 64);
  check('T1 key zone C#4..', t1.keyTop === 59 && t1.keyBottom === 0);
  check('T1 vel zone full', t1.velTop === 127 && t1.velBottom === 1);
  check('T6 program E020 on ch3', t6.programBank === 4 && t6.programNo === 20 && t6.channel === 2);
  check('T8 status Off', t8.status === 1);
  check('T8 ref label', timbreProgramRef(t8) === 'B000', timbreProgramRef(t8));
}

// -- labels --------------------------------------------------------------------
{
  console.log('labels');
  check('bank labels', [0, 1, 2, 3, 4, 5, 6].map(programBankLabel).join() === 'A,B,C,D,E,G,g(d)');
  check('channel labels', [0, 15, 16].map(timbreChannelLabel).join() === '1,16,Gbl');
  check('pan labels', [0, 32, 64, 100].map(panLabel).join() === 'RND,L32,C,R100');
  check('transpose labels', [-24, 0, 24].map(transposeLabel).join() === '-24,0,+24');
  check('bend PROG sentinel', bendRangeLabel(0xe7) === 'PROG' && bendRangeLabel(0xe8) === '-24' && bendRangeLabel(0x18) === '+24');
  check('effective channel: Gbl follows global', timbreEffectiveChannel({ channel: 16 }, 0) === 0 && timbreEffectiveChannel({ channel: 2 }, 0) === 2);
}

// -- writers -------------------------------------------------------------------
{
  console.log('writers');
  const data = new Uint8Array(COMBI_SIZE);
  applyTimbreParam(data, 2, 0, bankProgramValue(3, 69)); // T3 ← D069
  const t = readTimbre(data, 2);
  check('bank/program write', t.programBank === 3 && t.programNo === 69);
  applyTimbreParam(data, 2, 1, 44);
  applyTimbreParam(data, 2, 2, 95);
  check('pan/volume write', readTimbre(data, 2).pan === 44 && readTimbre(data, 2).volume === 95);
  data[128 + 2 * 28 + 2] = 0x02; // channel 3 preset
  applyTimbreParam(data, 2, 3, 1);
  const t2 = readTimbre(data, 2);
  check('status write keeps channel', t2.status === 1 && t2.channel === 2);
  let threw = false;
  try { applyTimbreParam(data, 2, 0, 0x300); } catch { threw = true; }
  check('out-of-range bank/program rejected', threw);
  threw = false;
  try { bankProgramValue(6, 0); } catch { threw = true; }
  check('g(d) bank not encodable in n,00', threw);
  check('key/vel zone labels', keyZoneLabel({ keyBottom: 0, keyTop: 59 }) === 'C-1-B3', velZoneLabel({ velBottom: 1, velTop: 127 }) === '1-127');
}

// -- func 41 framing -----------------------------------------------------------
{
  console.log('parameter change addressing');
  const play = combiTimbreParamChange(0, Mode.CombiPlay, 2, 2, 95); // T3 volume
  check('COMBI PLAY: id = timbre', play[5] === 0 && play[7] === 2 && play[9] === 2, [...play].map((b) => b.toString(16)).join(' '));
  check('value bytes', play[10] === 0 && play[11] === 95);
  const edit = combiTimbreParamChange(0, Mode.CombiEdit, 2, 2, 95);
  check('COMBI EDIT: id = timbre+1, mode byte 1', edit[5] === 1 && edit[7] === 3);
  const prog = combiTimbreParamChange(0, Mode.CombiPlay, 0, 0, bankProgramValue(4, 20)); // T1 ← E020
  check('combined bank/program', prog[10] === (0x214 >> 7) && prog[11] === (0x214 & 0x7f), `${prog[10]} ${prog[11]}`);
  let threw = false;
  try { combiTimbreParamChange(0, Mode.ProgEdit, 0, 0, 0); } catch { threw = true; }
  check('non-combi mode rejected', threw);
}

console.log(failures ? `\n${failures} FAILURES` : '\nall combi tests passed');
process.exit(failures ? 1 : 0);
