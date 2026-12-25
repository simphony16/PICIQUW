-- ==================================================
-- FITUR DESEMBER 4: TIKET, LOG AI, PROFIL 360, TIMELINE, EMAIL, ANALITIK
-- ==================================================
-- Jalankan di Supabase Dashboard > SQL Editor > New query, lalu Run.
-- Jalankan setelah supabase/keamanan-tambahan-desember.sql.
-- Aman dijalankan berulang.
-- ==================================================

-- ==================================================
-- 1. TIMELINE PESANAN: packed_at, shipped_at, delivered_at
-- ==================================================
alter table public.invoices add column if not exists packed_at    timestamptz;
alter table public.invoices add column if not exists shipped_at   timestamptz;
alter table public.invoices add column if not exists delivered_at timestamptz;

create or replace function public.invoice_shipping_timestamps()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
    if tg_op = 'INSERT' or new.shipping_status is distinct from coalesce(old.shipping_status, '') then
        if new.shipping_status in ('Dikemas', 'Dikirim', 'Selesai') and new.packed_at is null then
            new.packed_at := now();
        end if;
        if new.shipping_status in ('Dikirim', 'Selesai') and new.shipped_at is null then
            new.shipped_at := now();
        end if;
        if new.shipping_status = 'Selesai' and new.delivered_at is null then
            new.delivered_at := now();
        end if;
    end if;
    return new;
end;
$$;

drop trigger if exists trg_invoice_shipping_timestamps on public.invoices;
create trigger trg_invoice_shipping_timestamps
    before insert or update on public.invoices
    for each row execute function public.invoice_shipping_timestamps();

-- ==================================================
-- 2. SUPPORT TICKETS
-- ==================================================
create table if not exists public.support_tickets (
    id            uuid primary key default gen_random_uuid(),
    invoice_code  text not null default '',
    user_id       uuid references auth.users (id) on delete set null,
    customer_name text not null default '',
    contact       text not null default '',
    category      text not null default 'Lainnya',
    message       text not null default '',
    status        text not null default 'Baru' check (status in ('Baru', 'Diproses', 'Selesai')),
    assigned_to   text not null default '',
    admin_reply   text not null default '',
    created_at    timestamptz not null default now(),
    updated_at    timestamptz not null default now()
);
alter table public.support_tickets drop constraint if exists support_tickets_category_check;
alter table public.support_tickets add constraint support_tickets_category_check
    check (category in ('Pembayaran', 'Refund', 'Ubah Alamat', 'Pesanan', 'Akun', 'Lainnya'));
create index if not exists support_tickets_user_idx on public.support_tickets (user_id, created_at desc);
create index if not exists support_tickets_status_idx on public.support_tickets (status, created_at desc);
alter table public.support_tickets enable row level security;

drop policy if exists "support_tickets_baca_sendiri" on public.support_tickets;
create policy "support_tickets_baca_sendiri" on public.support_tickets
    for select to authenticated
    using (user_id = auth.uid() or (select public.is_admin()));

drop policy if exists "support_tickets_admin_semua" on public.support_tickets;
create policy "support_tickets_admin_semua" on public.support_tickets
    for all to authenticated
    using ((select public.is_admin()))
    with check ((select public.is_admin()));

revoke all on public.support_tickets from public, anon, authenticated;
grant select, insert, update, delete on public.support_tickets to authenticated;

-- Customer membuat tiket lewat RPC ini (aman untuk tamu maupun akun).
create or replace function public.create_support_ticket(
    p_invoice_code text,
    p_category     text,
    p_message      text,
    p_contact      text default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
    v_code    text := upper(btrim(coalesce(p_invoice_code, '')));
    v_cat     text := btrim(coalesce(p_category, 'Lainnya'));
    v_msg     text := left(btrim(coalesce(p_message, '')), 1000);
    v_contact text := left(btrim(coalesce(p_contact, '')), 80);
    v_inv     public.invoices;
    v_id      uuid;
    v_uid     uuid := auth.uid();
begin
    if v_code = '' then
        raise exception 'Kode tagihan wajib diisi.' using errcode = 'P0001';
    end if;
    if v_msg = '' then
        raise exception 'Tulis dulu masalah yang ingin disampaikan.' using errcode = 'P0001';
    end if;
    if v_cat not in ('Pembayaran', 'Refund', 'Ubah Alamat', 'Pesanan', 'Akun', 'Lainnya') then
        v_cat := 'Lainnya';
    end if;

    select * into v_inv from public.invoices i where upper(btrim(i.invoice_code)) = v_code limit 1;
    if not found then
        raise exception 'Tagihan tidak ditemukan.' using errcode = 'P0001';
    end if;

    if v_inv.user_id is not null then
        if v_uid is null then
            raise exception 'Masuk ke akun pemilik tagihan dulu untuk membuat tiket.' using errcode = 'P0001';
        end if;
        if v_uid <> v_inv.user_id and not public.is_admin() then
            raise exception 'Tagihan ini milik akun lain.' using errcode = 'P0001';
        end if;
    else
        if v_contact = '' then
            raise exception 'Isi kontak LINE/WhatsApp yang dipakai saat memesan.' using errcode = 'P0001';
        end if;
        if lower(v_contact) <> lower(btrim(coalesce(v_inv.customer_contact, ''))) and not public.is_admin() then
            raise exception 'Kontak tidak cocok dengan data pemesan tagihan ini.' using errcode = 'P0001';
        end if;
    end if;

    -- Batasi 1 tiket baru per tagihan per 10 menit untuk mencegah spam.
    if exists (
        select 1 from public.support_tickets t
         where t.invoice_code = v_code and t.created_at > now() - interval '10 minutes'
    ) then
        raise exception 'Tiket untuk tagihan ini baru saja dibuat. Tunggu beberapa menit ya.' using errcode = 'P0001';
    end if;

    insert into public.support_tickets (invoice_code, user_id, customer_name, contact, category, message)
    values (v_code, coalesce(v_inv.user_id, v_uid), v_inv.customer_name, coalesce(nullif(v_contact, ''), v_inv.customer_contact), v_cat, v_msg)
    returning id into v_id;

    return v_id;
end;
$$;
revoke all on function public.create_support_ticket(text, text, text, text) from public;
grant execute on function public.create_support_ticket(text, text, text, text) to anon, authenticated;

create or replace function public.touch_support_ticket()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
    new.updated_at := now();
    return new;
end;
$$;
drop trigger if exists trg_touch_support_ticket on public.support_tickets;
create trigger trg_touch_support_ticket
    before update on public.support_tickets
    for each row execute function public.touch_support_ticket();

-- ==================================================
-- 3. LOG PERTANYAAN AI (SUDAH DIREKDUKSI DARI DATA PRIBADI)
-- ==================================================
create table if not exists public.ai_question_logs (
    id          bigint generated always as identity primary key,
    question    text not null default '',
    answered    boolean not null default true,
    source      text not null default '',
    latency_ms  integer not null default 0,
    tokens_in   integer not null default 0,
    tokens_out  integer not null default 0,
    cost_usd    numeric(12, 8) not null default 0,
    created_at  timestamptz not null default now()
);
create index if not exists ai_question_logs_created_idx on public.ai_question_logs (created_at desc);
create index if not exists ai_question_logs_answered_idx on public.ai_question_logs (answered, created_at desc);
alter table public.ai_question_logs enable row level security;

drop policy if exists "ai_question_logs_admin_baca" on public.ai_question_logs;
create policy "ai_question_logs_admin_baca" on public.ai_question_logs
    for select to authenticated
    using ((select public.is_admin()));

revoke all on public.ai_question_logs from public, anon;
grant select on public.ai_question_logs to authenticated;

-- ==================================================
-- 4. PROFIL CUSTOMER 360 (CATATAN, TAG, VERIFIKASI, FLAG, GABUNG)
-- ==================================================
alter table public.profiles add column if not exists is_flagged boolean not null default false;
alter table public.profiles add column if not exists flag_reason text not null default '';
alter table public.profiles add column if not exists contact_verified boolean not null default false;
alter table public.profiles add column if not exists contact_verified_at timestamptz;

create table if not exists public.customer_notes (
    id          bigint generated always as identity primary key,
    user_id     uuid not null references auth.users (id) on delete cascade,
    note        text not null default '',
    actor_email text not null default '',
    created_at  timestamptz not null default now()
);
create index if not exists customer_notes_user_idx on public.customer_notes (user_id, created_at desc);
alter table public.customer_notes enable row level security;
drop policy if exists "customer_notes_admin_semua" on public.customer_notes;
create policy "customer_notes_admin_semua" on public.customer_notes
    for all to authenticated
    using ((select public.is_admin())) with check ((select public.is_admin()));
revoke all on public.customer_notes from public, anon;
grant select, insert, update, delete on public.customer_notes to authenticated;

create table if not exists public.customer_tags (
    user_id    uuid not null references auth.users (id) on delete cascade,
    tag        text not null,
    created_at timestamptz not null default now(),
    primary key (user_id, tag)
);
alter table public.customer_tags enable row level security;
drop policy if exists "customer_tags_admin_semua" on public.customer_tags;
create policy "customer_tags_admin_semua" on public.customer_tags
    for all to authenticated
    using ((select public.is_admin())) with check ((select public.is_admin()));
revoke all on public.customer_tags from public, anon;
grant select, insert, update, delete on public.customer_tags to authenticated;

create or replace function public.admin_merge_profiles(p_source uuid, p_target uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
    v_moved_invoices integer := 0;
    v_moved_jastip integer := 0;
    v_moved_merges integer := 0;
    v_moved_tickets integer := 0;
begin
    if not public.is_admin() then
        raise exception 'Hanya admin dengan sesi 2FA aktif yang boleh menggabung profil.' using errcode = '42501';
    end if;
    if p_source is null or p_target is null or p_source = p_target then
        raise exception 'Pilih profil sumber dan tujuan yang berbeda.' using errcode = 'P0001';
    end if;
    if not exists (select 1 from public.profiles where user_id = p_source)
       or not exists (select 1 from public.profiles where user_id = p_target) then
        raise exception 'Profil tidak ditemukan.' using errcode = 'P0001';
    end if;

    update public.invoices set user_id = p_target where user_id = p_source;
    get diagnostics v_moved_invoices = row_count;

    update public.jastip_requests set user_id = p_target where user_id = p_source;
    get diagnostics v_moved_jastip = row_count;

    update public.stockpile_merges set user_id = p_target where user_id = p_source;
    get diagnostics v_moved_merges = row_count;

    update public.support_tickets set user_id = p_target where user_id = p_source;
    get diagnostics v_moved_tickets = row_count;

    insert into public.customer_tags (user_id, tag)
    select p_target, tag from public.customer_tags where user_id = p_source
    on conflict do nothing;
    delete from public.customer_tags where user_id = p_source;

    update public.customer_notes set user_id = p_target where user_id = p_source;

    delete from public.profiles where user_id = p_source;

    return jsonb_build_object(
        'invoices', v_moved_invoices,
        'jastip', v_moved_jastip,
        'merges', v_moved_merges,
        'tickets', v_moved_tickets
    );
end;
$$;
revoke all on function public.admin_merge_profiles(uuid, uuid) from public, anon;
grant execute on function public.admin_merge_profiles(uuid, uuid) to authenticated;

-- ==================================================
-- 5. ANALITIK RAMAH PRIVASI (TANPA DATA PRIBADI)
-- ==================================================
create table if not exists public.analytics_events (
    id           bigint generated always as identity primary key,
    event        text not null,
    path         text not null default '/',
    meta         jsonb not null default '{}'::jsonb,
    session_hash text not null default '',
    created_at   timestamptz not null default now()
);
create index if not exists analytics_events_created_idx on public.analytics_events (created_at desc);
create index if not exists analytics_events_event_idx on public.analytics_events (event, created_at desc);
alter table public.analytics_events enable row level security;

drop policy if exists "analytics_events_admin_baca" on public.analytics_events;
create policy "analytics_events_admin_baca" on public.analytics_events
    for select to authenticated
    using ((select public.is_admin()));

revoke all on public.analytics_events from public, anon, authenticated;
grant select on public.analytics_events to authenticated;

-- ==================================================
-- 6. EMAIL OTOMATIS (OUTBOX + TRIGGER + CRON)
-- ==================================================
create table if not exists public.email_outbox (
    id          bigint generated always as identity primary key,
    event       text not null,
    recipient   text not null,
    subject     text not null default '',
    body        text not null default '',
    dedupe_key  text unique,
    status      text not null default 'pending' check (status in ('pending', 'sent', 'failed', 'skipped')),
    attempts    integer not null default 0,
    last_error  text not null default '',
    created_at  timestamptz not null default now(),
    sent_at     timestamptz
);
create index if not exists email_outbox_status_idx on public.email_outbox (status, created_at);
alter table public.email_outbox enable row level security;
revoke all on public.email_outbox from public, anon, authenticated;

create or replace function public.enqueue_email(
    p_event      text,
    p_recipient  text,
    p_subject    text,
    p_body       text,
    p_dedupe_key text default null
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
    if coalesce(btrim(p_recipient), '') = '' then return; end if;
    insert into public.email_outbox (event, recipient, subject, body, dedupe_key)
    values (p_event, lower(btrim(p_recipient)), left(coalesce(p_subject, ''), 200), left(coalesce(p_body, ''), 4000), p_dedupe_key)
    on conflict (dedupe_key) do nothing;
end;
$$;
revoke all on function public.enqueue_email(text, text, text, text, text) from public, anon, authenticated;

create or replace function public.enqueue_invoice_email()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
    v_email text;
    v_name  text := coalesce(nullif(btrim(new.customer_name), ''), 'Kak');
    v_total text := 'Rp ' || to_char(greatest(0, coalesce(new.amount, 0)), 'FM999G999G999');
    v_link  text := 'Buka halaman Cek Tagihan di situs PICIQUW lalu masukkan kode tagihanmu.';
begin
    if new.user_id is null then return new; end if;
    select lower(btrim(p.email)) into v_email from public.profiles p where p.user_id = new.user_id;
    if coalesce(v_email, '') = '' then return new; end if;

    if tg_op = 'INSERT' then
        perform public.enqueue_email(
            'order_created', v_email,
            'Pesanan PICIQUW dibuat: ' || new.invoice_code,
            'Halo ' || v_name || E',\n\nPesanan dengan kode ' || new.invoice_code || ' sudah dibuat. Total tagihan ' || v_total || E'.\n\n' || v_link || E'\n\nSalam,\nPICIQUW',
            null
        );
        return new;
    end if;

    if new.status is distinct from old.status then
        if new.status = 'Menunggu Verifikasi' then
            perform public.enqueue_email('proof_received', v_email,
                'Bukti bayar diterima: ' || new.invoice_code,
                'Halo ' || v_name || E',\n\nBukti pembayaran untuk tagihan ' || new.invoice_code || E' sudah kami terima dan sedang diverifikasi admin.\n\n' || v_link || E'\n\nSalam,\nPICIQUW', null);
        elsif new.status = 'Bukti Ditolak' then
            perform public.enqueue_email('proof_rejected', v_email,
                'Bukti bayar ditolak: ' || new.invoice_code,
                'Halo ' || v_name || E',\n\nBukti pembayaran untuk tagihan ' || new.invoice_code || E' ditolak. Buka halaman tagihan, baca catatan admin, lalu unggah ulang bukti yang jelas.\n\n' || v_link || E'\n\nSalam,\nPICIQUW', null);
        elsif new.status = 'Lunas' then
            perform public.enqueue_email('payment_paid', v_email,
                'Pembayaran lunas: ' || new.invoice_code,
                'Halo ' || v_name || E',\n\nPembayaran tagihan ' || new.invoice_code || ' sudah dikonfirmasi Lunas. Pesananmu akan segera diproses admin.' || E'\n\n' || v_link || E'\n\nSalam,\nPICIQUW', null);
        end if;
    end if;

    if new.shipping_status is distinct from coalesce(old.shipping_status, '') then
        if new.shipping_status = 'Dikemas' then
            perform public.enqueue_email('order_packed', v_email,
                'Pesanan dikemas: ' || new.invoice_code,
                'Halo ' || v_name || E',\n\nPesanan ' || new.invoice_code || E' sudah dikemas admin.' || E'\n\n' || v_link || E'\n\nSalam,\nPICIQUW', null);
        elsif new.shipping_status = 'Dikirim' then
            perform public.enqueue_email('order_shipped', v_email,
                'Pesanan dikirim: ' || new.invoice_code,
                'Halo ' || v_name || E',\n\nPesanan ' || new.invoice_code || E' sudah dikirim.' || E'\n\n' || v_link || E'\n\nSalam,\nPICIQUW', null);
        end if;
    end if;

    if coalesce(btrim(new.tracking_number), '') <> ''
       and new.tracking_number is distinct from coalesce(old.tracking_number, '') then
        perform public.enqueue_email('tracking_available', v_email,
            'Nomor resi tersedia: ' || new.invoice_code,
            'Halo ' || v_name || E',\n\nNomor resi untuk pesanan ' || new.invoice_code || ' sudah tersedia: ' || new.tracking_number || E'.\n\n' || v_link || E'\n\nSalam,\nPICIQUW', null);
    end if;

    return new;
end;
$$;

drop trigger if exists trg_enqueue_invoice_email on public.invoices;
create trigger trg_enqueue_invoice_email
    after insert or update on public.invoices
    for each row execute function public.enqueue_invoice_email();

-- Pemicu berkala: pengingat pelunasan, PO akan ditutup, restock tersedia.
create or replace function public.enqueue_lifecycle_emails()
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
    v_count integer := 0;
    r record;
    v_name text;
begin
    -- Pengingat pelunasan: belum bayar/ditolak lebih dari 48 jam, sekali per tagihan.
    for r in
        select i.id, i.invoice_code, i.customer_name, i.amount, lower(btrim(p.email)) as email
          from public.invoices i
          join public.profiles p on p.user_id = i.user_id
         where i.status in ('Belum Bayar', 'Bukti Ditolak')
           and i.created_at < now() - interval '48 hours'
           and i.created_at > now() - interval '30 days'
           and coalesce(btrim(p.email), '') <> ''
    loop
        v_name := coalesce(nullif(btrim(r.customer_name), ''), 'Kak');
        perform public.enqueue_email(
            'payment_reminder', r.email,
            'Pengingat pelunasan: ' || r.invoice_code,
            'Halo ' || v_name || E',\n\nTagihan ' || r.invoice_code || E' belum lunas. Segera selesaikan pembayaran lewat halaman Cek Tagihan di situs PICIQUW.\n\nSalam,\nPICIQUW',
            'reminder:' || r.id
        );
        v_count := v_count + 1;
    end loop;

    -- PO akan ditutup dalam 24 jam.
    for r in
        select distinct s.id as session_id, s.title, s.closes_at, p.user_id, lower(btrim(p.email)) as email, p.full_name
          from public.po_sessions s
          join public.po_slots sl on sl.session_id = s.id
          join public.profiles p
            on lower(btrim(p.contact)) = lower(btrim(sl.booking_contact))
            or lower(btrim(p.email)) = lower(btrim(sl.booking_contact))
         where s.is_active = true
           and s.closes_at > now()
           and s.closes_at <= now() + interval '24 hours'
           and coalesce(btrim(p.email), '') <> ''
    loop
        perform public.enqueue_email(
            'po_closing', r.email,
            'Open PO akan ditutup: ' || r.title,
            'Halo ' || coalesce(nullif(btrim(r.full_name), ''), 'Kak') || E',\n\nOpen PO "' || r.title || '" akan ditutup dalam 24 jam. Segera selesaikan pembayaran DP lewat halaman Cek Tagihan di situs PICIQUW.\n\nSalam,\nPICIQUW',
            'po-closing:' || r.session_id || ':' || r.user_id
        );
        v_count := v_count + 1;
    end loop;

    -- Restock tersedia untuk permintaan yang belum dikabari.
    for r in
        select rr.id, pr.name, coalesce(nullif(lower(btrim(p.email)), ''), lower(btrim(rr.contact))) as email
          from public.restock_requests rr
          join public.products pr on pr.id = rr.product_id
          left join public.profiles p
            on lower(btrim(p.contact)) = lower(btrim(rr.contact))
            or lower(btrim(p.email)) = lower(btrim(rr.contact))
         where rr.notified_at is null
           and pr.is_active is not false
           and pr.is_sold_out is not true
           and coalesce(pr.stock, 0) > 0
           and (
                lower(btrim(rr.contact)) like '%@%'
                or coalesce(btrim(p.email), '') <> ''
           )
    loop
        perform public.enqueue_email(
            'restock_available', r.email,
            'Restock tersedia: ' || r.name,
            'Halo Kak,' || E'\n\nProduk ' || r.name || ' yang kamu tunggu sudah tersedia lagi di Marketplace PICIQUW. Yuk cek sekarang.\n\nSalam,\nPICIQUW',
            'restock:' || r.id
        );
        v_count := v_count + 1;
    end loop;

    return v_count;
end;
$$;
revoke all on function public.enqueue_lifecycle_emails() from public, anon, authenticated;
grant execute on function public.enqueue_lifecycle_emails() to service_role;

select 'fitur-desember-4 selesai.' as status;

-- ==================================================
-- 7. GET_CUSTOMER_INVOICE: TAMBAH STATUS KIRIM & TIMELINE
-- ==================================================
drop function if exists public.get_customer_invoice(text);
drop function if exists public.get_customer_invoice(text, text);

create or replace function public.get_customer_invoice(p_code text, p_contact text default null)
returns table (
    invoice_code     text,
    customer_name    text,
    batch_info       text,
    amount           numeric,
    status           text,
    created_at       timestamptz,
    lunas_at         timestamptz,
    items_desc       text,
    admin_note       text,
    delivery_option  text,
    shopee_link      text,
    proof_url        text,
    proof_path       text,
    proof_note       text,
    tracking_number  text,
    paid_at          timestamptz,
    penalty_days     integer,
    penalty_amount   numeric,
    total_due        numeric,
    needs_contact    boolean,
    needs_login      boolean,
    shipping_status  text,
    packed_at        timestamptz,
    shipped_at       timestamptz,
    delivered_at     timestamptz
)
language plpgsql
security definer
set search_path = ''
as $$
declare
    v_code          text := upper(btrim(coalesce(p_code, '')));
    v_contact       text := lower(btrim(coalesce(p_contact, '')));
    v_inv           public.invoices;
    v_now           timestamptz := clock_timestamp();
    v_grace         timestamptz;
    v_end           timestamptz;
    v_days          integer := 0;
    v_admin         boolean := public.is_admin();
    v_sensitive     boolean := false;
    v_need_login    boolean := false;
    v_need_contact  boolean := false;
begin
    if v_code = '' or length(v_code) > 64 then
        return;
    end if;

    perform public.check_lookup_throttle();

    select * into v_inv from public.invoices i where upper(btrim(i.invoice_code)) = v_code limit 1;

    if not found then
        insert into public.invoice_lookup_misses (client_key) values (public.request_client_key());
        delete from public.invoice_lookup_misses d where d.created_at < now() - interval '1 day';
        return;
    end if;

    if v_admin then
        v_sensitive := true;
    elsif v_inv.user_id is not null then
        if auth.uid() = v_inv.user_id then
            v_sensitive := true;
        else
            v_need_login := true;
        end if;
    elsif btrim(coalesce(v_inv.customer_contact, '')) <> ''
          and v_contact <> ''
          and v_contact = lower(btrim(v_inv.customer_contact)) then
        v_sensitive := true;
    else
        v_need_contact := true;
    end if;

    v_grace := v_inv.created_at + interval '3 days';
    v_end := case when v_inv.status = 'Lunas' and v_inv.lunas_at is not null
                  then v_inv.lunas_at else v_now end;
    if v_end > v_grace then
        v_days := ceil(extract(epoch from (v_end - v_grace)) / 86400.0)::integer;
    end if;
    v_days := greatest(0, least(3650, v_days));

    if v_sensitive and coalesce(v_inv.proof_path, '') <> '' then
        insert into public.proof_access (client_key, object_name, expires_at)
        values (public.request_client_key(), v_inv.proof_path, v_now + interval '2 hours');
        delete from public.proof_access a where a.expires_at < now() - interval '1 day';
    end if;

    invoice_code    := v_inv.invoice_code;
    customer_name   := v_inv.customer_name;
    batch_info      := v_inv.batch_info;
    amount          := v_inv.amount;
    status          := v_inv.status;
    created_at      := v_inv.created_at;
    lunas_at        := v_inv.lunas_at;
    items_desc      := v_inv.items_desc;
    admin_note      := case when v_sensitive then v_inv.admin_note else '' end;
    delivery_option := v_inv.delivery_option;
    shopee_link     := case when v_inv.status in ('Menunggu Verifikasi', 'Lunas')
                             and v_inv.delivery_option is distinct from 'ditimbun'
                            then v_inv.shopee_link else '' end;
    proof_url       := case when v_sensitive then v_inv.proof_url else null end;
    proof_path      := case when v_sensitive then v_inv.proof_path else null end;
    proof_note      := case when v_sensitive then v_inv.proof_note else null end;
    tracking_number := v_inv.tracking_number;
    paid_at         := v_inv.paid_at_server;
    penalty_days    := v_days;
    penalty_amount  := v_days * 2000;
    total_due       := greatest(0, round(coalesce(v_inv.amount, 0))) + (v_days * 2000);
    needs_contact   := v_need_contact;
    needs_login     := v_need_login;
    shipping_status := v_inv.shipping_status;
    packed_at       := v_inv.packed_at;
    shipped_at      := v_inv.shipped_at;
    delivered_at    := v_inv.delivered_at;
    return next;
end;
$$;

revoke all on function public.get_customer_invoice(text, text) from public;
grant execute on function public.get_customer_invoice(text, text) to anon, authenticated;

-- ==================================================
-- 8. GRANT SERVICE_ROLE & SEQUENCE (WAJIB UNTUK API)
-- ==================================================
grant select, insert, update, delete on public.support_tickets to service_role;
grant select, insert on public.ai_question_logs to service_role;
grant select, insert, update, delete on public.customer_notes to service_role;
grant select, insert, update, delete on public.customer_tags to service_role;
grant select, insert, update, delete on public.analytics_events to service_role;
grant select, insert, update, delete on public.email_outbox to service_role;

grant usage, select on sequence public.ai_question_logs_id_seq to service_role;
grant usage, select on sequence public.analytics_events_id_seq to service_role;
grant usage, select on sequence public.customer_notes_id_seq to service_role, authenticated;
grant usage, select on sequence public.email_outbox_id_seq to service_role;

select 'grant service_role desember 4 selesai.' as status;
