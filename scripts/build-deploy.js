// Bangun folder .deploy untuk diunggah ke Vercel.
//
//   bun run build:deploy
//
// Folder sumber tetap utuh dan mudah dibaca. Salinan di .deploy yang diperkecil
// (minify) JS dan CSS-nya, lalu nomor versi ?v= dihitung ulang dari isi salinan
// itu supaya cache pengguna tidak tertahan di file lama.
const { cpSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } = require('fs');
const { execFileSync } = require('child_process');
const path = require('path');
const esbuild = require('esbuild');

const root = path.join(__dirname, '..');
const out = path.join(root, '.deploy');

// Hanya berkas situs yang ikut. Berkas kerja, data cadangan, SQL, dan semua
// berkas rahasia (.env, .env.*, .cloud-attachments) tidak boleh ikut deploy.
const SKIP = new Set(['.git', '.deploy', '.vercel', '.agents', '.cloud-attachments', 'node_modules', 'backups', 'supabase', 'scripts', '.github', '.freebuff', 'docs', 'tailwind.config.js', 'lighthouserc.json', 'cek-beranda-pulih.png']);

function shouldSkip(entry) {
    return SKIP.has(entry) || entry === '.env' || entry.startsWith('.env.') || entry.endsWith('.cmd') || entry.endsWith('.md');
}

const MINIFY = [
    'js/app.js',
    'js/app-admin.js',
    'js/chat.js',
    'js/analytics.js',
    'js/config.js',
    'js/content.js',
    'js/logo.js',
    'js/asset-versions.js',
    'css/tailwind.css',
    'css/style.css'
];

// Membaca nilai dari js/config.js, misalnya SUPABASE_URL.
function configValue(name) {
    // Dibaca dari berkas sumber, karena salinan .deploy sudah diperkecil.
    const config = readFileSync(path.join(root, 'js/config.js'), 'utf8');
    const line = config.split('\n').find((row) => row.split('=')[0].trim().endsWith(name));
    if (!line) return '';
    const parts = line.split('"');
    return parts.length > 1 ? parts[1] : '';
}

// Banner adalah elemen LCP. Tanpa preload, browser baru tahu alamat gambarnya
// setelah app.js jalan. Tag ini memberi tahu lebih awal, tepat sebelum CSS.
// Isinya diambil dari pengumuman yang aktif saat build. Kalau admin mengganti
// banner, jalankan build dan deploy lagi supaya alamatnya ikut baru.
async function bannerPreloadTag() {
    const url = configValue('SUPABASE_URL');
    const key = configValue('SUPABASE_ANON_KEY');
    if (!url || !key) return '';

    try {
        const res = await fetch(url + '/rest/v1/site_announcement?id=eq.1&select=image_url,is_active', {
            headers: { apikey: key, Authorization: 'Bearer ' + key }
        });
        if (!res.ok) return '';
        const rows = await res.json();
        const row = Array.isArray(rows) ? rows[0] : null;
        const image = String(row && row.image_url ? row.image_url : '').trim();
        if (!row || row.is_active !== true || !image) return '';
        if (!/^https:\/\//i.test(image) && !/^assets\//i.test(image)) return '';

        const srcset = [640, 1200]
            .map((width) => '/_vercel/image?url=' + encodeURIComponent(image) + '&w=' + width + '&q=75 ' + width + 'w')
            .join(', ')
            .replace(/&/g, '&amp;');
        return '<link rel="preload" as="image" imagesrcset="' + srcset + '" imagesizes="(max-width: 768px) 100vw, 1152px" fetchpriority="high">';
    } catch (err) {
        console.warn('Banner preload dilewati:', err.message);
        return '';
    }
}

// Satu berkas CSS untuk semua gaya: satu permintaan, bukan dua yang menahan render.
async function mergeStyles() {
    const tailwind = readFileSync(path.join(out, 'css/tailwind.css'), 'utf8');
    const style = readFileSync(path.join(out, 'css/style.css'), 'utf8');
    writeFileSync(path.join(out, 'css/site.css'), tailwind + '\n' + style);

    const htmlPath = path.join(out, 'index.html');
    const preload = await bannerPreloadTag();
    let html = readFileSync(htmlPath, 'utf8');
    html = html.replace(
        /[ \t]*<link rel="stylesheet" href="css\/tailwind\.css\?v=[^"]*">\s*<link rel="stylesheet" href="css\/style\.css\?v=[^"]*">/,
        (preload ? '    ' + preload + '\n' : '') + '    <link rel="stylesheet" href="css/site.css?v=0">'
    );
    writeFileSync(htmlPath, html);

    // Service worker ikut memakai berkas gabungan, bukan dua berkas lama.
    const swPath = path.join(out, 'sw.js');
    const sw = readFileSync(swPath, 'utf8').replace(
        "    './css/tailwind.css',\n    './css/style.css',",
        "    './css/site.css',"
    );
    writeFileSync(swPath, sw);

    rmSync(path.join(out, 'css/tailwind.css'), { force: true });
    rmSync(path.join(out, 'css/style.css'), { force: true });
    return preload ? 'preload banner dipasang' : 'preload banner dilewati';
}

async function minifyFile(relative) {
    const target = path.join(out, relative);
    const loader = relative.endsWith('.css') ? 'css' : 'js';
    const source = readFileSync(target, 'utf8');
    const result = await esbuild.transform(source, {
        loader,
        minify: true,
        target: 'es2020',
        legalComments: 'none'
    });
    writeFileSync(target, result.code);
    return [relative, source.length, result.code.length];
}

async function main() {
    // Ikon dibuat ulang dulu, supaya ikon baru yang dipakai di kode ikut masuk.
    execFileSync(process.execPath, [path.join(__dirname, 'build-icons.js')], { stdio: 'inherit' });

    // Halaman produk (/produk/...) dibuat ulang dari data toko. Kalau Supabase
    // tidak bisa dihubungi, deploy tetap lanjut dengan halaman produk yang lama.
    try {
        execFileSync(process.execPath, [path.join(__dirname, 'gen-product-pages.js')], { stdio: 'inherit' });
    } catch (err) {
        console.warn('Halaman produk dilewati:', err.message);
    }

    // Sitemap ikut dibuat ulang dari produk aktif agar tidak memuat URL 404.
    try {
        execFileSync(process.execPath, [path.join(__dirname, 'gen-sitemap.js')], { stdio: 'inherit' });
    } catch (err) {
        console.warn('Sitemap dilewati:', err.message);
    }

    rmSync(out, { recursive: true, force: true });
    mkdirSync(out, { recursive: true });

    for (const entry of readdirSync(root)) {
        if (shouldSkip(entry)) continue;
        cpSync(path.join(root, entry), path.join(out, entry), { recursive: true });
    }

    const sizes = [];
    for (const file of MINIFY) {
        sizes.push(await minifyFile(file));
    }

    console.log(await mergeStyles());

    // Nama fungsi tingkat atas dipakai sebagai nama aksi di atribut data-act.
    // Periksa beberapa contoh supaya minifier tidak pernah memendekkannya.
    const appJs = readFileSync(path.join(out, 'js/app.js'), 'utf8');
    const mustKeep = ['switchPage', 'openModal', 'closeModal', 'submitPoSlotBooking'];
    const lost = mustKeep.filter((name) => !appJs.includes(name));
    if (lost.length > 0) {
        console.error(`Nama aksi hilang setelah minify: ${lost.join(', ')}`);
        process.exit(1);
    }

    execFileSync(process.execPath, [path.join(__dirname, 'stamp-assets.js'), `--root=${out}`], { stdio: 'inherit' });

    sizes.forEach(([file, before, after]) => {
        const saving = Math.round((1 - after / before) * 100);
        console.log(`${file}: ${Math.round(before / 1024)} KB -> ${Math.round(after / 1024)} KB (-${saving}%)`);
    });
    console.log(`Folder siap: ${out}`);
}

main().catch((err) => {
    console.error(err);
    process.exit(1);
});
