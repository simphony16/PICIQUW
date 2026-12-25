# Alur deploy halaman produk

Halaman produk statis di `produk/` dibuat dari data produk aktif di Supabase saat build deploy. Perubahan produk di database belum muncul di halaman statis sampai situs di-deploy ulang.

Langkah deploy:

1. Jalankan `bun run build:deploy`. Skrip ini menjalankan `scripts/gen-product-pages.js` lebih dulu, lalu membuat folder `.deploy`.
2. Kalau Supabase bisa dihubungi, halaman produk aktif dibuat ulang dan halaman produk yang sudah dihapus atau nonaktif dibersihkan.
3. Kalau Supabase tidak bisa dihubungi, build tetap lanjut memakai halaman lama di folder `produk/`. Halaman lama bisa saja sudah tidak cocok dengan data terbaru.
4. Jalankan `bun run sitemap` setelah halaman produk berubah, lalu deploy folder `.deploy` ke Vercel production.

Setelah produk baru ditambahkan atau stok diubah, jalankan deploy ulang supaya `/produk/:slug` ikut diperbarui. Sitemap juga perlu dibuat ulang agar daftar halaman produk benar.
