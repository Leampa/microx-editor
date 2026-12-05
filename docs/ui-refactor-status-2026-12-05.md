# UI refactor status — 2026-12-05

## Implemented in this pass

- **Video analysis**: `docs/video-analysis-2026-12-05.md` contains the cleaned machine transcripts,
  corrected vocabulary, hardware page inventory and navigation-flow implications.
- **Design system** canonically in `src/ui/design/`:
  - microX white / microX black / night themes, persisted per preset in `localStorage`;
  - LCD/accent/knob/panel token overrides with resettable color controls;
  - hardware-style accessible `Knob` (vertical coarse, horizontal fine, Shift extra-fine,
    wheel accumulation, keyboard, double-click reset);
  - `Switch`, `InfoButton`, `ModuleCard`, drag-and-drop/collapsible `ModuleGrid` persisted per workspace.
  - `src/ui/system/` is now only a compatibility/app-shell bridge: it aliases the canonical
    `--mx-*` tokens for existing CSS and re-exports the canonical components.
- **Modern mode** in `src/ui/modern/`:
  - modular OSC/filter/amp/FX/arpeggiator/librarian layout;
  - right vertical PERF CC rail appears only after CC70–79 activity;
  - per-CC reset buttons transmit the hypothesis neutral values (still requires hardware ear-test);
  - undo/redo/name/dirty state visible in the Program module;
  - sample-number upper range corrected for microX (641 rather than X50's 469).
- **Offline arp pattern grid**:
  - pure parser/serializer in `src/core/arp.ts`;
  - groovebox-style 12-tone × 48-step viewer/editor in `src/ui/arp/`;
  - automatic dev-server loading of the gitignored validated backup through `/captures/microx-backup-web.syx`;
  - manual `.syx` loading remains available for production/other users;
  - edits are browser-local copies only. No func `6D` transmission is enabled.
- **Classic mode** in `src/ui/classic/`:
  - hardware-faithful red/amber LCD with inverse cursor, pixel-matrix overlay and bottom tabs;
  - complete PROG 0–9 page/tab map (436/436 spec fields covered);
  - PAGE−/PAGE+ cycling, direct PAGE MENU, per-page tab memory, keyboard navigation;
  - VALUE-dial emulator and LCD-native editing through `PatchEditor`.

## Verification performed

- `npm run build` passes.
- `npm run lint` exits successfully; remaining warnings are mostly pre-existing harness/editor warnings
  plus fast-refresh style warnings, not blockers.
- `npx tsx tools/test-arp.ts` passes:
  - exactly 251 arp patterns found in the backup;
  - every one is 320 bytes;
  - `encode(decode(x))` is byte-exact for all 251, including reserved/undocumented bits;
  - typed edits preserve unrelated bytes.
- Browser smoke test at `http://localhost:5173` confirmed:
  - offline startup works without MIDI;
  - the backup auto-loads through the dev middleware;
  - arp pattern `000 Syn-StepSawDown` renders in the grid;
  - librarian rows render and clicking `edit` opens an offline program in the modular editor;
  - modern/classic mode switch renders.

## Known limitations / next iteration

1. Classic PROG pseudo-pages that are not program-dump data (P.Edit macro layer, Ext.Control,
   Audition) remain read-only inventories. COMBI classic pages are future work.
2. FX parameter display scaling is raw because `effects.json` does not carry display-unit metadata.
3. FX internal parameters are still not transmitted live (same pre-existing limitation); only official
   func-41 mapped fields sync.
4. PERF CC neutral values remain unverified hypotheses. Validate on hardware before treating reset as truth.
5. Arp grid editing is intentionally offline-only. Do not enable func `6D` until RAM-vs-flash behavior is
   established and a copy/edit/explicit-write design exists.
6. There is no committed seed of the 251 arp patterns. Dev mode reads the local gitignored backup;
   production users can load a `.syx` manually. Decide separately whether a generated committed seed is acceptable.
7. Layout drag-and-drop is HTML5 pointer-based and functional, but should be user-tested on trackpad/touch;
   a keyboard reordering affordance would improve accessibility.
