-- ============================================================
-- PERBAIKAN SIMPAN PROFIL & FOTO PROFIL (TERUTAMA AKUN LINE)
--
-- Gejala sebelum diperbaiki:
--   Simpan profil / foto profil gagal dengan pesan
--   "permission denied for table users" (kode 42501).
--
-- Penyebab:
--   Trigger lock_profile_identity berjalan sebagai user biasa, lalu
--   membaca auth.users untuk mengisi email profil. Akun customer tidak
--   punya izin baca auth.users, jadi insert/upsert profil ditolak.
--
-- Solusi:
--   1. Trigger dijadikan security definer supaya boleh membaca auth.users.
--   2. Semua akun auth yang belum punya baris profiles dibuatkan barisnya.
--
-- Aman dijalankan berulang kali. Jalankan di Supabase SQL Editor.
-- ============================================================

create or replace function public.lock_profile_identity()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
    if tg_op = 'INSERT' then
        new.email := coalesce((select u.email from auth.users u where u.id = new.user_id), '');
        new.created_at := coalesce(new.created_at, now());
        new.updated_at := now();
        return new;
    end if;

    new.user_id := old.user_id;
    new.email := old.email;
    new.created_at := old.created_at;
    new.updated_at := now();
    return new;
end;
$$;

revoke all on function public.lock_profile_identity() from public, anon, authenticated;

drop trigger if exists trg_lock_profile_identity on public.profiles;
create trigger trg_lock_profile_identity
    before insert or update on public.profiles
    for each row execute function public.lock_profile_identity();

-- Buat baris profil untuk akun yang belum punya (mis. akun LINE lama).
insert into public.profiles (user_id, email, full_name)
select
    u.id,
    coalesce(u.email, ''),
    left(coalesce(
        nullif(btrim(u.raw_user_meta_data ->> 'full_name'), ''),
        nullif(btrim(u.raw_user_meta_data ->> 'name'), ''),
        split_part(coalesce(u.email, ''), '@', 1),
        ''
    ), 80)
from auth.users u
on conflict (user_id) do nothing;
