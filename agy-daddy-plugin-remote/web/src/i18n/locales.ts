import type { SupportedLocale } from '../types';
import type { I18nMessages } from './types';
import { en } from './locales/en';
import { es } from './locales/es';
import { fr } from './locales/fr';
import { it } from './locales/it';
import { ja } from './locales/ja';
import { ko } from './locales/ko';
import { pt } from './locales/pt';
import { ru } from './locales/ru';
import { zhCN } from './locales/zh-CN';
import { zhTW } from './locales/zh-TW';

export {
  zhCN as ZH_CN,
  en as EN,
  zhTW as ZH_TW,
  ja as JA,
  ko as KO,
  es as ES,
  pt as PT,
  fr as FR,
  ru as RU,
  it as IT
};

export const LOCALE_DICTS: Record<SupportedLocale, I18nMessages> = {
  'zh-CN': zhCN,
  en,
  'zh-TW': zhTW,
  ja,
  ko,
  es,
  pt,
  fr,
  ru,
  it
};
