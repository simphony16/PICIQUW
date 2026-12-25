-- ==================================================
-- INTEGRASI TAGIHAN & MARKETPLACE KE CASHFLOW,
-- GRUP TAGIHAN, DAN ADMIN GIRL GROUP
-- ==================================================
-- Jalankan setelah supabase/setup.sql, supabase/keamanan-admin-mfa.sql,
-- supabase/keamanan-tambahan-desember.sql, supabase/keamanan-kode-tagihan.sql,
-- dan supabase/cashflow-grup-admin.sql.
-- Supabase Dashboard > SQL Editor > New query, tempel file ini, Run.
-- Aman dijalankan berulang.
--
-- Isi:
--   1. invoices.group_type: setiap tagihan tercatat Girl Group atau Boy Group.
--   2. Peran admin 'admin_girl' di samping 'admin_boy'.
--   3. Tagihan Lunas (customer dan marketplace) masuk otomatis ke cashflow_entries.
--   4. Tagihan lama yang sudah Lunas ikut diisi ke cashflow (backfill).
--   5. Pembatasan grup untuk admin Girl Group dan Boy Group di produk dan tagihan.
-- ==================================================

-- ==================================================
-- 1. GRUP TAGIHAN
-- ==================================================
alter table public.invoices add column if not exists group_type text not null default 'girl';
alter table public.invoices add column if not exists cancelled_at timestamptz;
alter table public.invoices add column if not exists paid_at_server timestamptz;

-- Tagihan lama yang jelas Boy Group (dari produk marketplace atau teks batch/item).
update public.invoices i
   set group_type = 'boy'
 where i.group_type is distinct from 'boy'
   and (
       lower(coalesce(i.batch_info, '')) like '%boy%'
       or lower(coalesce(i.items_desc, '')) like '%boy%'
       or upper(coalesce(i.batch_info, '') || ' ' || coalesce(i.items_desc, ''))
          ~ '(CORTIS|LNGSHOT|ENHYPEN|TXT)'
       or exists (
           select 1
             from public.order_items oi
             join public.products p on p.id = oi.product_id
            where oi.invoice_code = i.invoice_code
            group by oi.invoice_code
           having bool_and(p.group_type = 'boy')
       )
   );

alter table public.invoices drop constraint if exists invoices_group_type_check;
alter table public.invoices add constraint invoices_group_type_check
    check (group_type in ('girl', 'boy')) not valid;

create index if not exists invoices_group_type_idx
    on public.invoices (group_type, created_at desc);

-- ==================================================
-- 2. PERAN ADMIN: TAMBAH 'admin_girl'
-- ==================================================
-- 'admin'       : akses penuh ke Girl Group dan Boy Group.
-- 'admin_girl'  : admin Girl Group, hanya produk dan tagihan/cashflow Girl Group.
-- 'admin_boy'   : admin Boy Group, hanya produk dan tagihan/cashflow Boy Group.
-- 'packer'      : hanya boleh membaca.
alter table public.admins drop constraint if exists admins_role_valid;
alter table public.admins add constraint admins_role_valid
    check (role in ('admin', 'packer', 'admin_girl', 'admin_boy')) not valid;

create or replace function public.is_girl_group_admin()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
    select public.is_admin()
       and lower(coalesce(auth.jwt() ->> 'email', '')) <> 'jcehyungf@gmail.com'
       and coalesce(public.admin_role(), '') = 'admin_girl';
$$;

revoke all on function public.is_girl_group_admin() from public, anon;
grant execute on function public.is_girl_group_admin() to authenticated;

create or replace function public.is_boy_group_admin()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
    select public.is_admin()
       and lower(coalesce(auth.jwt() ->> 'email', '')) <> 'jcehyungf@gmail.com'
       and coalesce(public.admin_role(), '') = 'admin_boy';
$$;

revoke all on function public.is_boy_group_admin() from public, anon;
grant execute on function public.is_boy_group_admin() to authenticated;

-- Cakupan grup admin yang sedang login. Owner dan admin penuh = 'all',
-- admin Girl Group = 'girl', admin Boy Group = 'boy', bukan admin = ''.
create or replace function public.admin_group_scope()
returns text
language sql
stable
security definer
set search_path = ''
as $$
    select case
        when not public.is_admin() then ''
        when lower(coalesce(auth.jwt() ->> 'email', '')) = 'jcehyungf@gmail.com' then 'all'
        when coalesce(public.admin_role(), 'admin') = 'admin_girl' then 'girl'
        when coalesce(public.admin_role(), 'admin') = 'admin_boy' then 'boy'
        else 'all'
    end;
$$;

revoke all on function public.admin_group_scope() from public, anon;
grant execute on function public.admin_group_scope() to authenticated;

-- ==================================================
-- 3. PENJAGA TULIS PRODUK & VARIAN UNTUK DUA ADMIN GRUP
-- ==================================================
create or replace function public.guard_product_group_scope()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
    v_scope text := public.admin_group_scope();
    v_role  text;
begin
    if v_scope not in ('girl', 'boy') then
        if tg_op = 'DELETE' then
            return old;
        end if;
        return new;
    end if;

    v_role := case when v_scope = 'boy' then 'Admin Boy Group' else 'Admin Girl Group' end;

    if tg_op = 'DELETE' then
        if old.group_type is distinct from v_scope then
            raise exception '% hanya bisa mengelola produk %.', v_role,
                case when v_scope = 'boy' then 'Boy Group' else 'Girl Group' end
                using errcode = '42501';
        end if;
        return old;
    end if;

    if new.group_type is distinct from v_scope
       or (tg_op = 'UPDATE' and old.group_type is distinct from v_scope) then
        raise exception '% hanya bisa menambah atau mengelola produk %.', v_role,
            case when v_scope = 'boy' then 'Boy Group' else 'Girl Group' end
            using errcode = '42501';
    end if;

    return new;
end;
$$;

drop trigger if exists trg_guard_product_group_scope on public.products;
create trigger trg_guard_product_group_scope
    before insert or update or delete on public.products
    for each row execute function public.guard_product_group_scope();

create or replace function public.guard_variant_group_scope()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
    v_scope text := public.admin_group_scope();
    v_role  text;
    v_group text;
begin
    if v_scope not in ('girl', 'boy') then
        if tg_op = 'DELETE' then
            return old;
        end if;
        return new;
    end if;

    v_role := case when v_scope = 'boy' then 'Admin Boy Group' else 'Admin Girl Group' end;

    select p.group_type into v_group
      from public.products p
     where p.id = coalesce(case when tg_op = 'DELETE' then old.product_id else new.product_id end, '00000000-0000-0000-0000-000000000000'::uuid);

    if coalesce(v_group, '') <> v_scope then
        raise exception '% hanya bisa mengelola varian produk %.', v_role,
            case when v_scope = 'boy' then 'Boy Group' else 'Girl Group' end
            using errcode = '42501';
    end if;

    if tg_op = 'DELETE' then
        return old;
    end if;
    return new;
end;
$$;

drop trigger if exists trg_guard_variant_group_scope on public.product_variants;
create trigger trg_guard_variant_group_scope
    before insert or update or delete on public.product_variants
    for each row execute function public.guard_variant_group_scope();

-- ==================================================
-- 4. TAGIHAN: RLS & PENJAGA GRUP
-- ==================================================
-- Owner dan admin penuh melihat semua tagihan.
-- Admin Girl Group hanya tagihan Girl Group, Admin Boy Group hanya tagihan Boy Group.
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

create or replace function public.guard_invoice_group_scope()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
    v_scope text := public.admin_group_scope();
    v_role  text;
begin
    if v_scope not in ('girl', 'boy') then
        if tg_op = 'DELETE' then
            return old;
        end if;
        return new;
    end if;

    v_role := case when v_scope = 'boy' then 'Admin Boy Group' else 'Admin Girl Group' end;

    if tg_op = 'DELETE' then
        if old.group_type is distinct from v_scope then
            raise exception '% hanya bisa mengelola tagihan %.', v_role,
                case when v_scope = 'boy' then 'Boy Group' else 'Girl Group' end
                using errcode = '42501';
        end if;
        return old;
    end if;

    if new.group_type is distinct from v_scope
       or (tg_op = 'UPDATE' and old.group_type is distinct from v_scope) then
        raise exception '% hanya bisa mengelola tagihan %.', v_role,
            case when v_scope = 'boy' then 'Boy Group' else 'Girl Group' end
            using errcode = '42501';
    end if;

    return new;
end;
$$;

drop trigger if exists trg_guard_invoice_group_scope on public.invoices;
create trigger trg_guard_invoice_group_scope
    before insert or update or delete on public.invoices
    for each row execute function public.guard_invoice_group_scope();

-- ==================================================
-- 5. SIMPAN TAGIHAN: DUKUNG group_type
-- ==================================================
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

-- ==================================================
-- 6. MARKETPLACE: TAGIHAN IKUT GRUP PRODUK
-- ==================================================
create or replace function public.create_marketplace_order(
    p_items         jsonb,          -- [{"product_id": "<uuid>", "qty": 2}]
    p_customer_name text,
    p_contact       text,
    p_note          text,
    p_voucher_code  text default null
)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
    v_key        text := public.request_client_key();
    v_recent     integer;
    v_item       jsonb;
    v_item_count integer := 0;
    v_product    public.products;
    v_variant    public.product_variants;
    v_variant_id uuid;
    v_price      numeric;
    v_item_name  text;
    v_ordered    jsonb := '[]'::jsonb;
    v_qty        integer;
    v_total      numeric := 0;
    v_desc       text := '';
    v_name       text := left(btrim(coalesce(p_customer_name, '')), 80);
    v_contact    text := left(btrim(coalesce(p_contact, '')), 80);
    v_note       text := left(btrim(coalesce(p_note, '')), 200);
    v_user       uuid := auth.uid();   -- akun customer yang sedang login
    v_voucher    public.vouchers;
    v_voucher_code text := upper(left(btrim(coalesce(p_voucher_code, '')), 32));
    v_discount   numeric := 0;
    v_group      text := '';
    v_item_group text;
    v_code       text;
    v_try        integer := 0;
begin
    if v_name = '' then
        raise exception 'Nama pemesan wajib diisi.' using errcode = 'P0001';
    end if;

    if v_contact = '' then
        raise exception 'Kontak LINE/WhatsApp wajib diisi supaya admin bisa menghubungimu.' using errcode = 'P0001';
    end if;

    -- Pesanan harus terikat ke akun customer supaya bisa dipantau di halaman Pesanan Saya.
    if v_user is null then
        raise exception 'Masuk atau daftar akun customer dulu supaya pesananmu bisa dipantau.' using errcode = 'P0001';
    end if;

    -- Maks 5 pesanan per IP per jam, supaya tidak ada yang membanjiri tabel tagihan.
    select count(*) into v_recent
      from public.order_requests r
     where r.client_key = v_key
       and r.created_at > now() - interval '1 hour';

    if v_recent >= 5 then
        raise exception 'Terlalu banyak pesanan dari jaringan ini. Coba lagi beberapa saat lagi.'
            using errcode = 'P0001';
    end if;

    if p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then
        raise exception 'Keranjang pesanan kosong.' using errcode = 'P0001';
    end if;

    for v_item in select * from jsonb_array_elements(p_items) loop
        v_item_count := v_item_count + 1;
        if v_item_count > 10 then
            raise exception 'Maksimal 10 jenis produk per pesanan.' using errcode = 'P0001';
        end if;

        if (v_item ->> 'product_id') !~ '^[0-9a-fA-F-]{36}$' then
            raise exception 'Data pesanan tidak valid.' using errcode = 'P0001';
        end if;

        v_qty := greatest(1, least(99, coalesce((v_item ->> 'qty')::integer, 1)));
        v_variant_id := null;

        select * into v_product
          from public.products p
         where p.id = (v_item ->> 'product_id')::uuid
           and p.is_active
         for update;

        if not found then
            raise exception 'Ada produk yang sudah tidak tersedia. Muat ulang halaman lalu coba lagi.'
                using errcode = 'P0001';
        end if;

        -- Satu tagihan marketplace hanya untuk satu grup.
        v_item_group := case when v_product.group_type = 'boy' then 'boy' else 'girl' end;
        if v_group = '' then
            v_group := v_item_group;
        elsif v_group <> v_item_group then
            raise exception 'Keranjang berisi produk Girl Group dan Boy Group. Buat pesanan terpisah untuk tiap grup.'
                using errcode = 'P0001';
        end if;

        if v_product.is_sold_out then
            raise exception 'Stok "%" sudah habis (sold out).', v_product.name
                using errcode = 'P0001';
        end if;

        if coalesce(btrim(v_item ->> 'variant_id'), '') <> '' then
            if (v_item ->> 'variant_id') !~ '^[0-9a-fA-F-]{36}$' then
                raise exception 'Data varian tidak valid.' using errcode = 'P0001';
            end if;

            select * into v_variant
              from public.product_variants v
             where v.id = (v_item ->> 'variant_id')::uuid
               and v.product_id = v_product.id
               and v.is_active
             for update;

            if not found then
                raise exception 'Varian "%" sudah tidak tersedia. Muat ulang halaman lalu coba lagi.', v_product.name
                    using errcode = 'P0001';
            end if;

            if v_variant.stock < v_qty then
                raise exception 'Stok varian "%" tinggal % buah.', v_variant.name, v_variant.stock
                    using errcode = 'P0001';
            end if;

            -- Stok varian berkurang; trigger trg_variants_sync_product otomatis
            -- menjumlahkan ulang stok & harga produk induknya.
            update public.product_variants v
               set stock = v.stock - v_qty
             where v.id = v_variant.id;

            v_variant_id := v_variant.id;
            v_price      := v_variant.price;
            v_item_name  := v_product.name || ' - ' || v_variant.name;
        else
            -- Produk bervarian wajib dipesan dengan varian yang jelas, supaya
            -- stok yang dikurangi tidak salah varian.
            if exists (
                select 1 from public.product_variants v
                 where v.product_id = v_product.id and v.is_active
            ) then
                raise exception 'Pilih varian "%" dulu sebelum memesan.', v_product.name
                    using errcode = 'P0001';
            end if;

            if v_product.stock < v_qty then
                raise exception 'Stok "%" tinggal % buah.', v_product.name, v_product.stock
                    using errcode = 'P0001';
            end if;

            update public.products p
               set stock = p.stock - v_qty
             where p.id = v_product.id;

            v_variant_id := null;   -- penting: jangan bawa varian dari item sebelumnya
            v_price     := v_product.price;
            v_item_name := v_product.name;
        end if;

        update public.products p
           set sold_count = p.sold_count + v_qty      -- "terjual" naik otomatis di baris rekomendasi
         where p.id = v_product.id;

        v_total := v_total + (v_price * v_qty);
        v_desc := v_desc || case when v_desc = '' then '' else E'\n' end
                  || v_item_name || ' x' || v_qty;

        -- Disimpan terstruktur supaya stok bisa dikembalikan saat pesanan dibatalkan.
        v_ordered := v_ordered || jsonb_build_object(
            'product_id', v_product.id,
            'variant_id', v_variant_id,
            'item_name',  v_item_name,
            'unit_price', v_price,
            'qty',        v_qty
        );
    end loop;

    v_desc := v_desc || E'\nKontak: ' || v_contact;
    if v_note <> '' then
        v_desc := v_desc || E'\nCatatan pembeli: ' || v_note;
    end if;

    -- Voucher dihitung dari total di server, bukan dari angka yang dikirim browser.
    if v_voucher_code <> '' then
        select * into v_voucher from public.vouchers v where v.code = v_voucher_code for update;

        if not found or v_voucher.is_active is not true then
            raise exception 'Kode voucher tidak valid atau sudah tidak aktif.' using errcode = 'P0001';
        end if;

        if v_voucher.expires_at is not null and v_voucher.expires_at < now() then
            raise exception 'Kode voucher sudah kedaluwarsa.' using errcode = 'P0001';
        end if;

        if v_voucher.max_uses is not null and v_voucher.used_count >= v_voucher.max_uses then
            raise exception 'Kuota voucher ini sudah habis dipakai.' using errcode = 'P0001';
        end if;

        if v_total < coalesce(v_voucher.min_total, 0) then
            raise exception 'Voucher ini butuh pembelian minimal Rp %.', to_char(v_voucher.min_total, 'FM999G999G999')
                using errcode = 'P0001';
        end if;

        v_discount := case when v_voucher.kind = 'percent'
                           then round(v_total * v_voucher.value / 100.0)
                           else v_voucher.value end;
        v_discount := least(v_total, greatest(0, v_discount));
        v_total := v_total - v_discount;

        update public.vouchers v set used_count = v.used_count + 1 where v.code = v_voucher.code;
        v_desc := v_desc || E'\nVoucher ' || v_voucher.code || ': -Rp ' || v_discount;
    end if;

    -- Kode tagihan unik untuk pesanan marketplace: PCQ-MKT-XXXX-XXXX-XXXX-XXXX (64 bit)
    loop
        v_try := v_try + 1;
        v_code := public.generate_invoice_code('PCQ-MKT-');
        exit when not exists (select 1 from public.invoices i where i.invoice_code = v_code);
        if v_try >= 5 then
            raise exception 'Gagal membuat kode tagihan. Coba lagi.' using errcode = 'P0001';
        end if;
    end loop;

    insert into public.invoices (
        invoice_code, customer_name, batch_info, group_type, amount, status,
        items_desc, discount_amount, voucher_code, user_id, customer_contact
    )
    values (
        v_code, v_name, 'Marketplace', coalesce(nullif(v_group, ''), 'girl'), v_total,
        'Belum Bayar', v_desc, v_discount,
        case when v_discount > 0 then v_voucher_code else '' end, v_user, v_contact
    );

    insert into public.order_items (invoice_code, product_id, variant_id, item_name, unit_price, qty)
    select v_code,
           nullif(x ->> 'product_id', '')::uuid,
           nullif(x ->> 'variant_id', '')::uuid,
           coalesce(x ->> 'item_name', ''),
           coalesce((x ->> 'unit_price')::numeric, 0),
           coalesce((x ->> 'qty')::integer, 1)
      from jsonb_array_elements(v_ordered) x;

    insert into public.order_requests (client_key, invoice_code) values (v_key, v_code);
    delete from public.order_requests d where d.created_at < now() - interval '7 days';

    return v_code;
end;
$$;

-- ==================================================
-- 7. CASHFLOW: SUMBER OTOMATIS DARI TAGIHAN & MARKETPLACE
-- ==================================================
alter table public.cashflow_entries add column if not exists source_type text;
alter table public.cashflow_entries add column if not exists source_id uuid;
alter table public.cashflow_entries add column if not exists source_code text not null default '';

alter table public.cashflow_entries drop constraint if exists cashflow_entries_source_type_check;
alter table public.cashflow_entries add constraint cashflow_entries_source_type_check
    check (source_type is null or source_type in ('invoice')) not valid;

create unique index if not exists cashflow_entries_source_unique
    on public.cashflow_entries (source_type, source_id)
    where source_type is not null;

create index if not exists cashflow_entries_source_code_idx
    on public.cashflow_entries (source_code);

create or replace function public.sync_invoice_cashflow()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
    v_amount        numeric;
    v_is_marketplace boolean;
    v_category      text;
    v_description   text;
    v_group         text;
    v_date          date;
begin
    if tg_op = 'DELETE' then
        delete from public.cashflow_entries
         where source_type = 'invoice' and source_id = old.id;
        return old;
    end if;

    if new.status <> 'Lunas' or new.cancelled_at is not null then
        delete from public.cashflow_entries
         where source_type = 'invoice' and source_id = new.id;
        return new;
    end if;

    -- Nominal yang benar-benar masuk: tagihan awal (sudah dipotong voucher) + denda.
    v_amount := round(coalesce(new.amount, 0) + coalesce(new.penalty_amount, 0));
    if v_amount <= 0 or v_amount > 500000000000 then
        delete from public.cashflow_entries
         where source_type = 'invoice' and source_id = new.id;
        return new;
    end if;

    v_is_marketplace := upper(coalesce(new.invoice_code, '')) like 'PCQ-MKT-%'
        or lower(btrim(coalesce(new.batch_info, ''))) = 'marketplace';
    v_category := case when v_is_marketplace then 'Penjualan Marketplace' else 'Tagihan Customer' end;
    v_description := case when v_is_marketplace then 'Penjualan Marketplace ' else 'Tagihan ' end
        || new.invoice_code || ' - ' || coalesce(nullif(btrim(new.customer_name), ''), 'Tanpa nama');
    v_group := case when new.group_type = 'boy' then 'boy' else 'girl' end;
    v_date := (coalesce(new.lunas_at, new.paid_at_server, new.created_at, now()) at time zone 'Asia/Jakarta')::date;

    insert into public.cashflow_entries (
        group_type, entry_date, kind, category, description, amount,
        created_by, source_type, source_id, source_code
    ) values (
        v_group, v_date, 'masuk', v_category, v_description, v_amount,
        'Sistem', 'invoice', new.id, new.invoice_code
    )
    on conflict (source_type, source_id) where source_type is not null do update set
        group_type = excluded.group_type,
        entry_date = excluded.entry_date,
        kind = excluded.kind,
        category = excluded.category,
        description = excluded.description,
        amount = excluded.amount,
        source_code = excluded.source_code,
        updated_at = now();

    return new;
end;
$$;

revoke all on function public.sync_invoice_cashflow() from public, anon, authenticated;

drop trigger if exists trg_sync_invoice_cashflow on public.invoices;
create trigger trg_sync_invoice_cashflow
    after insert or update or delete on public.invoices
    for each row execute function public.sync_invoice_cashflow();

-- ==================================================
-- 8. BACKFILL TAGIHAN LAMA YANG SUDAH LUNAS
-- ==================================================
insert into public.cashflow_entries (
    group_type, entry_date, kind, category, description, amount,
    created_by, source_type, source_id, source_code
)
select
    case when i.group_type = 'boy' then 'boy' else 'girl' end,
    (coalesce(i.lunas_at, i.paid_at_server, i.created_at, now()) at time zone 'Asia/Jakarta')::date,
    'masuk',
    case
        when upper(coalesce(i.invoice_code, '')) like 'PCQ-MKT-%'
             or lower(btrim(coalesce(i.batch_info, ''))) = 'marketplace'
        then 'Penjualan Marketplace'
        else 'Tagihan Customer'
    end,
    case
        when upper(coalesce(i.invoice_code, '')) like 'PCQ-MKT-%'
             or lower(btrim(coalesce(i.batch_info, ''))) = 'marketplace'
        then 'Penjualan Marketplace '
        else 'Tagihan '
    end || i.invoice_code || ' - ' || coalesce(nullif(btrim(i.customer_name), ''), 'Tanpa nama'),
    round(coalesce(i.amount, 0) + coalesce(i.penalty_amount, 0)),
    'Sistem',
    'invoice',
    i.id,
    i.invoice_code
  from public.invoices i
 where i.status = 'Lunas'
   and i.cancelled_at is null
   and round(coalesce(i.amount, 0) + coalesce(i.penalty_amount, 0)) > 0
   and round(coalesce(i.amount, 0) + coalesce(i.penalty_amount, 0)) <= 500000000000
on conflict (source_type, source_id) where source_type is not null do update set
    group_type = excluded.group_type,
    entry_date = excluded.entry_date,
    kind = excluded.kind,
    category = excluded.category,
    description = excluded.description,
    amount = excluded.amount,
    source_code = excluded.source_code,
    updated_at = now();

-- Hapus catatan otomatis yang tagihannya sudah tidak Lunas atau sudah dihapus.
delete from public.cashflow_entries c
 where c.source_type = 'invoice'
   and not exists (
       select 1 from public.invoices i
        where i.id = c.source_id
          and i.status = 'Lunas'
          and i.cancelled_at is null
   );

-- ==================================================
-- 9. PEMERIKSAAN
-- ==================================================
-- select group_type, count(*) from public.invoices group by group_type;
-- select email, role from public.admins order by created_at;
-- select group_type, category, count(*), sum(amount)
--   from public.cashflow_entries group by 1, 2 order by 1, 2;
