import type { ISODate } from '@/lib/dates';
import { applyPatch } from '@/lib/lessons';
import { applyScheduleVersion, lessonsToPrune, normalizeWeekdays, sameWeekdays, scheduleEffectiveDate } from '@/lib/schedule';
import {
  DEFAULT_SETTINGS,
  type Backup,
  type Lesson,
  type LessonEvent,
  type LessonPatch,
  type Payment,
  type ScheduleVersion,
  type Settings,
  type Student,
  type StudentInput,
} from '@/lib/types';
import { StaleDataError, validateBackup, type EventQuery, type LessonQuery, type Repository } from './repository';

interface DB {
  settings: Settings;
  students: Student[];
  schedule_versions: ScheduleVersion[];
  lessons: Lesson[];
  lesson_events: LessonEvent[];
}

const KEY = 'student-lesson-tracker:v1';

function uuid(): string {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) return crypto.randomUUID();
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    return (c === 'x' ? r : (r & 0x3) | 0x8).toString(16);
  });
}

/** Monotonic timestamps so optimistic-concurrency checks work within the same millisecond. */
let lastTs = 0;
function nowTs(): string {
  const t = Math.max(Date.now(), lastTs + 1);
  lastTs = t;
  return new Date(t).toISOString();
}

export interface KeyValueStore {
  get(): string | null;
  set(value: string): void;
  /** Called when the data was changed elsewhere (another device). */
  subscribe?(onChange: () => void): () => void;
}

export const browserStore: KeyValueStore = {
  get() {
    try {
      return localStorage.getItem(KEY);
    } catch {
      return null;
    }
  },
  set(v) {
    try {
      localStorage.setItem(KEY, v);
    } catch (e) {
      throw new Error('Không thể lưu dữ liệu trên thiết bị (bộ nhớ trình duyệt bị chặn hoặc đầy).', { cause: e });
    }
  },
};

export function memoryStore(initial: string | null = null): KeyValueStore {
  let v = initial;
  return { get: () => v, set: (x) => void (v = x) };
}

/**
 * Browser-only implementation (demo / offline). Behaves like the database:
 * same constraints, same history trigger, same schedule-change rules.
 */
export class LocalRepository implements Repository {
  readonly mode = 'local' as const;
  private memo: DB | null = null;

  constructor(private store: KeyValueStore = browserStore) {}

  private load(): DB {
    if (this.memo) return this.memo;
    const raw = this.store.get();
    let db: DB = { settings: { ...DEFAULT_SETTINGS }, students: [], schedule_versions: [], lessons: [], lesson_events: [] };
    if (raw) {
      try {
        db = { ...db, ...JSON.parse(raw) };
      } catch {
        /* corrupted storage → start empty but don't overwrite until next write */
      }
    }
    this.memo = db;
    return db;
  }

  /** Writes are all-or-nothing: mutate a copy, then persist and swap. */
  private tx<T>(fn: (db: DB) => T): T {
    const draft: DB = structuredClone(this.load());
    const result = fn(draft);
    this.store.set(JSON.stringify(draft));
    this.memo = draft;
    return result;
  }

  private reload() {
    this.memo = null;
  }

  async listStudents() {
    return [...this.load().students]
      .map((s) => ({ ...s, lessons_per_cycle: s.lessons_per_cycle || 8 }))
      .sort((a, b) => a.name.localeCompare(b.name, 'vi'));
  }

  async saveStudent(input: StudentInput, weekdaysIn: number[], today: ISODate) {
    const weekdays = normalizeWeekdays(weekdaysIn);
    if (!weekdays.length) throw new Error('Lịch học cố định phải có ít nhất một ngày.');
    if (!input.name.trim()) throw new Error('Vui lòng nhập tên học viên.');
    if (input.end_date && input.end_date < input.start_date) throw new Error('Ngày kết thúc phải sau ngày bắt đầu.');
    return this.tx((db) => {
      const ts = nowTs();
      const clean = {
        name: input.name.trim(),
        phone: input.phone?.trim() || null,
        course: input.course?.trim() || null,
        start_date: input.start_date,
        end_date: input.end_date || null,
        total_paid_lessons: Math.max(0, Math.floor(Number(input.total_paid_lessons) || 0)),
        lessons_per_cycle: Math.min(100, Math.max(1, Math.floor(Number(input.lessons_per_cycle) || 8))),
        notes: input.notes?.trim() ? input.notes : null,
        status: input.status,
      };
      let student: Student;
      if (!input.id) {
        student = { id: uuid(), ...clean, created_at: ts, updated_at: ts };
        db.students.push(student);
        db.schedule_versions.push({ id: uuid(), student_id: student.id, weekdays, effective_from: student.start_date, created_at: ts });
      } else {
        const idx = db.students.findIndex((s) => s.id === input.id);
        if (idx < 0) throw new Error('Không tìm thấy học viên.');
        student = { ...db.students[idx], ...clean, updated_at: ts };
        db.students[idx] = student;
        const mine = db.schedule_versions.filter((v) => v.student_id === student.id);
        const latest = [...mine].sort((a, b) => (a.effective_from < b.effective_from ? 1 : -1))[0];
        if (!latest || !sameWeekdays(latest.weekdays, weekdays)) {
          const effective = scheduleEffectiveDate(student, today);
          const next = applyScheduleVersion(mine, { id: uuid(), student_id: student.id, weekdays, effective_from: effective, created_at: ts });
          db.schedule_versions = [...db.schedule_versions.filter((v) => v.student_id !== student.id), ...next];
        }
      }
      this.syncStudentLessons(db, student, today);
      return student;
    });
  }

  /** Mirrors public.sync_student_lessons */
  private syncStudentLessons(db: DB, student: Student, today: ISODate) {
    const versions = db.schedule_versions.filter((v) => v.student_id === student.id);
    const lessons = db.lessons.filter((l) => l.student_id === student.id);
    const touched = new Set(db.lesson_events.filter((e) => e.student_id === student.id).map((e) => e.lesson_id));
    const drop = new Set(lessonsToPrune(student, versions, lessons, touched, today).map((l) => l.id));
    if (drop.size) db.lessons = db.lessons.filter((l) => !drop.has(l.id));
  }

  async setPayment(studentId: string, cycle: number, payment: Payment | null) {
    return this.tx((db) => {
      const idx = db.students.findIndex((s) => s.id === studentId);
      if (idx < 0) throw new Error('Không tìm thấy học viên.');
      const others = (db.students[idx].payments ?? []).filter((p) => p.cycle !== cycle);
      const payments = payment ? [...others, { ...payment, cycle }].sort((a, b) => a.cycle - b.cycle) : others;
      const next = { ...db.students[idx], payments, updated_at: nowTs() };
      db.students[idx] = next;
      return next;
    });
  }

  async deleteStudent(id: string) {
    this.tx((db) => {
      db.students = db.students.filter((s) => s.id !== id);
      db.schedule_versions = db.schedule_versions.filter((v) => v.student_id !== id);
      db.lessons = db.lessons.filter((l) => l.student_id !== id);
      db.lesson_events = db.lesson_events.filter((e) => e.student_id !== id);
    });
  }

  async listScheduleVersions() {
    return [...this.load().schedule_versions];
  }

  async listLessons(q: LessonQuery = {}) {
    return this.load().lessons.filter((l) => {
      if (q.studentId && l.student_id !== q.studentId) return false;
      if (q.from && q.to) {
        const inOrig = l.original_date >= q.from && l.original_date <= q.to;
        const inActual = l.actual_date >= q.from && l.actual_date <= q.to;
        return inOrig || inActual;
      }
      return true;
    });
  }

  async insertLessons(rows: { student_id: string; original_date: ISODate }[]) {
    if (!rows.length) return 0;
    return this.tx((db) => {
      const have = new Set(db.lessons.map((l) => `${l.student_id}|${l.original_date}`));
      const studentIds = new Set(db.students.map((s) => s.id));
      let n = 0;
      for (const r of rows) {
        const k = `${r.student_id}|${r.original_date}`;
        if (have.has(k) || !studentIds.has(r.student_id)) continue; // unique (student_id, original_date)
        have.add(k);
        const ts = nowTs();
        db.lessons.push({
          id: uuid(), student_id: r.student_id, original_date: r.original_date, actual_date: r.original_date,
          status: 'pending', note: null, completed_at: null, created_at: ts, updated_at: ts,
        });
        n++;
      }
      return n;
    });
  }

  async updateLesson(id: string, patch: LessonPatch, expectedUpdatedAt?: string) {
    this.reload(); // pick up changes from another tab before the concurrency check
    return this.tx((db) => {
      const idx = db.lessons.findIndex((l) => l.id === id);
      if (idx < 0) throw new Error('Không tìm thấy buổi học.');
      const old = db.lessons[idx];
      if (expectedUpdatedAt && old.updated_at !== expectedUpdatedAt) throw new StaleDataError();
      const next = applyPatch(old, patch); // same check constraints as the DB
      const ts = nowTs();
      next.updated_at = ts;
      if (next.status === 'done' && old.status !== 'done') next.completed_at = ts;
      if (next.status !== 'done') next.completed_at = null;
      db.lessons[idx] = next;
      // mirrors trigger tg_lessons_log_change
      if (old.status !== next.status || old.actual_date !== next.actual_date || (old.note ?? null) !== (next.note ?? null)) {
        db.lesson_events.push({
          id: uuid(), lesson_id: id, student_id: old.student_id,
          old_status: old.status, new_status: next.status, old_date: old.actual_date, new_date: next.actual_date,
          old_note: old.note ?? null, new_note: next.note ?? null, created_at: ts,
        });
      }
      return next;
    });
  }

  async listEvents(q: EventQuery = {}) {
    let ev = this.load().lesson_events.filter((e) => (!q.lessonId || e.lesson_id === q.lessonId) && (!q.studentId || e.student_id === q.studentId));
    ev = [...ev].sort((a, b) => (a.created_at < b.created_at ? 1 : -1));
    return q.limit ? ev.slice(0, q.limit) : ev;
  }

  async getSettings() {
    return { ...DEFAULT_SETTINGS, ...this.load().settings };
  }

  async saveSettings(s: Settings) {
    return this.tx((db) => (db.settings = { ...s }));
  }

  async exportBackup(): Promise<Backup> {
    const db = this.load();
    return {
      app: 'student-lesson-tracker', version: 1, exported_at: new Date().toISOString(), settings: db.settings,
      students: db.students, schedule_versions: db.schedule_versions, lessons: db.lessons, lesson_events: db.lesson_events,
    };
  }

  async restoreBackup(backup: Backup) {
    const b = validateBackup(backup);
    this.tx((db) => {
      db.settings = { ...DEFAULT_SETTINGS, ...b.settings };
      db.students = b.students;
      db.schedule_versions = b.schedule_versions;
      db.lessons = b.lessons;
      db.lesson_events = b.lesson_events;
    });
  }

  subscribe(onChange: () => void) {
    if (this.store.subscribe) {
      return this.store.subscribe(() => {
        this.reload();
        onChange();
      });
    }
    const handler = (e: StorageEvent) => {
      if (e.key === KEY) {
        this.reload();
        onChange();
      }
    };
    if (typeof window === 'undefined') return () => {};
    window.addEventListener('storage', handler);
    return () => window.removeEventListener('storage', handler);
  }
}
