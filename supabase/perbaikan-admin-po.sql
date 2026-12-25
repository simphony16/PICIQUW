-- ==================================================
-- PERBAIKAN "new row violates row-level security policy for table po_sessions"
-- ==================================================
-- Jalankan sekali di Supabase Dashboard > SQL Editor > New query, lalu Run.
-- Aman dijalankan berulang.
--
-- Penyebab: email admin yang login belum terdaftar di tabel public.admins,
-- jadi fungsi is_admin() mengembalikan false dan database menolak simpan sesi PO.
-- ==================================================

-- 1. Pastikan tabel admins ada dan email owner terdaftar.
create table if not exists public.admins (
    email      text primary key,
    created_at timestamptz not null default now()
);

insert into public.admins (email)
values ('jcehyungf@gmail.com')
on conflict (email) do nothing;

-- Kalau login admin memakai email lain, tambahkan di sini (hilangkan tanda --):
-- insert into public.admins (email) values ('email-admin-lain@contoh.com') on conflict (email) do nothing;

alter table public.admins enable row level security;

-- 2. is_admin(): admin (termasuk owner) wajib punya faktor MFA terverifikasi
--    dan sesi aal2.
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

grant usage on schema public to anon, authenticated;
grant select, insert, update, delete on public.admins to authenticated;
grant execute on function public.is_admin() to anon, authenticated;

-- 3. Pastikan policy tulis tabel Open PO ada dan memakai is_admin().
alter table public.po_sessions enable row level security;
alter table public.po_slots enable row level security;
alter table public.jastip_requests enable row level security;

drop policy if exists "po_sessions_baca_publik" on public.po_sessions;
create policy "po_sessions_baca_publik" on public.po_sessions
    for select to anon, authenticated
    using (is_active or (select public.is_admin()));

drop policy if exists "po_sessions_admin_semua" on public.po_sessions;
create policy "po_sessions_admin_semua" on public.po_sessions
    for all to authenticated
    using ((select public.is_admin())) with check ((select public.is_admin()));

-- Policy khusus email owner dihapus. Akses admin cukup lewat is_admin() (wajib MFA).
drop policy if exists "po_sessions_owner_semua" on public.po_sessions;

-- Tabel po_slots tidak dibuka untuk anon. Akses publik lewat view po_slots_public.
drop policy if exists "po_slots_baca_publik" on public.po_slots;

drop policy if exists "po_slots_admin_semua" on public.po_slots;
create policy "po_slots_admin_semua" on public.po_slots
    for all to authenticated
    using ((select public.is_admin())) with check ((select public.is_admin()));

drop policy if exists "jastip_admin_semua" on public.jastip_requests;
create policy "jastip_admin_semua" on public.jastip_requests
    for all to authenticated
    using ((select public.is_admin())) with check ((select public.is_admin()));

drop policy if exists "admins_admin_semua" on public.admins;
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

grant select on public.po_sessions to anon, authenticated;
grant insert, update, delete on public.po_sessions to authenticated;
revoke select on public.po_slots from anon;
grant select on public.po_slots to authenticated;
grant insert, update, delete on public.po_slots to authenticated;
revoke all on public.jastip_requests from anon, authenticated;
grant select, update, delete on public.jastip_requests to authenticated;

-- 4. Cek hasil: email di bawah harus berisi email login admin kamu.
select email from public.admins order by created_at;

-- 5. Daftar policy tabel Open PO. Harus ada po_sessions_admin_semua;
--    po_sessions_owner_semua sudah dihapus.
select policyname, cmd, roles::text
  from pg_policies
 where schemaname = 'public' and tablename = 'po_sessions'
 order by policyname;
