import { addDays, eachDay, maxDate, minDate, weekdayOf, type ISODate } from './dates';
import type { Lesson, ScheduleVersion, Student } from './types';

/**
 * Which weekdays apply on `date`: the latest version effective on or before
 * that date. If the date is before every version (e.g. the start date was moved
 * earlier), the earliest version is used.
 */
export function weekdaysOn(versions: ScheduleVersion[], date: ISODate): number[] {
  if (versions.length === 0) return [];
  let best: ScheduleVersion | null = null;
  let earliest: ScheduleVersion = versions[0];
  for (const v of versions) {
    if (v.effective_from < earliest.effective_from) earliest = v;
    if (v.effective_from <= date && (!best || v.effective_from > best.effective_from)) best = v;
  }
  return (best ?? earliest).weekdays;
}

/** The schedule that applies today / from now on. */
export function currentWeekdays(versions: ScheduleVersion[], today: ISODate): number[] {
  const future = versions.filter((v) => v.effective_from > today).sort((a, b) => (a.effective_from < b.effective_from ? -1 : 1));
  // if a change is already scheduled for the future, show the latest planned one
  if (future.length) return future[future.length - 1].weekdays;
  return weekdaysOn(versions, today);
}

export function isWithinStudentPeriod(student: Pick<Student, 'start_date' | 'end_date'>, date: ISODate): boolean {
  if (date < student.start_date) return false;
  if (student.end_date && date > student.end_date) return false;
  return true;
}

export function isRegularDay(
  student: Pick<Student, 'start_date' | 'end_date'>,
  versions: ScheduleVersion[],
  date: ISODate,
): boolean {
  return isWithinStudentPeriod(student, date) && weekdaysOn(versions, date).includes(weekdayOf(date));
}

/**
 * All recurring lesson dates for a student in [from, to].
 * Only active students get new lessons generated.
 */
export function regularDates(
  student: Pick<Student, 'start_date' | 'end_date' | 'status'>,
  versions: ScheduleVersion[],
  from: ISODate,
  to: ISODate,
): ISODate[] {
  if (student.status !== 'active' || versions.length === 0) return [];
  const start = maxDate(from, student.start_date);
  const end = student.end_date ? minDate(to, student.end_date) : to;
  if (start > end) return [];
  return eachDay(start, end).filter((d) => weekdaysOn(versions, d).includes(weekdayOf(d)));
}

/**
 * Dates that should exist in [from, to] but have no lesson row yet.
 * Matching is by original_date, so a lesson moved to another day is never re-created.
 */
export function missingLessonDates(
  student: Pick<Student, 'start_date' | 'end_date' | 'status'>,
  versions: ScheduleVersion[],
  existing: Pick<Lesson, 'original_date'>[],
  from: ISODate,
  to: ISODate,
): ISODate[] {
  const have = new Set(existing.map((l) => l.original_date));
  return regularDates(student, versions, from, to).filter((d) => !have.has(d));
}

/** A lesson the teacher has never touched (safe to remove when the schedule changes). */
export function isUntouched(lesson: Lesson, touchedLessonIds: Set<string>): boolean {
  return (
    lesson.status === 'pending' &&
    lesson.actual_date === lesson.original_date &&
    !(lesson.note && lesson.note.trim()) &&
    !touchedLessonIds.has(lesson.id)
  );
}

/**
 * Lessons to delete after a student's schedule / period / status changes.
 * Only lessons the teacher never touched are candidates. A candidate is removed when:
 *  - the student is no longer active and the lesson is after today, or
 *  - it falls outside the student's start/end dates, or
 *  - its weekday is not in the schedule version for that date.
 * Because schedules are versioned, past lessons still match their own version
 * and are never affected by a schedule change. Anything touched is kept.
 * Mirrors the SQL function public.sync_student_lessons.
 */
export function lessonsToPrune(
  student: Pick<Student, 'start_date' | 'end_date' | 'status'>,
  versions: ScheduleVersion[],
  lessons: Lesson[],
  touchedLessonIds: Set<string>,
  today: ISODate,
): Lesson[] {
  return lessons.filter((l) => {
    if (!isUntouched(l, touchedLessonIds)) return false;
    if (student.status !== 'active' && l.original_date > today) return true;
    if (!isWithinStudentPeriod(student, l.original_date)) return true;
    return !weekdaysOn(versions, l.original_date).includes(weekdayOf(l.original_date));
  });
}

/**
 * Applies a weekly-schedule change effective from `effectiveFrom`.
 * Versions starting on/after that date are replaced. Returns the new list.
 */
export function applyScheduleVersion(
  versions: ScheduleVersion[],
  next: ScheduleVersion,
): ScheduleVersion[] {
  return [...versions.filter((v) => v.effective_from < next.effective_from), next].sort((a, b) =>
    a.effective_from < b.effective_from ? -1 : 1,
  );
}

export function normalizeWeekdays(weekdays: number[]): number[] {
  return [...new Set(weekdays)].filter((d) => Number.isInteger(d) && d >= 0 && d <= 6).sort((a, b) => a - b);
}

export function sameWeekdays(a: number[], b: number[]): boolean {
  const x = normalizeWeekdays(a);
  const y = normalizeWeekdays(b);
  return x.length === y.length && x.every((d, i) => d === y[i]);
}

/**
 * A schedule change only affects future lessons: it takes effect tomorrow
 * (or on the start date if the student has not started yet).
 */
export function scheduleEffectiveDate(student: Pick<Student, 'start_date'>, today: ISODate): ISODate {
  return maxDate(addDays(today, 1), student.start_date);
}
