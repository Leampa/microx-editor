/**
 * Settings modal — appearance, workspace, device/MIDI, backup/SysEx, project.
 * Accessible: dialog semantics, focus trap, Escape/backdrop close, focus restore,
 * vertical tab list with arrow-key navigation (horizontal strip on narrow screens).
 */
import { useEffect, useRef, useState } from 'react';
import type { DragEvent, ReactNode } from 'react';
import { ThemeSettings } from '../design/theme';
import { Switch } from '../design/Switch';
import { usePrefs, setPref, fieldKey } from './prefs';
import { pinnedParamOptions } from './AppHeader';
import { PROJECT_LINKS } from './projectLinks';
import { useModuleLayout, setModuleHidden, setModuleSpan, resetModuleLayout, moveModule, moveModuleRelative } from '../design/ModuleGrid';
import { MODERN_LAYOUT_KEY, MODERN_MODULES } from '../modern/ModernWorkspace';
import { SPEC, isParam } from '../../core/spec';
import { MidiLink } from '../../midi/link';
import type { MidiPortInfo } from '../../midi/link';
import type { BackupStepProgress, BackupResult } from '../../midi/session';
import { exportWorkspace, importWorkspaceText } from './profile';

export type SettingsSection = 'appearance' | 'workspace' | 'device' | 'backup' | 'project';

const SECTIONS: { id: SettingsSection; label: string }[] = [
  { id: 'appearance', label: 'Appearance' },
  { id: 'workspace', label: 'Workspace' },
  { id: 'device', label: 'Device / MIDI' },
  { id: 'backup', label: 'Backup / SysEx' },
  { id: 'project', label: 'Project' },
];

export interface SettingsDeviceProps {
  connected: boolean;
  midiSupported: boolean;
  identityText?: string;
  deviceMode?: string;
  inputs: MidiPortInfo[];
  outputs: MidiPortInfo[];
  inId: string;
  outId: string;
  onInId: (id: string) => void;
  onOutId: (id: string) => void;
  busy: boolean;
  onConnect: () => void;
  onIdentify: () => void;
  onModeState: () => void;
  onDumpProgram: () => void;
  canEditProgram: boolean;
  onEditProgram: () => void;
  canRefresh: boolean;
  onRefresh: () => void;
  /** session activity log (TX/RX/infos) — consultable here instead of the main view */
  log?: { at: string; text: string; kind: 'info' | 'ok' | 'err' | 'tx' | 'rx' }[];
}

export interface SettingsBackupProps {
  identified: boolean;
  backingUp: boolean;
  steps: BackupStepProgress[];
  backup: BackupResult | null;
  onBackup: () => void;
  onCancel: () => void;
  onDownload: () => void;
  libSource: string;
  libCount: number;
  libLoading: boolean;
  libError: string;
  libWarning?: string;
  onLoadFile: (file: File) => void;
  /** flush volatile editor state before exporting the portable workspace */
  onBeforeWorkspaceExport?: () => void;
}

export interface SettingsModalProps {
  open: boolean;
  initialSection?: SettingsSection;
  onClose: () => void;
  device: SettingsDeviceProps;
  backup: SettingsBackupProps;
}

function PinnedParamSelect(): ReactNode {
  const prefs = usePrefs();
  const all = pinnedParamOptions();
  const sections: { section: string; items: { key: string; label: string }[] }[] = [];
  const order: string[] = [];
  for (const f of SPEC.tables.program.fields.filter(isParam)) {
    if (!order.includes(f.section)) order.push(f.section);
  }
  for (const section of order) {
    sections.push({
      section,
      items: all.filter((x) => x.field.section === section).map((x) => ({ key: x.key, label: x.field.name })),
    });
  }
  return (
    <label className="set-field">
      <span className="set-label">Pinned header parameter</span>
      <select
        value={prefs.pinnedParam ?? ''}
        onChange={(e) => setPref('pinnedParam', e.target.value || null)}
      >
        <option value="">None</option>
        {sections.map((s) => (
          <optgroup key={s.section} label={s.section}>
            {s.items.map((it) => <option key={it.key} value={it.key}>{it.label}</option>)}
          </optgroup>
        ))}
      </select>
    </label>
  );
}

/** Reading-order aware before/after decision for a layout-map tile. */
function insertionBefore(x: number, y: number, rect: DOMRect): boolean {
  const midY = rect.top + rect.height / 2;
  const midX = rect.left + rect.width / 2;
  const sameRow = Math.abs(y - midY) < rect.height / 2;
  if (sameRow) return x < midX;
  return y < midY;
}

/** Miniature of the real module packing: fixed three columns, wide tiles span a full row. */
function WorkspaceLayoutMap(): ReactNode {
  const moduleRefs = MODERN_MODULES;
  const layout = useModuleLayout(MODERN_LAYOUT_KEY, moduleRefs);
  const [dragId, setDragId] = useState<string | null>(null);
  const [dropTarget, setDropTarget] = useState<{ id: string; before: boolean } | null>(null);
  const [announcement, setAnnouncement] = useState('');

  const endDrag = () => {
    setDragId(null);
    setDropTarget(null);
  };

  const moveOne = (id: string, delta: -1 | 1) => {
    const mod = MODERN_MODULES.find((m) => m.id === id);
    moveModule(MODERN_LAYOUT_KEY, moduleRefs, id, delta);
    setAnnouncement(`${mod?.title ?? id} moved ${delta < 0 ? 'earlier' : 'later'}`);
  };

  const onTileDragOver = (e: DragEvent<HTMLDivElement>, targetId: string) => {
    if (!dragId) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
    if (dragId === targetId) {
      setDropTarget(null);
      return;
    }
    const before = insertionBefore(e.clientX, e.clientY, e.currentTarget.getBoundingClientRect());
    setDropTarget({ id: targetId, before });
    moveModuleRelative(MODERN_LAYOUT_KEY, moduleRefs, dragId, targetId, before);
  };

  return (
    <>
      <div className="mx-sr-only" aria-live="polite">{announcement}</div>
      <div className="set-layout-map" role="list" aria-describedby="set-layout-caption">
        {layout.order.map((id) => {
          const mod = MODERN_MODULES.find((m) => m.id === id);
          if (!mod) return null;
          const hidden = layout.hidden.includes(id);
          const span = layout.spans?.[id] ?? (mod.wide ? 3 : 1);
          const pos = layout.order.indexOf(id);
          const dropClass = dropTarget && dropTarget.id === id && dragId
            ? dropTarget.before ? ' set-layout-drop-before' : ' set-layout-drop-after'
            : '';
          return (
            <div
              key={id}
              role="listitem"
              tabIndex={0}
              aria-label={`${mod.title}, position ${pos + 1} of ${layout.order.length}${hidden ? ', hidden' : ''}. Use arrow keys to reorder.`}
              className={`set-layout-tile${span >= 3 ? ' set-layout-wide' : span === 2 ? ' set-layout-span2' : ''}${hidden ? ' set-layout-hidden' : ''}${dragId === id ? ' set-layout-dragging' : ''}${dropClass}`}
              onDragOver={(e) => onTileDragOver(e, id)}
              onDrop={(e) => {
                e.preventDefault();
                endDrag();
              }}
              onKeyDown={(e) => {
                if (e.target instanceof HTMLElement && e.target.closest('.mx-switch')) return;
                if (e.key === 'ArrowUp' || e.key === 'ArrowLeft') {
                  e.preventDefault();
                  moveOne(id, -1);
                } else if (e.key === 'ArrowDown' || e.key === 'ArrowRight') {
                  e.preventDefault();
                  moveOne(id, 1);
                }
              }}
            >
              <div className="set-layout-tile-top">
                <button
                  type="button"
                  className="set-layout-grip"
                  title="Drag to reorder — arrow keys move the module when focused"
                  aria-label={`Reorder ${mod.title}`}
                  draggable
                  onDragStart={(e) => {
                    e.dataTransfer.setData('text/plain', id);
                    e.dataTransfer.effectAllowed = 'move';
                    const tile = e.currentTarget.closest('.set-layout-tile');
                    if (tile instanceof HTMLElement) {
                      const rect = tile.getBoundingClientRect();
                      try {
                        e.dataTransfer.setDragImage(tile, e.clientX - rect.left, e.clientY - rect.top);
                      } catch {
                        /* some browsers restrict setDragImage — default image is fine */
                      }
                    }
                    setDragId(id);
                  }}
                  onDragEnd={endDrag}
                >
                  <svg width="10" height="14" viewBox="0 0 10 14" aria-hidden="true">
                    {[0, 1, 2].map((row) =>
                      [0, 1].map((col) => (
                        <circle key={`${row}-${col}`} cx={2.5 + col * 5} cy={2 + row * 5} r="1.25" />
                      )),
                    )}
                  </svg>
                </button>
                <button
                  type="button"
                  className="set-layout-span"
                  title={`Width: ${span === 1 ? 'one column' : span === 2 ? 'two columns' : 'full row'} — click to cycle`}
                  aria-label={`${mod.title} width ${span} of 3, activate to cycle`}
                  onClick={() => {
                    const next = span >= 3 ? 1 : span + 1;
                    // cycling back to the def default clears the override so future def changes win
                    const defSpan = mod.wide ? 3 : 1;
                    setModuleSpan(MODERN_LAYOUT_KEY, id, next === defSpan ? null : next, moduleRefs);
                  }}
                >
                  {span === 1 ? '1 col' : span === 2 ? '2 col' : 'full'}
                </button>
              </div>
              <div className="set-layout-tile-bottom">
                <span className="set-layout-title">{mod.title}</span>
                <Switch
                  size="sm"
                  checked={!hidden}
                  onChange={(on) => setModuleHidden(MODERN_LAYOUT_KEY, id, !on, moduleRefs)}
                  label={<span className="mx-sr-only">{mod.title} visibility</span>}
                  title={hidden ? `Show ${mod.title}` : `Hide ${mod.title}`}
                />
              </div>
            </div>
          );
        })}
      </div>
    </>
  );
}

function WorkspaceSection(): ReactNode {
  const prefs = usePrefs();
  return (
    <div className="set-section-body">
      <PinnedParamSelect />
      <div className="set-field set-field-row">
        <span className="set-label" id="confirm-discard-label">Confirm before discarding unsaved edits</span>
        <Switch
          checked={prefs.confirmDiscard}
          onChange={(v) => setPref('confirmDiscard', v)}
          aria-labelledby="confirm-discard-label"
        />
      </div>
      <div className="set-subhead">Workspace layout map</div>
      <p className="set-note dim" id="set-layout-caption">
        Modules flow left→right, then wrap to the next row. Drag tiles to reorder the real workspace;
        use each tile’s switch to show or hide it, and the width badge to cycle 1 column → 2 columns → full row.
      </p>
      <WorkspaceLayoutMap />
      <div className="set-actions">
        <button type="button" className="mx-btn mx-btn-small" onClick={() => resetModuleLayout(MODERN_LAYOUT_KEY)}>
          Reset layout
        </button>
      </div>
    </div>
  );
}

function DeviceSection({ device }: { device: SettingsDeviceProps }): ReactNode {
  const prefs = usePrefs();
  return (
    <div className="set-section-body">
      <div className="set-field">
        <span className="set-label">Status</span>
        <span className="set-static">{device.connected ? 'connected' : 'not connected'}</span>
      </div>
      {device.identityText && (
        <div className="set-field"><span className="set-label">Device</span><span className="set-static">{device.identityText}</span></div>
      )}
      {device.deviceMode && (
        <div className="set-field"><span className="set-label">Device mode</span><span className="set-static">{device.deviceMode}</span></div>
      )}
      {!device.midiSupported && (
        <p className="set-note">
          {MidiLink.isIOSWebKit()
            ? 'Web MIDI does not exist on iPhone/iPad — Apple never implemented it in WebKit and every iOS browser is WebKit underneath, so no browser on this device can connect a synth. Offline editing remains available; for live MIDI use Chrome, Edge or Firefox on desktop, or Chrome on Android + USB OTG.'
            : 'Web MIDI is unavailable here — either this browser lacks it (use Chrome or Edge, desktop or Android+OTG) or the page is served over plain HTTP instead of HTTPS/localhost. Offline editing remains available.'}
        </p>
      )}
      {device.midiSupported && (
        <>
          <div className="set-field">
            <span className="set-label">Input port</span>
            <select value={device.inId} onChange={(e) => device.onInId(e.target.value)}>
              <option value="">—</option>
              {device.inputs.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
          </div>
          <div className="set-field">
            <span className="set-label">Output port</span>
            <select value={device.outId} onChange={(e) => device.onOutId(e.target.value)}>
              <option value="">—</option>
              {device.outputs.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
          </div>
          <div className="set-field set-field-row">
            <span className="set-label" id="autoconnect-label">Auto-connect on load when MIDI permission is already granted</span>
            <Switch
              checked={prefs.autoConnect}
              onChange={(v) => setPref('autoConnect', v)}
              aria-labelledby="autoconnect-label"
            />
          </div>
        </>
      )}
      <div className="set-subhead">Advanced actions</div>
      <div className="set-actions">
        <button type="button" disabled={!device.midiSupported || device.busy} onClick={device.onConnect}>Connect</button>
        <button type="button" disabled={!device.midiSupported || device.busy || !device.inId || !device.outId} onClick={device.onIdentify}>Identify</button>
        <button type="button" disabled={!device.midiSupported || device.busy || !device.connected} onClick={device.onModeState}>Mode &amp; state</button>
        <button type="button" disabled={!device.midiSupported || device.busy || !device.connected} onClick={device.onDumpProgram}>Dump current program</button>
        <button type="button" disabled={!device.midiSupported || device.busy || !device.canEditProgram} onClick={device.onEditProgram}>Edit current program</button>
        <button type="button" disabled={!device.midiSupported || device.busy || !device.canRefresh} onClick={device.onRefresh}>Refresh from synth</button>
      </div>
      <div className="set-subhead">Activity log {device.log?.length ? `(${device.log.length})` : ''}</div>
      {device.log?.length ? (
        <div className="set-log" role="log">
          {device.log.map((e, i) => <div key={i} className={`line ${e.kind}`}><span className="dim">{e.at}</span> {e.text}</div>)}
        </div>
      ) : (
        <p className="set-note dim">Nothing logged yet — MIDI traffic, dumps and edits show up here.</p>
      )}
    </div>
  );
}

function BackupSection({ backup }: { backup: SettingsBackupProps }): ReactNode {
  const fileRef = useRef<HTMLInputElement>(null);
  const [profileMsg, setProfileMsg] = useState<string | null>(null);
  return (
    <div className="set-section-body">
      <p className="set-note">
        Patch7A never sends flash-write/store commands. Edits live in the synth&apos;s volatile
        RAM edit buffer unless you deliberately store them from the hardware panel.
      </p>
      <div className="set-subhead">Full backup</div>
      <div className="set-actions">
        <button type="button" disabled={!backup.identified || backup.backingUp} onClick={backup.onBackup}>
          {backup.backingUp ? 'Backing up…' : 'Full backup (.syx)'}
        </button>
        {backup.backingUp && <button type="button" onClick={backup.onCancel}>Cancel backup</button>}
        {backup.backup && (
          <button type="button" onClick={backup.onDownload}>
            {backup.backup.complete ? 'Download .syx' : 'Download partial .syx'} ({(backup.backup.syx.length / 1024).toFixed(0)} KB)
          </button>
        )}
      </div>
      {!backup.identified && <p className="set-note dim">Connect and identify the synth to capture a backup.</p>}
      {backup.steps.length > 0 && (
        <ol className="set-backup-steps">
          {backup.steps.map((s, i) => s && (
            <li key={i} className={`set-backup-step set-backup-${s.state}`}>
              {s.state === 'done' ? '✓' : s.state === 'partial' ? '⚠' : s.state === 'failed' ? '✗' : '…'} {s.step}
              {s.state === 'done' && <span className="dim"> — {s.objects} objects, {s.bytes} bytes</span>}
              {s.state === 'partial' && <span> — {s.error}</span>}
              {s.state === 'failed' && <span> — {s.error}</span>}
            </li>
          ))}
        </ol>
      )}
      <div className="set-subhead">Import .syx for the librarian</div>
      <div className="set-actions">
        <button type="button" onClick={() => fileRef.current?.click()} disabled={backup.libLoading}>
          {backup.libLoading ? 'Loading…' : 'Choose .syx file'}
        </button>
        <input
          ref={fileRef}
          type="file"
          accept=".syx"
          className="mx-sr-only"
          tabIndex={-1}
          aria-hidden="true"
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) backup.onLoadFile(f);
            e.target.value = '';
          }}
        />
      </div>
      {backup.libCount > 0 && (
        <p className="set-note">Loaded {backup.libCount} objects ({backup.libSource}).</p>
      )}
      {backup.libError && <p className="set-note err">{backup.libError}</p>}
      {backup.libWarning && <p className="set-note dim">{backup.libWarning}</p>}
      <p className="set-note dim">
        Importing a .syx only loads it into this browser for browsing/offline editing.
        Nothing is written to the synth.
      </p>
      <div className="set-subhead">Portable workspace (browser data)</div>
      <div className="set-actions">
        <button type="button" onClick={() => { backup.onBeforeWorkspaceExport?.(); exportWorkspace(); }} title="download one versioned JSON file: current program edit-buffer autosave, sequencer slots and sketches, favorites, module layout, theme, visualizer state and settings">
          Export workspace (.json)
        </button>
        <label className="set-importlbl" title="restore a previously exported workspace — merges, never deletes what the file does not mention">
          Import workspace
          <input
            type="file"
            accept="application/json,.json"
            className="mx-sr-only"
            onChange={(e) => {
              const f = e.target.files?.[0];
              e.target.value = '';
              if (!f) return;
              void f.text().then((text) => {
                const r = importWorkspaceText(text);
                setProfileMsg(r ? `Workspace restored ${r.restored}, skipped ${r.skipped} — reload the app to apply everything.` : 'Not a valid Patch7A workspace file.');
              });
            }}
          />
        </label>
      </div>
      {profileMsg && <p className="set-note">{profileMsg}</p>}
      <p className="set-note dim">
        The current program autosave, favorites, sequencer slots, layouts, theme and preferences
        live in this browser&apos;s storage. Clearing site data erases them — the workspace file
        is the portable backup you keep or share. It does not contain or transmit flash writes.
      </p>
    </div>
  );
}

function ProjectLink({ label, url, text }: { label: string; url: string; text?: string }): ReactNode {
  if (!url) return null;
  return (
    <div className="set-field">
      <span className="set-label">{label}</span>
      <a className="set-link" href={url} target="_blank" rel="noreferrer">{text ?? url.replace(/^https?:\/\//, '')}</a>
    </div>
  );
}

const UPSTREAM_MIT_NOTICE = `MIT License

Copyright (c) 2026 X50 Editor contributors

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.`;

function ProjectSection(): ReactNode {
  return (
    <div className="set-section-body">
      <p className="set-project-blurb">
        <strong>PATCH:7A</strong> — an unofficial browser editor, librarian and step
        sequencer for the Korg microX and X50. Born as a dead-screen rescue tool, built
        as a modern cross-platform control surface. Offline-first, RAM-safe: nothing is
        ever written to flash.
      </p>
      <ProjectLink label="Developer" url={PROJECT_LINKS.developer} text="@Leampa" />
      {PROJECT_LINKS.repo && <ProjectLink label="GitHub repository" url={PROJECT_LINKS.repo} />}
      {PROJECT_LINKS.donate && <ProjectLink label="Tips / Ko-fi" url={PROJECT_LINKS.donate} />}
      {PROJECT_LINKS.community && <ProjectLink label="Community" url={PROJECT_LINKS.community} />}
      <details className="set-legal">
        <summary>Open-source attribution</summary>
        <p className="set-note dim">
          Portions of the Patch7A protocol core derive from upstream MIT-licensed
          reference code. The interface, hardware validation, microX extensions,
          librarian, sequencer and browser workflow are original to this project.
        </p>
        <ProjectLink label="x50-editor reference core (MIT)" url={PROJECT_LINKS.upstream} />
        <pre>{UPSTREAM_MIT_NOTICE}</pre>
      </details>
    </div>
  );
}

export function SettingsModal({ open, initialSection, onClose, device, backup }: SettingsModalProps): ReactNode {
  const [section, setSection] = useState<SettingsSection>(initialSection ?? 'project');
  const panelRef = useRef<HTMLDivElement>(null);
  const restoreRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (!open) return;
    setSection(initialSection ?? 'project');
    restoreRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    // focus the first focusable element in the dialog
    const t = window.setTimeout(() => {
      const first = panelRef.current?.querySelector<HTMLElement>(
        'button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])',
      );
      first?.focus();
    }, 0);
    return () => window.clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  useEffect(() => {
    if (!open) return undefined;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
      }
    };
    // backstop: however focus moves (mouse, screen reader, edge cases the
    // Tab wrap misses), it must not leave the open dialog
    const onFocusIn = (e: FocusEvent) => {
      if (!panelRef.current || !(e.target instanceof Node)) return;
      if (!panelRef.current.contains(e.target)) {
        const first = panelRef.current.querySelector<HTMLElement>(
          'button:not(:disabled), [href], input:not(:disabled), select:not(:disabled), textarea, [tabindex]:not([tabindex="-1"])',
        );
        first?.focus();
      }
    };
    document.addEventListener('keydown', onKey, true);
    document.addEventListener('focusin', onFocusIn, true);
    return () => {
      document.removeEventListener('keydown', onKey, true);
      document.removeEventListener('focusin', onFocusIn, true);
    };
  }, [open, onClose]);

  // restore focus to the trigger on close
  useEffect(() => {
    if (!open && restoreRef.current) {
      restoreRef.current.focus();
      restoreRef.current = null;
    }
  }, [open]);

  /** Tabbable elements inside the dialog, excluding the focus sentinels. */
  const tabbables = (): HTMLElement[] => {
    if (!panelRef.current) return [];
    return [...panelRef.current.querySelectorAll<HTMLElement>('button, [href], input, select, textarea, [tabindex]')]
      .filter((el) =>
        !el.hasAttribute('disabled')
        && el.dataset.sentinel === undefined
        && el.getAttribute('tabindex') !== '-1'
        && el.offsetParent !== null,
      );
  };

  // sentinel reached → the browser is about to leave the dialog; wrap around
  const wrapFocus = (edge: 'start' | 'end') => {
    const els = tabbables();
    if (!els.length) return;
    (edge === 'start' ? els.at(-1) : els[0])!.focus();
  };

  if (!open) return null;

  const onTabKey = (e: React.KeyboardEvent, idx: number) => {
    let next = idx;
    if (e.key === 'ArrowDown' || e.key === 'ArrowRight') next = (idx + 1) % SECTIONS.length;
    else if (e.key === 'ArrowUp' || e.key === 'ArrowLeft') next = (idx - 1 + SECTIONS.length) % SECTIONS.length;
    else return;
    e.preventDefault();
    setSection(SECTIONS[next]!.id);
    document.getElementById(`set-tab-${SECTIONS[next]!.id}`)?.focus();
  };

  return (
    <div className="set-backdrop" onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div
        ref={panelRef}
        className="set-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="set-title"
      >
        <span data-sentinel tabIndex={0} className="mx-sr-only" onFocus={() => wrapFocus('start')} />
        <div className="set-head">
          <h2 id="set-title">Settings</h2>
          <button type="button" className="set-close" aria-label="Close settings" onClick={onClose}>×</button>
        </div>
        <div className="set-body">
          <div className="set-tabs" role="tablist" aria-orientation="vertical" aria-label="Settings sections">
            {SECTIONS.map((s, i) => (
              <button
                key={s.id}
                id={`set-tab-${s.id}`}
                type="button"
                role="tab"
                aria-selected={section === s.id}
                aria-controls={`set-panel-${s.id}`}
                tabIndex={section === s.id ? 0 : -1}
                className={`set-tab${section === s.id ? ' active' : ''}`}
                onClick={() => setSection(s.id)}
                onKeyDown={(e) => onTabKey(e, i)}
              >
                {s.label}
              </button>
            ))}
          </div>
          <div
            className="set-panel"
            role="tabpanel"
            id={`set-panel-${section}`}
            aria-labelledby={`set-tab-${section}`}
          >
            {section === 'appearance' && (
              <div className="set-section-body">
                <ThemeSettings />
                <div className="set-subhead">Density</div>
                <DensityRadios />
              </div>
            )}
            {section === 'workspace' && <WorkspaceSection />}
            {section === 'device' && <DeviceSection device={device} />}
            {section === 'backup' && <BackupSection backup={backup} />}
            {section === 'project' && <ProjectSection />}
          </div>
        </div>
        <span data-sentinel tabIndex={0} className="mx-sr-only" onFocus={() => wrapFocus('end')} />
      </div>
    </div>
  );
}

function DensityRadios(): ReactNode {
  const prefs = usePrefs();
  return (
    <div className="set-density" role="radiogroup" aria-label="Density">
      {(['comfortable', 'compact'] as const).map((d) => (
        <label key={d} className={`set-density-opt${prefs.density === d ? ' active' : ''}`}>
          <input
            type="radio"
            name="density"
            value={d}
            checked={prefs.density === d}
            onChange={() => setPref('density', d)}
          />
          {d}
        </label>
      ))}
    </div>
  );
}

export { fieldKey };
