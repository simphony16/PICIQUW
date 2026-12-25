-- ==================================================
-- TUTUP BOCORAN DATA SLOT OPEN PO (JALANKAN PALING AKHIR)
-- ==================================================
-- Jalankan di Supabase Dashboard > SQL Editor > New query, lalu Run.
-- Aman dijalankan berulang.
--
-- Masalah: anon masih bisa membaca tabel dasar po_slots, sehingga ikut terbaca
-- booking_contact dan invoice_code. Dengan kode tagihan, siapa pun bisa membuka
-- rincian tagihan beserta bukti bayar.
--
-- Perbaikan ini:
--   1. Mencabut hak SELECT anon pada tabel dasar public.po_slots.
--   2. Menghapus policy baca publik di po_slots. Policy admin tetap dipakai.
--   3. Memastikan akses publik hanya lewat view po_slots_public (kolom aman).
-- ==================================================

-- 1. Cabut akses langsung anon ke tabel dasar.
revoke select on public.po_slots from anon;
revoke all on public.po_slots from anon;

-- 2. Hapus policy baca publik. Jangan buat policy select untuk anon lagi.
drop policy if exists "po_slots_baca_publik" on public.po_slots;

-- Pastikan RLS aktif.
alter table public.po_slots enable row level security;

-- Policy admin tetap ada (semua aksi khusus admin dengan 2FA).
drop policy if exists "po_slots_admin_semua" on public.po_slots;
create policy "po_slots_admin_semua" on public.po_slots
    for all to authenticated
    using ((select public.is_admin()))
    with check ((select public.is_admin()));

-- 3. View aman untuk publik.
create or replace view public.po_slots_public as
select id, session_id, member_name, status, hold_until, created_at
from public.po_slots;

revoke all on public.po_slots_public from public, anon, authenticated;
grant select on public.po_slots_public to anon, authenticated;

-- 4. Pastikan fungsi RPC hold/booking tetap bisa jalan lewat security definer.
--    (Fungsi po_hold_slots sudah security definer, tidak butuh grant anon.)

-- 5. Cek hasil: tidak boleh ada policy SELECT untuk anon pada po_slots.
--    Query di bawah seharusnya hanya menampilkan policy admin.
select policyname, cmd, roles::text
  from pg_policies
 where schemaname = 'public' and tablename = 'po_slots'
 order by policyname;
