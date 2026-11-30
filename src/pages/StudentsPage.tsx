import { ChevronRight, Plus, Search } from 'lucide-react';
import { useMemo, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { PageHeader } from '@/components/Layout';
import { StudentFormDialog } from '@/components/StudentForm';
import { StudentStatusBadge } from '@/components/status';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Input, NativeSelect } from '@/components/ui/input';
import { useAppData } from '@/data/hooks';
import { todayISO, WEEKDAY_SHORT_VI } from '@/lib/dates';
import { currentWeekdays } from '@/lib/schedule';
import { cycleInfo, unpaidStartedCycles } from '@/lib/cycles';
import type { StudentStatus } from '@/lib/types';
import { ErrorBox } from './Dashboard';

/** Accent-insensitive search: "trang" matches "Tráng". */
export function normalize(s: string) {
  return s.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/đ/g, 'd').replace(/Đ/g, 'D').toLowerCase();
}

export function StudentsPage() {
  const data = useAppData();
  const [params, setParams] = useSearchParams();
  const [q, setQ] = useState('');
  const [status, setStatus] = useState<StudentStatus | ''>('');
  const navigate = useNavigate();
  const today = todayISO();
  const formOpen = params.get('new') === '1';

  const list = useMemo(() => {
    const nq = normalize(q.trim());
    return data.students.filter(
      (s) => (!status || s.status === status) && (!nq || normalize(`${s.name} ${s.course ?? ''} ${s.phone ?? ''}`).includes(nq)),
    );
  }, [data.students, q, status]);

  return (
    <>
      <PageHeader
        title="Students"
        description={`${data.students.length} học viên`}
        actions={
          <Button onClick={() => setParams({ new: '1' })}>
            <Plus /> Thêm học viên
          </Button>
        }
      />
      {data.error && <ErrorBox error={data.error} />}
      <div className="mb-3 flex gap-2">
        <div className="relative flex-1">
          <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-slate-400" />
          <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Tìm theo tên, lớp, SĐT…" className="pl-9" type="search" />
        </div>
        <NativeSelect value={status} onChange={(e) => setStatus(e.target.value as StudentStatus | '')} className="w-32" aria-label="Lọc trạng thái">
          <option value="">Tất cả</option>
          <option value="active">Active</option>
          <option value="paused">Paused</option>
          <option value="completed">Completed</option>
        </NativeSelect>
      </div>

      {data.isLoading ? (
        <p className="py-8 text-center text-sm text-slate-500">Đang tải…</p>
      ) : list.length === 0 ? (
        <Card className="p-8 text-center text-sm text-slate-500">{data.students.length ? 'Không tìm thấy học viên phù hợp.' : 'Chưa có học viên. Nhấn “Thêm học viên” để bắt đầu.'}</Card>
      ) : (
        <div className="grid gap-2 md:grid-cols-2">
          {list.map((s) => {
            const sl = data.lessonsByStudent.get(s.id) ?? [];
            const sv = data.versions.filter((v) => v.student_id === s.id);
            const ci = cycleInfo(s, sl, sv);
            const cur = ci.current;
            const days = currentWeekdays(sv, today);
            const pct = cur ? Math.min(100, Math.round((cur.done / ci.perCycle) * 100)) : 0;
            return (
              <Link key={s.id} to={`/students/${s.id}`}>
                <Card className="flex items-center gap-3 p-3 transition hover:border-slate-300 md:p-4">
                  <div className="grid size-10 shrink-0 place-items-center rounded-full bg-slate-100 font-semibold text-slate-600">
                    {s.name.trim().split(/\s+/).pop()?.[0]?.toUpperCase()}
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <span className="truncate font-semibold">{s.name}</span>
                      <StudentStatusBadge status={s.status} />
                    </div>
                    <div className="truncate text-xs text-slate-500">
                      {[s.course, [1, 2, 3, 4, 5, 6, 0].filter((d) => days.includes(d)).map((d) => WEEKDAY_SHORT_VI[d]).join(' · ')].filter(Boolean).join(' — ')}
                    </div>
                    <div className="mt-1.5 flex items-center gap-2">
                      <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-slate-100">
                        <div className="h-full rounded-full bg-sky-500" style={{ width: `${pct}%` }} />
                      </div>
                      <span className="shrink-0 text-xs tabular-nums text-slate-500">
                        Tháng học {cur?.cycle ?? 1}: {cur?.done ?? 0}/{ci.perCycle}
                      </span>
                      {unpaidStartedCycles(s, ci.cycles, today).length > 0 && (
                        <span className="shrink-0 rounded-full bg-red-50 px-1.5 py-0.5 text-[11px] font-medium text-red-600">Chưa đóng tiền</span>
                      )}
                    </div>
                  </div>
                  <ChevronRight className="size-4 shrink-0 text-slate-400" />
                </Card>
              </Link>
            );
          })}
        </div>
      )}

      <StudentFormDialog
        open={formOpen}
        onOpenChange={(o) => !o && setParams({})}
        onSaved={(s) => navigate(`/students/${s.id}`, { replace: true })}
      />
    </>
  );
}
