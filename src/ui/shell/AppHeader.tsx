/**
 * Sticky application header — brand, connection status, patch name (LCD chip),
 * dirty state, undo/redo, last touched parameter, pinned parameter control,
 * modern/classic switch and the settings gear. Compacts on scroll (hysteresis).
 */
import { useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import type { PatchEditor } from '../../core/editor';
import { SPEC, isParam, type ParamField } from '../../core/spec';
import { Knob } from '../design/Knob';
import { usePrefs, setPref, fieldKey } from './prefs';

export type HeaderStatus = 'offline' | 'connecting' | 'connected' | 'live' | 'error' | 'demo' | 'disconnected';

const STATUS_LABEL: Record<HeaderStatus, string> = {
  offline: 'offline',
  connecting: 'connecting',
  connected: 'connected',
  live: 'live sync',
  error: 'error',
  demo: 'demo mode',
  disconnected: 'disconnected',
};

export interface LastParam { name: string; value: number }

export interface AppHeaderProps {
  status: HeaderStatus;
  identityText?: string;
  deviceMode?: string;
  patchName?: string;
  editor: PatchEditor | null;
  lastParam: LastParam | null;
  viewMode: 'modern' | 'classic';
  onViewMode: (m: 'modern' | 'classic') => void;
  onOpenSettings: () => void;
}

function numericRange(f: ParamField): { min: number; max: number } {
  const ui = f.ui as { min?: number; max?: number; signed?: boolean };
  const w = f.width ?? 8;
  return {
    min: ui.min ?? (ui.signed ? -(2 ** (w - 1)) : 0),
    max: f.name.includes('SAMPLE NO.') ? Math.max(ui.max ?? 0, 641) : ui.max ?? (ui.signed ? 2 ** (w - 1) - 1 : 2 ** w - 1),
  };
}

const specFields = SPEC.tables.program.fields.filter(isParam);

function PinnedParam({ editor }: { editor: PatchEditor | null }): ReactNode {
  const prefs = usePrefs();
  if (!prefs.pinnedParam) return null;
  const field = specFields.find((f) => fieldKey(f) === prefs.pinnedParam);
  if (!field || !editor) return null;
  const value = editor.getField(field);
  const r = numericRange(field);
  const set = (v: number) => {
    try {
      editor.setField(field, v, { coalesce: true });
    } catch {
      /* intermediate out-of-range values while sweeping — ignore */
    }
  };
  const shortName = field.name.replace(/^OSCILLATOR/, 'OSC');
  const ui = field.ui as { type: string; options?: [number, string][] };
  const choice = ui.type === 'enum' || ui.type === 'note' || ui.type === 'effectType';
  const optionText = ui.options?.find(([v]) => v === value)?.[1];
  if (!choice && r.max - r.min <= 130) {
    return (
      <span className="hdr-pinned" title={`pinned parameter · byte ${field.byte}`}>
        <span className="hdr-pinned-label">{shortName}</span>
        <Knob value={value} min={r.min} max={r.max} onChange={set} title={shortName} size={30} bipolar={r.min < 0} />
      </span>
    );
  }
  return (
    <span className="hdr-pinned hdr-pinned-text" title={`pinned parameter · byte ${field.byte}`}>
      <span className="hdr-pinned-label">{shortName}</span>
      <span className="hdr-pinned-value">{optionText ?? value}</span>
    </span>
  );
}

export function AppHeader(props: AppHeaderProps): ReactNode {
  const { editor } = props;
  const [compact, setCompact] = useState(false);
  const compactRef = useRef(false);
  const rafRef = useRef(0);

  useEffect(() => {
    const onScroll = () => {
      if (rafRef.current) return;
      rafRef.current = requestAnimationFrame(() => {
        rafRef.current = 0;
        const y = window.scrollY;
        // hysteresis: compact past 72 px, expand back under 24 px — no jitter zone
        const next = compactRef.current ? y >= 24 : y > 72;
        if (next !== compactRef.current) {
          compactRef.current = next;
          setCompact(next);
        }
      });
    };
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      window.removeEventListener('scroll', onScroll);
      if (rafRef.current) cancelAnimationFrame(rafRef.current);
    };
  }, []);

  return (
    <header className={`hdr${compact ? ' compact' : ''}`}>
      <div className="hdr-brand">
        <span className="hdr-wordmark" aria-label="PATCH:7A">
          <span className="hdr-wordmark-patch">PATCH</span><span className="hdr-wordmark-id">:7A</span>
        </span>
        <span className="hdr-project">microX / X50 editor</span>
        <span className="hdr-tagline">browser librarian · RAM-safe control · blind-unit screen</span>
      </div>

      <div className="hdr-status">
        <span className={`hdr-led hdr-led-${props.status}`} aria-hidden="true" />
        <span className="hdr-status-label">{STATUS_LABEL[props.status]}</span>
        {props.identityText && <span className="hdr-ident">{props.identityText}</span>}
        {props.deviceMode && <span className="hdr-pill hdr-mode">{props.deviceMode}</span>}
      </div>

      {props.patchName !== undefined && props.patchName !== '' && (
        <span className="hdr-patch" title="current patch">{props.patchName}</span>
      )}

      {editor?.dirty && <span className="hdr-pill hdr-dirty">● modified</span>}

      {editor && (
        <span className="hdr-history">
          <button type="button" className="hdr-iconbtn" aria-label="Undo" title="Undo" disabled={!editor.canUndo} onClick={() => editor.undo()}>↩</button>
          <button type="button" className="hdr-iconbtn" aria-label="Redo" title="Redo" disabled={!editor.canRedo} onClick={() => editor.redo()}>↪</button>
        </span>
      )}

      {props.lastParam && (
        <span className="hdr-lastparam" title="last modified parameter">
          <span className="hdr-lastparam-name">{props.lastParam.name}</span>
          <span className="hdr-lastparam-sep">=</span>
          <span className="hdr-lastparam-value">{props.lastParam.value}</span>
        </span>
      )}

      <PinnedParam editor={editor} />

      <nav className="hdr-segment" aria-label="Editor mode">
        <button type="button" className={props.viewMode === 'modern' ? 'active' : ''} onClick={() => props.onViewMode('modern')}>Modern</button>
        <button type="button" className={props.viewMode === 'classic' ? 'active' : ''} onClick={() => props.onViewMode('classic')}>Classic</button>
      </nav>

      <button type="button" className="hdr-iconbtn hdr-gear" aria-label="Settings" title="Settings" onClick={props.onOpenSettings}>
        <span aria-hidden="true" className="hdr-gear-glyph">⚙</span>
      </button>
    </header>
  );
}

/** Helper for the pinned-param picker in Settings: all spec fields with stable keys. */
export function pinnedParamOptions(): { key: string; field: ParamField }[] {
  return specFields.map((f) => ({ key: fieldKey(f), field: f }));
}

export { setPref };
