-- ==================================================
-- OPEN PO, SLOT SHARING, JASTIP, KALENDER COMEBACK
-- ==================================================
-- Cara pakai: Supabase Dashboard > SQL Editor > New query, tempel file ini, Run.
-- Aman dijalankan berulang.
--
-- Isi tabel:
--   po_sessions      : jadwal Open PO (deadline, kuota, estimasi harga, DP, tanggal rilis)
--   po_slots         : slot per member untuk satu sesi PO
--   jastip_requests  : titip cari barang (link Bunjang/Mercari/Xianyu + catatan kondisi)
--
-- Slot berubah status: available -> held (customer mengisi data, 24 jam) -> booked
-- (admin sudah menerima DP). Admin mengubah status lewat dashboard.
-- ==================================================

-- 1. Sesi Open PO
create table if not exists public.po_sessions (
    id             uuid primary key default gen_random_uuid(),
    title          text not null,
    artist         text not null default '',
    batch_label    text not null default '',
    country        text not null default 'KR',
    cover_url      text,
    price_estimate numeric not null default 0,
    dp_amount      numeric not null default 0,
    quota_total    integer not null default 0,
    opens_at       timestamptz not null default now(),
    closes_at      timestamptz not null default (now() + interval '14 days'),
    release_date   date,
    notes          text not null default '',
    is_active      boolean not null default true,
    created_at     timestamptz not null default now()
);

create index if not exists po_sessions_closes_idx on public.po_sessions (closes_at);
create index if not exists po_sessions_release_idx on public.po_sessions (release_date);

-- 2. Slot per member
create table if not exists public.po_slots (
    id              uuid primary key default gen_random_uuid(),
    session_id      uuid not null references public.po_sessions(id) on delete cascade,
    member_name     text not null,
    status          text not null default 'available'
                    check (status in ('available', 'held', 'booked')),
    booking_name    text,
    booking_contact text,
    booking_code    text,
    invoice_code    text,
    hold_until      timestamptz,
    created_at      timestamptz not null default now(),
    updated_at      timestamptz not null default now()
);

create index if not exists po_slots_session_idx on public.po_slots (session_id);
create index if not exists po_slots_invoice_idx on public.po_slots (invoice_code);

-- 3. Titip cari / request PO
create table if not exists public.jastip_requests (
    id            uuid primary key default gen_random_uuid(),
    contact       text not null,
    marketplace   text not null default '',
    item_url      text not null default '',
    item_name     text not null default '',
    condition_note text not null default '',
    budget        numeric,
    status        text not null default 'baru'
                  check (status in ('baru', 'ditawar', 'diterima', 'ditolak')),
    client_key    text,
    created_at    timestamptz not null default now(),
    notified_at   timestamptz
);

create index if not exists jastip_requests_created_idx
    on public.jastip_requests (created_at desc);

-- 4. Keamanan: umum hanya membaca sesi & slot, menulis lewat fungsi di bawah.
alter table public.po_sessions      enable row level security;
alter table public.po_slots         enable row level security;
alter table public.jastip_requests  enable row level security;

drop policy if exists "po_sessions_baca_publik" on public.po_sessions;
create policy "po_sessions_baca_publik" on public.po_sessions
    for select to anon, authenticated
    using (is_active or (select public.is_admin()));

drop policy if exists "po_sessions_admin_semua" on public.po_sessions;
create policy "po_sessions_admin_semua" on public.po_sessions
    for all to authenticated
    using ((select public.is_admin())) with check ((select public.is_admin()));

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

grant select on public.po_sessions to anon, authenticated;
grant insert, update, delete on public.po_sessions to authenticated;   -- dibatasi policy admin
revoke select on public.po_slots from anon;
grant select on public.po_slots to authenticated;
grant insert, update, delete on public.po_slots to authenticated;      -- dibatasi policy admin
revoke all on public.jastip_requests from anon, authenticated;
grant select, update, delete on public.jastip_requests to authenticated;  -- dibatasi policy admin

-- 5. Lepas slot held yang sudah lewat 24 jam.
create or replace function public.po_release_expired_holds()
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
    v_slot  public.po_slots;
    v_count integer := 0;
begin
    for v_slot in
        select * from public.po_slots
         where status = 'held'
           and hold_until is not null
           and hold_until < now()
         for update
    loop
        -- Jangan lepas slot kalau bukti DP sudah dikirim dan menunggu verifikasi admin.
        if v_slot.invoice_code is not null and exists (
            select 1 from public.invoices
             where invoice_code = v_slot.invoice_code
               and status = 'Menunggu Verifikasi'
        ) then
            continue;
        end if;

        update public.po_slots
           set status = 'available',
               booking_name = null,
               booking_contact = null,
               booking_code = null,
               invoice_code = null,
               hold_until = null,
               updated_at = now()
         where id = v_slot.id;

        if v_slot.invoice_code is not null then
            update public.invoices
               set status = 'Dibatalkan',
                   cancelled_at = now(),
                   late_days = 0,
                   penalty_amount = 0
             where invoice_code = v_slot.invoice_code
               and status = 'Belum Bayar';
        end if;

        v_count := v_count + 1;
    end loop;

    return v_count;
end;
$$;

-- 6. Slot ditahan 24 jam setelah customer mengisi data. DP diterima admin -> booked.
--    Kalau DP diisi admin, tagihan DP langsung dibuat.
create or replace function public.po_slot_hold(p_slot_id uuid, p_name text, p_contact text)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
    v_name    text := left(btrim(coalesce(p_name, '')), 60);
    v_contact text := left(btrim(coalesce(p_contact, '')), 80);
    v_session public.po_sessions;
    v_slot    public.po_slots;
    v_code    text;
    v_recent  integer;
    v_try     integer := 0;
begin
    if v_name = '' then
        raise exception 'Isi nama kamu dulu ya.' using errcode = 'P0001';
    end if;
    if v_contact = '' then
        raise exception 'Isi LINE/WhatsApp kamu dulu ya.' using errcode = 'P0001';
    end if;

    perform public.po_release_expired_holds();

    select s.* into v_session
      from public.po_sessions s
      join public.po_slots sl on sl.session_id = s.id
     where sl.id = p_slot_id;

    if not found then
        raise exception 'Slot tidak ditemukan.' using errcode = 'P0001';
    end if;
    if not v_session.is_active or now() > v_session.closes_at then
        raise exception 'PO ini sudah ditutup.' using errcode = 'P0001';
    end if;

    select count(*) into v_recent
      from public.po_slots
     where booking_contact = v_contact
       and created_at > now() - interval '1 hour';

    if v_recent >= 5 then
        raise exception 'Terlalu banyak permintaan dari kontak ini. Coba lagi nanti ya.' using errcode = 'P0001';
    end if;

    loop
        v_try := v_try + 1;
        v_code := 'PO-' || upper(substr(md5(random()::text), 1, 6));
        exit when not exists (select 1 from public.po_slots where booking_code = v_code)
                  and not exists (select 1 from public.invoices where invoice_code = v_code);
        if v_try >= 5 then
            raise exception 'Gagal membuat kode booking. Coba lagi.' using errcode = 'P0001';
        end if;
    end loop;

    update public.po_slots
       set status          = 'held',
           booking_name    = v_name,
           booking_contact = v_contact,
           booking_code    = v_code,
           invoice_code    = null,
           hold_until      = now() + interval '24 hours',
           updated_at      = now()
     where id = p_slot_id
       and status = 'available'
     returning * into v_slot;

    if not found then
        raise exception 'Slot ini sudah diambil orang lain. Pilih slot lain ya.' using errcode = 'P0001';
    end if;

    if coalesce(v_session.dp_amount, 0) > 0 then
        insert into public.invoices (
            invoice_code, customer_name, batch_info, amount, status,
            items_desc, admin_note, customer_contact, user_id
        ) values (
            v_code,
            v_name,
            'DP Open PO',
            v_session.dp_amount,
            'Belum Bayar',
            'DP Open PO: ' || v_session.title || E'\nSlot: ' || v_slot.member_name,
            'Kode booking: ' || v_code || '. Sisa pembayaran diatur admin.',
            v_contact,
            auth.uid()
        );

        update public.po_slots
           set invoice_code = v_code
         where id = v_slot.id;
    end if;

    return v_code;
end;
$$;

-- 7. Customer membatalkan slot yang masih ditahan. Tagihan DP ikut dibatalkan.
create or replace function public.po_slot_release(p_slot_id uuid, p_contact text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
    v_contact text := left(btrim(coalesce(p_contact, '')), 80);
    v_slot    public.po_slots;
begin
    select * into v_slot
      from public.po_slots
     where id = p_slot_id
       and status = 'held'
       and booking_contact = v_contact
     for update;

    if not found then
        raise exception 'Slot tidak bisa dibatalkan. Hubungi admin ya.' using errcode = 'P0001';
    end if;

    update public.po_slots
       set status = 'available',
           booking_name = null,
           booking_contact = null,
           booking_code = null,
           invoice_code = null,
           hold_until = null,
           updated_at = now()
     where id = v_slot.id;

    if v_slot.invoice_code is not null then
        update public.invoices
           set status = 'Dibatalkan',
               cancelled_at = now(),
               late_days = 0,
               penalty_amount = 0
         where invoice_code = v_slot.invoice_code
           and status = 'Belum Bayar';
    end if;
end;
$$;

-- 8. Status tagihan DP mengikuti slot.
create or replace function public.po_slot_sync_from_invoice()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
    if new.status = 'Lunas' and old.status is distinct from 'Lunas' then
        update public.po_slots
           set status = 'booked',
               hold_until = null,
               updated_at = now()
         where invoice_code = new.invoice_code
           and status = 'held';
    elsif new.status = 'Dibatalkan' and old.status is distinct from 'Dibatalkan' then
        update public.po_slots
           set status = 'available',
               booking_name = null,
               booking_contact = null,
               booking_code = null,
               invoice_code = null,
               hold_until = null,
               updated_at = now()
         where invoice_code = new.invoice_code
           and status = 'held';
    end if;

    return new;
end;
$$;

drop trigger if exists trg_po_slot_sync_from_invoice on public.invoices;
create trigger trg_po_slot_sync_from_invoice
    after update of status on public.invoices
    for each row execute function public.po_slot_sync_from_invoice();

-- 9. Titip cari: link marketplace + catatan kondisi, dibatasi 5 kiriman per jam.
create or replace function public.request_jastip(
    p_marketplace text,
    p_item_url text,
    p_item_name text,
    p_note text,
    p_budget numeric,
    p_contact text
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
    v_key     text := public.request_client_key();
    v_contact text := left(btrim(coalesce(p_contact, '')), 80);
    v_url     text := left(btrim(coalesce(p_item_url, '')), 400);
    v_recent  integer;
    v_id      uuid;
begin
    if v_contact = '' then
        raise exception 'Isi LINE/WhatsApp kamu dulu ya.' using errcode = 'P0001';
    end if;
    if v_url = '' then
        raise exception 'Tempel link barangnya dulu ya.' using errcode = 'P0001';
    end if;
    if v_url !~* '^https?://' then
        raise exception 'Link harus diawali http:// atau https://' using errcode = 'P0001';
    end if;

    select count(*) into v_recent
      from public.jastip_requests
     where client_key = v_key
       and created_at > now() - interval '1 hour';

    if v_recent >= 5 then
        raise exception 'Sudah ada beberapa kiriman dari jaringan ini. Coba lagi nanti ya.' using errcode = 'P0001';
    end if;

    insert into public.jastip_requests (contact, marketplace, item_url, item_name, condition_note, budget, client_key)
    values (
        v_contact,
        left(btrim(coalesce(p_marketplace, '')), 30),
        v_url,
        left(btrim(coalesce(p_item_name, '')), 140),
        left(btrim(coalesce(p_note, '')), 600),
        nullif(p_budget, 0),
        v_key
    )
    returning id into v_id;

    return v_id;
end;
$$;

revoke all on function public.po_release_expired_holds() from public, anon, authenticated;
revoke all on function public.po_slot_hold(uuid, text, text) from public;
revoke all on function public.po_slot_release(uuid, text) from public;
revoke all on function public.request_jastip(text, text, text, text, numeric, text) from public;

grant execute on function public.po_release_expired_holds() to service_role;
grant execute on function public.po_slot_hold(uuid, text, text) to anon, authenticated;
grant execute on function public.po_slot_release(uuid, text) to anon, authenticated;
grant execute on function public.request_jastip(text, text, text, text, numeric, text) to anon, authenticated;
