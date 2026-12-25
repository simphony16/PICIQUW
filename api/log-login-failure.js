// Endpoint catat login gagal untuk Vercel (Node 18 ke atas).
//
// Anon tidak lagi bisa memanggil RPC log_login_failure langsung. Endpoint ini
// membatasi percobaan per IP di server, lalu mencatat lewat service role.
//
// Environment Variables di Vercel:
//   SUPABASE_SERVICE_ROLE_KEY (wajib)
// Opsional:
//   LOGIN_FAILURE_RATE_LIMIT  jumlah catatan per 15 menit per IP, bawaan 20.
//
// Frontend memanggil POST /api/log-login-failure dengan badan:
//   { email: string, reason: string }

const { createHash } = require('node:crypto');

const SUPABASE_URL = String(process.env.SUPABASE_URL || 'https://xljplqzbbvrvrsvruhvg.supabase.co').replace(/\/+$/, '');
const SERVICE_KEY = String(process.env.SUPABASE_SERVICE_ROLE_KEY || '');
const SALT = String(process.env.LOGIN_FAILURE_SALT || 'piciquw-login-failure-v1');
const RATE_LIMIT = Math.max(1, Number(process.env.LOGIN_FAILURE_RATE_LIMIT || 20));
const RATE_WINDOW_SECONDS = 15 * 60;
const DEFAULT_ORIGINS = [
    'https://piciquw-website2-main.vercel.app',
    'https://piciquw.com',
    'https://www.piciquw.com',
    'https://lokcdown5214.github.io'
];

const hits = new Map();

function clientIp(req) {
    const forwarded = req.headers['x-vercel-forwarded-for']
        || req.headers['x-real-ip']
        || req.headers['x-forwarded-for']
        || '';
    return String(forwarded).split(',')[0].trim()
        || (req.socket && req.socket.remoteAddress)
        || 'unknown';
}

function applyOrigin(req, res) {
    const allowed = String(process.env.ALLOWED_ORIGINS || DEFAULT_ORIGINS.join(','))
        .split(',')
        .map((item) => item.trim())
        .filter(Boolean);
    const origin = String(req.headers.origin || '');
    const host = String(req.headers['x-forwarded-host'] || req.headers.host || '')
        .split(',')[0].trim();
    const proto = String(req.headers['x-forwarded-proto'] || '')
        .split(',')[0].trim()
        || (/^(localhost|127\.)/i.test(host) ? 'http' : 'https');
    const sameHost = host ? `${proto}://${host}` : '';
    const ok = Boolean(origin) && (allowed.includes(origin) || (sameHost && origin === sameHost));

    res.setHeader('Access-Control-Allow-Origin', ok && origin ? origin : 'null');
    res.setHeader('Vary', 'Origin');
    res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
    res.setHeader('Access-Control-Max-Age', '86400');
    return ok;
}

function allowMemory(keyHash) {
    const now = Date.now();
    const span = RATE_WINDOW_SECONDS * 1000;
    const list = (hits.get(keyHash) || []).filter((time) => now - time < span);
    if (list.length >= RATE_LIMIT) {
        hits.set(keyHash, list);
        return false;
    }
    list.push(now);
    hits.set(keyHash, list);
    if (hits.size > 500) {
        for (const [key, value] of hits) {
            if (!value.length || now - value[value.length - 1] > span) hits.delete(key);
        }
    }
    return true;
}

async function allowRate(ipHash) {
    const rateKey = createHash('sha256').update(SALT + ':rate:' + ipHash).digest('hex');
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
                p_limit: RATE_LIMIT,
                p_window_seconds: RATE_WINDOW_SECONDS
            })
        });
        if (response.ok) {
            const data = await response.json();
            const row = Array.isArray(data) ? data[0] : data;
            if (row && typeof row.allowed === 'boolean') return row.allowed;
        }
        console.error('Pembatas login gagal database gagal:', response.status);
    } catch (err) {
        console.error('Pembatas login gagal database error:', err && err.message);
    }
    return allowMemory(rateKey);
}

async function readJson(req) {
    if (req.body && typeof req.body === 'object') return req.body;
    if (typeof req.body === 'string') {
        try { return JSON.parse(req.body); } catch (err) { return null; }
    }
    return new Promise((resolve) => {
        let raw = '';
        req.on('data', (chunk) => {
            raw += chunk;
            if (raw.length > 4000) {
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
    if (!applyOrigin(req, res)) {
        res.status(403).json({ ok: false, error: 'Asal permintaan tidak diizinkan.' });
        return;
    }

    if (req.method === 'OPTIONS') {
        res.status(204).end();
        return;
    }

    if (req.method !== 'POST') {
        res.setHeader('Allow', 'POST, OPTIONS');
        res.status(405).json({ ok: false, error: 'Pakai POST.' });
        return;
    }

    if (!SERVICE_KEY) {
        res.status(204).end();
        return;
    }

    const ip = clientIp(req);
    const ipHash = createHash('sha256').update(SALT + ':ip:' + ip).digest('hex');
    if (!(await allowRate(ipHash))) {
        res.status(429).json({ ok: false, error: 'Terlalu banyak percobaan. Coba lagi nanti.' });
        return;
    }

    const body = await readJson(req);
    const email = String(body && body.email || '').trim().slice(0, 160);
    const reason = String(body && body.reason || '').trim().slice(0, 120);
    if (!email) {
        res.status(204).end();
        return;
    }

    try {
        const response = await fetch(`${SUPABASE_URL}/rest/v1/rpc/log_login_failure`, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                apikey: SERVICE_KEY,
                Authorization: 'Bearer ' + SERVICE_KEY,
                'x-forwarded-for': ip,
                'x-real-ip': ip
            },
            body: JSON.stringify({ p_email: email, p_reason: reason })
        });
        if (!response.ok) console.error('Simpan login gagal:', response.status);
    } catch (err) {
        console.error('Simpan login gagal error:', err && err.message);
    }

    res.status(204).end();
};
