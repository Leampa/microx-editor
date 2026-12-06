/**
 * Piano-roll step grid for the sequencer.
 *
 * rows = chromatic pitch (Korg note naming: 0=C-1, 60=C4), columns = steps.
 * - click empty cell: add note (paint velocity); drag across cells paints
 * - click filled cell: erase; drag across filled cells erases
 * - vertical drag starting on a filled cell: edit its velocity (fill height)
 * Cells expose note name + velocity in their title; focus + Space/Enter toggles.
 */
import { useCallback, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import type { SeqPattern } from './types';
import { addNote, hasNote, notesAt, removeNote } from './types';

const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
export const noteName = (n: number) => `${NOTE_NAMES[n % 12]}${Math.floor(n / 12) - 1}`;

export interface SeqGridProps {
  pattern: SeqPattern;
  onPattern: (p: SeqPattern) => void;
  /** continuous playhead position in steps (float) or null when stopped */
  playhead: number | null;
  paintVelocity: number;
  /** pitch rows visible, high→low (default C6..C2 window) */
  topNote?: number;
  rowCount?: number;
  /** horizontal pixels per step (zoom) */
  stepWidth?: number;
}

type DragMode = 'paint' | 'erase' | 'velocity' | null;

export function SeqGrid({
  pattern,
  onPattern,
  playhead,
  paintVelocity,
  topNote = 84,
  rowCount = 36,
  stepWidth = 26,
}: SeqGridProps): ReactNode {
  const drag = useRef<{ mode: DragMode; startY: number; startVel: number; step: number; note: number }>({ mode: null, startY: 0, startVel: 100, step: 0, note: 0 });
  const [velEdit, setVelEdit] = useState<{ step: number; note: number; value: number } | null>(null);

  const apply = useCallback((step: number, note: number) => {
    const mode = drag.current.mode;
    if (mode === 'paint') {
      if (!hasNote(pattern, step, note)) {
        onPattern(addNote(pattern, step, { note, velocity: paintVelocity, gate: 1 }));
      }
    } else if (mode === 'erase') {
      if (hasNote(pattern, step, note)) onPattern(removeNote(pattern, step, note));
    }
  }, [pattern, onPattern, paintVelocity]);

  const cellDown = (e: React.PointerEvent, step: number, note: number) => {
    e.preventDefault();
    (e.target as HTMLElement).setPointerCapture?.(e.pointerId);
    const filled = hasNote(pattern, step, note);
    const existing = notesAt(pattern, step).find((n) => n.note === note);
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
    if (drag.current.mode === 'velocity') {
      // vertical velocity editing continues even across cells — pitch/step pinned to origin
      return;
    }
    apply(step, note);
  };

  const onMove = (e: React.PointerEvent) => {
    const d = drag.current;
    if (d.mode !== 'velocity') return;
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
      if (hasNote(pattern, step, note)) onPattern(removeNote(pattern, step, note));
      else onPattern(addNote(pattern, step, { note, velocity: paintVelocity, gate: 1 }));
    }
  };

  return (
    <div className="seq-grid-wrap">
      <div className="seq-grid" style={{ '--seq-step-w': `${stepWidth}px` } as React.CSSProperties} onPointerMove={onMove} onPointerUp={onUp} onPointerLeave={onUp}>
        {/* header row: step numbers with beat accents */}
        <div className="seq-row seq-head">
          <span className="seq-rowlabel" />
          {steps.map((s) => (
            <span key={s} className={`seq-stepno${s % pattern.stepsPerBeat === 0 ? ' seq-beat' : ''}${s === playStep ? ' seq-playhead' : ''}`}>
              {s + 1}
            </span>
          ))}
        </div>
        {rows.map((note) => {
          const black = [1, 3, 6, 8, 10].includes(note % 12);
          return (
            <div key={note} className={`seq-row${black ? ' seq-blackrow' : ''}`}>
              <span className="seq-rowlabel">{noteName(note)}</span>
              {steps.map((step) => {
                const n = notesAt(pattern, step).find((x) => x.note === note);
                const editing = velEdit && velEdit.step === step && velEdit.note === note;
                return (
                  <button
                    key={step}
                    type="button"
                    tabIndex={-1}
                    className={`seq-cell${n ? ' seq-on' : ''}${step % pattern.stepsPerBeat === 0 ? ' seq-beat' : ''}${step === playStep ? ' seq-playhead' : ''}${editing ? ' seq-editing' : ''}`}
                    title={n ? `${noteName(note)} step ${step + 1} · vel ${n.velocity} · gate ${n.gate} — drag vertically for velocity, click to erase` : `${noteName(note)} step ${step + 1} — click or drag to paint`}
                    onPointerDown={(e) => cellDown(e, step, note)}
                    onPointerEnter={(e) => cellEnter(e, step, note)}
                    onKeyDown={(e) => cellKey(e, step, note)}
                  >
                    {n && <span className="seq-vel" style={{ height: `${(n.velocity / 127) * 100}%` }} />}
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
