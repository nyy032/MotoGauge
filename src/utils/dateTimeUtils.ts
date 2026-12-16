import type { LanguageCode } from '../types/models';

const LOCALE_MAP: Record<LanguageCode, string> = {
  ko: 'ko-KR',
  ja: 'ja-JP',
  en: 'en-US',
};

/**
 * R-02: Formats an ISO UTC timestamp into local 24-hour date/time string with timezone label:
 * e.g. `2026-12-17 00:05 (KST)` or `2026-12-17 00:05 (GMT+9)` on Android WebView.
 * Stored timestamps remain ISO UTC (`toISOString()`) for v1 compatibility.
 */
export function formatLocalDateTime(
  isoUtc: string | null | undefined,
  lang: LanguageCode = 'ko',
  timeZone?: string,
): string {
  if (!isoUtc) return '';
  const dt = new Date(isoUtc);
  if (Number.isNaN(dt.getTime())) return isoUtc;

  try {
    const formatter = new Intl.DateTimeFormat(LOCALE_MAP[lang] ?? 'en-US', {
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
      timeZoneName: 'short',
      ...(timeZone ? { timeZone } : {}),
    });

    const parts = formatter.formatToParts(dt);
    const get = (type: Intl.DateTimeFormatPartTypes) =>
      parts.find((p) => p.type === type)?.value ?? '';

    const year = get('year');
    const month = get('month').padStart(2, '0');
    const day = get('day').padStart(2, '0');
    const rawHour = get('hour').padStart(2, '0');
    const hour = rawHour === '24' ? '00' : rawHour;
    const minute = get('minute').padStart(2, '0');
    const tzName = get('timeZoneName').trim();

    if (year && month && day && hour && minute) {
      return tzName ? `${year}-${month}-${day} ${hour}:${minute} (${tzName})` : `${year}-${month}-${day} ${hour}:${minute}`;
    }
  } catch {
    // Fallback to manual local getters if Intl timeZoneName fails on older WebView
  }

  const y = dt.getFullYear();
  const m = String(dt.getMonth() + 1).padStart(2, '0');
  const d = String(dt.getDate()).padStart(2, '0');
  const hh = String(dt.getHours()).padStart(2, '0');
  const mm = String(dt.getMinutes()).padStart(2, '0');
  return `${y}-${m}-${d} ${hh}:${mm}`;
}

/**
 * R-02: Formats a Date (or ISO string) into local `YYYY-MM-DD` using Intl / local clock
 * so exported backup filenames match the user's local calendar date (never UTC-shifted).
 */
export function formatLocalDateIso(
  input: Date | string = new Date(),
  timeZone?: string,
): string {
  const dt = typeof input === 'string' ? new Date(input) : input;
  if (Number.isNaN(dt.getTime())) {
    const now = new Date();
    return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  }

  if (timeZone) {
    try {
      const parts = new Intl.DateTimeFormat('en-CA', {
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        timeZone,
      }).formatToParts(dt);
      const y = parts.find((p) => p.type === 'year')?.value;
      const m = parts.find((p) => p.type === 'month')?.value;
      const d = parts.find((p) => p.type === 'day')?.value;
      if (y && m && d) return `${y}-${m}-${d}`;
    } catch {
      // fall through
    }
  }

  const y = dt.getFullYear();
  const m = String(dt.getMonth() + 1).padStart(2, '0');
  const d = String(dt.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/**
 * P-07: Formats a `YYYY-MM` key into a localized Year-Month group header.
 */
export function formatYearMonthHeader(yearMonth: string, lang: LanguageCode): string {
  const [yStr, mStr] = yearMonth.split('-');
  const y = Number(yStr);
  const m = Number(mStr);
  if (!y || !m) return yearMonth;
  if (lang === 'ko') return `${y}년 ${m}월`;
  if (lang === 'ja') return `${y}年${m}月`;
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  return `${months[m - 1] ?? mStr} ${y}`;
}
