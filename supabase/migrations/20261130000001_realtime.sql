-- Live sync between devices: publish changes through Supabase Realtime.
-- Realtime respects Row Level Security, so each teacher only receives their own rows.
alter publication supabase_realtime add table public.students, public.schedule_versions, public.lessons;
