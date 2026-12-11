/**
 * Project links shown in Settings → Project. Empty strings are rendered as
 * "not configured" rather than as links — fill them in here when they exist.
 */
export const PROJECT_LINKS = {
  // Private repository: leave empty in the public app so users never hit a 404.
  repo: '',
  developer: 'https://github.com/Leampa',
  upstream: 'https://github.com/Ithrial/x50-editor',
  // Fill with the creator's Ko-fi page once it exists, for example https://ko-fi.com/username.
  donate: '',
  community: '',
} as const;
