import type { ISODate } from './dates';

export type StudentStatus = 'active' | 'paused' | 'completed';
export type LessonStatus = 'pending' | 'done' | 'makeup' | 'cancelled' | 'absent';

export const STUDENT_STATUSES: StudentStatus[] = ['active', 'paused', 'completed'];
export const LESSON_STATUSES: LessonStatus[] = ['pending', 'done', 'makeup', 'cancelled', 'absent'];

export interface Student {
  id: string;
  name: string;
  phone: string | null;
  course: string | null;
  start_date: ISODate;
  end_date: ISODate | null;
  total_paid_lessons: number;
  /** Lessons that make up one "tháng học" (tuition month). Default 8. */
  lessons_per_cycle: number;
  /** Tuition payments, one per "tháng học" that has been paid. */
  payments?: Payment[];
  notes: string | null;
  status: StudentStatus;
  created_at: string;
  updated_at: string;
}

/**
 * A weekly schedule is versioned: each change creates a new version that is
 * effective from a given date. Dates before that keep the old schedule, so
 * past months never change when the schedule is edited.
 */
export interface ScheduleVersion {
  id: string;
  student_id: string;
  weekdays: number[]; // 0 = Sunday … 6 = Saturday
  effective_from: ISODate;
  created_at: string;
}

/**
 * One row per scheduled (recurring) lesson. A make-up is NOT a new row: it is
 * the same lesson moved to another date (actual_date ≠ original_date). This is
 * what guarantees a make-up is never counted twice.
 */
export interface Lesson {
  id: string;
  student_id: string;
  original_date: ISODate; // Original Scheduled Date – never changes
  actual_date: ISODate; // Actual Lesson Date (= make-up date when rescheduled)
  status: LessonStatus;
  note: string | null;
  completed_at: string | null;
  created_at: string;
  updated_at: string;
}

/** Tuition paid for one "tháng học" (cycle) of a student. */
export interface Payment {
  cycle: number;
  paid_at: ISODate;
  amount: number | null; // VND, optional
  note: string | null;
}

export type LessonPatch = Partial<Pick<Lesson, 'status' | 'actual_date' | 'note'>>;

export interface LessonEvent {
  id: string;
  lesson_id: string;
  student_id: string;
  old_status: LessonStatus | null;
  new_status: LessonStatus | null;
  old_date: ISODate | null;
  new_date: ISODate | null;
  old_note: string | null;
  new_note: string | null;
  created_at: string;
}

export interface Settings {
  /** If true, an "Absent" lesson uses up one of the paid lessons. */
  absent_counts_as_used: boolean;
  /** 1 = Monday, 0 = Sunday */
  week_starts_on: 0 | 1;
}

export const DEFAULT_SETTINGS: Settings = { absent_counts_as_used: false, week_starts_on: 1 };

export interface StudentInput {
  id?: string;
  name: string;
  phone: string | null;
  course: string | null;
  start_date: ISODate;
  end_date: ISODate | null;
  total_paid_lessons: number;
  lessons_per_cycle: number;
  notes: string | null;
  status: StudentStatus;
}

export interface Backup {
  app: 'student-lesson-tracker';
  version: 1;
  exported_at: string;
  settings: Settings;
  students: Student[];
  schedule_versions: ScheduleVersion[];
  lessons: Lesson[];
  lesson_events: LessonEvent[];
}
