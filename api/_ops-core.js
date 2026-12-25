// Pusat operasional PICIQUW: heartbeat cron, watchdog Telegram, dan proses broadcast.
// Dipakai oleh api/telegram-cron.js dan api/ops-watchdog.js.

const SUPABASE_URL = String(process.env.SUPABASE_URL || 'https://xljplqzbbvrvrsvruhvg.supabase.co').replace(/\/+$/, '');
const SERVICE_KEY = String(process.env.SUPABASE_SERVICE_ROLE_KEY || '');
const TELEGRAM_BOT_TOKEN = String(process.env.TELEGRAM_BOT_TOKEN || '');
const TELEGRAM_CHAT_ID = String(process.env.TELEGRAM_CHAT_ID || '');
const HEARTBEAT_ID = 'telegram-cron';
const STALE_MS = 15 * 60 * 1000;
const ALERT_COOLDOWN_MS = 24 * 60 * 60 * 1000;

function serviceHeaders(extra) {
    return Object.assign({
        apikey: SERVICE_KEY,
        Authorization: 'Bearer ' + SERVICE_KEY,
        'Content-Type': 'application/json'
    }, extra || {});
}

async function db(path, options = {}) {
    if (!SERVICE_KEY) throw new Error('SUPABASE_SERVICE_ROLE_KEY belum diset.');
    const res = await fetch(`${SUPABASE_URL}/rest/v1/${path}`, {
        method: options.method || 'GET',
        headers: serviceHeaders(Object.assign({ Prefer: 'return=representation' }, options.headers || {})),
        body: options.body === undefined ? undefined : JSON.stringify(options.body)
    });
    if (!res.ok) {
        const detail = await res.text().catch(() => '');
        throw new Error(`Supabase ${res.status}: ${detail.slice(0, 200)}`);
    }
    const text = await res.text();
    return text ? JSON.parse(text) : null;
}

async function rpc(name, args) {
    if (!SERVICE_KEY) throw new Error('SUPABASE_SERVICE_ROLE_KEY belum diset.');
    const res = await fetch(`${SUPABASE_URL}/rest/v1/rpc/${name}`, {
        method: 'POST',
        headers: serviceHeaders(),
        body: JSON.stringify(args || {})
    });
    if (!res.ok) {
        const detail = await res.text().catch(() => '');
        throw new Error(`RPC ${name} ${res.status}: ${detail.slice(0, 200)}`);
    }
    const text = await res.text();
    return text ? JSON.parse(text) : null;
}

async function getHeartbeat() {
    if (!SERVICE_KEY) return null;
    try {
        const rows = await db(`cron_heartbeat?id=eq.${HEARTBEAT_ID}&select=*&limit=1`);
        return Array.isArray(rows) && rows[0] ? rows[0] : null;
    } catch (err) {
        return null;
    }
}

async function getFailedEmails() {
    if (!SERVICE_KEY) return [];
    try {
        const rows = await db('email_outbox?status=eq.failed&select=id,recipient,subject,last_error&order=created_at.desc&limit=50');
        return Array.isArray(rows) ? rows : [];
    } catch (err) {
        return [];
    }
}

async function sendTelegramAlert(text) {
    if (!TELEGRAM_BOT_TOKEN || !TELEGRAM_CHAT_ID) return { sent: false, skipped: 'token atau chat id belum ada' };
    try {
        const res = await fetch(`https://api.telegram.org/bot${TELEGRAM_BOT_TOKEN}/sendMessage`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ chat_id: TELEGRAM_CHAT_ID, text: String(text || '').slice(0, 3900) })
        });
        const data = await res.json().catch(() => ({}));
        return { sent: Boolean(res.ok && data.ok) };
    } catch (err) {
        return { sent: false, error: String(err && err.message || 'gagal') };
    }
}

// Kirim alert dengan jeda minimal 24 jam untuk jenis yang sama supaya tidak spam.
async function maybeAlert(kind, message) {
    if (!SERVICE_KEY) return { sent: false, skipped: 'service key belum ada' };
    const current = await getHeartbeat();
    const lastAt = current && current.last_alert_at ? new Date(current.last_alert_at).getTime() : 0;
    if (current && current.last_alert_kind === kind && lastAt && Date.now() - lastAt < ALERT_COOLDOWN_MS) {
        return { sent: false, skipped: 'cooldown' };
    }
    const result = await sendTelegramAlert(message);
    if (result.sent) {
        await db(`cron_heartbeat?id=eq.${HEARTBEAT_ID}`, {
            method: 'PATCH',
            headers: { Prefer: 'return=minimal' },
            body: { last_alert_at: new Date().toISOString(), last_alert_kind: kind, updated_at: new Date().toISOString() }
        }).catch(() => null);
    }
    return result;
}

async function recordCronHeartbeat(payload = {}) {
    if (!SERVICE_KEY) return;
    const previous = await getHeartbeat();
    const now = new Date();
    const lastRun = previous && previous.last_run ? new Date(previous.last_run) : null;
    const gapMs = lastRun && Number.isFinite(lastRun.getTime()) ? now.getTime() - lastRun.getTime() : 0;

    try {
        await db(`cron_heartbeat?on_conflict=id`, {
            method: 'POST',
            headers: { Prefer: 'resolution=merge-duplicates,return=minimal' },
            body: [{
                id: HEARTBEAT_ID,
                last_run: now.toISOString(),
                last_status: payload.ok === false ? 'error' : 'ok',
                last_error: String(payload.error || '').slice(0, 300),
                detail: payload.detail && typeof payload.detail === 'object' ? payload.detail : {},
                updated_at: now.toISOString()
            }]
        });
    } catch (err) {
        console.warn('Gagal menyimpan heartbeat cron:', err && err.message);
        return;
    }

    if (gapMs > STALE_MS) {
        const minutes = Math.round(gapMs / 60000);
        await maybeAlert('cron_gap', `PICIQUW Ops: cron sempat mati sekitar ${minutes} menit dan baru aktif lagi pada ${now.toLocaleString('id-ID', { timeZone: 'Asia/Jakarta' })}.`);
    }

    const failed = await getFailedEmails();
    if (failed.length > 0) {
        const sample = failed.slice(0, 5).map(row => `- ${row.recipient || '-'}: ${row.subject || '(tanpa subjek)'}`).join('\n');
        await maybeAlert('email_failed', `PICIQUW Ops: ada ${failed.length >= 50 ? '50+' : failed.length} email berstatus failed di email_outbox.\n${sample}\n\nBuka Panel Admin > Ops Center untuk kirim ulang.`);
    }
}

async function processBroadcasts() {
    if (!SERVICE_KEY) return { skipped: 'service key belum ada' };
    try {
        const processed = await rpc('process_broadcast_campaigns', {});
        return { processed: Number(processed) || 0 };
    } catch (err) {
        return { processed: 0, error: String(err && err.message || 'gagal') };
    }
}

async function runOpsWatchdog() {
    if (!SERVICE_KEY) return { ok: false, skipped: 'service key belum ada' };
    const beat = await getHeartbeat();
    const alerts = [];
    const now = Date.now();
    const lastRun = beat && beat.last_run ? new Date(beat.last_run).getTime() : 0;

    if (!lastRun) {
        const res = await maybeAlert('cron_stale', 'PICIQUW Ops: heartbeat cron belum pernah tercatat. Periksa jadwal Supabase Cron dan endpoint /api/telegram-cron.');
        alerts.push({ kind: 'cron_stale', ...res });
    } else if (now - lastRun > STALE_MS) {
        const minutes = Math.round((now - lastRun) / 60000);
        const res = await maybeAlert('cron_stale', `PICIQUW Ops: cron terakhir jalan ${minutes} menit lalu (lebih dari 15 menit). Periksa Supabase Cron, secret, dan endpoint /api/telegram-cron.`);
        alerts.push({ kind: 'cron_stale', minutes, ...res });
    }

    const failed = await getFailedEmails();
    if (failed.length > 0) {
        const sample = failed.slice(0, 5).map(row => `- ${row.recipient || '-'}: ${row.subject || '(tanpa subjek)'}`).join('\n');
        const res = await maybeAlert('email_failed', `PICIQUW Ops: ada ${failed.length >= 50 ? '50+' : failed.length} email failed di email_outbox.\n${sample}\n\nBuka Panel Admin > Ops Center untuk kirim ulang.`);
        alerts.push({ kind: 'email_failed', count: failed.length, ...res });
    }

    return {
        ok: true,
        heartbeat: beat ? { last_run: beat.last_run, last_status: beat.last_status } : null,
        stale: !lastRun || now - lastRun > STALE_MS,
        failed_emails: failed.length,
        alerts
    };
}

module.exports = {
    getHeartbeat,
    recordCronHeartbeat,
    processBroadcasts,
    runOpsWatchdog,
    maybeAlert,
    sendTelegramAlert
};
