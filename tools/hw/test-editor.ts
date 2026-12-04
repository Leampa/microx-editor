/** Offline M3 validation: load real backup, edit fields, verify roundtrip + undo. */
import { readFileSync } from 'node:fs';
import { splitSyx, parseDump } from '../../src/core/sysex';
import { patchesFromDump, patchName } from '../../src/core/model';
import { PatchEditor } from '../../src/core/editor';
import { SPEC, isParam, type ParamField } from '../../src/core/spec';

const bytes = readFileSync('captures/microx-backup-web.syx');
const msgs = splitSyx(new Uint8Array(bytes));
const progMsg = msgs.find((m) => parseDump(m).kind === 'program')!;
const patches = patchesFromDump(parseDump(progMsg));
const kombat = patches[0];
console.log('patch:', patchName(kombat), 'slots:', patches.length);

const ed = new PatchEditor(kombat);
const params = (SPEC.tables.program.fields as ParamField[]).filter((f) => isParam(f));
console.log('editable params:', params.length);

// read every field — no crashes, values in range
let readOk = 0;
for (const f of params) {
  const v = ed.getField(f);
  if (Number.isInteger(v)) readOk++;
}
console.log('read all fields:', readOk === params.length ? `ok (${readOk})` : `FAIL ${readOk}/${params.length}`);

// write + undo roundtrip on a numeric field
const num = params.find((f) => (f.ui as { type: string }).type === 'num')!;
const before = ed.getField(num);
ed.setField(num, before === 0 ? 1 : 0);
const changed = ed.getField(num);
ed.undo();
const reverted = ed.getField(num);
console.log(`write/undo on "${num.name}": ${before} -> ${changed} -> ${reverted}`, reverted === before ? 'ok' : 'FAIL');

// transports depend on field metadata being retained through undo/redo
const ed2 = new PatchEditor(kombat);
const addressedEvents: string[] = [];
ed2.subscribe((c) => { if (c.field === num) addressedEvents.push(c.source); });
ed2.setField(num, before === 0 ? 1 : 0);
ed2.undo();
ed2.redo();
console.log('field metadata on edit/undo/redo:', addressedEvents.join('/') === 'edit/undo/redo' ? 'ok' : `FAIL (${addressedEvents.join('/') || 'none'})`);

// rename roundtrip
ed.setName('TEST PATCH');
console.log('rename:', patchName(ed.patch) === 'TEST PATCH' ? 'ok' : 'FAIL', `("${patchName(ed.patch)}")`);
ed.undo();
console.log('undo rename:', patchName(ed.patch).trim() === patchName(kombat).trim() ? 'ok' : 'FAIL');

// every field writable within its own current value (no-op write must not throw)
let writeOk = 0;
for (const f of params) {
  try { ed.setField(f, ed.getField(f)); writeOk++; } catch { /* skip */ }
}
console.log('no-op writes:', writeOk === params.length ? `ok (${writeOk})` : `FAIL ${writeOk}/${params.length}`);
