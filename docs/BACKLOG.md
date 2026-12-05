# BACKLOG — microX editor (plan de trabajo)

Ordenado por prioridad. Cada item incluye contexto para no redescubrir. Ver también
`docs/ux-notes.md` (copy para info buttons) y `CONTEXT.md` (hechos de hardware).

## 1. UI refactor — refactor nocturno planeado

Objetivo: la app como **display total para unidades sin pantalla** + herramienta de
edición en vivo potente para cualquier usuario.

- [ ] **Sidebar vertical derecha de PERF CC** (idea del usuario): visible solo cuando hay
  actividad, barras verticales por CC, muestra qué knob se está accionando en vivo.
  - [ ] **Reset button por CC**: reenviar el CC al valor neutro desde la web (el synth
    acepta CCs entrantes). PENDIENTE VERIFICAR en hardware cuál es el neutro real —
    hipótesis: 127 (sin atenuación) para cutoff-type; puede ser 64 (centro bipolar)
    para otros. Experimento: knob al mínimo → mandar CC74=127 → el slider vuelve a sonar?
- [ ] Layout general: editor como pantalla principal, sidebar PERF CC, log colapsable,
  modo device siempre visible (ya implementado en header).
- [ ] Info buttons (i) con el copy de `docs/ux-notes.md` en: PERF CC / knobs asignables,
  sliders afectados por la capa de modulación, modo PROG EDIT, notas nuevas vs sonando.
- [ ] Slider ranges: ya correctos según tabla (cutoff 0-99); falta device-aware para
  SAMPLE NO. (microX 641 vs X50 469 — spec errata).
- [ ] Undo/redo visible en UI (botones) — el core ya transmite undo/redo en vivo.
- [ ] Pulir ProgramEditor: agrupación por páginas del synth, controles compactos,
  nombres cortos, navegación por teclado.

## 2. Arp pattern sequencer — FEATURE DE ALCANCE IMPORTANTÍSIMO (prioridad del usuario)

Confirmado por el usuario (dic 5): este es un feature central del proyecto, no un extra.
Debe ser parte del modo MODERNO como módulo propio, y si es viable también incluirse en el
modo clásico. Libertad total de propuestas y mejoras de diseño: inspirarse en grooveboxes,
MPC, electribes, apps modernas de sequencer — el objetivo es que componer/editar arps sea
una experiencia musical directa, no una tabla de números. Ideas semilla: grilla con zoom
por step, edición de velocity/gate por arrastre, preview audible inmediato, copiar/pegar
steps, nombres de notas reales, visualización del tone bitmask como filas de piano-roll.

La idea del usuario (pads 4×4 + sequencer de fila/columna) **es implementable** con la
tabla oficial. Estructura real de un pattern (TABLE 8, 320 bytes, 251 patterns en backup):

- bytes 0-15: nombre; byte 16: TYPE/OCTAVE MOTION/TONE MODE/FIXED NOTE; byte 17: LENGTH 1-48
- bytes 20-31: **12 tones** = notas plantilla (NOTE NO 0-127)
- 48 steps × 6 bytes: PITCH OFFSET ±48, GATE 1-100, VELOCITY 1-127, FLAM ±99,
  TONE0-7 + TONE8-11 **bitmask** — cada step selecciona qué tones suenan

O sea: es literalmente una **grilla de 12 filas × 48 columnas** con velocidad/gate por step.
Func `6D` ARPEGGIO PATTERN PARAMETER CHANGE edita step/tone/param en vivo.

- [x] Viewer/editor de grilla: cargar patterns del backup (`captures/microx-backup-*.syx`
  ya tiene los 251), render rows=tones cols=steps, click toggle nota on/off
- [x] Edición de velocity/gate/flam/pitch por step
- [x] Audición: mandar notas al synth para escuchar el pattern (o tocar desde el teclado)
- [ ] Pads 4×4: disparo de notas/audición, quizás selección de tone row
- [x] **PREGUNTA CRÍTICA RESUELTA (hardware, 2026-12-05)**: func 6D edita memoria volatile/working
  y se refleja en dump + ejecución inmediata. No envía ni implica flash Write; según manual hace falta
  `Write Arpeggio Pattern` para sobrevivir power-off. El encoder correcto usa parámetro MSB=0/LSB=param;
  la tipografía de TABLE 8 induce a error. Tone bits son params contiguos `0A+tone`. Ver
  `docs/session-iv-hardware-2026-12-05.md`.
- [x] Live write opcional en grilla mediante func 6D, RAM-only, con coalescing y `revert backup`.
  Falta validación UX/auditiva del usuario en Chrome.
- [ ] Mejorar visualización tipo piano-roll resuelto: para `Fixed Note` es directo; para `Normal`
  debe mostrar pitches resueltos según input notes/TYPE, no reemplazar la grilla de tone-slots.
- [ ] Posible sync entrante func 6D si el usuario edita arp desde el panel/otro editor.
- [x] Documentar cómo se arman los patterns factory (analizar los 251 del backup: tipos,
  fixed-note para drums, estructuras) — análisis implementado en `tools/test-arp.ts` y explicación contextual
  agregada al info button del grid.
- [x] Validar capas de performance del arp en hardware (2026-12-05): octave expansion siempre ascendente;
  Down invierte orden dentro del rango ascendente; Parallel suena base+octava superior solamente; scan-zone
  key/velocity realmente decide qué notas disparan el arp; velocity fixed/Key/Step verificado por MIDI out.
  Ver `tools/hw/test-arp-performance.ts` y `docs/session-iv-hardware-2026-12-05.md`.
- [x] Hacer visible/editable Scan Zone en el teclado de prueba (split B3/C4 y full-range presets).
- [ ] Validación UX final del usuario sobre grid live/inferencia después de las correcciones de octava,
  scan-zone y nomenclatura de notas.
- [ ] Experimento limpio sobre refresh de tone-bits en ejecución: los writes func 6D cambian dump/memoria,
  pero el arpegio en curso puede seguir una copia/estado anterior. Aislar si hace falta retrigger real,
  reasignar pattern o recargar programa. Usar un pattern sacrificial inicializado desde backup y centrar
  NRPN length LSB correcto `0C`.

## 3. Pendientes de live edit / robustez

- [ ] Validación hardware de los 435 params (hoy: 10 representativos byte-exactos)
- [x] FX params dinámicos (MFX/IFX): hardware-validated 2026-12-05 (`IFX=1F`, `MFX1=21`,
  `MFX2=22`) y cableados a sync bidireccional + modern FxSuite. Ver
  `docs/session-iv-hardware-2026-12-05.md`
- [ ] CATEGORY byte 110: sin func 41 posible (`----` en tabla) — decidir si se persiste
  via dump completo del edit buffer o se deja read-only con info button
- [ ] Test de power-cycle: ¿la entrada remota a PROG EDIT sigue funcionando tras apagar
  y prender el synth, o hay que hacer la secuencia física una vez por encendido?
- [ ] Linux/Windows: sxprobe es macOS-only; el web app es la plataforma universal, pero
  los harnesses de validación portables serían útiles (node midi?)

## 4. Cola UX funcional reportada en validación manual (session IV)

Estas ideas las dejó el usuario como cola explícita, no como demanda inmediata. Son importantes
porque vienen de uso real con el synth encendido.

### Cambio de patch / estado sucio / contexto
- [x] Bug: `Librarian → synth` cargaba el patch en RAM pero el editor seguía mostrando nombre
  y valores del patch anterior. Corregido: enviar un patch ahora abre exactamente ese patch en
  el editor.
- [ ] Setting on/off para confirmación antes de descartar ediciones al cambiar de patch:
  copy típico “perderá lo editado si cambia de patch”. Debe vivir en configuración y luego
  recibir mejor UX visual.
- [ ] Botón `reset` junto a undo/redo en Program: volver al estado original/guardado del patch
  y reenviar ese estado al edit buffer por RAM (nunca flash).
- [ ] Toggle `compare`: alternar entre snapshot original y snapshot editado para escuchar A/B.
  Debe sincronizar el edit buffer completo en cada salto; no escribir memoria persistente.
- [ ] Header contextual siempre visible con nombre/slot/modo/estado dirty + undo/redo/reset/compare
  cercanos, para no perder contexto al hacer scroll.

### PERF CC / realtime-control rail
- [~] Rediseñar rail según hardware real: 4 knobs físicos × bancos A/B/C. Primera iteración implementada.
  - Bank A es fijo: knob1 CC74 cutoff, knob2 CC71 resonance/HPF, knob3 CC79 EG intensity,
    knob4 CC72 release.
  - Bank B es asignable por programa (`KNOB 1..4 ASSIGN`, bytes 116–119); defaults son
    Knob Mod 1/2/3/4 = CC17/19/20/21. La UI debe leer esos campos del patch y mostrar la
    función real asignada, no asumir un banco fijo.
  - Bank C controla arpeggiator: ARP-GATE, ARP-VELOCITY, ARP-LENGTH y TEMPO. Estos no son
    simplemente “más CC70–79”; conviene representarlos como controles virtuales ligados a los
    parámetros del programa (`Arp.Gate/Velocity/Length Control`, `TEMPO`) y validar qué mensajes
    emite el panel al moverlos.
- [x] Posición preferida: arriba a la derecha, desplegable hacia abajo; implementado como panel flotante draggable/resizable.
- [x] Debe poder cerrarse. Implementado handle PERF mínimo con contador/indicador de actividad; reabre al click.
  Pulir comportamiento de auto-apertura tras uso real.
- [x] Hacerlo draggable y responsive; primera versión draggable/resizable implementada. Falta validación visual con el usuario.
- [ ] Completar experimento de valores neutrales CC70–79 por oído antes de corregir `PERF_RESET`.

### Modo clásico / LCD
- [ ] Agregar un diagrama/mapa desplegable del flujo de menús: PROG pages 0–9, tabs por página,
  PAGE MENU, límites de navegación y funciones especiales. Debe ser consulta rápida para el usuario,
  no documentación externa.
- [ ] Limitar navegación PAGE−/PAGE+ como el hardware/videos: no carrusel infinito. Al llegar al
  límite “derecha” se frena; hacia la “izquierda” el extremo conceptual es el nombre/selección del patch.
  Verificar contra videos/hardware antes de corregir el comportamiento actual (`gotoPage` usa módulo circular).
- [ ] Validar ubicación de campos por página/tab contra una unidad con pantalla sana o los videos.

## 5. Ideas futuras (parking lot)

- Modo "performance": página simplificada con los 8-10 controles clave grandes + PERF CC,
  para tocar en vivo sin el editor completo
- Grabador de gestos: capturar movimientos de knobs (CC) y exportarlos/repetirlos
- Comparador de patches (diff A/B entre edit buffer y backup)
- Los videos que el usuario va a grabar alimentan el copy/UX del onboarding

## 5. Visión UI grande (del usuario, dic 5) — los dos modos

Material de referencia: `~/microX-lab/screens/VID_20261205_*.mp4` (3 videos, ~9 min,
1080p landscape, CON AUDIO COMENTADO por el usuario — transcribir/escuchar es parte del
análisis). Frames pre-extraídos en `~/microX-lab/screens/frames/` (grillas 3x3 cada 30s +
audio wav 16k mono por video). Uno de los videos enfoca solo la pantalla para detalles.

### Modo CLÁSICO — réplica de la pantalla del device
- Replica del LCD original del microX/X50 siempre visible en el TOP de la app
- Debajo, navegación por los menús/páginas reales del device con scroll — entrar y moverse
  "como si estuvieras en el aparato" para cambiar params
- Ideal para quien conoce el panel y para unidades sin pantalla: la web ES el LCD
- Requiere mapear la estructura de páginas/tabs real (Operation Guide) a rutas de la UI

### Modo MODERNO — modular configurable
- Todo dispuesto de forma cómoda, separado en MÓDULOS (osc, filter, amp, fx, arp, perfcc…)
- El usuario arma su layout: drag-and-drop de módulos en cuadrícula, o config de
  distribución desde un mapa en settings; persistir layout en localStorage
- Controles: knobs lindos estilo Korg donde el espacio importa (se gana espacio vs barras),
  sliders donde sirvan; knobs con drag vertical rápido + horizontal fino/lento
  (o el esquema que resulte mejor en testing)
- on/off → switches; opciones tipo checkbox de los videos → botones de encendido/apagado
- Estética Korg, idealmente del microX/X50 (colores, tipografía de panel, look de los knobs)
- PERF CC sidebar vertical derecha integrada como módulo más

### Decisiones del usuario (dic 5, confirmadas)
- Implementar AMBOS modos (clásico y moderno); la prioridad no importa, hay tiempo para los dos
- Estética tomada del microX FÍSICO — existe en versión negra y versión blanca (buscar imágenes
  web de referencia). El componente de screen y sus colores debe ser CONFIGURABLE: el usuario
  puede cambiar color de pantalla, knobs y estética general → sistema de temas desde el inicio
  (theme tokens en CSS variables + selector en settings, persistido)

### Organización del trabajo nocturno propuesta
1. Primero: análisis completo de los 3 videos (frames + audio) → inventario de páginas,
   controles y flujos reales del device → alimenta modo clásico y copy de info buttons
2. Segundo: sistema de diseño base (tokens Korg, componente Knob, Switch, ModuleCard,
   grid de layout con persistencia) — es el cimiento de ambos modos
3. Tercero: migrar ProgramEditor actual a módulos + PERF CC como módulo sidebar
4. Cuarto: modo clásico (mapa de páginas + réplica LCD)
5. Agentes: paralelizable en (a) análisis de videos/inventario, (b) design system + knobs,
   (c) arp viewer offline — son independientes; integración en una pasada final
