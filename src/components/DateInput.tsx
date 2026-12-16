import React, { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { Calendar, ChevronLeft, ChevronRight } from 'lucide-react';
import type { LanguageCode } from '../types/models';
import { translate } from '../i18n/i18n';
import { useAccessibleModal } from '../hooks/useAccessibleModal';
import { formatLocalDateIso } from '../utils/dateTimeUtils';

interface DateInputProps {
  id?: string;
  testId?: string;
  value: string;
  onChange: (val: string) => void;
  min?: string;
  max?: string;
  ariaLabel?: string;
  lang?: LanguageCode;
}

const WEEKDAYS_BY_LANG: Record<LanguageCode, string[]> = {
  ko: ['일', '월', '화', '수', '목', '금', '토'],
  ja: ['日', '月', '火', '水', '木', '金', '土'],
  en: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'],
};

const MONTHS_EN = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];

const MONTHS_EN_SHORT = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
];

function resolveLang(lang?: LanguageCode): LanguageCode {
  if (lang) return lang;
  if (typeof document !== 'undefined') {
    const docLang = document.documentElement.lang?.toLowerCase();
    if (docLang === 'ko' || docLang === 'ja' || docLang === 'en') return docLang;
  }
  return 'en';
}

function parseIsoDate(iso: string): { year: number; month: number; day: number } | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec((iso || '').trim());
  if (!m) return null;
  const year = Number(m[1]);
  const month = Number(m[2]); // 1..12
  const day = Number(m[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  return { year, month, day };
}

function toIsoDate(year: number, month: number, day: number): string {
  const y = String(year).padStart(4, '0');
  const m = String(month).padStart(2, '0');
  const d = String(day).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function formatCalendarHeaderDate(iso: string, lang: LanguageCode): string {
  const parsed = parseIsoDate(iso);
  if (!parsed) return translate(lang, 'common.selectDate');
  const d = new Date(parsed.year, parsed.month - 1, parsed.day);
  const weekday = WEEKDAYS_BY_LANG[lang][d.getDay()];
  if (lang === 'ko') {
    return `${parsed.year}년 ${parsed.month}월 ${parsed.day}일 (${weekday})`;
  }
  if (lang === 'ja') {
    return `${parsed.year}年${parsed.month}月${parsed.day}日 (${weekday})`;
  }
  return `${weekday}, ${MONTHS_EN_SHORT[parsed.month - 1]} ${parsed.day}, ${parsed.year}`;
}

export function formatCalendarMonthLabel(month: number, lang: LanguageCode): string {
  if (lang === 'ko') return `${month}월`;
  if (lang === 'ja') return `${month}月`;
  return `${MONTHS_EN[month - 1]}`;
}

/**
 * Fully localized custom date picker (ko / ja / en):
 * - Always follows MotoGauge's in-app language instead of the Android/OS system locale.
 * - Matches MotoGauge's Dark & Daylight themes cleanly and never clips YYYY-MM-DD in 2-col forms.
 * - Integrates with Android native hardware/gesture Back via useAccessibleModal.
 */
export const DateInput: React.FC<DateInputProps> = ({
  id,
  testId,
  value,
  onChange,
  min = '1970-01-01',
  max = '2099-12-31',
  ariaLabel,
  lang,
}) => {
  const resolvedLang = resolveLang(lang);
  const todayIso = useMemo(() => formatLocalDateIso(new Date()), []);
  const [open, setOpen] = useState(false);

  const initialParts = useMemo(() => {
    return parseIsoDate(value) ?? parseIsoDate(todayIso) ?? { year: 2026, month: 1, day: 1 };
  }, [value, todayIso]);

  const [viewYear, setViewYear] = useState(initialParts.year);
  const [viewMonth, setViewMonth] = useState(initialParts.month); // 1..12

  useEffect(() => {
    if (open) {
      const target = parseIsoDate(value) ?? parseIsoDate(todayIso);
      if (target) {
        setViewYear(target.year);
        setViewMonth(target.month);
      }
    }
  }, [open, value, todayIso]);

  const modalRef = useAccessibleModal(open, () => setOpen(false));

  const minParts = parseIsoDate(min) ?? { year: 1970, month: 1, day: 1 };
  const maxParts = parseIsoDate(max) ?? { year: 2099, month: 12, day: 31 };

  const yearOptions = useMemo(() => {
    const years: number[] = [];
    for (let y = maxParts.year; y >= minParts.year; y -= 1) {
      years.push(y);
    }
    return years;
  }, [minParts.year, maxParts.year]);

  const calendarCells = useMemo(() => {
    const firstWeekday = new Date(viewYear, viewMonth - 1, 1).getDay();
    const daysInMonth = new Date(viewYear, viewMonth, 0).getDate();
    const cells: Array<{ iso: string; day: number; disabled: boolean } | null> = [];
    for (let i = 0; i < firstWeekday; i += 1) {
      cells.push(null);
    }
    for (let day = 1; day <= daysInMonth; day += 1) {
      const iso = toIsoDate(viewYear, viewMonth, day);
      const disabled = Boolean((min && iso < min) || (max && iso > max));
      cells.push({ iso, day, disabled });
    }
    return cells;
  }, [viewYear, viewMonth, min, max]);

  const isTodaySelectable = (!min || todayIso >= min) && (!max || todayIso <= max);

  const handlePrevMonth = () => {
    if (viewMonth === 1) {
      if (viewYear > minParts.year) {
        setViewYear(viewYear - 1);
        setViewMonth(12);
      }
    } else {
      setViewMonth(viewMonth - 1);
    }
  };

  const handleNextMonth = () => {
    if (viewMonth === 12) {
      if (viewYear < maxParts.year) {
        setViewYear(viewYear + 1);
        setViewMonth(1);
      }
    } else {
      setViewMonth(viewMonth + 1);
    }
  };

  const handleSelectDay = (iso: string) => {
    onChange(iso);
    setOpen(false);
  };

  const handleSelectToday = () => {
    if (!isTodaySelectable) return;
    onChange(todayIso);
    setOpen(false);
  };

  const handleClear = () => {
    onChange('');
    setOpen(false);
  };

  const weekdays = WEEKDAYS_BY_LANG[resolvedLang];

  const modalContent = open ? (
    <div
      className="modal-overlay calendar-modal-overlay"
      role="dialog"
      aria-modal="true"
      aria-label={ariaLabel || translate(resolvedLang, 'common.openCalendar')}
      data-testid="custom-calendar-modal"
      onClick={(e) => {
        if (e.target === e.currentTarget) setOpen(false);
      }}
    >
      <div className="modal-card calendar-modal-card" ref={modalRef}>
        <div className="calendar-header">
          <div className="calendar-selected-label" data-testid="calendar-header-date">
            {formatCalendarHeaderDate(value || todayIso, resolvedLang)}
          </div>
          <div className="calendar-nav-row">
            <button
              type="button"
              className="calendar-nav-btn"
              onClick={handlePrevMonth}
              aria-label={translate(resolvedLang, 'common.prevMonth')}
            >
              <ChevronLeft size={18} />
            </button>

            <div className="calendar-ym-controls">
              <select
                className="calendar-year-select mono"
                value={viewYear}
                aria-label={translate(resolvedLang, 'common.selectYear')}
                onChange={(e) => setViewYear(Number(e.target.value))}
              >
                {yearOptions.map((y) => (
                  <option key={y} value={y}>
                    {resolvedLang === 'ko' ? `${y}년` : resolvedLang === 'ja' ? `${y}年` : String(y)}
                  </option>
                ))}
              </select>
              <span className="calendar-month-label" data-testid="calendar-month-label">
                {formatCalendarMonthLabel(viewMonth, resolvedLang)}
              </span>
            </div>

            <button
              type="button"
              className="calendar-nav-btn"
              onClick={handleNextMonth}
              aria-label={translate(resolvedLang, 'common.nextMonth')}
            >
              <ChevronRight size={18} />
            </button>
          </div>
        </div>

        <div className="calendar-weekdays" aria-hidden="true">
          {weekdays.map((wd, idx) => (
            <span
              key={wd}
              className={`calendar-weekday ${idx === 0 ? 'sun' : idx === 6 ? 'sat' : ''}`}
            >
              {wd}
            </span>
          ))}
        </div>

        <div className="calendar-grid" role="grid">
          {calendarCells.map((cell, idx) => {
            if (!cell) {
              return <span key={`empty-${idx}`} className="calendar-day-empty" />;
            }
            const isSelected = value === cell.iso;
            const isToday = todayIso === cell.iso;
            const colIdx = idx % 7;
            return (
              <button
                key={cell.iso}
                type="button"
                disabled={cell.disabled}
                data-date={cell.iso}
                className={`calendar-day mono ${isSelected ? 'selected' : ''} ${
                  isToday ? 'today' : ''
                } ${colIdx === 0 ? 'sun' : colIdx === 6 ? 'sat' : ''}`}
                onClick={() => handleSelectDay(cell.iso)}
              >
                {cell.day}
              </button>
            );
          })}
        </div>

        <div className="calendar-footer">
          <button
            type="button"
            className="btn btn-ghost calendar-footer-btn"
            data-testid="calendar-clear-btn"
            onClick={handleClear}
          >
            {translate(resolvedLang, 'common.clearDate')}
          </button>
          <div style={{ display: 'flex', gap: 8 }}>
            <button
              type="button"
              className="btn btn-ghost calendar-footer-btn"
              data-testid="calendar-today-btn"
              disabled={!isTodaySelectable}
              onClick={handleSelectToday}
            >
              {translate(resolvedLang, 'common.today')}
            </button>
            <button
              type="button"
              className="btn btn-secondary calendar-footer-btn"
              data-testid="calendar-cancel-btn"
              onClick={() => setOpen(false)}
            >
              {translate(resolvedLang, 'common.cancel')}
            </button>
          </div>
        </div>
      </div>
    </div>
  ) : null;

  return (
    <div className="date-input-wrap">
      <button
        type="button"
        id={id}
        data-testid={testId}
        className={`input mono date-input-trigger ${value ? '' : 'is-empty'}`}
        aria-label={ariaLabel || translate(resolvedLang, 'common.openCalendar')}
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => setOpen(true)}
      >
        <span className="date-input-value">
          {value || translate(resolvedLang, 'common.selectDate')}
        </span>
        <Calendar size={16} className="date-input-icon" aria-hidden="true" />
      </button>
      {modalContent && typeof document !== 'undefined'
        ? createPortal(modalContent, document.body)
        : null}
    </div>
  );
};
