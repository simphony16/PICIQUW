-- Link checkout packing Shopee default untuk pesanan marketplace.
-- Dipakai kalau admin belum mengisi link khusus pada tagihan customer.
-- Jalankan file ini sekali di Supabase SQL Editor.

alter table public.payment_settings
    add column if not exists shopee_packing_url text not null default '';

-- Isi link default (ganti dengan link produk packing di Shopee).
-- update public.payment_settings
--    set shopee_packing_url = 'https://shopee.co.id/...'
--  where id = 'default';
