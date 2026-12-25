-- Jalankan sekali di Supabase Dashboard > SQL Editor.
-- Tujuan:
-- 1. Akun LINE yang baru masuk langsung punya nama di tabel profiles.
-- 2. Akun LINE lama yang namanya kosong diisi dari metadata akun (nama LINE
--    atau nama depan email), supaya daftar pelanggan admin tidak "Tanpa nama".
-- Aman dijalankan berulang kali.

create or replace function public.handle_new_customer()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
    insert into public.profiles (user_id, email, full_name)
    values (
        new.id,
        coalesce(new.email, ''),
        left(coalesce(
            nullif(btrim(new.raw_user_meta_data ->> 'full_name'), ''),
            nullif(btrim(new.raw_user_meta_data ->> 'name'), ''),
            split_part(coalesce(new.email, ''), '@', 1),
            ''
        ), 80)
    )
    on conflict (user_id) do nothing;
    return new;
end;
$$;

revoke all on function public.handle_new_customer() from public, anon, authenticated;

-- Isi nama yang masih kosong untuk akun lama. Nama yang sudah diisi customer
-- lewat Edit Profil tidak diubah.
update public.profiles p
set full_name = left(coalesce(
        nullif(btrim(u.raw_user_meta_data ->> 'full_name'), ''),
        nullif(btrim(u.raw_user_meta_data ->> 'name'), ''),
        split_part(coalesce(u.email, p.email, ''), '@', 1),
        ''
    ), 80)
from auth.users u
where u.id = p.user_id
  and btrim(coalesce(p.full_name, '')) = ''
  and btrim(coalesce(
        nullif(btrim(u.raw_user_meta_data ->> 'full_name'), ''),
        nullif(btrim(u.raw_user_meta_data ->> 'name'), ''),
        split_part(coalesce(u.email, p.email, ''), '@', 1),
        ''
    )) <> '';
