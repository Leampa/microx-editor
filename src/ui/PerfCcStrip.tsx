/**
 * Live display of the REALTIME CONTROL knob layer.
 *
 * In PLAY mode the microX knobs do not edit the program — they transmit sound-controller
 * CCs that modulate the audible result on top of the stored parameters (observed on
 * hardware: knob 1 = CC 74 cutoff). Because the modulation can cap or scale the audible
 * range, a stored-parameter slider can seem unresponsive while a knob is not at its rest
 * position. This strip makes that hidden layer visible.
 */
const CC_LABELS: [number, string][] = [
  [74, 'cutoff'],
  [71, 'reso/HPF'],
  [79, 'EG int'],
  [73, 'attack'],
  [75, 'decay'],
  [70, 'sustain'],
  [72, 'release'],
  [76, 'LFO spd'],
  [77, 'LFO dep'],
  [78, 'LFO dly'],
];

export default function PerfCcStrip({ cc }: { cc: Record<number, number> }) {
  const active = CC_LABELS.filter(([n]) => cc[n] !== undefined);
  if (active.length === 0) return null;
  return (
    <div className="perfcc" title={
      'Realtime-control knob positions (CC layer). These do not edit the program — ' +
      'they modulate the sound on top of the stored parameters, and can cap the audible ' +
      'range of a slider until the knob returns to rest.'
    }>
      <span className="perfcc-title">PERF CC</span>
      {active.map(([n, label]) => (
        <span key={n} className="perfcc-item">
          <span className="perfcc-label">{label}</span>
          <span className="perfcc-barwrap">
            <span className="perfcc-bar" style={{ width: `${((cc[n] ?? 0) / 127) * 100}%` }} />
          </span>
          <span className="perfcc-val">{cc[n]}</span>
        </span>
      ))}
    </div>
  );
}
