/**
 * Virtual microX joystick / XY pad.
 * Performance channel messages only: pitch bend on X, CC1 on Y+, CC2 on Y−.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import type { KeyboardEvent as ReactKeyboardEvent, PointerEvent as ReactPointerEvent, ReactNode } from 'react';
import { InfoButton } from '../design/InfoButton';

export interface JoystickPadProps {
  connected: boolean;
  onSendPitchBend: (value14: number) => void;
  onSendCC: (cc: number, value: number) => void;
}

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const bendFromX = (x: number) => clamp(Math.round(8192 + x * 8192), 0, 16383);
const ccFromY = (y: number) => ({
  cc1: Math.round(clamp(y, 0, 1) * 127),
  cc2: Math.round(clamp(-y, 0, 1) * 127),
});

export function JoystickPad({ connected, onSendPitchBend, onSendCC }: JoystickPadProps): ReactNode {
  const padRef = useRef<HTMLDivElement>(null);
  const posRef = useRef({ x: 0, y: 0 });
  const draggingRef = useRef(false);
  const throttleRef = useRef<{
    last: number;
    timer: ReturnType<typeof setTimeout> | null;
    pending: { x: number; y: number } | null;
  }>({ last: 0, timer: null, pending: null });
  const sentRef = useRef<{ bend: number | null; cc1: number | null; cc2: number | null }>({ bend: null, cc1: null, cc2: null });
  const [pos, setPos] = useState({ x: 0, y: 0 });
  const [dragging, setDragging] = useState(false);

  const sendNow = useCallback((x: number, y: number) => {
    if (!connected) return;
    const bend = bendFromX(x);
    const { cc1, cc2 } = ccFromY(y);
    const sent = sentRef.current;
    if (sent.bend !== bend) {
      onSendPitchBend(bend);
      sent.bend = bend;
    }
    // Sending the opposite side as zero when crossing center mirrors the bipolar
    // hardware gesture: JS+Y and JS-Y must both return to their resting value.
    if (sent.cc1 !== cc1) {
      onSendCC(1, cc1);
      sent.cc1 = cc1;
    }
    if (sent.cc2 !== cc2) {
      onSendCC(2, cc2);
      sent.cc2 = cc2;
    }
  }, [connected, onSendPitchBend, onSendCC]);

  // Reconnecting must not make the pad believe values reached the synth while offline.
  useEffect(() => {
    sentRef.current = { bend: null, cc1: null, cc2: null };
  }, [connected]);

  const emit = useCallback((x: number, y: number, force = false) => {
    const slot = throttleRef.current;
    const now = performance.now();
    if (force || now - slot.last >= 33) {
      if (slot.timer) {
        clearTimeout(slot.timer);
        slot.timer = null;
      }
      slot.pending = null;
      slot.last = now;
      sendNow(x, y);
      return;
    }
    slot.pending = { x, y };
    if (!slot.timer) {
      slot.timer = setTimeout(() => {
        slot.timer = null;
        const pending = slot.pending;
        slot.pending = null;
        if (pending) {
          slot.last = performance.now();
          sendNow(pending.x, pending.y);
        }
      }, Math.max(1, 33 - (now - slot.last)));
    }
  }, [sendNow]);

  useEffect(() => () => {
    const slot = throttleRef.current;
    if (slot.timer) clearTimeout(slot.timer);
  }, []);

  const setPosition = (x: number, y: number, force = false) => {
    const next = { x: clamp(x, -1, 1), y: clamp(y, -1, 1) };
    posRef.current = next;
    setPos(next);
    emit(next.x, next.y, force);
  };

  const applyPointer = (e: ReactPointerEvent<HTMLDivElement>) => {
    const rect = padRef.current?.getBoundingClientRect();
    if (!rect || rect.width <= 0 || rect.height <= 0) return;
    const x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
    const y = 1 - ((e.clientY - rect.top) / rect.height) * 2;
    setPosition(x, y);
  };

  const endPointer = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!draggingRef.current) return;
    draggingRef.current = false;
    setDragging(false);
    try {
      if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      /* capture may already be gone after pointercancel */
    }
    const current = posRef.current;
    if (current.x !== 0) setPosition(0, current.y, true);
  };

  const onKeyDown = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    const step = e.shiftKey ? 0.01 : 0.05;
    const p = posRef.current;
    if (e.key === 'ArrowLeft') {
      e.preventDefault();
      setPosition(p.x - step, p.y, true);
    } else if (e.key === 'ArrowRight') {
      e.preventDefault();
      setPosition(p.x + step, p.y, true);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setPosition(p.x, p.y + step, true);
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      setPosition(p.x, p.y - step, true);
    } else if (e.key === 'Home') {
      e.preventDefault();
      setPosition(0, 0, true);
    }
  };

  const bend = bendFromX(pos.x);
  const signedBend = bend - 8192;
  const { cc1, cc2 } = ccFromY(pos.y);

  return (
    <div className="joy-module">
      <div
        ref={padRef}
        className={`joy-pad${dragging ? ' dragging' : ''}${connected ? '' : ' offline'}`}
        role="application"
        tabIndex={0}
        aria-label={`Joystick XY pad. Pitch bend ${bend}, CC1 ${cc1}, CC2 ${cc2}. Arrow keys nudge, Home centers.`}
        onPointerDown={(e) => {
          if (e.pointerType === 'mouse' && e.button !== 0) return;
          e.preventDefault();
          draggingRef.current = true;
          setDragging(true);
          e.currentTarget.setPointerCapture(e.pointerId);
          applyPointer(e);
        }}
        onPointerMove={(e) => {
          if (draggingRef.current) applyPointer(e);
        }}
        onPointerUp={endPointer}
        onPointerCancel={endPointer}
        onKeyDown={onKeyDown}
      >
        <span className="joy-cross joy-cross-x" aria-hidden="true" />
        <span className="joy-cross joy-cross-y" aria-hidden="true" />
        <span
          className="joy-stick"
          aria-hidden="true"
          style={{ left: `${((pos.x + 1) / 2) * 100}%`, top: `${((1 - pos.y) / 2) * 100}%` }}
        />
      </div>
      <div className="joy-readouts" aria-live="off">
        <span>bend <strong>{bend}</strong> <em>({signedBend >= 0 ? '+' : ''}{signedBend})</em></span>
        <span>CC1 <strong>{cc1}</strong></span>
        <span>CC2 <strong>{cc2}</strong></span>
        {!connected && <span className="joy-offline-note">offline — not transmitted</span>}
      </div>
      <div className="joy-legend-row">
        <p className="joy-legend">
          X → pitch bend · Y+ → CC#1 · Y− → CC#2 — AMS sources in the patch reference JS+Y/JS-Y (see AMS assignments in OSC/Filter/Amp)
        </p>
        <InfoButton title="Joystick / XY">
          These are performance channel messages on the global MIDI channel. They do not edit program bytes,
          do not use SysEx, and are RAM-safe: nothing is written to flash. X springs back to center on release;
          Y remains where you leave it, like the hardware joystick.
        </InfoButton>
      </div>
    </div>
  );
}
