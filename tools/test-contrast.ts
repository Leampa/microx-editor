/**
 * WCAG contrast audit for the theme tokens.
 *
 * Parses src/ui/design/tokens.css per [data-theme] block, resolves var() and
 * the simple color-mix(in srgb, A, B NN%) derivations used for the text-safe
 * accent inks, and asserts a >= 4.5:1 ratio for text-bearing colors on both
 * panel surfaces.
 */
import { readFileSync } from 'node:fs';

let failures = 0;
function ok(cond: boolean, label: string): void {
  if (cond) console.log(`  ok  ${label}`);
  else {
    failures++;
    console.log(`  FAIL  ${label}`);
  }
}

type Rgb = [number, number, number];

function parseHex(hex: string): Rgb {
  const h = hex.replace('#', '');
  const full = h.length === 3 ? h.split('').map((c) => c + c).join('') : h;
  return [0, 2, 4].map((i) => parseInt(full.slice(i, i + 2), 16)) as Rgb;
}

function luminance([r, g, b]: Rgb): number {
  const f = (x: number) => {
    const s = x / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
}

function ratio(a: Rgb, b: Rgb): number {
  const [la, lb] = [luminance(a), luminance(b)];
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

function mix(a: Rgb, b: Rgb, t: number): Rgb {
  return a.map((x, i) => Math.round(x + (b[i] - x) * t)) as Rgb;
}

function resolveColor(expr: string, vars: Map<string, string>, depth = 0): Rgb | null {
  if (depth > 6) return null;
  const e = expr.trim();
  if (/^#[0-9a-fA-F]{3,6}$/.test(e)) return parseHex(e);
  const varMatch = /^var\(\s*(--[\w-]+)\s*(?:,.*)?\)$/.exec(e);
  if (varMatch) {
    const v = vars.get(varMatch[1]);
    return v ? resolveColor(v, vars, depth + 1) : null;
  }
  const mixMatch = /^color-mix\(\s*in srgb\s*,\s*(.+?)\s*,\s*(.+?)\s+([\d.]+)%\s*\)$/.exec(e);
  if (mixMatch) {
    const a = resolveColor(mixMatch[1], vars, depth + 1);
    const b = resolveColor(mixMatch[2], vars, depth + 1);
    if (a && b) return mix(a, b, parseFloat(mixMatch[3]) / 100);
  }
  return null;
}

const css = readFileSync(new URL('../src/ui/design/tokens.css', import.meta.url), 'utf8');
const blocks = [...css.matchAll(/\[data-theme='([\w-]+)'\]\s*\{([^}]*)\}/g)];
ok(blocks.length === 3, `found 3 theme blocks (got ${blocks.length})`);

console.log('contrast ratios (text-bearing tokens on panel surfaces, floor 4.5:1)');
for (const [, theme, body] of blocks) {
  const vars = new Map<string, string>();
  for (const m of body.matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)) vars.set(m[1], m[2].trim());
  const panel = resolveColor('var(--mx-panel)', vars);
  const panel2 = resolveColor('var(--mx-panel-2)', vars);
  console.log(`\n${theme}`);
  ok(!!panel && !!panel2, 'panel surfaces resolve');
  if (!panel || !panel2) continue;
  for (const token of ['--mx-text', '--mx-dim', '--mx-accent-text', '--mx-accent2-text', '--mx-danger', '--mx-ok']) {
    const ink = resolveColor(`var(${token})`, vars);
    if (!ink) {
      ok(false, `${token} resolves`);
      continue;
    }
    const r1 = ratio(ink, panel);
    const r2 = ratio(ink, panel2);
    const worst = Math.min(r1, r2);
    ok(worst >= 4.5, `${token}: ${r1.toFixed(2)} on panel, ${r2.toFixed(2)} on panel-2`);
  }
}

if (failures) {
  console.log(`\n${failures} contrast check(s) failed`);
  process.exit(1);
}
console.log('\nall contrast checks passed');
