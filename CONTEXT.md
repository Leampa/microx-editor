# microX Web Editor — Project Context & Handoff

> **Purpose of this file**: everything needed to pick up this project from zero context —
> by the owner in a few weeks, by a collaborator, or by an AI agent in a fresh session.
> Read this first. Last updated: 2026-12-04 (evening session — M3/M4 added).

## What this is

A **web-based editor/librarian for the Korg microX** (and eventually X50), built with
Web MIDI — no install, runs in Chrome/Edge/Firefox. Motivation: thousands of microX units
have dead screens (failed display ribbon — the owner's own unit is one), the official Korg
editor is 32-bit abandonware dead since macOS Catalina, and these synths are otherwise
fully functional. The editor is their only path to full control.

**Owner's goals**: portfolio project + useful tool for the community, free or very low cost.
Not a business. Repository: https://github.com/Leampa/microx-editor (public).

## Origin & attribution

The TypeScript core (`src/core/`) is ported from https://github.com/Ithrial/x50-editor
(MIT license — attribution in NOTICE.md, keep it). That repo is a SwiftUI macOS editor for
the X50, generated with AI assistance in Nov 2026, never hardware-validated by its author.
Its core is high quality: spec.json generated from Korg's official MIDI implementation docs
with SHA-256 verification, 7→8-bit SysEx packing, patch model, undo/redo editor, 89 effects.
We validated it against real hardware and fixed device-awareness for microX (see below).

**No reverse engineering was ever needed**: Korg publishes the complete MIDI Implementation
and SysEx spec free on their support site. Local copy of the doc: `~/microX-lab/x50-editor/docs/x50-midiimp.txt`
(covers BOTH X50 and microX — annotated per-device inside).

## OPEN ISSUE — parameter-change ID mapping (the big one, found 2026-12-04 evening)

Live editing PARTIALLY works. Byte-level hardware validation shows:
- IFX-region params (e.g. post-IFX PAN byte 36, table hex ID 1E,02) write correctly — byte-exact verified.
- Synthesis params (filter cutoff byte 198 ID 07,00, amp level byte 250 ID 11,00) are **NAC'd** — byte never changes.
- Spec clue not yet exploited: the official doc lists **TABLE 5 "Parameter No. at COMBINATION PLAY mode"** and
  **TABLE 6 "Parameter No. at PROGRAM PLAY mode"** — parameter-change IDs are MODE-DEPENDENT and the para
  column of TABLE 1 (what upstream spec.json extracted) apparently only covers FX/common regions.
- NEXT STEP: parse TABLES 5/6 (and check 9) from x50-midiimp.txt, correct the spec.json para mapping
  (or add per-mode tables), revalidate with tools/hw/tf.ts. Harness exists — validation takes minutes.
- Also confirmed: synth drops from EDIT to PLAY mode whenever the patch is changed on the unit —
  must re-send modeChange before editing (app already does on open/refresh).
- Voice behavior note: SysEx edits apply to NEWLY triggered notes only; sounding voices keep their
  snapshot. Normal HI-engine behavior, same as Korg's original editor.

## Hardware-validated facts (real microX, fw 1.0.0, USB-MIDI — do not rediscover)

1. Device inquiry replies member code `09` = microX (`01` = X50). Use this for auto-detection.
2. microX has **5 program banks (A-E, 640 programs)**; X50 has 4 (512). Everything else identical.
3. microX has 64 **ext.control setups** (40 bytes each) — an object type the X50 lacks.
4. **The All-Data Dump Request (func 0F) gets NO REPLY on microX fw 1.0.0** despite being in the
   official MIDI implementation chart. Use bulk kind-0 requests instead (`req.program(ch,0,0,0)` etc.) —
   they cover the entire memory and are what both the CLI harness and the web app use.
5. Bulk replies arrive as ONE large concatenated SysEx message (e.g. all 640 programs in a single
   324 KB message). The synth needs up to ~8 s before the first byte of a big dump — short timeouts
   truncate silently. Back-to-back bulk requests are occasionally dropped — retry after ~2.5 s pause.
6. Validated exact object counts: programs 640, combis 384, multis 128, drumkits 40, arps 251, ext.control 64.
   Full backup = 1,025,695 bytes. The browser capture is byte-identical to the native CLI capture (MD5-verified).
7. Write direction VALIDATED on hardware: parameter changes (func 41) work — PAN written to 100 and
   read back byte-exact (tools/hw/tw.ts). CRITICAL: parameter changes are NAC'd (func 24) unless the
   synth is in the matching EDIT mode — send Mode Change to ProgEdit (4E 03) before editing programs.
   The app does this automatically when opening the editor. IDs in spec.json `para` are decimal
   translations of the hex pairs in the official tables (PAN = table hex 1E,02 = para [30,2] —
   send the decimal values raw as the ID bytes). Value encoding is the plain 7/7 split
   (upstream encodeValue is correct; the spec's bit diagram is confusing but equivalent).
8. Mode & State (func 42) reply byte 5 = current mode (0=CombiPlay, 2=ProgPlay, ...) — the synth
   reports what mode it's in even with a dead screen. Invaluable for blind units.

## Repo layout

```
src/core/       platform-free TS core (ported from x50-editor, MIT): sysex codec, patch model,
                PatchEditor w/ undo-redo, effects defs, spec.json-driven tables, validation
src/midi/       Web MIDI layer: link.ts (ports), session.ts (backup capture, SysexAssembler),
                transmit.ts (live parameter-change forwarding)
src/ui/         editor UI components (M3, in progress)
src/App.tsx     probe/backup app shell — will become the main shell
tools/mac/      sxprobe: native CoreMIDI SysEx CLI (Swift) — the autonomous hardware-test path.
                NOTE: rewritten because upstream syxtool.swift had a dangling-pointer bug in
                MIDISysexSendRequest (use-after-free caused hangs). Rebuild: see tools/mac/build.sh
tools/hw/       tsx hardware harnesses: capture.ts (M1), backup-full.ts (M2 — full validated backup)
captures/       real microX backups (gitignored): microx-backup-2026-12-04.syx is a complete,
                validated memory image — perfect test data for offline UI development
CONTEXT.md      this file
```

## Commands

```bash
npm run dev          # vite dev server (localhost:5173) — use Chrome/Edge/Firefox, NOT Safari
npm run build        # typecheck + build
npx tsx tools/hw/backup-full.ts   # full hardware backup validation (synth must be connected)
xcrun swiftc -o tools/mac/sxprobe tools/mac/sxprobe.swift -framework CoreMIDI -framework CoreFoundation  # rebuild CLI
```

## Hardware available for testing

- **microX with DEAD SCREEN** (the main test unit) — appears in CoreMIDI as SRC `microX KEYBOARD`,
  DST `microX SOUND`. fw 1.0.0. Perfect test case: everything achieved via MIDI is attributable to software.
- **microX with WORKING SCREEN** (healthy unit) — the owner offered to **photograph every screen page**
  of the original UI. NOTE (owner request, 2026-12-04): use these photos to build a **faithful replica
  of the original screen UI as an optional view** — valuable both as documentation and as a UX feature
  ("retro mode") alongside the modern web UI. Pending: photo capture session. This is a distinctive
  feature no other editor has.

## Roadmap / status

- [x] M1 — probe: connect, identify (auto-detect microX vs X50), dump current program. HW-validated.
- [x] M2 — full backup: bulk capture, .syx download, byte-exact validation. HW-validated. IN THE WEB APP.
- [x] M3 — live parameter editor: spec-driven UI renders all 436 program params (COMMON/OSC1/OSC2/FX/ARP
      tabs), edits transmit live as func 41 parameter changes (edit buffer only). Offline-validated
      (436/436 fields, roundtrips pass — tools/hw/test-editor.ts). PENDING: hardware validation of
      func 41 transmission (safe, RAM-only — validate when synth is connected).
- [x] M4 — librarian core: load .syx in browser, browse/search all 1508 objects by kind, open any
      patch in the editor, send patch to the synth's edit buffer (func 40/49/4A dumps — RAM only,
      byte-exact roundtrip validated offline in tools/hw/test-library.ts).
- [ ] M4b — flash writes (NOT STARTED, dangerous): write request func 11/1A/17 + readback verify.
      Rules: explicit user confirmation EVERY time, full backup first, never autonomous.
- [ ] Deploy on Vercel (owner chose Vercel; no backend needed, patches stay local files).
- [ ] X50 support: core is already device-aware (`DeviceModel`), needs an X50 tester.

## Safety rules (non-negotiable)

1. Never write to synth flash memory without explicit user confirmation.
2. Edit-buffer (RAM) operations are always safe — parameter changes, mode changes.
3. Before ANY future write operation: full backup first, verify byte-exact after.
4. The owner's unit is screen-dead: you cannot rely on any physical interaction with it.

## Working with an AI agent / continuing this project

- The owner speaks Spanish; codebase, docs and UI are in English.
- When the synth is connected, validate with `tools/hw/` harnesses — they are the source of truth.
- `sxprobe` CLI usage: `sxprobe "<dst name>" "<src name>" <quietSec> "<hex msg>" [...]` —
  prints `RX <hex>` lines, exits after quietSec seconds of silence (env SXPROBE_MAXSEC caps total).
- Web MIDI cannot be tested in the agent's own browser instance (permission model) — use the
  CoreMIDI CLI path for autonomous validation; the user tests the web UI in their own Chrome.
- Dev server may already be running on port 5173 (check before starting another).
- Owner's other project (FM1-Control) is unrelated but shares the Mac — don't touch it.
