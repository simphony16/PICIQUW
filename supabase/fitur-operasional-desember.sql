-- ==================================================
-- FITUR OPERASIONAL DESEMBER: OPS CENTER, PACKING, BROADCAST,
-- TIKET SLA, REFUND & PENITIPAN, CRM, ANALITIK, ALAMAT TERSIMPAN
-- ==================================================
-- Jalankan di Supabase Dashboard > SQL Editor > New query, lalu Run.
-- Aman dijalankan berulang. Perlu supabase/setup.sql,
-- supabase/fitur-desember-4.sql, supabase/perbaikan-tiket-admin.sql,
-- supabase/barang-ditimbun.sql, dan supabase/notifikasi-push-customer.sql
-- sudah jalan.
-- ==================================================

-- ==================================================
-- 1. OPS CENTER: heartbeat cron dan akses baca/kirim ulang outbox
-- ==================================================
create table if not exists public.cron_heartbeat (
    id            text primary key,
    last_run      timestamptz,
    last_status   text not null default '',
    last_error    text not null default '',
    detail        jsonb not null default '{}'::jsonb,
    last_alert_at timestamptz,
    last_alert_kind text not null default '',
    updated_at    timestamptz not null default now()
);

alter table public.cron_heartbeat enable row level security;
drop policy if exists "cron_heartbeat_admin_baca" on public.cron_heartbeat;
create policy "cron_heartbeat_admin_baca" on public.cron_heartbeat
    for select to authenticated
    using ((select public.is_admin()));

revoke all on public.cron_heartbeat from public, anon, authenticated;
grant select on public.cron_heartbeat to authenticated;
grant select, insert, update, delete on public.cron_heartbeat to service_role;

-- Admin boleh membaca push_outbox (tanpa hak tulis langsung).
drop policy if exists "push_outbox_admin_baca" on public.push_outbox;
create policy "push_outbox_admin_baca" on public.push_outbox
    for select to authenticated
    using ((select public.is_admin()));
grant select on public.push_outbox to authenticated;

-- Admin boleh membaca email_outbox (sudah ada di perbaikan-email-outbox.sql).
drop policy if exists "email_outbox_admin_baca" on public.email_outbox;
create policy "email_outbox_admin_baca" on public.email_outbox
    for select to authenticated
    using ((select public.is_admin()));
grant select on public.email_outbox to authenticated;

-- Kirim ulang satu baris outbox (email atau push) dari panel admin.
create or replace function public.ops_requeue_outbox(p_kind text, p_id bigint)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
    v_kind text := lower(btrim(coalesce(p_kind, '')));
begin
    if not public.is_admin() then
        raise exception 'Hanya admin dengan sesi 2FA aktif yang boleh mengirim ulang outbox.' using errcode = '42501';
    end if;
    if v_kind not in ('email', 'push') then
        raise exception 'Jenis outbox tidak dikenal.' using errcode = 'P0001';
    end if;
    if p_id is null then
        raise exception 'ID outbox wajib diisi.' using errcode = 'P0001';
    end if;

    if v_kind = 'email' then
        update public.email_outbox
           set status = 'pending', attempts = 0, last_error = '', sent_at = null
         where id = p_id;
    else
        update public.push_outbox
           set status = 'pending', attempts = 0, last_error = '', sent_at = null
         where id = p_id;
    end if;
end;
$$;
revoke all on function public.ops_requeue_outbox(text, bigint) from public, anon;
grant execute on function public.ops_requeue_outbox(text, bigint) to authenticated, service_role;

-- ==================================================
-- 2. ANTREAN PACKING: tandai banyak tagihan Dikemas
-- ==================================================
create or replace function public.admin_bulk_mark_packed(p_ids uuid[])
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
    v_count integer := 0;
begin
    if not public.is_admin() then
        raise exception 'Hanya admin dengan sesi 2FA aktif yang boleh menandai paket.' using errcode = '42501';
    end if;
    if p_ids is null or array_length(p_ids, 1) is null then
        return 0;
    end if;

    update public.invoices
       set shipping_status = 'Dikemas',
           packed_at = coalesce(packed_at, now())
     where id = any (p_ids)
       and status = 'Lunas'
       and coalesce(shipping_status, '') = ''
       and coalesce(delivery_option, '') <> 'ditimbun'
       and cancelled_at is null
       and batch_info <> 'DP Open PO';
    get diagnostics v_count = row_count;

    if v_count > 0 then
        insert into public.audit_log (actor_email, table_name, action, summary)
        values (coalesce(auth.jwt() ->> 'email', 'admin'), 'invoices', 'bulk_packed',
                'Tandai Dikemas ' || v_count || ' tagihan dari antrean packing');
    end if;
    return v_count;
end;
$$;
revoke all on function public.admin_bulk_mark_packed(uuid[]) from public, anon;
grant execute on function public.admin_bulk_mark_packed(uuid[]) to authenticated, service_role;

-- ==================================================
-- 3. NOTIFIKASI BROADCAST: kampanye push/email per segmen
-- ==================================================
create table if not exists public.broadcast_campaigns (
    id            uuid primary key default gen_random_uuid(),
    title         text not null default '',
    body          text not null default '',
    url           text not null default '/',
    channels      text[] not null default array['push']::text[],
    segment       text not null default 'all' check (segment in ('all', 'repeat', 'new', 'po', 'restock', 'wishlist')),
    status        text not null default 'scheduled' check (status in ('scheduled', 'sending', 'sent', 'cancelled', 'failed')),
    scheduled_at  timestamptz not null default now(),
    sent_at       timestamptz,
    created_by    text not null default '',
    stats         jsonb not null default '{}'::jsonb,
    created_at    timestamptz not null default now()
);
create index if not exists broadcast_campaigns_status_idx
    on public.broadcast_campaigns (status, scheduled_at);

alter table public.broadcast_campaigns enable row level security;
drop policy if exists "broadcast_campaigns_admin_semua" on public.broadcast_campaigns;
create policy "broadcast_campaigns_admin_semua" on public.broadcast_campaigns
    for all to authenticated
    using ((select public.is_admin()))
    with check ((select public.is_admin()));

revoke all on public.broadcast_campaigns from public, anon, authenticated;
grant select, insert, update, delete on public.broadcast_campaigns to authenticated;
grant select, insert, update, delete on public.broadcast_campaigns to service_role;

create or replace function public.admin_save_broadcast(
    p_title text,
    p_body text,
    p_url text default '/',
    p_channels text[] default array['push']::text[],
    p_segment text default 'all',
    p_scheduled_at timestamptz default now()
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
    v_title    text := left(btrim(coalesce(p_title, '')), 120);
    v_body     text := left(btrim(coalesce(p_body, '')), 1000);
    v_url      text := left(btrim(coalesce(p_url, '')), 300);
    v_segment  text := lower(btrim(coalesce(p_segment, 'all')));
    v_channels text[];
    v_at       timestamptz := coalesce(p_scheduled_at, now());
    v_id       uuid;
begin
    if not public.is_admin() then
        raise exception 'Hanya admin dengan sesi 2FA aktif yang boleh membuat broadcast.' using errcode = '42501';
    end if;
    if v_title = '' or v_body = '' then
        raise exception 'Judul dan isi broadcast wajib diisi.' using errcode = 'P0001';
    end if;

    select array_agg(distinct c) into v_channels
      from unnest(coalesce(p_channels, '{}'::text[])) c
     where c in ('push', 'email', 'popup');
    if v_channels is null or array_length(v_channels, 1) is null then
        raise exception 'Pilih minimal satu saluran: push, email, atau popup website.' using errcode = 'P0001';
    end if;

    if v_segment not in ('all', 'repeat', 'new', 'po', 'restock', 'wishlist') then
        v_segment := 'all';
    end if;

    if v_url = '' then v_url := '/'; end if;
    if v_url ~ '^/' then
        if v_url ~ '^//' or v_url ~ '[\\[:space:]]' then
            raise exception 'Link tujuan harus berupa path /... atau URL https:// yang valid.' using errcode = 'P0001';
        end if;
    elsif v_url !~ '^https://[A-Za-z0-9.-]+([/?#][^[:space:]\\]*)?$' then
        raise exception 'Link tujuan harus berupa path /... atau URL https:// yang valid.' using errcode = 'P0001';
    end if;

    insert into public.broadcast_campaigns
        (title, body, url, channels, segment, status, scheduled_at, created_by)
    values
        (v_title, v_body, v_url, v_channels, v_segment, 'scheduled', v_at,
         coalesce(auth.jwt() ->> 'email', 'admin'))
    returning id into v_id;

    insert into public.audit_log (actor_email, table_name, action, row_id, summary)
    values (coalesce(auth.jwt() ->> 'email', 'admin'), 'broadcast_campaigns', 'insert', v_id::text,
            'Broadcast: ' || v_title || ' (' || array_to_string(v_channels, '+') || ', ' || v_segment || ')');
    return v_id;
end;
$$;
revoke all on function public.admin_save_broadcast(text, text, text, text[], text, timestamptz) from public, anon;
grant execute on function public.admin_save_broadcast(text, text, text, text[], text, timestamptz) to authenticated, service_role;

create or replace function public.admin_cancel_broadcast(p_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
    if not public.is_admin() then
        raise exception 'Hanya admin dengan sesi 2FA aktif yang boleh membatalkan broadcast.' using errcode = '42501';
    end if;
    update public.broadcast_campaigns
       set status = 'cancelled'
     where id = p_id and status = 'scheduled';
end;
$$;
revoke all on function public.admin_cancel_broadcast(uuid) from public, anon;
grant execute on function public.admin_cancel_broadcast(uuid) to authenticated, service_role;

-- Dipanggil cron atau admin. Mengubah kampanye jatuh tempo menjadi antrean outbox.
create or replace function public.process_broadcast_campaigns()
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
    v_camp   public.broadcast_campaigns;
    v_user   record;
    v_push   integer;
    v_email  integer;
    v_total  integer := 0;
begin
    if not (public.is_admin() or auth.role() = 'service_role') then
        raise exception 'Hanya admin atau cron yang boleh memproses broadcast.' using errcode = '42501';
    end if;

    for v_camp in
        select * from public.broadcast_campaigns
         where status = 'scheduled' and scheduled_at <= now()
         order by scheduled_at asc
         limit 10
    loop
        update public.broadcast_campaigns
           set status = 'sending'
         where id = v_camp.id and status = 'scheduled';
        if not found then continue; end if;

        v_push := 0;
        v_email := 0;

        for v_user in
            select p.user_id, lower(btrim(coalesce(p.email, ''))) as email, coalesce(nullif(btrim(p.full_name), ''), 'Kak') as name
              from public.profiles p
             where (
                case v_camp.segment
                    when 'all' then true
                    when 'repeat' then (select count(*) from public.invoices i where i.user_id = p.user_id and i.status = 'Lunas') >= 2
                    when 'new' then (select count(*) from public.invoices i where i.user_id = p.user_id and i.status = 'Lunas') <= 1
                    when 'po' then exists (
                        select 1 from public.po_slots s
                          join public.invoices i on upper(btrim(i.invoice_code)) = upper(btrim(s.invoice_code))
                         where i.user_id = p.user_id
                    )
                    when 'restock' then exists (
                        select 1 from public.restock_requests r
                         where coalesce(btrim(r.contact), '') <> ''
                           and lower(btrim(r.contact)) = lower(btrim(coalesce(p.contact, '')))
                    )
                    when 'wishlist' then exists (
                        select 1 from public.wishlists w where w.user_id = p.user_id
                    )
                    else false
                end
             )
        loop
            if 'push' = any (v_camp.channels) then
                insert into public.push_outbox (user_id, title, body, url, dedupe_key)
                values (v_user.user_id, v_camp.title, v_camp.body, v_camp.url,
                        'broadcast:' || v_camp.id::text || ':push:' || v_user.user_id::text)
                on conflict (dedupe_key) do nothing;
                if found then v_push := v_push + 1; end if;
            end if;

            if 'email' = any (v_camp.channels) and v_user.email <> '' then
                insert into public.email_outbox (event, recipient, subject, body, dedupe_key)
                values ('broadcast', v_user.email, v_camp.title,
                        left(v_camp.body || E'\n\nBuka PICIQUW: ' || v_camp.url, 4000),
                        'broadcast:' || v_camp.id::text || ':email:' || v_user.user_id::text)
                on conflict (dedupe_key) do nothing;
                if found then v_email := v_email + 1; end if;
            end if;
        end loop;

        update public.broadcast_campaigns
           set status = 'sent',
               sent_at = now(),
               stats = jsonb_build_object('push', v_push, 'email', v_email)
         where id = v_camp.id;
        v_total := v_total + 1;
    end loop;

    return v_total;
end;
$$;
revoke all on function public.process_broadcast_campaigns() from public, anon;
grant execute on function public.process_broadcast_campaigns() to authenticated, service_role;

-- ==================================================
-- 4. TIKET OPERASIONAL: SLA respons, notifikasi push admin
-- ==================================================
alter table public.support_tickets add column if not exists first_response_at timestamptz;
alter table public.support_tickets add column if not exists sla_due_at timestamptz;
update public.support_tickets
   set sla_due_at = coalesce(created_at, now()) + interval '24 hours'
 where sla_due_at is null;
alter table public.support_tickets alter column sla_due_at set default (now() + interval '24 hours');

create or replace function public.set_support_ticket_sla()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
    if new.sla_due_at is null then
        new.sla_due_at := coalesce(new.created_at, now()) + interval '24 hours';
    end if;
    return new;
end;
$$;
drop trigger if exists trg_set_support_ticket_sla on public.support_tickets;
create trigger trg_set_support_ticket_sla
    before insert on public.support_tickets
    for each row execute function public.set_support_ticket_sla();

-- Catat waktu balasan admin pertama untuk menghitung SLA.
create or replace function public.stamp_ticket_first_response()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
    if new.sender = 'admin' then
        update public.support_tickets
           set first_response_at = coalesce(first_response_at, now())
         where id = new.ticket_id;
    end if;
    return new;
end;
$$;
drop trigger if exists trg_stamp_ticket_first_response on public.support_ticket_messages;
create trigger trg_stamp_ticket_first_response
    after insert on public.support_ticket_messages
    for each row execute function public.stamp_ticket_first_response();

-- Push ke admin saat tiket baru dibuat, bukan hanya email.
create or replace function public.enqueue_admin_push_on_ticket()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
    v_admin record;
    v_body  text;
begin
    v_body := left(coalesce(nullif(btrim(new.customer_name), ''), 'Customer')
        || ' (' || coalesce(nullif(btrim(new.contact), ''), '-') || '): '
        || coalesce(new.category, 'Lainnya') || ' - '
        || regexp_replace(coalesce(new.message, ''), '[[:space:]]+', ' ', 'g'), 180);

    for v_admin in
        select u.id as user_id
          from public.admins a
          join auth.users u on lower(u.email) = lower(btrim(a.email))
         where coalesce(btrim(a.email), '') <> ''
    loop
        perform public.enqueue_push(
            v_admin.user_id,
            'Tiket bantuan baru: ' || coalesce(new.invoice_code, '-'),
            v_body,
            '/?page=dashboard',
            'ticket-new:' || new.id::text || ':' || v_admin.user_id::text
        );
    end loop;
    return new;
end;
$$;
drop trigger if exists trg_enqueue_admin_push_on_ticket on public.support_tickets;
create trigger trg_enqueue_admin_push_on_ticket
    after insert on public.support_tickets
    for each row execute function public.enqueue_admin_push_on_ticket();

drop function if exists public.admin_list_support_tickets();
create function public.admin_list_support_tickets()
returns table (
    id                uuid,
    invoice_code      text,
    user_id           uuid,
    customer_name     text,
    contact           text,
    category          text,
    message           text,
    status            text,
    assigned_to       text,
    admin_reply       text,
    created_at        timestamptz,
    updated_at        timestamptz,
    first_response_at timestamptz,
    sla_due_at        timestamptz,
    messages          jsonb
)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
    if not public.is_admin() then
        raise exception 'Hanya admin dengan sesi 2FA aktif yang boleh melihat tiket.' using errcode = '42501';
    end if;

    return query
    select t.id, t.invoice_code, t.user_id, t.customer_name, t.contact, t.category,
           t.message, t.status, t.assigned_to, t.admin_reply, t.created_at, t.updated_at,
           t.first_response_at, t.sla_due_at,
           coalesce((
               select jsonb_agg(jsonb_build_object(
                   'sender', m.sender, 'message', m.message,
                   'author', m.author, 'created_at', m.created_at
               ) order by m.created_at)
                 from public.support_ticket_messages m
                where m.ticket_id = t.id
           ), '[]'::jsonb) as messages
      from public.support_tickets t
     order by t.created_at desc
     limit 100;
end;
$$;
revoke all on function public.admin_list_support_tickets() from public, anon;
grant execute on function public.admin_list_support_tickets() to authenticated;

-- ==================================================
-- 5. BUKU REFUND DAN PENITIPAN BARANG DITIMBUN
-- ==================================================
create table if not exists public.refunds (
    id            bigint generated always as identity primary key,
    invoice_code  text not null default '',
    user_id       uuid references auth.users (id) on delete set null,
    customer_name text not null default '',
    amount        numeric not null default 0 check (amount >= 0),
    reason        text not null default '',
    proof_url     text not null default '',
    status        text not null default 'Diajukan' check (status in ('Diajukan', 'Disetujui', 'Ditolak', 'Dibayar')),
    note          text not null default '',
    created_at    timestamptz not null default now(),
    updated_at    timestamptz not null default now()
);
create index if not exists refunds_created_idx on public.refunds (created_at desc);
create index if not exists refunds_invoice_idx on public.refunds (invoice_code);

alter table public.refunds enable row level security;
drop policy if exists "refunds_admin_semua" on public.refunds;
create policy "refunds_admin_semua" on public.refunds
    for all to authenticated
    using ((select public.is_admin()))
    with check ((select public.is_admin()));
drop policy if exists "refunds_baca_sendiri" on public.refunds;
create policy "refunds_baca_sendiri" on public.refunds
    for select to authenticated
    using (user_id = auth.uid());

revoke all on public.refunds from public, anon, authenticated;
grant select, insert, update, delete on public.refunds to authenticated;
grant usage, select on sequence public.refunds_id_seq to authenticated;
grant all on public.refunds to service_role;
grant usage, select on sequence public.refunds_id_seq to service_role;

create or replace function public.touch_refund_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
    new.updated_at := now();
    return new;
end;
$$;
drop trigger if exists trg_touch_refund_updated_at on public.refunds;
create trigger trg_touch_refund_updated_at
    before update on public.refunds
    for each row execute function public.touch_refund_updated_at();

-- Kolom masa penitipan pada tagihan ditimbun.
alter table public.invoices add column if not exists stockpile_since timestamptz;
alter table public.invoices add column if not exists stockpile_days integer not null default 30;
alter table public.invoices add column if not exists stockpile_reminder_sent_at timestamptz;

update public.invoices
   set stockpile_since = coalesce(lunas_at, paid_at_server, created_at, now())
 where delivery_option = 'ditimbun'
   and status = 'Lunas'
   and stockpile_since is null;

create or replace function public.set_invoice_stockpile_since()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
    if new.delivery_option = 'ditimbun' and new.status = 'Lunas' and new.stockpile_since is null then
        new.stockpile_since := coalesce(new.lunas_at, new.paid_at_server, now());
    end if;
    if new.stockpile_days is null or new.stockpile_days < 1 then
        new.stockpile_days := 30;
    end if;
    if new.stockpile_days > 365 then
        new.stockpile_days := 365;
    end if;
    return new;
end;
$$;
drop trigger if exists trg_set_invoice_stockpile_since on public.invoices;
create trigger trg_set_invoice_stockpile_since
    before insert or update on public.invoices
    for each row execute function public.set_invoice_stockpile_since();

-- Pengingat otomatis H-3 sebelum masa penitipan habis, lalu diulang tiap 7 hari.
create or replace function public.process_stockpile_reminders()
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
    v_inv   record;
    v_email text;
    v_due   timestamptz;
    v_count integer := 0;
begin
    if not (public.is_admin() or auth.role() = 'service_role') then
        raise exception 'Hanya admin atau cron yang boleh memproses pengingat penitipan.' using errcode = '42501';
    end if;

    for v_inv in
        select i.id, i.invoice_code, i.user_id, i.customer_name, i.stockpile_since, i.stockpile_days
          from public.invoices i
         where i.delivery_option = 'ditimbun'
           and i.status = 'Lunas'
           and i.user_id is not null
           and i.stockpile_since is not null
           and now() >= i.stockpile_since + make_interval(days => greatest(1, least(coalesce(i.stockpile_days, 30), 365))) - interval '3 days'
           and (i.stockpile_reminder_sent_at is null or i.stockpile_reminder_sent_at < now() - interval '7 days')
         order by i.stockpile_since asc
         limit 50
    loop
        v_due := v_inv.stockpile_since + make_interval(days => greatest(1, least(coalesce(v_inv.stockpile_days, 30), 365)));

        insert into public.customer_notifications
            (user_id, kind, title, body, action_label, action_url, dedupe_key)
        values (
            v_inv.user_id,
            'stockpile',
            'Masa penitipan hampir berakhir',
            'Barang ditimbun untuk tagihan ' || v_inv.invoice_code || ' sudah disimpan sejak '
                || to_char(v_inv.stockpile_since, 'DD-MM-YYYY') || '. Masa penitipan berakhir '
                || to_char(v_due, 'DD-MM-YYYY') || '. Hubungi admin bila ingin dikirim atau diperpanjang.',
            'Lihat barang ditimbun',
            '/profil',
            'stockpile:' || v_inv.invoice_code || ':' || to_char(now(), 'YYYY-MM-DD')
        )
        on conflict do nothing;

        select lower(btrim(coalesce(p.email, ''))) into v_email
          from public.profiles p where p.user_id = v_inv.user_id limit 1;
        if coalesce(v_email, '') <> '' then
            perform public.enqueue_email(
                'stockpile_reminder',
                v_email,
                'Pengingat penitipan barang: ' || v_inv.invoice_code,
                'Halo ' || coalesce(nullif(btrim(v_inv.customer_name), ''), 'Kak') || E',\n\n'
                    || 'Barang ditimbun untuk tagihan ' || v_inv.invoice_code || ' sudah disimpan sejak '
                    || to_char(v_inv.stockpile_since, 'DD-MM-YYYY') || '.' || E'\n'
                    || 'Masa penitipan berakhir ' || to_char(v_due, 'DD-MM-YYYY')
                    || ' (masa simpan ' || v_inv.stockpile_days || ' hari).' || E'\n\n'
                    || 'Buka Profil Saya di situs PICIQUW untuk melihat barang ditimbun, atau hubungi admin untuk dikirim/diperpanjang.'
                    || E'\n\nSalam,\nPICIQUW',
                'stockpile-email:' || v_inv.invoice_code || ':' || to_char(now(), 'YYYY-MM-DD')
            );
        end if;

        update public.invoices
           set stockpile_reminder_sent_at = now()
         where id = v_inv.id;
        v_count := v_count + 1;
    end loop;

    return v_count;
end;
$$;
revoke all on function public.process_stockpile_reminders() from public, anon;
grant execute on function public.process_stockpile_reminders() to authenticated, service_role;

create or replace function public.admin_save_stockpile(p_invoice_id uuid, p_days integer)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
    v_days integer := greatest(1, least(coalesce(p_days, 30), 365));
begin
    if not public.is_admin() then
        raise exception 'Hanya admin dengan sesi 2FA aktif yang boleh mengubah masa penitipan.' using errcode = '42501';
    end if;
    update public.invoices
       set stockpile_days = v_days,
           stockpile_reminder_sent_at = null
     where id = p_invoice_id
       and delivery_option = 'ditimbun'
       and status = 'Lunas';
    if not found then
        raise exception 'Barang ditimbun tidak ditemukan.' using errcode = 'P0001';
    end if;
end;
$$;
revoke all on function public.admin_save_stockpile(uuid, integer) from public, anon;
grant execute on function public.admin_save_stockpile(uuid, integer) to authenticated;

create or replace function public.admin_remind_stockpile(p_invoice_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
    v_inv   public.invoices;
    v_email text;
    v_due   timestamptz;
begin
    if not public.is_admin() then
        raise exception 'Hanya admin dengan sesi 2FA aktif yang boleh mengirim pengingat penitipan.' using errcode = '42501';
    end if;
    select * into v_inv from public.invoices where id = p_invoice_id;
    if not found or v_inv.delivery_option <> 'ditimbun' or v_inv.status <> 'Lunas' then
        raise exception 'Barang ditimbun tidak ditemukan.' using errcode = 'P0001';
    end if;

    v_due := coalesce(v_inv.stockpile_since, v_inv.lunas_at, v_inv.paid_at_server, v_inv.created_at, now())
        + make_interval(days => greatest(1, least(coalesce(v_inv.stockpile_days, 30), 365)));

    if v_inv.user_id is not null then
        insert into public.customer_notifications
            (user_id, kind, title, body, action_label, action_url, dedupe_key)
        values (
            v_inv.user_id, 'stockpile', 'Pengingat penitipan barang',
            'Admin mengingatkan masa penitipan tagihan ' || v_inv.invoice_code || ' berakhir '
                || to_char(v_due, 'DD-MM-YYYY') || '. Hubungi admin untuk pengiriman atau perpanjangan.',
            'Lihat barang ditimbun', '/profil',
            'stockpile-manual:' || v_inv.invoice_code || ':' || to_char(now(), 'YYYY-MM-DD HH24:MI')
        )
        on conflict do nothing;
    end if;

    select lower(btrim(coalesce(p.email, ''))) into v_email
      from public.profiles p where p.user_id = v_inv.user_id limit 1;
    if coalesce(v_email, '') <> '' then
        perform public.enqueue_email(
            'stockpile_reminder',
            v_email,
            'Pengingat penitipan barang: ' || v_inv.invoice_code,
            'Halo ' || coalesce(nullif(btrim(v_inv.customer_name), ''), 'Kak') || E',\n\n'
                || 'Admin mengingatkan masa penitipan barang untuk tagihan ' || v_inv.invoice_code
                || ' berakhir ' || to_char(v_due, 'DD-MM-YYYY') || '.' || E'\n\n'
                || 'Buka Profil Saya di situs PICIQUW atau hubungi admin untuk pengiriman/perpanjangan.'
                || E'\n\nSalam,\nPICIQUW',
            null
        );
    end if;

    update public.invoices set stockpile_reminder_sent_at = now() where id = p_invoice_id;
end;
$$;
revoke all on function public.admin_remind_stockpile(uuid) from public, anon;
grant execute on function public.admin_remind_stockpile(uuid) to authenticated;

-- ==================================================
-- 6. ALAMAT TERSIMPAN CUSTOMER
-- ==================================================
create table if not exists public.saved_addresses (
    id             uuid primary key default gen_random_uuid(),
    user_id        uuid not null references auth.users (id) on delete cascade,
    label          text not null default 'Rumah',
    recipient_name text not null default '',
    phone          text not null default '',
    address        text not null,
    is_default     boolean not null default false,
    created_at     timestamptz not null default now(),
    updated_at     timestamptz not null default now()
);
create index if not exists saved_addresses_user_idx on public.saved_addresses (user_id, created_at desc);
create unique index if not exists saved_addresses_one_default_idx
    on public.saved_addresses (user_id) where is_default = true;

alter table public.saved_addresses enable row level security;
drop policy if exists "saved_addresses_baca_sendiri" on public.saved_addresses;
create policy "saved_addresses_baca_sendiri" on public.saved_addresses
    for select to authenticated using (user_id = auth.uid());
drop policy if exists "saved_addresses_tulis_sendiri" on public.saved_addresses;
create policy "saved_addresses_tulis_sendiri" on public.saved_addresses
    for insert to authenticated with check (user_id = auth.uid());
drop policy if exists "saved_addresses_ubah_sendiri" on public.saved_addresses;
create policy "saved_addresses_ubah_sendiri" on public.saved_addresses
    for update to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());
drop policy if exists "saved_addresses_hapus_sendiri" on public.saved_addresses;
create policy "saved_addresses_hapus_sendiri" on public.saved_addresses
    for delete to authenticated using (user_id = auth.uid());
drop policy if exists "saved_addresses_admin_baca" on public.saved_addresses;
create policy "saved_addresses_admin_baca" on public.saved_addresses
    for select to authenticated using ((select public.is_admin()));

revoke all on public.saved_addresses from public, anon, authenticated;
grant select, insert, update, delete on public.saved_addresses to authenticated;
grant select, insert, update, delete on public.saved_addresses to service_role;

create or replace function public.touch_saved_address()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
    new.updated_at := now();
    if new.is_default then
        update public.saved_addresses
           set is_default = false
         where user_id = new.user_id and id <> new.id and is_default = true;
    end if;
    return new;
end;
$$;
drop trigger if exists trg_touch_saved_address on public.saved_addresses;
create trigger trg_touch_saved_address
    before insert or update on public.saved_addresses
    for each row execute function public.touch_saved_address();

-- ==================================================
-- 7. WATCHDOG CRON (pg_cron memanggil /api/ops-watchdog tiap 5 menit)
-- ==================================================
create or replace function public.piciquw_ops_watchdog_tick()
returns bigint
language plpgsql
security definer
set search_path = ''
as $fn$
declare
    v_secret  text;
    v_request bigint;
begin
    select ds.decrypted_secret into v_secret
      from vault.decrypted_secrets ds
     where ds.name = 'piciquw_telegram_cron_secret'
     limit 1;

    if v_secret is null or v_secret = '' then
        return null;
    end if;

    select net.http_post(
        url := 'https://piciquw-website2-main.vercel.app/api/ops-watchdog',
        headers := jsonb_build_object(
            'Content-Type', 'application/json',
            'x-telegram-cron-secret', v_secret
        ),
        body := jsonb_build_object('trigger', 'supabase-cron'),
        timeout_milliseconds := 15000
    ) into v_request;
    return v_request;
end;
$fn$;

revoke all on function public.piciquw_ops_watchdog_tick() from public, anon, authenticated;
grant execute on function public.piciquw_ops_watchdog_tick() to postgres, service_role;

do $outer$
begin
    if exists (select 1 from pg_extension where extname = 'pg_cron')
       and exists (select 1 from information_schema.schemata where schema_name = 'net') then
        if exists (select 1 from cron.job where jobname = 'piciquw-ops-watchdog') then
            perform cron.unschedule('piciquw-ops-watchdog');
        end if;
        perform cron.schedule(
            'piciquw-ops-watchdog',
            '*/5 * * * *',
            'select public.piciquw_ops_watchdog_tick();'
        );
    end if;
end $outer$;

-- Popup website: kampanye terkirim dengan saluran popup, difilter sesuai segmen.
create or replace function public.active_site_popups()
returns table (
    id uuid,
    title text,
    body text,
    url text,
    created_at timestamptz
)
language sql
stable
security definer
set search_path = ''
as $$
    select c.id, c.title, c.body, c.url, c.created_at
      from public.broadcast_campaigns c
     where 'popup' = any (c.channels)
       and c.status = 'sent'
       and c.sent_at is not null
       and btrim(c.title) <> ''
       and btrim(c.body) <> ''
       and (
           c.segment = 'all'
           or (
               auth.uid() is not null
               and exists (
                   select 1
                     from public.profiles p
                    where p.user_id = auth.uid()
                      and (
                          (c.segment = 'repeat' and (
                              select count(*) from public.invoices i
                               where i.user_id = p.user_id and i.status = 'Lunas'
                          ) >= 2)
                          or (c.segment = 'new' and (
                              select count(*) from public.invoices i
                               where i.user_id = p.user_id and i.status = 'Lunas'
                          ) <= 1)
                          or (c.segment = 'po' and exists (
                              select 1
                                from public.po_slots s
                                join public.invoices i
                                  on upper(btrim(i.invoice_code)) = upper(btrim(s.invoice_code))
                               where i.user_id = p.user_id
                          ))
                          or (c.segment = 'restock' and coalesce(btrim(p.contact), '') <> '' and exists (
                              select 1
                                from public.restock_requests r
                               where lower(btrim(r.contact)) = lower(btrim(p.contact))
                          ))
                          or (c.segment = 'wishlist' and exists (
                              select 1 from public.wishlists w where w.user_id = p.user_id
                          ))
                      )
               )
           )
       )
     order by c.sent_at desc
     limit 5;
$$;
revoke all on function public.active_site_popups() from public;
grant execute on function public.active_site_popups() to anon, authenticated, service_role;

notify pgrst, 'reload schema';

select 'fitur-operasional-desember selesai.' as status;
