import { ChevronLeft, ChevronRight } from 'lucide-react';
import { formatDate, formatMonth, monthGrid, WEEKDAY_SHORT_VI, type ISODate, type MonthRef } from '@/lib/dates';
import { isRescheduled } from '@/lib/lessons';
import type { Lesson, Student } from '@/lib/types';
import { cn } from '@/lib/utils';
import { STATUS_STYLE } from './status';
import { Button } from './ui/button';

export function MonthNav({ month, onChange, className }: { month: MonthRef; onChange: (m: MonthRef) => void; className?: string }) {
  const shift = (d: number) => {
    const idx = month.year * 12 + month.month - 1 + d;
    onChange({ year: Math.floor(idx / 12), month: (idx % 12) + 1 });
  };
  return (
    <div className={cn('flex items-center gap-1', className)}>
      <Button variant="outline" size="icon" onClick={() => shift(-1)} aria-label="Previous Month">
        <ChevronLeft />
      </Button>
      <div className="min-w-[8.5rem] text-center text-sm font-semibold" aria-live="polite">
        {formatMonth(month)}
      </div>
      <Button variant="outline" size="icon" onClick={() => shift(1)} aria-label="Next Month">
        <ChevronRight />
      </Button>
    </div>
  );
}

interface Props {
  month: MonthRef;
  lessons: Lesson[];
  studentById: Map<string, Student>;
  /** one student selected → whole cell is coloured by status */
  single: boolean;
  today: ISODate;
  weekStartsOn: 0 | 1;
  onDayClick: (date: ISODate) => void;
  /** small label in the corner of a lesson cell, e.g. lesson number in its "tháng học" */
  badge?: (l: Lesson) => string | undefined;
}

export function MonthCalendar({ month, lessons, studentById, single, today, weekStartsOn, onDayClick, badge }: Props) {
  const weeks = monthGrid(month, weekStartsOn);
  const byActual = new Map<string, Lesson[]>();
  const movedAway = new Map<string, Lesson[]>();
  for (const l of lessons) {
    byActual.set(l.actual_date, [...(byActual.get(l.actual_date) ?? []), l]);
    if (isRescheduled(l)) movedAway.set(l.original_date, [...(movedAway.get(l.original_date) ?? []), l]);
  }
  const headers = Array.from({ length: 7 }, (_, i) => WEEKDAY_SHORT_VI[(i + weekStartsOn) % 7]);

  return (
    <div className="select-none">
      <div className="grid grid-cols-7 gap-1 pb-1 text-center text-[11px] font-medium uppercase tracking-wide text-slate-500">
        {headers.map((h) => (
          <div key={h}>{h}</div>
        ))}
      </div>
      <div className="grid grid-cols-7 gap-1">
        {weeks.flat().map((date, i) => {
          if (!date) return <div key={`e${i}`} className="aspect-square md:aspect-auto md:min-h-24" />;
          const items = byActual.get(date) ?? [];
          const ghosts = movedAway.get(date) ?? [];
          const day = Number(date.slice(8));
          const isToday = date === today;
          const main = single ? items[0] : undefined;
          return (
            <button
              key={date}
              type="button"
              data-date={date}
              onClick={() => onDayClick(date)}
              className={cn(
                'relative flex aspect-square flex-col items-stretch overflow-hidden rounded-lg border p-1 text-left transition active:scale-[0.97] md:aspect-auto md:min-h-24 md:p-1.5',
                main ? STATUS_STYLE[main.status].cell : 'border-slate-100 bg-white hover:bg-slate-50',
                !main && ghosts.length > 0 && 'border-dashed border-orange-300',
                isToday && 'ring-2 ring-sky-500 ring-offset-1',
              )}
              aria-label={`${formatDate(date)}: ${items.length} buổi học`}
            >
              <span className={cn('text-xs font-semibold md:text-sm', !main && isToday && 'text-sky-600')}>{day}</span>
              {single ? (
                <>
                  {main && isRescheduled(main) && (
                    <span className="mt-auto truncate text-[9px] leading-tight opacity-90 md:text-[11px]">bù {formatDate(main.original_date).slice(0, 5)}</span>
                  )}
                  {!main && ghosts.length > 0 && (
                    <span className="mt-auto truncate text-[9px] leading-tight text-orange-600 md:text-[11px]">→ {formatDate(ghosts[0].actual_date).slice(0, 5)}</span>
                  )}
                  {items.length > 1 && <span className="absolute right-1 top-1 rounded bg-white/80 px-1 text-[9px] font-bold text-slate-800">{items.length}</span>}
                  {main && badge?.(main) && items.length === 1 && (
                    <span className="absolute right-1 top-1 text-[9px] font-semibold leading-none opacity-80 md:text-[11px]">{badge(main)}</span>
                  )}
                </>
              ) : (
                <div className="mt-0.5 flex flex-1 flex-col gap-0.5 overflow-hidden">
                  {/* phones: coloured dots; desktop: name chips */}
                  <div className="flex flex-wrap gap-0.5 md:hidden">
                    {items.slice(0, 6).map((l) => (
                      <span key={l.id} className={cn('size-2 rounded-full', STATUS_STYLE[l.status].dot)} />
                    ))}
                  </div>
                  <div className="hidden flex-col gap-0.5 md:flex">
                    {items.slice(0, 3).map((l) => (
                      <span key={l.id} className={cn('truncate rounded px-1 py-0.5 text-[11px] font-medium leading-tight', STATUS_STYLE[l.status].cell)}>
                        {studentById.get(l.student_id)?.name ?? '—'}
                        {isRescheduled(l) && ' · bù'}
                      </span>
                    ))}
                    {items.length > 3 && <span className="text-[11px] text-slate-500">+{items.length - 3} buổi</span>}
                  </div>
                  {ghosts.length > 0 && items.length === 0 && (
                    <span className="mt-auto truncate text-[9px] text-orange-600 md:text-[11px]">
                      <span className="md:hidden">dời</span>
                      <span className="hidden md:inline">{ghosts.length} buổi dời</span>
                    </span>
                  )}
                </div>
              )}
            </button>
          );
        })}
      </div>
    </div>
  );
}
