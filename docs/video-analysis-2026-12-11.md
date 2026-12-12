# Video analysis — GLOBAL and MULTI panel pages (2026-12-11)

Sources (portrait phone video, LCD upside-down in frame; analysed as 3 s contact sheets, LCD cropped and rotated 180°):

- `~/microX-lab/screens/VID_20261211_215843.mp4` — 2:27, GLOBAL 0–6 and the PROG PAGE MENU with a ghosted entry.
- `~/microX-lab/screens/VID_20261211_220119.mp4` — 2:17, MULTI 0–9.

## 1. GLOBAL (pages 0–6)

| Page | Tabs | Contents seen on the LCD | In the SysEx GLOBAL dump (TABLE 4)? |
|---|---|---|---|
| `GLOBAL 0:System` | Basic / Pref. / Foot | Basic: Master Tune (±50 ct, shown with Hz), Key Transpose, Velocity Curve (1–8, "4 (Normal)"), OCTAVE keys "Use Prog/Combi/Multi's Octave", FX SW (IFX / MFX1 / MFX2 "Off" checkboxes), Auto Arp Program / Combi. Pref.: Multi Mode (for Ext-Seq / for Master), Bank Map (GM), Power On Mode (Reset), Page Menu Style (Icon), Memory Protect (Program, Combi, Multi, Drum Kit, Arp. UsrPat, Ext.Control), LCD Contrast. Foot: Foot SW Assign, Foot Pedal Assign, Damper Polarity, Foot SW Polarity | Master Tune, Key Transpose, Velocity Curve, Octave Keys, Prog/Combi Auto Arp, Multi Mode, Foot SW/Pedal Assign, Foot SW/Damper polarity, Convert Position. **Not in the dump:** FX SW, Bank Map, Power On Mode, Page Menu Style, Memory Protect, LCD Contrast |
| `GLOBAL 1:MIDI` | MIDI | MIDI Channel, Note Receive, MIDI Clock (+RT), Convert Position (PreMIDI), Local Control, MIDI Filter (Enable Program Change / Bank / Combi / AfterT / Ctrl Change / Exclusive) | Only Convert Position. Channel is available from the Device Inquiry reply. The rest is **not** in the dump |
| `GLOBAL 2:User Scale` | Octave / All | 12-note octave scale offsets (C…B) and per-note all-notes scale (−99…+99 ct) | yes (bytes 8–199 octave, 200–327 all notes) |
| `GLOBAL 3:Category Name` | P.0..7 / P.8..15 / C.0..7 / C.8..15 | 16 program + 16 combination category names | yes (328–583 / 584–839) |
| `GLOBAL 4:DKit` | High / Low / Voice | Drum kit key assigns (per-key sample, level, tune, filter, pan, bus, S1/S2, excl. group) | yes — separate Drumkit table (func 53 live edit) |
| `GLOBAL 5:Arp.Pattern` | Setup / Edit | User arpeggio pattern setup and step editor | yes — Arp pattern table (func 6D live edit, already in the app) |
| `GLOBAL 6:Ext.Control` | A / B / C | 3 banks × 4 knob CC/channel assigns for the 64 setups | yes — Ext.Control table (func 6F) |

Protocol constraint: PARAMETER CHANGE (func 41) has no GLOBAL table (the MIDI implementation lists TABLES 1,2,3,5,6,9 only), so global
parameters can only be written by sending a whole GLOBAL dump, and the synth rejects dumps in the wrong mode (LoadError "wrong mode").
Whether a received global dump stays in RAM until the panel's Write Global is **not verified** — it must be tested on hardware before any
global write path ships.

Realtime panel state that the dump does not contain (FX SW off flags, MIDI filter) cannot be detected by the web app; panel changes might
emit messages worth capturing (to verify on hardware).

## 2. MULTI (pages 0–9)

| Page | Tabs | Contents |
|---|---|---|
| `MULTI 0:Play` | Multi / Prog..8 / Prog..16 / Mix..8 / Mix..16 / Ext.Ctrl | Multi select (`000: Pop/Ballade`), control track, tempo; PLAY/MUTE strips for tracks 1–8 and 9–16 with program names and `Status:BTH Ch:..`; mixer (pan C064 / volume 127 per track); Ext.Control knob A/B/C assigns |
| `MULTI 1:Tone Adjust` | TA1..8, TA1..16, TA2.., TA3.. | Per-track tone-adjust destinations (e.g. `LPF Fc`, `Reso.HP`, `F.EG Int`, `F.A EG D/R`) and their values |
| `MULTI 2:Track Param` | MIDI..8/16, OSC..8/16, Pitch..8/16, othr..8/16 | MIDI status/channel; Force OSC Mode (PRG/Both/…); Transpose/Detune/Bend/Scale; delay (ms), scale type/key/random |
| `MULTI 3:MIDI Filter1` | M1-1..8 … M1-4..16 | per-track enable checkboxes for 4 filter groups (Damper CC#64, JS+Y/Mod.Wheel CC#01, JS-Y CC#02, JSX/PBend as AMS, Ribbon CC#16, …) |
| `MULTI 4:MIDI Filter2` | M2-1.. | Realtime Control Knob1/Knob2, Knob3/Pedal/Switch … per-track |
| `MULTI 5:Key Zone` | Key..8/16, Slp..8/16, Review | top/bottom key, slope, zone overview |
| `MULTI 6:Vel Zone` | Vel..8/16, Slp..8/16, Review | top/bottom velocity, slope, zone overview |
| `MULTI 7:Arp/Ctrls` | Set..8/16, Arp.A, Arp.B, Zone, Controls | arp assign per track, arp A/B pattern setups, scan zones, Knob B assigns |
| `MULTI 8:InsertFX` | BUS..8/16, Setup, IFX | track bus/sends (S1, S2), insert effect setup |
| `MULTI 9:MasterFX` | Setup / MFX1 / MFX2 / MEQ | master effects, chain, master EQ |

All of MULTI is in the SysEx MULTI dump (TABLE 3, 1220 bytes, 1151 spec fields) and supports func-41 live edit in MULTI mode (mode 4).

## 3. Disabled ("ghosted") entries

In `VID_20261211_215843` the PROG PAGE MENU for B051 "D'n'B/GarageBass" draws **Filter 2** ghosted while Filter 1, Amp 1/2, Pitch, LFOs, Insert and
Master Effect stay normal. The program dump says `OSCILLATOR MODE = Single (0)` — the OSC2/Filter 2/Amp 2 bytes are still present (a copy of OSC1) but unused.
Rule implemented from this evidence: **Oscillator Mode Single ⇒ the OSC2 chain (Oscillator 2, Filter 2, Amp 2) is not used.**
Unverified: what the panel ghosts in `Drums` mode (to be captured on hardware).

## 4. Hardware finding: GLOBAL dump writes persist (2026-12-11, dead-screen microX, fw 1.0.0b4)

- Sending a GLOBAL dump (func 0x51) is ACKed (`F0 42 30 7A 23 F7`) in PROG EDIT and in COMBI PLAY — it is **not** mode-gated.
- Changing Master Tune by +1 cent via a full global dump was applied (readback identical), and **survived a power cycle**.
  So a global dump write is a persistent write, not a RAM-only edit; it breaks the "never writes flash" guarantee.
- The original global dump was restored byte-identically afterwards (saved at `~/microX-lab/global-deadscreen-unit-2026-12-11.hex`).
- Consequence: Global stays view-only in the app unless the user explicitly opts into a clearly labelled persistent write.

### 4.x Guarded GLOBAL editing (implemented)
Quirk: a global write sent immediately after a global read is dropped (no ACK, not applied); ≥400 ms settle is required (writer uses 600 ms).


The GLOBAL dump write is persistent (survives power cycles — hardware-verified),
so editing is offered only under strict safeguards:

- **Whitelist**: Master Tune, Key Transpose, Velocity Curve, Foot SW/Damper polarity,
  Prog/Combi Auto Arp, Octave Keys, Foot SW/Pedal Assign (src/core/globalEdit.ts).
  Everything else — Convert Position, Multi Mode, reserved bytes, user scales,
  category names — stays view-only; `applyGlobalEdits` copies the freshly read
  memory verbatim and touches only whitelisted bytes/bits.
- **Protocol** (src/midi/globalWrite.ts): wire-hold → fresh read → abort if the
  synth memory differs in any byte from what the user reviewed ('changed-on-synth')
  → pre-write backup download → single write, never retried → ACK/NAK check →
  byte-for-byte verify readback → one automatic restore of the pre-write memory
  on verification failure.
- **UI**: editing is opt-in per session, with an always-visible persistence
  warning and a review modal listing every change before the explicit
  "Write to synth (persistent)" confirm.
