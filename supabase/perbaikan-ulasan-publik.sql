-- ==================================================
-- PERBAIKAN ULASAN PUBLIK
-- ==================================================
-- Jalankan di Supabase Dashboard > SQL Editor > New query, lalu Run.
-- Aman dijalankan berulang.
--
-- Sebelumnya publik bisa membaca tabel reviews beserta user_id dan invoice_id
-- milik customer. Sekarang publik hanya membaca view reviews_public yang
-- berisi kolom yang perlu untuk testimoni di beranda.
-- ==================================================

drop view if exists public.reviews_public;
create view public.reviews_public as
select
    id,
    product_id,
    reviewer_name,
    rating,
    comment,
    photo_url,
    is_published,
    source,
    created_at
from public.reviews
where is_published = true;

revoke all on public.reviews_public from public, anon, authenticated;
grant select on public.reviews_public to anon, authenticated;

-- Tabel dasar hanya untuk admin. Customer dan tamu tidak bisa membaca
-- user_id maupun invoice_id dari tabel reviews.
drop policy if exists "reviews_baca_publik" on public.reviews;
revoke select on public.reviews from anon;
grant select on public.reviews to authenticated;   -- dibatasi policy admin reviews_admin_semua

select 'perbaikan-ulasan-publik selesai.' as status;
