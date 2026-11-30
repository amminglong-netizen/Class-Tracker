import { formatDate, isValidISODate, type ISODate } from './dates';
import { isRegularDay, isWithinStudentPeriod } from './schedule';
import type { Lesson, LessonPatch, LessonStatus, ScheduleVersion, Student } from './types';

export class LessonRuleError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'LessonRuleError';
  }
}

export const STATUS_LABEL: Record<LessonStatus, string> = {
  pending: 'Pending',
  done: 'Done',
  makeup: 'Make-up',
  cancelled: 'Cancelled',
  absent: 'Absent',
};

export const STATUS_LABEL_VI: Record<LessonStatus, string> = {
  pending: 'Chưa xác nhận',
  done: 'Đã dạy',
  makeup: 'Học bù đã hẹn',
  cancelled: 'Đã hủy',
  absent: 'Vắng mặt',
};

export function isRescheduled(l: Pick<Lesson, 'original_date' | 'actual_date'>): boolean {
  return l.actual_date !== l.original_date;
}

/** Status label shown in the UI, e.g. "Make-up Scheduled" / "Done (học bù)". */
export function displayStatus(l: Pick<Lesson, 'status' | 'original_date' | 'actual_date'>): string {
  if (l.status === 'makeup') return 'Make-up Scheduled';
  if (isRescheduled(l)) return `${STATUS_LABEL[l.status]} (học bù)`;
  return STATUS_LABEL[l.status];
}

// ---------------------------------------------------------------------------
// Transitions. Each returns the patch to save, or throws LessonRuleError.
// Invariants (also enforced by DB check constraints):
//   pending ⇒ actual_date = original_date
//   makeup  ⇒ actual_date ≠ original_date
// ---------------------------------------------------------------------------

/** One-tap "Mark Done". Works for pending lessons and scheduled make-ups. */
export function markDone(l: Lesson): LessonPatch {
  if (l.status === 'done') throw new LessonRuleError('Buổi học này đã được đánh dấu hoàn thành.');
  return { status: 'done' };
}

/**
 * Undo a mistaken Done / Absent / Cancelled. A lesson that had been moved goes
 * back to "Make-up Scheduled" on its make-up date; otherwise back to Pending.
 */
export function revert(l: Lesson): LessonPatch {
  if (l.status === 'pending' || l.status === 'makeup') throw new LessonRuleError('Buổi học đang ở trạng thái chờ, không cần hoàn tác.');
  return isRescheduled(l) ? { status: 'makeup' } : { status: 'pending' };
}

export function setStatus(l: Lesson, status: Extract<LessonStatus, 'cancelled' | 'absent'>): LessonPatch {
  if (l.status === status) throw new LessonRuleError(`Buổi học đã ở trạng thái ${STATUS_LABEL[status]}.`);
  return { status };
}

/**
 * Schedule (or move) a make-up. The lesson keeps its original date; only the
 * actual date changes, so it is still exactly one lesson.
 */
export function scheduleMakeup(l: Lesson, makeupDate: ISODate): LessonPatch {
  if (!isValidISODate(makeupDate)) throw new LessonRuleError('Ngày học bù không hợp lệ.');
  if (l.status === 'done') throw new LessonRuleError('Buổi học đã hoàn thành. Hãy hoàn tác trước nếu muốn xếp lịch học bù.');
  if (makeupDate === l.original_date) throw new LessonRuleError('Ngày học bù phải khác ngày học gốc.');
  if (l.status === 'makeup' && makeupDate === l.actual_date) throw new LessonRuleError('Buổi học bù đã được hẹn vào ngày này.');
  return { status: 'makeup', actual_date: makeupDate };
}

/** Cancel a scheduled make-up: the lesson returns to its original date as Pending. */
export function cancelMakeup(l: Lesson): LessonPatch {
  if (l.status !== 'makeup') throw new LessonRuleError('Buổi học này không có lịch học bù đang chờ.');
  return { status: 'pending', actual_date: l.original_date };
}

/**
 * "Chỉnh sửa ngày học". For a lesson that has not happened yet this is the same
 * as scheduling a make-up (or cancelling it if set back to the original day).
 * For a lesson already Done/Absent/Cancelled only the recorded date changes.
 */
export function changeDate(l: Lesson, date: ISODate): LessonPatch {
  if (!isValidISODate(date)) throw new LessonRuleError('Ngày không hợp lệ.');
  if (date === l.actual_date) throw new LessonRuleError('Ngày mới trùng ngày hiện tại.');
  if (l.status === 'pending' || l.status === 'makeup') {
    return date === l.original_date ? { status: 'pending', actual_date: date } : { status: 'makeup', actual_date: date };
  }
  return { actual_date: date };
}

export function applyPatch(l: Lesson, patch: LessonPatch): Lesson {
  const next = { ...l, ...patch };
  assertLessonInvariants(next);
  return next;
}

export function assertLessonInvariants(l: Pick<Lesson, 'status' | 'original_date' | 'actual_date'>): void {
  if (!isValidISODate(l.original_date) || !isValidISODate(l.actual_date)) throw new LessonRuleError('Ngày học không hợp lệ.');
  if (l.status === 'pending' && l.actual_date !== l.original_date)
    throw new LessonRuleError('Buổi Pending phải ở đúng ngày học gốc.');
  if (l.status === 'makeup' && l.actual_date === l.original_date)
    throw new LessonRuleError('Buổi học bù phải có ngày khác ngày gốc.');
}

// ---------------------------------------------------------------------------
// Conflict detection for make-up / date changes
// ---------------------------------------------------------------------------

export type ConflictKind = 'same_student_lesson' | 'regular_day' | 'other_students' | 'outside_period' | 'not_active';

export interface Conflict {
  kind: ConflictKind;
  severity: 'warning' | 'info';
  message: string;
}

export function findConflicts(args: {
  lesson: Lesson;
  date: ISODate;
  student: Student;
  versions: ScheduleVersion[];
  /** all lessons of this student (any month) */
  studentLessons: Lesson[];
  /** lessons of other students on `date` */
  otherLessonsOnDate?: { lesson: Lesson; studentName: string }[];
}): Conflict[] {
  const { lesson, date, student, versions, studentLessons, otherLessonsOnDate = [] } = args;
  const out: Conflict[] = [];

  const clash = studentLessons.find((x) => x.id !== lesson.id && x.actual_date === date && x.status !== 'cancelled');
  if (clash) {
    out.push({
      kind: 'same_student_lesson',
      severity: 'warning',
      message: isRescheduled(clash)
        ? `Ngày ${formatDate(date)} đã có một buổi học bù khác của ${student.name} (buổi gốc ${formatDate(clash.original_date)}).`
        : `Ngày ${formatDate(date)} trùng lịch học định kỳ của ${student.name}.`,
    });
  } else if (date !== lesson.original_date && isRegularDay(student, versions, date)) {
    // a recurring day whose lesson has not been generated yet (e.g. next month)
    const recordForDay = studentLessons.find((x) => x.original_date === date);
    if (!recordForDay) {
      out.push({
        kind: 'regular_day',
        severity: 'warning',
        message: `Ngày ${formatDate(date)} là ngày học định kỳ của ${student.name} — nguy cơ trùng lịch.`,
      });
    }
  }

  if (!isWithinStudentPeriod(student, date)) {
    out.push({
      kind: 'outside_period',
      severity: 'warning',
      message: `Ngày ${formatDate(date)} nằm ngoài thời gian học của ${student.name}.`,
    });
  }

  const others = otherLessonsOnDate.filter((o) => o.lesson.student_id !== student.id && o.lesson.status !== 'cancelled');
  if (others.length) {
    const names = [...new Set(others.map((o) => o.studentName))].join(', ');
    out.push({ kind: 'other_students', severity: 'info', message: `Ngày này bạn cũng có lịch dạy: ${names}.` });
  }
  return out;
}

// ---------------------------------------------------------------------------
// Counting. Every lesson row is counted at most once, by its actual date.
// ---------------------------------------------------------------------------

export interface LessonSummary {
  total: number; // all lessons in scope (incl. cancelled)
  done: number;
  pending: number; // not happened yet: pending + scheduled make-ups
  makeupScheduled: number;
  makeupDone: number;
  makeupTotal: number; // lessons that were moved (any status)
  cancelled: number;
  absent: number;
}

export function summarize(lessons: Lesson[]): LessonSummary {
  const s: LessonSummary = { total: 0, done: 0, pending: 0, makeupScheduled: 0, makeupDone: 0, makeupTotal: 0, cancelled: 0, absent: 0 };
  const seen = new Set<string>();
  for (const l of lessons) {
    if (seen.has(l.id)) continue; // defensive: a lesson is counted once even if passed twice
    seen.add(l.id);
    s.total++;
    if (isRescheduled(l)) s.makeupTotal++;
    switch (l.status) {
      case 'done':
        s.done++;
        if (isRescheduled(l)) s.makeupDone++;
        break;
      case 'pending':
        s.pending++;
        break;
      case 'makeup':
        s.pending++;
        s.makeupScheduled++;
        break;
      case 'cancelled':
        s.cancelled++;
        break;
      case 'absent':
        s.absent++;
        break;
    }
  }
  return s;
}

/** Lessons whose actual date falls inside [from, to]. */
export function lessonsInRange(lessons: Lesson[], from: ISODate, to: ISODate): Lesson[] {
  return lessons.filter((l) => l.actual_date >= from && l.actual_date <= to);
}

export interface StudentProgress {
  paid: number;
  /** lessons that count as learned: Done + Absent (an absent student still uses the lesson) */
  completed: number;
  absent: number;
  used: number; // = completed
  remaining: number; // may be negative = taught more than paid
  upcoming: number; // pending + scheduled make-ups (all dates)
  makeups: number;
}

/** Absent lessons count as learned (the slot is used); Cancelled lessons never count. */
export function studentProgress(student: Pick<Student, 'total_paid_lessons'>, lessons: Lesson[]): StudentProgress {
  const s = summarize(lessons);
  const used = s.done + s.absent;
  return {
    paid: student.total_paid_lessons,
    completed: used,
    absent: s.absent,
    used,
    remaining: student.total_paid_lessons - used,
    upcoming: s.pending,
    makeups: s.makeupTotal,
  };
}

export function sortByDate(lessons: Lesson[]): Lesson[] {
  return [...lessons].sort((a, b) => (a.actual_date === b.actual_date ? (a.original_date < b.original_date ? -1 : 1) : a.actual_date < b.actual_date ? -1 : 1));
}
