-- Slot Open PO hanya bisa dipesan akun yang sudah masuk.
--
-- Caranya: fungsi lama diubah namanya jadi fungsi internal, lalu dipasang
-- pembungkus dengan nama yang sama yang menolak pemanggil tanpa sesi login.
-- Isi logika booking tidak berubah.
--
-- Jalankan sekali di SQL Editor Supabase. Perlu supabase/po-dp-tagihan.sql
-- dan supabase/po-multi-slot-dp.sql sudah dijalankan lebih dulu.

do $$
begin
    if to_regprocedure('public.po_slot_hold_terbuka(uuid,text,text)') is null then
        alter function public.po_slot_hold(uuid, text, text) rename to po_slot_hold_terbuka;
    end if;

    if to_regprocedure('public.po_hold_slots_terbuka(uuid[],text,text)') is null then
        alter function public.po_hold_slots(uuid[], text, text) rename to po_hold_slots_terbuka;
    end if;
end $$;

-- Fungsi internal tidak boleh dipanggil dari luar.
revoke all on function public.po_slot_hold_terbuka(uuid, text, text) from public, anon, authenticated;
revoke all on function public.po_hold_slots_terbuka(uuid[], text, text) from public, anon, authenticated;

-- Satu slot.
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

-- Beberapa slot dengan satu tagihan DP gabungan.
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

revoke all on function public.po_slot_hold(uuid, text, text) from public, anon;
revoke all on function public.po_hold_slots(uuid[], text, text) from public, anon;
grant execute on function public.po_slot_hold(uuid, text, text) to authenticated;
grant execute on function public.po_hold_slots(uuid[], text, text) to authenticated;
