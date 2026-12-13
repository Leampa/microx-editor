/**
 * Piano-roll step grid for the sequencer.
 *
 * rows = chromatic pitch (Korg note naming: 0=C-1, 60=C4), columns = steps.
 * - click empty cell: add note (paint velocity + brush length); drag across cells paints
 * - click filled cell in paint mode: erase; drag across filled cells erases
 * - vertical drag starting on a filled cell: edit its velocity (fill height)
 * - gates longer than one step draw a tail across the covered cells
 * - edit mode: clicking a filled cell selects it for the edit panel instead of erasing
 * Cells expose note name + velocity in their title; focus + Space/Enter toggles.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import type { SeqPattern } from './types';
import { addNote, hasNote, notesAt, removeNote } from './types';

const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
export const noteName = (n: number) => `${NOTE_NAMES[n % 12]}${Math.floor(n / 12) - 1}`;

/** custom row list (e.g. a drum kit): only these notes render, with their own
 *  labels and an optional exclusive-group tag for choke-group tinting */
export interface SeqRowSource {
  notes: number[];
  label: (n: number) => string;
  grp?: (n: number) => number | null;
}

export interface SeqGridSelection {
  step: number;
  note: number;
}

export const selKey = (step: number, note: number) => `${step}:${note}`;

export interface SeqGridProps {
  pattern: SeqPattern;
  onPattern: (p: SeqPattern) => void;
  /** continuous playhead position in steps (float) or null when stopped */
  playhead: number | null;
  paintVelocity: number;
  /** brush length in steps for newly painted notes */
  paintLen?: number;
  /** paint: click toggles/paints. edit: click selects, shift/ctrl+click multi-selects,
   *  drag on empty cells draws a marquee that selects every note in the rectangle */
  mode?: 'paint' | 'edit';
  /** set of 'step:note' keys currently selected */
  selected?: Set<string>;
  onSelectionChange?: (sel: Set<string>) => void;
  /** initial register window: highest visible note + fallback row count before measured.
   *  The window scrolls with the wheel inside the map; ctrl/horizontal scroll pass through */
  topNote?: number;
  rowCount?: number;
  /** horizontal pixels per step (zoom) */
  stepWidth?: number;
  /** pixels per pitch row (vertical zoom) */
  rowHeight?: number;
  /** step-entry cursor position (step recording) — highlighted column, header click repositions */
  entryStep?: number | null;
  onEntryStep?: (step: number) => void;
  /** other lanes shown dimmed behind the active one — context while editing layered parts */
  ghostLanes?: { events: Record<number, { note: number; gate: number; velocity: number }[]>; tint: number }[];
  /** when set, rows render only the listed notes (e.g. the populated keys of a
   *  drum kit) with kit labels — the register window scrolls over the list */
  rowSource?: SeqRowSource | null;
  /** clicking a row label fires this with the row's note (audition/hook for host MIDI) */
  onRowAudition?: (note: number) => void;
}

type DragMode = 'paint' | 'erase' | 'velocity' | 'select' | 'marquee' | null;

export function SeqGrid({
  pattern,
  onPattern,
  playhead,
  paintVelocity,
  paintLen = 1,
  mode = 'paint',
  selected,
  onSelectionChange,
  topNote = 84,
  rowCount = 36,
  stepWidth = 26,
  rowHeight = 15,
  entryStep = null,
  onEntryStep,
  ghostLanes = [],
  rowSource = null,
  onRowAudition,
}: SeqGridProps): ReactNode {
  const drag = useRef<{ mode: DragMode; startY: number; startVel: number; step: number; note: number }>({ mode: null, startY: 0, startVel: 100, step: 0, note: 0 });
  const [velEdit, setVelEdit] = useState<{ step: number; note: number; value: number } | null>(null);
  const [marquee, setMarquee] = useState<{ a: SeqGridSelection; b: SeqGridSelection } | null>(null);

  /* ---- register window: a slice of the row list, scrolled by the wheel ----
   * allRows is descending pitch: the full 0..127 piano in chromatic mode, or the
   * custom row list (drum kit) in kit mode. The window is INDEX-based so both
   * cases share the same scroll/nav math. */
  const srcNotes = rowSource?.notes;
  const allRows = useMemo(
    () => (srcNotes ? [...srcNotes].sort((a, b) => b - a) : Array.from({ length: 128 }, (_, i) => 127 - i)),
    [srcNotes],
  );
  const rowCountTotal = allRows.length;
  const noteIdx = useMemo(() => new Map(allRows.map((n, i) => [n, i])), [allRows]);
  const clampTop = useCallback((t: number) => Math.min(Math.max(t, 0), Math.max(0, rowCountTotal - 1)), [rowCountTotal]);
  const [topIdx, setTopIdx] = useState(() => {
    const i = allRows.indexOf(topNote);
    return i >= 0 ? i : 0;
  });
  const viewRef = useRef<HTMLDivElement>(null);
  const [viewH, setViewH] = useState(0);
  useEffect(() => {
    const el = viewRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setViewH(el.clientHeight));
    ro.observe(el);
    setViewH(el.clientHeight);
    return () => ro.disconnect();
  }, []);
  const visRows = viewH > 0 ? Math.max(8, Math.min(96, Math.floor((viewH - 22) / rowHeight))) : rowCount;
  useEffect(() => { setTopIdx((t) => clampTop(t)); }, [clampTop, visRows]);
  const top = clampTop(topIdx);

  // switching to a kit (or back) jumps the window to the top of the row list.
  // Keyed on the note list's CONTENT — a fresh array with the same notes must
  // not steal the user's scroll position (re-renders rebuild upstream objects).
  const srcKey = srcNotes?.join(',') ?? null;
  useEffect(() => { setTopIdx(0); }, [srcKey]);

  // wheel inside the map = scroll the register window (plain vertical wheel only —
  // horizontal/trackpad-x and browser-zoom chords pass through untouched)
  useEffect(() => {
    const el = viewRef.current;
    if (!el) return;
    const h = (e: WheelEvent) => {
      if (e.ctrlKey || e.metaKey) return;
      if (Math.abs(e.deltaX) > Math.abs(e.deltaY)) return;
      e.preventDefault();
      const mag = Math.max(1, Math.min(12, Math.round(Math.abs(e.deltaY) / 24)));
      setTopIdx((t) => clampTop(t + Math.sign(e.deltaY) * mag));
    };
    el.addEventListener('wheel', h, { passive: false });
    return () => el.removeEventListener('wheel', h);
  }, [clampTop]);

  // when every note sits outside the window (lane switch, loaded slot), recenter on the content
  const contentCenter = useCallback((): { lo: number; hi: number; idxs: number[] } | null => {
    let lo = rowCountTotal, hi = -1, n = 0;
    const idxs: number[] = [];
    const scan = (ev: Record<number, { note: number }[]>) => {
      for (const list of Object.values(ev)) for (const x of list) {
        const i = noteIdx.get(x.note);
        if (i == null) continue; // content note not renderable in this row set
        if (i < lo) lo = i;
        if (i > hi) hi = i;
        idxs.push(i);
        n++;
      }
    };
    scan(pattern.events);
    for (const gl of ghostLanes) scan(gl.events);
    return n ? { lo, hi, idxs } : null;
  }, [pattern.events, ghostLanes, noteIdx, rowCountTotal]);
  useEffect(() => {
    const c = contentCenter();
    if (!c) return;
    setTopIdx((t) => {
      const tt = clampTop(t);
      if (c.idxs.some((i) => i >= tt && i <= tt + visRows - 1)) return tt; // any note visible — never steal the user's scroll
      return clampTop(Math.round((c.hi + c.lo) / 2 - visRows / 2));
    });
  }, [contentCenter, visRows, clampTop]);

  const navJump = (e: React.MouseEvent<HTMLDivElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    const frac = Math.min(Math.max((e.clientY - r.top) / r.height, 0), 1);
    setTopIdx(clampTop(Math.round(frac * rowCountTotal - visRows / 2)));
  };

  const apply = useCallback((step: number, note: number) => {
    const m = drag.current.mode;
    if (m === 'paint') {
      if (!hasNote(pattern, step, note)) {
        onPattern(addNote(pattern, step, { note, velocity: paintVelocity, gate: paintLen }));
      }
    } else if (m === 'erase') {
      if (hasNote(pattern, step, note)) onPattern(removeNote(pattern, step, note));
    }
  }, [pattern, onPattern, paintVelocity, paintLen]);

  const cellDown = (e: React.PointerEvent, step: number, note: number) => {
    e.preventDefault();
    (e.target as HTMLElement).setPointerCapture?.(e.pointerId);
    const filled = hasNote(pattern, step, note);
    const existing = notesAt(pattern, step).find((n) => n.note === note);
    if (mode === 'edit') {
      if (filled) {
        // click selects; shift/ctrl+click toggles membership in the multi-selection
        drag.current = { mode: 'select', startY: e.clientY, startVel: existing?.velocity ?? paintVelocity, step, note };
        const key = selKey(step, note);
        if (e.shiftKey || e.ctrlKey || e.metaKey) {
          const next = new Set(selected ?? []);
          if (next.has(key)) next.delete(key);
          else next.add(key);
          onSelectionChange?.(next);
        } else {
          onSelectionChange?.(new Set([key]));
        }
      } else {
        // empty cell: a drag starts a marquee rectangle over the grid
        drag.current = { mode: 'marquee', startY: e.clientY, startVel: paintVelocity, step, note };
        setMarquee({ a: { step, note }, b: { step, note } });
      }
      return;
    }
    drag.current = {
      mode: filled ? 'velocity' : 'paint',
      startY: e.clientY,
      startVel: existing?.velocity ?? paintVelocity,
      step,
      note,
    };
    if (!filled) apply(step, note);
  };

  const cellEnter = (e: React.PointerEvent, step: number, note: number) => {
    if (!drag.current.mode || e.buttons === 0) return;
    if (drag.current.mode === 'velocity' || drag.current.mode === 'select') {
      // velocity editing continues even across cells — pitch/step pinned to origin
      return;
    }
    if (drag.current.mode === 'marquee') {
      setMarquee((m) => (m ? { ...m, b: { step, note } } : m));
      return;
    }
    apply(step, note);
  };

  const onMove = (e: React.PointerEvent) => {
    const d = drag.current;
    if (d.mode !== 'velocity' && d.mode !== 'select') return;
    const dy = d.startY - e.clientY;
    if (Math.abs(dy) < 2) return;
    const vel = Math.min(Math.max(Math.round(d.startVel + dy), 1), 127);
    const cur = notesAt(pattern, d.step).find((n) => n.note === d.note);
    if (cur && cur.velocity !== vel) {
      onPattern(addNote(pattern, d.step, { ...cur, velocity: vel }));
    }
    setVelEdit({ step: d.step, note: d.note, value: vel });
  };

  const onUp = (e: React.PointerEvent) => {
    const d = drag.current;
    if (d.mode === 'velocity') {
      const dy = Math.abs(d.startY - e.clientY);
      // a plain click on a filled cell (no vertical drag) erases it
      if (dy < 3) onPattern(removeNote(pattern, d.step, d.note));
    }
    if (d.mode === 'marquee' && marquee) {
      // every note inside the dragged rectangle joins the selection
      const s0 = Math.min(marquee.a.step, marquee.b.step), s1 = Math.max(marquee.a.step, marquee.b.step);
      const n0 = Math.min(marquee.a.note, marquee.b.note), n1 = Math.max(marquee.a.note, marquee.b.note);
      const next = new Set<string>();
      for (let st = s0; st <= s1; st++) {
        for (const n of notesAt(pattern, st)) {
          if (n.note >= n0 && n.note <= n1) next.add(selKey(st, n.note));
        }
      }
      onSelectionChange?.(next);
    }
    drag.current.mode = null;
    setVelEdit(null);
    setMarquee(null);
  };

  const rows = allRows.slice(top, top + visRows);
  const steps = Array.from({ length: pattern.length }, (_, i) => i);
  const playStep = playhead == null ? -1 : Math.floor(playhead) % pattern.length;

  // keyboard toggle: space/enter on a focused cell
  const cellKey = (e: React.KeyboardEvent, step: number, note: number) => {
    if (e.key === ' ' || e.key === 'Enter') {
      e.preventDefault();
      if (mode === 'edit' && hasNote(pattern, step, note)) {
        onSelectionChange?.(new Set([selKey(step, note)]));
        return;
      }
      if (hasNote(pattern, step, note)) onPattern(removeNote(pattern, step, note));
      else onPattern(addNote(pattern, step, { note, velocity: paintVelocity, gate: paintLen }));
    }
  };

  return (
    <div className="seq-grid-wrap">
      <div className="seq-grid-view" ref={viewRef}>
      <div className={`seq-grid${mode === 'edit' ? ' seq-edit' : ''}${rowSource ? ' seq-drums' : ''}`} style={{ '--seq-step-w': `${stepWidth}px`, '--seq-row-h': `${rowHeight}px` } as React.CSSProperties} onPointerMove={onMove} onPointerUp={onUp} onPointerLeave={onUp}>
        {/* header row: step numbers with beat accents */}
        <div className="seq-row seq-head">
          <span className="seq-rowlabel" />
          {steps.map((s) => (
            <span
              key={s}
              className={`seq-stepno${s % pattern.stepsPerBeat === 0 ? ' seq-beat' : ''}${s === playStep ? ' seq-playhead' : ''}${s === entryStep ? ' seq-entrystep' : ''}${onEntryStep ? ' seq-clickable' : ''}`}
              onClick={onEntryStep ? () => onEntryStep(s) : undefined}
              title={onEntryStep ? `step ${s + 1} — click to move the step-entry cursor here` : undefined}
            >
              {s + 1}
            </span>
          ))}
        </div>
        {rows.map((note) => {
          const black = [1, 3, 6, 8, 10].includes(note % 12);
          // wrapped tails: gates crossing the loop end keep sounding (and drawing) from step 1 —
          // the loop boundary is a seam in the display, not in the music
          const wrapped: { len: number; velocity: number }[] = [];
          for (const [k, list] of Object.entries(pattern.events)) {
            const st = Number(k);
            for (const n of list) {
              if (n.note !== note) continue;
              const over = st + n.gate - pattern.length;
              if (over > 0) wrapped.push({ len: Math.min(over, pattern.length), velocity: n.velocity });
            }
          }
          const grp = rowSource?.grp?.(note) ?? 0;
          return (
            <div key={note} className={`seq-row${black ? ' seq-blackrow' : ''}`}>
              <span
                className={`seq-rowlabel${onRowAudition ? ' seq-audition' : ''}`}
                role={onRowAudition ? 'button' : undefined}
                tabIndex={onRowAudition ? 0 : undefined}
                onClick={onRowAudition ? () => onRowAudition(note) : undefined}
                onKeyDown={onRowAudition ? (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onRowAudition(note); } } : undefined}
                title={`${rowSource ? `${noteName(note)}${grp ? ` · choke group ${grp}` : ''}` : noteName(note)}${onRowAudition ? ' — click to audition' : ''}`}
              >
                {grp ? <i className="seq-grptag" style={{ background: `hsl(${(grp * 47) % 360} 70% 45%)` }}>{grp}</i> : null}
                {rowSource ? rowSource.label(note) : noteName(note)}
              </span>
              {steps.map((step) => {
                const n = notesAt(pattern, step).find((x) => x.note === note);
                const editing = velEdit && velEdit.step === step && velEdit.note === note;
                const sel = selected?.has(selKey(step, note)) ?? false;
                const inMarquee = marquee
                  && step >= Math.min(marquee.a.step, marquee.b.step) && step <= Math.max(marquee.a.step, marquee.b.step)
                  && note >= Math.min(marquee.a.note, marquee.b.note) && note <= Math.max(marquee.a.note, marquee.b.note);
                return (
                  <button
                    key={step}
                    type="button"
                    tabIndex={-1}
                    className={`seq-cell${n ? ' seq-on' : ''}${step % pattern.stepsPerBeat === 0 ? ' seq-beat' : ''}${step === playStep ? ' seq-playhead' : ''}${step === entryStep ? ' seq-entrystep' : ''}${editing ? ' seq-editing' : ''}${sel ? ' seq-selected' : ''}${inMarquee ? ' seq-marquee' : ''}`}
                    title={n ? `${noteName(note)} step ${step + 1} · vel ${n.velocity} · len ${n.gate}${mode === 'edit' ? ' — click to select, drag vertically for velocity' : ' — drag vertically for velocity, click to erase'}` : `${noteName(note)} step ${step + 1} — click or drag to paint`}
                    onPointerDown={(e) => cellDown(e, step, note)}
                    onPointerEnter={(e) => cellEnter(e, step, note)}
                    onKeyDown={(e) => cellKey(e, step, note)}
                  >
                    {n && (
                      <span className="seq-notebar" style={{ width: `${Math.min(Math.max(1, n.gate), pattern.length - step) * stepWidth}px` }}>
                        <span className="seq-vel" style={{ height: `${(n.velocity / 127) * 100}%` }} />
                      </span>
                    )}
                    {step === 0 && wrapped.map((w, wi) => (
                      <span key={wi} className="seq-notebar seq-notebar-wrap" style={{ width: `${Math.max(0.25, w.len) * stepWidth}px` }}>
                        <span className="seq-vel" style={{ height: `${(w.velocity / 127) * 100}%` }} />
                      </span>
                    ))}
                    {ghostLanes.map((gl, gi) => {
                      const g = (gl.events[step] ?? []).find((x) => x.note === note);
                      if (!g) return null;
                      return <span key={`g${gi}`} className={`seq-ghost seq-ghost-${gl.tint}`} style={{ width: `${Math.min(Math.max(1, g.gate), pattern.length - step) * stepWidth}px` }} title={`${noteName(note)} · lane ghost`} />;
                    })}
                  </button>
                );
              })}
            </div>
          );
        })}
      </div>
      </div>
      <div className="seq-gridnav" title="register view — click to jump; the wheel scrolls the map">
        <button type="button" className="seq-navoct" title="view one octave higher" onClick={() => setTopIdx((t) => clampTop(t - 12))}>▲</button>
        <div className="seq-navtrack" onClick={navJump}>
          <div className="seq-navthumb" style={{ top: `${(top / Math.max(1, rowCountTotal)) * 100}%`, height: `${Math.min(100, (visRows / Math.max(1, rowCountTotal)) * 100)}%` }} />
        </div>
        <button type="button" className="seq-navoct" title="view one octave lower" onClick={() => setTopIdx((t) => clampTop(t + 12))}>▼</button>
        <button
          type="button"
          className="seq-navfit"
          title="center the view on the notes"
          onClick={() => {
            const c = contentCenter();
            if (c) setTopIdx(clampTop(Math.round((c.hi + c.lo) / 2 - visRows / 2)));
          }}
        >⌖</button>
      </div>
      {velEdit && <div className="seq-velhint">velocity {velEdit.value}</div>}
    </div>
  );
}
