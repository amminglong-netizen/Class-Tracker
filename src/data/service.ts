import { maxDate, minDate, monthRange, shiftMonth, type ISODate, type MonthRef } from '@/lib/dates';
import { applyPatch } from '@/lib/lessons';
import { missingLessonDates } from '@/lib/schedule';
import type { Lesson, LessonPatch } from '@/lib/types';
import type { Repository } from './repository';

/** How far back lessons are generated automatically when nothing older is being viewed. */
export const AUTO_GENERATE_MONTHS_BACK = 6;

/** Date range that must have lessons generated for the app + the month on screen. */
export function generationWindow(today: ISODate, viewed?: MonthRef): { from: ISODate; to: ISODate } {
  const cur = { year: Number(today.slice(0, 4)), month: Number(today.slice(5, 7)) };
  let from = monthRange(shiftMonth(cur, -AUTO_GENERATE_MONTHS_BACK)).from;
  let to = monthRange(cur).to;
  if (viewed) {
    const r = monthRange(viewed);
    from = minDate(from, r.from);
    to = maxDate(to, r.to);
  }
  return { from, to };
}

/**
 * Make sure every recurring lesson in [from, to] exists for all active
 * students. Idempotent: existing lessons (matched by student + original date)
 * are never duplicated, also with several devices at once — the database
 * unique constraint is the final guard.
 */
export async function ensureLessons(repo: Repository, from: ISODate, to: ISODate): Promise<number> {
  const [students, versions, existing] = await Promise.all([
    repo.listStudents(),
    repo.listScheduleVersions(),
    repo.listLessons({ from, to }),
  ]);
  const rows: { student_id: string; original_date: ISODate }[] = [];
  for (const s of students) {
    if (s.status !== 'active') continue;
    const v = versions.filter((x) => x.student_id === s.id);
    const ex = existing.filter((l) => l.student_id === s.id);
    for (const d of missingLessonDates(s, v, ex, from, to)) rows.push({ student_id: s.id, original_date: d });
  }
  return rows.length ? repo.insertLessons(rows) : 0;
}

/** Validate a transition locally (same rules as the DB), then save it. */
export async function updateLesson(repo: Repository, lesson: Lesson, patch: LessonPatch): Promise<Lesson> {
  applyPatch(lesson, patch); // throws LessonRuleError for impossible states
  return repo.updateLesson(lesson.id, patch, lesson.updated_at);
}
