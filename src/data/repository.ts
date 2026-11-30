import type { ISODate } from '@/lib/dates';
import type { Backup, Lesson, LessonEvent, LessonPatch, Payment, ScheduleVersion, Settings, Student, StudentInput } from '@/lib/types';

export interface LessonQuery {
  studentId?: string;
  /** lessons whose original OR actual date is in [from, to] */
  from?: ISODate;
  to?: ISODate;
}

export interface EventQuery {
  lessonId?: string;
  studentId?: string;
  limit?: number;
}

/**
 * Storage abstraction. `SupabaseRepository` is the production implementation;
 * `LocalRepository` keeps data in the browser for demo / offline use and
 * mirrors the SQL triggers and functions exactly.
 */
export interface Repository {
  readonly mode: 'supabase' | 'local';

  listStudents(): Promise<Student[]>;
  /** Create/update a student and their weekly schedule (atomic). */
  saveStudent(input: StudentInput, weekdays: number[], today: ISODate): Promise<Student>;
  deleteStudent(id: string): Promise<void>;
  /** Mark a tháng học as paid (payment) or unpaid (null). */
  setPayment(studentId: string, cycle: number, payment: Payment | null): Promise<Student>;

  listScheduleVersions(): Promise<ScheduleVersion[]>;

  listLessons(query?: LessonQuery): Promise<Lesson[]>;
  /** Insert regular lessons; rows that already exist (same student + original date) are ignored. */
  insertLessons(rows: { student_id: string; original_date: ISODate }[]): Promise<number>;
  /**
   * Update one lesson. `expectedUpdatedAt` guards against overwriting a change
   * made on another device in the meantime (optimistic concurrency).
   */
  updateLesson(id: string, patch: LessonPatch, expectedUpdatedAt?: string): Promise<Lesson>;

  listEvents(query?: EventQuery): Promise<LessonEvent[]>;

  getSettings(): Promise<Settings>;
  saveSettings(settings: Settings): Promise<Settings>;

  exportBackup(): Promise<Backup>;
  restoreBackup(backup: Backup): Promise<void>;

  /** Subscribe to changes made elsewhere (other tab / device). Returns unsubscribe. */
  subscribe(onChange: () => void): () => void;
}

export class StaleDataError extends Error {
  constructor() {
    super('Buổi học vừa được thay đổi trên thiết bị khác. Dữ liệu đã được tải lại, vui lòng thử lại.');
    this.name = 'StaleDataError';
  }
}

export function validateBackup(data: unknown): Backup {
  const b = data as Backup;
  if (!b || typeof b !== 'object' || b.app !== 'student-lesson-tracker') throw new Error('File không phải bản sao lưu của Student Lesson Tracker.');
  for (const k of ['students', 'schedule_versions', 'lessons', 'lesson_events'] as const) {
    if (!Array.isArray(b[k])) throw new Error(`Bản sao lưu thiếu dữ liệu "${k}".`);
  }
  const studentIds = new Set(b.students.map((s) => s.id));
  for (const l of b.lessons) {
    if (!studentIds.has(l.student_id)) throw new Error('Bản sao lưu bị lỗi: có buổi học không thuộc học viên nào.');
  }
  return b;
}
