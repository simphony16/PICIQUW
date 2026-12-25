-- ==================================================
-- PERBAIKAN AKSES BUKTI BAYAR (BUCKET piciquw-proofs)
-- ==================================================
-- Jalankan di Supabase Dashboard > SQL Editor > New query, lalu Run.
-- Aman dijalankan berulang.
--
-- Bucket piciquw-proofs harus privat. Policy lama yang mengizinkan baca
-- lewat is_invoice_proof() atau daftar isi bucket dihapus. Mulai sekarang
-- file bukti hanya bisa dibaca admin atau pengunjung yang baru membuka
-- tagihan dengan kode/kontak yang benar (has_proof_access).
-- ==================================================

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('piciquw-proofs', 'piciquw-proofs', false, 5242880, array['image/jpeg'])
on conflict (id) do update
    set public = false,
        file_size_limit = 5242880,
        allowed_mime_types = array['image/jpeg'];

-- Pastikan tabel dan fungsi akses bukti ada.
create table if not exists public.proof_access (
    id          bigint generated always as identity primary key,
    client_key  text not null,
    object_name text not null,
    expires_at  timestamptz not null,
    created_at  timestamptz not null default now()
);
create index if not exists proof_access_lookup_idx
    on public.proof_access (client_key, object_name, expires_at desc);
alter table public.proof_access enable row level security;
revoke all on public.proof_access from anon, authenticated;

create or replace function public.has_proof_access(p_name text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
    select exists (
        select 1 from public.proof_access a
         where a.object_name = p_name
           and a.client_key = public.request_client_key()
           and a.expires_at > now()
    );
$$;
revoke all on function public.has_proof_access(text) from public;
grant execute on function public.has_proof_access(text) to anon, authenticated;

-- Hapus semua policy storage yang menyebut bucket bukti bayar, termasuk
-- policy lama dari setup.sql.
do $$
declare
    r record;
begin
    for r in
        select policyname from pg_policies
         where schemaname = 'storage' and tablename = 'objects'
           and (coalesce(qual, '') ilike '%piciquw-proofs%'
                or coalesce(with_check, '') ilike '%piciquw-proofs%')
    loop
        execute format('drop policy %I on storage.objects', r.policyname);
    end loop;
end;
$$;

-- Unggah hanya ke folder proofs/, hanya JPG UUID, ukuran <= 5 MB, dan dibatasi per IP.
create policy "piciquw_unggah_bukti_bayar" on storage.objects
    for insert to anon, authenticated
    with check (
        bucket_id = 'piciquw-proofs'
        and (storage.foldername(name))[1] = 'proofs'
        and name ~ '^proofs/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.jpg$'
        and lower(coalesce(metadata ->> 'mimetype', '')) = 'image/jpeg'
        and coalesce((metadata ->> 'size')::bigint, 0) between 1 and 5242880
        and (select public.register_proof_upload(name))
    );

-- Baca hanya admin atau pemilik akses bukti yang masih berlaku. Daftar isi
-- bucket tidak bisa diintip karena has_proof_access memeriksa nama file.
create policy "piciquw_baca_bukti" on storage.objects
    for select to anon, authenticated
    using (
        bucket_id = 'piciquw-proofs'
        and ((select public.is_admin()) or (select public.has_proof_access(name)))
    );

-- Customer boleh menghapus bukti lama miliknya sendiri setelah unggah ulang.
-- Bukti pada tagihan yang sudah Lunas tidak bisa dihapus.
create policy "piciquw_hapus_bukti_lama" on storage.objects
    for delete to anon, authenticated
    using (
        bucket_id = 'piciquw-proofs'
        and (select public.can_delete_proof(name))
    );

-- Fungsi lama is_invoice_proof tidak dipakai lagi dan tidak boleh dipanggil publik.
revoke all on function public.is_invoice_proof(text) from public, anon, authenticated;
drop function if exists public.is_invoice_proof(text);

select 'perbaikan-bukti-bayar selesai.' as status;
