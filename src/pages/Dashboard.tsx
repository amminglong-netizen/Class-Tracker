import { AlertCircle, CalendarCheck2, Check, Users } from 'lucide-react';
import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { LessonDialog } from '@/components/LessonDialog';
import { PageHeader } from '@/components/Layout';
import { MonthNav } from '@/components/MonthCalendar';
import { LessonStatusBadge } from '@/components/status';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { NativeSelect } from '@/components/ui/input';
import { useAppData, useUpdateLesson } from '@/data/hooks';
import { formatDate, formatDateLong, monthOf, monthRange, todayISO, type MonthRef } from '@/lib/dates';
import { isRescheduled, lessonsInRange, markDone, sortByDate, studentProgress, summarize } from '@/lib/lessons';
import { cycleEnd, cycleInfo } from '@/lib/cycles';
import type { Lesson, Student } from '@/lib/types';
import { cn } from '@/lib/utils';

export function Dashboard() {
  const today = todayISO();
  const [month, setMonth] = useState<MonthRef>(monthOf(today));
  const [studentId, setStudentId] = useState('');
  const data = useAppData(month);
  const [openLesson, setOpenLesson] = useState<string | null>(null);

  const { from, to } = monthRange(month);
  const scoped = useMemo(() => data.lessons.filter((l) => !studentId || l.student_id === studentId), [data.lessons, studentId]);
  const s = summarize(lessonsInRange(scoped, from, to));
  const todays = sortByDate(scoped.filter((l) => l.actual_date === today && l.status !== 'cancelled'));
  const overdue = sortByDate(scoped.filter((l) => l.actual_date < today && (l.status === 'pending' || l.status === 'makeup')));
  const cycleRows = data.students
    .filter((st) => st.status === 'active' && (!studentId || st.id === studentId))
    .map((st) => {
      const ci = cycleInfo(st, data.lessonsByStudent.get(st.id) ?? [], data.versions.filter((v) => v.student_id === st.id), data.settings);
      return { st, ci, cur: ci.current, end: ci.current ? cycleEnd(ci.current, ci) : null };
    })
    .sort((a, b) => (a.ci.perCycle - (a.cur?.done ?? 0)) - (b.ci.perCycle - (b.cur?.done ?? 0)));
  const lowBalance = data.students
    .filter((st) => st.status === 'active' && (!studentId || st.id === studentId))
    .map((st) => ({ st, p: studentProgress(st, data.lessonsByStudent.get(st.id) ?? [], data.settings) }))
    .filter(({ st, p }) => st.total_paid_lessons > 0 && p.remaining <= 2)
    .sort((a, b) => a.p.remaining - b.p.remaining);

  const stats = [
    { label: 'Total Students', value: data.students.length, cls: 'text-slate-900' },
    { label: 'Active Students', value: data.students.filter((x) => x.status === 'active').length, cls: 'text-slate-900' },
    { label: 'Lessons Scheduled', sub: `lịch tháng ${month.month}/${month.year}`, value: s.total, cls: 'text-slate-900' },
    { label: 'Lessons Completed', value: s.done, cls: 'text-emerald-600' },
    { label: 'Pending Lessons', value: s.pending, cls: 'text-slate-500' },
    { label: 'Make-up Lessons', value: s.makeupTotal, cls: 'text-orange-500', sub: `${s.makeupDone} đã dạy` },
    { label: 'Cancelled / Absent', value: s.cancelled + s.absent, cls: 'text-red-500', sub: `${s.cancelled} hủy · ${s.absent} vắng` },
  ];

  return (
    <>
      <PageHeader
        title="Dashboard"
        description={`Hôm nay: ${formatDateLong(today)}`}
        actions={
          <>
            <NativeSelect value={studentId} onChange={(e) => setStudentId(e.target.value)} className="w-44" aria-label="Lọc theo học viên">
              <option value="">Tất cả học viên</option>
              {data.students.map((st) => (
                <option key={st.id} value={st.id}>
                  {st.name}
                </option>
              ))}
            </NativeSelect>
            <MonthNav month={month} onChange={setMonth} />
          </>
        }
      />

      {data.error && <ErrorBox error={data.error} />}

      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-4 md:gap-3">
        {stats.map((x, i) => (
          <Card key={x.label} className={cn('p-3 md:p-4', i === 0 && 'col-span-1')}>
            <div className="text-xs font-medium text-slate-500">{x.label}</div>
            <div className={cn('mt-1 text-2xl font-bold tabular-nums md:text-3xl', x.cls)}>{data.isLoading ? '–' : x.value}</div>
            {x.sub && <div className="text-xs text-slate-400">{x.sub}</div>}
          </Card>
        ))}
      </div>

      {!data.isLoading && data.students.length === 0 && (
        <Card className="mt-4 p-6 text-center">
          <Users className="mx-auto size-8 text-slate-300" />
          <p className="mt-2 font-medium">Chưa có học viên nào</p>
          <p className="text-sm text-slate-500">Thêm học viên và lịch học cố định để bắt đầu.</p>
          <Button asChild className="mt-4">
            <Link to="/students?new=1">Thêm học viên</Link>
          </Button>
        </Card>
      )}

      <div className="mt-4 grid gap-4 lg:grid-cols-2">
        <LessonListCard
          title="Buổi học hôm nay"
          icon={<CalendarCheck2 className="size-4 text-emerald-600" />}
          empty="Hôm nay không có buổi học."
          lessons={todays}
          studentById={data.studentById}
          onOpen={setOpenLesson}
        />
        <LessonListCard
          title={`Cần xác nhận (${overdue.length})`}
          icon={<AlertCircle className="size-4 text-amber-500" />}
          empty="Không có buổi nào chờ xác nhận."
          lessons={overdue.slice(-30).reverse()}
          studentById={data.studentById}
          onOpen={setOpenLesson}
          showDate
        />
      </div>

      {cycleRows.length > 0 && (
        <Card className="mt-4">
          <CardHeader>
            <CardTitle>Tháng học của học viên</CardTitle>
          </CardHeader>
          <CardContent className="divide-y">
            {cycleRows.map(({ st, ci, cur, end }) => (
              <Link key={st.id} to={`/students/${st.id}`} className="flex items-center gap-3 py-2 text-sm">
                <div className="min-w-0 flex-1">
                  <div className="truncate font-medium">{st.name}</div>
                  <div className="text-xs text-slate-500">
                    Tháng học {cur?.cycle ?? 1}
                    {cur && ` · ${formatDate(cur.from).slice(0, 5)} – ${end?.date ? formatDate(end.date).slice(0, 5) : '?'}${end?.projected ? ' (dự kiến)' : ''}`}
                  </div>
                </div>
                <div className="w-24 shrink-0">
                  <div className="text-right text-xs font-semibold tabular-nums text-sky-700">
                    {cur?.done ?? 0}/{ci.perCycle} buổi
                  </div>
                  <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-slate-100">
                    <div className="h-full rounded-full bg-sky-500" style={{ width: `${Math.round(((cur?.done ?? 0) / ci.perCycle) * 100)}%` }} />
                  </div>
                </div>
              </Link>
            ))}
          </CardContent>
        </Card>
      )}

      {lowBalance.length > 0 && (
        <Card className="mt-4">
          <CardHeader>
            <CardTitle>Sắp hết buổi đã đóng phí</CardTitle>
          </CardHeader>
          <CardContent className="divide-y">
            {lowBalance.map(({ st, p }) => (
              <Link key={st.id} to={`/students/${st.id}`} className="flex items-center justify-between py-2 text-sm">
                <span className="font-medium">{st.name}</span>
                <span className={cn('tabular-nums', p.remaining < 0 ? 'text-red-600' : 'text-amber-600')}>
                  {p.remaining < 0 ? `Vượt ${-p.remaining} buổi` : `Còn ${p.remaining}/${p.paid} buổi`}
                </span>
              </Link>
            ))}
          </CardContent>
        </Card>
      )}

      <LessonDialog
        lessonId={openLesson}
        onClose={() => setOpenLesson(null)}
        lessons={data.lessons}
        studentById={data.studentById}
        versions={data.versions}
        today={today}
      />
    </>
  );
}

export function ErrorBox({ error }: { error: unknown }) {
  return (
    <div className="mb-4 rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700">
      Không tải được dữ liệu: {error instanceof Error ? error.message : String(error)}
    </div>
  );
}

function LessonListCard({
  title,
  icon,
  empty,
  lessons,
  studentById,
  onOpen,
  showDate,
}: {
  title: string;
  icon: React.ReactNode;
  empty: string;
  lessons: Lesson[];
  studentById: Map<string, Student>;
  onOpen: (id: string) => void;
  showDate?: boolean;
}) {
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          {icon}
          {title}
        </CardTitle>
      </CardHeader>
      <CardContent>
        {lessons.length === 0 ? (
          <p className="py-4 text-center text-sm text-slate-500">{empty}</p>
        ) : (
          <ul className="divide-y">
            {lessons.map((l) => (
              <QuickLessonRow key={l.id} lesson={l} student={studentById.get(l.student_id)} onOpen={() => onOpen(l.id)} showDate={showDate} />
            ))}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}

export function QuickLessonRow({ lesson, student, onOpen, showDate }: { lesson: Lesson; student?: Student; onOpen: () => void; showDate?: boolean }) {
  const update = useUpdateLesson();
  const canDone = lesson.status !== 'done';
  return (
    <li className="flex items-center gap-2 py-2">
      <button onClick={onOpen} className="min-w-0 flex-1 text-left">
        <div className="truncate text-sm font-medium">{student?.name ?? '—'}</div>
        <div className="flex flex-wrap items-center gap-1.5 text-xs text-slate-500">
          {showDate && <span>{formatDate(lesson.actual_date)}</span>}
          {isRescheduled(lesson) && <span className="text-orange-600">bù cho {formatDate(lesson.original_date)}</span>}
          <LessonStatusBadge lesson={lesson} />
        </div>
      </button>
      {canDone ? (
        <Button
          size="sm"
          variant="success"
          disabled={update.isPending}
          onClick={() => update.mutate({ lesson, patch: markDone(lesson), successMessage: `${student?.name ?? ''}: Done` })}
          aria-label={`Mark Done ${student?.name ?? ''}`}
        >
          <Check /> Done
        </Button>
      ) : (
        <span className="text-xs font-medium text-emerald-600">✓ Đã dạy</span>
      )}
    </li>
  );
}
