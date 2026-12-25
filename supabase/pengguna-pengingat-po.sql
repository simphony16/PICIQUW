-- ==================================================
-- PENGINGAT OPEN PO MASUK KE AKUN CUSTOMER
-- ==================================================
-- Jalankan di Supabase Dashboard > SQL Editor > New query, lalu Run.
-- Aman dijalankan berulang. Perlu supabase/po-ingatkan.sql sudah jalan.
--
-- Isi:
--   1. Tautkan permintaan ingatkan PO ke akun customer (po_reminders.user_id).
--   2. Tabel customer_notifications untuk banner pengingat di akun customer.
--   3. RPC mark_po_reminder_notified: admin menandai permintaan dan customer
--      mendapat pengingat di akunnya.
-- ==================================================

-- 1. Tautkan permintaan ke akun yang sedang login.
alter table public.po_reminders
    add column if not exists user_id uuid references auth.users (id) on delete set null;

create index if not exists po_reminders_user_idx
    on public.po_reminders (user_id, notified_at);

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
    v_uid     uuid := auth.uid();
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

    insert into public.po_reminders (session_id, session_title, contact, client_key, user_id)
    values (p_session_id, v_title, v_contact, v_key, v_uid);
end;
$$;

revoke all on function public.request_po_reminder(uuid, text) from public;
grant execute on function public.request_po_reminder(uuid, text) to anon, authenticated;

-- 2. Notifikasi per akun customer.
create table if not exists public.customer_notifications (
    id           bigint generated always as identity primary key,
    user_id      uuid not null references auth.users (id) on delete cascade,
    kind         text not null default 'info',
    title        text not null default '',
    body         text not null default '',
    action_label text not null default '',
    action_url   text not null default '',
    dedupe_key   text,
    read_at      timestamptz,
    dismissed_at timestamptz,
    created_at   timestamptz not null default now()
);
create index if not exists customer_notifications_user_idx
    on public.customer_notifications (user_id, dismissed_at, created_at desc);
create unique index if not exists customer_notifications_dedupe_idx
    on public.customer_notifications (user_id, dedupe_key)
    where dedupe_key is not null;

alter table public.customer_notifications enable row level security;

drop policy if exists "customer_notifications_baca_sendiri" on public.customer_notifications;
create policy "customer_notifications_baca_sendiri" on public.customer_notifications
    for select to authenticated
    using (user_id = auth.uid());

drop policy if exists "customer_notifications_tutup_sendiri" on public.customer_notifications;
create policy "customer_notifications_tutup_sendiri" on public.customer_notifications
    for update to authenticated
    using (user_id = auth.uid())
    with check (user_id = auth.uid());

drop policy if exists "customer_notifications_admin_semua" on public.customer_notifications;
create policy "customer_notifications_admin_semua" on public.customer_notifications
    for all to authenticated
    using ((select public.is_admin()))
    with check ((select public.is_admin()));

revoke all on public.customer_notifications from public, anon, authenticated;
grant select on public.customer_notifications to authenticated;
grant update (read_at, dismissed_at) on public.customer_notifications to authenticated;
grant usage, select on sequence public.customer_notifications_id_seq to authenticated;
grant select, insert, update, delete on public.customer_notifications to service_role;
grant usage, select on sequence public.customer_notifications_id_seq to service_role;

-- 3. Admin menandai permintaan: customer terkait mendapat banner pengingat.
create or replace function public.mark_po_reminder_notified(p_reminder_id bigint)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
    v_r      public.po_reminders;
    v_user   uuid;
    v_title  text;
    v_body   text;
    v_label  text;
begin
    if not public.is_admin() then
        raise exception 'Hanya admin dengan sesi 2FA aktif yang boleh menandai pengingat.' using errcode = '42501';
    end if;

    select * into v_r
      from public.po_reminders
     where id = p_reminder_id
     for update;
    if not found then
        raise exception 'Permintaan tidak ditemukan.' using errcode = 'P0001';
    end if;

    update public.po_reminders
       set notified_at = coalesce(notified_at, now())
     where id = p_reminder_id;

    v_user := v_r.user_id;
    if v_user is null and coalesce(btrim(v_r.contact), '') <> '' then
        select p.user_id into v_user
          from public.profiles p
         where lower(btrim(p.contact)) = lower(btrim(v_r.contact))
         limit 1;
    end if;

    if v_user is null then
        return false;
    end if;

    if exists (
        select 1 from public.customer_notifications n
         where n.user_id = v_user
           and n.dedupe_key = 'po_reminder:' || p_reminder_id
    ) then
        return true;
    end if;

    v_title := 'Open PO sudah dibuka';
    v_body := 'Kamu minta diingatkan untuk '
        || coalesce(nullif(btrim(v_r.session_title), ''), 'Open PO berikutnya')
        || '. Cek jadwal dan slot Open PO terbaru sekarang.';
    v_label := 'Lihat Open PO';

    insert into public.customer_notifications
        (user_id, kind, title, body, action_label, action_url, dedupe_key)
    values
        (v_user, 'po_reminder', v_title, v_body, v_label, '/open-po', 'po_reminder:' || p_reminder_id)
    on conflict (user_id, dedupe_key) where dedupe_key is not null do nothing;

    return true;
end;
$$;

revoke all on function public.mark_po_reminder_notified(bigint) from public, anon;
grant execute on function public.mark_po_reminder_notified(bigint) to authenticated;

notify pgrst, 'reload schema';

select 'pengguna-pengingat-po selesai.' as status;
