import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { connectArtifactStore, type ArtifactStore } from './artifactStore';
import { browserStore, LocalRepository } from './localRepository';
import type { Repository } from './repository';
import { SupabaseRepository } from './supabaseRepository';

const url = import.meta.env.VITE_SUPABASE_URL as string | undefined;
const anonKey = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined;

/** Supabase is used only when configured (optional). */
export const supabase: SupabaseClient | null =
  url && anonKey
    ? createClient(url, anonKey, {
        auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true, flowType: 'pkce' },
      })
    : null;

/**
 * Where data lives:
 *  - 'supabase'  : configured Supabase project (login required)
 *  - 'claude'    : opened as a Claude artifact → saved in the Claude account, synced across devices
 *  - 'local'     : this browser only (localStorage)
 */
export type StorageKind = 'supabase' | 'claude' | 'local';

export let repository: Repository = supabase ? new SupabaseRepository(supabase) : new LocalRepository();
export let storageKind: StorageKind = supabase ? 'supabase' : 'local';
export let artifactStore: ArtifactStore | null = null;

/** Must finish before the app renders. */
export async function initRepository(): Promise<void> {
  if (supabase) return;
  const store = await connectArtifactStore(browserStore);
  if (store) {
    artifactStore = store;
    repository = new LocalRepository(store);
    storageKind = 'claude';
  }
}
