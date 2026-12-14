/**
 * Connection stepper — guides through access → ports → identify → mode → dump → ready.
 * Shows one big connect action when idle, live progress while running, plain-language
 * recovery on error, and collapses away once live. Offline work stays fully usable.
 */
import { useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { MidiLink } from '../../midi/link';

export type ConnectStepId = 'access' | 'ports' | 'identify' | 'mode' | 'dump' | 'ready';
export type ConnectStepState = 'pending' | 'active' | 'done' | 'warn' | 'error' | 'skipped';

export interface ConnectStepInfo {
  state: ConnectStepState;
  /** extra context shown next to the step (mode name, model, …) */
  detail?: string;
}

export type ConnectSteps = Record<ConnectStepId, ConnectStepInfo>;

export const CONNECT_STEP_ORDER: ConnectStepId[] = ['access', 'ports', 'identify', 'mode', 'dump', 'ready'];

export const CONNECT_STEP_LABELS: Record<ConnectStepId, string> = {
  access: 'MIDI access',
  ports: 'Port pair',
  identify: 'Identify synth',
  mode: 'Device mode',
  dump: 'Program dump',
  ready: 'Ready',
};

export function freshConnectSteps(): ConnectSteps {
  return {
    access: { state: 'pending' },
    ports: { state: 'pending' },
    identify: { state: 'pending' },
    mode: { state: 'pending' },
    dump: { state: 'pending' },
    ready: { state: 'pending' },
  };
}

const STATE_ICON: Record<ConnectStepState, string> = {
  pending: '○', active: '…', done: '✓', warn: '⚠', error: '✗', skipped: '—',
};

export interface ConnectError {
  step: ConnectStepId;
  title: string;
  hint: string;
}

export interface ConnectionPanelProps {
  steps: ConnectSteps;
  running: boolean;
  error: ConnectError | null;
  /** true once the pipeline reached ready at least once */
  ready: boolean;
  /** true only when bidirectional live edit is actually active */
  live?: boolean;
  onConnect: () => void;
  /** opens Settings → Device for manual port choice */
  onManualPorts: () => void;
  /** load a .syx backup into the offline librarian */
  onLoadLibrary?: (file: File) => void;
  /** enter demo mode — generated example patches, no hardware needed */
  onExploreDemo?: () => void;
  /** hides the demo CTA once the visitor is already inside the demo */
  demoActive?: boolean;
  /** false on browsers without Web MIDI — offline features remain usable */
  midiSupported?: boolean;
}

function StepRow({ id, info }: { id: ConnectStepId; info: ConnectStepInfo }): ReactNode {
  return (
    <li className={`conn-step conn-step-${info.state}`}>
      <span className="conn-step-icon" aria-hidden="true">{STATE_ICON[info.state]}</span>
      <span className="conn-step-label">{CONNECT_STEP_LABELS[id]}</span>
      {info.detail && <span className="conn-step-detail">{info.detail}</span>}
      {info.state === 'active' && <span className="conn-step-sr">in progress</span>}
    </li>
  );
}

export function ConnectionPanel({ steps, running, error, ready, live = false, onConnect, onManualPorts, onLoadLibrary, onExploreDemo, demoActive, midiSupported = true }: ConnectionPanelProps): ReactNode {
  const [collapsed, setCollapsed] = useState(false);
  const libraryFileRef = useRef<HTMLInputElement>(null);
  const started = CONNECT_STEP_ORDER.some((s) => steps[s].state !== 'pending');

  // in demo mode with no connection attempt underway the panel has nothing to say —
  // the demo banner carries the connect action instead; render nothing rather than an empty shell
  if (demoActive && midiSupported && !started && !running && !error) return null;

  // once ready the panel collapses to a single dismissible line — or nothing
  if (ready && !error && !running) {
    if (collapsed) return null;
    return (
      <section className="conn-panel conn-readyline" aria-label="Connection status">
        <span className={`conn-ready-text${live ? '' : ' conn-ready-warn'}`}><span className={`conn-led ${live ? 'conn-led-live' : 'conn-led-warn'}`} aria-hidden="true" /> {live ? 'Ready — live sync active' : 'Connected — editing locally, live sync is off'}</span>
        <button type="button" className="conn-dismiss" aria-label="Dismiss" onClick={() => setCollapsed(true)}>×</button>
      </section>
    );
  }

  return (
    <section className="conn-panel" aria-label="Connect your microX or X50">
      {onLoadLibrary && (
        <input
          ref={libraryFileRef}
          type="file"
          accept=".syx,.sysex"
          className="mx-sr-only"
          tabIndex={-1}
          aria-hidden="true"
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) onLoadLibrary(f);
            e.target.value = '';
          }}
        />
      )}
      {!started && !running && (!demoActive || !midiSupported) && (
        <div className="conn-hero">
          <div className="conn-hero-copy">
            <div className="conn-kicker">unofficial browser editor · SysEx family 0x7A</div>
            <h1>The missing screen for your microX or X50.</h1>
            <p className="conn-lede">
              PATCH:7A turns a browser tab into a modern editor, librarian and step sequencer
              for the Korg microX/X50. Built for dead-screen rescue — and for daily use when
              the display works. No aging plugin, no OS-specific install, no flash writes.
            </p>
            <div className="conn-badges" aria-label="Product highlights">
              <span>dead-screen rescue</span>
              <span>step sequencer</span>
              <span>.syx librarian</span>
              <span>cross-platform</span>
              <span>RAM-safe</span>
            </div>
          </div>
          <div className="conn-actioncard">
            {!midiSupported && (
              <p className="conn-nomidi" role="note">
                {MidiLink.isIOSWebKit() ? (
                  <>
                    Web MIDI does not exist on iPhone or iPad — Apple never implemented it in WebKit, and since every browser on iOS is WebKit underneath, no browser choice or setting can enable it here.
                    Everything offline still works: explore the demo, browse .syx backups, edit patches and export them to load later.
                    For live MIDI use Chrome, Edge or Firefox on desktop, or Chrome on Android with the synth connected through a USB OTG adapter.
                  </>
                ) : typeof window !== 'undefined' && !window.isSecureContext ? (
                  <>
                    This page is served over plain HTTP — browsers only expose Web MIDI in secure contexts (HTTPS or localhost), so no synth can be detected here.
                    Open the HTTPS deployment of this app instead; on Android, Chrome works once the page is secure and the synth is connected through a USB OTG adapter.
                  </>
                ) : (
                  <>
                    This browser has no Web MIDI — you can still explore the demo, browse .syx backups and use the step sequencer offline.
                    To connect a synth use Chrome or Edge: on desktop, or on Android with the synth connected through a USB OTG adapter.
                  </>
                )}
              </p>
            )}
            <button type="button" className="conn-bigbtn" onClick={onConnect} disabled={!midiSupported}>
              Connect microX / X50
            </button>
            {onExploreDemo && !demoActive && (
              <button type="button" className="conn-secondary conn-demo" onClick={onExploreDemo}>
                Explore the demo — no synth needed
              </button>
            )}
            {onLoadLibrary && (
              <>
                <button type="button" className="conn-secondary" onClick={() => libraryFileRef.current?.click()}>
                  Choose .syx backup
                </button>
              </>
            )}
            <ol className="conn-howto">
              <li>Connect the synth by USB.</li>
              <li>Allow MIDI + SysEx when the browser asks.</li>
              <li>Edit the RAM buffer in the browser — even if the hardware display is dead.</li>
            </ol>
            <p className="conn-offline">
              Requirements: Chrome or Edge with Web MIDI — desktop, or Android with a USB OTG adapter ·
              secure context (HTTPS or localhost) · USB cable · permission for MIDI + SysEx.
              Offline backup browsing works without a synth.
            </p>
            <p className="conn-offline conn-kofi">
              Free to use — if it rescued your synth, you can
              {' '}<a href="https://ko-fi.com/leapa" target="_blank" rel="noreferrer">support it on Ko-fi</a>.
            </p>
          </div>
        </div>
      )}

      {(started || running) && (
        <ol className="conn-steps">
          {CONNECT_STEP_ORDER.map((id) => <StepRow key={id} id={id} info={steps[id]} />)}
        </ol>
      )}

      {running && (
        <div className="conn-running dim">
          {CONNECT_STEP_ORDER.find((s) => steps[s].state === 'active')
            ? `${CONNECT_STEP_LABELS[CONNECT_STEP_ORDER.find((s) => steps[s].state === 'active')!]}…`
            : 'connecting…'}
        </div>
      )}

      {error && (
        <div className="conn-error" role="alert">
          <div className="conn-error-title">{error.title}</div>
          <div className="conn-error-hint">{error.hint}</div>
          <div className="conn-error-actions">
            <button type="button" onClick={onConnect}>Retry</button>
            <button type="button" onClick={onManualPorts}>Choose ports manually</button>
          </div>
          <p className="conn-offline">
            You can also <strong>work offline</strong> — browsing and editing a backup file works without a synth.
          </p>
          <div className="conn-error-actions conn-error-offline-actions">
            {onExploreDemo && !demoActive && <button type="button" onClick={onExploreDemo}>Explore the demo</button>}
            {onLoadLibrary && <button type="button" onClick={() => libraryFileRef.current?.click()}>Choose .syx backup</button>}
          </div>
        </div>
      )}
    </section>
  );
}
