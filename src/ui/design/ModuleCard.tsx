/**
 * Module card — the building block of the modular editor layout.
 * Header with title/subtitle, optional info popover, drag grip (driven by
 * ModuleGrid through `dragHandleProps`), actions slot, and collapsible body.
 */
import { useState } from 'react';
import type { CSSProperties, HTMLAttributes, ReactNode } from 'react';
import { InfoButton } from './InfoButton';

export interface ModuleCardProps {
  title: ReactNode;
  subtitle?: ReactNode;
  /** small pill next to the title — e.g. "beta" for half-verified features, "dev" for tooling */
  badge?: string;
  /** right-aligned header content (buttons, switches, …) */
  actions?: ReactNode;
  /** explanation shown in an (i) popover next to the title */
  info?: ReactNode;
  infoTitle?: string;
  collapsible?: boolean;
  /** uncontrolled initial state (default false) */
  defaultCollapsed?: boolean;
  /** controlled collapse state — wins over the uncontrolled one */
  collapsed?: boolean;
  onCollapsedChange?: (collapsed: boolean) => void;
  /** spread onto the grip handle by the parent grid to make it draggable */
  dragHandleProps?: HTMLAttributes<HTMLButtonElement>;
  dragging?: boolean;
  children?: ReactNode;
  className?: string;
  style?: CSSProperties;
}

export function ModuleCard({
  title,
  subtitle,
  badge,
  actions,
  info,
  infoTitle,
  collapsible = false,
  defaultCollapsed = false,
  collapsed,
  onCollapsedChange,
  dragHandleProps,
  dragging = false,
  children,
  className,
  style,
}: ModuleCardProps): ReactNode {
  const [innerCollapsed, setInnerCollapsed] = useState(defaultCollapsed);
  const isCollapsed = collapsed ?? innerCollapsed;

  const toggle = () => {
    const next = !isCollapsed;
    setInnerCollapsed(next);
    onCollapsedChange?.(next);
  };

  return (
    <section
      className={`mx-card${dragging ? ' mx-dragging' : ''}${isCollapsed ? ' mx-collapsed' : ''}${className ? ` ${className}` : ''}`}
      style={style}
    >
      <header className="mx-card-head">
        {dragHandleProps && (
          <button type="button" className="mx-card-grip" title="Drag to reorder — arrow keys move the module when focused" aria-label={`Reorder ${typeof title === 'string' ? title : 'module'}`} {...dragHandleProps}>
            <svg width="10" height="16" viewBox="0 0 10 16" aria-hidden="true">
              {[0, 1, 2].map((row) =>
                [0, 1].map((col) => (
                  <circle key={`${row}-${col}`} cx={2.5 + col * 5} cy={2.5 + row * 5.5} r="1.4" />
                )),
              )}
            </svg>
          </button>
        )}
        {collapsible && (
          <button
            type="button"
            className="mx-card-chevron"
            aria-expanded={!isCollapsed}
            onClick={toggle}
            title={isCollapsed ? 'Expand' : 'Collapse'}
          >
            <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true">
              <path d="M2 3.5 5 6.5 8 3.5" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
            </svg>
          </button>
        )}
        <div className="mx-card-titles">
          <h3 className="mx-card-title">{title}</h3>
        {badge && <span className={`mx-badge mx-badge-${badge}`}>{badge}</span>}
          {subtitle !== undefined && <div className="mx-card-subtitle">{subtitle}</div>}
        </div>
        {info !== undefined && (
          <InfoButton title={infoTitle ?? (typeof title === 'string' ? title : undefined)} align="end">
            {info}
          </InfoButton>
        )}
        {actions !== undefined && <div className="mx-card-actions">{actions}</div>}
      </header>
      {!isCollapsed && <div className="mx-card-body">{children}</div>}
    </section>
  );
}
