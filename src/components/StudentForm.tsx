import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { useSaveStudent } from '@/data/hooks';
import { formatDate, todayISO, WEEKDAY_LABELS_EN, WEEKDAY_SHORT_VI } from '@/lib/dates';
import { currentWeekdays, sameWeekdays, scheduleEffectiveDate } from '@/lib/schedule';
import type { ScheduleVersion, Student, StudentInput, StudentStatus } from '@/lib/types';
import { cn, errorMessage } from '@/lib/utils';
import { Button } from './ui/button';
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogHeader, DialogTitle } from './ui/dialog';
import { Input, NativeSelect, Textarea } from './ui/input';
import { Field } from './ui/label';

const ORDER = [1, 2, 3, 4, 5, 6, 0]; // Monday first

export function WeekdayPicker({ value, onChange }: { value: number[]; onChange: (v: number[]) => void }) {
  return (
    <div className="grid grid-cols-7 gap-1.5" role="group" aria-label="Weekly Schedule">
      {ORDER.map((d) => {
        const on = value.includes(d);
        return (
          <button
            key={d}
            type="button"
            aria-pressed={on}
            title={WEEKDAY_LABELS_EN[d]}
            onClick={() => onChange(on ? value.filter((x) => x !== d) : [...value, d].sort())}
            className={cn(
              'h-11 rounded-lg border text-sm font-semibold transition',
              on ? 'border-slate-900 bg-slate-900 text-white' : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50',
            )}
          >
            {WEEKDAY_SHORT_VI[d]}
          </button>
        );
      })}
    </div>
  );
}

export function StudentFormDialog({
  open,
  onOpenChange,
  student,
  versions,
  onSaved,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  student?: Student;
  versions?: ScheduleVersion[];
  onSaved?: (s: Student) => void;
}) {
  const today = todayISO();
  const initialWeekdays = student && versions ? currentWeekdays(versions.filter((v) => v.student_id === student.id), today) : [];
  const [form, setForm] = useState<StudentInput>(() => blank(student, today));
  const [weekdays, setWeekdays] = useState<number[]>(initialWeekdays);
  const save = useSaveStudent();

  useEffect(() => {
    if (open) {
      setForm(blank(student, today));
      setWeekdays(student && versions ? currentWeekdays(versions.filter((v) => v.student_id === student.id), today) : []);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, student?.id]);

  const set = <K extends keyof StudentInput>(k: K, v: StudentInput[K]) => setForm((f) => ({ ...f, [k]: v }));
  const scheduleChanged = !!student && !sameWeekdays(initialWeekdays, weekdays);

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!form.name.trim()) return toast.error('Vui lòng nhập tên học viên.');
    if (!form.start_date) return toast.error('Vui lòng chọn ngày bắt đầu.');
    if (form.end_date && form.end_date < form.start_date) return toast.error('End Date phải sau Start Date.');
    if (!weekdays.length) return toast.error('Chọn ít nhất một ngày học trong tuần.');
    save.mutate(
      { input: form, weekdays },
      {
        onSuccess: (s) => {
          toast.success(student ? 'Đã cập nhật học viên' : 'Đã thêm học viên');
          onOpenChange(false);
          onSaved?.(s);
        },
        onError: (err) => toast.error(errorMessage(err)),
      },
    );
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{student ? 'Sửa học viên' : 'Thêm học viên'}</DialogTitle>
          <DialogDescription>Lịch học được tạo tự động theo các ngày cố định trong tuần.</DialogDescription>
        </DialogHeader>
        <DialogBody>
          <form onSubmit={submit} className="space-y-4" id="student-form">
            <Field label="Student Name *" htmlFor="name">
              <Input id="name" value={form.name} onChange={(e) => set('name', e.target.value)} autoComplete="off" placeholder="VD: Trang" />
            </Field>
            <div className="grid grid-cols-2 gap-3">
              <Field label="Phone Number" htmlFor="phone">
                <Input id="phone" type="tel" inputMode="tel" value={form.phone ?? ''} onChange={(e) => set('phone', e.target.value)} />
              </Field>
              <Field label="Course / Class" htmlFor="course">
                <Input id="course" value={form.course ?? ''} onChange={(e) => set('course', e.target.value)} />
              </Field>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <Field label="Start Date *" htmlFor="start">
                <Input id="start" type="date" value={form.start_date} onChange={(e) => set('start_date', e.target.value)} />
              </Field>
              <Field label="End Date" htmlFor="end">
                <Input id="end" type="date" value={form.end_date ?? ''} min={form.start_date} onChange={(e) => set('end_date', e.target.value || null)} />
              </Field>
            </div>
            <Field label="Weekly Schedule *">
              <WeekdayPicker value={weekdays} onChange={setWeekdays} />
              {scheduleChanged && (
                <p className="rounded-lg bg-amber-50 p-2 text-xs text-amber-800">
                  Lịch mới áp dụng từ {formatDate(scheduleEffectiveDate(form, today))}. Các buổi từ hôm nay trở về trước và các buổi đã cập nhật (Done, học bù, có ghi chú…) được giữ nguyên.
                </p>
              )}
            </Field>
            <div className="grid grid-cols-2 gap-3">
              <Field label="Total Paid Lessons" htmlFor="paid">
                <Input
                  id="paid"
                  type="number"
                  inputMode="numeric"
                  min={0}
                  value={form.total_paid_lessons}
                  onChange={(e) => set('total_paid_lessons', Math.max(0, Number(e.target.value) || 0))}
                />
              </Field>
              <Field label="Số buổi / tháng học" htmlFor="per-cycle" hint="Đủ số buổi này = hoàn thành 1 tháng">
                <Input
                  id="per-cycle"
                  type="number"
                  inputMode="numeric"
                  min={1}
                  max={100}
                  value={form.lessons_per_cycle}
                  onChange={(e) => set('lessons_per_cycle', Math.min(100, Math.max(1, Number(e.target.value) || 1)))}
                />
              </Field>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <Field label="Student Status" htmlFor="status">
                <NativeSelect id="status" value={form.status} onChange={(e) => set('status', e.target.value as StudentStatus)}>
                  <option value="active">Active</option>
                  <option value="paused">Paused</option>
                  <option value="completed">Completed</option>
                </NativeSelect>
              </Field>
            </div>
            {student && form.status !== 'active' && student.status === 'active' && (
              <p className="rounded-lg bg-amber-50 p-2 text-xs text-amber-800">
                Học viên không còn Active: các buổi Pending chưa cập nhật sau hôm nay sẽ được gỡ khỏi lịch. Lịch sử được giữ nguyên.
              </p>
            )}
            <Field label="Notes" htmlFor="notes">
              <Textarea id="notes" value={form.notes ?? ''} onChange={(e) => set('notes', e.target.value)} rows={3} />
            </Field>
            <div className="flex gap-2 pt-1">
              <Button type="button" variant="outline" className="flex-1" onClick={() => onOpenChange(false)}>
                Hủy
              </Button>
              <Button type="submit" className="flex-1" disabled={save.isPending}>
                {save.isPending ? 'Đang lưu…' : 'Lưu'}
              </Button>
            </div>
          </form>
        </DialogBody>
      </DialogContent>
    </Dialog>
  );
}

function blank(s: Student | undefined, today: string): StudentInput {
  if (s)
    return {
      id: s.id, name: s.name, phone: s.phone, course: s.course, start_date: s.start_date, end_date: s.end_date,
      total_paid_lessons: s.total_paid_lessons, lessons_per_cycle: s.lessons_per_cycle || 8, notes: s.notes, status: s.status,
    };
  return { name: '', phone: null, course: null, start_date: today, end_date: null, total_paid_lessons: 0, lessons_per_cycle: 8, notes: null, status: 'active' };
}
