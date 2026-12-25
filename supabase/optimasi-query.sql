-- ==================================================
-- OPTIMASI QUERY DAN REKAP DASHBOARD
-- ==================================================
-- Jalankan setelah supabase/keamanan-lanjutan.sql.
-- Supabase Dashboard > SQL Editor > New query, tempel file ini, Run.
-- Aman dijalankan berulang.
--
-- Isi:
--   1. Index untuk kode, status, dan tanggal tagihan.
--   2. RPC dashboard_summary() untuk omzet, pesanan, dan produk terlaris.
-- ==================================================


-- ==================================================
-- 1. INDEX
-- ==================================================
-- Pencarian tagihan selalu memakai upper(btrim(invoice_code)), jadi index dibuat
-- pada bentuk yang sama supaya dipakai database.

create index if not exists invoices_code_norm_idx
    on public.invoices (upper(btrim(invoice_code)));

create index if not exists invoices_status_created_idx
    on public.invoices (status, created_at desc);

create index if not exists invoices_created_idx
    on public.invoices (created_at desc);

-- Index pada tanggal bayar. date_trunc tidak boleh dipakai di index karena
-- fungsinya STABLE, bukan IMMUTABLE. Jadi index dibuat pada tanggal aslinya,
-- dan query memakai filter rentang (>= awal bulan).
create index if not exists invoices_paid_at_idx
    on public.invoices (coalesce(paid_at_server, lunas_at, created_at))
    where status = 'Lunas';

create index if not exists invoices_name_norm_idx
    on public.invoices (lower(btrim(customer_name)));

create index if not exists invoices_contact_norm_idx
    on public.invoices (lower(btrim(customer_contact)));

create index if not exists invoices_batch_info_idx
    on public.invoices (batch_info, created_at desc);

create index if not exists po_slots_status_idx
    on public.po_slots (status, hold_until);

create index if not exists products_sold_count_idx
    on public.products (sold_count desc);

create index if not exists audit_log_table_time_idx
    on public.audit_log (table_name, created_at desc);


-- ==================================================
-- 2. REKAP DASHBOARD DI DATABASE
-- ==================================================
-- Omzet, pesanan bulan ini, tagihan menunggu, stok tipis, 6 bulan terakhir,
-- dan 5 produk terlaris dihitung di database. Browser hanya menerima angkanya.

create or replace function public.dashboard_summary()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
    v_start    timestamptz := date_trunc('month', now()) - interval '5 months';
    v_revenue  numeric := 0;
    v_orders   integer := 0;
    v_pending  integer := 0;
    v_lowstock integer := 0;
    v_months   jsonb := '[]'::jsonb;
    v_top      jsonb := '[]'::jsonb;
begin
    if not public.is_admin() then
        raise exception 'Hanya admin yang boleh membaca ringkasan dashboard.' using errcode = '42501';
    end if;

    select coalesce(sum(greatest(0, round(coalesce(amount, 0))) + coalesce(penalty_amount, 0)), 0)
      into v_revenue
      from public.invoices
     where status = 'Lunas'
       and coalesce(paid_at_server, lunas_at, created_at) >= date_trunc('month', now())
       and coalesce(paid_at_server, lunas_at, created_at) < date_trunc('month', now()) + interval '1 month';

    select count(*) into v_orders
      from public.invoices
     where batch_info = 'Marketplace'
       and created_at >= date_trunc('month', now())
       and created_at < date_trunc('month', now()) + interval '1 month';

    select count(*) into v_pending
      from public.invoices
     where status = 'Menunggu Verifikasi';

    select count(*) into v_lowstock
      from public.products
     where is_active is not false
       and coalesce(stock, 0) < 3;

    with span as (
        select generate_series(v_start, date_trunc('month', now()), interval '1 month') as start_at
    ),
    paid as (
        select date_trunc('month', coalesce(paid_at_server, lunas_at, created_at)) as m,
               sum(greatest(0, round(coalesce(amount, 0))) + coalesce(penalty_amount, 0)) as omzet,
               count(*) as lunas
          from public.invoices
         where status = 'Lunas'
           and coalesce(paid_at_server, lunas_at, created_at) >= v_start
         group by 1
    ),
    made as (
        select date_trunc('month', created_at) as m, count(*) as pesanan
          from public.invoices
         where created_at >= v_start
         group by 1
    )
    select coalesce(jsonb_agg(
             jsonb_build_object(
                 'key', to_char(s.start_at, 'YYYY') || '-' || (extract(month from s.start_at)::int - 1),
                 'omzet', coalesce(p.omzet, 0),
                 'lunas', coalesce(p.lunas, 0),
                 'pesanan', coalesce(mk.pesanan, 0)
             ) order by s.start_at
           ), '[]'::jsonb)
      into v_months
      from span s
      left join paid p on p.m = s.start_at
      left join made mk on mk.m = s.start_at;

    select coalesce(jsonb_agg(
               jsonb_build_object(
                   'id', t.id,
                   'name', t.name,
                   'sold_count', t.sold_count,
                   'stock', t.stock
               ) order by t.sold_count desc
           ), '[]'::jsonb)
      into v_top
      from (
          select id, name, sold_count, stock
            from public.products
           order by sold_count desc nulls last
           limit 5
      ) t;

    return jsonb_build_object(
        'revenue_month', v_revenue,
        'orders_month', v_orders,
        'pending', v_pending,
        'lowstock', v_lowstock,
        'months', v_months,
        'top_products', v_top
    );
end;
$$;

revoke all on function public.dashboard_summary() from public, anon;
grant execute on function public.dashboard_summary() to authenticated;


-- ==================================================
-- 3. PEMERIKSAAN
-- ==================================================
--   select indexname from pg_indexes
--    where schemaname = 'public' and tablename = 'invoices' order by indexname;
--   select public.dashboard_summary();
