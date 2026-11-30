import icon from '@/assets/icon.svg';
import { CalendarDays, History, LayoutDashboard, Settings, Users } from 'lucide-react';
import { NavLink, Outlet } from 'react-router-dom';
import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { artifactStore } from '@/data/client';
import { getStorageKind, useLiveSync } from '@/data/hooks';
import { cn } from '@/lib/utils';

const NAV = [
  { to: '/', label: 'Dashboard', short: 'Tổng quan', icon: LayoutDashboard, end: true },
  { to: '/students', label: 'Students', short: 'Học viên', icon: Users },
  { to: '/calendar', label: 'Monthly Calendar', short: 'Lịch', icon: CalendarDays },
  { to: '/history', label: 'Lesson History', short: 'Lịch sử', icon: History },
  { to: '/settings', label: 'Settings', short: 'Cài đặt', icon: Settings },
];

export function Layout() {
  useLiveSync();
  return (
    <div className="min-h-dvh md:flex">
      <aside className="sticky top-0 hidden h-dvh w-60 shrink-0 flex-col border-r bg-white p-4 md:flex">
        <div className="mb-6 flex items-center gap-2 px-2">
          <img src={icon} alt="" className="size-8" />
          <div className="leading-tight">
            <div className="text-sm font-bold">Lesson Tracker</div>
            <div className="text-xs text-slate-500">Quản lý buổi học</div>
          </div>
        </div>
        <nav className="flex flex-col gap-1">
          {NAV.map(({ to, label, icon: Icon, end }) => (
            <NavLink
              key={to}
              to={to}
              end={end}
              className={({ isActive }) =>
                cn('flex items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium text-slate-600 hover:bg-slate-100', isActive && 'bg-slate-900 text-white hover:bg-slate-900')
              }
            >
              <Icon className="size-4" /> {label}
            </NavLink>
          ))}
        </nav>
        <div className="mt-auto">{getStorageKind() === 'local' ? <DemoNote /> : <SyncBadge />}</div>
      </aside>

      <div className="min-w-0 flex-1">
        {getStorageKind() === 'local' && <DemoNote className="m-3 md:hidden" />}
        <main className="mx-auto max-w-6xl px-3 pb-28 pt-safe md:px-8 md:pb-10">
          <Outlet />
        </main>
      </div>

      <nav className="fixed inset-x-0 bottom-0 z-40 grid grid-cols-5 border-t bg-white/95 backdrop-blur pb-safe md:hidden">
        {NAV.map(({ to, short, icon: Icon, end }) => (
          <NavLink
            key={to}
            to={to}
            end={end}
            className={({ isActive }) => cn('flex flex-col items-center gap-0.5 pt-2 text-[11px] font-medium text-slate-500', isActive && 'text-slate-900')}
          >
            {({ isActive }) => (
              <>
                <span className={cn('rounded-full px-3 py-1', isActive && 'bg-slate-900 text-white')}>
                  <Icon className="size-5" />
                </span>
                {short}
              </>
            )}
          </NavLink>
        ))}
      </nav>
    </div>
  );
}

const NOTE_KEY = 'student-lesson-tracker:local-note-dismissed';

/** One-time reminder that data stays in this browser; dismissed for good with "Đã hiểu". */
function DemoNote({ className }: { className?: string }) {
  const [hidden, setHidden] = useState(() => {
    try {
      return localStorage.getItem(NOTE_KEY) === '1';
    } catch {
      return false;
    }
  });
  if (hidden) return null;
  const dismiss = () => {
    setHidden(true);
    try {
      localStorage.setItem(NOTE_KEY, '1');
    } catch {
      /* ignore */
    }
  };
  return (
    <div className={cn('flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800', className)}>
      <span className="flex-1">Dữ liệu lưu trên trình duyệt của máy này. Thỉnh thoảng vào Cài đặt tải bản sao lưu để phòng mất máy.</span>
      <button onClick={dismiss} className="shrink-0 rounded-md bg-amber-100 px-2 py-1 font-semibold text-amber-900 hover:bg-amber-200">
        Đã hiểu
      </button>
    </div>
  );
}

/** Cloud save status (Claude artifact storage). Errors also pop up as a toast. */
function SyncBadge() {
  const [state, setState] = useState<'saved' | 'saving' | 'error'>('saved');
  useEffect(
    () =>
      artifactStore?.onStatus((s, msg) => {
        setState(s);
        if (s === 'error' && msg) toast.error(msg);
      }),
    [],
  );
  if (getStorageKind() !== 'claude') return null;
  return (
    <div className="flex items-center gap-2 px-2 text-xs text-slate-500">
      <span className={cn('size-2 rounded-full', state === 'saved' ? 'bg-emerald-500' : state === 'saving' ? 'bg-amber-400' : 'bg-red-500')} />
      {state === 'saved' ? 'Đã lưu lên cloud' : state === 'saving' ? 'Đang lưu…' : 'Chưa lưu được'}
    </div>
  );
}

export function PageHeader({ title, description, actions }: { title: string; description?: string; actions?: React.ReactNode }) {
  return (
    <div className="mb-4 flex flex-wrap items-end justify-between gap-3 md:mb-6">
      <div className="min-w-0">
        <h1 className="text-xl font-bold tracking-tight md:text-2xl">{title}</h1>
        {description && <p className="text-sm text-slate-500">{description}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}
