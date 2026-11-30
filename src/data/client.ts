import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { LocalRepository } from './localRepository';
import type { Repository } from './repository';
import { SupabaseRepository } from './supabaseRepository';

const url = import.meta.env.VITE_SUPABASE_URL as string | undefined;
const anonKey = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined;

/** Supabase is used when configured; otherwise the app runs in on-device demo mode. */
export const supabase: SupabaseClient | null =
  url && anonKey
    ? createClient(url, anonKey, {
        auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true, flowType: 'pkce' },
      })
    : null;

export const repository: Repository = supabase ? new SupabaseRepository(supabase) : new LocalRepository();
