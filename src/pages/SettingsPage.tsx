import { Database, Download, LogOut, Upload } from 'lucide-react';
import { useRef, useState } from 'react';
import { toast } from 'sonner';
import { useSession } from '@/components/AuthGate';
import { PageHeader } from '@/components/Layout';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { useConfirm } from '@/components/ui/confirm';
import { NativeSelect } from '@/components/ui/input';
import { supabase } from '@/data/client';
import { exportBackup, getStorageKind, useAppData, useRestoreBackup, useSaveSettings } from '@/data/hooks';
import { validateBackup } from '@/data/repository';
import { downloadFile, lessonsCSV, studentsCSV } from '@/lib/csv';
import { todayISO } from '@/lib/dates';
import { sortByDate, studentProgress } from '@/lib/lessons';
import { errorMessage } from '@/lib/utils';

export function SettingsPage() {
  const data = useAppData();
  const save = useSaveSettings();
  const restore = useRestoreBackup();
  const session = useSession();
  const confirm = useConfirm();
  const fileRef = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const s = data.settings;
  const stamp = todayISO();

  const backup = async () => {
    setBusy(true);
    try {
      const b = await exportBackup();
      await downloadFile(`lesson-tracker-backup-${stamp}.json`, JSON.stringify(b, null, 2), 'application/json');
      toast.success(`Đã tải bản sao lưu (${b.students.length} học viên, ${b.lessons.length} buổi học)`);
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  const onRestoreFile = async (file: File) => {
    try {
      const parsed = validateBackup(JSON.parse(await file.text()));
      const ok = await confirm({
        title: 'Khôi phục dữ liệu?',
        description: `Toàn bộ dữ liệu hiện tại sẽ được THAY THẾ bằng bản sao lưu ngày ${parsed.exported_at?.slice(0, 10) ?? '?'} (${parsed.students.length} học viên, ${parsed.lessons.length} buổi học). Nên tải bản sao lưu hiện tại trước.`,
        confirmText: 'Khôi phục',
        destructive: true,
      });
      if (!ok) return;
      await restore.mutateAsync(parsed);
      toast.success('Đã khôi phục dữ liệu');
    } catch (e) {
      toast.error(e instanceof SyntaxError ? 'File không đúng định dạng JSON.' : errorMessage(e));
    } finally {
      if (fileRef.current) fileRef.current.value = '';
    }
  };

  const exportLessons = () =>
    downloadFile(`lessons-all-${stamp}.csv`, lessonsCSV(sortByDate(data.lessons), data.studentById)).catch((e) => toast.error(errorMessage(e)));
  const exportStudents = () => {
    const prog = new Map(data.students.map((st) => [st.id, studentProgress(st, data.lessonsByStudent.get(st.id) ?? [], s)]));
    downloadFile(`students-${stamp}.csv`, studentsCSV(data.students, prog)).catch((e) => toast.error(errorMessage(e)));
  };

  return (
    <>
      <PageHeader title="Settings" />
      <div className="grid gap-4 md:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>Tài khoản & đồng bộ</CardTitle>
            <CardDescription>
              {getStorageKind() === 'supabase'
                ? 'Dữ liệu lưu trên cloud (Supabase) và tự đồng bộ giữa các thiết bị.'
                : getStorageKind() === 'claude'
                  ? 'Dữ liệu lưu trong tài khoản Claude của bạn, tự đồng bộ giữa điện thoại và máy tính. Không cần cài đặt gì thêm.'
                  : 'Dữ liệu chỉ lưu trong trình duyệt này. Nhớ tải bản sao lưu định kỳ.'}
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            {session ? (
              <>
                <div className="text-sm">
                  Đăng nhập: <b>{session.user.email}</b>
                </div>
                <Button variant="outline" onClick={() => supabase?.auth.signOut()}>
                  <LogOut /> Đăng xuất
                </Button>
              </>
            ) : (
              <div className="flex items-center gap-2 text-sm text-slate-600">
                <Database className="size-4" /> {getStorageKind() === 'claude' ? 'Lưu trên cloud của Claude' : 'Lưu cục bộ (trình duyệt này)'}
              </div>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Quy tắc tính buổi</CardTitle>
            <CardDescription>Áp dụng cho “Tổng số buổi còn lại”.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <label className="flex items-start gap-3 text-sm">
              <input
                type="checkbox"
                className="mt-0.5 size-5 accent-slate-900"
                checked={s.absent_counts_as_used}
                onChange={(e) => save.mutate({ ...s, absent_counts_as_used: e.target.checked })}
              />
              <span>
                <b>Buổi vắng mặt (Absent) vẫn tính là đã dùng</b>
                <span className="block text-slate-500">Bật nếu học viên vắng không báo trước vẫn bị trừ buổi. Buổi Cancelled không bao giờ bị trừ.</span>
              </span>
            </label>
            <label className="flex items-center justify-between gap-3 text-sm">
              <span className="font-medium">Tuần bắt đầu từ</span>
              <NativeSelect
                className="w-36"
                value={s.week_starts_on}
                onChange={(e) => save.mutate({ ...s, week_starts_on: Number(e.target.value) as 0 | 1 })}
              >
                <option value={1}>Thứ Hai</option>
                <option value={0}>Chủ Nhật</option>
              </NativeSelect>
            </label>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Xuất dữ liệu (CSV / Excel)</CardTitle>
            <CardDescription>File CSV mở trực tiếp bằng Excel, Google Sheets, Numbers.</CardDescription>
          </CardHeader>
          <CardContent className="flex flex-wrap gap-2">
            <Button variant="outline" onClick={exportStudents} disabled={!data.students.length}>
              <Download /> Danh sách học viên
            </Button>
            <Button variant="outline" onClick={exportLessons} disabled={!data.lessons.length}>
              <Download /> Tất cả buổi học
            </Button>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Sao lưu & khôi phục</CardTitle>
            <CardDescription>Bản sao lưu JSON chứa toàn bộ học viên, lịch cố định, buổi học và lịch sử thay đổi.</CardDescription>
          </CardHeader>
          <CardContent className="flex flex-wrap gap-2">
            <Button onClick={backup} disabled={busy}>
              <Download /> Tải bản sao lưu
            </Button>
            <Button variant="outline" onClick={() => fileRef.current?.click()} disabled={restore.isPending}>
              <Upload /> Khôi phục từ file
            </Button>
            <input
              ref={fileRef}
              type="file"
              accept="application/json,.json"
              className="hidden"
              data-testid="restore-input"
              onChange={(e) => e.target.files?.[0] && onRestoreFile(e.target.files[0])}
            />
          </CardContent>
        </Card>
      </div>
      <p className="mt-6 text-center text-xs text-slate-400">Student Lesson Tracker v1.0</p>
    </>
  );
}
