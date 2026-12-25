-- Tiga perbaikan admin Desember 2026.
--
-- 1. Admin tidak bisa menghapus tagihan: trigger pengaman selalu mengembalikan
--    NEW. Pada DELETE, NEW bernilai NULL, dan trigger Postgres membatalkan
--    operasi kalau nilainya NULL. Jadi baris tidak terhapus dan tidak ada pesan
--    galat. Sekarang DELETE mengembalikan OLD.
-- 2. Unggah bukti bayar ditolak RLS ("new row violates row-level security
--    policy"). Policy lama memeriksa metadata mimetype dan size, yang belum
--    terisi saat baris storage dibuat. Pemeriksaan jenis dan ukuran sekarang
--    diserahkan ke setelan bucket (allowed_mime_types dan file_size_limit),
--    policy hanya menjaga pola nama file dan batas spam unggahan.
-- 3. Foto profil customer ditolak trigger profil karena avatar_url tidak ada
--    di daftar kolom yang boleh diubah customer.
--
-- Jalankan di SQL Editor Supabase. Aman dijalankan ulang.

-- ===================== 1. HAPUS TAGIHAN =====================
create or replace function public.guard_invoice_customer_columns()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
    if tg_op = 'INSERT' then
        return new;
    end if;

    if public.is_admin() then
        -- Trigger DELETE wajib mengembalikan OLD, bukan NEW.
        if tg_op = 'DELETE' then
            return old;
        end if;
        return new;
    end if;

    if tg_op = 'DELETE' then
        raise exception 'Tagihan hanya bisa dihapus admin.' using errcode = '42501';
    end if;

    if new.amount          is distinct from old.amount
       or new.invoice_code is distinct from old.invoice_code
       or new.customer_name is distinct from old.customer_name
       or new.customer_contact is distinct from old.customer_contact
       or new.batch_info   is distinct from old.batch_info
       or new.items_desc   is distinct from old.items_desc
       or new.admin_note   is distinct from old.admin_note
       or new.shopee_link  is distinct from old.shopee_link
       or new.discount_amount is distinct from old.discount_amount
       or new.voucher_code is distinct from old.voucher_code
       or new.user_id      is distinct from old.user_id
       or new.created_at   is distinct from old.created_at
    then
        raise exception 'Hanya admin yang boleh mengubah nominal, kode, nama, dan catatan tagihan.'
            using errcode = '42501';
    end if;

    return new;
end;
$$;

-- Hapus tagihan wajib memastikan ada baris yang benar-benar terhapus.
create or replace function public.admin_delete_invoice(p_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
    v_deleted integer := 0;
begin
    if not public.is_admin() then
        raise exception 'Hanya admin dengan sesi 2FA aktif yang boleh menghapus tagihan.'
            using errcode = '42501';
    end if;

    delete from public.invoices i where i.id = p_id;
    get diagnostics v_deleted = row_count;
    if v_deleted = 0 then
        raise exception 'Tagihan tidak ditemukan atau gagal dihapus.' using errcode = 'P0001';
    end if;
end;
$$;

revoke all on function public.admin_delete_invoice(uuid) from public, anon;
grant execute on function public.admin_delete_invoice(uuid) to authenticated;

-- ===================== 2. UNGGAH BUKTI BAYAR =====================
-- Nama file wajib UUID di folder proofs/, jadi isi folder tidak bisa ditebak
-- dari kode tagihan. register_proof_upload() tetap membatasi jumlah unggahan
-- per jaringan. Jenis file dan ukuran maksimal 5 MB dijaga setelan bucket
-- piciquw-proofs (array['image/jpeg'] dan file_size_limit 5242880).
drop policy if exists "piciquw_unggah_bukti_bayar" on storage.objects;
create policy "piciquw_unggah_bukti_bayar" on storage.objects
    for insert to anon, authenticated
    with check (
        bucket_id = 'piciquw-proofs'
        and (storage.foldername(name))[1] = 'proofs'
        and name ~ '^proofs/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.jpg$'
        and (select public.register_proof_upload(name))
    );

-- Cek hasilnya: bucket privat, hanya JPG, batas 5 MB.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('piciquw-proofs', 'piciquw-proofs', false, 5242880, array['image/jpeg'])
on conflict (id) do update
    set public = false,
        file_size_limit = 5242880,
        allowed_mime_types = array['image/jpeg'];

-- ===================== 3. FOTO PROFIL CUSTOMER =====================
create or replace function public.guard_profile_customer_columns()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
    v_boleh text[] := array['full_name', 'contact', 'contact_channel', 'address', 'avatar_url', 'updated_at'];
begin
    if public.is_admin() then
        return new;
    end if;

    if (to_jsonb(new) - v_boleh) is distinct from (to_jsonb(old) - v_boleh) then
        raise exception 'Kolom profil itu tidak bisa diubah sendiri. Hubungi admin ya.' using errcode = '42501';
    end if;

    new.updated_at := now();
    return new;
end;
$$;
