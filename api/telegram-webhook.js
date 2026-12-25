// Webhook Telegram PICIQUW untuk Vercel (Node 18 ke atas).
// Telegram mengirim pesan masuk ke endpoint ini. Tidak perlu laptop menyala.
//
// Environment Variables di Vercel:
//   SUPABASE_SERVICE_ROLE_KEY
//   TELEGRAM_BOT_TOKEN
//   TELEGRAM_CHAT_ID
//   TELEGRAM_WEBHOOK_SECRET
// Opsional:
//   TELEGRAM_TRACK_BOT_TOKEN, TELEGRAM_TRACK_BOT_USERNAME,
//   TELEGRAM_CUSTOMER_CHAT_ID, SITE_URL

const { timingSafeEqual } = require('node:crypto');
const { handleWebhookUpdate } = require('./_telegram-core');

function readJson(req) {
    if (req.body && typeof req.body === 'object') return Promise.resolve(req.body);
    if (typeof req.body === 'string') {
        try { return Promise.resolve(JSON.parse(req.body)); } catch (err) { return Promise.resolve(null); }
    }
    return new Promise((resolve) => {
        let raw = '';
        req.on('data', (chunk) => {
            raw += chunk;
            if (raw.length > 100000) {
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

    const expected = String(process.env.TELEGRAM_WEBHOOK_SECRET || '');
    if (!expected) {
        return res.status(503).json({ ok: false, error: 'TELEGRAM_WEBHOOK_SECRET belum diset.' });
    }

    const received = String(req.headers['x-telegram-bot-api-secret-token'] || '');
    if (!sameSecret(received, expected)) {
        return res.status(401).json({ ok: false, error: 'Secret token tidak cocok.' });
    }

    const body = await readJson(req);
    if (!body || typeof body !== 'object') {
        return res.status(400).json({ ok: false, error: 'Data update tidak valid.' });
    }

    const botToken = String(process.env.TELEGRAM_BOT_TOKEN || '');
    const trackToken = String(process.env.TELEGRAM_TRACK_BOT_TOKEN || '');
    const trackEnabled = Boolean(trackToken && trackToken !== botToken);
    const url = new URL(req.url || '/', 'https://piciquw.local');
    const bot = String(url.searchParams.get('bot') || 'admin').toLowerCase();

    let token = botToken;
    let role = trackEnabled ? 'admin' : 'customer';
    if (bot === 'track' && trackEnabled) {
        token = trackToken;
        role = 'customer';
    } else if (bot === 'main' || !trackEnabled) {
        token = botToken;
        role = 'customer';
    }

    if (!token) {
        return res.status(503).json({ ok: false, error: 'Token bot belum diset.' });
    }

    try {
        const result = await handleWebhookUpdate(body, {
            token,
            role,
            trackUsername: String(process.env.TELEGRAM_TRACK_BOT_USERNAME || '').replace(/^@/, '')
        });
        return res.status(200).json({ ok: true, handled: Boolean(result && result.handled) });
    } catch (err) {
        console.error('Webhook Telegram gagal:', err && err.message);
        return res.status(500).json({ ok: false, error: 'Gagal memproses pesan.' });
    }
};
