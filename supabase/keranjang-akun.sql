-- Keranjang belanja tersimpan di akun.
--
-- Kenapa perlu: keranjang dulu hanya disimpan di localStorage, jadi hilang
-- begitu customer pindah perangkat atau membersihkan browser. Wishlist sudah
-- masuk akun lewat tabel `wishlists`. Tabel ini pasangannya untuk keranjang.
--
-- Jalankan di SQL Editor Supabase. Aman dijalankan ulang.

create table if not exists public.carts (
    id         bigint generated always as identity primary key,
    user_id    uuid not null references auth.users (id) on delete cascade,
    product_id uuid not null references public.products (id) on delete cascade,
    variant_id uuid,
    qty        integer not null default 1 check (qty >= 1 and qty <= 10),
    updated_at timestamptz not null default now()
);

-- Satu produk dan varian hanya boleh muncul satu kali per akun.
create unique index if not exists carts_unique_item
    on public.carts (user_id, product_id, coalesce(variant_id, '00000000-0000-0000-0000-000000000000'::uuid));

create index if not exists carts_user_idx on public.carts (user_id);

alter table public.carts enable row level security;

-- Customer hanya bisa membaca dan mengubah keranjangnya sendiri.
drop policy if exists carts_baca_sendiri on public.carts;
create policy carts_baca_sendiri on public.carts
    for select using (auth.uid() = user_id);

drop policy if exists carts_tulis_sendiri on public.carts;
create policy carts_tulis_sendiri on public.carts
    for insert with check (auth.uid() = user_id);

drop policy if exists carts_ubah_sendiri on public.carts;
create policy carts_ubah_sendiri on public.carts
    for update using (auth.uid() = user_id) with check (auth.uid() = user_id);

drop policy if exists carts_hapus_sendiri on public.carts;
create policy carts_hapus_sendiri on public.carts
    for delete using (auth.uid() = user_id);

grant select, insert, update, delete on public.carts to authenticated;

-- Kunci layanan (service_role) dipakai skrip backup dan alat admin. Tanpa izin
-- tabel, skrip itu gagal dengan "permission denied for table carts".
grant all on public.carts to service_role;

-- Pengunjung tanpa login sama sekali tidak perlu menyentuh tabel ini.
revoke all on public.carts from anon;
