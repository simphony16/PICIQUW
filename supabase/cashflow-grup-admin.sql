-- ==================================================
-- CASHFLOW INTERNAL PER GRUP, ADMIN BOY GROUP, DAN GRUP PRODUK
-- ==================================================
-- Jalankan setelah supabase/setup.sql dan supabase/kesehatan-keamanan-admin.sql.
-- Supabase Dashboard > SQL Editor > New query, tempel file ini, Run.
-- Aman dijalankan berulang.
--
-- Isi:
--   1. Grup produk marketplace: products.group_type ('girl' | 'boy').
--   2. Peran admin baru: 'admin_boy' (admin Boy Group).
--   3. Tabel cashflow_entries untuk cashflow internal Girl Group dan Boy Group.
--   4. RLS cashflow: owner melihat semua, admin Boy Group hanya baris Boy Group.
--   5. RLS produk: admin Boy Group hanya bisa menambah dan mengelola produk Boy Group.
-- ==================================================

-- ==================================================
-- 1. GRUP PRODUK MARKETPLACE
-- ==================================================
alter table public.products add column if not exists group_type text not null default 'girl';

alter table public.products drop constraint if exists products_group_type_check;
alter table public.products add constraint products_group_type_check
    check (group_type in ('girl', 'boy')) not valid;

update public.products
   set group_type = 'girl'
 where group_type is null or group_type not in ('girl', 'boy');

-- Produk lama dengan artis boy group yang dijual PICIQUW otomatis masuk Boy Group.
update public.products
   set group_type = 'boy'
 where group_type = 'girl'
   and upper(btrim(coalesce(artist, ''))) in ('CORTIS', 'LNGSHOT', 'ENHYPEN', 'TXT');

create index if not exists products_group_type_idx on public.products (group_type);

-- ==================================================
-- 2. PERAN ADMIN: 'admin_boy'
-- ==================================================
-- 'admin'     : akses penuh ke Girl Group dan Boy Group.
-- 'admin_boy' : admin Boy Group, hanya boleh mengelola produk dan cashflow Boy Group.
-- 'packer'    : hanya boleh membaca.
alter table public.admins add column if not exists role text not null default 'admin';

alter table public.admins drop constraint if exists admins_role_valid;
alter table public.admins add constraint admins_role_valid
    check (role in ('admin', 'packer', 'admin_boy')) not valid;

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
-- admin Boy Group = 'boy', selain admin = '' (tidak punya akses).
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
        when coalesce(public.admin_role(), 'admin') = 'admin_boy' then 'boy'
        else 'all'
    end;
$$;

revoke all on function public.admin_group_scope() from public, anon;
grant execute on function public.admin_group_scope() to authenticated;

-- ==================================================
-- 3. TABEL CASHFLOW INTERNAL
-- ==================================================
create table if not exists public.cashflow_entries (
    id          uuid primary key default gen_random_uuid(),
    group_type  text not null check (group_type in ('girl', 'boy')),
    entry_date  date not null default current_date,
    kind        text not null check (kind in ('masuk', 'keluar')),
    category    text not null default '',
    description text not null default '',
    amount      numeric not null check (amount > 0 and amount <= 500000000000),
    created_by  text not null default '',
    created_at  timestamptz not null default now(),
    updated_at  timestamptz not null default now()
);

alter table public.cashflow_entries add column if not exists group_type text not null default 'girl';
alter table public.cashflow_entries add column if not exists entry_date date not null default current_date;
alter table public.cashflow_entries add column if not exists kind text not null default 'masuk';
alter table public.cashflow_entries add column if not exists category text not null default '';
alter table public.cashflow_entries add column if not exists description text not null default '';
alter table public.cashflow_entries add column if not exists amount numeric not null default 0;
alter table public.cashflow_entries add column if not exists created_by text not null default '';
alter table public.cashflow_entries add column if not exists created_at timestamptz not null default now();
alter table public.cashflow_entries add column if not exists updated_at timestamptz not null default now();

alter table public.cashflow_entries drop constraint if exists cashflow_entries_group_type_check;
alter table public.cashflow_entries add constraint cashflow_entries_group_type_check
    check (group_type in ('girl', 'boy')) not valid;
alter table public.cashflow_entries drop constraint if exists cashflow_entries_kind_check;
alter table public.cashflow_entries add constraint cashflow_entries_kind_check
    check (kind in ('masuk', 'keluar')) not valid;
alter table public.cashflow_entries drop constraint if exists cashflow_entries_amount_check;
alter table public.cashflow_entries add constraint cashflow_entries_amount_check
    check (amount > 0 and amount <= 500000000000) not valid;

create index if not exists cashflow_entries_group_date_idx
    on public.cashflow_entries (group_type, entry_date desc, created_at desc);

alter table public.cashflow_entries enable row level security;
revoke all on public.cashflow_entries from public, anon;
grant select, insert, update, delete on public.cashflow_entries to authenticated;

create or replace function public.set_cashflow_updated_at()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
    new.updated_at := now();
    return new;
end;
$$;

drop trigger if exists trg_cashflow_updated_at on public.cashflow_entries;
create trigger trg_cashflow_updated_at
    before insert or update on public.cashflow_entries
    for each row execute function public.set_cashflow_updated_at();

-- ==================================================
-- 4. RLS CASHFLOW: TERPISAH ANTAR GRUP
-- ==================================================
-- Owner dan admin penuh melihat Girl Group dan Boy Group.
-- Admin Boy Group hanya bisa membaca dan menulis baris Boy Group.
drop policy if exists "cashflow_entries_kelola" on public.cashflow_entries;
create policy "cashflow_entries_kelola" on public.cashflow_entries
    for all to authenticated
    using (
        (select public.is_admin())
        and public.admin_has_module('finance')
        and (
            public.admin_group_scope() = 'all'
            or group_type = public.admin_group_scope()
        )
    )
    with check (
        (select public.is_admin())
        and public.admin_has_module('finance')
        and (
            public.admin_group_scope() = 'all'
            or group_type = public.admin_group_scope()
        )
    );

-- ==================================================
-- 5. PRODUK: ADMIN BOY GROUP HANYA PRODUK BOY GROUP
-- ==================================================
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

-- ==================================================
-- 6. PENJAGA TULIS UNTUK PACKER DAN ADMIN BOY GROUP
-- ==================================================
do $$
begin
    if exists (
        select 1 from pg_proc p
        join pg_namespace n on n.oid = p.pronamespace
        where n.nspname = 'public' and p.proname = 'guard_packer_readonly'
    ) then
        drop trigger if exists trg_packer_readonly on public.cashflow_entries;
        create trigger trg_packer_readonly
            before insert or update or delete on public.cashflow_entries
            for each row execute function public.guard_packer_readonly();
    end if;
end
$$;

create or replace function public.guard_product_group_scope()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
    if not public.is_boy_group_admin() then
        if tg_op = 'DELETE' then
            return old;
        end if;
        return new;
    end if;

    if tg_op = 'DELETE' then
        if old.group_type is distinct from 'boy' then
            raise exception 'Admin Boy Group hanya bisa mengelola produk Boy Group.'
                using errcode = '42501';
        end if;
        return old;
    end if;

    if new.group_type is distinct from 'boy'
       or (tg_op = 'UPDATE' and old.group_type is distinct from 'boy') then
        raise exception 'Admin Boy Group hanya bisa menambah atau mengelola produk Boy Group.'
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
    v_group text;
begin
    if not public.is_boy_group_admin() then
        if tg_op = 'DELETE' then
            return old;
        end if;
        return new;
    end if;

    select p.group_type into v_group
      from public.products p
     where p.id = coalesce(case when tg_op = 'DELETE' then old.product_id else new.product_id end, '00000000-0000-0000-0000-000000000000'::uuid);

    if coalesce(v_group, '') <> 'boy' then
        raise exception 'Admin Boy Group hanya bisa mengelola varian produk Boy Group.'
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
-- 7. PEMERIKSAAN
-- ==================================================
-- select email, role from public.admins order by created_at;
-- select group_type, count(*) from public.products group by group_type;
-- select group_type, kind, count(*), sum(amount) from public.cashflow_entries group by 1, 2;
-- select policyname, tablename from pg_policies
--  where tablename in ('cashflow_entries', 'products', 'product_variants');
