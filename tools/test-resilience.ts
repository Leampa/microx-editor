/**
 * Offline validation of storage and import hardening.
 * Run: npx tsx tools/test-resilience.ts
 */
import { parseSlots } from '../src/ui/seq/types';
import { clearWorkspaceStorage, importWorkspaceText } from '../src/ui/shell/profile';

let failures = 0;
function check(name: string, cond: boolean, detail = '') {
  if (cond) console.log(`  ok  ${name}`);
  else { console.log(`FAIL  ${name} ${detail}`); failures++; }
}

class MemoryStorage {
  private data = new Map<string, string>();
  get length() { return this.data.size; }
  key(index: number) { return [...this.data.keys()][index] ?? null; }
  getItem(key: string) { return this.data.get(key) ?? null; }
  setItem(key: string, value: string) { this.data.set(key, String(value)); }
  removeItem(key: string) { this.data.delete(key); }
  clear() { this.data.clear(); }
}
const storage = new MemoryStorage();
(globalThis as unknown as { localStorage: MemoryStorage }).localStorage = storage;
const resetStorage = () => storage.clear();
const workspaceFile = (keys: Record<string, unknown>, kind = 'patch7a-workspace') => JSON.stringify({ app: 'patch7a', kind, v: 2, keys });

console.log('parseSlots');
check('null input → empty object', Object.keys(parseSlots(null)).length === 0);
check('numeric document → empty object', Object.keys(parseSlots('5')).length === 0);
check('array document → empty object', Object.keys(parseSlots('[]')).length === 0);
check('non-string values ignored', Object.keys(parseSlots('{"a":5}')).length === 0);
check('valid string entries survive', parseSlots('{"a":"x"}').a === 'x');
const protoParsed = parseSlots('{"__proto__":"x","a":"y"}');
check('__proto__ ignored, ordinary entries survive', !Object.prototype.hasOwnProperty.call(protoParsed, '__proto__') && protoParsed.a === 'y');
check('invalid JSON → empty object', Object.keys(parseSlots('{broken')).length === 0);
check('mixed valid entries survive', parseSlots('{"a":"x","b":"y"}').b === 'y');

console.log('importWorkspaceText');
resetStorage();
const valid = importWorkspaceText(workspaceFile({
  'minix-sync:favorites': '[]',
  'minix-sync:seq': '{"length":16}',
  'minix-sync:seq-slots': '{"a":"x"}',
}));
check('valid workspace restores all keys', valid?.restored === 3 && valid.skipped === 0, JSON.stringify(valid));
check('valid workspace writes values', storage.getItem('minix-sync:favorites') === '[]' && storage.getItem('minix-sync:seq-slots') === '{"a":"x"}');

resetStorage();
const legacy = importWorkspaceText(workspaceFile({ 'minix-sync:favorites': '[]' }, 'profile'));
check('legacy profile kind accepted', legacy?.restored === 1 && legacy.skipped === 0, JSON.stringify(legacy));

resetStorage();
const nonString = importWorkspaceText(workspaceFile({ 'minix-sync:favorites': 5 }));
check('non-string value skipped', nonString?.restored === 0 && nonString.skipped === 1 && storage.getItem('minix-sync:favorites') === null, JSON.stringify(nonString));

resetStorage();
const nonJson = importWorkspaceText(workspaceFile({ 'minix-sync:favorites': 'not-json' }));
check('non-JSON value skipped', nonJson?.restored === 0 && nonJson.skipped === 1 && storage.getItem('minix-sync:favorites') === null, JSON.stringify(nonJson));

resetStorage();
const nullSlots = importWorkspaceText(workspaceFile({ 'minix-sync:seq-slots': 'null' }));
check('slots value null skipped', nullSlots?.restored === 0 && nullSlots.skipped === 1 && storage.getItem('minix-sync:seq-slots') === null, JSON.stringify(nullSlots));

resetStorage();
const oversized = importWorkspaceText(workspaceFile({ 'minix-sync:favorites': `"${'x'.repeat(2_000_000)}"` }));
check('oversized value skipped', oversized?.restored === 0 && oversized.skipped === 1 && storage.getItem('minix-sync:favorites') === null, JSON.stringify(oversized));

check('malformed file → null', importWorkspaceText('{broken') === null);
check('wrong kind → null', importWorkspaceText(workspaceFile({}, 'something-else')) === null);

console.log('clearWorkspaceStorage');
resetStorage();
storage.setItem('minix-sync:favorites', '[]');
storage.setItem('microx-editor:theme', '{}');
storage.setItem('modern-v2', '{}');
storage.setItem('unrelated', 'keep');
storage.setItem('minix-syncx:not-owned', 'keep');
clearWorkspaceStorage();
check('app-owned keys removed', storage.getItem('minix-sync:favorites') === null && storage.getItem('microx-editor:theme') === null && storage.getItem('modern-v2') === null);
check('foreign keys preserved', storage.getItem('unrelated') === 'keep' && storage.getItem('minix-syncx:not-owned') === 'keep');

console.log(failures ? `\n${failures} FAILURES` : '\nall resilience checks passed');
process.exit(failures ? 1 : 0);
