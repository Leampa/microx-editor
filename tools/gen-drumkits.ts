/**
 * Regenerates src/core/drumkits.ts (factory drum kit note maps + sample names).
 *
 * Inputs:
 *   1. Drum sample names — extracted once from the Korg microX Voice Name List
 *      PDF (drumsample # → name, pages 36–38 of microX_VNL.pdf):
 *        python3 - <<'PY'
 *        from pypdf import PdfReader
 *        import re, json
 *        r = PdfReader('microX_VNL.pdf')
 *        names = {}
 *        for i in (36, 37, 38):
 *            for col in (r.pages[i].extract_text() or '').split('# Name'):
 *                prev = None
 *                for l in col.split('\n'):
 *                    m = re.match(r'\s*(\d{1,3})\s+(\S.*)$', l)
 *                    if m and (prev is None or int(m.group(1)) == prev + 1):
 *                        names[int(m.group(1))] = m.group(2).strip()
 *                        prev = int(m.group(1))
 *        json.dump({str(k): v for k, v in sorted(names.items())}, open('drumsample_names.json', 'w'))
 *        PY
 *   2. A microX all-kits dump (fn 0x52, header "0,0,0") — e.g. captures/microx-backup-web.syx.
 *
 * Usage: npx tsx tools/gen-drumkits.ts <backup.syx> <drumsample_names.json> [out.ts]
 *        (defaults: captures/microx-backup-web.syx  drumsample_names.json  src/core/drumkits.ts)
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { splitSyx, parseDump } from '../src/core/sysex';

const [syxPath = 'captures/microx-backup-web.syx', namesPath = 'drumsample_names.json', outPath = 'src/core/drumkits.ts'] = process.argv.slice(2);
const names: Record<string, string> = JSON.parse(readFileSync(namesPath, 'utf8'));

let kitData: Uint8Array | null = null;
for (const m of splitSyx(new Uint8Array(readFileSync(syxPath)))) {
  let d;
  try { d = parseDump(m); } catch { continue; }
  if (d.kind === 'drumkit') kitData = d.data;
}
if (!kitData) throw new Error(`no drumkit dump in ${syxPath}`);

// TABLE 7 (X50/microX MIDI imp): kit = 16B name + 128 keys × 32B.
// key block: +2/+3 HI SAMPLE NO (MSB/LSB), +14/+15 LOW SAMPLE NO,
// +28 EXCLUSIVE GROUP, +29 bit2 RECEIVE NOTE ON.
const KIT_SIZE = 4112;
const kits: { no: number; name: string; rows: [number, string, number, string?][] }[] = [];
const label = (v: number) => names[String(v)] ?? `#${v}`;
for (let k = 0; k < Math.min(32, Math.floor(kitData.length / KIT_SIZE)); k++) {
  const base = k * KIT_SIZE;
  const name = [...kitData.slice(base, base + 16)].map((b) => (b >= 32 && b < 127 ? String.fromCharCode(b) : ' ')).join('').trim();
  const rows: [number, string, number, string?][] = [];
  for (let key = 0; key < 128; key++) {
    const kb = base + 16 + key * 32;
    const hi = (kitData[kb + 2]! << 7) | kitData[kb + 3]!;
    const lo = (kitData[kb + 14]! << 7) | kitData[kb + 15]!;
    const grp = kitData[kb + 28]!;
    if (hi === 0 || (kitData[kb + 29]! & 0x04) === 0) continue;
    rows.push([key, label(hi), grp, ...(lo && lo !== hi ? [label(lo)] : [])] as [number, string, number, string?]);
  }
  kits.push({ no: k, name, rows });
}

let out = `// Generated from the Korg microX Voice Name List (drum sample names) + a real
// microX all-kits dump (per-key sample/group assignment). Factory kits are ROM
// data — regenerate with tools/gen-drumkits.ts only if the table ever needs a
// refresh.
//
// rows[] holds only keys with an assigned HIGH sample and RECEIVE NOTE ON
// enabled, sorted by note ascending. grp = exclusive (choke) group, 0 = none.
// Optional 4th element = LOW (velocity-layered) sample name when different.

export interface DrumKit {
  no: number;
  name: string;
  rows: readonly (readonly [number, string, number, string?])[];
}

export const DRUM_KITS: readonly DrumKit[] = [
`;
for (const k of kits) {
  out += `  { no: ${k.no}, name: ${JSON.stringify(k.name)}, rows: [\n`;
  for (const r of k.rows) out += `    [${r.map((x) => JSON.stringify(x)).join(',')}],\n`;
  out += `  ] },\n`;
}
out += `];

/** Resolved drum-map rows for a lane/grid: note + display label + choke group. */
export interface DrumMapRow {
  note: number;
  label: string;
  low?: string;
  grp: number;
}

export function drumKitRows(kitNo: number | null | undefined): DrumMapRow[] {
  const kit = DRUM_KITS.find((k) => k.no === kitNo);
  if (!kit) return [];
  return kit.rows.map((r) => ({ note: r[0], label: r[1], grp: r[2], low: r[3] }));
}

export function drumKitName(kitNo: number | null | undefined): string | null {
  return DRUM_KITS.find((k) => k.no === kitNo)?.name ?? null;
}
`;
writeFileSync(outPath, out);
console.log(`${outPath}: ${out.length} bytes, ${kits.reduce((a, k) => a + k.rows.length, 0)} rows across ${kits.length} kits`);
