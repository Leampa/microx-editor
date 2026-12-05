# Video analysis — real microX panel/UI (2026-12-05)

Sources:

- `~/microX-lab/screens/VID_20261205_000226.mp4` — 3:27, wide panel view, mainly COMBI pages.
- `~/microX-lab/screens/VID_20261205_000746.mp4` — 2:53, close LCD view, physical buttons / banks / category flow.
- `~/microX-lab/screens/VID_20261205_001041.mp4` — 2:26, close LCD view, PROG pages.

Method notes: the phone orientation metadata produced upside-down frames; analysis frames were rotated 180°.
The LCD occupies roughly `x=0..1079, y=1138..1498` in the closeups after rotation. Speech was transcribed
locally with `faster-whisper` (`large-v3-turbo`, Spanish). Transcription is accurate in structure but still
mistakes some Korg terms; corrections are listed after each transcript.

## 1. Transcripts (verbatim, machine transcription)

### VID_20261205_000226 — COMBI navigation

```text
[   0.45–  48.51] Bien, comenzamos con la grabación, hay un efecto, y se ve la primera pantalla que se enciende. Acá lo que tenemos es volumen, si querés lo que voy empezando es con el menú, donde podemos ver un poco páginas, que uno puede ir eligiendo, no hay más para abajo, ni para los costados. Ahí puede ir a play presionando y estamos donde estábamos antes. Luego con las páginas vemos programas, mixer, arpegio play A, arpegio play B.
[  48.51–  81.15] Si le sigo dando a page, plus, external control, program, select, con un combi 1, ed, tone, adjust, lo que ves ahí, mixer, volumen, TA1, todo esto es combi 1, ed, tone, adjust, TA2, destination 3, TA3, destination 5, combi 2, ed, timber, param, MIDI status, todo esto es navegable.
[  81.15–  97.82] Ya estamos en MIDI, si vamos abajo, vamos a la pestaña esta de oscillator, como verá se puede bajar, lo mismo por este.
[  97.82– 115.90] Voy a pasar todas las páginas, buscb, programas, después podemos ver detalles, pero esto es un poco, todo lo que hay.
[ 115.90– 165.99] Para editar seguimos en arpegio editor, en zone, los knobs para modificar, el bus, el tab dfx, fx, vemos ecualizadores, lfo, bueno, nada, todo es parametrizable, como verás, inavegable.
[ 165.99– 169.68] Hasta acá llegan las páginas.
[ 171.73– 187.57] Respecto exit, nos vamos a esta parte, ahí estamos para volver, el menú me parece que es algo útil, porque es donde uno puede ir avanzando hacia lo que vimos recién, ¿no?
[ 187.79– 196.62] Y no tener que dar todas las vueltas, estas son como las páginas más sus páginas.
[ 198.36– 206.32] Luego, acá es donde cambiamos de programas, pero eso te lo grabo en otro video.
[ 206.32– 207.32] Gracias.
```

Corrections / interpretation:

- “ed, tone, adjust” = `COMBI 1: Ed–Tone Adjust`.
- “timber param” = `Timbre Param`.
- “buscb” is transcription noise while paging quickly; the frames show BUS/Program/FX pages.
- “inavegable” almost certainly means “navegable”.
- “Respecto exit” = pressing `EXIT/CANCEL`.
- “las páginas más sus páginas” = pages plus their sub-pages/tabs.

### VID_20261205_000746 — physical buttons, banks, category select

```text
[   0.58–  52.95] Y leo dos para ver un poco los programas. No sé si la luz útil es útil o no, mejor la sacamos. Al final ya sabes lo que hay acá, ¿no? Los botones yo te voy a ir diciendo igualmente. Apago la luz para que se vea bien la pantalla. Bien, acá estoy presionando los botones de los programas, un cambio rápido. Si aprieto dos veces de este último pasa esto. Si me voy a los de abajo, que son los combinations, podemos ver esto. Ahora el arpegiador. Obviamente podemos utilizar las pages.
[  53.23–  95.78] Y después tengo multi, que si presiono se abre el mixer, dos veces. Después tengo global, una vez, dos veces. Se vuelve para atrás. Y por último compare, que se enciende la luz del compare, entonces cuando se edita algo. Y utility, que por lo que vemos se abre un write, que no sé qué es, así que lo voy a cancelar.
[  95.78– 112.98] Después tenemos, bueno, los botones de octava, que no sirven de mucho. Y acá tenemos un botón que es interesante, que se llama category. Bueno, hay uno que es audition, que hace sonar todo, que no nos interesa ahora.
[ 112.98– 130.10] Pero el de category sí que está bueno. A ver por qué no suena. Ahí está. Cuando prego category, se visualiza un lugar donde con la rueda grande, puedo ir bajando la lista.
[ 130.10– 142.49] Y con el selector de dedo, puedo ir haciendo, no, perdón, con el, puedo también subir y bajar, para los costados no cambio abajo esto, que no sé qué es.
[ 144.77– 155.00] Si presiono motion, sin, puedo ir navegando entre estos. Pero si presiono page, up y down, puedo ir navegando entre estos también, que son los programas de la categoría.
[ 155.00– 165.05] Si no, ahora por lo que veo, si presiono acá, también puedo ir con el dedo, para los costados, presiono vuelvo al otro y puedo bajar.
[ 166.32– 173.12] Bueno, esto sería lo último que quedaba por ver. Voy a hacer un repaso más de esta pantalla sobre todas las páginas, no así te queda limpio.
```

Corrections / interpretation:

- “Y leo dos” = “video dos” / second video.
- “la luz útil” = the room light, not a panel feature.
- “cuando prego category” = “cuando aprieto CATEGORY”.
- “selector de dedo” = the joystick/ClickPoint-style navigator next to PAGE−/PAGE+.
- “motion sin” = the `MOTION SYNTH` category button.
- “page up y down” in speech refers to the physical `PAGE−` / `PAGE+` pair.
- “los botones de octava, que no sirven de mucho” is ambiguous in transcription; visually the user means they are simple/useful transpose buttons, not that they are useless.

### VID_20261205_001041 — PROG pages

```text
[   0.42–  10.71] Bueno, ahora es una nueva visualización de las pantallas agregando páginas hacia adelante y hacia atrás.
[  10.71–  29.52] Estábamos en el valor que viene por defecto y voy a ir avanzando. Todo esto navegable, ¿no? Si querés te muestro cada una cómo se navega, vuelvo para atrás, ¿no?
[  29.52–  41.67] Hay que presionar y se sube. Acá lo mismo. Se puede navegar con esto, si presiono puedo subir de números y cambiar.
[  41.67–  51.71] Cambiar el tempo. Esto es la categoría. Voy a seguir con páginas. No voy a navegar más. Solo quiero que veas los valores.
[  51.71– 135.91] Muchas pestañas. Páginas. La rueda. Y hasta ahí llega. A ver si vemos un global. En este caso tenemos toda esta información.
[ 135.91– 144.14] Exit. Y listo.
```

## 2. LCD visual language observed

The replica should not look like a normal web page. Observed rules:

- Bright red backlight; amber/yellow pixel-like text; black/dark bezel around the LCD.
- The top line is a high-contrast inverse strip: left = current mode/page (`PROG 0:Play`,
  `COMBI 7:Ed–Arp/Ctrls`, `GLOBAL 0:System`), right = contextual object/parameter
  (`Program:Program Select`, `Basic:Filter2 Type`, `Arp. A:Pattern`).
- Main body uses monospace rows, thin dotted rectangles, arrows/diagrams and inverted edit fields.
- Bottom edge shows physical-page tabs as little outlined labels: examples `Program / P.Edit / Arp`,
  `Combi / Prog / Mix / Arp.A / Arp.B`, `Basic / OSC1 / OSC2 / V.Zone`, `Setup / MFX1 / MFX2 / MEQ`.
- Tempo is normally top-right as a note glyph plus number (`♩=148`, `♩=092`, `♩=120`).
- Focus/editing is shown by inverse video (yellow text on lighter amber strip) and/or dotted outline.
- Checkboxes are real square outlines with check marks; radio-like selection uses highlighted rows.
- Utility/page menu is a temporary overlay/panel on top of the current page, not a separate browser-like page.
- Graphics are simple but useful: filter shape diagrams, LFO waveform drawings, pitch/filter EG plots,
  velocity/key-zone horizontal bars, mixer sliders and FX routing chains.

## 3. Physical panel controls observed

Left/navigation cluster and sound-selection controls:

- `PAGE−`, `PAGE+` oval buttons.
- Joystick/ClickPoint-style navigator used for up/down/left/right and press/enter-like movement.
- `EXIT/CANCEL`, `MENU/OK`.
- Large black `VALUE` dial; used to change the selected numeric value/tempo/list row.
- `CATEGORY` button.
- Program bank buttons `A B C D E GM` with category names underneath (`SLOW SYNTH`, `FAST SYNTH`,
  `LEAD SYNTH`, `MOTION SYNTH`, `KEYBOARD`, `GUITAR`).
- Combination bank/category buttons `A B C` (`BASS`, `SE`, `DRUMS`).
- `MULTI`, `GLOBAL`, `COMPARE`, `UTILITY` buttons.
- `OCTAVE` down/up buttons with LEDs.
- Volume knob on the display bezel.
- Four grey realtime-control knobs (not always in frame) whose assignments appear on play pages.

Physical behavior:

- Bank buttons change sound bank/category quickly; the active button lights red.
- `COMPARE` lights when comparing an edited sound.
- `UTILITY` opens write/utility commands. In MULTI it opened `Write Multi`, with `To:` destination
  and `Cancel/OK` buttons. The user cancelled because write is destructive/persistent.
- `AUDITION` exists and plays the sound; not relevant for the editor navigation.

## 4. COMBI mode inventory (video 1)

Landing page example: `COMBI 0:Play`, combination `A 000: Groovy Monsters`,
category `13: Complex & SE`, tempo `♩=092`.

Bottom tabs: `Combi`, `Prog`, `Mix`, `Arp.A`, `Arp.B`; `Ext.Ctrl` appears as a separate bottom-right page.

### COMBI PAGE MENU

Observed direct page menu entries:

```text
Play             Timbre Param     MIDI Filter1
Tone Adjust      Key Zone         Velocity Zone
MIDI Filter2     Arp/Controls     Insert Effect
                                  Master Effect
```

(The grid layout in the video wraps slightly differently, but those are the entries.)

The owner explicitly likes this menu because it jumps directly to a page instead of cycling through
every page. This is a core classic-mode requirement.

### COMBI 0 play/tabs

- `Combi`: combination select, bank/category/tempo, knob assignments (`Knob 1-B..4-B`,
  `Knob Mod.1..4`).
- `Prog`: eight-timbre program matrix. Columns show timbre number/category, program ID and truncated
  program name. Example row/columns include `1 Bass D069 Dark Syn Bass`, `2 Fast A102 Prophetik Lead`,
  `3 Hit/A B070 Sterling`, `4 SE A015 Busy Bee`, `5 Drum A031 Vocal M…`, `6 Drum E020 Process…`,
  `7 Drum B004 Hard Dar…`, `8 Moti B000 Big Swee…`. Bottom shows selected timbre, status `INT`, channel `Gch`.
- `Mix`: per-timbre mixer values, volume/pan bars.
- `Arp.A` and `Arp.B`: independent arpeggiator play pages:
  - `Arpeggiator Run` checkboxes `A`, `B`, `A/B` routing graphic.
  - `Pattern` (`Preset-4: RANDOM`, `U163: Dr-RnB Chillin'`, etc.).
  - `Reso.` note value, `Octave`, `Gate`, `Velocity`, `Swing`.
  - checkboxes `Sort`, `Latch`, `Key Sync.`, `Keyboard`.
- `Ext.Ctrl`: external-control setup assignment matrix, e.g. setup `00: KLC M1`, rows/groups A/B/C,
  values such as `Gch:CC#008`, `Gch:CC#071`, `Gch:CC#074`, `Gch:CC#079`, `Gch:CC#073`,
  `Gch:CC#075`, `Gch:CC#072`, `Gch:CC#091`, `Gch:CC#007`, `Gch:Off`.

### COMBI 1 `Ed–Tone Adjust`

- Timbre/program grid remains visible at top.
- `Mixer:Volume` view: volume/pan bars per timbre.
- `TA1/TA2/TA3` sub-tabs expose tone-adjust destination rows per timbre.
  - Examples observed: `TA2: Destination 3`, rows `F EG Int` and `F A EG A`.
  - `TA3: Destination 5`, rows `F A EG D` / `F A EG R`.
- This is a dense eight-column matrix UI, not a one-parameter-at-a-time page.

### COMBI 2 `Ed–Timbre Param`

Sub-tabs `MIDI`, `OSC`, `Pitch`, `Other`.

- `MIDI: Status` / `MIDI Channel`: per-timbre status (`INT`/`Off`) and channel (`Gch` or numbers).
- `OSC: Force OSC Mode`: per-timbre values `PRG`, `Both`, etc.
- `Pitch: Transpose`: transpose/tune rows per timbre, values such as `+00`, `+12`, `+11`, `−15`,
  `−1200`, `+0300`.
- `Other: Use Prog's Scale`: per-timbre checkboxes `PRG`; scale type/key/random at bottom
  (`Type: Equal Temperament`, `Key: C`, `Random: 0`).

### COMBI 3/4 `Ed–MIDI Filter1/2`

- Eight timbre columns with rows of checkboxes.
- Filter1 observed rows: `Program Change`, `After Touch`.
- Filter2 observed rows: `Realtime Control Knob1`, `Realtime Control Knob2`.
- Bottom tabs divide filters into `1-1`, `1-2`, `1-3`, `1-4` / `2-1`, `2-2`, `2-3` etc.

### COMBI 5/6 key and velocity zones

- `Ed–Key Zone` has `Key`, `Slope`, `Review` tabs.
- `Slope: Top Slope` grid per timbre; review page is a graphical piano/key-range display with horizontal bars.
- `Ed–Vel Zone` mirrors the same structure for velocity (`Vel`, `Slope`, `Review`).

### COMBI 7 `Ed–Arp/Ctrls`

Sub-tabs: `Setup`, `Arp.A`, `Arp.B`, `Zone`, `Controls`.

- `Arp.A:Pattern`: pattern select, tempo, octave, gate %, velocity (`Key`), swing %,
  `Sort`, `Latch`, `Key Sync.`, `Keyboard`.
- `Scan Zone`/Zone: keyboard and velocity ranges for arpeggiator A/B. Graphical keyboard at top;
  text rows like `A: Key Btm C-1 Top G9`, `A: Vel Btm 001 Top 127`, same for B.
- `Controls`: knob assignment table (`Knob1-B`, `Knob2-B`, etc.) and external-control routing.

### COMBI 8 `Ed–InsertFX`

- `Setup: Insert Effect`: routing diagram for timbres 1–8, bus assignments, IFX type.
  Example `02: St.Compressor`, `C064 L/R`, sends `S1:000 S2:000`.
- `IFX` page exposes effect-specific parameters. Compressor example:
  `Envelope L/R Mix`, `Sensitivity 45`, `Attack 85`, `Level 40`, `Pre EQ Trim 100`,
  `LoEQ +3.0dB`, `HiEQ +2.5dB`, `W/D Wet`.

### COMBI 9 `Ed–MasterFX`

Sub-tabs `Setup`, `MFX1`, `MFX2`, `MEQ`.

- Setup: MFX1/MFX2 effect types, returns, chain direction, signal, level, master EQ gain graphic.
  Example `17:St.HarmnicCho`, `50:St.BPM Delay`, `Direction MFX1→MFX2`, `Signal LR Mix`,
  `Level 127`, MEQ gains `+11.0/+2.0/+6.5`.
- MFX1 effect page for `St.HarmnicCho`: LFO waveform/phase/frequency, BPM/MIDI sync,
  delay, depth, feedback, HiDamp, Lo/Hi level, W/D.
- MEQ page: low/mid/high cutoff, Q, gain, modulation sources.

## 5. PROG mode inventory (video 3)

Landing example: `PROG 0:Play`, bank A, category `12:MotionSynth`, program `000: Kombat`,
tempo `♩=148` (later changed to `♩=132`).

### PROG PAGE MENU

Observed direct entries:

```text
Play          Pitch         LFOs
Basic         Filter1       Amp1/2
              Filter2
Arp/Controls  Insert Effect Master Effect
```

Again, direct menu access is important.

### PROG 0 play tabs

Bottom tabs: `Program`, `P.Edit`, `Arp`; `Ext.Ctrl` is shown bottom-right/on its own tab.

- `Program:Program Select`: bank/category/program name, tempo, four knob assignment labels.
  Example `Knob1-B…Knob4-B` / `Knob Mod.1…4`.
- `Perform.Edit`: eight horizontal/vertical performance sliders with offsets:
  `Octave`, `Stretch`, `OSC Bal`, `Level`, `Attack`, `Decay`, `IFX Bal`, `MFX Bal`.
  They show centered values (`+00`, `+02`, etc.).
- `Arp.Play`: pattern (`U011: Syn-Kombat` on Kombat; `U020: Syn-Steady!` on ProgressiveTrance2),
  octave, resolution, checkboxes `Sort`, `Latch`, `Key Sync.`, `Keyboard`.
- `Ext.Control`: setup selector (`00: KLC M1`) and assignment matrix (same CC layout described above).

### PROG 1 `Ed–Basic`

Bottom tabs: `Basic`, `OSC1`, `OSC2`, `V.Zone`.

- `OSC1 Multisample` example: `High 220: Bass/Lead-800DV1`, `Low 220: Bass/Lead-800DV1`.
- Per multisample checkboxes/settings: `S.Ofs`, `Rev`, `Level`.
- Right column: `Velocity SW L→H`, `Octave`, `Transpose`, `Tune`, `Delay`.
- `V.Zone` graphical velocity bars: OSC1/OSC2 velocity zones with bottom/top values.

### PROG 2 `Ed–Pitch`

Bottom tabs: `OSC1`, `OS1LFO`, `OSC2`, `OS2LFO`, `EG`.

- Pitch LFO modulation rows: LFO1/LFO2 intensity and JS+Y intensity, AMS source/intensity.
- Pitch EG page: graphical envelope plus level/time modulation matrix (`L S/A/R`, `T A/D/R`,
  AMS1/AMS2 assignments).

### PROG 3 `Ed–LFOs`

Bottom tabs: `OS1LF01`, `1 LF02`, `2 LF01`, `2 LF02` (labels compressed on hardware).

- LFO waveform (`Random1 (S/H)`, `Square`, etc.), frequency, offset, key sync, fade, delay.
- Freq.Mod AMS1/AMS2 source/intensity.
- MIDI/Tempo sync checkbox, base note, times.
- Simple waveform graphic at right.

### PROG 4/5 `Ed–Filter1` and `Ed–Filter2`

Bottom tabs: `Basic`, `Mod.1`, `Mod.2`, `LfoMod`, `EG`.

- Filter type examples: `Low Pass Resonance`, `Low Pass & High Pass`.
- Basic page: filter-type diagram(s), trim, frequency/resonance per filter A/B, resonance AMS
  (`JS-Y #02`) and intensity.
- Mod pages: filter modulation matrix, AMS1/AMS2 sources (`JS-Y #02`, `Ribbon #16`) and intensities.

### PROG 6 `Ed–Amp1/2`

Bottom tabs: `Amp1`, `Mod.`, `EG`, `Amp2`, `Mod.`, `EG`.

- Keyboard Track block: key low/high, ramp low/high.
- Amp Mod: velocity intensity, AMS sources/intensities.
- LFO1/LFO2 modulation intensity and AMS.

### PROG 7 `Ed–Arp/Ctrls`

- `Controls: Knob B Assign` example:
  `Knob1-B → Knob Mod.1 (CC#17)`, `Knob2-B → Knob Mod.2 (CC#19)`,
  `Knob3-B → Knob Mod.3 (CC#20)`, `Knob4-B → Knob Mod.4 (CC#21)`.
- Bottom tabs include `Setup`, `Zone`, `Controls`.

### PROG 8 `Ed–InsertFX`

- `IFX: St.Compressor` example:
  `Envelope L/R Individually`, `Sensitivity 10`, `Attack 80`, `Level 22`,
  `Pre EQ Trim 100`, `LoEQ +0.0dB`, `HiEQ +6.0dB`, `W/D Wet`.
- Bottom tabs: `BUS`, `Setup`, `IFX`.

### PROG 9 `Ed–MasterFX`

- `MEQ` page: low/mid/high cutoff, Q, gain, modulation sources. Example `Low 120Hz +4.0dB`,
  `Mid 3.20kHz Q0.7 +0.0dB`, `High 10.10kHz +7.0dB`.
- Bottom tabs: `Setup`, `MFX1`, `MFX2`, `MEQ`.

## 6. MULTI / GLOBAL / UTILITY / CATEGORY inventory (video 2)

### MULTI

- `MULTI 0:Play`, e.g. `000: Pop/Ballade`, control track `T01:Drums`, tempo `♩=120`.
- Bottom tabs include `Multi`, `Prog..8`, `Prog..16`, `Mix..8`, `Mix..16`.
- Pressing MULTI repeatedly toggles/pages through relevant mixer/multi views.
- `UTILITY` in MULTI opens commands: `Write Multi`, `Copy From Combi`, `GM Initialize`, `Rename Track`.
- `Write Multi` dialog shows source `000: T Pop/Ballade`, destination `To: 000 Pop/Ballade`,
  `Cancel`, `OK`.

### GLOBAL

`GLOBAL 0:System`, bottom tabs `Basic`, `Pref.`, `Foot`.

Observed Basic page:

- `Master Tune` in cents (`−01 [439.75Hz]`).
- `Key Transpose`.
- `Velocity Curve 4 (Normal)`.
- `OCTAVE Keys` option: `Use Prog/Combi/Multi's Octave` checkbox.
- FX switches: `IFX Off`, `MFX1 Off`, `MFX2 Off` checkboxes.
- Auto Arp checkboxes for `Program` and `Combi`.

### CATEGORY select flow

- CATEGORY opens a dedicated `Prog/Category` picker.
- Left side is a 4×4-ish grid of category abbreviations:
  `Keyb`, `Voca`, `Bass`, `Moti`, `Orga`, `Bras`, `Slow`, `SE`, `Bell/`, `Wood`, `Fast`, `Hit/A`,
  `Strin`, `Guita`, `Lead`, `Drum`.
- Right side lists matching programs with indexes and names; selected row inverted.
  Examples in MotionSynth: `A000 Kombat`, `A009 Glitter Vox`, `A013 Swirlings`,
  `A029 K Icy Waters >I`, `A045 Mr. Rhythmix`, `C061 Cyclic X-Fades`, `C077 Crimson 5ths`,
  `C093 Sonic Phenomeno`, `C109 Storm Chaser`, `C125 Space Pod for 2`.
- Top shows `Prog/Category: 12:MotionSynth`, selection index and `OK`.
- VALUE dial scrolls the list; category buttons jump category; PAGE−/PAGE+ also navigate within the list;
  joystick moves horizontally/vertically and returns focus between category/list areas.

## 7. Navigation flows that matter for the web app

1. **PAGE−/PAGE+ cycling** is the hardware-compatible path. Classic mode should reproduce it even though
   direct navigation is more efficient.
2. **PAGE MENU is the power-user shortcut** and the user explicitly called it useful. It must be prominent,
   not hidden behind a small icon.
3. **Bottom tabs are part of the page**, not independent routes. Classic mode should preserve the exact
   page/subtab hierarchy visually.
4. **Value editing is always selection + VALUE dial**. The classic web mode can use click-to-select plus
   a large virtual value dial/increment control, while still allowing direct typing.
5. **The LCD is the source of truth** for blind units: it must remain visible at the top even while scrolling
   the larger navigation/edit area below.
6. **Utility/write operations are modal and dangerous**. The web UI should visually separate RAM-safe editing
   from any future flash write flow.
7. **Category select is a two-pane browser**: category grid left, patch results right. This is a useful model
   for the modern librarian too.

## 8. Direct implications for the refactor

### Classic mode

- Implement the LCD as a persistent top strip with real mode/page/tab state.
- Implement PROG page map first (`0..9`); use the observed names exactly.
- PAGE MENU should be a grid of large LCD-style buttons.
- Each page should show the same bottom tabs as hardware, even when the web version uses richer controls below.
- Include a virtual VALUE dial / − + cluster and keyboard arrows for the selected field.
- Use the red/amber LCD palette by default but make colors themeable.

### Modern mode

- Modules should map to synthesis blocks rather than hardware pages: Oscillator, Pitch/LFO, Filter, Amp,
  Arp/Controls, Insert FX, Master FX, PERF CC, Librarian, Log.
- The PERFORMANCE editor page is a good model for a compact performance module: 8 offset sliders.
- PERF CC should expose hidden realtime modulation visibly; this is not the same as stored-program editing.
- The COMBI mixer/timbre matrix is a useful future pattern if combination editing arrives; not required for
  the current program-only editor core.

### Info copy / onboarding

- Explain the difference between PAGE navigation, page menu shortcuts, and internal bottom tabs.
- Explain that `PROG EDIT` is a mode, not a visible page.
- Explain that WRITE/UTILITY on hardware is persistent; the editor currently works in RAM/edit-buffer only.
- Explain realtime-control knobs vs stored parameters using `docs/ux-notes.md`.
