import { createContext, type ComponentChildren } from 'preact';
import { useCallback, useContext, useEffect, useMemo, useRef, useState } from 'preact/hooks';
import type { LocaleOptionDto, SupportedLocale } from '../types';
import { en } from './locales/en';
import { zhCN } from './locales/zh-CN';
import {
  SUPPORTED_LANGUAGES,
  type I18nKey,
  type I18nMessages,
  type I18nParams,
  type TranslateFn
} from './types';

export type { I18nKey, I18nMessages, I18nParams, TranslateFn };
export { SUPPORTED_LANGUAGES };

export const LOCALE_STORAGE_KEY = 'agy_remote_locale';

export type LocaleLoader = () => Promise<Partial<I18nMessages>>;

const DEFAULT_LOCALE_LOADERS: Record<Exclude<SupportedLocale, 'zh-CN' | 'en'>, LocaleLoader> = {
  'zh-TW': () => import('./locales/zh-TW').then((m) => m.zhTW),
  ja: () => import('./locales/ja').then((m) => m.ja),
  ko: () => import('./locales/ko').then((m) => m.ko),
  es: () => import('./locales/es').then((m) => m.es),
  pt: () => import('./locales/pt').then((m) => m.pt),
  fr: () => import('./locales/fr').then((m) => m.fr),
  ru: () => import('./locales/ru').then((m) => m.ru),
  it: () => import('./locales/it').then((m) => m.it)
};

const localeLoaders: Record<Exclude<SupportedLocale, 'zh-CN' | 'en'>, LocaleLoader> = {
  ...DEFAULT_LOCALE_LOADERS
};

const loadedDictionaries: Partial<Record<SupportedLocale, Partial<I18nMessages>>> = {
  'zh-CN': zhCN,
  en
};

const inFlightLoads = new Map<SupportedLocale, Promise<Partial<I18nMessages>>>();

export function isLocaleLoaded(locale: SupportedLocale): boolean {
  return Boolean(loadedDictionaries[locale]);
}

export async function ensureLocaleLoaded(locale: SupportedLocale): Promise<Partial<I18nMessages>> {
  const existing = loadedDictionaries[locale];
  if (existing) return existing;

  const pending = inFlightLoads.get(locale);
  if (pending) return pending;

  const loader = localeLoaders[locale as Exclude<SupportedLocale, 'zh-CN' | 'en'>];
  if (!loader) return zhCN;

  const promise = loader()
    .then((dict) => {
      loadedDictionaries[locale] = dict;
      inFlightLoads.delete(locale);
      return dict;
    })
    .catch((err) => {
      inFlightLoads.delete(locale);
      throw err;
    });

  inFlightLoads.set(locale, promise);
  return promise;
}

export function __resetLocaleCacheForTest(
  customLoaders?: Partial<Record<Exclude<SupportedLocale, 'zh-CN' | 'en'>, LocaleLoader>>
): void {
  for (const key of Object.keys(loadedDictionaries) as SupportedLocale[]) {
    if (key !== 'zh-CN' && key !== 'en') {
      delete loadedDictionaries[key];
    }
  }
  inFlightLoads.clear();
  Object.assign(localeLoaders, DEFAULT_LOCALE_LOADERS, customLoaders);
}

export function normalizeLocale(raw: unknown): SupportedLocale | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim().toLowerCase().replace(/_/g, '-');
  if (!trimmed) return null;
  if (trimmed === 'en' || trimmed.startsWith('en-')) return 'en';
  if (
    trimmed === 'zh-tw' ||
    trimmed === 'zh-hant' ||
    trimmed.startsWith('zh-hant-') ||
    trimmed === 'zh-hk' ||
    trimmed === 'zh-mo'
  ) {
    return 'zh-TW';
  }
  if (trimmed === 'zh' || trimmed === 'zh-cn' || trimmed.startsWith('zh-')) return 'zh-CN';
  if (trimmed === 'ja' || trimmed.startsWith('ja-')) return 'ja';
  if (trimmed === 'ko' || trimmed.startsWith('ko-')) return 'ko';
  if (trimmed === 'es' || trimmed.startsWith('es-')) return 'es';
  if (trimmed === 'pt' || trimmed.startsWith('pt-')) return 'pt';
  if (trimmed === 'fr' || trimmed.startsWith('fr-')) return 'fr';
  if (trimmed === 'ru' || trimmed.startsWith('ru-')) return 'ru';
  if (trimmed === 'it' || trimmed.startsWith('it-')) return 'it';
  return null;
}

export function interpolate(template: string, params?: I18nParams): string {
  if (!params) return template;
  return template.replace(/\{(\w+)\}/g, (_m, k) => {
    const val = params[k];
    return val === null || val === undefined ? '' : String(val);
  });
}

export function createTranslator(locale: SupportedLocale): TranslateFn {
  const dict = loadedDictionaries[locale] || zhCN;
  return (key: I18nKey, params?: I18nParams) => {
    const template = dict[key] ?? zhCN[key] ?? key;
    return interpolate(template, params);
  };
}

function readStoredLocale(): SupportedLocale | null {
  if (typeof window === 'undefined') return null;
  try {
    return normalizeLocale(window.localStorage?.getItem(LOCALE_STORAGE_KEY));
  } catch {
    return null;
  }
}

export interface I18nContextValue {
  locale: SupportedLocale;
  supportedLanguages: LocaleOptionDto[];
  setLocale: (next: SupportedLocale) => void;
  syncLocale: (raw: unknown, supported?: LocaleOptionDto[]) => void;
  t: TranslateFn;
}

const DEFAULT_FALLBACK_LOCALE: SupportedLocale = 'zh-CN';

const DEFAULT_I18N_CONTEXT: I18nContextValue = {
  locale: DEFAULT_FALLBACK_LOCALE,
  supportedLanguages: SUPPORTED_LANGUAGES,
  setLocale: () => {},
  syncLocale: () => {},
  t: createTranslator(DEFAULT_FALLBACK_LOCALE)
};

const I18nContext = createContext<I18nContextValue>(DEFAULT_I18N_CONTEXT);

export interface I18nProviderProps {
  children: ComponentChildren;
  locale?: SupportedLocale;
  onLocaleChange?: (next: SupportedLocale) => void;
}

export function I18nProvider({
  children,
  locale: controlledLocale,
  onLocaleChange
}: I18nProviderProps) {
  const [internalLocale, setInternalLocale] = useState<SupportedLocale>(
    () => controlledLocale ?? readStoredLocale() ?? DEFAULT_FALLBACK_LOCALE
  );
  const [dictRevision, setDictRevision] = useState(0);
  const [supportedLanguages, setSupportedLanguages] = useState<LocaleOptionDto[]>(SUPPORTED_LANGUAGES);
  const requestSeqRef = useRef(0);
  const mountedRef = useRef(true);

  const locale = controlledLocale ?? internalLocale;

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    if (isLocaleLoaded(locale)) return;
    const seq = ++requestSeqRef.current;
    void ensureLocaleLoaded(locale)
      .then(() => {
        if (mountedRef.current && requestSeqRef.current === seq) {
          setDictRevision((rev) => rev + 1);
        }
      })
      .catch(() => {
        if (mountedRef.current && requestSeqRef.current === seq && controlledLocale === undefined) {
          setInternalLocale(DEFAULT_FALLBACK_LOCALE);
        }
      });
  }, [locale, controlledLocale]);

  useEffect(() => {
    if (typeof document !== 'undefined') {
      document.documentElement.lang = locale;
    }
  }, [locale]);

  const applyLocaleChange = useCallback(
    (next: SupportedLocale, options: { persist: boolean; notify: boolean }) => {
      const seq = ++requestSeqRef.current;

      const commit = () => {
        setInternalLocale(next);
        setDictRevision((rev) => rev + 1);
        if (options.persist && typeof window !== 'undefined') {
          try {
            window.localStorage?.setItem(LOCALE_STORAGE_KEY, next);
          } catch {}
        }
        if (options.notify) {
          onLocaleChange?.(next);
        }
      };

      if (isLocaleLoaded(next)) {
        commit();
        return;
      }

      void ensureLocaleLoaded(next)
        .then(() => {
          if (mountedRef.current && requestSeqRef.current === seq) {
            commit();
          }
        })
        .catch(() => {
          // Safe fallback: keep current loaded locale when dynamic import fails
        });
    },
    [onLocaleChange]
  );

  const setLocale = useCallback(
    (next: SupportedLocale) => {
      applyLocaleChange(next, { persist: true, notify: true });
    },
    [applyLocaleChange]
  );

  const syncLocale = useCallback(
    (raw: unknown, supported?: LocaleOptionDto[]) => {
      if (Array.isArray(supported) && supported.length > 0) {
        setSupportedLanguages(supported);
      }
      const parsed = normalizeLocale(raw);
      if (parsed) {
        applyLocaleChange(parsed, { persist: true, notify: false });
      }
    },
    [applyLocaleChange]
  );

  const t = useMemo(() => {
    void dictRevision;
    return createTranslator(locale);
  }, [locale, dictRevision]);

  const value = useMemo<I18nContextValue>(
    () => ({ locale, supportedLanguages, setLocale, syncLocale, t }),
    [locale, supportedLanguages, setLocale, syncLocale, t]
  );

  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

export function useI18n(): I18nContextValue {
  return useContext(I18nContext);
}
