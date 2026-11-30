import type { SupabaseClient } from '@supabase/supabase-js';
import type { ISODate } from '@/lib/dates';
import { assertLessonInvariants } from '@/lib/lessons';
import { normalizeWeekdays } from '@/lib/schedule';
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

const PAGE = 1000;

function check<T>(res: { data: T | null; error: { message: string } | null }): T {
  if (res.error) throw new Error(res.error.message);
  return res.data as T;
}

export class SupabaseRepository implements Repository {
  readonly mode = 'supabase' as const;
  constructor(private sb: SupabaseClient) {}

  /** PostgREST returns at most 1000 rows per request: page through everything. */
  private async fetchAll<T>(build: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: { message: string } | null }>): Promise<T[]> {
    const out: T[] = [];
    for (let from = 0; ; from += PAGE) {
      const rows = check(await build(from, from + PAGE - 1)) ?? [];
      out.push(...rows);
      if (rows.length < PAGE) return out;
    }
  }

  async listStudents() {
    return this.fetchAll<Student>((a, b) => this.sb.from('students').select('*').order('name').range(a, b));
  }

  async saveStudent(input: StudentInput, weekdays: number[], today: ISODate) {
    const res = await this.sb.rpc('save_student', {
      p_student: input,
      p_weekdays: normalizeWeekdays(weekdays),
      p_today: today,
    });
    return check(res) as Student;
  }

  async setPayment(studentId: string, cycle: number, payment: Payment | null) {
    const { payments = [] } = check(await this.sb.from('students').select('payments').eq('id', studentId).single()) as { payments: Payment[] };
    const others = payments.filter((p) => p.cycle !== cycle);
    const next = payment ? [...others, { ...payment, cycle }].sort((a, b) => a.cycle - b.cycle) : others;
    return check(await this.sb.from('students').update({ payments: next }).eq('id', studentId).select('*').single()) as Student;
  }

  async deleteStudent(id: string) {
    check(await this.sb.from('students').delete().eq('id', id));
  }

  async listScheduleVersions() {
    return this.fetchAll<ScheduleVersion>((a, b) => this.sb.from('schedule_versions').select('*').order('effective_from').range(a, b));
  }

  async listLessons(q: LessonQuery = {}) {
    return this.fetchAll<Lesson>((a, b) => {
      let query = this.sb.from('lessons').select('*').order('actual_date').order('id');
      if (q.studentId) query = query.eq('student_id', q.studentId);
      if (q.from && q.to) {
        query = query.or(
          `and(original_date.gte.${q.from},original_date.lte.${q.to}),and(actual_date.gte.${q.from},actual_date.lte.${q.to})`,
        );
      }
      return query.range(a, b);
    });
  }

  async insertLessons(rows: { student_id: string; original_date: ISODate }[]) {
    if (!rows.length) return 0;
    let inserted = 0;
    for (let i = 0; i < rows.length; i += 500) {
      const chunk = rows.slice(i, i + 500).map((r) => ({ ...r, actual_date: r.original_date, status: 'pending' }));
      const data = check(
        await this.sb.from('lessons').upsert(chunk, { onConflict: 'student_id,original_date', ignoreDuplicates: true }).select('id'),
      );
      inserted += data?.length ?? 0;
    }
    return inserted;
  }

  async updateLesson(id: string, patch: LessonPatch, expectedUpdatedAt?: string) {
    let query = this.sb.from('lessons').update(patch).eq('id', id);
    if (expectedUpdatedAt) query = query.eq('updated_at', expectedUpdatedAt);
    const rows = check(await query.select('*')) as Lesson[];
    if (!rows.length) {
      if (expectedUpdatedAt) throw new StaleDataError();
      throw new Error('Không tìm thấy buổi học.');
    }
    assertLessonInvariants(rows[0]);
    return rows[0];
  }

  async listEvents(q: EventQuery = {}) {
    let query = this.sb.from('lesson_events').select('*').order('created_at', { ascending: false });
    if (q.lessonId) query = query.eq('lesson_id', q.lessonId);
    if (q.studentId) query = query.eq('student_id', q.studentId);
    if (q.limit) return check(await query.limit(q.limit)) as LessonEvent[];
    return this.fetchAll<LessonEvent>((a, b) => query.range(a, b));
  }

  async getSettings(): Promise<Settings> {
    const data = check(await this.sb.from('user_settings').select('absent_counts_as_used, week_starts_on').maybeSingle());
    return { ...DEFAULT_SETTINGS, ...(data ?? {}) } as Settings;
  }

  async saveSettings(s: Settings) {
    const { data } = await this.sb.auth.getSession();
    const user_id = data.session?.user.id;
    if (!user_id) throw new Error('Chưa đăng nhập.');
    check(
      await this.sb
        .from('user_settings')
        .upsert({ user_id, absent_counts_as_used: s.absent_counts_as_used, week_starts_on: s.week_starts_on }, { onConflict: 'user_id' }),
    );
    return s;
  }

  async exportBackup(): Promise<Backup> {
    const [settings, students, schedule_versions, lessons, lesson_events] = await Promise.all([
      this.getSettings(),
      this.listStudents(),
      this.listScheduleVersions(),
      this.listLessons(),
      this.fetchAll<LessonEvent>((a, b) => this.sb.from('lesson_events').select('*').order('created_at').range(a, b)),
    ]);
    return { app: 'student-lesson-tracker', version: 1, exported_at: new Date().toISOString(), settings, students, schedule_versions, lessons, lesson_events };
  }

  async restoreBackup(backup: Backup) {
    check(await this.sb.rpc('restore_backup', { p_backup: validateBackup(backup) }));
  }

  subscribe(onChange: () => void) {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const debounced = () => {
      clearTimeout(timer);
      timer = setTimeout(onChange, 300);
    };
    const channel = this.sb
      .channel('lesson-tracker-sync')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'lessons' }, debounced)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'students' }, debounced)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'schedule_versions' }, debounced)
      .subscribe();
    return () => {
      clearTimeout(timer);
      void this.sb.removeChannel(channel);
    };
  }
}
