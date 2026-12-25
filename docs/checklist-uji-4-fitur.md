# Checklist Uji 4 Fitur Customer

Situs produksi: `https://piciquw-website2-main.vercel.app`

## Persiapan

- [ ] Buka Supabase Dashboard > SQL Editor > New query.
- [ ] Tempel seluruh isi `supabase/fitur-klaim-wishlist-kalender-tiket.sql`, lalu Run.
- [ ] Jalankan ulang file yang sama sekali lagi. Hasil harus sukses tanpa error, untuk memastikan migrasi aman diulang.
- [ ] Cek hasil migrasi dengan query ini. Semua nilai harus `true`.

```sql
select
    exists(select 1 from information_schema.columns
           where table_schema = 'public' and table_name = 'refunds' and column_name = 'bank_account') as refund_bank_account,
    exists(select 1 from information_schema.columns
           where table_schema = 'public' and table_name = 'refunds' and column_name = 'proof_path') as refund_proof_path,
    exists(select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
           where n.nspname = 'public' and p.proname = 'submit_refund_claim') as rpc_refund,
    exists(select 1 from pg_trigger
           where tgname = 'trg_notify_refund_status_customer') as trigger_refund_status,
    exists(select 1 from pg_trigger
           where tgname = 'trg_notify_wishlist_product_change') as trigger_wishlist,
    exists(select 1 from information_schema.columns
           where table_schema = 'public' and table_name = 'support_ticket_messages' and column_name = 'attachment_url') as ticket_attachment,
    exists(select 1 from storage.buckets where id = 'piciquw-support' and public = true) as bucket_support,
    exists(select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
           where n.nspname = 'public' and p.proname = 'register_support_upload') as rpc_support_upload;
```

- [ ] Cek isi fungsi `submit_refund_claim` sudah memuat status `Dibayar`:

```sql
select pg_get_functiondef(p.oid) like '%''Dibayar''%' as blokir_dibayar
from pg_proc p
join pg_namespace n on n.oid = p.pronamespace
where n.nspname = 'public' and p.proname = 'submit_refund_claim';
```

- [ ] Muat ulang situs produksi dengan hard reload (Ctrl+Shift+R) supaya `js/app.js` versi terbaru terpakai.
- [ ] Siapkan satu akun customer uji dan satu akun admin.
- [ ] Siapkan satu tagihan berstatus `Lunas` milik akun customer uji. Bila belum ada, buat lewat alur normal atau ubah status tagihan uji di Supabase.

## 1. Klaim refund / pembatalan pesanan berbayar

### Di Supabase

- [ ] Sebagai customer uji, buka tagihan `Lunas` di situs produksi. Di bawah detail tagihan harus ada kotak `Klaim refund / batal pesanan berbayar` (`#inv-refund-box`) dengan formulir alasan, rekening, dan foto opsional.
- [ ] Isi alasan minimal 5 karakter dan rekening minimal 5 karakter, lalu kirim. Klaim harus muncul di Profil Saya > tab `Klaim Refund`.
- [ ] Cek data tersimpan:

```sql
select id, invoice_code, user_id, amount, status, bank_account, proof_path, created_at
from public.refunds
order by created_at desc
limit 5;
```

- [ ] Kirim klaim kedua untuk tagihan yang sama saat status masih `Diajukan`. Harus ditolak dengan pesan masih ada klaim yang sedang diproses.
- [ ] Ubah status klaim uji menjadi `Dibayar` di Panel Admin atau lewat query berikut. Ganti `ID_REFUND_UJI` dengan id klaim uji.

```sql
update public.refunds set status = 'Dibayar' where id = ID_REFUND_UJI;
```

- [ ] Pastikan customer menerima notifikasi perubahan status (email atau push).
- [ ] Coba buat klaim baru untuk tagihan yang sama, baik dari situs maupun lewat RPC. Klaim baru harus ditolak dengan pesan `Refund untuk tagihan ini sudah dibayarkan. Klaim baru tidak bisa dibuat.`
- [ ] Uji juga lewat SQL Editor dengan `set role authenticated` dan klaim JWT customer, atau lewat DevTools Console di situs produksi:

```js
const { data, error } = await supabase.rpc('submit_refund_claim', {
  p_invoice_code: 'KODE_TAGIHAN_UJI',
  p_reason: 'uji blokir refund dibayar',
  p_proof_path: '',
  p_bank_account: 'BCA 1234567890 a.n. Uji'
});
console.log(data, error);
```

- [ ] Hasil harus error dengan pesan blokir `Dibayar`. Pastikan tidak ada baris refund baru yang masuk.
- [ ] Cek juga status `Ditolak`: setelah klaim `Ditolak`, klaim baru untuk tagihan yang sama harus tetap boleh.
- [ ] Cek juga status `Disetujui`: selama `Disetujui`, klaim baru harus tetap ditolak.
- [ ] Buka tagihan `Lunas` yang sudah punya klaim `Dibayar` di situs. Formulir klaim baru harus tidak tampil, dan muncul teks bahwa refund sudah dibayarkan.
- [ ] Buka Profil Saya > `Klaim Refund`. Kartu klaim harus tampil dengan status dan catatan yang benar.
- [ ] Di Panel Admin > Buku Refund, baris refund harus menampilkan rekening dan tombol bukti refund berfungsi bila foto diunggah.
- [ ] Uji unggah foto bukti refund dari formulir klaim. Foto harus terkompres, tersimpan di bucket privat `piciquw-proofs` folder `refunds/<user_id>/`, dan tampil di admin.

## 2. Notifikasi wishlist otomatis

### Di Supabase

- [ ] Sebagai customer uji, tambahkan satu produk aktif ke wishlist lewat Marketplace atau tombol wishlist di kartu produk.
- [ ] Cek baris wishlist ada:

```sql
select w.user_id, w.product_id, p.name, p.price, p.stock, p.is_active, p.is_sold_out
from public.wishlists w
join public.products p on p.id = w.product_id
order by w.created_at desc
limit 10;
```

- [ ] Catat id produk uji. Lalu uji harga turun dengan query berikut. Ganti `ID_PRODUK_UJI` dan `HARGA_BARU`.

```sql
update public.products set price = HARGA_BARU where id = ID_PRODUK_UJI;
```

- [ ] Cek antrean email dan push:

```sql
select id, event, recipient, subject, created_at
from public.email_outbox
where event like 'wishlist_%'
order by created_at desc
limit 10;

select id, user_id, title, body, url, created_at
from public.push_outbox
order by created_at desc
limit 10;
```

- [ ] Harus ada event `wishlist_price_drop` atau push dengan judul `Harga turun: ...`. URL push harus `/marketplace`.
- [ ] Uji stok menipis. Set stok produk dari lebih dari 3 menjadi 1 sampai 3, misalnya:

```sql
update public.products set stock = 2, is_sold_out = false, is_active = true where id = ID_PRODUK_UJI;
```

- [ ] Harus muncul event `wishlist_low_stock` dengan judul `Stok menipis: ...`.
- [ ] Uji stok kembali. Tandai produk habis dulu, lalu kembalikan stok:

```sql
update public.products set stock = 0, is_sold_out = true where id = ID_PRODUK_UJI;
update public.products set stock = 5, is_sold_out = false, is_active = true where id = ID_PRODUK_UJI;
```

- [ ] Harus muncul event `wishlist_back_stock` dengan judul `Stok kembali: ...`.
- [ ] Ubah harga dan stok lagi di hari yang sama. Karena dedupe harian per produk, user, dan jenis event, event yang sama tidak boleh dobel di hari yang sama.
- [ ] Hapus atau kembalikan produk uji ke data semula setelah pengujian.

### Di produksi

- [ ] Login sebagai customer uji, buka Profil Saya > `Wishlist Tersimpan`. Catatan `Kabar otomatis untuk wishlist` harus tampil.
- [ ] Pastikan email atau push notifikasi wishlist benar-benar diterima di perangkat customer uji.
- [ ] Klik notifikasi push. Situs harus terbuka di halaman Marketplace.

## 3. Tambah ke Kalender (.ics)

### Di produksi

- [ ] Buka halaman Open PO atau deck PO di situs produksi.
- [ ] Cari sesi PO yang punya tanggal tutup (`closes_at`) atau tanggal rilis (`release_date`).
- [ ] Klik `Tambah ke Kalender: Tutup PO` atau `Tambah ke Kalender: Rilis`.
- [ ] Browser harus mengunduh file `.ics`. Cek nama file dan isi file memuat `BEGIN:VCALENDAR`, `SUMMARY`, `DTSTART`, dan `VALARM`.
- [ ] Buka file `.ics` di aplikasi kalender (Google Calendar, Outlook, atau kalender ponsel). Acara harus masuk di tanggal dan jam yang benar.
- [ ] Buka pemutar kalender / halaman jadwal rilis. Tombol `Tambah ke Kalender` harus mengunduh `.ics` untuk tanggal rilis.
- [ ] Klik tombol yang sama dua kali. File tetap terunduh dan tidak ada error di Console.
- [ ] Cek sesi tanpa tanggal rilis. Tombol rilis tidak boleh tampil.

## 4. Foto lampiran di tiket bantuan

### Di Supabase

- [ ] Cek bucket dan tabel batas unggah:

```sql
select id, public, file_size_limit, allowed_mime_types
from storage.buckets
where id = 'piciquw-support';

select count(*) from public.support_uploads;
```

- [ ] Bucket harus publik, batas 2097152 byte, hanya `image/jpeg`.

### Di produksi

- [ ] Login sebagai customer uji, buka tagihan, lalu klik `Minta bantuan`.
- [ ] Di modal `Minta Bantuan`, pilih foto JPG/PNG lewat `Lampiran foto (opsional)`. Pratinjau dan nama file harus tampil.
- [ ] Klik `Hapus foto`, lalu pilih foto lagi. Pratinjau harus kembali tampil.
- [ ] Kirim tiket dengan foto dan teks. Tiket harus terkirim, dan foto tampil di thread tiket.
- [ ] Cek foto terunggah di Supabase Storage bucket `piciquw-support` folder `tickets/` dengan akhiran `.jpg`.
- [ ] Cek ukuran file di Storage. Harus di bawah sekitar 420 KB karena kompresi otomatis.
- [ ] Cek URL foto mengikuti pola `https://xljplqzbbvrvrsvruhvg.supabase.co/storage/v1/object/public/piciquw-support/tickets/<uuid>.jpg`.
- [ ] Cek baris pesan tiket tersimpan dengan `attachment_url`:

```sql
select ticket_id, sender, left(message, 40) as pesan, attachment_url, created_at
from public.support_ticket_messages
where attachment_url <> ''
order by created_at desc
limit 10;
```

- [ ] Balas tiket dengan foto saja tanpa teks. Balasan harus diterima dan foto tampil.
- [ ] Balas tiket dengan teks saja. Balasan harus tetap berjalan seperti sebelumnya.
- [ ] Login admin, buka Panel Admin > `Tiket Bantuan`. Thread tiket harus menampilkan gambar lampiran customer.
- [ ] Balas dari admin dengan foto. Customer harus melihat foto balasan admin di thread tiket.
- [ ] Coba unggah file bukan gambar (misalnya PDF). Aplikasi harus menolak dengan pesan file harus berupa gambar.
- [ ] Coba unggah foto sangat besar. Aplikasi harus mengompres lalu tetap berhasil mengunggah.
- [ ] Kosongkan data uji (tiket, foto, refund, perubahan produk) yang tidak boleh tersisa di produksi setelah pengujian.
