/**
 * Cloud storage inside a Claude artifact, tested against an in-memory fake of
 * the artifact `db` capability (same API: collection/doc/get/set/delete/onSnapshot).
 */
import { beforeEach, describe, expect, it } from 'vitest';
import { connectArtifactStore, joinDocs, splitDocs } from '../src/data/artifactStore';
import { LocalRepository, memoryStore } from '../src/data/localRepository';
import { ensureLessons, updateLesson } from '../src/data/service';
import { markDone, scheduleMakeup } from '../src/lib/lessons';
import type { StudentInput } from '../src/lib/types';

type Listener = (snap: unknown) => void;

/** Fake server shared by several "devices". */
class FakeServer {
  docs = new Map<string, Record<string, unknown>>();
  writes = 0;
  listeners = new Set<Listener>();
  snapshot() {
    const docs = [...this.docs].sort(([a], [b]) => (a < b ? -1 : 1)).map(([id, body]) => ({ id, exists: true, data: () => structuredClone(body) }));
    return { docs, size: docs.length, empty: !docs.length, metadata: { fromCache: false, hasPendingWrites: false } };
  }
  notify() {
    const s = this.snapshot();
    this.listeners.forEach((l) => l(s));
  }
  runtime(uid: string) {
    const server = this;
    const prefix = `data/users/${uid}/`;
    const col = {
      get: async () => {
        const s = server.snapshot();
        return { ...s, docs: s.docs.filter((d) => d.id.startsWith(prefix)).map((d) => ({ ...d, id: d.id.slice(prefix.length) })) };
      },
      doc: (k: string) => ({
        set: async (body: Record<string, unknown>) => {
          if (JSON.stringify(body).length > 256 * 1024) throw { code: 'invalid_argument' };
          server.writes++;
          server.docs.set(prefix + k, structuredClone(body));
          queueMicrotask(() => server.notify());
        },
        delete: async () => {
          server.writes++;
          server.docs.delete(prefix + k);
          queueMicrotask(() => server.notify());
        },
      }),
      onSnapshot: (next: Listener) => {
        const l: Listener = () => void col.get().then(next);
        server.listeners.add(l);
        return () => server.listeners.delete(l);
      },
    };
    return {
      use: async (name: string) =>
        name === 'db' ? { collection: (p: string) => (p === `data/users/${uid}` ? col : null) } : name === 'user' ? { id: async () => uid } : null,
    };
  }
}

const tick = () => new Promise((r) => setTimeout(r, 0));
async function settle() {
  for (let i = 0; i < 20; i++) await tick();
}

const trang: StudentInput = {
  name: 'Trang', phone: null, course: 'IELTS', start_date: '2026-11-01', end_date: null, total_paid_lessons: 20, lessons_per_cycle: 8, notes: null, status: 'active',
};

async function device(server: FakeServer, legacy = memoryStore()) {
  (globalThis as { window?: unknown }).window = { claude: server.runtime('teacher-1') };
  const store = await connectArtifactStore(legacy);
  if (!store) throw new Error('no store');
  return { store, repo: new LocalRepository(store) };
}

describe('Claude artifact cloud storage', () => {
  let server: FakeServer;
  beforeEach(() => {
    server = new FakeServer();
  });

  it('returns null outside Claude (falls back to localStorage)', async () => {
    (globalThis as { window?: unknown }).window = {};
    expect(await connectArtifactStore(memoryStore())).toBeNull();
  });

  it('a view-only viewer (cannot write) falls back to browser storage', async () => {
    const rt = server.runtime('guest');
    (globalThis as { window?: unknown }).window = {
      claude: { use: async (n: string) => (n === 'user' ? { id: async () => 'guest', can: async () => false } : rt.use(n)) },
    };
    expect(await connectArtifactStore(memoryStore())).toBeNull();
  });

  it('split/join round-trips and chunks big months under the 256 KiB limit', () => {
    const lessons = Array.from({ length: 3000 }, (_, i) => ({
      id: `l${i}`, student_id: 's', original_date: '2026-12-07', actual_date: '2026-12-07', status: 'pending', note: 'x'.repeat(40),
      completed_at: null, created_at: '2026-11-30T00:00:00Z', updated_at: '2026-11-30T00:00:00Z',
    }));
    const json = JSON.stringify({ settings: { absent_counts_as_used: false, week_starts_on: 1 }, students: [], schedule_versions: [], lessons, lesson_events: [] });
    const docs = splitDocs(json);
    expect([...docs.keys()].filter((k) => k.startsWith('l-2026-12')).length).toBeGreaterThan(1);
    for (const body of docs.values()) expect(body.length).toBeLessThan(256 * 1024);
    expect(JSON.parse(joinDocs(docs)!).lessons).toHaveLength(3000);
  });

  it('saves to the cloud and a second device sees the same data', async () => {
    const phone = await device(server);
    const s = await phone.repo.saveStudent(trang, [1, 3], '2026-11-30');
    await ensureLessons(phone.repo, '2026-12-01', '2026-12-31');
    let l = (await phone.repo.listLessons({ studentId: s.id })).find((x) => x.original_date === '2026-12-07')!;
    l = await updateLesson(phone.repo, l, scheduleMakeup(l, '2026-12-10'));
    await settle();
    expect([...server.docs.keys()].map((k) => k.split('/').pop()).sort()).toEqual([`e-${new Date().toISOString().slice(0, 7)}~0`, 'l-2026-12~0', 'meta'].sort()); // history is filed by the month it happened

    const laptop = await device(server);
    const seen = await laptop.repo.listLessons({ studentId: s.id });
    expect(seen).toHaveLength(9);
    expect(seen.find((x) => x.id === l.id)).toMatchObject({ status: 'makeup', actual_date: '2026-12-10' });
  });

  it('only rewrites the documents that changed', async () => {
    const phone = await device(server);
    const s = await phone.repo.saveStudent(trang, [1, 3], '2026-11-30');
    await ensureLessons(phone.repo, '2026-11-01', '2026-12-31');
    await settle();
    const before = server.writes;
    const dec = (await phone.repo.listLessons({ studentId: s.id })).find((x) => x.original_date === '2026-12-02')!;
    await updateLesson(phone.repo, dec, markDone(dec));
    await settle();
    // December lessons + this month's history doc; November and meta untouched
    expect(server.writes - before).toBe(2);
  });

  it('live-updates another open device', async () => {
    const phone = await device(server);
    await phone.repo.saveStudent(trang, [1, 3], '2026-11-30');
    await settle();
    const laptop = await device(server);
    let changed = 0;
    laptop.repo.subscribe(() => changed++);
    await phone.repo.saveStudent({ ...trang, name: 'Minh' }, [2], '2026-11-30');
    await settle();
    expect(changed).toBeGreaterThan(0);
    expect((await laptop.repo.listStudents()).map((x) => x.name)).toEqual(['Minh', 'Trang']);
  });

  it('moves data from the on-device demo into the cloud on first use', async () => {
    const legacy = memoryStore();
    const old = new LocalRepository(legacy);
    await old.saveStudent(trang, [1, 3], '2026-11-30');
    const phone = await device(server, legacy);
    await settle();
    expect((await phone.repo.listStudents()).map((x) => x.name)).toEqual(['Trang']);
    expect(server.docs.size).toBeGreaterThan(0);
  });
});
