// Pemroses email transaksional PICIQUW (outbox -> Resend).
//
// Email disimpan dulu di tabel public.email_outbox oleh trigger database,
// lalu dikirim bertahap oleh cron (api/telegram-cron.js) supaya tidak ada
// pengiriman email yang hilang saat admin/customer menutup halaman.
//
// Environment Variables di Vercel:
//   RESEND_API_KEY        wajib untuk mengirim email, ambil di https://resend.com/api-keys
//   EMAIL_FROM            opsional, contoh "PICIQUW <noreply@domainkamu.com>"
//   SUPABASE_SERVICE_ROLE_KEY (sudah ada)
//   SITE_URL              opsional, untuk tautan di email

const SUPABASE_URL = String(process.env.SUPABASE_URL || 'https://xljplqzbbvrvrsvruhvg.supabase.co').replace(/\/+$/, '');
const SERVICE_KEY = String(process.env.SUPABASE_SERVICE_ROLE_KEY || '');
const RESEND_KEY = String(process.env.RESEND_API_KEY || '').trim();
const EMAIL_FROM = String(process.env.EMAIL_FROM || 'PICIQUW <onboarding@resend.dev>').trim();
const SITE_URL = String(process.env.SITE_URL || 'https://piciquw-website2-main.vercel.app').replace(/\/+$/, '');
const MAX_PER_RUN = 20;

function serviceHeaders(extra) {
    return Object.assign({
        apikey: SERVICE_KEY,
        Authorization: 'Bearer ' + SERVICE_KEY,
        'Content-Type': 'application/json'
    }, extra || {});
}

async function sendViaResend(row) {
    const body = String(row.body || '').replace(/Situs PICIQUW/g, `Situs PICIQUW (${SITE_URL})`);
    const response = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: {
            Authorization: 'Bearer ' + RESEND_KEY,
            'Content-Type': 'application/json'
        },
        body: JSON.stringify({
            from: EMAIL_FROM,
            to: [row.recipient],
            subject: row.subject || 'Kabar PICIQUW',
            text: body
        })
    });
    if (!response.ok) {
        const detail = await response.text().catch(() => '');
        throw new Error(`Resend ${response.status}: ${detail.slice(0, 200)}`);
    }
    return true;
}

async function processEmailOutbox() {
    if (!SERVICE_KEY) return { skipped: 'service key belum ada' };
    if (!RESEND_KEY) return { skipped: 'RESEND_API_KEY belum diset' };

    try {
        // Masukkan email berkala (pengingat, PO akan tutup, restock).
        await fetch(`${SUPABASE_URL}/rest/v1/rpc/enqueue_lifecycle_emails`, {
            method: 'POST',
            headers: serviceHeaders(),
            body: '{}'
        }).catch(() => null);

        const listRes = await fetch(
            `${SUPABASE_URL}/rest/v1/email_outbox?status=eq.pending&order=created_at.asc&limit=${MAX_PER_RUN}`,
            { headers: serviceHeaders() }
        );
        if (!listRes.ok) throw new Error('Gagal membaca outbox ' + listRes.status);
        const rows = await listRes.json();
        if (!Array.isArray(rows) || rows.length === 0) return { sent: 0, failed: 0 };

        let sent = 0;
        let failed = 0;

        for (const row of rows) {
            try {
                if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(String(row.recipient || ''))) throw new Error('Alamat email tidak valid.');
                await sendViaResend(row);
                await fetch(`${SUPABASE_URL}/rest/v1/email_outbox?id=eq.${row.id}`, {
                    method: 'PATCH',
                    headers: serviceHeaders({ Prefer: 'return=minimal' }),
                    body: JSON.stringify({ status: 'sent', sent_at: new Date().toISOString(), attempts: Number(row.attempts || 0) + 1 })
                });
                sent += 1;
            } catch (err) {
                failed += 1;
                const attempts = Number(row.attempts || 0) + 1;
                await fetch(`${SUPABASE_URL}/rest/v1/email_outbox?id=eq.${row.id}`, {
                    method: 'PATCH',
                    headers: serviceHeaders({ Prefer: 'return=minimal' }),
                    body: JSON.stringify({
                        status: attempts >= 5 ? 'failed' : 'pending',
                        attempts,
                        last_error: String(err && err.message || 'gagal').slice(0, 300)
                    })
                }).catch(() => null);
            }
        }

        return { sent, failed };
    } catch (err) {
        console.error('Email outbox error:', err && err.message);
        return { error: String(err && err.message || 'gagal') };
    }
}

module.exports = { processEmailOutbox };
