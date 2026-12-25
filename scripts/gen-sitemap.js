// Membuat sitemap.xml dari SITE_URL di js/config.js.
// Jalankan: bun scripts/gen-sitemap.js   (atau: bun run sitemap)
// Sitemap baru berguna setelah SITE_URL diisi domain asli (tanpa garis miring di akhir).
// URL detail produk hanya diambil dari produk aktif yang benar-benar punya halaman.
import { readFileSync, writeFileSync, existsSync, readdirSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const configPath = new URL('../js/config.js', import.meta.url);
const configSource = readFileSync(configPath, 'utf8');
const readConst = (name) => {
    const match = configSource.match(new RegExp(`const\\s+${name}\\s*=\\s*["']([^"']*)["']`));
    return match ? match[1].trim() : '';
};

const siteUrl = (process.env.SITE_URL || readConst('SITE_URL')).replace(/\/+$/, '');
const supabaseUrl = (process.env.SUPABASE_URL || readConst('SUPABASE_URL')).replace(/\/+$/, '');
const anonKey = process.env.SUPABASE_ANON_KEY || readConst('SUPABASE_ANON_KEY');

if (!siteUrl) {
    console.error('SITE_URL di js/config.js masih kosong. Isi dulu dengan domain situs, contoh:');
    console.error('  const SITE_URL = "https://piciquw.com";');
    process.exit(1);
}

if (!supabaseUrl || !anonKey) {
    console.error('SUPABASE_URL / SUPABASE_ANON_KEY tidak ditemukan di js/config.js.');
    process.exit(1);
}

const slugify = (text) => String(text || 'produk')
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^a-z0-9\s-]/g, '')
    .trim()
    .replace(/\s+/g, '-')
    .slice(0, 60) || 'produk';

// lastmod diambil dari tanggal file sumber halaman, bukan tanggal sitemap dibuat,
// supaya crawler tidak mengira semua halaman berubah setiap hari.
function lastmodOf(file, fallback) {
    const target = file ? fileURLToPath(new URL(file, import.meta.url)) : '';
    if (target && existsSync(target)) {
        const date = statSync(target).mtime.toISOString().slice(0, 10);
        if (date) return date;
    }
    return fallback;
}

const indexPath = new URL('../index.html', import.meta.url);
const indexDate = statSync(indexPath).mtime.toISOString().slice(0, 10);

const pages = [
    { path: '/', priority: '1.0', lastmod: indexDate },
    { path: '/layanan', priority: '0.8', lastmod: indexDate },
    { path: '/marketplace', priority: '0.9', lastmod: indexDate },
    { path: '/tracker', priority: '0.8', lastmod: indexDate },
    { path: '/tagihan', priority: '0.8', lastmod: indexDate },
    { path: '/qna', priority: '0.6', lastmod: indexDate },
    { path: '/kalkulator', priority: '0.6', lastmod: indexDate },
    { path: '/open-po', priority: '0.7', lastmod: indexDate },
    { path: '/kebijakan-privasi', priority: '0.4', lastmod: indexDate },
    { path: '/syarat-ketentuan', priority: '0.4', lastmod: indexDate }
];

// Ambil produk aktif dari Supabase, lalu cocokkan dengan file halaman yang ada.
const productRes = await fetch(
    `${supabaseUrl}/rest/v1/products?select=id,name&is_active=eq.true&order=id.asc`,
    { headers: { apikey: anonKey, Authorization: `Bearer ${anonKey}` } }
);
if (!productRes.ok) {
    const detail = await productRes.text().catch(() => '');
    console.error('Gagal mengambil produk aktif dari Supabase:', productRes.status);
    console.error(detail.slice(0, 300));
    process.exit(1);
}

const activeProducts = await productRes.json();
if (!Array.isArray(activeProducts)) {
    console.error('Daftar produk aktif dari Supabase tidak valid.');
    process.exit(1);
}

const activeFiles = new Set(activeProducts.map((product) => (
    `${slugify(product.name)}-${String(product.id).slice(0, 8)}.html`
)));

const productDir = new URL('../produk/', import.meta.url);
let productPageCount = 0;
if (existsSync(productDir)) {
    pages.push({
        path: '/produk/',
        priority: '0.9',
        lastmod: lastmodOf('../produk/index.html', indexDate)
    });
    const files = readdirSync(productDir)
        .filter((file) => file.endsWith('.html') && file !== 'index.html' && activeFiles.has(file));
    files.sort().forEach((file) => {
        productPageCount += 1;
        pages.push({
            path: `/produk/${file}`,
            priority: '0.8',
            lastmod: lastmodOf(`../produk/${file}`, indexDate)
        });
    });
}

const body = pages.map(page => `  <url>
    <loc>${siteUrl}${page.path}</loc>
    <lastmod>${page.lastmod}</lastmod>
    <priority>${page.priority}</priority>
  </url>`).join('\n');

const xml = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${body}
</urlset>
`;

writeFileSync(new URL('../sitemap.xml', import.meta.url), xml, 'utf8');
console.log(`sitemap.xml dibuat untuk ${siteUrl} (${pages.length} halaman, ${productPageCount} produk aktif).`);
