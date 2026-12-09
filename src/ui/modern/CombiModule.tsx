/**
 * Combination module — the dead-screen unit's combi display: one row per timbre with
 * its program, channel, status, mix levels and zones. Program/pan/volume/status are
 * live-editable (func 41, TABLE 5) when the synth is confirmed in a combi mode; the
 * rest of the timbre fields are read-only until COMBI EDIT coverage is verified.
 */
import { useMemo } from 'react';
import type { Patch } from '../../core/model';
import { patchName } from '../../core/model';
import type { Library } from '../../core/library';
import { slotLabelOf } from '../../core/library';
import {
  bankProgramValue, combiTimbres, CombiTimbreSub, keyZoneLabel, panLabel,
  timbreChannelLabel, timbreProgramRef, transposeLabel, velZoneLabel, TIMBRE_STATUS,
} from '../../core/combi';

export interface CombiModuleProps {
  /** the synth's current-combination edit buffer (null when not in a combi mode / not dumped yet) */
  combi: Patch | null;
  library: Library | null;
  /** true when the synth is confirmed in COMBI PLAY/EDIT — edits transmit as func 41 */
  live: boolean;
  onTimbreEdit?: (timbre: number, sub: number, value: number) => void;
  onOpenProgram?: (p: Patch) => void;
}

const BANKS = 'ABCDE';

export default function CombiModule({ combi, library, live, onTimbreEdit, onOpenProgram }: CombiModuleProps) {
  const timbres = useMemo(() => (combi ? combiTimbres(combi.data) : []), [combi]);
  const programs = useMemo(
    () => library?.patches.filter((p) => p.kind === 'program' && p.index != null).sort((a, b) => a.index! - b.index!) ?? [],
    [library],
  );
  const programAt = (bank: number, no: number) =>
    bank <= 4 ? programs.find((p) => p.index === bank * 128 + no) : undefined;
  const editable = live && !!onTimbreEdit;

  if (!combi) {
    return <p className="dim">No combination loaded — press COMBI on the panel (or send one from the librarian) and the 8 timbres appear here.</p>;
  }

  return (
    <div className="combi-module">
      <div className="combi-head">
        <strong className="combi-name">{patchName(combi)}</strong>
        <span className={live ? 'arp-match ok' : 'dim'}>
          {live ? 'live — program/pan/volume/status edits transmit (RAM)' : 'read-only — synth is not in a combi mode'}
        </span>
      </div>
      <table className="combi-table">
        <thead>
          <tr>
            <th></th><th>program</th><th>ch</th><th>st</th><th>vol</th><th>pan</th><th>trnsp</th><th>key zone</th><th>vel zone</th><th></th>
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
                <td className="dim">{timbreChannelLabel(t.channel)}</td>
                <td>
                  {editable ? (
                    <select value={t.status} onChange={(e) => onTimbreEdit!(i, CombiTimbreSub.status, Number(e.target.value))}>
                      {TIMBRE_STATUS.map((s, v) => <option key={v} value={v}>{s}</option>)}
                    </select>
                  ) : TIMBRE_STATUS[t.status] ?? t.status}
                </td>
                <td className="combi-num">
                  {editable ? (
                    <span className="combi-slider">
                      <input type="range" min={0} max={127} value={t.volume} onChange={(e) => onTimbreEdit!(i, CombiTimbreSub.volume, Number(e.target.value))} />
                      <span className="combi-val">{t.volume}</span>
                    </span>
                  ) : t.volume}
                </td>
                <td className="combi-num">
                  {editable ? (
                    <span className="combi-slider">
                      <input type="range" min={0} max={127} value={t.pan} onChange={(e) => onTimbreEdit!(i, CombiTimbreSub.pan, Number(e.target.value))} />
                      <span className="combi-val">{panLabel(t.pan)}</span>
                    </span>
                  ) : panLabel(t.pan)}
                </td>
                <td className="dim">{transposeLabel(t.transpose)}</td>
                <td className="dim">{keyZoneLabel(t)}</td>
                <td className="dim">{velZoneLabel(t)}</td>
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
      <p className="dim combi-foot">
        ch = MIDI channel (Gbl = global); st: INT plays, Off mutes, EXT/EX2 drive external gear.
        Channel, zones, transpose and sends need COMBI EDIT parameters — read-only until verified on hardware.
      </p>
    </div>
  );
}
