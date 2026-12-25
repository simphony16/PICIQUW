-- ==================================================
-- KESEHATAN SISTEM, AUDIT KEAMANAN, MODUL ADMIN, BROADCAST
-- ==================================================
-- Jalankan setelah supabase/perbaikan-keamanan-final.sql dan
-- supabase/fitur-operasional-desember.sql.
-- Supabase Dashboard > SQL Editor > New query, tempel file ini, Run.
-- Aman dijalankan berulang.
--
-- Isi:
--   1. Kolom audit keamanan dan modul admin.
--   2. Fungsi modul admin dan pencatatan login gagal / akses ditolak.
--   3. Trigger audit nominal, refund, perubahan admin, dan modul.
--   4. Hapus broadcast terkirim dan audit pembatalan broadcast.
--   5. RPC admin_health_check untuk panel Kesehatan Sistem & Keamanan.
-- ==================================================

-- 1. AUDIT LOG KEAMANAN TERPUSAT
alter table public.audit_log add column if not exists category text not null default 'activity';
alter table public.audit_log add column if not exists severity text not null default 'info';
alter table public.audit_log add column if not exists client_key text not null default '';

alter table public.audit_log drop constraint if exists audit_log_severity_check;
alter table public.audit_log add constraint audit_log_severity_check
    check (severity in ('info', 'warning', 'critical')) not valid;

create index if not exists audit_log_category_idx on public.audit_log (category, created_at desc);
create index if not exists audit_log_action_idx on public.audit_log (action, created_at desc);
create index if not exists audit_log_client_rate_idx on public.audit_log (client_key, action, created_at desc);

-- 2. MODUL ADMIN
alter table public.admins add column if not exists modules text[] not null
    default array['dashboard','orders','products','po','finance','broadcast','customers','content','security']::text[];

create or replace function public.admin_all_modules()
returns text[]
language sql
immutable
set search_path = ''
as $$
    select array['dashboard','orders','products','po','finance','broadcast','customers','content','security']::text[];
$$;

revoke all on function public.admin_all_modules() from public;
grant execute on function public.admin_all_modules() to authenticated;

create or replace function public.normalize_admin_modules()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
    if new.modules is null then
        new.modules := public.admin_all_modules();
    end if;

    select coalesce(array_agg(a.m order by a.ord), '{}'::text[])
      into new.modules
      from unnest(public.admin_all_modules()) with ordinality as a(m, ord)
     where a.m = any(new.modules);

    if lower(new.email) = 'jcehyungf@gmail.com' then
        new.modules := public.admin_all_modules();
    end if;

    return new;
end;
$$;

drop trigger if exists trg_normalize_admin_modules on public.admins;
create trigger trg_normalize_admin_modules
    before insert or update on public.admins
    for each row execute function public.normalize_admin_modules();

update public.admins set modules = public.admin_all_modules()
 where lower(email) = 'jcehyungf@gmail.com'
   and modules is distinct from public.admin_all_modules();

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

create or replace function public.admin_modules()
returns text[]
language sql
stable
security definer
set search_path = ''
as $$
    select case
        when public.is_owner_admin() then public.admin_all_modules()
        else coalesce((
            select a.modules
              from public.admins a
             where public.is_admin()
               and lower(a.email) = lower(coalesce(auth.jwt() ->> 'email', ''))
             limit 1
        ), '{}'::text[])
    end;
$$;

revoke all on function public.admin_modules() from public, anon;
grant execute on function public.admin_modules() to authenticated;

create or replace function public.admin_has_module(p_module text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
    select public.is_admin()
       and coalesce(p_module, '') <> ''
       and coalesce(p_module, '') = any(public.admin_modules());
$$;

revoke all on function public.admin_has_module(text) from public, anon;
grant execute on function public.admin_has_module(text) to authenticated;

create or replace function public.admin_require_module(p_module text)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
begin
    if not public.is_admin() then
        raise exception 'Hanya admin dengan sesi 2FA aktif yang boleh mengakses modul ini.'
            using errcode = '42501';
    end if;

    if not public.admin_has_module(p_module) then
        insert into public.audit_log
            (actor_email, table_name, action, row_id, summary, category, severity)
        values (
            lower(coalesce(auth.jwt() ->> 'email', 'admin')),
            'admins',
            'permission_denied',
            left(coalesce(p_module, ''), 80),
            'Akses modul ' || coalesce(p_module, '-') || ' ditolak',
            'access',
            'warning'
        );
        raise exception 'Akun admin ini tidak punya akses ke modul %. Minta owner menambahkannya.',
            coalesce(p_module, '-') using errcode = '42501';
    end if;

    return true;
end;
$$;

revoke all on function public.admin_require_module(text) from public, anon;
grant execute on function public.admin_require_module(text) to authenticated;

-- admin_list ikut membawa daftar modul supaya dashboard bisa menyembunyikan menu.
drop function if exists public.admin_list();
create function public.admin_list()
returns table (
    email      text,
    role       text,
    is_owner   boolean,
    modules    text[],
    created_at timestamptz
)
language sql
stable
security definer
set search_path = ''
as $$
    select a.email,
           a.role,
           lower(a.email) = 'jcehyungf@gmail.com' as is_owner,
           case when lower(a.email) = 'jcehyungf@gmail.com'
                then public.admin_all_modules()
                else a.modules end as modules,
           a.created_at
      from public.admins a
     where public.is_admin()
       and (
           public.admin_has_module('security')
           or lower(a.email) = lower(coalesce(auth.jwt() ->> 'email', ''))
       )
     order by a.created_at asc;
$$;

revoke all on function public.admin_list() from public, anon;
grant execute on function public.admin_list() to authenticated;

-- 3. CATATAN LOGIN DAN AKSES DITOLAK
create or replace function public.log_admin_login()
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
    if auth.uid() is null then
        return;
    end if;

    insert into public.audit_log
        (actor_email, table_name, action, row_id, summary, category, severity)
    values (
        lower(coalesce(auth.jwt() ->> 'email', 'admin')),
        'auth',
        'login',
        auth.uid()::text,
        'Admin masuk ke Admin Mode',
        'auth',
        'info'
    );
end;
$$;

revoke all on function public.log_admin_login() from public, anon;
grant execute on function public.log_admin_login() to authenticated;

create or replace function public.log_login_failure(p_email text, p_reason text default '')
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
    v_email  text := lower(left(btrim(coalesce(p_email, '')), 160));
    v_reason text := left(btrim(coalesce(p_reason, '')), 120);
    v_key    text := public.request_client_key();
    v_recent integer;
begin
    select count(*) into v_recent
      from public.audit_log
     where client_key = v_key
       and action = 'login_failed'
       and created_at > now() - interval '15 minutes';

    if v_recent >= 20 then
        return;
    end if;

    insert into public.audit_log
        (actor_email, table_name, action, row_id, summary, category, severity, client_key)
    values (
        coalesce(nullif(v_email, ''), 'tidak-dikenal'),
        'auth',
        'login_failed',
        '',
        left('Login gagal' || case when v_reason <> '' then ': ' || v_reason else '' end, 200),
        'auth',
        'warning',
        v_key
    );
end;
$$;

revoke all on function public.log_login_failure(text, text) from public, anon, authenticated;
grant execute on function public.log_login_failure(text, text) to service_role;

create or replace function public.log_access_denied(p_context text default '', p_reason text default '')
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
    v_context text := left(btrim(coalesce(p_context, '')), 160);
    v_reason  text := left(btrim(coalesce(p_reason, '')), 160);
    v_key     text := public.request_client_key();
    v_recent  integer;
begin
    if auth.uid() is null then
        return;
    end if;

    select count(*) into v_recent
      from public.audit_log
     where client_key = v_key
       and action = 'permission_denied'
       and created_at > now() - interval '5 minutes';

    if v_recent >= 20 then
        return;
    end if;

    insert into public.audit_log
        (actor_email, table_name, action, row_id, summary, category, severity, client_key)
    values (
        lower(coalesce(auth.jwt() ->> 'email', 'admin')),
        'akses',
        'permission_denied',
        left(coalesce(v_context, ''), 80),
        left(coalesce(nullif(v_context, ''), 'Akses ditolak')
            || case when v_reason <> '' then ' · ' || v_reason else '' end, 300),
        'access',
        'warning',
        v_key
    );
end;
$$;

revoke all on function public.log_access_denied(text, text) from public, anon;
grant execute on function public.log_access_denied(text, text) to authenticated;

-- 4. TRIGGER AUDIT KEAMANAN
create or replace function public.log_admin_change_audit()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
    v_actor text := coalesce(auth.jwt() ->> 'email', 'sistem');
begin
    if tg_op = 'INSERT' then
        insert into public.audit_log
            (actor_email, table_name, action, row_id, summary, category, severity)
        values (v_actor, 'admins', 'admin_changed', new.email,
                left('Admin ditambahkan: ' || new.email || ' (' || coalesce(new.role, 'admin') || ')', 300),
                'admin', 'warning');
    elsif tg_op = 'DELETE' then
        insert into public.audit_log
            (actor_email, table_name, action, row_id, summary, category, severity)
        values (v_actor, 'admins', 'admin_changed', old.email,
                left('Admin dihapus: ' || old.email, 300), 'admin', 'warning');
    else
        insert into public.audit_log
            (actor_email, table_name, action, row_id, summary, category, severity)
        values (v_actor, 'admins', 'admin_changed', new.email,
                left('Admin diubah: ' || new.email
                    || ' · peran ' || coalesce(old.role, '-') || ' -> ' || coalesce(new.role, '-')
                    || ' · modul ' || coalesce(array_to_string(old.modules, ','), '-')
                    || ' -> ' || coalesce(array_to_string(new.modules, ','), '-'), 400),
                'admin', 'warning');
    end if;
    return null;
end;
$$;

drop trigger if exists trg_security_audit_admins on public.admins;
create trigger trg_security_audit_admins
    after insert or update or delete on public.admins
    for each row execute function public.log_admin_change_audit();

create or replace function public.log_invoice_money_audit()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
    if new.amount is distinct from old.amount
       or new.cost_amount is distinct from old.cost_amount
       or new.penalty_amount is distinct from old.penalty_amount
       or new.discount_amount is distinct from old.discount_amount then
        insert into public.audit_log
            (actor_email, table_name, action, row_id, summary, category, severity)
        values (
            coalesce(auth.jwt() ->> 'email', 'sistem'),
            'invoices',
            'amount_changed',
            new.id::text,
            left('Tagihan ' || coalesce(new.invoice_code, '-')
                || ': nominal ' || coalesce(old.amount, 0) || ' -> ' || coalesce(new.amount, 0)
                || ', modal ' || coalesce(old.cost_amount, 0) || ' -> ' || coalesce(new.cost_amount, 0)
                || ', denda ' || coalesce(old.penalty_amount, 0) || ' -> ' || coalesce(new.penalty_amount, 0)
                || ', diskon ' || coalesce(old.discount_amount, 0) || ' -> ' || coalesce(new.discount_amount, 0), 400),
            'money',
            'warning'
        );
    end if;
    return null;
end;
$$;

drop trigger if exists trg_security_audit_invoice_money on public.invoices;
create trigger trg_security_audit_invoice_money
    after update on public.invoices
    for each row execute function public.log_invoice_money_audit();

create or replace function public.log_invoice_delete_audit()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
    insert into public.audit_log
        (actor_email, table_name, action, row_id, summary, category, severity)
    values (
        coalesce(auth.jwt() ->> 'email', 'sistem'),
        'invoices',
        'invoice_deleted',
        old.id::text,
        left('Tagihan ' || coalesce(old.invoice_code, '-') || ' dihapus (nominal '
            || coalesce(old.amount, 0) || ')', 300),
        'money',
        'critical'
    );
    return null;
end;
$$;

drop trigger if exists trg_security_audit_invoice_delete on public.invoices;
create trigger trg_security_audit_invoice_delete
    after delete on public.invoices
    for each row execute function public.log_invoice_delete_audit();

create or replace function public.log_refund_audit()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
    v_actor text := coalesce(auth.jwt() ->> 'email', 'sistem');
begin
    if tg_op = 'INSERT' then
        insert into public.audit_log
            (actor_email, table_name, action, row_id, summary, category, severity)
        values (v_actor, 'refunds', 'refund_created', new.id::text,
                left('Refund baru: ' || coalesce(new.invoice_code, '-') || ' · Rp '
                    || coalesce(new.amount, 0) || ' · ' || coalesce(new.status, 'Diajukan'), 300),
                'money', 'warning');
    elsif tg_op = 'DELETE' then
        insert into public.audit_log
            (actor_email, table_name, action, row_id, summary, category, severity)
        values (v_actor, 'refunds', 'refund_deleted', old.id::text,
                left('Refund dihapus: ' || coalesce(old.invoice_code, '-') || ' · Rp '
                    || coalesce(old.amount, 0), 300),
                'money', 'warning');
    else
        insert into public.audit_log
            (actor_email, table_name, action, row_id, summary, category, severity)
        values (v_actor, 'refunds', 'refund_updated', new.id::text,
                left('Refund diubah: ' || coalesce(new.invoice_code, '-')
                    || ' · status ' || coalesce(old.status, '-') || ' -> ' || coalesce(new.status, '-')
                    || ' · nominal ' || coalesce(old.amount, 0) || ' -> ' || coalesce(new.amount, 0), 400),
                'money', 'warning');
    end if;
    return null;
end;
$$;

drop trigger if exists trg_security_audit_refund on public.refunds;
create trigger trg_security_audit_refund
    after insert or update or delete on public.refunds
    for each row execute function public.log_refund_audit();

-- Staf read-only yang mencoba menulis ikut tercatat sebagai akses ditolak.
create or replace function public.guard_packer_readonly()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
    if public.is_packer() then
        insert into public.audit_log
            (actor_email, table_name, action, row_id, summary, category, severity)
        values (
            lower(coalesce(auth.jwt() ->> 'email', 'admin')),
            tg_table_name,
            'permission_denied',
            '',
            'Staf read-only mencoba menulis ke tabel ' || tg_table_name,
            'access',
            'warning'
        );
        raise exception 'Akun staf hanya bisa melihat data. Minta admin utama mengubahnya.'
            using errcode = '42501';
    end if;

    if tg_op = 'DELETE' then
        return old;
    end if;
    return new;
end;
$$;

-- 5. PENJAGA MODUL ADMIN
create or replace function public.guard_admin_module_write()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
    v_module text := tg_argv[0];
begin
    if auth.uid() is not null and public.is_admin() then
        perform public.admin_require_module(v_module);
    end if;

    if tg_op = 'DELETE' then
        return old;
    end if;
    return new;
end;
$$;

do $$
declare
    v_item record;
begin
    for v_item in
        select * from (values
            ('products', 'products'),
            ('product_variants', 'products'),
            ('po_sessions', 'po'),
            ('po_slots', 'po'),
            ('payment_settings', 'finance'),
            ('refunds', 'finance'),
            ('vouchers', 'finance'),
            ('broadcast_campaigns', 'broadcast'),
            ('support_tickets', 'customers'),
            ('support_ticket_messages', 'customers'),
            ('customer_notes', 'customers'),
            ('customer_tags', 'customers'),
            ('qna_categories', 'content'),
            ('qna_items', 'content'),
            ('market_sections', 'content'),
            ('market_section_products', 'content'),
            ('site_policies', 'content'),
            ('site_announcement', 'content'),
            ('home_settings', 'content'),
            ('reviews', 'content'),
            ('restock_requests', 'products'),
            ('stockpile_merges', 'orders'),
            ('admins', 'security')
        ) as t(tbl, mod)
    loop
        if to_regclass('public.' || v_item.tbl) is not null then
            execute format('drop trigger if exists trg_admin_module_guard on public.%I', v_item.tbl);
            execute format(
                'create trigger trg_admin_module_guard before insert or update or delete on public.%I ' ||
                'for each row execute function public.guard_admin_module_write(%L)',
                v_item.tbl, v_item.mod
            );
        end if;
    end loop;
end;
$$;

-- Tagihan: modul pesanan untuk perubahan biasa, modul keuangan untuk nominal
-- dan hapus tagihan.
create or replace function public.guard_invoice_admin_module()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
    if auth.uid() is not null and public.is_admin() then
        if tg_op = 'DELETE' then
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

-- 6. BROADCAST: BATAL DAN HAPUS
create or replace function public.admin_cancel_broadcast(p_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
    v_row public.broadcast_campaigns;
begin
    if not public.is_admin() then
        raise exception 'Hanya admin dengan sesi 2FA aktif yang boleh membatalkan broadcast.' using errcode = '42501';
    end if;
    perform public.admin_require_module('broadcast');

    update public.broadcast_campaigns
       set status = 'cancelled'
     where id = p_id and status = 'scheduled'
     returning * into v_row;

    if not found then
        raise exception 'Broadcast tidak ditemukan atau sudah tidak terjadwal.' using errcode = 'P0001';
    end if;

    insert into public.audit_log
        (actor_email, table_name, action, row_id, summary, category, severity)
    values (coalesce(auth.jwt() ->> 'email', 'admin'), 'broadcast_campaigns', 'broadcast_cancelled',
            p_id::text, 'Broadcast dibatalkan: ' || coalesce(v_row.title, '-'), 'activity', 'info');
end;
$$;

revoke all on function public.admin_cancel_broadcast(uuid) from public, anon;
grant execute on function public.admin_cancel_broadcast(uuid) to authenticated, service_role;

create or replace function public.admin_delete_broadcast(p_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
    v_row public.broadcast_campaigns;
begin
    if not public.is_admin() then
        raise exception 'Hanya admin dengan sesi 2FA aktif yang boleh menghapus broadcast.' using errcode = '42501';
    end if;
    perform public.admin_require_module('broadcast');

    select * into v_row from public.broadcast_campaigns where id = p_id;
    if not found then
        raise exception 'Broadcast tidak ditemukan.' using errcode = 'P0001';
    end if;
    if v_row.status = 'sending' then
        raise exception 'Broadcast sedang diproses. Tunggu sampai selesai lalu coba lagi.' using errcode = 'P0001';
    end if;

    delete from public.broadcast_campaigns where id = p_id;

    insert into public.audit_log
        (actor_email, table_name, action, row_id, summary, category, severity)
    values (coalesce(auth.jwt() ->> 'email', 'admin'), 'broadcast_campaigns', 'broadcast_deleted',
            p_id::text,
            left('Broadcast dihapus: ' || coalesce(v_row.title, '-') || ' (' || coalesce(v_row.status, '-') || ')', 300),
            'activity', 'info');
end;
$$;

revoke all on function public.admin_delete_broadcast(uuid) from public, anon;
grant execute on function public.admin_delete_broadcast(uuid) to authenticated, service_role;

-- RLS: baca data mengikuti modul yang diizinkan.
drop policy if exists "audit_log_admin_baca" on public.audit_log;
create policy "audit_log_admin_baca" on public.audit_log
    for select to authenticated
    using ((select public.admin_has_module('security')));

drop policy if exists "broadcast_campaigns_admin_semua" on public.broadcast_campaigns;
create policy "broadcast_campaigns_admin_semua" on public.broadcast_campaigns
    for all to authenticated
    using ((select public.admin_has_module('broadcast')))
    with check ((select public.admin_has_module('broadcast')));

drop policy if exists "refunds_admin_semua" on public.refunds;
create policy "refunds_admin_semua" on public.refunds
    for all to authenticated
    using ((select public.admin_has_module('finance')))
    with check ((select public.admin_has_module('finance')));

drop policy if exists "admins_baca_sendiri" on public.admins;
create policy "admins_baca_sendiri" on public.admins
    for select to authenticated
    using (
        lower(email) = lower(coalesce(auth.jwt() ->> 'email', ''))
        or (select public.is_admin() and public.admin_has_module('security'))
    );

-- 7. PANEL KESEHATAN SISTEM & KEAMANAN
create or replace function public.admin_health_check()
returns table (
    category text,
    name     text,
    ok       boolean,
    detail   text,
    fix      text
)
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
    v_oid      oid;
    v_def      text;
    v_ok       boolean;
    v_detail   text;
    v_fix      text;
    v_defaults boolean;
    v_enabled  text;
    v_type     integer;
    v_missing  text;
    v_count    integer;
    v_item     record;
begin
    perform public.admin_require_module('security');

    -- Fungsi yang paling rawan: find_guest_invoices wajib meminta kontak.
    v_oid := to_regprocedure('public.find_guest_invoices(text,text)');
    if v_oid is null then
        return query select 'Fungsi'::text, 'find_guest_invoices(text,text)'::text, false,
            'Fungsi belum ada di database.'::text,
            'Jalankan supabase/keamanan-data.sql lalu supabase/perbaikan-keamanan-final.sql.'::text;
    else
        select pg_get_functiondef(v_oid),
               exists(select 1 from pg_proc p where p.oid = v_oid and p.pronargdefaults > 0)
          into v_def, v_defaults;
        v_ok := not coalesce(v_defaults, false)
            and coalesce(v_def, '') like '%Kontak LINE/WhatsApp wajib diisi%';
        v_detail := case
            when coalesce(v_defaults, false) then 'Masih menerima nama tanpa kontak: parameter kontak punya nilai bawaan.'
            when coalesce(v_def, '') not like '%Kontak LINE/WhatsApp wajib diisi%' then 'Versi fungsi belum mewajibkan kontak.'
            else 'Kontak wajib dan batas percobaan aktif.'
        end;
        v_fix := case when v_ok then ''::text
            else 'Jalankan supabase/keamanan-data.sql lalu supabase/perbaikan-keamanan-final.sql.'::text end;
        return query select 'Fungsi'::text, 'find_guest_invoices(text,text)'::text, v_ok, v_detail, v_fix;
    end if;

    for v_item in
        select * from (values
            ('is_admin()', 'public.is_admin()', 'mfa_factors'),
            ('admin_role()', 'public.admin_role()', 'public.is_admin()'),
            ('admin_list()', 'public.admin_list()', 'modules'),
            ('admin_has_module(text)', 'public.admin_has_module(text)', 'admin_modules'),
            ('admin_require_module(text)', 'public.admin_require_module(text)', 'permission_denied'),
            ('admin_save_broadcast(text,text,text,text[],text,timestamptz)', 'public.admin_save_broadcast(text,text,text,text[],text,timestamptz)', 'Link tujuan harus berupa path'),
            ('admin_delete_broadcast(uuid)', 'public.admin_delete_broadcast(uuid)', 'Broadcast tidak ditemukan'),
            ('po_slot_hold(uuid,text,text)', 'public.po_slot_hold(uuid,text,text)', 'po_slot_hold_terbuka'),
            ('guard_profile_customer_columns()', 'public.guard_profile_customer_columns()', 'Kolom profil itu tidak bisa diubah sendiri'),
            ('log_admin_login()', 'public.log_admin_login()', ''),
            ('log_login_failure(text,text)', 'public.log_login_failure(text,text)', 'login_failed'),
            ('log_access_denied(text,text)', 'public.log_access_denied(text,text)', 'permission_denied'),
            ('admin_health_check()', 'public.admin_health_check()', '')
        ) as t(label, sig, marker)
    loop
        v_oid := to_regprocedure(v_item.sig);
        if v_oid is null then
            return query select 'Fungsi'::text, v_item.label, false,
                'Belum ada di database.'::text,
                'Jalankan supabase/kesehatan-keamanan-admin.sql.'::text;
        else
            select pg_get_functiondef(v_oid) into v_def;
            v_ok := v_item.marker = '' or coalesce(v_def, '') like '%' || v_item.marker || '%';
            return query select 'Fungsi'::text, v_item.label, v_ok,
                case when v_ok then 'Versi sesuai.'::text else 'Versi lama atau penjaga belum terpasang.'::text end,
                case when v_ok then ''::text else 'Jalankan migrasi terbaru yang sesuai.'::text end;
        end if;
    end loop;

    -- Trigger wajib. Masker tgtype: ROW=1, BEFORE=2, INSERT=4, DELETE=8, UPDATE=16.
    -- Urutan teks pg_get_triggerdef bisa berbeda, jadi yang dibandingkan bit event.
    for v_item in
        select * from (values
            ('trg_guard_profile_customer_columns', 'profiles', 23),
            ('trg_guard_admin_owner_only', 'admins', 31),
            ('trg_guard_invoice_admin_module', 'invoices', 31),
            ('trg_security_audit_admins', 'admins', 29),
            ('trg_security_audit_invoice_money', 'invoices', 17),
            ('trg_security_audit_invoice_delete', 'invoices', 9),
            ('trg_security_audit_refund', 'refunds', 29),
            ('trg_po_slot_release_on_invoice_delete', 'invoices', 9),
            ('trg_audit', 'invoices', 29)
        ) as t(trigger_name, table_name, type_mask)
    loop
        v_type := null;
        v_enabled := '';
        select tg.tgtype::integer, tg.tgenabled::text
          into v_type, v_enabled
          from pg_trigger tg
          join pg_class c on c.oid = tg.tgrelid
          join pg_namespace n on n.oid = c.relnamespace
         where n.nspname = 'public'
           and c.relname = v_item.table_name
           and tg.tgname = v_item.trigger_name
           and not tg.tgisinternal
         limit 1;

        if v_type is null then
            return query select 'Trigger'::text, v_item.trigger_name, false,
                'Trigger belum terpasang di tabel ' || v_item.table_name || '.'::text,
                'Jalankan migrasi terbaru yang sesuai.'::text;
        else
            v_ok := v_enabled <> 'D'
                and (v_type & 31) = v_item.type_mask;
            return query select 'Trigger'::text, v_item.trigger_name, v_ok,
                case when v_ok then 'Aktif di tabel ' || v_item.table_name || '.'::text
                     when v_enabled = 'D' then 'Trigger nonaktif di tabel ' || v_item.table_name || '.'::text
                     else 'Definisi trigger belum sesuai.'::text end,
                case when v_ok then ''::text else 'Jalankan migrasi terbaru yang sesuai.'::text end;
        end if;
    end loop;

    select count(*) into v_count
      from pg_trigger tg
      join pg_class c on c.oid = tg.tgrelid
      join pg_namespace n on n.oid = c.relnamespace
     where n.nspname = 'public'
       and tg.tgname = 'trg_packer_readonly'
       and tg.tgenabled <> 'D'
       and not tg.tgisinternal;
    return query select 'Trigger'::text, 'trg_packer_readonly'::text, v_count >= 10,
        (v_count || ' tabel terpasang.'::text),
        case when v_count >= 10 then ''::text else 'Jalankan supabase/admin-lanjutan.sql lalu supabase/kesehatan-keamanan-admin.sql.'::text end;

    select count(*) into v_count
      from pg_trigger tg
      join pg_class c on c.oid = tg.tgrelid
      join pg_namespace n on n.oid = c.relnamespace
     where n.nspname = 'public'
       and tg.tgname = 'trg_admin_module_guard'
       and tg.tgenabled <> 'D'
       and not tg.tgisinternal;
    return query select 'Trigger'::text, 'trg_admin_module_guard'::text, v_count >= 10,
        (v_count || ' tabel terpasang.'::text),
        case when v_count >= 10 then ''::text else 'Jalankan supabase/kesehatan-keamanan-admin.sql.'::text end;

    -- RLS aktif di tabel inti.
    select string_agg(c.relname, ', ' order by c.relname) into v_missing
      from pg_class c
      join pg_namespace n on n.oid = c.relnamespace
     where n.nspname = 'public'
       and c.relkind = 'r'
       and not c.relrowsecurity
       and c.relname = any (array[
           'admins','profiles','invoices','products','product_variants','vouchers',
           'refunds','broadcast_campaigns','audit_log','po_sessions','po_slots',
           'support_tickets','payment_settings','restock_requests','stockpile_merges',
           'qna_items','qna_categories','site_policies','home_settings','reviews',
           'customer_notes','customer_tags'
       ]);
    return query select 'RLS'::text, 'Tabel inti'::text, v_missing is null,
        case when v_missing is null then 'RLS aktif di semua tabel inti.'::text
             else 'RLS belum aktif: ' || v_missing end,
        case when v_missing is null then ''::text
             else 'Aktifkan RLS pada tabel yang disebut, lalu jalankan migrasi terbaru.'::text end;

    select string_agg(x.tbl || '.' || x.pol, ', ' order by x.tbl, x.pol) into v_missing
      from (values
          ('invoices', 'invoices_admin_semua'),
          ('audit_log', 'audit_log_admin_baca'),
          ('admins', 'admins_owner_ubah'),
          ('profiles', 'profiles_ubah_sendiri'),
          ('refunds', 'refunds_admin_semua'),
          ('broadcast_campaigns', 'broadcast_campaigns_admin_semua'),
          ('products', 'products_admin_semua'),
          ('po_sessions', 'po_sessions_admin_semua')
      ) as x(tbl, pol)
     where not exists (
         select 1 from pg_policies p
          where p.schemaname = 'public'
            and p.tablename = x.tbl
            and p.policyname = x.pol
     );
    return query select 'RLS'::text, 'Policy inti'::text, v_missing is null,
        case when v_missing is null then 'Policy admin utama tersedia.'::text
             else 'Policy belum ada: ' || v_missing end,
        case when v_missing is null then ''::text
             else 'Jalankan supabase/setup.sql lalu migrasi terbaru.'::text end;

    if exists (
        select 1 from pg_policies
         where schemaname = 'public' and tablename = 'audit_log' and cmd in ('INSERT', 'ALL')
    ) then
        return query select 'RLS'::text, 'Audit log hanya baca'::text, false,
            'Ada policy yang mengizinkan penulisan langsung ke audit_log.'::text,
            'Hapus policy tulis itu; audit_log hanya diisi trigger dan fungsi.'::text;
    else
        return query select 'RLS'::text, 'Audit log hanya baca'::text, true,
            'Tidak ada policy tulis langsung ke audit_log.'::text, ''::text;
    end if;
end;
$$;

revoke all on function public.admin_health_check() from public, anon;
grant execute on function public.admin_health_check() to authenticated;

notify pgrst, 'reload schema';

select 'kesehatan-keamanan-admin selesai.' as status;

-- Pemeriksaan cepat setelah dijalankan:
-- select * from public.admin_list();
-- select public.admin_has_module('security');
-- select * from public.admin_health_check();
