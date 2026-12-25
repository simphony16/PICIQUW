-- Fitur admin lanjutan.
--
-- Isi:
--   1. Penjaga bot: tabel tanda hidup yang ditulis bot tiap siklus.
--   2. Modal per pesanan: kolom cost_amount untuk laporan laba.
--   3. Peran admin: 'admin' (penuh) dan 'packer' (hanya melihat).
--
-- Jalankan di SQL Editor Supabase. Aman dijalankan ulang.

-- ==================================================
-- 1. PENJAGA BOT
-- ==================================================
-- Bot menulis waktu sekarang ke baris ini tiap siklus. Dashboard membaca
-- selisihnya, jadi admin tahu bot mati tanpa harus membuka PC.
create table if not exists public.bot_status (
    id        text primary key default 'bot',
    last_seen timestamptz not null default now(),
    note      text not null default ''
);

insert into public.bot_status (id) values ('bot') on conflict (id) do nothing;

alter table public.bot_status enable row level security;

revoke all on public.bot_status from anon, authenticated;
grant select on public.bot_status to authenticated;
grant all on public.bot_status to service_role;

drop policy if exists bot_status_admin_baca on public.bot_status;
create policy bot_status_admin_baca on public.bot_status
    for select to authenticated
    using ((select public.is_admin()));


-- ==================================================
-- 2. MODAL PER PESANAN (LAPORAN LABA)
-- ==================================================
-- cost_amount = modal barang untuk pesanan itu. Diisi admin. Omzet tetap di
-- kolom amount, jadi laba = amount - cost_amount.
alter table public.invoices add column if not exists cost_amount numeric not null default 0;

alter table public.invoices drop constraint if exists invoices_cost_max;
alter table public.invoices add constraint invoices_cost_max
    check (cost_amount >= 0 and cost_amount <= 500000000) not valid;


-- ==================================================
-- 3. PERAN ADMIN
-- ==================================================
-- 'admin'  : akses penuh seperti sekarang.
-- 'packer' : hanya boleh membaca. Semua penulisan ditolak trigger di bawah,
--            jadi pembatasan ini berlaku juga kalau ada yang memanggil API
--            langsung, bukan hanya di tampilan.
alter table public.admins add column if not exists role text not null default 'admin';

alter table public.admins drop constraint if exists admins_role_valid;
alter table public.admins add constraint admins_role_valid
    check (role in ('admin', 'packer')) not valid;

-- Peran akun yang sedang login. Hanya berlaku untuk admin dengan MFA aal2.
create or replace function public.admin_role()
returns text
language sql
stable
security definer
set search_path = ''
as $$
    select a.role
      from public.admins a
     where public.is_admin()
       and lower(a.email) = lower(coalesce(auth.jwt() ->> 'email', ''))
     limit 1;
$$;

revoke all on function public.admin_role() from public, anon;
grant execute on function public.admin_role() to authenticated;

create or replace function public.is_packer()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
    select coalesce(public.admin_role(), '') = 'packer';
$$;

grant execute on function public.is_packer() to authenticated;

-- Trigger penjaga: akun packer ditolak saat menulis ke tabel inti.
create or replace function public.guard_packer_readonly()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
    if public.is_packer() then
        raise exception 'Akun staf hanya bisa melihat data. Minta admin utama mengubahnya.'
            using errcode = '42501';
    end if;

    if tg_op = 'DELETE' then
        return old;
    end if;
    return new;
end;
$$;

do $$
declare
    v_table text;
begin
    foreach v_table in array array[
        'invoices', 'products', 'product_variants', 'vouchers', 'po_sessions',
        'po_slots', 'payment_settings', 'batches', 'country_settings',
        'qna_items', 'market_sections', 'admins', 'site_policies'
    ]
    loop
        if exists (select 1 from pg_tables where schemaname = 'public' and tablename = v_table) then
            execute format('drop trigger if exists trg_packer_readonly on public.%I', v_table);
            execute format(
                'create trigger trg_packer_readonly before insert or update or delete on public.%I ' ||
                'for each row execute function public.guard_packer_readonly()', v_table);
        end if;
    end loop;
end
$$;


-- ==================================================
-- 4. PEMERIKSAAN
-- ==================================================
-- select * from public.bot_status;
-- select email, role from public.admins order by created_at;
-- select tgname, relname from pg_trigger t join pg_class c on c.oid = t.tgrelid
--  where tgname = 'trg_packer_readonly';
