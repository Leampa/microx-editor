/**
 * GLOBAL / MULTI system views for Classic mode — the panel's dedicated GLOBAL and MULTI
 * button screens, transplanted read-only. Reuses the LCD frame: status bar (with a
 * view-only tag), PAGE-/PAGE+ paging, MENU page menu, tab row, EXIT back to PROG.
 */
import { useMemo, useState, type ReactNode } from 'react';
import type { Patch } from '../../core/model';
import { patchName } from '../../core/model';
import type { Library } from '../../core/library';
import { decodeGlobal, FOOT_SW_ASSIGN_NAMES, FOOT_PEDAL_ASSIGN_NAMES } from '../../core/globalView';
import LcdScreen, { type LcdTabItem } from './LcdScreen';
import { GLOBAL_PAGES, MULTI_PAGES, type SystemPage } from './systemPages';

const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
const BANK_LETTERS = ['A', 'B', 'C', 'D', 'E'];
const STATUS_NAMES = ['INT', 'Off', 'BTH', 'EXT', 'EX2'];

function Row({ label, value }: { label: string; value: ReactNode }) {
  return (
    <div className="classic-field" style={{ paddingLeft: 0 }}>
      <span>{label}</span> <span className="classic-fvalue">{value}</span>
    </div>
  );
}

function InventoryNote({ children }: { children: ReactNode }) {
  return <div className="classic-inventory"><span className="classic-note">{children}</span></div>;
}

// --- GLOBAL bodies -----------------------------------------------------------------------------------

function GlobalTabBody({ page, tabId, view }: { page: SystemPage; tabId: string; view: ReturnType<typeof decodeGlobal> | null }) {
  if (!view) return <InventoryNote>No GLOBAL data — load a backup or use Read from synth in the Modern workspace.</InventoryNote>;
  if (page.id === 'g-system') {
    if (tabId === 'basic') {
      return (
        <>
          <Row label="Master Tune" value={<>{view.masterTune > 0 ? '+' : ''}{view.masterTune}ct ({view.masterTuneHz.toFixed(2)}Hz)</>} />
          <Row label="Key Transpose" value={`${view.keyTranspose > 0 ? '+' : ''}${view.keyTranspose}`} />
          <Row label="Velocity Curve" value={`${view.velocityCurve}${view.velocityCurve === 4 ? ' (Normal)' : ''}`} />
          <Row label="Octave Keys" value={view.octaveKeys ? "Prog/Combi/Multi's" : 'OFF'} />
          <Row label="FX SW (IFX/MFX1/MFX2)" value="not in SysEx dump — see panel" />
        </>
      );
    }
    if (tabId === 'pref') {
      return (
        <>
          <Row label="Multi Mode" value={view.multiMode} />
          <Row label="Bank Map / Power On Mode" value="not in SysEx dump" />
          <Row label="Page Menu Style / LCD Contrast" value="not in SysEx dump" />
          <Row label="Memory Protect" value="not in SysEx dump" />
        </>
      );
    }
    return (
      <>
        <Row label="Foot SW Assign" value={FOOT_SW_ASSIGN_NAMES[view.footSwAssign] ?? view.footSwAssign} />
        <Row label="Foot Pedal Assign" value={FOOT_PEDAL_ASSIGN_NAMES[view.footPedalAssign] ?? view.footPedalAssign} />
        <Row label="Foot SW Polarity" value={view.footSwPolarity === '-' ? '(−) KORG Standard' : '(+)'} />
        <Row label="Damper Polarity" value={view.damperPolarity === '-' ? '(−) KORG Standard' : '(+)'} />
      </>
    );
  }
  if (page.id === 'g-midi') {
    return (
      <>
        <Row label="Convert Position" value={view.convertPosition} />
        <InventoryNote>MIDI Channel, Note Receive, MIDI Clock, Local Control and the MIDI filter checkboxes are not in the SysEx dump — see the panel.</InventoryNote>
      </>
    );
  }
  if (page.id === 'g-scale') {
    if (tabId === 'octave') {
      return (
        <div className="classic-field" style={{ paddingLeft: 0, gap: '0.8em', flexWrap: 'wrap' }}>
          {view.userScaleOctave.map((v, i) => (
            <span key={i}>{NOTE_NAMES[i]} <span className="classic-fvalue">{v > 0 ? '+' : ''}{v}</span></span>
          ))}
        </div>
      );
    }
    const nonzero = view.userScaleAllNotes.filter((v) => v !== 0).length;
    return (
      <>
        <Row label="All-notes scale" value={nonzero === 0 ? 'flat (equal)' : `${nonzero} notes detuned`} />
        {nonzero > 0 && (
          <div className="classic-field" style={{ paddingLeft: 0, gap: '0.7em', flexWrap: 'wrap' }}>
            {view.userScaleAllNotes.map((v, i) => v !== 0 && (
              <span key={i}>{NOTE_NAMES[i % 12]}{Math.floor(i / 12) - 1} <span className="classic-fvalue">{v > 0 ? '+' : ''}{v}</span></span>
            ))}
          </div>
        )}
      </>
    );
  }
  if (page.id === 'g-catname') {
    const prog = tabId.startsWith('p');
    const names = prog ? view.programCategoryNames : view.combinationCategoryNames;
    const start = tabId.endsWith('8') ? 8 : 0;
    return (
      <>
        {names.slice(start, start + 8).map((n, i) => (
          <Row key={i} label={`${prog ? 'P' : 'C'}.${String(start + i).padStart(2, '0')}`} value={n} />
        ))}
      </>
    );
  }
  if (page.id === 'g-dkit') {
    return <InventoryNote>Drum kit key assigns live in the drum kit tables — see the drum lane labels in the Modern sequencer module.</InventoryNote>;
  }
  if (page.id === 'g-arp') {
    return <InventoryNote>User arpeggio pattern setup and editing live in the Modern Arpeggiator / arp grid modules.</InventoryNote>;
  }
  return <InventoryNote>Ext.Control knob assigns live in the ext-control table — see the Modern librarian.</InventoryNote>;
}

// --- MULTI bodies ------------------------------------------------------------------------------------

function trackRows(data: Uint8Array, first: number, count: number) {
  const out = [];
  for (let t = first; t < first + count; t++) {
    const b = 128 + t * 28;
    const chanStat = data[b + 2]!;
    out.push({
      track: t + 1,
      progNo: data[b]!, progBank: data[b + 1]!,
      channel: chanStat & 0x1f, status: (chanStat >> 5) & 0x07,
      volume: data[b + 5]!, pan: data[b + 11]!,
      keyTop: data[b + 21]!, keyBottom: data[b + 22]!,
      velTop: data[b + 24]!, velBottom: data[b + 25]!,
      bus: data[b + 16]!,
    });
  }
  return out;
}

function MultiTabBody({ page, tabId, multi, library }: { page: SystemPage; tabId: string; multi: Patch | null; library: Library | null | undefined }) {
  if (!multi) return <InventoryNote>No MULTI data — load a backup with multis or put the synth in MULTI mode.</InventoryNote>;
  const progName = (bank: number, no: number) => {
    const p = library?.patches.find((x) => x.kind === 'program' && x.index === bank * 128 + no);
    return p ? patchName(p) : '';
  };
  if (page.id === 'm-play') {
    if (tabId === 'multi') {
      return (
        <>
          <Row label="Multi" value={patchName(multi)} />
          <Row label="Tempo" value={multi.data[96] ? `♩=${multi.data[96]}` : '—'} />
        </>
      );
    }
    if (tabId === 'extctrl') {
      return <InventoryNote>Ext.Control knob assigns live in the ext-control table — see the Modern librarian.</InventoryNote>;
    }
    const first = tabId === 'prog16' || tabId === 'mix16' ? 8 : 0;
    const rows = trackRows(multi.data, first, 8);
    if (tabId.startsWith('prog')) {
      return (
        <>
          {rows.map((t) => (
            <Row key={t.track} label={`${t.track}:`} value={
              <>{BANK_LETTERS[t.progBank] ?? 'G'}{String(t.progNo).padStart(3, '0')} {progName(t.progBank, t.progNo)} <span style={{ opacity: 0.7 }}>Status:{STATUS_NAMES[t.status] ?? t.status} Ch:{t.channel === 16 ? 'Gbl' : t.channel + 1}</span></>
            } />
          ))}
        </>
      );
    }
    return (
      <>
        {rows.map((t) => (
          <Row key={t.track} label={`${t.track}:`} value={<>Vol <span className="classic-fvalue">{t.volume}</span> Pan <span className="classic-fvalue">{t.pan === 64 ? 'C064' : t.pan < 64 ? `L${64 - t.pan}` : `R${t.pan - 64}`}</span></>} />
        ))}
      </>
    );
  }
  if (page.id === 'm-keyz' || page.id === 'm-velz') {
    if (tabId === 'review') return <InventoryNote>Zone overview grid — read the per-track rows on the Key..8/16 tabs.</InventoryNote>;
    const first = tabId.endsWith('16') ? 8 : 0;
    const rows = trackRows(multi.data, first, 8);
    const keyz = page.id === 'm-keyz';
    if (tabId.startsWith('slp')) {
      return <InventoryNote>{keyz ? 'Key' : 'Velocity'} slope values — see the zone tabs for the active ranges.</InventoryNote>;
    }
    return (
      <>
        {rows.map((t) => (
          <Row key={t.track} label={`${t.track}:`} value={keyz ? `${t.keyBottom} — ${t.keyTop}` : `${t.velBottom} — ${t.velTop}`} />
        ))}
      </>
    );
  }
  if (page.id === 'm-track') {
    const first = tabId.endsWith('16') ? 8 : 0;
    const rows = trackRows(multi.data, first, 8);
    if (tabId.startsWith('midi')) {
      return (
        <>
          {rows.map((t) => (
            <Row key={t.track} label={`${t.track}:`} value={<>Status <span className="classic-fvalue">{STATUS_NAMES[t.status] ?? t.status}</span> Ch <span className="classic-fvalue">{t.channel === 16 ? 'Gbl' : t.channel + 1}</span></>} />
          ))}
        </>
      );
    }
    return <InventoryNote>OSC/Pitch/other track parameters are in the dump; this tab currently summarizes — use the Modern Multi module matrix for the full readout.</InventoryNote>;
  }
  if (page.id === 'm-arp') {
    return <InventoryNote>Arp assignments and scan zones are in the multi dump; arpeggio pattern editing lives in the Modern Arpeggiator modules.</InventoryNote>;
  }
  return <InventoryNote>{page.label} parameters are part of the multi dump but not rendered in this view yet — the Modern Multi module shows the track matrix.</InventoryNote>;
}

// --- the shared frame ---------------------------------------------------------------------------------

export default function SystemView({ system, globalPatch, multi, library, onExit }: {
  system: 'global' | 'multi';
  globalPatch: Patch | null;
  multi: Patch | null;
  library?: Library | null;
  onExit: () => void;
}): ReactNode {
  const pages = system === 'global' ? GLOBAL_PAGES : MULTI_PAGES;
  const prefix = system === 'global' ? 'GLOBAL' : 'MULTI';
  const [pageIndex, setPageIndex] = useState(0);
  const [tabId, setTabId] = useState<string>(pages[0]!.tabs[0]!.id);
  const [tabMemory, setTabMemory] = useState<Record<string, string>>({});
  const [menuOpen, setMenuOpen] = useState(false);

  const page = pages[((pageIndex % pages.length) + pages.length) % pages.length]!;
  const activeTab = tabMemory[page.id] ?? page.tabs[0]!.id;
  void tabId;

  const globalView = useMemo(() => {
    if (system !== 'global' || !globalPatch) return null;
    try {
      return decodeGlobal(globalPatch.data);
    } catch {
      return null;
    }
  }, [system, globalPatch]);

  const gotoPage = (i: number) => {
    setPageIndex(((i % pages.length) + pages.length) % pages.length);
    setMenuOpen(false);
  };

  const tabs: LcdTabItem[] = page.tabs.map((t) => ({
    label: t.label,
    active: t.id === activeTab,
    onSelect: () => { setTabMemory((m) => ({ ...m, [page.id]: t.id })); setTabId(t.id); },
    title: t.title,
  }));

  let body: ReactNode;
  if (menuOpen) {
    body = (
      <>
        <div className="classic-menu-title">{system === 'global' ? 'Global' : 'Multi'} ◆PAGE MENU◆</div>
        <div className="classic-menu-grid">
          {pages.map((p, i) => (
            <button key={p.id} type="button" className={`classic-menu-item${i === pageIndex ? ' active' : ''}`} onClick={() => gotoPage(i)}>
              {p.menuLabel}
            </button>
          ))}
        </div>
        <div style={{ textAlign: 'center', opacity: 0.75, fontWeight: 400, fontSize: '0.85em' }}>view-only — nothing here edits or transmits</div>
        {system === 'global' && <div style={{ textAlign: 'center', opacity: 0.6, fontSize: '0.8em' }}>essential global settings can be edited in Modern → Global</div>}
      </>
    );
  } else if (system === 'global') {
    body = <GlobalTabBody page={page} tabId={activeTab} view={globalView} />;
  } else {
    body = <MultiTabBody page={page} tabId={activeTab} multi={multi} library={library} />;
  }

  return (
    <div className="classic-systemview">
      <LcdScreen
        statusLeft={menuOpen ? `${prefix} ${page.index}:MENU` : `${prefix} ${page.index}:${page.label}`}
        statusTitle={menuOpen ? (system === 'global' ? 'Global' : 'Multi') : page.tabs.find((t) => t.id === activeTab)?.title ?? page.label}
        statusContext=""
        statusRight={<span className="classic-viewonly-tag">view-only</span>}
        tabs={menuOpen ? undefined : tabs}
      >
        {body}
      </LcdScreen>
      <div className="classic-panel">
        <div className="classic-nav-cluster" role="group" aria-label="system view navigation">
          <button type="button" className="classic-corner-btn" onClick={() => gotoPage(pageIndex - 1)} title="previous page">
            <span className="classic-corner-label">PAGE−</span><span className="classic-corner-pill" aria-hidden="true" />
          </button>
          <button type="button" className="classic-corner-btn" onClick={() => gotoPage(pageIndex + 1)} title="next page">
            <span className="classic-corner-label">PAGE+</span><span className="classic-corner-pill" aria-hidden="true" />
          </button>
          <button type="button" className={`classic-corner-btn${menuOpen ? ' active' : ''}`} onClick={() => setMenuOpen((o) => !o)} title="MENU/OK — page menu">
            <span className="classic-corner-label">MENU/OK</span><span className="classic-corner-pill" aria-hidden="true" />
          </button>
          <button type="button" className="classic-corner-btn" onClick={onExit} title="PROG — return to the program pages">
            <span className="classic-corner-label">PROG</span><span className="classic-corner-pill" aria-hidden="true" />
          </button>
          <button type="button" className="classic-corner-btn" onClick={onExit} title="EXIT back to PROG">
            <span className="classic-corner-label">EXIT</span><span className="classic-corner-pill" aria-hidden="true" />
          </button>
          <span className="classic-pagelabel">{page.index}: {page.label}</span>
        </div>
      </div>
    </div>
  );
}
