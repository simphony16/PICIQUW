-- ==================================================
-- PERBAIKAN PEMBATALAN SLOT PO SETELAH 24 JAM
-- ==================================================
-- Jalankan di Supabase Dashboard > SQL Editor > New query, lalu Run.
-- Aman dijalankan berulang. Perlu supabase/po-dp-tagihan.sql sudah jalan.
--
-- Isi:
--   1. po_release_expired_holds melepas slot held yang lewat 24 jam tanpa
--      Lunas, termasuk yang buktinya masih menunggu verifikasi admin.
--   2. Melepas slot held/booked yang tagihan DP-nya sudah dihapus atau
--      Dibatalkan.
--   3. Trigger hapus tagihan ikut melepas slot.
--   4. Jadwal pg_cron tiap 10 menit supaya slot tidak menggantung.
-- ==================================================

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
        -- Tagihan yang sudah Lunas tidak dibatalkan; slotnya jadi booked.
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

revoke all on function public.po_release_expired_holds() from public, anon, authenticated;
grant execute on function public.po_release_expired_holds() to service_role;

-- Status tagihan DP mengikuti slot, termasuk saat tagihan dibatalkan.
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
           and status in ('held', 'booked');
    end if;

    return new;
end;
$$;

drop trigger if exists trg_po_slot_sync_from_invoice on public.invoices;
create trigger trg_po_slot_sync_from_invoice
    after update of status on public.invoices
    for each row execute function public.po_slot_sync_from_invoice();

-- Hapus tagihan DP juga melepas slot yang terkait.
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

-- Jadwal pembatalan slot tiap 10 menit.
create extension if not exists pg_cron;

do $$
begin
    if exists (select 1 from cron.job where jobname = 'piciquw-release-po-holds') then
        perform cron.unschedule('piciquw-release-po-holds');
    end if;
    perform cron.schedule(
        'piciquw-release-po-holds',
        '*/10 * * * *',
        'select public.po_release_expired_holds();'
    );
    raise notice 'Jadwal pembatalan slot PO aktif tiap 10 menit.';
exception when others then
    raise notice 'pg_cron belum bisa dijadwalkan (%) : %. Aktifkan pg_cron di Database > Extensions.', sqlstate, sqlerrm;
end $$;

-- Bersihkan slot yang sudah telanjur menggantung sekarang juga.
select public.po_release_expired_holds() as slot_dilepas_sekarang;

notify pgrst, 'reload schema';

select 'perbaikan-slot-po-24jam selesai.' as status;
