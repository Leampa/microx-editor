/**
 * LcdScreen — a DOM replica of the microX/X50 graphic LCD.
 *
 * Visual reference (owner-shot video frames of a working unit): bright red-orange
 * backlight, amber pixel text with a soft glow, inverse-video highlights (amber
 * flood with dark-red glyphs) for the selected field and the big patch-name band,
 * dotted separator lines, chamfered tab outlines along the bottom edge, and a
 * status bar whose left cell ("PROG 4:Ed-Filter1") is inverse while the right side
 * shows "<Tab>:<parameter under cursor>".
 *
 * Everything is themed through CSS variables (see classic.css) with fallbacks, so
 * the screen can be re-skinned (the owner's units have dying backlights — a dim
 * theme is a nice touch) without touching the components.
 *
 * This component is purely presentational: it renders the frame, the status bar,
 * whatever children the page puts in the body, and the bottom tab row.
 */
import type { ReactNode } from 'react';

export interface LcdTabItem {
  /** short label as printed on the hardware ('Basic', 'Mod.1', 'Ext.Ctrl') */
  label: string;
  active?: boolean;
  /** right-aligned special tab (Ext.Ctrl / Audition / Controls sit apart on the device) */
  right?: boolean;
  /** when present the tab is clickable */
  onSelect?: () => void;
  title?: string;
}

export interface LcdScreenProps {
  /** inverse status cell at the left edge, e.g. 'PROG 4:Ed-Filter1' */
  statusLeft: ReactNode;
  /** bold part of the status context, e.g. the tab title ('Prog Basic') */
  statusTitle?: ReactNode;
  /** normal-weight continuation after the title, e.g. ':Oscillator Mode' */
  statusContext?: ReactNode;
  /** far-right status content (tempo readout on the hardware) */
  statusRight?: ReactNode;
  /** bottom tab row; omit for screens without tabs (page menu) */
  tabs?: readonly LcdTabItem[];
  /** compact = denser rows (more parameters per screen); expanded = roomier, closer to the photos */
  density?: 'compact' | 'expanded';
  children?: ReactNode;
}

/**
 * The LCD panel. `.lcd-glass` is a non-interactive overlay painting the dot-matrix
 * pitch and the backlight falloff — it is what makes this read as a hardware
 * display rather than a web card.
 */
export default function LcdScreen({ statusLeft, statusTitle, statusContext, statusRight, tabs, density = 'expanded', children }: LcdScreenProps) {
  return (
    <div className={`lcd-bezel lcd-${density}`}>
      <div className="lcd-screen">
        <div className="lcd-status">
          <span className="lcd-status-left">{statusLeft}</span>
          <span className="lcd-status-mid">
            {statusTitle != null && <strong className="lcd-status-title">{statusTitle}</strong>}
            {statusContext != null && <span className="lcd-status-context">{statusContext}</span>}
          </span>
          {statusRight != null && <span className="lcd-status-right">{statusRight}</span>}
        </div>
        <div className="lcd-body">{children}</div>
        {tabs && tabs.length > 0 && (
          <div className="lcd-tabs">
            {tabs.map((t) => {
              const cls = `lcd-tab${t.active ? ' active' : ''}${t.right ? ' right' : ''}${t.onSelect ? ' clickable' : ''}`;
              return t.onSelect ? (
                <button key={t.label + (t.right ? ':r' : '')} type="button" className={cls} onClick={t.onSelect} title={t.title}>
                  {t.label}
                </button>
              ) : (
                <span key={t.label + (t.right ? ':r' : '')} className={cls} title={t.title}>{t.label}</span>
              );
            })}
          </div>
        )}
        <div className="lcd-glass" aria-hidden="true" />
      </div>
    </div>
  );
}

// --- small LCD-native building blocks shared by the page renderers --------------------------------

/** Inverse-video value — the "cursor flood" of the hardware. */
export function LcdInverse({ children, wide }: { children: ReactNode; wide?: boolean }) {
  return <span className={`lcd-inverse${wide ? ' wide' : ''}`}>{children}</span>;
}

/** Dotted separator line, optionally with a centered title — the device uses these between groups. */
export function LcdSeparator({ title }: { title?: string }) {
  if (!title) return <div className="lcd-sep" aria-hidden="true" />;
  return (
    <div className="lcd-sep titled" aria-hidden="true">
      <span className="lcd-sep-title">{title}</span>
    </div>
  );
}

/** The double-height inverse patch band of the Play pages ('000: Kombat'). */
export function LcdPatchBand({ bank, children }: { bank?: ReactNode; children: ReactNode }) {
  return (
    <div className="lcd-patchband">
      {bank != null && <span className="lcd-patchbank">{bank}</span>}
      <span className="lcd-patchname">{children}</span>
    </div>
  );
}

/** Right-pointing chevron chip — the device's 'Knob 1-B' arrow boxes. */
export function LcdChevron({ children, dotted }: { children: ReactNode; dotted?: boolean }) {
  return <span className={`lcd-chevron${dotted ? ' dotted' : ''}`}>{children}</span>;
}
