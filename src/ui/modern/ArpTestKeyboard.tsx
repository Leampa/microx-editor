import { useEffect, useState } from 'react';
import { InfoButton } from '../design/InfoButton';

const NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
const label = (n: number) => `${NAMES[n % 12]}${Math.floor(n / 12) - 1}`;

export interface NoteActivity { velocity: number; channel: number; at: number }

interface KeyInfo {
  note: number;
  black: boolean;
  whiteIndex: number;
  blackBoundary?: number;
}

function twoOctaveKeys(start: number): KeyInfo[] {
  const keys: KeyInfo[] = [];
  let whiteIndex = 0;
  for (let i = 0; i <= 24; i += 1) { // C-to-C inclusive: two visual octaves
    const note = start + i;
    const black = NAMES[note % 12]!.includes('#');
    if (black) keys.push({ note, black, whiteIndex, blackBoundary: whiteIndex });
    else {
      keys.push({ note, black, whiteIndex });
      whiteIndex += 1;
    }
  }
  return keys;
}

/** Piano-style MIDI keyboard for hands-free arpeggiator validation. */
export interface ArpScanZone {
  bottomKey: number;
  topKey: number;
  bottomVelocity: number;
  topVelocity: number;
}

export type ArpScanZoneKey = keyof ArpScanZone;

export default function ArpTestKeyboard({ onSendNote, incoming, arpOn, arpLatch, onToggleArp, onToggleArpLatch, onRestartArp, onWebNotesChange, zone, onZoneChange }: {
  onSendNote: (note: number, on: boolean, velocity?: number) => void;
  incoming: Record<number, NoteActivity>;
  arpOn?: boolean;
  arpLatch?: boolean;
  onToggleArp?: () => void;
  onToggleArpLatch?: () => void;
  onRestartArp?: () => void;
  onWebNotesChange?: (notes: number[]) => void;
  zone?: ArpScanZone;
  onZoneChange?: (key: ArpScanZoneKey, value: number) => void;
}) {
  const [active, setActive] = useState<Set<number>>(new Set());
  const [velocity, setVelocity] = useState(100);
  const [start, setStart] = useState(48); // C3 initially
  const [keyLatch, setKeyLatch] = useState(true);
  useEffect(() => {
    onWebNotesChange?.([...active]);
  }, [active, onWebNotesChange]);
  const setNote = (note: number, on: boolean) => {
    onSendNote(note, on, velocity);
    setActive((old) => {
      const next = new Set(old);
      if (on) next.add(note); else next.delete(note);
      return next;
    });
  };
  const toggle = (note: number) => setNote(note, !active.has(note));
  const allOff = () => {
    for (const n of active) onSendNote(n, false, velocity);
    setActive(new Set());
  };
  const chord = (notes: number[]) => {
    allOff();
    // slight stagger is often clearer for arp pickup than messages in the exact same tick
    notes.forEach((n, i) => setTimeout(() => setNote(n, true), i * 12));
  };
  const press = (note: number) => {
    if (keyLatch) toggle(note);
    else setNote(note, true);
  };
  const release = (note: number) => {
    if (!keyLatch && active.has(note)) setNote(note, false);
  };

  const keys = twoOctaveKeys(start);
  const whiteCount = keys.filter((k) => !k.black).length;
  const unit = 100 / whiteCount;
  const inScanZone = (n: number) => !zone || (n >= zone.bottomKey && n <= zone.topKey);
  const keyClass = (n: number, black: boolean) => {
    const web = active.has(n), midiIn = !!incoming[n];
    return `piano-key ${black ? 'black' : 'white'}${web ? ' web' : ''}${midiIn ? ' in' : ''}${web && midiIn ? ' both' : ''}${zone ? (inScanZone(n) ? ' zone-in' : ' zone-out') : ''}`;
  };
  const keyTitle = (n: number) => `${label(n)} MIDI ${n}${incoming[n] ? ` · in vel ${incoming[n]!.velocity}` : ''}${zone ? (inScanZone(n) ? ' · inside arp scan zone' : ' · outside scan zone: plays directly') : ''}`;

  const clampInt = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, Math.round(v)));
  const setZone = (key: ArpScanZoneKey, value: number) => {
    if (!zone || !onZoneChange) return;
    let v = key.startsWith('bottom') ? clampInt(value, key === 'bottomKey' ? 0 : 1, 127) : clampInt(value, key === 'topKey' ? 0 : 1, 127);
    if (key === 'bottomKey') v = Math.min(v, zone.topKey);
    if (key === 'topKey') v = Math.max(v, zone.bottomKey);
    if (key === 'bottomVelocity') v = Math.min(v, zone.topVelocity);
    if (key === 'topVelocity') v = Math.max(v, zone.bottomVelocity);
    onZoneChange(key, v);
  };
  const setFullZone = () => {
    onZoneChange?.('bottomKey', 0);
    onZoneChange?.('topKey', 127);
    onZoneChange?.('bottomVelocity', 1);
    onZoneChange?.('topVelocity', 127);
  };
  const setSplitZone = () => {
    // Manual example: B3 and below drive the arp, C4 and above remain playable directly.
    onZoneChange?.('bottomKey', 0);
    onZoneChange?.('topKey', 59);
    onZoneChange?.('bottomVelocity', 1);
    onZoneChange?.('topVelocity', 127);
  };

  return (
    <div className="arp-testkeys piano-testkeys">
      <div className="arp-testbar">
        <strong>test keyboard</strong>
        <InfoButton>
          Piano-style note transmitter. Blue notes are held by the web; green notes arrive from MIDI in; orange means both.
          With key latch on, click toggles notes. With key latch off, notes are momentary while pressed. ARP and ARP LATCH
          edit the real program parameters through the normal bidirectional sync path.
        </InfoButton>
        <label>vel <input type="number" min={1} max={127} value={velocity} onChange={(e) => setVelocity(Math.max(1, Math.min(127, Number(e.target.value) || 100)))} /></label>
        <button type="button" onClick={() => setStart((x) => Math.max(24, x - 12))}>oct−</button>
        <button type="button" onClick={() => setStart((x) => Math.min(84, x + 12))}>oct+</button>
        <button type="button" className={keyLatch ? 'on' : ''} onClick={() => { if (keyLatch) allOff(); setKeyLatch(!keyLatch); }}>key latch</button>
        {onToggleArp && <button type="button" className={arpOn ? 'on arp' : 'arp'} onClick={onToggleArp}>arp</button>}
        {onToggleArpLatch && <button type="button" className={arpLatch ? 'on arp' : 'arp'} onClick={onToggleArpLatch}>arp latch</button>}
        {onRestartArp && <button type="button" className="arp" onClick={onRestartArp} title="Turn ARP off and back on. Useful after structural tone-cell edits or when LATCH is keeping an old trigger alive.">restart arp</button>}
        <button type="button" onClick={() => chord([60, 64, 67])}>C chord</button>
        <button type="button" onClick={() => chord([60, 62, 64, 65, 67, 69, 71])}>scale</button>
        <button type="button" onClick={allOff}>all off</button>
      </div>
      {zone && (
        <div className="arp-zonebar">
          <strong>scan zone</strong>
          <label>key low <input type="number" min={0} max={127} value={zone.bottomKey} onChange={(e) => setZone('bottomKey', Number(e.target.value))} /><span>{label(zone.bottomKey)}</span></label>
          <label>key high <input type="number" min={0} max={127} value={zone.topKey} onChange={(e) => setZone('topKey', Number(e.target.value))} /><span>{label(zone.topKey)}</span></label>
          <label>vel low <input type="number" min={1} max={127} value={zone.bottomVelocity} onChange={(e) => setZone('bottomVelocity', Number(e.target.value))} /></label>
          <label>vel high <input type="number" min={1} max={127} value={zone.topVelocity} onChange={(e) => setZone('topVelocity', Number(e.target.value))} /></label>
          <button type="button" onClick={setFullZone}>full</button>
          <button type="button" onClick={setSplitZone}>split B3/C4</button>
          <span className="arp-zonenote">inside = arp trigger · outside = direct notes</span>
        </div>
      )}
      <div className="arp-keylegend"><span className="web">web input</span><span className="in">MIDI in / arp out</span><span className="both">both</span>{zone && <span className="zoneout">outside scan zone</span>}</div>
      <div className="piano" style={{ ['--white-unit' as string]: `${unit}%` }}>
        {keys.filter((k) => !k.black).map((k) => (
          <button
            type="button"
            key={k.note}
            className={keyClass(k.note, false)}
            style={{ left: `${k.whiteIndex * unit}%`, width: `${unit}%` }}
            onPointerDown={(e) => { e.preventDefault(); press(k.note); }}
            onPointerUp={() => release(k.note)}
            onPointerLeave={() => release(k.note)}
            onPointerCancel={() => release(k.note)}
            title={keyTitle(k.note)}
          ><span>{label(k.note)}</span></button>
        ))}
        {keys.filter((k) => k.black).map((k) => (
          <button
            type="button"
            key={k.note}
            className={keyClass(k.note, true)}
            style={{ left: `${((k.blackBoundary ?? 1) - 0.31) * unit}%`, width: `${0.62 * unit}%` }}
            onPointerDown={(e) => { e.preventDefault(); press(k.note); }}
            onPointerUp={() => release(k.note)}
            onPointerLeave={() => release(k.note)}
            onPointerCancel={() => release(k.note)}
            title={keyTitle(k.note)}
          ><span>{label(k.note)}</span></button>
        ))}
      </div>
    </div>
  );
}
