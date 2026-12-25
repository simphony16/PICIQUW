-- Perbaikan keamanan: pelindung kolom profil, batas hold Open PO,
-- dan validasi URL broadcast.
-- Jalankan setelah supabase/keamanan-data.sql dan supabase/po-wajib-login.sql.
-- Aman dijalankan berulang.

-- 1. Kolom profil khusus admin tidak boleh diubah customer.
alter table public.profiles add column if not exists is_flagged boolean not null default false;
alter table public.profiles add column if not exists flag_reason text not null default '';
alter table public.profiles add column if not exists contact_verified boolean not null default false;
alter table public.profiles add column if not exists contact_verified_at timestamptz;

create or replace function public.guard_profile_customer_columns()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
    v_boleh text[] := array['full_name', 'contact', 'contact_channel', 'address', 'avatar_url', 'updated_at'];
begin
    if public.is_admin() then
        return new;
    end if;

    if tg_op = 'INSERT' then
        new.is_flagged := false;
        new.flag_reason := '';
        new.contact_verified := false;
        new.contact_verified_at := null;
        return new;
    end if;

    if (to_jsonb(new) - v_boleh) is distinct from (to_jsonb(old) - v_boleh) then
        raise exception 'Kolom profil itu tidak bisa diubah sendiri. Hubungi admin ya.' using errcode = '42501';
    end if;

    new.updated_at := now();
    return new;
end;
$$;

drop trigger if exists trg_guard_profile_customer_columns on public.profiles;
create trigger trg_guard_profile_customer_columns
    before insert or update on public.profiles
    for each row execute function public.guard_profile_customer_columns();

-- 2. Batas hold Open PO berdasarkan akun, bukan hanya kontak.
alter table public.po_slots add column if not exists booking_user_id uuid references auth.users (id) on delete set null;
create index if not exists po_slots_booking_user_idx
    on public.po_slots (booking_user_id) where status = 'held';

update public.po_slots s
   set booking_user_id = i.user_id
  from public.invoices i
 where s.booking_user_id is null
   and s.invoice_code is not null
   and i.invoice_code = s.invoice_code
   and i.user_id is not null;

create or replace function public.po_slot_hold_terbuka(p_slot_id uuid, p_name text, p_contact text)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
    v_name           text := left(btrim(coalesce(p_name, '')), 60);
    v_contact        text := left(btrim(coalesce(p_contact, '')), 80);
    v_uid            uuid := auth.uid();
    v_session        public.po_sessions;
    v_slot           public.po_slots;
    v_code           text;
    v_try            integer := 0;
    v_recent_contact integer := 0;
    v_recent_user    integer := 0;
    v_active_slots   integer := 0;
begin
    if v_uid is null then
        raise exception 'Masuk ke akun PICIQUW dulu untuk booking slot PO.' using errcode = 'P0001';
    end if;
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

    perform pg_advisory_xact_lock(hashtext('po_hold_user:' || v_uid::text));

    select count(distinct sl.booking_code) into v_recent_contact
      from public.po_slots sl
     where sl.booking_contact = v_contact
       and sl.booking_code is not null
       and sl.updated_at > now() - interval '1 hour';

    if v_recent_contact >= 5 then
        raise exception 'Terlalu banyak permintaan dari kontak ini. Coba lagi nanti ya.' using errcode = 'P0001';
    end if;

    select count(distinct sl.booking_code) into v_recent_user
      from public.po_slots sl
     where sl.booking_user_id = v_uid
       and sl.booking_code is not null
       and sl.updated_at > now() - interval '1 hour';

    if v_recent_user >= 5 then
        raise exception 'Terlalu banyak permintaan booking dari akun ini. Coba lagi nanti ya.' using errcode = 'P0001';
    end if;

    select count(*) into v_active_slots
      from public.po_slots sl
     where sl.booking_user_id = v_uid
       and sl.status = 'held';

    if v_active_slots + 1 > 16 then
        raise exception 'Batas 16 slot aktif per akun sudah tercapai. Selesaikan atau batalkan slot lain dulu.' using errcode = 'P0001';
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
           booking_user_id = v_uid,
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
            v_uid
        );

        update public.po_slots
           set invoice_code = v_code
         where id = v_slot.id;
    end if;

    return v_code;
end;
$$;

create or replace function public.po_hold_slots_terbuka(p_slot_ids uuid[], p_name text, p_contact text)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
    v_name           text := left(btrim(coalesce(p_name, '')), 60);
    v_contact        text := left(btrim(coalesce(p_contact, '')), 80);
    v_uid            uuid := auth.uid();
    v_ids            uuid[];
    v_total          integer;
    v_session        public.po_sessions;
    v_names          text;
    v_code           text;
    v_try            integer := 0;
    v_done           integer := 0;
    v_recent_contact integer := 0;
    v_recent_user    integer := 0;
    v_active_slots   integer := 0;
begin
    if v_uid is null then
        raise exception 'Masuk ke akun PICIQUW dulu untuk booking slot PO.' using errcode = 'P0001';
    end if;
    if v_name = '' then
        raise exception 'Isi nama kamu dulu ya.' using errcode = 'P0001';
    end if;
    if v_contact = '' then
        raise exception 'Isi LINE/WhatsApp kamu dulu ya.' using errcode = 'P0001';
    end if;

    select array_agg(distinct x) into v_ids from unnest(coalesce(p_slot_ids, array[]::uuid[])) as x;
    v_total := coalesce(array_length(v_ids, 1), 0);

    if v_total = 0 then
        raise exception 'Pilih minimal satu slot ya.' using errcode = 'P0001';
    end if;
    if v_total > 8 then
        raise exception 'Maksimal 8 slot dalam satu pesanan.' using errcode = 'P0001';
    end if;

    perform public.po_release_expired_holds();

    if exists (
        select 1
          from public.po_slots sl
         where sl.id = any(v_ids)
           and coalesce(sl.status, 'available') <> 'available'
    ) then
        raise exception 'Ada slot yang sudah diambil orang lain. Pilih slot lain ya.' using errcode = 'P0001';
    end if;

    select count(distinct sl.session_id) into v_done
      from public.po_slots sl
     where sl.id = any(v_ids);

    if v_done = 0 then
        raise exception 'Slot tidak ditemukan.' using errcode = 'P0001';
    end if;
    if v_done > 1 then
        raise exception 'Slot harus dari batch yang sama.' using errcode = 'P0001';
    end if;

    select s.* into v_session
      from public.po_sessions s
      join public.po_slots sl on sl.session_id = s.id
     where sl.id = any(v_ids)
     limit 1;

    if not found then
        raise exception 'Slot tidak ditemukan.' using errcode = 'P0001';
    end if;
    if not v_session.is_active or now() > v_session.closes_at then
        raise exception 'PO ini sudah ditutup.' using errcode = 'P0001';
    end if;

    perform pg_advisory_xact_lock(hashtext('po_hold_user:' || v_uid::text));

    select count(distinct sl.booking_code) into v_recent_contact
      from public.po_slots sl
     where sl.booking_contact = v_contact
       and sl.booking_code is not null
       and sl.updated_at > now() - interval '1 hour';

    if v_recent_contact >= 5 then
        raise exception 'Terlalu banyak permintaan dari kontak ini. Coba lagi nanti ya.' using errcode = 'P0001';
    end if;

    select count(distinct sl.booking_code) into v_recent_user
      from public.po_slots sl
     where sl.booking_user_id = v_uid
       and sl.booking_code is not null
       and sl.updated_at > now() - interval '1 hour';

    if v_recent_user >= 5 then
        raise exception 'Terlalu banyak permintaan booking dari akun ini. Coba lagi nanti ya.' using errcode = 'P0001';
    end if;

    select count(*) into v_active_slots
      from public.po_slots sl
     where sl.booking_user_id = v_uid
       and sl.status = 'held';

    if v_active_slots + v_total > 16 then
        raise exception 'Batas 16 slot aktif per akun sudah tercapai. Selesaikan atau batalkan slot lain dulu.' using errcode = 'P0001';
    end if;

    select string_agg(sl.member_name, ', ' order by sl.member_name) into v_names
      from public.po_slots sl
     where sl.id = any(v_ids);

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
           booking_user_id = v_uid,
           booking_code    = v_code,
           invoice_code    = null,
           hold_until      = now() + interval '24 hours',
           updated_at      = now()
     where id = any(v_ids)
       and status = 'available';

    get diagnostics v_done = row_count;
    if v_done <> v_total then
        raise exception 'Ada slot yang sudah diambil orang lain. Pilih slot lain ya.' using errcode = 'P0001';
    end if;

    if coalesce(v_session.dp_amount, 0) > 0 then
        insert into public.invoices (
            invoice_code, customer_name, batch_info, amount, status,
            items_desc, admin_note, customer_contact, user_id
        ) values (
            v_code,
            v_name,
            'DP Open PO',
            v_session.dp_amount * v_total,
            'Belum Bayar',
            'DP Open PO: ' || v_session.title
                || E'\n' || v_total || ' slot: ' || coalesce(v_names, '-')
                || E'\nDP ' || v_total || ' x ' || to_char(v_session.dp_amount, 'FM999G999G999'),
            'Kode booking: ' || v_code || '. Sisa pembayaran diatur admin.',
            v_contact,
            v_uid
        );

        update public.po_slots
           set invoice_code = v_code
         where id = any(v_ids);
    end if;

    return v_code;
end;
$$;

create or replace function public.po_slot_hold(p_slot_id uuid, p_name text, p_contact text)
returns text
language plpgsql
security definer
set search_path = ''
as $$
begin
    if auth.uid() is null then
        raise exception 'Masuk ke akun PICIQUW dulu untuk booking slot PO.' using errcode = 'P0001';
    end if;
    return public.po_slot_hold_terbuka(p_slot_id, p_name, p_contact);
end;
$$;

create or replace function public.po_hold_slots(p_slot_ids uuid[], p_name text, p_contact text)
returns text
language plpgsql
security definer
set search_path = ''
as $$
begin
    if auth.uid() is null then
        raise exception 'Masuk ke akun PICIQUW dulu untuk booking slot PO.' using errcode = 'P0001';
    end if;
    return public.po_hold_slots_terbuka(p_slot_ids, p_name, p_contact);
end;
$$;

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
        select s.*
          from public.po_slots s
         where (
                   s.status = 'held'
                   and s.hold_until is not null
                   and s.hold_until < now()
               )
            or (
                   s.status in ('held', 'booked')
                   and s.invoice_code is not null
                   and not exists (
                       select 1 from public.invoices i
                        where i.invoice_code = s.invoice_code
                   )
               )
            or (
                   s.status in ('held', 'booked')
                   and s.invoice_code is not null
                   and exists (
                       select 1 from public.invoices i
                        where i.invoice_code = s.invoice_code
                          and i.status = 'Dibatalkan'
                   )
               )
         for update
    loop
        if v_slot.invoice_code is not null and exists (
            select 1 from public.invoices i
             where i.invoice_code = v_slot.invoice_code
               and i.status = 'Lunas'
        ) then
            if v_slot.status = 'held' then
                update public.po_slots
                   set status = 'booked',
                       hold_until = null,
                       updated_at = now()
                 where id = v_slot.id;
            end if;
            continue;
        end if;

        update public.po_slots
           set status = 'available',
               booking_name = null,
               booking_contact = null,
               booking_user_id = null,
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
               and status in ('Belum Bayar', 'Menunggu Verifikasi', 'Bukti Ditolak');
        end if;

        v_count := v_count + 1;
    end loop;

    return v_count;
end;
$$;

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
           booking_user_id = null,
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
               booking_user_id = null,
               booking_code = null,
               invoice_code = null,
               hold_until = null,
               updated_at = now()
         where invoice_code = new.invoice_code
           and status in ('held', 'booked');
    end if;

    return new;
end;
$$;

drop trigger if exists trg_po_slot_sync_from_invoice on public.invoices;
create trigger trg_po_slot_sync_from_invoice
    after update of status on public.invoices
    for each row execute function public.po_slot_sync_from_invoice();

create or replace function public.po_slot_release_on_invoice_delete()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
    update public.po_slots
       set status = 'available',
           booking_name = null,
           booking_contact = null,
           booking_user_id = null,
           booking_code = null,
           invoice_code = null,
           hold_until = null,
           updated_at = now()
     where invoice_code = old.invoice_code
       and status in ('held', 'booked');
    return old;
end;
$$;

drop trigger if exists trg_po_slot_release_on_invoice_delete on public.invoices;
create trigger trg_po_slot_release_on_invoice_delete
    after delete on public.invoices
    for each row execute function public.po_slot_release_on_invoice_delete();

revoke all on function public.po_slot_hold_terbuka(uuid, text, text) from public, anon, authenticated;
revoke all on function public.po_hold_slots_terbuka(uuid[], text, text) from public, anon, authenticated;
revoke all on function public.po_slot_hold(uuid, text, text) from public, anon;
revoke all on function public.po_hold_slots(uuid[], text, text) from public, anon;
grant execute on function public.po_slot_hold(uuid, text, text) to authenticated;
grant execute on function public.po_hold_slots(uuid[], text, text) to authenticated;
revoke all on function public.po_release_expired_holds() from public, anon, authenticated;
grant execute on function public.po_release_expired_holds() to service_role;
revoke all on function public.po_slot_release(uuid, text) from public;
grant execute on function public.po_slot_release(uuid, text) to anon, authenticated;

-- 3. Validasi URL broadcast: path lokal tidak boleh diawali // atau berisi
--    backslash/spasi; URL luar wajib https:// dengan host valid.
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

-- Pemeriksaan: trigger profil, kolom kepemilikan slot, dan fungsi hold harus tampil.
select tgname
  from pg_trigger
 where tgname = 'trg_guard_profile_customer_columns'
   and tgrelid = 'public.profiles'::regclass;

select column_name
  from information_schema.columns
 where table_schema = 'public'
   and table_name = 'po_slots'
   and column_name = 'booking_user_id';

notify pgrst, 'reload schema';

select 'perbaikan-keamanan-final selesai.' as status;
