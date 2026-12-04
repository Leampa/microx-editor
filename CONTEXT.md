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

## RESOLVED — bidirectional live sync (2026-12-04 late night)

Blind-unit UX (dead screen): the app polls MODE & STATE every 4 s and shows the real device
mode in the editor header; inbound Program Change (dial in PLAY) auto-refreshes the editor
after 700 ms debounce — the web mirrors the device because for these users the web IS the
display. Key insight: the VALUE dial only edits the parameter under the cursor of the
VISIBLE page — with a dead screen, panel editing is blind luck; recommend editing from the
web instead. Realtime-control CCs only exist in PLAY mode; in EDIT mode the knobs are page
editors (func 41).

User-facing discoveries for future UI info buttons live in **`docs/ux-notes.md`** (Spanish,
written for end users). Key facts: PLAY-mode knobs send sound-controller CCs (74/71/79/73/
75/72/70/76/77/78) that modulate on top of stored params — the modulation can cap the
audible slider range (knob low = slider seems dead; knob at min = nothing audible). NOT a
range bug: cutoff/resonance are correctly 0-99. `src/ui/PerfCcStrip.tsx` displays that CC
layer live in the editor; App.tsx tracks CC 70-79 in `perfCC` state via the port monitor
listener (which now unsubscribes properly on re-open — monitorUnsubRef).


Device→web sync is implemented in `src/midi/sync.ts` (`attachLiveSync`) and validated offline
(`npx tsx tools/hw/test-sync.ts`). Hardware capture facts (`/tmp/midilisten` experiment):

- **Panel edits transmit func 41 spontaneously**: turning the VALUE dial / INC-DEC in an edit
  page emits one PARAMETER CHANGE per step, e.g. `F0 42 30 7A 41 03 00 0B 00 00 00 2A F7` =
  mode 3, id 11 sub 0 (amp level), value 42. Format is identical to the receive direction —
  decode with `decodeValue` (14-bit sign-extended).
- **The synth does NOT echo func 41 it receives** — no feedback loop. The `applyingRemote`
  guard in sync.ts only covers the synchronous setField emit.
- **Realtime-control knobs in PLAY mode send channel CCs, not parameter edits** — knob 1
  (cutoff) emits `Bn 4A vv` (CC 74). Those are performance modulations on top of the stored
  parameter; the program data does not change, so they are intentionally NOT mapped onto
  editor fields. Panel edits in EDIT pages are the real sync source.
- Remote edits apply via `editor.setField(..., {coalesce:true})` so knob sweeps merge into
  one undo step; undo/redo of them transmits back normally.
- IMPORTANT: the inbound listener lives on the shared MidiLink — `openPatchInEditor` must
  call the previous unsubscribe (syncUnsubRef) before attaching a new editor, or listeners leak.

## RESOLVED — parameter-change IDs and live edit mode (2026-12-04 night)

The suspected TABLE 1 synthesis-ID mapping bug was a false trail. Hardware validation now shows:

- TABLE 1 `para` values in `spec.json` are correct for synthesis parameters:
  - post-IFX PAN byte 36 = hex `1E,02` (`[30,2]` decimal in spec.json)
  - OSC1 filter resonance byte 192 = hex `06,02`
  - OSC1 filter cutoff byte 198 = hex `07,00`
  - OSC1 filter EG intensity byte 204 = hex `07,06` (signed)
  - OSC1 amp level byte 250 = hex `0B,00` (`[11,0]` decimal)
- TABLES 5/6 are **not** synthesis maps. They only cover play/performance parameters and arpeggio/control
  parameters. Do not use them to rewrite TABLE 1 synthesis IDs.
- `encodeValue` is correct. Although *19's diagram is confusing, negative values use a sign-extended
  13-bit two's-complement payload split 7/7. Hardware proof: writing `-10` to byte 204 stores raw `0xF6`.
- The old `tools/hw/test-write.ts` used `0x30` for PAN, but PAN is hex `0x1e` (= decimal 30). That harness
  typo explained the apparent contradiction; `tw.ts` had used the correct `0x1e` all along. Fixed.
- Real blocker observed: MODE CHANGE can be ACKed while MODE & STATE still reports PLAY if the panel/UI
  is in a stale or modal state. ACK is not proof of edit mode. The app now verifies with MODE & STATE
  (`src/midi/mode.ts`) before attaching live transmit, with retries and blind-panel instructions.
- Physical blind-panel fallback: press PROGRAM [A], then hold MENU/OK and press PAGE+ once. PAGE+ alone
  only moves through tabs of `0: Play`; MENU/OK+PAGE+ moves to page `1: Ed–Basic`.
- Current hardware validation (`npx tsx tools/hw/tf.ts`) first forces a verified PLAY→EDIT transition,
  then writes/restores 10 representative parameters byte-exactly with zero NACs (see below).
- **Multi-byte fields carry ONE `para` across the MSB/LSB rows** — the upstream extraction left them
  unmapped. Fixed in `spec.json` (errata entry) and validated on hardware byte-exactly:
  - RIFF NO. bytes 58/59 = hex `00,17` → `[0,23]`
  - OSC1 HI SAMPLE NO. bytes 134/135 = hex `02,01` → `[2,1]`; LOW SAMPLE = `02,06` → `[2,6]`
  - OSC1 TUNE bytes 168/169 = hex `05,02` → `[5,2]` (signed, e.g. −100 stores raw 65436 = 0xFF9C)
  - OSC2 equivalents add 0x0D to the idMSB: HI/LOW SAMPLE `[15,1]`/`[15,6]`, TUNE `[18,2]`
  The parameter-change value is the natural integer (not the split MSB/LSB bytes); `encodeValue`'s
  14-bit range covers all of them. After this fix, the ONLY editable program field without a `para`
  is CATEGORY byte 110 (`----` in TABLE 1 — truly not editable via func 41).
- Voice behavior note: SysEx edits apply to NEWLY triggered notes only; sounding voices keep their
  snapshot. Normal HI-engine behavior, same as Korg's original editor.
- Known UI limitation (not blocking live edit): HI/LOW SAMPLE `ui.max` is 469 (the X50 range);
  microX allows 641. The width check still permits writing 470-641 programmatically.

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
7. Write direction VALIDATED on hardware: parameter changes (func 41) work byte-exactly for PAN,
   RIFF/sample/tune multi-byte fields (incl. signed negative tune), resonance, cutoff, signed
   filter-EG intensity and amp level (`tools/hw/tf.ts`). CRITICAL: parameter
   changes are NAC'd (func 24) unless the synth is in the matching EDIT mode — send Mode Change to
   ProgEdit (4E 03), then VERIFY with Mode & State; ACK alone is not sufficient. IDs in spec.json `para`
   are decimal translations of the hex pairs in the official tables (PAN = table hex 1E,02 = para
   [30,2] — send the decimal values raw as the ID bytes). Value encoding is the sign-extended 13-bit
   two's-complement payload split 7/7 (upstream `encodeValue` is correct).
8. Mode & State (func 42) reply byte 5 = current mode (0=CombiPlay, 1=CombiEdit, 2=ProgPlay,
   3=ProgEdit, 4=Multi, 6=Global) — the synth reports what mode it's in even with a dead screen.
   Invaluable for blind units.

**Work plan / pendings: `docs/BACKLOG.md`** (§5 has the confirmed UI direction:
both classic+modern modes, physical-microX aesthetics black/white, themeable screen/knobs) (prioritized, includes the arp-pattern
sequencer feasibility analysis and the PERF-CC sidebar/reset idea).

## Repo layout

```
src/core/       platform-free TS core (ported from x50-editor, MIT): sysex codec, patch model,
                PatchEditor w/ undo-redo, effects defs, spec.json-driven tables, validation
src/midi/       Web MIDI layer: link.ts (ports), session.ts (backup capture, SysexAssembler),
                mode.ts (verified mode changes), sync.ts (bidirectional func-41 live sync)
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
npx tsx tools/hw/tf.ts            # RAM-only live-edit validation; restores all original bytes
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
