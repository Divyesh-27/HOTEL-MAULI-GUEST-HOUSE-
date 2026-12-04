import { toLocalDateTimeString } from '@/utils/dateUtils';

/** Day, month and year of a revenue date, in local time (shared by the Revenue screen and the cloud upload). */
export const parseRevenueDate = (dateStr: string | null | undefined): { ymd: string; ym: string; year: string } | null => {
  if (!dateStr || typeof dateStr !== 'string') return null;
  const trimmed = dateStr.trim();
  if (!trimmed) return null;

  // 1. Convert via centralized local date/time helper to resolve UTC/midnight shifts
  const localDt = toLocalDateTimeString(trimmed);
  if (localDt && localDt.length >= 10) {
    const ymd = localDt.slice(0, 10);
    const ym = localDt.slice(0, 7);
    const year = localDt.slice(0, 4);
    return { ymd, ym, year };
  }

  // 2. Parse via new Date() for localized strings (e.g. "8/24/2026" or "8/24/2026, 5:30:00 PM")
  const parsed = new Date(trimmed);
  if (!isNaN(parsed.getTime())) {
    const y = parsed.getFullYear().toString();
    const m = String(parsed.getMonth() + 1).padStart(2, '0');
    const d = String(parsed.getDate()).padStart(2, '0');
    return {
      ymd: `${y}-${m}-${d}`,
      ym: `${y}-${m}`,
      year: y,
    };
  }

  // 3. Fallback regex for non-standard slash format (e.g. M/D/YYYY)
  const slashMatch = trimmed.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/);
  if (slashMatch) {
    const part1 = slashMatch[1].padStart(2, '0');
    const part2 = slashMatch[2].padStart(2, '0');
    const year = slashMatch[3];
    return {
      ymd: `${year}-${part1}-${part2}`,
      ym: `${year}-${part1}`,
      year: year,
    };
  }

  return null;
};
