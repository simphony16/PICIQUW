-- ==================================================
-- NOTIFIKASI PUSH UNTUK CUSTOMER DAN ADMIN
-- ==================================================
-- Jalankan di Supabase Dashboard > SQL Editor > New query, lalu Run.
-- Aman dijalankan berulang.
--
-- Isi:
--   1. RPC daftar/hapus langganan push (endpoint unik, terhubung ke akun).
--   2. Tabel push_outbox untuk antrean notifikasi push.
--   3. Trigger email_outbox dan customer_notifications -> push_outbox.
--   4. Grant service_role untuk pengirim cron.
-- ==================================================

-- 1. Pastikan tabel langganan push dan kolom akun tersedia.
create table if not exists public.push_subscriptions (
    id           uuid primary key default gen_random_uuid(),
    endpoint     text not null unique,
    p256dh       text not null,
    auth         text not null,
    role         text not null default 'customer' check (role in ('customer', 'admin')),
    label        text not null default '',
    user_id      uuid,
    created_at   timestamptz not null default now(),
    last_seen_at timestamptz not null default now()
);

alter table public.push_subscriptions add column if not exists user_id uuid;
alter table public.push_subscriptions add column if not exists role text not null default 'customer';
alter table public.push_subscriptions add column if not exists label text not null default '';
alter table public.push_subscriptions add column if not exists last_seen_at timestamptz not null default now();
create index if not exists push_subscriptions_user_idx on public.push_subscriptions (user_id);

grant select, insert, update, delete on public.push_subscriptions to service_role;

-- Tidak ada akses tulis langsung dari anon/authenticated. Pendaftaran hanya lewat RPC.
drop policy if exists "push_subscriptions_daftar" on public.push_subscriptions;
revoke insert, update, delete on public.push_subscriptions from anon, authenticated;
grant select on public.push_subscriptions to authenticated;

-- 2. RPC daftar langganan: perangkat yang sama tidak membuat baris ganda.
-- Hanya user login, endpoint harus https + layanan push resmi, dengan batas per akun.
create or replace function public.register_push_subscription(
    p_endpoint text,
    p_p256dh   text,
    p_auth     text,
    p_role     text default 'customer',
    p_label    text default ''
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
    v_endpoint  text := left(btrim(coalesce(p_endpoint, '')), 2000);
    v_p256dh    text := left(btrim(coalesce(p_p256dh, '')), 500);
    v_auth      text := left(btrim(coalesce(p_auth, '')), 500);
    v_label     text := left(btrim(coalesce(p_label, '')), 90);
    v_role      text := case when public.is_admin() then 'admin' else 'customer' end;
    v_uid       uuid := auth.uid();
    v_authority text;
    v_host      text;
    v_sudah_ada boolean;
    v_per_jam   integer;
    v_total     integer;
begin
    if v_uid is null then
        raise exception 'Masuk dulu untuk mengaktifkan notifikasi push.' using errcode = 'P0001';
    end if;

    if v_endpoint = '' or v_p256dh = '' or v_auth = '' then
        raise exception 'Data langganan push tidak lengkap.' using errcode = 'P0001';
    end if;

    if v_endpoint !~ '^https://[^[:space:]@\\]+$' then
        raise exception 'Alamat langganan push tidak valid.' using errcode = 'P0001';
    end if;

    v_authority := lower(substring(v_endpoint from '^https://([^/?#]+)'));
    v_host := split_part(v_authority, ':', 1);

    if not (
        v_host in ('fcm.googleapis.com', 'updates.push.services.mozilla.com', 'web.push.apple.com')
        or v_host ~ '^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)*\.notify\.windows\.com$'
    ) then
        raise exception 'Alamat langganan push bukan layanan push yang didukung.' using errcode = 'P0001';
    end if;

    select exists (
        select 1 from public.push_subscriptions where endpoint = v_endpoint
    ) into v_sudah_ada;

    if not v_sudah_ada then
        select count(*) into v_per_jam
          from public.push_subscriptions
         where user_id = v_uid
           and created_at > now() - interval '1 hour';
        if v_per_jam >= 5 then
            raise exception 'Terlalu banyak pendaftaran perangkat push dalam satu jam. Coba lagi nanti.' using errcode = 'P0001';
        end if;

        select count(*) into v_total
          from public.push_subscriptions
         where user_id = v_uid;
        if v_total >= 20 then
            raise exception 'Batas jumlah perangkat push untuk akun ini sudah tercapai.' using errcode = 'P0001';
        end if;
    end if;

    insert into public.push_subscriptions
        (endpoint, p256dh, auth, role, label, user_id, last_seen_at)
    values
        (v_endpoint, v_p256dh, v_auth, v_role, v_label, v_uid, now())
    on conflict (endpoint) do update
       set p256dh = excluded.p256dh,
           auth = excluded.auth,
           role = excluded.role,
           label = excluded.label,
           user_id = excluded.user_id,
           last_seen_at = now();
end;
$$;

revoke all on function public.register_push_subscription(text, text, text, text, text) from public, anon;
grant execute on function public.register_push_subscription(text, text, text, text, text) to authenticated, service_role;

-- 3. RPC hapus langganan milik perangkat ini.
create or replace function public.unregister_push_subscription(p_endpoint text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
    v_uid uuid := auth.uid();
begin
    if v_uid is null then
        return;
    end if;

    delete from public.push_subscriptions
     where endpoint = btrim(coalesce(p_endpoint, ''))
       and user_id = v_uid;
end;
$$;

revoke all on function public.unregister_push_subscription(text) from public, anon;
grant execute on function public.unregister_push_subscription(text) to authenticated, service_role;

-- 4. Antrean notifikasi push.
create table if not exists public.push_outbox (
    id          bigint generated always as identity primary key,
    user_id     uuid not null references auth.users (id) on delete cascade,
    title       text not null default '',
    body        text not null default '',
    url         text not null default '/',
    dedupe_key  text unique,
    status      text not null default 'pending' check (status in ('pending', 'sent', 'failed', 'skipped')),
    attempts    integer not null default 0,
    last_error  text not null default '',
    created_at  timestamptz not null default now(),
    sent_at     timestamptz
);
create index if not exists push_outbox_status_idx on public.push_outbox (status, created_at);

alter table public.push_outbox enable row level security;
revoke all on public.push_outbox from public, anon, authenticated;
grant select, insert, update, delete on public.push_outbox to service_role;
grant usage, select on sequence public.push_outbox_id_seq to service_role;

create or replace function public.enqueue_push(
    p_user       uuid,
    p_title      text,
    p_body       text,
    p_url        text default '/',
    p_dedupe_key text default null
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
    if p_user is null then return; end if;
    insert into public.push_outbox (user_id, title, body, url, dedupe_key)
    values (
        p_user,
        left(coalesce(p_title, ''), 120),
        left(coalesce(p_body, ''), 500),
        left(coalesce(p_url, '/'), 300),
        p_dedupe_key
    )
    on conflict (dedupe_key) do nothing;
end;
$$;

revoke all on function public.enqueue_push(uuid, text, text, text, text) from public, anon, authenticated;

-- 5. Email transaksional yang sudah ada ikut menjadi notifikasi push.
create or replace function public.enqueue_push_from_email()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
    v_user uuid;
    v_body text;
    v_url  text;
begin
    select u.id into v_user
      from auth.users u
     where lower(u.email) = lower(new.recipient)
     limit 1;

    if v_user is null then
        select p.user_id into v_user
          from public.profiles p
         where lower(btrim(p.email)) = lower(new.recipient)
         limit 1;
    end if;

    if v_user is null then return new; end if;

    v_body := left(regexp_replace(coalesce(new.body, ''), '[[:space:]]+', ' ', 'g'), 180);
    v_url := case
        when new.event in (
            'order_created', 'proof_received', 'proof_rejected', 'payment_paid',
            'order_packed', 'order_shipped', 'tracking_available',
            'payment_reminder', 'support_ticket_reply'
        ) then '/profil'
        when new.event = 'po_closing' then '/open-po'
        when new.event = 'restock_available' then '/marketplace'
        when new.event = 'support_ticket_new' then '/?page=dashboard'
        else '/'
    end;

    perform public.enqueue_push(v_user, new.subject, v_body, v_url, 'email:' || new.id);
    return new;
end;
$$;

-- 6. Banner notifikasi akun (mis. pengingat PO) juga dikirim sebagai push.
create or replace function public.enqueue_push_from_customer_notification()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
    perform public.enqueue_push(
        new.user_id,
        new.title,
        new.body,
        coalesce(nullif(btrim(new.action_url), ''), '/profil'),
        'customer_notif:' || new.id
    );
    return new;
end;
$$;

do $$
begin
    if to_regclass('public.email_outbox') is not null then
        execute 'drop trigger if exists trg_enqueue_push_from_email on public.email_outbox';
        execute 'create trigger trg_enqueue_push_from_email after insert on public.email_outbox for each row execute function public.enqueue_push_from_email()';
    end if;

    if to_regclass('public.customer_notifications') is not null then
        execute 'drop trigger if exists trg_enqueue_push_from_customer_notification on public.customer_notifications';
        execute 'create trigger trg_enqueue_push_from_customer_notification after insert on public.customer_notifications for each row execute function public.enqueue_push_from_customer_notification()';
    end if;
end $$;

notify pgrst, 'reload schema';

select 'notifikasi-push-customer selesai.' as status;
