-- ==================================================
-- PERBAIKAN AKSES TABEL OPEN PO
-- ==================================================
-- Jalankan di Supabase Dashboard > SQL Editor > New query, lalu Run.
-- Aman dijalankan berulang.
--
-- Dipakai kalau dashboard admin menampilkan:
--   permission denied for table po_sessions (kode 42501)
-- Penyebabnya: role authenticated belum punya hak tulis ke tabel PO.
-- ==================================================

grant usage on schema public to anon, authenticated;

alter table public.po_sessions enable row level security;
alter table public.po_slots enable row level security;
alter table public.jastip_requests enable row level security;

drop policy if exists "po_sessions_baca_publik" on public.po_sessions;
create policy "po_sessions_baca_publik" on public.po_sessions
    for select to anon, authenticated
    using (is_active or (select public.is_admin()));

drop policy if exists "po_sessions_admin_semua" on public.po_sessions;
create policy "po_sessions_admin_semua" on public.po_sessions
    for all to authenticated
    using ((select public.is_admin())) with check ((select public.is_admin()));

-- Tabel po_slots tidak dibuka untuk anon. Akses publik lewat view po_slots_public.
drop policy if exists "po_slots_baca_publik" on public.po_slots;

drop policy if exists "po_slots_admin_semua" on public.po_slots;
create policy "po_slots_admin_semua" on public.po_slots
    for all to authenticated
    using ((select public.is_admin())) with check ((select public.is_admin()));

drop policy if exists "jastip_admin_semua" on public.jastip_requests;
create policy "jastip_admin_semua" on public.jastip_requests
    for all to authenticated
    using ((select public.is_admin())) with check ((select public.is_admin()));

grant select on public.po_sessions to anon, authenticated;
grant insert, update, delete on public.po_sessions to authenticated;
revoke select on public.po_slots from anon;
grant select on public.po_slots to authenticated;
grant insert, update, delete on public.po_slots to authenticated;
revoke all on public.jastip_requests from anon, authenticated;
grant select, update, delete on public.jastip_requests to authenticated;
