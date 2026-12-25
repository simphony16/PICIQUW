-- ==================================================
-- FITUR CUSTOMER LANJUTAN:
-- WISHLIST BERSAMA, KONFIRMASI PESANAN DITERIMA,
-- PENGINGAT PEMBAYARAN BERTAHAP
-- ==================================================
-- Jalankan di Supabase Dashboard > SQL Editor > New query, lalu Run.
-- Aman dijalankan berulang. Perlu supabase/setup.sql,
-- supabase/fitur-desember-4.sql, supabase/notifikasi-push-customer.sql,
-- supabase/po-dp-tagihan.sql, dan supabase/po-multi-slot-dp.sql sudah jalan.
--
-- Isi:
--   1. Wishlist bersama: tabel wishlist_shares, RPC share_my_wishlist,
--      RPC get_shared_wishlist untuk link publik.
--   2. Konfirmasi pesanan diterima: RPC confirm_order_received.
--   3. Pengingat pembayaran bertahap: RPC enqueue_staged_payment_reminders
--      dan pembaruan enqueue_lifecycle_emails.
-- ==================================================

-- ==================================================
-- 1. WISHLIST BERSAMA (LINK PUBLIK)
-- ==================================================
create table if not exists public.wishlist_shares (
    token      uuid primary key default gen_random_uuid(),
    user_id    uuid not null unique references auth.users (id) on delete cascade,
    created_at timestamptz not null default now()
);
alter table public.wishlist_shares enable row level security;
revoke all on public.wishlist_shares from public, anon, authenticated;
grant select, insert, update, delete on public.wishlist_shares to service_role;

-- Customer pemilik wishlist membuat atau mengambil token link publik.
create or replace function public.share_my_wishlist()
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
    v_uid   uuid := auth.uid();
    v_token text;
begin
    if v_uid is null then
        raise exception 'Masuk ke akun dulu untuk membagikan wishlist.' using errcode = 'P0001';
    end if;

    if not exists (select 1 from public.wishlists w where w.user_id = v_uid) then
        raise exception 'Wishlist masih kosong. Simpan produk dulu sebelum dibagikan.' using errcode = 'P0001';
    end if;

    select s.token::text into v_token
      from public.wishlist_shares s
     where s.user_id = v_uid;

    if v_token is null then
        insert into public.wishlist_shares (user_id)
        values (v_uid)
        on conflict (user_id) do update set user_id = excluded.user_id
        returning token::text into v_token;
    end if;

    return v_token;
end;
$$;
revoke all on function public.share_my_wishlist() from public, anon;
grant execute on function public.share_my_wishlist() to authenticated;

-- Link publik hanya mengembalikan produk aktif tanpa data pribadi pemilik.
create or replace function public.get_shared_wishlist(p_token text)
returns table (
    product_id     uuid,
    name           text,
    price          numeric,
    original_price numeric,
    image_url      text,
    stock          integer,
    is_sold_out    boolean,
    category       text,
    owner_name     text
)
language plpgsql
security definer
set search_path = ''
as $$
declare
    v_token uuid;
begin
    begin
        v_token := btrim(coalesce(p_token, ''))::uuid;
    exception when others then
        return;
    end;

    return query
    select p.id,
           p.name,
           p.price,
           coalesce(p.original_price, 0),
           coalesce(nullif(btrim(p.image_url), ''), p.image_urls[1], ''),
           p.stock,
           coalesce(p.is_sold_out, false),
           coalesce(p.category, ''),
           coalesce(nullif(btrim(pr.full_name), ''), 'Pembeli PICIQUW')
      from public.wishlist_shares s
      join public.wishlists w on w.user_id = s.user_id
      join public.products p on p.id = w.product_id
      left join public.profiles pr on pr.user_id = s.user_id
     where s.token = v_token
       and coalesce(p.is_active, true) = true
     order by w.created_at desc;
end;
$$;
revoke all on function public.get_shared_wishlist(text) from public;
grant execute on function public.get_shared_wishlist(text) to anon, authenticated;

-- ==================================================
-- 2. KONFIRMASI PESANAN DITERIMA
-- ==================================================
create or replace function public.confirm_order_received(p_code text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
    v_uid  uuid := auth.uid();
    v_code text := upper(btrim(coalesce(p_code, '')));
    v_inv  record;
    v_prof record;
begin
    if v_uid is null then
        raise exception 'Masuk ke akun pemilik pesanan dulu untuk konfirmasi pesanan diterima.'
            using errcode = 'P0001';
    end if;
    if v_code = '' then
        raise exception 'Kode pesanan wajib diisi.' using errcode = 'P0001';
    end if;

    select * into v_inv from public.invoices i
     where upper(btrim(i.invoice_code)) = v_code
     limit 1;
    if not found then
        raise exception 'Pesanan tidak ditemukan.' using errcode = 'P0001';
    end if;

    if v_inv.user_id is not null then
        if v_inv.user_id <> v_uid and not public.is_admin() then
            raise exception 'Pesanan ini milik akun lain.' using errcode = 'P0001';
        end if;
    else
        select * into v_prof from public.profiles p where p.user_id = v_uid;
        if not public.is_admin()
           and (
                lower(btrim(coalesce(v_prof.contact, ''))) = ''
                or (
                    lower(btrim(coalesce(v_prof.contact, ''))) <> lower(btrim(coalesce(v_inv.customer_contact, '')))
                    and lower(btrim(coalesce(v_prof.email, ''))) <> lower(btrim(coalesce(v_inv.customer_contact, '')))
                )
           ) then
            raise exception 'Pesanan ini tidak terhubung ke akunmu. Hubungi admin lewat tiket bantuan.'
                using errcode = 'P0001';
        end if;
    end if;

    if v_inv.status <> 'Lunas' then
        raise exception 'Konfirmasi pesanan diterima hanya untuk pesanan yang sudah Lunas.'
            using errcode = 'P0001';
    end if;
    if v_inv.shipping_status = 'Selesai' then
        raise exception 'Pesanan ini sudah ditandai selesai.' using errcode = 'P0001';
    end if;
    if v_inv.shipping_status <> 'Dikirim' then
        raise exception 'Pesanan belum berstatus Dikirim. Konfirmasi bisa dilakukan setelah admin mengirim paket.'
            using errcode = 'P0001';
    end if;

    update public.invoices i
       set shipping_status = 'Selesai',
           delivered_at = coalesce(i.delivered_at, now())
     where i.id = v_inv.id;
end;
$$;
revoke all on function public.confirm_order_received(text) from public, anon;
grant execute on function public.confirm_order_received(text) to authenticated;

-- ==================================================
-- 3. PENGINGAT PEMBAYARAN BERTAHAP
-- ==================================================
-- Kirim pengingat sebelum batas bayar: H-24 jam, H-6 jam, dan H-1 jam.
-- Tagihan manual yang sudah lewat masa bebas denda mendapat satu pengingat
-- keterlambatan. Dedupe per tagihan dan tahap mencegah pengiriman ganda.
create or replace function public.enqueue_staged_payment_reminders()
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
    v_hours     integer := greatest(1, coalesce(
        (select ps.order_expiry_hours from public.payment_settings ps where ps.id = 'default'),
        24));
    v_count     integer := 0;
    v_remaining numeric;
    v_stage     text;
    v_label     text;
    v_reason    text;
    v_deadline  timestamptz;
    v_subject   text;
    v_body      text;
    v_key       text;
    r record;
begin
    for r in
        select i.id,
               i.invoice_code,
               i.customer_name,
               i.status,
               i.batch_info,
               i.user_id,
               case
                   when coalesce(btrim(i.batch_info), '') = 'Marketplace'
                        then i.created_at + make_interval(hours => v_hours)
                   when lower(btrim(coalesce(i.batch_info, ''))) like 'dp open po%'
                        then (select sl.hold_until from public.po_slots sl
                               where sl.invoice_code = i.invoice_code
                               order by sl.updated_at desc nulls last
                               limit 1)
                   else i.created_at + interval '3 days'
               end as deadline,
               coalesce(
                   nullif(lower(btrim(p.email)), ''),
                   case when lower(btrim(coalesce(i.customer_contact, ''))) like '%@%'
                        then lower(btrim(i.customer_contact)) end,
                   ''
               ) as email
          from public.invoices i
          left join public.profiles p on p.user_id = i.user_id
         where i.status in ('Belum Bayar', 'Bukti Ditolak')
           and i.created_at > now() - interval '30 days'
    loop
        v_deadline := r.deadline;
        if v_deadline is null then
            continue;
        end if;

        if v_deadline > now() then
            v_remaining := extract(epoch from (v_deadline - now())) / 3600.0;
            if v_remaining <= 1 then
                v_stage := '1h';
                v_label := 'kurang dari 1 jam';
            elsif v_remaining <= 6 then
                v_stage := '6h';
                v_label := 'sekitar 6 jam';
            elsif v_remaining <= 24 then
                v_stage := '24h';
                v_label := 'sekitar 24 jam';
            else
                continue;
            end if;
        else
            -- Pesanan marketplace dan DP PO akan dibatalkan/dilepas otomatis,
            -- jadi tidak perlu pengingat keterlambatan.
            if coalesce(btrim(r.batch_info), '') = 'Marketplace'
               or lower(btrim(coalesce(r.batch_info, ''))) like 'dp open po%' then
                continue;
            end if;
            if v_deadline < now() - interval '14 days' then
                continue;
            end if;
            v_stage := 'overdue';
            v_label := 'sudah lewat batas bebas denda';
        end if;

        v_key := 'pay-reminder:' || r.id::text || ':' || v_stage;

        if v_stage = 'overdue' then
            v_subject := 'Tagihan lewat batas bayar: ' || r.invoice_code;
            v_reason := 'Tagihan ' || r.invoice_code || ' sudah melewati batas bebas denda. Denda Rp 2.000 per hari terus berjalan sampai pembayaran dikonfirmasi Lunas. Segera selesaikan pembayaran.';
        else
            v_subject := 'Pengingat pembayaran ' || r.invoice_code || ': sisa ' || v_label;
            if r.status = 'Bukti Ditolak' then
                v_reason := 'Bukti pembayaran tagihan ' || r.invoice_code || ' ditolak. Unggah ulang bukti yang jelas sebelum ' || to_char(v_deadline at time zone 'Asia/Jakarta', 'YYYY-MM-DD HH24:MI') || ' WIB.';
            elsif coalesce(btrim(r.batch_info), '') = 'Marketplace' then
                v_reason := 'Pesanan ' || r.invoice_code || ' belum dibayar. Selesaikan pembayaran sebelum ' || to_char(v_deadline at time zone 'Asia/Jakarta', 'YYYY-MM-DD HH24:MI') || ' WIB supaya tidak dibatalkan otomatis.';
            elsif lower(btrim(coalesce(r.batch_info, ''))) like 'dp open po%' then
                v_reason := 'Tagihan DP ' || r.invoice_code || ' belum dibayar. Selesaikan DP sebelum ' || to_char(v_deadline at time zone 'Asia/Jakarta', 'YYYY-MM-DD HH24:MI') || ' WIB supaya slot tidak dilepas.';
            else
                v_reason := 'Tagihan ' || r.invoice_code || ' belum lunas. Selesaikan pembayaran sebelum ' || to_char(v_deadline at time zone 'Asia/Jakarta', 'YYYY-MM-DD HH24:MI') || ' WIB supaya tidak terkena denda keterlambatan.';
            end if;
        end if;

        v_body := 'Halo ' || coalesce(nullif(btrim(r.customer_name), ''), 'Kak') || E',\n\n'
            || v_reason
            || E'\n\nBuka halaman Cek Tagihan di situs PICIQUW lalu masukkan kode tagihanmu.\n\nSalam,\nPICIQUW';

        if coalesce(r.email, '') <> '' then
            perform public.enqueue_email(
                'payment_reminder',
                r.email,
                v_subject,
                v_body,
                v_key
            );
            v_count := v_count + 1;
        elsif r.user_id is not null then
            perform public.enqueue_push(
                r.user_id,
                v_subject,
                v_reason,
                '/profil',
                v_key
            );
            v_count := v_count + 1;
        end if;
    end loop;

    return v_count;
end;
$$;
revoke all on function public.enqueue_staged_payment_reminders() from public, anon, authenticated;
grant execute on function public.enqueue_staged_payment_reminders() to service_role;

-- Pemicu berkala: pengingat pembayaran bertahap, PO akan ditutup, restock tersedia.
create or replace function public.enqueue_lifecycle_emails()
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
    v_count integer := 0;
    r record;
begin
    v_count := v_count + public.enqueue_staged_payment_reminders();

    -- PO akan ditutup dalam 24 jam.
    for r in
        select distinct s.id as session_id, s.title, s.closes_at, p.user_id, lower(btrim(p.email)) as email, p.full_name
          from public.po_sessions s
          join public.po_slots sl on sl.session_id = s.id
          join public.profiles p
            on lower(btrim(p.contact)) = lower(btrim(sl.booking_contact))
            or lower(btrim(p.email)) = lower(btrim(sl.booking_contact))
         where s.is_active = true
           and s.closes_at > now()
           and s.closes_at <= now() + interval '24 hours'
           and coalesce(btrim(p.email), '') <> ''
    loop
        perform public.enqueue_email(
            'po_closing', r.email,
            'Open PO akan ditutup: ' || r.title,
            'Halo ' || coalesce(nullif(btrim(r.full_name), ''), 'Kak') || E',\n\nOpen PO "' || r.title || '" akan ditutup dalam 24 jam. Segera selesaikan pembayaran DP lewat halaman Cek Tagihan di situs PICIQUW.\n\nSalam,\nPICIQUW',
            'po-closing:' || r.session_id || ':' || r.user_id
        );
        v_count := v_count + 1;
    end loop;

    -- Restock tersedia untuk permintaan yang belum dikabari.
    for r in
        select rr.id, pr.name, coalesce(nullif(lower(btrim(p.email)), ''), lower(btrim(rr.contact))) as email
          from public.restock_requests rr
          join public.products pr on pr.id = rr.product_id
          left join public.profiles p
            on lower(btrim(p.contact)) = lower(btrim(rr.contact))
            or lower(btrim(p.email)) = lower(btrim(rr.contact))
         where rr.notified_at is null
           and pr.is_active is not false
           and pr.is_sold_out is not true
           and coalesce(pr.stock, 0) > 0
           and (
                lower(btrim(rr.contact)) like '%@%'
                or coalesce(btrim(p.email), '') <> ''
           )
    loop
        perform public.enqueue_email(
            'restock_available', r.email,
            'Restock tersedia: ' || r.name,
            'Halo Kak,' || E'\n\nProduk ' || r.name || ' yang kamu tunggu sudah tersedia lagi di Marketplace PICIQUW. Yuk cek sekarang.\n\nSalam,\nPICIQUW',
            'restock:' || r.id
        );
        v_count := v_count + 1;
    end loop;

    return v_count;
end;
$$;
revoke all on function public.enqueue_lifecycle_emails() from public, anon, authenticated;
grant execute on function public.enqueue_lifecycle_emails() to service_role;

notify pgrst, 'reload schema';

select 'fitur lanjutan customer selesai.' as status;
