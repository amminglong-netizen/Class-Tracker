import { addDays, type ISODate } from './dates';
import { regularDates } from './schedule';
import type { Lesson, ScheduleVersion, Settings, Student } from './types';

export const DEFAULT_LESSONS_PER_CYCLE = 8;

/**
 * "Tháng học": lessons are counted in packages (default 8 lessons = 1 month of
 * tuition), per student, regardless of calendar months. A student starting on
 * 30/11 has lessons 1–8 in month 1 even if 7 of them fall in December.
 *
 * Lessons that use a slot, in date order: everything except Cancelled, and
 * Absent only when absent lessons count as used. A make-up keeps its single
 * slot (it is the same lesson, just moved), so it never adds a lesson.
 */
export function usesSlot(l: Lesson, settings: Pick<Settings, 'absent_counts_as_used'>): boolean {
  if (l.status === 'cancelled') return false;
  if (l.status === 'absent') return settings.absent_counts_as_used;
  return true;
}

export interface CyclePosition {
  cycle: number; // 1-based "tháng học"
  index: number; // 1-based position inside the cycle (1..perCycle)
}

export interface CycleSummary {
  cycle: number;
  from: ISODate;
  to: ISODate;
  scheduled: number; // lessons placed in this cycle so far (≤ perCycle)
  done: number;
  complete: boolean; // all perCycle lessons done
}

export function perCycleOf(student: Partial<Pick<Student, 'lessons_per_cycle'>>): number {
  const n = Math.floor(Number(student.lessons_per_cycle));
  return n >= 1 ? n : DEFAULT_LESSONS_PER_CYCLE;
}

/** Position of each of the student's lessons inside its "tháng học". */
export function assignCycles(lessons: Lesson[], perCycle: number, settings: Pick<Settings, 'absent_counts_as_used'>) {
  const ordered = lessons
    .filter((l) => usesSlot(l, settings))
    .sort((a, b) =>
      a.actual_date !== b.actual_date ? (a.actual_date < b.actual_date ? -1 : 1) : a.original_date < b.original_date ? -1 : a.original_date > b.original_date ? 1 : a.id < b.id ? -1 : 1,
    );
  const positions = new Map<string, CyclePosition>();
  const cycles: CycleSummary[] = [];
  ordered.forEach((l, i) => {
    const cycle = Math.floor(i / perCycle) + 1;
    const index = (i % perCycle) + 1;
    positions.set(l.id, { cycle, index });
    let c = cycles[cycle - 1];
    if (!c) c = cycles[cycle - 1] = { cycle, from: l.actual_date, to: l.actual_date, scheduled: 0, done: 0, complete: false };
    c.to = l.actual_date;
    c.scheduled++;
    if (l.status === 'done' || (l.status === 'absent' && settings.absent_counts_as_used)) c.done++;
  });
  for (const c of cycles) c.complete = c.done >= perCycle;
  return { positions, cycles };
}

/**
 * The cycle the student is in now: the first one not yet completed
 * (or the last one if every scheduled cycle is complete).
 */
export function currentCycle(cycles: CycleSummary[]): CycleSummary | undefined {
  return cycles.find((c) => !c.complete) ?? cycles[cycles.length - 1];
}

/**
 * Everything the UI shows about a student's "tháng học". For the last,
 * not-yet-full month the end date is projected from the weekly schedule.
 */
export function cycleInfo(student: Student, lessons: Lesson[], versions: ScheduleVersion[], settings: Pick<Settings, 'absent_counts_as_used'>) {
  const perCycle = perCycleOf(student);
  const { positions, cycles } = assignCycles(lessons, perCycle, settings);
  const current = currentCycle(cycles);
  let projectedEnd: ISODate | null = null;
  const last = cycles[cycles.length - 1];
  if (last && last.scheduled < perCycle) {
    const upcoming = regularDates(student, versions, addDays(last.to, 1), addDays(last.to, 400));
    projectedEnd = upcoming[perCycle - last.scheduled - 1] ?? null;
  }
  return { perCycle, positions, cycles, current, projectedEnd, lastCycle: last };
}

/** End date of a cycle: real if full, projected for the last one. */
export function cycleEnd(c: CycleSummary, info: { perCycle: number; projectedEnd: ISODate | null; lastCycle?: CycleSummary }): { date: ISODate | null; projected: boolean } {
  if (c.scheduled >= info.perCycle) return { date: c.to, projected: false };
  return { date: c === info.lastCycle ? info.projectedEnd : c.to, projected: true };
}
