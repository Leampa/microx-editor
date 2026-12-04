/** Offline M4 validation: library parse + edit-buffer dump roundtrip. */
import { readFileSync } from 'node:fs';
import { libraryFromSyx, slotLabelOf, editBufferDump } from '../../src/core/library';
import { patchName } from '../../src/core/model';
import { parseDump } from '../../src/core/sysex';

const bytes = new Uint8Array(readFileSync('captures/microx-backup-web.syx'));
const lib = libraryFromSyx(bytes);
console.log('counts:', lib.counts, 'total:', lib.patches.length);

const expected = { program: 640, combination: 384, multi: 128, drumkit: 40, arpPattern: 251, extControl: 64 };
const ok = Object.entries(expected).every(([k, n]) => lib.counts[k] === n);
console.log('counts match hardware-validated spec:', ok ? 'ok' : 'FAIL');

const prog = lib.patches.find((p) => p.kind === 'program')!;
console.log('first program:', slotLabelOf(prog), patchName(prog));
const last = lib.patches.filter((p) => p.kind === 'program').at(-1)!;
console.log('last program:', slotLabelOf(last), patchName(last), slotLabelOf(last) === 'E127' ? '✓ bank E correct' : 'FAIL');

// edit buffer dump roundtrip: build, reparse, compare data byte-exact
const msg = editBufferDump(prog, 0);
const back = parseDump(msg);
const exact = back.data.length === prog.data.length && back.data.every((v, i) => v === prog.data[i]);
console.log('edit-buffer dump roundtrip:', exact ? 'ok — byte exact' : 'FAIL', `(${msg.length} bytes on wire)`);
