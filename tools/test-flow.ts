/** Offline validation of first-run/demo/session flow decisions. Run: npx tsx tools/test-flow.ts */
import {
  reconnectPlan,
  autosaveAllowed, canEnterDemo, createToastDeduper, hasDemoDeepLink,
  sessionRestoreVisible, shouldAutoConnect,
} from '../src/ui/shell/flow';

let failures = 0;
function check(name: string, cond: boolean, detail = '') {
  if (cond) console.log(`  ok  ${name}`);
  else { console.log(`FAIL  ${name} ${detail}`); failures++; }
}

console.log('demo deep links and auto-connect');
check('?demo=1 is a demo deep link', hasDemoDeepLink('?demo=1', ''));
check('#demo is a demo deep link', hasDemoDeepLink('', '#demo'));
check('ordinary URL is not a demo deep link', !hasDemoDeepLink('?x=1', '#main'));
check('granted permission auto-connects normally', shouldAutoConnect({ autoConnect: true, permission: 'granted', search: '', hash: '' }));
check('demo deep link suppresses auto-connect', !shouldAutoConnect({ autoConnect: true, permission: 'granted', search: '?demo=1', hash: '' }));
check('hash demo suppresses auto-connect', !shouldAutoConnect({ autoConnect: true, permission: 'granted', search: '', hash: '#demo' }));
check('pref off suppresses auto-connect', !shouldAutoConnect({ autoConnect: false, permission: 'granted', search: '', hash: '' }));
check('prompt permission does not auto-connect', !shouldAutoConnect({ autoConnect: true, permission: 'prompt', search: '', hash: '' }));

console.log('demo entry predicate');
check('offline idle app may enter demo', canEnterDemo({ demoActive: false, connected: false, connecting: false }));
check('demo not allowed with synth connected', !canEnterDemo({ demoActive: false, connected: true, connecting: false }));
check('demo not allowed while connecting', !canEnterDemo({ demoActive: false, connected: false, connecting: true }));
check('demo entry is idempotent', !canEnterDemo({ demoActive: true, connected: false, connecting: false }));

console.log('error toast dedupe');
{
  let t = 0;
  const allow = createToastDeduper(() => t);
  check('first error toast allowed', allow('send failed'));
  check('same error inside 4s suppressed', !allow('send failed'));
  t = 4100;
  check('same error after 4s allowed again', allow('send failed'));
  t = 4300;
  check('different error inside 1s global window suppressed', !allow('other failure'));
  t = 5400;
  check('different error after 1s allowed', allow('other failure'));
}

console.log('session restore visibility');
check('dirty undisclosed snapshot visible without editor', sessionRestoreVisible({ dirty: true, dismissed: false, restored: false }));
check('dirty snapshot remains visible with editor open', sessionRestoreVisible({ dirty: true, dismissed: false, restored: false, editorOpen: true }));
check('dismissed snapshot hidden', !sessionRestoreVisible({ dirty: true, dismissed: true, restored: false }));
check('restored snapshot hidden', !sessionRestoreVisible({ dirty: true, dismissed: false, restored: true }));
check('clean snapshot hidden', !sessionRestoreVisible({ dirty: false, dismissed: false, restored: false }));

console.log('autosave predicate');
check('program autosave allowed outside demo', autosaveAllowed({ demoActive: false, patchKind: 'program' }));
check('autosave suppressed in demo', !autosaveAllowed({ demoActive: true, patchKind: 'program' }));
check('non-program editor never autosaves', !autosaveAllowed({ demoActive: false, patchKind: 'combination' }));

console.log('reconnect plan');
{
  const auto = reconnectPlan({ autoConnect: true, editorDirty: false, demoActive: false, connecting: false, disconnected: true });
  check('clean reconnect auto-connects', auto.autoConnect);
  check('auto toast says reconnecting', auto.toast === 'Synth is back — reconnecting…');
  const dirty = reconnectPlan({ autoConnect: true, editorDirty: true, demoActive: false, connecting: false, disconnected: true });
  check('dirty editor blocks auto-connect', !dirty.autoConnect);
  check('dirty toast says press Retry', dirty.toast === 'Synth is back — press Retry to reconnect');
  check('demo blocks auto-connect', !reconnectPlan({ autoConnect: true, editorDirty: false, demoActive: true, connecting: false, disconnected: true }).autoConnect);
  check('in-progress connect blocks auto-connect', !reconnectPlan({ autoConnect: true, editorDirty: false, demoActive: false, connecting: true, disconnected: true }).autoConnect);
  check('pref off blocks auto-connect', !reconnectPlan({ autoConnect: false, editorDirty: false, demoActive: false, connecting: false, disconnected: true }).autoConnect);
  check('not disconnected (stray event) does not auto-connect', !reconnectPlan({ autoConnect: true, editorDirty: false, demoActive: false, connecting: false, disconnected: false }).autoConnect);
}

console.log(failures ? `\n${failures} FAILURES` : '\nall flow checks passed');
process.exit(failures ? 1 : 0);
