/**
 * Date helpers that work on calendar dates ("YYYY-MM-DD") only.
 *
 * All arithmetic is done in UTC so that time zones and daylight-saving
 * changes can never shift a lesson to another day. Month lengths and leap
 * years come from the JS Date engine (Date.UTC(y, m, 0)), not hand-written
 * tables.
 */
export type ISODate = string;

const ISO_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const DAY_MS = 86_400_000;

export const WEEKDAYS = [0, 1, 2, 3, 4, 5, 6] as const; // 0 = Sunday … 6 = Saturday (JS convention)
export const WEEKDAY_LABELS_EN = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
export const WEEKDAY_LABELS_VI = ['Chủ nhật', 'Thứ 2', 'Thứ 3', 'Thứ 4', 'Thứ 5', 'Thứ 6', 'Thứ 7'];
export const WEEKDAY_SHORT_VI = ['CN', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7'];

export function isValidISODate(value: unknown): value is ISODate {
  if (typeof value !== 'string') return false;
  const m = ISO_RE.exec(value);
  if (!m) return false;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  if (mo < 1 || mo > 12 || d < 1) return false;
  return d <= daysInMonth(y, mo);
}

export function assertISODate(value: unknown, label = 'date'): asserts value is ISODate {
  if (!isValidISODate(value)) throw new Error(`Invalid ${label}: ${String(value)}`);
}

export function toUTCms(date: ISODate): number {
  assertISODate(date);
  const [y, m, d] = date.split('-').map(Number);
  return Date.UTC(y, m - 1, d);
}

export function fromUTCms(ms: number): ISODate {
  const dt = new Date(ms);
  const y = dt.getUTCFullYear();
  const m = dt.getUTCMonth() + 1;
  const d = dt.getUTCDate();
  return `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

export function makeISODate(year: number, month: number, day: number): ISODate {
  const s = `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  assertISODate(s);
  return s;
}

/** month is 1-12 */
export function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

export function isLeapYear(year: number): boolean {
  return daysInMonth(year, 2) === 29;
}

export function addDays(date: ISODate, n: number): ISODate {
  return fromUTCms(toUTCms(date) + n * DAY_MS);
}

export function weekdayOf(date: ISODate): number {
  return new Date(toUTCms(date)).getUTCDay();
}

export function compareDates(a: ISODate, b: ISODate): number {
  return a < b ? -1 : a > b ? 1 : 0; // ISO strings sort lexicographically
}

export function minDate(a: ISODate, b: ISODate): ISODate {
  return a <= b ? a : b;
}

export function maxDate(a: ISODate, b: ISODate): ISODate {
  return a >= b ? a : b;
}

export interface MonthRef {
  year: number;
  month: number; // 1-12
}

export function monthRange({ year, month }: MonthRef): { from: ISODate; to: ISODate } {
  return { from: makeISODate(year, month, 1), to: makeISODate(year, month, daysInMonth(year, month)) };
}

export function shiftMonth({ year, month }: MonthRef, delta: number): MonthRef {
  const idx = year * 12 + (month - 1) + delta;
  return { year: Math.floor(idx / 12), month: (idx % 12) + 1 };
}

export function monthOf(date: ISODate): MonthRef {
  const [y, m] = date.split('-').map(Number);
  return { year: y, month: m };
}

export function monthKey({ year, month }: MonthRef): string {
  return `${year}-${String(month).padStart(2, '0')}`;
}

/** Every date in [from, to] inclusive. */
export function eachDay(from: ISODate, to: ISODate): ISODate[] {
  const out: ISODate[] = [];
  for (let ms = toUTCms(from), end = toUTCms(to); ms <= end; ms += DAY_MS) out.push(fromUTCms(ms));
  return out;
}

/** Today's date in the device's local time zone (not UTC). */
export function todayISO(now: Date = new Date()): ISODate {
  return makeISODate(now.getFullYear(), now.getMonth() + 1, now.getDate());
}

/** 07/12/2026 */
export function formatDate(date: ISODate | null | undefined): string {
  if (!date) return '';
  const [y, m, d] = date.split('-');
  return `${d}/${m}/${y}`;
}

/** Thứ 2, 07/12/2026 */
export function formatDateLong(date: ISODate): string {
  return `${WEEKDAY_LABELS_VI[weekdayOf(date)]}, ${formatDate(date)}`;
}

export function formatMonth({ year, month }: MonthRef): string {
  return `Tháng ${month}/${year}`;
}

/**
 * The 6×7 (or 5×7) grid shown on the calendar, weeks starting on Monday by default.
 * Cells outside the month are null.
 */
export function monthGrid(ref: MonthRef, weekStartsOn: 0 | 1 = 1): (ISODate | null)[][] {
  const { from, to } = monthRange(ref);
  const lead = (weekdayOf(from) - weekStartsOn + 7) % 7;
  const cells: (ISODate | null)[] = Array(lead).fill(null);
  for (const d of eachDay(from, to)) cells.push(d);
  while (cells.length % 7 !== 0) cells.push(null);
  const weeks: (ISODate | null)[][] = [];
  for (let i = 0; i < cells.length; i += 7) weeks.push(cells.slice(i, i + 7));
  return weeks;
}
