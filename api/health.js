// Health check untuk monitoring eksternal PICIQUW (Vercel, Node 18+).
//
// Dipanggil GET /api/health dari layanan uptime monitor (mis. UptimeRobot)
// atau workflow GitHub Actions. Endpoint ini mengecek situs hidup dan database
// Supabase bisa dibaca. Tidak membocorkan data pribadi atau kredensial.
//
// Jawaban: 200 { status: "ok", database: "ok", ... } kalau sehat.
//          503 { status: "error", database: "error" } kalau database gagal.

const SUPABASE_URL = String(process.env.SUPABASE_URL || 'https://xljplqzbbvrvrsvruhvg.supabase.co').replace(/\/+$/, '');
const SUPABASE_ANON_KEY = String(process.env.SUPABASE_ANON_KEY || 'sb_publishable_K4zkLYLPzIrilJbc0UjqUg_s02vKbvG');
const TIMEOUT_MS = 8000;

function timeoutSignal() {
    return typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function'
        ? AbortSignal.timeout(TIMEOUT_MS)
        : undefined;
}

module.exports = async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');

    if (req.method !== 'GET' && req.method !== 'HEAD') {
        res.setHeader('Allow', 'GET, HEAD');
        return res.status(405).json({ status: 'error', error: 'Pakai GET.' });
    }

    const started = Date.now();
    try {
        const response = await fetch(`${SUPABASE_URL}/rest/v1/batches?select=id&limit=1`, {
            headers: { apikey: SUPABASE_ANON_KEY, Authorization: 'Bearer ' + SUPABASE_ANON_KEY },
            signal: timeoutSignal()
        });
        if (!response.ok) throw new Error('database ' + response.status);

        const payload = {
            status: 'ok',
            service: 'piciquw',
            time: new Date().toISOString(),
            database: 'ok',
            latency_ms: Date.now() - started
        };
        return res.status(200).json(payload);
    } catch (err) {
        console.error('Health check gagal:', err && err.message);
        return res.status(503).json({
            status: 'error',
            service: 'piciquw',
            time: new Date().toISOString(),
            database: 'error',
            latency_ms: Date.now() - started
        });
    }
};
