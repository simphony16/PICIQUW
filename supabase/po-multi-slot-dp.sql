-- ==================================================
-- DP OPEN PO UNTUK BEBERAPA SLOT
-- ==================================================
-- Jalankan setelah supabase/open-po.sql dan supabase/po-dp-tagihan.sql.
-- Supabase Dashboard > SQL Editor > New query, tempel file ini, Run.
-- Aman dijalankan berulang.
--
-- Isi:
--   Satu fungsi yang menahan beberapa slot sekaligus dan membuat SATU tagihan DP.
--   Nominal tagihan = dp_amount x jumlah slot.
--   Fungsi ini wajib login dan hanya bisa dipanggil akun authenticated.
--
-- Catatan: kalau fungsi internal PO (po_hold_slots_terbuka) sudah ada,
-- file ini tidak menimpa definisi fungsi PO. Pembungkus login dan batas akun
-- dari perbaikan-keamanan-final.sql tetap utuh. Pada pemasangan baru, jalankan
-- supabase/perbaikan-keamanan-final.sql sesudah file ini untuk batas per akun.
-- ==================================================

do $patch$
begin
    if to_regprocedure('public.po_hold_slots_terbuka(uuid[],text,text)') is not null then
        execute $wrap$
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
$wrap$;
        raise notice 'Pembungkus po_hold_slots dipasang ulang. Definisi fungsi PO lain tidak ditimpa.';
    else
        execute $fn$
create or replace function public.po_hold_slots(p_slot_ids uuid[], p_name text, p_contact text)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
    v_name    text := left(btrim(coalesce(p_name, '')), 60);
    v_contact text := left(btrim(coalesce(p_contact, '')), 80);
    v_uid     uuid := auth.uid();
    v_ids     uuid[];
    v_total   integer;
    v_session public.po_sessions;
    v_names   text;
    v_code    text;
    v_recent  integer;
    v_try     integer := 0;
    v_done    integer := 0;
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

    select count(distinct sl.booking_code) into v_recent
      from public.po_slots sl
     where sl.booking_contact = v_contact
       and sl.booking_code is not null
       and sl.updated_at > now() - interval '1 hour';

    if v_recent >= 5 then
        raise exception 'Terlalu banyak permintaan dari kontak ini. Coba lagi nanti ya.' using errcode = 'P0001';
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
        $fn$;
    end if;
end;
$patch$;

revoke all on function public.po_hold_slots(uuid[], text, text) from public, anon;
grant execute on function public.po_hold_slots(uuid[], text, text) to authenticated;

-- Cek hasil: fungsi harus muncul satu baris.
select proname, pg_get_function_identity_arguments(oid) as args
  from pg_proc
 where proname = 'po_hold_slots';
