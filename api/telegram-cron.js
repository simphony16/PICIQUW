// Pemicu siklus bot Telegram PICIQUW dari Supabase Cron (pg_cron + pg_net).
// Endpoint ini mengirim notifikasi perubahan pesanan, bukti bayar, kanal PO,
// keamanan admin, pengingat pembayaran, dan ringkasan harian/mingguan.
//
// Environment Variables di Vercel:
//   SUPABASE_SERVICE_ROLE_KEY
//   TELEGRAM_BOT_TOKEN
//   TELEGRAM_CHAT_ID
//   TELEGRAM_CRON_SECRET
// Opsional:
//   TELEGRAM_TRACK_BOT_TOKEN, TELEGRAM_TRACK_BOT_USERNAME,
//   TELEGRAM_CUSTOMER_CHAT_ID, SITE_URL

const { timingSafeEqual } = require('node:crypto');
const { runCloudCron } = require('./_telegram-core');
const { processEmailOutbox } = require('./_email-core');
const { processPushOutbox } = require('./_push-core');
const { processBroadcasts, recordCronHeartbeat } = require('./_ops-core');
const { runRetensi } = require('./_retensi-core');

async function processStockpileReminders() {
    const serviceKey = String(process.env.SUPABASE_SERVICE_ROLE_KEY || '');
    if (!serviceKey) return { skipped: 'service key belum ada' };
    const base = String(process.env.SUPABASE_URL || 'https://xljplqzbbvrvrsvruhvg.supabase.co').replace(/\/+$/, '');
    const response = await fetch(`${base}/rest/v1/rpc/process_stockpile_reminders`, {
        method: 'POST',
        headers: { apikey: serviceKey, Authorization: 'Bearer ' + serviceKey, 'Content-Type': 'application/json' },
        body: '{}'
    });
    if (!response.ok) {
        const detail = await response.text().catch(() => '');
        throw new Error('RPC process_stockpile_reminders ' + response.status + ': ' + detail.slice(0, 160));
    }
    const text = await response.text();
    return { processed: text ? Number(JSON.parse(text)) || 0 : 0 };
}

function sameSecret(a, b) {
    const left = Buffer.from(String(a || ''));
    const right = Buffer.from(String(b || ''));
    return left.length > 0 && left.length === right.length && timingSafeEqual(left, right);
}

module.exports = async (req, res) => {
    if (req.method !== 'POST') {
        res.setHeader('Allow', 'POST');
        return res.status(405).json({ ok: false, error: 'Pakai POST.' });
    }

    const expected = String(process.env.TELEGRAM_CRON_SECRET || '');
    if (!expected) {
        return res.status(503).json({ ok: false, error: 'TELEGRAM_CRON_SECRET belum diset.' });
    }

    const received = String(req.headers['x-telegram-cron-secret'] || '');
    if (!sameSecret(received, expected)) {
        return res.status(401).json({ ok: false, error: 'Secret cron tidak cocok.' });
    }

    try {
        let broadcast = null;
        try { broadcast = await processBroadcasts(); } catch (bErr) { broadcast = { processed: 0, error: String(bErr && bErr.message || 'gagal') }; }
        const result = await runCloudCron();
        let email = null;
        try { email = await processEmailOutbox(); } catch (mailErr) { email = { error: String(mailErr && mailErr.message || 'gagal') }; }
        let push = null;
        try { push = await processPushOutbox(); } catch (pushErr) { push = { error: String(pushErr && pushErr.message || 'gagal') }; }
        let reminders = null;
        try { reminders = await processStockpileReminders(); } catch (rErr) { reminders = { error: String(rErr && rErr.message || 'gagal') }; }
        let retensi = null;
        try { retensi = await runRetensi(); } catch (retErr) { retensi = { error: String(retErr && retErr.message || 'gagal') }; }
        await recordCronHeartbeat({ ok: true, detail: { ...result, broadcast, email, push, reminders, retensi } });
        return res.status(200).json({ ok: true, ...result, broadcast, email, push, reminders, retensi });
    } catch (err) {
        console.error('Cron bot Telegram gagal:', err && err.message);
        await recordCronHeartbeat({ ok: false, error: err && err.message ? err.message : 'Gagal menjalankan bot.' });
        return res.status(500).json({ ok: false, error: err && err.message ? err.message : 'Gagal menjalankan bot.' });
    }
};
