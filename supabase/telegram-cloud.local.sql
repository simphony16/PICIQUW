-- File lokal: sudah berisi secret cron. Jangan di-commit.
do $$
declare
    v_id uuid;
begin
    select id into v_id from vault.secrets where name = 'piciquw_telegram_cron_secret' limit 1;
    if v_id is null then
        perform vault.create_secret('01f4c9e1a01506657e420d20a7421a05f465064d304ebbe0', 'piciquw_telegram_cron_secret', 'Secret cron bot Telegram PICIQUW');
    else
        perform vault.update_secret(v_id, '01f4c9e1a01506657e420d20a7421a05f465064d304ebbe0');
    end if;
end $$;

-- ==================================================
-- BOT TELEGRAM 24 JAM TANPA LAPTOP
-- ==================================================
-- File ini menyiapkan:
--   1. Tabel telegram_bot_state untuk status bot (snapshot, antrean, lease).
--   2. Fungsi lease supaya dua siklus bot tidak jalan bersamaan.
--   3. Fungsi pemicu yang memanggil endpoint /api/telegram-cron tiap menit.
--   4. Jadwal Supabase Cron (pg_cron + pg_net).
--
-- Sebelum menjalankan file ini, jalankan dulu supabase/telegram-cloud.local.sql
-- atau isi secret cron di Vault dengan nama piciquw_telegram_cron_secret.
-- Pastikan ekstensi pg_cron dan pg_net aktif di Database > Extensions.
-- Aman dijalankan ulang.

create extension if not exists pg_cron;
create extension if not exists pg_net;

create table if not exists public.telegram_bot_state (
    key        text primary key,
    value      jsonb not null default '{}'::jsonb,
    updated_at timestamptz not null default now()
);

alter table public.telegram_bot_state enable row level security;
revoke all on public.telegram_bot_state from public, anon, authenticated;
grant all on public.telegram_bot_state to service_role;

create table if not exists public.bot_status (
    id        text primary key default 'bot',
    last_seen timestamptz not null default now(),
    note      text not null default ''
);
insert into public.bot_status (id) values ('bot') on conflict (id) do nothing;

alter table public.bot_status enable row level security;
revoke all on public.bot_status from public, anon, authenticated;
grant select on public.bot_status to authenticated;
grant all on public.bot_status to service_role;

drop policy if exists bot_status_admin_baca on public.bot_status;
create policy bot_status_admin_baca on public.bot_status
    for select to authenticated
    using ((select public.is_admin()));

-- Lease 50 detik: cron berjalan tiap menit, jadi tidak ada dua siklus
-- yang mengirim notifikasi ganda.
create or replace function public.telegram_bot_acquire_lease(p_seconds integer default 50)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
    v_now timestamptz := now();
    v_seconds integer := greatest(5, least(coalesce(p_seconds, 50), 300));
begin
    insert into public.telegram_bot_state as s (key, value, updated_at)
    values ('lease', '{}'::jsonb, v_now)
    on conflict (key) do update
       set updated_at = v_now
     where s.updated_at < v_now - make_interval(secs => v_seconds);

    return found;
end;
$$;

revoke all on function public.telegram_bot_acquire_lease(integer) from public, anon, authenticated;
grant execute on function public.telegram_bot_acquire_lease(integer) to service_role;

create or replace function public.piciquw_telegram_cron_tick()
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
    v_secret  text;
    v_request bigint;
begin
    select ds.decrypted_secret into v_secret
      from vault.decrypted_secrets ds
     where ds.name = 'piciquw_telegram_cron_secret'
     limit 1;

    if v_secret is null or v_secret = '' then
        raise exception 'Secret cron Telegram belum ada di Vault. Jalankan supabase/telegram-cloud.local.sql dulu.';
    end if;

    delete from public.telegram_bot_state
     where key like 'pending:%'
       and updated_at < now() - interval '1 day';

    select net.http_post(
        url := 'https://piciquw-website2-main.vercel.app/api/telegram-cron',
        headers := jsonb_build_object(
            'Content-Type', 'application/json',
            'x-telegram-cron-secret', v_secret
        ),
        body := jsonb_build_object('trigger', 'supabase-cron'),
        timeout_milliseconds := 60000
    ) into v_request;

    return v_request;
end;
$$;

revoke all on function public.piciquw_telegram_cron_tick() from public, anon, authenticated;
grant execute on function public.piciquw_telegram_cron_tick() to postgres, service_role;

do $$
begin
    if exists (select 1 from cron.job where jobname = 'piciquw-telegram-cloud') then
        perform cron.unschedule('piciquw-telegram-cloud');
    end if;
    perform cron.schedule(
        'piciquw-telegram-cloud',
        '* * * * *',
        'select public.piciquw_telegram_cron_tick();'
    );
end;
$$;

-- Pemeriksaan:
--   select jobname, schedule, active from cron.job where jobname = 'piciquw-telegram-cloud';
--   select * from public.bot_status where id = 'bot';
--   select * from net._http_response order by created desc limit 5;
