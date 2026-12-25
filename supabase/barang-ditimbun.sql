-- ==================================================
-- TAB BARANG DITIMBUN (PROFIL SAYA)
-- ==================================================
-- Cara pakai: Supabase Dashboard > SQL Editor > New query, tempel file ini, Run.
-- Aman dijalankan berulang.
--
-- Isinya:
--   1. Kolom berat barang per tagihan (gram), diisi admin saat barang masuk gudang.
--   2. Tabel permintaan gabung packing dari customer.
--   3. Fungsi request_stockpile_merge() yang dipanggil tombol
--      "Gabung & Checkout Packing (CO Shopee)".
-- ==================================================

alter table public.invoices add column if not exists weight_grams integer;

create table if not exists public.stockpile_merges (
    id uuid primary key default gen_random_uuid(),
    user_id uuid references auth.users (id) on delete cascade,
    invoice_codes text[] not null default '{}',
    status text not null default 'Baru' check (status in ('Baru', 'Diproses', 'Selesai', 'Dibatalkan')),
    note text not null default '',
    created_at timestamptz not null default now()
);

create index if not exists stockpile_merges_user_idx
    on public.stockpile_merges (user_id, created_at desc);

alter table public.stockpile_merges enable row level security;

drop policy if exists "stockpile_merges_baca_sendiri" on public.stockpile_merges;
create policy "stockpile_merges_baca_sendiri" on public.stockpile_merges
    for select to authenticated using (user_id = auth.uid());

drop policy if exists "stockpile_merges_admin_semua" on public.stockpile_merges;
create policy "stockpile_merges_admin_semua" on public.stockpile_merges
    for all to authenticated
    using ((select public.is_admin())) with check ((select public.is_admin()));

revoke all on public.stockpile_merges from anon, authenticated;
grant select, insert, update, delete on public.stockpile_merges to authenticated;

create or replace function public.request_stockpile_merge(p_codes text[])
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
    v_user  uuid := auth.uid();
    v_codes text[];
    v_found integer;
    v_id    uuid;
begin
    if v_user is null then
        raise exception 'Masuk ke akun dulu ya.' using errcode = 'P0001';
    end if;

    select array_agg(distinct upper(btrim(c))) into v_codes
      from unnest(coalesce(p_codes, '{}'::text[])) c
     where btrim(coalesce(c, '')) <> '';

    if v_codes is null or array_length(v_codes, 1) is null then
        raise exception 'Pilih dulu barang yang mau digabung.' using errcode = 'P0001';
    end if;

    if array_length(v_codes, 1) > 20 then
        raise exception 'Maksimal 20 barang sekali gabung.' using errcode = 'P0001';
    end if;

    select count(*) into v_found
      from public.invoices i
     where upper(btrim(i.invoice_code)) = any (v_codes)
       and i.user_id = v_user
       and i.status = 'Lunas'
       and i.delivery_option = 'ditimbun';

    if v_found <> array_length(v_codes, 1) then
        raise exception 'Ada barang yang tidak bisa digabung. Muat ulang halaman lalu coba lagi.' using errcode = 'P0001';
    end if;

    if exists (
        select 1 from public.stockpile_merges m
         where m.status in ('Baru', 'Diproses')
           and m.invoice_codes && v_codes
    ) then
        raise exception 'Barang itu sudah masuk permintaan gabung yang sedang diproses.' using errcode = 'P0001';
    end if;

    insert into public.stockpile_merges (user_id, invoice_codes)
    values (v_user, v_codes)
    returning id into v_id;

    insert into public.audit_log (actor_email, table_name, action, row_id, summary)
    values (coalesce(auth.jwt() ->> 'email', 'customer'), 'stockpile_merges', 'insert', v_id::text, 'Permintaan gabung packing');

    return v_id;
end;
$$;

revoke all on function public.request_stockpile_merge(text[]) from public, anon;
grant execute on function public.request_stockpile_merge(text[]) to authenticated;
