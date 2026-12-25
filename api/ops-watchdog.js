// Watchdog operasional PICIQUW (Vercel, Node 18+).
// Dipanggil Supabase Cron tiap 5 menit. Mengecek heartbeat cron dan email failed,
// lalu mengirim alert ke Telegram admin bila perlu.
//
// Header wajib: x-telegram-cron-secret (sama dengan TELEGRAM_CRON_SECRET).

const { timingSafeEqual } = require('node:crypto');
const { runOpsWatchdog } = require('./_ops-core');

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
        const result = await runOpsWatchdog();
        return res.status(200).json(result);
    } catch (err) {
        console.error('Watchdog ops gagal:', err && err.message);
        return res.status(500).json({ ok: false, error: err && err.message ? err.message : 'Gagal menjalankan watchdog.' });
    }
};
