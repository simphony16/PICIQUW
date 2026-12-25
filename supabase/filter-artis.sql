-- ==================================================
-- FILTER GRUP / ARTIS DI MARKETPLACE
-- ==================================================
-- Cara pakai: Supabase Dashboard > SQL Editor > New query, tempel file ini, Run.
-- Aman dijalankan berulang.
--
-- Setelah kolom ini ada, isi nama grup lewat form Tambah/Edit Produk di admin.
-- Chip filter di marketplace muncul sendiri dari produk yang kolom artist-nya terisi.
-- ==================================================

alter table public.products add column if not exists artist text not null default '';

create index if not exists products_artist_idx on public.products (artist) where artist <> '';
