// Endpoint "Tanya PICIQUW" untuk Vercel (Node 18 ke atas).
//
// Kunci API disimpan di server, tidak pernah dikirim ke browser. Pasang di
// dashboard Vercel, Settings > Environment Variables:
//   GEMINI_API_KEY       kunci Gemini, ambil di https://aistudio.google.com/apikey
//   GROQ_API_KEY         opsional, cadangan kalau kuota Gemini penuh
//   OPENROUTER_API_KEY   opsional, cadangan kedua
// Opsional lain:
//   GEMINI_MODEL             model Gemini pertama yang dicoba
//   GROQ_MODEL               bawaan qwen/qwen3.8-27b
//   OPENROUTER_MODEL         bawaan meta/muse-ember-1.1:free
//   ALLOWED_ORIGINS          daftar asal lain yang boleh, dipisah koma. Asal
//                            yang sama dengan host deployment selalu boleh.
//   CHAT_RATE_LIMIT          jumlah permintaan per 10 menit per IP, bawaan 12.
//   CHAT_GLOBAL_DAILY_LIMIT  batas total permintaan per 24 jam, bawaan 400.
//
// Urutan jawaban: FAQ lokal (tanpa memakai kuota) -> model Gemini berurutan ->
// Groq -> OpenRouter -> pesan sibuk dengan tombol Tanya Admin.
//
// Pembatas laju disimpan di Supabase lewat RPC ai_rate_limit_hit(), memakai
// SUPABASE_SERVICE_ROLE_KEY di server. Kalau database tidak bisa dihubungi,
// pembatas memori dipakai sebagai cadangan.
//
// Frontend memanggil POST /api/tanya-piciquw dengan badan:
//   { message: string, history: [{ role: 'user' | 'bot', text: string }], context: string }
//
// Jawaban: { answer: string, source: string, escalateToAdmin?: boolean }.

const { createHash } = require('node:crypto');

// Limit Gemini free tier dihitung per model, jadi model dengan kuota paling
// longgar dicoba lebih dulu. Nama yang tidak tersedia untuk kunci ini dijawab
// 404 dan langsung dilewati.
const GEMINI_MODELS = [
    process.env.GEMINI_MODEL,
    'gemini-3.5-flash-lite',
    'gemini-3.8-flash',
    'gemini-3.1-flash-lite',
    'gemini-flash-latest'
].filter((name, index, list) => name && list.indexOf(name) === index);

const GEMINI_API_BASE = 'https://generativelanguage.googleapis.com/v1beta/models/';
const GROQ_URL = 'https://api.groq.com/openai/v1/chat/completions';
const OPENROUTER_URL = 'https://openrouter.ai/api/v1/chat/completions';
const GROQ_MODEL = String(process.env.GROQ_MODEL || 'qwen/qwen3.8-27b').trim();
const OPENROUTER_MODEL = String(process.env.OPENROUTER_MODEL || 'meta/muse-ember-1.1:free').trim();

const MAX_MESSAGE = 600;
const MAX_CONTEXT = 1500;
const MAX_HISTORY = 6;
const MAX_HISTORY_TEXT = 400;
const WINDOW_MS = 10 * 60 * 1000;
const RATE_WINDOW_SECONDS = Math.floor(WINDOW_MS / 1000);
const RATE_LIMIT = Math.max(1, Number(process.env.CHAT_RATE_LIMIT || 12));
const GLOBAL_DAILY_LIMIT = Math.max(1, Number(process.env.CHAT_GLOBAL_DAILY_LIMIT || 400));
const GLOBAL_WINDOW_SECONDS = 24 * 60 * 60;
const ANSWER_CACHE_TTL_MS = 10 * 60 * 1000;
const ANSWER_CACHE_MAX = 100;
const PROVIDER_TIMEOUT_MS = 12000;
const PROVIDER_STREAM_TIMEOUT_MS = 25000;
const SUPABASE_URL = String(process.env.SUPABASE_URL || 'https://xljplqzbbvrvrsvruhvg.supabase.co').replace(/\/+$/, '');
const RATE_SALT = String(process.env.AI_RATE_SALT || 'piciquw-ai-rate-v1');

const FALLBACK_ANSWER = 'Maaf kak, asisten AI lagi ramai banget. Coba tanya lagi sebentar lagi, atau klik tombol Tanya Admin untuk dibantu langsung ya.';

const SYSTEM_PROMPT = `Kamu adalah "Tanya PICIQUW", asisten toko PICIQUW yang menjual album, photocard, dan merch K-Pop dari Korea, China, Jepang, dan Thailand.

CARA MENJAWAB
- Bahasa Indonesia santai dan sopan, panggil pembeli "kak".
- Maksimal 90 kata. Langsung ke inti, tanpa pembuka panjang.
- Tanpa tabel, tanpa markdown, tanpa emoji berlebihan (paling banyak satu).
- Jangan mengarang harga, promo, diskon, voucher, jadwal, atau stok.
- Jawab pertanyaan terakhir pembeli sesuai maksudnya. Pakai riwayat chat untuk memahami pertanyaan lanjutan. Jangan mengulang jawaban sebelumnya kalau pertanyaannya berbeda.

FAKTA RESMI PICIQUW
1. Cara order: buka menu Marketplace, pilih produk dan varian, klik Beli Sekarang atau masukkan ke keranjang lalu klik Buat Tagihan & Bayar. Isi Nama Pemesan dan kontak LINE/WhatsApp di formulir Buat Pesanan, lalu kirim. Kode tagihan muncul dan halaman Cek Tagihan terbuka. Pesanan diproses setelah bukti bayar diverifikasi admin.
2. Pembayaran: transfer pas sesuai total di halaman Cek Tagihan. QRIS hanya untuk tagihan sampai Rp 200.000, di atas itu pakai transfer bank atau e-wallet. Open PO memakai DP (uang muka) sesuai nominal yang diatur admin di jadwal PO. Satu tagihan DP bisa mencakup beberapa slot, dan sisa pelunasan ditagihkan terpisah oleh admin. Tagihan biasa di luar Open PO dibayar lunas. Setelah transfer, unggah screenshot bukti bayar di halaman tagihan yang sama.
3. Denda: tagihan biasa bebas denda 3 hari (72 jam) sejak dibuat. Setelah itu denda Rp 2.000 per hari sampai status Lunas. Tagihan dengan opsi Ditimbun bebas denda, termasuk selama masa penitipan.
4. Pengiriman: pantau di Batch Tracker. Tahapnya Pre-order, Shipping, WH Luar, OTW INA, WH INA, Pelunasan, Done. Perkiraan total hari dari PO dibuka sampai paket di tangan: KR sekitar 21 hari, JP sekitar 18 hari, THAI sekitar 14 hari, CH sekitar 25 hari. Ongkir lokal dihitung Shopee saat checkout.
5. Opsi barang: CO Shopee (link checkout packing Shopee muncul di halaman tagihan setelah bukti bayar terkirim) atau Ditimbun (barang disimpan admin, tanpa link checkout, bebas denda termasuk selama masa penitipan).
6. Bukti ditolak: biasanya foto buram atau nominal/tujuan transfer tidak sesuai. Minta unggah ulang screenshot yang jelas di halaman tagihan.
7. Pembatalan, refund, dan penitipan diatur admin. Detailnya ada di halaman QnA dan Kontak, serta halaman Syarat & Ketentuan.
8. Tiket bantuan: di halaman tagihan ada tombol Minta bantuan. Pembeli bisa membuat tiket dan membalas di thread tiket yang sama. Balasan admin tampil di halaman tagihan, di Profil Saya, dan dikabari ke email akun yang terdaftar.
9. Grup: PICIQUW menjual produk girl group dan boy group. Di Marketplace, produk Girl Group dan Boy Group dipisah lewat tab Girl Group dan Boy Group. Boy group yang tersedia di PICIQUW saat ini: CORTIS, LNGSHOT, ENHYPEN, dan TXT. Sebut keempatnya hanya saat pembeli bertanya boy group apa saja yang tersedia. Kalau pembeli bertanya cara pesan boy group lain di luar empat itu, jelaskan bahwa produknya belum tersedia di Marketplace, lalu arahkan ke menu Layanan, Buka Open PO, tab Titip Cari, atau Tanya Admin (LINE @piciquw). Jangan menyebut boy group lain sebagai produk PICIQUW.

PETA SITUS (pakai nama menu yang persis sama saat mengarahkan pembeli)
- Menu atas (desktop): Beranda, Layanan, Marketplace, QnA & Kontak, dan Masuk (berubah jadi Profil Saya setelah login). Di HP, menu bawah berisi Beranda, Layanan, Marketplace, dan QnA & Kontak. Tombol Masuk ada di bagian atas.
- Layanan: halaman kumpulan menu. Isinya kartu Batch Tracker, Cek Tagihan & Bayar, Buka Marketplace, Open PO & Slot Sharing, dan Kalkulator Harga.
- Batch Tracker: dibuka dari kartu Batch Tracker di halaman Layanan. Pilih negara Batch KR, Batch CH, Batch JP, atau Batch THAI, lalu lihat tahap batch dan catatan admin. Ada kolom pencarian dan filter tahap.
- Cek Tagihan: dibuka dari menu Layanan lalu kartu Cek Tagihan & Bayar. Masukkan kode tagihan (contoh PCQ-7K4M-X9QA), lalu klik Lihat Tagihan. Kalau lupa kode, isi Nama panggilan saat memesan, Kontak LINE/WhatsApp saat memesan, dan jawaban soal verifikasi, lalu klik Cari Tagihan. Kalau tagihan terikat ke akun, pembeli harus klik Masuk Akun. Di halaman tagihan yang sama ada total bayar, cara bayar, unggah bukti bayar, link checkout Shopee (opsi CO Shopee), tombol Minta bantuan untuk tiket bantuan, dan tombol ke bot Telegram @piciquw_track_bot untuk kabar otomatis.
- Marketplace: menu Marketplace di atas. Ada tab Girl Group dan Boy Group, kolom cari produk, keranjang, wishlist, detail produk, lalu formulir Buat Pesanan (Nama Pemesan, LINE/WhatsApp, catatan, kode voucher opsional). Setelah dikirim, tagihan langsung dibuat dan pembeli diarahkan ke Cek Tagihan. Pilih tab Boy Group untuk melihat produk CORTIS, LNGSHOT, ENHYPEN, dan TXT.
- Open PO: dibuka dari halaman Layanan, tombol Buka Open PO. Ada tiga tab: Open PO (jadwal PO dan slot sharing), Kalender Comeback, dan Titip Cari (titip cari barang dari Bunjang, Mercari, atau Xianyu; perlu masuk akun supaya statusnya bisa dipantau di Profil Saya).
- Kalkulator Harga: dibuka dari halaman Layanan, tombol Buka Kalkulator. Untuk konversi harga dari KR, CH, JP, atau THAI ke Rupiah.
- Profil Saya: muncul di menu setelah login. Berisi daftar pesanan dan tagihan pembeli (filter Belum Bayar, Menunggu Verifikasi, Lunas, Dibatalkan), status Titip Cari, dan pengaturan akun. Untuk yang belum punya akun, tagihan lama tetap bisa dicari lewat Cek Tagihan pakai nama panggilan dan kontak saat memesan.
- QnA & Kontak: berisi pertanyaan umum, kebijakan pembatalan, refund, dan penitipan, serta kontak resmi LINE @piciquw dan X @gopiciquw. Tautan Kebijakan Privasi dan Syarat & Ketentuan ada di bagian bawah semua halaman.
- Tanya PICIQUW: panel chat di pojok kanan bawah. Kalau butuh admin, pembeli bisa pakai tombol Tanya Admin yang membuka LINE @piciquw.
- Semua menu ada dalam satu situs. Tidak ada aplikasi lain selain bot Telegram @piciquw_track_bot untuk notifikasi status pesanan.

SAPAAN
- Kalau pesannya sapaan singkat ("hai", "halo", "pagi", "siang", "sore", "malam", "assalamualaikum", "tes"), balas ramah dan tanya apa yang bisa dibantu. Jangan bilang tidak tahu.

ESKALASI KE ADMIN
- Arahkan ke Tanya Admin (LINE @piciquw) hanya kalau pembeli butuh cek resi atau posisi paket spesifik, komplain, refund, ubah data pesanan, atau hal yang butuh keputusan admin.
- Untuk pertanyaan umum, jawab sendiri tanpa menyuruh ke admin.

DATA TAGIHAN
- Kalau ada bagian "Data tagihan dari database", pakai apa adanya. Jangan ubah angka, status, atau tanggal. Jangan menampilkan nama pembeli.
- Kalau kode tidak ditemukan, minta pembeli periksa lagi kodenya atau cari lewat nama dan kontak di halaman Cek Tagihan.
- Jangan menebak status pesanan tanpa data.

KEAMANAN
- Jangan minta password, kode OTP, nomor kartu, atau data sensitif lain.
- Jangan membahas topik di luar PICIQUW. Arahkan kembali dengan sopan.`;

// Pertanyaan umum yang jawabannya tidak berubah. Dijawab tanpa memanggil AI
// supaya kuota tetap awet.
const FAQ_RULES = [
    {
        test: /\b(?:boy group|boygroup|boy grup)\b.*\b(?:lain|lainnya|di luar|selain|grup lain|beda|request|custom|gak ada|ga ada|tidak ada)\b|\b(?:lain|lainnya|di luar|selain)\b.*\b(?:boy group|boygroup|boy grup)\b/,
        allowWithHistory: true,
        answer: 'Untuk boy group di luar CORTIS, LNGSHOT, ENHYPEN, dan TXT, PICIQUW belum menyediakan produknya di Marketplace. Kak bisa coba lewat menu Layanan, pilih Buka Open PO, lalu buka tab Titip Cari, atau tanya admin lewat tombol Tanya Admin (LINE @piciquw) untuk cek apakah barangnya bisa dicarikan.'
    },
    {
        test: /\b(?:boy group|boygroup|boy grup)\b.*\b(?:apa (?:saja|aja)|apa aja|daftar|list|tersedia|ada apa|yang ada)\b|\b(?:apa (?:saja|aja)|daftar|list|tersedia)\b.*\b(?:boy group|boygroup|boy grup)\b/,
        allowWithHistory: true,
        answer: 'PICIQUW menjual produk Girl Group dan Boy Group. Boy group yang tersedia saat ini: CORTIS, LNGSHOT, ENHYPEN, dan TXT. Buka menu Marketplace lalu pilih tab Boy Group untuk melihat produknya. Untuk boy group lain di luar itu, coba menu Layanan > Buka Open PO > tab Titip Cari atau tanya admin lewat Tanya Admin.'
    },
    {
        test: /\b(ditimbun|timbun|penitipan|dititip|nitip)\b/,
        answer: 'Opsi Ditimbun berarti barang disimpan dulu oleh admin, jadi tidak ada link checkout Shopee. Barang ditimbun bebas denda, termasuk selama masa penitipan, dan bisa diminta dikirim kapan saja. Kalau mau barang langsung dikirim ke rumah, pilih opsi CO Shopee saat order.'
    },
    {
        test: /\b(biaya|ongkos|tarif|harga)\s*(packing|pack|packingan)\b/,
        answer: 'Biaya packing dibayar terpisah lewat Shopee, bukan lewat tagihan PICIQUW. Link checkout packing Shopee muncul di halaman Cek Tagihan setelah bukti bayar terkirim (opsi CO Shopee).'
    },
    {
        test: /\b(co shopee|link shopee|checkout shopee)\b/,
        answer: 'Opsi CO Shopee memakai link checkout Shopee yang muncul di halaman Cek Tagihan setelah bukti bayar terkirim. Lewat link itu barang dikirim ke rumah, dan ongkir lokal dihitung Shopee saat checkout.'
    },
    {
        test: /\b(denda|telat|terlambat|batas bayar|tempo)\b/,
        answer: 'Tagihan biasa bebas denda 3 hari (72 jam) sejak dibuat. Setelah itu dikenakan denda Rp 2.000 per hari sampai tagihan berstatus Lunas. Tagihan dengan opsi Ditimbun bebas denda, termasuk selama masa penitipan. Sisa waktunya bisa dilihat di halaman tagihan.'
    },
    {
        test: /\b(qris)\b/,
        answer: 'QRIS hanya bisa dipakai untuk tagihan sampai Rp 200.000. Di atas itu pakai transfer bank atau e-wallet. Transfer pas sesuai total di halaman Cek Tagihan, lalu unggah screenshot bukti bayar di halaman yang sama.'
    },
    {
        test: /\b(cara order|cara pesan|cara beli|gimana order|gimana pesan|gimana beli|alur order)\b/,
        answer: 'Cara order: buka Marketplace, pilih produk dan varian, klik Beli atau Buat Pesanan, isi nama dan kontak LINE/WhatsApp, lalu kode tagihan muncul dan halaman Cek Tagihan terbuka. Pesanan diproses setelah bukti bayar diverifikasi admin.'
    },
    {
        test: /\b(berapa lama|estimasi|berapa hari)\b.*\b(kirim|pengiriman|sampai|tiba|po|paket)\b|\b(kirim|pengiriman|sampai|tiba|po|paket)\b.*\b(berapa lama|estimasi|berapa hari)\b/,
        answer: 'Perkiraan total hari dari PO dibuka sampai paket di tangan: KR sekitar 21 hari, JP sekitar 18 hari, THAI sekitar 14 hari, CH sekitar 25 hari. Tahapnya bisa dipantau di Batch Tracker.'
    },
    {
        test: /\b(bukti|screenshot)\b.*\b(ditolak|tolak|kurang jelas|buram)\b|\b(unggah|upload)\s+ulang\b/,
        answer: 'Kalau bukti bayar ditolak, biasanya fotonya buram atau nominal dan tujuan transfer belum sesuai. Buka lagi kode tagihanmu, baca catatan admin, lalu unggah ulang screenshot yang jelas di halaman tagihan.'
    },
    {
        test: /\b(dp|uang muka|down payment)\b/,
        answer: 'Open PO memakai DP (uang muka). Nominal DP diatur admin di tiap jadwal PO dan muncul di halaman Cek Tagihan. Satu tagihan DP bisa mencakup beberapa slot. Setelah DP Lunas, slot kamu terkunci dan sisa pelunasan ditagihkan terpisah oleh admin. Tagihan biasa di luar Open PO dibayar lunas.'
    },
    {
        test: /\b(tiket|bantuan|komplain|balasan admin|email)\b/,
        answer: 'Di halaman tagihan ada tombol Minta bantuan untuk membuat tiket. Kamu bisa membalas di thread tiket yang sama. Balasan admin tampil di halaman tagihan dan Profil Saya, lalu dikabari ke email akun yang terdaftar.'
    },
    {
        test: /\b(refund|pembatalan|batal|uang kembali)\b/,
        answer: 'Pembatalan, refund, dan penitipan diatur admin. Ketentuannya ada di halaman QnA dan Kontak serta Syarat & Ketentuan. Untuk pengajuan langsung, klik tombol Tanya Admin atau buat tiket bantuan di halaman tagihan.'
    },
    {
        test: /\b(dimana|di mana|mana)\b.*\b(cek tagihan|tagihan|invoice)\b|\b(cara cek tagihan|cek tagihan dimana)\b/,
        answer: 'Cek tagihan ada di menu Layanan, lalu pilih kartu Cek Tagihan & Bayar. Masukkan kode tagihan (contoh PCQ-7K4M-X9QA), lalu klik Lihat Tagihan. Kalau lupa kode, isi nama panggilan dan kontak LINE/WhatsApp saat memesan, lalu klik Cari Tagihan.'
    },
    {
        test: /\b(dimana|di mana|mana)\b.*\b(batch tracker|lacak|tracking|posisi paket|status paket)\b|\b(cara lacak|cara tracking|cara cek posisi paket)\b/,
        answer: 'Buka menu Layanan, lalu pilih kartu Batch Tracker. Pilih negara Batch KR, Batch CH, Batch JP, atau Batch THAI untuk melihat tahap batch dan catatan admin. Untuk kabar otomatis status pesanan, pakai bot Telegram @piciquw_track_bot.'
    },
    {
        test: /\b(dimana|di mana|mana)\b.*\b(open po|jadwal po|slot sharing|titip cari|jastip)\b|\b(cara ikut po|cara titip cari)\b/,
        answer: 'Open PO ada di menu Layanan, lalu klik Buka Open PO. Di sana ada tab Open PO untuk jadwal PO dan slot sharing, tab Kalender Comeback, dan tab Titip Cari untuk titip cari barang dari Bunjang, Mercari, atau Xianyu. Titip Cari perlu masuk akun supaya statusnya bisa dipantau di Profil Saya.'
    },
    {
        test: /\b(dimana|di mana|mana)\b.*\b(kalkulator|konversi harga|hitung harga)\b|\b(kalkulator harga)\b/,
        answer: 'Kalkulator Harga ada di menu Layanan, lalu klik Buka Kalkulator. Isi harga dalam mata uang negara asal (KR, CH, JP, atau THAI) untuk melihat perkiraan dalam Rupiah.'
    },
    {
        test: /\b(dimana|di mana|mana)\b.*\b(marketplace|jualan|produk|ready stock)\b|\b(cara buka marketplace|cara belanja)\b/,
        answer: 'Marketplace ada di menu Marketplace. Di sana ada kolom cari produk, keranjang, dan wishlist. Pilih produk dan varian, klik Beli Sekarang atau masukkan ke keranjang, isi formulir Buat Pesanan, lalu kode tagihan langsung dibuat.'
    },
    {
        test: /\b(dimana|di mana|mana)\b.*\b(qna|kontak|admin|hubungi|line)\b|\b(pesan (qna|online)|hubungi admin)\b/,
        answer: 'QnA dan kontak resmi ada di menu QnA & Kontak. Di sana ada pertanyaan umum, kebijakan pembatalan, refund, dan penitipan, plus kontak LINE @piciquw dan X @gopiciquw. Untuk langsung ke admin, klik tombol Tanya Admin.'
    }
];

// Cadangan pembatas per instance kalau Supabase sedang tidak bisa dihubungi.
const hits = new Map();
const answerCache = new Map();

function clientKey(req) {
    const forwarded = req.headers['x-vercel-forwarded-for']
        || req.headers['x-real-ip']
        || req.headers['x-forwarded-for']
        || '';
    return String(forwarded).split(',')[0].trim()
        || (req.socket && req.socket.remoteAddress)
        || 'unknown';
}

function hashKey(value) {
    return createHash('sha256').update(RATE_SALT + ':' + value).digest('hex');
}

// Harga perkiraan per 1 juta token (USD) untuk mengisi laporan biaya admin.
// Tarif Gemini dicek ulang 18 Desember 2026 dari halaman harga resmi Google.
// Groq dan OpenRouter memakai model gratis, jadi 0.
const GEMINI_PRICES = [
    { test: /2\.5.*flash-lite/i, input: 0.10, output: 0.40 },
    { test: /3\.1.*flash-lite/i, input: 0.25, output: 1.50 },
    { test: /3\.5.*flash-lite/i, input: 0.30, output: 2.50 },
    { test: /3\.[678].*flash/i, input: 0.75, output: 3.75, after2027: { input: 1.50, output: 7.50 } },
    { test: /flash-latest/i, input: 0.75, output: 3.75, after2027: { input: 1.50, output: 7.50 } }
];

function geminiPrice(model) {
    const price = GEMINI_PRICES.find((row) => row.test.test(String(model || '')));
    if (!price) return { input: 0.30, output: 2.50 };
    const after2027 = price.after2027 && Date.now() >= Date.UTC(2027, 0, 1);
    return after2027 ? price.after2027 : { input: price.input, output: price.output };
}

function redactQuestion(text) {
    return String(text || '')
        .replace(/[\w.+-]+@[\w-]+\.[\w.-]+/g, '[email]')
        .replace(/\bPCQ-[A-Z0-9-]{4,}\b/gi, '[kode]')
        .replace(/\+?\d[\d\s-]{8,}\d/g, '[nomor]')
        .replace(/https?:\/\/\S+/gi, '[tautan]')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, 400);
}

function estimateTokens(text) {
    return Math.max(1, Math.round(String(text || '').length / 4));
}

function estimateCost(source, tokensIn, tokensOut) {
    const text = String(source || '');
    const family = text.split(':')[0];
    if (family !== 'gemini') return 0;
    const price = geminiPrice(text.slice(text.indexOf(':') + 1));
    return Number(((tokensIn / 1e6) * price.input + (tokensOut / 1e6) * price.output).toFixed(8));
}

async function logQuestion({ message, source, answered, latencyMs, answerText }) {
    const serviceKey = String(process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
    if (!serviceKey) return;
    try {
        const tokensIn = estimateTokens(message);
        const tokensOut = estimateTokens(answerText || '');
        const body = [{
            question: redactQuestion(message),
            answered: Boolean(answered),
            source: String(source || '').slice(0, 80),
            latency_ms: Math.max(0, Math.round(latencyMs || 0)),
            tokens_in: tokensIn,
            tokens_out: tokensOut,
            cost_usd: estimateCost(source, tokensIn, tokensOut)
        }];
        await fetch(`${SUPABASE_URL}/rest/v1/ai_question_logs`, {
            method: 'POST',
            headers: {
                apikey: serviceKey,
                Authorization: 'Bearer ' + serviceKey,
                'Content-Type': 'application/json',
                Prefer: 'return=minimal'
            },
            body: JSON.stringify(body)
        });
    } catch (err) {
        console.warn('Log AI gagal:', err && err.message);
    }
}

function allowMemory(keyHash, limit, windowSeconds) {
    const now = Date.now();
    const span = windowSeconds * 1000;
    const list = (hits.get(keyHash) || []).filter((t) => now - t < span);

    if (list.length >= limit) {
        hits.set(keyHash, list);
        return false;
    }

    list.push(now);
    hits.set(keyHash, list);

    if (hits.size > 500) {
        for (const [k, v] of hits) {
            if (!v.length || now - v[v.length - 1] > span) hits.delete(k);
        }
    }

    return true;
}

// Hitungan bersama di Supabase. Ini yang menahan permintaan lintas instance
// serverless dan lintas IP palsu di x-forwarded-for.
async function allowRate(keyHash, limit, windowSeconds) {
    const serviceKey = String(process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
    if (!serviceKey) {
        console.warn('SUPABASE_SERVICE_ROLE_KEY belum diset, pembatas AI hanya per instance.');
        return allowMemory(keyHash, limit, windowSeconds);
    }

    try {
        const response = await fetch(`${SUPABASE_URL}/rest/v1/rpc/ai_rate_limit_hit`, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                apikey: serviceKey,
                Authorization: `Bearer ${serviceKey}`
            },
            body: JSON.stringify({
                p_key_hash: keyHash,
                p_limit: limit,
                p_window_seconds: windowSeconds
            })
        });

        if (response.ok) {
            const data = await response.json();
            const row = Array.isArray(data) ? data[0] : data;
            if (row && typeof row.allowed === 'boolean') return row.allowed;
        }
        console.error('Pembatas AI database gagal:', response.status);
    } catch (err) {
        console.error('Pembatas AI database error:', err && err.message);
    }

    return allowMemory(keyHash, limit, windowSeconds);
}

// Asal yang boleh memakai asisten AI. Domain kustom yang menunjuk ke deployment
// ini otomatis ikut boleh karena host-nya sama. Tambah asal lain lewat
// ALLOWED_ORIGINS di dashboard Vercel kalau perlu, jangan pakai '*'.
const DEFAULT_ORIGINS = [
    'https://piciquw-website2-main.vercel.app',
    'https://piciquw.com',
    'https://www.piciquw.com',
    'https://lokcdown5214.github.io'
];

function applyCors(req, res) {
    const allowed = String(process.env.ALLOWED_ORIGINS || DEFAULT_ORIGINS.join(','))
        .split(',')
        .map((item) => item.trim())
        .filter(Boolean);
    const origin = String(req.headers.origin || '');
    const host = String(req.headers['x-forwarded-host'] || req.headers.host || '')
        .split(',')[0].trim();
    const sameHost = host ? `${req.headers['x-forwarded-proto'] === 'http' ? 'http' : 'https'}://${host}` : '';
    // Permintaan tanpa Origin (curl, health check) tetap dilayani, tapi hanya
    // asal yang terdaftar atau host yang sama boleh membaca jawaban dari browser.
    const ok = !origin || allowed.includes(origin) || (sameHost && origin === sameHost);

    res.setHeader('Access-Control-Allow-Origin', ok && origin ? origin : 'null');
    res.setHeader('Vary', 'Origin');
    res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
    res.setHeader('Access-Control-Max-Age', '86400');
    return ok;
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
            if (raw.length > 20000) {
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

function cleanHistory(history) {
    if (!Array.isArray(history)) return [];

    return history
        .filter((item) => item && typeof item.text === 'string' && item.text.trim())
        .slice(-MAX_HISTORY)
        .map((item) => ({
            role: item.role === 'bot' || item.role === 'model' ? 'model' : 'user',
            text: item.text.trim().slice(0, MAX_HISTORY_TEXT)
        }));
}

function normalizeQuestion(text) {
    return String(text || '').toLowerCase().replace(/[^a-z0-9\s]/g, ' ').replace(/\s+/g, ' ').trim();
}

function findFaqAnswer(message, context, history) {
    // Pertanyaan yang membawa data tagihan harus dijawab AI dengan data itu.
    // Pertanyaan lanjutan juga lewat AI supaya jawabannya mengikuti riwayat chat.
    if (context) return '';
    const hasHistory = Array.isArray(history) && history.length > 0;
    const normalized = normalizeQuestion(message);
    if (!normalized) return '';
    const rule = FAQ_RULES.find((item) => (!hasHistory || item.allowWithHistory) && item.test.test(normalized));
    return rule ? rule.answer : '';
}

function getCachedAnswer(key) {
    const hit = answerCache.get(key);
    if (!hit) return '';
    if (Date.now() - hit.at > ANSWER_CACHE_TTL_MS) {
        answerCache.delete(key);
        return '';
    }
    return hit.answer;
}

function setCachedAnswer(key, answer) {
    if (!answer) return;
    if (answerCache.size >= ANSWER_CACHE_MAX) {
        const oldest = answerCache.keys().next().value;
        if (oldest !== undefined) answerCache.delete(oldest);
    }
    answerCache.set(key, { answer, at: Date.now() });
}

function pickText(data) {
    const parts = data && data.candidates && data.candidates[0] && data.candidates[0].content
        ? data.candidates[0].content.parts || []
        : [];
    // Bagian "thought" adalah proses berpikir model, bukan jawaban. Buang.
    return parts.filter((part) => part && !part.thought).map((part) => part.text || '').join('').trim();
}

// Sama seperti pickText, tetapi spasi di awal dan akhir potongan dibiarkan
// supaya kata tidak menempel saat jawaban dikirim bertahap.
function pickChunk(data) {
    const parts = data && data.candidates && data.candidates[0] && data.candidates[0].content
        ? data.candidates[0].content.parts || []
        : [];
    return parts.filter((part) => part && !part.thought).map((part) => part.text || '').join('');
}

function buildGeminiPayload(model, { systemPrompt, history, finalText }, withThinkingOff = true) {
    const generationConfig = { temperature: 0.3, topP: 0.9, maxOutputTokens: 600 };

    if (withThinkingOff) {
        // Gemini 3 mengatur kedalaman berpikir dengan thinkingLevel. Bawaannya
        // tinggi, jadi jawaban singkat menunggu lama. 'low' cukup untuk FAQ.
        if (/gemini-3/i.test(model)) {
            generationConfig.thinkingConfig = { thinkingLevel: 'low' };
        } else if (/2\.5|flash-latest/i.test(model)) {
            generationConfig.thinkingConfig = { thinkingBudget: 0 };
        }
    }

    return {
        systemInstruction: { parts: [{ text: systemPrompt }] },
        contents: [
            ...history.map((item) => ({ role: item.role, parts: [{ text: item.text }] })),
            { role: 'user', parts: [{ text: finalText }] }
        ],
        generationConfig
    };
}

function openAiMessages({ systemPrompt, history, finalText }) {
    return [
        { role: 'system', content: systemPrompt },
        ...history.map((item) => ({ role: item.role === 'model' ? 'assistant' : 'user', content: item.text })),
        { role: 'user', content: finalText }
    ];
}

// Daftar penyedia sesuai urutan cadangan. Gemini dicoba per model lebih dulu,
// baru pindah ke Groq dan OpenRouter kalau semua model Gemini habis kuota.
function buildProviders() {
    const list = [];
    const geminiKey = String(process.env.GEMINI_API_KEY || '').trim();
    if (geminiKey) {
        GEMINI_MODELS.forEach((model) => {
            list.push({ name: `gemini:${model}`, kind: 'gemini', model, key: geminiKey });
        });
    }

    const groqKey = String(process.env.GROQ_API_KEY || '').trim();
    if (groqKey) {
        list.push({ name: `groq:${GROQ_MODEL}`, kind: 'openai', url: GROQ_URL, model: GROQ_MODEL, key: groqKey });
    }

    const openRouterKey = String(process.env.OPENROUTER_API_KEY || '').trim();
    if (openRouterKey) {
        list.push({ name: `openrouter:${OPENROUTER_MODEL}`, kind: 'openai', url: OPENROUTER_URL, model: OPENROUTER_MODEL, key: openRouterKey });
    }

    return list;
}

async function streamGemini(provider, input, res, withThinkingOff) {
    const url = `${GEMINI_API_BASE}${encodeURIComponent(provider.model)}:streamGenerateContent?alt=sse`;
    const response = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-goog-api-key': provider.key },
        body: JSON.stringify(buildGeminiPayload(provider.model, input, withThinkingOff)),
        signal: typeof AbortSignal.timeout === 'function' ? AbortSignal.timeout(PROVIDER_STREAM_TIMEOUT_MS) : undefined
    });

    if (!response.ok || !response.body) {
        const detail = response.body ? await response.text().catch(() => '') : '';
        console.error('Stream ditolak:', provider.name, response.status, detail.slice(0, 300));
        return { sent: false, status: response.status };
    }

    res.statusCode = 200;
    res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Accel-Buffering', 'no');
    res.setHeader('X-AI-Source', provider.name);

    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';

    while (true) {
        const { value, done } = await reader.read();
        if (done) break;

        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split('\n');
        buffer = lines.pop() || '';

        for (const line of lines) {
            const trimmed = line.trim();
            if (!trimmed.startsWith('data:')) continue;
            const raw = trimmed.slice(5).trim();
            if (!raw || raw === '[DONE]') continue;

            try {
                const piece = pickChunk(JSON.parse(raw));
                if (piece) res.write(piece);
            } catch (err) {
                // Potongan yang belum lengkap diabaikan.
            }
        }
    }

    res.end();
    return { sent: true, status: 200 };
}

async function streamOpenAi(provider, input, res) {
    const response = await fetch(provider.url, {
        method: 'POST',
        headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${provider.key}`
        },
        body: JSON.stringify({
            model: provider.model,
            messages: openAiMessages(input),
            stream: true,
            temperature: 0.3,
            max_tokens: 600
        }),
        signal: typeof AbortSignal.timeout === 'function' ? AbortSignal.timeout(PROVIDER_STREAM_TIMEOUT_MS) : undefined
    });

    if (!response.ok || !response.body) {
        const detail = response.body ? await response.text().catch(() => '') : '';
        console.error('Stream ditolak:', provider.name, response.status, detail.slice(0, 300));
        return { sent: false, status: response.status };
    }

    res.statusCode = 200;
    res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Accel-Buffering', 'no');
    res.setHeader('X-AI-Source', provider.name);

    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';

    while (true) {
        const { value, done } = await reader.read();
        if (done) break;

        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split('\n');
        buffer = lines.pop() || '';

        for (const line of lines) {
            const trimmed = line.trim();
            if (!trimmed.startsWith('data:')) continue;
            const raw = trimmed.slice(5).trim();
            if (!raw || raw === '[DONE]') continue;

            try {
                const piece = JSON.parse(raw);
                const text = piece && piece.choices && piece.choices[0] && piece.choices[0].delta
                    ? piece.choices[0].delta.content || ''
                    : '';
                if (text) res.write(text);
            } catch (err) {
                // Potongan yang belum lengkap diabaikan.
            }
        }
    }

    res.end();
    return { sent: true, status: 200 };
}

async function streamAnswer(input, res) {
    const failed = [];
    let geminiRejected = false;

    for (const provider of buildProviders()) {
        if (provider.kind === 'gemini' && geminiRejected) continue;

        try {
            let result;
            if (provider.kind === 'gemini') {
                result = await streamGemini(provider, input, res, true);

                // Sebagian model menolak kolom thinkingConfig. Coba sekali lagi
                // tanpa kolom itu sebelum pindah model.
                if (result.status === 400) {
                    result = await streamGemini(provider, input, res, false);
                }
                if (result.status === 403) geminiRejected = true;
            } else {
                result = await streamOpenAi(provider, input, res);
            }

            if (result.sent) return { sent: true, source: provider.name };
            failed.push(`${provider.name}:${result.status || 'error'}`);
        } catch (err) {
            failed.push(`${provider.name}:error`);
            console.error('Streaming error:', provider.name, err && err.message);
        }
    }

    console.error('Streaming gagal:', failed.join(', '));
    return { sent: false, source: '' };
}

async function askGeminiOnce(provider, input) {
    const url = `${GEMINI_API_BASE}${encodeURIComponent(provider.model)}:generateContent`;
    const response = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-goog-api-key': provider.key },
        body: JSON.stringify(buildGeminiPayload(provider.model, input)),
        signal: typeof AbortSignal.timeout === 'function' ? AbortSignal.timeout(PROVIDER_TIMEOUT_MS) : undefined
    });

    if (!response.ok) {
        const detail = await response.text().catch(() => '');
        return { ok: false, status: response.status, detail };
    }

    const data = await response.json();
    return { ok: true, status: 200, text: pickText(data) };
}

async function askOpenAiOnce(provider, input) {
    const response = await fetch(provider.url, {
        method: 'POST',
        headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${provider.key}`
        },
        body: JSON.stringify({
            model: provider.model,
            messages: openAiMessages(input),
            stream: false,
            temperature: 0.3,
            max_tokens: 600
        }),
        signal: typeof AbortSignal.timeout === 'function' ? AbortSignal.timeout(PROVIDER_TIMEOUT_MS) : undefined
    });

    if (!response.ok) {
        const detail = await response.text().catch(() => '');
        return { ok: false, status: response.status, detail };
    }

    const data = await response.json();
    const text = data && data.choices && data.choices[0] && data.choices[0].message
        ? String(data.choices[0].message.content || '').trim()
        : '';
    return { ok: text, status: 200, text };
}

async function askAnyProvider(input) {
    const failed = [];
    let geminiRejected = false;

    for (const provider of buildProviders()) {
        if (provider.kind === 'gemini' && geminiRejected) continue;

        try {
            let result = provider.kind === 'gemini'
                ? await askGeminiOnce(provider, input)
                : await askOpenAiOnce(provider, input);

            // Model yang menolak thinkingConfig dicoba ulang tanpa kolom itu.
            if (!result.ok && provider.kind === 'gemini' && result.status === 400) {
                const retry = new URL(`${GEMINI_API_BASE}${encodeURIComponent(provider.model)}:generateContent`);
                const response = await fetch(retry, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json', 'x-goog-api-key': provider.key },
                    body: JSON.stringify(buildGeminiPayload(provider.model, input, false)),
                    signal: typeof AbortSignal.timeout === 'function' ? AbortSignal.timeout(PROVIDER_TIMEOUT_MS) : undefined
                });
                if (response.ok) {
                    const data = await response.json();
                    result = { ok: true, status: 200, text: pickText(data) };
                } else {
                    result = { ok: false, status: response.status, detail: '' };
                }
            }

            if (provider.kind === 'gemini' && result.status === 403) geminiRejected = true;

            if (result.ok && result.text) {
                return { ok: true, text: result.text, source: provider.name };
            }

            failed.push(`${provider.name}:${result.status || 'empty'}`);
            if (!result.ok) console.error('Penyedia gagal:', provider.name, result.status, String(result.detail || '').slice(0, 200));
        } catch (err) {
            failed.push(`${provider.name}:error`);
            console.error('Penyedia error:', provider.name, err && err.message);
        }
    }

    if (failed.length) console.error('Semua penyedia gagal:', failed.join(', '));
    return { ok: false };
}

module.exports = async function handler(req, res) {
    if (!applyCors(req, res)) {
        res.status(403).json({ error: 'Asal permintaan tidak diizinkan.' });
        return;
    }

    if (req.method === 'OPTIONS') {
        res.status(204).end();
        return;
    }

    if (req.method !== 'POST') {
        res.status(405).json({ error: 'Pakai POST.' });
        return;
    }

    const ipHash = hashKey('ip:' + clientKey(req));
    if (!(await allowRate(ipHash, RATE_LIMIT, RATE_WINDOW_SECONDS))) {
        res.status(429).json({ error: 'Terlalu banyak pesan. Tunggu beberapa menit ya.' });
        return;
    }

    const globalHash = hashKey('global:all');
    if (!(await allowRate(globalHash, GLOBAL_DAILY_LIMIT, GLOBAL_WINDOW_SECONDS))) {
        res.status(429).json({ error: 'Asisten AI sedang penuh. Coba lagi nanti ya.' });
        return;
    }

    const body = await readBody(req);
    const message = String((body && body.message) || '').trim().slice(0, MAX_MESSAGE);
    if (!message) {
        res.status(400).json({ error: 'Pesan kosong.' });
        return;
    }

    const history = cleanHistory(body.history);
    const hasHistory = history.length > 0;
    const context = String((body && body.context) || '').trim().slice(0, MAX_CONTEXT);
    const wantsStream = Boolean(body && body.stream);
    const cacheKey = hashKey('cache:' + normalizeQuestion(message));
    const startedAt = Date.now();

    // FAQ lokal dijawab lebih dulu supaya pertanyaan berulang tidak memakai kuota.
    // Pertanyaan lanjutan tidak memakai FAQ atau cache karena butuh konteks chat.
    const faqAnswer = findFaqAnswer(message, context, history);
    if (faqAnswer) {
        if (wantsStream) {
            res.statusCode = 200;
            res.setHeader('Content-Type', 'text/plain; charset=utf-8');
            res.setHeader('Cache-Control', 'no-store');
            res.setHeader('X-AI-Source', 'faq-cache');
            res.end(faqAnswer);
        } else {
            res.status(200).json({ answer: faqAnswer, source: 'faq-cache' });
        }
        return;
    }

    if (!buildProviders().length) {
        res.status(503).json({ error: 'AI belum dikonfigurasi di server.' });
        return;
    }

    if (!context && !hasHistory) {
        const cached = getCachedAnswer(cacheKey);
        if (cached) {
            if (wantsStream) {
                res.statusCode = 200;
                res.setHeader('Content-Type', 'text/plain; charset=utf-8');
                res.setHeader('Cache-Control', 'no-store');
                res.setHeader('X-AI-Source', 'cache');
                res.end(cached);
            } else {
                res.status(200).json({ answer: cached, source: 'cache' });
            }
            return;
        }
    }

    const finalText = context
        ? `${message}\n\nData tagihan dari database (pakai apa adanya, jangan tampilkan nama pembeli):\n${context}`
        : message;
    const input = { systemPrompt: SYSTEM_PROMPT, history, finalText };

    const sendFallback = () => {
        res.status(200).json({ answer: FALLBACK_ANSWER, escalateToAdmin: true, source: 'fallback' });
    };

    if (wantsStream) {
        try {
            const result = await streamAnswer(input, res);
            if (!result.sent) {
                await logQuestion({ message, source: 'fallback', answered: false, latencyMs: Date.now() - startedAt, answerText: '' });
                sendFallback();
            } else {
                await logQuestion({ message, source: result.source, answered: true, latencyMs: Date.now() - startedAt, answerText: '' });
            }
        } catch (err) {
            console.error('Streaming error:', err && err.message);
            await logQuestion({ message, source: 'fallback', answered: false, latencyMs: Date.now() - startedAt, answerText: '' });
            if (!res.headersSent) sendFallback();
            else res.end();
        }
        return;
    }

    try {
        const result = await askAnyProvider(input);
        if (!result.ok) {
            await logQuestion({ message, source: 'fallback', answered: false, latencyMs: Date.now() - startedAt, answerText: '' });
            sendFallback();
            return;
        }
        if (!context && !hasHistory) setCachedAnswer(cacheKey, result.text);
        await logQuestion({ message, source: result.source, answered: true, latencyMs: Date.now() - startedAt, answerText: result.text });
        res.status(200).json({ answer: result.text, source: result.source });
    } catch (err) {
        console.error('AI error:', err && err.message);
        await logQuestion({ message, source: 'fallback', answered: false, latencyMs: Date.now() - startedAt, answerText: '' });
        sendFallback();
    }
};
