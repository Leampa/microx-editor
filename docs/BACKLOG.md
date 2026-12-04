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

## 2. Arp pattern sequencer — feature grande (factible, confirmado)

La idea del usuario (pads 4×4 + sequencer de fila/columna) **es implementable** con la
tabla oficial. Estructura real de un pattern (TABLE 8, 320 bytes, 251 patterns en backup):

- bytes 0-15: nombre; byte 16: TYPE/OCTAVE MOTION/TONE MODE/FIXED NOTE; byte 17: LENGTH 1-48
- bytes 20-31: **12 tones** = notas plantilla (NOTE NO 0-127)
- 48 steps × 6 bytes: PITCH OFFSET ±48, GATE 1-100, VELOCITY 1-127, FLAM ±99,
  TONE0-7 + TONE8-11 **bitmask** — cada step selecciona qué tones suenan

O sea: es literalmente una **grilla de 12 filas × 48 columnas** con velocidad/gate por step.
Func `6D` ARPEGGIO PATTERN PARAMETER CHANGE edita step/tone/param en vivo.

- [ ] Viewer/editor de grilla: cargar patterns del backup (`captures/microx-backup-*.syx`
  ya tiene los 251), render rows=tones cols=steps, click toggle nota on/off
- [ ] Edición de velocity/gate/flam/pitch por step
- [ ] Audición: mandar notas al synth para escuchar el pattern (o tocar desde el teclado)
- [ ] Pads 4×4: disparo de notas/audición, quizás selección de tone row
- [ ] **PREGUNTA ABIERTA CRÍTICA (investigar antes de escribir nada)**: func 6D ¿edita RAM
  o flash? Los arp patterns son objetos globales almacenados — no hay "edit buffer" de arp
  documentado. Si el parameter change cae directo en memoria persistente, hay que diseñar
  flujo seguro (editar copia, write explícito con confirmación del usuario). REGLA DEL
  PROYECTO: nada de flash sin permiso — esto define la arquitectura del feature.
- [ ] Documentar cómo se arman los patterns factory (analizar los 251 del backup: tipos,
  fixed-note para drums, estructuras) — el usuario quiere entenderlos; esto alimenta un
  info button "cómo funciona el arp"

## 3. Pendientes de live edit / robustez

- [ ] Validación hardware de los 435 params (hoy: 10 representativos byte-exactos)
- [ ] FX params dinámicos (MFX/IFX): la UI renderiza efectos pero el live edit de sus
  parámetros internos no está validado/cableado (spans con paraId)
- [ ] CATEGORY byte 110: sin func 41 posible (`----` en tabla) — decidir si se persiste
  via dump completo del edit buffer o se deja read-only con info button
- [ ] Test de power-cycle: ¿la entrada remota a PROG EDIT sigue funcionando tras apagar
  y prender el synth, o hay que hacer la secuencia física una vez por encendido?
- [ ] Linux/Windows: sxprobe es macOS-only; el web app es la plataforma universal, pero
  los harnesses de validación portables serían útiles (node midi?)

## 4. Ideas futuras (parking lot)

- Modo "performance": página simplificada con los 8-10 controles clave grandes + PERF CC,
  para tocar en vivo sin el editor completo
- Grabador de gestos: capturar movimientos de knobs (CC) y exportarlos/repetirlos
- Comparador de patches (diff A/B entre edit buffer y backup)
- Los videos que el usuario va a grabar alimentan el copy/UX del onboarding
