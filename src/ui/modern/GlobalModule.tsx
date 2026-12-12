/**
 * GLOBAL settings — view-only by default, with a guarded opt-in editing mode for
 * the whitelisted fields in core/globalEdit.ts. The write is PERSISTENT in the
 * synth (survives power-off, unlike patch edits), so every write goes through a
 * review modal and the fresh-read/backup/verify protocol in midi/globalWrite.ts.
 */
import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { Patch } from '../../core/model';
import { decodeGlobal, type GlobalView, FOOT_SW_ASSIGN_NAMES, FOOT_PEDAL_ASSIGN_NAMES } from '../../core/globalView';
import { GLOBAL_EDIT_FIELDS, diffGlobal, applyGlobalEdits, readGlobalField, type GlobalEditKey } from '../../core/globalEdit';
import type { GlobalWriteResult } from '../../midi/globalWrite';
import { globalSettingsFromState } from '../../midi/mode';
import { InfoButton } from '../design/InfoButton';

const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];

function Row({ label, value, dirty }: { label: string; value: ReactNode; dirty?: boolean }) {
  return (
    <div className={`gv-row${dirty ? ' gv-dirty' : ''}`}>
      <span className="gv-label">{label}{dirty && <span className="gv-draft-dot" title="draft change — not yet written"> ●</span>}</span>
      <span className="gv-value">{value}</span>
    </div>
  );
}

export interface GlobalWriteProps {
  canWrite: boolean;
  write: (edits: Partial<Record<GlobalEditKey, number>>, baseline: Uint8Array) => Promise<GlobalWriteResult>;
  restore: () => Promise<GlobalWriteResult>;
  hasPrevious: boolean;
  previousAt: number | null;
}

export function ViewOnlyPill({ what }: { what: string }) {
  return (
    <span className="gv-viewonly">
      <span className="gv-lock" aria-hidden="true">🔒</span> view-only
      <InfoButton>
        {what} edits are not offered: the MIDI protocol has no PARAMETER CHANGE for them — only a
        whole-dump write, which is not yet verified on hardware. Items the SysEx dump does not carry
        at all (MIDI channel/filter, FX SW, Memory Protect, Bank Map, Power On Mode, Page Menu Style,
        LCD Contrast) can only be changed on the panel.
      </InfoButton>
    </span>
  );
}

function fieldInput(f: (typeof GLOBAL_EDIT_FIELDS)[number], value: number, onChange: (v: number) => void): ReactNode {
  const id = `gv-edit-${f.key}`;
  if (f.key === 'masterTune' || f.key === 'keyTranspose') {
    return <input id={id} type="number" min={f.min} max={f.max} value={value} aria-label={f.label}
      onChange={(e) => onChange(Math.max(f.min, Math.min(f.max, Number(e.target.value) || 0)))} />;
  }
  if (f.key === 'velocityCurve') {
    return <select id={id} value={value} aria-label={f.label} onChange={(e) => onChange(Number(e.target.value))}>
      {Array.from({ length: 8 }, (_, i) => <option key={i} value={i}>{i + 1}{i === 3 ? ' (Normal)' : ''}</option>)}
    </select>;
  }
  if (f.key === 'footSwAssign' || f.key === 'footPedalAssign') {
    const names = f.key === 'footSwAssign' ? FOOT_SW_ASSIGN_NAMES : FOOT_PEDAL_ASSIGN_NAMES;
    return <select id={id} value={value} aria-label={f.label} onChange={(e) => onChange(Number(e.target.value))}>
      {names.map((n, i) => <option key={i} value={i}>{String(i).padStart(2, '0')} {n}</option>)}
    </select>;
  }
  // bit fields — polarity ones use their panel wording, the rest On/Off
  const labels: [string, string] = f.key === 'footSwPolarity' || f.key === 'damperPolarity'
    ? ['(−) KORG Standard', '(+) Open at receive'] : ['Off', 'On'];
  return <select id={id} value={value} aria-label={f.label} onChange={(e) => onChange(Number(e.target.value))}>
    <option value={0}>{labels[0]}</option>
    <option value={1}>{labels[1]}</option>
  </select>;
}

function resultText(r: GlobalWriteResult): { kind: 'ok' | 'err' | 'info'; text: string } {
  switch (r.status) {
    case 'written': return { kind: 'ok', text: 'Written and verified — the synth memory now matches the review.' };
    case 'changed-on-synth': return { kind: 'info', text: 'The synth settings changed since you reviewed them — values reloaded, nothing was written. Review again.' };
    case 'no-diff': return { kind: 'info', text: 'Nothing to write — no differences.' };
    case 'rejected': return { kind: 'err', text: `Not written: ${r.reason}` };
    case 'write-failed': return { kind: 'err', text: `Write failed: ${r.reason}` };
    case 'verify-failed': return r.restore === 'restored'
      ? { kind: 'err', text: 'Verification failed — the previous settings were restored successfully.' }
      : { kind: 'err', text: 'Verification failed AND the restore failed — reload a backup of the global memory and check the synth.' };
  }
}

export default function GlobalModule({ globalPatch, source, onReadGlobal, connected, write, demo, modeState }: {
  globalPatch: Patch | null;
  source: string | null;
  onReadGlobal?: () => void;
  connected: boolean;
  write?: GlobalWriteProps;
  demo?: boolean;
  /** live MODE AND STATE — source for MIDI/global flags absent from the dump */
  modeState?: Uint8Array | null;
}): ReactNode {
  const [tab, setTab] = useState(0);
  const [editMode, setEditMode] = useState(false);
  const [draft, setDraft] = useState<Partial<Record<GlobalEditKey, number>>>({});
  const [reviewOpen, setReviewOpen] = useState(false);
  const [restoreOpen, setRestoreOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ kind: 'ok' | 'err' | 'info'; text: string } | null>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);
  const modalRef = useRef<HTMLDivElement>(null);

  let view: GlobalView | null = null;
  let decodeError: string | null = null;
  if (globalPatch) {
    try {
      view = decodeGlobal(globalPatch.data);
    } catch (e) {
      decodeError = (e as Error).message;
    }
  }
  const data = globalPatch?.data ?? null;
  const midiGlobals = modeState ? globalSettingsFromState(modeState) : null;

  // draft entries that no longer differ from a reloaded baseline drop out
  const baseline = data;
  const effectiveDraft: Partial<Record<GlobalEditKey, number>> = {};
  if (baseline) {
    for (const [k, v] of Object.entries(draft)) {
      if (v != null && v !== readGlobalField(baseline, k as GlobalEditKey)) effectiveDraft[k as GlobalEditKey] = v;
    }
  }
  const draftCount = Object.keys(effectiveDraft).length;

  const valueOf = (key: GlobalEditKey): number =>
    effectiveDraft[key] ?? (baseline ? readGlobalField(baseline, key) : 0);
  const setDraftValue = (key: GlobalEditKey, v: number) => { setResult(null); setDraft((d) => ({ ...d, [key]: v })); };

  useEffect(() => {
    const modal = reviewOpen || restoreOpen ? modalRef.current : null;
    if (!modal) return;
    cancelRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { setReviewOpen(false); setRestoreOpen(false); }
      if (e.key === 'Tab') {
        const focusables = modal.querySelectorAll<HTMLElement>('button, [href], input, select, [tabindex]:not([tabindex="-1"])');
        if (!focusables.length) return;
        const first = focusables[0]!, last = focusables[focusables.length - 1]!;
        if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
        else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [reviewOpen, restoreOpen]);

  const diffEntries = baseline ? diffGlobal(baseline, applyGlobalEdits(baseline, effectiveDraft)) : [];

  const doWrite = async () => {
    if (!write || !baseline) return;
    setBusy(true);
    setReviewOpen(false);
    try {
      const r = await write.write(effectiveDraft, baseline);
      setResult(resultText(r));
      if (r.status === 'written') setDraft({});
    } finally {
      setBusy(false);
    }
  };
  const doRestore = async () => {
    if (!write) return;
    setBusy(true);
    setRestoreOpen(false);
    try {
      const r = await write.restore();
      setResult(resultText(r));
    } finally {
      setBusy(false);
    }
  };

  const writeDisabledReason = !connected ? 'connect the synth first'
    : demo ? 'demo mode has no synth to write to'
    : !write?.canWrite ? 'unavailable right now (backup running?)'
    : null;

  const editRow = (key: GlobalEditKey, label: string, viewValue: ReactNode) => {
    const f = GLOBAL_EDIT_FIELDS.find((x) => x.key === key)!;
    const dirty = key in effectiveDraft;
    if (!editMode) return <Row label={label} value={viewValue} />;
    return <Row label={label} value={fieldInput(f, valueOf(key), (v) => setDraftValue(key, v))} dirty={dirty} />;
  };

  const tabs = ['Basic', 'Foot', 'Auto arp', 'Scale', 'Category names', 'MIDI'];

  return (
    <div className="global-module">
      <div className="gv-toolbar">
        {!editMode && <ViewOnlyPill what="GLOBAL" />}
        {onReadGlobal && (
          <button type="button" disabled={!connected || busy} onClick={onReadGlobal}
            title="Request the current GLOBAL dump from the synth (read-only — works in any panel mode)">
            Read from synth
          </button>
        )}
        {source && <span className="dim gv-source">source: {source}</span>}
        {source === 'backup file' && connected && <span className="dim gv-stale">may differ from the synth — use Read from synth</span>}
        <button type="button" className={`gv-edittoggle${editMode ? ' active' : ''}`} aria-pressed={editMode}
          disabled={!baseline || !!writeDisabledReason && !editMode}
          title={writeDisabledReason ? `Editing unavailable — ${writeDisabledReason}` : 'Edit the whitelisted persistent settings'}
          onClick={() => { setEditMode((v) => !v); setResult(null); if (editMode) setDraft({}); }}>
          {editMode ? 'Done editing' : 'Edit settings'}
        </button>
      </div>

      {editMode && (
        <div className="gv-persistnotice" role="note">
          <strong>Persistent:</strong> saved in the synth's memory — survives power-off. Not RAM-only like patch edits.
          <InfoButton>
            Writing sends the complete GLOBAL memory dump (850 bytes) with only your reviewed changes applied —
            every other byte is copied verbatim from a fresh read. Before anything is written, a backup of the
            synth's current GLOBAL memory is downloaded as a .syx file; keep it to restore by hand if needed.
            After writing, the memory is read back and verified byte-for-byte, and you get a one-click restore
            of the previous settings. The write is never retried automatically: if the synth does not answer,
            nothing is re-sent. Items not covered by the dump (MIDI channel/filter, FX SW, Memory Protect,
            Bank Map, Power On Mode, LCD Contrast) can only be changed on the panel.
          </InfoButton>
        </div>
      )}

      {!globalPatch && <p className="dim">No GLOBAL data yet — load a backup .syx in the librarian or connect and use Read from synth.</p>}
      {decodeError && <p className="err">global dump unreadable: {decodeError}</p>}
      {view && baseline && (
        <>
          <nav className="minitabs">{tabs.map((t, i) => <button type="button" key={t} className={i === tab ? 'active' : ''} onClick={() => setTab(i)}>{t}</button>)}</nav>
          {tab === 0 && (
            <div className="gv-grid">
              {editRow('masterTune', 'Master tune', <>{view.masterTune > 0 ? '+' : ''}{view.masterTune} ct <span className="dim">({view.masterTuneHz.toFixed(2)} Hz)</span></>)}
              {editRow('keyTranspose', 'Key transpose', `${view.keyTranspose > 0 ? '+' : ''}${view.keyTranspose}`)}
              {editRow('velocityCurve', 'Velocity curve', `${view.velocityCurve}${view.velocityCurve === 4 ? ' (Normal)' : ''}`)}
              {editRow('octaveKeys', 'Octave keys', view.octaveKeys ? "Use Prog/Combi/Multi's Octave" : 'OFF')}
              <Row label="Multi mode" value={view.multiMode} />
              <Row label="Convert position" value={view.convertPosition} />
              <Row label="FX SW / Bank Map / Power On / Memory Protect / LCD" value={<span className="dim">not in SysEx dump — see panel</span>} />
            </div>
          )}
          {tab === 1 && (
            <div className="gv-grid">
              {editRow('footSwAssign', 'Foot SW assign', view.footSwAssignName)}
              {editRow('footPedalAssign', 'Foot pedal assign', view.footPedalAssignName)}
              {editRow('footSwPolarity', 'Foot SW polarity', view.footSwPolarity === '-' ? '(−) KORG Standard' : '(+)')}
              {editRow('damperPolarity', 'Damper polarity', view.damperPolarity === '-' ? '(−) KORG Standard' : '(+)')}
            </div>
          )}
          {tab === 2 && (
            <div className="gv-grid">
              {editRow('progAutoArp', 'Auto arp · Program', view.progAutoArp ? 'ON' : 'OFF')}
              {editRow('combiAutoArp', 'Auto arp · Combi', view.combiAutoArp ? 'ON' : 'OFF')}
            </div>
          )}
          {tab === 3 && (
            <div className="gv-grid">
              <Row label="Octave scale" value={
                view.userScaleOctave.every((v) => v === 0)
                  ? 'flat (equal)'
                  : view.userScaleOctave.map((v, i) => `${NOTE_NAMES[i]}${v > 0 ? '+' : ''}${v}`).join(' ')
              } />
              <Row label="All-notes scale" value={view.userScaleAllNotes.every((v) => v === 0) ? 'flat (equal)' : `${view.userScaleAllNotes.filter((v) => v !== 0).length} notes detuned`} />
            </div>
          )}
          {tab === 4 && (
            <div className="gv-cats">
              <div>
                <div className="dim gv-cathead">Program categories</div>
                <ol>{view.programCategoryNames.map((n, i) => <li key={i}>{n}</li>)}</ol>
              </div>
              <div>
                <div className="dim gv-cathead">Combination categories</div>
                <ol>{view.combinationCategoryNames.map((n, i) => <li key={i}>{n}</li>)}</ol>
              </div>
            </div>
          )}

          {tab === 5 && (
            <div className="gv-grid">
              {!connected && <Row label="MIDI globals" value={<span className="dim">connect the synth — MODE AND STATE is the live source</span>} />}
              {connected && !midiGlobals && <Row label="MIDI globals" value={<span className="dim">waiting for MODE AND STATE…</span>} />}
              {midiGlobals && (
                <>
                  <Row label="Local control" value={midiGlobals.localControl ? 'On' : 'Off'} />
                  <Row label="MIDI clock" value={midiGlobals.midiClock} />
                  <Row label="Receive ext. realtime" value={midiGlobals.receiveRealtime ? 'On' : 'Off'} />
                  <Row label="Bank map" value={midiGlobals.bankMap} />
                  <Row label="Power on mode" value={midiGlobals.powerOnMode} />
                  <Row label="Program change filter" value={midiGlobals.programChange ? 'enabled' : 'disabled'} />
                  <Row label="Bank change filter" value={midiGlobals.bankChange ? 'enabled' : 'disabled'} />
                  <Row label="Combination change filter" value={midiGlobals.combinationChange ? 'enabled' : 'disabled'} />
                  <Row label="Aftertouch filter" value={midiGlobals.aftertouch ? 'enabled' : 'disabled'} />
                  <Row label="Control change filter" value={midiGlobals.controlChange ? 'enabled' : 'disabled'} />
                  <Row label="Note filter" value={midiGlobals.noteFilter} />
                  <Row label="Memory protect" value={midiGlobals.memoryProtect.some((x) => x.protected) ? midiGlobals.memoryProtect.filter((x) => x.protected).map((x) => x.label).join(', ') : 'all writable'} />
                  <Row label="Editing" value={<span className="dim">read-only — the MIDI protocol exposes these in MODE AND STATE but provides no global parameter-change write; browser input/output ports stay in Settings → Device / MIDI</span>} />
                </>
              )}
            </div>
          )}

          {editMode && (
            <div className="gv-writebar">
              <button type="button" className="gv-reviewbtn" disabled={draftCount === 0 || busy || !write?.canWrite}
                title={writeDisabledReason ?? (draftCount === 0 ? 'change a setting first' : 'review the changes before writing')}
                onClick={() => setReviewOpen(true)}>
                Review &amp; write to synth…{draftCount > 0 ? ` (${draftCount})` : ''}
              </button>
              {write?.hasPrevious && (
                <button type="button" disabled={busy || !write.canWrite} onClick={() => setRestoreOpen(true)}
                  title={`Restore the GLOBAL memory captured before the last write${write.previousAt ? ` (${new Date(write.previousAt).toLocaleTimeString()})` : ''}`}>
                  Restore previous global
                </button>
              )}
              {busy && <span className="dim">writing…</span>}
            </div>
          )}
          {result && <p className={result.kind === 'err' ? 'err' : result.kind === 'ok' ? 'ok' : 'dim'} role="status">{result.text}</p>}
        </>
      )}

      {reviewOpen && (
        <div className="gv-modalbackdrop" onClick={(e) => { if (e.target === e.currentTarget) setReviewOpen(false); }}>
          <div className="gv-modal" role="dialog" aria-modal="true" aria-label="Review global write" ref={modalRef}>
            <h3>Write GLOBAL settings to the synth</h3>
            <p className="gv-modalwarn"><strong>Persistent:</strong> these changes are saved in the synth's memory and survive power-off. A backup of the current memory will be downloaded before writing.</p>
            <ul className="gv-difflist">
              {diffEntries.map((d) => <li key={d.key}>{d.label}: <span className="dim">{d.format(d.from)}</span> → <strong>{d.format(d.to)}</strong></li>)}
            </ul>
            <div className="gv-modalactions">
              <button type="button" ref={cancelRef} onClick={() => setReviewOpen(false)}>Cancel</button>
              <button type="button" className="gv-confirmbtn" onClick={() => void doWrite()} aria-label="Write to synth — persistent">
                Write to synth (persistent)
              </button>
            </div>
          </div>
        </div>
      )}

      {restoreOpen && (
        <div className="gv-modalbackdrop" onClick={(e) => { if (e.target === e.currentTarget) setRestoreOpen(false); }}>
          <div className="gv-modal" role="dialog" aria-modal="true" aria-label="Restore previous global memory" ref={modalRef}>
            <h3>Restore previous GLOBAL memory</h3>
            <p className="gv-modalwarn">This writes back the complete memory captured before the last write in this session — <strong>persistent</strong>, verified after writing.</p>
            <div className="gv-modalactions">
              <button type="button" ref={cancelRef} onClick={() => setRestoreOpen(false)}>Cancel</button>
              <button type="button" className="gv-confirmbtn" onClick={() => void doRestore()} aria-label="Restore previous global memory — persistent">
                Restore (persistent)
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
