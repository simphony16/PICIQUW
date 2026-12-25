-- ============================================================
-- BATAL OTOMATIS PESANAN MARKETPLACE SETELAH BATAS BAYAR
-- (opsional — fitur di website sudah jalan tanpa skrip ini)
--
-- Website sudah membatalkan pesanan yang lewat batas bayar setiap kali
-- halaman Profil Saya / tagihan dibuka. Skrip ini menambah dua lapis
-- pengaman di database:
--   1. Trigger yang menolak bukti bayar untuk pesanan kedaluwarsa/dibatalkan
--      (berlaku walau seseorang memanggil API langsung, bukan lewat website).
--   2. Menjadwalkan pembatalan otomatis tiap 10 menit lewat pg_cron, supaya
--      stok pesanan yang ditinggalkan langsung kembali tanpa menunggu
--      customer membuka halaman.
--
-- Cara pakai: Supabase → SQL Editor → tempel semua → Run.
-- ============================================================

-- ------------------------------------------------------------
-- 1) Tolak bukti bayar untuk PESANAN MARKETPLACE yang sudah lewat batas waktu
--    atau sudah berstatus selain "Belum Bayar"/"Bukti Ditolak".
--    Tagihan manual buatan admin tidak dicek: customer tetap bisa membayar
--    kapan saja, berapa pun hari terlambatnya (denda tetap berjalan).
-- ------------------------------------------------------------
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

    -- Batas bayar hanya berlaku untuk pesanan marketplace. Tagihan manual dari
    -- admin dibiarkan lewat supaya customer tetap bisa membayar walau telat.
    if coalesce(old.batch_info, '') is distinct from 'Marketplace' then
        return new;
    end if;

    -- Hanya periksa saat bukti bayar masuk (status berubah ke Menunggu Verifikasi).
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

-- ------------------------------------------------------------
-- 2) Jadwalkan pembatalan otomatis tiap 10 menit (butuh pg_cron).
-- ------------------------------------------------------------
create extension if not exists pg_cron;

do $$
begin
    if exists (select 1 from cron.job where jobname = 'piciquw-expire-orders') then
        perform cron.unschedule('piciquw-expire-orders');
    end if;
    perform cron.schedule('piciquw-expire-orders', '*/10 * * * *', 'select public.expire_unpaid_orders();');
    raise notice 'Jadwal pembatalan otomatis aktif tiap 10 menit.';
exception when others then
    raise notice 'pg_cron belum bisa dijadwalkan (%) : %. Aktifkan pg_cron di Database → Extensions.', sqlstate, sqlerrm;
end $$;

-- ------------------------------------------------------------
-- 3) Bersihkan pesanan yang sudah telanjur lewat batas waktu.
-- ------------------------------------------------------------
select public.expire_unpaid_orders() as pesanan_dibatalkan_sekarang;
