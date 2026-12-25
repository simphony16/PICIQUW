-- Tutup kebocoran data slot Open PO.
-- Sebelum ini anon bisa membaca seluruh kolom po_slots: nama member, kontak,
-- kode booking, dan kode tagihan. Dengan kode tagihan, siapa pun bisa membuka
-- rincian tagihan beserta bukti bayarnya.
--
-- Sesudah ini tampilan publik hanya membaca view po_slots_public yang berisi
-- kolom aman: id, session_id, member_name, status, hold_until, created_at.
-- Panel admin tetap membaca tabel po_slots lewat policy admin.

create or replace view public.po_slots_public as
select id, session_id, member_name, status, hold_until, created_at
from public.po_slots;

-- Wajib: tanpa revoke, view ini bisa diubah siapa pun lewat PostgREST.
revoke all on public.po_slots_public from anon, authenticated;
grant select on public.po_slots_public to anon, authenticated;

-- Hapus policy baca publik di tabel aslinya dan cabut grant SELECT anon.
drop policy if exists po_slots_baca_publik on public.po_slots;
revoke select on public.po_slots from anon;

-- Catatan:
-- 1. Supabase akan menampilkan peringatan "security definer view". Itu wajar:
--    view harus membaca po_slots yang RLS-nya aktif, dan revoke di atas yang
--    menjaga view tetap hanya bisa dibaca.
-- 2. Realtime tidak bisa dipasang pada view, dan event tabel po_slots tidak
--    lagi sampai ke anon. Karena itu daftar slot publik disegarkan berkala
--    (30 detik) oleh js/app.js selama halaman Open PO terbuka.
