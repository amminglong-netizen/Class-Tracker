import { describe, expect, it } from 'vitest';
import { LocalRepository, memoryStore } from '../src/data/localRepository';
import { StaleDataError } from '../src/data/repository';
import { ensureLessons, generationWindow, updateLesson } from '../src/data/service';
import { cancelMakeup, LessonRuleError, markDone, revert, scheduleMakeup, studentProgress, summarize, lessonsInRange } from '../src/lib/lessons';
import type { StudentInput } from '../src/lib/types';
import { assignCycles, unpaidStartedCycles } from '../src/lib/cycles';

const trangInput: StudentInput = {
  name: 'Trang', phone: '0901234567', course: 'IELTS 6.5', start_date: '2026-11-01', end_date: null,
  total_paid_lessons: 16, lessons_per_cycle: 8, notes: null, status: 'active',
};

describe('LocalRepository + service (same rules as the database)', () => {
  it('end-to-end: create student → generate → make-up → done', async () => {
    const repo = new LocalRepository(memoryStore());
    const trang = await repo.saveStudent(trangInput, [1, 3], '2026-11-30');
    expect(await ensureLessons(repo, '2026-12-01', '2026-12-31')).toBe(9);
    expect(await ensureLessons(repo, '2026-12-01', '2026-12-31')).toBe(0); // refresh → no duplicates

    let l = (await repo.listLessons({ studentId: trang.id })).find((x) => x.original_date === '2026-12-07')!;
    l = await updateLesson(repo, l, { ...scheduleMakeup(l, '2026-12-10'), note: 'Bận đi công tác' });
    expect(l).toMatchObject({ status: 'makeup', original_date: '2026-12-07', actual_date: '2026-12-10' });
    l = await updateLesson(repo, l, markDone(l));
    expect(l.status).toBe('done');
    expect(l.completed_at).toBeTruthy();
    expect(() => markDone(l)).toThrow(LessonRuleError); // cannot complete twice
    await expect(updateLesson(repo, l, { status: 'pending' })).rejects.toBeInstanceOf(LessonRuleError); // pending must be on original date

    const all = await repo.listLessons({ studentId: trang.id });
    expect(all).toHaveLength(9);
    expect(summarize(lessonsInRange(all, '2026-12-01', '2026-12-31'))).toMatchObject({ total: 9, done: 1, makeupDone: 1, pending: 8 });
    expect(studentProgress(trang, all)).toMatchObject({ completed: 1, remaining: 15 });

    const ev = await repo.listEvents({ lessonId: l.id });
    expect(ev.map((e) => [e.old_status, e.new_status])).toEqual([['makeup', 'done'], ['pending', 'makeup']]);
  });

  it('cancel / move make-up and undo', async () => {
    const repo = new LocalRepository(memoryStore());
    const s = await repo.saveStudent(trangInput, [1, 3], '2026-11-30');
    await ensureLessons(repo, '2026-12-01', '2026-12-31');
    let l = (await repo.listLessons({ studentId: s.id })).find((x) => x.original_date === '2026-12-14')!;
    l = await updateLesson(repo, l, scheduleMakeup(l, '2026-12-15'));
    l = await updateLesson(repo, l, scheduleMakeup(l, '2026-12-18'));
    l = await updateLesson(repo, l, cancelMakeup(l));
    expect(l).toMatchObject({ status: 'pending', actual_date: '2026-12-14' });
    l = await updateLesson(repo, l, markDone(l));
    l = await updateLesson(repo, l, revert(l));
    expect(l.status).toBe('pending');
    expect(l.completed_at).toBeNull();
  });

  it('rejects a stale update from another device', async () => {
    const store = memoryStore();
    const phone = new LocalRepository(store);
    const laptop = new LocalRepository(store);
    const s = await phone.saveStudent(trangInput, [1], '2026-11-30');
    await ensureLessons(phone, '2026-12-01', '2026-12-31');
    const onPhone = (await phone.listLessons({ studentId: s.id }))[0];
    const onLaptop = (await laptop.listLessons({ studentId: s.id }))[0];
    await updateLesson(phone, onPhone, markDone(onPhone));
    await expect(updateLesson(laptop, onLaptop, { status: 'absent' })).rejects.toBeInstanceOf(StaleDataError);
  });

  it('schedule change keeps history and does not resurrect removed days', async () => {
    const repo = new LocalRepository(memoryStore());
    const s = await repo.saveStudent(trangInput, [1, 3], '2026-11-30');
    await ensureLessons(repo, '2026-11-01', '2026-12-31');
    const dec2 = (await repo.listLessons({ studentId: s.id })).find((x) => x.original_date === '2026-12-02')!;
    await updateLesson(repo, dec2, markDone(dec2));
    await repo.saveStudent({ ...trangInput, id: s.id }, [2], '2026-12-10'); // switch to Tuesdays from 10/12
    await ensureLessons(repo, '2026-11-01', '2026-12-31');
    const dates = (await repo.listLessons({ studentId: s.id })).map((l) => l.original_date).sort();
    expect(dates.filter((d) => d < '2026-12-10')).toEqual([
      '2026-11-02', '2026-11-04', '2026-11-09', '2026-11-11', '2026-11-16', '2026-11-18', '2026-11-23', '2026-11-25', '2026-11-30', '2026-12-02', '2026-12-07', '2026-12-09',
    ]);
    expect(dates.filter((d) => d >= '2026-12-10')).toEqual(['2026-12-15', '2026-12-22', '2026-12-29']);
  });

  it('backup → restore restores identical data', async () => {
    const repo = new LocalRepository(memoryStore());
    const s = await repo.saveStudent(trangInput, [1, 3], '2026-11-30');
    await ensureLessons(repo, '2026-12-01', '2026-12-31');
    const l = (await repo.listLessons({ studentId: s.id }))[0];
    await updateLesson(repo, l, markDone(l));
    const backup = JSON.parse(JSON.stringify(await repo.exportBackup()));
    const fresh = new LocalRepository(memoryStore());
    await fresh.restoreBackup(backup);
    expect(await fresh.listLessons()).toEqual(await repo.listLessons());
    expect(await fresh.listEvents()).toEqual(await repo.listEvents());
    await expect(fresh.restoreBackup({ ...backup, app: 'other' })).rejects.toThrow();
  });

  it('records tuition payments per tháng học, kept through edits and backups', async () => {
    const repo = new LocalRepository(memoryStore());
    const s = await repo.saveStudent(trangInput, [1, 3], '2026-11-30');
    await ensureLessons(repo, '2026-11-01', '2026-12-31');
    await repo.setPayment(s.id, 1, { cycle: 1, paid_at: '2026-11-01', amount: 1200000, note: null });
    await repo.setPayment(s.id, 2, { cycle: 2, paid_at: '2026-11-28', amount: null, note: 'chuyển khoản' });
    await repo.saveStudent({ ...trangInput, id: s.id, name: 'Trang Nguyễn' }, [1, 3], '2026-11-30'); // edit keeps payments
    let st = (await repo.listStudents())[0];
    expect(st.payments?.map((p) => p.cycle)).toEqual([1, 2]);
    const { cycles } = assignCycles(await repo.listLessons({ studentId: s.id }), 8);
    expect(unpaidStartedCycles(st, cycles, '2026-12-31').map((c) => c.cycle)).toEqual([3]);
    await repo.setPayment(s.id, 2, null);
    st = (await repo.listStudents())[0];
    expect(st.payments?.map((p) => p.cycle)).toEqual([1]);
    const fresh = new LocalRepository(memoryStore());
    await fresh.restoreBackup(JSON.parse(JSON.stringify(await repo.exportBackup())));
    expect((await fresh.listStudents())[0].payments).toEqual([{ cycle: 1, paid_at: '2026-11-01', amount: 1200000, note: null }]);
  });

  it('generation window covers the viewed month', () => {
    expect(generationWindow('2026-11-30')).toEqual({ from: '2026-05-01', to: '2026-11-30' });
    expect(generationWindow('2026-11-30', { year: 2027, month: 2 })).toEqual({ from: '2026-05-01', to: '2027-02-28' });
    expect(generationWindow('2026-11-30', { year: 2025, month: 1 })).toEqual({ from: '2025-01-01', to: '2026-11-30' });
  });
});
