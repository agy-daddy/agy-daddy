export const LANG_STORAGE_KEY = 'agy-daddy-docs-lang';

export const KNOWN_ZH_PATHS = new Set([
  '',
  'guide/overview',
  'guide/installation',
  'guide/plugins',
  'guide/remote-and-web',
  'dev/quick-start',
  'dev/host-apis',
  'dev/testing-and-publishing',
  'contributing/'
]);

export function stripBase(pathname: string, base = '/agy-daddy/'): string {
  const normalizedBase = base.endsWith('/') ? base : `${base}/`;
  if (pathname.startsWith(normalizedBase)) {
    return pathname.slice(normalizedBase.length);
  }
  const bareBase = normalizedBase.slice(0, -1);
  if (pathname === bareBase) {
    return '';
  }
  return pathname.replace(/^\/+/, '');
}

export function isZhPath(relativePath: string): boolean {
  return relativePath === 'zh' || relativePath === 'zh/' || relativePath.startsWith('zh/');
}

export function isZhBrowserLanguage(languages?: readonly string[], fallbackLanguage?: string): boolean {
  const primary = (languages && languages.length > 0 ? languages[0] : fallbackLanguage) || '';
  return primary.toLowerCase().startsWith('zh');
}

export function resolveZhTargetUrl(
  pathname: string,
  search = '',
  hash = '',
  base = '/agy-daddy/'
): string {
  const normalizedBase = base.endsWith('/') ? base : `${base}/`;
  const rel = stripBase(pathname, normalizedBase).replace(/\.html$/, '');
  const cleanRel = rel === 'index' ? '' : rel;
  const candidate = KNOWN_ZH_PATHS.has(cleanRel) ? cleanRel : '';
  return `${normalizedBase}zh/${candidate}${search}${hash}`;
}

export function computeAutoRedirectTarget(options: {
  pathname: string;
  search?: string;
  hash?: string;
  base?: string;
  storedPreference: string | null;
  languages?: readonly string[];
  language?: string;
}): string | null {
  const base = options.base ?? '/agy-daddy/';
  if (options.storedPreference === 'en' || options.storedPreference === 'zh') {
    return null;
  }
  const rel = stripBase(options.pathname, base);
  if (isZhPath(rel)) {
    return null;
  }
  if (!isZhBrowserLanguage(options.languages, options.language)) {
    return null;
  }
  return resolveZhTargetUrl(options.pathname, options.search || '', options.hash || '', base);
}

export function persistLanguagePreference(lang: 'en' | 'zh'): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(LANG_STORAGE_KEY, lang);
  } catch {
    // Ignore storage errors in restricted environments
  }
}

export function setupLanguagePreference(base = '/agy-daddy/'): void {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return;
  }

  let stored: string | null = null;
  try {
    stored = window.localStorage.getItem(LANG_STORAGE_KEY);
  } catch {
    stored = null;
  }

  const target = computeAutoRedirectTarget({
    pathname: window.location.pathname,
    search: window.location.search,
    hash: window.location.hash,
    base,
    storedPreference: stored,
    languages: window.navigator.languages,
    language: window.navigator.language
  });

  if (target && target !== `${window.location.pathname}${window.location.search}${window.location.hash}`) {
    window.location.replace(target);
    return;
  }

  document.addEventListener(
    'click',
    (event) => {
      const targetEl = event.target as HTMLElement | null;
      const anchor = targetEl?.closest?.('a[href]') as HTMLAnchorElement | null;
      if (!anchor) return;
      if (!anchor.closest('.VPNavBar, .VPNavScreen')) return;
      try {
        const destUrl = new URL(anchor.href, window.location.origin);
        const curRel = stripBase(window.location.pathname, base);
        const destRel = stripBase(destUrl.pathname, base);
        if (isZhPath(destRel) !== isZhPath(curRel)) {
          persistLanguagePreference(isZhPath(destRel) ? 'zh' : 'en');
        }
      } catch {
        // Ignore invalid URLs or storage errors
      }
    },
    true
  );
}
