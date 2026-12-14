# Patch7A

**Patch7A** (`PATCH:7A`) is an unofficial browser-based editor, SysEx librarian and
step sequencer for the **Korg microX** and **Korg X50** synthesizers. It began as a
rescue tool for units with dead displays, but it is built for every microX/X50 owner:
a modern cross-platform control surface that does not depend on aging OS-specific
editor software.

The name references `0x7A`, the shared X50/microX family identifier in Korg's MIDI
System Exclusive protocol.

> Not affiliated with, endorsed by, or sponsored by Korg Inc. “Korg”, “microX”,
> “X50” and “Triton” are trademarks of their respective owners.

## What it does

- Live program editing over Web MIDI + SysEx
- Multi-lane step sequencer — a workflow the hardware never included
- Offline `.syx` backup browsing and patch inspection
- Full-memory backup capture (programs, combinations, multis, drum kits, arpeggio
  patterns, ext.control setups and global data)
- RAM-safe editing: Patch7A writes to the volatile edit buffer only and never issues
  flash-write/store commands
- Portable workspace files for restoring the current edit buffer, sequencer sketches,
  favorites, layout and preferences
- Full-fidelity sequencer archive files with lanes, chain, channel assignments, tempo
  and swing
- Combination/timbre monitoring and live play-mode control work-in-progress
- Classic hardware-inspired LCD pages plus a modern module workspace

## Requirements

- Desktop browser with Web MIDI support — Chrome or Edge recommended
- USB cable connected to the microX or X50
- Browser permission for MIDI + SysEx access

No plugin, driver-level install, or backend server is required. The app is a static
single-page application.

## Development

```bash
npm install
npm run dev    # http://localhost:5173 — use a Web MIDI capable browser
npm run build
npm run lint
```

## Credits

The protocol core in `src/core/` derives from
[Ithrial/x50-editor](https://github.com/Ithrial/x50-editor) (MIT), extended here with
microX device awareness, hardware-validated behavior and a Web MIDI transport.
Parameter tables are generated from Korg's published MIDI implementation documents.

## Hardware validation summary

Validated against a real microX (fw 1.0.0, USB MIDI):

- Device inquiry, mode/state reads and edit-buffer dumps
- 640-program microX geometry, including bank E
- Full backup through per-kind bulk dump requests: 1,025,695 bytes
- RAM edit-buffer writes through parameter-change SysEx
- Hardware quirks documented in `REFACTOR_UI_UX_LOG.md`, including mode-dependent
  behavior the original documentation does not clearly explain

---

PATCH:7A is an unofficial, independent project. Korg, microX, X50 and Triton are
trademarks of Korg Inc., used here only to identify the hardware this tool works
with — no affiliation or endorsement implied.
