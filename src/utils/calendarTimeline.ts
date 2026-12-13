import { addDays, type RoomDayStatus } from '@/utils/roomDayStatus';

/**
 * Calendar timeline layout (14 Dec 2026), the same as the phone's
 * src/screens/calendar/timeline.ts: rooms down the side, 30 days across,
 * consecutive days of one stay grouped into one bar.
 */
export const SPAN = 30;

export function windowDays(start: string, span: number = SPAN): string[] {
  return Array.from({ length: span }, (_, i) => addDays(start, i));
}

export type Segment =
  | { kind: 'booking'; start: number; span: number; status: RoomDayStatus; continuesBefore: boolean; continuesAfter: boolean }
  | { kind: 'blocked'; start: number; span: number }
  | { kind: 'free'; start: number; date: string; cleaning: boolean };

const bookingKey = (st: RoomDayStatus) => (st.booking ? `${st.fromHistory ? 'h' : 'b'}:${st.booking.id}` : null);

export function rowSegments(days: string[], statuses: RoomDayStatus[]): Segment[] {
  const out: Segment[] = [];
  let i = 0;
  while (i < days.length) {
    const st = statuses[i];
    const key = bookingKey(st);
    if (key) {
      let j = i + 1;
      while (j < days.length && bookingKey(statuses[j]) === key && (statuses[j].dayIndex ?? 0) > (statuses[j - 1].dayIndex ?? 0)) j++;
      const last = statuses[j - 1];
      out.push({
        kind: 'booking',
        start: i,
        span: j - i,
        status: st,
        continuesBefore: (st.dayIndex ?? 1) > 1,
        continuesAfter: (last.dayIndex ?? 1) < (last.nights ?? 1),
      });
      i = j;
    } else if (st.state === 'maintenance') {
      let j = i + 1;
      while (j < days.length && !bookingKey(statuses[j]) && statuses[j].state === 'maintenance') j++;
      out.push({ kind: 'blocked', start: i, span: j - i });
      i = j;
    } else {
      out.push({ kind: 'free', start: i, date: days[i], cleaning: !!st.cleaning });
      i++;
    }
  }
  return out;
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
export const monthShort = (m: number) => MONTHS[m - 1];

/** "02 – 31 Dec 2026", "28 Dec 2026 – 26 Jan 2027". */
export function rangeLabel(days: string[]): string {
  if (days.length === 0) return '';
  const [ay, am, ad] = days[0].split('-');
  const [by, bm, bd] = days[days.length - 1].split('-');
  if (ay === by && am === bm) return `${ad} – ${bd} ${monthShort(Number(bm))} ${by}`;
  if (ay === by) return `${ad} ${monthShort(Number(am))} – ${bd} ${monthShort(Number(bm))} ${by}`;
  return `${ad} ${monthShort(Number(am))} ${ay} – ${bd} ${monthShort(Number(bm))} ${by}`;
}

export function weekdayShort(day: string): string {
  const [y, m, d] = day.split('-').map(Number);
  return ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][new Date(y, m - 1, d).getDay()];
}
