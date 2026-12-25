-- ==================================================
-- KEAMANAN ADMIN: MFA WAJIB DAN AKSES OWNER LEWAT is_admin()
-- ==================================================
-- Jalankan setelah supabase/setup.sql, supabase/keamanan-lanjutan.sql,
-- supabase/admin-lanjutan.sql, dan supabase/admin-owner-only.sql.
-- Supabase Dashboard > SQL Editor > New query, tempel file ini, Run.
-- Aman dijalankan berulang.
--
-- Isi:
--   1. Semua akun di tabel admins (termasuk owner) wajib punya faktor MFA
--      terverifikasi dan sesi aal2 sebelum dianggap admin.
--   2. admin_role() membaca peran dari tabel admins dan butuh is_admin().
--   3. admin_list() memberi daftar admin beserta penanda owner untuk dashboard.
--   4. Policy khusus email owner di po_sessions dihapus.
--   5. Policy tulis admins tetap owner-only, tetapi juga wajib is_admin() (aal2).
-- ==================================================

alter table public.admins add column if not exists role text not null default 'admin';

-- Pastikan owner terdaftar di tabel admins. Owner juga wajib MFA seperti admin lain.
insert into public.admins (email, role)
values ('jcehyungf@gmail.com', 'admin')
on conflict (email) do update set role = 'admin';

-- 1. is_admin(): admin + faktor MFA terverifikasi + sesi aal2.
create or replace function public.is_admin()
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
    v_uid     uuid := auth.uid();
    v_email   text := lower(coalesce(auth.jwt() ->> 'email', ''));
    v_has_mfa boolean := false;
begin
    if coalesce(auth.jwt() ->> 'role', '') <> 'authenticated' or v_uid is null then
        return false;
    end if;

    if v_email <> 'jcehyungf@gmail.com'
       and not exists (select 1 from public.admins a where lower(a.email) = v_email) then
        return false;
    end if;

    begin
        select exists (
            select 1 from auth.mfa_factors f
             where f.user_id = v_uid
               and f.status = 'verified'
        ) into v_has_mfa;
    exception when others then
        v_has_mfa := false;
    end;

    if not v_has_mfa then
        return false;
    end if;

    return coalesce(auth.jwt() ->> 'aal', 'aal1') = 'aal2';
end;
$$;

grant execute on function public.is_admin() to anon, authenticated;

-- 2. admin_role(): hanya untuk admin yang sudah lolos MFA.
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

-- 3. admin_list(): daftar admin untuk dashboard, termasuk penanda owner.
create or replace function public.admin_list()
returns table (
    email      text,
    role       text,
    is_owner   boolean,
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
           a.created_at
      from public.admins a
     where public.is_admin()
     order by a.created_at asc;
$$;

revoke all on function public.admin_list() from public, anon;
grant execute on function public.admin_list() to authenticated;

-- 4. Policy khusus email owner di po_sessions dihapus. Cukup lewat is_admin().
drop policy if exists "po_sessions_owner_semua" on public.po_sessions;

-- 5. Pengelolaan admins hanya owner, dan wajib sesi MFA (is_admin()).
drop policy if exists "admins_owner_ubah" on public.admins;
create policy "admins_owner_ubah" on public.admins
    for all to authenticated
    using (
        lower(coalesce(auth.jwt() ->> 'email', '')) = 'jcehyungf@gmail.com'
        and (select public.is_admin())
    )
    with check (
        lower(coalesce(auth.jwt() ->> 'email', '')) = 'jcehyungf@gmail.com'
        and (select public.is_admin())
    );

create or replace function public.guard_admin_owner_only()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
    if auth.uid() is not null
       and (
           lower(coalesce(auth.jwt() ->> 'email', '')) <> 'jcehyungf@gmail.com'
           or not public.is_admin()
       ) then
        raise exception 'Hanya owner dengan sesi 2FA aktif yang bisa menambah atau mengubah admin.'
            using errcode = '42501';
    end if;

    if tg_op in ('INSERT', 'UPDATE')
       and lower(new.email) = 'jcehyungf@gmail.com'
       and new.role <> 'admin' then
        raise exception 'Akun owner harus tetap admin penuh.' using errcode = '42501';
    end if;

    if tg_op = 'DELETE' then
        return old;
    end if;
    return new;
end;
$$;

drop trigger if exists trg_guard_admin_owner_only on public.admins;
create trigger trg_guard_admin_owner_only
    before insert or update or delete on public.admins
    for each row execute function public.guard_admin_owner_only();

revoke all on function public.guard_admin_owner_only() from public, anon, authenticated;

-- Pemeriksaan:
--   select public.is_admin();                -- false kalau tidak punya MFA/aal2
--   select * from public.admin_list();
--   select policyname from pg_policies
--    where schemaname = 'public' and tablename = 'po_sessions';
--   (po_sessions_owner_semua harus sudah tidak ada)
