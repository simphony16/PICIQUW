// Pemroses notifikasi web push PICIQUW (outbox -> perangkat customer/admin).
//
// Pesan disimpan di tabel public.push_outbox oleh trigger database, lalu
// dikirim bertahap oleh cron (api/telegram-cron.js) memakai web-push.
//
// Environment Variables di Vercel:
//   SUPABASE_SERVICE_ROLE_KEY (sudah ada)
//   VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY (pasangan kunci dari `bun run push:keys`)
//   VAPID_SUBJECT opsional, default mailto:jcehyungf@gmail.com

let webpushPromise = null;

async function getWebpush() {
    if (!webpushPromise) {
        webpushPromise = import('web-push').then((mod) => {
            const wp = mod && typeof mod.sendNotification === 'function'
                ? mod
                : (mod && mod.default ? mod.default : mod);
            if (!wp || typeof wp.sendNotification !== 'function') {
                throw new Error('Modul web-push tidak tersedia.');
            }
            return wp;
        });
    }
    return webpushPromise;
}

const SUPABASE_URL = String(process.env.SUPABASE_URL || 'https://xljplqzbbvrvrsvruhvg.supabase.co').replace(/\/+$/, '');
const SERVICE_KEY = String(process.env.SUPABASE_SERVICE_ROLE_KEY || '');
const VAPID_PUBLIC_KEY = String(process.env.VAPID_PUBLIC_KEY || '').trim();
const VAPID_PRIVATE_KEY = String(process.env.VAPID_PRIVATE_KEY || '').trim();
const VAPID_SUBJECT = String(process.env.VAPID_SUBJECT || 'mailto:jcehyungf@gmail.com').trim();
const MAX_PER_RUN = 20;

function serviceHeaders(extra) {
    return Object.assign({
        apikey: SERVICE_KEY,
        Authorization: 'Bearer ' + SERVICE_KEY,
        'Content-Type': 'application/json'
    }, extra || {});
}

async function db(path, options = {}) {
    const response = await fetch(`${SUPABASE_URL}/rest/v1/${path}`, {
        method: options.method || 'GET',
        headers: serviceHeaders(options.headers),
        body: options.body ? JSON.stringify(options.body) : undefined
    });
    if (!response.ok) {
        const detail = await response.text().catch(() => '');
        throw new Error(`Supabase ${response.status}: ${detail.slice(0, 200)}`);
    }
    if (response.status === 204) return null;
    const text = await response.text();
    return text ? JSON.parse(text) : null;
}

async function markOutbox(row, patch) {
    await db(`push_outbox?id=eq.${row.id}`, {
        method: 'PATCH',
        headers: { Prefer: 'return=minimal' },
        body: patch
    }).catch(() => null);
}

async function markDevice(sub, patch) {
    await db(`push_subscriptions?id=eq.${encodeURIComponent(sub.id)}`, {
        method: 'PATCH',
        headers: { Prefer: 'return=minimal' },
        body: patch
    }).catch(() => null);
}

async function processPushOutbox() {
    if (!SERVICE_KEY) return { skipped: 'service key belum ada' };
    if (!VAPID_PUBLIC_KEY || !VAPID_PRIVATE_KEY) return { skipped: 'VAPID_PUBLIC_KEY / VAPID_PRIVATE_KEY belum diset' };

    try {
        const webpush = await getWebpush();
        webpush.setVapidDetails(VAPID_SUBJECT, VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY);

        const rows = await db(`push_outbox?status=eq.pending&order=created_at.asc&limit=${MAX_PER_RUN}`);
        if (!Array.isArray(rows) || rows.length === 0) return { sent: 0, failed: 0, skipped: 0 };

        let sent = 0;
        let failed = 0;
        let skipped = 0;

        for (const row of rows) {
            const attempts = Number(row.attempts || 0) + 1;
            try {
                const subs = await db(`push_subscriptions?select=id,endpoint,p256dh,auth&user_id=eq.${encodeURIComponent(row.user_id)}`);
                if (!Array.isArray(subs) || subs.length === 0) {
                    skipped += 1;
                    await markOutbox(row, {
                        status: 'skipped',
                        attempts,
                        last_error: 'Tidak ada perangkat berlangganan untuk akun ini.'
                    });
                    continue;
                }

                const payload = JSON.stringify({
                    title: row.title || 'PICIQUW',
                    body: row.body || '',
                    url: row.url || '/'
                });

                let delivered = 0;
                let errors = 0;
                const stale = [];
                const sentAt = new Date().toISOString();

                for (const sub of subs) {
                    try {
                        await webpush.sendNotification(
                            { endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } },
                            payload,
                            { TTL: 3600, urgency: 'normal' }
                        );
                        delivered += 1;
                        await markDevice(sub, {
                            last_status: 'sent',
                            last_error: '',
                            last_sent_at: sentAt
                        });
                    } catch (err) {
                        if (err?.statusCode === 404 || err?.statusCode === 410) {
                            stale.push(sub.id);
                        } else {
                            errors += 1;
                            console.warn('Gagal kirim push ke satu perangkat:', err?.statusCode || err?.message);
                            await markDevice(sub, {
                                last_status: 'failed',
                                last_error: String(err?.statusCode
                                    ? `HTTP ${err.statusCode}: ${err?.message || ''}`
                                    : (err?.message || 'gagal')).slice(0, 300),
                                last_sent_at: sentAt
                            });
                        }
                    }
                }

                if (stale.length > 0) {
                    const list = stale.map(id => `"${id}"`).join(',');
                    await db(`push_subscriptions?id=in.(${list})`, { method: 'DELETE' }).catch(() => null);
                }

                if (delivered > 0) {
                    sent += 1;
                    await markOutbox(row, {
                        status: 'sent',
                        attempts,
                        last_error: '',
                        sent_at: new Date().toISOString()
                    });
                } else {
                    failed += 1;
                    await markOutbox(row, {
                        status: attempts >= 5 ? 'failed' : 'pending',
                        attempts,
                        last_error: errors > 0 ? 'Semua perangkat gagal menerima notifikasi.' : 'Langganan perangkat sudah kedaluwarsa.'
                    });
                }
            } catch (err) {
                failed += 1;
                await markOutbox(row, {
                    status: attempts >= 5 ? 'failed' : 'pending',
                    attempts,
                    last_error: String(err && err.message || 'gagal').slice(0, 300)
                });
            }
        }

        return { sent, failed, skipped };
    } catch (err) {
        console.error('Push outbox error:', err && err.message);
        return { error: String(err && err.message || 'gagal') };
    }
}

module.exports = { processPushOutbox };
