/**
 * Theme engine for the microX design system.
 *
 * - Type-safe preset definitions (`microx-white`, `microx-black`, `night`).
 * - Applies the theme as `[data-theme]` on `<html>`; user token overrides are
 *   applied as inline custom properties (which beat the stylesheet).
 * - Persists selection + overrides in localStorage (versioned payload).
 * - Module-level store + `useSyncExternalStore`, so no provider is required;
 *   any component can `useTheme()`.
 */
import './tokens.css';
import './design.css';
import { useSyncExternalStore } from 'react';
import type { ReactNode } from 'react';

/* ------------------------------------------------------------------------ */
/* Presets                                                                   */
/* ------------------------------------------------------------------------ */

export const THEMES = {
  'microx-white': {
    id: 'microx-white',
    label: 'Factory White',
    description: 'White hardware panel, black display surround, red LCD with amber text.',
  },
  'microx-black': {
    id: 'microx-black',
    label: 'Factory Black',
    description: 'Dark control-room surface, black display surround, red LCD with amber text.',
  },
  night: {
    id: 'night',
    label: 'Night',
    description: 'Modern dark theme with a cyan phosphor LCD.',
  },
} as const;

export type ThemeId = keyof typeof THEMES;
export const THEME_IDS = Object.keys(THEMES) as ThemeId[];

export function isThemeId(value: unknown): value is ThemeId {
  return typeof value === 'string' && value in THEMES;
}

/* ------------------------------------------------------------------------ */
/* User-customizable tokens                                                  */
/* ------------------------------------------------------------------------ */

export const CUSTOM_TOKENS = [
  { key: 'lcdBg', cssVar: '--mx-lcd-bg', label: 'LCD background' },
  { key: 'lcdInk', cssVar: '--mx-lcd-ink', label: 'LCD text' },
  { key: 'lcdHl', cssVar: '--mx-lcd-hl', label: 'LCD highlight' },
  { key: 'accent', cssVar: '--mx-accent', label: 'Accent' },
  { key: 'knobBody', cssVar: '--mx-knob-body', label: 'Knob body' },
  { key: 'panel', cssVar: '--mx-panel', label: 'Panel surface' },
] as const;

export type CustomTokenKey = (typeof CUSTOM_TOKENS)[number]['key'];

const CUSTOM_TOKEN_KEYS = new Set<string>(CUSTOM_TOKENS.map((t) => t.key));

/** token key → css value, per theme id */
export type ThemeOverrides = Partial<Record<ThemeId, Partial<Record<CustomTokenKey, string>>>>;

/* ------------------------------------------------------------------------ */
/* Persistence                                                               */
/* ------------------------------------------------------------------------ */

const STORAGE_KEY = 'microx-editor:theme';
const STORAGE_VERSION = 1;

interface ThemeState {
  theme: ThemeId;
  overrides: ThemeOverrides;
}

function storageAvailable(): boolean {
  try {
    return typeof localStorage !== 'undefined';
  } catch {
    return false;
  }
}

function loadPersisted(): ThemeState {
  const fallback: ThemeState = { theme: 'microx-black', overrides: {} };
  if (!storageAvailable()) return fallback;
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return fallback;
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== 'object' || parsed === null) return fallback;
    const p = parsed as Record<string, unknown>;
    const theme = isThemeId(p.theme) ? p.theme : fallback.theme;
    const overrides: ThemeOverrides = {};
    if (typeof p.overrides === 'object' && p.overrides !== null) {
      for (const [themeId, tokens] of Object.entries(p.overrides as Record<string, unknown>)) {
        if (!isThemeId(themeId) || typeof tokens !== 'object' || tokens === null) continue;
        const clean: Partial<Record<CustomTokenKey, string>> = {};
        for (const [key, value] of Object.entries(tokens as Record<string, unknown>)) {
          if (CUSTOM_TOKEN_KEYS.has(key) && typeof value === 'string' && value.length > 0 && value.length <= 64) {
            clean[key as CustomTokenKey] = value;
          }
        }
        if (Object.keys(clean).length > 0) overrides[themeId] = clean;
      }
    }
    return { theme, overrides };
  } catch {
    return fallback;
  }
}

function persist(state: ThemeState): void {
  if (!storageAvailable()) return;
  try {
    localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({ v: STORAGE_VERSION, theme: state.theme, overrides: state.overrides }),
    );
  } catch {
    /* quota / privacy mode — theming still works for the session */
  }
}

/* ------------------------------------------------------------------------ */
/* Applying to the document                                                  */
/* ------------------------------------------------------------------------ */

function applyToDocument(state: ThemeState): void {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  root.dataset.theme = state.theme;
  // clear every managed custom property, then re-apply this theme's overrides
  for (const token of CUSTOM_TOKENS) root.style.removeProperty(token.cssVar);
  const active = state.overrides[state.theme] ?? {};
  for (const token of CUSTOM_TOKENS) {
    const value = active[token.key];
    if (value) root.style.setProperty(token.cssVar, value);
  }
}

/* ------------------------------------------------------------------------ */
/* Store                                                                     */
/* ------------------------------------------------------------------------ */

let state: ThemeState = loadPersisted();
const listeners = new Set<() => void>();

function emit(): void {
  applyToDocument(state);
  persist(state);
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function getSnapshot(): ThemeState {
  return state;
}

/** Apply the persisted theme immediately (idempotent; runs at import time). */
export function initTheme(): void {
  applyToDocument(state);
}

export function getTheme(): ThemeId {
  return state.theme;
}

export function setTheme(theme: ThemeId): void {
  if (!isThemeId(theme) || theme === state.theme) return;
  state = { ...state, theme };
  emit();
}

export function getTokenOverride(theme: ThemeId, key: CustomTokenKey): string | undefined {
  return state.overrides[theme]?.[key];
}

/** Set or clear (value = undefined) a custom token override for a theme. */
export function setTokenOverride(key: CustomTokenKey, value: string | undefined, theme: ThemeId = state.theme): void {
  const forTheme = { ...(state.overrides[theme] ?? {}) };
  if (value === undefined) delete forTheme[key];
  else forTheme[key] = value;
  const overrides: ThemeOverrides = { ...state.overrides };
  if (Object.keys(forTheme).length > 0) overrides[theme] = forTheme;
  else delete overrides[theme];
  state = { ...state, overrides };
  emit();
}

/** Remove every override of the given theme (defaults to the active one). */
export function resetOverrides(theme: ThemeId = state.theme): void {
  if (!state.overrides[theme]) return;
  const overrides: ThemeOverrides = { ...state.overrides };
  delete overrides[theme];
  state = { ...state, overrides };
  emit();
}

export interface ThemeApi extends ThemeState {
  setTheme: typeof setTheme;
  setTokenOverride: typeof setTokenOverride;
  resetOverrides: typeof resetOverrides;
  /** overrides of the currently active theme */
  activeOverrides: Partial<Record<CustomTokenKey, string>>;
}

export function useTheme(): ThemeApi {
  // getSnapshot doubles as the server snapshot — the module-level state is
  // the single source of truth in both environments
  const snapshot = useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
  return {
    ...snapshot,
    activeOverrides: snapshot.overrides[snapshot.theme] ?? {},
    setTheme,
    setTokenOverride,
    resetOverrides,
  };
}

/* ------------------------------------------------------------------------ */
/* ThemeSettings                                                             */
/* ------------------------------------------------------------------------ */

function normalizeHex(raw: string): string | null {
  const s = raw.trim().toLowerCase();
  const short = /^#([0-9a-f]{3})$/.exec(s);
  if (short) {
    const [r, g, b] = short[1];
    return `#${r}${r}${g}${g}${b}${b}`;
  }
  if (/^#[0-9a-f]{6}$/.test(s)) return s;
  return null;
}

function readComputedToken(cssVar: string): string {
  if (typeof document === 'undefined') return '#808080';
  const value = getComputedStyle(document.documentElement).getPropertyValue(cssVar);
  return normalizeHex(value) ?? '#808080';
}

function Swatch({ theme }: { theme: ThemeId }): ReactNode {
  // `[data-theme]` scopes the preset tokens to this element, so the swatch
  // renders with the real preset colors straight from tokens.css.
  return (
    <span className="mx-theme-swatch" data-theme={theme} aria-hidden="true">
      <span className="mx-theme-swatch-panel" />
      <span className="mx-theme-swatch-lcd" />
      <span className="mx-theme-swatch-accent" />
    </span>
  );
}

/**
 * Theme picker + per-token color customization. Overrides apply on top of the
 * active preset and persist in localStorage.
 */
export function ThemeSettings(): ReactNode {
  const theme = useTheme();

  return (
    <div className="mx-theme-settings">
      <div className="mx-theme-presets" role="radiogroup" aria-label="Theme">
        {THEME_IDS.map((id) => (
          <button
            key={id}
            type="button"
            role="radio"
            aria-checked={theme.theme === id}
            className={`mx-theme-preset${theme.theme === id ? ' mx-active' : ''}`}
            onClick={() => theme.setTheme(id)}
            title={THEMES[id].description}
          >
            <Swatch theme={id} />
            <span className="mx-theme-preset-label">{THEMES[id].label}</span>
          </button>
        ))}
      </div>

      <div className="mx-theme-custom">
        <div className="mx-theme-custom-head">
          <span className="mx-theme-custom-title">Customize {THEMES[theme.theme].label}</span>
          <button
            type="button"
            className="mx-btn mx-btn-small"
            onClick={() => theme.resetOverrides()}
            disabled={Object.keys(theme.activeOverrides).length === 0}
          >
            Reset colors
          </button>
        </div>
        {CUSTOM_TOKENS.map((token) => {
          const override = theme.activeOverrides[token.key];
          const value = normalizeHex(override ?? '') ?? readComputedToken(token.cssVar);
          return (
            <label key={token.key} className="mx-theme-row">
              <input
                type="color"
                value={value}
                onInput={(e) => theme.setTokenOverride(token.key, e.currentTarget.value)}
                aria-label={token.label}
              />
              <span className="mx-theme-row-label">{token.label}</span>
              <code className="mx-theme-row-hex">{value}</code>
              {override !== undefined && (
                <button
                  type="button"
                  className="mx-theme-row-reset"
                  onClick={() => theme.setTokenOverride(token.key, undefined)}
                  title="Back to preset default"
                  aria-label={`Reset ${token.label}`}
                >
                  ×
                </button>
              )}
            </label>
          );
        })}
      </div>
    </div>
  );
}

// apply the persisted theme as soon as this module is imported
initTheme();
