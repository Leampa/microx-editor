# REFACTOR UI/UX LOG — mIniX Sync project

Branch: `UXRefactor` (from `main` @ `850f9d0`). The user creates the PR manually after testing.
ACU usage cannot be measured from inside the agent environment → conservative mode: P0 first, frequent checkpoints.

## Status
- **P0: complete** (committed locally, see Commits).
- P1/P2: see "Pending" below.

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

## Pending (ordered)
1. P1 — parametric visualizers (`ParameterVisualizer`: EG/LFO/filter), arp grid ergonomics + live-write banner,
   keyboard character, PERF rail polish.
2. P2 — responsive finesse, micro-interactions, classic polish, mobile docs.

## Commits
- see `git log` on `UXRefactor` after `850f9d0`.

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
