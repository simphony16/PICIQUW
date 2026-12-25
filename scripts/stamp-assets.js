// Penomoran versi aset otomatis.
//
//   bun run stamp          tulis ulang ?v= di index.html, js/asset-versions.js,
//                          dan CACHE_NAME di sw.js sesuai isi file saat ini
//   bun run stamp --check  hanya memeriksa, exit 1 kalau belum sinkron
//
// Sebelumnya angka versi dinaikkan manual, sehingga mudah terjadi "HTML baru
// dengan JS lama" (persis yang bikin tombol diam setelah deploy).
const { createHash } = require('crypto');
const { existsSync, readFileSync, writeFileSync } = require('fs');
const path = require('path');

// --root=<folder> dipakai scripts/build-deploy.js untuk menomori aset di folder
// hasil build, bukan folder sumber.
const rootArg = process.argv.find((arg) => arg.startsWith('--root='));
const root = rootArg ? path.resolve(rootArg.slice('--root='.length)) : path.join(__dirname, '..');
const read = (file) => readFileSync(path.join(root, file), 'utf8');
// File hasil generate bisa belum ada saat pertama kali dijalankan.
const readIfExists = (file) => (existsSync(path.join(root, file)) ? read(file) : '');
const sha = (text) => createHash('sha256').update(text).digest('hex').slice(0, 8);

// Aset yang dipakai langsung dari index.html.
const VERSIONED = [
    // Gabungan tailwind.css + style.css, dibuat scripts/build-deploy.js.
    'css/site.css',
    'css/tailwind.css',
    'css/style.css',
    'js/config.js',
    'js/logo.js',
    'js/content.js',
    'js/analytics.js',
    'js/app.js',
    // Pustaka pihak ketiga ikut dinomori: lucide dibangun ulang saat ikon
    // berubah, dan cache 1 tahun tidak boleh menyajikan versi lama.
    'js/vendor/lucide.min.js',
    'js/vendor/supabase-js.min.js',
    'js/vendor/purify.min.js'
];

// Modul yang dimuat dinamis oleh app.js: versinya dibaca dari peta versi.
const DYNAMIC = ['js/app-admin.js', 'js/chat.js'];

const VERSIONS_FILE = 'js/asset-versions.js';

function versionsFileContent(versions) {
    const entries = Object.keys(versions).map((file) => `    '${file}': '${versions[file]}'`).join(',\n');
    return `// Dibuat otomatis oleh scripts/stamp-assets.js — jangan diedit manual.\nwindow.ASSET_VERSIONS = {\n${entries}\n};\n`;
}

function escapeRegExp(text) {
    return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

// Hitung isi file yang seharusnya, tanpa menyentuh disk dulu.
function expected() {
    const versions = {};
    [...VERSIONED, ...DYNAMIC].forEach((file) => {
        if (!existsSync(path.join(root, file))) return;
        versions[file] = sha(readFileSync(path.join(root, file)));
    });

    const versionsContent = versionsFileContent(versions);
    const versionsHash = sha(versionsContent);

    let html = read('index.html');
    [...VERSIONED, VERSIONS_FILE].forEach((file) => {
        const version = file === VERSIONS_FILE ? versionsHash : versions[file];
        const pattern = new RegExp(`(${escapeRegExp(file)})\\?v=[A-Za-z0-9]+`, 'g');
        html = html.replace(pattern, `$1?v=${version}`);
    });

    // Cache service worker ikut berubah kalau ada aset atau HTML yang berubah,
    // jadi pengguna tidak tertahan di versi lama.
    const cacheName = `piciquw-${sha(versionsContent + html)}`;
    const sw = read('sw.js').replace(/const CACHE_NAME = '[^']*';/, `const CACHE_NAME = '${cacheName}';`);

    return { versionsContent, html, sw };
}

const next = expected();
const stale = [
    [VERSIONS_FILE, next.versionsContent],
    ['index.html', next.html],
    ['sw.js', next.sw]
].filter(([file, content]) => readIfExists(file) !== content).map(([file]) => file);

if (process.argv.includes('--check')) {
    if (stale.length > 0) {
        console.error(`Versi aset belum sinkron: ${stale.join(', ')}. Jalankan "bun run stamp".`);
        process.exit(1);
    }
    console.log('Versi aset sinkron.');
    process.exit(0);
}

writeFileSync(path.join(root, VERSIONS_FILE), next.versionsContent);
writeFileSync(path.join(root, 'index.html'), next.html);
writeFileSync(path.join(root, 'sw.js'), next.sw);
console.log(stale.length > 0 ? `Versi aset diperbarui: ${stale.join(', ')}.` : 'Versi aset sudah sinkron.');
