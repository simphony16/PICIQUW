-- Perbaiki jam tutup PO, cegah salah input, dan simpan permintaan
-- "Ingatkan aku saat PO buka".
--
-- Jalankan di SQL Editor Supabase. Aman dijalankan ulang.

-- 1. Perbaiki sesi Hearts2Hearts B1 yang tutup sebelum dibuka.
--    opens_at 2026-12-11 08:33 UTC, closes_at 08:33 UTC (di menit yang sama).
--    Jam tutup di bawah disamakan dengan batch B1 yang lain, 11 Des 17:00 WIB.
--    Ganti jamnya kalau maksud aslinya berbeda.
update public.po_sessions
set closes_at = timestamptz '2026-12-11 17:00:00+07'
where id = 'f97777c0-6ea6-42c0-95ad-2792df96436c'
  and opens_at > closes_at;

-- 2. Cegah salah input: jam tutup wajib sesudah jam buka.
--    Aman dijalankan ulang: constraint hanya dipasang kalau belum ada.
do $$
begin
    if not exists (
        select 1
          from pg_constraint
         where conname = 'po_waktu_valid'
           and conrelid = 'public.po_sessions'::regclass
    ) then
        alter table public.po_sessions
            add constraint po_waktu_valid check (closes_at > opens_at) not valid;
    end if;
end $$;

alter table public.po_sessions validate constraint po_waktu_valid;

-- 3. Permintaan "Ingatkan aku saat PO buka".
create table if not exists public.po_reminders (
    id            bigserial primary key,
    session_id    uuid references public.po_sessions(id) on delete set null,
    session_title text,
    contact       text not null,
    client_key    text,
    created_at    timestamptz not null default now(),
    notified_at   timestamptz
);

alter table public.po_reminders add column if not exists client_key text;
create index if not exists po_reminders_pending_idx
    on public.po_reminders (created_at desc) where notified_at is null;

alter table public.po_reminders enable row level security;

revoke all on public.po_reminders from anon, authenticated;
grant select, update, delete on public.po_reminders to authenticated;   -- dibatasi policy admin
grant usage, select on sequence public.po_reminders_id_seq to authenticated;

drop policy if exists po_reminders_admin on public.po_reminders;
create policy po_reminders_admin on public.po_reminders
    for all to authenticated
    using ((select public.is_admin())) with check ((select public.is_admin()));

-- Pembeli tanpa akun meminta lewat fungsi ini. Dibatasi 3 permintaan per
-- jaringan per jam, sama seperti permintaan restock.
create or replace function public.request_po_reminder(p_session_id uuid, p_contact text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
    v_key     text := public.request_client_key();
    v_contact text := left(btrim(coalesce(p_contact, '')), 80);
    v_title   text;
    v_recent  integer;
begin
    if v_contact = '' then
        raise exception 'Isi LINE/WhatsApp dulu supaya admin bisa mengabarimu.' using errcode = 'P0001';
    end if;

    if p_session_id is not null then
        select coalesce(s.title, 'Open PO') into v_title
          from public.po_sessions s
         where s.id = p_session_id;

        if v_title is null then
            raise exception 'Sesi PO tidak ditemukan.' using errcode = 'P0001';
        end if;
    else
        v_title := 'Open PO berikutnya';
    end if;

    select count(*) into v_recent
      from public.po_reminders r
     where r.client_key = v_key
       and r.created_at > now() - interval '1 hour';

    if v_recent >= 3 then
        raise exception 'Sudah ada beberapa permintaan dari jaringan ini. Coba lagi nanti ya.' using errcode = 'P0001';
    end if;

    insert into public.po_reminders (session_id, session_title, contact, client_key)
    values (p_session_id, v_title, v_contact, v_key);
end;
$$;

grant execute on function public.request_po_reminder(uuid, text) to anon, authenticated;
revoke all on function public.request_po_reminder(uuid, text) from public;
