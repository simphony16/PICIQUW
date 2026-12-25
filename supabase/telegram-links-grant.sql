-- Perbaikan hak akses tabel telegram_links untuk bot Telegram.
-- Jalankan sekali di Supabase → SQL Editor.
--
-- Tanpa ini, perintah /start KODE-TAGIHAN di bot gagal dengan pesan
-- "permission denied for table telegram_links" (kode 42501), karena
-- service_role hanya diberi hak baca.

grant select, insert, update on public.telegram_links to service_role;
