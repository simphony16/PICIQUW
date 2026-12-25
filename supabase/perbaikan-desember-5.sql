-- ==================================================
-- PERBAIKAN SIMPAN SESI OPEN PO DARI PANEL ADMIN
-- ==================================================
-- Jalankan sekali di Supabase Dashboard > SQL Editor > New query, lalu Run.
-- Aman dijalankan berulang.
--
-- Simpan sesi PO dan sinkronisasi slot dipindah ke satu fungsi security definer
-- yang memeriksa is_admin(). Dengan begitu RLS dan grant tabel tidak lagi
-- membuat admin gagal menyimpan walaupun is_admin() sudah bernilai true.
-- ==================================================

create or replace function public.admin_save_po_session(
    p_id             uuid,
    p_title          text,
    p_artist         text,
    p_batch_label    text,
    p_country        text,
    p_cover_url      text,
    p_price_estimate numeric,
    p_dp_amount      numeric,
    p_quota_total    integer,
    p_closes_at      timestamptz,
    p_release_date   date,
    p_notes          text,
    p_slots          text[]
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
    v_id        uuid;
    v_title     text := btrim(coalesce(p_title, ''));
    v_slots     public.po_slots[];
    v_slot_list text[] := coalesce(p_slots, '{}'::text[]);
    v_count     integer := coalesce(array_length(v_slot_list, 1), 0);
    v_existing  integer := 0;
    v_idx       integer;
    v_name      text;
begin
    if not public.is_admin() then
        raise exception 'Hanya admin dengan sesi 2FA aktif yang boleh menyimpan sesi PO.' using errcode = '42501';
    end if;

    if v_title = '' then
        raise exception 'Judul sesi PO wajib diisi.' using errcode = 'P0001';
    end if;

    if p_closes_at is null then
        raise exception 'Jam tutup PO wajib diisi.' using errcode = 'P0001';
    end if;

    if p_id is null then
        insert into public.po_sessions (
            title, artist, batch_label, country, cover_url,
            price_estimate, dp_amount, quota_total, closes_at,
            release_date, notes
        ) values (
            v_title,
            coalesce(p_artist, ''),
            coalesce(p_batch_label, ''),
            coalesce(nullif(p_country, ''), 'KR'),
            nullif(btrim(coalesce(p_cover_url, '')), ''),
            coalesce(p_price_estimate, 0),
            coalesce(p_dp_amount, 0),
            coalesce(p_quota_total, 0),
            p_closes_at,
            p_release_date,
            coalesce(p_notes, '')
        )
        returning id into v_id;
    else
        update public.po_sessions set
            title          = v_title,
            artist         = coalesce(p_artist, ''),
            batch_label    = coalesce(p_batch_label, ''),
            country        = coalesce(nullif(p_country, ''), 'KR'),
            cover_url      = nullif(btrim(coalesce(p_cover_url, '')), ''),
            price_estimate = coalesce(p_price_estimate, 0),
            dp_amount      = coalesce(p_dp_amount, 0),
            quota_total    = coalesce(p_quota_total, 0),
            closes_at      = p_closes_at,
            release_date   = p_release_date,
            notes          = coalesce(p_notes, '')
        where id = p_id
        returning id into v_id;

        if v_id is null then
            raise exception 'Sesi PO tidak ditemukan.' using errcode = 'P0001';
        end if;
    end if;

    -- Samakan daftar slot dengan nama yang diketik admin. Slot yang sudah
    -- dipegang/dipesan customer tidak dihapus.
    if v_count > 0 then
        select coalesce(array_agg(s order by s.created_at asc, s.id asc), '{}'::public.po_slots[])
          into v_slots
          from public.po_slots s
         where s.session_id = v_id;

        v_existing := coalesce(array_length(v_slots, 1), 0);

        for v_idx in 1..v_count loop
            v_name := btrim(coalesce(v_slot_list[v_idx], ''));
            continue when v_name = '';

            if v_idx <= v_existing then
                if v_slots[v_idx].member_name is distinct from v_name then
                    update public.po_slots
                       set member_name = v_name,
                           updated_at = now()
                     where id = v_slots[v_idx].id;
                end if;
            else
                insert into public.po_slots (session_id, member_name)
                values (v_id, v_name);
            end if;
        end loop;

        if v_existing > v_count then
            for v_idx in (v_count + 1)..v_existing loop
                if coalesce(v_slots[v_idx].status, 'available') = 'available' then
                    delete from public.po_slots where id = v_slots[v_idx].id;
                end if;
            end loop;
        end if;
    end if;

    return v_id;
end;
$$;

revoke all on function public.admin_save_po_session(uuid, text, text, text, text, text, numeric, numeric, integer, timestamptz, date, text, text[]) from public, anon;
grant execute on function public.admin_save_po_session(uuid, text, text, text, text, text, numeric, numeric, integer, timestamptz, date, text, text[]) to authenticated;

notify pgrst, 'reload schema';

select 'perbaikan-simpan-po selesai.' as status;

-- ==================================================
-- GRANT SERVICE_ROLE & SEQUENCE (FITUR DESEMBER 4)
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

notify pgrst, 'reload schema';

select 'perbaikan-desember-5 selesai.' as status;
