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
