// Logika bot Telegram PICIQUW untuk endpoint serverless Vercel.
// Dipakai oleh api/telegram-webhook.js (pesan masuk) dan api/telegram-cron.js
// (notifikasi berkala). Semua status disimpan di tabel telegram_bot_state.

const SUPABASE_URL = String(process.env.SUPABASE_URL || 'https://xljplqzbbvrvrsvruhvg.supabase.co').replace(/\/+$/, '');
const SERVICE_KEY = String(process.env.SUPABASE_SERVICE_ROLE_KEY || '');

function getConfig() {
    const botToken = String(process.env.TELEGRAM_BOT_TOKEN || '');
    const adminChatId = String(process.env.TELEGRAM_CHAT_ID || '');
    const customerChannelId = String(process.env.TELEGRAM_CUSTOMER_CHAT_ID || '');
    const trackToken = String(process.env.TELEGRAM_TRACK_BOT_TOKEN || '');
    const trackUsername = String(process.env.TELEGRAM_TRACK_BOT_USERNAME || '').replace(/^@/, '');
    const trackEnabled = Boolean(trackToken && trackToken !== botToken);
    const customerToken = trackEnabled ? trackToken : botToken;
    const siteUrl = String(process.env.SITE_URL || 'https://piciquw-website2-main.vercel.app').replace(/\/+$/, '');
    return {
        botToken,
        adminChatId,
        customerChannelId,
        trackToken,
        trackUsername,
        trackEnabled,
        customerToken,
        siteUrl
    };
}

function adminHeaders() {
    return { apikey: SERVICE_KEY, Authorization: 'Bearer ' + SERVICE_KEY };
}

async function db(path, options = {}) {
    if (!SERVICE_KEY) throw new Error('SUPABASE_SERVICE_ROLE_KEY belum diset.');
    const res = await fetch(`${SUPABASE_URL}/rest/v1/${path}`, {
        ...options,
        headers: {
            ...adminHeaders(),
            'Content-Type': 'application/json',
            Prefer: 'return=representation',
            ...(options.headers || {})
        }
    });
    if (!res.ok) {
        const body = (await res.text()).slice(0, 300);
        throw new Error(`database (HTTP ${res.status}): ${body}`);
    }
    const text = await res.text();
    return text ? JSON.parse(text) : [];
}

async function rpc(name, args) {
    const res = await fetch(`${SUPABASE_URL}/rest/v1/rpc/${name}`, {
        method: 'POST',
        headers: { ...adminHeaders(), 'Content-Type': 'application/json' },
        body: JSON.stringify(args || {})
    });
    if (!res.ok) {
        const body = (await res.text()).slice(0, 300);
        throw new Error(`rpc ${name} (HTTP ${res.status}): ${body}`);
    }
    const text = await res.text();
    return text ? JSON.parse(text) : null;
}

async function getState(key) {
    const rows = await db(`telegram_bot_state?key=eq.${encodeURIComponent(key)}&select=value&limit=1`);
    return Array.isArray(rows) && rows[0] ? rows[0].value : null;
}

async function setState(key, value) {
    await db('telegram_bot_state?on_conflict=key', {
        method: 'POST',
        headers: { Prefer: 'resolution=merge-duplicates,return=minimal' },
        body: JSON.stringify([{ key, value: value ?? {}, updated_at: new Date().toISOString() }])
    });
}

async function deleteState(key) {
    await db(`telegram_bot_state?key=eq.${encodeURIComponent(key)}`, {
        method: 'DELETE',
        headers: { Prefer: 'return=minimal' }
    });
}

async function api(method, payload, token) {
    for (let attempt = 0; attempt < 2; attempt += 1) {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 12000);
        try {
            const res = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(payload || {}),
                signal: controller.signal
            });
            clearTimeout(timer);
            const data = await res.json().catch(() => ({}));
            if (data.ok) return data;

            const retryAfter = Number(data.parameters && data.parameters.retry_after) || 0;
            if ((res.status === 429 || res.status >= 500) && attempt === 0) {
                await new Promise(resolve => setTimeout(resolve, Math.min(3000, retryAfter > 0 ? retryAfter * 1000 : 500)));
                continue;
            }
            console.warn(`Telegram ${method} gagal:`, data.description || res.status);
            return data;
        } catch (err) {
            clearTimeout(timer);
            if (attempt === 0) {
                await new Promise(resolve => setTimeout(resolve, 400));
                continue;
            }
            console.warn(`Telegram ${method} error:`, err.message || err);
            return { ok: false, description: err.message || 'jaringan error' };
        }
    }
    return { ok: false };
}

function rupiah(value) {
    return 'Rp ' + new Intl.NumberFormat('id-ID').format(Math.round(Number(value) || 0));
}

function escapeHtml(text) {
    return String(text == null ? '' : text)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;');
}

function jakartaTime(iso) {
    if (!iso) return '';
    return new Intl.DateTimeFormat('id-ID', {
        dateStyle: 'medium',
        timeStyle: 'short',
        timeZone: 'Asia/Jakarta'
    }).format(new Date(iso));
}

function normalizeContact(value) {
    return String(value || '').toLowerCase().replace(/[\s@.\-+]/g, '');
}

function statusLine(inv) {
    const bits = [`Status bayar: <b>${escapeHtml(inv.status || '-')}</b>`];
    if (inv.shipping_status) bits.push(`Pengiriman: <b>${escapeHtml(inv.shipping_status)}</b>`);
    if (inv.tracking_number) bits.push(`Resi: <code>${escapeHtml(inv.tracking_number)}</code>`);
    return bits.join('\n');
}

async function proofPhotoUrl(inv) {
    if (inv.proof_path) {
        const res = await fetch(`${SUPABASE_URL}/storage/v1/object/sign/piciquw-proofs/${inv.proof_path}`, {
            method: 'POST',
            headers: { ...adminHeaders(), 'Content-Type': 'application/json' },
            body: JSON.stringify({ expiresIn: 604800 })
        });
        const data = await res.json().catch(() => ({}));
        if (data.signedURL) return `${SUPABASE_URL}/storage/v1${data.signedURL}`;
        console.warn('Gagal membuat tautan bukti bayar:', data.message || res.status);
    }
    return inv.proof_url || '';
}

function invoiceSignature(inv) {
    return [inv && inv.status || '', inv && inv.shipping_status || '', inv && inv.tracking_number || ''].join('|');
}

// Catat status saat chat baru terhubung supaya perubahan yang terjadi
// sebelum siklus cron pertama tetap terkirim sebagai update.
async function seedSnapshot(chatId, inv) {
    if (!inv || !inv.invoice_code) return;
    try {
        const state = (await getState('notify')) || {};
        state.snapshots = state.snapshots || {};
        const key = `${chatId}:${inv.invoice_code}`;
        if (state.snapshots[key] === undefined) {
            state.snapshots[key] = invoiceSignature(inv);
            await setState('notify', state);
        }
    } catch (err) {
        console.warn('Gagal menyimpan snapshot Telegram:', err.message || err);
    }
}

async function handleClaimToken(chatId, tokenValue, username, token) {
    const clean = String(tokenValue || '').trim().toLowerCase();

    if (!/^[0-9a-f]{32}$/.test(clean)) {
        await api('sendMessage', {
            chat_id: chatId,
            parse_mode: 'HTML',
            text: 'Tautan tidak dikenali. Buka halaman tagihanmu, tekan tombol <b>Hubungkan Telegram</b>, lalu ulangi dari sana.'
        }, token);
        return;
    }

    try {
        const claims = await db(`telegram_claims?select=token,invoice_code,expires_at,used_at&token=eq.${encodeURIComponent(clean)}&limit=1`);
        const claim = claims[0];

        if (!claim || claim.used_at || new Date(claim.expires_at).getTime() < Date.now()) {
            await api('sendMessage', {
                chat_id: chatId,
                parse_mode: 'HTML',
                text: 'Tautan ini sudah kedaluwarsa atau sudah dipakai. Buka halaman tagihanmu, tekan <b>Hubungkan Telegram</b> lagi untuk tautan baru.'
            }, token);
            return;
        }

        const rows = await db(`invoices?select=invoice_code,customer_name,status,amount,shipping_status,tracking_number&invoice_code=eq.${encodeURIComponent(claim.invoice_code)}&limit=1`);
        const inv = rows[0];

        if (!inv) {
            await api('sendMessage', { chat_id: chatId, text: 'Tagihan untuk tautan ini sudah tidak ada. Hubungi admin lewat LINE ya.' }, token);
            return;
        }

        await db(`telegram_claims?token=eq.${encodeURIComponent(clean)}`, {
            method: 'PATCH',
            body: JSON.stringify({ used_at: new Date().toISOString() })
        });

        await db('telegram_links?on_conflict=chat_id', {
            method: 'POST',
            headers: { Prefer: 'resolution=merge-duplicates,return=representation' },
            body: JSON.stringify([{
                chat_id: chatId,
                username: String(username || '').slice(0, 60),
                scope: inv.invoice_code,
                is_active: true,
                last_seen_at: new Date().toISOString()
            }])
        });

        await seedSnapshot(chatId, inv);

        await api('sendMessage', {
            chat_id: chatId,
            parse_mode: 'HTML',
            text: `Siap! Kabar untuk pesanan <b>${escapeHtml(inv.invoice_code)}</b> akan dikirim ke chat ini.\n\n${statusLine(inv)}\nTotal: <b>${rupiah(inv.amount)}</b>\n\nKirim <code>/stop</code> kalau tidak ingin dikabari lagi.`
        }, token);
    } catch (err) {
        console.warn('Gagal memproses tautan Telegram:', err.message);
        await api('sendMessage', { chat_id: chatId, text: 'Maaf, sedang ada gangguan. Coba lagi beberapa saat.' }, token);
    }
}

async function handleWebhookUpdate(update, options) {
    const token = options.token;
    const role = options.role || 'customer';
    const trackUsername = options.trackUsername || '';
    const message = update && update.message;
    if (!message || !message.text) return { handled: false };

    const chatId = String(message.chat.id);
    const username = message.from && (message.from.username || message.from.first_name) || '';
    const text = String(message.text).trim();
    const command = text.split(/\s+/)[0].toLowerCase();
    const payload = text.split(/\s+/)[1] || '';
    const code = payload.toUpperCase();

    if (command === '/start') {
        if (role === 'admin') {
            await api('sendMessage', {
                chat_id: chatId,
                text: `Bot ini untuk kabar admin. Untuk melacak pesanan, buka bot @${trackUsername || 'piciquw_notif_bot'} ya.`
            }, token);
            return { handled: true };
        }

        if (!code) {
            await api('sendMessage', {
                chat_id: chatId,
                parse_mode: 'HTML',
                text: 'Halo! Kirim <code>/start KODE-TAGIHAN</code> untuk dapat kabar otomatis soal pesananmu.\n\nContoh: <code>/start PCQ-MKT-AB12-CD34</code> atau <code>/start PO-F63F94</code>'
            }, token);
            return { handled: true };
        }

        if (/^[0-9a-f]{32}$/i.test(payload)) {
            await handleClaimToken(chatId, payload, username, token);
            return { handled: true };
        }

        try {
            const rows = await db(`invoices?select=invoice_code,customer_name,status,amount,user_id,customer_contact,shipping_status,tracking_number&invoice_code=eq.${encodeURIComponent(code)}&limit=1`);
            const inv = rows[0];
            if (!inv) {
                await api('sendMessage', { chat_id: chatId, text: `Kode ${code} tidak ditemukan. Cek lagi ya.` }, token);
                return { handled: true };
            }

            if (!String(inv.customer_contact || '').trim()) {
                await api('sendMessage', {
                    chat_id: chatId,
                    parse_mode: 'HTML',
                    text: `Tagihan ${escapeHtml(code)} belum punya kontak yang bisa dicek. Buka halaman tagihanmu, tekan tombol <b>Hubungkan Telegram</b>, lalu ikuti tautannya.`
                }, token);
                return { handled: true };
            }

            await setState(`pending:${chatId}`, { code, tries: 0, expires: Date.now() + 10 * 60 * 1000 });
            await api('sendMessage', {
                chat_id: chatId,
                text: `Kode ${code} ditemukan. Untuk memastikan ini pesananmu, kirim kontak LINE/WhatsApp yang kamu pakai saat memesan.`
            }, token);
        } catch (err) {
            console.warn('Gagal memproses /start:', err.message);
            await api('sendMessage', { chat_id: chatId, text: 'Maaf, sedang ada gangguan. Coba lagi beberapa saat.' }, token);
        }
        return { handled: true };
    }

    if (command === '/stop') {
        try {
            await db(`telegram_links?chat_id=eq.${encodeURIComponent(chatId)}`, {
                method: 'PATCH',
                body: JSON.stringify({ is_active: false })
            });
            await deleteState(`pending:${chatId}`).catch(() => {});
            await api('sendMessage', { chat_id: chatId, text: 'Oke, kabar otomatis dimatikan. Kirim /start KODE-TAGIHAN kalau berubah pikiran.' }, token);
        } catch (err) {
            console.warn('Gagal /stop:', err.message);
        }
        return { handled: true };
    }

    const pending = await getState(`pending:${chatId}`);
    if (pending) {
        await deleteState(`pending:${chatId}`).catch(() => {});

        if (Date.now() > Number(pending.expires || 0)) {
            await api('sendMessage', { chat_id: chatId, text: 'Waktu verifikasi habis. Kirim /start KODE-TAGIHAN lagi ya.' }, token);
            return { handled: true };
        }

        try {
            const rows = await db(`invoices?select=invoice_code,customer_name,status,amount,user_id,customer_contact,shipping_status,tracking_number&invoice_code=eq.${encodeURIComponent(pending.code)}&limit=1`);
            const inv = rows[0];
            const expected = normalizeContact(inv && inv.customer_contact || '');
            const given = normalizeContact(text);

            if (!inv || !expected || given !== expected) {
                const tries = Number(pending.tries || 0) + 1;
                if (tries >= 3) {
                    await api('sendMessage', { chat_id: chatId, text: 'Kontak tidak cocok 3 kali. Demi keamanan, chat ini tidak disambungkan. Hubungi admin lewat LINE.' }, token);
                    return { handled: true };
                }
                await setState(`pending:${chatId}`, { ...pending, tries });
                await api('sendMessage', { chat_id: chatId, text: 'Kontak belum cocok dengan data tagihan. Coba tulis persis seperti saat memesan.' }, token);
                return { handled: true };
            }

            await db('telegram_links?on_conflict=chat_id', {
                method: 'POST',
                headers: { Prefer: 'resolution=merge-duplicates,return=representation' },
                body: JSON.stringify([{
                    chat_id: chatId,
                    user_id: inv.user_id || null,
                    username: String(username).slice(0, 60),
                    scope: inv.invoice_code,
                    is_active: true,
                    last_seen_at: new Date().toISOString()
                }])
            });

            await seedSnapshot(chatId, inv);

            await api('sendMessage', {
                chat_id: chatId,
                parse_mode: 'HTML',
                text: `Siap! Kabar untuk pesanan <b>${escapeHtml(inv.invoice_code)}</b> akan dikirim ke chat ini.\n\n${statusLine(inv)}\nTotal: <b>${rupiah(inv.amount)}</b>\n\nKirim <code>/stop</code> kalau tidak ingin dikabari lagi.`
            }, token);
        } catch (err) {
            console.warn('Gagal memverifikasi kontak:', err.message);
            await api('sendMessage', { chat_id: chatId, text: 'Maaf, sedang ada gangguan. Coba lagi beberapa saat.' }, token);
        }
        return { handled: true };
    }

    await api('sendMessage', {
        chat_id: chatId,
        parse_mode: 'HTML',
        text: 'Perintah yang dikenal: <code>/start KODE-TAGIHAN</code> dan <code>/stop</code>.'
    }, token);
    return { handled: true };
}

async function notifyAdminProofs(state, cfg) {
    if (!cfg.adminChatId) return 0;

    const rows = await db(
        'invoices?select=invoice_code,customer_name,batch_info,amount,proof_note,proof_path,proof_url,paid_at_server' +
        '&or=(proof_path.not.is.null,proof_url.not.is.null)&order=paid_at_server.desc.nullslast&limit=100'
    );

    state.proofs = state.proofs || {};
    const firstRun = state.proofsReady !== true;
    let sent = 0;

    for (const inv of rows) {
        const code = inv.invoice_code;
        const signature = inv.proof_path || inv.proof_url || '';
        if (!code || !signature) continue;
        if (state.proofs[code] === signature) continue;
        if (firstRun) {
            state.proofs[code] = signature;
            continue;
        }

        let delivered = false;
        try {
            const photo = await proofPhotoUrl(inv);
            const lines = [
                '🧾 <b>BUKTI PEMBAYARAN BARU MASUK!</b>',
                '',
                `🆔 Kode Tagihan: <code>${escapeHtml(code)}</code>`,
                `👤 Customer: ${escapeHtml(inv.customer_name || '-')}`,
                `📦 Batch: ${escapeHtml(inv.batch_info || '-')}`,
                `💵 Total Tagihan: <b>${rupiah(inv.amount)}</b>`
            ];
            if (inv.proof_note) lines.push(`📝 Catatan Pengirim: ${escapeHtml(inv.proof_note)}`);
            if (inv.paid_at_server) lines.push(`🕒 Waktu Upload: ${jakartaTime(inv.paid_at_server)}`);
            const caption = lines.join('\n');

            if (photo) {
                const photoRes = await api('sendPhoto', {
                    chat_id: cfg.adminChatId,
                    photo,
                    caption,
                    parse_mode: 'HTML'
                }, cfg.botToken);
                delivered = Boolean(photoRes && photoRes.ok);
            }

            if (!delivered) {
                const textRes = await api('sendMessage', {
                    chat_id: cfg.adminChatId,
                    parse_mode: 'HTML',
                    disable_web_page_preview: true,
                    text: photo ? `${caption}\n\n<a href="${photo}">Buka foto bukti transfer</a>` : caption
                }, cfg.botToken);
                delivered = Boolean(textRes && textRes.ok);
            }
        } catch (err) {
            console.warn(`Notif bukti ${code} gagal:`, err.message || err);
        }

        // Simpan tanda terkirim hanya setelah Telegram benar-benar menerima.
        // Kalau gagal, siklus cron berikutnya akan mencoba lagi.
        if (delivered) {
            state.proofs[code] = signature;
            sent += 1;
        } else {
            console.warn(`Notif bukti ${code} ditunda ke siklus berikutnya.`);
        }
    }

    state.proofsReady = true;
    return sent;
}

function poChannelText(inv, cfg) {
    const lines = [
        '📦 <b>Update Pesanan PO</b>',
        '',
        `🆔 Kode: <code>${escapeHtml(inv.invoice_code)}</code>`,
        `📦 Batch: ${escapeHtml(inv.batch_info || '-')}`,
        statusLine(inv)
    ];
    if (inv.amount) lines.push(`💵 Total: <b>${rupiah(inv.amount)}</b>`);
    lines.push('');
    lines.push(`<a href="${cfg.siteUrl}/?kode=${encodeURIComponent(inv.invoice_code)}">Buka halaman tagihan</a>`);
    return lines.join('\n');
}

async function notifyPoChannel(state, cfg) {
    if (!cfg.customerChannelId) return 0;

    const rows = await db(
        'invoices?select=invoice_code,batch_info,status,shipping_status,tracking_number,amount' +
        '&or=(invoice_code.ilike.PO-*,batch_info.ilike.DP%20Open%20PO*)&order=created_at.desc&limit=200'
    ).catch(() => []);

    state.poSnapshots = state.poSnapshots || {};
    let sent = 0;

    for (const inv of rows) {
        const signature = [inv.status, inv.shipping_status || '', inv.tracking_number || ''].join('|');
        const before = state.poSnapshots[inv.invoice_code];
        if (before === signature) continue;
        if (!before) {
            state.poSnapshots[inv.invoice_code] = signature;
            continue;
        }

        const res = await api('sendMessage', {
            chat_id: cfg.customerChannelId,
            text: poChannelText(inv, cfg),
            parse_mode: 'HTML',
            disable_web_page_preview: true
        }, cfg.customerToken);
        if (!res || !res.ok) {
            console.warn(`Notif kanal PO ${inv.invoice_code} ditunda.`);
            continue;
        }
        state.poSnapshots[inv.invoice_code] = signature;
        sent += 1;
    }
    return sent;
}

// Kirim kabar perubahan untuk satu tagihan ke satu chat. Snapshot hanya maju
// kalau Telegram benar-benar menerima pesan, supaya kabar tidak hilang.
async function deliverInvoiceUpdate(state, cfg, link, inv) {
    const key = `${link.chat_id}:${inv.invoice_code}`;
    const signature = invoiceSignature(inv);
    state.snapshots = state.snapshots || {};
    if (state.snapshots[key] === signature) return 0;

    const scoped = link.scope && link.scope !== 'all';
    if (state.snapshots[key] === undefined && !scoped) {
        state.snapshots[key] = signature;
        return 0;
    }

    const text = `🔔 <b>Update pesanan ${escapeHtml(inv.invoice_code)}</b>\n\n${statusLine(inv)}\nTotal: <b>${rupiah(inv.amount)}</b>`;
    const res = await api('sendMessage', { chat_id: link.chat_id, text, parse_mode: 'HTML', disable_web_page_preview: true }, cfg.customerToken);
    if (!res || !res.ok) {
        console.warn(`Notif ${key} ditunda:`, (res && res.description) || 'Telegram tidak menjawab');
        return 0;
    }
    state.snapshots[key] = signature;
    return 1;
}

async function notifyChanges(state, cfg) {
    const links = await db('telegram_links?select=chat_id,scope,user_id&is_active=eq.true&limit=500');
    if (links.length === 0) return 0;

    const scopes = [...new Set(links.map((l) => l.scope).filter((s) => s && s !== 'all'))];
    const userIds = [...new Set(links.map((l) => l.user_id).filter(Boolean))];

    const filters = [];
    if (scopes.length) filters.push(`invoice_code.in.(${scopes.map((s) => encodeURIComponent(s)).join(',')})`);
    if (userIds.length) filters.push(`user_id.in.(${userIds.join(',')})`);
    if (filters.length === 0) return 0;

    const invoices = await db(
        `invoices?select=invoice_code,customer_name,status,shipping_status,tracking_number,amount,user_id&or=(${filters.join(',')})&limit=500`
    );

    state.snapshots = state.snapshots || {};
    const byCode = new Map(invoices.map((inv) => [inv.invoice_code, inv]));
    let sent = 0;

    for (const link of links) {
        const targets = link.scope && link.scope !== 'all'
            ? [byCode.get(link.scope)].filter(Boolean)
            : invoices.filter((inv) => inv.user_id && inv.user_id === link.user_id);

        for (const inv of targets) {
            sent += await deliverInvoiceUpdate(state, cfg, link, inv);
        }
    }
    return sent;
}

// Dipanggil endpoint /api/notify-order tepat setelah admin menyimpan tagihan,
// supaya kabar status langsung terkirim tanpa menunggu siklus cron berikutnya.
async function notifyInvoiceNow(invoiceCode) {
    const cfg = getConfig();
    if (!SERVICE_KEY || !cfg.customerToken) return 0;
    const code = String(invoiceCode || '').trim().toUpperCase();
    if (!code) return 0;

    const rows = await db(
        `invoices?select=invoice_code,customer_name,status,shipping_status,tracking_number,amount,user_id&invoice_code=eq.${encodeURIComponent(code)}&limit=1`
    );
    const inv = rows[0];
    if (!inv) return 0;

    const filter = inv.user_id
        ? `or=(scope.eq.${encodeURIComponent(code)},user_id.eq.${inv.user_id})`
        : `scope=eq.${encodeURIComponent(code)}`;
    const links = await db(`telegram_links?select=chat_id,scope,user_id&is_active=eq.true&${filter}&limit=200`);
    if (links.length === 0) return 0;

    const state = (await getState('notify')) || {};
    state.snapshots = state.snapshots || {};
    let sent = 0;
    for (const link of links) {
        const isTarget = link.scope === code || (link.scope === 'all' && inv.user_id && link.user_id === inv.user_id);
        if (!isTarget) continue;
        sent += await deliverInvoiceUpdate(state, cfg, link, inv);
    }
    await setState('notify', state);
    return sent;
}

const ADMIN_SECURITY_ACTIONS = {
    login: '🔐 Login Admin Mode',
    login_failed: '🚫 Login gagal',
    permission_denied: '⛔ Akses ditolak',
    admin_changed: '👤 Admin diubah',
    amount_changed: '💰 Nominal tagihan diubah',
    invoice_deleted: '🗑️ Tagihan dihapus',
    refund_created: '💸 Refund dibuat',
    refund_updated: '💸 Refund diubah',
    refund_deleted: '🗑️ Refund dihapus'
};

function isAdminSecurityAlert(row) {
    return Boolean(row && (row.table_name === 'payment_settings' || ADMIN_SECURITY_ACTIONS[row.action]));
}

function adminSecurityAlertTitle(row) {
    return ADMIN_SECURITY_ACTIONS[row.action] || '🔔 Aktivitas admin';
}

async function notifyAdminSecurity(state, cfg) {
    if (!cfg.adminChatId) return 0;

    const lastId = Number(state.lastAuditId) || 0;
    const rows = await db(
        'audit_log?select=id,actor_email,table_name,action,summary,category,severity,created_at&order=id.desc&limit=50'
    ).catch(() => []);

    if (!Array.isArray(rows) || rows.length === 0) return 0;

    if (!lastId) {
        state.lastAuditId = Number(rows[0].id) || 0;
        return 0;
    }

    let sent = 0;
    for (const row of [...rows].reverse()) {
        const id = Number(row.id) || 0;
        if (id <= lastId) continue;
        if (row.table_name !== 'payment_settings' && !isAdminSecurityAlert(row)) continue;

        const title = row.table_name === 'payment_settings'
            ? '🏦 Rekening / QRIS diubah'
            : adminSecurityAlertTitle(row);
        const when = new Date(row.created_at).toLocaleString('id-ID', { timeZone: 'Asia/Jakarta' });
        const level = row.severity === 'critical' ? 'KRITIS · ' : (row.severity === 'warning' ? 'PERHATIAN · ' : '');
        const text = `${title}\n\n${level}Oleh: <b>${escapeHtml(row.actor_email || '-')}</b>\n${escapeHtml(row.summary || '')}\n${when} WIB`;
        await api('sendMessage', { chat_id: cfg.adminChatId, text, parse_mode: 'HTML' }, cfg.botToken);

        if (id > (Number(state.lastAuditId) || 0)) state.lastAuditId = id;
        sent += 1;
    }
    return sent;
}

async function sendTelegramHtml(cfg, chatId, token, text) {
    const res = await api('sendMessage', {
        chat_id: chatId,
        text,
        parse_mode: 'HTML',
        disable_web_page_preview: true
    }, token);
    if (!res.ok) throw new Error(res.description || 'Telegram menolak pesan.');
}

// Pengingat pembayaran H-3 dan H-1 ke chat customer yang sudah terhubung.
async function runReminders(state, cfg) {
    const now = Date.now();
    if (state.lastReminderCheck && now - Date.parse(state.lastReminderCheck) < 30 * 60 * 1000) return 0;
    state.lastReminderCheck = new Date(now).toISOString();
    state.reminders = state.reminders || {};

    const settingsRows = await db('payment_settings?select=order_expiry_hours&id=eq.default').catch(() => []);
    const expiryHours = Math.min(168, Math.max(1, Number(settingsRows && settingsRows[0] && settingsRows[0].order_expiry_hours) || 24));
    const oldest = new Date(now - expiryHours * 3600 * 1000).toISOString();

    const [orders, links] = await Promise.all([
        db(`invoices?select=invoice_code,customer_name,amount,created_at&status=eq.Belum%20Bayar&created_at=gte.${encodeURIComponent(oldest)}&order=created_at.asc&limit=200`).catch(() => []),
        db('telegram_links?select=chat_id,scope&is_active=eq.true&limit=1000').catch(() => [])
    ]);

    const linkedChats = new Map();
    for (const row of links) {
        if (!row.scope || row.scope === 'all') continue;
        const list = linkedChats.get(row.scope) || [];
        list.push(String(row.chat_id));
        linkedChats.set(row.scope, list);
    }

    const stages = [72, 24];
    let sent = 0;

    for (const inv of orders) {
        const expiresMs = new Date(inv.created_at).getTime() + expiryHours * 3600 * 1000;
        const hoursLeft = (expiresMs - now) / 3600000;
        if (hoursLeft <= 0) continue;

        const reached = stages.filter((hours) => hoursLeft <= hours);
        if (reached.length === 0) continue;
        const stage = Math.min(...reached);
        const days = Math.round(stage / 24);
        const key = `${inv.invoice_code}:H${days}`;
        const last = state.reminders[key] ? Date.parse(state.reminders[key]) : 0;
        if (last && now - last < 12 * 3600 * 1000) continue;

        const targets = linkedChats.get(inv.invoice_code) || [];
        if (targets.length === 0) continue;

        const minutesLeft = Math.max(0, Math.round(hoursLeft * 60));
        const sisa = `Sisa waktu: ± ${Math.max(1, Math.floor(hoursLeft / 24))} hari (${minutesLeft} menit)`;
        const text =
            '<b>Pengingat pembayaran PICIQUW</b>\n' +
            `Kode: <code>${escapeHtml(inv.invoice_code)}</code>\n` +
            `Nama: ${escapeHtml(inv.customer_name || '-')}\n` +
            `Total: <b>${rupiah(inv.amount)}</b>\n` +
            `${sisa}\n\n` +
            'Selesaikan pembayaran sebelum pesanan dibatalkan otomatis ya.';

        for (const target of targets) {
            try {
                await sendTelegramHtml(cfg, target, cfg.customerToken, text);
                sent += 1;
            } catch (err) {
                console.warn(`Gagal mengirim pengingat ${key} ke ${target}:`, err.message);
            }
        }
        state.reminders[key] = new Date(now).toISOString();
    }

    const cutoff = now - 7 * 24 * 3600 * 1000;
    for (const key of Object.keys(state.reminders)) {
        if (Date.parse(state.reminders[key]) < cutoff) delete state.reminders[key];
    }
    return sent;
}

function jakartaClock() {
    const parts = new Intl.DateTimeFormat('en-CA', {
        timeZone: 'Asia/Jakarta',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        hourCycle: 'h23',
        weekday: 'short'
    }).formatToParts(new Date());
    const map = {};
    for (const part of parts) map[part.type] = part.value;
    return {
        dateKey: `${map.year}-${map.month}-${map.day}`,
        hour: Number(map.hour) || 0,
        weekday: map.weekday || ''
    };
}

async function safeRest(path, fallback) {
    try {
        return await db(path);
    } catch (err) {
        console.warn(`Lewati ${path.split('?')[0]}: ${err.message}`);
        return fallback;
    }
}

async function sendDailySummary(cfg) {
    const now = Date.now();
    const since = new Date(now - 24 * 3600 * 1000).toISOString();
    const [invoices, products, restock] = await Promise.all([
        safeRest('invoices?select=invoice_code,status,amount,paid_at_server,lunas_at,created_at,batch_info&order=created_at.desc&limit=1000', null),
        safeRest('products?select=id,name,stock,is_sold_out,is_active', []),
        safeRest('restock_requests?select=product_id,contact,created_at&order=created_at.desc&limit=500', [])
    ]);
    if (!Array.isArray(invoices)) throw new Error('Gagal membaca tabel invoices.');

    const productById = new Map((products || []).map((p) => [p.id, p]));
    const sinceMs = new Date(since).getTime();
    const paidToday = invoices.filter((inv) => {
        const stamp = inv.paid_at_server || inv.lunas_at;
        if (inv.status !== 'Lunas' || !stamp) return false;
        const time = new Date(stamp).getTime();
        return Number.isFinite(time) && time >= sinceMs;
    });
    const newOrders = invoices.filter((inv) => inv.batch_info === 'Marketplace' && new Date(inv.created_at).getTime() >= sinceMs);
    const unpaid = invoices.filter((inv) => inv.status === 'Belum Bayar');
    const waiting = invoices.filter((inv) => inv.status === 'Menunggu Verifikasi');
    const revenue = paidToday.reduce((sum, inv) => sum + (Number(inv.amount) || 0), 0);

    const waitingByProduct = new Map();
    for (const row of restock || []) {
        if (!row.product_id) continue;
        const entry = waitingByProduct.get(row.product_id) || { count: 0 };
        entry.count += 1;
        waitingByProduct.set(row.product_id, entry);
    }
    const topRestock = [...waitingByProduct.entries()]
        .map(([productId, entry]) => ({
            name: (productById.get(productId) && productById.get(productId).name) || 'Produk (sudah dihapus)',
            stock: Number(productById.get(productId) && productById.get(productId).stock) || 0,
            count: entry.count
        }))
        .sort((a, b) => b.count - a.count)
        .slice(0, 8);
    const lowStock = (products || [])
        .filter((p) => p.is_active && !p.is_sold_out && Number(p.stock) >= 0 && Number(p.stock) < 3)
        .sort((a, b) => Number(a.stock) - Number(b.stock))
        .slice(0, 8);

    const lines = [];
    lines.push('📊 <b>Ringkasan PICIQUW</b> (24 jam terakhir)');
    lines.push('');
    lines.push(`✅ Omzet lunas: <b>${rupiah(revenue)}</b> dari ${paidToday.length} tagihan`);
    lines.push(`🛍️ Pesanan marketplace baru: <b>${newOrders.length}</b>`);
    lines.push(`💳 Belum bayar: <b>${unpaid.length}</b> • ⏳ Menunggu verifikasi: <b>${waiting.length}</b>`);
    if (lowStock.length > 0) {
        lines.push('');
        lines.push('📦 <b>Stok menipis (&lt;3):</b>');
        for (const p of lowStock) lines.push(`• ${escapeHtml(p.name)} - sisa ${p.stock}`);
    }
    if (topRestock.length > 0) {
        lines.push('');
        lines.push('🔔 <b>Paling ditunggu customer (minta dikabari saat restock):</b>');
        for (const r of topRestock) lines.push(`• ${escapeHtml(r.name)} - ${r.count} orang${r.stock <= 0 ? ' (habis)' : ''}`);
    }
    if (unpaid.length > 0) {
        lines.push('');
        lines.push('⏰ <b>Tagihan belum dibayar (terbaru):</b>');
        for (const inv of unpaid.slice(0, 5)) lines.push(`• ${escapeHtml(inv.invoice_code)} - ${rupiah(inv.amount)}`);
        if (unpaid.length > 5) lines.push(`… dan ${unpaid.length - 5} lainnya`);
    }

    await sendTelegramHtml(cfg, cfg.adminChatId, cfg.botToken, lines.join('\n'));
}

async function sendWeeklySummary(cfg) {
    const sinceMs = Date.now() - 168 * 3600 * 1000;
    const since = new Date(sinceMs).toISOString();
    const [invoices, products] = await Promise.all([
        safeRest('invoices?select=invoice_code,customer_name,status,amount,paid_at_server,lunas_at,created_at,batch_info,items_desc&order=created_at.desc&limit=2000', null),
        safeRest('products?select=id,name,stock,is_active,sold_count', [])
    ]);
    if (!Array.isArray(invoices)) throw new Error('Gagal membaca tabel invoices.');

    const inWindow = invoices.filter((inv) => new Date(inv.created_at).getTime() >= sinceMs);
    const paidInWindow = invoices.filter((inv) => {
        if (inv.status !== 'Lunas') return false;
        const stamp = inv.paid_at_server || inv.lunas_at;
        if (!stamp) return false;
        const time = new Date(stamp).getTime();
        return Number.isFinite(time) && time >= sinceMs;
    });
    const revenue = paidInWindow.reduce((sum, inv) => sum + (Number(inv.amount) || 0), 0);
    const unpaid = invoices.filter((inv) => inv.status === 'Belum Bayar');
    const waiting = invoices.filter((inv) => inv.status === 'Menunggu Verifikasi');

    const soldByName = new Map();
    for (const product of products || []) {
        const name = String(product.name || '').trim();
        if (name.length < 4) continue;
        const needle = name.toLowerCase();
        let count = 0;
        for (const inv of inWindow) {
            if (String(inv.items_desc || '').toLowerCase().includes(needle)) count += 1;
        }
        if (count > 0) soldByName.set(name, count);
    }
    const topProducts = [...soldByName.entries()].sort((a, b) => b[1] - a[1]).slice(0, 5);
    const weekLabel = `168 jam terakhir (${new Date(since).toLocaleDateString('id-ID', { timeZone: 'Asia/Jakarta' })} sampai sekarang)`;

    const lines = [];
    lines.push('🧾 <b>Ringkasan Penjualan Mingguan</b>');
    lines.push(`<i>${escapeHtml(weekLabel)}</i>`);
    lines.push('');
    lines.push(`🛍️ Pesanan masuk: <b>${inWindow.length}</b>`);
    lines.push(`✅ Tagihan lunas: <b>${paidInWindow.length}</b>`);
    lines.push(`💰 Omzet lunas: <b>${rupiah(revenue)}</b>`);
    lines.push(`💳 Belum dibayar: <b>${unpaid.length}</b> • ⏳ Menunggu verifikasi: <b>${waiting.length}</b>`);
    if (inWindow.length > 0) {
        const average = Math.round(revenue / Math.max(1, paidInWindow.length));
        lines.push(`📊 Rata-rata per tagihan lunas: <b>${rupiah(average)}</b>`);
    }
    lines.push('');
    if (topProducts.length === 0) {
        lines.push('🏆 Produk terlaris: belum ada nama produk yang cocok di teks pesanan minggu ini.');
    } else {
        lines.push('🏆 <b>Produk paling sering dipesan:</b>');
        topProducts.forEach(([name, count], index) => lines.push(`${index + 1}. ${escapeHtml(name)} - ${count} pesanan`));
        lines.push('<i>Dihitung dari teks pesanan di tagihan.</i>');
    }
    if (unpaid.length > 0) {
        lines.push('');
        lines.push('⏰ <b>Belum dibayar (terbaru):</b>');
        for (const inv of unpaid.slice(0, 5)) lines.push(`• ${escapeHtml(inv.invoice_code)} - ${rupiah(inv.amount)}`);
        if (unpaid.length > 5) lines.push(`… dan ${unpaid.length - 5} lainnya`);
    }

    await sendTelegramHtml(cfg, cfg.adminChatId, cfg.botToken, lines.join('\n'));
}

async function runScheduledMessages(state, cfg) {
    if (!cfg.adminChatId) return { daily: false, weekly: false };
    const { dateKey, hour, weekday } = jakartaClock();
    let daily = false;
    let weekly = false;

    if (hour >= 8 && state.lastDaily !== dateKey) {
        try {
            await sendDailySummary(cfg);
            state.lastDaily = dateKey;
            daily = true;
        } catch (err) {
            console.warn('Gagal mengirim ringkasan harian:', err.message);
        }
    }

    if (weekday === 'Mon' && hour >= 8 && state.lastWeekly !== dateKey) {
        try {
            await sendWeeklySummary(cfg);
            state.lastWeekly = dateKey;
            weekly = true;
        } catch (err) {
            console.warn('Gagal mengirim ringkasan mingguan:', err.message);
        }
    }
    return { daily, weekly };
}

async function runCloudCron() {
    const cfg = getConfig();
    if (!SERVICE_KEY || !cfg.botToken) {
        throw new Error('SUPABASE_SERVICE_ROLE_KEY dan TELEGRAM_BOT_TOKEN harus diisi di Environment Variables Vercel.');
    }

    const lease = await rpc('telegram_bot_acquire_lease', { p_seconds: 50 });
    if (lease !== true) return { skipped: true };

    const state = (await getState('notify')) || {};
    const summary = { skipped: false, sent: {} };

    const stages = [
        ['changes', notifyChanges],
        ['po', notifyPoChannel],
        ['proofs', notifyAdminProofs],
        ['security', notifyAdminSecurity],
        ['reminders', runReminders]
    ];

    for (const [name, fn] of stages) {
        try {
            const result = await fn(state, cfg);
            summary.sent[name] = typeof result === 'number' ? result : 0;
        } catch (err) {
            console.error(`Tahap bot ${name} gagal:`, err.message);
            summary.sent[name] = 'error';
        }
        try {
            await setState('notify', state);
        } catch (err) {
            console.error('Gagal menyimpan state bot:', err.message);
        }
    }

    try {
        const scheduled = await runScheduledMessages(state, cfg);
        summary.scheduled = scheduled;
        await setState('notify', state);
    } catch (err) {
        console.error('Gagal menjalankan ringkasan terjadwal:', err.message);
    }

    try {
        await db('bot_status?on_conflict=id', {
            method: 'POST',
            headers: { Prefer: 'resolution=merge-duplicates,return=minimal' },
            body: JSON.stringify([{
                id: 'bot',
                last_seen: new Date().toISOString(),
                note: cfg.trackEnabled ? `cloud (admin + @${cfg.trackUsername || 'track'})` : 'cloud (admin + customer)'
            }])
        });
    } catch (err) {
        console.warn('Gagal memperbarui bot_status:', err.message);
    }

    return summary;
}

module.exports = {
    getConfig,
    handleWebhookUpdate,
    notifyInvoiceNow,
    runCloudCron
};
