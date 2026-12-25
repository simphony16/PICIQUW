-- ==================================================
-- PERBAIKAN TEMUAN AUDIT KEAMANAN DESEMBER 2026
-- ==================================================
-- Jalankan setelah supabase/integrasi-tagihan-marketplace-cashflow-admin-girl.sql
-- dan supabase/kesehatan-keamanan-admin.sql.
-- Supabase Dashboard > SQL Editor > New query, tempel file ini, Run.
-- Aman dijalankan berulang.
--
-- Isi:
--   1. po_release_expired_holds hanya bisa dipanggil service_role (cron).
--   2. admin_save_invoice mewajibkan modul orders.
--   3. Policy invoices, products, product_variants mengecek modul admin.
--   4. log_login_failure hanya bisa dipanggil service_role lewat server.
-- ==================================================

-- 1. PELEPASAN SLOT PO HANYA UNTUK CRON (SERVICE ROLE)
revoke all on function public.po_release_expired_holds() from public, anon, authenticated;
grant execute on function public.po_release_expired_holds() to service_role;

-- 2. SIMPAN TAGIHAN WAJIB MODUL ORDERS
create or replace function public.admin_save_invoice(
    p_id   uuid,
    p_data jsonb,
    p_code text default null
)
returns public.invoices
language plpgsql
security definer
set search_path = ''
as $$
declare
    v_patch jsonb := coalesce(p_data, '{}'::jsonb);
    v_id    uuid := p_id;
    v_row   public.invoices;
    v_default_group text := case
        when public.admin_group_scope() in ('girl', 'boy') then public.admin_group_scope()
        else 'girl'
    end;
begin
    if not public.is_admin() then
        raise exception 'Hanya admin dengan sesi 2FA aktif yang boleh menyimpan tagihan.'
            using errcode = '42501';
    end if;
    perform public.admin_require_module('orders');

    if v_id is null and nullif(btrim(coalesce(p_code, '')), '') is not null then
        select i.id into v_id
          from public.invoices i
         where upper(btrim(i.invoice_code)) = upper(btrim(p_code))
         limit 1;
        if v_id is null then
            raise exception 'Tagihan tidak ditemukan.' using errcode = 'P0001';
        end if;
    end if;

    if v_id is null then
        insert into public.invoices (
            invoice_code, customer_name, customer_contact, batch_info, group_type, amount,
            cost_amount, weight_grams, status, created_at, items_desc,
            shopee_link, admin_note, tracking_number, delivery_option, lunas_at,
            late_days, penalty_amount, discount_amount, voucher_code, user_id,
            shipping_status, cancelled_at
        ) values (
            upper(btrim(coalesce(v_patch ->> 'invoice_code', ''))),
            coalesce(v_patch ->> 'customer_name', ''),
            coalesce(v_patch ->> 'customer_contact', ''),
            coalesce(v_patch ->> 'batch_info', ''),
            coalesce(nullif(v_patch ->> 'group_type', ''), v_default_group),
            coalesce((v_patch ->> 'amount')::numeric, 0),
            coalesce((v_patch ->> 'cost_amount')::numeric, 0),
            nullif((v_patch ->> 'weight_grams')::integer, 0),
            coalesce(nullif(v_patch ->> 'status', ''), 'Belum Bayar'),
            coalesce(nullif(v_patch ->> 'created_at', '')::timestamptz, now()),
            coalesce(v_patch ->> 'items_desc', ''),
            coalesce(v_patch ->> 'shopee_link', ''),
            coalesce(v_patch ->> 'admin_note', ''),
            coalesce(v_patch ->> 'tracking_number', ''),
            nullif(v_patch ->> 'delivery_option', ''),
            nullif(v_patch ->> 'lunas_at', '')::timestamptz,
            coalesce((v_patch ->> 'late_days')::integer, 0),
            coalesce((v_patch ->> 'penalty_amount')::numeric, 0),
            coalesce((v_patch ->> 'discount_amount')::numeric, 0),
            coalesce(v_patch ->> 'voucher_code', ''),
            nullif(v_patch ->> 'user_id', '')::uuid,
            coalesce(v_patch ->> 'shipping_status', ''),
            nullif(v_patch ->> 'cancelled_at', '')::timestamptz
        )
        returning * into v_row;

        return v_row;
    end if;

    update public.invoices i
       set invoice_code = upper(btrim(coalesce(nullif(v_patch ->> 'invoice_code', ''), i.invoice_code))),
           customer_name = coalesce(v_patch ->> 'customer_name', i.customer_name),
           customer_contact = coalesce(v_patch ->> 'customer_contact', i.customer_contact),
           batch_info = coalesce(v_patch ->> 'batch_info', i.batch_info),
           group_type = coalesce(nullif(v_patch ->> 'group_type', ''), i.group_type),
           amount = coalesce((v_patch ->> 'amount')::numeric, i.amount),
           cost_amount = case when v_patch ? 'cost_amount'
                              then coalesce((v_patch ->> 'cost_amount')::numeric, 0)
                              else i.cost_amount end,
           weight_grams = case when v_patch ? 'weight_grams'
                               then nullif((v_patch ->> 'weight_grams')::integer, 0)
                               else i.weight_grams end,
           status = coalesce(nullif(v_patch ->> 'status', ''), i.status),
           created_at = coalesce(nullif(v_patch ->> 'created_at', '')::timestamptz, i.created_at),
           items_desc = coalesce(v_patch ->> 'items_desc', i.items_desc),
           shopee_link = coalesce(v_patch ->> 'shopee_link', i.shopee_link),
           admin_note = coalesce(v_patch ->> 'admin_note', i.admin_note),
           tracking_number = coalesce(v_patch ->> 'tracking_number', i.tracking_number),
           delivery_option = case when v_patch ? 'delivery_option'
                                  then nullif(v_patch ->> 'delivery_option', '')
                                  else i.delivery_option end,
           lunas_at = case when v_patch ? 'lunas_at'
                           then nullif(v_patch ->> 'lunas_at', '')::timestamptz
                           else i.lunas_at end,
           late_days = coalesce((v_patch ->> 'late_days')::integer, i.late_days),
           penalty_amount = coalesce((v_patch ->> 'penalty_amount')::numeric, i.penalty_amount),
           discount_amount = coalesce((v_patch ->> 'discount_amount')::numeric, i.discount_amount),
           voucher_code = coalesce(v_patch ->> 'voucher_code', i.voucher_code),
           user_id = case when v_patch ? 'user_id'
                          then nullif(v_patch ->> 'user_id', '')::uuid
                          else i.user_id end,
           shipping_status = coalesce(v_patch ->> 'shipping_status', i.shipping_status),
           packing_photo_url = case when v_patch ? 'packing_photo_url'
                                    then nullif(v_patch ->> 'packing_photo_url', '')
                                    else i.packing_photo_url end,
           cancelled_at = case when v_patch ? 'cancelled_at'
                               then nullif(v_patch ->> 'cancelled_at', '')::timestamptz
                               else i.cancelled_at end
     where i.id = v_id
     returning * into v_row;

    if not found then
        raise exception 'Tagihan tidak ditemukan.' using errcode = 'P0001';
    end if;

    return v_row;
end;
$$;

revoke all on function public.admin_save_invoice(uuid, jsonb, text) from public, anon;
grant execute on function public.admin_save_invoice(uuid, jsonb, text) to authenticated;

-- 3. POLICY INTI IKUT MENGECEK MODUL ADMIN
drop policy if exists "invoices_admin_semua" on public.invoices;
create policy "invoices_admin_semua" on public.invoices
    for all to authenticated
    using (
        (select public.is_admin())
        and public.admin_has_module('orders')
        and (
            public.admin_group_scope() = 'all'
            or group_type = public.admin_group_scope()
        )
    )
    with check (
        (select public.is_admin())
        and public.admin_has_module('orders')
        and (
            public.admin_group_scope() = 'all'
            or group_type = public.admin_group_scope()
        )
    );

drop policy if exists "products_admin_semua" on public.products;
create policy "products_admin_semua" on public.products
    for all to authenticated
    using (
        (select public.is_admin())
        and public.admin_has_module('products')
        and (
            public.admin_group_scope() = 'all'
            or group_type = public.admin_group_scope()
        )
    )
    with check (
        (select public.is_admin())
        and public.admin_has_module('products')
        and (
            public.admin_group_scope() = 'all'
            or group_type = public.admin_group_scope()
        )
    );

drop policy if exists "product_variants_admin_semua" on public.product_variants;
create policy "product_variants_admin_semua" on public.product_variants
    for all to authenticated
    using (
        (select public.is_admin())
        and public.admin_has_module('products')
        and (
            public.admin_group_scope() = 'all'
            or exists (
                select 1 from public.products p
                 where p.id = product_id
                   and p.group_type = public.admin_group_scope()
            )
        )
    )
    with check (
        (select public.is_admin())
        and public.admin_has_module('products')
        and (
            public.admin_group_scope() = 'all'
            or exists (
                select 1 from public.products p
                 where p.id = product_id
                   and p.group_type = public.admin_group_scope()
            )
        )
    );

-- 4. LOG LOGIN GAGAL HANYA DITULIS SERVER DENGAN SERVICE ROLE
revoke all on function public.log_login_failure(text, text) from public, anon, authenticated;
grant execute on function public.log_login_failure(text, text) to service_role;

notify pgrst, 'reload schema';

select 'perbaikan-temuan-audit-desember selesai.' as status;
