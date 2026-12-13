/**
 * Compact on/off switch styled like a hardware control: a small sliding
 * rocker with a status LED. Native `<button role="switch">` semantics, so
 * Space/Enter toggle it and screen readers announce state.
 */
import type { ReactNode } from 'react';

export interface SwitchProps {
  checked: boolean;
  onChange: (checked: boolean) => void;
  label?: ReactNode;
  disabled?: boolean;
  size?: 'sm' | 'md';
  id?: string;
  title?: string;
  'aria-label'?: string;
  'aria-labelledby'?: string;
}

export function Switch({ checked, onChange, label, disabled = false, size = 'md', id, title, 'aria-label': ariaLabel, 'aria-labelledby': ariaLabelledBy }: SwitchProps): ReactNode {
  return (
    <button
      type="button"
      id={id}
      role="switch"
      aria-checked={checked}
      aria-label={ariaLabel}
      aria-labelledby={ariaLabelledBy}
      disabled={disabled}
      title={title}
      className={`mx-switch mx-switch-${size}${checked ? ' mx-on' : ''}${label !== undefined ? ' mx-switch-labeled' : ''}`}
      onClick={() => onChange(!checked)}
    >
      <span className="mx-switch-track" aria-hidden="true">
        <span className="mx-switch-led" />
        <span className="mx-switch-thumb" />
      </span>
      {label !== undefined && <span className="mx-switch-label">{label}</span>}
    </button>
  );
}
