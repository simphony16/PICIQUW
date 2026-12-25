-- ==================================================
-- PENGUATAN KODE TAGIHAN PICIQUW
-- ==================================================
-- Jalankan setelah supabase/setup.sql dan supabase/keamanan-data.sql.
-- Supabase Dashboard > SQL Editor > New query, tempel file ini, Run.
-- Aman dijalankan berulang.
--
-- Isi:
--   1. Semua RPC pencarian tagihan mencatat percobaan kode yang gagal.
--   2. Kode tagihan baru memakai 16 digit hex (64 bit); format lama tetap bisa dicari.
--   3. Aksi tulis (ubah opsi kirim, kirim bukti bayar) wajib pemilik akun yang login
--      atau kontak pemesan yang cocok untuk tagihan tamu.
--   4. get_customer_invoice tidak mengirim catatan admin dan bukti bayar tanpa
--      login pemilik atau verifikasi kontak.
-- ==================================================


-- 1. Pembuat kode tagihan acak 64 bit.
create or replace function public.generate_invoice_code(p_prefix text)
returns text
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
    v_hex text := replace(gen_random_uuid()::text, '-', '');
begin
    return left(btrim(coalesce(p_prefix, '')), 12)
        || upper(substr(v_hex, 1, 4)) || '-'
        || upper(substr(v_hex, 5, 4)) || '-'
        || upper(substr(v_hex, 9, 4)) || '-'
        || upper(substr(v_hex, 13, 4));
end;
$$;

revoke all on function public.generate_invoice_code(text) from public, anon, authenticated;


-- 2. Tagihan marketplace dan manual memakai kode baru.
drop function if exists public.create_marketplace_order(jsonb, text, text, text);
drop function if exists public.create_marketplace_order(jsonb, text, text, text, text);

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
            v_item_name  := v_product.name || ' — ' || v_variant.name;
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

    insert into public.invoices (invoice_code, customer_name, batch_info, amount, status, items_desc, discount_amount, voucher_code, user_id, customer_contact)
    values (v_code, v_name, 'Marketplace', v_total, 'Belum Bayar', v_desc, v_discount, case when v_discount > 0 then v_voucher_code else '' end, v_user, v_contact);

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


drop function if exists public.create_manual_invoice(text, text, text, numeric, text, boolean);
drop function if exists public.create_manual_invoice(text, text, text, numeric, text, boolean, text);

create or replace function public.create_manual_invoice(
    p_customer_name  text,
    p_batch_info     text,
    p_items_desc     text,
    p_amount         numeric,
    p_admin_note     text default '',
    p_customer_email text default null
)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
    v_name   text := left(btrim(coalesce(p_customer_name, '')), 80);
    v_batch  text := left(btrim(coalesce(p_batch_info, '')), 80);
    v_desc   text := left(btrim(coalesce(p_items_desc, '')), 500);
    v_note   text := left(btrim(coalesce(p_admin_note, '')), 300);
    v_amount numeric := greatest(0, round(coalesce(p_amount, 0)));
    v_user   uuid;
    v_try    integer := 0;
    v_code   text;
begin
    if not public.is_admin() then
        raise exception 'Hanya admin yang boleh membuat tagihan manual.' using errcode = 'P0001';
    end if;

    if v_name = '' then
        raise exception 'Nama customer wajib diisi.' using errcode = 'P0001';
    end if;

    if v_amount <= 0 then
        raise exception 'Nominal tagihan harus lebih dari 0.' using errcode = 'P0001';
    end if;

    loop
        v_try := v_try + 1;
        v_code := public.generate_invoice_code('PCQ-MAN-');
        exit when not exists (select 1 from public.invoices i where i.invoice_code = v_code);
        if v_try >= 5 then
            raise exception 'Gagal membuat kode tagihan. Coba lagi.' using errcode = 'P0001';
        end if;
    end loop;

    -- Kalau email customer diisi, tagihan diikat ke akun tersebut.
    if coalesce(btrim(p_customer_email), '') <> '' then
        select p.user_id into v_user
          from public.profiles p
         where lower(p.email) = lower(btrim(p_customer_email))
         limit 1;

        if v_user is null then
            raise exception 'Akun customer dengan email % tidak ditemukan.', btrim(p_customer_email)
                using errcode = 'P0001';
        end if;
    end if;

    insert into public.invoices (invoice_code, customer_name, batch_info, amount, status, items_desc, admin_note, user_id)
    values (v_code, v_name, coalesce(nullif(v_batch, ''), 'Manual'), v_amount, 'Belum Bayar', v_desc, v_note, v_user);

    insert into public.audit_log (actor_email, table_name, action, row_id, summary)
    values (coalesce(auth.jwt() ->> 'email', 'admin'), 'invoices', 'insert', v_code, 'Tagihan manual dibuat');

    return v_code;
end;
$$;

revoke all on function public.create_manual_invoice(text, text, text, numeric, text, text) from public, anon;
grant execute on function public.create_manual_invoice(text, text, text, numeric, text, text) to authenticated;


-- 3. Baca tagihan: data sensitif hanya untuk pihak terverifikasi.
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

    -- Catatan admin dan bukti bayar hanya untuk admin, pemilik akun yang login,
    -- atau tamu yang kontak pemesannya cocok.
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


-- 4. Ubah opsi pengiriman: catat miss dan wajib pemilik atau kontak.
drop function if exists public.set_customer_delivery_option(text, text);
drop function if exists public.set_customer_delivery_option(text, text, text);

create or replace function public.set_customer_delivery_option(
    p_code    text,
    p_option  text,
    p_contact text default null
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
    v_code    text := upper(btrim(coalesce(p_code, '')));
    v_contact text := lower(btrim(coalesce(p_contact, '')));
    v_inv     public.invoices;
begin
    perform public.check_lookup_throttle();

    if p_option is null or p_option not in ('co_shopee', 'ditimbun') then
        raise exception 'Opsi barang tidak valid.' using errcode = 'P0001';
    end if;

    select * into v_inv from public.invoices i where upper(btrim(i.invoice_code)) = v_code limit 1;

    if not found then
        insert into public.invoice_lookup_misses (client_key) values (public.request_client_key());
        delete from public.invoice_lookup_misses d where d.created_at < now() - interval '1 day';
        raise exception 'Tagihan tidak ditemukan.' using errcode = 'P0001';
    end if;

    if v_inv.status = 'Lunas' then
        raise exception 'Tagihan tidak ditemukan atau sudah lunas.' using errcode = 'P0001';
    end if;

    if not public.is_admin() then
        if v_inv.user_id is not null then
            if auth.uid() is null or auth.uid() <> v_inv.user_id then
                raise exception 'Masuk ke akun pemilik tagihan dulu untuk mengubah opsi pengiriman.' using errcode = 'P0001';
            end if;
        else
            if btrim(coalesce(v_inv.customer_contact, '')) = '' then
                raise exception 'Tagihan ini belum punya kontak pemesan. Hubungi admin lewat LINE untuk bantuan.' using errcode = 'P0001';
            end if;
            if v_contact = '' or v_contact <> lower(btrim(v_inv.customer_contact)) then
                raise exception 'Kontak LINE/WhatsApp tidak cocok dengan data pemesan tagihan ini.' using errcode = 'P0001';
            end if;
        end if;
    end if;

    update public.invoices i
       set delivery_option = p_option
     where i.id = v_inv.id
       and i.status <> 'Lunas';

    if not found then
        raise exception 'Tagihan tidak ditemukan atau sudah lunas.' using errcode = 'P0001';
    end if;
end;
$$;

revoke all on function public.set_customer_delivery_option(text, text, text) from public;
grant execute on function public.set_customer_delivery_option(text, text, text) to anon, authenticated;


-- 5. Kirim bukti bayar: catat miss dan wajib pemilik atau kontak.
drop function if exists public.submit_customer_payment_proof(text, text, text, text);
drop function if exists public.submit_customer_payment_proof(text, text, text, text, text);
drop function if exists public.submit_customer_payment_proof(text, text, text, text, text, text);

create or replace function public.submit_customer_payment_proof(
    p_code        text,
    p_proof_url   text,
    p_proof_note  text,
    p_paid_at     text,
    p_hash        text default null,   -- SHA-256 file bukti (opsional, untuk deteksi bukti ganda)
    p_contact     text default null    -- kontak pemesan untuk tagihan tamu (tanpa akun)
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
    v_code    text := upper(btrim(coalesce(p_code, '')));
    v_contact text := lower(btrim(coalesce(p_contact, '')));
    v_inv     public.invoices;
    v_path    text;
    v_url     text;
    v_hash    text := lower(btrim(coalesce(p_hash, '')));
    v_uploads integer;
begin
    perform public.check_lookup_throttle();

    -- Sidik jari bukti hanya boleh diisi lewat fungsi ini, bersamaan dengan unggahan
    -- buktinya. Dengan begitu orang yang hanya tahu kode tagihan tidak bisa mengubahnya.
    if v_hash <> '' and v_hash !~ '^[a-f0-9]{64}$' then
        raise exception 'Sidik jari bukti bayar tidak valid.' using errcode = 'P0001';
    end if;

    -- Bukti baru dikirim sebagai path di bucket privat (proofs/<file>.jpg).
    -- Bentuk URL publik lama tetap diterima supaya halaman yang masih ter-cache tidak rusak.
    if p_proof_url ~ '^proofs/[A-Za-z0-9._-]{1,140}\.jpg$' then
        v_path := p_proof_url;
    elsif p_proof_url ~ '^https://xljplqzbbvrvrsvruhvg[.]supabase[.]co/storage/v1/object/public/piciquw-uploads/proofs/[A-Za-z0-9._-]{1,140}[.]jpg$' then
        v_url := left(p_proof_url, 500);
    else
        raise exception 'Alamat bukti pembayaran tidak valid.' using errcode = 'P0001';
    end if;

    select * into v_inv from public.invoices i where upper(btrim(i.invoice_code)) = v_code limit 1;

    if not found then
        insert into public.invoice_lookup_misses (client_key) values (public.request_client_key());
        delete from public.invoice_lookup_misses d where d.created_at < now() - interval '1 day';
        raise exception 'Tagihan tidak ditemukan.' using errcode = 'P0001';
    end if;

    if v_inv.status = 'Lunas' then
        raise exception 'Tagihan tidak ditemukan atau sudah lunas.' using errcode = 'P0001';
    end if;

    if not public.is_admin() then
        if v_inv.user_id is not null then
            if auth.uid() is null or auth.uid() <> v_inv.user_id then
                raise exception 'Masuk ke akun pemilik tagihan dulu untuk mengirim bukti pembayaran.' using errcode = 'P0001';
            end if;
        else
            if btrim(coalesce(v_inv.customer_contact, '')) = '' then
                raise exception 'Tagihan ini belum punya kontak pemesan. Hubungi admin lewat LINE untuk bantuan.' using errcode = 'P0001';
            end if;
            if v_contact = '' or v_contact <> lower(btrim(v_inv.customer_contact)) then
                raise exception 'Kontak LINE/WhatsApp tidak cocok dengan data pemesan tagihan ini.' using errcode = 'P0001';
            end if;
        end if;
    end if;

    -- Maks 3 kali unggah bukti per tagihan per 24 jam.
    select count(*) into v_uploads
      from public.proof_uploads u
     where u.invoice_code = v_code
       and u.created_at > now() - interval '24 hours';

    if v_uploads >= 3 then
        raise exception 'Batas unggah bukti untuk tagihan ini sudah tercapai (maks 3x per 24 jam). Hubungi admin lewat LINE.'
            using errcode = 'P0001';
    end if;

    update public.invoices i
       set proof_path = v_path,
           proof_url  = v_url,
           proof_note = left(btrim(coalesce(p_proof_note, '')), 300),
           paid_at_server = now(),                 -- jam server, bukan jam HP customer
           proof_hash = case when v_hash <> '' then v_hash else i.proof_hash end,
           status     = 'Menunggu Verifikasi'
     where i.id = v_inv.id
       and i.status <> 'Lunas';

    if not found then
        raise exception 'Tagihan tidak ditemukan atau sudah lunas.' using errcode = 'P0001';
    end if;

    insert into public.proof_uploads (invoice_code, client_key)
    values (v_code, public.request_client_key());
end;
$$;

revoke all on function public.submit_customer_payment_proof(text, text, text, text, text, text) from public;
grant execute on function public.submit_customer_payment_proof(text, text, text, text, text, text) to anon, authenticated;
