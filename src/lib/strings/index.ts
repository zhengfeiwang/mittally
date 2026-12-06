import { en, type Strings } from './en.ts';
import { zh } from './zh.ts';

export type Locale = 'zh' | 'en';
export const DEFAULT_LOCALE: Locale = 'zh';
export const LOCALE_COOKIE = 'mittally_locale';

export function parseLocale(value: string | undefined | null): Locale {
	return value === 'en' ? 'en' : 'zh';
}

export function getStrings(locale: Locale): Strings {
	return locale === 'en' ? en : zh;
}

export { en, zh };
export type { Strings };
