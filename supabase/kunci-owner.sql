-- Jalankan sekali di Supabase Dashboard > SQL Editor.
-- Tujuan: akun owner jcehyungf@gmail.com selalu admin penuh dan tidak bisa
-- dihapus atau diturunkan perannya oleh admin lain.
-- Aman dijalankan berulang kali.

alter table public.admins add column if not exists role text not null default 'admin';

-- Pastikan baris owner ada dan perannya admin penuh.
insert into public.admins (email, role)
values ('jcehyungf@gmail.com', 'admin')
on conflict (email) do update set role = 'admin';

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

revoke all on function public.protect_owner_admin() from public, anon, authenticated;
