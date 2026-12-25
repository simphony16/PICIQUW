// Retensi data pribadi PICIQUW.
// Menghapus file bukti bayar dan foto packing yang lebih tua dari 2 tahun,
// kecuali bukti yang masih dipakai tagihan belum dianonimkan, lalu
// menganonimkan tagihan lama lewat RPC anonimkan_tagihan_lama(2).
// Dipanggil dari api/telegram-cron.js, maksimal sekali sehari.

const SUPABASE_URL = String(process.env.SUPABASE_URL || 'https://xljplqzbbvrvrsvruhvg.supabase.co').replace(/\/+$/, '');
const SERVICE_KEY = String(process.env.SUPABASE_SERVICE_ROLE_KEY || '');
const RETENTION_YEARS = 2;
const PROOF_BUCKET = 'piciquw-proofs';
const UPLOAD_BUCKET = 'piciquw-uploads';
const PAGE_SIZE = 1000;
const MAX_PAGES = 5;
const DELETE_BATCH = 100;

function authHeaders(extra = {}) {
    return {
        apikey: SERVICE_KEY,
        Authorization: 'Bearer ' + SERVICE_KEY,
        ...extra
    };
}

async function listObjects(bucket, prefix, cutoffMs) {
    const paths = [];
    let offset = 0;
    for (let page = 0; page < MAX_PAGES; page += 1) {
        const response = await fetch(`${SUPABASE_URL}/storage/v1/object/list/${bucket}`, {
            method: 'POST',
            headers: authHeaders({ 'Content-Type': 'application/json' }),
            body: JSON.stringify({
                prefix,
                limit: PAGE_SIZE,
                offset,
                sortBy: { column: 'created_at', order: 'asc' }
            })
        });
        if (!response.ok) break;
        const rows = await response.json();
        if (!Array.isArray(rows) || rows.length === 0) break;
        rows.forEach((row) => {
            const stamp = Date.parse(row.created_at || row.updated_at || 0);
            if (row.name && stamp && stamp < cutoffMs) paths.push(`${prefix}/${row.name}`);
        });
        if (rows.length < PAGE_SIZE) break;
        offset += PAGE_SIZE;
    }
    return paths;
}

async function deleteObjects(bucket, paths) {
    let deleted = 0;
    for (let i = 0; i < paths.length; i += DELETE_BATCH) {
        const chunk = paths.slice(i, i + DELETE_BATCH);
        const response = await fetch(`${SUPABASE_URL}/storage/v1/object/${bucket}`, {
            method: 'DELETE',
            headers: authHeaders({ 'Content-Type': 'application/json' }),
            body: JSON.stringify({ prefixes: chunk })
        });
        if (response.ok) deleted += chunk.length;
        else console.error('Retensi gagal hapus file', bucket, response.status);
    }
    return deleted;
}

function normalizeProofPath(path) {
    return String(path || '').trim().replace(/^\/+/, '');
}

function proofFileName(path) {
    const normalized = normalizeProofPath(path);
    return normalized.split('/').filter(Boolean).pop() || '';
}

// Ambil semua path bukti yang masih dipakai tagihan belum dianonimkan.
// Kalau daftar ini gagal dibaca, penghapusan dibatalkan supaya bukti aktif aman.
async function collectProtectedProofPaths() {
    const protectedPaths = new Set();
    for (let page = 0; page < MAX_PAGES; page += 1) {
        const response = await fetch(
            `${SUPABASE_URL}/rest/v1/invoices?select=proof_path&anonymized_at=is.null&proof_path=not.is.null&order=id.asc&limit=${PAGE_SIZE}&offset=${page * PAGE_SIZE}`,
            { headers: authHeaders() }
        );
        if (!response.ok) {
            throw new Error('baca bukti aktif ' + response.status);
        }
        const rows = await response.json();
        if (!Array.isArray(rows) || rows.length === 0) return protectedPaths;
        rows.forEach((inv) => {
            const path = normalizeProofPath(inv.proof_path);
            if (!path) return;
            protectedPaths.add(path);
            const name = proofFileName(path);
            if (name) protectedPaths.add(name);
        });
        if (rows.length < PAGE_SIZE) return protectedPaths;
    }
    throw new Error('daftar bukti aktif melebihi batas halaman');
}

async function collectProofPaths(cutoffMs) {
    const protectedPaths = await collectProtectedProofPaths();
    const listed = await listObjects(PROOF_BUCKET, 'proofs', cutoffMs);
    // Buang path yang masih dipakai tagihan yang belum dianonimkan.
    return listed.filter((path) => {
        const normalized = normalizeProofPath(path);
        const name = proofFileName(normalized);
        return normalized.startsWith('proofs/')
            && !protectedPaths.has(normalized)
            && !protectedPaths.has(name);
    });
}

async function anonymizeOldInvoices() {
    const response = await fetch(`${SUPABASE_URL}/rest/v1/rpc/anonimkan_tagihan_lama`, {
        method: 'POST',
        headers: authHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({ p_tahun: RETENTION_YEARS })
    });
    if (!response.ok) {
        const detail = await response.text().catch(() => '');
        throw new Error('RPC anonimkan_tagihan_lama ' + response.status + ': ' + detail.slice(0, 160));
    }
    const text = await response.text();
    return text ? Number(JSON.parse(text)) || 0 : 0;
}

async function runRetensi(options = {}) {
    if (!SERVICE_KEY) return { skipped: 'service key belum ada' };
    const today = new Date().toISOString().slice(0, 10);

    if (!options.force) {
        try {
            const stateRes = await fetch(`${SUPABASE_URL}/rest/v1/telegram_bot_state?key=eq.retensi&select=value&limit=1`, {
                headers: authHeaders()
            });
            if (stateRes.ok) {
                const rows = await stateRes.json();
                const last = rows && rows[0] && rows[0].value && rows[0].value.day;
                if (last === today) return { skipped: 'sudah jalan hari ini', day: today };
            }
        } catch (err) {
            console.error('Retensi gagal baca status:', err && err.message);
        }
    }

    const cutoffMs = Date.now() - RETENTION_YEARS * 365.25 * 24 * 60 * 60 * 1000;
    let deletedProofs = 0;
    let deletedPacking = 0;
    try {
        const proofPaths = await collectProofPaths(cutoffMs);
        deletedProofs = await deleteObjects(PROOF_BUCKET, proofPaths);
    } catch (err) {
        console.error('Retensi bukti bayar gagal:', err && err.message);
    }
    try {
        const packingPaths = await listObjects(UPLOAD_BUCKET, 'packing', cutoffMs);
        deletedPacking = await deleteObjects(UPLOAD_BUCKET, packingPaths);
    } catch (err) {
        console.error('Retensi foto packing gagal:', err && err.message);
    }

    const anonymized = await anonymizeOldInvoices();
    const result = {
        day: today,
        retention_years: RETENTION_YEARS,
        deleted_proof_files: deletedProofs,
        deleted_packing_files: deletedPacking,
        anonymized_invoices: anonymized
    };

    try {
        await fetch(`${SUPABASE_URL}/rest/v1/telegram_bot_state?on_conflict=key`, {
            method: 'POST',
            headers: authHeaders({ 'Content-Type': 'application/json', Prefer: 'resolution=merge-duplicates,return=minimal' }),
            body: JSON.stringify([{ key: 'retensi', value: result, updated_at: new Date().toISOString() }])
        });
    } catch (err) {
        console.error('Retensi gagal simpan status:', err && err.message);
    }

    return result;
}

module.exports = { runRetensi, RETENTION_YEARS };
