-- Tanggal pembaruan kurs kalkulator.
-- Jalankan sekali di Supabase Dashboard > SQL Editor.
-- Website tetap jalan tanpa kolom ini: penyimpanan kurs lalu jatuh ke cara lama.

alter table public.country_settings
    add column if not exists kurs_updated_at timestamptz;

-- Isi tanggal untuk kurs yang sudah diatur admin sebelumnya.
update public.country_settings
   set kurs_updated_at = now()
 where kurs is not null
   and kurs_updated_at is null;
