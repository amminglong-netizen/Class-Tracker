import * as Tabs from '@radix-ui/react-tabs';
import { Download } from 'lucide-react';
import { useMemo, useState } from 'react';
import { PageHeader } from '@/components/Layout';
import { describeEvent, formatTimestamp, LessonDialog } from '@/components/LessonDialog';
import { MonthNav } from '@/components/MonthCalendar';
import { LessonStatusBadge } from '@/components/status';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { NativeSelect } from '@/components/ui/input';
import { useAppData, useLessonEvents } from '@/data/hooks';
import { downloadFile, lessonsCSV } from '@/lib/csv';
import { formatDate, monthKey, monthOf, monthRange, todayISO, type MonthRef } from '@/lib/dates';
import { isRescheduled, lessonsInRange, sortByDate } from '@/lib/lessons';
import { cn } from '@/lib/utils';
import { ErrorBox } from './Dashboard';

export function HistoryPage() {
  const today = todayISO();
  const [month, setMonth] = useState<MonthRef>(monthOf(today));
  const [studentId, setStudentId] = useState('');
  const [status, setStatus] = useState('');
  const [openLesson, setOpenLesson] = useState<string | null>(null);
  const data = useAppData(month);
  const events = useLessonEvents({ studentId: studentId || undefined, limit: 300 });
  const lessonById = useMemo(() => new Map(data.lessons.map((l) => [l.id, l])), [data.lessons]);

  const { from, to } = monthRange(month);
  const rows = sortByDate(
    lessonsInRange(data.lessons, from, to).filter(
      (l) => (!studentId || l.student_id === studentId) && (!status || (status === 'makeup-any' ? isRescheduled(l) : l.status === status)),
    ),
  );

  const tabCls = 'flex-1 rounded-md px-3 py-1.5 text-sm font-medium text-slate-600 data-[state=active]:bg-white data-[state=active]:text-slate-900 data-[state=active]:shadow-sm';

  return (
    <>
      <PageHeader
        title="Lesson History"
        description="Lịch sử học tập theo tháng và nhật ký thay đổi"
        actions={
          <NativeSelect value={studentId} onChange={(e) => setStudentId(e.target.value)} className="w-44" aria-label="Học viên">
            <option value="">Tất cả học viên</option>
            {data.students.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </NativeSelect>
        }
      />
      {data.error && <ErrorBox error={data.error} />}
      <Tabs.Root defaultValue="lessons">
        <Tabs.List className="mb-3 flex gap-1 rounded-lg bg-slate-100 p-1 md:w-96">
          <Tabs.Trigger value="lessons" className={tabCls}>
            Buổi học theo tháng
          </Tabs.Trigger>
          <Tabs.Trigger value="log" className={tabCls}>
            Nhật ký thay đổi
          </Tabs.Trigger>
        </Tabs.List>

        <Tabs.Content value="lessons">
          <div className="mb-3 flex flex-wrap items-center gap-2">
            <MonthNav month={month} onChange={setMonth} />
            <NativeSelect value={status} onChange={(e) => setStatus(e.target.value)} className="w-40" aria-label="Trạng thái">
              <option value="">Mọi trạng thái</option>
              <option value="pending">Pending</option>
              <option value="done">Done</option>
              <option value="makeup">Make-up (đã hẹn)</option>
              <option value="makeup-any">Mọi buổi học bù</option>
              <option value="cancelled">Cancelled</option>
              <option value="absent">Absent</option>
            </NativeSelect>
            <Button
              variant="outline"
              className="ml-auto"
              onClick={() => void downloadFile(`lessons-${monthKey(month)}.csv`, lessonsCSV(rows, data.studentById)).catch(() => undefined)}
              disabled={!rows.length}
            >
              <Download /> CSV
            </Button>
          </div>
          <Card className="overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="bg-slate-50 text-left text-xs uppercase tracking-wide text-slate-500">
                  <tr>
                    <th className="px-3 py-2">Học viên</th>
                    <th className="px-3 py-2">Original Date</th>
                    <th className="px-3 py-2">Actual Date</th>
                    <th className="px-3 py-2">Status</th>
                    <th className="hidden px-3 py-2 md:table-cell">Note</th>
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {rows.map((l) => (
                    <tr key={l.id} className="cursor-pointer hover:bg-slate-50" onClick={() => setOpenLesson(l.id)}>
                      <td className="max-w-[8rem] truncate px-3 py-2 font-medium">{data.studentById.get(l.student_id)?.name}</td>
                      <td className={cn('px-3 py-2 tabular-nums', isRescheduled(l) && 'text-slate-400 line-through')}>{formatDate(l.original_date)}</td>
                      <td className={cn('px-3 py-2 tabular-nums', isRescheduled(l) && 'font-semibold text-orange-700')}>{formatDate(l.actual_date)}</td>
                      <td className="px-3 py-2">
                        <LessonStatusBadge lesson={l} />
                      </td>
                      <td className="hidden max-w-[16rem] truncate px-3 py-2 text-slate-500 md:table-cell">{l.note}</td>
                    </tr>
                  ))}
                  {!data.isLoading && rows.length === 0 && (
                    <tr>
                      <td colSpan={5} className="p-6 text-center text-slate-500">
                        Không có buổi học phù hợp.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </Card>
        </Tabs.Content>

        <Tabs.Content value="log">
          <Card>
            {events.isLoading ? (
              <p className="p-6 text-center text-sm text-slate-500">Đang tải…</p>
            ) : (events.data ?? []).length === 0 ? (
              <p className="p-6 text-center text-sm text-slate-500">Chưa có thay đổi nào.</p>
            ) : (
              <ul className="divide-y">
                {(events.data ?? []).map((e) => {
                  const l = lessonById.get(e.lesson_id);
                  return (
                    <li key={e.id}>
                      <button className="w-full px-3 py-2.5 text-left hover:bg-slate-50 md:px-4" onClick={() => l && setOpenLesson(l.id)}>
                        <div className="flex items-center justify-between gap-2">
                          <span className="truncate text-sm font-medium">
                            {data.studentById.get(e.student_id)?.name} {l && <span className="font-normal text-slate-500">· buổi {formatDate(l.original_date)}</span>}
                          </span>
                          <span className="shrink-0 text-xs text-slate-400">{formatTimestamp(e.created_at)}</span>
                        </div>
                        <div className="text-sm text-slate-600">{describeEvent(e).join(' · ')}</div>
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </Card>
        </Tabs.Content>
      </Tabs.Root>

      <LessonDialog lessonId={openLesson} onClose={() => setOpenLesson(null)} lessons={data.lessons} studentById={data.studentById} versions={data.versions} today={today} />
    </>
  );
}
