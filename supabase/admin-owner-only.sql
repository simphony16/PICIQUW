-- Jalankan sekali di Supabase Dashboard > SQL Editor.
-- Tujuan: hanya owner jcehyungf@gmail.com yang bisa menambah, mengubah peran,
-- atau menghapus admin lain. Admin penuh biasa hanya bisa melihat daftar admin.
-- Akun owner tetap admin penuh dan tidak bisa dihapus atau diturunkan.
-- Aman dijalankan berulang kali.

alter table public.admins add column if not exists role text not null default 'admin';

insert into public.admins (email, role)
values ('jcehyungf@gmail.com', 'admin')
on conflict (email) do update set role = 'admin';

-- Izin tulis dasar untuk owner. Policy di bawah yang membatasi barisnya.
grant select, insert, update, delete on public.admins to authenticated;

-- Buang policy lama yang membolehkan semua admin menulis.
drop policy if exists "admins_admin_ubah" on public.admins;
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

-- Penjaga tambahan: tolak semua perubahan dari sesi login selain owner.
-- Permintaan service role dari server (tanpa auth.uid) tetap boleh, karena
-- endpoint /api/kelola-admin sudah memeriksa owner lebih dulu.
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

-- Kunci akun owner dari ubah peran atau hapus.
create or replace function public.protect_owner_admin()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
    if lower(old.email) = 'jcehyungf@gmail.com' then
        if tg_op = 'DELETE' then
            raise exception 'Akun owner tidak bisa dihapus.' using errcode = '42501';
        end if;

        if lower(new.email) <> lower(old.email) then
            raise exception 'Email akun owner tidak bisa diubah.' using errcode = '42501';
        end if;

        if new.role <> 'admin' then
            raise exception 'Akun owner harus tetap admin penuh.' using errcode = '42501';
        end if;
    end if;

    if tg_op = 'DELETE' then
        return old;
    end if;
    return new;
end;
$$;

drop trigger if exists trg_protect_owner_admin on public.admins;
create trigger trg_protect_owner_admin
    before update or delete on public.admins
    for each row execute function public.protect_owner_admin();

revoke all on function public.guard_admin_owner_only() from public, anon, authenticated;
revoke all on function public.protect_owner_admin() from public, anon, authenticated;

-- Pemeriksaan: policy tabel admins harus berisi admins_owner_ubah.
select policyname, cmd, roles::text
  from pg_policies
 where schemaname = 'public' and tablename = 'admins'
 order by policyname;
