-- ==================================================
-- KUNCI PENGATURAN DAN HAPUS TAGIHAN KHUSUS OWNER
-- ==================================================
-- Jalankan setelah supabase/kesehatan-keamanan-admin.sql,
-- supabase/keamanan-tambahan-desember.sql, dan
-- supabase/perbaikan-admin-desember.sql.
-- Supabase Dashboard > SQL Editor > New query, tempel file ini, Run.
-- Aman dijalankan berulang.
--
-- Owner saja yang boleh:
--   1. Menghapus tagihan customer (RPC admin_delete_invoice dan trigger hapus).
--   2. Mengubah payment_settings (QRIS, rekening, link Shopee, batas bayar).
--   3. Mengubah country_settings (status negara dan kurs kalkulator).
-- Admin Boy Group, Admin Girl Group, admin penuh lain, dan packer ditolak.
-- ==================================================

-- Pastikan fungsi penanda owner tersedia (sama dengan kesehatan-keamanan-admin.sql).
create or replace function public.is_owner_admin()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
    select public.is_admin()
       and lower(coalesce(auth.jwt() ->> 'email', '')) = 'jcehyungf@gmail.com';
$$;

revoke all on function public.is_owner_admin() from public, anon;
grant execute on function public.is_owner_admin() to authenticated;

-- ==================================================
-- 1. HAPUS TAGIHAN HANYA OWNER
-- ==================================================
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
    if not public.is_owner_admin() then
        raise exception 'Hanya owner yang boleh menghapus tagihan.'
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

-- Trigger hapus juga menolak admin selain owner, termasuk saat fungsi RPC
-- dipanggil dengan sesi admin grup atau admin penuh lain.
create or replace function public.guard_invoice_admin_module()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
    if auth.uid() is not null and public.is_admin() then
        if tg_op = 'DELETE' then
            if not public.is_owner_admin() then
                raise exception 'Hanya owner yang boleh menghapus tagihan.'
                    using errcode = '42501';
            end if;
            perform public.admin_require_module('finance');
        elsif tg_op = 'UPDATE' and (
            new.amount is distinct from old.amount
            or new.cost_amount is distinct from old.cost_amount
            or new.penalty_amount is distinct from old.penalty_amount
            or new.discount_amount is distinct from old.discount_amount
        ) then
            perform public.admin_require_module('finance');
        else
            perform public.admin_require_module('orders');
        end if;
    end if;

    if tg_op = 'DELETE' then
        return old;
    end if;
    return new;
end;
$$;

drop trigger if exists trg_guard_invoice_admin_module on public.invoices;
create trigger trg_guard_invoice_admin_module
    before insert or update or delete on public.invoices
    for each row execute function public.guard_invoice_admin_module();

-- ==================================================
-- 2. QRIS, REKENING, DAN PENGATURAN NEGARA HANYA OWNER
-- ==================================================
create or replace function public.guard_owner_settings_write()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
    if auth.uid() is not null and not public.is_owner_admin() then
        raise exception 'Hanya owner yang boleh mengubah pengaturan pembayaran atau negara.'
            using errcode = '42501';
    end if;

    if tg_op = 'DELETE' then
        return old;
    end if;
    return new;
end;
$$;

revoke all on function public.guard_owner_settings_write() from public, anon, authenticated;

drop trigger if exists trg_owner_settings_guard on public.payment_settings;
create trigger trg_owner_settings_guard
    before insert or update or delete on public.payment_settings
    for each row execute function public.guard_owner_settings_write();

drop trigger if exists trg_owner_settings_guard on public.country_settings;
create trigger trg_owner_settings_guard
    before insert or update or delete on public.country_settings
    for each row execute function public.guard_owner_settings_write();

-- Policy tulis lama diganti supaya admin grup atau admin penuh lain
-- tidak bisa mengubah pengaturan lewat API langsung.
drop policy if exists "payment_settings_admin_ubah" on public.payment_settings;
drop policy if exists "payment_settings_owner_ubah" on public.payment_settings;
create policy "payment_settings_owner_ubah" on public.payment_settings
    for all to authenticated
    using ((select public.is_owner_admin()))
    with check ((select public.is_owner_admin()));

drop policy if exists "country_settings_admin_ubah" on public.country_settings;
drop policy if exists "country_settings_owner_ubah" on public.country_settings;
create policy "country_settings_owner_ubah" on public.country_settings
    for all to authenticated
    using ((select public.is_owner_admin()))
    with check ((select public.is_owner_admin()));

-- Pemeriksaan: policy dan trigger owner harus muncul.
select tablename, policyname
  from pg_policies
 where schemaname = 'public'
   and tablename in ('payment_settings', 'country_settings')
 order by tablename, policyname;

select tgname
  from pg_trigger
 where tgname = 'trg_owner_settings_guard'
   and not tgisinternal;

notify pgrst, 'reload schema';

select 'kunci-pengaturan-owner selesai.' as status;
