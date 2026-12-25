-- ============================================================
-- FOTO PROFIL CUSTOMER (AVATAR) — versi 2
--
-- CARA PAKAI:
--   1. Buka Supabase → project PICIQUW → SQL Editor → New query
--   2. Copy SELURUH isi file ini, klik Run (atau Ctrl+Enter)
--   3. Lihat hasil paling bawah: tiga kolom harus bernilai true / 4
--
-- Versi ini tidak berhenti total kalau satu langkah ditolak izin:
-- setiap policy dibungkus blok yang menampilkan pesan error aslinya
-- (tab "Output"/"Notices"), lalu lanjut ke langkah berikutnya.
-- ============================================================

-- ------------------------------------------------------------
-- 1) Kolom avatar di tabel profil (menyimpan URL, bukan gambar).
-- ------------------------------------------------------------
alter table public.profiles
    add column if not exists avatar_url text not null default '';

comment on column public.profiles.avatar_url is
    'URL publik foto profil customer di bucket piciquw-avatars. Kosong = tampilkan inisial nama.';

-- ------------------------------------------------------------
-- 2) Bucket storage publik untuk foto profil.
--    Batas 1 MB per file; di aplikasi foto sudah dikompres ±320px (<100 KB).
-- ------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('piciquw-avatars', 'piciquw-avatars', true, 1048576, array['image/jpeg'])
on conflict (id) do update
set public = excluded.public,
    file_size_limit = excluded.file_size_limit,
    allowed_mime_types = excluded.allowed_mime_types;

-- ------------------------------------------------------------
-- 3) Policy akses bucket.
--    Pola folder: avatars/<user_id>/<file>.jpg
-- ------------------------------------------------------------
do $do$
begin
    execute 'drop policy if exists "avatars_baca_publik" on storage.objects';
    execute $p$
        create policy "avatars_baca_publik" on storage.objects
            for select to anon, authenticated
            using (bucket_id = 'piciquw-avatars')
    $p$;
    raise notice 'OK: policy baca avatar';
exception when others then
    raise notice 'GAGAL policy baca avatar (%) : %', sqlstate, sqlerrm;
end $do$;

do $do$
begin
    execute 'drop policy if exists "avatars_unggah_sendiri" on storage.objects';
    execute $p$
        create policy "avatars_unggah_sendiri" on storage.objects
            for insert to authenticated
            with check (
                bucket_id = 'piciquw-avatars'
                and (storage.foldername(name))[1] = 'avatars'
                and (storage.foldername(name))[2] = auth.uid()::text
                and name ~* '\.jpg$'
            )
    $p$;
    raise notice 'OK: policy unggah avatar';
exception when others then
    raise notice 'GAGAL policy unggah avatar (%) : %', sqlstate, sqlerrm;
end $do$;

do $do$
begin
    execute 'drop policy if exists "avatars_ubah_sendiri" on storage.objects';
    execute $p$
        create policy "avatars_ubah_sendiri" on storage.objects
            for update to authenticated
            using (
                bucket_id = 'piciquw-avatars'
                and (storage.foldername(name))[2] = auth.uid()::text
            )
            with check (
                bucket_id = 'piciquw-avatars'
                and (storage.foldername(name))[2] = auth.uid()::text
            )
    $p$;
    raise notice 'OK: policy timpa avatar';
exception when others then
    raise notice 'GAGAL policy timpa avatar (%) : %', sqlstate, sqlerrm;
end $do$;

do $do$
begin
    execute 'drop policy if exists "avatars_hapus_sendiri" on storage.objects';
    execute $p$
        create policy "avatars_hapus_sendiri" on storage.objects
            for delete to authenticated
            using (
                bucket_id = 'piciquw-avatars'
                and ((storage.foldername(name))[2] = auth.uid()::text or (select public.is_admin()))
            )
    $p$;
    raise notice 'OK: policy hapus avatar';
exception when others then
    raise notice 'GAGAL policy hapus avatar (%) : %', sqlstate, sqlerrm;
end $do$;

-- ------------------------------------------------------------
-- 4) Laporan status. Target: true, true, 4.
--    Kalau jumlah_policy_avatar kurang dari 4, buka tab Notices untuk
--    melihat pesan error aslinya, atau buat policy lewat
--    Dashboard → Storage → piciquw-avatars → Policies.
-- ------------------------------------------------------------
select
    exists (
        select 1 from information_schema.columns
        where table_schema = 'public' and table_name = 'profiles' and column_name = 'avatar_url'
    ) as kolom_avatar_url_ada,
    exists (
        select 1 from storage.buckets where id = 'piciquw-avatars'
    ) as bucket_avatar_ada,
    (
        select count(*) from pg_policies
        where schemaname = 'storage' and tablename = 'objects' and policyname like 'avatars\_%'
    ) as jumlah_policy_avatar;
