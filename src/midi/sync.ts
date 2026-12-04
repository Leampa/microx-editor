/**
 * Bidirectional live sync: editor edits transmit to the synth as PARAMETER CHANGE (func 41),
 * and panel edits arriving as func 41 update the editor — without retransmission.
 *
 * Hardware-verified facts behind this design (microX fw 1.0.0):
 * - The synth transmits func 41 when a parameter is edited from the panel (VALUE dial,
 *   INC/DEC, or the page-assignable knobs in edit pages).
 * - The synth does NOT echo func 41 messages it receives, so there is no feedback loop;
 *   the `applyingRemote` guard only needs to cover the synchronous setField emit.
 * - Realtime-control knobs in play mode send channel CCs instead (e.g. CC 74 for cutoff) —
 *   those are performance modulations, not program edits, and are intentionally not mapped
 *   onto editor fields.
 */
import { PatchEditor } from '../core/editor';
import { SPEC, isParam, type ParamField } from '../core/spec';
import { decodeValue, Fn, Mode, parameterChange } from '../core/sysex';
import type { MidiLink } from './link';

export interface ParamChangeMsg { mode: number; id: number; sub: number; value: number }

/** Parse a func-41 PARAMETER CHANGE. Layout: F0 42 3g 7A 41 mode idM idL subM subL vM vL F7. */
export function parseParamChange(msg: Uint8Array): ParamChangeMsg | null {
  if (msg.length !== 13) return null;
  if (msg[0] !== 0xf0 || msg[1] !== 0x42 || (msg[2]! & 0xf0) !== 0x30 || msg[3] !== 0x7a) return null;
  if (msg[4] !== Fn.ParameterChange || msg[12] !== 0xf7) return null;
  return {
    mode: msg[5]!,
    id: ((msg[6]! & 0x7f) << 7) | (msg[7]! & 0x7f),
    sub: ((msg[8]! & 0x7f) << 7) | (msg[9]! & 0x7f),
    value: decodeValue(msg[10]!, msg[11]!),
  };
}

let index: Map<string, ParamField[]> | null = null;

/** (id,sub) → program fields, built lazily from the official-table-driven spec. */
export function paramIndex(): Map<string, ParamField[]> {
  if (index) return index;
  index = new Map();
  for (const f of SPEC.tables.program.fields) {
    if (!isParam(f) || !Array.isArray(f.para)) continue;
    const [id, sub] = f.para as number[];
    const key = `${id},${sub}`;
    const list = index.get(key) ?? [];
    list.push(f);
    index.set(key, list);
  }
  return index;
}

export interface SyncHandlers {
  onError?: (e: Error) => void;
  /** a panel edit was applied to the editor */
  onRemote?: (pc: ParamChangeMsg, fields: ParamField[]) => void;
  /** a func 41 arrived for a parameter with no editable field (e.g. CATEGORY is unmappable) */
  onUnhandled?: (pc: ParamChangeMsg) => void;
}

/**
 * Subscribe both ways. Returns the unsubscribe function — callers MUST invoke it before
 * attaching a new editor, because the inbound listener lives on the shared MidiLink.
 */
export function attachLiveSync(
  editor: PatchEditor,
  link: MidiLink,
  channel: number,
  mode: Mode,
  handlers: SyncHandlers = {},
): () => void {
  let applyingRemote = false;

  const offEdit = editor.subscribe((change) => {
    if (applyingRemote || !change.field) return;
    try {
      const f = change.field;
      if (!f.para || !Array.isArray(f.para)) return;
      const [id, sub] = f.para as number[];
      link.send(parameterChange(channel, mode, id, sub, editor.getField(f)));
    } catch (e) {
      handlers.onError?.(e as Error);
    }
  });

  const offMidi = link.onMessage((msg) => {
    const pc = parseParamChange(msg);
    if (!pc || pc.mode !== mode) return;
    const fields = paramIndex().get(`${pc.id},${pc.sub}`);
    if (!fields?.length) {
      handlers.onUnhandled?.(pc);
      return;
    }
    applyingRemote = true;
    try {
      for (const f of fields) {
        if (editor.getField(f) !== pc.value) editor.setField(f, pc.value, { coalesce: true });
      }
    } catch (e) {
      handlers.onError?.(e as Error);
    } finally {
      applyingRemote = false;
    }
    handlers.onRemote?.(pc, fields);
  });

  return () => { offEdit(); offMidi(); };
}
