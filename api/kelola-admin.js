// Endpoint undangan admin untuk Vercel (Node 18 ke atas).
//
// Hanya owner jcehyungf@gmail.com yang boleh memanggil endpoint ini. Token
// login pemanggil dicek ke Supabase Auth, lalu emailnya dicocokkan dengan
// OWNER_EMAIL. Kunci service role hanya ada di server, tidak pernah dikirim ke
// browser.
//
// Environment Variables di Vercel (Settings > Environment Variables):
//   SUPABASE_SERVICE_ROLE_KEY  wajib, ambil di Supabase > Settings > API
// Opsional:
//   SITE_URL                   alamat situs untuk link undangan
//
// Frontend memanggil POST /api/kelola-admin dengan badan:
//   { action: 'invite', email: string, role: 'admin' | 'admin_girl' | 'admin_boy' | 'packer' }

const SUPABASE_URL = String(process.env.SUPABASE_URL || 'https://xljplqzbbvrvrsvruhvg.supabase.co').replace(/\/+$/, '');
const SUPABASE_ANON_KEY = String(process.env.SUPABASE_ANON_KEY || 'sb_publishable_K4zkLYLPzIrilJbc0UjqUg_s02vKbvG');
const SERVICE_KEY = String(process.env.SUPABASE_SERVICE_ROLE_KEY || '');
const OWNER_EMAIL = 'jcehyungf@gmail.com';
const SITE_URL = String(process.env.SITE_URL || 'https://piciquw-website2-main.vercel.app').replace(/\/+$/, '');
const EMAIL_PATTERN = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

function send(res, status, body) {
    res.status(status).json(body);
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

function readTokenClaims(token) {
    const part = String(token || '').split('.')[1];
    if (!part) return null;
    try {
        const padded = part.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(part.length / 4) * 4, '=');
        return JSON.parse(Buffer.from(padded, 'base64').toString('utf8'));
    } catch (err) {
        return null;
    }
}

async function getOwnerFromToken(req) {
    const header = String(req.headers.authorization || '');
    const token = header.replace(/^Bearer\s+/i, '').trim();
    if (!token) return { error: 'Sesi login tidak ditemukan. Muat ulang halaman lalu coba lagi.', status: 401 };

    const response = await fetch(SUPABASE_URL + '/auth/v1/user', {
        headers: { apikey: SUPABASE_ANON_KEY, Authorization: 'Bearer ' + token }
    });
    if (!response.ok) return { error: 'Sesi login sudah kedaluwarsa. Masuk ulang lalu coba lagi.', status: 401 };

    let user = null;
    try { user = await response.json(); } catch (err) { user = null; }
    const email = String(user && user.email || '').trim().toLowerCase();
    if (email !== OWNER_EMAIL) {
        return { error: 'Hanya owner yang bisa menambah atau mengubah admin.', status: 403 };
    }

    // Token harus sudah naik ke aal2 (kode authenticator sudah diverifikasi).
    const claims = readTokenClaims(token);
    if (!claims || String(claims.aal || '') !== 'aal2' || String(claims.sub || '') !== String(user && user.id || '')) {
        return { error: 'Verifikasi 2FA wajib aktif sebelum mengubah admin. Keluar lalu masuk lagi dengan kode authenticator.', status: 403 };
    }
    return { email };
}

function serviceHeaders(extra) {
    return Object.assign({
        apikey: SERVICE_KEY,
        Authorization: 'Bearer ' + SERVICE_KEY,
        'Content-Type': 'application/json'
    }, extra || {});
}

async function insertAdmin(email, role) {
    const response = await fetch(SUPABASE_URL + '/rest/v1/admins', {
        method: 'POST',
        headers: serviceHeaders({ Prefer: 'return=minimal' }),
        body: JSON.stringify([{ email, role }])
    });
    if (response.ok) return { ok: true };
    let data = null;
    try { data = await response.json(); } catch (err) { data = null; }
    if (response.status === 409 || (data && data.code === '23505')) {
        return { ok: false, duplicate: true };
    }
    const detail = String(data && (data.message || data.details || data.hint) || '');
    return { ok: false, error: detail || ('Gagal menyimpan admin (' + response.status + ').') };
}

async function sendInvite(email) {
    const redirectTo = SITE_URL + '/?type=invite';
    const response = await fetch(
        SUPABASE_URL + '/auth/v1/invite?redirect_to=' + encodeURIComponent(redirectTo),
        {
            method: 'POST',
            headers: serviceHeaders(),
            body: JSON.stringify({ email, data: { full_name: email.split('@')[0] } })
        }
    );
    let data = null;
    try { data = await response.json(); } catch (err) { data = null; }
    if (response.ok) return { ok: true, invited: true };

    const code = String(data && (data.error_code || data.code) || '');
    const message = String(data && (data.msg || data.message || data.error_description) || '');
    if (response.status === 422 || /email_exists|already.*registered|already been registered/i.test(message + ' ' + code)) {
        return { ok: true, invited: false, existing: true };
    }
    return { ok: false, error: message || ('Email undangan gagal dikirim (' + response.status + ').') };
}

module.exports = async (req, res) => {
    if (req.method !== 'POST') {
        res.setHeader('Allow', 'POST');
        return send(res, 405, { error: 'Metode tidak didukung.' });
    }

    if (!SERVICE_KEY) {
        return send(res, 503, {
            error: 'Layanan undangan belum diatur. Pasang SUPABASE_SERVICE_ROLE_KEY di Environment Variables Vercel.'
        });
    }

    const owner = await getOwnerFromToken(req);
    if (owner.error) return send(res, owner.status, { error: owner.error });

    const body = await readJson(req);
    if (!body || typeof body !== 'object') return send(res, 400, { error: 'Data permintaan tidak valid.' });

    if (body.action !== 'invite') return send(res, 400, { error: 'Aksi tidak dikenal.' });

    const email = String(body.email || '').trim().toLowerCase();
    const role = ['packer', 'admin_girl', 'admin_boy'].includes(body.role) ? body.role : 'admin';
    if (!EMAIL_PATTERN.test(email)) return send(res, 400, { error: 'Format email tidak valid.' });
    if (email === OWNER_EMAIL) return send(res, 400, { error: 'Akun owner sudah ada dan tidak perlu ditambahkan.' });

    const insert = await insertAdmin(email, role);
    if (!insert.ok && insert.duplicate) {
        return send(res, 409, { error: 'Email itu sudah menjadi admin.' });
    }
    if (!insert.ok) {
        return send(res, 500, { error: 'Gagal menambah admin: ' + insert.error });
    }

    const invite = await sendInvite(email);
    if (!invite.ok) {
        return send(res, 200, {
            ok: true,
            invited: false,
            message: 'Admin ditambahkan, tetapi email undangan gagal dikirim: ' + invite.error
        });
    }

    if (invite.existing) {
        return send(res, 200, {
            ok: true,
            invited: false,
            existing: true,
            message: 'Email sudah punya akun. Akun langsung ditambahkan sebagai admin; minta dia masuk atau pakai Lupa password.'
        });
    }

    return send(res, 200, {
        ok: true,
        invited: true,
        message: 'Admin ditambahkan. Undangan sudah dikirim ke email untuk membuat password.'
    });
};
