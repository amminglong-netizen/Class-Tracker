import { describe, expect, it } from 'vitest';
import {
  addDays,
  daysInMonth,
  formatDate,
  isLeapYear,
  isValidISODate,
  monthGrid,
  monthRange,
  shiftMonth,
  todayISO,
  weekdayOf,
} from '../src/lib/dates';
import {
  applyScheduleVersion,
  currentWeekdays,
  lessonsToPrune,
  missingLessonDates,
  regularDates,
  scheduleEffectiveDate,
  weekdaysOn,
} from '../src/lib/schedule';
import {
  applyPatch,
  cancelMakeup,
  changeDate,
  displayStatus,
  findConflicts,
  LessonRuleError,
  markDone,
  revert,
  scheduleMakeup,
  setStatus,
  studentProgress,
  summarize,
} from '../src/lib/lessons';
import { assignCycles, currentCycle, perCycleOf } from '../src/lib/cycles';
import type { Lesson, ScheduleVersion, Student } from '../src/lib/types';

const MON = 1, TUE = 2, WED = 3, THU = 4, FRI = 5, SAT = 6, SUN = 0;

function student(over: Partial<Student> = {}): Student {
  return {
    id: 's1', name: 'Trang', phone: null, course: 'IELTS', start_date: '2026-11-01', end_date: null,
    total_paid_lessons: 20, lessons_per_cycle: 8, notes: null, status: 'active', created_at: '', updated_at: '', ...over,
  };
}
function version(weekdays: number[], effective_from: string, id = 'v' + effective_from): ScheduleVersion {
  return { id, student_id: 's1', weekdays, effective_from, created_at: '' };
}
let n = 0;
function lesson(original: string, over: Partial<Lesson> = {}): Lesson {
  return {
    id: 'l' + ++n, student_id: 's1', original_date: original, actual_date: original, status: 'pending',
    note: null, completed_at: null, created_at: '', updated_at: '', ...over,
  };
}

describe('dates', () => {
  it('knows month lengths and leap years', () => {
    expect(daysInMonth(2026, 2)).toBe(28);
    expect(daysInMonth(2028, 2)).toBe(29);
    expect(daysInMonth(2100, 2)).toBe(28); // divisible by 100, not by 400
    expect(daysInMonth(2000, 2)).toBe(29);
    expect(daysInMonth(2026, 4)).toBe(30);
    expect(daysInMonth(2026, 12)).toBe(31);
    expect(isLeapYear(2028)).toBe(true);
    expect(isLeapYear(2026)).toBe(false);
  });
  it('validates ISO dates strictly', () => {
    expect(isValidISODate('2028-02-29')).toBe(true);
    expect(isValidISODate('2026-02-29')).toBe(false);
    expect(isValidISODate('2026-13-01')).toBe(false);
    expect(isValidISODate('2026-4-01')).toBe(false);
    expect(isValidISODate('')).toBe(false);
  });
  it('computes weekdays correctly', () => {
    expect(weekdayOf('2026-12-01')).toBe(TUE);
    expect(weekdayOf('2026-12-07')).toBe(MON);
    expect(weekdayOf('2028-02-29')).toBe(TUE);
    expect(weekdayOf('2026-11-30')).toBe(MON);
  });
  it('does arithmetic across months / years', () => {
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(addDays('2028-02-28', 1)).toBe('2028-02-29');
    expect(addDays('2027-02-28', 1)).toBe('2027-03-01');
    expect(shiftMonth({ year: 2026, month: 12 }, 1)).toEqual({ year: 2027, month: 1 });
    expect(shiftMonth({ year: 2026, month: 1 }, -1)).toEqual({ year: 2025, month: 12 });
    expect(monthRange({ year: 2028, month: 2 })).toEqual({ from: '2028-02-01', to: '2028-02-29' });
  });
  it('uses the local calendar day for today', () => {
    expect(todayISO(new Date(2026, 10, 30, 23, 59))).toBe('2026-11-30');
  });
  it('builds a Monday-first month grid', () => {
    const g = monthGrid({ year: 2026, month: 12 }, 1);
    expect(g[0]).toEqual([null, '2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04', '2026-12-05', '2026-12-06']);
    expect(g.flat().filter(Boolean)).toHaveLength(31);
    const feb = monthGrid({ year: 2027, month: 2 }, 1); // Feb 2027 starts on Monday, 28 days → exactly 4 rows
    expect(feb).toHaveLength(4);
  });
  it('formats dd/mm/yyyy', () => expect(formatDate('2026-12-07')).toBe('07/12/2026'));
});

describe('schedule generation', () => {
  it('generates every Monday and Wednesday of 12/2026 (spec example)', () => {
    const dates = regularDates(student(), [version([MON, WED], '2026-11-01')], '2026-12-01', '2026-12-31');
    expect(dates.map(formatDate)).toEqual([
      '02/12/2026', '07/12/2026', '09/12/2026', '14/12/2026', '16/12/2026',
      '21/12/2026', '23/12/2026', '28/12/2026', '30/12/2026',
    ]);
  });
  it('handles leap-year February', () => {
    const d = regularDates(student({ start_date: '2028-01-01' }), [version([TUE], '2028-01-01')], '2028-02-01', '2028-02-29');
    expect(d).toEqual(['2028-02-01', '2028-02-08', '2028-02-15', '2028-02-22', '2028-02-29']);
    const d2 = regularDates(student({ start_date: '2027-01-01' }), [version([SUN, SAT], '2027-01-01')], '2027-02-01', '2027-02-28');
    expect(d2).toHaveLength(8);
  });
  it('respects start and end dates', () => {
    const s = student({ start_date: '2026-12-08', end_date: '2026-12-23' });
    expect(regularDates(s, [version([MON, WED], '2026-12-08')], '2026-12-01', '2026-12-31')).toEqual([
      '2026-12-09', '2026-12-14', '2026-12-16', '2026-12-21', '2026-12-23',
    ]);
  });
  it('does not generate for paused / completed students', () => {
    expect(regularDates(student({ status: 'paused' }), [version([MON], '2026-11-01')], '2026-12-01', '2026-12-31')).toEqual([]);
    expect(regularDates(student({ status: 'completed' }), [version([MON], '2026-11-01')], '2026-12-01', '2026-12-31')).toEqual([]);
  });
  it('is idempotent: no duplicates when the month is opened again', () => {
    const s = student();
    const v = [version([MON, WED], '2026-11-01')];
    const first = missingLessonDates(s, v, [], '2026-12-01', '2026-12-31');
    const existing = first.map((d) => lesson(d));
    expect(missingLessonDates(s, v, existing, '2026-12-01', '2026-12-31')).toEqual([]);
  });
  it('never re-creates a lesson that was moved to a make-up date', () => {
    const s = student();
    const v = [version([MON, WED], '2026-11-01')];
    const existing = regularDates(s, v, '2026-12-01', '2026-12-31').map((d) =>
      d === '2026-12-07' ? lesson(d, { status: 'makeup', actual_date: '2026-12-10' }) : lesson(d),
    );
    expect(missingLessonDates(s, v, existing, '2026-12-01', '2026-12-31')).toEqual([]);
  });
  it('schedule changes only apply from the effective date (history unchanged)', () => {
    let versions = [version([MON, WED], '2026-11-01')];
    versions = applyScheduleVersion(versions, version([TUE, FRI], '2026-12-15'));
    expect(weekdaysOn(versions, '2026-12-14')).toEqual([MON, WED]);
    expect(weekdaysOn(versions, '2026-12-15')).toEqual([TUE, FRI]);
    const dec = regularDates(student(), versions, '2026-12-01', '2026-12-31');
    expect(dec).toEqual(['2026-12-02', '2026-12-07', '2026-12-09', '2026-12-14', '2026-12-15', '2026-12-18', '2026-12-22', '2026-12-25', '2026-12-29']);
    // November is unaffected
    expect(regularDates(student(), versions, '2026-11-01', '2026-11-30')).toHaveLength(9);
  });
  it('a new version replaces versions planned on/after its date', () => {
    let versions = [version([MON], '2026-11-01'), version([TUE], '2027-01-01')];
    versions = applyScheduleVersion(versions, version([THU], '2026-12-20'));
    expect(versions.map((v) => v.effective_from)).toEqual(['2026-11-01', '2026-12-20']);
    expect(currentWeekdays(versions, '2026-12-01')).toEqual([THU]);
  });
  it('falls back to the earliest version for dates before it', () => {
    expect(weekdaysOn([version([FRI], '2026-12-01')], '2026-11-02')).toEqual([FRI]);
  });
  it('prunes only untouched future lessons that no longer match', () => {
    const versions = applyScheduleVersion([version([MON, WED], '2026-11-01')], version([MON], '2026-12-10'));
    const keepPast = lesson('2026-12-02'); // Wednesday before the change: matches the old version
    const wedFutureUntouched = lesson('2026-12-16');
    const wedFutureWithNote = lesson('2026-12-23', { note: 'mang sách' });
    const wedFutureDone = lesson('2026-12-30', { status: 'done' });
    const monFuture = lesson('2026-12-14');
    const touched = lesson('2026-12-09');
    const pruned = lessonsToPrune(student(), versions, [keepPast, wedFutureUntouched, wedFutureWithNote, wedFutureDone, monFuture, touched], new Set([touched.id]), '2026-12-10');
    expect(pruned.map((l) => l.original_date)).toEqual(['2026-12-16']);
  });
  it('schedule change takes effect tomorrow so today’s lesson is never removed', () => {
    expect(scheduleEffectiveDate(student(), '2026-11-30')).toBe('2026-12-01');
    expect(scheduleEffectiveDate(student({ start_date: '2027-01-05' }), '2026-11-30')).toBe('2027-01-05');
  });
  it('prunes all untouched future lessons when a student is paused', () => {
    const v = [version([MON, WED], '2026-11-01')];
    const ls = ['2026-11-30', '2026-12-02', '2026-12-07'].map((d) => lesson(d));
    expect(lessonsToPrune(student({ status: 'paused' }), v, ls, new Set(), '2026-12-01').map((l) => l.original_date)).toEqual(['2026-12-02', '2026-12-07']);
  });
});

describe('make-up lessons (spec scenario: Trang, 07/12 → 10/12)', () => {
  const s = student();
  const versions = [version([MON, WED], '2026-11-01')];

  it('full flow: schedule make-up, mark done, counted once', () => {
    const month = regularDates(s, versions, '2026-12-01', '2026-12-31').map((d) => lesson(d));
    const idx = month.findIndex((l) => l.original_date === '2026-12-07');
    let l = month[idx];
    l = applyPatch(l, { ...scheduleMakeup(l, '2026-12-10'), note: 'Trang bận việc gia đình' });
    expect(l.original_date).toBe('2026-12-07');
    expect(l.actual_date).toBe('2026-12-10');
    expect(displayStatus(l)).toBe('Make-up Scheduled');
    l = applyPatch(l, markDone(l));
    expect(l.status).toBe('done');
    expect(l.original_date).toBe('2026-12-07'); // original kept
    expect(displayStatus(l)).toBe('Done (học bù)');
    month[idx] = l;
    const sum = summarize(month);
    expect(sum.total).toBe(9); // still 9 lessons – make-up is not an extra lesson
    expect(sum.done).toBe(1);
    expect(sum.makeupDone).toBe(1);
    expect(sum.pending).toBe(8);
    expect(() => markDone(l)).toThrow(LessonRuleError); // cannot complete twice
    const p = studentProgress(s, month, { absent_counts_as_used: false, week_starts_on: 1 });
    expect(p).toMatchObject({ paid: 20, completed: 1, remaining: 19 });
  });
  it('counts a lesson once even if it appears in both months', () => {
    const l = lesson('2026-11-30', { status: 'done', actual_date: '2026-12-01' });
    expect(summarize([l, l]).done).toBe(1);
  });
  it('make-up date must differ from the original', () => {
    expect(() => scheduleMakeup(lesson('2026-12-07'), '2026-12-07')).toThrow(LessonRuleError);
    expect(() => scheduleMakeup(lesson('2026-12-07'), '2026-02-30')).toThrow(LessonRuleError);
  });
  it('can move the make-up to another date and cancel it', () => {
    let l = lesson('2026-12-07');
    l = applyPatch(l, scheduleMakeup(l, '2026-12-10'));
    l = applyPatch(l, scheduleMakeup(l, '2026-12-11'));
    expect(l).toMatchObject({ status: 'makeup', original_date: '2026-12-07', actual_date: '2026-12-11' });
    l = applyPatch(l, cancelMakeup(l));
    expect(l).toMatchObject({ status: 'pending', actual_date: '2026-12-07' });
    expect(() => cancelMakeup(l)).toThrow(LessonRuleError);
  });
  it('undo a mistaken Done returns to the right state', () => {
    let a = lesson('2026-12-02');
    a = applyPatch(a, markDone(a));
    expect(revert(a)).toEqual({ status: 'pending' });
    let b = lesson('2026-12-07');
    b = applyPatch(b, scheduleMakeup(b, '2026-12-10'));
    b = applyPatch(b, markDone(b));
    expect(revert(b)).toEqual({ status: 'makeup' });
    expect(() => revert(lesson('2026-12-09'))).toThrow(LessonRuleError);
  });
  it('cannot schedule a make-up on a done lesson without undo', () => {
    const l = lesson('2026-12-02', { status: 'done' });
    expect(() => scheduleMakeup(l, '2026-12-03')).toThrow(LessonRuleError);
  });
  it('absent lesson can get a make-up', () => {
    let l = applyPatch(lesson('2026-12-02'), { status: 'absent' });
    l = applyPatch(l, scheduleMakeup(l, '2026-12-05'));
    expect(l.status).toBe('makeup');
  });
  it('changeDate behaves like reschedule for upcoming lessons', () => {
    const l = lesson('2026-12-07');
    expect(changeDate(l, '2026-12-08')).toEqual({ status: 'makeup', actual_date: '2026-12-08' });
    const moved = { ...l, status: 'makeup' as const, actual_date: '2026-12-08' };
    expect(changeDate(moved, '2026-12-07')).toEqual({ status: 'pending', actual_date: '2026-12-07' });
    const done = { ...l, status: 'done' as const };
    expect(changeDate(done, '2026-12-08')).toEqual({ actual_date: '2026-12-08' });
  });
  it('invariants reject impossible states', () => {
    expect(() => applyPatch(lesson('2026-12-07'), { actual_date: '2026-12-08' })).toThrow(LessonRuleError);
    expect(() => applyPatch(lesson('2026-12-07'), { status: 'makeup' })).toThrow(LessonRuleError);
  });
  it('setStatus', () => {
    expect(setStatus(lesson('2026-12-07'), 'cancelled')).toEqual({ status: 'cancelled' });
    expect(() => setStatus(lesson('2026-12-07', { status: 'absent' }), 'absent')).toThrow(LessonRuleError);
  });
});

describe('conflict warnings', () => {
  const s = student();
  const versions = [version([MON, WED], '2026-11-01')];
  const dec = () => regularDates(s, versions, '2026-12-01', '2026-12-31').map((d) => lesson(d));

  it('warns when the make-up date is another regular lesson day', () => {
    const ls = dec();
    const target = ls.find((l) => l.original_date === '2026-12-07')!;
    const c = findConflicts({ lesson: target, date: '2026-12-09', student: s, versions, studentLessons: ls });
    expect(c.map((x) => x.kind)).toEqual(['same_student_lesson']);
  });
  it('no warning on a free day (10/12)', () => {
    const ls = dec();
    const target = ls.find((l) => l.original_date === '2026-12-07')!;
    expect(findConflicts({ lesson: target, date: '2026-12-10', student: s, versions, studentLessons: ls })).toEqual([]);
  });
  it('warns for a regular day in a month not generated yet', () => {
    const ls = dec();
    const target = ls.find((l) => l.original_date === '2026-12-30')!;
    const c = findConflicts({ lesson: target, date: '2027-01-04', student: s, versions, studentLessons: ls });
    expect(c.map((x) => x.kind)).toEqual(['regular_day']);
  });
  it('a day whose own lesson was moved away is free', () => {
    const ls = dec();
    const moved = ls.find((l) => l.original_date === '2026-12-09')!;
    Object.assign(moved, { status: 'makeup', actual_date: '2026-12-11' });
    const target = ls.find((l) => l.original_date === '2026-12-07')!;
    expect(findConflicts({ lesson: target, date: '2026-12-09', student: s, versions, studentLessons: ls })).toEqual([]);
  });
  it('warns when two make-ups land on the same day', () => {
    const ls = dec();
    Object.assign(ls[0], { status: 'makeup', actual_date: '2026-12-10' });
    const c = findConflicts({ lesson: ls[1], date: '2026-12-10', student: s, versions, studentLessons: ls });
    expect(c[0].kind).toBe('same_student_lesson');
  });
  it('mentions other students teaching that day and out-of-period dates', () => {
    const ls = dec();
    const other = { ...lesson('2026-12-10'), student_id: 's2' };
    const c = findConflicts({
      lesson: ls[1], date: '2026-12-10', student: { ...s, end_date: '2026-12-09' }, versions, studentLessons: ls,
      otherLessonsOnDate: [{ lesson: other, studentName: 'Minh' }],
    });
    expect(c.map((x) => x.kind)).toEqual(['outside_period', 'other_students']);
  });
});

describe('progress & counting', () => {
  it('absent may or may not consume a paid lesson', () => {
    const ls = [lesson('2026-12-02', { status: 'done' }), lesson('2026-12-07', { status: 'absent' }), lesson('2026-12-09', { status: 'cancelled' }), lesson('2026-12-14')];
    const s = student({ total_paid_lessons: 8 });
    expect(studentProgress(s, ls, { absent_counts_as_used: false, week_starts_on: 1 }).remaining).toBe(7);
    expect(studentProgress(s, ls, { absent_counts_as_used: true, week_starts_on: 1 }).remaining).toBe(6);
    expect(summarize(ls)).toMatchObject({ total: 4, done: 1, absent: 1, cancelled: 1, pending: 1 });
  });
});

void [THU, FRI, SAT, SUN];

describe('tháng học = 8 buổi (counted per student, not per calendar month)', () => {
  const settings = { absent_counts_as_used: false, week_starts_on: 1 as const };
  // student starts Monday 30/11/2026, Mon + Wed
  const s = student({ start_date: '2026-11-30' });
  const versions = [version([MON, WED], '2026-11-30')];
  const all = () => regularDates(s, versions, '2026-11-01', '2027-01-31').map((d) => lesson(d));

  it('month 1 = the first 8 lessons from 30/11, across the calendar month boundary', () => {
    const { positions, cycles } = assignCycles(all(), 8, settings);
    expect(cycles[0]).toMatchObject({ cycle: 1, from: '2026-11-30', to: '2026-12-23', scheduled: 8 });
    expect(cycles[1]).toMatchObject({ cycle: 2, from: '2026-12-28' });
    const ls = all();
    const pos = assignCycles(ls, 8, settings).positions;
    expect(pos.get(ls.find((l) => l.original_date === '2026-11-30')!.id)).toEqual({ cycle: 1, index: 1 });
    expect(pos.get(ls.find((l) => l.original_date === '2026-12-23')!.id)).toEqual({ cycle: 1, index: 8 });
    expect(pos.get(ls.find((l) => l.original_date === '2026-12-28')!.id)).toEqual({ cycle: 2, index: 1 });
    void positions;
  });
  it('a make-up keeps its slot; a cancelled lesson frees one', () => {
    const ls = all();
    const dec7 = ls.find((l) => l.original_date === '2026-12-07')!;
    Object.assign(dec7, { status: 'makeup', actual_date: '2026-12-10' });
    expect(assignCycles(ls, 8, settings).cycles[0]).toMatchObject({ scheduled: 8, to: '2026-12-23' });
    Object.assign(ls.find((l) => l.original_date === '2026-12-02')!, { status: 'cancelled' });
    expect(assignCycles(ls, 8, settings).cycles[0]).toMatchObject({ scheduled: 8, to: '2026-12-28' });
  });
  it('absent uses a slot only when configured', () => {
    const ls = all();
    Object.assign(ls[1], { status: 'absent' });
    expect(assignCycles(ls, 8, settings).cycles[0].to).toBe('2026-12-28');
    expect(assignCycles(ls, 8, { absent_counts_as_used: true }).cycles[0].to).toBe('2026-12-23');
  });
  it('a month is complete when all 8 are done; current = first incomplete', () => {
    const ls = all();
    ls.slice(0, 8).forEach((l) => (l.status = 'done'));
    const { cycles } = assignCycles(ls, 8, settings);
    expect(cycles[0].complete).toBe(true);
    expect(currentCycle(cycles)?.cycle).toBe(2);
  });
  it('defaults to 8 lessons per month', () => {
    expect(perCycleOf({})).toBe(8);
    expect(perCycleOf({ lessons_per_cycle: 12 })).toBe(12);
  });
});
