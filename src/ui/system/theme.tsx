import '../design/design.css';
/**
 * Compatibility barrel: the canonical, tested theme implementation lives in
 * src/ui/design. Keep this path so existing app code and docs do not need to care
 * where the design system was first introduced.
 */
export { ThemeSettings, useTheme, setTheme, resetOverrides, THEMES, THEME_IDS } from '../design/theme';
export type { ThemeId, CustomTokenKey } from '../design/theme';
