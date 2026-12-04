/**
 * Offline validation of the bidirectional live sync (no hardware needed).
 * Simulates panel-originated func 41 messages and web-originated edits over a mock link.
 * Usage: npx tsx tools/hw/test-sync.ts
 */
import { PatchEditor } from '/Users/mbpm1/microx-editor/src/core/editor';
import { newPatch } from '/Users/mbpm1/microx-editor/src/core/model';
import { SPEC, isParam, type ParamField } from '/Users/mbpm1/microx-editor/src/core/spec';
import { Mode, parameterChange } from '/Users/mbpm1/microx-editor/src/core/sysex';
import { attachLiveSync, parseParamChange } from '/Users/mbpm1/microx-editor/src/midi/sync';
import type { MidiLink } from '/Users/mbpm1/microx-editor/src/midi/link';

// minimal MidiLink mock: records sent bytes, lets the test inject inbound messages
const sent: Uint8Array[] = [];
const listeners = new Set<(d: Uint8Array) => void>();
const link = {
  send: (b: Uint8Array) => { sent.push(b.slice()); },
  onMessage: (fn: (d: Uint8Array) => void) => { listeners.add(fn); return () => listeners.delete(fn); },
} as unknown as MidiLink;
const inbound = (b: Uint8Array) => { for (const fn of [...listeners]) fn(b); };

const fields = SPEC.tables.program.fields.filter(isParam) as ParamField[];
const at = (byte: number) => fields.find((f) => f.byte === byte && !f.bits)!;
const cutoff = at(198);          // para [7,0]
const tune = at(168);            // para [5,2], signed multi-byte
let failures = 0;
const check = (label: string, ok: boolean, detail = '') => {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${label}${detail ? ` — ${detail}` : ''}`);
  if (!ok) failures++;
};

// parse roundtrip
const pcMsg = parameterChange(0, Mode.ProgEdit, 7, 0, 99);
const parsed = parseParamChange(pcMsg);
check('parseParamChange roundtrip', parsed?.id === 7 && parsed.sub === 0 && parsed.value === 99 && parsed.mode === 3);
const neg = parseParamChange(parameterChange(0, Mode.ProgEdit, 5, 2, -100));
check('negative value decode', neg?.value === -100, `got ${neg?.value}`);

const ed = new PatchEditor(newPatch('program'));
const remoteLog: string[] = [];
const unhandled: string[] = [];
const detach = attachLiveSync(ed, link, 0, Mode.ProgEdit, {
  onRemote: (pc, fs) => remoteLog.push(`${fs[0]!.name}=${pc.value}`),
  onUnhandled: (pc) => unhandled.push(`${pc.id},${pc.sub}`),
});

// 1. inbound panel edit updates the field and does NOT retransmit
sent.length = 0;
inbound(parameterChange(0, Mode.ProgEdit, 7, 0, 99));
check('panel edit updates editor field', ed.getField(cutoff) === 99, `cutoff=${ed.getField(cutoff)}`);
check('no echo/retransmission of remote edits', sent.length === 0, `${sent.length} message(s) sent`);
check('remote handler fired', remoteLog.length === 1, remoteLog.join(';'));

// 2. same value again → no-op, still nothing sent
inbound(parameterChange(0, Mode.ProgEdit, 7, 0, 99));
check('repeat same value is a no-op', sent.length === 0);

// 3. outbound direction still works after remote application
sent.length = 0;
ed.setField(cutoff, 24);
check('web edit still transmits', sent.length === 1 && parseParamChange(sent[0]!)?.value === 24);

// 4. signed multi-byte inbound
inbound(parameterChange(0, Mode.ProgEdit, 5, 2, -100));
check('signed multi-byte panel edit applies', ed.getField(tune) === -100, `tune=${ed.getField(tune)}`);

// 5. unmapped parameter reported, no crash
inbound(parameterChange(0, Mode.ProgEdit, 0x7f, 0x7f, 0));
check('unmapped parameter reported', unhandled.includes('127,127'));

// 6. detach really unsubscribes the inbound listener
detach();
inbound(parameterChange(0, Mode.ProgEdit, 7, 0, 50));
check('detach stops inbound sync', ed.getField(cutoff) === 24, `cutoff=${ed.getField(cutoff)}`);

console.log(failures ? `${failures} FAILURE(S)` : 'ALL SYNC CHECKS PASSED');
process.exit(failures ? 1 : 0);
