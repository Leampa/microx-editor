# Patch7A — microX/X50 editor

Browser control surface for the Korg microX and X50 (TypeScript + React + Web MIDI).
The user's unit has a dead screen — the web UI IS the display. Never force
mode changes on the synth; respect the panel's current mode.

## Git / GitHub rules

- **Everything published to GitHub must be in English** — commit messages,
  PR titles/descriptions, code comments aimed at the repo. User-facing
  conversation stays in Spanish.
- Do not push without explicit approval. Push only to `origin`.

## Verify

```bash
npm run build            # tsc -b && vite build — must pass
npm run lint             # known pre-existing error: tools/hw/test-arp-performance.ts (duplicate `note`) — ignore it
npx tsx tools/test-seq.ts  # sequencer pure-logic tests
```

## Hardware probing (live unit over USB)

`tools/mac/sxprobe "microX SOUND" "microX KEYBOARD" <timeout_s> <hex>` — send
SysEx + capture replies. `tools/mac/midimsg send|listen` — channel messages.
MIDI implementation doc: `docs/vendor/x50-midiimp/X50_microX_MIDIimp/X50_microX_MIDIimp.TXT`
(not committed — copyrighted Korg documentation; keep a local copy, see `docs/vendor/x50-midiimp/README.md`).
Working log + session handoffs: `REFACTOR_UI_UX_LOG.md`.

## Persistence warning

A SysEx GLOBAL dump (func 0x51) written to the synth persists across power cycles (hardware-verified). Never send one as part of
normal editing; Global is view-only unless an explicit, clearly labelled persistent-write feature is added.

## Mobile testing (Android + USB OTG)

- Chrome for Android supports Web MIDI, but only in secure contexts: `http://<lan-ip>:5173`
  loads the UI yet hides `navigator.requestMIDIAccess` entirely.
- Dev path: `npm run dev` (vite `server.host` is enabled) → on the phone open
  `http://<mac-ip>:5173` after enabling chrome://flags `#unsafely-treat-insecure-origin-as-secure`
  with that exact origin — or just use the HTTPS deploy, which needs no flags.
- Hardware chain: synth USB-B → USB-A printer cable → OTG adapter (host mode) → phone USB-C.
  Some Androids need an "OTG" toggle in system settings. The synth is self-powered, the phone
  only enumerates it.
