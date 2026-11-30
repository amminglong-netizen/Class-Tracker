/**
 * Runs the real Supabase migration on an in-process PostgreSQL (PGlite) with a
 * minimal stub of Supabase's `auth` schema, then exercises the business rules
 * at the database level: RLS, constraints, history trigger, schedule versioning,
 * make-up flow and backup/restore.
 */
import { PGlite } from '@electric-sql/pglite';
import { readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import { regularDates, lessonsToPrune } from '../src/lib/schedule';
import type { Lesson, ScheduleVersion, Student } from '../src/lib/types';

const migration = readFileSync(new URL('../supabase/migrations/20261130000000_init.sql', import.meta.url), 'utf8');
const UID_A = '00000000-0000-0000-0000-00000000000a';
const UID_B = '00000000-0000-0000-0000-00000000000b';

let db: PGlite;

async function as<T>(uid: string, fn: () => Promise<T>): Promise<T> {
  await db.exec(`set role authenticated; select set_config('request.jwt.claim.sub', '${uid}', false);`);
  try {
    return await fn();
  } finally {
    await db.exec(`reset role;`);
  }
}
const q = async <T = Record<string, unknown>>(sql: string, params: unknown[] = []) => (await db.query<T>(sql, params)).rows;

beforeAll(async () => {
  db = new PGlite();
  await db.exec(`
    create role authenticated nologin;
    create role anon nologin;
    create schema auth;
    create table auth.users (id uuid primary key);
    create function auth.uid() returns uuid language sql stable as
      $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
    grant usage on schema auth to authenticated, anon;
    grant execute on function auth.uid() to authenticated, anon;
    insert into auth.users values ('${UID_A}'), ('${UID_B}');
  `);
  await db.exec(migration);
  await db.exec(`
    grant usage on schema public to authenticated;
    grant select, insert, update, delete on all tables in schema public to authenticated;
  `);
});

async function saveStudent(uid: string, s: Record<string, unknown>, weekdays: number[], today: string) {
  return as(uid, async () => (await q<Student>(`select * from public.save_student($1::jsonb, $2::smallint[], $3::date)`, [JSON.stringify(s), weekdays, today]))[0]);
}
async function ensureMonth(uid: string, studentId: string, from: string, to: string) {
  return as(uid, async () => {
    const [student] = await q<Student>(`select id, start_date::text, end_date::text, status from students where id = $1`, [studentId]);
    const versions = await q<ScheduleVersion>(`select id, student_id, weekdays, effective_from::text from schedule_versions where student_id = $1`, [studentId]);
    for (const d of regularDates(student, versions, from, to)) {
      await q(`insert into lessons (student_id, original_date, actual_date) values ($1, $2, $2) on conflict (student_id, original_date) do nothing`, [studentId, d]);
    }
  });
}
const lessonsOf = (uid: string, studentId: string) =>
  as(uid, () => q<Lesson>(`select id, student_id, original_date::text, actual_date::text, status, note, completed_at from lessons where student_id = $1 order by original_date`, [studentId]));

describe('database (real migration on PostgreSQL)', () => {
  let trang: Student;

  it('creates a student with a weekly schedule', async () => {
    trang = await saveStudent(UID_A, { name: ' Trang ', course: 'IELTS', start_date: '2026-11-01', total_paid_lessons: 20, status: 'active' }, [3, 1, 1], '2026-11-30');
    expect(trang.name).toBe('Trang');
    const v = await as(UID_A, () => q(`select weekdays, effective_from::text from schedule_versions where student_id = $1`, [trang.id]));
    expect(v).toEqual([{ weekdays: [1, 3], effective_from: '2026-11-01' }]);
  });

  it('generating the month twice never duplicates lessons', async () => {
    await ensureMonth(UID_A, trang.id, '2026-12-01', '2026-12-31');
    await ensureMonth(UID_A, trang.id, '2026-12-01', '2026-12-31');
    const ls = await lessonsOf(UID_A, trang.id);
    expect(ls.map((l) => l.original_date)).toEqual([
      '2026-12-02', '2026-12-07', '2026-12-09', '2026-12-14', '2026-12-16', '2026-12-21', '2026-12-23', '2026-12-28', '2026-12-30',
    ]);
    await expect(as(UID_A, () => q(`insert into lessons (student_id, original_date, actual_date) values ($1, '2026-12-07', '2026-12-07')`, [trang.id]))).rejects.toThrow(/lessons_unique_original/);
  });

  it('make-up flow keeps the original date, logs history, completes once', async () => {
    const [l] = await as(UID_A, () => q<Lesson>(`select id from lessons where student_id = $1 and original_date = '2026-12-07'`, [trang.id]));
    await as(UID_A, () => q(`update lessons set status = 'makeup', actual_date = '2026-12-10', note = 'Trang bận' where id = $1`, [l.id]));
    await as(UID_A, () => q(`update lessons set status = 'done' where id = $1`, [l.id]));
    const [after] = await as(UID_A, () => q<Lesson & { completed_at: Date | null }>(`select original_date::text, actual_date::text, status, completed_at from lessons where id = $1`, [l.id]));
    expect(after).toMatchObject({ original_date: '2026-12-07', actual_date: '2026-12-10', status: 'done' });
    expect(after.completed_at).not.toBeNull();
    const ev = await as(UID_A, () => q(`select old_status, new_status, old_date::text, new_date::text, new_note from lesson_events where lesson_id = $1 order by created_at, new_status desc`, [l.id]));
    expect(ev).toHaveLength(2);
    expect(ev).toContainEqual({ old_status: 'pending', new_status: 'makeup', old_date: '2026-12-07', new_date: '2026-12-10', new_note: 'Trang bận' });
    expect(ev).toContainEqual({ old_status: 'makeup', new_status: 'done', old_date: '2026-12-10', new_date: '2026-12-10', new_note: 'Trang bận' });
    const [count] = await as(UID_A, () => q<{ n: number }>(`select count(*)::int n from lessons where student_id = $1 and status = 'done'`, [trang.id]));
    expect(count.n).toBe(1);
    // undo → completed_at cleared
    await as(UID_A, () => q(`update lessons set status = 'makeup' where id = $1`, [l.id]));
    const [undone] = await as(UID_A, () => q<{ completed_at: unknown }>(`select completed_at from lessons where id = $1`, [l.id]));
    expect(undone.completed_at).toBeNull();
    await as(UID_A, () => q(`update lessons set status = 'done' where id = $1`, [l.id]));
  });

  it('rejects impossible states and edits of the original date', async () => {
    const [l] = await as(UID_A, () => q<Lesson>(`select id from lessons where student_id = $1 and original_date = '2026-12-09'`, [trang.id]));
    await expect(as(UID_A, () => q(`update lessons set actual_date = '2026-12-11' where id = $1`, [l.id]))).rejects.toThrow(/lessons_pending_on_original/);
    await expect(as(UID_A, () => q(`update lessons set status = 'makeup' where id = $1`, [l.id]))).rejects.toThrow(/lessons_makeup_moved/);
    await expect(as(UID_A, () => q(`update lessons set original_date = '2026-12-10' where id = $1`, [l.id]))).rejects.toThrow(/cannot be changed/);
  });

  it('history cannot be written or edited by clients', async () => {
    await expect(as(UID_A, () => q(`insert into lesson_events (user_id, lesson_id, student_id) select user_id, id, student_id from lessons limit 1`))).rejects.toThrow();
    const r = await as(UID_A, () => q(`delete from lesson_events returning id`));
    expect(r).toHaveLength(0);
  });

  it('row level security isolates teachers', async () => {
    expect(await as(UID_B, () => q(`select * from students`))).toHaveLength(0);
    expect(await as(UID_B, () => q(`select * from lessons`))).toHaveLength(0);
    const upd = await as(UID_B, () => q(`update lessons set status = 'done' returning id`));
    expect(upd).toHaveLength(0);
    await expect(as(UID_B, () => q(`insert into lessons (student_id, original_date, actual_date) values ($1, '2027-01-04', '2027-01-04')`, [trang.id]))).rejects.toThrow();
  });

  it('schedule change applies to future lessons only; touched lessons and history are kept', async () => {
    // add a note to 16/12 (touched) and leave 23/12 untouched
    await as(UID_A, () => q(`update lessons set note = 'mang sách' where student_id = $1 and original_date = '2026-12-16'`, [trang.id]));
    const before = await lessonsOf(UID_A, trang.id);
    const versions = await as(UID_A, () => q<ScheduleVersion>(`select id, student_id, weekdays, effective_from::text from schedule_versions where student_id = $1`, [trang.id]));
    const touched = new Set((await as(UID_A, () => q<{ lesson_id: string }>(`select distinct lesson_id from lesson_events`))).map((r) => r.lesson_id));

    // teacher switches Trang to Mondays only on 10/12
    await saveStudent(UID_A, { ...trang, id: trang.id }, [1], '2026-12-10');
    const after = await lessonsOf(UID_A, trang.id);
    const removed = before.filter((b) => !after.some((a) => a.id === b.id)).map((l) => l.original_date);
    expect(removed).toEqual(['2026-12-23', '2026-12-30']); // untouched future Wednesdays
    expect(after.map((l) => l.original_date)).toContain('2026-12-02'); // past Wednesday kept
    expect(after.map((l) => l.original_date)).toContain('2026-12-09'); // Wednesday before the change kept
    expect(after.map((l) => l.original_date)).toContain('2026-12-16'); // has a note → kept

    // TypeScript implementation agrees with SQL
    const newVersions = await as(UID_A, () => q<ScheduleVersion>(`select id, student_id, weekdays, effective_from::text from schedule_versions where student_id = $1`, [trang.id]));
    expect(newVersions.map((v) => [v.weekdays, v.effective_from])).toEqual([[[1, 3], '2026-11-01'], [[1], '2026-12-11']]); // effective tomorrow
    const tsPruned = lessonsToPrune({ ...trang, status: 'active' }, newVersions, before as Lesson[], touched, '2026-12-10').map((l) => l.original_date);
    expect(tsPruned).toEqual(removed);
    void versions;

    // regenerating December does not bring removed days back
    await ensureMonth(UID_A, trang.id, '2026-12-01', '2026-12-31');
    expect((await lessonsOf(UID_A, trang.id)).map((l) => l.original_date)).not.toContain('2026-12-23');
    // November (history) still generates with the old Mon+Wed schedule
    await ensureMonth(UID_A, trang.id, '2026-11-01', '2026-11-30');
    const nov = (await lessonsOf(UID_A, trang.id)).filter((l) => l.original_date < '2026-12-01');
    expect(nov).toHaveLength(9);
  });

  it('pausing a student removes only untouched lessons after today', async () => {
    const minh = await saveStudent(UID_A, { name: 'Minh', start_date: '2026-12-01', total_paid_lessons: 8, status: 'active' }, [2, 4], '2026-12-01');
    await ensureMonth(UID_A, minh.id, '2026-12-01', '2026-12-31');
    await as(UID_A, () => q(`update lessons set status = 'done' where student_id = $1 and original_date = '2026-12-01'`, [minh.id]));
    await saveStudent(UID_A, { ...minh, status: 'paused' }, [2, 4], '2026-12-10');
    const rest = await lessonsOf(UID_A, minh.id);
    expect(rest.map((l) => l.original_date)).toEqual(['2026-12-01', '2026-12-03', '2026-12-08', '2026-12-10']);
  });

  it('backup → restore round-trips everything for the current user only', async () => {
    const snapshot = await as(UID_A, async () => ({
      app: 'student-lesson-tracker',
      version: 1,
      settings: { absent_counts_as_used: true, week_starts_on: 1 },
      students: await q(`select * from students`),
      schedule_versions: await q(`select * from schedule_versions`),
      lessons: await q(`select * from lessons`),
      lesson_events: await q(`select * from lesson_events`),
    }));
    const counts = { s: snapshot.students.length, l: snapshot.lessons.length, e: snapshot.lesson_events.length };
    // wipe and restore
    const res = await as(UID_A, () => q<{ r: { students: number; lessons: number; events: number } }>(`select public.restore_backup($1::jsonb) r`, [JSON.stringify(snapshot)]));
    expect(res[0].r).toEqual({ students: counts.s, lessons: counts.l, events: counts.e });
    const [{ n }] = await as(UID_A, () => q<{ n: number }>(`select count(*)::int n from lessons where status = 'done'`));
    expect(n).toBe(2);
    const [st] = await as(UID_A, () => q(`select absent_counts_as_used from user_settings`));
    expect(st).toEqual({ absent_counts_as_used: true });
    // user B restoring A's backup gets its own copy? No – ids clash → refused, A's data untouched
    await expect(as(UID_B, () => q(`select public.restore_backup($1::jsonb)`, [JSON.stringify(snapshot)]))).rejects.toThrow();
    expect(await as(UID_A, () => q(`select id from students`))).toHaveLength(counts.s);
  });
});
