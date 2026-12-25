// Endpoint kirim kabar Telegram langsung untuk satu tagihan (Vercel, Node 18+).
//
// Dipanggil admin dari browser setelah menyimpan perubahan tagihan supaya
// customer langsung dapat kabar status bayar, status kirim, atau resi.
// Token login pemanggil dicek ke Supabase Auth lalu is_admin() (wajib MFA).
//
// Environment Variables di Vercel:
//   SUPABASE_SERVICE_ROLE_KEY  wajib (dipakai _telegram-core.js)
//   TELEGRAM_BOT_TOKEN / TELEGRAM_TRACK_BOT_TOKEN  wajib
//
// Frontend memanggil POST /api/notify-order dengan badan:
//   { invoice_code: string }

const SUPABASE_URL = String(process.env.SUPABASE_URL || 'https://xljplqzbbvrvrsvruhvg.supabase.co').replace(/\/+$/, '');
const SUPABASE_ANON_KEY = String(process.env.SUPABASE_ANON_KEY || 'sb_publishable_K4zkLYLPzIrilJbc0UjqUg_s02vKbvG');
const { notifyInvoiceNow } = require('./_telegram-core');
const { processPushOutbox } = require('./_push-core');

async function readJson(req) {
    if (req.body && typeof req.body === 'object') return req.body;
    if (typeof req.body === 'string') {
        try { return JSON.parse(req.body); } catch (err) { return null; }
    }
    return new Promise((resolve) => {
        let raw = '';
        req.on('data', (chunk) => {
            raw += chunk;
            if (raw.length > 10000) {
                req.destroy();
                resolve(null);
            }
        });
        req.on('end', () => {
            try { resolve(raw ? JSON.parse(raw) : null); } catch (err) { resolve(null); }
        });
        req.on('error', () => resolve(null));
    });
}

async function getAdminFromToken(req) {
    const header = String(req.headers.authorization || '');
    const token = header.replace(/^Bearer\s+/i, '').trim();
    if (!token) return { error: 'Sesi login tidak ditemukan. Muat ulang halaman lalu coba lagi.', status: 401 };

    const userRes = await fetch(SUPABASE_URL + '/auth/v1/user', {
        headers: { apikey: SUPABASE_ANON_KEY, Authorization: 'Bearer ' + token }
    });
    if (!userRes.ok) return { error: 'Sesi login sudah kedaluwarsa. Masuk ulang lalu coba lagi.', status: 401 };

    const adminRes = await fetch(SUPABASE_URL + '/rest/v1/rpc/is_admin', {
        method: 'POST',
        headers: {
            apikey: SUPABASE_ANON_KEY,
            Authorization: 'Bearer ' + token,
            'Content-Type': 'application/json'
        },
        body: '{}'
    });
    let isAdmin = false;
    try { isAdmin = await adminRes.json(); } catch (err) { isAdmin = false; }
    if (!adminRes.ok || isAdmin !== true) {
        return { error: 'Hanya admin dengan verifikasi 2FA yang bisa mengirim kabar pesanan.', status: 403 };
    }
    return { ok: true };
}

module.exports = async (req, res) => {
    if (req.method !== 'POST') {
        res.setHeader('Allow', 'POST');
        return res.status(405).json({ ok: false, error: 'Pakai POST.' });
    }

    try {
        const admin = await getAdminFromToken(req);
        if (!admin.ok) return res.status(admin.status).json({ ok: false, error: admin.error });

        const body = await readJson(req);
        const code = String(body && body.invoice_code || '').trim().toUpperCase();
        if (!/^[A-Z0-9][A-Z0-9-]{2,40}$/.test(code)) {
            return res.status(400).json({ ok: false, error: 'Kode tagihan tidak valid.' });
        }

        const sent = await notifyInvoiceNow(code);
        let push = null;
        try { push = await processPushOutbox(); } catch (pushErr) { push = { error: String(pushErr && pushErr.message || 'gagal') }; }
        return res.status(200).json({ ok: true, sent, push });
    } catch (err) {
        console.error('Notif Telegram langsung gagal:', err && err.message);
        return res.status(500).json({ ok: false, error: 'Gagal mengirim kabar Telegram.' });
    }
};
