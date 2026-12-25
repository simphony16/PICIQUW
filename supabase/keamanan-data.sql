-- ==================================================
-- PENGUATAN KEAMANAN DATA PICIQUW
-- ==================================================
-- Jalankan setelah supabase/setup.sql, open-po.sql, po-dp-tagihan.sql,
-- po-multi-slot-dp.sql, dan cari-tagihan-nama.sql.
-- Supabase Dashboard > SQL Editor > New query, tempel file ini, Run.
-- Aman dijalankan berulang.
--
-- Isi:
--   1. Batas panjang teks dan nominal di tabel penting.
--   2. Kolom tagihan dan profil yang boleh diubah customer.
--   3. "Lupa kode" wajib memakai kontak, kode tagihan tetap acak.
--   4. Denda dihitung di server dengan jam database.
--   5. Bukti bayar: anon hanya boleh membuka file tagihan yang kodenya sudah dia buka.
-- ==================================================


-- ==================================================
-- 1. BATAS NOMINAL, STATUS, DAN PANJANG TEKS
-- ==================================================
-- Constraint baru dipasang dengan NOT VALID supaya baris lama yang mungkin
-- melewati batas tidak menggagalkan perintah. Baris baru tetap diperiksa.

-- Tagihan
alter table public.invoices drop constraint if exists invoices_amount_max;
alter table public.invoices add constraint invoices_amount_max
    check (amount >= 0 and amount <= 500000000) not valid;

alter table public.invoices drop constraint if exists invoices_penalty_max;
alter table public.invoices add constraint invoices_penalty_max
    check (penalty_amount >= 0 and penalty_amount <= 50000000) not valid;

alter table public.invoices drop constraint if exists invoices_late_days_max;
alter table public.invoices add constraint invoices_late_days_max
    check (late_days >= 0 and late_days <= 3650) not valid;

alter table public.invoices drop constraint if exists invoices_discount_max;
alter table public.invoices add constraint invoices_discount_max
    check (discount_amount >= 0 and discount_amount <= 500000000) not valid;

alter table public.invoices drop constraint if exists invoices_code_length;
alter table public.invoices add constraint invoices_code_length
    check (invoice_code = upper(btrim(invoice_code)) and length(invoice_code) between 3 and 64) not valid;

alter table public.invoices drop constraint if exists invoices_name_length;
alter table public.invoices add constraint invoices_name_length
    check (length(customer_name) <= 80) not valid;

alter table public.invoices drop constraint if exists invoices_contact_length;
alter table public.invoices add constraint invoices_contact_length
    check (length(coalesce(customer_contact, '')) <= 80) not valid;

alter table public.invoices drop constraint if exists invoices_batch_length;
alter table public.invoices add constraint invoices_batch_length
    check (length(batch_info) <= 80) not valid;

alter table public.invoices drop constraint if exists invoices_desc_length;
alter table public.invoices add constraint invoices_desc_length
    check (length(items_desc) <= 2000) not valid;

alter table public.invoices drop constraint if exists invoices_note_length;
alter table public.invoices add constraint invoices_note_length
    check (length(admin_note) <= 500) not valid;

alter table public.invoices drop constraint if exists invoices_tracking_length;
alter table public.invoices add constraint invoices_tracking_length
    check (length(coalesce(tracking_number, '')) <= 60) not valid;

-- Voucher
alter table public.vouchers drop constraint if exists vouchers_code_length;
alter table public.vouchers add constraint vouchers_code_length
    check (code = upper(btrim(code)) and length(code) between 3 and 32) not valid;

alter table public.vouchers drop constraint if exists vouchers_value_max;
alter table public.vouchers add constraint vouchers_value_max
    check (value <= 50000000 and (kind <> 'percent' or value <= 100)) not valid;

alter table public.vouchers drop constraint if exists vouchers_min_total_max;
alter table public.vouchers add constraint vouchers_min_total_max
    check (min_total >= 0 and min_total <= 500000000) not valid;

alter table public.vouchers drop constraint if exists vouchers_max_uses_positive;
alter table public.vouchers add constraint vouchers_max_uses_positive
    check (max_uses is null or max_uses >= 0) not valid;

-- Produk dan varian
alter table public.products drop constraint if exists products_name_length;
alter table public.products add constraint products_name_length
    check (length(name) between 1 and 120) not valid;

alter table public.products drop constraint if exists products_desc_length;
alter table public.products add constraint products_desc_length
    check (length(description) <= 2000) not valid;

alter table public.products drop constraint if exists products_price_max;
alter table public.products add constraint products_price_max
    check (price >= 0 and price <= 1000000000) not valid;

alter table public.products drop constraint if exists products_stock_max;
alter table public.products add constraint products_stock_max
    check (stock >= 0 and stock <= 100000) not valid;

alter table public.product_variants drop constraint if exists product_variants_name_length;
alter table public.product_variants add constraint product_variants_name_length
    check (length(name) between 1 and 120) not valid;

alter table public.product_variants drop constraint if exists product_variants_price_max;
alter table public.product_variants add constraint product_variants_price_max
    check (price >= 0 and price <= 1000000000) not valid;

alter table public.product_variants drop constraint if exists product_variants_stock_max;
alter table public.product_variants add constraint product_variants_stock_max
    check (stock >= 0 and stock <= 100000) not valid;

-- Open PO
alter table public.po_sessions drop constraint if exists po_sessions_title_length;
alter table public.po_sessions add constraint po_sessions_title_length
    check (length(title) between 1 and 120) not valid;

alter table public.po_sessions drop constraint if exists po_sessions_dp_max;
alter table public.po_sessions add constraint po_sessions_dp_max
    check (dp_amount >= 0 and dp_amount <= 100000000) not valid;

alter table public.po_sessions drop constraint if exists po_sessions_price_max;
alter table public.po_sessions add constraint po_sessions_price_max
    check (price_estimate >= 0 and price_estimate <= 1000000000) not valid;

alter table public.po_sessions drop constraint if exists po_sessions_quota_max;
alter table public.po_sessions add constraint po_sessions_quota_max
    check (quota_total >= 0 and quota_total <= 10000) not valid;

alter table public.po_slots drop constraint if exists po_slots_member_length;
alter table public.po_slots add constraint po_slots_member_length
    check (length(member_name) between 1 and 80) not valid;

alter table public.po_slots drop constraint if exists po_slots_booking_text_length;
alter table public.po_slots add constraint po_slots_booking_text_length
    check (length(coalesce(booking_name, '')) <= 80
       and length(coalesce(booking_contact, '')) <= 80
       and length(coalesce(booking_code, '')) <= 64) not valid;

-- Titip cari
alter table public.jastip_requests drop constraint if exists jastip_contact_length;
alter table public.jastip_requests add constraint jastip_contact_length
    check (length(contact) between 1 and 80) not valid;

alter table public.jastip_requests drop constraint if exists jastip_budget_max;
alter table public.jastip_requests add constraint jastip_budget_max
    check (budget is null or (budget >= 0 and budget <= 1000000000)) not valid;

-- Profil
alter table public.profiles drop constraint if exists profiles_text_length;
alter table public.profiles add constraint profiles_text_length
    check (length(full_name) <= 80
       and length(contact) <= 80
       and length(address) <= 300) not valid;


-- ==================================================
-- 2. KOLOM YANG BOLEH DIUBAH CUSTOMER
-- ==================================================
-- Customer tidak punya izin tulis langsung ke tabel invoices (RLS sudah menutup).
-- Trigger ini menjadi lapis kedua: kalau suatu saat izin tulis terbuka,
-- kolom uang dan identitas tetap hanya bisa diubah admin.
-- Status, bukti bayar, opsi barang, dan masa denda tetap boleh lewat fungsi resmi.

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

drop trigger if exists trg_guard_invoice_customer_columns on public.invoices;
create trigger trg_guard_invoice_customer_columns
    before update or delete on public.invoices
    for each row execute function public.guard_invoice_customer_columns();

-- Profil: customer hanya boleh mengubah nama, kontak, jenis kontak, alamat, dan avatar.
-- Kolom khusus admin (verifikasi kontak, flag, alasan flag) tidak boleh diisi
-- atau diubah sendiri lewat REST API.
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

    if tg_op = 'INSERT' then
        new.is_flagged := false;
        new.flag_reason := '';
        new.contact_verified := false;
        new.contact_verified_at := null;
        return new;
    end if;

    if (to_jsonb(new) - v_boleh) is distinct from (to_jsonb(old) - v_boleh) then
        raise exception 'Kolom profil itu tidak bisa diubah sendiri. Hubungi admin ya.' using errcode = '42501';
    end if;

    new.updated_at := now();
    return new;
end;
$$;

drop trigger if exists trg_guard_profile_customer_columns on public.profiles;
create trigger trg_guard_profile_customer_columns
    before insert or update on public.profiles
    for each row execute function public.guard_profile_customer_columns();


-- ==================================================
-- 3. LUPA KODE WAJIB PAKAI KONTAK
-- ==================================================
-- Sebelumnya kontak boleh kosong, jadi nama umum bisa dipakai menebak tagihan
-- orang lain. Sekarang nama dan kontak sama-sama wajib, dan percobaan salah
-- dibatasi 8 kali per 10 menit per IP lewat check_lookup_throttle().

drop function if exists public.find_guest_invoices(text, text);

create or replace function public.find_guest_invoices(p_name text, p_contact text)
returns table (
    invoice_code text,
    status       text,
    amount       numeric,
    created_at   timestamptz,
    batch_info   text
)
language plpgsql
security definer
set search_path = ''
as $$
declare
    v_name    text := lower(btrim(coalesce(p_name, '')));
    v_contact text := lower(btrim(coalesce(p_contact, '')));
    v_found   integer := 0;
begin
    if length(v_name) < 3 then
        raise exception 'Nama panggilan minimal 3 huruf.' using errcode = 'P0001';
    end if;

    if length(v_contact) < 4 then
        raise exception 'Kontak LINE/WhatsApp wajib diisi untuk mencari tagihan lama.' using errcode = 'P0001';
    end if;

    perform public.check_lookup_throttle();

    return query
        select i.invoice_code,
               i.status,
               i.amount,
               i.created_at,
               i.batch_info
          from public.invoices i
         where lower(btrim(i.customer_name)) = v_name
           and lower(btrim(i.customer_contact)) = v_contact
         order by i.created_at desc
         limit 10;

    get diagnostics v_found = row_count;

    if v_found = 0 then
        insert into public.invoice_lookup_misses (client_key) values (public.request_client_key());
        delete from public.invoice_lookup_misses d where d.created_at < now() - interval '1 day';
    end if;
end;
$$;

revoke all on function public.find_guest_invoices(text, text) from public;
grant execute on function public.find_guest_invoices(text, text) to anon, authenticated;


-- ==================================================
-- 4. DENDA DIHITUNG DI SERVER
-- ==================================================
-- Masa bebas denda 3 hari, denda Rp 2.000 per hari, memakai jam database.
-- Hitungan berhenti saat tagihan Lunas (lunas_at).

drop function if exists public.invoice_penalty(text);

create or replace function public.invoice_penalty(p_code text)
returns table (
    late_days    integer,
    penalty      numeric,
    total_due    numeric,
    grace_until  timestamptz,
    server_time  timestamptz
)
language plpgsql
security definer
set search_path = ''
as $$
declare
    v_code  text := upper(btrim(coalesce(p_code, '')));
    v_inv   public.invoices;
    v_now   timestamptz := clock_timestamp();
    v_end   timestamptz;
    v_days  integer := 0;
    v_grace timestamptz;
    v_pen   numeric := 0;
begin
    if v_code = '' or length(v_code) > 64 then
        return;
    end if;

    perform public.check_lookup_throttle();

    select * into v_inv from public.invoices i where upper(btrim(i.invoice_code)) = v_code limit 1;

    if not found then
        insert into public.invoice_lookup_misses (client_key) values (public.request_client_key());
        return;
    end if;

    v_grace := v_inv.created_at + interval '3 days';
    v_end := case when v_inv.status = 'Lunas' and v_inv.lunas_at is not null
                  then v_inv.lunas_at else v_now end;

    if v_end > v_grace then
        v_days := ceil(extract(epoch from (v_end - v_grace)) / 86400.0)::integer;
    end if;

    v_days := greatest(0, least(3650, v_days));
    v_pen := v_days * 2000;

    late_days   := v_days;
    penalty     := v_pen;
    total_due   := greatest(0, round(coalesce(v_inv.amount, 0))) + v_pen;
    grace_until := v_grace;
    server_time := v_now;
    return next;
end;
$$;

revoke all on function public.invoice_penalty(text) from public;
grant execute on function public.invoice_penalty(text) to anon, authenticated;


-- ==================================================
-- 5. BUKTI BAYAR
-- ==================================================
-- Bucket bukti bayar harus tetap privat.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('piciquw-proofs', 'piciquw-proofs', false, 5242880, array['image/jpeg'])
on conflict (id) do update
    set public = false,
        file_size_limit = 5242880,
        allowed_mime_types = array['image/jpeg'];

-- Catatan akses bukti: diisi saat tagihan dibuka dengan kodenya.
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

-- Dipakai policy storage: pengunjung hanya boleh membuka file bukti yang
-- tagihannya baru dia buka dengan kode. Daftar isi bucket tidak bisa diintip.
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

drop policy if exists "piciquw_baca_bukti" on storage.objects;
create policy "piciquw_baca_bukti" on storage.objects
    for select to anon, authenticated
    using (
        bucket_id = 'piciquw-proofs'
        and ((select public.is_admin()) or (select public.has_proof_access(name)))
    );

-- Unggah bukti hanya boleh ke folder proofs/, hanya .jpg, dan dibatasi
-- register_proof_upload() per IP. Anon tidak boleh mengubah atau menghapus
-- file milik orang lain.
drop policy if exists "piciquw_ubah_bukti" on storage.objects;

-- Tagihan dan catatan percobaan: anon tidak boleh membaca atau menulis.
revoke all on public.invoices from anon;
revoke all on public.invoice_lookup_misses from anon;
revoke all on public.proof_uploads from anon;
grant select on public.invoice_lookup_misses to authenticated;   -- tetap dibatasi policy admin

-- Fungsi bantu internal tidak boleh dipanggil dari browser.
revoke all on function public.register_proof_upload(text) from public;
revoke all on function public.request_client_key() from public, anon, authenticated;
revoke all on function public.check_lookup_throttle() from public, anon, authenticated;

grant execute on function public.register_proof_upload(text) to anon, authenticated;


-- 5b. get_customer_invoice: tambah denda dari server dan catat akses bukti.
--     Data sensitif (catatan admin, bukti bayar) hanya dikirim ke admin, pemilik
--     akun tagihan yang login, atau tamu yang kontak pemesannya cocok.
drop function if exists public.get_customer_invoice(text);
drop function if exists public.get_customer_invoice(text, text);

create or replace function public.get_customer_invoice(p_code text, p_contact text default null)
returns table (
    invoice_code     text,
    customer_name    text,
    batch_info       text,
    amount           numeric,
    status           text,
    created_at       timestamptz,
    lunas_at         timestamptz,
    items_desc       text,
    admin_note       text,
    delivery_option  text,
    shopee_link      text,
    proof_url        text,
    proof_path       text,
    proof_note       text,
    tracking_number  text,
    paid_at          timestamptz,
    penalty_days     integer,
    penalty_amount   numeric,
    total_due        numeric,
    needs_contact    boolean,
    needs_login      boolean
)
language plpgsql
security definer
set search_path = ''
as $$
declare
    v_code          text := upper(btrim(coalesce(p_code, '')));
    v_contact       text := lower(btrim(coalesce(p_contact, '')));
    v_inv           public.invoices;
    v_now           timestamptz := clock_timestamp();
    v_grace         timestamptz;
    v_end           timestamptz;
    v_days          integer := 0;
    v_admin         boolean := public.is_admin();
    v_sensitive     boolean := false;
    v_need_login    boolean := false;
    v_need_contact  boolean := false;
begin
    if v_code = '' or length(v_code) > 64 then
        return;
    end if;

    perform public.check_lookup_throttle();

    select * into v_inv from public.invoices i where upper(btrim(i.invoice_code)) = v_code limit 1;

    if not found then
        insert into public.invoice_lookup_misses (client_key) values (public.request_client_key());
        delete from public.invoice_lookup_misses d where d.created_at < now() - interval '1 day';
        return;
    end if;

    if v_admin then
        v_sensitive := true;
    elsif v_inv.user_id is not null then
        if auth.uid() = v_inv.user_id then
            v_sensitive := true;
        else
            v_need_login := true;
        end if;
    elsif btrim(coalesce(v_inv.customer_contact, '')) <> ''
          and v_contact <> ''
          and v_contact = lower(btrim(v_inv.customer_contact)) then
        v_sensitive := true;
    else
        v_need_contact := true;
    end if;

    v_grace := v_inv.created_at + interval '3 days';
    v_end := case when v_inv.status = 'Lunas' and v_inv.lunas_at is not null
                  then v_inv.lunas_at else v_now end;
    if v_end > v_grace then
        v_days := ceil(extract(epoch from (v_end - v_grace)) / 86400.0)::integer;
    end if;
    v_days := greatest(0, least(3650, v_days));

    -- Bukti bayar hanya bisa dibuka oleh pihak yang sudah terverifikasi, selama 2 jam.
    if v_sensitive and coalesce(v_inv.proof_path, '') <> '' then
        insert into public.proof_access (client_key, object_name, expires_at)
        values (public.request_client_key(), v_inv.proof_path, v_now + interval '2 hours');
        delete from public.proof_access a where a.expires_at < now() - interval '1 day';
    end if;

    invoice_code    := v_inv.invoice_code;
    customer_name   := v_inv.customer_name;
    batch_info      := v_inv.batch_info;
    amount          := v_inv.amount;
    status          := v_inv.status;
    created_at      := v_inv.created_at;
    lunas_at        := v_inv.lunas_at;
    items_desc      := v_inv.items_desc;
    admin_note      := case when v_sensitive then v_inv.admin_note else '' end;
    delivery_option := v_inv.delivery_option;
    shopee_link     := case when v_inv.status in ('Menunggu Verifikasi', 'Lunas')
                             and v_inv.delivery_option is distinct from 'ditimbun'
                            then v_inv.shopee_link else '' end;
    proof_url       := case when v_sensitive then v_inv.proof_url else null end;
    proof_path      := case when v_sensitive then v_inv.proof_path else null end;
    proof_note      := case when v_sensitive then v_inv.proof_note else null end;
    tracking_number := v_inv.tracking_number;
    paid_at         := v_inv.paid_at_server;
    penalty_days    := v_days;
    penalty_amount  := v_days * 2000;
    total_due       := greatest(0, round(coalesce(v_inv.amount, 0))) + (v_days * 2000);
    needs_contact   := v_need_contact;
    needs_login     := v_need_login;
    return next;
end;
$$;

revoke all on function public.get_customer_invoice(text, text) from public;
grant execute on function public.get_customer_invoice(text, text) to anon, authenticated;


-- ==================================================
-- 6. PEMERIKSAAN
-- ==================================================
-- Jalankan sendiri kalau ingin memastikan hasilnya:
--
--   select tablename, policyname, cmd, roles
--     from pg_policies
--    where schemaname = 'public'
--      and tablename in ('invoices', 'proof_access', 'profiles', 'vouchers')
--    order by tablename, policyname;
--
--   select grantee, privilege_type
--     from information_schema.role_table_grants
--    where table_schema = 'public' and table_name = 'invoices'
--    order by grantee, privilege_type;
--
--   select id, public, file_size_limit from storage.buckets where id = 'piciquw-proofs';
--
--   select conname from pg_constraint
--    where conrelid = 'public.invoices'::regclass and contype = 'c';
