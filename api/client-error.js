// Menerima laporan error JavaScript dari browser lalu menuliskannya ke log Vercel.
// Tidak menyimpan data pribadi: hanya pesan, lokasi error, dan path halaman.
const hits = new Map();
const DEFAULT_ORIGINS = [
    'https://piciquw-website2-main.vercel.app',
    'https://piciquw.com',
    'https://www.piciquw.com',
    'https://lokcdown5214.github.io'
];
const WINDOW_MS = 60 * 1000;
const MAX_PER_WINDOW = 30;

function clientIp(req) {
    const forwarded = req.headers['x-vercel-forwarded-for']
        || req.headers['x-real-ip']
        || req.headers['x-forwarded-for']
        || '';
    return String(forwarded).split(',')[0].trim() || 'unknown';
}

function originAllowed(req) {
    const origin = String(req.headers.origin || '');
    if (!origin) return false;
    const allowedOrigins = String(process.env.ALLOWED_ORIGINS || DEFAULT_ORIGINS.join(','))
        .split(',')
        .map((item) => item.trim())
        .filter(Boolean);
    const host = String(req.headers['x-forwarded-host'] || req.headers.host || '')
        .split(',')[0].trim();
    const sameHost = host ? `${req.headers['x-forwarded-proto'] === 'http' ? 'http' : 'https'}://${host}` : '';
    return allowedOrigins.includes(origin) || (Boolean(sameHost) && origin === sameHost);
}

function allowed(ip) {
    const now = Date.now();
    const list = (hits.get(ip) || []).filter((time) => now - time < WINDOW_MS);
    if (list.length >= MAX_PER_WINDOW) {
        hits.set(ip, list);
        return false;
    }
    list.push(now);
    hits.set(ip, list);
    if (hits.size > 500) {
        for (const [key, times] of hits) {
            if (!times.length || now - times[times.length - 1] > WINDOW_MS) hits.delete(key);
        }
    }
    return true;
}

function readBody(req) {
    if (req.body && typeof req.body === 'object') return req.body;
    if (typeof req.body === 'string') {
        try { return JSON.parse(req.body); } catch (err) { return null; }
    }
    return null;
}

module.exports = async function handler(req, res) {
    res.setHeader('Cache-Control', 'no-store');
    if (req.method !== 'POST') {
        res.setHeader('Allow', 'POST');
        return res.status(405).json({ ok: false });
    }

    res.setHeader('Vary', 'Origin');
    if (!originAllowed(req)) return res.status(403).json({ ok: false, error: 'Asal permintaan tidak diizinkan.' });

    if (!allowed(clientIp(req))) return res.status(204).end();

    const body = readBody(req);
    if (!body || typeof body !== 'object') return res.status(400).json({ ok: false });

    const message = String(body.message || '').trim().slice(0, 500);
    if (!message) return res.status(400).json({ ok: false });

    console.error('[client-error]', JSON.stringify({
        message,
        source: String(body.source || '').slice(0, 120),
        line: Number(body.line) || 0,
        column: Number(body.column) || 0,
        page: String(body.page || '').slice(0, 200),
        stack: String(body.stack || '').slice(0, 1000)
    }));

    return res.status(204).end();
};
