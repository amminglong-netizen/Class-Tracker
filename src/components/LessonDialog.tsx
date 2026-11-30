import { ArrowLeft, CalendarClock, Check, History, RotateCcw, TriangleAlert, Info, UserX, Ban, X } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { useLessonEvents, useUpdateLesson } from '@/data/hooks';
import { formatDate, formatDateLong, isValidISODate, type ISODate } from '@/lib/dates';
import {
  cancelMakeup,
  changeDate,
  findConflicts,
  isRescheduled,
  LessonRuleError,
  markDone,
  revert,
  scheduleMakeup,
  setStatus,
  STATUS_LABEL,
} from '@/lib/lessons';
import type { Lesson, LessonEvent, LessonPatch, ScheduleVersion, Student } from '@/lib/types';
import { cn, errorMessage } from '@/lib/utils';
import { toast } from 'sonner';
import { LessonStatusBadge, STATUS_STYLE } from './status';
import { Button } from './ui/button';
import { useConfirm } from './ui/confirm';
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogHeader, DialogTitle } from './ui/dialog';
import { Input, Textarea } from './ui/input';
import { Label } from './ui/label';

interface Ctx {
  lessons: Lesson[]; // all lessons (for conflicts)
  studentById: Map<string, Student>;
  versions: ScheduleVersion[];
  today: ISODate;
}

/** Popup for a calendar day: one lesson → details directly; several → pick one. */
export function DayDialog({ date, onClose, filterStudentId, ...ctx }: Ctx & { date: ISODate | null; onClose: () => void; filterStudentId?: string }) {
  const [picked, setPicked] = useState<string | null>(null);
  const onDay = useMemo(
    () => (date ? ctx.lessons.filter((l) => l.actual_date === date && (!filterStudentId || l.student_id === filterStudentId)) : []),
    [date, ctx.lessons, filterStudentId],
  );
  const movedAway = useMemo(
    () => (date ? ctx.lessons.filter((l) => l.original_date === date && isRescheduled(l) && (!filterStudentId || l.student_id === filterStudentId)) : []),
    [date, ctx.lessons, filterStudentId],
  );
  // A day with exactly one lesson opens that lesson directly. Keep showing it
  // even after it is moved to another day (e.g. right after scheduling a make-up).
  const autoId = onDay.length === 1 && movedAway.length === 0 ? onDay[0].id : null;
  const [pinned, setPinned] = useState<{ date: ISODate; id: string } | null>(null);
  if (date && autoId && pinned?.date !== date) setPinned({ date, id: autoId });
  if (!date && (pinned || picked)) {
    setPinned(null);
    setPicked(null);
  }
  const lessonId = picked ?? (date && pinned?.date === date ? pinned.id : autoId);
  const lesson = lessonId ? ctx.lessons.find((l) => l.id === lessonId) : undefined;

  return (
    <Dialog open={!!date} onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        {lesson ? (
          <LessonPanel lesson={lesson} {...ctx} onBack={picked ? () => setPicked(null) : undefined} />
        ) : (
          <>
            <DialogHeader>
              <DialogTitle>{date ? formatDateLong(date) : ''}</DialogTitle>
              <DialogDescription>{onDay.length ? `${onDay.length} buổi học` : 'Không có buổi học nào trong ngày này.'}</DialogDescription>
            </DialogHeader>
            <DialogBody className="space-y-2">
              {[...onDay, ...movedAway].map((l) => {
                const moved = l.actual_date !== date;
                return (
                  <button
                    key={l.id + (moved ? 'g' : '')}
                    onClick={() => setPicked(l.id)}
                    className="flex w-full items-center justify-between gap-3 rounded-xl border p-3 text-left hover:bg-slate-50"
                  >
                    <div className="min-w-0">
                      <div className="truncate font-medium">{ctx.studentById.get(l.student_id)?.name}</div>
                      <div className="text-xs text-slate-500">
                        {moved ? `Đã dời sang ${formatDate(l.actual_date)}` : isRescheduled(l) ? `Học bù cho buổi ${formatDate(l.original_date)}` : 'Lịch định kỳ'}
                      </div>
                    </div>
                    <LessonStatusBadge lesson={l} />
                  </button>
                );
              })}
            </DialogBody>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}

/** Popup for one known lesson (used from lists). */
export function LessonDialog({ lessonId, onClose, ...ctx }: Ctx & { lessonId: string | null; onClose: () => void }) {
  const lesson = lessonId ? ctx.lessons.find((l) => l.id === lessonId) : undefined;
  return (
    <Dialog open={!!lesson} onOpenChange={(o) => !o && onClose()}>
      <DialogContent>{lesson && <LessonPanel lesson={lesson} {...ctx} />}</DialogContent>
    </Dialog>
  );
}

function LessonPanel({ lesson, lessons, studentById, versions, today, onBack }: Ctx & { lesson: Lesson; onBack?: () => void }) {
  const student = studentById.get(lesson.student_id);
  const update = useUpdateLesson();
  const confirm = useConfirm();
  const [mode, setMode] = useState<'none' | 'makeup'>('none');
  const [newDate, setNewDate] = useState<string>('');
  const [reason, setReason] = useState(lesson.note ?? '');
  const [note, setNote] = useState(lesson.note ?? '');
  const [showHistory, setShowHistory] = useState(false);
  const events = useLessonEvents({ lessonId: lesson.id }, showHistory);

  useEffect(() => {
    setNote(lesson.note ?? '');
    setReason(lesson.note ?? '');
  }, [lesson.id, lesson.note]);
  useEffect(() => {
    setMode('none');
    setNewDate('');
  }, [lesson.id]);

  const studentVersions = useMemo(() => versions.filter((v) => v.student_id === lesson.student_id), [versions, lesson.student_id]);
  const studentLessons = useMemo(() => lessons.filter((l) => l.student_id === lesson.student_id), [lessons, lesson.student_id]);
  const conflicts = useMemo(() => {
    if (!student || !isValidISODate(newDate)) return [];
    return findConflicts({
      lesson,
      date: newDate,
      student,
      versions: studentVersions,
      studentLessons,
      otherLessonsOnDate: lessons
        .filter((l) => l.actual_date === newDate && l.student_id !== lesson.student_id)
        .map((l) => ({ lesson: l, studentName: studentById.get(l.student_id)?.name ?? '?' })),
    });
  }, [newDate, lesson, student, studentVersions, studentLessons, lessons, studentById]);

  const run = (build: () => LessonPatch, successMessage: string, after?: () => void) => {
    let patch: LessonPatch;
    try {
      patch = build();
    } catch (e) {
      toast.error(e instanceof LessonRuleError ? e.message : errorMessage(e));
      return;
    }
    update.mutate({ lesson, patch, successMessage }, { onSuccess: () => after?.() });
  };

  const onMarkDone = async () => {
    if (lesson.actual_date > today) {
      const ok = await confirm({
        title: 'Buổi học chưa tới ngày',
        description: `Buổi học ngày ${formatDate(lesson.actual_date)} chưa diễn ra. Vẫn đánh dấu Done?`,
        confirmText: 'Mark Done',
      });
      if (!ok) return;
    }
    run(() => markDone(lesson), isRescheduled(lesson) ? 'Đã hoàn thành buổi học bù' : 'Đã đánh dấu Done');
  };

  const isDone = lesson.status === 'done';
  const upcoming = lesson.status === 'pending' || lesson.status === 'makeup';
  const busy = update.isPending;
  const warnings = conflicts.filter((c) => c.severity === 'warning');

  const submitDate = async () => {
    if (!isValidISODate(newDate)) return toast.error('Vui lòng chọn ngày.');
    if (warnings.length) {
      const ok = await confirm({
        title: 'Cảnh báo trùng lịch',
        description: (
          <span className="block space-y-1">
            {warnings.map((w) => (
              <span key={w.kind} className="block">
                • {w.message}
              </span>
            ))}
            <span className="block pt-1">Bạn vẫn muốn tiếp tục?</span>
          </span>
        ),
        confirmText: 'Vẫn tiếp tục',
      });
      if (!ok) return;
    }
    if (isDone) {
      run(() => changeDate(lesson, newDate), `Đã sửa ngày học thành ${formatDate(newDate)}`, () => setMode('none'));
    } else {
      run(
        () => ({ ...scheduleMakeup(lesson, newDate), note: reason.trim() || null }),
        `Đã xếp lịch học bù ngày ${formatDate(newDate)}`,
        () => setMode('none'),
      );
    }
  };

  return (
    <>
      <DialogHeader>
        <div className="flex items-center gap-2">
          {onBack && (
            <Button variant="ghost" size="icon" className="-ml-2 h-8 w-8" onClick={onBack} aria-label="Quay lại">
              <ArrowLeft />
            </Button>
          )}
          <DialogTitle className="truncate">{student?.name ?? 'Buổi học'}</DialogTitle>
        </div>
        <DialogDescription>{student?.course || 'Chi tiết buổi học'}</DialogDescription>
      </DialogHeader>
      <DialogBody className="space-y-4">
        <div className={cn('rounded-xl border p-3', isRescheduled(lesson) ? 'border-orange-200 bg-orange-50/50' : 'bg-slate-50')}>
          <dl className="grid grid-cols-2 gap-x-3 gap-y-2 text-sm">
            <dt className="text-slate-500">Original Date</dt>
            <dd className={cn('text-right font-medium', isRescheduled(lesson) && 'text-slate-500 line-through decoration-slate-300')}>
              {formatDateLong(lesson.original_date)}
            </dd>
            {isRescheduled(lesson) && (
              <>
                <dt className="text-slate-500">Make-up Date</dt>
                <dd className="text-right font-semibold text-orange-700">{formatDateLong(lesson.actual_date)}</dd>
              </>
            )}
            <dt className="text-slate-500">Status</dt>
            <dd className="text-right">
              <LessonStatusBadge lesson={lesson} />
            </dd>
          </dl>
        </div>

        {/* quick actions */}
        <div className="grid grid-cols-2 gap-2">
          {!isDone ? (
            <Button variant="success" size="lg" className="col-span-2" onClick={onMarkDone} disabled={busy}>
              <Check /> Mark Done
            </Button>
          ) : (
            <Button variant="outline" size="lg" className="col-span-2" onClick={() => run(() => revert(lesson), 'Đã hoàn tác')} disabled={busy}>
              <RotateCcw /> Hoàn tác về {isRescheduled(lesson) ? 'Make-up' : 'Pending'}
            </Button>
          )}
          {(lesson.status === 'absent' || lesson.status === 'cancelled') && (
            <Button variant="outline" className="col-span-2" onClick={() => run(() => revert(lesson), 'Đã hoàn tác')} disabled={busy}>
              <RotateCcw /> Hoàn tác về {isRescheduled(lesson) ? 'Make-up' : 'Pending'}
            </Button>
          )}
          {!isDone && (
            <Button variant="outline" onClick={() => setMode(mode === 'makeup' ? 'none' : 'makeup')} disabled={busy} className={cn(mode === 'makeup' && 'bg-orange-50 border-orange-300')}>
              <CalendarClock /> {lesson.status === 'makeup' ? 'Đổi ngày bù' : 'Học bù / Đổi lịch'}
            </Button>
          )}
          {isDone && (
            <Button variant="outline" className="col-span-2" onClick={() => setMode(mode === 'makeup' ? 'none' : 'makeup')} disabled={busy}>
              <CalendarClock /> Sửa ngày đã dạy
            </Button>
          )}
          {lesson.status === 'makeup' && (
            <Button variant="outline" onClick={() => run(() => cancelMakeup(lesson), 'Đã hủy lịch học bù, buổi học trở về ngày gốc')} disabled={busy}>
              <X /> Hủy lịch bù
            </Button>
          )}
          {lesson.status !== 'absent' && !isDone && (
            <Button variant="outline" className="text-red-600" onClick={() => run(() => setStatus(lesson, 'absent'), 'Đã ghi nhận vắng mặt')} disabled={busy}>
              <UserX /> Absent
            </Button>
          )}
          {lesson.status !== 'cancelled' && !isDone && (
            <Button variant="outline" className="text-red-500" onClick={() => run(() => setStatus(lesson, 'cancelled'), 'Đã hủy buổi học')} disabled={busy}>
              <Ban /> Cancel
            </Button>
          )}
        </div>

        {mode === 'makeup' && (
          <div className="space-y-3 rounded-xl border border-orange-200 bg-orange-50/40 p-3">
            <div className="text-sm font-semibold text-orange-800">
              {isDone ? 'Sửa ngày đã dạy' : lesson.status === 'makeup' ? 'Đổi sang ngày học bù khác' : 'Xếp lịch học bù'}
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="mk-date">{isDone ? 'Ngày đã dạy thực tế' : 'Ngày học bù'}</Label>
              <Input id="mk-date" type="date" value={newDate} onChange={(e) => setNewDate(e.target.value)} />
            </div>
            {!isDone && (
              <div className="space-y-1.5">
                <Label htmlFor="mk-reason">Lý do / ghi chú</Label>
                <Textarea id="mk-reason" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="VD: Học viên bận việc gia đình" rows={2} />
              </div>
            )}
            {conflicts.map((c) => (
              <div
                key={c.kind}
                className={cn(
                  'flex gap-2 rounded-lg p-2 text-sm',
                  c.severity === 'warning' ? 'bg-amber-100 text-amber-900' : 'bg-sky-50 text-sky-800',
                )}
              >
                {c.severity === 'warning' ? <TriangleAlert className="mt-0.5 size-4 shrink-0" /> : <Info className="mt-0.5 size-4 shrink-0" />}
                <span>{c.message}</span>
              </div>
            ))}
            <Button variant="warning" className="w-full" onClick={submitDate} disabled={busy || !newDate}>
              {isDone ? 'Lưu ngày học' : 'Xác nhận học bù'}
            </Button>
            {upcoming && <p className="text-xs text-slate-500">Buổi học bù thay thế buổi gốc — không tính thêm buổi mới.</p>}
          </div>
        )}

        <div className="space-y-1.5">
          <Label htmlFor="note">Ghi chú buổi học</Label>
          <Textarea id="note" value={note} onChange={(e) => setNote(e.target.value)} placeholder="Nội dung đã dạy, bài tập…" rows={2} />
          {(note.trim() || null) !== (lesson.note?.trim() || null) && (
            <div className="flex justify-end gap-2">
              <Button size="sm" variant="ghost" onClick={() => setNote(lesson.note ?? '')}>
                Bỏ
              </Button>
              <Button size="sm" onClick={() => run(() => ({ note: note.trim() || null }), 'Đã lưu ghi chú')} disabled={busy}>
                Lưu ghi chú
              </Button>
            </div>
          )}
        </div>

        <div>
          <button className="flex items-center gap-1.5 text-sm font-medium text-slate-600" onClick={() => setShowHistory((s) => !s)}>
            <History className="size-4" /> {showHistory ? 'Ẩn lịch sử thay đổi' : 'Xem lịch sử thay đổi'}
          </button>
          {showHistory && (
            <div className="mt-2">
              {events.isLoading ? (
                <p className="text-sm text-slate-500">Đang tải…</p>
              ) : (
                <EventList events={events.data ?? []} createdAt={lesson.created_at} />
              )}
            </div>
          )}
        </div>
      </DialogBody>
    </>
  );
}

export function describeEvent(e: LessonEvent): string[] {
  const parts: string[] = [];
  if (e.old_status !== e.new_status && e.new_status) parts.push(`${e.old_status ? STATUS_LABEL[e.old_status] : '—'} → ${STATUS_LABEL[e.new_status]}`);
  if (e.old_date !== e.new_date) parts.push(`Ngày ${formatDate(e.old_date)} → ${formatDate(e.new_date)}`);
  if ((e.old_note ?? '') !== (e.new_note ?? '')) parts.push(e.new_note ? `Ghi chú: “${e.new_note}”` : 'Xóa ghi chú');
  return parts;
}

export function formatTimestamp(ts: string): string {
  const d = new Date(ts);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${p(d.getHours())}:${p(d.getMinutes())} ${p(d.getDate())}/${p(d.getMonth() + 1)}/${d.getFullYear()}`;
}

function EventList({ events, createdAt }: { events: LessonEvent[]; createdAt: string }) {
  return (
    <ol className="relative space-y-3 border-l border-slate-200 pl-4">
      {events.map((e) => (
        <li key={e.id} className="text-sm">
          <span className={cn('absolute -left-[5px] mt-1.5 size-2.5 rounded-full', e.new_status ? STATUS_STYLE[e.new_status].dot : 'bg-slate-300')} />
          <div className="text-xs text-slate-500">{formatTimestamp(e.created_at)}</div>
          {describeEvent(e).map((p) => (
            <div key={p}>{p}</div>
          ))}
        </li>
      ))}
      <li className="text-sm">
        <span className="absolute -left-[5px] mt-1.5 size-2.5 rounded-full bg-slate-300" />
        <div className="text-xs text-slate-500">{formatTimestamp(createdAt)}</div>
        <div>Tạo tự động từ lịch cố định</div>
      </li>
    </ol>
  );
}
