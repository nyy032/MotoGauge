import ko from './locales/ko.json';
import ja from './locales/ja.json';
import en from './locales/en.json';
import type { CurrencyCode, LanguageCode } from '../types/models';

const DICTIONARIES: Record<LanguageCode, Record<string, unknown>> = {
  ko,
  ja,
  en,
};

function getNestedValue(obj: Record<string, unknown>, path: string): string | undefined {
  const parts = path.split('.');
  let current: unknown = obj;
  for (const part of parts) {
    if (current && typeof current === 'object' && part in (current as Record<string, unknown>)) {
      current = (current as Record<string, unknown>)[part];
    } else {
      return undefined;
    }
  }
  return typeof current === 'string' ? current : undefined;
}

export function translate(
  lang: LanguageCode,
  key: string,
  params?: Record<string, string | number>,
): string {
  const dict = DICTIONARIES[lang] ?? DICTIONARIES.en;
  let template = getNestedValue(dict, key) ?? getNestedValue(DICTIONARIES.en, key) ?? key;
  if (params) {
    for (const [k, v] of Object.entries(params)) {
      template = template.replace(new RegExp(`\\{\\{${k}\\}\\}`, 'g'), String(v));
    }
  }
  return template;
}

export function currencySymbol(currency: CurrencyCode): string {
  switch (currency) {
    case 'KRW':
      return '₩';
    case 'JPY':
      return '¥';
    case 'USD':
      return '$';
  }
}

export function formatMoney(amount: number, currency: CurrencyCode): string {
  const sym = currencySymbol(currency);
  if (currency === 'USD') {
    return `${sym}${amount.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  }
  return `${sym}${Math.round(amount).toLocaleString('en-US')}`;
}

export function formatDday(daysRemaining: number): string {
  if (daysRemaining === 0) return 'D-Day';
  if (daysRemaining > 0) return `D-${daysRemaining}`;
  return `D+${Math.abs(daysRemaining)}`;
}
