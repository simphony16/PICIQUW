-- ==================================================
-- FITUR CUSTOMER: KLAIM REFUND, NOTIFIKASI WISHLIST,
-- LAMPIRAN FOTO TIKET BANTUAN
-- ==================================================
-- Jalankan di Supabase Dashboard > SQL Editor > New query, lalu Run.
-- Aman dijalankan berulang. Perlu supabase/fitur-operasional-desember.sql,
-- supabase/perbaikan-tiket.sql, supabase/perbaikan-tiket-admin.sql,
-- supabase/fitur-desember-4.sql, dan supabase/notifikasi-push-customer.sql
-- sudah jalan.
--
-- Isi:
--   1. Formulir klaim refund customer: kolom rekening & path bukti, RPC
--      submit_refund_claim, policy storage bukti refund, notifikasi status.
--   2. Trigger wishlist: harga turun, stok menipis, stok kembali. Memakai
--      email_outbox / push_outbox yang sudah ada.
--   3. Lampiran foto di tiket bantuan: kolom attachment_url, bucket
--      piciquw-support, batas unggah per jaringan, update RPC tiket.
-- ==================================================

-- ==================================================
-- 1. KLAIM REFUND / PEMBATALAN PESANAN BERBAYAR
-- ==================================================
alter table public.refunds add column if not exists bank_account text not null default '';
alter table public.refunds add column if not exists proof_path text not null default '';
create index if not exists refunds_user_idx on public.refunds (user_id, created_at desc);
create index if not exists refunds_invoice_status_idx on public.refunds (invoice_code, status);

-- Bukti refund disimpan di bucket privat piciquw-proofs, folder per akun.
drop policy if exists "piciquw_bukti_refund_unggah" on storage.objects;
create policy "piciquw_bukti_refund_unggah" on storage.objects
    for insert to authenticated
    with check (
        bucket_id = 'piciquw-proofs'
        and name ~ ('^refunds/' || auth.uid()::text || '/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}[.]jpg$')
    );

drop policy if exists "piciquw_bukti_refund_baca" on storage.objects;
create policy "piciquw_bukti_refund_baca" on storage.objects
    for select to authenticated
    using (
        bucket_id = 'piciquw-proofs'
        and name like ('refunds/' || auth.uid()::text || '/%')
    );

drop function if exists public.submit_refund_claim(text, text, text, text);
create function public.submit_refund_claim(
    p_invoice_code text,
    p_reason       text,
    p_proof_path   text default '',
    p_bank_account text default ''
)
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
    v_code   text := upper(btrim(coalesce(p_invoice_code, '')));
    v_reason text := left(btrim(coalesce(p_reason, '')), 500);
    v_bank   text := left(btrim(coalesce(p_bank_account, '')), 120);
    v_path   text := btrim(coalesce(p_proof_path, ''));
    v_uid    uuid := auth.uid();
    v_inv    record;
    v_prof   record;
    v_id     bigint;
begin
    if v_uid is null then
        raise exception 'Masuk ke akun pemilik tagihan dulu untuk mengajukan klaim refund.'
            using errcode = 'P0001';
    end if;
    if v_code = '' then
        raise exception 'Kode tagihan wajib diisi.' using errcode = 'P0001';
    end if;
    if length(v_reason) < 5 then
        raise exception 'Tulis alasan klaim minimal 5 karakter.' using errcode = 'P0001';
    end if;
    if length(v_bank) < 5 then
        raise exception 'Isi nama bank/e-wallet dan nomor rekening tujuan refund.'
            using errcode = 'P0001';
    end if;

    select * into v_prof from public.profiles p where p.user_id = v_uid;
    select * into v_inv from public.invoices i
     where upper(btrim(i.invoice_code)) = v_code
     limit 1;
    if not found then
        raise exception 'Tagihan tidak ditemukan.' using errcode = 'P0001';
    end if;

    if v_inv.user_id is not null then
        if v_inv.user_id <> v_uid and not public.is_admin() then
            raise exception 'Tagihan ini milik akun lain.' using errcode = 'P0001';
        end if;
    else
        -- Tagihan lama tanpa user_id: cocokkan kontak atau email pemilik akun.
        if not public.is_admin()
           and (
                lower(btrim(coalesce(v_prof.contact, ''))) = ''
                or (
                    lower(btrim(coalesce(v_prof.contact, ''))) <> lower(btrim(coalesce(v_inv.customer_contact, '')))
                    and lower(btrim(coalesce(v_prof.email, ''))) <> lower(btrim(coalesce(v_inv.customer_contact, '')))
                )
           ) then
            raise exception 'Tagihan ini tidak terhubung ke akunmu. Hubungi admin lewat tiket bantuan.'
                using errcode = 'P0001';
        end if;
    end if;

    if v_inv.status <> 'Lunas' then
        raise exception 'Klaim refund hanya untuk tagihan yang sudah Lunas.'
            using errcode = 'P0001';
    end if;
    if coalesce(v_inv.amount, 0) <= 0 then
        raise exception 'Nominal tagihan tidak valid untuk refund.' using errcode = 'P0001';
    end if;

    if exists (
        select 1 from public.refunds r
         where upper(btrim(r.invoice_code)) = v_code
           and r.status = 'Dibayar'
    ) then
        raise exception 'Refund untuk tagihan ini sudah dibayarkan. Klaim baru tidak bisa dibuat.'
            using errcode = 'P0001';
    end if;
    if exists (
        select 1 from public.refunds r
         where upper(btrim(r.invoice_code)) = v_code
           and r.status in ('Diajukan', 'Disetujui')
    ) then
        raise exception 'Masih ada klaim refund yang sedang diproses untuk tagihan ini. Cek statusnya di Profil Saya.'
            using errcode = 'P0001';
    end if;

    if v_path <> '' and v_path !~ ('^refunds/' || v_uid::text || '/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}[.]jpg$') then
        raise exception 'Lokasi foto bukti refund tidak valid.' using errcode = 'P0001';
    end if;

    insert into public.refunds (
        invoice_code, user_id, customer_name, amount, reason, proof_url,
        proof_path, bank_account, status, note
    ) values (
        v_code,
        v_uid,
        coalesce(nullif(btrim(v_inv.customer_name), ''), nullif(btrim(v_prof.full_name), ''), 'Customer'),
        greatest(0, round(coalesce(v_inv.amount, 0))),
        v_reason,
        '',
        v_path,
        v_bank,
        'Diajukan',
        ''
    )
    returning id into v_id;

    return v_id;
end;
$$;
revoke all on function public.submit_refund_claim(text, text, text, text) from public, anon;
grant execute on function public.submit_refund_claim(text, text, text, text) to authenticated;

-- Status klaim yang diubah admin dikabari ke customer (email lalu push).
create or replace function public.notify_refund_status_customer()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
    v_email text;
    v_name  text;
    v_subject text;
    v_body  text;
begin
    if new.user_id is null or new.status is not distinct from old.status then
        return new;
    end if;

    select lower(btrim(p.email)), coalesce(nullif(btrim(p.full_name), ''), nullif(btrim(new.customer_name), ''), 'Kak')
      into v_email, v_name
      from public.profiles p
     where p.user_id = new.user_id;

    if coalesce(btrim(v_email), '') = '' then
        select lower(btrim(u.email)), coalesce(v_name, 'Kak')
          into v_email, v_name
          from auth.users u
         where u.id = new.user_id;
    end if;

    v_subject := 'Status klaim refund ' || coalesce(new.invoice_code, '-') || ': ' || new.status;
    v_body := 'Halo ' || coalesce(v_name, 'Kak') || E',\n\nStatus klaim refund untuk tagihan '
        || coalesce(new.invoice_code, '-') || ' sekarang: ' || new.status || E'.\nNominal: Rp '
        || to_char(greatest(0, coalesce(new.amount, 0)), 'FM999G999G999')
        || E'.\n\nBuka Profil Saya di situs PICIQUW untuk melihat status klaim refundmu.\n\nSalam,\nPICIQUW';

    if coalesce(btrim(v_email), '') <> '' then
        perform public.enqueue_email(
            'refund_status',
            v_email,
            v_subject,
            v_body,
            'refund-status:' || new.id::text || ':' || new.status
        );
    else
        perform public.enqueue_push(
            new.user_id,
            v_subject,
            v_body,
            '/profil',
            'refund-status-push:' || new.id::text || ':' || new.status
        );
    end if;

    return new;
end;
$$;

drop trigger if exists trg_notify_refund_status_customer on public.refunds;
create trigger trg_notify_refund_status_customer
    after update of status on public.refunds
    for each row execute function public.notify_refund_status_customer();

-- ==================================================
-- 2. NOTIFIKASI WISHLIST: HARGA TURUN, STOK MENIPIS, STOK KEMBALI
-- ==================================================
-- Tambahkan tujuan URL untuk event baru di trigger email -> push.
create or replace function public.enqueue_push_from_email()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
    v_user uuid;
    v_body text;
    v_url  text;
begin
    select u.id into v_user
      from auth.users u
     where lower(u.email) = lower(new.recipient)
     limit 1;

    if v_user is null then
        select p.user_id into v_user
          from public.profiles p
         where lower(btrim(p.email)) = lower(new.recipient)
         limit 1;
    end if;

    if v_user is null then return new; end if;

    v_body := left(regexp_replace(coalesce(new.body, ''), '[[:space:]]+', ' ', 'g'), 180);
    v_url := case
        when new.event in (
            'order_created', 'proof_received', 'proof_rejected', 'payment_paid',
            'order_packed', 'order_shipped', 'tracking_available',
            'payment_reminder', 'support_ticket_reply', 'refund_status'
        ) then '/profil'
        when new.event = 'po_closing' then '/open-po'
        when new.event in ('restock_available', 'wishlist_price_drop', 'wishlist_low_stock', 'wishlist_back_stock') then '/marketplace'
        when new.event = 'support_ticket_new' then '/?page=dashboard'
        else '/'
    end;

    perform public.enqueue_push(v_user, new.subject, v_body, v_url, 'email:' || new.id);
    return new;
end;
$$;

create or replace function public.notify_wishlist_product_change()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
    v_day       text := to_char(now() at time zone 'Asia/Jakarta', 'YYYYMMDD');
    v_product   text := coalesce(nullif(btrim(new.name), ''), 'Produk');
    v_kind      text := '';
    v_title     text;
    v_body      text;
    v_was_avail boolean;
    v_now_avail boolean;
    v_old_price numeric := coalesce(old.price, 0);
    v_new_price numeric := coalesce(new.price, 0);
    v_old_stock integer := coalesce(old.stock, 0);
    v_new_stock integer := coalesce(new.stock, 0);
    r record;
begin
    v_now_avail := coalesce(new.is_active, true)
        and not coalesce(new.is_sold_out, false)
        and v_new_stock > 0;
    v_was_avail := coalesce(old.is_active, true)
        and not coalesce(old.is_sold_out, false)
        and v_old_stock > 0;

    if not v_now_avail then
        return new;
    end if;

    if v_new_price < v_old_price then
        v_kind := 'price_drop';
        v_title := 'Harga turun: ' || v_product;
        v_body := 'Harga ' || v_product || ' di wishlist-mu turun dari Rp '
            || to_char(round(v_old_price), 'FM999G999G999') || ' menjadi Rp '
            || to_char(round(v_new_price), 'FM999G999G999')
            || '. Cek Marketplace PICIQUW sebelum kehabisan.';
    elsif not v_was_avail then
        v_kind := 'back_stock';
        v_title := 'Stok kembali: ' || v_product;
        v_body := 'Produk ' || v_product || ' di wishlist-mu sudah tersedia lagi di Marketplace PICIQUW (stok saat ini '
            || v_new_stock || '). Cek sekarang.';
    elsif v_old_stock > 3 and v_new_stock between 1 and 3 then
        v_kind := 'low_stock';
        v_title := 'Stok menipis: ' || v_product;
        v_body := 'Stok ' || v_product || ' di wishlist-mu tinggal ' || v_new_stock
            || '. Cek Marketplace PICIQUW sebelum kehabisan.';
    end if;

    if v_kind = '' then
        return new;
    end if;

    for r in
        select w.user_id,
               lower(btrim(coalesce(nullif(p.email, ''), u.email, ''))) as email,
               coalesce(nullif(btrim(p.full_name), ''), 'Kak') as full_name
          from public.wishlists w
          join auth.users u on u.id = w.user_id
          left join public.profiles p on p.user_id = w.user_id
         where w.product_id = new.id
    loop
        if coalesce(r.email, '') <> '' then
            perform public.enqueue_email(
                'wishlist_' || v_kind,
                r.email,
                v_title,
                'Halo ' || r.full_name || E',\n\n' || v_body || E'\n\nSalam,\nPICIQUW',
                'wishlist-' || v_kind || ':' || new.id::text || ':' || r.user_id::text || ':' || v_day
            );
        else
            perform public.enqueue_push(
                r.user_id,
                v_title,
                v_body,
                '/marketplace',
                'wishlist-push-' || v_kind || ':' || new.id::text || ':' || r.user_id::text || ':' || v_day
            );
        end if;
    end loop;

    return new;
end;
$$;

drop trigger if exists trg_notify_wishlist_product_change on public.products;
create trigger trg_notify_wishlist_product_change
    after update on public.products
    for each row
    when (
        old.price is distinct from new.price
        or old.stock is distinct from new.stock
        or old.is_sold_out is distinct from new.is_sold_out
        or old.is_active is distinct from new.is_active
    )
    execute function public.notify_wishlist_product_change();

-- ==================================================
-- 3. LAMPIRAN FOTO DI TIKET BANTUAN
-- ==================================================
alter table public.support_ticket_messages add column if not exists attachment_url text not null default '';

-- Batas unggah lampiran tiket per jaringan, mirip batas bukti bayar.
create table if not exists public.support_uploads (
    id          bigint generated always as identity primary key,
    client_key  text not null default 'unknown',
    object_name text not null default '',
    created_at  timestamptz not null default now()
);
create index if not exists support_uploads_key_time_idx on public.support_uploads (client_key, created_at desc);
alter table public.support_uploads enable row level security;
revoke all on public.support_uploads from public, anon, authenticated;

create or replace function public.register_support_upload(p_name text)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
    v_key   text := public.request_client_key();
    v_count integer;
begin
    if public.is_admin() then
        return true;
    end if;

    select count(*) into v_count
      from public.support_uploads u
     where u.client_key = v_key
       and u.created_at > now() - interval '1 hour';
    if v_count >= 20 then
        raise exception 'Terlalu banyak unggahan foto tiket dari jaringan ini. Coba lagi beberapa saat lagi.'
            using errcode = 'P0001';
    end if;

    select count(*) into v_count
      from public.support_uploads u
     where u.client_key = v_key
       and u.created_at > now() - interval '1 day';
    if v_count >= 60 then
        raise exception 'Batas unggahan foto tiket harian dari jaringan ini sudah tercapai. Coba lagi besok.'
            using errcode = 'P0001';
    end if;

    insert into public.support_uploads (client_key, object_name) values (v_key, left(coalesce(p_name, ''), 200));
    delete from public.support_uploads d where d.created_at < now() - interval '7 days';
    return true;
end;
$$;
revoke all on function public.register_support_upload(text) from public;
grant execute on function public.register_support_upload(text) to anon, authenticated;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('piciquw-support', 'piciquw-support', true, 2097152, array['image/jpeg'])
on conflict (id) do update
    set public = true,
        file_size_limit = 2097152,
        allowed_mime_types = array['image/jpeg'];

drop policy if exists "piciquw_support_unggah" on storage.objects;
create policy "piciquw_support_unggah" on storage.objects
    for insert to anon, authenticated
    with check (
        bucket_id = 'piciquw-support'
        and name ~ '^tickets/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}[.]jpg$'
        and (select public.register_support_upload(name))
    );

drop policy if exists "piciquw_support_baca" on storage.objects;
create policy "piciquw_support_baca" on storage.objects
    for select to anon, authenticated
    using (bucket_id = 'piciquw-support');

drop policy if exists "piciquw_support_hapus" on storage.objects;
create policy "piciquw_support_hapus" on storage.objects
    for delete to authenticated
    using (bucket_id = 'piciquw-support' and (select public.is_admin()));

create or replace function public.is_valid_support_photo_url(p_url text)
returns boolean
language sql
immutable
set search_path = ''
as $$
    select coalesce(p_url, '') = ''
        or p_url ~ '^https://xljplqzbbvrvrsvruhvg[.]supabase[.]co/storage/v1/object/public/piciquw-support/tickets/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}[.]jpg$';
$$;
revoke all on function public.is_valid_support_photo_url(text) from public, anon, authenticated;

-- 3a. Buat tiket baru, opsional dengan satu foto terlampir.
drop function if exists public.create_support_ticket(text, text, text, text);
drop function if exists public.create_support_ticket(text, text, text, text, text);
create function public.create_support_ticket(
    p_invoice_code   text,
    p_category       text,
    p_message        text,
    p_contact        text default null,
    p_attachment_url text default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
    v_code    text := upper(btrim(coalesce(p_invoice_code, '')));
    v_cat     text := btrim(coalesce(p_category, 'Lainnya'));
    v_msg     text := left(btrim(coalesce(p_message, '')), 1000);
    v_contact text := left(btrim(coalesce(p_contact, '')), 80);
    v_att     text := btrim(coalesce(p_attachment_url, ''));
    v_inv     public.invoices;
    v_id      uuid;
    v_uid     uuid := auth.uid();
    v_admin   record;
begin
    if v_code = '' then
        raise exception 'Kode tagihan wajib diisi.' using errcode = 'P0001';
    end if;
    if v_msg = '' then
        raise exception 'Tulis dulu masalah yang ingin disampaikan.' using errcode = 'P0001';
    end if;
    if v_cat not in ('Pembayaran', 'Refund', 'Ubah Alamat', 'Pesanan', 'Akun', 'Lainnya') then
        v_cat := 'Lainnya';
    end if;
    if not public.is_valid_support_photo_url(v_att) then
        raise exception 'Lampiran foto tiket tidak valid.' using errcode = 'P0001';
    end if;

    select * into v_inv from public.invoices i where upper(btrim(i.invoice_code)) = v_code limit 1;
    if not found then
        raise exception 'Tagihan tidak ditemukan.' using errcode = 'P0001';
    end if;

    if v_inv.user_id is not null then
        if v_uid is null then
            raise exception 'Masuk ke akun pemilik tagihan dulu untuk membuat tiket.' using errcode = 'P0001';
        end if;
        if v_uid <> v_inv.user_id and not public.is_admin() then
            raise exception 'Tagihan ini milik akun lain.' using errcode = 'P0001';
        end if;
    else
        if v_contact = '' then
            raise exception 'Isi kontak LINE/WhatsApp yang dipakai saat memesan.' using errcode = 'P0001';
        end if;
        if lower(v_contact) <> lower(btrim(coalesce(v_inv.customer_contact, ''))) and not public.is_admin() then
            raise exception 'Kontak tidak cocok dengan data pemesan tagihan ini.' using errcode = 'P0001';
        end if;
    end if;

    insert into public.support_tickets (invoice_code, user_id, customer_name, contact, category, message)
    values (v_code, coalesce(v_inv.user_id, v_uid), v_inv.customer_name, coalesce(nullif(v_contact, ''), v_inv.customer_contact), v_cat, v_msg)
    returning id into v_id;

    insert into public.support_ticket_messages (ticket_id, sender, author, message, attachment_url)
    values (v_id, 'customer', coalesce(nullif(v_inv.customer_name, ''), 'Customer'), v_msg, v_att);

    for v_admin in
        select lower(btrim(a.email)) as email from public.admins a
         where coalesce(btrim(a.email), '') <> ''
    loop
        perform public.enqueue_email(
            'support_ticket_new',
            v_admin.email,
            'Tiket bantuan baru: ' || v_code,
            'Halo Admin,' || E'\n\nTiket baru dari ' || coalesce(nullif(v_inv.customer_name, ''), 'Customer')
                || ' (' || coalesce(nullif(v_inv.customer_contact, ''), v_contact, '-') || ')' || E'\nKategori: ' || v_cat
                || E'\nTagihan: ' || v_code || E'\n\nPesan:\n' || v_msg
                || case when v_att <> '' then E'\n\nFoto lampiran: ' || v_att else '' end
                || E'\n\nBalas dari Panel Admin di situs PICIQUW.\n\nSalam,\nPICIQUW',
            null
        );
    end loop;

    return v_id;
end;
$$;
revoke all on function public.create_support_ticket(text, text, text, text, text) from public;
grant execute on function public.create_support_ticket(text, text, text, text, text) to anon, authenticated;

-- 3b. Balas tiket, boleh teks saja, foto saja, atau keduanya.
drop function if exists public.reply_support_ticket(uuid, text, text);
drop function if exists public.reply_support_ticket(uuid, text, text, text);
create function public.reply_support_ticket(
    p_ticket_id      uuid,
    p_message        text,
    p_contact        text default null,
    p_attachment_url text default null
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
    v_msg     text := left(btrim(coalesce(p_message, '')), 1000);
    v_att     text := btrim(coalesce(p_attachment_url, ''));
    v_t       public.support_tickets;
    v_inv     public.invoices;
    v_uid     uuid := auth.uid();
    v_contact text := lower(btrim(coalesce(p_contact, '')));
    v_admin   record;
begin
    if v_msg = '' and v_att = '' then
        raise exception 'Tulis balasan atau lampirkan foto dulu.' using errcode = 'P0001';
    end if;
    if not public.is_valid_support_photo_url(v_att) then
        raise exception 'Lampiran foto tiket tidak valid.' using errcode = 'P0001';
    end if;

    select * into v_t from public.support_tickets where id = p_ticket_id;
    if not found then
        raise exception 'Tiket tidak ditemukan.' using errcode = 'P0001';
    end if;

    if public.is_admin() then
        null;
    elsif v_t.user_id is not null then
        if v_uid is null or v_uid <> v_t.user_id then
            raise exception 'Tiket ini milik akun lain.' using errcode = '42501';
        end if;
    else
        select * into v_inv from public.invoices i
         where upper(btrim(i.invoice_code)) = upper(btrim(v_t.invoice_code)) limit 1;
        if not found then
            raise exception 'Tagihan tiket ini tidak ditemukan.' using errcode = 'P0001';
        end if;
        if v_contact = ''
           or v_contact <> lower(btrim(coalesce(nullif(v_t.contact, ''), v_inv.customer_contact, ''))) then
            raise exception 'Kontak tidak cocok dengan data pemesan tiket ini.' using errcode = 'P0001';
        end if;
    end if;

    insert into public.support_ticket_messages (ticket_id, sender, author, message, attachment_url)
    values (p_ticket_id, 'customer', coalesce(nullif(v_t.customer_name, ''), 'Customer'), v_msg, v_att);

    update public.support_tickets
       set status = case when status = 'Selesai' then 'Baru' else status end
     where id = p_ticket_id;

    for v_admin in
        select lower(btrim(a.email)) as email from public.admins a
         where coalesce(btrim(a.email), '') <> ''
    loop
        perform public.enqueue_email(
            'support_ticket_reply_customer',
            v_admin.email,
            'Balasan customer di tiket: ' || v_t.invoice_code,
            'Halo Admin,' || E'\n\nCustomer ' || coalesce(nullif(v_t.customer_name, ''), 'Customer')
                || ' membalas tiket ' || v_t.invoice_code || E':\n\n' || coalesce(nullif(v_msg, ''), '(tanpa teks)')
                || case when v_att <> '' then E'\n\nFoto lampiran: ' || v_att else '' end
                || E'\n\nBuka Panel Admin untuk membalas.\n\nSalam,\nPICIQUW',
            null
        );
    end loop;
end;
$$;
revoke all on function public.reply_support_ticket(uuid, text, text, text) from public;
grant execute on function public.reply_support_ticket(uuid, text, text, text) to anon, authenticated;

-- 3c. Daftar tiket customer: sertakan attachment_url di thread.
create or replace function public.get_my_support_tickets(
    p_invoice_code text default null,
    p_contact      text default null
)
returns table (
    id            uuid,
    invoice_code  text,
    category      text,
    message       text,
    status        text,
    admin_reply   text,
    assigned_to   text,
    created_at    timestamptz,
    updated_at    timestamptz,
    messages      jsonb
)
language plpgsql
security definer
set search_path = ''
as $$
declare
    v_uid     uuid := auth.uid();
    v_code    text := upper(btrim(coalesce(p_invoice_code, '')));
    v_contact text := lower(btrim(coalesce(p_contact, '')));
    v_inv     public.invoices;
    v_ticket_owner boolean := false;
begin
    if v_uid is not null and v_code = '' then
        return query
        select t.id, t.invoice_code, t.category, t.message, t.status, t.admin_reply,
               t.assigned_to, t.created_at, t.updated_at,
               coalesce((
                   select jsonb_agg(jsonb_build_object(
                       'sender', m.sender, 'message', m.message,
                       'author', m.author, 'created_at', m.created_at,
                       'attachment_url', coalesce(m.attachment_url, '')
                   ) order by m.created_at)
                   from public.support_ticket_messages m where m.ticket_id = t.id
               ), '[]'::jsonb) as messages
          from public.support_tickets t
         where t.user_id = v_uid
         order by t.created_at desc;
        return;
    end if;

    if v_code = '' then
        return;
    end if;

    select * into v_inv from public.invoices i
     where upper(btrim(i.invoice_code)) = v_code limit 1;
    if not found then
        return;
    end if;

    if not public.is_admin() then
        if v_inv.user_id is not null then
            if v_uid is null or v_uid <> v_inv.user_id then
                return;
            end if;
        else
            if v_uid is not null then
                select exists(
                    select 1 from public.support_tickets t
                     where upper(btrim(t.invoice_code)) = v_code and t.user_id = v_uid
                ) into v_ticket_owner;
            end if;
            if not v_ticket_owner
               and (v_contact = ''
                    or v_contact <> lower(btrim(coalesce(v_inv.customer_contact, '')))) then
                return;
            end if;
        end if;
    end if;

    return query
    select t.id, t.invoice_code, t.category, t.message, t.status, t.admin_reply,
           t.assigned_to, t.created_at, t.updated_at,
           coalesce((
               select jsonb_agg(jsonb_build_object(
                   'sender', m.sender, 'message', m.message,
                   'author', m.author, 'created_at', m.created_at,
                   'attachment_url', coalesce(m.attachment_url, '')
               ) order by m.created_at)
               from public.support_ticket_messages m where m.ticket_id = t.id
           ), '[]'::jsonb) as messages
      from public.support_tickets t
     where upper(btrim(t.invoice_code)) = v_code
     order by t.created_at desc;
end;
$$;
revoke all on function public.get_my_support_tickets(text, text) from public;
grant execute on function public.get_my_support_tickets(text, text) to anon, authenticated;

-- 3d. Daftar tiket admin: sertakan attachment_url di thread.
drop function if exists public.admin_list_support_tickets();
create function public.admin_list_support_tickets()
returns table (
    id                uuid,
    invoice_code      text,
    user_id           uuid,
    customer_name     text,
    contact           text,
    category          text,
    message           text,
    status            text,
    assigned_to       text,
    admin_reply       text,
    created_at        timestamptz,
    updated_at        timestamptz,
    first_response_at timestamptz,
    sla_due_at        timestamptz,
    messages          jsonb
)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
    if not public.is_admin() then
        raise exception 'Hanya admin dengan sesi 2FA aktif yang boleh melihat tiket.' using errcode = '42501';
    end if;

    return query
    select t.id, t.invoice_code, t.user_id, t.customer_name, t.contact, t.category,
           t.message, t.status, t.assigned_to, t.admin_reply, t.created_at, t.updated_at,
           t.first_response_at, t.sla_due_at,
           coalesce((
               select jsonb_agg(jsonb_build_object(
                   'sender', m.sender, 'message', m.message,
                   'author', m.author, 'created_at', m.created_at,
                   'attachment_url', coalesce(m.attachment_url, '')
               ) order by m.created_at)
                 from public.support_ticket_messages m
                where m.ticket_id = t.id
           ), '[]'::jsonb) as messages
      from public.support_tickets t
     order by t.created_at desc
     limit 100;
end;
$$;
revoke all on function public.admin_list_support_tickets() from public, anon;
grant execute on function public.admin_list_support_tickets() to authenticated;

notify pgrst, 'reload schema';

select 'fitur klaim, wishlist, lampiran tiket selesai.' as status;
