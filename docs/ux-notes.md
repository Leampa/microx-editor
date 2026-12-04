# Notas de UX — para los futuros info buttons (i)

Descubrimientos de hardware que la UI final debería explicar in situ con info buttons
pequeños. Redactados para usuarios con y sin pantalla en el microX.

## 1. Dos capas de control: edición vs. performance

- **Parámetros de edición** (lo que se guarda en el programa): se modifican con el VALUE
  dial, INC/DEC, o los knobs *dentro de una página de edición*. Esos cambios viajan por
  SysEx (func 41) en ambas direcciones y son los que la web sincroniza en los sliders.
- **Knobs de realtime control en modo PLAY**: NO editan el programa. Mandan CCs
  (cutoff=CC74, reso=CC71, EG int=CC79, attack=CC73, decay=CC75, release=CC72, sustain=CC70,
  LFO spd/dep/dly=CC76/77/78) que modulan el audio por encima del parámetro guardado.
  Son temporales: al cambiar de patch se pierden.

## 2. Por qué un slider a veces "no responde"

La modulación del knob actúa como techo/escala sobre el parámetro audible:

- Si el knob de cutoff quedó bajo, subir el slider de la web no se escucha hasta pasar por
  debajo de la posición del knob.
- Si el knob quedó al mínimo, el slider de la web no produce cambio audible en ningún valor.
- El último tramo del slider puede sonar inerte si el knob está por debajo del máximo.

**No es un bug del editor ni del rango** (cutoff/resonance son 0–99 según la tabla oficial).
La tira "PERF CC" de la UI muestra la posición de esos knobs en vivo para hacer visible
esta capa oculta. Info button sugerido junto a cada param afectado: "si este control no
se escucha, revisá la posición del knob asignado (capa PERF CC)".

## 3. Modo edición: qué se necesita y qué no

- Lo único necesario para editar es el **modo interno PROG EDIT** — NO hace falta estar en
  ninguna página/pestaña visible de edición. La página solo importa para editar *desde el
  panel* (el cursor y los 4 knobs editan lo que la página muestra).
- La app entra a PROG EDIT **remotamente** (MODE CHANGE) y lo verifica con MODE & STATE.
  Esto funciona de forma confiable — el harness lo hace en cada corrida.
- La secuencia física (PROGRAM A → MENU/OK+PAGE+) es solo un fallback si el panel quedó en
  un estado modal raro (pasó una sola vez, al inicio).
- **No existe** forma documentada de inyectar pulsaciones de botones del panel por MIDI en
  el microX. No hace falta: el cambio de modo remoto alcanza.
- Usuarios sin pantalla: la app detecta el modo real y avisa exactamente qué hacer. Info
  button sugerido: "PROG EDIT es un modo, no una página — tu synth puede estar editando
  aunque no lo veas".

## 4. Comportamiento del motor de voz

- Los cambios SysEx aplican a las **notas nuevas**; las que ya suenan conservan su snapshot.
  Es comportamiento normal del HI engine, igual que el editor oficial de Korg.
- Para escuchar un cambio hay que re-disparar la nota.

## 5. Pendientes conocidos

- CATEGORY no es editable por MIDI (la tabla oficial la marca `----`). Es metadata sin
  efecto en el sonido.
- El max de SAMPLE NO. en la UI es 469 (rango X50); microX permite 641.
- La cobertura validada byte-exacta en hardware: 10 parámetros representativos de 435
  mapeables. El resto usa el mismo mecanismo y la misma tabla, pero no está verificado
  individualmente.
