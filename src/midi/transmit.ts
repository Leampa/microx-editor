/**
 * Live transmit: forwards PatchEditor changes to the synth as PARAMETER CHANGE messages (func 41).
 * Edit-buffer only — nothing is written to flash memory by this layer.
 *
 * Nearly every spec field carries `para: [id, subId]` from the official Korg tables — including
 * multi-byte MSB/LSB fields, whose single para id takes the natural integer value — so a field
 * edit maps directly onto one parameter-change message. The only unmappable program field is
 * CATEGORY (`----` in TABLE 1). FX type/param edits have their own scheme (fx spans carry paraId).
 */
import { PatchEditor } from '../core/editor';
import { parameterChange, Mode } from '../core/sysex';
import type { MidiLink } from './link';

/**
 * Subscribe a PatchEditor to a live synth connection. Any edit — UI, undo, redo —
 * is transmitted immediately. Returns the unsubscribe function.
 *
 * Because a parameter change carries the parameter's full natural value (not a delta),
 * the simplest correct behaviour is: on any field change, send that field's current value.
 */
export function attachLiveTransmit(
  editor: PatchEditor,
  link: MidiLink,
  channel: number,
  mode: Mode,
  onError?: (e: Error) => void,
): () => void {
  return editor.subscribe((change) => {
    try {
      if (change.field) {
        const f = change.field;
        if (!f.para || !Array.isArray(f.para)) return;
        const [id, sub] = f.para as number[];
        link.send(parameterChange(channel, mode, id, sub, editor.getField(f)));
      }
      // effect edits and name edits: M3 keeps these local until their para mapping is
      // validated on hardware — the edit buffer still reflects them on the next dump.
    } catch (e) {
      onError?.(e as Error);
    }
  });
}
