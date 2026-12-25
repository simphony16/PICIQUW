-- ==================================================
-- PERBAIKAN: ADMIN TIDAK BISA MENGUBAH STATUS LUNAS
-- ==================================================
-- Jalankan di Supabase Dashboard > SQL Editor > New query, lalu Run.
-- Aman dijalankan berulang.
--
-- Penyebab: trigger trg_block_expired_payment menolak setiap perubahan status
-- ke "Menunggu Verifikasi" kalau status sebelumnya bukan "Belum Bayar" atau
-- "Bukti Ditolak". Aturan itu hanya untuk bukti bayar customer, tetapi ikut
-- menolak admin yang mengembalikan tagihan Lunas ke Menunggu Verifikasi.
-- Galat yang muncul: P0001 "Pesanan berstatus Lunas tidak bisa menerima bukti
-- pembayaran."
--
-- Perbaikan: admin (sesi 2FA aktif) dan service role melewati pemeriksaan.
-- Customer tetap dibatasi seperti sebelumnya.

create or replace function public.block_expired_payment()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
    v_hours integer := greatest(1, coalesce(
        (select ps.order_expiry_hours from public.payment_settings ps where ps.id = 'default'),
        24));
    v_deadline timestamptz;
begin
    -- Admin dan server boleh mengubah status pesanan dengan bebas, termasuk
    -- mengembalikan status Lunas ke Menunggu Verifikasi.
    if public.is_admin() or coalesce(auth.role(), '') = 'service_role' then
        return new;
    end if;

    if coalesce(old.batch_info, '') is distinct from 'Marketplace' then
        return new;
    end if;

    if new.status = 'Menunggu Verifikasi' and old.status is distinct from new.status then
        if old.status not in ('Belum Bayar', 'Bukti Ditolak') then
            raise exception 'Pesanan berstatus "%" tidak bisa menerima bukti pembayaran.', old.status
                using errcode = 'P0001';
        end if;

        v_deadline := old.created_at + make_interval(hours => v_hours);
        if old.created_at is not null and now() > v_deadline then
            raise exception 'Batas pembayaran % jam sudah lewat. Pesanan ini dibatalkan otomatis.', v_hours
                using errcode = 'P0001';
        end if;
    end if;

    return new;
end;
$$;

drop trigger if exists trg_block_expired_payment on public.invoices;
create trigger trg_block_expired_payment
    before update on public.invoices
    for each row execute function public.block_expired_payment();
