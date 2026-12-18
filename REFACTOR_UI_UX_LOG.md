# REFACTOR UI/UX LOG — mIniX Sync project

Branch: `UXRefactor` (from `main` @ `850f9d0`). The user creates the PR manually after testing.
ACU usage cannot be measured from inside the agent environment → conservative mode: P0 first, frequent checkpoints.

## Status
- **P0: complete** (committed locally, see Commits).
- **P1 (partial): parametric visualizers + arp live-write banner — complete** (committed locally).
- **P1 batch 2: complete** (layout map, curve widgets, categories, session persistence, joystick, sequencer foundation).
- **Connect pipeline VALIDATED ON REAL HARDWARE** 2026-12-05 (see Verification).
- Remaining: see "Pending" below.

## Baseline verification (before any change)
- `git status`: clean, `UXRefactor...origin/UXRefactor`, HEAD `850f9d0`.
- `npm run build`: PASS (only the >500 kB chunk-size warning).
- `npm run lint`: EXIT 1 — **pre-existing** error `tools/hw/test-arp-performance.ts:20:7 Identifier 'note' has already been declared`
  (hardware harness, not app code) + pre-existing fast-refresh / set-state-in-effect / refs warnings. Left untouched on purpose.

## Done (P0)
1. **Connection pipeline** (`App.tsx` `connect()` + `ConnectionPanel`): one click "Connect microX" runs
   `access → ports → identify → mode → dump → ready` and opens the editor. Stepper with icon+text per step.
   Auto-runs on load if MIDI+SysEx permission is already granted (pref, default on).
   Port pairing now prefers `/micro\s*x|x50/i` pairs (macOS: `microX KEYBOARD` → `microX SOUND`; the old equal-name logic missed them).
   Non-PROG device mode = warning, not blocker (COMBI PLAY still returns the program buffer — session IV).
   Plain-language errors: permission denied, no ports, no Device Inquiry answer, incomplete dump; Retry + "choose ports manually".
   Toasts: "Connected to microX", "Edit buffer synchronized", "Live sync active". Offline/librarian mode untouched.
2. **Sticky header** (`AppHeader`): mIniX wordmark, LED + text status (offline/connecting/connected/live sync/error),
   model·fw·ch, device mode, LCD-chip patch name, modified pill, undo/redo, last modified param, pinned param
   (knob for numeric fields, option text for enums), Modern/Classic switch, Settings. Compacts on scroll (72/24 px hysteresis, rAF).
3. **Settings modal** (`SettingsModal`): Appearance (themes, overrides, density), Workspace (pinned param, discard
   confirmation, module visibility, reset layout), Device/MIDI (status, ports, auto-connect, advanced manual actions),
   Backup/SysEx (full backup + download, import .syx for librarian, RAM-only copy), Project (name, purpose, repo,
   upstream attribution, donate/community placeholders in `src/ui/shell/projectLinks.ts`). Focus trap, Escape, backdrop, focus restore.
4. **ModuleGrid**: focusable grip button, keyboard reorder (arrows on grip, aria-live announcement), drop indicator,
   ▲/▼ in Customize, Reset layout in toolbar, shared layout store (Settings ↔ grid), overflow-safe grid template.
5. **Signal-flow modules**: Program → OSC1 → OSC2 → Filter1 → Filter2 → Amp → NEW Modulation (Pitch EG + LFOs) → FX → Arp → Arp grid → Test keyboard → Librarian.
   Layout key bumped to `modern-v2` (old saved layouts are ignored once → new default order).
   `SpecModule` renders three bands per section: choices / dense knobs / wide sliders.
6. **Discard confirmation** (pref, default on) before librarian open/send, manual refresh/edit, re-connect.
   Never gates the automatic panel Program-Change refresh (the synth already changed).
7. **Pre-existing CSS bug fixed**: `tokens.css` was only pulled in via a CSS `@import` that the rolldown-vite pipeline dropped;
   now imported from `design/theme.tsx` and `design/index.ts`. Also `.mx-card { margin: 0 }` neutralizes the legacy global `section` margin.
8. Log is now a collapsed `<details>` with entry count.

## Done (P1, partial)
1. `src/ui/viz/` — `models.ts` (pure EG/LFO/filter point models), `ParameterVisualizer.tsx` (`EnvelopeViz`, `LfoViz`,
   `FilterViz`, `VizPanel` toggle persisted in `minix-sync:viz`), `moduleViz.tsx` (null-safe editor wiring), `viz.css` (LCD look).
   Wired at the top of Filter 1/2 (response + filter EG), Amp (OSC1 solid + OSC2 dashed), Modulation (pitch EG + OSC1 LFO1/LFO2).
   Every frame is captioned "parametric estimate · not audio"; times are relative units, not seconds; PERF CC not included.
   19/21 LFO waveforms modelled; `Guitar` and `Triangle Random` show "shape not modelled" instead of a guess.
   Amp EG has no RELEASE LEVEL in the spec → release drawn to 0.
2. Arp grid: when `live write` is on, a styled warning banner replaces the dim text:
   "LIVE WRITE · volatile RAM only — not flash Write. Structural tone-cell edits may need 'restart arp' or a retrigger…".
   `ArpPatternViewer` logic untouched.

## Files touched
- New: `src/ui/shell/{AppHeader.tsx, ConnectionPanel.tsx, SettingsModal.tsx, Toasts.tsx, prefs.ts, projectLinks.ts, shell.css}`
- Modified: `src/App.tsx`, `src/ui/design/{ModuleGrid.tsx, ModuleCard.tsx, design.css, index.ts, theme.tsx}`,
  `src/ui/system/ModuleGrid.tsx`, `src/ui/modern/{ModernWorkspace.tsx, fields.tsx, modern.css}`
- **Not touched**: `src/core/`, `src/midi/`, arp grid logic (`src/ui/arp/`), classic mode.

## Design decisions
- Header is the always-visible "display" for blind units: patch name in an LCD chip, status never color-only.
- Manual MIDI actions moved to Settings → Device (advanced), the happy path is one button.
- Prefs in `localStorage` `minix-sync:prefs`; theme stays `microx-editor:theme`; layout `modern-v2`.

## MIDI/SysEx risks (review when testing with hardware)
- `App.tsx` pipeline functions now take explicit args (`openPorts(in,out)`, `identify()`, `probeModeState(id)`,
  `probeCurrentProgram(id)`, `openPatchInEditor(p, id)`) to avoid stale React state inside one async flow.
  Logic inside (ensureProgEdit, attachLiveSync, unsubscribe refs, 4 s poll, NRPN, 6D queue, PC debounce) is unchanged.
- Auto-connect on load sends Device Inquiry + MODE&STATE + current-program dump request + mode change to PROG EDIT
  (same as the previous manual flow). Disable in Settings → Device if undesired.
- Header status "error" persists after a failed pipeline until the next successful connect.
- No hot-plug (`statechange`) handling yet.

## Mobile notes
- Header wraps at 1024/768; modal goes single-column with horizontal tabs < 760 px; `.modern-wrap` stacks at 768.
- Needs mobile-first redesign later: PERF rail (fixed 286 px), arp grid (48 columns), test keyboard, classic LCD page area.
- Touch DnD is not supported by HTML5 drag events on iOS — keyboard/▲▼ reorder is the fallback.

## Verification
- `npm run build`: PASS. `npm run lint`: only the pre-existing `tools/hw/test-arp-performance.ts:20` error.
- Headless Chrome smoke (offline, no Web MIDI permission available to the agent): home 1280/1024/768, settings sections,
  connect-error state, compact header on scroll, classic mode, customize + keyboard reorder, editor open/dirty/pinned,
  white/black/night, compact density. No horizontal overflow.
- **Not validated**: real Web MIDI pipeline in Chrome, live sync LED/toasts, hardware. Requires the user.

## Done (P1, batch 2)
1. **Knob/InfoButton fix**: knob fields are column layout with ellipsized label row; `.mflabel` rows hosting an
   InfoButton no longer clip the popover (the popover was completely invisible before — root cause of the user's report).
   Slider fields no longer duplicate the raw value under the number input.
2. **Layout map**: Customize removed from the grid toolbar; Settings → Workspace now has a 3-column drag-and-drop
   map (wide modules span full rows) writing live to the shared layout store; keyboard reorder + visibility switches.
3. **Curve widgets**: `viz-filter1/2`, `viz-amp`, `viz-mod` as wide modules, `defaultHidden` until enabled in the map.
   Embedded VizPanels unchanged.
4. **Librarian categories**: real names decoded from the backup's global data (program cat names at global bytes 328-583,
   combination 584-839). Validated: Kombat A000=12 MotionSynth + video examples; Groovy Monsters combi=13 Complex & SE.
   Video grid is column-major. Filter chips + per-row category + search matches category.
5. **Session persistence**: autosave dirty editor to `minix-sync:session` (1 s debounce) + restore banner;
   export/import patch as single fn-0x40 edit-buffer `.syx` (import rejects full backups with librarian-directed error);
   "⇪ synth RAM" push button (guarded, skips confirm when pushing the same bytes already open).
6. **Joystick**: X=pitch bend (springs to center), Y+=CC1, Y-=CC2; ~30/s throttle; keyboard arrows; channel messages only.
7. **Step sequencer foundation** (`src/ui/seq/`, self-contained, no core/midi imports — reusable):
   `types`/`engine` (25ms tick, 100ms lookahead, swing, tie-overlap handling, panic-on-stop, tempo-continuous) /
   `recorder` (overdub quantize) / `SeqGrid` (paint/erase/velocity-drag, Korg note names) / `StepSequencer` (transport,
   persisted in `minix-sync:seq`). Design doc: `docs/step-sequencer-design.md`.
   Validated offline: `npx tsx tools/test-seq.ts` — all pass.
   Module `seq` in modern mode; sequencer playback validated silent-safe offline.
   CAVEAT documented in module info: synth arp output notes also arrive in the input stream and would be recorded.

## HARDWARE VALIDATION 2026-12-05 (headless Chrome, permission granted via CDP, real microX fw 1.0.0b4 ch1)
- Auto-connect fired on load: inquiry → mode & state (PROG EDIT) → 444-byte dump "TranceBellPad" → editor open.
- Log confirmed: "synth confirmed in PROG EDIT — live sync is bidirectional", toasts fired, LED = live sync.
- No parameters written; mode change to PROG EDIT is RAM-only. Screenshot: /tmp/minix-shots/v5-hardware-connect.png.

## Done (sequencer deep work, user-requested)
1. Tempo sync both ways with the program TEMPO the arp uses (byte 96, 40-240, func-41 RAM-only).
   Hardware-verified headless: seq showed 137 = TranceBellPad tempo, badge ⇄ARP.
2. Metronome: local WebAudio wood-click (FM1-inspired), beats + bar accent, scheduled ahead on the
   audio clock from engine emission timestamps. Toggle in transport.
3. Note duration capture in live rec: note-offs tracked per pitch, held time → gate (0.25-step quantize),
   chords record whole, loop-wrap correct, edits-while-holding win, disarm finalizes.
4. Sustained notes visible as tails in the grid; edit mode + len brush + edit panel (length/velocity/delete).
5. Critical clock fix: rec quantization used mixed clocks (Date.now vs performance.now) — events now carry perfAt.
Tests: tools/test-seq.ts extended (duration/chord/wrap/restruck/edit-wins/disarm) — all pass.
Hardware-verified screenshots: v6-seq-editmode.png.

## Done (sequencer round 2 + favorites + profile, user feedback batch)
1. Click: beats now uniform-strong (the accent was masking them), bar accent = first beat of each 4/4 bar
   so 32/48-step loops mark every bar seam; volume slider in transport.
2. Step recording: rec armed with transport stopped = step entry. Keys write at the cursor with the brush
   length and advance on release; chords write whole; rest ▸ / ◀ buttons; click a step number to reposition;
   cursor column highlighted.
3. Live rec fixes: (a) events now carry a monotonic id — the old index watermark misaligned permanently once
   the host array hit its 400-event cap (the breakage with chords/fast playing); (b) chord snap — tones within
   40 ms share the quantized step instead of splattering across the boundary; regression tests in test-seq.ts.
4. Wrapped tails: gates crossing the loop end draw their continuation from step 1 (dotted left edge) — the
   sustain was already correct in the engine (absolute-time note-offs, tie logic), the loss was visual.
5. Pattern slots: named slots in localStorage + JSON export/import (minix-sync seq-patterns v1, validated merge).
6. Click volume slider (0-100).
7. Librarian favorites: subtle circle per row (empty = not fav, filled accent = fav), favorites tab across kinds,
   cache-clear warning in the tab.
8. App profile: Settings → Backup/SysEx exports/imports ONE versioned JSON (minix-sync-profile v1) holding every
   minix-sync:* key — favorites, seq slots/sketch, layouts, prefs. This answers the format question: JSON because
   it is human-readable, diffable, mergeable and a few KB — binary buys nothing here.
9. PERF rail no longer slides under the sticky header (top offset below compacted header).

## Done (chord recording root-cause fix)
Live-rec chord tones were consumed in one synchronous pass, but each write was computed
from the render-time pattern snapshot — the writes overwrote each other and only the last
tone survived (exactly the reported "graba una nota de un acorde de 3"). The chord snap
was working; the commits were racing. Fix: recorder writes are now functional updaters
folded by React in order against the freshest state (setPattern signature changed to
updater style; closeNote guard evaluated inside the updater). Regression test simulates
React's batched-write semantics: three tones in one pass all land. If chords STILL drop
notes after this, the next suspect is upstream: the arp consuming keys when running/latched.

## Done (multi-lane sequencer, user-requested)
- SeqSong: shared loop (length/spb/tempo/swing) + up to 8 lanes (A-H): name, mute, solo, per-lane
  MIDI channel (drives different COMBI timbres), events. mergeSong() folds audible lanes for the engine;
  per-note ch stamping; engine offs/panic carry channels. Lane bar: select/rename (dbl-click)/mute/solo/
  channel/duplicate/remove(confirm)/add. Recording + step entry + editing always target the active lane.
  Ghost notes: other audible lanes render as dashed outlines behind the active lane.
- Section workflow: solo lanes = intro/A/B/bridge switching; duplicate = fast variations.
- Persistence: serializeSong v2 (lanes + flags) in autosave, slots, export; parseSong migrates v1 files.
- Tests: merge/mute/solo/channel stamp/roundtrip/v1 migration — all pass.
- Verified headless on hardware: lanes A|B|C render, ghosts, mute dim, tempo bound at 120 ⇄arp.

## Done (song mode chain + multi-select, user-requested)
- Song mode: layers|song toggle; chain = ordered blocks {lane, repeats}; the engine plays one
  lane's loop per block and swaps at bar boundaries (listener runs BEFORE boundary-step notes
  are read — the new lane takes effect on the seam itself). Chain loops; the playing block
  lights up; mute/solo don't apply in song mode (documented in tooltips).
- Chain strip UI: −/+ repeats, ◀▶ reorder, ✕ remove, +lane append, auto-seeded from lanes on
  first song-mode toggle. Persisted in song v2 (slots/autosave/export).
- Multi-select in edit mode: click = single select, shift/ctrl+click toggles membership,
  drag on empty cells draws a marquee rectangle selecting every note inside; crosshair cursor
  on empty cells. Edit panel with N>1 offers set-vel / set-len / delete-all; Delete key works.
- Pure chain helpers (chainStart/chainAdvance) shared between component and tests.
- Verified headless: chain A×2→B×1 renders, playing block highlights, edit crosshair present.

## Pending (ordered)
1. P1 — sequencer deep work (see docs/step-sequencer-design.md roadmap v2: gate drag edit, replace mode, undo,
   pattern slots, tap tempo, MIDI clock). SeqGrid paint with real pointer drag needs user testing.
2. P1 — arp grid deep redesign (zoom/density, drag-paint velocity/gate lanes, note-name row labels) inside
   `src/ui/arp/ArpPatternViewer.tsx` — respect select/paint, clear, blank melodic/rhythm, fixed tone pitches, restart arp.
3. P1 — test keyboard character (key depth, web/MIDI-in/both states, octave/velocity/latch controls, scan-zone legibility).
4. P1 — PERF rail polish (fixed 286 px width; collapse below ~900 px).
5. DONE — knob label/info clip fixed in dc91a2a.
6. Viz — optionally a tab-aware viz (OSC2 LFOs in Modulation), Guitar/Triangle Random shapes if documented.
7. P2 — true free-position "tetris" layout (the map is order-based packing, by design for now).
2. P2 — responsive finesse, micro-interactions, classic polish, mobile docs.

## Commits
- `03d5dfa` mIniX Sync P0: one-click connect pipeline, sticky header, settings modal, workspace UX
- `f01a32b` mIniX Sync P1: parametric EG/LFO/filter visualizers and arp live-write banner
- `dc91a2a` Fix knob field layout: labels visible, info popovers no longer clipped
- `22a7f8a` mIniX Sync P1: layout map, curve widgets, librarian categories, session persistence, joystick, step sequencer foundation
- `e9baf02` sequencer: tempo sync, metronome, duration capture, sustained-note editing
- `0c3f17a` sequencer round 2: click beats/volume, step entry, rec robustness, wrap tails, slots; favorites + profile; rail fix
- `c05e85f` recorder: functional-updater writes — chord tones no longer overwrite each other
- `e57d676` multi-lane sequencer: A–H lanes, mute/solo, per-lane channel, ghosts, v2 storage
- `b60027f` song-mode chain (blocks lane×repeats, live highlight) + multi-select marquee editing
- `c3ccf7e` multi-lane chain steps: a song step can hold a SET of lanes playing together
  (e.g. step 2 = B+C ×2). SeqChainBlock is now {lanes:number[], repeats:number} — repeats
  belong to the step. Old {lane,repeats} files auto-migrate. Chain strip renders stacked lane
  names; click a name to remove it from the step; lane chips are draggable — drop on a block
  to add it to that step, drop on the 'drop lane' zone to append a new step. Engine merges the
  step's lanes via chainBlockPattern (mute/solo still ignored in song mode). Tests updated.
- `39a4369` song chain → SECTION COLUMNS: each chain step is now a card — editable
  name (intro/verse/…), lanes stacked vertically inside (drop to add, click to remove),
  per-step ×N repeats, reorder ✕, and a per-section ▶ CUE button: while playing it jumps
  to that section at the next loop boundary; while stopped it stages it as the start point.
  '+ section' appends an EMPTY section = a legal rest (silent for its repeats); empty
  blocks no longer get filtered by normalizeSong. SeqChainBlock gained name?: string.
  Piano roll: wheel inside the map scrolls the 0..127 register window (ctrl/horizontal
  wheel pass through), 'v-zoom' slider sets row height, right-edge register track shows
  window position (click jumps, ⌖ centers on the notes); the window auto-recenters when
  all notes fall outside (lane switch / loaded slot).
  LESSON: headless-Chrome validations MUST stop the transport before killing the browser —
  a leftover play state keeps emitting notes + click to the real synth.
- (this batch) BUGFIX — engine appeared dead (one click then silence, no notes): root cause
  was NOT the engine but a React render loop starving the main thread. `handleWebNotesChange`
  (ModernWorkspace) was a fresh closure each render; ArpTestKeyboard's notes effect depends
  on it, so it re-fired every render and `setWebNotes` received a NEW array → state change →
  render → refire → "Maximum update depth exceeded" floods. The churn starved the engine's
  scheduler. Fix: useCallback + content-dedupe inside the functional updater (identical sets
  return prev → bail). Diagnosed via CDP console.error wrapper capturing the dispatch stack.
- (this batch) DRUM MAP per lane — when the loaded program has OSCILLATOR MODE=Drums
  (byte 108 bits0-1), the kit number is read from the OSC1 "HI SAMPLE NO." word
  (byte 134-135, verified against real backup: program "House Kit" → kit 5, etc.).
  Each lane chip gets a `dr` toggle (disabled when no drum program is loaded);
  a flagged lane renders the kit's populated keys only, labelled with the real
  ROM sample names and a colored choke-group tag (EXCLUSIVE GROUP). Kit data was
  generated into src/core/drumkits.ts from the official Voice Name List (923 drum
  sample names, pages 36-38) + the per-key layout decoded from a real all-kits
  dump in captures/ (TABLE 7: 16B name + 128 keys × 32B; hi sample +2/+3,
  lo +14/+15, exclusive group +28, note-on enable +29 bit2). Regen: tools/gen-drumkits.ts.
  SeqGrid's register window was refactored to index-based so a custom rowSource
  (kit rows) shares the same scroll/nav/fit math as the chromatic piano.
- (this batch) DRUM MAP per lane — when the loaded program has OSCILLATOR MODE=Drums
  (byte 108 bits0-1), the kit number is read from the OSC1 "HI SAMPLE NO." word
  (byte 134-135, verified against real backup: program "House Kit" → kit 5, etc.).
  Each lane chip gets a `dr` toggle (disabled when no drum program is loaded);
  a flagged lane renders the kit's populated keys only, labelled with the real
  ROM sample names and a colored choke-group tag (EXCLUSIVE GROUP). Kit data was
  generated into src/core/drumkits.ts from the official Voice Name List (923 drum
  sample names, pages 36-38) + the per-key layout decoded from a real all-kits
  dump in captures/ (TABLE 7: 16B name + 128 keys × 32B; hi sample +2/+3,
  lo +14/+15, exclusive group +28, note-on enable +29 bit2). Regen: tools/gen-drumkits.ts.
  SeqGrid's register window was refactored to index-based so a custom rowSource
  (kit rows) shares the same scroll/nav/fit math as the chromatic piano.
- (this batch) Combi/multi → synth clarified: editBufferDump already sent the right
  fn per kind, but openPatchInEditor then ran ensureProgEdit and mounted the combi
  bytes in the program editor (garbage fields). Now non-program patches send the
  dump + say "press COMBI/MULTI on the panel to hear it"; `edit` on a combi is
  refused with an info message (editor is program-only). ModuleDef.info widened
  to ReactNode; the seq module info now carries a compact PROG-vs-COMBI channel
  diagram (.mx-diag) explaining timbre/channel routing for drum lanes.
- FACT CHECK on the real backup: all-programs dump = 640 records × 444 bytes
  (512 + 128 GM). Drum programs sit mostly at index%16==4 (A-004 "Hard Style
  Kit" kit=6, A-148 "Standard Kit 1" kit=0). "Studio Stage EP" = A-001 Single —
  the user's piano→drums wheel observation is just adjacent program slots.
- (this batch) BUGFIX — patch change bounce ("plays 1s then returns to previous patch").
  Root cause VERIFIED on hardware with sxprobe/midimsg: while parked in PROG EDIT
  (the app's resting state for live sync), the microX discards Program Change
  entirely — MODE & STATE doesn't even update its program field, the buffer never
  reloads, the panel's audition just reverts. Fix in `refreshEditor(reselectPc)`:
  on an incoming panel PC the app now drops the synth to PROG PLAY (ensureMode
  w/ retry), re-drives bank select (CC0/CC32 tracked in the monitor) + the PC it
  saw, waits, then reads the buffer and re-enters PROG EDIT as before. Verified:
  ProgEdit + PC ignored → play + resend lands "Vibraphone" in buffer + state.
  Manual refresh button unchanged (no reselect arg).
- (this batch) BUGFIX — COMBI button on the panel was dead while USB/app connected.
  Cause: the PC handler treated EVERY incoming 0xc0 as "program changed" and ran
  refreshEditor → ensureProgEdit, which yanked the synth back to PROG EDIT ~700ms
  after the user pressed COMBI (combi selection emits a PC; the synth also emits
  an unsolicited MODE & STATE on mode change — observed). Fix: the PC-triggered
  refresh now queries MODE & STATE first; if the synth isn't in a PROG mode it
  logs "respecting it" and returns without sending anything. Re-drive of the PC
  only happens when actually in PROG EDIT; in PROG PLAY the PC already committed
  and we go straight to the buffer re-read.
- (this batch) Live patch name in COMBI/MULTI — the header patch chip used to stay on
  the last program ("KOMBAT") while in combi mode. New `probeLivePatchName` requests
  the currentCombination/currentMulti dump (fn 19/16 → 49/4a; name at data[0..15],
  verified: "Mix it Up" on the real unit) and mirrors it in the header. Refetched on
  each combi PC (refresh path) and once per entry into a non-PROG mode (mode poll);
  cleared back to the editor patch name on return to PROG.
- (this batch) `→ synth` on combination/multi now also mode-changes the synth to
  COMBI PLAY / MULTI so the loaded patch actually sounds — before, the dump sat in
  the combi buffer silently until the user pressed COMBI on the panel ("hace pausa
  y no se mueve"). Other kinds (drumkit/global/arp) keep the old send-only path.
- (this batch) `edit`/`openPatchInEditor` no longer yanks the synth out of
  COMBI/MULTI: new `respectForeignMode` opt checks MODE & STATE first and opens the
  program editor locally (no ensureProgEdit) when the synth is in a non-PROG mode.
  Used by the connect probe and the librarian `edit` path. `→ synth` on a program
  keeps pulling to PROG EDIT on purpose (= "make the synth play this").
- (this log update)

## Next session (cheap model)
Start from "Pending" item 4 (small SmartField InfoButton layout fix), then item 1 (arp grid) in small commits.
Run `npm run build`, `npm run lint` (only the pre-existing tools/hw error), `npx tsx tools/test-arp.ts` after arp changes.

## Push
Not pushed. Requires explicit user approval; only `origin UXRefactor`.

## User test checklist before opening the PR
1. Chrome/Edge: open app with synth connected → click Connect microX → stepper reaches ready, editor opens, LED shows "live sync".
2. Change program on the panel → editor refreshes; edit a knob in the web → synth follows; undo/redo in header.
3. Settings → Device: manual ports + Identify / Mode & state / Dump / Refresh still work.
4. Settings → Backup: full backup + download; import .syx into librarian.
5. Drag modules, keyboard reorder (focus grip + arrows), hide/show, reset layout; reload persists.
6. Arp grid live write / restart arp unchanged.
7. Themes white/black/night, compact density, 1280/1024/768 widths.

## Session 2026-12-09 — Combination mini-editor (branch `feaeture/CombinationAndDetails`)

- `src/core/combi.ts` (new): TABLE-2 timbre codec — `readTimbre`/`combiTimbres` decode the
  8×28-byte blocks at offset 128 (bank A-E/G/g(d), ch 0-15/16=Gbl, status INT/Off/EXT/EX2,
  vol, pan RND/L..C..R, transpose, detune int16, portamento, zones, arp assign, bus).
  `applyTimbreParam` mirrors subs 00-03 onto dump bytes; `combiTimbreParamChange` emits
  func 41 — **COMBI PLAY ids are timbre 0-7 (TABLE 5), COMBI EDIT ids are 1-8 (TABLE 2,
  paper-verified only — probe before trusting)**. `bankProgramValue(bank,prog)=bank*128+prog`
  (0..0x2FF; g(d)=6 is not encodable).
- `tools/test-combi.ts` (new): verified against the owner's real all-combis capture
  ("Groovy Monsters" T1=D069/gbl/INT, T6=E020/ch3, T8=Off) — all pass.
- `App.tsx`: `activeCombi` state — populated everywhere the live-name probe ran before
  (entry to combi mode, combi PCs, `→ synth` on a combi); cleared on PROG/MULTI return.
  New `combiTimbreEdit(timbre, sub, value)`: local mirror always, func 41 only when
  MODE & STATE says combi — no mode forcing. Inbound func 41 in combi modes mirrors
  panel-side timbre edits (subs 00-03) back into the module.
- `src/ui/modern/CombiModule.tsx` + module `combi` (wide, after Program): 8-row timbre
  table — program select resolved against the loaded backup (fallback `D069`-style ref),
  ch, status, vol, pan editable when `combiLive`; transpose/key/vel zones read-only;
  `prg` opens the timbre's program in the editor (respectForeignMode keeps combi mode).
- `StepSequencer`: new `drumKitForLane` prop — per-lane kit resolution takes precedence
  over the editor-program kit (null = no kit, `dr` disabled). ModernWorkspace resolves
  lane.ch → timbre on that channel (16=Gbl follows global) → its program (banks A-E
  only, via backup) → OSC MODE=Drums → DRUM_KITS[HI SAMPLE NO.]. Setting a lane's
  channel onto a drum timbre auto-flags `dr`.
- Verify: `npm run build` PASS; `npm run lint` unchanged (only the known tools/hw error);
  `npx tsx tools/test-combi.ts` + `tools/test-seq.ts` pass.
- NOT verified on hardware yet: func-41 acceptance of n,00-03 in COMBI PLAY, COMBI EDIT
  timbre numbering, and whether panel-side combi edits actually emit func 41.

## Session 2026-12-09 (cont.) — combi module feedback round

- Scroll snap-back bug fixed (was pre-existing in PROG too): `seqDrumKit` and the
  per-lane resolver created a fresh kit object every render → SeqGrid's row map
  rebuilt → `topIdx` reset to 0 on every playhead repaint. Now `seqDrumKit` is
  memoized and combi lane kits resolve once into a `channel → kit` Map keyed on
  the combi/library (`combiLaneKits`); SeqGrid additionally resets only when the
  row-list CONTENT changes (`srcKey`), not on identity. Wheel scroll + position
  now hold during playback.
- New `SeqGrid.onRowAudition`: row labels are clickable (hover/accent style,
  keyboard Enter/Space) → StepSequencer sends a 140 ms note-on/off on the lane's
  own channel — in COMBI it lands on that timbre (e.g. drum kit on ch3).
- Clarified the "prg"/program-buffer UX: the combi plays *stored* programs, so
  the program editor in combi mode is local inspection only — controls move but
  nothing transmits (func 41 needs PROG EDIT; the buffer isn't audible anyway).
  Notice + button titles now say so explicitly; real sound changes need PROG
  EDIT + Write (flash write remains out of scope on purpose).

## Session 2026-12-09 (scroll fix round 2)

- Scroll still snapped back after the kit-identity fix: the real culprit was
  SeqGrid's contentCenter effect depending on the ghostLanes prop, which
  StepSequencer rebuilt as a fresh array every render. Every playhead repaint
  refired it, re-centering whenever the window held no note rows (could not
  reach empty kit regions). ghostRows is now memoized on [song.lanes, laneIdx,
  anySolo]; the effect only runs on actual content/lane/kit changes.
- Researched arp->drums: microX arp patterns are real step sequencers
  (TABLE 8: Preset 0-4 + U000-U250 editable; 48 steps x 12 tones with
  PITCH OFFSET/GATE/VELOCITY/FLAM/tone-enable bits; TONE MODE=Fixed Note maps
  tones to absolute notes = a drum grid). Dumps via func 0x10/0x69, edits via
  func 0x6D; combi-level arp A/B assign + pattern/tempo params live in
  TABLE 5 (08-0B,xx) and combi TABLE 2 ~offset 96+. Viable future features:
  combi arp control panel + arp pattern editor (seq-style grid).

## Session 2026-12-09 (combi arp panel)

- combi.ts: parsed the combi-level arpeggiator block (TABLE 2 offsets 79,
  94-117) — combiArp() returns tempo/sw/runA/runB, gate/vel/len knob ctrls and
  both 10-byte arp units (pattern, octave|res packed byte, gate, velocity,
  swing, sort|latch|keySync|keyboard flags, key/vel zones). Verified against
  the real backup: "Groovy Monsters" runs arp A on Preset-4 (T4) and arp B on
  U163 in Step mode — the drum grid driving timbres 6-8.
- applyCombiArpParam() mirrors arp params into dump bytes; combiArpParamChange()
  sends func 41 with mode-shifted group ids (PLAY 08/09/0A, EDIT 09/0A/0B —
  sub numbers are shared). combiArpGroupFromId() decodes inbound ids.
- App.tsx: combiArpEdit mirrors + transmits only in confirmed combi modes;
  in COMBI PLAY unit subs are gated to TABLE 5's whitelist (pattern, res,
  octave, sort, latch, keySync, kbd) — others log "needs COMBI EDIT".
  Inbound func 41 on arp ids mirrors back into activeCombi.
- CombiModule: new "arp" column (assign badge per timbre, read-only — byte
  +19 needs COMBI EDIT n,27) + ARP panel: on/off, tempo, gate/vel/len knob
  ctrls, per-unit A/B cards with run toggle, pattern select (Preset-0-4 +
  U000-U215 with backup names), res/oct/flag toggles, read-only gate/vel/
  swing, and a "grid" button jumping to the Arpeggiator module (stops
  follow-program-arp, selects the user pattern).
- Hardware pending: whether the unit accepts 08-0A func-41 in COMBI PLAY for
  all whitelisted subs; NAC behavior on pattern values > 0xDC (U215).

## Session 2026-12-09 (combi edit params + housekeeping)

- COMBI EDIT timbre params enabled: applyTimbreEditParam() covers TABLE 2 subs
  04+ — channel (n,04), transpose (n,0A), detune (n,0B), zones (n,1F/22/23/26),
  arp assign (n,27), portamento, bend range, sends, bus, drumkit IFX. CombiModule
  makes ch/arp/trnsp/key zone/vel zone editable only when the synth is in
  COMBI EDIT (combiEditLive); in COMBI PLAY they stay read-only and outbound
  sub>3 writes are dropped with a notice. Inbound func-41 mirror now dispatches
  subs<=3 to the play writer and 04+ to the edit writer. Hardware-verify
  pending (ids 1-8, NAC behavior).
- ARP panel per user feedback: common knobs reordered gate/vel/len/tempo to
  match the panel's realtime-controls strip (tempo last); unit cards compacted
  (res+oct+flags on one row).
- Housekeeping: removed the "live validation / diagnostic test panel" details
  block; the session log moved out of the main view into Settings →
  Device/MIDI ("Activity log" subhead, scrollable).

## Session 2026-12-09 (combi PLAY/EDIT mode hop)

- COMBI EDIT is not a mode button on the microX panel: page 0 of combination
  mode is PLAY and pages 1+ are EDIT — blind PAGE+ navigation on a dead-screen
  unit. CombiModule now has a "→ EDIT"/"→ PLAY" button in its header that
  sends a user-initiated MODE CHANGE (func 4E) verified through MODE & STATE
  (ensureMode retry loop), then re-reads the combi so the module reflects the
  edit buffer with TABLE 2 func-41 addressing (ids 1-8). User-initiated only —
  nothing automatic, respecting the golden rule.

### Width-adjustable module spans (user feedback: librarian next to arp)

- ModuleGrid layout store gains per-module column span overrides (1 = one
  column, 2 = two columns, 3 = full row), persisted with order/hidden in the
  same localStorage payload; `setModuleSpan` clears the override when cycling
  back to the module def default so future def changes still win.
- Settings → Workspace layout map: the static "wide" badge is now a width
  button cycling 1 col → 2 col → full per tile; tiles render span-accurate.
- New `.mx-grid-cell-span2` (collapses to full row under 900px) in design.css
  and `.set-layout-span2` in shell.css.

Verification: npm run build + lint (only the known pre-existing diagnostics)
+ test-combi + test-seq pass.

### Combi module: timbre mute/solo + program-name space fix (user feedback)

- The compact-select CSS rule (max-width 72px for ch/st/arp pickers) was
  overriding the program picker's 240px — program names truncated to ~8
  chars. Scoped fix: .combi-prog select now gets 10.5px font, 320px max
  width, full cell width.
- Mute/solo per timbre implemented through the STATUS param (n,03 — one of
  the four TABLE 5 subs accepted in COMBI PLAY): M stores the timbre's
  previous status and switches it Off, restoring on un-mute; S switches
  every other sounding timbre Off and restores all statuses on un-solo.
  Memories live in component state since the dump round-trips through the
  synth. M renders red while active, S amber — vertical square pair beside
  the volume slider per user request.
- Also answered: PAN value 00 = RND — random per-note stereo placement.

Verification: npm run build + lint (only known pre-existing diagnostics)
+ test-combi pass.

### Master volume module (yapa item 3)

- New narrow module "Master volume": panel-style big rotary (86px) with a
  radial tick ring like the microX VOLUME knob. Sends CC7 on every sounding
  channel — in a combi each timbre's own channel (Off timbres skipped, Gbl
  resolves to the device channel), otherwise just the global channel.
  Channel messages only; no mode requirements.
- The knob displays full scale with a dash until first touched (the synth's
  current CC7 state is not readable), then transmits absolute values.
  The physical VOLUME knob on the panel is analog and not MIDI-controllable,
  so this is the software master for live work.
- Hardware reference photos archived in docs/design/hardware-ref/ for the
  upcoming microX-skin theme work.

Verification: npm run build + lint (only known pre-existing diagnostics)
+ test-combi + test-seq pass.

### Classic mode: ClickPoint navigation pad (yapa item 2)

- Hardware-style 4-way ClickPoint cluster in the classic-mode panel strip:
  circular pad with up/down (cursor move), left/right (value decrement/
  increment), center press (boolean toggle, Enter semantics) — flanked by
  EXIT (close page menu) and MENU (page menu toggle) buttons, mirroring the
  panel layout EXIT/CANCEL • ClickPoint • MENU/OK.
- Maps directly onto the existing keyboard-navigation functions (no synthetic
  events). Skeuomorphic styling: radial-gradient black pad, inset shadows,
  press feedback. The pad cannot drive the real panel — the X50 MIDI imp has
  no remote button emulation — it navigates the replica LCD only.
- Note discovered this session: the microX White/Black hardware themes and
  red-LCD token system already exist and are selectable in Settings.

Verification: npm run build passes.

### Feedback round: M/S visibility, pan center detent + RND, sustain/panic

- M/S buttons looked washed out when active because the muted row dims every
  td to opacity .45 (opacity compositing cannot be undone per-child). The
  volume/mute cell is now exempt and the active states are brighter with a
  glow: M red, S amber.
- Pan: center detent snaps 61-67 to exact C (64), a center tick line marks
  the middle of the slider, and an RND toggle button right of the value
  switches random pan (00) on/off without dragging to the extreme.
- Master volume module reworked to a horizontal layout (knob left, buttons
  right) with two performance buttons: SUS — latching CC64 sustain toggle
  for pedal-free playing — and PANIC — momentary CC123 all-notes-off for
  stuck notes. Both reuse the master-volume channel targeting (every
  sounding combi timbre channel, or the global channel outside combis)
  through a generalized onMasterCC handler.

Verification: npm run build + lint (only known pre-existing diagnostics)
+ test-combi pass.

### Publication polish: mismatch banner + beta/dev module badges

- Arp grid: the small "not the running pattern" chip is now a prominent
  amber banner across the grid top, naming what the grid edits vs what the
  program actually plays (e.g. Preset-4 = read-only ROM, cannot even be
  dumped). Root-caused the user-reported confusion with Studio Stage EP:
  the program uses Preset-4 while the grid was editing U001 — func 6D
  transmits fine in PROG EDIT (no NACs in the activity log), the link
  between edited object and assigned pattern was simply absent.
- Module badges: ModuleCard/ModuleGrid support a small pill next to the
  title. Marked: Combination = beta (COMBI EDIT subs unverified on
  hardware), Arp pattern grid = beta (hardware-validated live write but
  with trigger-time caveats), Test keyboard = dev.

Verification: npm run build + lint (only known pre-existing diagnostics)
+ test-combi pass.

### HARDWARE VERIFICATION SESSION (live, guided) — combi func 41 findings

Setup: microX in COMBI PLAY on "Groovy Monsters", sxprobe driving func 41
writes, verification by re-dumping the current combi and diffing parsed
fields (ACK alone never trusted).

**FINDING 1 — COMBI PLAY accepts the FULL timbre/arp sub range, far beyond
TABLE 5.** Verified landed in the re-dump: tempo, runB, arp resolution,
octave — and the supposedly EDIT-only params: arp gate (09,03), swing
(09,05), arp top key (09,0A), timbre transpose (00,0A) and timbre channel
(00,04). TABLE 5's short list describes what the PANEL exposes in play
pages, not what the MIDI parser accepts. Consequence: the combi module
can expose every timbre/arp field as editable in COMBI PLAY — the PLAY/
EDIT editing distinction is unnecessary for func 41.

**FINDING 2 — ACK vs NAC is a reliable signal for combi writes.** Invalid
sub (7F) and bogus id both get NAC `24 01`; valid writes get ACK `23` AND
land in the dump. Every func 41 elicits exactly one response.

**FINDING 3 — COMBI EDIT requires its own numbering (ids 1-8) and PLAY
numbering is SILENTLY IGNORED there** (id0 sub02 in EDIT: ACK but no
change — the classic fake-ACK trap). With EDIT numbering id1, channel/
transpose/arpAssign all landed — repo constants match TABLE 2 exactly
(keyTop=n,1F byte+21, keyBottom=n,22 byte+22, velTop=n,23, velBottom=n,26,
arpAssign=n,27).

**FINDING 4 — remote MODE CHANGE (4E) verified working both directions**
(COMBI PLAY ↔ EDIT) via MODE & STATE re-read.

Practical conclusion: since PLAY accepts everything with ids 0-7/08-0A,
the combi editor does not need COMBI EDIT at all for func-41 work. The
mode-aware numbering in the app is still required for the EDIT case.

### Test 4 — func 6D (arp pattern writes) mode dependency — DEFINITIVE RESULT

Experiment: sacrificial pattern U215 ("Dr-GetDown" — RAM-only writes, power-cycle restores),
latched arp running, single-write probes with immediate re-dump verification (memory truth,
not ACK — ACKs are meaningless: every single write in every mode was ACKed, including the
inert ones).

**RESULT: func 6D is mode-gated by the firmware — pattern-object edits only apply in PROG modes:**

| mode            | write lands in memory | audible effect |
|-----------------|----------------------|----------------|
| COMBI PLAY      | NO (re-dump unchanged) | none — user-verified, loop never changed |
| COMBI EDIT      | NO (re-dump unchanged) | none — not even after retrigger |
| GLOBAL          | NO                   | — |
| **PROG PLAY**   | **YES** (LENGTH 4→8 verified in dump) | — |
| **PROG EDIT**   | **YES** (LENGTH 32→4 verified in dump) | — |

Consequences:
1. **The original "hardware-validated live write" claim was real but mode-scoped** — it was
   validated in PROG EDIT. ACKs were never proof; only re-dumps are.
2. **In combi context the arp pattern grid (func 6D live write) is INERT** — the firmware
   silently discards it (with ACK!). What the user heard changing in combi sessions was the
   func-41 arp *control* params (resolution/octave/swing/gate/tempo — the dual-arp panel),
   which DO apply live in combi, verified in Test 1. Pattern-grid workflow for combi users:
   hop to a PROG mode, edit the U-pattern there (lands + audible if the program uses it),
   return — or accept the edit as silent object editing for later use.
3. The PROG EDIT "clear cells does nothing" mystery from the user report is fully explained
   WITHOUT any func-6D failure: "Studio Stage EP" uses Preset-4 (ROM, undumpable, uneditable).
   Writes to U001 were landing all along — the synth just wasn't playing U001.
4. Tone-bit param numbering: contiguous 0x0A+tone (T0=0A … T11=15) per repo constant — the
   TABLE 8 layout reading (TONE8-11 first) is a red herring; the probe writes used the repo
   numbering and landed byte-correctly in PROG modes (LENGTH write verification sufficient).
5. Live-vs-trigger for step cells remains partially open (length/type behave trigger-time per
   earlier research); not retested — the mode gate was the dominating factor all along.

Incidental findings:
- midimsg listen requires NUMERIC quiet-seconds arg (a bareword silently kills the listener).
- syxtool with many messages is slow (per-message reply wait) — bursts need timeout 0 or batching.
- Panel emits spontaneous func 41 group 0x0B messages (unidentified — possibly realtime-control
  or octave-related) — worth decoding later for mirror completeness.
- COMBI PLAY accepts the full func-41 sub range (Test 1) but NOT func 6D — the mode gate is
  per-function, not global.

Restorations performed: LENGTH back to 32 (verified ACK in PROG EDIT where writes land),
arp switch/tempo/runB back to baseline, T1 program/volume restored after Test 3 scrubbing,
synth back in COMBI PLAY. U215 burst writes never landed (dead modes) — no cleanup needed.

---

## SESSION HANDOFF — pre-deploy phase (written 2026-12-07, post-merge of PR #2)

Branch merged to main. Product decisions from the user:
- **The repo stays PRIVATE** — the app is distributed as a deployed web page, not as open source.
- **Ko-fi page for tips** — monetization is tip-based, no paywall.
- Next session goal: **deploy the web app** + polish + outreach strategy.

### 1. Deploy work items (next session priority)
- Hosting: static SPA, no backend. Web MIDI requires HTTPS + Chrome/Edge. Options with a
  private repo: Vercel/Netlify/Cloudflare Pages free tier connected to the private GitHub
  repo, or manual `vite build` + drag-drop deploy. Decide with the user.
- The deployed page needs first-run content: what is this, browser requirements (Chrome/Edge,
  Web MIDI permission), how to connect the microX (USB, no drivers), the dead-screen value prop.
- Meta/SEO/Open Graph tags + favicon — needed for forum link previews before posting anywhere.
- Optional: custom domain, privacy-respecting analytics (or none).
- IMPORTANT trademark caution raised honestly: "microX" is a Korg registered trademark.
  The in-app wordmark now says microX — for a PUBLIC product page, the safer framing is a
  distinct product name ("mIniX Sync" or similar) + "an editor for the Korg microX" as the
  descriptor. User's call, but flag before public launch.

### 2. Visual polish pending ("mejorar el sass")
- General styling pass: spacing, consistency, density.
- Optional deeper skeuomorphic hardware theme (photos archived in docs/design/hardware-ref/).
  Base hardware themes already exist (microX White/Black/Night + LCD/accent tokens in Settings).
- Check the deployed first impression as a landing: the app IS the landing — consider a small
  welcome/onboarding overlay for first-time visitors.

### 3. Outreach strategy pending ("alcance en foros")
To design next session. Raw material:
- The killer hook: **the microX screen failure is a well-known failure mode** — a dead screen
  makes the synth nearly uneditable, and this app IS the display. Target: microX/X50 owners,
  a small but passionate niche.
- Channels: r/synthesizers, r/Korg, r/musicproduction (mind self-promo rules — some require
  participation history or specific threads), Gearspace, KorgForums.com, Modwiggler, synth
  Facebook groups, synth Discords. A short demo video/GIF is close to mandatory before posting.
- Message angles: (a) dead-screen rescue story, (b) zero-install browser tool, USB plug-and-play,
  (c) the reverse-engineering story — hardware-verified behavior nobody documented before
  (func-41 combi editability in PLAY, func-6D mode gating, panel func-41 mirror), (d) free,
  Ko-fi tips only.
- Ko-fi page: user creates it; deploy page links to it.

### 4. Feature backlog (post-deploy unless user reprioritizes)
1. Export seq lane → U-pattern (write rhythm into the synth itself).
2. Undo/redo visible buttons (core already transmits undo/redo).
3. Compare A/B + reset in program editor.
4. Pads 4×4 in arp module; inbound func-6D sync; MULTI mode editor.
5. Inbound func-41 mirror leveraging panel-emitted messages (Test 3 proved viability —
   incl. octave-button group 0x0B messages, user-confirmed as octave shifts).
6. Hardware verifications left: power-cycle persistence of remote PROG EDIT, CC70-79 neutral
   values for PERF rail reset.

### 5. Session-state notes
- Local main is even with origin (PR #2 merged). Branch feaeture/CombinationAndDetails fully merged.
- Synth state after the verification session: restored; U215 intact (combi writes never landed);
  user reselects patches as needed.

---

## SESSION NOTE — Patch7A launch pass (working tree only, not committed)

Branch: `feature/deployChanges`. No commits were made in this pass.

Product naming decision: **PATCH:7A** (plain-text/package form **Patch7A**), after
`0x7A`, the shared X50/microX SysEx family identifier. Public copy uses the hardware
names descriptively ("for the Korg microX and X50") while the footer disclaims any
Korg affiliation. Avoid `TritonMicro X`, `microPatchX`, or similar names in public branding.

Implemented in the working tree:
- Rebranded header, unsupported-browser page, Settings project copy, README, package
  name, favicon, web manifest, Open Graph/Twitter metadata, and JSON-LD software metadata.
- Added `public/og.svg` source plus rendered `public/og.png` (1200×630) for link previews.
- Reworked the disconnected state into a first-run hero: dead-screen rescue message,
  USB/MIDI permission steps, connect CTA, and direct `.syx` backup loading.
- Footer now states independent/unofficial status and the RAM-only editing safety model.
- Modern workspace first-run ordering: Librarian moved near the top; oscillator/filter/FX/arp
  editor modules stay out of the empty first-run wall until an editor exists; the dev
  test keyboard is hidden in the factory layout.
- Librarian empty state is now a polished offline-backup prompt instead of a native file input.
- Default theme starts on the dark hardware-inspired variant; theme labels avoid using
  microX as product branding. Existing localStorage keys were intentionally not migrated.
- Mobile screenshot verification uses real device-metrics emulation. Plain Chrome headless
  has a minimum 500 px layout width, so narrow screenshots without CDP emulation are misleading.

Verification this pass:
- `npm run build` passes (only the known >500 kB chunk warning).
- `npx tsx tools/test-seq.ts` passes.
- `npm run lint` still exits on the documented pre-existing duplicate `note` error in
  `tools/hw/test-arp-performance.ts`; remaining output is warnings.
- Desktop and true 390 px mobile screenshots inspected; first-run layout fits without
  horizontal overflow.

Remaining before public deploy:
- Choose host/domain, then replace relative `/og.png` preview metadata with absolute URLs
  if needed by crawlers.
- Decide whether the GitHub repo itself is renamed; the public Settings UI no longer links
  to the private repository regardless of the repo name.
- Capture a short demo GIF/video before forum outreach.
- Optional deeper visual pass on module interiors; this pass focused on launch shell,
  first-run UX, metadata, and mobile fit.

Addendum — positioning refinement (still uncommitted):
- Public messaging now treats dead-screen rescue as the origin story, not the whole market:
  Patch7A is also a modern cross-platform editor/librarian for owners whose screens work.
- The step sequencer is now a first-class launch angle because the hardware never included
  a sequencer. OG artwork uses "The missing screen. / The missing sequencer." and hero/SEO
  copy mentions cross-platform use, no aging plugin/OS-specific install, and no flash writes.
- Project settings no longer expose the private GitHub repo or empty donate/community rows.
  Upstream x50-editor attribution remains available in a collapsed legal notice with the
  complete MIT license text. This is intentionally attribution/compliance, not marketing.
- The former browser "profile" export is being productized as a portable workspace file:
  `patch7a-workspace-YYYY-MM-DD.json`. It includes the current program edit-buffer autosave,
  sequencer current sketch + slots, favorites, visualizer state, module layout, theme and
  preferences. Import merges keys and is backward-compatible with legacy `profile` exports.

Addendum — sequencer files, developer links and attribution audit (still uncommitted):
- Standalone sequencer export is now a full-fidelity Patch7A archive:
  `patch7a-seq-YYYY-MM-DD.json`, envelope `{app:'patch7a',kind:'patch7a-seq',v:2,exportedAt,current,slots}`.
  Import accepts this format and legacy `{kind:'seq-patterns',v:1}` files. Slots merge without deletion;
  the archived current sketch is loaded only after explicit confirmation.
- Inner song serialization is v3 and now round-trips optional transport metadata (`tempo`, `swing`)
  in addition to lanes, mutes/solos, per-lane channels, drum-map flags, mode and chain. v1 single-map
  and v2 single-lane-chain files remain supported by migration.
- Settings → Project links the developer profile as `@Leampa`. The Ko-fi row remains hidden until
  `PROJECT_LINKS.donate` is filled with the real page URL; the private repository row stays hidden.
- Upstream attribution audit: a fresh clone of `Ithrial/x50-editor` was hash-compared against `src/core/`.
  `validate.ts`, `spec.ts`, `fields.ts` and `effects.ts` are byte-identical to upstream; `editor.ts`,
  `model.ts` and `sysex.ts` are modified derivatives. Because upstream is MIT-licensed and substantial
  portions remain, preserving the copyright/permission notice is a license requirement rather than a
  marketing choice. Current implementation keeps it low-key: collapsed Settings attribution plus
  `src/core/NOTICE.md`.
- Re-verified after these edits: `npm run build` passes; `npx tsx tools/test-seq.ts` passes, including
  the new tempo/swing serialization round-trip check.

Addendum — demo mode (uncommitted, on top of fe8da83):
- "Explore the demo" is a first-class offline journey: generated example content, no hardware
  needed, zero MIDI traffic. `src/ui/demo/demoData.ts` builds the library programmatically
  from the spec tables — 10 programs across banks A/B/E (bank E shows the microX-only fifth
  bank), 2 combinations, 3 arp patterns, 1 drum kit shell, 1 multi shell. NOT Korg factory
  data: plausible synth-101 values, DEMO-prefixed names, validated in-range against the spec.
- `useBackupLibrary` gained `injectLibrary`/`clearLibrary` and a 'demo' source; a userProvided
  ref fixes a real race where the dev auto-capture fetch (or any late file load) could
  overwrite a deliberate library choice.
- App wiring: enterDemo injects the library, opens the featured program offline
  (`openPatchInEditor(p, null)` — no probes, no live sync) and populates the combination
  module with the demo combi. The hero collapses while demo is active; a slim banner carries
  context + connect synth (discard-guarded) + exit actions. Header status gains 'demo'.
- Deep-link: `?demo=1` or `#demo` auto-enters demo on load — the shareable URL for outreach.
- Exit demo: clears library + editor + combi (dirty-guarded), hero returns.
- Pre-existing app-wide bug fixed in passing: `index.css` filled buttons with solid accent on
  hover while `system.css` (loaded later) set accent text — accent-on-accent made every plain
  button unreadable on hover. system.css hover now restates the gradient background.
- Verified: build passes; seq tests pass; browser walkthrough — edit/undo/dirty cycle works
  offline, librarian/combi/sequencer render, exit demo returns to first-run. Desktop headless
  screenshots at 1400px confirm hero CTA layout and populated demo workspace.

Addendum — UI/UX clarity pass (uncommitted, on top of 639a09c):
- Audition synth + demo seed groove SHELVED in git stash@{0} ("browser audition synth +
  demo seed groove — shelved 2026-01") — user not convinced; restore with `git stash pop`
  or `git stash show -p stash@{0}` if revisited.
- Master volume: removed the decorative tick ring (.mvol-ticks) — it spatially collided
  with the knob's own value arc, which already reads as a dial.
- Parameter-family clustering in SpecModule: CLUSTER_RULES in fields.tsx group fields
  into visual families (MFX1/MFX2/fx chain/master EQ/performance in effects; voice/SW1/
  SW2/knob assigns/scale·misc in program COMMON) with caption rows + divider lines.
  Stable grouping by first occurrence — the spec byte order interleaves families, so
  consecutive-run grouping fragments. Rules are case-INSENSITIVE: spec field names are
  title case ('Master EQ Low Gain'), not uppercase — an uppercase-only first pass
  silently missed half the families. Captions render only when a band has 2+ families,
  so well-ordered sections (oscillators) stay untouched.
- Consultable truncated labels: hovering any field expands its ellipsized label into a
  floating overlay with the full text instantly (native title tooltips remain as the
  byte/para reference). Label rows keep min-height so nothing shifts.
- Demo programs now carry a musical effects baseline (MFX1 St. Chorus + MFX2 Reverb Dry
  Plate, both on — bytes 56/57/76/77 per FX_SLOTS) so the Effects module renders its
  type-dependent parameter blocks in demo mode.

Refinement: hover-expansion is now opt-in per field — mouseenter measures
scrollWidth vs clientWidth and only truly ellipsized knob labels get the .trunc
class the expansion CSS requires. Slider rows never expand (wide enough by design).
React enter/leave is delegated through mouseover — raw mouseenter dispatch does not
trigger handlers in tests; dispatch mouseover instead.

## 2026-12-12 late — hardware session: sequencer audio, backup-cancel, func-40, drums

**Hardware-verified this session (mint + deadscreen units):**
- Sequencer audio complete: even retriggered notes, swing transmitted exactly
  (187.5/62.5 ms at 120 bpm swing-50), click aligned, total silence after stop.
  Real bug found+fixed: overlapping same-pitch gates now retrigger (off before on)
  instead of tying — commit `2d5edd9`.
- Hot-plug real unit: disconnect detected, no MIDI TX while unplugged, auto-reconnect
  clean, mode respected. Minor fix: reconnect toast now says "reconnecting…".
- Backup cancel mid-flight: app recovers cleanly; unit stays healthy (endpoints present,
  no leftover streaming, answers mode-state, serves full program dump). The earlier
  USB-drop incident did NOT reproduce — causality unproven.
- Global write: flash-persistent (survives power cycle). Writer now settles 600 ms
  before write/verify (unit silently drops a global write sent right after a read) —
  commit `7b70773`. UI flow verified end-to-end on the real unit incl. restore.
- FX SW closed: invisible by MIDI in both directions (experiment: 3 checkboxes inverted,
  global dump byte-identical). Documented, no implementation possible.
- Drums mode: Filter 2 ghosted in the panel page menu (video VID_20261212_221138) —
  implemented in availability.ts, commit `591bc8f`.

**func-0x40 spontaneous program-change reports — PARTIALLY VERIFIED, mirror not completing:**
- Confirmed: panel dial in PROG PLAY emits spontaneous func-0x40 edit-buffer dumps
  (Acoustic→STANDARD→ROOM→POWER progression tracked), no channel PC ever. Piggyback
  on mode poll ruled out. Wire format matches solicited dumps.
- UNRESOLVED: in the end-to-end test the mirror never completed — final header still
  showed the pre-dial program with live sync on. All silent bail-outs in the mirror
  path now log (`git status`: uncommitted — src/App.tsx, src/midi/link.ts,
  tools/test-global-write.ts). Next live round: connect, press PROG to PLAY, one dial
  click, read the session log — it will show exactly which guard skipped or that the
  mirror fired.
- Known design gap (documented, not yet fixed): when the mirror fires it opens locally
  and live sync detaches; nothing re-attaches sync when the user returns to PROG EDIT
  (needs a mode-poll-driven re-attach — implement carefully, verify on hardware).
- ALSO: connect still force-enters PROG EDIT when in PROG PLAY (by design as an editor).
  Users browse the dial only after pressing PROG back to PLAY.

**Open decisions:** keep or drop untracked tools/hgw-page.js + tools/hw-global-write.mjs
(hardware harnesses — recommend keeping). Deploy still out of scope, nothing pushed.

**func-40 late-night addendum (same session, final captures):**
- Decisive passive capture: ONE full 515-byte func-0x40 dump per dial click, each
  f7-terminated, seconds apart. No continuous re-emission — debounce starvation ruled out.
  Also: some GM kits span 8 dial positions with the same kit name (user report — the
  number changes, the kit does not).
- The mirror failure is therefore inside the app handling. Suspect found: the monitor
  closure is registered in `openPorts` (src/App.tsx:175) and captures the React state
  `identity` — if ports open before `setIdentity`, the closure sees `null` forever
  (mirror still should swap the editor though — so this alone does not explain the
  missing mirror; the diagnostic logging will discriminate).
- The session log renders in Settings › Device/MIDI (prop `log`, src/App.tsx:1520) —
  harness extraction must click that tab before scraping.
- Uncommitted WIP (intentional, pending hardware verification): src/App.tsx,
  src/midi/link.ts, tools/test-global-write.ts — func-40 mirror + diagnostics.

## 2026-12-12 late-night — func-40 mirror fixed and hardware-verified

**Root causes found in the live end-to-end run:**
- The spontaneous func-0x40 path did fire, but the legacy channel-PC fallback fired for the
  same panel selection and called `refreshEditor()`, whose normal open path re-entered
  PROG EDIT. That is what yanked the panel into `PROG 9: ed-Master FX` and made the VALUE
  dial edit Master FX instead of browsing programs.
- The monitor closure really had captured `identity=null`, so the local mirror opened with
  offline wording and could not use the current device identity.
- Hardware correction to the earlier capture note: this unit CAN emit channel PCs together
  with the spontaneous func-0x40 dumps in the current configuration (PCs 28-34 observed
  while dial browsing). The func-40 dump remains the authoritative complete mirror signal;
  PC is now only a fallback.

**Implemented and hardware-verified (mint unit, fw 1.0.0b4, ch 1):**
- Unsolicited func-0x40 dumps debounce into a local editor mirror without forcing PROG EDIT.
- Paired PC+f40 traffic suppresses the PC fallback (`panel PC fallback skipped`), preventing
  the forced-edit loop. PC-only fallback still re-reads, but if the real mode is PROG PLAY it
  opens local-only instead of yanking the panel into EDIT.
- Rapid dial burst (4 clicks) verified: four PC+f40 pairs, every fallback suppressed, final
  mirror `Classic E.Piano`, MODE & STATE remained PROG PLAY (bank D, no. 033).
- Panel-mirrored editors are tagged. When the user manually enters PROG EDIT, the mode poll
  re-attaches live sync only if the editor is clean and still byte-equal to the last synth
  mirror. Verified in the log: `synth entered PROG EDIT — live sync re-attached…`; final
  state `Water Dropz`, PROG EDIT, live sync, not dirty.
- Chrome 159 headless permission note: CDP `grantPermissions`/`setPermission` did not affect
  Web MIDI in fresh profiles here. The working harness seeds the temporary profile's
  `Default/Preferences` with `profile.content_settings.exceptions.midi_sysex` allowing
  `http://localhost:5173,*`; after that `navigator.permissions` reports midi+sysex granted
  and auto-connect works headlessly.

Verification this round: `npm run build`, `npx tsx tools/test-link.ts`,
`npx tsx tools/test-global-write.ts`, `npx tsx tools/test-availability.ts` and
`npx tsx tools/test-seq.ts` all pass. `npm run lint` still exits on the documented
pre-existing duplicate `note` error in `tools/hw/test-arp-performance.ts`; no new func-40
lint error was introduced.

## 2026-12-12 late-night — sequencer retention/navigation + live MIDI globals

- Seq length edits no longer destroy notes beyond the active loop. `normalizeSong` preserves
  valid lane events through the 64-step maximum, so typing 64→32 (including the transient `3`)
  hides steps 32+ instead of erasing them; raising the length restores them. The steps control
  shows `+N hidden` while preserved out-of-loop notes exist. Regression coverage added to
  `tools/test-seq.ts`, including serialization roundtrip.
- Seq register navigation no longer steals the user's scroll after painting: content recentering
  now checks whether ANY note is actually visible instead of comparing only the aggregate lo/hi
  range. Explicit one-octave up/down buttons were added beside the register minimap.
- Global module gained a `MIDI` sub-tab decoding the GLOBAL-mode `ss/ff/pp` bytes carried by
  MODE AND STATE: local control, MIDI clock, realtime receive, bank map, power-on mode, MIDI
  filters and memory-protect bits. These are live read-only values; the MIDI implementation
  exposes no global parameter-change write for them, and browser input/output port selection
  remains in Settings → Device / MIDI.

## 2026-12-13 — pre-deploy UX audit + PERF rail responsive + arp grid keyboard (feature/deployReviewChanges)

**Audit first, evidence-driven.** Screenshot/metrics harness (headless Chrome CDP, seeds clean
localStorage, captures per-width geometry) run at 1440/1280/1024/768/390 across modern/classic,
all three themes, both densities, settings sections, first-run production build. Key findings,
impact-ordered (full list discussed with user before big visual changes):

- PERF rail was effectively invisible on narrow layouts: at ≤900px it renders after the whole
  module grid in DOM order — measured y≈8390 at 768px and y≈12860 at 390px. Desktop-collapsed
  handle stretched to the full content height (8066px) as an unlabeled 24px strip.
- Arp grid cells were plain `<div>`s with pointer handlers: no focus, no keyboard, no AT role.
- Systemic `label { flex-direction: column }` in legacy index.css silently won over every
  `display: inline-flex` label class that did not redeclare direction (arp toolbar checkboxes,
  settings density radios, librarian/combi/seq import labels).
- Spec/effect switches had no accessible names (`Switch` dropped aria props; visible labels are
  siblings, not button content). Hidden file inputs created invisible tab stops.
- No horizontal page overflow at any audited width. Librarian/sequencer mobile adapt well;
  first-run hero is clear enough that NO onboarding overlay is recommended.
- Token contrast passes in all themes, but `.perf-tile.unseen` opacity-dims interactive controls
  well below 4.5:1 effective contrast — still pending (needs small visual decision).

**Shipped (small obvious fixes, commits 9c19156 / 61b0a36 / 0387a29):**
- Inline label direction fixed in arp toolbar, librarian, combi, seq + settings imports/density
  (verified before/after in screenshots).
- `Switch` forwards `aria-label`/`aria-labelledby`; spec+fx switches pass their field label.
- Truncated knob/field labels now also expand on `:focus-within`, not only hover.
- File inputs triggered by external buttons are `tabIndex=-1 aria-hidden`; label-wrapped imports
  (librarian .syx, seq json, workspace json) stay focusable with `:focus-within` visible focus.
- Arp zoom slider labeled; combi footnote spacing fixed.

**PERF rail responsive (commit 5438aea):**
- Form-factor default: open side rail when wide, collapsed handle when ≤900px; breakpoint
  crossings reset to the default, manual toggles win until the next crossing.
- Narrow handle/panel now `order: -1` — a 34px horizontal `PERF · Realtime controls ▾` bar sits
  right under the demo/header area before the module grid (measured y≈271 at 390px vs 12860 before).
  Intentionally NOT sticky on narrow: the wrapping mobile header has no fixed height to offset
  against, so a stuck bar would slide underneath it.
- Activity auto-open is desktop-only now — on narrow, the handle badges the active count instead
  of shoving the module grid down mid-performance.
- Open narrow panel capped at 75vh. Desktop collapsed handle is `align-self: flex-start`
  (180px sticky tab with border/hover) instead of a full-height stretch strip.

**Arp grid keyboard access (commit 9fdf841), no MIDI behavior touched:**
- Cells are real `<button>`s: roving tabindex (exactly one tab stop in the grid, verified),
  `aria-pressed`, concise `aria-label` per cell, visible `:focus-visible` ring.
- Arrows move focus clamped to grid edges; Space toggles the tone cell (+selects step); Enter
  selects the step for inspection. Keyboard is mode-independent; mouse keeps select/paint modes
  because of drag-painting. Pointer paint/select behavior unchanged.
- `button.arp-cell` strips global button chrome and opts out of the min-hit-area pseudo-element
  (25/40px invisible hit regions would overlap neighbors in a dense zoom-8px grid).
- CDP end-to-end verified: focus/arrow/space/enter states, aria-pressed flips, exactly one
  tabbable cell after keyboard navigation.

Verification: `npm run build`, `npx tsx tools/test-contrast.ts`, `npx tsx tools/test-flow.ts`,
`npx tsx tools/test-seq.ts` pass; `git diff --check` clean; `npm run lint` only the documented
pre-existing `tools/hw/test-arp-performance.ts` duplicate-note error. No push.

**Still pending (user-reviewed list):** PERF unseen-tile contrast, unified `:focus-visible` for
plain modern controls, truncated-label direction decision (reveal vs two-line/wider columns),
combi mobile scroll affordance, arp mobile explainer length, toast overlap on mobile. User
proposed a mobile "landscape/focus mode" overlay for arp/seq grid editing — under evaluation,
leaning toward orientation-agnostic fullscreen zoom mode rather than forced rotation.

## 2026-12-13 — unseen perf tile contrast + unified focus baseline

- `.perf-tile.unseen` no longer opacity-dims the whole tile (knob + reset are interactive and
  dropped below usable contrast). Unknown hardware state is now signaled by a dashed frame plus
  the existing em-dash readout; reset buttons raised from .52 to .8 opacity. Screenshot evidence:
  /tmp/microx-ux-fix3/perf-unseen-1440.png.
- Baseline `:focus-visible` ring for plain interactive elements in system.css (`:where()`-scoped
  to stay below component specificity; knob/joystick suppress it explicitly since their ring is a
  box-shadow). Verified with real CDP Tab navigation: every button/input/select/switch in the chain
  shows the same 2px theme ring; knob reports no outline. Tiles/selects/imports that previously
  depended on browser defaults are now consistent across themes.

**Mobile MIDI viability research (for the upcoming focus-mode decision):** Chrome for Android DOES
support Web MIDI. The recurring "phone doesn't see the synth" failure is environmental: (1) vite dev
binds localhost only without `--host`; (2) `localhost` typed on the phone is the phone itself — the
Mac's LAN IP is required; (3) decisive: since Chrome 77 Web MIDI is not exposed on insecure origins,
so `http://<lan-ip>:5173` loads the UI but `navigator.requestMIDIAccess` is absent. Dev workaround:
Android chrome://flags `#unsafely-treat-insecure-origin-as-secure` with the LAN origin, or a tunnel/
self-signed HTTPS. Real usage path: the HTTPS deploy + USB OTG cable + MIDI permission prompt.

## 2026-12-13 — two-line compact labels (user-approved direction)

- Single-line ellipsis replaced by a universal two-line clamp for control labels
  (`.mflabel .mf-text`, `.knoblab-text`, `.mx-knob-label`), with slightly smaller type
  (10px/1.25) so the extra line stays cheap and most labels fit on one line anyway.
  Verified fixes: SINGLE TRIGGER, USE DKIT SETTING, SW1/2 TOGGLE/MOMENTARY, RANDOM
  INTENSITY, PERF tile labels. Evidence: /tmp/microx-ux-labels/labels-1440-program.png
  and labels-390-program.png.
- `.trunc` detection now also measures vertical overflow so the hover/focus expansion
  overlay still covers rare three-line cases (e.g. REALTIME CONTROLS MSB); knob label
  max-width raised 88→96px for the same reason.
- The touch-only `@media (hover: none)` clamp duplication was removed — clamping is now
  the base behavior for all pointers; the query only neutralizes the floating overlay.

## 2026-12-13 — optional mobile polish (combi/arp/toasts)

- Combi ≤600px: first column (timbre) sticky while horizontally scrolling + slight type
  compaction — rows stay identifiable without restructuring the table.
- Arp ≤600px: mode explanation clamped to two lines (press-and-hold expands) so the grid
  is reachable without a long scroll; full text remains in row/cell titles.
- Toasts ≤600px: compact padding/font, 34vh cap, safe-area-aware bottom offset.

## 2026-12-13 — focus mode fullscreen para arp/seq (aprobado: chrome mínimo, ambos juntos)

- Nuevo shell compartido `src/ui/design/FocusOverlay.tsx` + `focusoverlay.css`: portal a body,
  focus trap, Escape/backdrop close, scroll lock, safe-areas, restauración de foco. Orientation-
  agnostic por diseño — rotar el teléfono aprovecha el ancho sin forzar nada.
- Botón ⛶ junto al zoom (arp) y al final del transporte (seq). En coarse pointer entra con zoom
  touch-friendly (arp ≥30px, seq ≥32/18). El contenido se mueve entero dentro del overlay (mismo
  componente, sin pérdida de estado) y el chrome verboso se oculta por contexto CSS — cero cambios
  en lógica de edición/MIDI.
- Bugs de la primera iteración capturados por screenshot y corregidos: `.arp-livebar` no wrappable
  desplazaba el close fuera de pantalla (selector de hide incorrecto + falta de min-width:0), y el
  sizing flex forzado aplastaba las rows en landscape — se simplificó a flujo natural con scroll
  vertical del body.
- Evidencia verificada: /tmp/microx-ux-focus2/ — portrait 390 muestra las 12 rows + detail editor
  completo; landscape 844×390 muestra 33/48 steps simultáneos (vs ~9 en card view). Seq portrait
  con transporte completo y rows altas para dedo.
- Limitación conocida preexistente (no de este cambio): drag-paint multicelda en touch no funciona
  por implicit pointer capture — en touch la edición es tap-por-celda. Candidato a fix futuro.

## 2026-12-18 — guided librarian empty state

- Replaced the single-purpose librarian empty prompt with a two-step setup flow: choose a backup source, then browse the populated library. The direct synth path is disabled with explanatory copy until the unit is identified; the `.syx` path remains available offline.
- “Read from synth” reuses the hardware-validated `runBackup` bulk-request path rather than adding a second capture implementation. While it runs, the wizard shows per-section progress and cancellation inside the librarian; the captured bytes are parsed straight into the library with the identified microX/X50 geometry.
- `useBackupLibrary` now exposes byte-level loading plus a deliberate-user-load marker so direct captures and file picks share parsing/error handling and cannot be overwritten by the dev auto-capture race. Backup source now distinguishes `synth` from user-selected `file`.
- Verified production-preview behavior without hardware: empty wizard renders offline, valid backup loads 640 programs/400 visible rows, invalid `.syx` keeps the wizard with a clear parse error, and demo mode still injects its library without showing the wizard. `npm run verify` passes; `git diff --check` clean. Hardware read/cancel path still requires live-unit confirmation but uses the already validated backup engine.
