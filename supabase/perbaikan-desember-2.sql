-- ==================================================
-- PERBAIKAN: GRUP BATCH TRACKER & AKSES site_policies
-- ==================================================
-- Jalankan di Supabase Dashboard > SQL Editor > New query, lalu Run.
-- Aman dijalankan berulang.
--
-- Isi:
--   1. Kolom group_type pada batches: 'girl' (Girl Group) atau 'boy' (Boy Group).
--      Data lama otomatis masuk Girl Group.
--   2. Grant select/tulis site_policies supaya admin tidak mendapat 403 Forbidden.

alter table public.batches add column if not exists group_type text not null default 'girl';
alter table public.batches drop constraint if exists batches_group_type_check;
alter table public.batches add constraint batches_group_type_check
    check (group_type in ('girl', 'boy'));

update public.batches
   set group_type = 'girl'
 where group_type is null or group_type not in ('girl', 'boy');

grant select on public.site_policies to anon, authenticated;
grant insert, update, delete on public.site_policies to authenticated;
grant select, insert, update, delete on public.site_policies to service_role;

-- Pemeriksaan:
--   select group_type, count(*) from public.batches group by group_type;
--   select has_table_privilege('authenticated', 'public.site_policies', 'SELECT'); -- true
