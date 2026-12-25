// Pemeriksaan ringan sebelum push. Dijalankan lewat "bun run check",
// dan otomatis di GitHub Actions setiap push/PR.
const { spawnSync } = require('child_process');
const { readFileSync, existsSync } = require('fs');
const os = require('os');
const path = require('path');

const root = path.join(__dirname, '..');
const failures = [];

function pass(message) {
    console.log(`✓ ${message}`);
}

function fail(message) {
    console.error(`✗ ${message}`);
    failures.push(message);
}

// 1. Bundle browser: menangkap syntax error dan referensi yang hilang.
['js/app.js', 'js/app-admin.js', 'js/chat.js'].forEach((entry, index) => {
    const bundle = spawnSync(
        process.execPath,
        ['build', entry, '--target=browser', '--outfile=' + path.join(os.tmpdir(), `piciquw-check-${index}.js`)],
        { cwd: root, encoding: 'utf8' }
    );
    if (bundle.status === 0) pass(`${entry} bisa di-bundle`);
    else fail(`build ${entry} gagal:\n${bundle.stderr || bundle.stdout}`);
});

// 2. Kurung kurawal CSS seimbang (tanda file terpotong saat edit).
const css = readFileSync(path.join(root, 'css/style.css'), 'utf8');
const open = (css.match(/{/g) || []).length;
const close = (css.match(/}/g) || []).length;
if (open === close) pass(`css/style.css seimbang (${open} blok)`);
else fail(`css/style.css tidak seimbang: ${open} "{" vs ${close} "}"`);

// 3. Setiap script/link lokal di index.html menunjuk file yang benar-benar ada.
const html = readFileSync(path.join(root, 'index.html'), 'utf8');
const localRefs = [...html.matchAll(/(?:src|href)="((?:js|css)\/[^"?]+)(?:\?[^"]*)?"/g)].map((m) => m[1]);
const missing = [...new Set(localRefs)].filter((file) => !existsSync(path.join(root, file)));
if (missing.length === 0) pass(`semua referensi lokal index.html ada (${new Set(localRefs).size} file)`);
else fail(`file tidak ditemukan: ${missing.join(', ')}`);

// 4. Tidak ada handler inline: CSP hanya mengizinkan script dari 'self' dan CDN,
//    jadi on*="..." akan diam saja di browser dan tombolnya mati.
const inlineHandler = /\son(?:click|change|input|submit|load|error)=/;
const handlerFiles = ['index.html', 'js/app.js', 'js/app-admin.js'].filter((file) => inlineHandler.test(readFileSync(path.join(root, file), 'utf8')));
if (handlerFiles.length === 0) pass('tidak ada handler inline (aman untuk CSP ketat)');
else fail(`masih ada handler inline di: ${handlerFiles.join(', ')} — pakai data-act`);

// 5. Nomor versi aset dan CACHE_NAME sinkron dengan isi file.
const stamp = spawnSync(process.execPath, ['run', 'scripts/stamp-assets.js', '--check'], { cwd: root, encoding: 'utf8' });
if (stamp.status === 0) pass('versi aset & cache service worker sinkron');
else fail((stamp.stderr || stamp.stdout).trim() || 'versi aset belum sinkron');

// 6. Baris yang dimulai dengan "async" tetapi bukan async function/arrow adalah
//    salah tulis. Sintaksnya sah, jadi bundling lolos, tetapi browser berhenti
//    dengan "async is not defined" dan seluruh isi situs tidak muncul.
const strayAsync = ['js/app.js', 'js/app-admin.js', 'js/chat.js'].flatMap((file) => {
    const rows = readFileSync(path.join(root, file), 'utf8').split('\n');
    return rows
        .map((line, index) => ({ line, index }))
        .filter(({ line }) => /^\s*async\b(?!\s+(?:function\b|\w+\s*=>|\())/.test(line))
        .map(({ index }) => `${file}:${index + 1}`);
});
if (strayAsync.length === 0) pass('tidak ada kata "async" yang berdiri sendiri');
else fail(`kata "async" berdiri sendiri di: ${strayAsync.join(', ')}`);

// 7. Kontrak penting: avatar customer, endpoint AI, dan URL sitemap.
const profileSql = readFileSync(path.join(root, 'supabase/keamanan-data.sql'), 'utf8');
const guardMatch = profileSql.match(/create or replace function public\.guard_profile_customer_columns\(\)[\s\S]*?\$\$;/i);
if (guardMatch && /'avatar_url'/.test(guardMatch[0])) pass('trigger profil mengizinkan avatar_url');
else fail('guard_profile_customer_columns di supabase/keamanan-data.sql belum mengizinkan avatar_url');

const config = readFileSync(path.join(root, 'js/config.js'), 'utf8');
const siteUrl = (config.match(/const\s+SITE_URL\s*=\s*["']([^"']+)["']/) || [])[1] || '';
const aiEndpoint = (config.match(/const\s+CS_AI_ENDPOINT\s*=\s*["']([^"']+)["']/) || [])[1] || '';
try {
    if (new URL(aiEndpoint).origin === new URL(siteUrl).origin) pass('endpoint AI memakai origin situs');
    else fail(`CS_AI_ENDPOINT (${aiEndpoint}) berbeda origin dengan SITE_URL (${siteUrl})`);
} catch (err) {
    fail('SITE_URL atau CS_AI_ENDPOINT bukan URL yang valid');
}

const sitemap = readFileSync(path.join(root, 'sitemap.xml'), 'utf8');
if (/[?&]page=/.test(sitemap)) fail('sitemap.xml masih memakai URL ?page=');
else pass('sitemap.xml memakai rute bersih');

const robots = readFileSync(path.join(root, 'robots.txt'), 'utf8');
if (/Disallow:\s*\/profil\b/.test(robots)) pass('robots.txt menutup halaman profil');
else fail('robots.txt belum menutup /profil');

const expirySql = readFileSync(path.join(root, 'supabase/batal-otomatis-24jam.sql'), 'utf8');
const expiryFn = expirySql.match(/create or replace function public\.block_expired_payment\(\)[\s\S]*?\$\$;/i);
if (expiryFn && /is_admin\(\)/.test(expiryFn[0])) pass('trigger batas bayar mengizinkan admin mengubah status');
else fail('block_expired_payment di supabase/batal-otomatis-24jam.sql belum mengizinkan admin');

const tgCore = readFileSync(path.join(root, 'api/_telegram-core.js'), 'utf8');
const deliverFn = tgCore.match(/async function deliverInvoiceUpdate\([\s\S]*?\n\}/);
const notifyNowFn = tgCore.match(/async function notifyInvoiceNow\([\s\S]*?\n\}/);
const changesFn = tgCore.match(/async function notifyChanges\([\s\S]*?\n\}/);
if (deliverFn && notifyNowFn && changesFn
    && /if \(!res \|\| !res\.ok\)/.test(deliverFn[0])
    && /deliverInvoiceUpdate\(state, cfg, link, inv\)/.test(changesFn[0])
    && /deliverInvoiceUpdate\(state, cfg, link, inv\)/.test(notifyNowFn[0])) pass('notifikasi customer menunggu kirim ulang kalau gagal');
else fail('notifikasi customer di api/_telegram-core.js bisa memajukan snapshot walau kirim gagal');

if (failures.length > 0) {
    console.error(`\n${failures.length} pemeriksaan gagal.`);
    process.exit(1);
}

console.log('\nSemua pemeriksaan lolos.');
