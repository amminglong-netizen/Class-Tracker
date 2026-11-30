/**
 * Cloud storage when the app runs as a Claude artifact: the whole local
 * database is kept in the artifact's `db` capability, in the viewer's private
 * folder (data/users/<id>/…), so it survives reloads and syncs between the
 * viewer's devices. No server or Supabase needed.
 *
 * Layout (each document ≤ 256 KiB, chunked if larger):
 *   meta          settings, students, schedule versions
 *   l-YYYY-MM~n   lessons by month of their original date
 *   e-YYYY-MM~n   history events by month
 * Only documents whose content changed are written.
 */
import type { KeyValueStore } from './localRepository';

/* eslint-disable @typescript-eslint/no-explicit-any */
type Runtime = { use(name: string): Promise<any> };

const CHUNK_BYTES = 180_000;

interface Shape {
  settings?: unknown;
  students?: unknown[];
  schedule_versions?: unknown[];
  lessons?: { id: string; original_date: string }[];
  lesson_events?: { id: string; created_at: string }[];
}

/** Deterministic JSON so documents read back from the store compare equal. */
export function stableStringify(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(stableStringify).join(',')}]`;
  if (v && typeof v === 'object') {
    return `{${Object.keys(v as object)
      .sort()
      .filter((k) => (v as Record<string, unknown>)[k] !== undefined)
      .map((k) => `${JSON.stringify(k)}:${stableStringify((v as Record<string, unknown>)[k])}`)
      .join(',')}}`;
  }
  return JSON.stringify(v ?? null);
}

function chunk<T>(prefix: string, items: T[], out: Map<string, string>) {
  let part: T[] = [];
  let size = 0;
  let n = 0;
  const flush = () => {
    out.set(`${prefix}~${n++}`, stableStringify({ items: part }));
    part = [];
    size = 0;
  };
  for (const it of items) {
    const s = JSON.stringify(it).length + 1;
    if (size + s > CHUNK_BYTES && part.length) flush();
    part.push(it);
    size += s;
  }
  if (part.length) flush();
}

/** Database JSON → documents (key → body JSON). */
export function splitDocs(json: string): Map<string, string> {
  const db = JSON.parse(json) as Shape;
  const out = new Map<string, string>();
  out.set('meta', stableStringify({ v: 1, settings: db.settings ?? null, students: db.students ?? [], schedule_versions: db.schedule_versions ?? [] }));
  const lessons = new Map<string, unknown[]>();
  for (const l of db.lessons ?? []) {
    const k = `l-${l.original_date.slice(0, 7)}`;
    lessons.set(k, [...(lessons.get(k) ?? []), l]);
  }
  const events = new Map<string, unknown[]>();
  for (const e of db.lesson_events ?? []) {
    const k = `e-${e.created_at.slice(0, 7)}`;
    events.set(k, [...(events.get(k) ?? []), e]);
  }
  for (const [k, items] of [...lessons, ...events]) chunk(k, items, out);
  return out;
}

/** Documents → database JSON. */
export function joinDocs(docs: Map<string, string>): string | null {
  const metaJson = docs.get('meta');
  if (!metaJson) return null;
  const meta = JSON.parse(metaJson);
  const lessons = new Map<string, unknown>();
  const events = new Map<string, unknown>();
  for (const [k, body] of [...docs].sort(([a], [b]) => (a < b ? -1 : 1))) {
    if (!k.startsWith('l-') && !k.startsWith('e-')) continue;
    for (const it of (JSON.parse(body).items ?? []) as { id: string }[]) (k.startsWith('l-') ? lessons : events).set(it.id, it);
  }
  return JSON.stringify({
    settings: meta.settings ?? undefined,
    students: meta.students ?? [],
    schedule_versions: meta.schedule_versions ?? [],
    lessons: [...lessons.values()],
    lesson_events: [...events.values()],
  });
}

export type SyncStatus = 'saved' | 'saving' | 'error';

export interface ArtifactStore extends KeyValueStore {
  onStatus(cb: (s: SyncStatus, message?: string) => void): () => void;
}

function timeout<T>(p: Promise<T>, ms: number): Promise<T | null> {
  return Promise.race([p, new Promise<null>((r) => setTimeout(() => r(null), ms))]);
}

/**
 * Connect to the artifact database. Returns null when the page is not running
 * as a Claude artifact (or the viewer cannot use storage) → caller falls back
 * to localStorage. Throws if the store exists but cannot be read, so data is
 * never silently replaced by an empty local copy.
 */
export async function connectArtifactStore(legacyLocal: KeyValueStore): Promise<ArtifactStore | null> {
  const rt = (window as unknown as { claude?: Runtime }).claude;
  if (!rt || typeof rt.use !== 'function') return null;
  const got = await timeout(Promise.all([rt.use('db'), rt.use('user')]), 12_000);
  if (!got) return null;
  const [db, user] = got;
  if (!db || !user) return null;
  const uid: string | null = await user.id();
  if (!uid) return null;
  // Someone the app was shared with at view-only level cannot save in the
  // artifact's storage → keep their data in their own browser instead.
  let canWrite: boolean | null = null;
  try {
    canWrite = typeof user.can === 'function' ? await user.can('data.write') : null;
  } catch {
    canWrite = null;
  }
  if (canWrite === false) return null;

  const col = db.collection(`data/users/${uid}`);
  const first = await timeout<any>(col.get(), 20_000);
  if (!first) throw new Error('Không kết nối được kho dữ liệu. Kiểm tra mạng rồi mở lại trang.');

  const saved = new Map<string, string>(); // what the store holds, as far as we know
  for (const d of first.docs) if (d.exists) saved.set(d.id, stableStringify(d.data()));

  let memory: string | null = joinDocs(saved);
  const statusListeners = new Set<(s: SyncStatus, m?: string) => void>();
  const changeListeners = new Set<() => void>();
  const emit = (s: SyncStatus, m?: string) => statusListeners.forEach((cb) => cb(s, m));

  // ---- write queue: one write at a time, only changed documents ----
  let target: Map<string, string> | null = null;
  let running = false;
  const pump = async () => {
    if (running) return;
    running = true;
    emit('saving');
    try {
      while (target) {
        const want = target;
        target = null; // a newer set() during the loop restarts it with the latest state
        for (const [k, body] of want) {
          if (target) break;
          if (saved.get(k) === body) continue;
          await writeWithRetry(() => col.doc(k).set(JSON.parse(body)));
          saved.set(k, body);
        }
        if (target) continue;
        for (const k of [...saved.keys()]) {
          if (target) break;
          if (want.has(k)) continue;
          await writeWithRetry(() => col.doc(k).delete());
          saved.delete(k);
        }
      }
      emit('saved');
    } catch (e) {
      const code = (e as { code?: string })?.code;
      emit(
        'error',
        code === 'quota_exceeded'
          ? 'Kho dữ liệu đã đầy. Hãy tải bản sao lưu và xóa bớt học viên cũ.'
          : code === 'invalid_argument'
            ? 'Tài khoản của bạn chưa được quyền lưu dữ liệu trong app này. Hãy nhờ người chia sẻ cấp quyền, và tải bản sao lưu để giữ dữ liệu.'
          : 'Chưa lưu được lên cloud. Dữ liệu vẫn còn trên trang này và sẽ được lưu lại ở lần thay đổi tiếp theo.',
      );
    } finally {
      running = false;
      if (target) void pump();
    }
  };

  async function writeWithRetry(fn: () => Promise<void>) {
    try {
      await fn();
    } catch (e) {
      const code = (e as { code?: string })?.code;
      if (code === 'unavailable' || code === 'resource_exhausted') {
        await new Promise((r) => setTimeout(r, 800 + Math.random() * 800));
        await fn();
      } else throw e;
    }
  }

  const store: ArtifactStore = {
    get: () => memory,
    set(json: string) {
      memory = json;
      target = splitDocs(json);
      void pump();
    },
    subscribe(cb: () => void) {
      changeListeners.add(cb);
      return () => changeListeners.delete(cb);
    },
    onStatus(cb) {
      statusListeners.add(cb);
      return () => statusListeners.delete(cb);
    },
  };

  // First use as a cloud app: bring along data from the on-device demo.
  if (!memory) {
    const local = legacyLocal.get();
    if (local) {
      try {
        const parsed = JSON.parse(local);
        if (Array.isArray(parsed.students) && parsed.students.length) store.set(local);
      } catch {
        /* ignore corrupt local data */
      }
    }
  }

  // Live updates from the viewer's other devices.
  col.onSnapshot(
    (snap: any) => {
      if (snap.metadata?.hasPendingWrites || running || target) return; // our own write in flight
      const remote = new Map<string, string>();
      for (const d of snap.docs) if (d.exists) remote.set(d.id, stableStringify(d.data()));
      const same = remote.size === saved.size && [...remote].every(([k, v]) => saved.get(k) === v);
      if (same) return;
      saved.clear();
      remote.forEach((v, k) => saved.set(k, v));
      memory = joinDocs(saved);
      changeListeners.forEach((cb) => cb());
    },
    () => {
      /* listener ended (offline/revoked): the page keeps working with its copy */
    },
  );

  return store;
}

/** Save a generated file: through the artifact's downloads capability when available. */
export async function saveViaArtifact(filename: string, data: string): Promise<boolean> {
  const rt = (window as unknown as { claude?: Runtime }).claude;
  if (!rt || typeof rt.use !== 'function') return false;
  const dl = await timeout(rt.use('downloads'), 3000);
  if (!dl) return false;
  try {
    await dl.save({ filename, data });
  } catch (e) {
    const code = (e as { code?: string })?.code;
    if (code === 'declined') return true;
    throw new Error(code === 'host_unavailable' ? 'Ứng dụng này không lưu được file. Hãy mở bằng trình duyệt hoặc máy tính.' : 'Không lưu được file.');
  }
  return true;
}
