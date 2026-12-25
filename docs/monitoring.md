# Monitoring eksternal PICIQUW

Situs dan database dicek dari luar lewat endpoint:

```
GET https://piciquw-website2-main.vercel.app/api/health
```

Jawaban sehat: HTTP 200 dengan isi JSON yang memuat `"status":"ok"` dan `"database":"ok"`.
Kalau database Supabase tidak bisa dibaca, endpoint menjawab HTTP 503 dengan `"status":"error"`.

## 1. Workflow GitHub Actions (sudah ada)

`.github/workflows/uptime.yml` berjalan tiap 15 menit dan menjalankan dua cek:

1. Halaman utama situs harus menjawab HTTP 200.
2. `/api/health` harus menjawab HTTP 200.

Kalau salah satu cek gagal, job berwarna merah dan GitHub mengirim email kegagalan ke pemilik
repo (selama notifikasi email GitHub aktif). Workflow ini baru berjalan setelah repo bisa di-push
ke GitHub; akun GitHub saat ini masih suspended.

## 2. Uptime monitor eksternal (disarankan)

Daftar di layanan uptime monitor seperti UptimeRobot (paket gratis) atau layanan serupa, lalu
buat monitor HTTP(s) dengan isian:

- URL: `https://piciquw-website2-main.vercel.app/api/health`
- Interval: 5 menit
- Expected: HTTP 200 dan kata kunci `"status":"ok"`
- Alert: email admin, dan bila tersedia, webhook Telegram admin

Alarm akan dikirim oleh layanan monitor saat situs atau database mati, tidak bergantung pada
Vercel atau Supabase yang sedang bermasalah.

## 3. Cek manual

```bash
curl -i https://piciquw-website2-main.vercel.app/api/health
```

Hasil yang diharapkan: `HTTP/2 200` dan `{"status":"ok","service":"piciquw","database":"ok",...}`.
