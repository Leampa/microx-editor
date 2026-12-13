/**
 * Combination module — the dead-screen unit's combi display: one row per timbre with
 * its program, channel, status, mix levels and zones. Program/pan/volume/status are
 * live-editable (func 41, TABLE 5) when the synth is confirmed in a combi mode; the
 * rest of the timbre fields are read-only until COMBI EDIT coverage is verified.
 */
import { useMemo, useState } from 'react';
import type { Patch } from '../../core/model';
import { patchName } from '../../core/model';
import type { Library } from '../../core/library';
import { slotLabelOf } from '../../core/library';
import {
  arpAssignLabel, arpGateLabel, arpVelocityLabel, bankProgramValue, combiArp,
  combiTimbres, CombiArpCommonSub, CombiArpUnitSub, CombiTimbreEditSub, CombiTimbreSub,
  ARP_OCTAVE_LABELS, ARP_RESOLUTION_LABELS, keyZoneLabel, noteName, panLabel,
  timbreChannelLabel, timbreProgramRef, transposeLabel, velZoneLabel, TIMBRE_STATUS,
  type CombiArpGroup, type CombiArpUnit,
} from '../../core/combi';
import { Mode } from '../../core/sysex';
import { arpProgramValueLabel, arpUserIndexFromProgramValue } from '../../core/arp';

export interface CombiModuleProps {
  /** the synth's current-combination edit buffer (null when not in a combi mode / not dumped yet) */
  combi: Patch | null;
  library: Library | null;
  /** true when the synth is confirmed in COMBI PLAY/EDIT — edits transmit as func 41 */
  live: boolean;
  /** true when the synth is confirmed in COMBI EDIT — unlocks channel/transpose/zones/arp-assign (TABLE 2 subs) */
  editLive?: boolean;
  onTimbreEdit?: (timbre: number, sub: number, value: number) => void;
  onArpEdit?: (group: CombiArpGroup, sub: number, value: number) => void;
  onOpenProgram?: (p: Patch) => void;
  /** focus a user arp pattern (U000-based index) in the arpeggiator module */
  onOpenArp?: (userIndex: number) => void;
  /** user-initiated verified hop COMBI PLAY ↔ COMBI EDIT */
  onModeChange?: (mode: Mode) => void;
}

const BANKS = 'ABCDE';

export default function CombiModule({ combi, library, live, editLive, onTimbreEdit, onArpEdit, onOpenProgram, onOpenArp, onModeChange }: CombiModuleProps) {
  const timbres = useMemo(() => (combi ? combiTimbres(combi.data) : []), [combi]);
  const arp = useMemo(() => (combi ? combiArp(combi.data) : null), [combi]);
  const programs = useMemo(
    () => library?.patches.filter((p) => p.kind === 'program' && p.index != null).sort((a, b) => a.index! - b.index!) ?? [],
    [library],
  );
  const arpPatches = useMemo(
    () => library?.patches.filter((p) => p.kind === 'arpPattern' && p.index != null) ?? [],
    [library],
  );
  const programAt = (bank: number, no: number) =>
    bank <= 4 ? programs.find((p) => p.index === bank * 128 + no) : undefined;
  const editable = live && !!onTimbreEdit;
  const editEditable = !!editLive && !!onTimbreEdit;
  const arpEditable = live && !!onArpEdit;

  // mute/solo via the STATUS param (n,03 — accepted in COMBI PLAY): mute stores the
  // timbre's previous status and switches it Off; solo mutes every other timbre.
  // Memories live in the component because the combi dump round-trips through the synth.
  const [muteMem, setMuteMem] = useState<Record<number, number>>({});
  const [soloState, setSoloState] = useState<{ timbre: number; mem: Record<number, number> } | null>(null);

  const toggleMute = (i: number) => {
    if (!onTimbreEdit) return;
    const t = timbres[i];
    if (!t) return;
    if (t.status !== 1) {
      setMuteMem((m) => ({ ...m, [i]: t.status }));
      onTimbreEdit(i, CombiTimbreSub.status, 1);
    } else {
      onTimbreEdit(i, CombiTimbreSub.status, muteMem[i] ?? 0);
      setMuteMem((m) => {
        const next = { ...m };
        delete next[i];
        return next;
      });
    }
  };

  const toggleSolo = (i: number) => {
    if (!onTimbreEdit) return;
    if (soloState?.timbre === i) {
      // unsolo: restore every remembered status
      for (const [j, st] of Object.entries(soloState.mem)) {
        if (timbres[Number(j)]?.status !== st) onTimbreEdit(Number(j), CombiTimbreSub.status, st);
      }
      setSoloState(null);
      return;
    }
    const mem: Record<number, number> = {};
    timbres.forEach((t, j) => {
      if (j === i) return;
      if (t.status !== 1) {
        mem[j] = t.status;
        onTimbreEdit(j, CombiTimbreSub.status, 1);
      }
    });
    const t = timbres[i];
    if (t && t.status === 1) onTimbreEdit(i, CombiTimbreSub.status, muteMem[i] ?? 0);
    setSoloState({ timbre: i, mem });
  };

  if (!combi) {
    return <p className="dim">No combination loaded — press COMBI on the panel (or send one from the librarian) and the 8 timbres appear here.</p>;
  }

  return (
    <div className="combi-module">
      <div className="combi-head">
        <strong className="combi-name">{patchName(combi)}</strong>
        {onModeChange && live && (
          <button
            type="button"
            className="combi-openprog combi-modebtn"
            title={editLive
              ? 'return to COMBI PLAY (verified MODE CHANGE — func 41 ids switch back to TABLE 5)'
              : 'enter COMBI EDIT (verified MODE CHANGE — the dead-screen alternative to blind PAGE+ presses; unlocks channel/zones/transpose/arp-assign edits)'}
            onClick={() => onModeChange(editLive ? Mode.CombiPlay : Mode.CombiEdit)}
          >{editLive ? '→ PLAY' : '→ EDIT'}</button>
        )}
        <span className={live ? 'arp-match ok' : 'dim'}>
          {live
            ? editLive
              ? 'COMBI EDIT — all timbre fields transmit (RAM; verify on hardware)'
              : 'live — program/pan/volume/status edits transmit (RAM)'
            : 'read-only — synth is not in a combi mode'}
        </span>
      </div>
      <div className="combi-table-wrap">
      <table className="combi-table">
        <thead>
          <tr>
            <th></th><th>program</th><th>ch</th><th>st</th><th>vol</th><th>pan</th><th>arp</th><th>trnsp</th><th>key zone</th><th>vel zone</th><th></th>
          </tr>
        </thead>
        <tbody>
          {timbres.map((t) => {
            const i = t.index;
            const prog = programAt(t.programBank, t.programNo);
            const ref = timbreProgramRef(t);
            const gm = t.programBank > 4;
            return (
              <tr key={i} className={t.status === 1 ? 'combi-off' : ''}>
                <td className="combi-tno">T{i + 1}</td>
                <td className="combi-prog">
                  {editable && programs.length ? (
                    <select
                      value={`${t.programBank}:${t.programNo}`}
                      onChange={(e) => {
                        const [b, n] = e.target.value.split(':').map(Number);
                        try { onTimbreEdit!(i, CombiTimbreSub.bankProgram, bankProgramValue(b!, n!)); } catch { /* g(d) is not encodable */ }
                      }}
                    >
                      {gm && <option value={`${t.programBank}:${t.programNo}`}>{ref}</option>}
                      {BANKS.split('').map((_, bank) => (
                        <optgroup key={bank} label={`bank ${'ABCDE'[bank]}`}>
                          {programs.filter((p) => Math.floor(p.index! / 128) === bank).map((p) => (
                            <option key={p.index} value={`${bank}:${p.index! % 128}`}>
                              {slotLabelOf(p)} · {patchName(p)}
                            </option>
                          ))}
                        </optgroup>
                      ))}
                    </select>
                  ) : (
                    <span className="combi-progname" title={prog ? slotLabelOf(prog) : `${ref} — ${programs.length ? 'not in the loaded backup' : 'load a backup to resolve names'}`}>
                      <span className="combi-ref">{ref}</span> {prog ? patchName(prog) : ''}
                    </span>
                  )}
                </td>
                <td className="dim">
                  {editEditable ? (
                    <select value={t.channel} onChange={(e) => onTimbreEdit!(i, CombiTimbreEditSub.channel, Number(e.target.value))}>
                      {Array.from({ length: 16 }, (_, c) => <option key={c} value={c}>{c + 1}</option>)}
                      <option value={16}>Gbl</option>
                    </select>
                  ) : timbreChannelLabel(t.channel)}
                </td>
                <td>
                  {editable ? (
                    <select value={t.status} onChange={(e) => onTimbreEdit!(i, CombiTimbreSub.status, Number(e.target.value))}>
                      {TIMBRE_STATUS.map((s, v) => <option key={v} value={v}>{s}</option>)}
                    </select>
                  ) : TIMBRE_STATUS[t.status] ?? t.status}
                </td>
                <td className="combi-num combi-voltd">
                  <span className="combi-volcell">
                    {editable ? (
                      <span className="combi-slider">
                        <input type="range" min={0} max={127} value={t.volume} onChange={(e) => onTimbreEdit!(i, CombiTimbreSub.volume, Number(e.target.value))} />
                        <span className="combi-val">{t.volume}</span>
                      </span>
                    ) : t.volume}
                    {editable && (
                      <span className="combi-ms">
                        <button
                          type="button"
                          className={`combi-msbtn${t.status === 1 ? ' combi-msbtn-mute-on' : ''}`}
                          title={t.status === 1 ? `unmute T${i + 1} (restore status)` : `mute T${i + 1} (status → Off, restorable)`}
                          aria-pressed={t.status === 1}
                          onClick={() => toggleMute(i)}
                        >M</button>
                        <button
                          type="button"
                          className={`combi-msbtn${soloState?.timbre === i ? ' combi-msbtn-solo-on' : ''}`}
                          title={soloState?.timbre === i ? `unsolo T${i + 1} (restore all statuses)` : `solo T${i + 1} (mute every other timbre, restorable)`}
                          aria-pressed={soloState?.timbre === i}
                          onClick={() => toggleSolo(i)}
                        >S</button>
                      </span>
                    )}
                  </span>
                </td>
                <td className="combi-num">
                  {editable ? (
                    <span className="combi-slider combi-panslider">
                      <input
                        type="range" min={0} max={127} value={t.pan}
                        onChange={(e) => {
                          let v = Number(e.target.value);
                          // center detent — the exact C (64) is hard to hit on a 128-step slider
                          if (v >= 61 && v <= 67) v = 64;
                          onTimbreEdit!(i, CombiTimbreSub.pan, v);
                        }}
                      />
                      <span className="combi-val">{panLabel(t.pan)}</span>
                      <button
                        type="button"
                        className={`combi-rndbtn${t.pan === 0 ? ' combi-rndbtn-on' : ''}`}
                        title="random pan — per-note random stereo placement (pan value 00)"
                        aria-pressed={t.pan === 0}
                        onClick={() => onTimbreEdit!(i, CombiTimbreSub.pan, t.pan === 0 ? 64 : 0)}
                      >RND</button>
                    </span>
                  ) : panLabel(t.pan)}
                </td>
                <td className={t.arpAssign ? 'combi-arpassign' : 'dim'} title="arpeggiator assignment (COMBI EDIT param n,27)">
                  {editEditable ? (
                    <select value={t.arpAssign} onChange={(e) => onTimbreEdit!(i, CombiTimbreEditSub.arpAssign, Number(e.target.value))}>
                      <option value={0}>—</option><option value={1}>A</option><option value={2}>B</option>
                    </select>
                  ) : arpAssignLabel(t.arpAssign)}
                </td>
                <td className="dim">
                  {editEditable ? (
                    <select value={t.transpose} onChange={(e) => onTimbreEdit!(i, CombiTimbreEditSub.transpose, Number(e.target.value))}>
                      {Array.from({ length: 49 }, (_, k) => k - 24).map((v) => <option key={v} value={v}>{v > 0 ? `+${v}` : v}</option>)}
                    </select>
                  ) : transposeLabel(t.transpose)}
                </td>
                <td className="dim">
                  {editEditable ? (
                    <span className="combi-zoneedit">
                      <select value={t.keyBottom} title="key zone bottom" onChange={(e) => onTimbreEdit!(i, CombiTimbreEditSub.keyBottom, Number(e.target.value))}>
                        {Array.from({ length: 128 }, (_, n) => <option key={n} value={n}>{noteName(n)}</option>)}
                      </select>
                      <select value={t.keyTop} title="key zone top" onChange={(e) => onTimbreEdit!(i, CombiTimbreEditSub.keyTop, Number(e.target.value))}>
                        {Array.from({ length: 128 }, (_, n) => <option key={n} value={n}>{noteName(n)}</option>)}
                      </select>
                    </span>
                  ) : keyZoneLabel(t)}
                </td>
                <td className="dim">
                  {editEditable ? (
                    <span className="combi-zoneedit">
                      <input type="number" min={1} max={127} value={t.velBottom} title="vel zone bottom"
                        onChange={(e) => onTimbreEdit!(i, CombiTimbreEditSub.velBottom, Number(e.target.value))} />
                      <input type="number" min={1} max={127} value={t.velTop} title="vel zone top"
                        onChange={(e) => onTimbreEdit!(i, CombiTimbreEditSub.velTop, Number(e.target.value))} />
                    </span>
                  ) : velZoneLabel(t)}
                </td>
                <td>
                  {prog && onOpenProgram && (
                    <button
                      type="button"
                      className="combi-openprog"
                      title={`inspect ${slotLabelOf(prog)} in the program editor — opens a local copy: the combi keeps playing the stored program, so edits don't reach the synth (needs PROG EDIT + Write)`}
                      onClick={() => onOpenProgram(prog)}
                    >prg</button>
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      </div>
      <p className="dim combi-foot">
        ch = MIDI channel (Gbl = global); st: INT plays, Off mutes, EXT/EX2 drive external gear; arp = arpeggiator assignment.{' '}
        {editLive
          ? 'COMBI EDIT — channel, zones, transpose and arp assign transmit (func 41, TABLE 2 ids 1-8; unverified on hardware).'
          : 'Channel, zones, transpose and arp assign become editable in COMBI EDIT mode (program/pan/volume/status work in both combi modes).'}
      </p>
      {arp && (
        <div className="combi-arp">
          <div className="combi-arp-common">
            <strong>ARP</strong>
            <button
              type="button"
              className={`combi-arptoggle${arp.sw ? ' on' : ''}`}
              disabled={!arpEditable}
              title="arpeggiator on/off (func 41 · 08,01)"
              onClick={() => onArpEdit!('common', CombiArpCommonSub.sw, arp.sw ? 0 : 1)}
            >{arp.sw ? 'on' : 'off'}</button>
            {/* knob order matches the panel's realtime controls: GATE, VELOCITY, LENGTH, TEMPO */}
            {([
              ['gate', CombiArpCommonSub.gateCtl, arp.gateCtl],
              ['vel', CombiArpCommonSub.velCtl, arp.velCtl],
              ['len', CombiArpCommonSub.lenCtl, arp.lenCtl],
            ] as const).map(([label, sub, v]) => (
              <label key={sub} className="combi-slider" title={`${label} realtime-control offset (knob value, -64..63)`}>
                <span className="combi-val">{label}</span>
                <input type="range" min={-64} max={63} value={v} disabled={!arpEditable}
                  onChange={(e) => onArpEdit!('common', sub, Number(e.target.value))} />
                <span className="combi-val">{v > 0 ? `+${v}` : v}</span>
              </label>
            ))}
            <label className="combi-slider" title="arpeggiator tempo BPM">
              <span className="combi-val">tempo</span>
              <input type="range" min={40} max={240} value={arp.tempo} disabled={!arpEditable}
                onChange={(e) => onArpEdit!('common', CombiArpCommonSub.tempo, Number(e.target.value))} />
              <span className="combi-val">{arp.tempo}</span>
            </label>
          </div>
          <div className="combi-arp-units">
            <ArpUnitCard unit="a" u={arp.a} run={arp.runA} assigned={timbres.filter((t) => t.arpAssign === 1).map((t) => `T${t.index + 1}`)}
              editable={arpEditable} onEdit={onArpEdit} onRun={(v) => onArpEdit!('common', CombiArpCommonSub.runA, v)} arpPatches={arpPatches} onOpenArp={onOpenArp} />
            <ArpUnitCard unit="b" u={arp.b} run={arp.runB} assigned={timbres.filter((t) => t.arpAssign === 2).map((t) => `T${t.index + 1}`)}
              editable={arpEditable} onEdit={onArpEdit} onRun={(v) => onArpEdit!('common', CombiArpCommonSub.runB, v)} arpPatches={arpPatches} onOpenArp={onOpenArp} />
          </div>
        </div>
      )}
    </div>
  );
}

function ArpUnitCard({ unit, u, run, assigned, editable, onEdit, onRun, arpPatches, onOpenArp }: {
  unit: 'a' | 'b';
  u: CombiArpUnit;
  run: boolean;
  assigned: string[];
  editable: boolean;
  onEdit?: (group: CombiArpGroup, sub: number, value: number) => void;
  onRun: (value: number) => void;
  arpPatches: Patch[];
  onOpenArp?: (userIndex: number) => void;
}) {
  const uIndex = arpUserIndexFromProgramValue(u.pattern);
  const pat = uIndex != null ? arpPatches.find((p) => p.index === uIndex) : undefined;
  return (
    <div className="combi-arpunit">
      <div className="combi-arpunit-head">
        <strong>ARP {unit.toUpperCase()}</strong>
        <button
          type="button"
          className={`combi-arptoggle${run ? ' on' : ''}`}
          disabled={!editable}
          title={`run arpeggiator ${unit.toUpperCase()} (func 41 · 08,0${unit === 'a' ? '2' : '3'})`}
          onClick={() => onRun(run ? 0 : 1)}
        >{run ? 'run' : 'hold'}</button>
        <span className="dim" title="timbres assigned to this arpeggiator (timbre byte +19, COMBI EDIT)">
          {assigned.length ? `→ ${assigned.join(' ')}` : 'no timbres assigned'}
        </span>
      </div>
      <div className="combi-arpunit-body">
        <label className="combi-arprow">
          <span>pattern</span>
          {editable ? (
            <select
              value={u.pattern}
              onChange={(e) => onEdit!(unit, CombiArpUnitSub.pattern, Number(e.target.value))}
            >
              {u.pattern > 220 && <option value={u.pattern}>{arpProgramValueLabel(u.pattern)} (out of PLAY range)</option>}
              {Array.from({ length: 5 }, (_, i) => <option key={i} value={i}>{`Preset-${i}`}</option>)}
              {Array.from({ length: 216 }, (_, i) => {
                const p = arpPatches.find((x) => x.index === i);
                return <option key={i} value={i + 5}>{`U${String(i).padStart(3, '0')}${p ? ` · ${patchName(p)}` : ''}`}</option>;
              })}
            </select>
          ) : (
            <span>{arpProgramValueLabel(u.pattern)}{pat ? ` · ${patchName(pat)}` : ''}</span>
          )}
          {uIndex != null && onOpenArp && (
            <button
              type="button"
              className="combi-openprog"
              title="inspect this pattern in the Arpeggiator module's grid"
              onClick={() => onOpenArp(uIndex)}
            >grid</button>
          )}
        </label>
        <div className="combi-arprow combi-arpcompact">
          <label>
            <span>res</span>
            {editable ? (
              <select value={u.resolution} onChange={(e) => onEdit!(unit, CombiArpUnitSub.resolution, Number(e.target.value))}>
                {ARP_RESOLUTION_LABELS.map((l, v) => <option key={v} value={v}>{l}</option>)}
              </select>
            ) : <span>{ARP_RESOLUTION_LABELS[u.resolution] ?? u.resolution}</span>}
          </label>
          <label>
            <span>oct</span>
            {editable ? (
              <select value={u.octave} onChange={(e) => onEdit!(unit, CombiArpUnitSub.octave, Number(e.target.value))}>
                {ARP_OCTAVE_LABELS.map((l, v) => <option key={v} value={v}>{l}</option>)}
              </select>
            ) : <span>{ARP_OCTAVE_LABELS[u.octave] ?? u.octave}</span>}
          </label>
          {([
            ['sort', CombiArpUnitSub.sort, u.sort, 'SORT: input notes ascending by pitch'],
            ['latch', CombiArpUnitSub.latch, u.latch, 'LATCH: keep arpeggiating after keys are released'],
            ['sync', CombiArpUnitSub.keySync, u.keySync, 'KEY SYNC: restart the pattern on each new note'],
            ['kbd', CombiArpUnitSub.keyboard, u.keyboard, 'KEYBOARD: played notes sound directly too'],
          ] as const).map(([label, sub, on, title]) => (
            <button
              key={sub}
              type="button"
              className={`combi-arptoggle${on ? ' on' : ''}`}
              disabled={!editable}
              title={title}
              onClick={() => onEdit!(unit, sub, on ? 0 : 1)}
            >{label}</button>
          ))}
        </div>
        <div className="combi-arpinfo dim" title="gate/velocity/swing/zones are COMBI EDIT parameters (TABLE 2) — read-only until probed">
          gate {arpGateLabel(u.gate)} · vel {arpVelocityLabel(u.velocity)} · swing {u.swing > 0 ? `+${u.swing}` : u.swing}
        </div>
      </div>
    </div>
  );
}
