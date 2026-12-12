/**
 * MULTI viewer — view-only by design: MULTI editing on the hardware requires MULTI mode,
 * and forcing mode changes is against the product rules. Renders the 16-track matrix from
 * a library multi (or the live current-multi mirror when the app has one).
 */
import { useMemo, useState, type ReactNode } from 'react';
import type { Patch } from '../../core/model';
import type { Library } from '../../core/library';
import { patchName } from '../../core/model';
import { ViewOnlyPill } from './GlobalModule';

const TRACK_BASE = 128;
const TRACK_STRIDE = 28;
const BANK_LETTERS = ['A', 'B', 'C', 'D', 'E'];
const STATUS_NAMES = ['INT', 'Off', 'BTH', 'EXT', 'EX2'];

interface TrackRow {
  track: number;
  progNo: number;
  progBank: number;
  channel: number;
  status: number;
  volume: number;
  pan: number;
  keyBottom: number;
  keyTop: number;
  velBottom: number;
  velTop: number;
  bus: number;
}

function readTrack(data: Uint8Array, t: number): TrackRow {
  const b = TRACK_BASE + t * TRACK_STRIDE;
  const chanStat = data[b + 2]!;
  return {
    track: t + 1,
    progNo: data[b]!,
    progBank: data[b + 1]!,
    channel: chanStat & 0x1f,
    status: (chanStat >> 5) & 0x07,
    volume: data[b + 5]!,
    pan: data[b + 11]!,
    keyBottom: data[b + 22]!,
    keyTop: data[b + 21]!,
    velBottom: data[b + 25]!,
    velTop: data[b + 24]!,
    bus: data[b + 16]!,
  };
}

function panLabel(pan: number): string {
  if (pan === 0) return 'RND';
  if (pan === 64) return 'C';
  return pan < 64 ? `L${64 - pan}` : `R${pan - 64}`;
}

export default function MultiModule({ library, liveMulti }: {
  library: Library | null;
  liveMulti?: Patch | null;
}): ReactNode {
  const multis = useMemo(() => library?.patches.filter((p) => p.kind === 'multi' && p.index != null) ?? [], [library]);
  const [picked, setPicked] = useState<number | 'live' | null>(null);
  // the library often arrives after first render — default to the first library multi
  // (or the live mirror) instead of trapping the initial empty state in useState
  const selected = picked ?? (liveMulti ? 'live' : multis[0]?.index ?? 'live');
  const multi = selected === 'live'
    ? liveMulti ?? multis.find((p) => p.index != null) ?? null
    : multis.find((p) => p.index === selected) ?? liveMulti ?? null;

  const tracks = useMemo(() => multi ? Array.from({ length: 16 }, (_, t) => readTrack(multi.data, t)) : [], [multi]);
  const programs = useMemo(() => library?.patches.filter((p) => p.kind === 'program' && p.index != null) ?? [], [library]);
  const progName = (bank: number, no: number) => {
    const p = programs.find((x) => x.index === bank * 128 + no);
    return p ? patchName(p) : null;
  };
  const tempo = multi ? multi.data[96]! : null;

  return (
    <div className="multi-module">
      <div className="gv-toolbar">
        <ViewOnlyPill what="MULTI" />
        {multis.length > 0 && (
          <select value={selected === 'live' ? 'live' : String(selected)} onChange={(e) => setPicked(e.target.value === 'live' ? 'live' : Number(e.target.value))}>
            {liveMulti && <option value="live">live · {patchName(liveMulti)}</option>}
            {multis.map((p) => <option key={p.index} value={String(p.index)}>{String(p.index).padStart(3, '0')}: {patchName(p)}</option>)}
          </select>
        )}
      </div>
      {!multi && <p className="dim">No multi data yet — load a backup .syx with multis in the librarian, or put the synth in MULTI mode.</p>}
      {multi && (
        <>
          <div className="multi-head">
            <span className="multi-name">{patchName(multi)}</span>
            {tempo != null && tempo > 0 && <span className="dim">tempo {tempo}</span>}
          </div>
          <div className="combi-table-wrap">
            <table className="combi-table multi-table">
              <thead>
                <tr><th>trk</th><th>program</th><th>ch</th><th>status</th><th>vol</th><th>pan</th><th>keys</th><th>vel</th><th>bus</th></tr>
              </thead>
              <tbody>
                {tracks.map((t) => {
                  const name = progName(t.progBank, t.progNo);
                  const bankLetter = BANK_LETTERS[t.progBank] ?? `G${t.progBank}`;
                  return (
                    <tr key={t.track} className={t.status === 1 ? 'dim' : ''}>
                      <td>{t.track}</td>
                      <td>{bankLetter}{String(t.progNo).padStart(3, '0')}{name ? ` ${name}` : ''}</td>
                      <td>{t.channel === 16 ? 'Gbl' : t.channel + 1}</td>
                      <td>{STATUS_NAMES[t.status] ?? t.status}</td>
                      <td>{t.volume}</td>
                      <td>{panLabel(t.pan)}</td>
                      <td>{t.keyBottom}–{t.keyTop}</td>
                      <td>{t.velBottom}–{t.velTop}</td>
                      <td>{t.bus === 1 ? 'L/R' : t.bus === 2 ? 'IFX' : t.bus === 0 ? 'DKit' : t.bus}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </>
      )}
    </div>
  );
}
