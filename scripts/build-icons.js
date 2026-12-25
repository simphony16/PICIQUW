// Bangun ulang js/vendor/lucide.min.js hanya dengan ikon yang dipakai situs.
//
//   bun run build:icons
//
// Lucide versi penuh berisi lebih dari 2.400 ikon. Situs hanya memakai sekitar
// 100, jadi versi penuh membuang lebih dari 100 KB data setelah gzip. Skrip ini
// mengumpulkan nama ikon dari index.html dan js/*.js, lalu membundel ikon itu
// saja dengan nama global `lucide` yang sama seperti versi penuh.
const { readFileSync, writeFileSync } = require('fs');
const path = require('path');
const esbuild = require('esbuild');
const { icons } = require('lucide');

const root = path.join(__dirname, '..');
const OUT = path.join(root, 'js/vendor/lucide.min.js');
const SOURCES = ['index.html', 'js/app.js', 'js/app-admin.js', 'js/chat.js', 'js/content.js', 'js/logo.js'];

const pascal = (name) => name.split('-').map((part) => part.charAt(0).toUpperCase() + part.slice(1)).join('');
// Disc3 -> disc-3, CheckCircle2 -> check-circle-2, ArrowLeft -> arrow-left.
const kebab = (name) => name
    .replace(/([a-z0-9])([A-Z])/g, '$1-$2')
    .replace(/([A-Z])([A-Z][a-z])/g, '$1-$2')
    .replace(/([a-zA-Z])(\d+)/g, '$1-$2')
    .toLowerCase();

// Peta nama kebab ke nama ekspor Lucide.
const byKebab = new Map();
Object.keys(icons).forEach((key) => byKebab.set(kebab(key), key));

const used = new Set();
const unknown = new Set();

SOURCES.forEach((file) => {
    const text = readFileSync(path.join(root, file), 'utf8');

    // Nama yang jelas dipakai sebagai ikon.
    for (const match of text.matchAll(/data-lucide="([a-z0-9-]+)"/g)) used.add(match[1]);

    // Nama yang ditulis sebagai string lalu dipakai lewat variabel, misalnya
    // `${soldOut ? 'ban' : 'shopping-bag'}` atau `icon: 'receipt'`.
    for (const match of text.matchAll(/['"`]([a-z][a-z0-9]*(?:-[a-z0-9]+)+)['"`]/g)) {
        if (byKebab.has(match[1])) used.add(match[1]);
    }
    for (const match of text.matchAll(/['"`](x|check|ban|lock|star|heart|image|search|clock|send|copy|link|home|package|receipt|settings|user|bell|timer|printer|truck|info|plus|minus|trash|edit|eye|menu)['"`]/g)) {
        if (byKebab.has(match[1])) used.add(match[1]);
    }
});

const names = [...used].sort();
names.forEach((name) => {
    if (!byKebab.has(name)) unknown.add(name);
});

if (unknown.size > 0) {
    console.error(`Nama ikon tidak ada di Lucide: ${[...unknown].sort().join(', ')}`);
    process.exit(1);
}

// Tiap ikon diimpor dengan namanya sendiri. Kalau seluruh peta `icons` yang
// diimpor, esbuild tidak bisa membuang ikon yang tidak dipakai.
const keys = names.map((name) => byKebab.get(name));
const importList = keys.join(', ');
const objectList = keys.map((key) => `    ${key},`).join('\n');
const entry = `import { createIcons as render, ${importList} } from 'lucide';
const used = {
${objectList}
};
window.lucide = {
    icons: used,
    createIcons: (options = {}) => render({ ...options, icons: used })
};
`;

esbuild.buildSync({
    stdin: { contents: entry, resolveDir: root, loader: 'js' },
    bundle: true,
    minify: true,
    format: 'iife',
    target: 'es2020',
    outfile: OUT,
    legalComments: 'none'
});

const size = readFileSync(OUT).length;
console.log(`${names.length} ikon dipakai: ${names.join(', ')}`);
console.log(`js/vendor/lucide.min.js: ${Math.round(size / 1024)} KB`);
