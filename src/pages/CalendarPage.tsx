import { useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { PageHeader } from '@/components/Layout';
import { DayDialog } from '@/components/LessonDialog';
import { MonthCalendar, MonthNav } from '@/components/MonthCalendar';
import { LessonStatusBadge, StatusLegend } from '@/components/status';
import { Card, CardContent } from '@/components/ui/card';
import { NativeSelect } from '@/components/ui/input';
import { useAppData } from '@/data/hooks';
import { formatDate, isValidISODate, monthKey, monthOf, monthRange, todayISO, WEEKDAY_SHORT_VI, weekdayOf, type ISODate, type MonthRef } from '@/lib/dates';
import { isRescheduled, lessonsInRange, sortByDate, summarize } from '@/lib/lessons';
import { ErrorBox } from './Dashboard';

export function CalendarPage() {
  const today = todayISO();
  const [params, setParams] = useSearchParams();
  const m = params.get('m');
  const month: MonthRef = m && isValidISODate(`${m}-01`) ? monthOf(`${m}-01`) : monthOf(today);
  const studentId = params.get('student') ?? '';
  const data = useAppData(month);
  const [day, setDay] = useState<ISODate | null>(null);

  const update = (next: { m?: MonthRef; student?: string }) => {
    const p = new URLSearchParams(params);
    if (next.m) p.set('m', monthKey(next.m));
    if (next.student !== undefined) {
      if (next.student) p.set('student', next.student);
      else p.delete('student');
    }
    setParams(p, { replace: true });
  };

  const { from, to } = monthRange(month);
  const scoped = useMemo(() => (studentId ? data.lessons.filter((l) => l.student_id === studentId) : data.lessons), [data.lessons, studentId]);
  const inMonth = sortByDate(lessonsInRange(scoped, from, to));
  const s = summarize(inMonth);

  return (
    <>
      <PageHeader
        title="Monthly Calendar"
        description="Nhấn vào một ngày để xem chi tiết và cập nhật trạng thái"
        actions={
          <>
            <NativeSelect value={studentId} onChange={(e) => update({ student: e.target.value })} className="w-48" aria-label="Chọn học viên">
              <option value="">Tất cả học viên</option>
              {data.students.map((st) => (
                <option key={st.id} value={st.id}>
                  {st.name}
                  {st.status !== 'active' ? ` (${st.status})` : ''}
                </option>
              ))}
            </NativeSelect>
            <MonthNav month={month} onChange={(mm) => update({ m: mm })} />
          </>
        }
      />
      {data.error && <ErrorBox error={data.error} />}

      <Card>
        <CardContent className="p-2 pt-3 md:p-5">
          <MonthCalendar
            month={month}
            lessons={scoped}
            studentById={data.studentById}
            single={!!studentId}
            today={today}
            weekStartsOn={data.settings.week_starts_on}
            onDayClick={setDay}
          />
          <div className="mt-3 flex flex-wrap items-center justify-between gap-2 px-1">
            <StatusLegend />
            <div className="text-xs text-slate-500">
              {s.total} buổi · {s.done} Done · {s.pending} chờ · {s.makeupTotal} học bù
            </div>
          </div>
        </CardContent>
      </Card>

      <h2 className="mb-2 mt-5 text-sm font-semibold text-slate-600">Danh sách buổi học trong tháng</h2>
      <Card>
        <ul className="divide-y">
          {inMonth.map((l) => (
            <li key={l.id}>
              <button className="flex w-full items-center gap-3 px-3 py-2.5 text-left hover:bg-slate-50 md:px-4" onClick={() => setDay(l.actual_date)}>
                <div className="w-12 shrink-0 text-center">
                  <div className="text-[11px] text-slate-500">{WEEKDAY_SHORT_VI[weekdayOf(l.actual_date)]}</div>
                  <div className="text-lg font-bold leading-none">{l.actual_date.slice(8)}</div>
                </div>
                <div className="min-w-0 flex-1">
                  <div className="truncate text-sm font-medium">{data.studentById.get(l.student_id)?.name}</div>
                  <div className="truncate text-xs text-slate-500">
                    {isRescheduled(l) ? <span className="text-orange-600">Học bù cho {formatDate(l.original_date)}</span> : 'Lịch định kỳ'}
                    {l.note ? ` · ${l.note}` : ''}
                  </div>
                </div>
                <LessonStatusBadge lesson={l} />
              </button>
            </li>
          ))}
          {!data.isLoading && inMonth.length === 0 && <li className="p-6 text-center text-sm text-slate-500">Không có buổi học trong tháng này.</li>}
        </ul>
      </Card>

      <DayDialog
        date={day}
        onClose={() => setDay(null)}
        filterStudentId={studentId || undefined}
        lessons={data.lessons}
        studentById={data.studentById}
        versions={data.versions}
        today={today}
      />
    </>
  );
}
