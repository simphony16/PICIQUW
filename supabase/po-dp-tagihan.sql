-- ==================================================
-- TAGIHAN DP OPEN PO
-- ==================================================
-- Jalankan setelah supabase/open-po.sql.
-- Supabase Dashboard > SQL Editor > New query, tempel file ini, Run.
-- Aman dijalankan berulang.
--
-- Isi:
--   1. Kolom po_slots.invoice_code (tautan slot ke tagihan DP).
--   2. po_slot_hold wajib login dan membuat tagihan DP otomatis dari po_sessions.dp_amount.
--   3. Slot yang DP-nya Lunas otomatis jadi booked.
--   4. Slot held yang lewat 24 jam dilepas, tagihan DP-nya dibatalkan.
--
-- Catatan: kalau fungsi internal PO (po_slot_hold_terbuka) sudah ada,
-- file ini tidak menimpa definisi fungsi PO. Pembungkus login dan batas akun
-- dari perbaikan-keamanan-final.sql tetap utuh. Pada pemasangan baru, jalankan
-- supabase/perbaikan-keamanan-final.sql sesudah file ini untuk batas per akun.
-- ==================================================

alter table public.po_slots add column if not exists invoice_code text;
create index if not exists po_slots_invoice_idx on public.po_slots (invoice_code);

-- Kolom kontak customer dipakai tagihan DP. Biasanya sudah ada dari setup.sql.
alter table public.invoices add column if not exists customer_contact text not null default '';

-- Kolom kepemilikan slot dipakai batas akun (juga ditambahkan perbaikan-keamanan-final.sql).
alter table public.po_slots add column if not exists booking_user_id uuid references auth.users (id) on delete set null;

do $patch$
begin
    if to_regprocedure('public.po_slot_hold_terbuka(uuid,text,text)') is not null then
        execute $wrap$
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
$wrap$;
        raise notice 'Pembungkus po_slot_hold dipasang ulang. Definisi fungsi PO lain tidak ditimpa.';
    else
        execute $fn$
-- 1. Lepas slot held yang sudah lewat 24 jam.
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

        v_count := v_count + 1;
    end loop;

    return v_count;
end;
$$;

-- 2. Customer memesan slot. Kalau DP diisi admin, tagihan DP langsung dibuat.
create or replace function public.po_slot_hold(p_slot_id uuid, p_name text, p_contact text)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
    v_name    text := left(btrim(coalesce(p_name, '')), 60);
    v_contact text := left(btrim(coalesce(p_contact, '')), 80);
    v_uid     uuid := auth.uid();
    v_session public.po_sessions;
    v_slot    public.po_slots;
    v_code    text;
    v_recent  integer;
    v_try     integer := 0;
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

    select count(distinct sl.booking_code) into v_recent
      from public.po_slots sl
     where sl.booking_contact = v_contact
       and sl.booking_code is not null
       and sl.updated_at > now() - interval '1 hour';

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

-- 3. Customer membatalkan slot yang masih ditahan. Tagihan DP ikut dibatalkan.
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

-- 4. Status tagihan DP mengikuti slot.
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
           and status = 'held';
    end if;

    return new;
end;
$$;

        $fn$;
    end if;
end;
$patch$;

-- Pastikan trigger sinkronisasi selalu ada, termasuk saat fungsi final dipertahankan.
drop trigger if exists trg_po_slot_sync_from_invoice on public.invoices;
create trigger trg_po_slot_sync_from_invoice
    after update of status on public.invoices
    for each row execute function public.po_slot_sync_from_invoice();

revoke all on function public.po_release_expired_holds() from public, anon, authenticated;
revoke all on function public.po_slot_hold(uuid, text, text) from public, anon;
revoke all on function public.po_slot_release(uuid, text) from public;

grant execute on function public.po_release_expired_holds() to service_role;
grant execute on function public.po_slot_hold(uuid, text, text) to authenticated;
grant execute on function public.po_slot_release(uuid, text) to anon, authenticated;

-- Untuk klaim beberapa slot dengan satu tagihan DP gabungan,
-- jalankan juga supabase/po-multi-slot-dp.sql.
