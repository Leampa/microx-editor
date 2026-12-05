# Session IV — hardware validation notes (2026-12-05)

This document records results found during the live-hardware part of the session. It does not replace
`CONTEXT.md` or the video/UI refactor notes.

## Checkpoint / smoke test

- `npm run build`: pass.
- `npx tsx tools/test-arp.ts`: pass — 251/251 arp patterns, all 320 bytes, byte-exact roundtrip.
- Dev server answered HTTP 200 at `http://localhost:5173/`.
- CoreMIDI endpoints present: source `microX KEYBOARD`, destination `microX SOUND`.
- Device inquiry: microX member code `09`, firmware `1.0.0b4`, global channel 1.
- Initial MODE & STATE was mode `0` (`COMBI PLAY`). Current-program dump still returned the program edit buffer
  (`Kombat`). Direct remote transition `COMBI PLAY → PROG EDIT` was also tested and MODE & STATE confirmed mode `3`.
- The embedded Devin/Electron browser cannot obtain Web MIDI permission (`Permission to use Web MIDI API was not granted`),
  so browser MIDI validation must happen in the user's normal Chrome/Edge/Firefox instance.

## RAM edit-buffer validation

`npx tsx tools/hw/tf.ts` passed completely again on the connected hardware:

- verified `PROG PLAY` then `PROG EDIT` with MODE & STATE;
- wrote and restored all 10 representative parameters byte-exactly;
- covered PAN, RIFF NO., HI SAMPLE NO., signed TUNE, resonance, cutoff, signed filter EG intensity,
  amp level, and OSC2 multi-byte/signed equivalents;
- no NACs; originals restored.

## Fresh full backup

`npx tsx tools/hw/backup-full.ts` completed and wrote `captures/microx-backup-2026-12-05.syx`:

- size 1,025,695 bytes, 7 messages;
- counts exact: 640 programs, 384 combinations, 128 multis, 40 drumkits, 251 arp patterns, 64 ext.control setups;
- MD5 is identical to `microx-backup-2026-12-04.syx` and `microx-backup-web.syx`
  (`753c8fcd5a1b79ef14a63664c2e38159`), so persistent memory did not change between captures.

At this point in the session no func `6D` message had yet been transmitted. The later controlled experiment is documented below.

## FX internal parameter live edit — newly validated and implemented

New harness: `tools/hw/test-fx.ts`.

Official TABLE 1 mapping confirmed on hardware:

- IFX internal block: parameter id `1F`, sub-id = effect parameter number;
- MFX1 internal block: parameter id `21`, sub-id = effect parameter number;
- MFX2 internal block: parameter id `22`, sub-id = effect parameter number.

Representative results on the current program (`Kombat`):

- IFX `St. Wah/Auto Wah`: whole-byte unsigned (`Response`), whole-byte signed (`Envelope Shape`),
  bit-packed (`Sweep Mode`) and 1-bit (`Low Pass Filter`) writes all read back correctly and restored;
- MFX1 `OD/Hi.Gain Wah`: `Drive`, signed `Output Level: Amt`, packed cutoff/gain fields and `Wah.Sw`
  writes all read back correctly and restored;
- MFX2 `Sequence Delay`: `BPM`, signed `Feedback`, packed `High Damp` writes all read back correctly and restored.

Important nuance: `midifx.txt` marks a few bits `(Reserved)` but gives them sub-ids and footnotes. They are
hardware-maintained status/dependency bits, not user parameters. Example: in `Sequence Delay`, the reserved bit
is 1 only when raw BPM is the MIDI sentinel; writing BPM 240 clears it and restoring raw BPM 43 (`MIDI`) restores it.
The harness therefore validates documented parameter bits byte-exactly and reports those unmodeled status-bit changes
separately. They are not sync errors.

Implementation changes now in the app:

- `src/midi/sync.ts` transmits dynamic FX parameter edits (`change.effect.param`) using the validated block/sub-id scheme;
- inbound panel-originated func 41 messages for `1F/21/22` update the dynamic effect block without echo;
- undo/redo of FX parameter edits retransmits because effect metadata is preserved in history;
- `App.tsx` logs inbound FX edits;
- modern mode Effects module now includes `FxSuite`: type-dependent IFX/MFX1/MFX2 parameter controls, with official
  dynamic-modulation source names for `: Src` fields and raw-value display where `effects.json` has no display scaling metadata;
- offline `tools/hw/test-sync.ts` covers outbound and inbound FX sync;
- `src/ui/TestPanel.tsx` listener leak fixed.

Verification after implementation:

- `npm run build`: pass;
- `npm run lint`: exits successfully; warnings are pre-existing/style-level fast-refresh and React warnings;
- `npx tsx tools/hw/test-sync.ts`: pass;
- `npx tsx tools/test-arp.ts`: pass.

## New CoreMIDI helper

Added `tools/mac/midimsg.swift` and compiled `tools/mac/midimsg`.

Purpose: `sxprobe` is SysEx-only, but PERF CC experiments need channel messages.

- `tools/mac/midimsg send "microX SOUND" "b0 4a 7f"` sends CC74=127 on channel 1;
- `tools/mac/midimsg listen "microX" 2` listens to channel messages and SysEx from the keyboard source;
- smoke-tested send path successfully.

## User manual validation feedback (same session)

Reported by the user with the synth connected and audible:

- Modern-mode parameter editing works: changing parameters in the browser is felt immediately on the synth.
- PERF CC sidebar functionally works and hardware CC activity/reset messages are visible/useful.
- Physical panel VALUE editing could not be validated because this unit's screen is dead; this is an inherent
  blind-navigation limitation, not evidence against inbound sync.
- Real bug found: choosing `→ synth` in the Librarian loaded the new patch into the synth, but the editor kept
  the previous patch name and previously edited values. Refresh then pulled the correct/default values. Fixed by
  making `→ synth` open exactly the same patch object in the editor after transmitting the RAM edit-buffer dump.
- The user queued UX work rather than requesting it immediately: configurable discard warning, reset-to-original,
  compare A/B, persistent patch-context header, PERF rail redesign for hardware banks A/B/C, close/activity handle,
  draggable/responsive placement, LCD menu map, and non-circular PAGE limits. These are recorded in `docs/BACKLOG.md`.


## PERF realtime-control panel iteration (after user feedback)

Implemented a first hardware-shaped redesign of the floating realtime-control panel:

- Bank A is fixed and ordered like the panel knobs: CC74 cutoff, CC71 resonance/HPF,
  CC79 EG intensity, CC72 release.
- Bank B is read from the current patch bytes 116–119 (`KNOB 1..4 ASSIGN`) and displays the assigned
  function name, not just the CC number.
- Bank C is separated as arpeggiator control. User observation of a meaningless `CC6` was correct:
  the manual confirms ARP ON/OFF/GATE/VELOCITY/LENGTH use NRPN MSB 0 plus Data Entry MSB CC6.
  The app now parses the sequence `CC99=0, CC98=2/10/11/12, CC6=value` and displays Gate/Velocity/Length
  as named NRPN controls instead of showing raw CC6.
- Tempo is not an NRPN control; it is the program `TEMPO` parameter and appears as the fourth C-mode tile.
- The panel is draggable, resizable, closable, has a compact PERF handle when closed, highlights touched
  non-neutral controls, and includes `reset active`.
- NRPN output from the web sends the documented sequence on the global channel. MIDI input parsing no longer
  swallows a direct CC6 unless it was actually consumed as part of one of these arp NRPN sequences.

Still pending by ear: exact neutral values for CC70–79. Current reset values remain hypotheses.

## Func 6D arpeggio-pattern live editing — controlled experiment passed

User explicitly authorized a bounded experiment. No flash-write utility or write command was ever sent.
The pre-existing full backup `captures/microx-backup-2026-12-05.syx` was still valid because no persistent
write had occurred since it was captured; additionally the harness dumped the target object before mutation
and restored it byte-exactly.

Harnesses:

- `tools/hw/test-arp-6d.ts` — one scalar step write, dump diff, restore;
- `tools/hw/test-arp-6d-live.ts` — observed the actual arpeggiator MIDI output before/after.

Critical findings:

1. **The printed TABLE 8 parameter byte order is misleading.** The layout that looks like
   `[parameter, 0]` is ACKed but has no effect. The working order is the normal
   `[parameter MSB 0, parameter LSB]` ordering. Example U004/step 1/velocity 10:
   `f0 42 30 7a 6d 00 00 04 00 00 00 08 00 0a f7`.
2. With the corrected encoder, func `6D` changed the requested byte exactly in the single-pattern dump
   (`U004 step 1 GATE byte 33: 100 → 50`) and restored it (`50 → 100`).
3. Live MIDI output validation passed: U004 step-1 velocity `60 → 10` became visible in the actual
   arpeggiator output and was restored. This confirms the edit affects the running pattern, not just a dump.
4. Func `6D` worked while the synth was confirmed in `PROG EDIT`; entering GLOBAL is not required for the
   SysEx write path, even though the panel's official arp-pattern editor lives in GLOBAL.
5. Pattern number in func `6D` is the direct user-pattern index `0..250` (`4` means U004), not the
   program `PATTERN NO.` raw value (`9` means U004 there).
6. Scalar step parameters use `Tone No. 0`; validation covered GATE, VELOCITY and LENGTH.
7. Tone-note writes use the Tone No. field as expected: param `05`, tone 1 changed byte 21 only and restored.
8. Tone bitmask mapping is contiguous and the table layout is easy to misread: param `0A` = T0,
   `0B` = T1, …, `15` = T11. Hardware validation showed the Tone No. field is ignored for these mask writes,
   but the app passes the real tone anyway. Writes were validated on a dormant step beyond LENGTH and restored.
9. Signed PITCH/FLAM writes use the normal func-41-style signed value encoding: pitch `-5` became raw byte
   `0xfb`, flam `-7` became `0xf9`; both restored.
10. The arp object dump reflects func-6D changes immediately. This is volatile internal memory/working state:
    according to the manual it still requires the panel utility `Write Arpeggio Pattern` to survive power-off.
    The project does not send that write command.

Implemented in the app:

- `src/core/sysex.ts` corrected `arpParameterChange` byte order based on hardware falsification;
- `src/core/arp.ts` now has `diffArpPatterns()` and func-6D parameter mapping;
- Arp grid edits can optionally enable **live write**: incremental edits are coalesced for ~25 ms and sent as
  func 6D, RAM-only;
- `revert backup` discards local edits and, when live write is enabled, transmits the inverse diff so the synth
  returns to the backup copy in volatile memory;
- grid editing remains offline by default unless `live write` is explicitly enabled.

Caution: the realtime-control C ARP-LENGTH NRPN layer can shorten the running pattern independently of the stored
pattern length. During one capture it made output look like a one-step pattern even though LENGTH was 8. This is
performance-layer behavior, not a func-6D error.

## Observed arp playhead visualization

The arp grid no longer keeps every recently matched note lit for a fixed ~520 ms window. It now separates:

- green flash: actual observed MIDI note-ons correlated by pitch/tone;
- blue playhead column: estimated current step, anchored to observed note timing and extrapolated using
  program TEMPO + RESOLUTION;
- automatic horizontal follow when the playhead approaches the edge of the visible grid.

The estimator is labeled as straight-time; SWING can make it approximate. This is a visualization aid, not proof
of device-internal phase.

## Pending validations requiring the user/panel/ears

These were not falsely marked complete:

1. Browser smoke test in real Chrome/Edge/Firefox: Enable MIDI → Identify → Mode & State → Dump current program → Edit current program.
2. Bidirectional panel/web UX validation: physical VALUE/panel edits into web, web sliders into synth, undo/redo into synth,
   panel program-change auto-refresh.
3. PERF CC neutral-value ear experiment for CC70–79, especially CC74 cutoff. Current values in `PERF_RESET` remain hypotheses.
4. Classic-mode comparison against a working-screen microX: PAGE−/PAGE+, PAGE MENU, tabs, cursor movement, VALUE-dial behavior,
   field placement by page/tab.
5. Browser/user audition of the newly validated func `6D` live-write grid. The hardware experiment itself is complete;
   remaining validation is UX-level: whether edits feel immediate and whether the playhead inference matches what is heard.

## Proposed PERF CC experiment protocol

Use a sound with clearly audible filter envelope/resonance. Keep everything RAM-only.

For each CC:

1. Move the corresponding physical knob and confirm the web rail or `midimsg listen` sees the CC number/value.
2. Turn the knob low enough that the audible effect is obvious.
3. Trigger a fresh note/chord (CCs affect performance layer; program data does not change).
4. Send candidate reset values from the sidebar or with `midimsg`, especially:
   - CC74 cutoff: compare 127 vs 64 after the knob was low;
   - CC71 resonance, CC79 EG intensity, CC73 attack, CC75 decay, CC72 release, CC70 sustain,
     CC76 LFO speed, CC77 LFO depth, CC78 LFO delay: compare 64 vs 0/127 as appropriate.
5. Record which value restores the unaffected/center sound. Do not infer from MIDI spec alone — the result is empirical.

Suggested cutoff-specific test:

```bash
tools/mac/midimsg send "microX SOUND" "b0 4a 00"   # extreme low control layer
# play a note — should be dark/restricted if CC74 acts as a cap/negative offset
tools/mac/midimsg send "microX SOUND" "b0 4a 7f"   # candidate 127
# play a new note — does full brightness/range return?
tools/mac/midimsg send "microX SOUND" "b0 4a 40"   # candidate 64
# play a new note — is this the real neutral instead?
```

The result must be written back into `src/ui/modern/PerfCcRail.tsx` only after ear validation.

Follow-up UI iteration: the floating PERF window was replaced by a docked sidebar after user feedback.
It can sit left/right, collapse to a narrow activity strip, compact/expand, uses smaller knobs, and no longer
floats over module content. Bank B values are explicitly last-seen/live values because patches store knob
assignments, not physical knob positions.

Bank-C bake implemented: each ARP NRPN tile now has `↓patch`. It writes value-64 into the corresponding stored program control field (`Arp.Gate/Velocity/Length Control`) and then resets the live NRPN layer to 64, avoiding double application. RAM-only; no flash write.

Bank-C bake was rolled back from the UI after manual testing: the interaction was not intuitive and the user observed reset/jump behavior rather than a clear transfer into stored patch controls. The idea remains valid but must be hardware-validated byte-exactly first (including mode requirements, signed mapping, live-layer reset ordering, and UI refresh semantics) before being exposed again.

## Arp performance layers — octave/velocity/scan-zone validation passed

Harness: `tools/hw/test-arp-performance.ts`. RAM-only, using factory user pattern U005 because with one input
note its `As Played` type produces a clean one-tone pitch sequence. The harness restores U005 octave motion,
program bytes 96–107, and the original mode; it never sends Write/flash commands.

Hardware-validated octave behavior with input C4(60), OCTAVE=3, resolution 16th:

- **Up:** `60×4 → 72×4 → 84×4 → repeat`
- **Down:** `84×4 → 72×4 → 60×4 → repeat`
- **Both:** `60×4 → 72×4 → 84×4 → 72×4 → repeat`
- **Parallel:** base + **top octave only** simultaneously. With OCTAVE=3 the observed pairs are `60+84`;
  no intermediate `72` is generated. With OCTAVE=2 the earlier capture produced `60+72`.

Important correction versus intuition: octave expansion is always **upward** from the played/base octave.
`Down` reverses the playback order within that upward range; it does not create notes below the input note.
The viewer inference was updated accordingly.

Hardware-validated velocity behavior:

- Program `VELOCITY=40`: input velocity 100 still produced arp note-ons at velocity 40.
- Program `VELOCITY=Key`: input velocity 33 produced arp note-ons at velocity 33.
- Program `VELOCITY=Step` with U005: observed `33,64,64,64` repeating. This is correct because U005 step 1
  itself is `Key`, while steps 2–4 are fixed 64. Thus per-step `Key` cells still follow the triggering input.

Hardware-validated scan-zone behavior:

- Key zone `C-1..B3`: injected C4(60) produced zero arpeggiated MIDI note-ons; B3(59) produced the arpeggio.
- Velocity zone `50..127`: velocity 30 produced zero arpeggiated MIDI note-ons; velocity 90 produced the arpeggio.

Interpretation for UX/manual explanation:

- Scan Zone is a **triggering split**, not a second audio bus. Notes outside the key/velocity zone do not trigger
  the arpeggiator; the manual states they can be played normally/directly.
- In Program mode there is no evidence of a separate mixer volume for direct keyboard notes versus arpeggiated
  notes: both feed the same program sound. The perceived independent “volume” is primarily velocity/brightness:
  arp velocity can be fixed/Key/Step plus the realtime C ARP-VELOCITY offset, while direct notes use played velocity.
- In Combination/Multi mode the architecture differs: dual arpeggiators A/B and separate timbre volumes can create
  genuinely independent balances, but that is outside the single-Program grid.

UI consequences implemented:

- Test keyboard now exposes editable Scan Zone key/velocity ranges, `full` and `split B3/C4` presets, and dims
  keys outside the current key scan zone. This makes the split visible while testing.
- Arp live inference now uses the corrected upward-only octave/Parallel model.
- The arp tutorial explains scan-zone split, velocity-versus-volume, direct keyboard layer, and octave semantics.
- Note naming was unified to the microX/Korg convention (`0=C-1`, `60=C4`, `127=G9`); the modern editor previously
  displayed note names one octave lower than the classic mode/test keyboard.

## Follow-up caveats on arp performance validation

Further experimentation exposed important limits in the first performance-layer conclusions:

- The correct NRPN LSB for realtime `ARP-LENGTH` is `0x0C` (not `0x09`). An early octave-motion capture was therefore contaminated when the length layer was not actually centered. The exact temporal phase/repetition rule of octave motion still needs a cleaner dedicated experiment; the safe UI inference is only that the expansion uses upward octave pitches, while Parallel consistently uses base plus the top octave of the selected range.
- U005 is no longer a clean factory object in the synth because interactive live-write testing may have edited it. Later harness results depending on factory U005 step data are therefore not authoritative unless the object is reinitialized from the backup first.
- Tone-bit func-6D writes do change the dumped pattern memory bit-for-bit. However clearing a sounding bit did not immediately silence the already-running arpeggio in the exploratory harness, and simply restarting/retriggering did not conclusively reload it. Treat tone-cell structural edits as potentially requiring a fresh pattern/program reload until this is isolated cleanly. Scalar step edits such as velocity have already been proven live.
- A quick dormant-step probe confirmed contiguous bit-position parameter ordering `0A..15` for the mask bytes, but this does not by itself prove playback refresh semantics.

These caveats do not affect the validated scan-zone results or the fixed/Key/Step velocity results from the clean first run, but they are the reason the UI now labels structural-edit refresh cautiously and exposes `restart arp` rather than claiming perfect immediacy.
