// Endpoint analitik ramah privasi PICIQUW (Vercel, Node 18+).
//
// Tidak memakai cookie, tidak menyimpan IP mentah, dan tidak menerima data
// pribadi (nomor invoice, email, nomor HP, nama). Yang disimpan hanya nama
// event, path halaman, metadata kecil yang sudah dibersihkan, dan hash sesi
// harian untuk menghitung jumlah pengunjung unik.
//
// Environment Variables di Vercel:
//   SUPABASE_SERVICE_ROLE_KEY
//   ANALYTICS_SALT (opsional, untuk hash sesi)
//
// Frontend memanggil POST /api/analytics dengan badan:
//   { event: string, path: string, meta: object }

const { createHash } = require('node:crypto');

const SUPABASE_URL = String(process.env.SUPABASE_URL || 'https://xljplqzbbvrvrsvruhvg.supabase.co').replace(/\/+$/, '');
const SERVICE_KEY = String(process.env.SUPABASE_SERVICE_ROLE_KEY || '');
const SALT = String(process.env.ANALYTICS_SALT || 'piciquw-analytics-v1');
const DEFAULT_ORIGINS = [
    'https://piciquw-website2-main.vercel.app',
    'https://piciquw.com',
    'https://www.piciquw.com',
    'https://lokcdown5214.github.io'
];

const ALLOWED_EVENTS = new Set([
    'page_view',
    'product_view',
    'add_to_cart',
    'begin_checkout',
    'order_created',
    'proof_uploaded',
    'search_no_result',
    'feature_use',
    'web_vital'
]);

const META_KEYS = new Set([
    'page', 'product_id', 'query', 'items_count', 'feature', 'metric', 'value',
    'device', 'connection', 'load_ms', 'route', 'source', 'label',
    'utm_source', 'utm_medium', 'utm_campaign', 'utm_content', 'utm_term', 'referrer'
]);

const hits = new Map();

function sanitizeText(value, max) {
    return String(value || '')
        .replace(/[\w.+-]+@[\w-]+\.[\w.-]+/g, '[email]')
        .replace(/\bPCQ-[A-Z0-9-]{4,}\b/gi, '[kode]')
        .replace(/\+?\d[\d\s-]{8,}\d/g, '[nomor]')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, max);
}

function sanitizePath(value) {
    const raw = '/' + String(value || '').replace(/^\/+/, '');
    return raw
        .replace(/[?#].*$/, '')
        .split('/')
        .map((part) => sanitizeText(decodeURIComponentSafe(part), 60).replace(/[^A-Za-z0-9/_\-.[\] ]/g, '-'))
        .join('/')
        .replace(/-{2,}/g, '-')
        .slice(0, 160) || '/';
}

function decodeURIComponentSafe(value) {
    try { return decodeURIComponent(value); } catch (err) { return value; }
}

function sanitizeMeta(meta) {
    if (!meta || typeof meta !== 'object' || Array.isArray(meta)) return {};
    const out = {};
    Object.keys(meta).slice(0, 12).forEach((key) => {
        if (!META_KEYS.has(key)) return;
        const value = meta[key];
        if (typeof value === 'number' && Number.isFinite(value)) out[key] = Math.round(value * 100) / 100;
        else if (typeof value === 'boolean') out[key] = value;
        else if (typeof value === 'string') out[key] = sanitizeText(value, (key === 'query' || key.startsWith('utm_')) ? 80 : 160);
    });
    return out;
}

function clientIp(req) {
    const forwarded = req.headers['x-vercel-forwarded-for'] || req.headers['x-real-ip'] || req.headers['x-forwarded-for'] || '';
    return String(forwarded).split(',')[0].trim() || (req.socket && req.socket.remoteAddress) || 'unknown';
}

function allow(ipHash) {
    const now = Date.now();
    const windowMs = 60000;
    const list = (hits.get(ipHash) || []).filter((t) => now - t < windowMs);
    if (list.length >= 120) return false;
    list.push(now);
    hits.set(ipHash, list);
    if (hits.size > 800) {
        for (const [key, value] of hits) {
            if (!value.length || now - value[value.length - 1] > windowMs) hits.delete(key);
        }
    }
    return true;
}

function applyCors(req, res) {
    const allowed = String(process.env.ALLOWED_ORIGINS || DEFAULT_ORIGINS.join(','))
        .split(',')
        .map((item) => item.trim())
        .filter(Boolean);
    const origin = String(req.headers.origin || '');
    const host = String(req.headers['x-forwarded-host'] || req.headers.host || '')
        .split(',')[0].trim();
    const sameHost = host ? `${req.headers['x-forwarded-proto'] === 'http' ? 'http' : 'https'}://${host}` : '';
    // Wajib Origin terdaftar atau same-host. Permintaan tanpa Origin ditolak
    // supaya bot tidak bisa mengisi data analitik langsung.
    const ok = Boolean(origin) && (allowed.includes(origin) || (sameHost && origin === sameHost));

    res.setHeader('Access-Control-Allow-Origin', ok && origin ? origin : 'null');
    res.setHeader('Vary', 'Origin');
    res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
    res.setHeader('Access-Control-Max-Age', '86400');
    return ok;
}

async function allowRate(ipHash) {
    const rateKey = createHash('sha256').update(SALT + ':analytics-rate:' + ipHash).digest('hex');
    try {
        const response = await fetch(`${SUPABASE_URL}/rest/v1/rpc/ai_rate_limit_hit`, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                apikey: SERVICE_KEY,
                Authorization: 'Bearer ' + SERVICE_KEY
            },
            body: JSON.stringify({
                p_key_hash: rateKey,
                p_limit: 120,
                p_window_seconds: 60
            })
        });
        if (response.ok) {
            const data = await response.json();
            const row = Array.isArray(data) ? data[0] : data;
            if (row && typeof row.allowed === 'boolean') return row.allowed;
        }
        console.error('Pembatas analitik database gagal:', response.status);
    } catch (err) {
        console.error('Pembatas analitik database error:', err && err.message);
    }
    return allow(ipHash);
}

async function readBody(req) {
    if (req.body && typeof req.body === 'object') return req.body;
    if (typeof req.body === 'string') {
        try { return JSON.parse(req.body); } catch (err) { return null; }
    }
    return new Promise((resolve) => {
        let raw = '';
        req.on('data', (chunk) => {
            raw += chunk;
            if (raw.length > 8000) {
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

module.exports = async (req, res) => {
    if (!applyCors(req, res)) {
        res.status(403).json({ error: 'Asal permintaan tidak diizinkan.' });
        return;
    }

    if (req.method === 'OPTIONS') {
        res.status(204).end();
        return;
    }

    if (req.method !== 'POST') {
        res.setHeader('Allow', 'POST, OPTIONS');
        res.status(405).json({ error: 'Pakai POST.' });
        return;
    }

    if (!SERVICE_KEY) {
        res.status(204).end();
        return;
    }

    const ip = clientIp(req);
    const ipHash = createHash('sha256').update(SALT + ':ip:' + ip).digest('hex');
    if (!(await allowRate(ipHash))) {
        res.status(204).end();
        return;
    }

    const body = await readBody(req);
    const event = String(body && body.event || '').trim();
    if (!ALLOWED_EVENTS.has(event)) {
        res.status(400).json({ error: 'Event tidak dikenal.' });
        return;
    }

    const path = sanitizePath(body && body.path);
    const meta = sanitizeMeta(body && body.meta);

    // Hash sesi harian: tidak bisa dipakai melacak orang antar hari.
    const day = new Date().toISOString().slice(0, 10);
    const ua = String(req.headers['user-agent'] || '').slice(0, 200);
    const sessionHash = createHash('sha256').update(SALT + ':' + day + ':' + ipHash + ':' + ua).digest('hex').slice(0, 32);

    try {
        const response = await fetch(`${SUPABASE_URL}/rest/v1/analytics_events`, {
            method: 'POST',
            headers: {
                apikey: SERVICE_KEY,
                Authorization: 'Bearer ' + SERVICE_KEY,
                'Content-Type': 'application/json',
                Prefer: 'return=minimal'
            },
            body: JSON.stringify([{ event, path, meta, session_hash: sessionHash }])
        });
        if (!response.ok) console.error('Simpan analitik gagal:', response.status);
    } catch (err) {
        // Analitik tidak boleh mengganggu pengalaman pengguna.
        console.error('Analitik error:', err && err.message);
    }

    res.status(204).end();
};
