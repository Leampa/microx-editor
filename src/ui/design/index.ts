/**
 * microX design system — barrel export.
 * Importing anything from this module also pulls in the stylesheet.
 */
import './tokens.css';
import './design.css';

export { Knob } from './Knob';
export type { KnobProps } from './Knob';

export { Switch } from './Switch';
export type { SwitchProps } from './Switch';

export { ModuleCard } from './ModuleCard';
export type { ModuleCardProps } from './ModuleCard';

export { ModuleGrid, reconcileLayout, useModuleLayout, setModuleHidden, resetModuleLayout, moveModule } from './ModuleGrid';
export type { ModuleDef, ModuleGridProps } from './ModuleGrid';

export { InfoButton } from './InfoButton';
export type { InfoButtonProps } from './InfoButton';

export {
  THEMES,
  THEME_IDS,
  CUSTOM_TOKENS,
  ThemeSettings,
  initTheme,
  getTheme,
  setTheme,
  getTokenOverride,
  setTokenOverride,
  resetOverrides,
  useTheme,
  isThemeId,
} from './theme';
export type { ThemeId, CustomTokenKey, ThemeOverrides, ThemeApi } from './theme';
