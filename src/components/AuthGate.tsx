import icon from '@/assets/icon.svg';
import type { Session } from '@supabase/supabase-js';
import { useQueryClient } from '@tanstack/react-query';
import { createContext, useContext, useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import { supabase } from '@/data/client';
import { errorMessage } from '@/lib/utils';
import { Button } from './ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from './ui/card';
import { Input } from './ui/input';
import { Field } from './ui/label';

const SessionCtx = createContext<Session | null>(null);
export const useSession = () => useContext(SessionCtx);

export function AuthGate({ children }: { children: React.ReactNode }) {
  const [session, setSession] = useState<Session | null>(null);
  const [ready, setReady] = useState(!supabase);
  const qc = useQueryClient();
  const userId = useRef<string | null>(null);
  // never show one account's cached data to another account
  useEffect(() => {
    const id = session?.user.id ?? null;
    if (id !== userId.current) {
      userId.current = id;
      qc.clear();
    }
  }, [session, qc]);

  useEffect(() => {
    if (!supabase) return;
    supabase.auth.getSession().then(({ data }) => {
      setSession(data.session);
      setReady(true);
    });
    const { data } = supabase.auth.onAuthStateChange((_e, s) => setSession(s));
    return () => data.subscription.unsubscribe();
  }, []);

  if (!supabase) return <>{children}</>;
  if (!ready) return <div className="grid min-h-dvh place-items-center text-sm text-slate-500">Đang tải…</div>;
  if (!session) return <Login />;
  return <SessionCtx.Provider value={session}>{children}</SessionCtx.Provider>;
}

function Login() {
  const [mode, setMode] = useState<'signin' | 'signup'>('signin');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!supabase) return;
    setBusy(true);
    try {
      if (mode === 'signin') {
        const { error } = await supabase.auth.signInWithPassword({ email, password });
        if (error) throw error;
      } else {
        const { data, error } = await supabase.auth.signUp({ email, password, options: { emailRedirectTo: window.location.origin } });
        if (error) throw error;
        if (!data.session) toast.success('Đã gửi email xác nhận. Vui lòng kiểm tra hộp thư.');
      }
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const magicLink = async () => {
    if (!supabase || !email) return toast.error('Nhập email trước.');
    setBusy(true);
    const { error } = await supabase.auth.signInWithOtp({ email, options: { emailRedirectTo: window.location.origin } });
    setBusy(false);
    if (error) toast.error(error.message);
    else toast.success('Đã gửi link đăng nhập tới email của bạn.');
  };

  return (
    <div className="grid min-h-dvh place-items-center bg-slate-50 p-4">
      <Card className="w-full max-w-sm">
        <CardHeader className="items-center text-center">
          <img src={icon} alt="" className="mb-2 size-12" />
          <CardTitle className="text-xl">Student Lesson Tracker</CardTitle>
          <CardDescription>{mode === 'signin' ? 'Đăng nhập để đồng bộ dữ liệu trên mọi thiết bị' : 'Tạo tài khoản giáo viên'}</CardDescription>
        </CardHeader>
        <CardContent>
          <form onSubmit={submit} className="space-y-3">
            <Field label="Email" htmlFor="email">
              <Input id="email" type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} />
            </Field>
            <Field label="Mật khẩu" htmlFor="password">
              <Input
                id="password"
                type="password"
                autoComplete={mode === 'signin' ? 'current-password' : 'new-password'}
                required
                minLength={6}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
              />
            </Field>
            <Button type="submit" className="w-full" disabled={busy}>
              {mode === 'signin' ? 'Đăng nhập' : 'Đăng ký'}
            </Button>
            <Button type="button" variant="outline" className="w-full" onClick={magicLink} disabled={busy}>
              Gửi link đăng nhập qua email
            </Button>
            <button type="button" className="w-full text-center text-sm text-slate-600 underline-offset-4 hover:underline" onClick={() => setMode(mode === 'signin' ? 'signup' : 'signin')}>
              {mode === 'signin' ? 'Chưa có tài khoản? Đăng ký' : 'Đã có tài khoản? Đăng nhập'}
            </button>
          </form>
        </CardContent>
      </Card>
    </div>
  );
}
