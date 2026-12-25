-- ==================================================
-- PERBAIKAN TIMELINE PESANAN
-- ==================================================
-- Jalankan di Supabase Dashboard > SQL Editor > New query, lalu Run.
-- Aman dijalankan berulang.
--
-- Sebelumnya packed_at terisi walau tahap Dikemas dilewati, dan koreksi
-- status mundur tidak mereset timestamp. Sekarang tiap timestamp hanya
-- diisi saat tahapnya benar-benar dimasuki, dan direset saat status
-- dikembalikan ke tahap sebelumnya.
-- ==================================================

create or replace function public.invoice_shipping_timestamps()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
    v_old_rank integer;
    v_new_rank integer;
begin
    v_new_rank := case new.shipping_status
        when 'Dikemas' then 1
        when 'Dikirim' then 2
        when 'Selesai' then 3
        else 0
    end;

    if tg_op = 'INSERT' then
        if v_new_rank = 1 then new.packed_at := coalesce(new.packed_at, now()); end if;
        if v_new_rank = 2 then new.shipped_at := coalesce(new.shipped_at, now()); end if;
        if v_new_rank = 3 then new.delivered_at := coalesce(new.delivered_at, now()); end if;
        return new;
    end if;

    if new.shipping_status is not distinct from old.shipping_status then
        return new;
    end if;

    v_old_rank := case old.shipping_status
        when 'Dikemas' then 1
        when 'Dikirim' then 2
        when 'Selesai' then 3
        else 0
    end;

    -- Tahap Dikemas: isi packed_at hanya saat pertama kali masuk Dikemas.
    if v_new_rank < 1 then
        new.packed_at := null;
    elsif v_new_rank = 1 then
        if v_old_rank > 1 then
            new.packed_at := coalesce(old.packed_at, now());
        elsif new.packed_at is null then
            new.packed_at := now();
        end if;
    end if;

    -- Tahap Dikirim: isi shipped_at hanya saat masuk Dikirim.
    if v_new_rank < 2 then
        new.shipped_at := null;
    elsif v_new_rank = 2 and v_old_rank <> 2 then
        new.shipped_at := now();
    end if;

    -- Tahap Selesai: isi delivered_at hanya saat masuk Selesai.
    if v_new_rank < 3 then
        new.delivered_at := null;
    elsif v_new_rank = 3 and v_old_rank <> 3 then
        new.delivered_at := now();
    end if;

    return new;
end;
$$;

drop trigger if exists trg_invoice_shipping_timestamps on public.invoices;
create trigger trg_invoice_shipping_timestamps
    before insert or update on public.invoices
    for each row execute function public.invoice_shipping_timestamps();

select 'perbaikan-timeline selesai.' as status;
