import { Check, Wallet } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useSetPayment } from '@/data/hooks';
import { formatDate, todayISO, type ISODate } from '@/lib/dates';
import type { Payment, Student } from '@/lib/types';
import { cn, formatMoney } from '@/lib/utils';
import { Badge } from './ui/badge';
import { Button } from './ui/button';
import { useConfirm } from './ui/confirm';
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogHeader, DialogTitle } from './ui/dialog';
import { Input } from './ui/input';
import { Field } from './ui/label';

export function PaymentBadge({ payment, className }: { payment?: Payment; className?: string }) {
  return payment ? (
    <Badge className={cn('border-emerald-200 bg-emerald-50 text-emerald-700', className)}>
      <Check className="size-3" /> Đã đóng
    </Badge>
  ) : (
    <Badge className={cn('border-red-200 bg-red-50 text-red-600', className)}>Chưa đóng</Badge>
  );
}

/** Mark a tháng học paid (date + optional amount) or undo it. */
export function PaymentDialog({
  student,
  cycle,
  cycleLabel,
  onClose,
}: {
  student: Student;
  cycle: number | null;
  cycleLabel?: string;
  onClose: () => void;
}) {
  const existing = cycle ? (student.payments ?? []).find((p) => p.cycle === cycle) : undefined;
  const lastAmount = [...(student.payments ?? [])].reverse().find((p) => p.amount)?.amount ?? null;
  const [date, setDate] = useState<ISODate>(todayISO());
  const [amount, setAmount] = useState('');
  const [note, setNote] = useState('');
  const save = useSetPayment();
  const confirm = useConfirm();

  useEffect(() => {
    if (cycle === null) return;
    setDate(existing?.paid_at ?? todayISO());
    setAmount(String(existing?.amount ?? lastAmount ?? ''));
    setNote(existing?.note ?? '');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cycle, student.id]);

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!cycle) return;
    const n = Number(amount.replace(/[^\d]/g, ''));
    save.mutate(
      { studentId: student.id, cycle, payment: { cycle, paid_at: date || todayISO(), amount: n > 0 ? n : null, note: note.trim() || null } },
      { onSuccess: onClose },
    );
  };

  const unmark = async () => {
    if (!cycle) return;
    const ok = await confirm({ title: `Bỏ đánh dấu đóng tiền tháng học ${cycle}?`, confirmText: 'Bỏ đánh dấu', destructive: true });
    if (ok) save.mutate({ studentId: student.id, cycle, payment: null }, { onSuccess: onClose });
  };

  return (
    <Dialog open={cycle !== null} onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Wallet className="size-5" /> Học phí tháng học {cycle}
          </DialogTitle>
          <DialogDescription>
            {student.name}
            {cycleLabel ? ` · ${cycleLabel}` : ''}
          </DialogDescription>
        </DialogHeader>
        <DialogBody>
          <form onSubmit={submit} className="space-y-4">
            {existing && (
              <p className="rounded-lg bg-emerald-50 p-2 text-sm text-emerald-800">
                Đã đóng ngày {formatDate(existing.paid_at)}
                {existing.amount ? ` · ${formatMoney(existing.amount)}` : ''}
              </p>
            )}
            <div className="grid grid-cols-2 gap-3">
              <Field label="Ngày đóng" htmlFor="pay-date">
                <Input id="pay-date" type="date" value={date} onChange={(e) => setDate(e.target.value)} />
              </Field>
              <Field label="Số tiền (không bắt buộc)" htmlFor="pay-amount">
                <Input
                  id="pay-amount"
                  inputMode="numeric"
                  placeholder="VD: 1200000"
                  value={amount}
                  onChange={(e) => setAmount(e.target.value.replace(/[^\d]/g, ''))}
                />
              </Field>
            </div>
            {Number(amount) > 0 && <p className="-mt-2 text-right text-xs text-slate-500">{formatMoney(Number(amount))}</p>}
            <Field label="Ghi chú" htmlFor="pay-note">
              <Input id="pay-note" value={note} onChange={(e) => setNote(e.target.value)} placeholder="VD: chuyển khoản" />
            </Field>
            <Button type="submit" variant="success" className="w-full" disabled={save.isPending}>
              <Check /> {existing ? 'Lưu thay đổi' : 'Xác nhận đã đóng tiền'}
            </Button>
            {existing && (
              <Button type="button" variant="outline" className="w-full text-red-600" onClick={unmark} disabled={save.isPending}>
                Bỏ đánh dấu (chưa đóng)
              </Button>
            )}
          </form>
        </DialogBody>
      </DialogContent>
    </Dialog>
  );
}
