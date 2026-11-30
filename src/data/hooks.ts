import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useMemo } from 'react';
import { toast } from 'sonner';
import { todayISO, type ISODate, type MonthRef } from '@/lib/dates';
import type { Backup, Lesson, LessonPatch, Payment, Settings, Student, StudentInput } from '@/lib/types';
import { DEFAULT_SETTINGS } from '@/lib/types';
import { errorMessage } from '@/lib/utils';
import { repository as repo, storageKind } from './client';
import { StaleDataError } from './repository';
import { ensureLessons, generationWindow, updateLesson } from './service';

export const keys = {
  students: ['students'] as const,
  versions: ['versions'] as const,
  lessons: ['lessons'] as const,
  events: ['events'] as const,
  settings: ['settings'] as const,
};

export function useStudents() {
  return useQuery({ queryKey: keys.students, queryFn: () => repo.listStudents() });
}

export function useScheduleVersions() {
  return useQuery({ queryKey: keys.versions, queryFn: () => repo.listScheduleVersions() });
}

export function useSettings() {
  const q = useQuery({ queryKey: keys.settings, queryFn: () => repo.getSettings() });
  return { ...q, settings: q.data ?? DEFAULT_SETTINGS };
}

/**
 * All lessons of the teacher. Before reading, the recurring lessons for the
 * last months, the current month and the month on screen are generated
 * (idempotent), so the calendar always shows the full schedule.
 */
export function useLessons(viewed?: MonthRef) {
  const today = todayISO();
  const win = generationWindow(today, viewed);
  return useQuery({
    queryKey: [...keys.lessons, win.from, win.to],
    queryFn: async () => {
      await ensureLessons(repo, win.from, win.to);
      return repo.listLessons();
    },
    placeholderData: keepPreviousData,
  });
}

export function useLessonEvents(filter: { lessonId?: string; studentId?: string; limit?: number } = {}, enabled = true) {
  return useQuery({
    queryKey: [...keys.events, filter],
    queryFn: () => repo.listEvents(filter),
    enabled,
  });
}

/** Keeps all open tabs/devices in sync. */
export function useLiveSync() {
  const qc = useQueryClient();
  useEffect(() => repo.subscribe(() => void qc.invalidateQueries()), [qc]);
}

function useInvalidateAll() {
  const qc = useQueryClient();
  return () => qc.invalidateQueries();
}

export function useSaveStudent() {
  const invalidate = useInvalidateAll();
  return useMutation({
    mutationFn: ({ input, weekdays }: { input: StudentInput; weekdays: number[] }) => repo.saveStudent(input, weekdays, todayISO()),
    onSuccess: () => invalidate(),
  });
}

export function useSetPayment() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ studentId, cycle, payment }: { studentId: string; cycle: number; payment: Payment | null }) => repo.setPayment(studentId, cycle, payment),
    onSuccess: (_s, v) => toast.success(v.payment ? `Đã ghi nhận đóng tiền tháng học ${v.cycle}` : `Đã bỏ đánh dấu đóng tiền tháng học ${v.cycle}`),
    onError: (e) => toast.error(errorMessage(e)),
    onSettled: () => void qc.invalidateQueries({ queryKey: keys.students }),
  });
}

export function useDeleteStudent() {
  const invalidate = useInvalidateAll();
  return useMutation({ mutationFn: (id: string) => repo.deleteStudent(id), onSuccess: () => invalidate() });
}

export function useUpdateLesson() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ lesson, patch }: { lesson: Lesson; patch: LessonPatch; successMessage?: string }) => updateLesson(repo, lesson, patch),
    onSuccess: (_l, vars) => {
      if (vars.successMessage) toast.success(vars.successMessage);
    },
    onError: (e) => toast.error(errorMessage(e)),
    onSettled: (_d, e) => {
      void qc.invalidateQueries({ queryKey: keys.lessons });
      void qc.invalidateQueries({ queryKey: keys.events });
      if (e instanceof StaleDataError) void qc.invalidateQueries();
    },
  });
}

export function useSaveSettings() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (s: Settings) => repo.saveSettings(s),
    onSuccess: (s) => qc.setQueryData(keys.settings, s),
    onError: (e) => toast.error(errorMessage(e)),
  });
}

export function useRestoreBackup() {
  const invalidate = useInvalidateAll();
  return useMutation({ mutationFn: (b: Backup) => repo.restoreBackup(b), onSuccess: () => invalidate() });
}

export const exportBackup = () => repo.exportBackup();
export const getStorageKind = () => storageKind;

/** Lessons indexed by student, plus a student lookup. */
export function useIndexes(students: Student[] | undefined, lessons: Lesson[] | undefined) {
  return useMemo(() => {
    const studentById = new Map((students ?? []).map((s) => [s.id, s]));
    const lessonsByStudent = new Map<string, Lesson[]>();
    for (const l of lessons ?? []) {
      const arr = lessonsByStudent.get(l.student_id) ?? [];
      arr.push(l);
      lessonsByStudent.set(l.student_id, arr);
    }
    return { studentById, lessonsByStudent };
  }, [students, lessons]);
}

export type { ISODate };

/** Everything most pages need, with lessons generated for `viewed` month. */
export function useAppData(viewed?: MonthRef) {
  const students = useStudents();
  const versions = useScheduleVersions();
  const lessons = useLessons(viewed);
  const { settings } = useSettings();
  const idx = useIndexes(students.data, lessons.data);
  return {
    students: students.data ?? [],
    versions: versions.data ?? [],
    lessons: lessons.data ?? [],
    settings,
    ...idx,
    isLoading: students.isLoading || versions.isLoading || lessons.isLoading,
    error: students.error ?? versions.error ?? lessons.error,
  };
}
