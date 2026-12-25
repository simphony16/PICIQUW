-- ==================================================
-- FITUR LENGKAP DESEMBER 2026
-- ==================================================
-- Jalankan setelah supabase/keamanan-tambahan-desember.sql dan
-- supabase/perbaikan-tiket-admin.sql.
-- Supabase Dashboard > SQL Editor > New query, tempel file ini, Run.
-- Aman dijalankan berulang.
--
-- Isi:
--   1. Retensi 2 tahun untuk anonimkan_tagihan_lama + jadwal cron ulang.
--   2. Tautan lacak pesanan bertoken (order_share_links + RPC).
--      File bukti bayar dan foto packing lama dihapus oleh api/_retensi-core.js
--      yang dipanggil dari api/telegram-cron.js.
-- ==================================================


-- ==================================================
-- 1. RETENSI 2 TAHUN
-- ==================================================
create or replace function public.anonimkan_tagihan_lama(p_tahun integer default 2)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
    v_tahun  integer := greatest(1, least(coalesce(p_tahun, 2), 50));
    v_cutoff timestamptz := now() - make_interval(years => v_tahun);
    v_count  integer := 0;
begin
    update public.invoices i
       set customer_name = 'Pembeli (anonim)',
           customer_contact = '',
           items_desc = '[data pribadi dihapus setelah masa retensi]',
           admin_note = '',
           proof_url = null,
           proof_path = null,
           proof_note = null,
           proof_hash = '',
           shopee_link = '',
           packing_photo_url = null,
           tracking_number = '',
           user_id = null,
           anonymized_at = now()
     where i.anonymized_at is null
       and coalesce(i.lunas_at, i.cancelled_at, i.created_at) < v_cutoff;

    get diagnostics v_count = row_count;
    return v_count;
end;
$$;

revoke all on function public.anonimkan_tagihan_lama(integer) from public, anon, authenticated;
grant execute on function public.anonimkan_tagihan_lama(integer) to service_role;

do $$
begin
    if exists (select 1 from pg_extension where extname = 'pg_cron') then
        execute $cron$
            do $inner$
            begin
                if exists (select 1 from cron.job where jobname = 'piciquw-anonimkan-tagihan') then
                    perform cron.unschedule('piciquw-anonimkan-tagihan');
                end if;
                perform cron.schedule(
                    'piciquw-anonimkan-tagihan',
                    '0 3 1 * *',
                    'select public.anonimkan_tagihan_lama(2)'
                );
            end;
            $inner$;
        $cron$;
    end if;
end;
$$;


-- ==================================================
-- 2. TAUTAN LACAK PESANAN BERTTOKEN
-- ==================================================
-- Customer pemilik membuat token acak untuk tagihannya. Siapa pun yang punya
-- tautan /?lacak=TOKEN hanya bisa melihat ringkasan status, tanpa data kontak,
-- bukti bayar, catatan admin, atau akses ke tagihan.
create table if not exists public.order_share_links (
    id           uuid primary key default gen_random_uuid(),
    token        text not null unique,
    invoice_code text not null,
    user_id      uuid not null,
    created_at   timestamptz not null default now(),
    revoked_at   timestamptz
);

create index if not exists order_share_links_invoice_idx
    on public.order_share_links (invoice_code, created_at desc);
create index if not exists order_share_links_user_idx
    on public.order_share_links (user_id, created_at desc);

alter table public.order_share_links enable row level security;
revoke all on public.order_share_links from public, anon, authenticated;
grant select, insert, update, delete on public.order_share_links to service_role;

-- Buat token baru atau kembalikan token aktif yang sudah ada untuk tagihan milik user.
create or replace function public.get_or_create_order_share(p_code text)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
    v_uid      uuid := auth.uid();
    v_code     text := upper(btrim(coalesce(p_code, '')));
    v_inv      public.invoices;
    v_existing text;
    v_token    text;
    v_try      integer := 0;
begin
    if v_uid is null then
        raise exception 'Masuk ke akun dulu untuk membagikan status pesanan.' using errcode = '42501';
    end if;

    select * into v_inv
      from public.invoices i
     where upper(btrim(i.invoice_code)) = v_code
     limit 1;
    if not found then
        raise exception 'Tagihan tidak ditemukan.' using errcode = 'P0001';
    end if;
    if v_inv.user_id is distinct from v_uid then
        raise exception 'Tagihan ini milik akun lain.' using errcode = '42501';
    end if;

    select s.token into v_existing
      from public.order_share_links s
     where s.invoice_code = v_inv.invoice_code
       and s.revoked_at is null
     order by s.created_at desc
     limit 1;
    if v_existing is not null then
        return v_existing;
    end if;

    loop
        v_try := v_try + 1;
        v_token := md5(random()::text || clock_timestamp()::text) || md5(random()::text || clock_timestamp()::text);
        exit when not exists (select 1 from public.order_share_links where token = v_token);
        if v_try >= 5 then
            raise exception 'Gagal membuat tautan. Coba lagi.' using errcode = 'P0001';
        end if;
    end loop;

    insert into public.order_share_links (token, invoice_code, user_id)
    values (v_token, v_inv.invoice_code, v_uid);

    return v_token;
end;
$$;

revoke all on function public.get_or_create_order_share(text) from public, anon;
grant execute on function public.get_or_create_order_share(text) to authenticated;

-- Cabut semua tautan aktif untuk tagihan milik user.
create or replace function public.revoke_order_share(p_code text)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
    v_uid   uuid := auth.uid();
    v_code  text := upper(btrim(coalesce(p_code, '')));
    v_count integer := 0;
begin
    if v_uid is null then
        raise exception 'Masuk ke akun dulu.' using errcode = '42501';
    end if;

    update public.order_share_links s
       set revoked_at = now()
      from public.invoices i
     where s.invoice_code = i.invoice_code
       and upper(btrim(i.invoice_code)) = v_code
       and i.user_id = v_uid
       and s.revoked_at is null;

    get diagnostics v_count = row_count;
    return v_count;
end;
$$;

revoke all on function public.revoke_order_share(text) from public, anon;
grant execute on function public.revoke_order_share(text) to authenticated;

-- Baca status pesanan dari token (publik, tanpa data pribadi).
create or replace function public.get_shared_order(p_token text)
returns table (
    invoice_code    text,
    customer_name   text,
    batch_info      text,
    status          text,
    shipping_status text,
    tracking_number text,
    delivery_option text,
    items_desc      text,
    amount          numeric,
    created_at      timestamptz,
    paid_at         timestamptz,
    lunas_at        timestamptz,
    cancelled_at    timestamptz,
    updated_at      timestamptz
)
language sql
stable
security definer
set search_path = ''
as $$
    select i.invoice_code,
           split_part(coalesce(nullif(btrim(i.customer_name), ''), 'Pembeli'), ' ', 1) as customer_name,
           coalesce(i.batch_info, '') as batch_info,
           i.status,
           coalesce(i.shipping_status, '') as shipping_status,
           case when coalesce(i.shipping_status, '') in ('Dikirim', 'Tiba') or nullif(btrim(i.tracking_number), '') is not null
                then coalesce(i.tracking_number, '') else '' end as tracking_number,
           coalesce(i.delivery_option, '') as delivery_option,
           coalesce(i.items_desc, '') as items_desc,
           i.amount,
           i.created_at,
           i.paid_at_server as paid_at,
           i.lunas_at,
           i.cancelled_at,
           greatest(
               i.created_at,
               coalesce(i.paid_at_server, i.created_at),
               coalesce(i.lunas_at, i.created_at),
               coalesce(i.cancelled_at, i.created_at)
           ) as updated_at
      from public.order_share_links s
      join public.invoices i on i.invoice_code = s.invoice_code
     where s.token = btrim(coalesce(p_token, ''))
       and s.revoked_at is null
     limit 1;
$$;

revoke all on function public.get_shared_order(text) from public;
grant execute on function public.get_shared_order(text) to anon, authenticated;


notify pgrst, 'reload schema';

select 'fitur-lengkap-desember selesai.' as status;
