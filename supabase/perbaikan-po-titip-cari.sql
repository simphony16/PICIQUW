-- ==================================================
-- PERBAIKAN AKSES OPEN PO, SLOT, DAN TITIP CARI
-- ==================================================
-- Jalankan di Supabase Dashboard > SQL Editor > New query, lalu Run.
-- Aman dijalankan berulang.
--
-- Masalah: menjalankan ulang supabase/setup.sql menghapus semua policy di
-- schema public, termasuk policy po_sessions, po_slots, jastip_requests, dan
-- po_reminders. Data tidak hilang, tetapi RLS menutup semua baris sehingga
-- halaman Open PO kosong, panel admin kosong, dan titip cari customer tidak
-- tampil.
--
-- File ini mengembalikan policy dan hak akses tabel Open PO dan Titip Cari.
-- ==================================================

grant usage on schema public to anon, authenticated;

-- ===================== 1. SESI OPEN PO =====================
alter table public.po_sessions enable row level security;

drop policy if exists "po_sessions_baca_publik" on public.po_sessions;
create policy "po_sessions_baca_publik" on public.po_sessions
    for select to anon, authenticated
    using (is_active or (select public.is_admin()));

drop policy if exists "po_sessions_admin_semua" on public.po_sessions;
create policy "po_sessions_admin_semua" on public.po_sessions
    for all to authenticated
    using ((select public.is_admin()))
    with check ((select public.is_admin()));

grant select on public.po_sessions to anon, authenticated;
grant insert, update, delete on public.po_sessions to authenticated;

-- ===================== 2. SLOT OPEN PO =====================
alter table public.po_slots enable row level security;

drop policy if exists "po_slots_baca_publik" on public.po_slots;
drop policy if exists "po_slots_admin_semua" on public.po_slots;
create policy "po_slots_admin_semua" on public.po_slots
    for all to authenticated
    using ((select public.is_admin()))
    with check ((select public.is_admin()));

-- Tabel dasar tidak dibuka untuk anon. Publik membaca lewat view aman.
revoke all on public.po_slots from anon;
grant select, insert, update, delete on public.po_slots to authenticated;

create or replace view public.po_slots_public as
select id, session_id, member_name, status, hold_until, created_at
from public.po_slots;

revoke all on public.po_slots_public from public, anon, authenticated;
grant select on public.po_slots_public to anon, authenticated;

-- ===================== 3. TITIP CARI =====================
alter table public.jastip_requests enable row level security;

-- Admin melihat semua permintaan.
drop policy if exists "jastip_admin_semua" on public.jastip_requests;
create policy "jastip_admin_semua" on public.jastip_requests
    for all to authenticated
    using ((select public.is_admin()))
    with check ((select public.is_admin()));

-- Customer hanya melihat permintaannya sendiri.
drop policy if exists "jastip_baca_sendiri" on public.jastip_requests;
create policy "jastip_baca_sendiri" on public.jastip_requests
    for select to authenticated
    using (user_id = auth.uid());

revoke all on public.jastip_requests from anon, authenticated;
grant select, update, delete on public.jastip_requests to authenticated;

-- Kolom pemilik dipakai policy baca sendiri. Biasanya sudah ada setelah
-- supabase/titip-cari-akun.sql; ditulis ulang supaya aman.
alter table public.jastip_requests
    add column if not exists user_id uuid references auth.users(id) on delete set null;
alter table public.jastip_requests
    add column if not exists customer_name text not null default '';
alter table public.jastip_requests
    add column if not exists status_updated_at timestamptz not null default now();

-- ===================== 4. INGATKAN AKU SAAT PO BUKA =====================
alter table public.po_reminders enable row level security;

drop policy if exists po_reminders_admin on public.po_reminders;
create policy po_reminders_admin on public.po_reminders
    for all to authenticated
    using ((select public.is_admin()))
    with check ((select public.is_admin()));

revoke all on public.po_reminders from anon, authenticated;
grant select, update, delete on public.po_reminders to authenticated;
grant usage, select on sequence public.po_reminders_id_seq to authenticated;
grant execute on function public.request_po_reminder(uuid, text) to anon, authenticated;

-- Pembaca publik hanya lewat view, jadi tidak perlu grant select langsung.
notify pgrst, 'reload schema';

select 'perbaikan-po-titip-cari selesai.' as status;
