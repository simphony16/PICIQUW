-- Hapus akun customer dari halaman Profil Saya (hak atas penghapusan data, UU PDP).
-- Jalankan sekali di Supabase Dashboard > SQL Editor.
--
-- Yang terjadi:
--   - Profil, wishlist, dan data login dihapus.
--   - Tagihan tetap ada: kolom user_id otomatis jadi NULL (lihat setup.sql).
--     Data pribadi di tagihan dianonimkan setelah masa retensi 10 tahun oleh
--     anonimkan_tagihan_lama() di supabase/keamanan-tambahan-desember.sql.
--   - Fungsi hanya bisa menghapus akun milik pemanggil sendiri.

create or replace function public.delete_my_account()
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
    uid uuid := auth.uid();
begin
    if uid is null then
        raise exception 'Harus masuk dulu untuk menghapus akun.';
    end if;

    delete from public.wishlists where user_id = uid;
    delete from public.push_subscriptions where user_id = uid;
    delete from public.profiles where user_id = uid;

    -- Baris auth.users adalah akar data akun. Tabel lain memakai on delete
    -- cascade atau on delete set null, jadi tidak perlu dihapus manual.
    delete from auth.users where id = uid;
end;
$$;

revoke all on function public.delete_my_account() from public, anon;
grant execute on function public.delete_my_account() to authenticated;
