import { saveViaArtifact } from '@/data/artifactStore';
import { formatDate } from './dates';
import { displayStatus, isRescheduled } from './lessons';
import type { Lesson, Student } from './types';

function cell(v: unknown): string {
  const s = v === null || v === undefined ? '' : String(v);
  return /[",\n\r;]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/** CSV with UTF-8 BOM so Excel shows Vietnamese correctly. */
export function toCSV(header: string[], rows: unknown[][]): string {
  return '﻿' + [header, ...rows].map((r) => r.map(cell).join(',')).join('\r\n');
}

export function lessonsCSV(lessons: Lesson[], studentById: Map<string, Student>): string {
  return toCSV(
    ['Student', 'Course', 'Original Scheduled Date', 'Actual Lesson Date', 'Status', 'Make-up', 'Note', 'Created At', 'Updated At'],
    lessons.map((l) => {
      const s = studentById.get(l.student_id);
      return [s?.name, s?.course, formatDate(l.original_date), formatDate(l.actual_date), displayStatus(l), isRescheduled(l) ? 'Yes' : '', l.note, l.created_at, l.updated_at];
    }),
  );
}

export function studentsCSV(students: Student[], progress: Map<string, { completed: number; remaining: number }>): string {
  return toCSV(
    ['Student Name', 'Phone Number', 'Course / Class', 'Start Date', 'End Date', 'Total Paid Lessons', 'Completed', 'Remaining', 'Status', 'Notes'],
    students.map((s) => [
      s.name, s.phone, s.course, formatDate(s.start_date), formatDate(s.end_date), s.total_paid_lessons,
      progress.get(s.id)?.completed ?? 0, progress.get(s.id)?.remaining ?? s.total_paid_lessons, s.status, s.notes,
    ]),
  );
}

/** Save a file: via the Claude artifact downloads capability when running there, else a normal download. */
export async function downloadFile(filename: string, content: string, mime = 'text/csv;charset=utf-8'): Promise<void> {
  if (await saveViaArtifact(filename, content)) return;
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
