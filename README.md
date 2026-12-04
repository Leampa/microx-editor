# microX web editor

Browser-based editor & librarian for the **Korg microX** and **X50** synthesizers.
No install — it talks to the synth over Web MIDI (Chrome / Edge / Opera / Firefox 108+).

> Not affiliated with or endorsed by Korg Inc. "Korg", "microX", "X50" and
> "Triton" are trademarks of their owners.

## Status

**M1 — hardware probe**: connect, identify the synth (X50 vs microX auto-detection
via Device Inquiry member code), query mode & state, dump and validate the current
program edit buffer against the official spec tables.

Roadmap: full backup/restore librarian, live parameter editor (every parameter in
Korg's published MIDI implementation), microX Ext.Control setups, program bank E.

## Why

Korg's original microX editor is 32-bit abandonware. Meanwhile the microX has a
well-known display failure that leaves otherwise-perfect synths blind — an external
editor is the only way to use them fully. The microX/X50 speak a fully documented
SysEx protocol (Korg publishes the MIDI Implementation), so no reverse engineering
is needed or used here.

## Development

```bash
npm install
npm run dev    # http://localhost:5173 — use a Web MIDI capable browser
npm run build
```

## Credits

The protocol core in `src/core/` derives from
[Ithrial/x50-editor](https://github.com/Ithrial/x50-editor) (MIT),
extended here with microX device awareness and a Web MIDI transport.
Parameter tables are generated from Korg's published MIDI Implementation
documents (Korg's property, not redistributed).

## Hardware validation status (real microX, fw 1.0.0, USB-MIDI — Dec 2026)

**M1 — probe: PASSED.** Device inquiry replies member code `09` (microX) per spec;
mode & state, edit buffer (exactly 444 bytes) and bank dumps all validated.
Bank E confirmed in hardware — microX really has 640 programs in 5 banks
(the upstream X50-only core rejected bank 4 until `slotCount()` became device-aware).

**M2 — full backup: PASSED.** Key hardware findings:

- The **All-Data Dump Request (func 0F) gets no reply at all** on microX fw 1.0.0 —
  despite being in the MIDI implementation chart. Bulk per-kind requests
  (kind-0 "all programs" etc.) DO work and cover the entire memory.
- Each bulk reply arrives as ONE large concatenated dump message
  (e.g. all 640 programs in a single 324 KB SysEx).
- The synth needs up to ~8 s before the first byte of a big dump —
  short quiet-timeouts truncate silently.
- Back-to-back bulk requests are occasionally dropped; retry after a pause.
- Validated object counts vs spec: programs 640 ✓, combinations 384 ✓, multis 128 ✓,
  drumkits 40 ✓, arp patterns 251 ✓, ext.control 64 ✓ (microX-only object), global ✓.
  Full backup = 1,025,695 bytes.

`tools/hw/backup-full.ts` reproduces the whole validation against hardware
(requires the macOS `sxprobe` CLI in `tools/mac`).

**Write direction: PASSED (safe, RAM-only).** Mode Change commands are honored —
verified by switching the unit CombiPlay → ProgPlay and reading back Mode & State
(mode byte changed `00` → `02`; the unit ACKs with func `23`). No flash memory was
written during any test: all validation used dump requests and edit-buffer/RAM commands only.

### Next milestones

- **M3 — live editor**: parameter changes (func 41) against the edit buffer,
  spec-driven UI generated from `spec.json` (the 89 effects, OSC/FILTER/AMP/LFO pages).
- **M4 — librarian**: browse/search the backup, restore individual patches or full memory
  (write with byte-exact verification, backup-always-first).
