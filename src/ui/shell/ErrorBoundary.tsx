/**
 * Error boundaries for the app shell. The root fallback deliberately uses inline
 * critical styles — a theme or stylesheet regression must not blank the recovery UI.
 */
import { Component } from 'react';
import type { ErrorInfo, ReactNode } from 'react';
import { clearWorkspaceStorage } from './profile';

interface ErrorBoundaryProps {
  children: ReactNode;
  fallback?: (error: Error, retry: () => void) => ReactNode;
}

interface ErrorBoundaryState {
  error: Error | null;
}

export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  state: ErrorBoundaryState = { error: null };

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error('Patch7A render error', error, info.componentStack);
  }

  retry = (): void => {
    this.setState({ error: null });
  };

  render(): ReactNode {
    const { error } = this.state;
    if (!error) return this.props.children;
    if (this.props.fallback) return this.props.fallback(error, this.retry);
    return (
      <div className="errbox">
        <strong>Something went wrong.</strong>
        <button type="button" onClick={this.retry}>Retry</button>
      </div>
    );
  }
}

export function RootErrorFallback({ error }: { error: Error }): ReactNode {
  const reset = () => {
    if (!window.confirm('Clear Patch7A data stored in this browser and reload? Sequencer sketches, favorites, layout and preferences will be removed.')) return;
    clearWorkspaceStorage();
    window.location.reload();
  };
  return (
    <main
      className="errroot"
      style={{
        minHeight: '100vh',
        boxSizing: 'border-box',
        display: 'grid',
        placeItems: 'center',
        padding: 24,
        background: 'var(--mx-page, #151517)',
        color: 'var(--mx-text, #ece9e2)',
        fontFamily: 'system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif',
      }}
    >
      <section
        className="errroot-card"
        style={{
          width: 'min(620px, 100%)',
          border: '1px solid var(--mx-module-border, #4a4a52)',
          borderRadius: 10,
          padding: 24,
          background: 'var(--mx-panel, #222227)',
          boxShadow: '0 18px 50px rgb(0 0 0 / 0.35)',
        }}
      >
        <div style={{ fontSize: 12, letterSpacing: '0.14em', textTransform: 'uppercase', color: 'var(--mx-accent, #e2a34a)', fontWeight: 700 }}>PATCH:7A recovery</div>
        <h1 style={{ margin: '10px 0 8px', fontSize: 24 }}>The editor hit an unexpected error.</h1>
        <p style={{ color: 'var(--mx-dim, #b9b5ad)', lineHeight: 1.5 }}>
          Your synth has not been written to — browser editing happens in volatile RAM. Reload usually recovers the session;
          if corrupted browser data caused the crash, reset only Patch7A-owned local data.
        </p>
        <details style={{ margin: '14px 0', color: 'var(--mx-dim, #b9b5ad)' }}>
          <summary style={{ cursor: 'pointer' }}>Error details</summary>
          <pre style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', color: '#f0b0a8', fontSize: 12 }}>{error.message}</pre>
        </details>
        <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
          <button type="button" onClick={() => window.location.reload()} style={{ padding: '8px 14px', borderRadius: 6, border: '1px solid var(--mx-module-border, #777)', background: 'var(--mx-accent, #e2a34a)', color: 'var(--mx-on-accent, #171717)', fontWeight: 700, cursor: 'pointer' }}>
            Reload
          </button>
          <button type="button" onClick={reset} style={{ padding: '8px 14px', borderRadius: 6, border: '1px solid var(--mx-module-border, #777)', background: 'transparent', color: 'var(--mx-text, #ece9e2)', cursor: 'pointer' }}>
            Reset local data &amp; reload
          </button>
        </div>
      </section>
    </main>
  );
}
