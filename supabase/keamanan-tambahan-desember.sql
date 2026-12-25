-- ==================================================
-- HARDENING TAMBAHAN DESEMBER 2026
-- ==================================================
-- Jalankan setelah supabase/setup.sql, supabase/keamanan-data.sql,
-- supabase/keamanan-kode-tagihan.sql, supabase/keamanan-admin-mfa.sql,
-- supabase/admin-lanjutan.sql, dan supabase/perbaikan-admin-desember.sql.
-- Supabase Dashboard > SQL Editor > New query, tempel file ini, Run.
-- Aman dijalankan berulang.
--
-- Isi:
--   1. Hak tulis langsung ke invoices dicabut. Admin menulis lewat RPC
--      admin_save_invoice() dan admin_delete_invoice().
--   2. Host URL bukti lama dibatasi ke host Supabase proyek.
--   3. Pembatas laju AI disimpan di database, bisa dipakai lintas instance.
--   4. Fungsi retensi untuk menganonimkan tagihan lama.
-- ==================================================


-- ==================================================
-- 1. TAGIHAN: CABUT HAK TULIS LANGSUNG, ADMIN LEWAT RPC
-- ==================================================
-- Sebelumnya authenticated punya grant insert, update, delete ke invoices.
-- RLS memang menolak non-admin, tetapi grant itu adalah lapis yang tidak perlu.
-- Sekarang authenticated hanya boleh select. Semua perubahan admin lewat RPC
-- yang memeriksa is_admin() (wajib MFA + aal2).

-- Kolom yang dipakai dashboard admin dan retensi. Blok ini menjaga migrasi
-- tetap jalan walau database belum menjalankan admin-lanjutan.sql.
alter table public.invoices add column if not exists cost_amount numeric not null default 0;
alter table public.invoices add column if not exists weight_grams integer;
alter table public.invoices add column if not exists customer_contact text not null default '';
alter table public.invoices add column if not exists packing_photo_url text;
alter table public.invoices add column if not exists proof_hash text not null default '';
alter table public.invoices add column if not exists shipping_status text not null default '';
alter table public.invoices add column if not exists tracking_number text not null default '';
alter table public.invoices add column if not exists paid_at_server timestamptz;
alter table public.invoices add column if not exists cancelled_at timestamptz;
alter table public.invoices add column if not exists anonymized_at timestamptz;

revoke insert, update, delete, truncate, references, trigger on public.invoices from public, anon, authenticated;
grant select on public.invoices to authenticated;

-- Simpan tagihan (tambah baru atau ubah yang ada) khusus admin.
-- p_data hanya memuat kolom yang boleh diisi dashboard admin.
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
begin
    if not public.is_admin() then
        raise exception 'Hanya admin dengan sesi 2FA aktif yang boleh menyimpan tagihan.'
            using errcode = '42501';
    end if;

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
            invoice_code, customer_name, customer_contact, batch_info, amount,
            cost_amount, weight_grams, status, created_at, items_desc,
            shopee_link, admin_note, tracking_number, delivery_option, lunas_at,
            late_days, penalty_amount, discount_amount, voucher_code, user_id,
            shipping_status, cancelled_at
        ) values (
            upper(btrim(coalesce(v_patch ->> 'invoice_code', ''))),
            coalesce(v_patch ->> 'customer_name', ''),
            coalesce(v_patch ->> 'customer_contact', ''),
            coalesce(v_patch ->> 'batch_info', ''),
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


-- ==================================================
-- 2. PROOF_URL LAMA: HOST WAJIB SUPABASE PROYEK
-- ==================================================
-- Fungsi submit_customer_payment_proof() dari keamanan-kode-tagihan.sql
-- dipertahankan, hanya pola URL bukti lama dipersempit ke host proyek.
drop function if exists public.submit_customer_payment_proof(text, text, text, text);
drop function if exists public.submit_customer_payment_proof(text, text, text, text, text);
drop function if exists public.submit_customer_payment_proof(text, text, text, text, text, text);

create or replace function public.submit_customer_payment_proof(
    p_code        text,
    p_proof_url   text,
    p_proof_note  text,
    p_paid_at     text,
    p_hash        text default null,
    p_contact     text default null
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

    if v_hash <> '' and v_hash !~ '^[a-f0-9]{64}$' then
        raise exception 'Sidik jari bukti bayar tidak valid.' using errcode = 'P0001';
    end if;

    -- Bukti baru dikirim sebagai path di bucket privat (proofs/<file>.jpg).
    -- URL publik lama hanya diterima jika host-nya Supabase proyek ini.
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
           paid_at_server = now(),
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


-- ==================================================
-- 3. PEMBATAS LAJU AI DI DATABASE
-- ==================================================
-- Endpoint AI memanggil RPC ini dengan service_role key. Hitungan disimpan
-- di tabel, jadi tetap berlaku saat Vercel membuat instance baru.
create table if not exists public.ai_rate_limits (
    key_hash     text primary key,
    window_start timestamptz not null default now(),
    hits         integer not null default 0
);

alter table public.ai_rate_limits enable row level security;
revoke all on public.ai_rate_limits from public, anon, authenticated;
grant select, insert, update, delete on public.ai_rate_limits to service_role;

create or replace function public.ai_rate_limit_hit(
    p_key_hash      text,
    p_limit         integer,
    p_window_seconds integer
)
returns table (allowed boolean, retry_after integer)
language plpgsql
security definer
set search_path = ''
as $$
declare
    v_now     timestamptz := now();
    v_seconds integer := greatest(1, least(coalesce(p_window_seconds, 600), 86400));
    v_limit   integer := greatest(1, least(coalesce(p_limit, 12), 100000));
    v_row     public.ai_rate_limits;
begin
    if p_key_hash is null or length(p_key_hash) < 16 or length(p_key_hash) > 128 then
        raise exception 'Kunci pembatas tidak valid.' using errcode = 'P0001';
    end if;

    insert into public.ai_rate_limits as r (key_hash, window_start, hits)
    values (p_key_hash, v_now, 1)
    on conflict (key_hash) do update
       set window_start = case when r.window_start <= v_now - make_interval(secs => v_seconds)
                               then v_now else r.window_start end,
           hits = case when r.window_start <= v_now - make_interval(secs => v_seconds)
                       then 1 else r.hits + 1 end
    returning * into v_row;

    delete from public.ai_rate_limits where window_start < v_now - interval '2 days';

    allowed := v_row.hits <= v_limit;
    retry_after := greatest(1, ceil(extract(epoch from (v_row.window_start + make_interval(secs => v_seconds) - v_now)))::integer);
    return next;
end;
$$;

revoke all on function public.ai_rate_limit_hit(text, integer, integer) from public, anon, authenticated;
grant execute on function public.ai_rate_limit_hit(text, integer, integer) to service_role;


-- ==================================================
-- 4. RETENSI: ANONIMKAN TAGIHAN LAMA
-- ==================================================
-- Data pribadi pada tagihan (nama, kontak, isi pesanan, catatan, bukti bayar,
-- tautan, dan nomor resi) dianonimkan setelah 10 tahun. Nominal, status, dan
-- tanggal tetap ada untuk pembukuan.
alter table public.invoices add column if not exists anonymized_at timestamptz;

create or replace function public.anonimkan_tagihan_lama(p_tahun integer default 10)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
    v_tahun  integer := greatest(1, least(coalesce(p_tahun, 10), 50));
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

-- Kalau pg_cron aktif, jadwalkan sebulan sekali tanpa menggagalkan migrasi
-- saat ekstensi belum dipasang.
do $$
begin
    if exists (select 1 from pg_extension where extname = 'pg_cron') then
        execute $cron$
            do $inner$
            begin
                if not exists (select 1 from cron.job where jobname = 'piciquw-anonimkan-tagihan') then
                    perform cron.schedule(
                        'piciquw-anonimkan-tagihan',
                        '0 3 1 * *',
                        'select public.anonimkan_tagihan_lama(10)'
                    );
                end if;
            end;
            $inner$;
        $cron$;
    end if;
end;
$$;

-- Pemeriksaan:
--   select has_table_privilege('authenticated', 'public.invoices', 'UPDATE'); -- false
--   select has_table_privilege('authenticated', 'public.invoices', 'DELETE'); -- false
--   select has_table_privilege('authenticated', 'public.invoices', 'INSERT'); -- false
--   select * from public.ai_rate_limit_hit('contoh-kunci-uji-123456', 12, 600);
--   select public.anonimkan_tagihan_lama(10);
