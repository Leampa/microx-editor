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
import { useCallback, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import type { SeqPattern } from './types';
import { addNote, hasNote, notesAt, removeNote } from './types';

const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
export const noteName = (n: number) => `${NOTE_NAMES[n % 12]}${Math.floor(n / 12) - 1}`;

export interface SeqGridSelection {
  step: number;
  note: number;
}

export interface SeqGridProps {
  pattern: SeqPattern;
  onPattern: (p: SeqPattern) => void;
  /** continuous playhead position in steps (float) or null when stopped */
  playhead: number | null;
  paintVelocity: number;
  /** brush length in steps for newly painted notes */
  paintLen?: number;
  /** paint: click toggles/paints. edit: clicking a filled cell selects it instead of erasing */
  mode?: 'paint' | 'edit';
  selected?: SeqGridSelection | null;
  onSelect?: (sel: SeqGridSelection | null) => void;
  /** pitch rows visible, high→low (default C6..C2 window) */
  topNote?: number;
  rowCount?: number;
  /** horizontal pixels per step (zoom) */
  stepWidth?: number;
  /** step-entry cursor position (step recording) — highlighted column, header click repositions */
  entryStep?: number | null;
  onEntryStep?: (step: number) => void;
  /** other lanes shown dimmed behind the active one — context while editing layered parts */
  ghostLanes?: { events: Record<number, { note: number; gate: number; velocity: number }[]>; tint: number }[];
}

type DragMode = 'paint' | 'erase' | 'velocity' | 'select' | null;

export function SeqGrid({
  pattern,
  onPattern,
  playhead,
  paintVelocity,
  paintLen = 1,
  mode = 'paint',
  selected = null,
  onSelect,
  topNote = 84,
  rowCount = 36,
  stepWidth = 26,
  entryStep = null,
  onEntryStep,
  ghostLanes = [],
}: SeqGridProps): ReactNode {
  const drag = useRef<{ mode: DragMode; startY: number; startVel: number; step: number; note: number }>({ mode: null, startY: 0, startVel: 100, step: 0, note: 0 });
  const [velEdit, setVelEdit] = useState<{ step: number; note: number; value: number } | null>(null);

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
    if (mode === 'edit' && filled) {
      // edit mode: plain click selects; vertical drag still edits velocity in place
      drag.current = { mode: 'select', startY: e.clientY, startVel: existing?.velocity ?? paintVelocity, step, note };
      onSelect?.({ step, note });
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
    drag.current.mode = null;
    setVelEdit(null);
  };

  const rows = Array.from({ length: rowCount }, (_, i) => topNote - i);
  const steps = Array.from({ length: pattern.length }, (_, i) => i);
  const playStep = playhead == null ? -1 : Math.floor(playhead) % pattern.length;

  // keyboard toggle: space/enter on a focused cell
  const cellKey = (e: React.KeyboardEvent, step: number, note: number) => {
    if (e.key === ' ' || e.key === 'Enter') {
      e.preventDefault();
      if (mode === 'edit' && hasNote(pattern, step, note)) {
        onSelect?.({ step, note });
        return;
      }
      if (hasNote(pattern, step, note)) onPattern(removeNote(pattern, step, note));
      else onPattern(addNote(pattern, step, { note, velocity: paintVelocity, gate: paintLen }));
    }
  };

  return (
    <div className="seq-grid-wrap">
      <div className="seq-grid" style={{ '--seq-step-w': `${stepWidth}px` } as React.CSSProperties} onPointerMove={onMove} onPointerUp={onUp} onPointerLeave={onUp}>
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
          return (
            <div key={note} className={`seq-row${black ? ' seq-blackrow' : ''}`}>
              <span className="seq-rowlabel">{noteName(note)}</span>
              {steps.map((step) => {
                const n = notesAt(pattern, step).find((x) => x.note === note);
                const editing = velEdit && velEdit.step === step && velEdit.note === note;
                const sel = selected && selected.step === step && selected.note === note;
                return (
                  <button
                    key={step}
                    type="button"
                    tabIndex={-1}
                    className={`seq-cell${n ? ' seq-on' : ''}${step % pattern.stepsPerBeat === 0 ? ' seq-beat' : ''}${step === playStep ? ' seq-playhead' : ''}${step === entryStep ? ' seq-entrystep' : ''}${editing ? ' seq-editing' : ''}${sel ? ' seq-selected' : ''}`}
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
      {velEdit && <div className="seq-velhint">velocity {velEdit.value}</div>}
    </div>
  );
}
