-- Cache jangka panjang untuk gambar yang sudah ada di Supabase Storage.
--
-- Gambar baru sudah memakai cacheControl 31536000 saat diunggah. Gambar lama
-- masih dikirim dengan "no-cache", sehingga browser dan CDN selalu meminta
-- ulang. Perintah ini menyamakan semuanya.
--
-- Cache bukan kolom sendiri di tabel storage.objects. Nilainya disimpan di
-- dalam kolom metadata (jsonb) dengan kunci "cacheControl", contoh isinya
-- "max-age=3600". Karena itu perintah di bawah menyunting metadata, bukan
-- kolom cache_control.
--
-- Aman dijalankan berulang. Nama file unik, jadi isi gambar tidak berubah
-- di balik nama yang sama.
-- Jalankan di SQL Editor Supabase. Anda masuk sebagai postgres, jadi aturan
-- RLS storage dilewati.

-- 1. Lihat isi cache sekarang. Simpan angkanya untuk pembanding.
select bucket_id,
       coalesce(metadata ->> 'cacheControl', '(kosong)') as cache_control,
       count(*) as jumlah
  from storage.objects
 where bucket_id in ('piciquw-uploads', 'piciquw-reviews')
 group by 1, 2
 order by 1, 3 desc;

-- 2. Samakan cache gambar publik jadi 1 tahun.
--    Kunci lain di metadata (mimetype, size, eTag) tetap utuh.
update storage.objects
   set metadata = jsonb_set(
           coalesce(metadata, '{}'::jsonb),
           '{cacheControl}',
           '"max-age=31536000"'::jsonb,
           true
       )
 where bucket_id in ('piciquw-uploads', 'piciquw-reviews')
   and coalesce(metadata ->> 'cacheControl', '') is distinct from 'max-age=31536000';

-- 3. Cek hasilnya. Semua baris harus "max-age=31536000".
select bucket_id,
       coalesce(metadata ->> 'cacheControl', '(kosong)') as cache_control,
       count(*) as jumlah
  from storage.objects
 where bucket_id in ('piciquw-uploads', 'piciquw-reviews')
 group by 1, 2
 order by 1, 3 desc;

-- Bucket bukti bayar bersifat privat dan dibuka lewat signed URL berumur pendek,
-- jadi cache panjang tidak dipakai di sana.
--
-- Kalau setelah perintah ini header dari Supabase masih "no-cache", berarti
-- cache juga ditulis di sisi penyimpanan berkas, bukan hanya di database.
-- Perbaikan yang pasti: unggah ulang gambar lewat aplikasi dengan cacheControl
-- 31536000. Situs sendiri sudah memotong masalah ini karena gambar produk
-- disajikan lewat /_vercel/image dengan cache 1 tahun.
