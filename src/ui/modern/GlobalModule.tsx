/**
 * GLOBAL settings viewer — view-only by design. PARAMETER CHANGE (func 41) has no GLOBAL
 * table, and whether a received global dump persists in RAM is not hardware-verified, so
 * this module renders decoded data without any edit path.
 */
import { useState, type ReactNode } from 'react';
import type { Patch } from '../../core/model';
import { decodeGlobal, type GlobalView } from '../../core/globalView';
import { InfoButton } from '../design/InfoButton';

const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];

function Row({ label, value }: { label: string; value: ReactNode }) {
  return (
    <div className="gv-row">
      <span className="gv-label">{label}</span>
      <span className="gv-value">{value}</span>
    </div>
  );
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

export default function GlobalModule({ globalPatch, source, onReadGlobal, connected }: {
  globalPatch: Patch | null;
  source: string | null;
  onReadGlobal?: () => void;
  connected: boolean;
}): ReactNode {
  const [tab, setTab] = useState(0);
  let view: GlobalView | null = null;
  let decodeError: string | null = null;
  if (globalPatch) {
    try {
      view = decodeGlobal(globalPatch.data);
    } catch (e) {
      decodeError = (e as Error).message;
    }
  }

  const tabs = ['Basic', 'Foot', 'Auto arp', 'Scale', 'Category names'];

  return (
    <div className="global-module">
      <div className="gv-toolbar">
        <ViewOnlyPill what="GLOBAL" />
        {onReadGlobal && (
          <button type="button" disabled={!connected} onClick={onReadGlobal}
            title="Request the current GLOBAL dump from the synth (read-only — works in any panel mode)">
            Read from synth
          </button>
        )}
        {source && <span className="dim gv-source">source: {source}</span>}
        {source === 'backup file' && connected && <span className="dim gv-stale">may differ from the synth — use Read from synth</span>}
      </div>
      {!globalPatch && <p className="dim">No GLOBAL data yet — load a backup .syx in the librarian or connect and use Read from synth.</p>}
      {decodeError && <p className="err">global dump unreadable: {decodeError}</p>}
      {view && (
        <>
          <nav className="minitabs">{tabs.map((t, i) => <button type="button" key={t} className={i === tab ? 'active' : ''} onClick={() => setTab(i)}>{t}</button>)}</nav>
          {tab === 0 && (
            <div className="gv-grid">
              <Row label="Master tune" value={<>{view.masterTune > 0 ? '+' : ''}{view.masterTune} ct <span className="dim">({view.masterTuneHz.toFixed(2)} Hz)</span></>} />
              <Row label="Key transpose" value={`${view.keyTranspose > 0 ? '+' : ''}${view.keyTranspose}`} />
              <Row label="Velocity curve" value={`${view.velocityCurve}${view.velocityCurve === 4 ? ' (Normal)' : ''}`} />
              <Row label="Octave keys" value={view.octaveKeys ? "Use Prog/Combi/Multi's Octave" : 'OFF'} />
              <Row label="Multi mode" value={view.multiMode} />
              <Row label="Convert position" value={view.convertPosition} />
              <Row label="FX SW / Bank Map / Power On / Memory Protect / LCD" value={<span className="dim">not in SysEx dump — see panel</span>} />
            </div>
          )}
          {tab === 1 && (
            <div className="gv-grid">
              <Row label="Foot SW assign" value={view.footSwAssignName} />
              <Row label="Foot pedal assign" value={view.footPedalAssignName} />
              <Row label="Foot SW polarity" value={view.footSwPolarity === '-' ? '(−) KORG Standard' : '(+)'} />
              <Row label="Damper polarity" value={view.damperPolarity === '-' ? '(−) KORG Standard' : '(+)'} />
            </div>
          )}
          {tab === 2 && (
            <div className="gv-grid">
              <Row label="Auto arp · Program" value={view.progAutoArp ? 'ON' : 'OFF'} />
              <Row label="Auto arp · Combi" value={view.combiAutoArp ? 'ON' : 'OFF'} />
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
        </>
      )}
    </div>
  );
}
