-- ==================================================
-- KEAMANAN LANJUTAN: 2FA ADMIN, UPLOAD, RATE LIMIT, CATATAN LOGIN
-- ==================================================
-- Jalankan setelah supabase/keamanan-data.sql.
-- Supabase Dashboard > SQL Editor > New query, tempel file ini, Run.
-- Aman dijalankan berulang.
--
-- Isi:
--   1. Admin wajib di level 2FA (aal2) kalau akunnya punya authenticator.
--   2. Unggahan bukti bayar: hanya .jpg, maks 5 MB, nama file UUID.
--   3. Batas kiriman Titip Cari per jaringan.
--   4. Catatan login admin dan perubahan rekening untuk notifikasi Telegram.
-- ==================================================


-- ==================================================
-- 1. 2FA DITEGAKKAN DI DATABASE
-- ==================================================
-- Semua admin (termasuk owner) wajib punya faktor MFA terverifikasi dan sesi
-- aal2. Tanpa itu is_admin() false dan semua policy admin ikut menolak.

create or replace function public.is_admin()
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
    v_uid     uuid := auth.uid();
    v_email   text := lower(coalesce(auth.jwt() ->> 'email', ''));
    v_has_mfa boolean := false;
begin
    if coalesce(auth.jwt() ->> 'role', '') <> 'authenticated' or v_uid is null then
        return false;
    end if;

    if v_email <> 'jcehyungf@gmail.com'
       and not exists (select 1 from public.admins a where lower(a.email) = v_email) then
        return false;
    end if;

    begin
        select exists (
            select 1 from auth.mfa_factors f
             where f.user_id = v_uid
               and f.status = 'verified'
        ) into v_has_mfa;
    exception when others then
        v_has_mfa := false;
    end;

    if not v_has_mfa then
        return false;
    end if;

    return coalesce(auth.jwt() ->> 'aal', 'aal1') = 'aal2';
end;
$$;

grant execute on function public.is_admin() to anon, authenticated;


-- ==================================================
-- 2. UNGGAHAN BUKTI BAYAR
-- ==================================================
-- Type dan ukuran diperiksa di policy storage, bukan hanya di browser.
-- Nama file wajib UUID, jadi isi folder tidak bisa ditebak dari kode tagihan.

drop policy if exists "piciquw_unggah_bukti_bayar" on storage.objects;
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

-- Bucket unggahan produk tetap publik untuk foto, tapi hanya admin yang menulis.
drop policy if exists "piciquw_admin_unggah" on storage.objects;
create policy "piciquw_admin_unggah" on storage.objects
    for insert to authenticated
    with check (
        bucket_id = 'piciquw-uploads'
        and (select public.is_admin())
        and coalesce((metadata ->> 'size')::bigint, 0) <= 5242880
        and lower(coalesce(metadata ->> 'mimetype', '')) ~ '^image/(jpeg|png|webp|gif)$'
    );


-- ==================================================
-- 3. BATAS KIRIMAN TITIP CARI
-- ==================================================
-- Maksimal 3 permintaan per jaringan per jam (sebelumnya 5), dan link wajib https.

create or replace function public.request_jastip(
    p_marketplace text,
    p_item_url text,
    p_item_name text,
    p_note text,
    p_budget numeric,
    p_contact text
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
    v_key     text := public.request_client_key();
    v_contact text := left(btrim(coalesce(p_contact, '')), 80);
    v_url     text := left(btrim(coalesce(p_item_url, '')), 400);
    v_recent  integer;
    v_id      uuid;
begin
    if v_contact = '' then
        raise exception 'Isi LINE/WhatsApp kamu dulu ya.' using errcode = 'P0001';
    end if;
    if v_url = '' then
        raise exception 'Tempel link barangnya dulu ya.' using errcode = 'P0001';
    end if;
    if v_url !~* '^https?://' then
        raise exception 'Link harus diawali http:// atau https://' using errcode = 'P0001';
    end if;

    select count(*) into v_recent
      from public.jastip_requests
     where client_key = v_key
       and created_at > now() - interval '1 hour';

    if v_recent >= 3 then
        raise exception 'Sudah ada beberapa kiriman dari jaringan ini. Coba lagi nanti ya.' using errcode = 'P0001';
    end if;

    insert into public.jastip_requests (contact, marketplace, item_url, item_name, condition_note, budget, client_key)
    values (
        v_contact,
        left(btrim(coalesce(p_marketplace, '')), 30),
        v_url,
        left(btrim(coalesce(p_item_name, '')), 140),
        left(btrim(coalesce(p_note, '')), 600),
        nullif(p_budget, 0),
        v_key
    )
    returning id into v_id;

    return v_id;
end;
$$;

revoke all on function public.request_jastip(text, text, text, text, numeric, text) from public;
grant execute on function public.request_jastip(text, text, text, text, numeric, text) to anon, authenticated;


-- ==================================================
-- 4. CATATAN UNTUK NOTIFIKASI TELEGRAM
-- ==================================================
-- Bot Telegram cloud (api/telegram-cron.js) membaca audit_log lalu mengabari admin
-- saat ada login admin baru atau rekening/QRIS diubah.

create or replace function public.log_admin_login()
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
    if auth.uid() is null then
        return;
    end if;

    insert into public.audit_log (actor_email, table_name, action, row_id, summary)
    values (
        lower(coalesce(auth.jwt() ->> 'email', 'admin')),
        'auth',
        'login',
        auth.uid()::text,
        'Admin masuk ke Admin Mode'
    );
end;
$$;

revoke all on function public.log_admin_login() from public, anon;
grant execute on function public.log_admin_login() to authenticated;

create or replace function public.log_payment_settings_change()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
    insert into public.audit_log (actor_email, table_name, action, row_id, summary)
    values (
        lower(coalesce(auth.jwt() ->> 'email', 'admin')),
        'payment_settings',
        lower(tg_op),
        coalesce(new.id, old.id, 'default'),
        case
            when tg_op = 'INSERT' then 'Pengaturan pembayaran dibuat atau diganti'
            when tg_op = 'DELETE' then 'Pengaturan pembayaran dihapus'
            else 'Rekening, QRIS, atau link Shopee diubah'
        end
    );
    return null;
end;
$$;

drop trigger if exists trg_audit on public.payment_settings;
create trigger trg_audit
    after insert or update or delete on public.payment_settings
    for each row execute function public.log_payment_settings_change();


-- ==================================================
-- 5. PEMERIKSAAN
-- ==================================================
--   select public.is_admin();                       -- harus false untuk anon
--   select policyname from pg_policies
--    where schemaname = 'storage' and tablename = 'objects'
--      and policyname like 'piciquw%';
--   select actor_email, table_name, action, summary, created_at
--     from public.audit_log order by created_at desc limit 10;
