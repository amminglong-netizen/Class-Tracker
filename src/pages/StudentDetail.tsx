import { ArrowLeft, ChevronLeft, ChevronRight, Pencil, Phone, Trash2 } from 'lucide-react';
import { useMemo, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { toast } from 'sonner';
import { DayDialog, LessonDialog } from '@/components/LessonDialog';
import { MonthCalendar, MonthNav } from '@/components/MonthCalendar';
import { StudentFormDialog } from '@/components/StudentForm';
import { LessonStatusBadge, StatusLegend, StudentStatusBadge } from '@/components/status';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { useConfirm } from '@/components/ui/confirm';
import { useAppData, useDeleteStudent } from '@/data/hooks';
import { formatDate, formatMonth, monthOf, todayISO, WEEKDAY_LABELS_VI, type ISODate, type MonthRef } from '@/lib/dates';
import { isRescheduled, sortByDate, studentProgress } from '@/lib/lessons';
import { currentWeekdays } from '@/lib/schedule';
import type { Lesson } from '@/lib/types';
import { cycleEnd, cycleInfo, paymentFor } from '@/lib/cycles';
import { PaymentBadge, PaymentDialog } from '@/components/Payment';
import { formatMoney } from '@/lib/utils';
import { cn, errorMessage } from '@/lib/utils';

const ORDER = [1, 2, 3, 4, 5, 6, 0];

export function StudentDetail() {
  const { id = '' } = useParams();
  const today = todayISO();
  const [month, setMonth] = useState<MonthRef>(monthOf(today));
  const data = useAppData(month);
  const [editOpen, setEditOpen] = useState(false);
  const [day, setDay] = useState<ISODate | null>(null);
  const [openLesson, setOpenLesson] = useState<string | null>(null);
  const [payCycle, setPayCycle] = useState<number | null>(null);
  const [listCycle, setListCycle] = useState<number | null>(null); // null = current tháng học
  const del = useDeleteStudent();
  const confirm = useConfirm();
  const navigate = useNavigate();

  const student = data.studentById.get(id);
  const lessons = useMemo(() => data.lessonsByStudent.get(id) ?? [], [data.lessonsByStudent, id]);
  const versions = useMemo(() => data.versions.filter((v) => v.student_id === id).sort((a, b) => (a.effective_from < b.effective_from ? 1 : -1)), [data.versions, id]);

  if (data.isLoading) return <p className="py-8 text-center text-sm text-slate-500">Đang tải…</p>;
  if (!student)
    return (
      <div className="py-10 text-center">
        <p className="text-slate-500">Không tìm thấy học viên.</p>
        <Button asChild variant="link">
          <Link to="/students">Quay lại danh sách</Link>
        </Button>
      </div>
    );

  const p = studentProgress(student, lessons);
  const ci = cycleInfo(student, lessons, versions);
  const cur = ci.current;
  const curEnd = cur ? cycleEnd(cur, ci) : null;
  // the lesson list shows one whole tháng học: lessons 1 → perCycle
  const shown = ci.cycles.find((c) => c.cycle === (listCycle ?? cur?.cycle)) ?? cur;
  const shownEnd = shown ? cycleEnd(shown, ci) : null;
  const shownLessons = shown
    ? lessons
        .filter((l) => ci.positions.get(l.id)?.cycle === shown.cycle)
        .sort((a, b) => ci.positions.get(a.id)!.index - ci.positions.get(b.id)!.index)
    : [];
  // cancelled lessons in that period are listed too (they do not take a slot)
  const shownCancelled = shown
    ? lessons.filter((l) => l.status === 'cancelled' && l.actual_date >= shown.from && l.actual_date <= (shownEnd?.date ?? shown.to))
    : [];
  const shownRows: ({ kind: 'lesson'; lesson: Lesson } | { kind: 'projected'; date: string; index: number })[] = [
    ...shownLessons.map((lesson) => ({ kind: 'lesson' as const, lesson })),
    ...(shown && shown === ci.lastCycle ? ci.projected.map((date, i) => ({ kind: 'projected' as const, date, index: shown.scheduled + i + 1 })) : []),
  ];
  for (const c of shownCancelled) {
    const at = shownRows.findIndex((r) => (r.kind === 'lesson' ? r.lesson.actual_date : r.date) > c.actual_date);
    shownRows.splice(at < 0 ? shownRows.length : at, 0, { kind: 'lesson', lesson: c });
  }
  const goCycle = (d: number) => {
    const n = (shown?.cycle ?? 1) + d;
    if (ci.cycles.some((c) => c.cycle === n)) setListCycle(n);
  };
  const makeups = sortByDate(lessons.filter(isRescheduled)).reverse();
  const weekdays = currentWeekdays(versions, today);
  const ctx = { lessons: data.lessons, studentById: data.studentById, versions: data.versions, today };

  const onDelete = async () => {
    const ok = await confirm({
      title: `Xóa học viên ${student.name}?`,
      description: `Toàn bộ ${lessons.length} buổi học và lịch sử của học viên sẽ bị xóa vĩnh viễn. Nên tải bản sao lưu trước (Settings → Backup).`,
      confirmText: 'Xóa vĩnh viễn',
      destructive: true,
    });
    if (!ok) return;
    del.mutate(student.id, {
      onSuccess: () => {
        toast.success('Đã xóa học viên');
        navigate('/students', { replace: true });
      },
      onError: (e) => toast.error(errorMessage(e)),
    });
  };

  return (
    <>
      <div className="mb-4 flex items-center gap-2">
        <Button asChild variant="ghost" size="icon" className="-ml-2">
          <Link to="/students" aria-label="Quay lại">
            <ArrowLeft />
          </Link>
        </Button>
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <h1 className="truncate text-xl font-bold md:text-2xl">{student.name}</h1>
            <StudentStatusBadge status={student.status} />
          </div>
          <p className="truncate text-sm text-slate-500">{student.course || 'Chưa có lớp'}</p>
        </div>
        <Button variant="outline" size="icon" onClick={() => setEditOpen(true)} aria-label="Sửa học viên">
          <Pencil />
        </Button>
        <Button variant="outline" size="icon" onClick={onDelete} aria-label="Xóa học viên" className="text-red-600">
          <Trash2 />
        </Button>
      </div>

      <div className="grid grid-cols-2 gap-2 md:grid-cols-4 md:gap-3">
        <Stat
          label={cur ? `Tháng học ${cur.cycle}` : 'Tháng học 1'}
          value={`${cur?.done ?? 0}/${ci.perCycle}`}
          cls="text-sky-700"
          sub={cur ? `${formatDate(cur.from).slice(0, 5)} – ${curEnd?.date ? formatDate(curEnd.date).slice(0, 5) : '?'}${curEnd?.projected ? ' (dự kiến)' : ''}` : 'chưa có buổi'}
        />
        <Stat label="Tổng buổi đã học" value={p.completed} cls="text-emerald-600" sub={p.absent ? `gồm ${p.absent} buổi vắng` : undefined} />
        <button className="text-left" onClick={() => setPayCycle(cur?.cycle ?? 1)}>
          <Stat
            label={`Học phí tháng học ${cur?.cycle ?? 1}`}
            value={paymentFor(student, cur?.cycle ?? 1) ? 'Đã đóng' : 'Chưa đóng'}
            cls={paymentFor(student, cur?.cycle ?? 1) ? 'text-emerald-600 text-xl' : 'text-red-600 text-xl'}
            sub={
              paymentFor(student, cur?.cycle ?? 1)
                ? `${formatDate(paymentFor(student, cur?.cycle ?? 1)!.paid_at)}${paymentFor(student, cur?.cycle ?? 1)!.amount ? ' · ' + formatMoney(paymentFor(student, cur?.cycle ?? 1)!.amount) : ''}`
                : 'Bấm để ghi nhận'
            }
          />
        </button>
        <Stat label="Buổi học bù" value={p.makeups} cls="text-orange-500" />
      </div>

      <div className="mt-4 grid gap-4 lg:grid-cols-[1fr_340px]">
        <Card>
          <CardHeader className="flex-row flex-wrap items-center justify-between gap-2">
            <CardTitle>Lịch học {formatMonth(month).toLowerCase()}</CardTitle>
            <MonthNav month={month} onChange={setMonth} />
          </CardHeader>
          <CardContent>
            <MonthCalendar
              month={month}
              lessons={lessons}
              studentById={data.studentById}
              single
              today={today}
              weekStartsOn={data.settings.week_starts_on}
              onDayClick={setDay}
              badge={(l) => {
                const pos = ci.positions.get(l.id);
                return pos ? String(pos.index) : undefined;
              }}
            />
            <StatusLegend className="mt-3" />
            <p className="mt-2 text-xs text-slate-500">Số ở góc ô = buổi thứ mấy trong tháng học ({ci.perCycle} buổi = 1 tháng). Buổi vắng vẫn tính, buổi hủy không tính.</p>
            <div className="mt-4 flex items-center justify-between gap-2 border-t pt-3">
              <Button variant="outline" size="icon" className="h-8 w-8" onClick={() => goCycle(-1)} disabled={!shown || shown.cycle <= 1} aria-label="Tháng học trước">
                <ChevronLeft />
              </Button>
              <div className="min-w-0 text-center">
                <div className="text-sm font-semibold">
                  Tháng học {shown?.cycle ?? 1}
                  {shown && shown === cur && !shown.complete && <span className="ml-1.5 rounded bg-sky-100 px-1.5 py-0.5 text-[11px] font-medium text-sky-700">hiện tại</span>}
                </div>
                {shown && (
                  <div className="text-xs text-slate-500">
                    {formatDate(shown.from).slice(0, 5)} – {shownEnd?.date ? formatDate(shownEnd.date).slice(0, 5) : '?'}
                    {shownEnd?.projected ? ' (dự kiến)' : ''} · {shown.done}/{ci.perCycle} đã học
                  </div>
                )}
              </div>
              <Button
                variant="outline"
                size="icon"
                className="h-8 w-8"
                onClick={() => goCycle(1)}
                disabled={!shown || !ci.cycles.some((c) => c.cycle === shown.cycle + 1)}
                aria-label="Tháng học sau"
              >
                <ChevronRight />
              </Button>
            </div>
            <ul className="mt-2 divide-y">
              {shownRows.map((r) =>
                r.kind === 'projected' ? (
                  <li key={'p' + r.date} className="flex items-center justify-between gap-2 py-2 text-sm text-slate-400">
                    <span>
                      <span className="mr-2 inline-block w-11 text-xs font-semibold">Buổi {r.index}</span>
                      {formatDate(r.date)}
                    </span>
                    <span className="text-xs">dự kiến</span>
                  </li>
                ) : (
                  <li key={r.lesson.id}>
                    <button
                      className={cn('flex w-full items-center justify-between gap-2 py-2 text-left text-sm', r.lesson.status === 'cancelled' && 'opacity-60')}
                      onClick={() => setOpenLesson(r.lesson.id)}
                    >
                      <span className="min-w-0">
                        <span className="mr-2 inline-block w-11 text-xs font-semibold text-sky-700">
                          {ci.positions.get(r.lesson.id) ? `Buổi ${ci.positions.get(r.lesson.id)!.index}` : '—'}
                        </span>
                        {formatDate(r.lesson.actual_date)}
                        {isRescheduled(r.lesson) && <span className="ml-2 text-xs text-orange-600">(bù cho {formatDate(r.lesson.original_date)})</span>}
                        {r.lesson.status === 'cancelled' && <span className="ml-2 text-xs text-slate-500">(hủy, không tính)</span>}
                        {r.lesson.note && <span className="block max-w-[15rem] truncate pl-[3.25rem] text-xs text-slate-500">{r.lesson.note}</span>}
                      </span>
                      <LessonStatusBadge lesson={r.lesson} />
                    </button>
                  </li>
                ),
              )}
              {shownRows.length === 0 && <li className="py-3 text-center text-sm text-slate-500">Chưa có buổi học.</li>}
            </ul>
          </CardContent>
        </Card>

        <div className="space-y-4">
          <Card>
            <CardHeader>
              <CardTitle>Tháng học ({ci.perCycle} buổi / tháng)</CardTitle>
            </CardHeader>
            <CardContent>
              {ci.cycles.length === 0 ? (
                <p className="text-sm text-slate-500">Chưa có buổi học.</p>
              ) : (
                <ul className="space-y-2">
                  {[...ci.cycles].reverse().map((c) => {
                    const end = cycleEnd(c, ci);
                    const isCur = c === cur && !c.complete;
                    return (
                      <li
                        key={c.cycle}
                        className={cn('rounded-lg border p-2.5 text-sm', isCur && 'border-sky-300 bg-sky-50/60', shown?.cycle === c.cycle && 'ring-2 ring-sky-400')}
                        onClick={() => setListCycle(c.cycle)}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-semibold">Tháng học {c.cycle}</span>
                          {c.complete ? (
                            <span className="text-xs font-semibold text-emerald-600">✓ Hoàn thành</span>
                          ) : (
                            <span className="text-xs tabular-nums text-slate-600">
                              {c.done}/{ci.perCycle} buổi
                            </span>
                          )}
                        </div>
                        <div className="text-xs text-slate-500">
                          {formatDate(c.from)} – {end.date ? formatDate(end.date) : '?'}
                          {end.projected && end.date ? ' (dự kiến)' : ''}
                        </div>
                        <button
                          className="mt-1.5 flex w-full items-center justify-between gap-2 rounded-md py-0.5 text-left text-xs"
                          onClick={() => setPayCycle(c.cycle)}
                          aria-label={`Học phí tháng học ${c.cycle}`}
                        >
                          <PaymentBadge payment={paymentFor(student, c.cycle)} />
                          <span className="text-slate-500">
                            {paymentFor(student, c.cycle)
                              ? `${formatDate(paymentFor(student, c.cycle)!.paid_at)}${paymentFor(student, c.cycle)!.amount ? ' · ' + formatMoney(paymentFor(student, c.cycle)!.amount) : ''}`
                              : 'Ghi nhận đóng tiền ›'}
                          </span>
                        </button>
                        {!c.complete && (
                          <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-slate-100">
                            <div className="h-full rounded-full bg-sky-500" style={{ width: `${Math.round((c.done / ci.perCycle) * 100)}%` }} />
                          </div>
                        )}
                      </li>
                    );
                  })}
                </ul>
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Thông tin</CardTitle>
            </CardHeader>
            <CardContent className="space-y-2 text-sm">
              {student.phone && (
                <a href={`tel:${student.phone}`} className="flex items-center gap-2 text-sky-700">
                  <Phone className="size-4" /> {student.phone}
                </a>
              )}
              <Row k="Start Date" v={formatDate(student.start_date)} />
              <Row k="End Date" v={student.end_date ? formatDate(student.end_date) : '—'} />
              <Row k="Total Paid Lessons" v={String(student.total_paid_lessons)} />
              <Row k="Số buổi / tháng học" v={String(ci.perCycle)} />
              <div>
                <div className="mb-1 text-slate-500">Weekly Schedule</div>
                <div className="flex flex-wrap gap-1">
                  {ORDER.filter((d) => weekdays.includes(d)).map((d) => (
                    <span key={d} className="rounded-md bg-slate-900 px-2 py-0.5 text-xs font-medium text-white">
                      {WEEKDAY_LABELS_VI[d]}
                    </span>
                  ))}
                </div>
                {versions.length > 1 && (
                  <details className="mt-2 text-xs text-slate-500">
                    <summary className="cursor-pointer">Lịch sử thay đổi lịch cố định</summary>
                    <ul className="mt-1 space-y-0.5">
                      {versions.map((v) => (
                        <li key={v.id}>
                          Từ {formatDate(v.effective_from)}: {ORDER.filter((d) => v.weekdays.includes(d)).map((d) => WEEKDAY_LABELS_VI[d]).join(', ')}
                        </li>
                      ))}
                    </ul>
                  </details>
                )}
              </div>
              {student.notes && (
                <div>
                  <div className="text-slate-500">Notes</div>
                  <p className="whitespace-pre-wrap">{student.notes}</p>
                </div>
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Lịch sử học bù</CardTitle>
            </CardHeader>
            <CardContent>
              {makeups.length === 0 ? (
                <p className="text-sm text-slate-500">Chưa có buổi học bù.</p>
              ) : (
                <ul className="divide-y text-sm">
                  {makeups.map((l) => (
                    <li key={l.id}>
                      <button className="flex w-full items-center justify-between gap-2 py-2 text-left" onClick={() => setOpenLesson(l.id)}>
                        <span>
                          <span className="text-slate-400 line-through">{formatDate(l.original_date)}</span> → <b>{formatDate(l.actual_date)}</b>
                          {l.note && <span className="block max-w-[12rem] truncate text-xs text-slate-500">{l.note}</span>}
                        </span>
                        <LessonStatusBadge lesson={l} />
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </CardContent>
          </Card>
        </div>
      </div>

      <PaymentDialog
        student={student}
        cycle={payCycle}
        cycleLabel={(() => {
          const c = ci.cycles.find((x) => x.cycle === payCycle);
          if (!c) return undefined;
          const e = cycleEnd(c, ci);
          return `${formatDate(c.from)} – ${e.date ? formatDate(e.date) : '?'}`;
        })()}
        onClose={() => setPayCycle(null)}
      />
      <StudentFormDialog open={editOpen} onOpenChange={setEditOpen} student={student} versions={data.versions} />
      <DayDialog date={day} onClose={() => setDay(null)} filterStudentId={student.id} {...ctx} />
      <LessonDialog lessonId={openLesson} onClose={() => setOpenLesson(null)} {...ctx} />
    </>
  );
}

function Stat({ label, value, cls, sub }: { label: string; value: number | string; cls?: string; sub?: string }) {
  return (
    <Card className="p-3 md:p-4">
      <div className="text-xs font-medium text-slate-500">{label}</div>
      <div className={cn('mt-1 text-2xl font-bold tabular-nums', cls)}>{value}</div>
      {sub && <div className="text-xs text-slate-400">{sub}</div>}
    </Card>
  );
}

function Row({ k, v }: { k: string; v: string }) {
  return (
    <div className="flex justify-between gap-2">
      <span className="text-slate-500">{k}</span>
      <span className="font-medium">{v}</span>
    </div>
  );
}
