// Panel "Tanya PICIQUW" di pojok kanan bawah.
//
// Kode ini dipisah dari js/app.js karena baru dipakai setelah tombol bantuan
// ditekan. app.js memuatnya lewat loadChatModule() saat itu, jadi JS awal
// lebih ringan. Semua nama fungsi yang dipakai data-act tetap tersedia lewat
// window.PICIQUW_CHAT.
(function () {
const CS_HIDDEN_KEY = 'piciquw-cs-hidden';
const CS_ADMIN_URL = 'https://line.me/ti/p/xB6NJvKz2t';

// Kata yang terlalu umum, tidak dipakai untuk mencocokkan pertanyaan.
const CS_STOPWORDS = new Set([
    'yang', 'untuk', 'saya', 'aku', 'kak', 'kaka', 'min', 'admin', 'piciquw', 'gimana', 'bagaimana',
    'apa', 'itu', 'ini', 'bisa', 'kah', 'dong', 'ya', 'nya', 'dengan', 'atau', 'dan', 'dari', 'kalau',
    'mau', 'ingin', 'gak', 'ga', 'tidak', 'engga', 'adalah', 'cara', 'berapa', 'kapan', 'dimana', 'mana',
    'sudah', 'belum', 'harus', 'cukup', 'juga', 'sih', 'deh', 'aja', 'saja', 'punya', 'kamu', 'kau',
    'kami', 'kita', 'ada', 'buat', 'bikin', 'nih', 'tuh', 'kok', 'kenapa', 'napa', 'tolong', 'minta',
    'boleh', 'pakai', 'bagi', 'pada', 'sama', 'biar', 'jadi', 'masih', 'the', 'and', 'you'
]);

// Jawaban inti. QnA dari admin dan kebijakan refund ditambahkan saat diminta,
// supaya teks terbaru dari Dashboard ikut terpakai.
const CS_KNOWLEDGE = [
    {
        id: 'order',
        title: 'Cara order',
        desc: 'Ikut PO & isi form order',
        icon: 'package',
        keywords: ['order', 'pesan', 'pesanan', 'beli', 'belanja', 'checkout', 'po', 'preorder', 'keranjang', 'marketplace', 'form', 'cara order'],
        answer: '<strong>Cara order di PICIQUW:</strong><br>1. Buka menu <strong>Marketplace</strong>.<br>2. Pilih produk &amp; variannya, lalu klik <strong>Beli</strong> (atau masukkan ke keranjang).<br>3. Isi nama, kontak LINE/WhatsApp, dan catatan, lalu klik <strong>Buat Pesanan</strong>.<br>4. Kode tagihan langsung muncul dan kamu diarahkan ke halaman <strong>Cek Tagihan</strong>.<br><br>Pesanan diproses setelah bukti bayar diverifikasi admin.'
    },
    {
        id: 'bayar',
        title: 'Pembayaran',
        desc: 'QRIS, transfer bank & e-wallet',
        icon: 'credit-card',
        keywords: ['bayar', 'pembayaran', 'transfer', 'qris', 'rekening', 'bank', 'ewallet', 'e-wallet', 'dana', 'ovo', 'gopay', 'shopeepay', 'nominal', 'lunas', 'dp', 'cicil'],
        answer: 'Pembayaran lewat halaman <strong>Cek Tagihan</strong>: masukkan kode tagihan (contoh <code>PCQ-7K4M-X9QA</code>), lalu transfer <strong>pas</strong> sesuai total yang tertera.<br><br>&bull; <strong>QRIS</strong> hanya untuk tagihan sampai <strong>Rp 200.000</strong>; di atas itu pakai transfer bank / e-wallet.<br>&bull; <strong>Open PO</strong> memakai <strong>DP (uang muka)</strong> sesuai nominal di jadwal PO. Satu tagihan DP bisa mencakup beberapa slot, dan sisa pelunasan ditagihkan terpisah oleh admin. Tagihan biasa di luar Open PO dibayar lunas.<br>&bull; Setelah transfer, unggah screenshot bukti bayar di halaman tagihan yang sama.'
    },
    {
        id: 'tiket',
        title: 'Tiket bantuan',
        desc: 'Bantuan & balasan admin',
        icon: 'life-buoy',
        keywords: ['tiket', 'bantuan', 'komplain', 'email', 'balasan', 'minta bantuan'],
        answer: 'Di halaman tagihan ada tombol <strong>Minta bantuan</strong> untuk membuat tiket. Kamu bisa membalas di thread tiket yang sama. Balasan admin tampil di halaman tagihan dan <strong>Profil Saya</strong>, lalu dikabari ke email akun yang terdaftar.'
    },
    {
        id: 'kirim',
        title: 'Pengiriman',
        desc: 'Estimasi barang sampai',
        icon: 'truck',
        keywords: ['kirim', 'pengiriman', 'ongkir', 'paket', 'resi', 'batch', 'tracker', 'estimasi', 'lama', 'sampai', 'gudang', 'konsolidasi', 'shipping', 'otw', 'done', 'wh'],
        answer: 'Alur paket bisa dipantau di menu <strong>Batch Tracker</strong> (KR, CH, JP, THAI). Tahapannya: <strong>Pre-order &rarr; Shipping &rarr; WH Luar &rarr; OTW INA &rarr; WH INA &rarr; Pelunasan &rarr; Done</strong>.<br><br>Pengiriman ke rumah dilakukan lewat <strong>checkout Shopee</strong> memakai link packing yang muncul di halaman tagihan (opsi CO Shopee). Ongkir lokal dihitung Shopee saat checkout.'
    },
    {
        id: 'shopee',
        title: 'CO Shopee',
        desc: 'Checkout barang via Shopee',
        icon: 'shopping-bag',
        keywords: ['shopee', 'packing', 'link', 'ditimbun', 'titip', 'simpan', 'penitipan', 'co'],
        answer: '<strong>CO Shopee</strong> &mdash; link checkout packing Shopee langsung muncul di halaman Cek Tagihan begitu bukti bayar terkirim, lalu barang dikirim ke rumah lewat Shopee.<br><br><strong>Ditimbun</strong> &mdash; barang disimpan dulu oleh admin, jadi tidak ada link checkout. Barang bisa diminta dikirim kapan saja.'
    },
    {
        id: 'cektagihan',
        title: 'Cek tagihan',
        desc: 'Lupa kode tagihan',
        icon: 'receipt',
        keywords: ['tagihan', 'invoice', 'kode', 'lupa', 'cek', 'lihat'],
        answer: 'Buka menu <strong>Cek Tagihan</strong>, masukkan <strong>kode tagihan</strong> (contoh <code>PCQ-7K4M-X9QA</code>), lalu klik <strong>Lihat Tagihan</strong>.<br><br>Lupa kodenya? Isi nama + kontak yang dipakai saat memesan di formulir pencarian tagihan pada halaman yang sama.'
    },
    {
        id: 'denda',
        title: 'Denda telat',
        desc: 'Batas 3 hari & denda harian',
        icon: 'alarm-clock',
        keywords: ['denda', 'telat', 'terlambat', 'batas', 'tempo', 'grace', '72', 'penalti', 'hari'],
        answer: 'Tagihan bebas denda <strong>3 hari (72 jam)</strong> sejak dibuat. Lewat dari itu dikenakan <strong>Rp 2.000 per hari</strong> sampai tagihan ditandai <strong>Lunas</strong>.<br><br>Tagihan dengan opsi <strong>Ditimbun</strong> bebas denda, termasuk selama masa penitipan.<br><br>Sisa waktunya bisa dilihat langsung di halaman tagihan.'
    },
    {
        id: 'bukti',
        title: 'Bukti ditolak',
        desc: 'Upload ulang bukti bayar',
        icon: 'image',
        keywords: ['bukti', 'ditolak', 'tolak', 'upload', 'unggah', 'screenshot', 'foto', 'verifikasi', 'buram', 'blur'],
        answer: 'Kalau status tagihanmu <strong>Bukti Ditolak</strong>, biasanya fotonya buram atau nominal/tujuan transfer belum sesuai.<br><br>Buka lagi kode tagihanmu, baca catatan admin, lalu unggah ulang screenshot bukti bayar yang jelas. Kalau masih ditolak, tanya admin lewat LINE ya.'
    },
    {
        id: 'refund',
        title: 'Pembatalan & refund',
        desc: 'Aturan batal / refund',
        icon: 'rotate-ccw',
        keywords: ['refund', 'batal', 'pembatalan', 'uang', 'kembali', 'cancel', 'retur', 'penitipan', 'ganti'],
        answer: 'Kebijakan pembatalan, refund, dan penitipan diatur admin dan bisa dibaca lengkap di halaman <strong>QnA &amp; Kontak</strong>.'
    },
    {
        id: 'akun',
        title: 'Akun & pesanan',
        desc: 'Masuk, riwayat pesanan',
        icon: 'user-round',
        keywords: ['akun', 'masuk', 'login', 'daftar', 'riwayat', 'history', 'line', 'password', 'sandi', 'lupa password'],
        answer: 'Klik <strong>Masuk</strong> di menu untuk daftar/masuk (bisa juga dengan LINE). Setelah masuk, tombolnya berubah jadi <strong>Profil Saya</strong> dan semua tagihanmu terkumpul di sana.<br><br>Tidak mau pakai akun? Cek tagihan tetap bisa lewat menu <strong>Cek Tagihan</strong> dengan nama + kontak saat memesan.'
    },
    {
        id: 'grup',
        title: 'Girl Group & Boy Group',
        desc: 'Grup yang tersedia di PICIQUW',
        icon: 'star',
        keywords: ['girl group', 'boy group', 'boygroup', 'girlgroup', 'grup', 'artis', 'artist', 'cortis', 'lngshot', 'enhypen', 'txt'],
        answer: 'PICIQUW menjual produk <strong>Girl Group</strong> dan <strong>Boy Group</strong>. Boy group yang tersedia saat ini: <strong>CORTIS, LNGSHOT, ENHYPEN, dan TXT</strong>. Di menu <strong>Marketplace</strong>, produk dipisah lewat tab <strong>Girl Group</strong> dan <strong>Boy Group</strong>.<br><br>Untuk boy group lain di luar itu, coba menu <strong>Layanan &gt; Buka Open PO &gt; tab Titip Cari</strong> atau tanya admin lewat tombol <strong>Tanya Admin</strong>.'
    },
    {
        id: 'admin',
        title: 'Tanya admin',
        desc: 'LINE @piciquw',
        icon: 'headset',
        keywords: ['admin', 'line', 'kontak', 'hubungi', 'cs', 'customer service', 'manusia', 'orang', 'wa', 'whatsapp', 'nomor'],
        answer: 'Admin PICIQUW aktif di <strong>LINE @piciquw</strong>. Klik <a href="https://line.me/ti/p/xB6NJvKz2t" target="_blank" rel="noopener noreferrer">di sini</a> untuk langsung membuka chat admin, atau klik tombol <strong>Tanya Admin</strong> di kanan bawah.'
    }
];

// Topik yang tampil di awal panel chat.
const CS_POPULAR_TOPICS = ['order', 'bayar', 'kirim', 'shopee'];

function csNormalize(text) {
    return String(text || '').toLowerCase().replace(/[^a-z0-9\s]/g, ' ').replace(/\s+/g, ' ').trim();
}

function csTokens(text) {
    return csNormalize(text).split(' ').filter(word => word.length >= 3 && !CS_STOPWORDS.has(word));
}

// QnA yang dipublikasikan admin + kebijakan refund ikut dijadikan sumber jawaban.
function getCsKnowledge() {
    const entries = CS_KNOWLEDGE.map(item => ({ ...item, keywords: [...item.keywords] }));

    const policies = getActivePolicies();
    if (policies.length) {
        const refund = entries.find(item => item.id === 'refund');
        if (refund) {
            refund.answer += '<br><br><strong>Kebijakan dari admin:</strong><br>' + policies.slice(0, 3).map(policy =>
                '&bull; <strong>' + escapeHtml(policy.question) + '</strong><br>' + escapeHtml(policy.answer).replace(/\r?\n/g, '<br>')
            ).join('<br><br>');
        }
    }

    (state.qnaItems || [])
        .filter(item => item && item.is_published && String(item.question || '').trim() && String(item.answer || '').trim())
        .slice(0, 40)
        .forEach(item => {
            entries.push({
                id: 'qna-' + item.id,
                title: item.question,
                desc: '',
                icon: 'help-circle',
                keywords: csTokens(item.question),
                answer: item.answer
            });
        });

    return entries;
}

function csScore(entry, tokens, normalizedQuery) {
    const bag = new Set();
    (entry.keywords || []).forEach(keyword => csTokens(keyword).forEach(token => bag.add(token)));
    csTokens(entry.title).forEach(token => bag.add(token));

    // Kata yang ada di judul topik lebih kuat daripada yang hanya ada di kata kunci.
    const titleBag = new Set(csTokens(entry.title));

    let score = 0;
    tokens.forEach(token => {
        if (titleBag.has(token)) { score += 4; return; }
        if (bag.has(token)) { score += 3; return; }
        if (token.length >= 4) {
            for (const word of bag) {
                if (word.startsWith(token) || token.startsWith(word)) { score += 2; break; }
            }
        }
    });

    // Judul yang disebut utuh dapat bobot lebih besar.
    const title = csNormalize(entry.title);
    if (title.length >= 6 && normalizedQuery.includes(title)) score += 5;

    return score;
}

function csBoyGroupOtherAnswer(query) {
    const normalized = csNormalize(query);
    if (!/\b(boy group|boygroup|boy grup)\b/.test(normalized)) return '';
    if (!/\b(lain|lainnya|di luar|selain|grup lain|beda|request|custom|gak ada|ga ada|tidak ada)\b/.test(normalized)) return '';
    return 'Untuk boy group di luar <strong>CORTIS, LNGSHOT, ENHYPEN, dan TXT</strong>, PICIQUW belum menyediakan produknya di Marketplace. Kak bisa coba lewat menu <strong>Layanan &gt; Buka Open PO &gt; tab Titip Cari</strong>, atau tanya admin lewat tombol <strong>Tanya Admin</strong> (LINE @piciquw) untuk cek apakah barangnya bisa dicarikan.';
}

function csFindEntry(query) {
    const tokens = csTokens(query);
    if (!tokens.length) return null;

    const normalizedQuery = csNormalize(query);
    let best = null;
    let bestScore = 0;

    getCsKnowledge().forEach(entry => {
        const score = csScore(entry, tokens, normalizedQuery);
        if (score > bestScore) { bestScore = score; best = entry; }
    });

    return bestScore >= 3 ? best : null;
}

function renderCsTopics() {
    const box = document.getElementById('cs-topics');
    if (!box) return;

    const entries = getCsKnowledge();
    box.innerHTML = CS_POPULAR_TOPICS
        .map(id => entries.find(item => item.id === id))
        .filter(Boolean)
        .map(item => `
            <button type="button" class="cs-topic" data-cs-ask="${escapeHtml(item.id)}">
                <span class="cs-topic-icon"><i data-lucide="${escapeHtml(item.icon)}" class="w-3.5 h-3.5"></i></span>
                <span class="cs-topic-title">${escapeHtml(item.title)}</span>
                <span class="cs-topic-desc">${escapeHtml(item.desc)}</span>
            </button>
        `).join('');

    if (window.lucide) lucide.createIcons();
}

function csScrollToBottom() {
    const body = document.getElementById('cs-chat-body');
    if (!body) return;

    const reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const toBottom = () => {
        if (reduce || typeof body.scrollTo !== 'function') body.scrollTop = body.scrollHeight;
        else body.scrollTo({ top: body.scrollHeight, behavior: 'smooth' });
    };

    // Sekali sekarang, sekali lagi setelah tata letak selesai, supaya balasan
    // terbaru (termasuk saran topik) benar-benar terlihat tanpa digeser manual.
    toBottom();
    requestAnimationFrame(toBottom);
}

function csAppendMessage(role, content) {
    const body = document.getElementById('cs-chat-body');
    if (!body) return;

    const wrapper = document.createElement('div');
    wrapper.className = `cs-msg ${role === 'user' ? 'cs-msg-user' : 'cs-msg-bot'}`;
    wrapper.innerHTML = role === 'user'
        ? `<div class="cs-bubble cs-bubble-user">${escapeHtml(content)}</div>`
        : `<span class="cs-avatar" aria-hidden="true"><img src="assets/logo-piciquw-80.webp" alt="" width="30" height="30" loading="lazy"></span>`
            + `<div class="cs-bubble">${sanitizeQnaHtml(content)}</div>`;

    body.appendChild(wrapper);
    csScrollToBottom();
}

function csShowTyping() {
    const body = document.getElementById('cs-chat-body');
    if (!body) return null;

    const typing = document.createElement('div');
    typing.className = 'cs-msg cs-msg-bot cs-typing';
    typing.innerHTML = '<span class="cs-avatar" aria-hidden="true"><img src="assets/logo-piciquw-80.webp" alt="" width="30" height="30" loading="lazy"></span>'
        + '<div class="cs-bubble"><span class="cs-dot-anim"></span><span class="cs-dot-anim"></span><span class="cs-dot-anim"></span></div>';
    body.appendChild(typing);
    csScrollToBottom();
    return typing;
}

function csRelatedTopics(id) {
    const map = {
        order: ['bayar', 'kirim'],
        bayar: ['cektagihan', 'denda'],
        cektagihan: ['bayar', 'bukti'],
        kirim: ['shopee', 'admin'],
        shopee: ['kirim', 'admin'],
        denda: ['bayar', 'admin'],
        bukti: ['bayar', 'admin'],
        refund: ['admin'],
        akun: ['cektagihan', 'admin'],
        admin: ['order']
    };
    return map[id] || ['order', 'bayar'];
}

function csSuggest(ids) {
    const body = document.getElementById('cs-chat-body');
    if (!body) return;

    const entries = getCsKnowledge();
    const items = ids.map(id => entries.find(item => item.id === id)).filter(Boolean);
    if (!items.length) return;

    const wrap = document.createElement('div');
    wrap.className = 'cs-suggest';
    // "Tanya admin" langsung membuka LINE admin, bukan jawaban teks lagi.
    wrap.innerHTML = items.map(item => item.id === 'admin'
        ? `<a class="cs-topic cs-topic-link" href="${CS_ADMIN_URL}" target="_blank" rel="noopener noreferrer"><span class="cs-topic-title">Tanya Admin</span><i data-lucide="external-link" class="w-3.5 h-3.5"></i></a>`
        : `<button type="button" class="cs-topic" data-cs-ask="${escapeHtml(item.id)}"><span class="cs-topic-title">${escapeHtml(item.title)}</span></button>`
    ).join('');
    body.appendChild(wrap);
    if (window.lucide) lucide.createIcons();
    csScrollToBottom();
}

// Nomor urut supaya jawaban lama tidak muncul menimpa pertanyaan baru.
let csReplySeq = 0;

// Riwayat percakapan yang dikirim ke AI (beberapa pesan terakhir saja).
let csHistory = [];
const CS_HISTORY_MAX = 8;

// Sapaan singkat dikenali lebih dulu, jadi tidak pernah dijawab
// "Belum ketemu jawabannya nih".
const CS_GREETING_RE = /^(hai+|halo+|hallo+|helo+|hi+|hello+|pagi|siang|sore|malam|assalam\w*|salam|tes|test|p|min|kak|admin)\b/;

function csHasAi() {
    return typeof CS_AI_ENDPOINT === 'string' && /^https?:\/\//i.test(String(CS_AI_ENDPOINT).trim());
}

function csPushHistory(role, text) {
    const clean = String(text || '').replace(/\s+/g, ' ').trim().slice(0, 1200);
    if (!clean) return;
    csHistory.push({ role, text: clean });
    if (csHistory.length > CS_HISTORY_MAX) csHistory = csHistory.slice(-CS_HISTORY_MAX);
}

function csPlainText(html) {
    return String(html || '')
        .replace(/<br\s*\/?>/gi, ' ')
        .replace(/<[^>]+>/g, ' ')
        .replace(/&lt;/g, '<')
        .replace(/&gt;/g, '>')
        .replace(/&quot;/g, '"')
        .replace(/&#39;/g, "'")
        .replace(/&amp;/g, '&')
        .replace(/\s+/g, ' ')
        .trim();
}

// Jawaban AI masih teks biasa: di-escape dulu, lalu baris baru jadi <br>
// supaya tidak ada HTML dari luar yang ikut tampil.
function csAnswerHtml(text) {
    return escapeHtml(String(text || ''))
        .replace(/\r?\n\s*\r?\n/g, '<br><br>')
        .replace(/\r?\n/g, '<br>');
}

function csIsGreeting(text) {
    return CS_GREETING_RE.test(csNormalize(text));
}

function csGreetingReply() {
    return 'Halo kak! 👋 Mau tanya soal order, pembayaran, pengiriman, atau refund? Tulis saja pertanyaannya atau pilih topik di bawah ya.';
}

// Nama batch yang cocok dengan kolom batch_info tagihan, untuk tahu tahapnya.
function csFindBatch(batchInfo) {
    const info = csNormalize(batchInfo);
    if (!info) return null;

    return (state.batches || []).find(batch => {
        const name = csNormalize(batch.name || batch.code || '');
        return name && (info.includes(name) || name.includes(info));
    }) || null;
}

// Ringkasan satu tagihan untuk konteks AI. Nama pembeli dan catatan admin
// sengaja tidak ikut, jadi tidak ada data pribadi yang dikirim ke AI.
function csDescribeInvoice(inv) {
    if (!inv) return '';

    const lines = [];
    const code = inv.invoice_code || inv.code || '';
    if (code) lines.push(`kode ${code}`);
    if (inv.status) lines.push(`status ${inv.status}`);
    if (inv.amount !== undefined && inv.amount !== null) lines.push(`total Rp ${Number(inv.amount).toLocaleString('id-ID')}`);
    if (inv.batch_info) lines.push(`batch ${inv.batch_info}`);
    if (inv.delivery_option) lines.push(`opsi barang ${inv.delivery_option}`);
    if (inv.created_at) {
        const dibuat = new Date(inv.created_at);
        if (!Number.isNaN(dibuat.getTime())) lines.push(`dibuat ${dibuat.toLocaleDateString('id-ID')}`);
    }
    if (inv.lunas_at || inv.status === 'Lunas') lines.push('sudah lunas');
    if (inv.tracking_number) lines.push('nomor resi sudah ada');

    const batch = csFindBatch(inv.batch_info);
    if (batch && batch.status) lines.push(`tahap batch ${batch.status}`);

    return lines.length ? `- ${lines.join(', ')}` : '';
}

// Konteks tagihan dari database: kode PCQ-... yang ditulis di chat, atau
// tagihan milik akun yang sedang login.
async function csBuildInvoiceContext(question) {
    const rows = [];
    const codeMatch = String(question || '').toUpperCase().match(/PCQ-[A-Z0-9]{2,8}(?:-[A-Z0-9]{2,8}){0,4}/);

    if (codeMatch && sb) {
        try {
            const { data } = await sb.rpc('get_customer_invoice', { p_code: codeMatch[0] });
            const invoice = Array.isArray(data) ? data[0] : data;
            rows.push(invoice
                ? csDescribeInvoice(invoice)
                : `- Kode ${codeMatch[0]} tidak ditemukan di database.`);
        } catch (err) {
            // Gagal membaca tagihan: AI tetap menjawab tanpa data.
        }
    } else if (state.customer && /tagihan|pesanan|order|status/i.test(question)) {
        (state.myInvoices || []).slice(0, 3).forEach(invoice => rows.push(csDescribeInvoice(invoice)));
    }

    return rows.filter(Boolean).join('\n');
}

// Server mengirim jawaban bertahap sebagai teks biasa. Kalau server menjawab
// dengan JSON (jawaban siap pakai atau semua AI sedang penuh), bagian itu
// tetap ditangani, termasuk tanda escalateToAdmin.
async function csAskAi(question, history, onChunk) {
    const endpoint = String(CS_AI_ENDPOINT || '').trim();
    if (!endpoint) return { text: '', escalateToAdmin: false };

    const controller = new AbortController();
    // Server biasanya menjawab di bawah 5 detik. Batas 20 detik hanya jaring
    // pengaman supaya chat tidak menggantung saat jaringan lambat.
    const timer = window.setTimeout(() => controller.abort(), 20000);

    try {
        const context = await csBuildInvoiceContext(question);
        const response = await fetch(endpoint, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ message: question, history, context, stream: true }),
            signal: controller.signal
        });

        if (!response.ok) return { text: '', escalateToAdmin: false };

        const type = String(response.headers.get('content-type') || '');
        if (!/^text\/plain/i.test(type) || !response.body) {
            const data = await response.json().catch(() => null);
            return {
                text: String(data && data.answer ? data.answer : '').trim(),
                escalateToAdmin: Boolean(data && data.escalateToAdmin)
            };
        }

        const reader = response.body.getReader();
        const decoder = new TextDecoder();
        let text = '';

        while (true) {
            const { value, done } = await reader.read();
            if (done) break;
            text += decoder.decode(value, { stream: true });
            if (text.trim() && onChunk) onChunk(text);
        }

        text += decoder.decode();
        return { text: text.trim(), escalateToAdmin: false };
    } catch (err) {
        return { text: '', escalateToAdmin: false };
    } finally {
        window.clearTimeout(timer);
    }
}

async function askCsQuestion(question, entry) {
    if (!document.getElementById('cs-chat-body')) return;

    // Riwayat diambil sebelum pesan ini masuk, supaya tidak terkirim dua kali.
    const historyForAi = csHistory.slice(-CS_HISTORY_MAX);

    csAppendMessage('user', question);
    csPushHistory('user', question);

    const seq = ++csReplySeq;
    const typing = csShowTyping();

    // Jawaban AI diisi ke balon yang sedang menunggu, kata demi kata.
    const paintPartial = (text) => {
        if (!typing || seq !== csReplySeq) return;
        const bubble = typing.querySelector('.cs-bubble');
        if (!bubble) return;
        // Kelas penanda "sedang menulis" dilepas supaya teks tampil seperti
        // balon jawaban biasa, bukan seperti tiga titik yang berjajar.
        typing.classList.remove('cs-typing');
        bubble.innerHTML = csAnswerHtml(text);
        csScrollToBottom();
    };

    const finish = (html, suggestions) => {
        if (typing) typing.remove();
        if (seq !== csReplySeq) return;
        csAppendMessage('bot', html);
        csPushHistory('bot', csPlainText(html));
        if (suggestions && suggestions.length) csSuggest(suggestions);
    };

    // Tombol topik memakai jawaban resmi yang sudah ada: instan dan pasti.
    if (entry) {
        finish(entry.answer, csRelatedTopics(entry.id));
        return;
    }

    // Jawaban AI dari server. Kalau gagal atau belum diatur, lanjut ke
    // panduan lokal di bawah supaya chat tetap menjawab.
    if (csHasAi()) {
        const result = await csAskAi(question, historyForAi, paintPartial);
        if (seq !== csReplySeq) return;
        if (result.text) {
            finish(csAnswerHtml(result.text), result.escalateToAdmin ? ['admin'] : []);
            return;
        }
    }

    const otherBoyGroup = csBoyGroupOtherAnswer(question);
    if (otherBoyGroup) {
        finish(otherBoyGroup, ['admin']);
        return;
    }

    const match = csFindEntry(question);
    if (match) {
        finish(match.answer, csRelatedTopics(match.id));
        return;
    }

    if (csIsGreeting(question)) {
        finish(csGreetingReply(), ['order', 'bayar', 'kirim']);
        return;
    }

    finish('Belum ketemu jawabannya nih 😅 Coba pilih topik di bawah, atau langsung <strong>tanya admin</strong> lewat LINE ya.', ['order', 'bayar', 'kirim']);
}

function askCsTopic(id) {
    const entry = getCsKnowledge().find(item => item.id === id);
    if (entry) askCsQuestion(entry.title, entry);
}

function handleCsBodyClick(event) {
    const button = event.target.closest('[data-cs-ask]');
    if (!button) return;
    askCsTopic(button.getAttribute('data-cs-ask'));
}

function handleCsSubmit(event) {
    event.preventDefault();
    const input = document.getElementById('cs-chat-input');
    if (!input) return;

    const question = input.value.trim();
    if (!question) return;

    input.value = '';
    askCsQuestion(question, null);
}

function openCsChat() {
    const panel = document.getElementById('cs-chat');
    if (!panel) return;

    panel.classList.remove('hidden');
    applyCsLauncherState(readCsHidden());
    renderCsTopics();

    const openButton = document.getElementById('cs-open-chat');
    if (openButton) openButton.setAttribute('aria-expanded', 'true');

    // Di desktop langsung siap mengetik; di HP tidak, supaya keyboard tidak
    // tiba-tiba menutupi panel.
    const input = document.getElementById('cs-chat-input');
    if (input && window.innerWidth >= 640) input.focus();
    csScrollToBottom();
}

function closeCsChat() {
    const panel = document.getElementById('cs-chat');
    if (!panel) return;

    panel.classList.add('hidden');
    applyCsLauncherState(readCsHidden());

    const openButton = document.getElementById('cs-open-chat');
    if (openButton) openButton.setAttribute('aria-expanded', 'false');
}

function initCsWidget() {
    applyCsLauncherState(readCsHidden());
    renderCsTopics();

    const body = document.getElementById('cs-chat-body');
    if (body) body.addEventListener('click', handleCsBodyClick);

    const form = document.getElementById('cs-chat-form');
    if (form) form.addEventListener('submit', handleCsSubmit);

    document.addEventListener('keydown', event => {
        if (event.key !== 'Escape') return;
        const panel = document.getElementById('cs-chat');
        if (panel && !panel.classList.contains('hidden')) closeCsChat();
    });
}


    window.PICIQUW_CHAT = {
        open: openCsChat,
        close: closeCsChat
    };

    // Topik populer langsung siap, jadi panel tidak kosong saat dibuka.
    initCsWidget();
})();
