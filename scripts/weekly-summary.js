#!/usr/bin/env bun
/**
 * Ringkasan penjualan mingguan PICIQUW ke Telegram admin.
 *
 *   bun run summary:week
 *   bun run summary:week --dry-run
 *
 * Isinya untuk 7 hari terakhir:
 *  - jumlah pesanan masuk dan jumlah tagihan lunas
 *  - omzet dari tagihan yang lunas
 *  - produk yang paling sering muncul di pesanan
 *  - tagihan yang belum dibayar
 *
 * Opsi:
 *   --dry-run        tampilkan pesan tanpa mengirim
 *   --hours=168      ubah rentang laporan
 *
 * Sumber produk terlaris: teks items_desc pada tiap tagihan. Angka ini
 * perkiraan, bukan hasil hitung per SKU, karena pesanan ditulis manual.
 */

const baseUrl = (process.env.SUPABASE_URL || 'https://xljplqzbbvrvrsvruhvg.supabase.co').replace(/\/+$/, '');
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY || '';
const botToken = process.env.TELEGRAM_BOT_TOKEN || '';
const chatId = process.env.TELEGRAM_CHAT_ID || '';

const args = process.argv.slice(2);
const dryRun = args.includes('--dry-run');
const hoursArg = args.find((a) => a.startsWith('--hours='));
const hours = Math.max(24, Math.min(720, Number(hoursArg ? hoursArg.split('=')[1] : 168) || 168));

if (!serviceKey) {
    console.error('SUPABASE_SERVICE_ROLE_KEY belum diset (jangan disimpan di file proyek).');
    process.exit(1);
}

if (!dryRun && (!botToken || !chatId)) {
    console.error('TELEGRAM_BOT_TOKEN dan TELEGRAM_CHAT_ID belum diset. Tambahkan --dry-run untuk mencoba tanpa kirim.');
    process.exit(1);
}

const headers = { apikey: serviceKey, Authorization: `Bearer ${serviceKey}` };

function rupiah(value) {
    return 'Rp ' + new Intl.NumberFormat('id-ID').format(Math.round(Number(value) || 0));
}

function escapeHtml(text) {
    return String(text == null ? '' : text)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;');
}

async function rest(path) {
    const res = await fetch(`${baseUrl}/rest/v1/${path}`, { headers });
    if (!res.ok) {
        const body = (await res.text()).slice(0, 300);
        throw new Error(`gagal mengambil data (HTTP ${res.status}): ${body}`);
    }
    return res.json();
}

async function safeRest(path, fallback) {
    try {
        return await rest(path);
    } catch (err) {
        console.warn(`Lewati ${path.split('?')[0]}: ${err.message}`);
        return fallback;
    }
}

const since = new Date(Date.now() - hours * 3600 * 1000).toISOString();

const [invoices, products] = await Promise.all([
    safeRest(`invoices?select=invoice_code,customer_name,status,amount,paid_at_server,lunas_at,created_at,batch_info,items_desc&order=created_at.desc&limit=2000`, null),
    safeRest(`products?select=id,name,stock,is_active,sold_count`, [])
]);

if (!Array.isArray(invoices)) {
    console.error('Gagal membaca tabel invoices. Pastikan SUPABASE_SERVICE_ROLE_KEY benar dan supabase/setup.sql sudah dijalankan.');
    process.exit(1);
}

const sinceMs = new Date(since).getTime();
const inWindow = invoices.filter((inv) => new Date(inv.created_at).getTime() >= sinceMs);

const paidInWindow = invoices.filter((inv) => {
    if (inv.status !== 'Lunas') return false;
    const stamp = inv.paid_at_server || inv.lunas_at;
    if (!stamp) return false;
    const time = new Date(stamp).getTime();
    return Number.isFinite(time) && time >= sinceMs;
});

const revenue = paidInWindow.reduce((sum, inv) => sum + (Number(inv.amount) || 0), 0);
const unpaid = invoices.filter((inv) => inv.status === 'Belum Bayar');
const waiting = invoices.filter((inv) => inv.status === 'Menunggu Verifikasi');

// Produk terlaris: hitung berapa pesanan menyebut nama produk di items_desc.
const soldByName = new Map();
for (const product of products || []) {
    const name = String(product.name || '').trim();
    if (name.length < 4) continue;
    const needle = name.toLowerCase();
    let count = 0;
    for (const inv of inWindow) {
        if (String(inv.items_desc || '').toLowerCase().includes(needle)) count += 1;
    }
    if (count > 0) soldByName.set(name, count);
}

const topProducts = [...soldByName.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 5);

const weekLabel = `${hours} jam terakhir (${new Date(since).toLocaleDateString('id-ID', { timeZone: 'Asia/Jakarta' })} sampai sekarang)`;

const lines = [];
lines.push('🧾 <b>Ringkasan Penjualan Mingguan</b>');
lines.push(`<i>${escapeHtml(weekLabel)}</i>`);
lines.push('');
lines.push(`🛍️ Pesanan masuk: <b>${inWindow.length}</b>`);
lines.push(`✅ Tagihan lunas: <b>${paidInWindow.length}</b>`);
lines.push(`💰 Omzet lunas: <b>${rupiah(revenue)}</b>`);
lines.push(`💳 Belum dibayar: <b>${unpaid.length}</b> • ⏳ Menunggu verifikasi: <b>${waiting.length}</b>`);

if (inWindow.length > 0) {
    const average = Math.round(revenue / Math.max(1, paidInWindow.length));
    lines.push(`📊 Rata-rata per tagihan lunas: <b>${rupiah(average)}</b>`);
}

lines.push('');
if (topProducts.length === 0) {
    lines.push('🏆 Produk terlaris: belum ada nama produk yang cocok di teks pesanan minggu ini.');
} else {
    lines.push('🏆 <b>Produk paling sering dipesan:</b>');
    topProducts.forEach(([name, count], index) => {
        lines.push(`${index + 1}. ${escapeHtml(name)} — ${count} pesanan`);
    });
    lines.push('<i>Dihitung dari teks pesanan di tagihan.</i>');
}

if (unpaid.length > 0) {
    lines.push('');
    lines.push('⏰ <b>Belum dibayar (terbaru):</b>');
    for (const inv of unpaid.slice(0, 5)) {
        lines.push(`• ${escapeHtml(inv.invoice_code)} — ${rupiah(inv.amount)}`);
    }
    if (unpaid.length > 5) lines.push(`… dan ${unpaid.length - 5} lainnya`);
}

const text = lines.join('\n');

if (dryRun) {
    console.log(text.replace(/<[^>]+>/g, ''));
    process.exit(0);
}

const res = await fetch(`https://api.telegram.org/bot${botToken}/sendMessage`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ chat_id: chatId, text, parse_mode: 'HTML', disable_web_page_preview: true })
});

if (!res.ok) {
    const body = (await res.text()).slice(0, 300);
    console.error(`Gagal mengirim ringkasan mingguan (HTTP ${res.status}): ${body}`);
    process.exit(1);
}

console.log('Ringkasan mingguan terkirim ke Telegram.');
