import { displayStatus, isRescheduled } from '@/lib/lessons';
import type { Lesson, LessonStatus, StudentStatus } from '@/lib/types';
import { cn } from '@/lib/utils';
import { Badge } from './ui/badge';

/** Pending gray · Done green · Make-up orange · Cancelled light red · Absent red */
export const STATUS_STYLE: Record<LessonStatus, { cell: string; dot: string; badge: string }> = {
  pending: { cell: 'bg-slate-200 text-slate-800 border-slate-300', dot: 'bg-slate-400', badge: 'bg-slate-100 text-slate-700 border-slate-200' },
  done: { cell: 'bg-emerald-500 text-white border-emerald-600', dot: 'bg-emerald-500', badge: 'bg-emerald-50 text-emerald-700 border-emerald-200' },
  makeup: { cell: 'bg-orange-400 text-white border-orange-500', dot: 'bg-orange-400', badge: 'bg-orange-50 text-orange-700 border-orange-200' },
  cancelled: { cell: 'bg-red-100 text-red-700 border-red-200', dot: 'bg-red-200', badge: 'bg-red-50 text-red-600 border-red-100' },
  absent: { cell: 'bg-red-500 text-white border-red-600', dot: 'bg-red-500', badge: 'bg-red-100 text-red-700 border-red-200' },
};

export function LessonStatusBadge({ lesson, className }: { lesson: Pick<Lesson, 'status' | 'original_date' | 'actual_date'>; className?: string }) {
  return (
    <Badge className={cn(STATUS_STYLE[lesson.status].badge, isRescheduled(lesson) && lesson.status === 'done' && 'ring-1 ring-orange-300', className)}>
      <span className={cn('size-1.5 rounded-full', STATUS_STYLE[lesson.status].dot)} />
      {displayStatus(lesson)}
    </Badge>
  );
}

const STUDENT_STATUS: Record<StudentStatus, { label: string; cls: string }> = {
  active: { label: 'Active', cls: 'bg-emerald-50 text-emerald-700 border-emerald-200' },
  paused: { label: 'Paused', cls: 'bg-amber-50 text-amber-700 border-amber-200' },
  completed: { label: 'Completed', cls: 'bg-slate-100 text-slate-600 border-slate-200' },
};

export function StudentStatusBadge({ status }: { status: StudentStatus }) {
  return <Badge className={STUDENT_STATUS[status].cls}>{STUDENT_STATUS[status].label}</Badge>;
}

export function StatusLegend({ className }: { className?: string }) {
  const items: [LessonStatus, string][] = [
    ['pending', 'Pending'],
    ['done', 'Done'],
    ['makeup', 'Make-up'],
    ['cancelled', 'Cancelled'],
    ['absent', 'Absent'],
  ];
  return (
    <div className={cn('flex flex-wrap gap-x-3 gap-y-1 text-xs text-slate-600', className)}>
      {items.map(([s, label]) => (
        <span key={s} className="inline-flex items-center gap-1.5">
          <span className={cn('size-2.5 rounded-sm', STATUS_STYLE[s].dot)} />
          {label}
        </span>
      ))}
    </div>
  );
}
