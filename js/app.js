let state = {
    currentPage: 'home',
    selectedCountry: 'KR',
    selectedGroup: 'girl',
    statusFilter: 'ALL',
    qnaCategory: '',            // id kategori QnA yang sedang dibuka (kosong = kategori pertama)
    openQnaIndex: -1,
    qnaCategories: [],
    qnaItems: [],
    user: null,                 // admin yang sedang login (null = bukan admin)
    adminLookupError: '',       // pesan galat saat membaca tabel admins (untuk pesan login)
    customer: null,             // akun customer yang sedang login
    myInvoices: [],             // tagihan milik customer yang login
    myRefunds: [],              // klaim refund milik customer yang login
    myTickets: [],              // tiket bantuan milik customer yang login
    authMode: 'login',          // 'login' | 'register' di modal akun customer
    authEmail: { login: '', register: '' },  // email terpisah untuk tiap tab
    comingSoonMap: { KR: false, CH: false, JP: true, THAI: true },
    simOverrides: {},           // kurs kalkulator yang diubah admin (tabel country_settings)
    batches: [],
    invoices: [],
    products: [],
    productVariants: [],
    auditLog: [],
    profiles: [],              // daftar akun customer (khusus admin)
    profile: null,             // profil customer yang sedang login
    orderFilter: 'ALL',
    proofSigned: {},           // cache signed URL bukti bayar (bucket privat)
    detailVariantId: null,
    checkoutVariantId: null,
    adminInvoiceFilter: 'ALL',
    adminInvoiceTaskFilter: '',
    adminInvoiceLimit: 20,
    customerLimit: 20,
    orderLimit: 12,
    activeCustomerInvoice: null,
    invoiceContacts: {},       // kontak pemesan terverifikasi per kode tagihan tamu
    formInvoiceKey: null,
    serverOffsetMs: 0,
    selectedProofFile: null,
    reviewPhotoFile: null,
    supportTicketPhotoFile: null,
    refundPhotoFile: null,
    checkoutProductId: null,
    checkoutMode: 'single',
    cart: loadCart(),
    marketCategory: 'ALL',
    marketSearch: '',
    marketSort: 'newest',
    marketCountry: 'ALL',
    marketArtist: 'ALL',        // filter grup/artis di marketplace (kolom artist)
    marketGroup: 'girl',        // kelompok produk marketplace: 'girl' | 'boy'
    marketPriceRange: 'ALL',
    detailProductId: null,
    productImageFiles: [],
    voucher: { code: '', discount: 0 },
    marketSections: [],
    marketSectionItems: [],
    homeSettings: null,        // pengaturan tampilan beranda (produk carousel & angka pencapaian)
    adminEmails: [],
    emailOutbox: [],           // outbox email admin (pending/sent/failed)
    pushOutbox: [],            // outbox push admin (pending/sent/failed)
    cronHeartbeat: null,       // status cron terakhir dari cron_heartbeat
    broadcasts: [],            // kampanye broadcast notifikasi
    refunds: [],               // buku refund admin
    cashflowEntries: [],       // cashflow internal per grup (admin)
    cashflowError: '',
    savedAddresses: [],        // alamat tersimpan milik customer/admin
    ticketMessages: [],        // pesan thread tiket bantuan (admin)
    customerNotifications: [], // banner pengingat milik customer yang login
    isOwner: false,            // owner aktif, dibaca dari RPC admin_list()
    ownerEmail: '',            // email owner dari database, bukan dari js/config.js
    adminRole: '',
    adminModules: null,        // modul yang diizinkan untuk admin ini (null = semua, sebelum migrasi)
    vouchers: [],
    voucherStats: {},
    reviews: [],              // testimoni/ulasan produk (customer & manual admin)
    invoiceCustomerCleared: false,   // admin menekan "Lepas" pada tautan akun tagihan
    announcement: null,              // banner pengumuman dari admin
    policies: [],                    // kebijakan pembatalan/refund dari admin
    wishlist: [],                    // id produk di wishlist customer/tamu
    marketWishlistOnly: false,       // filter marketplace: hanya produk wishlist
    guestInvoices: [],               // hasil pencarian tagihan lama tanpa akun
    restockRequests: [],
    quickRestockProductId: null,   // produk yang sedang diminta dikabari dari kartu marketplace
    stockpileMerges: [],            // permintaan gabung packing barang titipan (khusus admin)
    // Sengaja kosong: kalau data payment_settings gagal dimuat, customer tidak boleh
    // melihat nomor rekening karangan. UI menampilkan pesan "hubungi admin" saja.
    paymentSettings: {
        qris_url: '',
        payment_methods: [],
        payment_note: '',
        order_expiry_hours: 24,
        shopee_packing_url: ''
    }
};

let sb = null;
let countdownInterval = null;

// QRIS hanya ditampilkan untuk tagihan sampai nominal ini. Di atasnya customer wajib transfer bank.
const QRIS_MAX_AMOUNT = 200000;

// Bucket publik khusus foto testimoni (terpisah dari bucket bukti bayar yang privat).
const REVIEW_BUCKET = 'piciquw-reviews';
const SUPPORT_BUCKET = 'piciquw-support';   // lampiran foto tiket bantuan (dibuat oleh supabase/fitur-klaim-wishlist-kalender-tiket.sql)
const AVATAR_BUCKET = 'piciquw-avatars';   // foto profil customer (dibuat oleh supabase/avatar-profil.sql)

// Kalau yang ditempel di config.js adalah alamat REST ("https://xxxx.supabase.co/rest/v1/"),
// ambil bagian utamanya saja ("https://xxxx.supabase.co") supaya login, storage, dan realtime tidak 404.
function normalizeSupabaseUrl(raw) {
    try { return new URL(String(raw).trim()).origin; } catch (_) { return raw; }
}

// Daftar admin hanya dibaca dari tabel `admins` di database, bukan dari kode
// website, supaya email admin tidak ikut terekspos di file publik.
function isAuthorizedAdmin(user) {
    if (!user || !user.email) return false;
    return state.adminEmails.includes(String(user.email).toLowerCase());
}

// Admin dicek ke tabel admins. Untuk yang bukan admin, RLS hanya mengizinkan
// membaca baris miliknya sendiri, jadi daftar admin tidak bisa diintip.
async function resolveAdmin(user) {
    if (!user || !user.email) return null;
    if (!sb) return null;

    const { data, error } = await sb.from('admins').select('email').order('created_at', { ascending: true });
    if (error) {
        console.warn('Gagal memeriksa daftar admin:', error.message);
        // Disimpan supaya login bisa menjelaskan penyebabnya (tabel belum ada, RLS, dsb).
        state.adminLookupError = error.message || 'tabel admins tidak bisa dibaca';
        state.adminEmails = [];
        return null;
    }

    state.adminLookupError = '';
    state.adminEmails = (data || []).map(row => (row.email || '').toLowerCase());

    return isAuthorizedAdmin(user) ? user : null;
}

// Peran dan status owner dibaca dari database lewat RPC admin_list().
// Hanya berhasil setelah sesi admin naik ke aal2 (MFA sudah diverifikasi).
async function refreshAdminRoleInfo() {
    if (!sb || !state.user) {
        state.isOwner = false;
        state.ownerEmail = '';
        state.adminRole = '';
        state.adminModules = null;
        return;
    }

    try {
        const { data, error } = await sb.rpc('admin_list');
        if (error || !Array.isArray(data)) return;
        const myEmail = String(state.user.email || '').toLowerCase();
        const mine = data.find(row => String(row.email || '').toLowerCase() === myEmail);
        state.adminRole = mine?.role || 'admin';
        state.isOwner = Boolean(mine?.is_owner);
        state.ownerEmail = (data.find(row => row.is_owner)?.email || '').toLowerCase();
        state.adminModules = Array.isArray(mine?.modules) ? mine.modules : null;
    } catch (err) {
        console.warn('Gagal membaca peran admin:', err?.message || err);
    }
}

// Hak akses per modul. null berarti database belum punya kolom modules,
// jadi semua admin tetap bisa membuka menu seperti sebelumnya.
function adminCan(module) {
    if (!state.user) return false;
    if (state.isOwner) return true;
    if (!Array.isArray(state.adminModules)) return true;
    return state.adminModules.includes(module);
}

function applyAdminModuleVisibility() {
    if (!state.user) return;
    document.querySelectorAll('[data-admin-module]').forEach((el) => {
        const module = el.dataset.adminModule;
        if (!module) return;
        const allowed = adminCan(module);
        el.classList.toggle('hidden', !allowed);
        if (allowed) {
            el.removeAttribute('aria-hidden');
        } else {
            el.setAttribute('aria-hidden', 'true');
        }
    });

    const owner = Boolean(state.isOwner);
    document.querySelectorAll('[data-owner-only]').forEach((el) => {
        el.classList.toggle('hidden', !owner);
        if (owner) {
            el.removeAttribute('aria-hidden');
        } else {
            el.setAttribute('aria-hidden', 'true');
        }
    });
}

// Admin Girl Group dan Admin Boy Group hanya boleh mengelola grupnya sendiri.
function getScopedAdminGroup() {
    if (!state.user || state.isOwner) return '';
    if (state.adminRole === 'admin_girl') return 'girl';
    if (state.adminRole === 'admin_boy') return 'boy';
    return '';
}

function groupLabel(group) {
    return group === 'boy' ? 'Boy Group' : 'Girl Group';
}

function scopedAdminRoleLabel() {
    const group = getScopedAdminGroup();
    return group ? `Admin ${groupLabel(group)}` : 'Admin';
}

function getAdminGroupScope() {
    return getScopedAdminGroup() || 'all';
}

function canAdminSeeGroup(group) {
    const scope = getScopedAdminGroup();
    return !scope || group === scope;
}

function getProductGroup(product) {
    return product && product.group_type === 'boy' ? 'boy' : 'girl';
}

function getInvoiceGroup(inv) {
    return inv && inv.group_type === 'boy' ? 'boy' : 'girl';
}

function canAdminManageProduct(product) {
    const scope = getScopedAdminGroup();
    return !scope || !product || getProductGroup(product) === scope;
}

async function logLoginFailure(email, reason) {
    try {
        await fetch('/api/log-login-failure', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                email: String(email || '').slice(0, 160),
                reason: String(reason || '').slice(0, 120)
            })
        });
    } catch (err) { /* pencatatan login gagal tidak boleh mengganggu proses masuk */ }
}

async function reportDeniedAccess(context, error) {
    if (!sb || !state.user) return;
    const message = String(error?.message || error || '').slice(0, 200);
    if (!/permission denied|row-level security|42501|tidak punya akses|hanya admin/i.test(message)) return;
    if (/tidak punya akses ke modul/i.test(message)) return;
    try {
        await sb.rpc('log_access_denied', {
            p_context: String(context || 'Aksi admin').slice(0, 160),
            p_reason: message
        });
    } catch (err) { /* migrasi audit belum dijalankan */ }
}

// Deteksi akun yang masuk lewat LINE (provider custom:line di Supabase).
// Akun seperti ini tidak punya password sendiri, jadi menu Ganti Password
// tidak relevan untuknya.
function isLineAuthUser(user) {
    if (!user) return false;
    const providers = [
        user.app_metadata?.provider,
        ...(user.app_metadata?.providers || []),
        ...(user.identities || []).map(identity => identity.provider)
    ];
    if (providers.some(provider => /line/i.test(String(provider || '')))) return true;
    return /line\.me/i.test(String(user.user_metadata?.iss || ''));
}

// Data customer yang bisa dibentuk langsung dari sesi Supabase, tanpa menunggu server.
function makeCustomerState(user) {
    return {
        id: user.id,
        email: user.email || '',
        name: (user.user_metadata?.full_name || user.user_metadata?.name || (user.email || '').split('@')[0] || '').trim(),
        // Foto profil bisa tersimpan di kolom profiles.avatar_url (kalau skrip
        // database sudah dijalankan) atau di metadata akun sebagai cadangan.
        avatar_url: (user.user_metadata?.avatar_url || '').trim(),
        is_line: isLineAuthUser(user)
    };
}

// Satu sesi Supabase dipakai untuk dua peran: admin (state.user) dan customer (state.customer).
// Admin tidak sekaligus jadi customer, supaya panel admin dan keranjang tidak bercampur.
async function applyAuthSession(user) {
    const adminUser = await resolveAdmin(user);

    // Semua admin wajib 2FA. Kalau belum punya faktor, arahkan ke pendaftaran
    // authenticator; kalau sudah punya, minta kode 6 digit sampai sesi aal2.
    if (adminUser && await adminSessionNeedsMfa()) {
        await startAdminMfaGate(adminUser);
        return;
    }

    pendingAdminUser = null;
    state.user = adminUser;
    if (!state.user) {
        state.isOwner = false;
        state.ownerEmail = '';
        state.adminRole = '';
        state.adminModules = null;
    }
    state.customer = (user && !state.user) ? makeCustomerState(user) : null;

    if (!state.customer) state.myInvoices = [];
    if (state.user) await refreshAdminRoleInfo();
    renderAccountUI();

    if (state.user) refreshAdminMfaStatus();
}

// Semua pesanan marketplace milik customer yang sedang login (RLS membatasi ke barisnya sendiri).
async function fetchMyInvoices() {
    if (!sb || !state.customer) return [];
    try {
        const { data, error } = await sb
            .from('invoices')
            .select('*')
            .eq('user_id', state.customer.id)
            .order('created_at', { ascending: false });
        if (error) throw error;
        return data || [];
    } catch (err) {
        console.warn('Gagal memuat pesanan customer:', err?.message || err);
        return [];
    }
}

// ==================== JEMBATAN MODUL ADMIN ====================
// Dashboard, invoice, export, produk, dan QnA admin dipindah ke
// js/app-admin.js dan baru diunduh setelah sesi admin diketahui. Nama fungsinya
// tetap ada di sini sebagai jembatan supaya onclick di index.html dan listener
// global tidak error, tanpa mengubah setiap pemanggilnya.
const ADMIN_MODULE_FUNCTIONS = [
    'openQnaManager', 'renderQnaManager', 'addQnaCategory', 'renameQnaCategory',
    'qnaWrapSelection', 'qnaInsertList', 'handleQnaFormat', 'openQnaItemEditor',
    'handleSaveQnaItem', 'moveQnaCategory', 'moveQnaItem',
    'formatCompactRupiah', 'getMonthlyReport', 'renderMonthlyReport',
    'checkDatabaseReadiness', 'renderDbReadiness',
    'renderDashboard', 'setAdminInvoiceFilter', 'getFilteredAdminInvoices',
    'renderAdminInvoices', 'updateInvoiceShipping', 'loadOrderCronStatus',
    'openVoucherModal', 'handleSaveVoucher', 'toggleVoucherActive',
    'addAdminEmail', 'removeAdminEmail', 'refreshDashExtra', 'updateAdminRole',
    'ensureXlsx', 'exportProductsToExcel', 'openExportModal',
    'getExportTargetInvoices', 'updateExportModalSummary', 'buildExportDataset',
    'getExportFilename', 'exportInvoicesToExcel', 'exportInvoicesToCSV',
    'copyInvoiceShopeeLink', 'generateRandomInvoiceCode', 'toLocalDatetimeInputValue',
    'findCustomerProfile', 'getCustomerProfilesMatching', 'getCustomerEmailForUserId',
    'setInvoiceCustomerSelection', 'clearInvoiceCustomerSelection',
    'renderInvoiceCustomerSuggestions', 'pickInvoiceCustomer', 'renderInvoiceCustomerOptions',
    'openInvoiceModal', 'openMergeInvoiceModal', 'openEditInvoiceModal', 'handleSaveInvoice',
    'openConfirmLunasModal', 'handleConfirmLunasSubmit', 'quickUpdateInvoiceStatus',
    'openPaymentSettingsModal', 'syncAdminQrisPreview', 'addPaymentMethodRow',
    'handleUploadAdminQris', 'handleSavePaymentSettings',
    'renderAuditLog', 'openAuditLog', 'renderCustomerList',
    'renderProductVariantRows', 'addProductVariantRow', 'updateProductVariantSummary',
    'collectProductVariantRows', 'syncProductVariants', 'openProductModal',
    'handleProductImagesChange', 'renderProductImageFilesPreview', 'handleSaveProduct',
    'toggleProductActive', 'toggleProductSoldOut',
    'renderPoAdmin', 'markPoReminderNotified', 'handleSavePoSession', 'editPoSession', 'cancelPoEdit',
    'previewPoCover', 'previewPoCoverFile', 'clearPoCover',
    'confirmPoSlotDp', 'releasePoSlotAdmin', 'markJastipStatus',
    'renderTaskCenter', 'openTaskCenterItem', 'openTaskInvoice', 'clearAdminInvoiceTaskFilter',
    'renderAnalytics', 'renderSupportTickets', 'refreshSupportTickets', 'renderAiLogs',
    'makeQnaFromLog', 'openCustomerDetail', 'loadCustomer360', 'addCustomerNote',
    'addCustomerTag', 'removeCustomerTag', 'toggleCustomerContactVerified',
    'toggleCustomerFlag', 'mergeCustomerProfile', 'saveSupportTicketReply',
    'setSupportTicketStatus', 'assignSupportTicket',
    'renderOpsCenter', 'renderPushOutbox', 'renderPushDevices', 'refreshOpsCenter', 'requeueOutbox', 'sendTestPush',
    'renderPackingQueue', 'refreshPackingQueue', 'togglePackingSelectAll',
    'markPackingSelected', 'printPackingSelected', 'validatePackingScan',
    'renderBroadcasts', 'renderBroadcastPreview', 'handleSaveBroadcast', 'cancelBroadcast', 'deleteBroadcast',
    'updateAdminModules',
    'renderRefunds', 'handleSaveRefund', 'updateRefundStatus', 'deleteRefund',
    'renderStockpileAdmin', 'saveStockpileDays', 'remindStockpile', 'exportAnalyticsCSV',
    'applyTicketTemplate',
    'renderProofQueue', 'proofQueueStep', 'rejectProofQueue',
    'renderProfitReport', 'exportProfitReportCSV',
    'renderCashflowPage', 'setCashflowTab', 'setCashflowGroup', 'setCashflowPeriod',
    'filterCashflow', 'resetCashflowFilters', 'openCashflowModal', 'closeCashflowModal',
    'exportCashflowCsv', 'handleSaveCashflow', 'deleteCashflowEntry',
    'renderAdminGlobalSearch', 'adminGlobalSearchPick'
];

let adminModulePromise = null;

function loadAdminModule() {
    if (adminModulePromise) return adminModulePromise;

    adminModulePromise = new Promise((resolve, reject) => {
        const script = document.createElement('script');
        const version = (window.ASSET_VERSIONS || {})['js/app-admin.js'];
        script.src = version ? `js/app-admin.js?v=${version}` : 'js/app-admin.js';
        script.onload = () => {
            const api = window.PICIQUW_ADMIN;
            if (!api) {
                adminModulePromise = null;
                reject(new Error('Modul admin kosong'));
                return;
            }
            // Fungsi asli menggantikan jembatan, jadi panggilan berikutnya langsung.
            Object.keys(api).forEach((name) => { window[name] = api[name]; });
            resolve(api);
        };
        script.onerror = () => {
            adminModulePromise = null;
            reject(new Error('Modul admin gagal dimuat'));
        };
        document.head.appendChild(script);
    });

    return adminModulePromise;
}

ADMIN_MODULE_FUNCTIONS.forEach((name) => {
    window[name] = function (...args) {
        return loadAdminModule()
            .then((api) => api[name](...args))
            .catch(() => {
                showToast('Bagian admin gagal dimuat. Muat ulang halaman lalu coba lagi.', 'error');
            });
    };
});

// ==================== AKSI TOMBOL (PENGGANTI onclick INLINE) ====================
// Tombol tidak lagi memakai onclick inline supaya CSP tidak perlu
// 'unsafe-inline'. Atribut data-act menyimpan nama fungsi, data-act-args
// menyimpan argumennya. Beberapa tombol butuh langkah tambahan, jadi dibungkus
// di sini agar cukup satu nama aksi.
function stopEventPropagation(event) {
    if (event && typeof event.stopPropagation === 'function') event.stopPropagation();
}

function copyResInvoiceCode() {
    copyText(document.getElementById('inv-res-code').textContent, 'Kode tagihan disalin!');
}

function openExistingProofLightbox() {
    const thumb = document.getElementById('existing-proof-thumb');
    if (thumb) openImageLightbox(thumb.src, 'Bukti Pembayaran Terunggah');
}

function openQrisLightbox() {
    const image = document.getElementById('qris-image-el');
    if (image) openImageLightbox(image.src, 'QRIS Pembayaran PICIQUW');
}

function hideDeliveryOptionError() {
    document.getElementById('delivery-option-error').classList.add('hidden');
}

function toggleWishlistOnly() {
    setWishlistOnly(!state.marketWishlistOnly);
}

function openAvatarPicker() {
    document.getElementById('profile-avatar-input').click();
}

function toggleDetailWishlist() {
    toggleWishlist(state.detailProductId);
}

function removeParentRow(el) {
    if (el && el.parentElement) el.parentElement.remove();
}

function toggleWishlistFromCard(event, productId) {
    event.stopPropagation();
    toggleWishlist(productId);
}

function openBillingInvoiceModal() {
    switchPage('billing');
    openInvoiceModal();
}

function openBillingExportModal() {
    switchPage('billing');
    openExportModal();
}

function openTrackerBatchModal() {
    switchPage('tracker');
    openBatchModal();
}

// ==================== DISPATCHER AKSI ====================
// Setiap elemen [data-act] dipasangi listener sendiri, jadi perilaku bubbling
// dan stopPropagation sama seperti onclick inline. Elemen yang dibuat belakangan
// (hasil render) ikut terpasang lewat MutationObserver.
const ACT_TOKENS = {
    '$event': (el, event) => event,
    '$this': (el) => el,
    '$value': (el) => el.value,
    '$src': (el) => el.src,
    '$checked': (el) => el.checked,
    '$files': (el) => el.files,
    '$dataset': (el) => el.dataset
};

function resolveAction(name) {
    return name.split('.').reduce((target, key) => (target ? target[key] : undefined), window);
}

function bindActionElement(el) {
    if (el.dataset.actBound === '1') return;
    el.dataset.actBound = '1';

    const name = el.dataset.act;
    (el.dataset.actOn || 'click').split(/\s+/).forEach((type) => {
        el.addEventListener(type, (event) => {
            if (el.disabled) return;

            // Form yang sedang diproses tidak boleh terkirim dua kali. Penanda
            // dipasang sebelum aksi jalan, jadi klik atau Enter kedua diabaikan.
            const isFormSubmit = type === 'submit' && el.tagName === 'FORM';
            if (isFormSubmit && el.dataset.actBusy === '1') {
                event.preventDefault();
                return;
            }

            let args = [];
            if (el.dataset.actArgs) {
                try {
                    args = JSON.parse(decodeURIComponent(el.dataset.actArgs));
                } catch (err) {
                    console.error('Argumen aksi tidak valid:', name, err);
                    return;
                }
            }

            const resolved = args.map((arg) => (typeof arg === 'string' && ACT_TOKENS[arg] ? ACT_TOKENS[arg](el, event) : arg));
            const action = resolveAction(name);
            if (typeof action !== 'function') {
                console.warn('Aksi tidak ditemukan:', name);
                return;
            }

            if (!isFormSubmit) {
                action.apply(el, resolved);
                return;
            }

            // Tombol submit dimatikan selama aksi berjalan, lalu dinyalakan lagi
            // saat selesai, baik berhasil maupun gagal.
            const submitBtn = el.querySelector('button[type="submit"], input[type="submit"], button:not([type])');
            el.dataset.actBusy = '1';
            if (submitBtn) submitBtn.disabled = true;
            Promise.resolve(action.apply(el, resolved)).finally(() => {
                delete el.dataset.actBusy;
                if (submitBtn) submitBtn.disabled = false;
            });
        });
    });
}

function bindActions(root) {
    if (!root || root.nodeType !== 1) return;
    if (root.dataset && root.dataset.act) bindActionElement(root);
    root.querySelectorAll('[data-act]').forEach(bindActionElement);
}

document.addEventListener('DOMContentLoaded', () => bindActions(document.body));
new MutationObserver((records) => {
    records.forEach((record) => record.addedNodes.forEach((node) => bindActions(node)));
}).observe(document.documentElement, { childList: true, subtree: true });

// ==================== MENU NAVIGASI DI HP ====================
// Dua hal diatur di sini:
// 1. Kalau jumlah menu yang tampil ganjil, tombol terakhir diletakkan di tengah.
// 2. User bisa menyembunyikan / menampilkan menu di HP (diingat di perangkat ini).
const MOBILE_NAV_KEY = 'piciquw-nav-hidden';

function readMobileNavHidden() {
    try { return localStorage.getItem(MOBILE_NAV_KEY) === '1'; } catch (err) { return false; }
}

function applyMobileNavState(hidden) {
    const nav = document.getElementById('main-nav');
    const toggle = document.getElementById('nav-toggle');
    if (nav) nav.classList.toggle('nav-collapsed', hidden);
    if (toggle) {
        toggle.setAttribute('aria-expanded', hidden ? 'false' : 'true');
        const label = hidden ? 'Tampilkan menu' : 'Sembunyikan menu';
        toggle.setAttribute('aria-label', label);
        toggle.title = label;
    }
    const showIcon = document.getElementById('nav-toggle-icon-show');
    const hideIcon = document.getElementById('nav-toggle-icon-hide');
    if (showIcon) showIcon.classList.toggle('hidden', !hidden);
    if (hideIcon) hideIcon.classList.toggle('hidden', hidden);
}

function toggleMobileNav() {
    const nav = document.getElementById('main-nav');
    if (!nav) return;
    const hidden = !nav.classList.contains('nav-collapsed');
    applyMobileNavState(hidden);
    try { localStorage.setItem(MOBILE_NAV_KEY, hidden ? '1' : '0'); } catch (err) { /* mode privat */ }
}

// Menu yang tampil bisa berkurang (Dashboard untuk admin, "Masuk" setelah login),
// jadi hitung ulang tiap kali tampilan diperbarui.
function updateNavLayout() {
    const nav = document.getElementById('main-nav');
    if (!nav) return;
    const pills = [...nav.querySelectorAll('.nav-pill')];
    pills.forEach(btn => btn.classList.remove('nav-last'));
    const visible = pills.filter(btn => !btn.classList.contains('hidden'));
    if (visible.length % 2 === 1) visible[visible.length - 1].classList.add('nav-last');
}

// ==================== PUSAT BANTUAN: TANYA PICIQUW & TANYA ADMIN ====================
// "Tanya Admin" hanya tautan LINE. Panel "Tanya PICIQUW" cukup besar (data
// jawaban, pencocokan kata, dan panggilan AI), tetapi baru dipakai setelah
// tombolnya ditekan. Isinya ada di js/chat.js dan diunduh saat itu juga, supaya
// JS awal lebih ringan. Lihat loadChatModule().
const CS_HIDDEN_KEY = 'piciquw-cs-hidden';

let chatModulePromise = null;

function loadChatModule() {
    if (chatModulePromise) return chatModulePromise;

    chatModulePromise = new Promise((resolve, reject) => {
        const script = document.createElement('script');
        const version = (window.ASSET_VERSIONS || {})['js/chat.js'];
        script.src = version ? `js/chat.js?v=${version}` : 'js/chat.js';
        script.onload = () => {
            const api = window.PICIQUW_CHAT;
            if (!api) {
                chatModulePromise = null;
                reject(new Error('Modul chat kosong'));
                return;
            }
            resolve(api);
        };
        script.onerror = () => {
            chatModulePromise = null;
            reject(new Error('Modul chat gagal dimuat'));
        };
        document.head.appendChild(script);
    });

    return chatModulePromise;
}

function runChatAction(action, args) {
    return loadChatModule()
        .then((api) => api[action](...args))
        .catch(() => {
            showToast('Chat gagal dimuat. Muat ulang halaman lalu coba lagi.', 'error');
        });
}

function openCsChat() {
    if (window.piqTrack) window.piqTrack('feature_use', { feature: 'tanya_piciquw' });
    return runChatAction('open', []);
}

function closeCsChat() {
    return runChatAction('close', []);
}

// Tombol bantuan bisa disembunyikan user (diingat di perangkat ini). Keadaannya
// diterapkan saat halaman mulai, tanpa perlu mengunduh modul chat.
function readCsHidden() {
    try { return localStorage.getItem(CS_HIDDEN_KEY) === '1'; } catch (err) { return false; }
}

// Panel chat terbuka = tombol kanal disembunyikan sementara.
function applyCsLauncherState(hidden) {
    const chat = document.getElementById('cs-chat');
    const launcher = document.getElementById('cs-launcher');
    const showButton = document.getElementById('cs-show-btn');
    const chatOpen = Boolean(chat && !chat.classList.contains('hidden'));

    if (launcher) launcher.classList.toggle('hidden', hidden || chatOpen);
    if (showButton) showButton.classList.toggle('hidden', !hidden || chatOpen);
}

function hideCsLauncher() {
    try { localStorage.setItem(CS_HIDDEN_KEY, '1'); } catch (err) { /* mode privat */ }
    applyCsLauncherState(true);
}

function showCsLauncher() {
    try { localStorage.setItem(CS_HIDDEN_KEY, '0'); } catch (err) { /* mode privat */ }
    applyCsLauncherState(false);
}

// Unduh modul lebih awal saat kursor atau jari menyentuh tombol bantuan, jadi
// panel tetap terbuka cepat tanpa menambah beban saat halaman pertama dibuka.
function bindChatPrefetch() {
    ['cs-launcher', 'cs-show-btn'].forEach((id) => {
        const el = document.getElementById(id);
        if (!el) return;
        const prefetch = () => { loadChatModule().catch(() => undefined); };
        el.addEventListener('pointerenter', prefetch, { once: true });
        el.addEventListener('touchstart', prefetch, { once: true, passive: true });
        el.addEventListener('focusin', prefetch, { once: true });
    });
}

function renderAccountUI() {
    const label = document.getElementById('nav-account-label');
    const nav = document.getElementById('nav-account');
    if (label) label.textContent = state.customer ? 'Profil Saya' : 'Masuk';
    if (nav) nav.classList.toggle('hidden', Boolean(state.user));

    // Tombol akun di header HP, menggantikan menu "Masuk" di navigasi bawah.
    const headerLabel = document.getElementById('header-account-label');
    const headerBtn = document.getElementById('header-account');
    if (headerLabel) headerLabel.textContent = state.customer ? 'Profil' : 'Masuk';
    if (headerBtn) headerBtn.classList.toggle('hidden', Boolean(state.user));

    syncAccountAvatar();
    syncJastipFormState();

    // Ringkasan pesanan di beranda hanya untuk customer yang login. Tanpa ini
    // kotak lama tetap terlihat setelah keluar akun karena render data akun
    // tidak berjalan lagi.
    if (!state.customer) {
        document.getElementById('home-active-orders')?.classList.add('hidden');
    }

    // Akun dari login LINE tidak punya password, jadi tombol Ganti Password
    // disembunyikan. Akun email tetap melihat tombolnya.
    const changePasswordBtn = document.getElementById('btn-change-password');
    if (changePasswordBtn) changePasswordBtn.classList.toggle('hidden', Boolean(state.customer?.is_line));

    // Kartu notifikasi push hanya untuk customer yang sudah masuk.
    const pushCard = document.getElementById('customer-push-card');
    if (pushCard) {
        pushCard.classList.toggle('hidden', !state.customer);
        if (state.customer) initPushUi().catch(() => {});
    }
}

// Foto profil customer tampil juga di tombol akun (nav bawah & header HP),
// menggantikan ikon orang abu-abu kalau fotonya sudah ada.
function syncAccountAvatar() {
    const url = safeHttpUrl(state.profile?.avatar_url || state.customer?.avatar_url || '');

    ['nav-account-avatar', 'header-account-avatar'].forEach(id => {
        const el = document.getElementById(id);
        if (!el) return;
        if (url) {
            if (el.getAttribute('src') !== url) el.src = url;
            el.classList.remove('hidden');
        } else {
            el.classList.add('hidden');
            el.removeAttribute('src');
        }
    });

    ['nav-account-icon', 'header-account-icon'].forEach(id => {
        document.getElementById(id)?.classList.toggle('hidden', Boolean(url));
    });
}

// og:image, og:url, dan canonical harus absolut supaya preview link di WhatsApp,
// LINE, X, dan Facebook benar. URL mengikuti halaman yang sedang dibuka.
function applySiteMetadata(page = state.currentPage || readPageFromUrl() || 'home') {
    const base = String(typeof SITE_URL === 'string' ? SITE_URL : '').trim().replace(/\/+$/, '');
    if (!base) return;

    const meta = ROUTE_META[page] || ROUTE_META.home;
    const routePath = PAGE_ROUTES[page] ? `/${PAGE_ROUTES[page]}` : '/';
    const pageUrl = `${base}${routePath}`;

    const absolute = (value) => {
        const text = String(value || '').trim();
        if (!text) return '';
        if (/^https?:\/\//i.test(text)) return text;
        return `${base}/${text.replace(/^\.?\//, '')}`;
    };

    const ensureMeta = (attribute, key) => {
        let el = document.querySelector(`meta[${attribute}="${key}"]`);
        if (!el) {
            el = document.createElement('meta');
            el.setAttribute(attribute, key);
            document.head.appendChild(el);
        }
        return el;
    };
    const setMeta = (attribute, key, value) => {
        ensureMeta(attribute, key).setAttribute('content', value);
    };

    [['property', 'og:image'], ['name', 'twitter:image']].forEach(([attribute, key]) => {
        const el = ensureMeta(attribute, key);
        el.setAttribute('content', absolute(el.getAttribute('content')) || `${base}/assets/logo-piciquw-800.jpg`);
    });

    document.title = meta.title;
    setMeta('name', 'description', meta.description);
    setMeta('property', 'og:title', meta.title);
    setMeta('property', 'og:description', meta.description);
    setMeta('property', 'og:url', pageUrl);
    setMeta('name', 'twitter:title', meta.title);
    setMeta('name', 'twitter:description', meta.description);

    let canonical = document.querySelector('link[rel="canonical"]');
    if (!canonical) {
        canonical = document.createElement('link');
        canonical.rel = 'canonical';
        document.head.appendChild(canonical);
    }
    canonical.href = pageUrl;
}

// Judul PICIQUW di beranda dipecah jadi per huruf supaya tiap huruf bisa
// mengalirkan gradasi & muncul bergantian (efek dari mock, lihat .brand-letter
// di css/style.css). Kalau JS gagal, teks "PICIQUW" tetap tampil apa adanya.
function splitHeroBrand() {
    const el = document.getElementById('hero-brand');
    if (!el || el.dataset.split === 'true') return;
    const text = (el.textContent || '').trim();
    if (!text) return;

    el.dataset.split = 'true';
    el.setAttribute('aria-label', text);
    el.textContent = '';

    [...text].forEach((char, index) => {
        const letter = document.createElement('span');
        letter.className = 'brand-letter';
        letter.setAttribute('aria-hidden', 'true');
        letter.style.setProperty('--i', index);
        letter.textContent = char;
        el.appendChild(letter);
    });
}

// Judul halaman (Layanan, Marketplace, QnA & Kontak) dipecah per huruf supaya
// tiap huruf bereaksi saat kursor diarahkan, sama seperti huruf PICIQUW di
// beranda. Spasi dibiarkan sebagai teks biasa agar judul tetap bisa turun baris
// di layar sempit.
function splitPageTitles() {
    document.querySelectorAll('h1.page-title-brand').forEach((el) => {
        if (el.dataset.split === 'true') return;
        const text = (el.textContent || '').replace(/\s+/g, ' ').trim();
        if (!text) return;

        el.dataset.split = 'true';
        el.setAttribute('aria-label', text);
        el.textContent = '';

        // Tiap kata dibungkus supaya huruf tidak terpotong di tengah kata
        // (mis. "PICIQ" lalu "UW") waktu judul turun baris di layar sempit.
        let letterIndex = 0;
        text.split(' ').forEach((word, wordIndex) => {
            if (wordIndex > 0) el.appendChild(document.createTextNode(' '));
            const wordEl = document.createElement('span');
            wordEl.className = 'brand-word';
            wordEl.setAttribute('aria-hidden', 'true');

            [...word].forEach((char) => {
                const letter = document.createElement('span');
                letter.className = 'brand-letter';
                letter.style.setProperty('--i', letterIndex++);
                letter.textContent = char;
                wordEl.appendChild(letter);
            });

            el.appendChild(wordEl);
        });
    });
}

// Sorotan lembut mengikuti kursor di kartu "Pesanan selesai" (efek dari mock).
// Posisi kursor disimpan sebagai --mx/--my lalu dipakai ::after di css/style.css.
function bindHomeStatGlow() {
    const card = document.getElementById('home-stat-orders-card');
    if (!card || card.dataset.glow === 'true') return;
    card.dataset.glow = 'true';

    const moveGlow = event => {
        const rect = card.getBoundingClientRect();
        if (!rect.width || !rect.height) return;
        card.style.setProperty('--mx', `${((event.clientX - rect.left) / rect.width) * 100}%`);
        card.style.setProperty('--my', `${((event.clientY - rect.top) / rect.height) * 100}%`);
    };

    // pointermove untuk mouse, pointerdown supaya di HP sorotan muncul di titik sentuh.
    card.addEventListener('pointermove', moveGlow);
    card.addEventListener('pointerdown', moveGlow);
}

// Kalau login lewat provider (LINE) gagal di sisi Supabase, GoTrue mengembalikan
// pengunjung ke situs dengan ?error=... / #error=... di URL. Sebelumnya pesan itu
// diabaikan, jadi yang terlihat hanya tombol "Masuk" lagi dan login terasa berulang.
function readOAuthRedirectError() {
    const hash = new URLSearchParams(String(window.location.hash || '').replace(/^#/, ''));
    const query = new URLSearchParams(window.location.search || '');
    const pick = key => hash.get(key) || query.get(key) || '';

    const code = pick('error_code') || pick('error');
    if (!code) return '';

    const description = pick('error_description').replace(/\+/g, ' ').trim();
    return description || code;
}

// Bersihkan parameter error dari address bar supaya tidak menempel saat reload.
// Hash hanya dibuang kalau memang berisi error, bukan token sesi yang valid.
function clearOAuthErrorFromUrl() {
    if (!window.history || !window.history.replaceState) return;
    const url = new URL(window.location.href);
    ['error', 'error_code', 'error_description', 'error_uri'].forEach(key => url.searchParams.delete(key));
    if (/[#&]error(_code|_description)?=/.test(url.hash)) url.hash = '';
    window.history.replaceState({}, document.title, url.pathname + url.search + url.hash);
}

function describeOAuthError(message) {
    // LINE lewat Supabase sering gagal di dua titik: izin openid tidak ikut
    // diminta, atau provider masih Auto-discovery (tanda tangan ID token HS256
    // ditolak Supabase yang hanya menerima ES256).
    if (/getting user profile from external provider/i.test(message)) {
        return 'Login LINE gagal saat mengambil profil. Coba lagi; kalau tetap gagal, admin perlu memakai Manual configuration di Supabase dan mengizinkan user tanpa email.';
    }
    return message;
}

function showOAuthRedirectError() {
    const message = describeOAuthError(readOAuthRedirectError());
    if (!message) return;

    clearOAuthErrorFromUrl();
    openCustomerAuth('login');

    const errorBox = document.getElementById('customer-auth-error');
    if (errorBox) {
        errorBox.textContent = 'Login gagal: ' + message;
        errorBox.classList.remove('hidden');
    }
    showToast('Login gagal: ' + message, 'error');
}

// ---------- Snapshot beranda: tampil instan saat halaman dibuka ulang ----------
// Banner pengumuman, produk carousel, dan angka pencapaian disimpan di perangkat
// setelah berhasil dimuat. Saat dibuka lagi, isi snapshot dipakai lebih dulu
// supaya beranda langsung terlihat, lalu diam-diam diperbarui dari server.
const HOME_SNAPSHOT_KEY = 'piciquw-home-snapshot-v1';
const HOME_SNAPSHOT_MAX_AGE = 7 * 24 * 60 * 60 * 1000;

function saveHomeSnapshot() {
    try {
        localStorage.setItem(HOME_SNAPSHOT_KEY, JSON.stringify({
            savedAt: Date.now(),
            announcement: state.announcement || null,
            homeSettings: state.homeSettings || null,
            products: Array.isArray(state.products) ? state.products : [],
            productVariants: Array.isArray(state.productVariants) ? state.productVariants : [],
            // Isi halaman lain ikut disimpan supaya kunjungan berikutnya tidak
            // perlu menunggu jaringan untuk melihat batch, testimoni, dan QnA.
            batches: Array.isArray(state.batches) ? state.batches : [],
            reviews: Array.isArray(state.reviews) ? state.reviews.slice(0, 60) : [],
            qnaCategories: state.qnaCategories || [],
            qnaItems: state.qnaItems || [],
            marketSections: state.marketSections || [],
            marketSectionItems: state.marketSectionItems || [],
            paymentSettings: state.paymentSettings || null,
            policies: state.policies || []
        }));
    } catch (err) {
        // Penyimpanan penuh atau mode privat: beranda tetap jalan tanpa snapshot.
    }
}

function loadHomeSnapshot() {
    try {
        const raw = localStorage.getItem(HOME_SNAPSHOT_KEY);
        if (!raw) return false;
        const data = JSON.parse(raw);
        if (!data || Date.now() - Number(data.savedAt || 0) > HOME_SNAPSHOT_MAX_AGE) return false;

        if (Array.isArray(data.products) && data.products.length) state.products = data.products;
        if (Array.isArray(data.productVariants)) state.productVariants = data.productVariants;
        if (data.homeSettings) state.homeSettings = data.homeSettings;
        state.announcement = data.announcement || null;
        if (Array.isArray(data.batches) && data.batches.length) state.batches = data.batches;
        if (Array.isArray(data.reviews) && data.reviews.length) state.reviews = data.reviews;
        if (Array.isArray(data.qnaCategories)) state.qnaCategories = data.qnaCategories;
        if (Array.isArray(data.qnaItems)) state.qnaItems = data.qnaItems;
        if (Array.isArray(data.marketSections)) state.marketSections = data.marketSections;
        if (Array.isArray(data.marketSectionItems)) state.marketSectionItems = data.marketSectionItems;
        if (data.paymentSettings) state.paymentSettings = data.paymentSettings;
        if (Array.isArray(data.policies) && data.policies.length) state.policies = data.policies;
        return true;
    } catch (err) {
        return false;
    }
}

// Menampilkan bagian beranda yang datanya dinamis memakai isi snapshot.
function renderHomeFromSnapshot() {
    if (!loadHomeSnapshot()) return;
    renderSiteAnnouncement();
    renderHomeStats();
    renderHomeCarousel();
    // Bagian lain ikut tampil dari simpanan, jadi pindah halaman tidak terasa
    // kosong sambil menunggu jawaban server.
    renderBatches();
    renderMarketplace();
    renderTestimonials();
    renderHelpPolicies();
    renderQnaPills();
    renderQnaSection();

    // Isi sudah terlihat dari simpanan, jadi lapisan loading tidak perlu ditahan
    // sampai jaringan selesai. Data baru tetap masuk dan menggantikan tampilan.
    const loadingState = document.getElementById('loading-state');
    if (loadingState) loadingState.classList.add('hidden');
}

// Header tanpa latar saat di puncak halaman, lalu berlatar begitu digulir.
// Tanpa latar saat digulir, isi halaman lewat di belakang menu dan tampak
// berantakan.
function initHeaderScrollState() {
    const header = document.querySelector('.site-header');
    if (!header) return;
    let ticking = false;
    const apply = () => {
        ticking = false;
        header.classList.toggle('is-scrolled', window.scrollY > 20);
    };
    window.addEventListener('scroll', () => {
        if (ticking) return;
        ticking = true;
        requestAnimationFrame(apply);
    }, { passive: true });
    apply();
}

let clientErrorSent = 0;
function initClientErrorReporting() {
    if (typeof window === 'undefined' || window.__piciquwErrorReporting) return;
    window.__piciquwErrorReporting = true;

    const send = (payload) => {
        if (clientErrorSent >= 5) return;
        clientErrorSent += 1;
        try {
            fetch('/api/client-error', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(payload),
                keepalive: true
            }).catch(() => {});
        } catch (err) {
            // Mode privat atau jaringan putus: lapor error tidak boleh ikut rusak.
        }
    };

    window.addEventListener('error', (event) => {
        const message = String(event?.message || '').trim();
        if (!message) return;
        send({
            message: message.slice(0, 500),
            source: String(event.filename || '').split('/').pop().slice(0, 120),
            line: Number(event.lineno) || 0,
            column: Number(event.colno) || 0,
            page: location.pathname,
            stack: String(event.error?.stack || '').slice(0, 1000)
        });
    });

    window.addEventListener('unhandledrejection', (event) => {
        const reason = event?.reason;
        const message = String(reason?.message || reason || 'Unhandled rejection').trim().slice(0, 500);
        send({
            message,
            source: 'unhandledrejection',
            page: location.pathname,
            stack: String(reason?.stack || '').slice(0, 1000)
        });
    });
}

async function initApp() {
    initClientErrorReporting();
    document.getElementById('year').textContent = new Date().getFullYear();
    initHeaderScrollState();
    splitHeroBrand();
    splitPageTitles();
    bindHomeStatGlow();
    initDataSaver();
    applyMobileNavState(readMobileNavHidden());
    renderQnaPills();
    renderQnaSection();
    renderSocialContacts();
    applyCsLauncherState(readCsHidden());
    bindChatPrefetch();
    lucide.createIcons();

    applySiteMetadata(readPageFromUrl() || 'home');

    // Beranda tampil dulu dari simpanan di perangkat, jadi tidak ada jeda kosong
    // sambil menunggu sesi & data dari Supabase.
    renderHomeFromSnapshot();

    // Soal captcha dan pengawas keluar otomatis disiapkan sekali di awal.
    newCaptcha('guest');
    newCaptcha('jastip');
    startAdminIdleWatch();

    sb = window.supabase.createClient(normalizeSupabaseUrl(SUPABASE_URL), SUPABASE_ANON_KEY, {
        auth: {
            // PKCE memakai state dan code verifier, jadi kode balik dari LINE atau
            // email reset tidak bisa dipakai ulang di perangkat lain.
            flowType: 'pkce',
            detectSessionInUrl: true,
            persistSession: true
        }
    });

    // Tautan reset password harus langsung membuka form password baru. Tandanya
    // dibaca sebelum supabase-js memakai parameter di URL, karena parameter itu
    // hilang setelah diproses. Tanpa ini, link terpakai sekali lalu klik kedua
    // hanya bilang "kedaluwarsa".
    const recovery = readRecoveryLinkParams();

    // Template email dengan token_hash tidak butuh code verifier, jadi tetap
    // jalan walau link dibuka dari aplikasi email atau browser lain.
    if (recovery.tokenHash) {
        try {
            const { error } = await sb.auth.verifyOtp({ token_hash: recovery.tokenHash, type: recovery.type || 'recovery' });
            if (error) throw error;
        } catch (err) {
            console.warn('Link reset password ditolak:', err?.message || err);
            recovery.failed = true;
        }
    }

    // Jam server dan sesi login berjalan berbarengan dengan permintaan data
    // publik. Dulu ketiganya berurutan, jadi pengunjung menunggu tiga kali
    // bolak-balik sebelum kartu produk sempat muncul.
    const sessionReady = (async () => {
        await syncServerTime();
        const { data: { session } } = await sb.auth.getSession();
        await applyAuthSession(session?.user);
        showOAuthRedirectError();

        if (recovery.fromLink) {
            if (session?.user && !recovery.failed) completeRecoveryRedirect();
            else showRecoveryLinkProblem(recovery.type === 'invite');
        }
    })();

    sb.auth.onAuthStateChange((event, session) => {
        // Sesi awal sudah dibaca initApp (getSession + applyAuthSession). Kalau
        // event ini ikut memuat data, semua tabel diambil dua kali setiap kali
        // halaman dibuka, padahal hasilnya sama.
        if (event === 'INITIAL_SESSION') return;

        // Callback ini sengaja tidak ditunggu. supabase-js menunggu semua callback
        // onAuthStateChange selesai sebelum signInWithPassword dianggap jadi, jadi
        // kalau di sini kita await data akun, tombol Masuk ikut tertahan.
        (async () => {
            await applyAuthSession(session?.user);
            // Datang dari link reset password atau undangan admin di email: langsung
            // minta password baru. Undangan bisa memicu SIGNED_IN, bukan PASSWORD_RECOVERY.
            if (event === 'PASSWORD_RECOVERY') completeRecoveryRedirect();
            else if (event === 'SIGNED_IN' && recovery.fromLink) completeRecoveryRedirect();

            if (state.user) {
                // Admin masih perlu data publik lengkap (kebijakan, tagihan, dll).
                await fetchAllData();
            } else {
                // Customer cukup memuat data akunnya; data publik sudah tampil.
                await fetchAccountData();
            }
            renderAll();
            if (!state.user) loadSitePopups().catch(() => {});
        })().catch((err) => console.warn('Gagal memperbarui data setelah perubahan sesi:', err?.message || err));
    });

    await Promise.all([sessionReady, fetchAllData({ skipAccount: true })]);

    // QnA dan testimoni menyusul, tidak menahan tampilan awal.
    scheduleSecondaryData();

    // Bagian akun (tagihan, profil, wishlist) menyusul setelah sesi diketahui,
    // dan render ulang hanya perlu kalau memang ada akun yang datanya baru masuk.
    if (state.user || state.customer) {
        try {
            await fetchAccountData();
            renderAll();
        } catch (accountErr) {
            console.warn('Gagal memuat data akun:', accountErr?.message || accountErr);
        }
    }

    // Pengumuman popup website menyusul supaya tidak menahan tampilan awal.
    window.setTimeout(() => { loadSitePopups().catch(() => {}); }, 500);

    setupRealtimeSubscriptions();
    document.addEventListener('visibilitychange', handleVisibilityChange);
    window.addEventListener('offline', () => setSyncStatus('offline'));
    window.addEventListener('online', () => setSyncStatus('connecting'));
    startCountdownTicker();
    startInvoicePolling();

    // Tombol back/forward mengikuti alamat halaman, bukan meninggalkan situs.
    window.addEventListener('popstate', () => {
        switchPage(readPageFromUrl() || 'home', false, 'none');
    });

    // Kembali ke tab admin langsung mengambil tiket terbaru.
    document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible') refreshSupportTicketsIfIdle();
    });

    const params = new URLSearchParams(window.location.search);
    const kodeParam = params.get('kode');

    // Pintu masuk admin tanpa tombol yang terlihat publik: buka
    // https://situs/?admin=1 atau tambahkan #admin di akhir alamat.
    if (params.get('admin') === '1' || window.location.hash === '#admin') {
        openLoginModal();
    }

    const produkParam = params.get('produk');
    const wishlistParam = params.get('wishlist');
    const lacakParam = params.get('lacak');

    if (lacakParam) {
        switchPage('home', true, 'replace');
        openSharedOrder(lacakParam);
    } else if (wishlistParam) {
        switchPage('home', true, 'replace');
        openSharedWishlist(wishlistParam);
    } else if (produkParam) {
        // Deep link produk: produk sudah dimuat oleh fetchAllData() di atas.
        switchPage('market', true, 'replace');
        openProductDetail(produkParam);
    } else if (kodeParam) {
        switchPage('billing', true, 'replace');
        document.getElementById('customer-invoice-code').value = kodeParam.toUpperCase();
        await lookupInvoiceByCode(kodeParam.toUpperCase());
    } else {
        // /layanan, /marketplace, /qna, atau ?page=... langsung membuka halaman itu.
        switchPage(readPageFromUrl() || 'home', true, 'replace');
    }
}

// Semua baris tagihan, diambil per halaman 1000 (batas bawaan PostgREST).
// Tanpa ini tagihan ke-1001 dan seterusnya hilang diam-diam dari dashboard admin
// maupun dari laporan Excel, tanpa pesan apa pun.
async function fetchAllInvoicesPaged() {
    const PAGE_SIZE = 1000;
    const MAX_ROWS = 5000;   // batas aman supaya browser tidak menarik data tanpa henti
    const rows = [];
    for (let from = 0; ; from += PAGE_SIZE) {
        const { data, error } = await sb
            .from('invoices')
            .select('*')
            .order('created_at', { ascending: false })
            .order('id', { ascending: true })   // tie-breaker agar urutan antar halaman stabil
            .range(from, from + PAGE_SIZE - 1);
        if (error) throw error;
        if (!data || data.length === 0) break;
        rows.push(...data);
        if (data.length < PAGE_SIZE) break;
        if (rows.length >= MAX_ROWS) {
            console.warn('Daftar tagihan dipotong di', MAX_ROWS, 'baris. Pakai filter tanggal untuk melihat sisanya.');
            break;
        }
    }
    return rows;
}

// Banner "gagal memuat data" di atas halaman. Sebelumnya kegagalan fetch hanya
// masuk console, sehingga pengunjung melihat daftar batch kosong tanpa penjelasan.
function showDataError(message) {
    const banner = document.getElementById('data-error-banner');
    if (!banner) return;
    if (!message) {
        banner.classList.add('hidden');
        banner.classList.remove('flex');
        return;
    }
    const text = document.getElementById('data-error-text');
    if (text) text.textContent = message;
    banner.classList.remove('hidden');
    banner.classList.add('flex');
}

// Testimoni publik dibaca dari view reviews_public (tanpa user_id/invoice_id).
// Sebelum SQL view dijalankan, pakai kolom aman dari tabel reviews yang hanya
// berisi ulasan terbit, supaya beranda tidak kosong.
async function loadPublicReviews() {
    if (!sb) return { data: [], error: null };
    const columns = 'id,product_id,reviewer_name,rating,comment,photo_url,is_published,source,created_at';
    let res = await sb.from('reviews_public').select(columns).order('created_at', { ascending: false }).limit(200);
    if (res.error) {
        res = await sb.from('reviews').select(columns).eq('is_published', true)
            .order('created_at', { ascending: false }).limit(200);
    }
    return res;
}

// Data tambahan khusus admin: voucher, permintaan restock, dan daftar admin.
// Semuanya non-fatal supaya dashboard tetap jalan walau SQL-nya belum dijalankan.
// Admin memuat event analitik 30 hari terakhir, dibaca bertahap 1000 baris
// supaya tidak terpotong di batas 2000 event.
async function fetchAnalyticsEvents() {
    const since = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString();
    const pageSize = 1000;
    const maxPages = 50;
    let rows = [];
    for (let page = 0; page < maxPages; page++) {
        const from = page * pageSize;
        const { data, error } = await sb.from('analytics_events')
            .select('event,path,meta,created_at')
            .gte('created_at', since)
            .order('created_at', { ascending: false })
            .range(from, from + pageSize - 1);
        if (error) return { data: rows, error };
        rows = rows.concat(data || []);
        if (!data || data.length < pageSize) break;
    }
    return { data: rows, error: null };
}

async function fetchAdminExtras() {
    if (!sb || !state.user) return;

    const [vouchersRes, restockRes, adminsRes, auditRes, profilesRes, mergesRes, ticketsRes, aiLogsRes, analyticsRes, jastipRes, notesRes, tagsRes, ticketMessagesRes, emailOutboxRes, pushOutboxRes, heartbeatRes, broadcastsRes, refundsRes, savedAddressesRes, cashflowRes, pushDevicesRes] = await Promise.all([
        sb.from('vouchers').select('*').order('created_at', { ascending: false }),
        sb.from('restock_requests').select('*, products(name)').order('created_at', { ascending: false }).limit(50),
        sb.from('admins').select('email').order('created_at', { ascending: true }),
        sb.from('audit_log').select('*').order('created_at', { ascending: false }).limit(100),
        sb.from('profiles').select('*').order('created_at', { ascending: false }).limit(200),
        sb.from('stockpile_merges').select('*').order('created_at', { ascending: false }).limit(30),
        sb.from('support_tickets').select('*').order('created_at', { ascending: false }).limit(100),
        sb.from('ai_question_logs').select('*').order('created_at', { ascending: false }).limit(300),
        fetchAnalyticsEvents(),
        sb.from('jastip_requests').select('*').order('created_at', { ascending: false }).limit(100),
        sb.from('customer_notes').select('*').order('created_at', { ascending: false }).limit(300),
        sb.from('customer_tags').select('*'),
        sb.from('support_ticket_messages').select('*').order('created_at', { ascending: true }).limit(1000),
        sb.from('email_outbox').select('*').order('created_at', { ascending: false }).limit(100),
        sb.from('push_outbox').select('*').order('created_at', { ascending: false }).limit(100),
        sb.from('cron_heartbeat').select('*').order('updated_at', { ascending: false }).limit(5),
        sb.from('broadcast_campaigns').select('*').order('created_at', { ascending: false }).limit(50),
        sb.from('refunds').select('*').order('created_at', { ascending: false }).limit(100),
        sb.from('saved_addresses').select('*').order('created_at', { ascending: false }).limit(200),
        sb.from('cashflow_entries').select('*').order('entry_date', { ascending: false }).order('created_at', { ascending: false }).limit(500),
        sb.rpc('admin_push_perangkat')
    ]);

    if (vouchersRes.error) console.warn('Gagal memuat voucher:', vouchersRes.error.message);
    if (restockRes.error) console.warn('Gagal memuat permintaan restock:', restockRes.error.message);
    if (adminsRes.error) console.warn('Gagal memuat daftar admin:', adminsRes.error.message);
    if (auditRes.error) console.warn('Gagal memuat log aktivitas:', auditRes.error.message);

    if (auditRes.data) state.auditLog = auditRes.data;
    if (profilesRes.error) console.warn('Gagal memuat daftar pelanggan:', profilesRes.error.message);
    if (profilesRes.data) state.profiles = profilesRes.data;

    if (mergesRes.error) console.warn('Gagal memuat permintaan gabung packing:', mergesRes.error.message);
    if (mergesRes.data) state.stockpileMerges = mergesRes.data;

    if (vouchersRes.data) state.vouchers = vouchersRes.data;
    if (restockRes.data) state.restockRequests = restockRes.data;
    if (adminsRes.data) state.adminEmails = adminsRes.data.map(row => (row.email || '').toLowerCase());
    if (ticketsRes.error) console.warn('Gagal memuat tiket bantuan:', ticketsRes.error.message);
    state.supportTicketsError = ticketsRes.error ? (ticketsRes.error.message || 'Gagal memuat tiket.') : '';
    state.supportTickets = ticketsRes.error ? [] : (ticketsRes.data || []);
    state.aiQuestionLogs = aiLogsRes.error ? [] : (aiLogsRes.data || []);
    state.analyticsEvents = analyticsRes.error ? [] : (analyticsRes.data || []);
    state.ticketMessages = ticketMessagesRes.error ? [] : (ticketMessagesRes.data || []);
    state.emailOutbox = emailOutboxRes.error ? [] : (emailOutboxRes.data || []);
    state.pushOutbox = pushOutboxRes.error ? [] : (pushOutboxRes.data || []);
    state.pushDevicesError = pushDevicesRes.error
        ? (/could not find|does not exist|schema cache/i.test(pushDevicesRes.error.message || '')
            ? 'Jalankan supabase/diagnostik-push.sql dulu.'
            : (pushDevicesRes.error.message || 'Gagal membaca status perangkat.'))
        : '';
    state.pushDevices = pushDevicesRes.error ? null : (pushDevicesRes.data || []);
    state.cronHeartbeat = heartbeatRes.error ? null : ((heartbeatRes.data || []).find(row => row.id === 'telegram-cron') || (heartbeatRes.data || [])[0] || null);
    state.broadcasts = broadcastsRes.error ? [] : (broadcastsRes.data || []);
    state.refunds = refundsRes.error ? [] : (refundsRes.data || []);
    if (cashflowRes.error) console.warn('Gagal memuat cashflow internal:', cashflowRes.error.message);
    state.cashflowError = cashflowRes.error ? (cashflowRes.error.message || 'Gagal memuat cashflow.') : '';
    state.cashflowEntries = cashflowRes.error ? [] : (cashflowRes.data || []).filter(row => canAdminSeeGroup(row.group_type));
    state.savedAddresses = savedAddressesRes.error ? [] : (savedAddressesRes.data || []);
    state.jastipRequests = jastipRes.error ? [] : (jastipRes.data || []);
    state.customerNotes = notesRes.error ? [] : (notesRes.data || []);
    state.customerTags = tagsRes.error ? [] : (tagsRes.data || []);

    // Statistik voucher: berapa tagihan Lunas yang benar-benar memakai tiap kode.
    try {
        const { data: statsRows, error: statsErr } = await sb.rpc('voucher_stats');
        if (statsErr) console.warn('Gagal memuat statistik voucher:', statsErr.message);
        else {
            state.voucherStats = {};
            (statsRows || []).forEach(row => { state.voucherStats[row.code] = row; });
        }
    } catch (statsErr) {
        console.warn('Gagal memuat statistik voucher:', statsErr?.message || statsErr);
    }
}

// Data yang butuh sesi login (tagihan, profil, wishlist, data admin).
// Dipisah supaya isi publik bisa tampil lebih dulu tanpa menunggu bagian ini.
async function fetchAccountData() {
    if (!sb) return;

    if (state.user) {
        state.invoices = (await fetchAllInvoicesPaged()).filter(inv => canAdminSeeGroup(getInvoiceGroup(inv)));
        await fetchAdminExtras();

        // Kebijakan dari admin hanya bisa dibaca admin (RLS menolak pengunjung),
        // jadi tidak diminta untuk tamu: dulu setiap muat halaman menghasilkan
        // satu request 401 yang tidak berguna.
        try {
            const { data: policyRows, error: policyErr } = await sb
                .from('site_policies')
                .select('*')
                .order('sort_order', { ascending: true });
            if (!policyErr) state.policies = policyRows || [];
        } catch (policyErr) {
            // Tabel opsional: bagian kebijakan tetap pakai isi bawaan.
        }
    }

    if (state.customer) {
        // Semua data akun diambil bersamaan supaya login tidak menunggu satu
        // permintaan selesai sebelum permintaan berikutnya dimulai.
        const profileReady = fetchMyProfile().then(async (profile) => {
            state.profile = profile;
            await syncLineProfileName();
            if (state.profile?.full_name) state.customer.name = state.profile.full_name;
            // Nama dan kontak titip cari diisi dari profil begitu profil selesai dimuat.
            syncJastipFormState();
            renderProfileAddress();
        });

        const wishlistReady = (async () => {
            try {
                const wishRes = await sb.from('wishlists').select('product_id').eq('user_id', state.customer.id);
                if (!wishRes.error) {
                    const dbList = (wishRes.data || []).map(row => row.product_id);
                    // Gabungkan wishlist tamu (tersimpan di perangkat) ke akun.
                    const missing = readLocalWishlist().filter(id => !dbList.includes(id));
                    if (missing.length > 0) {
                        const ins = await sb.from('wishlists').insert(
                            missing.map(productId => ({ user_id: state.customer.id, product_id: productId }))
                        );
                        state.wishlist = ins.error ? dbList : [...dbList, ...missing];
                        if (!ins.error) writeLocalWishlist([]);
                    } else {
                        state.wishlist = dbList;
                    }
                }
            } catch (wishErr) {
                console.warn('Gagal memuat wishlist:', wishErr?.message || wishErr);
            }
        })();

        // Keranjang dari akun ikut digabung, supaya pindah perangkat tidak hilang.
        const cartReady = mergeCartFromAccount();
        const addressesReady = loadSavedAddresses();

        const [invoices, refunds, tickets, notifications] = await Promise.all([
            fetchMyInvoices(),
            fetchMyRefunds(),
            fetchMyTickets(),
            fetchCustomerNotifications()
        ]);
        state.myInvoices = invoices;
        state.myRefunds = refunds;
        state.myTickets = tickets;
        state.customerNotifications = notifications;

        await Promise.all([profileReady, wishlistReady, cartReady, addressesReady]);

        // Ringkasan pesanan aktif di beranda ikut diperbarui setelah login.
        renderHomeActiveOrders();
    } else {
        state.profile = null;
        state.myRefunds = [];
        state.customerNotifications = [];
        // Tamu: pakai wishlist yang tersimpan di perangkat ini.
        state.wishlist = readLocalWishlist();
    }

    if (state.activeCustomerInvoice) {
        const codeToRefresh = state.activeCustomerInvoice.invoice_code;
        if (state.user) {
            const fresh = await sb.from('invoices').select('*').eq('invoice_code', codeToRefresh).maybeSingle();
            if (fresh.data) {
                state.activeCustomerInvoice = fresh.data;
                renderCustomerInvoiceResult();
            }
        } else {
            const { data: rpcData } = await sb.rpc('get_customer_invoice', { p_code: codeToRefresh });
            const freshRow = Array.isArray(rpcData) ? rpcData[0] : rpcData;
            if (freshRow) {
                state.activeCustomerInvoice = freshRow;
                renderCustomerInvoiceResult();
            }
        }
    }
}

async function fetchAllData({ skipAccount = false } = {}) {
    if (!sb) return;
    try {
        // Semua tabel publik diminta bersamaan. Dulu testimoni, banner, dan
        // kebijakan dijalankan setelah blok ini selesai, sehingga pengunjung
        // menunggu tiga kali bolak-balik tambahan sebelum halaman lengkap.
        // QnA dan testimoni berada di bagian bawah halaman, jadi tidak diminta
        // di awal. Keduanya baru dimuat lewat loadSecondaryData() saat pengunjung
        // mendekati bagian itu atau membuka halaman QnA.
        const [batchesRes, settingsRes, paymentRes, productsRes, variantsRes, sectionsRes, sectionItemsRes, homeRes, announcementRes] = await Promise.all([
            sb.from('batches').select('*'),
            sb.from('country_settings').select('*'),
            sb.from('payment_settings').select('*').eq('id', 'default').maybeSingle(),
            sb.from('products').select('*').order('created_at', { ascending: false }),
            sb.from('product_variants').select('*').order('display_order', { ascending: true }),
            sb.from('market_sections').select('*').order('display_order', { ascending: true }),
            sb.from('market_section_products').select('*'),
            sb.from('home_settings').select('*').eq('id', 'default').maybeSingle(),
            sb.from('site_announcement').select('*').eq('id', 1).maybeSingle()
        ]);

        // Produk marketplace dibuat non-fatal: kalau tabelnya belum ada / gagal dimuat,
        // batch & tagihan tetap jalan (marketplace cuma tampil kosong).
        if (productsRes.error) console.warn('Gagal memuat produk marketplace:', productsRes.error.message);
        if (variantsRes.error) console.warn('Gagal memuat varian produk:', variantsRes.error.message);
        if (sectionsRes.error) console.warn('Gagal memuat baris rekomendasi:', sectionsRes.error.message);
        if (sectionItemsRes.error) console.warn('Gagal memuat isi baris rekomendasi:', sectionItemsRes.error.message);
        if (homeRes.error) console.warn('Gagal memuat pengaturan beranda:', homeRes.error.message);

        // Angka pencapaian dipakai lebih dulu: kalau tabel lain gagal dimuat,
        // beranda tetap memakai angka yang tersimpan (bukan nilai bawaan).
        if (homeRes.data) state.homeSettings = homeRes.data;

        if (batchesRes.error || settingsRes.error || paymentRes.error) {
            throw batchesRes.error || settingsRes.error || paymentRes.error;
        }

        if (batchesRes.data) {
            state.batches = batchesRes.data.sort((a, b) =>
                a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' })
            );
        }
        if (settingsRes.data) {
            settingsRes.data.forEach(row => {
                state.comingSoonMap[row.country] = row.coming_soon;
                // Kurs boleh kosong (database lama): kalau kosong, pakai nilai di config.js.
                state.simOverrides[row.country] = {
                    kurs: row.kurs == null ? null : Number(row.kurs),
                    updatedAt: row.kurs_updated_at || null
                };
            });
        }
        if (paymentRes.data) {
            state.paymentSettings = {
                qris_url: paymentRes.data.qris_url || '',
                payment_methods: Array.isArray(paymentRes.data.payment_methods) ? paymentRes.data.payment_methods : [],
                payment_note: paymentRes.data.payment_note || '',
                order_expiry_hours: Math.min(168, Math.max(1, Number(paymentRes.data.order_expiry_hours) || 24)),
                shopee_packing_url: paymentRes.data.shopee_packing_url || ''
            };
        }

        if (productsRes.data) state.products = productsRes.data;
        if (variantsRes.data) state.productVariants = variantsRes.data;
        if (sectionsRes.data) state.marketSections = sectionsRes.data;
        if (sectionItemsRes.data) state.marketSectionItems = sectionItemsRes.data;
        if (announcementRes.error) console.warn('Gagal memuat pengumuman:', announcementRes.error.message);
        else state.announcement = announcementRes.data || null;



        // Simpan isi beranda untuk pemuatan berikutnya (tampil tanpa jeda).
        saveHomeSnapshot();

        if (!skipAccount) await fetchAccountData();
        showDataError(null);
    } catch (err) {
        console.error('Fetch error:', err);
        showDataError('Gagal memuat data terbaru. Periksa koneksi internetmu, lalu coba lagi.');
    } finally {
        document.getElementById('loading-state').classList.add('hidden');
        renderAll();
    }
}

// QnA dan testimoni ada di bagian bawah halaman. Dimuat sekali, lalu bagian
// terkait dirender ulang. Ini menghemat beberapa permintaan saat halaman dibuka.
let secondaryDataPromise = null;

async function loadSecondaryData() {
    if (!sb || secondaryDataPromise) return secondaryDataPromise;
    secondaryDataPromise = (async () => {
        try {
            const [cats, items, reviews] = await Promise.all([
                sb.from('qna_categories').select('*').order('display_order', { ascending: true }),
                sb.from('qna_items').select('*').order('display_order', { ascending: true }),
                loadPublicReviews()
            ]);
            if (cats.error) console.warn('Gagal memuat kategori QnA:', cats.error.message);
            else state.qnaCategories = cats.data || [];
            if (items.error) console.warn('Gagal memuat pertanyaan QnA:', items.error.message);
            else state.qnaItems = items.data || [];
            if (reviews.error) console.warn('Gagal memuat testimoni:', reviews.error.message);
            else state.reviews = reviews.data || [];

            saveHomeSnapshot();
            renderQnaPills();
            renderQnaSection();
            renderTestimonials();
        } catch (err) {
            console.warn('Gagal memuat QnA/testimoni:', err?.message || err);
            secondaryDataPromise = null;
        }
    })();
    return secondaryDataPromise;
}

// Dimuat saat pengunjung mendekati bagian testimoni, atau paling lambat 2,5
// detik setelah halaman tampil. Jadi datanya tetap siap walau tidak digulir.
function scheduleSecondaryData() {
    if (secondaryDataPromise) return;
    const anchor = document.getElementById('testi-grid') || document.getElementById('page-home');
    if (anchor && typeof IntersectionObserver === 'function') {
        const observer = new IntersectionObserver((entries) => {
            if (entries.some((entry) => entry.isIntersecting)) {
                observer.disconnect();
                loadSecondaryData();
            }
        }, { rootMargin: '600px 0px' });
        observer.observe(anchor);
    }
    setTimeout(loadSecondaryData, 2500);
}

// Satu event realtime sering datang beruntun (mis. admin menyimpan 10 produk).
// Tanpa debounce, tiap event memicu fetch penuh ke database.
function debounce(fn, wait) {
    let timer = null;
    return (...args) => {
        clearTimeout(timer);
        timer = setTimeout(() => fn(...args), wait);
    };
}

const scheduleFetchAllData = debounce(() => fetchAllData(), 600);

// Kolom cari batch dan marketplace cukup dirender sekali setelah berhenti
// mengetik. Tiap ketikan tidak perlu menyusun ulang seluruh daftar.
const scheduleBatchSearch = debounce(() => renderBatches(), 150);
function handleBatchSearchInput() {
    scheduleBatchSearch();
}
const scheduleMarketSearch = debounce(() => renderMarketplace(), 150);
let lastNoResultQuery = '';

let realtimeChannel = null;

function setupRealtimeSubscriptions() {
    if (!sb) {
        setSyncStatus('offline');
        return;
    }
    if (realtimeChannel) return;
    setSyncStatus('connecting');
    realtimeChannel = sb.channel('piciquw-all-realtime')
        .on('postgres_changes', { event: '*', schema: 'public', table: 'batches' }, () => scheduleFetchAllData())
        .on('postgres_changes', { event: '*', schema: 'public', table: 'country_settings' }, () => scheduleFetchAllData())
        .on('postgres_changes', { event: '*', schema: 'public', table: 'invoices' }, () => scheduleFetchAllData())
        .on('postgres_changes', { event: '*', schema: 'public', table: 'payment_settings' }, () => scheduleFetchAllData())
        .on('postgres_changes', { event: '*', schema: 'public', table: 'products' }, () => scheduleFetchAllData())
        .on('postgres_changes', { event: '*', schema: 'public', table: 'product_variants' }, () => scheduleFetchAllData())
        .on('postgres_changes', { event: '*', schema: 'public', table: 'market_sections' }, () => scheduleFetchAllData())
        .on('postgres_changes', { event: '*', schema: 'public', table: 'market_section_products' }, () => scheduleFetchAllData())
        .subscribe((status) => {
            if (status === 'SUBSCRIBED') setSyncStatus('live');
            else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT' || status === 'CLOSED') setSyncStatus('offline');
            else setSyncStatus('connecting');
        });
}

function stopRealtimeSubscriptions() {
    if (!realtimeChannel || !sb) return;
    sb.removeChannel(realtimeChannel);
    realtimeChannel = null;
    setSyncStatus('connecting');
}

// Hemat baterai dan kuota: saat tab disembunyikan semua timer dan koneksi
// realtime dihentikan. Saat tab terlihat lagi, semuanya dinyalakan ulang.
function handleVisibilityChange() {
    if (document.hidden) {
        if (countdownInterval) { clearInterval(countdownInterval); countdownInterval = null; }
        if (invoicePollInterval) { clearInterval(invoicePollInterval); invoicePollInterval = null; }
        stopHomeCarousel();
        stopRealtimeSubscriptions();
        return;
    }

    startCountdownTicker();
    startInvoicePolling();
    startHomeCarousel();
    setupRealtimeSubscriptions();
    pullCartFromAccount();
}

window.addEventListener('focus', () => {
    if (!document.hidden) pullCartFromAccount();
});

// Status koneksi realtime di footer (sebelumnya hanya teks statis "Live Terhubung").
// Status ditampilkan dua kali: versi HP dan versi desktop. Keduanya diperbarui
// lewat satu fungsi ini supaya tidak ada yang tertinggal.
function setSyncStatus(status) {
    const dots = [...document.querySelectorAll('#sync-dot, [data-sync-dot]')];
    const labels = [...document.querySelectorAll('#sync-label, [data-sync-label]')];
    if (dots.length === 0 || labels.length === 0) return;

    const styles = {
        live:       { text: 'Live Terhubung', dot: 'bg-emerald-500' },
        connecting: { text: 'Menghubungkan…', dot: 'bg-amber-400 animate-pulse' },
        offline:    { text: 'Terputus, data mungkin belum terbaru', dot: 'bg-rose-500' }
    };
    const current = styles[status] || styles.connecting;
    labels.forEach((label) => { label.textContent = current.text; });
    dots.forEach((dot) => { dot.className = `w-2.5 h-2.5 rounded-full ${current.dot}`; });
}

// ==================== QNA & SOCIAL CONTACTS RENDERING ====================
function setQnaCategory(categoryId) {
    state.qnaCategory = categoryId;
    state.openQnaIndex = -1;
    renderQnaPills();
    renderQnaSection();
}

function toggleQnaItem(idx) {
    state.openQnaIndex = state.openQnaIndex === idx ? -1 : idx;
    renderQnaSection();
}

// -------------------- QnA (dikelola admin) --------------------
// Sebelum SQL dijalankan, halaman tetap terisi dari data bawaan di js/content.js.
function getQnaCategoryList() {
    if (state.qnaCategories.length > 0) {
        return state.qnaCategories
            .map((row, index) => ({
                id: row.id,
                name: row.name,
                display_order: Number(row.display_order) || index + 1
            }))
            .sort((a, b) => a.display_order - b.display_order);
    }

    // Urutan ini meniru urutan pill sebelum QnA dipindah ke database.
    const fallbackOrder = ['Batch & Pengiriman', 'Tagihan & Denda', 'Shopee & Layanan'];

    return [...new Set(PICIQUW_QNA.map(item => item.category))]
        .sort((a, b) => {
            const indexA = fallbackOrder.indexOf(a);
            const indexB = fallbackOrder.indexOf(b);
            return (indexA === -1 ? 99 : indexA) - (indexB === -1 ? 99 : indexB);
        })
        .map((name, index) => ({ id: name, name, display_order: index + 1 }));
}

function getQnaItems(categoryId) {
    if (state.qnaCategories.length > 0) {
        return state.qnaItems
            .filter(item => item.category_id === categoryId && (item.is_published || Boolean(state.user)))
            .sort((a, b) => (Number(a.display_order) || 0) - (Number(b.display_order) || 0));
    }

    return PICIQUW_QNA
        .filter(item => item.category === categoryId)
        .map((item, index) => ({
            id: `${categoryId}-${index}`,
            question: item.question,
            answer: item.answer,
            is_published: true,
            display_order: index + 1
        }));
}

// Jawaban QnA berisi HTML terbatas. DOMPurify membuang script, atribut on*, dan
// alamat selain https. Kalau file DOMPurify gagal dimuat, dipakai pembersih
// cadangan di bawah supaya halaman tetap aman.
const QNA_ALLOWED_TAGS = new Set(['B', 'STRONG', 'I', 'EM', 'BR', 'CODE', 'UL', 'OL', 'LI', 'A', 'P']);
const QNA_PURIFY_CONFIG = {
    ALLOWED_TAGS: ['b', 'strong', 'i', 'em', 'br', 'code', 'ul', 'ol', 'li', 'a', 'p'],
    ALLOWED_ATTR: ['href'],
    ALLOW_DATA_ATTR: false,
    ALLOWED_URI_REGEXP: /^https:\/\//i,
    FORBID_TAGS: ['style', 'script', 'iframe', 'object', 'embed', 'form', 'link', 'meta'],
    FORBID_ATTR: ['style', 'srcset']
};

function sanitizeQnaHtml(html) {
    const raw = String(html || '');
    if (!raw.trim()) return '';

    if (window.DOMPurify) {
        const clean = window.DOMPurify.sanitize(raw, QNA_PURIFY_CONFIG);
        return clean.replace(/<a\s/gi, '<a target="_blank" rel="noopener noreferrer" ');
    }

    return sanitizeQnaHtmlFallback(raw);
}

function sanitizeQnaHtmlFallback(html) {
    const doc = new DOMParser().parseFromString(`<div id="qna-root">${html || ''}</div>`, 'text/html');
    const root = doc.getElementById('qna-root');
    if (!root) return '';

    // Tag berbahaya dibuang beserta isinya, bukan hanya dilepas tag-nya.
    root.querySelectorAll('script, style, iframe, object, embed, form, link, meta').forEach(el => el.remove());

    root.querySelectorAll('*').forEach(el => {
        if (!QNA_ALLOWED_TAGS.has(el.tagName)) {
            el.replaceWith(...el.childNodes);
            return;
        }

        [...el.attributes].forEach(attr => {
            const name = attr.name.toLowerCase();
            const safeHref = el.tagName === 'A' && name === 'href' && /^https:\/\//i.test(attr.value);
            if (!safeHref) el.removeAttribute(attr.name);
        });

        if (el.tagName === 'A') {
            el.setAttribute('target', '_blank');
            el.setAttribute('rel', 'noopener noreferrer');
        }
    });

    return root.innerHTML;
}

function renderQnaPills() {
    const container = document.getElementById('qna-cat-pills');
    if (!container) return;

    const categories = getQnaCategoryList();
    if (!state.qnaCategory || !categories.some(category => category.id === state.qnaCategory)) {
        state.qnaCategory = categories[0] ? categories[0].id : '';
    }

    container.innerHTML = categories.map(category => {
        const active = category.id === state.qnaCategory;
        const style = active
            ? 'font-extrabold bg-lilac-600 text-white shadow-sm'
            : 'font-bold bg-slate-50 text-slate-600 hover:bg-lilac-50 border border-slate-200';

        return `<button type="button" data-qna-cat="${escapeHtml(category.id)}" class="qna-cat-pill px-3.5 py-1.5 rounded-xl text-xs ${style} transition">${escapeHtml(category.name)}</button>`;
    }).join('');

    const adminBar = document.getElementById('qna-admin-bar');
    if (adminBar) {
        adminBar.classList.toggle('hidden', !state.user);
        adminBar.classList.toggle('flex', Boolean(state.user));
    }
}

function renderQnaSection() {
    const container = document.getElementById('qna-accordion-list');
    if (!container) return;

    const filtered = getQnaItems(state.qnaCategory);

    if (filtered.length === 0) {
        container.innerHTML = '<p class="text-xs text-slate-400 font-medium text-center py-4">Belum ada pertanyaan di kategori ini.</p>';
        return;
    }

    container.innerHTML = filtered.map((item, idx) => {
        const isOpen = state.openQnaIndex === idx;
        return `
            <div class="rounded-2xl border-2 transition-all ${isOpen ? 'border-lilac-300 bg-lilac-50/40' : 'border-slate-100 bg-slate-50/60 hover:border-lilac-200'}">
                <button 
                    type="button" 
                    data-act="toggleQnaItem" data-act-args="${encodeURIComponent(JSON.stringify([idx]))}"
                    aria-expanded="${isOpen}"
                    class="w-full p-3.5 sm:p-4 text-left flex items-center justify-between gap-3"
                >
                    <h3 class="font-display font-extrabold text-xs sm:text-sm text-slate-800 leading-snug">
                        ${escapeHtml(item.question)}
                    </h3>
                    <span class="w-7 h-7 rounded-xl bg-white border border-slate-200 text-slate-500 flex items-center justify-center shrink-0 transition-transform duration-200 ${isOpen ? 'rotate-180 text-lilac-600 border-lilac-300' : ''}">
                        <i data-lucide="chevron-down" class="w-4 h-4"></i>
                    </span>
                </button>
                ${isOpen ? `
                    <div class="px-3.5 sm:px-4 pb-3.5 sm:pb-4 pt-0 text-xs sm:text-sm text-slate-600 leading-relaxed border-t border-lilac-100/80">
                        <div class="pt-2.5">${sanitizeQnaHtml(item.answer)}</div>
                    </div>
                ` : ''}
            </div>
        `;
    }).join('');

    lucide.createIcons();
}

function renderSocialContacts() {
    const grid = document.getElementById('social-contacts-grid');
    const footerLinks = document.getElementById('footer-social-links');

    if (grid) {
        grid.innerHTML = PICIQUW_SOCIALS.map(soc => `
            <div class="p-4 rounded-2xl bg-white border-2 border-lilac-100 hover:border-tosca-300 shadow-xs transition flex flex-col justify-between gap-3 h-full">
                <div class="space-y-2">
                    <div class="flex items-center justify-between gap-2">
                        <div class="flex items-center gap-2.5 min-w-0">
                            <div class="w-9 h-9 rounded-xl ${soc.accentBg} flex items-center justify-center shrink-0">
                                ${soc.svgIcon}
                            </div>
                            <div class="min-w-0">
                                <h3 class="font-display font-black text-sm sm:text-base text-slate-800 leading-tight">${escapeHtml(soc.platform)}</h3>
                                <div class="text-xs font-extrabold text-lilac-700 truncate">${escapeHtml(soc.handle)}</div>
                            </div>
                        </div>
                        <span class="px-2 py-0.5 rounded-full bg-slate-100 text-slate-600 text-[9px] font-extrabold uppercase tracking-wider shrink-0">
                            ${escapeHtml(soc.badge)}
                        </span>
                    </div>

                    <p class="text-xs text-slate-500 leading-relaxed">
                        ${escapeHtml(soc.desc)}
                    </p>
                </div>

                <div class="flex items-center gap-1.5 pt-0.5">
                    <a 
                        href="${escapeHtml(soc.url)}" 
                        target="_blank" 
                        rel="noopener noreferrer" 
                        class="flex-1 py-2 px-3 rounded-xl ${soc.btnBg} text-xs font-extrabold transition flex items-center justify-center gap-1.5 shadow-xs"
                    >
                        <span>Buka ${escapeHtml(soc.shortName)}</span>
                        <i data-lucide="external-link" class="w-3.5 h-3.5"></i>
                    </a>
                    <button 
                        type="button" 
                        data-act="copyText" data-act-args="${encodeURIComponent(JSON.stringify([(escapeHtml(soc.copyValue)), (escapeHtml(soc.platform)) + " (" + (escapeHtml(soc.copyValue)) + ") disalin!"]))}" 
                        title="Salin ${escapeHtml(soc.copyValue)}"
                        class="p-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-600 transition shrink-0"
                    >
                        <i data-lucide="copy" class="w-3.5 h-3.5"></i>
                    </button>
                </div>
            </div>
        `).join('');
    }

    if (footerLinks) {
        footerLinks.innerHTML = PICIQUW_SOCIALS.map(soc => `
            <a href="${escapeHtml(soc.url)}" target="_blank" rel="noopener noreferrer" class="hover:text-lilac-600 transition">
                ${escapeHtml(soc.shortName)}
            </a>
        `).join('<span>&bull;</span>');
    }
}

// ==================== LIVE COUNTDOWN & PENALTY ENGINE ====================
function getRemainingParts(deadlineMs, nowMs = serverNow()) {
    const diff = Math.max(0, deadlineMs - nowMs);
    const days = Math.floor(diff / DAY_IN_MS);
    const hours = Math.floor((diff % DAY_IN_MS) / (60 * 60 * 1000));
    const minutes = Math.floor((diff % (60 * 60 * 1000)) / (60 * 1000));
    const seconds = Math.floor((diff % (60 * 1000)) / 1000);
    return { diff, days, hours, minutes, seconds };
}

// ==================== AUTO-REFRESH TAGIHAN CUSTOMER ====================
// Customer umumnya tidak menerima event realtime (tabel invoices dibatasi RLS),
// jadi tagihan yang sedang dibuka dicek ulang berkala lewat RPC. Dengan begitu status Lunas
// dan link Shopee muncul sendiri setelah admin memverifikasi.
let invoicePollInterval = null;

function startInvoicePolling() {
    if (invoicePollInterval) clearInterval(invoicePollInterval);
    invoicePollInterval = setInterval(refreshActiveCustomerInvoice, 15000);
}

async function refreshActiveCustomerInvoice() {
    const inv = state.activeCustomerInvoice;
    if (!sb || !inv || state.user || state.currentPage !== 'billing' || document.hidden) return;

    const waitingForLink = inv.status === 'Lunas' && inv.delivery_option !== 'ditimbun' && !getEffectiveShopeeLink(inv);
    if (inv.status === 'Lunas' && !waitingForLink) return;

    try {
        const rpcArgs = { p_code: inv.invoice_code };
        const savedContact = state.invoiceContacts?.[inv.invoice_code];
        if (savedContact) rpcArgs.p_contact = savedContact;
        const { data, error } = await sb.rpc('get_customer_invoice', rpcArgs);
        if (error) return;
        const fresh = Array.isArray(data) ? data[0] : data;
        if (!fresh || !state.activeCustomerInvoice || state.activeCustomerInvoice.invoice_code !== fresh.invoice_code) return;

        const watched = ['status', 'delivery_option', 'shopee_link', 'proof_url', 'proof_path', 'admin_note', 'amount', 'lunas_at', 'shipping_status', 'tracking_number', 'packed_at', 'shipped_at', 'delivered_at'];
        const changed = watched.some(k => (fresh[k] ?? null) !== (inv[k] ?? null));
        if (!changed) return;

        state.activeCustomerInvoice = fresh;
        renderCustomerInvoiceResult();

        if (inv.status !== 'Lunas' && fresh.status === 'Lunas') {
            showToast('Pembayaranmu sudah dikonfirmasi Lunas! ✨');
        } else if (!inv.shopee_link && fresh.shopee_link) {
            showToast('Link checkout packing Shopee sudah tersedia!');
        }
    } catch (err) {
        console.error('Refresh tagihan error:', err);
    }
}

let poRefreshTick = 0;

function startCountdownTicker() {
    if (countdownInterval) clearInterval(countdownInterval);
    countdownInterval = setInterval(() => {
        const nowMs = serverNow();

        const inv = state.activeCustomerInvoice;
        if (inv && inv.status !== 'Lunas') {
            const startMs = inv.created_at ? new Date(inv.created_at).getTime() : nowMs;
            const isDp = isPoDpInvoice(inv);
            const deadlineMs = startMs + (isDp ? DAY_IN_MS : GRACE_PERIOD_DAYS * DAY_IN_MS);
            const graceVisible = !document.getElementById('inv-grace-info-box').classList.contains('hidden');

            if (graceVisible) {
                if (nowMs >= deadlineMs) {
                    renderCustomerInvoiceResult();
                } else {
                    updateCustomerCountdownDOM(deadlineMs, nowMs, isDp);
                }
            }
        }

        // Hitung mundur batas bayar tiap pesanan marketplace di halaman Pesanan Saya.
        document.querySelectorAll('[data-order-expiry]').forEach(el => {
            const deadlineMs = Number(el.dataset.orderExpiry);
            if (!deadlineMs) return;

            el.textContent = formatOrderExpiryText(deadlineMs, nowMs);
            el.className = nowMs >= deadlineMs ? 'text-rose-600' : 'text-amber-600';

            // Tepat saat hitungan habis, pesanan langsung dibatalkan tanpa menunggu reload.
            if (nowMs >= deadlineMs) sweepExpiredOrders();
        });

        if (state.user) {
            document.querySelectorAll('[data-admin-cd-deadline]').forEach(el => {
                const dl = Number(el.dataset.adminCdDeadline);
                if (!dl) return;
                if (nowMs >= dl) {
                    renderAdminInvoices();
                } else {
                    const p = getRemainingParts(dl, nowMs);
                    el.textContent = `⏳ Sisa ${p.days}h ${String(p.hours).padStart(2, '0')}j ${String(p.minutes).padStart(2, '0')}m ${String(p.seconds).padStart(2, '0')}d`;
                }
            });
        }

        // Hitung mundur PO menumpang ticker ini, bukan interval 1 detik kedua.
        updatePoCountdowns();

        // View po_slots_public tidak mengirim event realtime. Selama halaman
        // Open PO terbuka, daftar slot disegarkan tiap 30 detik agar status
        // kosong/terisi tetap akurat. Timer ini ikut berhenti saat tab disembunyikan.
        poRefreshTick += 1;
        if (poRefreshTick >= 30) {
            poRefreshTick = 0;
            const poPage = document.getElementById('page-po');
            const po = getPoState();
            if (po.loaded && poPage && !poPage.classList.contains('hidden')) loadPoData(true);
        }
    }, 1000);
}

function updateCustomerCountdownDOM(deadlineMs, nowMs = serverNow(), isDp = false) {
    const p = getRemainingParts(deadlineMs, nowMs);
    document.getElementById('cd-days').textContent = String(p.days).padStart(2, '0');
    document.getElementById('cd-hours').textContent = String(p.hours).padStart(2, '0');
    document.getElementById('cd-minutes').textContent = String(p.minutes).padStart(2, '0');
    document.getElementById('cd-seconds').textContent = String(p.seconds).padStart(2, '0');

    const badge = document.getElementById('inv-countdown-urgency-badge');
    const box = document.getElementById('inv-grace-info-box');
    const isStockpile = isStockpileInvoice(state.activeCustomerInvoice);
    if (p.diff <= DAY_IN_MS) {
        badge.textContent = isDp ? '⏳ Segera Bayar DP' : (isStockpile ? '⏳ Segera Bayar' : '⚠️ Segera Bayar! < 24 Jam');
        badge.className = 'px-2.5 sm:px-3 py-1 rounded-full bg-amber-100 text-amber-800 text-[11px] font-extrabold animate-pulse';
        box.className = 'p-4 sm:p-5 rounded-3xl bg-gradient-to-br from-amber-50 via-orange-50/70 to-lilac-50/70 border-2 border-amber-300 space-y-3.5 sm:space-y-4';
    } else {
        badge.textContent = isDp ? 'Slot ditahan 24 jam' : (isStockpile ? 'Bebas Denda' : 'Aman • Denda Rp 0');
        badge.className = 'px-2.5 sm:px-3 py-1 rounded-full bg-tosca-100 text-tosca-800 text-[11px] font-extrabold';
        box.className = 'p-4 sm:p-5 rounded-3xl bg-gradient-to-br from-tosca-50 via-emerald-50/70 to-lilac-50/70 border-2 border-tosca-200 space-y-3.5 sm:space-y-4';
    }
}

// Pesanan yang dibuat lewat marketplace. Hanya pesanan ini yang punya batas bayar
// dan dibatalkan otomatis. Tagihan manual buatan admin tidak punya batas bayar:
// customer tetap bisa membayar kapan saja, dengan denda yang berjalan setelah 3 hari.
function isMarketplaceOrder(inv) {
    return (inv?.batch_info || '').trim().toLowerCase() === 'marketplace';
}

// Link CO Shopee yang tampil untuk customer: link khusus tagihan kalau ada,
// kalau kosong pakai link default dari Atur QRIS & Rekening untuk semua tagihan
// (marketplace maupun tagihan manual).
function getEffectiveShopeeLink(inv) {
    if (!inv || inv.delivery_option === 'ditimbun') return '';
    const custom = safeShopeeUrl(normalizeUrl(inv.shopee_link || ''));
    if (custom) return custom;
    return safeShopeeUrl(normalizeUrl(state.paymentSettings?.shopee_packing_url || ''));
}

// Tagihan DP Open PO dibuat otomatis saat customer memesan slot.
function isPoDpInvoice(inv) {
    return /^dp open po/i.test((inv?.batch_info || '').trim());
}

function getOrderExpiryMs(inv) {
    if (!isMarketplaceOrder(inv)) return NaN;
    const createdMs = inv?.created_at ? new Date(inv.created_at).getTime() : NaN;
    // Batas bayar mengikuti pengaturan admin (payment_settings.order_expiry_hours).
    const hours = Math.min(168, Math.max(1, Number(state.paymentSettings?.order_expiry_hours) || 24));
    return Number.isFinite(createdMs) ? createdMs + hours * 60 * 60 * 1000 : NaN;
}

// Baris keterangan batas bayar di kartu pesanan halaman Profil Saya.
function orderExpiryLineHtml(inv) {
    if (inv.status !== 'Belum Bayar') return '';
    if (!isMarketplaceOrder(inv)) {
        if (isStockpileInvoice(inv)) {
            return `<p class="text-[11px] font-bold text-tosca-700 leading-relaxed flex items-center gap-1.5"><i data-lucide="receipt" class="w-3.5 h-3.5 shrink-0"></i><span>Barang ditimbun bebas denda. Tagihan manual tetap bisa dibayar kapan saja.</span></p>`;
        }
        return `<p class="text-[11px] font-bold text-tosca-700 leading-relaxed flex items-center gap-1.5"><i data-lucide="receipt" class="w-3.5 h-3.5 shrink-0"></i><span>Tagihan manual dari admin, tetap bisa dibayar kapan saja. Denda berjalan setelah 3 hari.</span></p>`;
    }
    const deadlineMs = getOrderExpiryMs(inv);
    return `<p class="text-[11px] font-bold text-amber-600 leading-relaxed flex items-center gap-1.5"><i data-lucide="timer" class="w-3.5 h-3.5 shrink-0"></i><span data-order-expiry="${Number.isFinite(deadlineMs) ? deadlineMs : ''}">${escapeHtml(formatOrderExpiryText(deadlineMs))}</span></p>`;
}

function formatOrderExpiryText(deadlineMs, nowMs = serverNow()) {
    if (!Number.isFinite(deadlineMs)) return 'Bayar dalam 1x24 jam sejak pesanan dibuat.';

    const diff = deadlineMs - nowMs;
    if (diff <= 0) return 'Waktu pembayaran habis, pesanan dibatalkan otomatis.';

    const totalSeconds = Math.floor(diff / 1000);
    const hours = Math.floor(totalSeconds / 3600);
    const minutes = Math.floor((totalSeconds % 3600) / 60);
    const seconds = totalSeconds % 60;

    return `Sisa ${String(hours).padStart(2, '0')}j ${String(minutes).padStart(2, '0')}m ${String(seconds).padStart(2, '0')}d`;
}

function isOrderExpired(inv) {
    const deadlineMs = getOrderExpiryMs(inv);
    return Number.isFinite(deadlineMs) && deadlineMs <= serverNow();
}

// Pesanan marketplace yang lewat batas bayar langsung dibatalkan lewat RPC
// cancel_marketplace_order (stok & kuota voucher dikembalikan oleh database).
// Dipanggil setiap halaman Profil Saya / tagihan dibuka, jadi pembatalan tetap
// jalan walau cron di Supabase belum aktif.
const EXPIRY_CANCEL_TRIED = new Set();

async function sweepExpiredOrders() {
    if (!sb || !state.customer || state.expirySweepRunning) return 0;

    const expired = (state.myInvoices || []).filter(inv =>
        inv.status === 'Belum Bayar'
        && isMarketplaceOrder(inv)
        && isOrderExpired(inv)
        && !EXPIRY_CANCEL_TRIED.has(inv.invoice_code)
    );
    if (expired.length === 0) return 0;

    state.expirySweepRunning = true;
    let cancelled = 0;

    try {
        for (const inv of expired) {
            EXPIRY_CANCEL_TRIED.add(inv.invoice_code);

            const { error } = await sb.rpc('cancel_marketplace_order', { p_code: inv.invoice_code });
            if (error) {
                console.warn('Gagal membatalkan pesanan kedaluwarsa:', inv.invoice_code, error.message);
                continue;
            }

            inv.status = 'Dibatalkan';
            inv.cancelled_at = new Date().toISOString();
            cancelled += 1;

            if (state.activeCustomerInvoice?.invoice_code === inv.invoice_code) {
                state.activeCustomerInvoice = { ...state.activeCustomerInvoice, status: 'Dibatalkan' };
            }
        }
    } catch (err) {
        console.warn('Pembatalan otomatis gagal:', err?.message || err);
    } finally {
        state.expirySweepRunning = false;
    }

    if (cancelled > 0) {
        showToast(`${cancelled} pesanan dibatalkan otomatis karena lewat batas pembayaran.`);
        renderOrdersPage();
        if (state.activeCustomerInvoice) renderCustomerInvoiceResult();
    }

    return cancelled;
}

// Admin: setiap panel dibuka, pesanan marketplace yang lewat batas bayar langsung
// dibersihkan (stok kembali) lewat RPC expire_unpaid_orders. Cukup sekali per muat halaman.
async function expireUnpaidOrdersNow() {
    if (!sb || !state.user || state.expiryAdminSweepDone) return;
    state.expiryAdminSweepDone = true;

    try {
        const { data, error } = await sb.rpc('expire_unpaid_orders');
        if (error) {
            console.warn('Pembersihan pesanan kedaluwarsa gagal:', error.message);
            return;
        }

        if (Number(data) > 0) {
            showToast(`${data} pesanan marketplace dibatalkan otomatis karena lewat batas bayar.`);
            await fetchAllData();
        }
    } catch (err) {
        console.warn('Pembersihan pesanan kedaluwarsa gagal:', err?.message || err);
    }
}

// Nominal tagihan disimpan apa adanya, tanpa tambahan kode rupiah.
function getInvoiceBaseAmount(inv) {
    return Math.max(0, Number(inv?.amount || 0));
}

function isStockpileInvoice(inv) {
    return inv?.delivery_option === 'ditimbun';
}

function calculateInvoicePenalty(inv) {
    const baseAmount = getInvoiceBaseAmount(inv);
    const startMs = inv.created_at ? new Date(inv.created_at).getTime() : serverNow();
    const graceMs = GRACE_PERIOD_DAYS * DAY_IN_MS;
    const deadlineMs = startMs + graceMs;
    const deadlineDate = new Date(deadlineMs);
    const isLunas = inv.status === 'Lunas';
    const lunasDate = (isLunas && inv.lunas_at) ? new Date(inv.lunas_at) : null;

    // Barang ditimbun dan masa penitipan bebas denda. Nominal tetap dasar.
    if (isStockpileInvoice(inv)) {
        return {
            baseAmount,
            lateDays: 0,
            penalty: 0,
            totalAmount: baseAmount,
            startDate: new Date(startMs),
            deadlineMs,
            deadlineDate,
            lunasDate,
            isOverdue: false
        };
    }

    const endMs = (isLunas && inv.lunas_at)
        ? new Date(inv.lunas_at).getTime()
        : serverNow();

    const elapsedMs = Math.max(0, endMs - startMs);
    let lateDays = 0;

    if (elapsedMs > graceMs) {
        lateDays = Math.ceil((elapsedMs - graceMs) / DAY_IN_MS);
    }

    let penalty = lateDays * LATE_FEE_PER_DAY;

    // Server sudah menghitung denda dengan jam database. Pakai angka itu kalau ada.
    if (inv && inv.penalty_days != null && inv.penalty_amount != null) {
        lateDays = Number(inv.penalty_days) || 0;
        penalty = Number(inv.penalty_amount) || 0;
    }

    const totalAmount = baseAmount + penalty;

    return {
        baseAmount,
        lateDays,
        penalty,
        totalAmount,
        startDate: new Date(startMs),
        deadlineMs,
        deadlineDate,
        lunasDate: (isLunas && inv.lunas_at) ? new Date(inv.lunas_at) : null,
        isOverdue: lateDays > 0
    };
}

// ==================== ALAMAT HALAMAN (URL) ====================
// Tiap halaman bisa dibuka lewat alamatnya sendiri: /layanan, /marketplace,
// /qna, /tagihan, /tracker, /kalkulator, /profil. Alamat itu ikut berubah saat
// menu ditekan, jadi halaman bisa di-refresh atau dibagikan. GitHub Pages tidak
// punya server, jadi alamat tanpa .html dilayani 404.html yang mengarahkan balik
// ke ?page=... (lihat 404.html).
const PAGE_ROUTES = {
    layanan: 'layanan',
    market: 'marketplace',
    help: 'qna',
    tracker: 'tracker',
    billing: 'tagihan',
    simulasi: 'kalkulator',
    po: 'open-po',
    orders: 'profil',
    cashflow: 'cashflow',
    privacy: 'kebijakan-privasi',
    terms: 'syarat-ketentuan'
};

const ROUTE_META = {
    home: {
        title: 'PICIQUW: Homepage, Batch Tracker dan Cek Tagihan',
        description: 'PICIQUW: pantau batch pesanan KR, CH, JP & THAI, cek tagihan, dan kirim bukti pembayaran dalam satu halaman. Tagihan biasa bebas denda 3 hari sejak dibuat.'
    },
    layanan: {
        title: 'Layanan | PICIQUW',
        description: 'Pilih layanan PICIQUW: pantau batch, cek dan bayar tagihan, hitung kalkulator harga, atau belanja ready stock.'
    },
    market: {
        title: 'Marketplace Ready Stock | PICIQUW',
        description: 'Belanja album, photocard, dan merch ready stock dari Korea, China, Jepang, dan Thailand di PICIQUW.'
    },
    help: {
        title: 'QnA dan Kontak | PICIQUW',
        description: 'Pertanyaan umum dan kontak resmi PICIQUW untuk pesanan, pembayaran, dan pengiriman.'
    },
    tracker: {
        title: 'Batch Tracker | PICIQUW',
        description: 'Pantau status terkini pesanan dan perjalanan paket PICIQUW.'
    },
    billing: {
        title: 'Cek Tagihan | PICIQUW',
        description: 'Cek tagihan PICIQUW, pilih opsi barang, bayar via QRIS atau transfer, dan kirim bukti bayar.'
    },
    simulasi: {
        title: 'Kalkulator Harga | PICIQUW',
        description: 'Hitung perkiraan harga barang dari Korea, China, Jepang, dan Thailand dalam Rupiah.'
    },
    po: {
        title: 'Open PO | PICIQUW',
        description: 'Pantau jadwal PO, ambil slot member yang tersedia, atau titip cari barang dari Bunjang, Mercari, dan Xianyu.'
    },
    orders: {
        title: 'Profil Saya | PICIQUW',
        description: 'Kelola profil dan lihat pesanan PICIQUW.'
    },
    privacy: {
        title: 'Kebijakan Privasi | PICIQUW',
        description: 'Kebijakan privasi PICIQUW: data yang disimpan, alasan penyimpanan, dan pilihanmu.'
    },
    terms: {
        title: 'Syarat & Ketentuan | PICIQUW',
        description: 'Syarat dan ketentuan PICIQUW untuk pesanan, Open PO, penitipan barang, pembatalan, dan refund.'
    },
    dashboard: {
        title: 'Dashboard Admin | PICIQUW',
        description: 'Dashboard admin PICIQUW.'
    },
    cashflow: {
        title: 'Cashflow Internal | PICIQUW',
        description: 'Halaman internal PICIQUW untuk mencatat pemasukan dan pengeluaran Girl Group dan Boy Group.'
    }
};

const ROUTE_PAGES = Object.keys(PAGE_ROUTES).reduce((map, page) => {
    map[PAGE_ROUTES[page]] = page;
    return map;
}, {});

const KNOWN_PAGES = ['home', 'layanan', 'simulasi', 'tracker', 'billing', 'market', 'dashboard', 'cashflow', 'help', 'orders', 'po', 'privacy', 'terms'];

// Tautan berbasis hash (#market, #qna) tetap membuka halaman yang sama.
const HASH_PAGES = {
    home: 'home',
    layanan: 'layanan',
    marketplace: 'market',
    market: 'market',
    qna: 'help',
    help: 'help',
    tracker: 'tracker',
    tagihan: 'billing',
    billing: 'billing',
    kalkulator: 'simulasi',
    simulasi: 'simulasi',
    profil: 'orders',
    orders: 'orders',
    cashflow: 'cashflow',
    privasi: 'privacy',
    privacy: 'privacy',
    'kebijakan-privasi': 'privacy',
    syarat: 'terms',
    terms: 'terms',
    'syarat-ketentuan': 'terms'
};

// Folder tempat index.html berada, mis. "/piciquw-website2/".
function siteBasePath() {
    const path = window.location.pathname || '/';
    return path.slice(0, path.lastIndexOf('/') + 1) || '/';
}

// Halaman yang diminta alamat saat ini. Dipakai saat halaman dibuka langsung
// (mis. /layanan) maupun setelah tombol back/forward ditekan.
function readPageFromUrl() {
    const params = new URLSearchParams(window.location.search || '');
    const pageParam = params.get('page');
    if (pageParam) {
        const mapped = pageParam === 'qna' ? 'help' : pageParam;
        return KNOWN_PAGES.includes(mapped) ? mapped : '';
    }

    const hash = (window.location.hash || '').replace(/^#\/?/, '').toLowerCase();
    if (hash && HASH_PAGES[hash]) return HASH_PAGES[hash];

    const cleaned = (window.location.pathname || '').replace(/\/+$/, '');
    const slug = cleaned.slice(cleaned.lastIndexOf('/') + 1);
    if (!slug || /\.html?$/i.test(slug)) return '';
    return ROUTE_PAGES[slug] || '';
}

function routeUrlFor(page) {
    const slug = PAGE_ROUTES[page];
    return slug ? `${siteBasePath()}${slug}` : siteBasePath();
}

// mode: 'push' untuk klik menu, 'replace' saat halaman pertama dimuat,
// 'none' saat perubahan datang dari tombol back/forward.
function syncRoute(page, mode = 'push') {
    if (mode === 'none') return;
    if (location.protocol !== 'http:' && location.protocol !== 'https:') return;

    const target = new URL(routeUrlFor(page), location.href);
    if (target.pathname === location.pathname && target.search === '') return;

    try {
        history[mode === 'replace' ? 'replaceState' : 'pushState']({ page }, '', target.href);
    } catch (err) {
        // Alamat tidak bisa diubah (mis. di dalam iframe): navigasi tetap jalan.
    }
}

// Page Switching
function setActiveNavPill(page) {
    // Batch Tracker, Cek Tagihan, dan Simulasi tidak punya menu sendiri lagi:
    // halaman itu dibuka dari Layanan, jadi pil "Layanan" yang disorot.
    const subPages = ['tracker', 'billing', 'simulasi'];
    const navKey = subPages.includes(page) ? 'layanan' : page;
    document.querySelectorAll('.nav-pill').forEach(btn => {
        const isActive = btn.dataset.nav === navKey;
        // Tombol Panel Admin dan Masuk bisa sedang disembunyikan. Class hidden
        // harus dipertahankan supaya tidak muncul lagi untuk publik/customer.
        const isHidden = btn.classList.contains('hidden');
        btn.className = (isActive
            ? 'nav-pill justify-center whitespace-nowrap px-2.5 sm:px-4 py-2 rounded-full text-[11px] sm:text-sm font-extrabold transition flex items-center gap-1 sm:gap-1.5 bg-lilac-600 text-white shadow-sm'
            : 'nav-pill justify-center whitespace-nowrap px-2.5 sm:px-4 py-2 rounded-full text-[11px] sm:text-sm font-bold transition flex items-center gap-1 sm:gap-1.5 text-slate-600 hover:bg-lilac-50')
            + (isHidden ? ' hidden' : '');
    });
    markBottomNavActive(page);
}

// Isi halaman yang baru dibuka langsung tampil. Tanpa ini, efek muncul saat
// digulir membuat kartu di halaman baru memudar 0,5 detik setiap klik menu.
function showPageContentInstantly(page) {
    const section = document.getElementById(`page-${page}`);
    if (!section) return;
    const root = document.documentElement;
    root.classList.add('page-switching');
    // Semua blok di halaman aktif langsung terlihat, termasuk yang ada di bawah
    // layar. Jadi pengunjung yang langsung menggulir tidak menunggu animasi muncul.
    section.querySelectorAll('.reveal').forEach(el => el.classList.add('is-visible'));
    // Class dilepas setelah dua bingkai, saat tampilan baru sudah selesai dicat.
    requestAnimationFrame(() => requestAnimationFrame(() => root.classList.remove('page-switching')));
}

function setHeadingTag(el, tag) {
    if (!el || el.tagName.toLowerCase() === tag) return;
    const next = document.createElement(tag);
    for (const attr of Array.from(el.attributes)) next.setAttribute(attr.name, attr.value);
    while (el.firstChild) next.appendChild(el.firstChild);
    el.replaceWith(next);
}

// Hanya halaman aktif yang memakai <h1>. Judul halaman lain diturunkan ke <h2>
// supaya struktur heading tetap satu dokumen yang masuk akal untuk pembaca layar.
function syncPageHeadings(activePage) {
    document.querySelectorAll('section[id^="page-"] [data-page-heading]').forEach((el) => {
        const section = el.closest('section[id^="page-"]');
        const isActive = Boolean(section && section.id === `page-${activePage}`);
        const firstHeading = section ? section.querySelector('[data-page-heading]') : null;
        setHeadingTag(el, isActive && el === firstHeading ? 'h1' : 'h2');
    });
}

let supportTicketPollTimer = null;

function refreshSupportTicketsIfIdle() {
    if (state.currentPage !== 'dashboard' || !state.user) return;
    const active = document.activeElement;
    if (active && active.closest && active.closest('#dash-ticket-list')) return;
    if (typeof window.refreshSupportTickets === 'function') {
        Promise.resolve(window.refreshSupportTickets(true)).catch(() => {});
    }
}

function startSupportTicketPoll() {
    if (supportTicketPollTimer) return;
    supportTicketPollTimer = setInterval(refreshSupportTicketsIfIdle, 20000);
}

function stopSupportTicketPoll() {
    if (supportTicketPollTimer) {
        clearInterval(supportTicketPollTimer);
        supportTicketPollTimer = null;
    }
}

function switchPage(page, scrollTop = true, routeMode = 'push') {
    // Panel Admin khusus admin yang sudah login. Pengunjung dan customer yang
    // mencoba membuka #dashboard tetap dikembalikan ke beranda.
    if (page === 'dashboard' && !state.user) page = 'home';
    const canCashflow = Boolean(state.user) && adminCan('finance');
    if (page === 'cashflow' && !canCashflow) page = 'home';
    state.currentPage = page;
    document.getElementById('page-home').classList.toggle('hidden', page !== 'home');
    document.getElementById('page-layanan').classList.toggle('hidden', page !== 'layanan');
    const simulationPage = document.getElementById('page-simulasi');
    if (simulationPage) simulationPage.classList.toggle('hidden', page !== 'simulasi');
    document.getElementById('page-tracker').classList.toggle('hidden', page !== 'tracker');
    document.getElementById('page-billing').classList.toggle('hidden', page !== 'billing');
    document.getElementById('page-market').classList.toggle('hidden', page !== 'market');
    document.getElementById('page-dashboard').classList.toggle('hidden', page !== 'dashboard');
    const cashflowPage = document.getElementById('page-cashflow');
    if (cashflowPage) cashflowPage.classList.toggle('hidden', page !== 'cashflow');
    document.getElementById('page-help').classList.toggle('hidden', page !== 'help');
    const ordersPage = document.getElementById('page-orders');
    if (ordersPage) ordersPage.classList.toggle('hidden', page !== 'orders');
    const poPage = document.getElementById('page-po');
    if (poPage) poPage.classList.toggle('hidden', page !== 'po');
    const privacyPage = document.getElementById('page-privacy');
    if (privacyPage) privacyPage.classList.toggle('hidden', page !== 'privacy');
    const termsPage = document.getElementById('page-terms');
    if (termsPage) termsPage.classList.toggle('hidden', page !== 'terms');

    setActiveNavPill(page);
    syncPageHeadings(page);
    if (window.piqTrack) window.piqTrack('page_view', { page });

    if (scrollTop) {
        // Langsung lompat ke atas. Gulir halus membuat halaman lama masih
        // terlihat bergerak, jadi menu baru terasa lambat dibuka.
        window.scrollTo({ top: 0, left: 0, behavior: 'instant' });
    }

    showPageContentInstantly(page);

    if (page === 'simulasi') {
        renderSimulationPage();
    }

    // QnA tidak menunggu pengunjung menggulir beranda.
    if (page === 'help') {
        loadSecondaryData();
    }

    if (page === 'po') {
        renderPoPage();
        loadPoData();
    } else {
        stopPoTicker();
    }

    // Panel PO di dashboard dimuat saat dashboard dibuka (modul admin dimuat otomatis).
    if (page === 'dashboard' && typeof window.renderPoAdmin === 'function') {
        Promise.resolve(window.renderPoAdmin()).catch(() => {});
    }

    if (page === 'cashflow' && canCashflow) {
        loadAdminModule()
            .then(api => { if (state.currentPage === 'cashflow') api.renderCashflowPage(); })
            .catch(() => {});
    }

    // Tiket bantuan diambil ulang supaya tiket baru dari customer langsung tampil.
    if (page === 'dashboard') {
        loadAdminModule()
            .then((api) => api.refreshSupportTickets(true))
            .catch(() => {});
        startSupportTicketPoll();
    } else {
        stopSupportTicketPoll();
    }

    syncBottomNav();
    syncRoute(page, routeMode);
    applySiteMetadata(page);
}

function renderLoadMoreHtml(kind, total, shown) {
    if (total <= shown) return '';
    return `<div class="col-span-full text-center pt-1">
        <button type="button" data-load-more="${kind}" class="px-4 py-2.5 rounded-2xl bg-white border-2 border-slate-200 hover:bg-slate-50 text-slate-600 text-xs font-extrabold transition">
            Tampilkan ${Math.min(20, total - shown)} lainnya (${shown}/${total})
        </button>
    </div>`;
}

// ==================== PUSH NOTIFICATION (PWA) ====================
// Langganan disimpan di tabel push_subscriptions; pengiriman otomatis lewat
// cron /api/telegram-cron (api/_push-core.js) dengan VAPID key di Vercel.
function urlBase64ToUint8Array(base64String) {
    const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
    const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
    const raw = atob(base64);
    const output = new Uint8Array(raw.length);
    for (let i = 0; i < raw.length; i++) output[i] = raw.charCodeAt(i);
    return output;
}

function isIosDevice() {
    return /iPad|iPhone|iPod/.test(navigator.userAgent || '')
        || (navigator.platform === 'MacIntel' && Number(navigator.maxTouchPoints) > 1);
}

function isStandalonePwa() {
    return window.matchMedia?.('(display-mode: standalone)')?.matches === true
        || window.navigator.standalone === true;
}

function pushUnsupportedReason() {
    if (!('serviceWorker' in navigator) || !('PushManager' in window) || !('Notification' in window)) {
        return 'Perangkat/browser ini belum mendukung notifikasi push.';
    }
    if (isIosDevice() && !isStandalonePwa()) {
        return 'Di iPhone/iPad, notifikasi push hanya bisa aktif setelah situs ditambahkan ke Layar Utama. Buka menu Bagikan di Safari, pilih Tambah ke Layar Utama, lalu buka PICIQUW dari ikon tersebut.';
    }
    if (typeof VAPID_PUBLIC_KEY !== 'string' || VAPID_PUBLIC_KEY.trim().length <= 20) {
        return 'Belum dikonfigurasi: isi VAPID_PUBLIC_KEY di js/config.js (lihat scripts/gen-vapid.js).';
    }
    return '';
}

async function initPushUi() {
    const cards = document.querySelectorAll('[data-push-card]');
    if (!cards.length) return;

    const unsupported = pushUnsupportedReason();

    for (const card of cards) {
        const status = card.querySelector('[data-push-status]');
        const enableBtn = card.querySelector('[data-push-enable]');
        const disableBtn = card.querySelector('[data-push-disable]');
        if (!status || !enableBtn) continue;

        const setDisabled = (disabled) => {
            enableBtn.disabled = disabled;
            enableBtn.classList.toggle('opacity-50', disabled);
            enableBtn.classList.toggle('cursor-not-allowed', disabled);
        };

        if (unsupported) {
            status.textContent = unsupported;
            setDisabled(true);
            enableBtn.classList.remove('hidden');
            disableBtn?.classList.add('hidden');
            continue;
        }

        setDisabled(false);
        try {
            const reg = await navigator.serviceWorker.ready;
            const sub = await reg.pushManager.getSubscription();
            const granted = Notification.permission === 'granted';

            if (sub && granted) {
                status.textContent = 'Aktif di perangkat ini. Notifikasi akan muncul walau situs sedang ditutup.';
                enableBtn.classList.add('hidden');
                disableBtn?.classList.remove('hidden');
            } else {
                status.textContent = Notification.permission === 'denied'
                    ? 'Izin notifikasi diblokir browser. Ubah lewat setelan situs di browser, lalu muat ulang halaman.'
                    : 'Aktifkan untuk menerima pemberitahuan tagihan baru, pembayaran masuk, dan permintaan restock.';
                enableBtn.classList.remove('hidden');
                disableBtn?.classList.add('hidden');
            }
        } catch (err) {
            console.warn('Push UI error:', err?.message || err);
            status.textContent = 'Gagal memeriksa status notifikasi di perangkat ini.';
        }
    }
}

async function enablePushNotifications() {
    if (!sb) return;
    const reason = pushUnsupportedReason();
    if (reason) {
        showToast(reason, 'error');
        initPushUi();
        return;
    }

    try {
        const permission = await Notification.requestPermission();
        if (permission !== 'granted') {
            showToast('Izin notifikasi tidak diberikan. Buka setelan situs di browser untuk mengizinkan.', 'error');
            return;
        }

        const reg = await navigator.serviceWorker.ready;
        const sub = await reg.pushManager.getSubscription() || await reg.pushManager.subscribe({
            userVisibleOnly: true,
            applicationServerKey: urlBase64ToUint8Array(VAPID_PUBLIC_KEY.trim())
        });

        const json = sub.toJSON();
        const payload = {
            p_endpoint: json.endpoint,
            p_p256dh: json.keys?.p256dh || '',
            p_auth: json.keys?.auth || '',
            p_role: state.user ? 'admin' : 'customer',
            p_label: (navigator.userAgent || '').slice(0, 90)
        };

        if (!payload.p_p256dh || !payload.p_auth) throw new Error('Kunci langganan push tidak lengkap.');

        const { error } = await sb.rpc('register_push_subscription', payload);
        if (error) throw error;

        showToast('Notifikasi push aktif di perangkat ini 🔔');
        initPushUi();
    } catch (err) {
        console.error('Aktifkan push error:', err);
        showToast(err?.message || 'Gagal mengaktifkan notifikasi push.', 'error');
    }
}

async function disablePushNotifications() {
    try {
        const reg = await navigator.serviceWorker.ready;
        const sub = await reg.pushManager.getSubscription();
        const endpoint = sub?.endpoint || '';
        if (sub) await sub.unsubscribe();
        if (endpoint && sb) {
            try { await sb.rpc('unregister_push_subscription', { p_endpoint: endpoint }); } catch (err) { /* RPC belum dipasang */ }
        }
        showToast('Notifikasi push dimatikan di perangkat ini.');
        initPushUi();
    } catch (err) {
        showToast('Gagal mematikan notifikasi.', 'error');
    }
}

// ==================== NOTIFIKASI RESTOCK KE CUSTOMER ====================
function getPendingRestock(productId) {
    return (state.restockRequests || []).filter(row => row.product_id === productId && !row.notified_at);
}

function openRestockNotify(productId) {
    const product = (state.products || []).find(p => p.id === productId);
    const rows = (state.restockRequests || []).filter(row => row.product_id === productId);
    const pending = rows.filter(row => !row.notified_at);

    const title = document.getElementById('restock-notify-title');
    if (title) title.textContent = product ? product.name : 'Permintaan restock';

    const body = document.getElementById('restock-notify-body');
    if (!body) return;

    if (rows.length === 0) {
        body.innerHTML = '<p class="text-xs text-slate-400 font-medium">Belum ada customer yang meminta dikabari untuk produk ini.</p>';
    } else {
        body.innerHTML = `
            <p class="text-xs text-slate-500 font-semibold">${pending.length} dari ${rows.length} permintaan belum dikabari. Hubungi mereka, lalu tandai supaya tidak muncul lagi.</p>
            <div class="space-y-1.5 max-h-72 overflow-y-auto pr-1">
                ${rows.map(row => `
                    <div class="flex items-center justify-between gap-2 p-2.5 rounded-xl bg-slate-50 border border-slate-100">
                        <div class="min-w-0 flex-1">
                            <p class="text-xs font-extrabold text-slate-700 truncate">${escapeHtml(row.contact)}</p>
                            <p class="text-[10px] text-slate-400">${escapeHtml(formatTimestampOrRaw(row.created_at))}${row.notified_at ? ' • sudah dikabari' : ''}</p>
                        </div>
                        <div class="flex items-center gap-1.5 shrink-0">
                            ${guessChatUrl(row.contact) ? `<a href="${escapeHtml(guessChatUrl(row.contact))}" target="_blank" rel="noopener" class="px-2 py-1 rounded-lg bg-white border border-slate-200 text-[10px] font-extrabold text-slate-600">Chat</a>` : ''}
                            <button type="button" data-copy="${escapeHtml(row.contact)}" data-copy-msg="Kontak disalin!" class="px-2 py-1 rounded-lg bg-white border border-slate-200 text-[10px] font-extrabold text-slate-600">Salin</button>
                            ${row.notified_at ? '' : `<button type="button" data-act="markRestockNotified" data-act-args="${encodeURIComponent(JSON.stringify([Number(row.id)]))}" class="px-2 py-1 rounded-lg bg-tosca-100 border border-tosca-200 text-[10px] font-extrabold text-tosca-700">Tandai</button>`}
                        </div>
                    </div>`).join('')}
            </div>
            ${pending.length > 0 ? `<button type="button" data-act="markAllRestockNotified" data-act-args="${encodeURIComponent(JSON.stringify([(escapeHtml(productId))]))}" class="w-full py-2.5 rounded-2xl bg-slate-800 hover:bg-slate-900 text-white text-xs font-extrabold transition">Tandai semua sudah dikabari</button>` : ''}`;
    }

    openModal('restock-notify-modal');
}

async function markRestockNotified(requestId) {
    if (!sb || !state.user) return;
    const { error } = await sb.from('restock_requests')
        .update({ notified_at: new Date().toISOString() })
        .eq('id', requestId);

    if (error) {
        showToast('Gagal menandai permintaan restock.', 'error');
        return;
    }

    const row = (state.restockRequests || []).find(item => Number(item.id) === Number(requestId));
    if (row) row.notified_at = new Date().toISOString();
    if (row) openRestockNotify(row.product_id);
    renderDashboard();
}

async function markAllRestockNotified(productId) {
    if (!sb || !state.user) return;
    const pending = getPendingRestock(productId);
    if (pending.length === 0) return;

    const stamp = new Date().toISOString();
    const { error } = await sb.from('restock_requests')
        .update({ notified_at: stamp })
        .eq('product_id', productId)
        .is('notified_at', null);

    if (error) {
        showToast('Gagal menandai permintaan restock.', 'error');
        return;
    }

    pending.forEach(row => { row.notified_at = stamp; });
    openRestockNotify(productId);
    renderDashboard();
    showToast(`${pending.length} permintaan restock ditandai sudah dikabari.`);
}

// ==================== KARTU PESANAN UNTUK STORY / POSTINGAN ====================
// Menggambar kartu 1080x1350 langsung di canvas (tanpa library gambar) lalu
// diunduh sebagai PNG atau dibagikan lewat Web Share API bila tersedia.
function loadCanvasImage(src) {
    return new Promise((resolve, reject) => {
        const img = new Image();
        img.onload = () => resolve(img);
        img.onerror = () => reject(new Error('gagal memuat gambar'));
        img.src = src;
    });
}

function drawRoundedRect(ctx, x, y, width, height, radius) {
    const r = Math.min(radius, width / 2, height / 2);
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + width, y, x + width, y + height, r);
    ctx.arcTo(x + width, y + height, x, y + height, r);
    ctx.arcTo(x, y + height, x, y, r);
    ctx.arcTo(x, y, x + width, y, r);
    ctx.closePath();
}

function wrapCanvasLines(ctx, text, maxWidth, maxLines) {
    const words = String(text || '').split(/\s+/).filter(Boolean);
    const lines = [];
    let current = '';
    let consumed = 0;

    for (const word of words) {
        const candidate = current ? `${current} ${word}` : word;
        if (ctx.measureText(candidate).width <= maxWidth) {
            current = candidate;
            consumed += 1;
            continue;
        }
        if (current) lines.push(current);
        current = word;
        consumed += 1;
        if (lines.length === maxLines - 1) break;
    }

    if (current && lines.length < maxLines) lines.push(current);
    if (consumed < words.length && lines.length > 0) {
        lines[lines.length - 1] = `${lines[lines.length - 1].replace(/\s+\S*$/, '')}…`;
    }
    return lines;
}

function findInvoiceByCode(code) {
    const all = [state.activeCustomerInvoice, ...(state.myInvoices || []), ...(state.invoices || [])];
    return all.find(inv => inv && inv.invoice_code === code) || null;
}

async function buildInvoiceStoryBlob(inv) {
    const W = 1080;
    const H = 1350;
    const canvas = document.createElement('canvas');
    canvas.width = W;
    canvas.height = H;
    const ctx = canvas.getContext('2d');

    const bg = ctx.createLinearGradient(0, 0, W, H);
    bg.addColorStop(0, '#A775C9');
    bg.addColorStop(0.55, '#A775C9');
    bg.addColorStop(1, '#7ABE8C');
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, W, H);

    ctx.fillStyle = 'rgba(255,255,255,0.10)';
    ctx.beginPath(); ctx.arc(110, 150, 190, 0, Math.PI * 2); ctx.fill();
    ctx.beginPath(); ctx.arc(980, 1190, 250, 0, Math.PI * 2); ctx.fill();

    const cardX = 72;
    const cardY = 190;
    const cardW = W - 144;
    const cardH = 980;

    ctx.save();
    ctx.shadowColor = 'rgba(15,23,42,0.28)';
    ctx.shadowBlur = 40;
    ctx.shadowOffsetY = 18;
    ctx.fillStyle = '#FFFFFF';
    drawRoundedRect(ctx, cardX, cardY, cardW, cardH, 56);
    ctx.fill();
    ctx.restore();

    try {
        const logo = await loadCanvasImage('assets/logo-piciquw-256.jpg');
        ctx.save();
        drawRoundedRect(ctx, W / 2 - 60, cardY - 60, 120, 120, 34);
        ctx.clip();
        ctx.drawImage(logo, W / 2 - 60, cardY - 60, 120, 120);
        ctx.restore();
    } catch (err) {
        // Logo opsional; kartu tetap dibuat tanpa logo.
    }

    const left = cardX + 56;
    const right = cardX + cardW - 56;
    let cursor = cardY + 150;

    ctx.textAlign = 'left';
    ctx.fillStyle = '#744995';
    ctx.font = '800 42px system-ui, Arial, sans-serif';
    ctx.fillText('KARTU PESANAN', left, cursor);

    cursor += 52;
    ctx.fillStyle = '#B7ABAB';
    ctx.font = '600 28px system-ui, Arial, sans-serif';
    ctx.fillText('PICIQUW • Jastip & Ready Stock', left, cursor);

    const status = inv.status || 'Belum Bayar';
    ctx.font = '800 26px system-ui, Arial, sans-serif';
    const chipWidth = ctx.measureText(status).width + 56;
    cursor += 26;
    ctx.fillStyle = status === 'Lunas' ? '#EAF7EC' : status === 'Menunggu Verifikasi' ? '#F5D9EA' : '#F9E9EE';
    drawRoundedRect(ctx, left, cursor, chipWidth, 56, 28);
    ctx.fill();
    ctx.fillStyle = status === 'Lunas' ? '#356345' : status === 'Menunggu Verifikasi' ? '#8F5A70' : '#8B546B';
    ctx.fillText(status, left + 28, cursor + 38);

    ctx.textAlign = 'right';
    ctx.fillStyle = '#746868';
    ctx.font = '700 26px system-ui, Arial, sans-serif';
    ctx.fillText(formatTimestampOrRaw(inv.created_at), right, cursor + 38);
    ctx.textAlign = 'left';

    cursor += 108;
    ctx.fillStyle = '#1F1B1B';
    const codeText = String(inv.invoice_code || '-').slice(0, 30);
    ctx.font = `900 ${codeText.length > 22 ? 42 : 62}px system-ui, Arial, sans-serif`;
    ctx.fillText(codeText, left, cursor);

    cursor += 46;
    ctx.fillStyle = '#5A5050';
    ctx.font = '600 32px system-ui, Arial, sans-serif';
    ctx.fillText(String(inv.customer_name || '-').slice(0, 34), left, cursor);

    cursor += 44;
    ctx.strokeStyle = '#E9E2E2';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(left, cursor);
    ctx.lineTo(right, cursor);
    ctx.stroke();

    cursor += 54;
    ctx.fillStyle = '#B7ABAB';
    ctx.font = '800 24px system-ui, Arial, sans-serif';
    ctx.fillText('PESANAN', left, cursor);

    cursor += 44;
    ctx.fillStyle = '#2C2626';
    ctx.font = '600 30px system-ui, Arial, sans-serif';
    const itemLines = wrapCanvasLines(ctx, inv.items_desc || inv.batch_info || '-', cardW - 112, 5);
    itemLines.forEach(line => {
        ctx.fillText(line, left, cursor);
        cursor += 42;
    });

    const totalY = cardY + cardH - 196;
    ctx.fillStyle = '#B7ABAB';
    ctx.font = '800 24px system-ui, Arial, sans-serif';
    ctx.fillText('TOTAL PEMBAYARAN', left, totalY);

    ctx.fillStyle = '#8F5A70';
    ctx.font = '900 74px system-ui, Arial, sans-serif';
    ctx.fillText(formatRupiah(calculateInvoicePenalty(inv).totalAmount), left, totalY + 78);

    ctx.fillStyle = '#B7ABAB';
    ctx.font = '600 24px system-ui, Arial, sans-serif';
    ctx.fillText(`Batch: ${String(inv.batch_info || 'PICIQUW').slice(0, 42)}`, left, cardY + cardH - 56);

    ctx.textAlign = 'center';
    ctx.fillStyle = 'rgba(255,255,255,0.96)';
    ctx.font = '800 30px system-ui, Arial, sans-serif';
    ctx.fillText('Terima kasih sudah order di PICIQUW ✨', W / 2, cardY + cardH + 108);

    ctx.fillStyle = 'rgba(255,255,255,0.86)';
    ctx.font = '600 26px system-ui, Arial, sans-serif';
    ctx.fillText(String(getSiteBase()).replace(/^https?:\/\//, ''), W / 2, cardY + cardH + 156);

    return new Promise(resolve => canvas.toBlob(blob => resolve(blob), 'image/png'));
}

async function shareInvoiceCard(code) {
    const inv = (code ? findInvoiceByCode(code) : state.activeCustomerInvoice) || null;
    if (!inv) {
        showToast('Buka tagihan dulu untuk membuat kartu pesanan.', 'error');
        return;
    }

    try {
        showToast('Menyiapkan kartu pesanan...');
        const blob = await buildInvoiceStoryBlob(inv);
        if (!blob) throw new Error('canvas kosong');

        const fileName = `PICIQUW-${String(inv.invoice_code || 'pesanan').replace(/[^A-Za-z0-9-]/g, '')}.png`;
        const file = typeof File === 'function' ? new File([blob], fileName, { type: 'image/png' }) : null;

        if (file && navigator.canShare && navigator.canShare({ files: [file] })) {
            await navigator.share({ files: [file], title: `Pesanan ${inv.invoice_code}`, text: 'Kartu pesanan PICIQUW' });
            return;
        }

        const url = URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.href = url;
        link.download = fileName;
        document.body.appendChild(link);
        link.click();
        link.remove();
        setTimeout(() => URL.revokeObjectURL(url), 5000);
        showToast('Kartu pesanan diunduh, siap diposting ke story!');
    } catch (err) {
        console.error('Buat kartu pesanan gagal:', err);
        showToast('Gagal membuat kartu pesanan.', 'error');
    }
}

function maskCustomerName(name) {
    const text = String(name || '').trim();
    if (!text) return '-';
    const words = text.split(/\s+/);
    const first = words[0];
    const maskedFirst = first.length <= 2 ? `${first[0] || ''}*` : `${first.slice(0, 2)}${'*'.repeat(Math.min(6, first.length - 2))}`;
    return [maskedFirst, ...words.slice(1).map(word => `${word[0] || ''}***`)].join(' ');
}

async function openInvoiceVerification(code) {
    const modal = document.getElementById('invoice-verify-modal');
    if (!modal) return;

    const statusEl = document.getElementById('verify-status');
    const detailEl = document.getElementById('verify-detail');
    const clean = String(code || '').trim().toUpperCase();

    openModal('invoice-verify-modal');

    if (!clean) {
        statusEl.textContent = 'Kode tagihan kosong.';
        statusEl.className = 'font-display font-black text-lg text-slate-800';
        if (detailEl) detailEl.innerHTML = '';
        return;
    }

    statusEl.textContent = 'Memeriksa tagihan...';
    statusEl.className = 'font-display font-black text-lg text-slate-500';
    if (detailEl) detailEl.innerHTML = '';

    try {
        const { data, error } = await sb.rpc('get_customer_invoice', { p_code: clean });
        if (error) {
            const message = error.message || '';
            statusEl.textContent = /terlalu banyak/i.test(message)
                ? message
                : /could not find the table|does not exist|schema cache|permission denied/i.test(message)
                    ? 'Verifikasi belum bisa dipakai: database Supabase belum siap (jalankan supabase/setup.sql).'
                    : 'Tagihan tidak ditemukan.';
            statusEl.className = 'font-display font-black text-lg text-rose-600';
            return;
        }

        const row = Array.isArray(data) ? data[0] : data;
        if (!row) {
            statusEl.textContent = 'Tagihan tidak ditemukan.';
            statusEl.className = 'font-display font-black text-lg text-rose-600';
            return;
        }

        const lunas = row.status === 'Lunas';
        statusEl.textContent = row.status || '-';
        statusEl.className = `font-display font-black text-lg ${lunas ? 'text-tosca-700' : row.status === 'Menunggu Verifikasi' ? 'text-amber-600' : 'text-rose-600'}`;

        if (detailEl) {
            detailEl.innerHTML = `
                <div class="flex items-center justify-between gap-2"><span class="text-slate-500">Kode tagihan</span><span class="font-black text-slate-800">${escapeHtml(row.invoice_code || clean)}</span></div>
                <div class="flex items-center justify-between gap-2"><span class="text-slate-500">Nama</span><span class="font-bold text-slate-800">${escapeHtml(maskCustomerName(row.customer_name))}</span></div>
                <div class="flex items-center justify-between gap-2"><span class="text-slate-500">Batch</span><span class="font-bold text-slate-800">${escapeHtml(row.batch_info || '-')}</span></div>
                <div class="flex items-center justify-between gap-2"><span class="text-slate-500">Nominal</span><span class="font-black text-slate-800">${formatRupiah(getInvoiceBaseAmount(row))}</span></div>
                <div class="flex items-center justify-between gap-2"><span class="text-slate-500">Dibuat</span><span class="font-bold text-slate-700">${escapeHtml(formatTimestampOrRaw(row.created_at))}</span></div>
                ${row.lunas_at ? `<div class="flex items-center justify-between gap-2"><span class="text-slate-500">Lunas pada</span><span class="font-bold text-tosca-700">${escapeHtml(formatTimestampOrRaw(row.lunas_at))}</span></div>` : ''}`;
        }
    } catch (err) {
        statusEl.textContent = 'Gagal memeriksa tagihan.';
        statusEl.className = 'font-display font-black text-lg text-rose-600';
    }
}

// ==================== KALKULATOR HARGA ====================
// Harga barang diketik dalam mata uang negara asal, lalu dikonversi ke Rupiah
// memakai kurs perkiraan dari js/config.js (SIM_COUNTRY_RATES).
const SIM_MAX_DIGITS = 9;

function getSimulationState() {
    const sim = state.simulation;
    if (!sim || typeof sim !== 'object' || !('priceDigits' in sim)) {
        state.simulation = { country: 'KR', priceDigits: '', qty: 1 };
    }
    return state.simulation;
}

// Kurs bisa diubah admin lewat Pengaturan Negara (tabel country_settings).
// Nilai di database menang; kalau kosong, pakai SIM_COUNTRY_RATES di config.js.
function getSimulationRates(code) {
    const base = SIM_COUNTRY_RATES[code];
    if (!base) return null;
    const override = (state.simOverrides || {})[code] || {};
    const hasKurs = Number(override.kurs) > 0;
    return {
        ...base,
        kurs: hasKurs ? Number(override.kurs) : base.kurs,
        custom: hasKurs
    };
}

function getSimulationCountry() {
    const sim = getSimulationState();
    const code = SIM_COUNTRY_RATES[sim.country] ? sim.country : 'KR';
    return { code, ...getSimulationRates(code) };
}

function formatSimulationNumber(digits) {
    if (!digits) return '0';
    return Number(digits).toLocaleString('id-ID');
}

function renderSimulationPage() {
    const chips = document.getElementById('sim-countries');
    if (!chips) return;

    const sim = getSimulationState();

    chips.innerHTML = Object.entries(SIM_COUNTRY_RATES).map(([code, info]) => {
        const active = code === sim.country;
        return `
            <button type="button" data-act="setSimulationCountry" data-act-args="${encodeURIComponent(JSON.stringify([(code)]))}" aria-pressed="${active}"
                class="flex flex-col sm:flex-row items-center justify-center gap-1 sm:gap-2 px-1.5 sm:pl-2 sm:pr-3.5 py-2 rounded-2xl sm:rounded-full border-2 transition ${active
                    ? 'border-lilac-400 bg-lilac-50'
                    : 'border-slate-200 bg-white hover:border-lilac-300 hover:bg-lilac-50/60'}">
                <img src="https://flagcdn.com/w40/${info.flag}.png" alt="" loading="lazy" class="w-6 h-6 rounded-full object-cover ring-2 shrink-0 ${active ? 'ring-lilac-300' : 'ring-slate-100'}">
                <span class="text-[11px] sm:text-xs font-extrabold leading-none ${active ? 'text-lilac-700' : 'text-slate-600'}">${escapeHtml(info.short || info.name)}</span>
            </button>`;
    }).join('');

    const info = getSimulationCountry();

    const input = document.getElementById('sim-price-input');
    if (input && document.activeElement !== input) {
        input.value = sim.priceDigits ? formatSimulationNumber(sim.priceDigits) : '';
    }

    const symbol = document.getElementById('sim-symbol');
    if (symbol) symbol.textContent = info.symbol;

    const kursEl = document.getElementById('sim-kurs');
    if (kursEl) kursEl.textContent = `Kurs yang kami pakai: ${info.symbol}1 = ${formatRupiah(info.kurs)}`;

    renderSimulationResult();
    if (window.lucide) lucide.createIcons();
}

// Input harga disimpan sebagai digit saja (tanpa titik), ditampilkan dengan
// pemisah ribuan gaya Indonesia.
function simulationTypePrice(raw) {
    const sim = getSimulationState();
    const digits = String(raw || '').replace(/\D/g, '').slice(0, SIM_MAX_DIGITS);
    sim.priceDigits = digits;

    const input = document.getElementById('sim-price-input');
    if (input) input.value = digits ? formatSimulationNumber(digits) : '';

    renderSimulationResult();
}

function setSimulationCountry(code) {
    const sim = getSimulationState();
    if (!SIM_COUNTRY_RATES[code]) return;
    sim.country = code;
    renderSimulationPage();
}

function changeSimulationQty(delta) {
    const sim = getSimulationState();
    sim.qty = Math.min(20, Math.max(1, (Number(sim.qty) || 1) + Number(delta)));
    renderSimulationResult();
}

function renderSimulationResult() {
    const receipt = document.getElementById('sim-receipt');
    if (!receipt) return;

    const sim = getSimulationState();
    const info = getSimulationCountry();
    const qty = Math.max(1, Number(sim.qty) || 1);
    const localPrice = Number(sim.priceDigits) || 0;
    const unitPrice = Math.round(localPrice * (Number(info.kurs) || 0));
    const total = unitPrice * qty;

    const line = (label, value, strong = false) => `
        <div class="flex items-baseline justify-between gap-3">
            <span class="text-slate-400">${label}</span>
            <span class="text-right ${strong ? 'font-extrabold text-slate-900' : 'font-bold text-slate-700'}">${value}</span>
        </div>`;

    receipt.innerHTML = [
        line('Dari', escapeHtml(info.name)),
        line('Harga satuan', `${info.symbol}${formatSimulationNumber(sim.priceDigits)}`),
        line('Setara dalam Rupiah', formatRupiah(unitPrice), true),
        line('Jumlah', `${qty} barang`),
        line('Kurs', `${info.symbol}1 = ${formatRupiah(info.kurs)}`)
    ].join('');

    const totalEl = document.getElementById('sim-total');
    if (totalEl) totalEl.textContent = formatRupiah(total);

    const qtyEl = document.getElementById('sim-qty');
    if (qtyEl) qtyEl.textContent = String(qty);
}

// ==================== EFEK MUNCUL SAAT DIGULIR ====================
// Blok & kartu di halaman muncul lembut setiap kali masuk layar (berulang,
// termasuk setelah digulir naik lalu turun lagi). Elemen yang sudah punya
// animasi masuk sendiri (hero, carousel, statistik, banner) dilewati.
let revealObserver = null;
const revealPending = new Set();
let revealSweepTimer = null;
const REVEAL_SKIP_IDS = ['home-carousel', 'home-stats', 'site-announcement', 'home-admin-summary'];

function showRevealed(el) {
    if (!el) return;
    revealPending.delete(el);
    el.classList.add('is-visible');
}

// Dikembalikan ke keadaan tersembunyi hanya setelah benar-benar keluar layar,
// supaya efeknya bisa terulang saat digulir masuk lagi tanpa berkedip.
function resetRevealed(el) {
    el.classList.remove('is-visible');
}

// Cadangan saat gulir: tampilkan elemen yang sudah masuk layar tanpa menunggu
// IntersectionObserver (mis. saat browser menunda callback-nya).
function sweepScrollReveal() {
    if (revealPending.size === 0) return;
    const viewportHeight = window.innerHeight || document.documentElement.clientHeight;
    revealPending.forEach(el => {
        const rect = el.getBoundingClientRect();
        if (rect.top < viewportHeight * 0.96 && rect.bottom > 0) showRevealed(el);
    });
}

function scheduleScrollRevealSweep() {
    if (revealSweepTimer) return;
    revealSweepTimer = setTimeout(() => {
        revealSweepTimer = null;
        sweepScrollReveal();
    }, 80);
}

function initScrollReveal() {
    if (typeof IntersectionObserver !== 'function') return;
    if (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;

    if (!revealObserver) {
        revealObserver = new IntersectionObserver(entries => {
            entries.forEach(entry => {
                if (entry.isIntersecting) showRevealed(entry.target);
            });
        }, { threshold: 0.08, rootMargin: '0px 0px -6% 0px' });
    }

    // Jika browser tidak punya IntersectionObserver, pakai pemeriksaan saat gulir.
    if (!initScrollReveal.bound && typeof IntersectionObserver !== 'function') {
        initScrollReveal.bound = true;
        window.addEventListener('scroll', scheduleScrollRevealSweep, { passive: true });
        window.addEventListener('resize', scheduleScrollRevealSweep);
    }

    // Bersihkan elemen yang sudah dibuang dari DOM.
    revealPending.forEach(el => {
        if (!el.isConnected) {
            revealPending.delete(el);
            revealObserver.unobserve(el);
        }
    });

    const pool = new Set([
        ...document.querySelectorAll('main > section > *'),
        ...document.querySelectorAll('main .clean-card'),
        ...document.querySelectorAll('main .testi-card')
    ]);

    // Hanya pasang reveal ke elemen baru. renderAll() sering dipanggil setelah aksi,
    // jadi elemen yang sudah punya class reveal tidak diproses ulang.
    const targets = [...pool].filter(el => {
        if (REVEAL_SKIP_IDS.includes(el.id)) return false;
        if (el.classList.contains('reveal') || el.classList.contains('hidden')) return false;
        if (el.closest('#home-carousel, #home-stats, #site-announcement')) return false;
        return ![...pool].some(other => other !== el && el.contains(other));
    });

    const perParent = new Map();
    const viewportHeight = window.innerHeight || document.documentElement.clientHeight;

    // Baca posisi semua elemen dulu, baru tulis kelas. Kalau dibaca dan ditulis
    // bergantian, browser menghitung ulang tata letak di setiap elemen (forced reflow).
    const onScreen = new Set();
    targets.forEach(el => {
        const rect = el.getBoundingClientRect();
        if (rect.top < viewportHeight && rect.bottom > 0) onScreen.add(el);
    });

    targets.forEach(el => {
        const seen = perParent.get(el.parentElement) || 0;
        perParent.set(el.parentElement, seen + 1);
        el.classList.add('reveal');
        el.style.transitionDelay = `${Math.min(seen, 3) * 35}ms`;

        revealPending.add(el);
        revealObserver.observe(el);

        // Pengaman: elemen yang sudah terlihat di layar langsung ditampilkan,
        // jadi halaman tidak pernah kosong walau observer belum jalan.
        if (onScreen.has(el)) el.classList.add('is-visible');
    });
}

// Tulis HTML hanya kalau isinya memang berubah. Klik menu bolak-balik jadi
// tidak membongkar dan membangun ulang kartu yang sama.
function setHtmlIfChanged(el, html) {
    if (!el) return false;
    if (el.__html === html) return false;
    el.__html = html;
    el.innerHTML = html;
    return true;
}

function applyDataWidths(root) {
    if (!root) return;
    root.querySelectorAll('[data-width]').forEach((el) => {
        const value = Number(el.dataset.width);
        if (Number.isFinite(value)) el.style.width = `${Math.max(0, Math.min(100, value))}%`;
    });
}

// Ikon hanya dibuat untuk elemen yang belum jadi svg. lucide.createIcons()
// memindai seluruh halaman dan butuh ~48 ms walau semua ikon sudah jadi.
function refreshIcons() {
    if (!document.querySelector('[data-lucide]:not(svg)')) return;
    lucide.createIcons();
}

function renderAll() {
    const navDashboard = document.getElementById('nav-dashboard');
    if (navDashboard) navDashboard.classList.toggle('hidden', !state.user);
    const canCashflow = Boolean(state.user) && adminCan('finance');
    const navCashflow = document.getElementById('nav-cashflow');
    if (navCashflow) navCashflow.classList.toggle('hidden', !canCashflow);
    if (state.currentPage === 'cashflow' && !canCashflow) switchPage('home', false, 'replace');

    renderAdminControls();
    renderHomeAdminSummary();
    renderHomeStats();
    renderHomeCarousel();
    renderGroupTabs();
    renderCountryTabs();
    renderBatches();
    if (state.user) {
        // Sekalian unduh modul admin lebih awal supaya dashboard tidak menunggu.
        loadAdminModule().catch(() => undefined);
        renderAdminInvoices();
        applyAdminModuleVisibility();
    }
    renderMarketplace();
    syncWishlistButton();
    renderProfileAvatar();
    expireUnpaidOrdersNow();
    renderQnaPills();
    if (state.user) renderDashboard();
    if (state.currentPage === 'cashflow' && canCashflow) {
        loadAdminModule()
            .then(api => { if (state.currentPage === 'cashflow') api.renderCashflowPage(); })
            .catch(() => {});
    }
    renderAccountUI();
    syncBottomNav();
    updateNavLayout();
    renderOrdersPage();
    renderTestimonials();
    renderSiteAnnouncement();
    renderCustomerNotifications();
    renderHelpPolicies();
    renderPolicyAdmin();
    if (state.user) renderAuditLog();
    refreshIcons();
    initScrollReveal();
}

function renderHomeAdminSummary() {
    const summaryBox = document.getElementById('home-admin-summary');
    if (!state.user) {
        summaryBox.classList.add('hidden');
        return;
    }
    summaryBox.classList.remove('hidden');
    const pendingCount = state.invoices.filter(i => i.status === 'Menunggu Verifikasi').length;
    document.getElementById('stat-pending-invoices').textContent = pendingCount;
    document.getElementById('stat-total-batches').textContent = state.batches.length;
}

// ==================== 2FA (AUTHENTICATOR) UNTUK ADMIN ====================
// Supabase Auth mendukung TOTP. Kalau admin sudah punya faktor terverifikasi,
// password saja tidak cukup: panel admin baru terbuka setelah kode 6 digit
// diverifikasi (level sesi naik dari aal1 ke aal2).
let adminMfaFactorId = '';
let adminMfaEnabled = false;
let adminMfaMode = 'challenge';   // 'challenge' saat login, 'enroll' saat memasang
let pendingAdminUser = null;
let adminMfaGateBusy = false;
let adminMfaEnrollBusy = false;

// Semua admin wajib MFA: sesi harus aal2, baik sudah punya faktor atau belum.
async function adminSessionNeedsMfa() {
    if (!sb) return true;
    try {
        const { data, error } = await sb.auth.mfa.getAuthenticatorAssuranceLevel();
        if (error || !data) return true;
        return data.currentLevel !== 'aal2';
    } catch (err) {
        return true;
    }
}

// Tahan sesi admin di halaman verifikasi. Kalau belum ada authenticator,
// langsung buka pendaftaran; kalau sudah ada, minta kode 6 digit.
async function startAdminMfaGate(adminUser) {
    pendingAdminUser = adminUser;
    state.user = null;
    state.customer = null;
    state.myInvoices = [];
    state.customerNotifications = [];
    renderAccountUI();
    renderCustomerNotifications();

    if (adminMfaGateBusy) return;
    adminMfaGateBusy = true;
    try {
        const factorId = await getVerifiedTotpFactorId();
        if (factorId) openAdminMfaChallenge();
        else await startAdminMfaEnroll();
    } finally {
        adminMfaGateBusy = false;
    }
}

async function getVerifiedTotpFactorId() {
    if (!sb) return '';
    try {
        const { data } = await sb.auth.mfa.listFactors();
        const verified = (data?.totp || []).find(factor => factor.status === 'verified');
        return verified?.id || '';
    } catch (err) {
        return '';
    }
}

// Tampilan kartu "Keamanan Admin" memakai nilai yang sudah tersimpan, jadi
// tidak memanggil jaringan setiap kali halaman dirender ulang.
function paintAdminMfaCard() {
    const badge = document.getElementById('admin-2fa-badge');
    if (!badge) return;

    const status = document.getElementById('admin-2fa-status');
    const enableBtn = document.getElementById('admin-2fa-enable');
    const disableBtn = document.getElementById('admin-2fa-disable');

    badge.textContent = adminMfaEnabled ? 'Aktif' : 'Belum aktif';
    badge.className = adminMfaEnabled
        ? 'px-3 py-1 rounded-full bg-tosca-100 text-tosca-700 border border-tosca-200 text-[11px] font-extrabold shrink-0'
        : 'px-3 py-1 rounded-full bg-amber-100 text-amber-700 border border-amber-200 text-[11px] font-extrabold shrink-0';

    if (status) {
        status.textContent = adminMfaEnabled
            ? '2FA aktif. Setiap login Admin Mode meminta kode 6 digit dari aplikasi authenticator.'
            : '2FA wajib aktif untuk semua admin. Aktifkan sebelum membuka data admin.';
    }
    if (enableBtn) enableBtn.classList.toggle('hidden', adminMfaEnabled);
    // 2FA wajib, jadi tombol matikan tidak pernah ditampilkan.
    if (disableBtn) disableBtn.classList.add('hidden');
}

async function refreshAdminMfaStatus() {
    if (!document.getElementById('admin-2fa-badge')) return;

    if (!sb || !state.user) {
        adminMfaEnabled = false;
        adminMfaFactorId = '';
        paintAdminMfaCard();
        return;
    }

    const factorId = await getVerifiedTotpFactorId();
    adminMfaFactorId = factorId;
    adminMfaEnabled = Boolean(factorId);
    paintAdminMfaCard();
}

function showAdminMfaError(message) {
    const box = document.getElementById('admin-mfa-error');
    if (!box) return;
    box.textContent = message;
    box.classList.remove('hidden');
}

function openAdminMfaChallenge() {
    if (!document.getElementById('admin-mfa-modal')) return;

    adminMfaMode = 'challenge';
    document.getElementById('admin-mfa-title').textContent = 'Verifikasi 2 Langkah';
    document.getElementById('admin-mfa-subtitle').textContent = 'Masukkan kode 6 digit dari aplikasi authenticator.';
    document.getElementById('admin-mfa-enroll-box').classList.add('hidden');
    document.getElementById('admin-mfa-submit').textContent = 'Verifikasi';
    document.getElementById('admin-mfa-code').value = '';
    document.getElementById('admin-mfa-error').classList.add('hidden');
    openModal('admin-mfa-modal');
    setTimeout(() => document.getElementById('admin-mfa-code')?.focus(), 120);
}

async function startAdminMfaEnroll() {
    if (!sb || !(state.user || pendingAdminUser)) return;
    if (adminMfaEnrollBusy) return;
    adminMfaEnrollBusy = true;

    const btn = document.getElementById('admin-2fa-enable');
    if (btn) { btn.disabled = true; btn.textContent = 'Menyiapkan...'; }

    try {
        // Bersihkan faktor yang belum pernah diverifikasi supaya tidak menumpuk.
        const { data: list } = await sb.auth.mfa.listFactors();
        const unverified = (list?.all || []).filter(factor => factor.status === 'unverified');
        for (const factor of unverified) {
            await sb.auth.mfa.unenroll({ factorId: factor.id });
        }

        const { data, error } = await sb.auth.mfa.enroll({ factorType: 'totp', friendlyName: 'PICIQUW Admin' });
        if (error) throw error;

        adminMfaFactorId = data.id;
        adminMfaMode = 'enroll';
        document.getElementById('admin-mfa-title').textContent = 'Aktifkan 2FA';
        document.getElementById('admin-mfa-subtitle').textContent = 'Scan QR, lalu masukkan kode 6 digit dari authenticator.';
        document.getElementById('admin-mfa-qr').src = data.totp.qr_code;
        document.getElementById('admin-mfa-secret').textContent = data.totp.secret;
        document.getElementById('admin-mfa-enroll-box').classList.remove('hidden');
        document.getElementById('admin-mfa-submit').textContent = 'Aktifkan 2FA';
        document.getElementById('admin-mfa-code').value = '';
        document.getElementById('admin-mfa-error').classList.add('hidden');
        openModal('admin-mfa-modal');
        setTimeout(() => document.getElementById('admin-mfa-code')?.focus(), 120);
    } catch (err) {
        console.error('Gagal menyiapkan 2FA:', err);
        showToast('Gagal menyiapkan 2FA: ' + (err?.message || 'coba lagi'), 'error');
    } finally {
        adminMfaEnrollBusy = false;
        if (btn) { btn.disabled = false; btn.textContent = 'Aktifkan 2FA'; }
    }
}

async function submitAdminMfa(event) {
    if (event) event.preventDefault();
    if (!sb) return;

    const codeInput = document.getElementById('admin-mfa-code');
    const btn = document.getElementById('admin-mfa-submit');
    const code = (codeInput?.value || '').replace(/\D/g, '').slice(0, 6);

    document.getElementById('admin-mfa-error').classList.add('hidden');

    if (code.length !== 6) {
        showAdminMfaError('Kode harus 6 digit.');
        return;
    }

    if (btn) { btn.disabled = true; btn.textContent = 'Memeriksa...'; }

    try {
        const factorId = adminMfaMode === 'enroll' ? adminMfaFactorId : await getVerifiedTotpFactorId();
        if (!factorId) throw new Error('2FA belum terpasang di akun ini.');

        const { data: challenge, error: challengeError } = await sb.auth.mfa.challenge({ factorId });
        if (challengeError) throw challengeError;

        const { error: verifyError } = await sb.auth.mfa.verify({ factorId, challengeId: challenge.id, code });
        if (verifyError) throw verifyError;

        closeModal('admin-mfa-modal');
        const wasEnroll = adminMfaMode === 'enroll';

        if (pendingAdminUser) {
            // Verifikasi saat login atau pendaftaran wajib: baru sekarang panel admin boleh terbuka.
            const targetUser = pendingAdminUser;
            pendingAdminUser = null;
            const { data: userData } = await sb.auth.getUser();
            state.user = targetUser || userData?.user || null;
            state.customer = null;
            clearLoginGuard();
            noteAdminActivity();
            sb.rpc('log_admin_login').catch(() => {});
            await refreshAdminRoleInfo();
            await fetchAllData();
            renderAll();
            await refreshAdminMfaStatus();
            showToast(wasEnroll
                ? '2FA aktif. Selamat datang di Admin Mode.'
                : 'Verifikasi berhasil. Selamat datang di Admin Mode.');
            switchPage('dashboard');
        } else if (wasEnroll) {
            await refreshAdminMfaStatus();
            showToast('2FA aktif. Login admin berikutnya minta kode authenticator.');
        }
    } catch (err) {
        showAdminMfaError(/invalid|expired/i.test(String(err?.message || ''))
            ? 'Kode salah atau sudah kedaluwarsa. Coba kode terbaru dari authenticator.'
            : (err?.message || 'Verifikasi gagal. Coba lagi.'));
    } finally {
        if (btn) {
            btn.disabled = false;
            btn.textContent = adminMfaMode === 'enroll' ? 'Aktifkan 2FA' : 'Verifikasi';
        }
    }
}

async function cancelAdminMfa() {
    closeModal('admin-mfa-modal');

    if (adminMfaMode === 'enroll' && adminMfaFactorId && sb) {
        // Faktor yang belum terverifikasi tidak perlu disimpan.
        try { await sb.auth.mfa.unenroll({ factorId: adminMfaFactorId }); } catch (err) { /* abaikan */ }
    }
    adminMfaFactorId = '';

    // Sesi parsial saat login/gate MFA wajib diputus supaya tidak setengah masuk.
    if (pendingAdminUser && sb) {
        pendingAdminUser = null;
        try { await sb.auth.signOut(); } catch (err) { /* abaikan */ }
        showToast('Verifikasi dibatalkan. Kamu belum masuk sebagai admin.', 'error');
        return;
    }

    if (adminMfaMode === 'enroll') await refreshAdminMfaStatus();
}

function disableAdminMfa() {
    showToast('2FA wajib aktif untuk semua admin dan tidak bisa dimatikan.', 'error');
}

function renderAdminControls() {
    const isAdmin = Boolean(state.user);
    paintAdminMfaCard();
    document.getElementById('admin-banner').classList.toggle('hidden', !isAdmin);
    document.getElementById('admin-controls').classList.toggle('hidden', !isAdmin);
    document.getElementById('admin-billing-panel').classList.toggle('hidden', !isAdmin);
    // Tombol "Admin Access" tidak lagi tampil publik; admin masuk lewat ?admin=1.

    if (isAdmin) {
        document.getElementById('admin-email-label').textContent = state.user.email || 'PICIQUW Owner';
        const currentGroup = BATCH_GROUPS.find(g => g.code === state.selectedGroup) || BATCH_GROUPS[0];
        const currentCountry = COUNTRIES.find(c => c.code === state.selectedCountry) || COUNTRIES[0];
        const groupLabel = document.getElementById('admin-current-group-label');
        if (groupLabel) groupLabel.textContent = `${currentGroup.name} · ${currentCountry.name}`;
    }
}

// ==================== BATCH TRACKER LOGIC ====================
const BATCH_GROUPS = [
    { code: 'girl', name: 'Girl Group', fullName: 'Batch Girl Group', emoji: '🎀' },
    { code: 'boy', name: 'Boy Group', fullName: 'Batch Boy Group', emoji: '💙' }
];

function getBatchGroup(batch) {
    return batch && batch.group_type === 'boy' ? 'boy' : 'girl';
}

function getBatchCountry(batch) {
    const code = batch && batch.country;
    return COUNTRIES.some(c => c.code === code) ? code : 'KR';
}

function getBatchCountryShort(code) {
    return code === 'THAI' ? 'TH' : code;
}

function renderGroupTabs() {
    const container = document.getElementById('group-tabs');
    if (!container) return;
    container.innerHTML = BATCH_GROUPS.map(g => {
        const isSelected = state.selectedGroup === g.code;
        const count = state.batches.filter(b => getBatchGroup(b) === g.code).length;

        return `
            <button 
                type="button"
                data-act="selectBatchGroup" data-act-args="${encodeURIComponent(JSON.stringify([(g.code)]))}"
                class="relative group p-4 sm:p-6 rounded-3xl text-left transition-all duration-200 border-2 ${
                    isSelected 
                    ? 'bg-gradient-to-br from-lilac-500 to-tosca-500 text-white border-transparent shadow-lg shadow-lilac-200/90 -translate-y-0.5' 
                    : 'bg-white/95 hover:bg-lilac-50/50 text-slate-800 border-lilac-100 hover:border-lilac-300 shadow-sm'
                }"
            >
                <div class="flex items-center justify-between gap-1.5 mb-2">
                    <div class="font-display font-black text-base sm:text-xl leading-snug flex items-center gap-1.5 sm:gap-2.5 min-w-0">
                        <span class="truncate">${g.name}</span>
                        <span aria-hidden="true">${g.emoji}</span>
                    </div>
                </div>
                <div class="flex items-center justify-between gap-1.5 mt-1">
                    <span class="text-xs sm:text-sm ${isSelected ? 'text-white/90' : 'text-slate-400'} font-semibold truncate">${g.fullName}</span>
                    <span class="px-2.5 sm:px-3 py-0.5 sm:py-1 rounded-full text-[10px] sm:text-xs font-extrabold shrink-0 ${
                        isSelected ? 'bg-white/25 text-white' : 'bg-tosca-50 text-tosca-700 border border-tosca-100'
                    }">${count} Batch</span>
                </div>
            </button>
        `;
    }).join('');
}

function renderCountryTabs() {
    const container = document.getElementById('country-tabs');
    if (!container) return;
    container.innerHTML = COUNTRIES.map(c => {
        const isSelected = state.selectedCountry === c.code;
        const count = state.batches.filter(b =>
            getBatchGroup(b) === state.selectedGroup && getBatchCountry(b) === c.code
        ).length;

        return `
            <button
                type="button"
                aria-label="Batch ${getBatchCountryShort(c.code)} (${c.fullName})"
                data-act="selectBatchCountry" data-act-args="${encodeURIComponent(JSON.stringify([(c.code)]))}"
                class="flex items-center justify-between gap-2 px-3 sm:px-4 py-2.5 rounded-2xl border-2 transition-all duration-200 font-extrabold text-xs sm:text-sm ${
                    isSelected
                    ? 'bg-lilac-600 text-white border-transparent shadow-md shadow-lilac-200/80'
                    : 'bg-white/95 hover:bg-lilac-50 text-slate-700 border-lilac-100 hover:border-lilac-300 shadow-sm'
                }"
            >
                <span class="flex items-center gap-1.5 sm:gap-2 min-w-0">
                    ${c.flag}
                    <span class="truncate">${getBatchCountryShort(c.code)}</span>
                </span>
                <span class="px-2 py-0.5 rounded-full text-[10px] font-extrabold shrink-0 ${
                    isSelected ? 'bg-white/25 text-white' : 'bg-tosca-50 text-tosca-700 border border-tosca-100'
                }">${count}</span>
            </button>
        `;
    }).join('');
}

function renderBatches() {
    const isAdmin = Boolean(state.user);
    const filterBar = document.getElementById('filter-bar');
    const batchList = document.getElementById('batch-list');
    const emptyState = document.getElementById('empty-state');

    filterBar.classList.remove('hidden');
    batchList.classList.remove('hidden');

    const searchQuery = document.getElementById('search-input').value.toLowerCase().trim();
    const filtered = state.batches.filter(b => {
        const matchGroup = getBatchGroup(b) === state.selectedGroup;
        const matchCountry = getBatchCountry(b) === state.selectedCountry;
        const matchStatus = state.statusFilter === 'ALL' || b.status === state.statusFilter;
        const matchSearch = !searchQuery || 
            b.name.toLowerCase().includes(searchQuery) || 
            (b.note && b.note.toLowerCase().includes(searchQuery));
        return matchGroup && matchCountry && matchStatus && matchSearch;
    });

    if (filtered.length === 0) {
        setHtmlIfChanged(batchList, '');
        emptyState.classList.remove('hidden');
        refreshIcons();
        return;
    }

    emptyState.classList.add('hidden');

    const stepsMeta = [
        { num: 1, label: 'Pre-order', emoji: '🛍️', activeBg: 'bg-pink-500', activeText: 'text-pink-700', ring: 'ring-pink-200' },
        { num: 2, label: 'Shipping', emoji: '🚚', activeBg: 'bg-amber-500', activeText: 'text-amber-700', ring: 'ring-amber-200' },
        { num: 3, label: 'WH Luar', emoji: '🏢', activeBg: 'bg-lilac-500', activeText: 'text-lilac-700', ring: 'ring-lilac-200' },
        { num: 4, label: 'OTW INA', emoji: '✈️', activeBg: 'bg-tosca-500', activeText: 'text-tosca-700', ring: 'ring-tosca-200' },
        { num: 5, label: 'WH INA', emoji: '🏠', activeBg: 'bg-sky-500', activeText: 'text-sky-700', ring: 'ring-sky-200' },
        { num: 6, label: 'Pelunasan', emoji: '💳', activeBg: 'bg-orange-500', activeText: 'text-orange-700', ring: 'ring-orange-200' },
        { num: 7, label: 'Done', emoji: '🎉', activeBg: 'bg-emerald-500', activeText: 'text-emerald-700', ring: 'ring-emerald-200' }
    ];

    const batchHtml = filtered.map(batch => {
        const currentStep = getStatusStep(batch.status);
        const badgeStyle = getStatusBadgeStyle(batch.status);
        const progressPercent = Math.round(((currentStep - 1) / (stepsMeta.length - 1)) * 100);
        const hasNote = Boolean(batch.note && batch.note.trim());
        const groupMeta = BATCH_GROUPS.find(g => g.code === getBatchGroup(batch)) || BATCH_GROUPS[0];
        const countryMeta = COUNTRIES.find(c => c.code === getBatchCountry(batch)) || COUNTRIES[0];

        return `
            <article class="clean-card rounded-3xl p-5 sm:p-8 h-full transition-all duration-200 hover:-translate-y-0.5 flex flex-col justify-between gap-5 sm:gap-6">
                <div class="flex-1 flex flex-col gap-5 sm:gap-6">
                    <div class="flex flex-wrap items-start justify-between gap-2.5 sm:gap-3">
                        <div class="space-y-1">
                            <div class="flex items-center gap-2 sm:gap-3">
                                <span class="text-lg sm:text-2xl" aria-hidden="true">${groupMeta.emoji}</span>
                                <h3 class="font-display font-black text-lg sm:text-2xl text-slate-800 tracking-tight">${escapeHtml(batch.name)}</h3>
                            </div>
                            <span class="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full bg-lilac-50 border border-lilac-200 text-[10px] sm:text-xs font-extrabold text-lilac-700">
                                ${countryMeta.flag}
                                <span>${getBatchCountryShort(countryMeta.code)}</span>
                            </span>
                            <p class="text-[11px] sm:text-sm text-slate-400 font-medium flex items-center gap-1.5">
                                <i data-lucide="clock" class="w-3.5 h-3.5 sm:w-4 sm:h-4 text-lilac-400 shrink-0"></i>
                                <span>Diperbarui: ${escapeHtml(formatTimestampOrRaw(batch.updated_at_server || batch.updated_at, 'Baru saja'))}</span>
                            </p>
                        </div>

                        <span class="inline-flex items-center gap-1.5 sm:gap-2 px-3 sm:px-4 py-1 sm:py-1.5 rounded-full text-xs sm:text-sm font-extrabold border ${badgeStyle.classes}">
                            <span class="w-2 h-2 sm:w-2.5 sm:h-2.5 rounded-full ${badgeStyle.dot}"></span>
                            <span>${escapeHtml(batch.status)}</span>
                        </span>
                    </div>


                    <!-- 7-Step Spacious Visual Tracker with Progress Line -->
                    <div class="bg-slate-50/95 p-4 sm:p-6 rounded-3xl border border-slate-200/80">
                        <div class="relative">
                            <div aria-hidden="true" class="hidden sm:block absolute top-[22px] left-[7%] right-[7%] h-1.5 bg-slate-200 rounded-full z-0">
                                <div class="h-full bg-gradient-to-r from-tosca-400 to-lilac-400 rounded-full transition-all duration-300" data-width="${progressPercent}"></div>
                            </div>

                            <div class="relative z-10 grid grid-cols-4 sm:grid-cols-7 gap-y-3.5 gap-x-1.5 sm:gap-x-2">
                                ${stepsMeta.map(s => {
                                    const isCompleted = currentStep > s.num;
                                    const isCurrent = currentStep === s.num;
                                    let circleClass = 'bg-white border-2 border-slate-200 text-slate-400';
                                    let labelClass = 'text-slate-400 font-semibold';
                                    
                                    if (isCompleted) {
                                        circleClass = 'bg-tosca-500 text-white shadow-xs';
                                        labelClass = 'text-slate-700 font-bold';
                                    } else if (isCurrent) {
                                        circleClass = `${s.activeBg} text-white ring-4 ${s.ring} shadow-md scale-105`;
                                        labelClass = `${s.activeText} font-extrabold`;
                                    }

                                    return `
                                        <div class="flex flex-col items-center text-center gap-1.5 sm:gap-2">
                                            <div class="w-9 h-9 sm:w-11 sm:h-11 rounded-2xl flex items-center justify-center text-sm sm:text-lg font-bold transition-all ${circleClass}">
                                                ${isCompleted ? '<i data-lucide="check" class="w-4 h-4 sm:w-5 sm:h-5 stroke-[3]"></i>' : `<span>${s.emoji}</span>`}
                                            </div>
                                            <span class="text-[10px] sm:text-xs leading-tight tracking-tight ${labelClass}">
                                                ${s.label}
                                            </span>
                                        </div>
                                    `;
                                }).join('')}
                            </div>
                        </div>
                    </div>

                    <!-- Equal-Height Catatan Update Box -->
                    <div class="flex-1 min-h-[104px] sm:min-h-[116px] flex flex-col justify-start text-xs sm:text-base bg-lilac-50/80 border-2 border-lilac-200 rounded-2xl p-4 sm:p-5 leading-relaxed">
                        <span class="block text-[11px] sm:text-xs font-extrabold uppercase tracking-wider text-lilac-700 mb-1.5">Catatan Update:</span>
                        ${hasNote
                            ? `<p class="font-semibold text-slate-800 whitespace-pre-line">${escapeHtml(batch.note)}</p>`
                            : `<p class="font-medium text-slate-400 italic">Belum ada catatan tambahan dari admin ✨</p>`
                        }
                    </div>
                </div>

                ${isAdmin ? `
                    <div class="pt-4 border-t border-slate-100 flex flex-wrap items-center justify-between gap-2.5 sm:gap-3">
                        <div class="flex items-center gap-2">
                            <span class="text-xs font-bold text-slate-500">Status:</span>
                            <select 
                                data-act="quickUpdateStatus" data-act-on="change" data-act-args="${encodeURIComponent(JSON.stringify([(batch.id), "$value"]))}"
                                class="text-xs sm:text-sm font-extrabold px-3 sm:px-3.5 py-2 rounded-xl bg-lilac-50 border-2 border-lilac-200 text-lilac-700 outline-none cursor-pointer"
                            >
                                <option value="Pre-order (PO)" ${batch.status === 'Pre-order (PO)' ? 'selected' : ''}>🛍️ Pre-order (PO)</option>
                                <option value="Shipping" ${batch.status === 'Shipping' ? 'selected' : ''}>🚚 Shipping</option>
                                <option value="WH Luar" ${batch.status === 'WH Luar' ? 'selected' : ''}>🏢 WH Luar</option>
                                <option value="OTW INA" ${batch.status === 'OTW INA' ? 'selected' : ''}>✈️ OTW INA</option>
                                <option value="WH INA" ${batch.status === 'WH INA' ? 'selected' : ''}>🏠 WH INA</option>
                                <option value="Pelunasan" ${batch.status === 'Pelunasan' ? 'selected' : ''}>💳 Pelunasan</option>
                                <option value="Done" ${batch.status === 'Done' ? 'selected' : ''}>🎉 Done</option>
                            </select>
                        </div>
                        <div class="flex items-center gap-2">
                            <button data-act="openEditBatchModal" data-act-args="${encodeURIComponent(JSON.stringify([(batch.id)]))}" class="px-3.5 py-2 rounded-xl bg-tosca-50 hover:bg-tosca-100 text-tosca-700 text-xs font-bold transition flex items-center gap-1.5">
                                <i data-lucide="pencil" class="w-3.5 h-3.5"></i>
                                <span>Edit</span>
                            </button>
                            <button data-delete-type="batch" data-delete-id="${escapeHtml(batch.id)}" data-delete-label="${escapeHtml(batch.name)}" class="p-2 rounded-xl bg-rose-50 hover:bg-rose-100 text-rose-500 transition">
                                <i data-lucide="trash-2" class="w-4 h-4"></i>
                            </button>
                        </div>
                    </div>
                ` : ''}
            </article>
        `;
    }).join('');
    setHtmlIfChanged(batchList, batchHtml);
    applyDataWidths(batchList);

    refreshIcons();
}

function getStatusStep(status) {
    if (status === 'Pre-order (PO)') return 1;
    if (status === 'Shipping') return 2;
    if (status === 'WH Luar') return 3;
    if (status === 'OTW INA') return 4;
    if (status === 'WH INA') return 5;
    if (status === 'Pelunasan') return 6;
    if (status === 'Done') return 7;
    return 1;
}

function getStatusBadgeStyle(status) {
    if (status === 'Pre-order (PO)') return { classes: 'bg-pink-50 text-pink-700 border-pink-200', dot: 'bg-pink-500' };
    if (status === 'Shipping') return { classes: 'bg-amber-50 text-amber-700 border-amber-200', dot: 'bg-amber-500' };
    if (status === 'WH Luar') return { classes: 'bg-lilac-100 text-lilac-700 border-lilac-200', dot: 'bg-lilac-500' };
    if (status === 'OTW INA') return { classes: 'bg-tosca-100 text-tosca-700 border-tosca-200', dot: 'bg-tosca-500 animate-pulse' };
    if (status === 'WH INA') return { classes: 'bg-sky-100 text-sky-700 border-sky-200', dot: 'bg-sky-500' };
    if (status === 'Pelunasan') return { classes: 'bg-orange-100 text-orange-700 border-orange-200', dot: 'bg-orange-500 animate-pulse' };
    return { classes: 'bg-emerald-100 text-emerald-700 border-emerald-200', dot: 'bg-emerald-500' };
}

function selectBatchGroup(code) {
    state.selectedGroup = code === 'boy' ? 'boy' : 'girl';
    state.statusFilter = 'ALL';
    updateFilterPillsUI();
    renderAll();
}

function selectBatchCountry(code) {
    state.selectedCountry = COUNTRIES.some(c => c.code === code) ? code : 'KR';
    state.statusFilter = 'ALL';
    updateFilterPillsUI();
    renderAll();
}

function setStatusFilter(status) {
    state.statusFilter = status;
    updateFilterPillsUI();
    renderBatches();
}

// ==================== KALKULATOR ESTIMASI ONGKIR ====================
// Tarif ada di js/config.js (SHIPPING_ESTIMATE) dan hanya perkiraan: ongkir
// sebenarnya dihitung Shopee saat checkout link packing.
function clearSimulationProducts() {
    const sim = getSimulationState();
    sim.items = {};
    renderSimulationProducts();
    renderSimulationResult();
}

function updateFilterPillsUI() {
    document.querySelectorAll('.filter-pill').forEach(btn => {
        btn.className = btn.dataset.filter === state.statusFilter
            ? 'filter-pill px-3 sm:px-4 py-1.5 sm:py-2 rounded-xl text-[11px] sm:text-sm font-extrabold transition bg-lilac-600 text-white shadow-sm'
            : 'filter-pill px-3 sm:px-3.5 py-1.5 sm:py-2 rounded-xl text-[11px] sm:text-sm font-bold transition bg-slate-50 text-slate-600 hover:bg-lilac-50 border border-slate-200';
    });
}

// ==================== CUSTOMER BILLING & PAYMENT LOGIC (RPC SECURED) ====================
async function handleSearchInvoice(e) {
    e.preventDefault();
    const code = document.getElementById('customer-invoice-code').value.trim().toUpperCase();
    if (!code) return;
    await lookupInvoiceByCode(code);
}

async function lookupInvoiceByCode(code, contactOverride = null) {
    if (!sb) {
        showToast('Situs belum terhubung ke database. Muat ulang halaman ya.', 'error');
        return;
    }

    const savedContact = contactOverride !== null
        ? String(contactOverride || '').trim()
        : (state.invoiceContacts?.[code] || '');

    // Dicek dulu di browser supaya salah ketik dapat pesan yang jelas, bukan
    // "kode tidak ditemukan" yang menyesatkan.
    if (code.length < 6) {
        showToast('Kode tagihan terlalu pendek. Formatnya seperti PCQ-7K4M-X9QA.', 'error');
        document.getElementById('customer-invoice-code')?.focus();
        return;
    }

    const btn = document.getElementById('search-invoice-btn');
    btn.disabled = true;
    btn.innerHTML = '<span>Mencari...</span>';

    document.getElementById('invoice-not-found').classList.add('hidden');
    document.getElementById('customer-invoice-result').classList.add('hidden');

    try {
        const rpcArgs = { p_code: code };
        if (savedContact) rpcArgs.p_contact = savedContact;
        const { data, error } = await sb.rpc('get_customer_invoice', rpcArgs);
        const invoiceRow = Array.isArray(data) ? data[0] : data;

        if (error && /terlalu banyak/i.test(error.message || '')) {
            showToast('Terlalu banyak percobaan. Tunggu beberapa menit lalu coba lagi.', 'error');
        } else if (error && /kontak/i.test(error.message || '')) {
            showToast('Kode ini butuh nama dan kontak pemesan. Pakai pencarian tagihan lama di bawah.', 'error');
        } else if (error) {
            console.error('Cari tagihan:', error.message || error);
            showToast(`Database menolak pencarian: ${error.message || 'penyebab tidak diketahui.'}`, 'error');
        } else if (!invoiceRow) {
            state.activeCustomerInvoice = null;
            document.getElementById('invoice-not-found').classList.remove('hidden');
        } else {
            state.activeCustomerInvoice = invoiceRow;
            const contactKey = String(invoiceRow.invoice_code || code || '').trim().toUpperCase();
            if (savedContact && contactKey && !invoiceRow.needs_contact && !invoiceRow.needs_login) {
                state.invoiceContacts[contactKey] = savedContact;
            }
            renderCustomerInvoiceResult();
        }
    } catch (err) {
        console.error(err);
        // Kegagalan jaringan tidak sama dengan kode yang salah.
        showToast('Tidak bisa menghubungi server. Periksa koneksi internet lalu coba lagi.', 'error');
    } finally {
        btn.disabled = false;
        btn.innerHTML = '<i data-lucide="search" class="w-4 h-4"></i><span>Lihat Tagihan</span>';
        lucide.createIcons();
    }
}

async function handleInvoiceContactSubmit(e) {
    e.preventDefault();
    const inv = state.activeCustomerInvoice;
    const input = document.getElementById('inv-contact-input');
    const contact = (input?.value || '').trim();
    if (!inv || !contact) {
        showToast('Isi kontak LINE/WhatsApp yang dipakai saat memesan.', 'error');
        input?.focus();
        return;
    }

    await lookupInvoiceByCode(inv.invoice_code, contact);
    const current = state.activeCustomerInvoice;
    if (!current || current.needs_contact) {
        showToast('Kontak tidak cocok dengan data pemesan tagihan ini.', 'error');
        input?.focus();
    }
}

// Bukti bayar baru disimpan di bucket privat; tampilannya harus lewat signed URL
// berumur pendek, bukan URL publik permanen.
async function getProofDisplayUrl(inv) {
    if (!inv) return '';

    if (inv.proof_path && sb) {
        const cached = state.proofSigned[inv.proof_path];
        if (cached && cached.expiresAt > Date.now() + 60000) return cached.url;

        try {
            const { data, error } = await sb.storage.from(PROOF_BUCKET).createSignedUrl(inv.proof_path, 3600);
            if (error || !data?.signedUrl) {
                console.warn('Gagal membuat link bukti bayar:', error?.message || 'tidak ada URL');
                return '';
            }

            state.proofSigned[inv.proof_path] = { url: data.signedUrl, expiresAt: Date.now() + 3600 * 1000 };
            return data.signedUrl;
        } catch (err) {
            console.warn('Gagal membuat link bukti bayar:', err?.message || err);
            return '';
        }
    }

    // Bukti lama (sebelum bucket privat) masih berupa URL publik.
    return safeHttpUrl(inv.proof_url);
}

async function openInvoiceProof(path, url, title) {
    let src = path ? await getProofDisplayUrl({ proof_path: path }) : '';
    if (!src) src = safeHttpUrl(url);
    if (!src) {
        showToast('Bukti bayar tidak bisa dibuka saat ini.', 'error');
        return;
    }
    openImageLightbox(src, title || 'Bukti Bayar');
}

async function renderCustomerInvoiceResult() {
    const inv = state.activeCustomerInvoice;
    if (!inv) return;

    // Tagihan yang sudah lewat batas bayar langsung dibatalkan otomatis,
    // termasuk saat halaman ini dibuka dari link/kode tagihan.
    if (inv.status === 'Belum Bayar' && isOrderExpired(inv)) {
        sweepExpiredOrders();
    }

    const proofSrc = await getProofDisplayUrl(inv);
    const hasProof = Boolean(inv.proof_path || inv.proof_url);

    const calc = calculateInvoicePenalty(inv);
    const isVerified = inv.status === 'Lunas';
    const isCancelled = inv.status === 'Dibatalkan';
    const isExpiredUnpaid = inv.status === 'Belum Bayar' && isOrderExpired(inv);
    const isPoDp = isPoDpInvoice(inv);
    const isStockpile = isStockpileInvoice(inv);

    document.getElementById('customer-invoice-result').classList.remove('hidden');
    document.getElementById('inv-res-code').textContent = inv.invoice_code;
    document.getElementById('inv-res-customer').textContent = inv.customer_name || '-';
    document.getElementById('inv-res-batch').textContent = inv.batch_info || 'Pesanan PICIQUW';
    document.getElementById('inv-res-created').textContent = formatDisplayDateTime(calc.startDate);
    const dpDeadlineMs = isPoDp && inv.created_at
        ? new Date(inv.created_at).getTime() + DAY_IN_MS
        : NaN;
    const displayDeadline = Number.isFinite(dpDeadlineMs) ? new Date(dpDeadlineMs) : calc.deadlineDate;
    document.getElementById('inv-res-deadline').textContent = formatDisplayDateTime(displayDeadline);
    const deadlineLabel = document.getElementById('inv-deadline-label');
    if (deadlineLabel) deadlineLabel.textContent = isPoDp ? 'Batas Bayar DP (24 Jam)' : (isStockpile ? 'Batas Bayar Pesanan (Tanpa Denda)' : 'Batas Bayar Tanpa Denda (3 Hari)');
    document.getElementById('inv-res-items').textContent = inv.items_desc || '-';

    document.getElementById('inv-contact-box')?.classList.toggle('hidden', !inv.needs_contact);
    document.getElementById('inv-login-box')?.classList.toggle('hidden', !inv.needs_login);
    if (inv.needs_contact) {
        const contactInput = document.getElementById('inv-contact-input');
        const savedContact = state.invoiceContacts?.[inv.invoice_code] || '';
        if (contactInput && !contactInput.value) contactInput.value = savedContact;
    }
    refreshInvoiceTickets(inv);
    renderInvoiceRefundBox(inv);

    const totalLabel = document.getElementById('inv-total-label');
    if (totalLabel) totalLabel.textContent = isPoDp ? 'Total DP' : 'Total Pembayaran';
    const optionLabel = document.getElementById('inv-payment-option-label');
    if (optionLabel) optionLabel.textContent = isPoDp ? 'Bayar DP' : 'Bayar Lunas';
    const optionDesc = document.getElementById('inv-payment-option-desc');
    if (optionDesc) optionDesc.textContent = isPoDp
        ? 'DP mengunci slot kamu. Sisa pembayaran diatur admin.'
        : 'Sekali bayar, tidak ada tagihan susulan.';

    const noteBox = document.getElementById('inv-res-note-box');
    if (inv.admin_note) {
        noteBox.classList.remove('hidden');
        document.getElementById('inv-res-note').textContent = inv.admin_note;
    } else {
        noteBox.classList.add('hidden');
    }

    const graceBox = document.getElementById('inv-grace-info-box');
    const penaltyBox = document.getElementById('inv-penalty-box');

    if (calc.isOverdue) {
        graceBox.classList.add('hidden');
        penaltyBox.classList.remove('hidden');
        document.getElementById('inv-penalty-days-badge').textContent = `Terlambat ${calc.lateDays} Hari`;
        document.getElementById('inv-base-amount-text').textContent = formatRupiah(calc.baseAmount);
        document.getElementById('inv-penalty-calc-label').textContent = `${calc.lateDays} hari × ${formatRupiah(LATE_FEE_PER_DAY)}`;
        document.getElementById('inv-penalty-amount-text').textContent = `+ ${formatRupiah(calc.penalty)}`;

        const statusNoteEl = document.getElementById('inv-penalty-status-note');
        if (isVerified && calc.lunasDate) {
            statusNoteEl.innerHTML = `Perhitungan denda dihentikan pada <strong>${formatDisplayDateTime(calc.lunasDate)}</strong> saat pembayaran dikonfirmasi <strong>Lunas</strong> oleh admin.`;
        } else {
            statusNoteEl.innerHTML = `Denda <strong>Rp 2.000/hari</strong> terus dikalkulasikan secara otomatis sampai pembayaran dikonfirmasi <strong>Lunas</strong> oleh admin.`;
        }
    } else {
        penaltyBox.classList.add('hidden');
        if (!isVerified) {
            graceBox.classList.remove('hidden');
            const graceTitle = document.getElementById('inv-grace-title');
            if (graceTitle) graceTitle.textContent = isPoDp ? 'Sisa Waktu Bayar DP' : (isStockpile ? 'Batas Bayar Pesanan' : 'Sisa Waktu Bebas Denda');
            const graceDesc = document.getElementById('inv-grace-desc');
            if (graceDesc) graceDesc.innerHTML = isPoDp
                ? 'Bayar DP sebelum <strong id="inv-grace-deadline-inline">-</strong>. Kalau lewat, slot dilepas untuk customer lain.'
                : isStockpile
                    ? 'Selesaikan pembayaran sebelum <strong id="inv-grace-deadline-inline">-</strong>. Barang ditimbun dan masa penitipan bebas denda.'
                    : 'Selesaikan pembayaran &amp; tunggu konfirmasi lunas sebelum <strong id="inv-grace-deadline-inline">-</strong>. Jika melewati waktu tersebut, dikenakan denda keterlambatan <strong>Rp 2.000 / hari</strong> hingga dinyatakan lunas oleh admin.';
            document.getElementById('inv-grace-deadline-inline').textContent = formatDisplayDateTime(displayDeadline);
            updateCustomerCountdownDOM(Number.isFinite(dpDeadlineMs) ? dpDeadlineMs : calc.deadlineMs, serverNow(), isPoDp);
        } else {
            graceBox.classList.add('hidden');
        }
    }

    const formattedTotalRp = formatRupiah(calc.totalAmount);
    document.getElementById('inv-res-amount').textContent = formattedTotalRp;

    const subAmountEl = document.getElementById('inv-res-amount-sub');
    if (calc.isOverdue) {
        subAmountEl.classList.remove('hidden');
        subAmountEl.textContent = `Tagihan awal ${formatRupiah(calc.baseAmount)} + denda ${calc.lateDays} hari (${formatRupiah(calc.penalty)})`;
    } else {
        subAmountEl.classList.add('hidden');
    }

    document.getElementById('copy-amount-btn').onclick = () => copyText(String(calc.totalAmount), `Total nominal ${formattedTotalRp} disalin!`);
    document.getElementById('inv-res-status-badge').innerHTML = getInvoiceStatusBadgeHtml(inv.status);

    // Kartu "Pembayaran": hanya opsi Bayar Lunas (tanpa DP).
    document.getElementById('inv-option-lunas-amount').textContent = formattedTotalRp;
    document.getElementById('inv-summary-subtotal').textContent = formatRupiah(calc.baseAmount);
    document.getElementById('inv-summary-penalty').textContent = `+ ${formatRupiah(calc.penalty)}`;
    document.getElementById('inv-summary-penalty-row').classList.toggle('hidden', !(calc.penalty > 0));
    document.getElementById('inv-lunas-option').classList.toggle('hidden', isVerified);
    document.getElementById('inv-paid-note').classList.toggle('hidden', !isVerified);

    const qrisImg = document.getElementById('qris-image-el');
    const qrisPlaceholder = document.getElementById('qris-placeholder');
    const qrisActions = document.getElementById('qris-actions');

    // QRIS hanya untuk tagihan <= Rp 200.000; di atas itu cuma transfer bank yang muncul.
    const qrisAllowed = Number(calc.totalAmount || 0) <= QRIS_MAX_AMOUNT;
    document.getElementById('qris-method-card').classList.toggle('hidden', !qrisAllowed);
    document.getElementById('qris-limit-note').classList.toggle('hidden', qrisAllowed);
    // Satu kolom saja: kartu ini ada di kolom kanan yang sempit (25rem), jadi
    // dua kolom membuat nomor rekening terpecah satu digit per baris.
    document.getElementById('payment-methods-grid').className = 'grid grid-cols-1 gap-5 sm:gap-6 items-stretch';
    document.getElementById('payment-methods-desc').textContent = isPoDp
        ? 'Silakan lakukan pembayaran DP sesuai nominal di bawah ini melalui QRIS atau rekening.'
        : isStockpile
            ? (qrisAllowed
                ? 'Silakan lakukan pembayaran sesuai nominal total tagihan melalui QRIS atau rekening di bawah ini.'
                : 'Silakan lakukan pembayaran sesuai nominal total tagihan melalui transfer bank / e-wallet di bawah ini.')
            : qrisAllowed
                ? 'Silakan lakukan pembayaran sesuai nominal total tagihan (termasuk denda jika melewati 3 hari) melalui QRIS atau rekening di bawah ini.'
                : 'Silakan lakukan pembayaran sesuai nominal total tagihan (termasuk denda jika melewati 3 hari) melalui transfer bank / e-wallet di bawah ini.';

    if (state.paymentSettings.qris_url && qrisAllowed) {
        qrisImg.src = safeHttpUrl(state.paymentSettings.qris_url);
        qrisImg.classList.remove('hidden');
        qrisPlaceholder.classList.add('hidden');
        qrisActions.classList.remove('hidden');
        document.getElementById('qris-download-link').href = safeHttpUrl(state.paymentSettings.qris_url);
    } else {
        qrisImg.classList.add('hidden');
        qrisPlaceholder.classList.remove('hidden');
        qrisActions.classList.add('hidden');
    }

    const methodsList = document.getElementById('other-payments-list');
    const methods = state.paymentSettings.payment_methods || [];
    if (methods.length === 0) {
        const hasQris = Boolean(state.paymentSettings.qris_url) && qrisAllowed;
        methodsList.innerHTML = hasQris
            ? '<div class="flex-1 flex items-center justify-center text-xs text-slate-400 italic text-center p-4">Gunakan pembayaran QRIS di samping.</div>'
            : '<div class="flex-1 flex items-center justify-center text-xs text-rose-500 font-bold text-center p-4">Info rekening/QRIS belum tersedia. Jangan transfer dulu, hubungi admin PICIQUW lewat LINE untuk memastikan nomor tujuan.</div>';
    } else {
        methodsList.innerHTML = methods.map(m => `
            <div class="flex-1 p-3.5 sm:p-4 rounded-2xl bg-white border border-tosca-200/80 shadow-xs flex items-center justify-between gap-2.5 sm:gap-3">
                <div class="min-w-0">
                    <span class="text-xs font-extrabold text-lilac-700 uppercase block">${escapeHtml(m.label)}</span>
                    <span class="font-display font-black text-sm sm:text-base text-slate-800 tracking-normal sm:tracking-wide block break-all">${escapeHtml(m.number)}</span>
                    <span class="text-[11px] text-slate-500 font-semibold block truncate">a.n. ${escapeHtml(m.holder)}</span>
                </div>
                <button type="button" data-copy="${escapeHtml(m.number)}" data-copy-msg="${escapeHtml('Nomor ' + m.label + ' disalin!')}" class="px-3 sm:px-3.5 py-2 rounded-xl bg-tosca-50 hover:bg-tosca-100 border border-tosca-200 text-tosca-700 text-xs font-extrabold transition flex items-center gap-1.5 shrink-0">
                    <i data-lucide="copy" class="w-3.5 h-3.5"></i> Salin
                </button>
            </div>
        `).join('');
    }

    const rawPaymentNote = (state.paymentSettings.payment_note || '').trim() || 'Pastikan nominal transfer sesuai dengan total tagihan agar proses verifikasi lebih cepat ✨';
    const normalizedNoteText = rawPaymentNote.replace(/\s+(notes?\s*:)/gi, '\n$1');
    document.getElementById('payment-instruction-note').innerHTML = escapeHtml(normalizedNoteText)
        .split(/\r?\n/)
        .filter(line => line.trim() !== '')
        .map(line => {
            if (/^\s*notes?\s*:/i.test(line)) {
                return `<div class="mt-2 p-3 sm:p-3.5 rounded-2xl bg-rose-100 border-2 border-rose-300 text-rose-700 font-black text-sm sm:text-lg tracking-wide text-justify">${line}</div>`;
            }
            return `<div class="text-justify">${line}</div>`;
        })
        .join('');

    document.getElementById('proof-verified-box').classList.toggle('hidden', !isVerified);
    // Pesanan yang dibatalkan otomatis tidak boleh menerima bukti bayar lagi.
    const paymentClosed = isVerified || isCancelled || isExpiredUnpaid;
    document.getElementById('upload-proof-form').classList.toggle('hidden', paymentClosed || Boolean(inv.needs_login));
    document.getElementById('payment-methods-section').classList.toggle('hidden', paymentClosed);
    document.getElementById('inv-cancelled-box')?.classList.toggle('hidden', !(isCancelled || isExpiredUnpaid));
    document.getElementById('delivery-option-fieldset')?.classList.toggle('hidden', isPoDp);

    const paidNoteText = document.getElementById('inv-paid-note-text');
    if (paidNoteText) paidNoteText.textContent = isPoDp
        ? 'DP sudah diterima. Slot kamu terkunci.'
        : 'Pembayaran tagihan ini sudah Lunas ✨';
    const cancelledText = document.getElementById('inv-cancelled-text');
    if (cancelledText) cancelledText.textContent = isPoDp
        ? 'DP tidak dibayar dalam 24 jam, jadi slot dilepas untuk customer lain.'
        : 'Batas pembayaran sudah lewat, jadi pesanan dibatalkan dan stoknya dikembalikan. Pembayaran untuk pesanan ini sudah tidak bisa dikirim, silakan buat pesanan baru kalau masih berminat. Butuh bantuan? Hubungi admin lewat LINE.';

    document.getElementById('proof-verified-msg').textContent = isPoDp
        ? 'DP sudah dikirim. Admin akan memverifikasi pembayaranmu. Slot kamu tetap ditahan sampai DP diterima.'
        : isStockpile
            ? 'Terima kasih sudah melakukan pembayaran. Sesuai pilihanmu, barang akan ditimbun (disimpan) dulu oleh admin ✨'
            : 'Terima kasih sudah melakukan pembayaran. Jangan lupa lanjutkan checkout packing Shopee di atas ya ✨';

    const shopeeBox = document.getElementById('shopee-packing-box');
    const shopeeReady = document.getElementById('shopee-link-ready');
    const shopeePending = document.getElementById('shopee-link-pending');

    // Ditimbun -> tidak ada link Shopee, tampilkan kotak info ditimbun.
    // CO Shopee (atau tagihan lama tanpa pilihan) -> kotak link Shopee.
    document.getElementById('stockpile-box').classList.toggle('hidden', !(isVerified && isStockpile && !isPoDp));

    // Link Shopee tampil begitu customer mengirim bukti pembayaran (status "Menunggu
    // Verifikasi"), tanpa menunggu admin menandai Lunas. Untuk "Bukti Ditolak" link
    // tetap disembunyikan karena pembayarannya belum dianggap sah.
    const isPaymentSubmitted = isVerified || inv.status === 'Menunggu Verifikasi';

    if (isPaymentSubmitted && !isStockpile && !isPoDp) {
        shopeeBox.classList.remove('hidden');
        // Tagihan manual maupun marketplace memakai link default dari Atur QRIS
        // & Rekening kalau admin belum mengisi link khusus untuk tagihan ini.
        const normalizedShopeeUrl = getEffectiveShopeeLink(inv);
        if (normalizedShopeeUrl) {
            shopeeReady.classList.remove('hidden');
            shopeePending.classList.add('hidden');
            document.getElementById('shopee-link-display').textContent = normalizedShopeeUrl;
            document.getElementById('customer-shopee-btn').href = normalizedShopeeUrl;
            document.getElementById('copy-shopee-link-btn').onclick = () => copyText(normalizedShopeeUrl, 'Link checkout Shopee disalin!');
        } else {
            shopeeReady.classList.add('hidden');
            shopeePending.classList.remove('hidden');
        }
    } else {
        shopeeBox.classList.add('hidden');
    }

    if (isVerified && proofSrc) {
        const viewBtn = document.getElementById('view-verified-proof-btn');
        viewBtn.classList.remove('hidden');
        viewBtn.onclick = () => openImageLightbox(proofSrc, `Bukti Lunas, ${inv.invoice_code}`);
    } else if (isVerified) {
        document.getElementById('view-verified-proof-btn').classList.add('hidden');
    }

    const existingBox = document.getElementById('existing-proof-box');
    if (!isVerified && hasProof) {
        existingBox.classList.remove('hidden');
        if (proofSrc) document.getElementById('existing-proof-thumb').src = proofSrc;
        document.getElementById('existing-proof-time').textContent = `Diunggah pada: ${formatTimestampOrRaw(inv.paid_at_server || inv.paid_at, 'Baru saja')}`;
        document.getElementById('existing-proof-note').textContent = inv.proof_note ? `"${inv.proof_note}"` : '';
        document.getElementById('proof-file-label').textContent = 'Ganti gambar bukti pembayaran (jika perlu)';
    } else {
        existingBox.classList.add('hidden');
        document.getElementById('proof-file-label').textContent = 'Klik untuk pilih gambar bukti pembayaran';
    }

    // Reset isian form hanya saat kode tagihan berganti atau setelah bukti terkirim, supaya
    // file & catatan yang sedang diisi customer tidak hilang saat data di-refresh otomatis.
    if (state.formInvoiceKey !== inv.invoice_code) {
        state.formInvoiceKey = inv.invoice_code;
        state.selectedProofFile = null;
        document.getElementById('proof-file-input').value = '';
        document.getElementById('proof-preview-container').classList.add('hidden');
        document.getElementById('proof-sender-note').value = inv.proof_note || '';
        setDeliveryOptionRadio(inv.delivery_option || '');
    } else if (state.selectedProofFile) {
        document.getElementById('proof-file-label').textContent = `File dipilih: ${state.selectedProofFile.name}`;
    }

    renderInvoiceTimeline(inv);
    renderInvoiceExtras(inv);
    initScrollReveal();
    lucide.createIcons();
}

function getInvoiceStatusBadgeHtml(status) {
    if (status === 'Lunas') {
        return `<span class="inline-flex items-center gap-1.5 px-3.5 sm:px-4 py-1.5 rounded-full text-xs font-extrabold bg-emerald-100 text-emerald-700 border border-emerald-200"><span class="w-2 h-2 rounded-full bg-emerald-500"></span>✅ Lunas</span>`;
    }
    if (status === 'Menunggu Verifikasi') {
        return `<span class="inline-flex items-center gap-1.5 px-3.5 sm:px-4 py-1.5 rounded-full text-xs font-extrabold bg-lilac-100 text-lilac-700 border border-lilac-200"><span class="w-2 h-2 rounded-full bg-lilac-500 animate-pulse"></span>⏳ Menunggu Verifikasi</span>`;
    }
    if (status === 'Bukti Ditolak') {
        return `<span class="inline-flex items-center gap-1.5 px-3.5 sm:px-4 py-1.5 rounded-full text-xs font-extrabold bg-rose-100 text-rose-700 border border-rose-200"><span class="w-2 h-2 rounded-full bg-rose-500"></span>⚠️ Bukti Ditolak, Unggah Ulang</span>`;
    }
    if (status === 'Dibatalkan') {
        return `<span class="inline-flex items-center gap-1.5 px-3.5 sm:px-4 py-1.5 rounded-full text-xs font-extrabold bg-slate-100 text-slate-600 border border-slate-200"><span class="w-2 h-2 rounded-full bg-slate-400"></span>✕ Dibatalkan</span>`;
    }
    return `<span class="inline-flex items-center gap-1.5 px-3.5 sm:px-4 py-1.5 rounded-full text-xs font-extrabold bg-amber-100 text-amber-800 border border-amber-200"><span class="w-2 h-2 rounded-full bg-amber-500"></span>💳 Belum Bayar</span>`;
}

function previewProofFile(e) {
    const file = e.target.files?.[0];
    if (!file) return;
    state.selectedProofFile = file;

    const reader = new FileReader();
    reader.onload = (ev) => {
        document.getElementById('proof-preview-img').src = ev.target.result;
        document.getElementById('proof-preview-container').classList.remove('hidden');
        document.getElementById('proof-file-label').textContent = `File dipilih: ${file.name}`;
    };
    reader.readAsDataURL(file);
}

// Ambil path objek di dalam bucket dari URL publik Supabase Storage,
// mis. "https://xxx.supabase.co/storage/v1/object/public/piciquw-uploads/proofs/a.jpg"
// -> "proofs/a.jpg". Dipakai untuk menghapus file bukti lama.
function getStoragePathFromPublicUrl(url) {
    const safe = safeHttpUrl(url);
    if (!safe) return null;
    const marker = `/object/public/${STORAGE_BUCKET}/`;
    const index = safe.indexOf(marker);
    if (index === -1) return null;
    const path = safe.slice(index + marker.length).split('?')[0];
    return path ? decodeURIComponent(path) : null;
}

// Menghapus file di bucket berdasarkan URL publiknya. Dipakai saat foto produk
// diganti atau produknya dihapus, supaya file lama tidak menumpuk selamanya.
async function deleteStorageUrls(urls) {
    if (!sb) return;

    const paths = [...new Set((urls || []).map(getStoragePathFromPublicUrl).filter(Boolean))];
    if (paths.length === 0) return;

    const { error } = await sb.storage.from(STORAGE_BUCKET).remove(paths);
    if (error) console.warn('Gagal menghapus file storage lama:', error.message);
}

async function compressImageToBlob(file, maxWidth = 1000, quality = 0.8, aspect = 0) {
    // Semua jalur gagal harus me-reject. Kalau tidak, tombol "Mengunggah Bukti..."
    // menggantung selamanya karena handleUploadPaymentProof menunggu promise ini.
    return new Promise((resolve, reject) => {
        const fail = (message) => reject(new Error(message));

        const reader = new FileReader();
        reader.onerror = () => fail('Gagal membaca file. Coba pilih gambar lain (JPG atau PNG).');
        reader.onabort = () => fail('Pembacaan file dibatalkan. Coba unggah ulang.');
        reader.onload = (event) => {
            const img = new Image();
            img.onerror = () => fail('Gambar tidak bisa dibuka. Format HEIC/HEIF atau file rusak tidak didukung, ubah ke JPG atau screenshot ulang bukti bayarmu.');
            img.onload = () => {
                try {
                    const canvas = document.createElement('canvas');
                    let width = img.width;
                    let height = img.height;
                    if (!width || !height) {
                        fail('Ukuran gambar tidak terbaca. Coba pilih gambar lain.');
                        return;
                    }
                    // aspect > 0 = potong tengah ke rasio itu, dipakai banner 16:9.
                    if (aspect > 0) {
                        width = maxWidth;
                        height = Math.round(maxWidth / aspect);
                        const cropHeight = Math.min(img.height, Math.round(img.width / aspect));
                        const cropY = Math.round((img.height - cropHeight) / 2);
                        canvas.width = width;
                        canvas.height = height;
                        const ctxCrop = canvas.getContext('2d');
                        ctxCrop.drawImage(img, 0, cropY, img.width, cropHeight, 0, 0, width, height);
                    } else {
                        if (width > maxWidth) {
                            height = Math.round((height * maxWidth) / width);
                            width = maxWidth;
                        }
                        canvas.width = width;
                        canvas.height = height;
                        const ctx = canvas.getContext('2d');
                        ctx.drawImage(img, 0, 0, width, height);
                    }
                    canvas.toBlob((blob) => {
                        if (blob) resolve(blob);
                        else fail('Gambar gagal dikompres. Coba screenshot ulang atau ubah ke JPG.');
                    }, 'image/jpeg', quality);
                } catch (err) {
                    console.error('Kompresi gambar error:', err);
                    fail('Gambar gagal diproses. Coba pilih gambar lain.');
                }
            };
            img.src = event.target.result;
        };
        reader.readAsDataURL(file);
    });
}

// Kompres foto unggahan (tiket, refund) sampai di bawah batas ukuran. Dipakai
// beberapa lapis supaya kuota Supabase Storage tetap hemat.
async function compressUploadPhoto(file, { maxWidth = 1000, quality = 0.72, maxBytes = 420 * 1024 } = {}) {
    if (!file) throw new Error('Pilih foto dulu.');
    if (file.type && !/^image\//i.test(file.type)) throw new Error('File harus berupa gambar JPG atau PNG.');

    let width = maxWidth;
    let q = quality;
    let blob = await compressImageToBlob(file, width, q);
    let tries = 0;
    while (blob.size > maxBytes && tries < 5) {
        tries += 1;
        width = Math.max(480, Math.round(width * 0.82));
        q = Math.max(0.42, q - 0.08);
        blob = await compressImageToBlob(file, width, q);
    }
    if (blob.size > 900 * 1024) {
        throw new Error('Foto masih terlalu besar setelah dikompres. Pilih foto lain atau screenshot ulang.');
    }
    return blob;
}

function createUploadId() {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
        return crypto.randomUUID();
    }
    return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (char) => {
        const rand = Math.random() * 16 | 0;
        const val = char === 'x' ? rand : ((rand & 0x3) | 0x8);
        return val.toString(16);
    });
}

// ==================== KLAIM REFUND CUSTOMER ====================
const REFUND_STATUS_STYLE = {
    Diajukan: 'bg-amber-50 text-amber-700 border-amber-200',
    Disetujui: 'bg-sky-50 text-sky-700 border-sky-200',
    Dibayar: 'bg-tosca-50 text-tosca-700 border-tosca-200',
    Ditolak: 'bg-rose-50 text-rose-700 border-rose-200'
};

const REFUND_STATUS_NOTE = {
    Diajukan: 'Klaim sedang dicek admin.',
    Disetujui: 'Klaim disetujui. Refund akan ditransfer ke rekening yang kamu isi.',
    Dibayar: 'Refund sudah dibayarkan.',
    Ditolak: 'Klaim ditolak. Baca catatan admin, lalu ajukan klaim baru bila perlu.'
};

async function fetchMyRefunds() {
    if (!sb || !state.customer) return [];
    try {
        const { data, error } = await sb.from('refunds')
            .select('id,invoice_code,amount,status,reason,bank_account,proof_path,proof_url,note,created_at,updated_at')
            .eq('user_id', state.customer.id)
            .order('created_at', { ascending: false })
            .limit(100);
        if (error) {
            if (!/does not exist|schema cache|column .* does not exist/i.test(error.message || '')) {
                console.warn('Gagal memuat klaim refund:', error.message);
            }
            return [];
        }
        return data || [];
    } catch (err) {
        return [];
    }
}

function refundClaimCardHtml(row) {
    const status = row.status || 'Diajukan';
    return `<div class="rounded-2xl bg-white border border-rose-100 p-3.5 space-y-2">
        <div class="flex flex-wrap items-start justify-between gap-2">
            <div class="min-w-0">
                <p class="text-xs font-extrabold text-slate-800 break-all">${escapeHtml(row.invoice_code || '-')} · ${formatRupiah(Number(row.amount) || 0)}</p>
                <p class="text-[10px] font-semibold text-slate-400">Diajukan ${escapeHtml(formatTimestampOrRaw(row.created_at, '-'))}</p>
            </div>
            <span class="shrink-0 px-2.5 py-0.5 rounded-full border text-[10px] font-extrabold ${REFUND_STATUS_STYLE[status] || REFUND_STATUS_STYLE.Diajukan}">${escapeHtml(status)}</span>
        </div>
        <p class="text-[11px] font-semibold text-slate-600 leading-relaxed">${escapeHtml(REFUND_STATUS_NOTE[status] || 'Status klaim diperbarui admin.')}</p>
        ${row.reason ? `<p class="text-[11px] text-slate-500 leading-relaxed whitespace-pre-line"><span class="font-bold text-slate-600">Alasan:</span> ${escapeHtml(row.reason)}</p>` : ''}
        ${row.bank_account ? `<p class="text-[11px] text-slate-500 leading-relaxed break-words"><span class="font-bold text-slate-600">Rekening tujuan:</span> ${escapeHtml(row.bank_account)}</p>` : ''}
        ${row.note ? `<p class="text-[11px] text-rose-700 leading-relaxed whitespace-pre-line"><span class="font-bold">Catatan admin:</span> ${escapeHtml(row.note)}</p>` : ''}
    </div>`;
}

function renderInvoiceRefundBox(inv) {
    const box = document.getElementById('inv-refund-box');
    if (!box) return;
    if (!inv || inv.status !== 'Lunas') {
        box.classList.add('hidden');
        box.innerHTML = '';
        return;
    }

    const code = String(inv.invoice_code || '').trim().toUpperCase();
    const claims = (state.myRefunds || []).filter(row => String(row.invoice_code || '').trim().toUpperCase() === code);
    const active = claims.find(row => row.status === 'Diajukan' || row.status === 'Disetujui');
    const latest = claims[0] || null;

    let body = '';
    if (!state.customer) {
        body = `<div class="rounded-2xl bg-white border border-rose-100 p-3.5 space-y-2">
            <p class="text-[11px] text-slate-600 leading-relaxed">Masuk ke akun pemilik tagihan untuk mengajukan klaim refund. Status klaim tampil di Profil Saya.</p>
            <button type="button" data-act="openCustomerAuth" data-act-args="%5B%22login%22%5D" class="px-3.5 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-[11px] font-extrabold transition">Masuk Akun</button>
        </div>`;
    } else {
        if (latest) body += refundClaimCardHtml(latest);
        if (active) {
            body += `<p class="text-[11px] font-semibold text-rose-700 leading-relaxed">Klaim untuk tagihan ini masih diproses. Kamu tidak perlu membuat klaim baru.</p>`;
        } else if (latest && latest.status === 'Dibayar') {
            body += `<p class="text-[11px] font-semibold text-tosca-700 leading-relaxed">Refund tagihan ini sudah dibayarkan.</p>`;
        } else {
            if (latest && latest.status === 'Ditolak') {
                body += `<p class="text-[11px] font-semibold text-rose-700 leading-relaxed">Klaim sebelumnya ditolak. Kamu bisa mengajukan klaim baru dengan bukti yang lebih jelas.</p>`;
            }
            body += `<form id="refund-claim-form" data-act="submitRefundClaim" data-act-on="submit" data-act-args="%5B%22%24event%22%5D" class="rounded-2xl bg-white border border-rose-100 p-3.5 space-y-3">
                <div>
                    <label for="refund-claim-reason" class="block text-[11px] font-bold text-slate-600 mb-1">Alasan klaim / pembatalan</label>
                    <textarea id="refund-claim-reason" rows="3" maxlength="500" required placeholder="Contoh: barang rusak saat diterima, salah kirim, atau minta batalkan pesanan" class="w-full px-3 py-2.5 rounded-xl bg-slate-50 border-2 border-slate-200 focus:border-rose-400 outline-none text-xs text-slate-700 leading-relaxed"></textarea>
                </div>
                <div>
                    <label for="refund-claim-bank" class="block text-[11px] font-bold text-slate-600 mb-1">Bank / e-wallet dan nomor rekening tujuan</label>
                    <input type="text" id="refund-claim-bank" maxlength="120" required placeholder="Contoh: BCA 1234567890 a.n. Nama" class="w-full px-3 py-2.5 rounded-xl bg-slate-50 border-2 border-slate-200 focus:border-rose-400 outline-none text-xs font-bold text-slate-800">
                </div>
                <div>
                    <label for="refund-claim-photo" class="block text-[11px] font-bold text-slate-600 mb-1">Foto bukti (opsional)</label>
                    <p class="text-[10px] text-slate-500 font-medium mb-1.5">Foto dikompres otomatis supaya ringan. Wajib untuk klaim barang rusak atau salah kirim.</p>
                    <input type="file" id="refund-claim-photo" accept="image/*" data-act="previewRefundPhoto" data-act-on="change" data-act-args="%5B%22%24event%22%5D" class="block w-full text-[11px] text-slate-600 file:mr-3 file:px-3 file:py-2 file:rounded-xl file:border-0 file:bg-rose-100 file:text-rose-700 file:text-[11px] file:font-extrabold">
                    <div id="refund-photo-preview" class="hidden mt-2 flex items-center gap-2.5 p-2 rounded-xl bg-rose-50 border border-rose-100">
                        <img id="refund-photo-preview-img" alt="Pratinjau foto bukti refund" width="56" height="56" class="w-14 h-14 rounded-lg object-cover border border-rose-200 shrink-0">
                        <div class="min-w-0 flex-1">
                            <p id="refund-photo-name" class="text-[10px] font-bold text-slate-600 truncate"></p>
                            <button type="button" data-act="removeRefundPhoto" data-act-args="%5B%5D" class="text-[10px] font-extrabold text-rose-600 underline">Hapus foto</button>
                        </div>
                    </div>
                </div>
                <button type="submit" id="refund-claim-submit" class="w-full min-h-[44px] px-4 py-2.5 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-extrabold transition">Kirim Klaim Refund</button>
            </form>`;
        }
    }

    box.innerHTML = `<div class="space-y-3">
        <div class="flex items-start gap-2.5">
            <span class="w-9 h-9 rounded-2xl bg-rose-100 text-rose-700 flex items-center justify-center shrink-0"><i data-lucide="rotate-ccw" class="w-4 h-4" aria-hidden="true"></i></span>
            <div class="min-w-0">
                <p class="text-xs sm:text-sm font-extrabold text-rose-900">Klaim refund / batal pesanan berbayar</p>
                <p class="text-[11px] text-rose-700/80 font-medium leading-relaxed">Khusus tagihan Lunas. Isi alasan, rekening tujuan, dan foto bukti bila ada. Status klaim tampil di Profil Saya.</p>
            </div>
        </div>
        ${body}
    </div>`;
    box.classList.remove('hidden');
}

function previewRefundPhoto(event) {
    const file = event?.target?.files?.[0];
    if (!file) return;
    if (file.type && !/^image\//i.test(file.type)) {
        showToast('File harus berupa gambar JPG atau PNG.', 'error');
        event.target.value = '';
        return;
    }
    state.refundPhotoFile = file;
    const reader = new FileReader();
    reader.onload = (ev) => {
        const img = document.getElementById('refund-photo-preview-img');
        if (img) img.src = ev.target.result;
        const name = document.getElementById('refund-photo-name');
        if (name) name.textContent = `${file.name} (${Math.max(1, Math.round(file.size / 1024))} KB, akan dikompres)`;
        document.getElementById('refund-photo-preview')?.classList.remove('hidden');
    };
    reader.readAsDataURL(file);
}

function removeRefundPhoto() {
    state.refundPhotoFile = null;
    const input = document.getElementById('refund-claim-photo');
    if (input) input.value = '';
    document.getElementById('refund-photo-preview')?.classList.add('hidden');
}

async function submitRefundClaim(event) {
    if (event && typeof event.preventDefault === 'function') event.preventDefault();
    if (!sb) return;
    const inv = state.activeCustomerInvoice;
    if (!inv) return;
    if (!state.customer) {
        showToast('Masuk ke akun pemilik tagihan dulu untuk klaim refund.', 'error');
        openCustomerAuth('login');
        return;
    }

    const reason = (document.getElementById('refund-claim-reason')?.value || '').trim();
    const bank = (document.getElementById('refund-claim-bank')?.value || '').trim();
    if (reason.length < 5) {
        showToast('Tulis alasan klaim minimal 5 karakter.', 'error');
        return;
    }
    if (bank.length < 5) {
        showToast('Isi nama bank/e-wallet dan nomor rekening tujuan refund.', 'error');
        return;
    }

    const file = state.refundPhotoFile || document.getElementById('refund-claim-photo')?.files?.[0] || null;
    const btn = document.getElementById('refund-claim-submit');
    const oldText = btn ? btn.textContent : '';
    if (btn) {
        btn.disabled = true;
        btn.textContent = file ? 'Mengompres & mengunggah foto...' : 'Mengirim klaim...';
    }

    let path = '';
    try {
        if (file) {
            const blob = await compressUploadPhoto(file, { maxWidth: 1000, quality: 0.72, maxBytes: 420 * 1024 });
            path = `refunds/${state.customer.id}/${createUploadId()}.jpg`;
            const { error: upError } = await sb.storage.from(PROOF_BUCKET).upload(path, blob, {
                contentType: 'image/jpeg',
                cacheControl: '31536000',
                upsert: false
            });
            if (upError) {
                throw new Error(/bucket|not found|policy|row-level/i.test(upError.message || '')
                    ? 'Gagal mengunggah foto bukti. Pastikan SQL fitur terbaru sudah dijalankan.'
                    : ('Gagal mengunggah foto bukti: ' + (upError.message || 'coba lagi.')));
            }
        }

        const { error } = await sb.rpc('submit_refund_claim', {
            p_invoice_code: inv.invoice_code,
            p_reason: reason,
            p_proof_path: path,
            p_bank_account: bank
        });
        if (error) {
            if (path) {
                try { await sb.storage.from(PROOF_BUCKET).remove([path]); } catch (_) { /* best effort */ }
            }
            throw error;
        }

        state.refundPhotoFile = null;
        state.myRefunds = await fetchMyRefunds();
        renderCustomerInvoiceResult();
        renderProfileRefunds();
        showToast('Klaim refund terkirim. Statusnya bisa dipantau di Profil Saya.');
    } catch (err) {
        console.error('Klaim refund error:', err);
        const raw = String(err?.message || 'Gagal mengirim klaim refund.');
        showToast(/could not find the function|function .* does not exist|does not exist|schema cache/i.test(raw)
            ? 'Fitur klaim refund belum aktif. Jalankan supabase/fitur-klaim-wishlist-kalender-tiket.sql dulu.'
            : raw, 'error');
    } finally {
        if (btn) {
            btn.disabled = false;
            btn.textContent = oldText;
        }
    }
}

function renderProfileRefunds() {
    const list = document.getElementById('profile-refund-list');
    const empty = document.getElementById('profile-refund-empty');
    if (!list || !empty) return;
    const rows = state.customer ? (state.myRefunds || []) : [];
    empty.classList.toggle('hidden', rows.length > 0);
    list.classList.toggle('hidden', rows.length === 0);
    if (rows.length === 0) {
        list.innerHTML = '';
        return;
    }
    list.innerHTML = rows.map(row => refundClaimCardHtml(row)).join('');
    if (window.lucide) lucide.createIcons();
}

// Tombol "Hubungkan Telegram": minta token sekali pakai dari server, lalu buka
// bot dengan token itu. Bot menyimpan chat_id ke kode tagihan ini.
async function connectTelegramOrder() {
    const inv = state.activeCustomerInvoice;
    if (!inv || !sb) return;

    const btn = document.getElementById('telegram-order-btn');
    btn?.setAttribute('disabled', 'disabled');

    // Buka tab segera di dalam klik. Kalau menunggu await dulu, browser sering
    // memblokir popup sehingga customer tidak pernah diarahkan ke bot.
    let botWindow = null;
    try {
        botWindow = window.open('about:blank', '_blank');
    } catch (_) {
        botWindow = null;
    }

    try {
        const { data, error } = await sb.rpc('make_telegram_claim', { p_code: inv.invoice_code });
        if (error) throw error;

        const token = typeof data === 'string' ? data.trim() : '';
        if (!token) throw new Error('Tautan Telegram gagal dibuat. Coba lagi ya.');

        const link = `https://t.me/piciquw_track_bot?start=${encodeURIComponent(token)}`;
        if (botWindow && !botWindow.closed) {
            try { botWindow.opener = null; } catch (_) {}
            botWindow.location.href = link;
        } else {
            // Popup diblokir: buka di tab yang sama supaya tetap masuk ke bot.
            window.location.href = link;
        }
        showToast('Membuka bot @piciquw_track_bot. Tekan Start di Telegram untuk menghubungkan pesanan.');
    } catch (err) {
        console.error('Gagal membuat tautan Telegram:', err);
        try { if (botWindow && !botWindow.closed) botWindow.close(); } catch (_) {}
        const msg = String(err?.message || '');
        showToast(/make_telegram_claim|schema cache|does not exist/i.test(msg)
            ? 'Fitur Telegram belum siap. Jalankan supabase/telegram-claim.sql dulu.'
            : (msg || 'Gagal membuka Telegram. Coba lagi.'), 'error');
    } finally {
        btn?.removeAttribute('disabled');
    }
}

async function handleUploadPaymentProof(e) {
    e.preventDefault();
    let inv = state.activeCustomerInvoice;
    if (!inv || !sb) return;

    // Tolak unggahan bukti untuk pesanan yang sudah dibatalkan / kedaluwarsa.
    if (inv.status === 'Dibatalkan') {
        showToast('Pesanan ini sudah dibatalkan, pembayaran tidak bisa dikirim lagi.', 'error');
        return;
    }
    if (inv.status === 'Belum Bayar' && isOrderExpired(inv)) {
        await sweepExpiredOrders();
        renderCustomerInvoiceResult();
        showToast('Batas pembayaran 24 jam sudah lewat. Pesanan dibatalkan otomatis.', 'error');
        return;
    }

    const isPoDp = isPoDpInvoice(inv);
    const deliveryOption = isPoDp ? null : document.querySelector('input[name="delivery-option"]:checked')?.value;
    if (!isPoDp && !deliveryOption) {
        document.getElementById('delivery-option-error').classList.remove('hidden');
        document.querySelector('input[name="delivery-option"]')?.closest('fieldset')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
        showToast('Pilih dulu opsi barang: CO Shopee atau Ditimbun.', 'error');
        return;
    }

    if (!state.selectedProofFile) {
        showToast('Silakan pilih gambar bukti pembayaran terlebih dahulu.', 'error');
        return;
    }

    // Batas tipe dan ukuran juga diperiksa policy storage di database.
    if (!/^image\/(jpeg|png|webp)$/i.test(state.selectedProofFile.type || '')) {
        showToast('Bukti bayar harus gambar JPG, PNG, atau WEBP.', 'error');
        return;
    }
    if (state.selectedProofFile.size > 12 * 1024 * 1024) {
        showToast('Ukuran gambar bukti maksimal 12 MB. Kompres atau screenshot ulang ya.', 'error');
        return;
    }

    if (inv.needs_login) {
        showToast('Masuk ke akun pemilik tagihan dulu untuk mengirim bukti pembayaran.', 'error');
        return;
    }

    let proofContact = state.invoiceContacts?.[inv.invoice_code]
        || (document.getElementById('inv-contact-input')?.value || '').trim();
    if (inv.needs_contact) {
        if (!proofContact) {
            showToast('Isi kontak LINE/WhatsApp yang dipakai saat memesan dulu ya.', 'error');
            document.getElementById('inv-contact-input')?.focus();
            return;
        }
        try {
            const { data: verifyData, error: verifyErr } = await sb.rpc('get_customer_invoice', {
                p_code: inv.invoice_code,
                p_contact: proofContact
            });
            const verified = Array.isArray(verifyData) ? verifyData[0] : verifyData;
            if (verifyErr || !verified || verified.needs_contact) {
                showToast('Kontak LINE/WhatsApp tidak cocok dengan data pemesan tagihan ini.', 'error');
                document.getElementById('inv-contact-input')?.focus();
                return;
            }
            state.invoiceContacts[inv.invoice_code] = proofContact;
            state.activeCustomerInvoice = verified;
            inv = verified;
        } catch (verifyCatch) {
            console.error('Verifikasi kontak tagihan error:', verifyCatch);
            showToast('Tidak bisa memeriksa kontak tagihan. Coba lagi ya.', 'error');
            return;
        }
    }

    const btn = document.getElementById('submit-proof-btn');
    btn.disabled = true;
    btn.innerHTML = '<span>Mengunggah Bukti...</span>';

    try {
        if (!isPoDp) {
            const { error: optionErr } = await sb.rpc('set_customer_delivery_option', {
                p_code: inv.invoice_code,
                p_option: deliveryOption,
                p_contact: proofContact || null
            });
            if (optionErr) throw optionErr;
        }

        if (state.selectedProofFile) warnIfPhotoHasGps(state.selectedProofFile);
        const compressedBlob = await compressImageToBlob(state.selectedProofFile);

        // Sidik jari file (SHA-256) supaya admin bisa melihat kalau gambar bukti yang sama
        // dipakai di dua tagihan berbeda. Kegagalan hitung hash tidak menggagalkan unggahan.
        let proofHash = '';
        try {
            const digest = await crypto.subtle.digest('SHA-256', await compressedBlob.arrayBuffer());
            proofHash = Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, '0')).join('');
        } catch (hashErr) {
            console.warn('Gagal menghitung sidik jari bukti:', hashErr?.message || hashErr);
        }
        // Nama file UUID: tidak bisa ditebak dari kode tagihan, dan policy storage
        // di database hanya menerima pola ini.
        const uniqueName = (crypto.randomUUID && crypto.randomUUID()) || Array.from(
            crypto.getRandomValues(new Uint8Array(16)),
            b => b.toString(16).padStart(2, '0')
        ).join('');
        const filePath = `proofs/${uniqueName}.jpg`;
        // Bukti sebelumnya (kalau ada) dihapus SETELAH bukti baru tersimpan, supaya
        // evidence tidak hilang kalau unggahan baru ternyata gagal.
        const isLegacyProof = !inv.proof_path && Boolean(inv.proof_url);
        const previousProofPath = inv.proof_path || getStoragePathFromPublicUrl(inv.proof_url);

        const { error: uploadErr } = await sb.storage
            .from(PROOF_BUCKET)
            .upload(filePath, compressedBlob, { contentType: 'image/jpeg', upsert: false });

        if (uploadErr) throw uploadErr;

        const senderNote = document.getElementById('proof-sender-note').value.trim();

        // Yang dikirim ke server adalah path relatif di bucket privat, bukan URL publik.
        const { error: rpcErr } = await sb.rpc('submit_customer_payment_proof', {
            p_code: inv.invoice_code,
            p_proof_url: filePath,
            p_proof_note: senderNote,
            // Waktu bayar sekarang diisi jam server (kolom paid_at_server);
            // parameter ini dipertahankan hanya agar tanda tangan fungsi tidak berubah.
            p_paid_at: null,
            // Sidik jari dikirim bersama buktinya, jadi tidak bisa diubah orang lain
            // yang hanya tahu kode tagihan.
            p_hash: proofHash || null,
            p_contact: proofContact || null
        });

        if (rpcErr) throw rpcErr;
        if (window.piqTrack) window.piqTrack('proof_uploaded', inv.product_id ? { product_id: String(inv.product_id).slice(0, 40) } : {});

        // Hapus file bukti lama: best effort, kegagalan tidak boleh menggagalkan proses.
        if (previousProofPath && previousProofPath !== filePath) {
            const oldBucket = isLegacyProof ? STORAGE_BUCKET : PROOF_BUCKET;
            const { error: removeErr } = await sb.storage.from(oldBucket).remove([previousProofPath]);
            if (removeErr) console.warn('Bukti lama gagal dihapus:', removeErr.message);
        }

        showToast('Bukti pembayaran berhasil dikirim! Menunggu konfirmasi admin.');
        state.formInvoiceKey = null;
        await lookupInvoiceByCode(inv.invoice_code);
        if (state.user) await fetchAllData();
    } catch (err) {
        console.error('Upload proof error:', err);
        showToast(err?.message || 'Gagal mengunggah bukti pembayaran.', 'error');
    } finally {
        btn.disabled = false;
        btn.innerHTML = '<i data-lucide="send" class="w-4 h-4"></i><span>Kirim Bukti Pembayaran</span>';
        lucide.createIcons();
    }
}

// ==================== ADMIN AUTH & BATCH CRUD ====================
// ==================== AKUN CUSTOMER ====================
function openCustomerAuth(mode = 'login') {
    setCustomerAuthMode(mode);
    // Modal baru dibuka: email tiap tab mulai dari kosong lagi.
    state.authEmail = { login: '', register: '' };
    const form = document.getElementById('customer-auth-form');
    if (form) form.reset();
    document.getElementById('customer-auth-error').classList.add('hidden');
    openModal('customer-auth-modal');
}

function setCustomerAuthMode(mode) {
    const nextMode = mode === 'register' ? 'register' : 'login';
    const emailInput = document.getElementById('customer-email-input');

    // Email tiap tab disimpan sendiri: pindah Masuk <-> Daftar tidak menghapus
    // isian yang sudah diketik di tab lain.
    if (emailInput && state.authMode !== nextMode) {
        state.authEmail[state.authMode] = emailInput.value;
        emailInput.value = state.authEmail[nextMode] || '';
    }

    state.authMode = nextMode;
    const isRegister = state.authMode === 'register';

    document.getElementById('customer-auth-title').textContent = isRegister ? 'Daftar Akun Customer' : 'Masuk Akun Customer';
    document.getElementById('customer-auth-subtitle').textContent = isRegister
        ? 'Gratis, pesananmu otomatis tersimpan'
        : 'Pantau semua pesananmu di satu tempat';
    document.getElementById('customer-name-wrap').classList.toggle('hidden', !isRegister);
    document.getElementById('customer-line-wrap').classList.toggle('hidden', !isRegister);
    // Nama panggilan boleh kosong asalkan ID LINE diisi (dicek saat submit).
    document.getElementById('customer-name-input').required = false;

    // Saat daftar, password diisi dua kali dan tautan lupa password disembunyikan.
    document.getElementById('customer-password-confirm-wrap').classList.toggle('hidden', !isRegister);
    document.getElementById('customer-forgot-btn').classList.toggle('hidden', isRegister);
    document.getElementById('customer-password-input').setAttribute('autocomplete', isRegister ? 'new-password' : 'current-password');
    document.getElementById('customer-auth-submit').textContent = isRegister ? 'Daftar Sekarang' : 'Masuk';
    document.getElementById('customer-auth-error').classList.add('hidden');

    const activeClass = 'flex-1 py-2 rounded-xl text-xs font-extrabold bg-white text-slate-800 shadow-sm transition';
    const idleClass = 'flex-1 py-2 rounded-xl text-xs font-bold text-slate-500 hover:text-slate-700 transition';
    document.getElementById('customer-tab-login').className = isRegister ? idleClass : activeClass;
    document.getElementById('customer-tab-register').className = isRegister ? activeClass : idleClass;
}

function authErrorMessage(error) {
    const msg = String(error?.message || '');
    const code = String(error?.code || '');
    if (code === 'invalid_credentials' || /invalid login credentials/i.test(msg)) return 'Email atau password salah.';
    if (code === 'email_not_confirmed' || /not confirmed/i.test(msg)) return 'Email belum dikonfirmasi. Buka link konfirmasi di inbox/spam kamu dulu ya.';
    if (code === 'user_already_exists' || /already registered|already been registered/i.test(msg)) return 'Email ini sudah terdaftar. Coba masuk saja.';
    if (code === 'weak_password' || /password should be at least/i.test(msg)) return 'Password minimal 10 karakter.';
    if (/rate limit|too many/i.test(msg)) return 'Terlalu banyak percobaan. Tunggu sebentar lalu coba lagi.';
    return msg || 'Gagal memproses akun. Coba lagi ya.';
}

function showCustomerAuthError(message) {
    const box = document.getElementById('customer-auth-error');
    if (!box) return;
    box.textContent = message;
    box.classList.remove('hidden');
}

async function handleCustomerAuth(e) {
    e.preventDefault();
    if (!sb) return;

    const isRegister = state.authMode === 'register';
    const name = document.getElementById('customer-name-input').value.trim();
    const lineId = (document.getElementById('customer-line-input')?.value || '').trim();
    const email = document.getElementById('customer-email-input').value.trim();
    const password = document.getElementById('customer-password-input').value;
    const passwordConfirm = document.getElementById('customer-password-confirm-input').value;
    const btn = document.getElementById('customer-auth-submit');

    btn.disabled = true;
    btn.textContent = isRegister ? 'Mendaftarkan...' : 'Memeriksa...';
    document.getElementById('customer-auth-error').classList.add('hidden');

    try {
        if (isRegister) {
            // ID LINE wajib diisi: dipakai admin untuk menghubungi customer dan
            // jadi nama panggilan kalau kolom nama panggilan dikosongkan
            // (tanda @ di depan dibuang).
            if (!lineId) throw new Error('ID LINE wajib diisi.');
            const nickname = name || lineId.replace(/^@+/, '').trim();
            if (!nickname) throw new Error('Isi nama panggilan atau ID LINE dulu ya.');
            if (password.length < 10) throw new Error('Password minimal 10 karakter.');
            if (password !== passwordConfirm) throw new Error('Password dan ulangi password tidak sama.');

            const { data, error } = await sb.auth.signUp({
                email,
                password,
                options: { data: { full_name: nickname, line_id: lineId } }
            });
            if (error) throw error;

            // Kalau Supabase meminta konfirmasi email, sesi belum dibuat.
            if (!data?.session) {
                closeModal('customer-auth-modal');
                setCustomerAuthMode('login');
                showToast('Akun dibuat! Cek inbox/spam untuk link konfirmasi, lalu masuk.');
                return;
            }
        } else {
            const { data, error } = await sb.auth.signInWithPassword({ email, password });
            if (error) {
                logLoginFailure(email, 'Login customer gagal');
                throw error;
            }
            clearRecoveryFlag();
            // Tampilkan nama akun di header langsung saat itu juga, tanpa menunggu
            // pemeriksaan admin dan data akun selesai dimuat dari server.
            if (data?.user && !state.customer) {
                state.customer = makeCustomerState(data.user);
                renderAccountUI();
            }
        }

        closeModal('customer-auth-modal');
        showToast(isRegister ? 'Akun berhasil dibuat. Selamat belanja! ✨' : 'Berhasil masuk. Selamat belanja! ✨');
    } catch (err) {
        showCustomerAuthError(err?.message && !err?.code ? err.message : authErrorMessage(err));
    } finally {
        btn.disabled = false;
        btn.textContent = state.authMode === 'register' ? 'Daftar Sekarang' : 'Masuk';
    }
}

async function logoutCustomer() {
    if (!sb) return;
    await sb.auth.signOut();
    state.customer = null;
    state.myInvoices = [];
    state.customerNotifications = [];
    renderAccountUI();
    renderCustomerNotifications();
    showToast('Berhasil keluar dari akun customer.');
    switchPage('home');
}

function handleAccountClick() {
    if (state.customer) switchPage('orders');
    else openCustomerAuth('login');
}

// ==================== LUPA / GANTI PASSWORD ====================
// Penanda bahwa reset password diminta dari perangkat ini. Umurnya satu jam,
// jadi permintaan lama tidak ikut memicu form password baru.
const RECOVERY_FLAG = 'piciquw-recovery-pending';
const RECOVERY_FLAG_MAX_AGE = 60 * 60 * 1000;

function rememberRecoveryRequest() {
    try { sessionStorage.setItem(RECOVERY_FLAG, String(Date.now())); } catch (err) { /* mode privat */ }
}

function clearRecoveryFlag() {
    try { sessionStorage.removeItem(RECOVERY_FLAG); } catch (err) { /* mode privat */ }
}

// Membaca tanda tautan reset di URL: type=recovery dengan token_hash (template
// baru), atau code PKCE dari template bawaan.
function readRecoveryLinkParams() {
    const params = new URLSearchParams(window.location.search || '');
    const hash = new URLSearchParams(String(window.location.hash || '').replace(/^#/, ''));
    const type = params.get('type') || hash.get('type') || '';
    const tokenHash = params.get('token_hash') || hash.get('token_hash') || '';
    const hasCode = Boolean(params.get('code') || hash.get('access_token'));
    const linkType = type === 'recovery' || type === 'invite' ? type : '';

    let requested = 0;
    try { requested = Number(sessionStorage.getItem(RECOVERY_FLAG)) || 0; } catch (err) { /* mode privat */ }
    const fresh = requested > 0 && Date.now() - requested < RECOVERY_FLAG_MAX_AGE;

    return {
        type: linkType,
        tokenHash: linkType ? tokenHash : '',
        // type=recovery / type=invite dari email, atau kode balik setelah reset
        // password diminta di perangkat ini.
        fromLink: Boolean(linkType) || (fresh && hasCode),
        failed: false
    };
}

// Buang parameter tautan sekali pakai dari address bar supaya reload tidak
// memunculkan pesan kedaluwarsa.
function stripAuthParams() {
    if (!window.history || !window.history.replaceState) return;
    const url = new URL(window.location.href);
    ['code', 'token_hash', 'type', 'error', 'error_code', 'error_description'].forEach(key => url.searchParams.delete(key));
    window.history.replaceState({}, document.title, url.pathname + url.search + url.hash);
}

let recoveryLinkOpened = false;

function completeRecoveryRedirect() {
    if (recoveryLinkOpened) return;
    recoveryLinkOpened = true;
    clearRecoveryFlag();
    stripAuthParams();
    openPasswordResetModal();
}

function showRecoveryLinkProblem(isInvite) {
    clearRecoveryFlag();
    stripAuthParams();
    openCustomerAuth('login');
    showCustomerAuthError(isInvite
        ? 'Link undangan admin sudah dipakai atau kedaluwarsa. Minta owner mengirim undangan baru.'
        : 'Link reset password sudah dipakai atau kedaluwarsa. Klik "Lupa password?" untuk minta link baru.');
}

// Ganti password untuk customer yang sudah masuk, tanpa lewat email.
function openChangePasswordModal() {
    if (state.customer?.is_line) {
        showToast('Akun ini masuk lewat LINE, jadi tidak memakai password.', 'error');
        return;
    }
    document.getElementById('change-password-form')?.reset();
    document.getElementById('change-password-error')?.classList.add('hidden');
    openModal('change-password-modal');
}

async function handleChangePassword(e) {
    e.preventDefault();
    if (!sb) return;

    const password = document.getElementById('change-password-input').value;
    const confirm = document.getElementById('change-password-confirm').value;
    const box = document.getElementById('change-password-error');
    const show = (message) => {
        if (!box) return;
        box.textContent = message;
        box.classList.remove('hidden');
    };

    if (box) box.classList.add('hidden');
    if (password.length < 10) return show('Password baru minimal 10 karakter.');
    if (password !== confirm) return show('Ulangi password belum sama dengan password baru.');

    try {
        const { error } = await sb.auth.updateUser({ password });
        if (error) throw error;
        closeModal('change-password-modal');
        showToast('Password berhasil diganti. Pakai password baru saat masuk berikutnya.');
    } catch (err) {
        console.error('Ganti password error:', err);
        const message = String(err?.message || '');
        if (/different from the old password|same as the old/i.test(message)) {
            show('Password baru masih sama dengan password lama. Pakai password lain.');
        } else if (/weak|pwned|leaked|breach/i.test(message)) {
            show('Password ini terlalu lemah atau pernah bocor. Pakai password lain.');
        } else {
            show(authErrorMessage(err));
        }
    }
}

async function handleForgotPassword() {
    if (!sb) return;

    const email = document.getElementById('customer-email-input')?.value.trim() || '';
    if (!email) {
        showCustomerAuthError('Isi email akunmu dulu, lalu klik "Lupa password?" lagi.');
        document.getElementById('customer-email-input')?.focus();
        return;
    }

    // Pesan selalu sama, baik email terdaftar maupun tidak, supaya tidak ada yang
    // bisa menebak email mana yang punya akun.
    const uniformMessage = 'Kalau email itu terdaftar, link reset password sudah dikirim. Cek inbox dan folder spam ya.';
    document.getElementById('customer-auth-error')?.classList.add('hidden');
    rememberRecoveryRequest();

    try {
        const { error } = await sb.auth.resetPasswordForEmail(email, { redirectTo: authRedirectUrl() });
        if (error && /rate limit|too many|after \d+ seconds/i.test(String(error.message || ''))) {
            showCustomerAuthError('Terlalu banyak permintaan reset. Coba lagi beberapa menit lagi.');
            return;
        }
        if (error) console.warn('Reset password:', error.message);
        showToast(uniformMessage);
    } catch (err) {
        console.warn('Reset password gagal:', err?.message || err);
        showToast(uniformMessage);
    }
}

function showPasswordResetError(message) {
    const box = document.getElementById('reset-password-error');
    if (!box) return;
    box.textContent = message;
    box.classList.remove('hidden');
}

function openPasswordResetModal() {
    const form = document.getElementById('password-reset-form');
    if (form) form.reset();
    document.getElementById('reset-password-error')?.classList.add('hidden');
    openModal('password-reset-modal');
}

async function handlePasswordReset(e) {
    e.preventDefault();
    if (!sb) return;

    const password = document.getElementById('reset-password-input').value;
    const confirm = document.getElementById('reset-password-confirm').value;
    const btn = document.getElementById('reset-password-submit');

    if (password.length < 10) {
        showPasswordResetError('Password minimal 10 karakter.');
        return;
    }
    if (password !== confirm) {
        showPasswordResetError('Konfirmasi password belum sama.');
        return;
    }

    btn.disabled = true;
    btn.textContent = 'Menyimpan...';
    document.getElementById('reset-password-error').classList.add('hidden');

    try {
        const { error } = await sb.auth.updateUser({ password });
        if (error) throw error;
        closeModal('password-reset-modal');
        showToast('Password baru tersimpan. Kamu sudah masuk.');
    } catch (err) {
        console.error('Simpan password baru error:', err);
        showPasswordResetError(authErrorMessage(err));
    } finally {
        btn.disabled = false;
        btn.textContent = 'Simpan Password Baru';
    }
}

// ==================== PESANAN SAYA (CUSTOMER) ====================
// Empat tab di halaman Profil Saya: riwayat, alamat, wishlist, barang ditimbun.
function switchProfileTab(tab) {
    const target = ['orders', 'address', 'wishlist', 'stockpile', 'jastip', 'refund', 'help'].includes(tab) ? tab : 'orders';
    document.querySelectorAll('[data-profile-tab]').forEach(btn => {
        const active = btn.dataset.profileTab === target;
        btn.classList.toggle('is-on', active);
        btn.setAttribute('aria-selected', active ? 'true' : 'false');
    });
    document.querySelectorAll('[data-profile-panel]').forEach(panel => {
        panel.classList.toggle('hidden', panel.dataset.profilePanel !== target);
    });
    if (target === 'address') renderProfileAddress();
    if (target === 'wishlist') renderProfileWishlist();
    if (target === 'stockpile') renderProfileStockpile();
    if (target === 'jastip') {
        renderProfileJastip();
        startJastipProfilePolling();
    } else {
        stopJastipProfilePolling();
    }
    if (target === 'refund') renderProfileRefunds();
    if (target === 'help') renderMyTickets();
}

// ==================== TAB TITIP CARI ====================
// Permintaan titip cari milik customer yang login. Status diubah admin, jadi
// halaman ini hanya membaca. Keterangan tiap status dipakai juga di form kirim.
const JASTIP_STATUS = {
    baru: {
        label: 'Menunggu dicek',
        badge: 'bg-amber-50 text-amber-800 border-amber-200',
        note: 'Admin sedang cek harga dan ketersediaan barangnya.'
    },
    ditawar: {
        label: 'Penawaran dikirim',
        badge: 'bg-lilac-50 text-lilac-700 border-lilac-200',
        note: 'Admin sudah mengirim harga dan ongkir. Buka chat di kartu ini untuk balas atau tanya.'
    },
    diterima: {
        label: 'Deal, diproses',
        badge: 'bg-emerald-50 text-emerald-700 border-emerald-200',
        note: 'Barang sedang dibeli dan disiapkan admin.'
    },
    ditolak: {
        label: 'Tidak bisa dilanjut',
        badge: 'bg-rose-50 text-rose-700 border-rose-200',
        note: 'Barang tidak tersedia atau di luar budget. Tanya admin untuk pilihan lain.'
    }
};

function openJastipTab() {
    switchPage('po');
    switchPoTab('jastip');
}

// Form titip cari hanya terbuka untuk akun yang sudah masuk. Nama dan kontak
// diisi dari profil supaya customer tidak mengetik ulang.
// Sesi customer disimpan di state.customer, sesi admin di state.user. Keduanya
// sudah punya akun, jadi form titip cari terbuka untuk dua-duanya.
function currentAccountId() {
    return state.customer?.id || state.user?.id || null;
}

function syncJastipFormState() {
    const gate = document.getElementById('jastip-login-gate');
    const form = document.getElementById('jastip-form');
    if (!gate || !form) return;

    const loggedIn = Boolean(currentAccountId());
    gate.classList.toggle('hidden', loggedIn);
    form.classList.toggle('hidden', !loggedIn);
    if (!loggedIn) return;

    const nameInput = document.getElementById('jastip-customer');
    const contactInput = document.getElementById('jastip-contact');
    if (nameInput && !nameInput.value) {
        nameInput.value = state.profile?.full_name || state.customer?.name || '';
    }
    if (contactInput && !contactInput.value) {
        contactInput.value = state.profile?.contact || '';
    }
}

async function fetchMyJastip() {
    const accountId = currentAccountId();
    if (!sb || !accountId) return [];
    const { data, error } = await sb.from('jastip_requests')
        .select('id, customer_name, item_name, item_url, marketplace, budget, status, condition_note, created_at, status_updated_at')
        .eq('user_id', accountId)
        .order('created_at', { ascending: false })
        .limit(30);
    if (error) throw error;
    return data || [];
}

function jastipDateText(value) {
    if (!value) return '';
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return '';
    return date.toLocaleDateString('id-ID', { day: 'numeric', month: 'short', year: 'numeric' });
}

async function fetchJastipUnreadCounts(requestIds, role) {
    if (!sb || !requestIds || requestIds.length === 0) return {};
    const isAdmin = role === 'admin';
    const readColumn = isAdmin ? 'read_by_admin' : 'read_by_customer';
    const fromRole = isAdmin ? 'customer' : 'admin';
    const { data, error } = await sb.from('jastip_messages')
        .select('request_id')
        .in('request_id', requestIds)
        .eq('sender_role', fromRole)
        .eq(readColumn, false)
        .limit(1000);
    if (error) throw error;
    const counts = {};
    (data || []).forEach((row) => {
        counts[row.request_id] = (Number(counts[row.request_id]) || 0) + 1;
    });
    return counts;
}

async function renderProfileJastip(options = {}) {
    const silent = Boolean(options.silent);
    const list = document.getElementById('profile-jastip-list');
    const empty = document.getElementById('profile-jastip-empty');
    const loading = document.getElementById('profile-jastip-loading');
    const errorBox = document.getElementById('profile-jastip-error');
    if (!list || !empty) return;

    if (!sb || !currentAccountId()) {
        list.classList.add('hidden');
        list.innerHTML = '';
        empty.classList.remove('hidden');
        loading?.classList.add('hidden');
        errorBox?.classList.add('hidden');
        return;
    }

    if (!silent) {
        loading?.classList.remove('hidden');
        errorBox?.classList.add('hidden');
        empty.classList.add('hidden');
        list.classList.add('hidden');
    }

    try {
        const rows = await fetchMyJastip();
        let unreadMap = {};
        try {
            unreadMap = await fetchJastipUnreadCounts(rows.map(row => row.id), 'customer');
        } catch (chatErr) {
            console.warn('Gagal memuat jumlah chat belum dibaca:', chatErr?.message || chatErr);
        }

        loading?.classList.add('hidden');
        errorBox?.classList.add('hidden');
        empty.classList.toggle('hidden', rows.length > 0);
        list.classList.toggle('hidden', rows.length === 0);

        list.innerHTML = rows.map(row => {
            const info = JASTIP_STATUS[row.status] || JASTIP_STATUS.baru;
            const title = row.item_name || row.marketplace || 'Titip cari';
            const meta = [row.marketplace, row.budget ? `budget ${formatRupiah(row.budget)}` : '', jastipDateText(row.created_at)]
                .filter(Boolean)
                .join(' · ');
            const itemUrl = safeHttpUrl(row.item_url || '');
            const updated = jastipDateText(row.status_updated_at);
            const unread = Number(unreadMap[row.id]) || 0;
            const chatArgs = encodeURIComponent(JSON.stringify([row.id, 'customer', title, meta]));

            return `
                <div class="rounded-2xl bg-white border border-slate-200 p-3.5 space-y-2">
                    <div class="flex items-start justify-between gap-2">
                        <p class="text-xs font-extrabold text-slate-800 min-w-0">${escapeHtml(title)}</p>
                        <span class="shrink-0 px-2.5 py-0.5 rounded-full border text-[10px] font-extrabold ${info.badge}">${escapeHtml(info.label)}</span>
                    </div>
                    <p class="text-[11px] font-semibold text-slate-500">${escapeHtml(meta)}</p>
                    <p class="text-[11px] text-slate-600 leading-relaxed">${escapeHtml(info.note)}</p>
                    ${row.condition_note ? `<p class="text-[11px] text-slate-400 leading-relaxed">Catatanmu: ${escapeHtml(row.condition_note)}</p>` : ''}
                    <div class="flex flex-wrap items-center gap-2 pt-0.5">
                        <button type="button" data-act="openJastipChat" data-act-args="${chatArgs}" class="inline-flex items-center gap-1.5 min-h-[44px] px-3.5 py-2 rounded-xl bg-lilac-600 hover:bg-lilac-700 text-white text-[11px] font-extrabold transition">
                            <i data-lucide="message-circle" class="w-3.5 h-3.5" aria-hidden="true"></i>
                            <span>Chat admin</span>
                            ${unread > 0 ? `<span class="px-1.5 py-0.5 rounded-full bg-white text-lilac-800 text-[10px] font-black">${unread} baru</span>` : ''}
                        </button>
                        ${itemUrl ? `<a href="${escapeHtml(itemUrl)}" target="_blank" rel="noopener noreferrer" class="px-2.5 py-1.5 rounded-lg bg-slate-100 border border-slate-200 text-[10px] font-extrabold text-slate-600">Lihat barang</a>` : ''}
                        ${updated ? `<span class="text-[10px] font-semibold text-slate-400">Diperbarui ${escapeHtml(updated)}</span>` : ''}
                    </div>
                </div>`;
        }).join('');

        if (window.lucide) lucide.createIcons();
    } catch (err) {
        console.warn('Gagal memuat titip cari customer:', err?.message || err);
        if (!silent) {
            loading?.classList.add('hidden');
            errorBox?.classList.remove('hidden');
        }
    }
}

// ==================== CHAT TITIP CARI ====================
// Satu percakapan per permintaan titip cari. Dipakai customer dan admin lewat
// modal yang sama. Pesan diambil ulang tiap 15 detik selama modal terbuka.
let jastipChat = { requestId: null, role: 'customer', timer: null, refreshTimer: null };
let jastipProfilePoll = null;

function isJastipChatOpen() {
    const modal = document.getElementById('jastip-chat-modal');
    return Boolean(modal && !modal.classList.contains('hidden'));
}

function isProfileJastipVisible() {
    const page = document.getElementById('page-orders');
    const panel = document.querySelector('[data-profile-panel="jastip"]');
    return Boolean(page && !page.classList.contains('hidden') && panel && !panel.classList.contains('hidden'));
}

function startJastipProfilePolling() {
    if (jastipProfilePoll) return;
    jastipProfilePoll = setInterval(() => {
        if (!currentAccountId() || !isProfileJastipVisible() || isJastipChatOpen()) return;
        renderProfileJastip({ silent: true });
    }, 20000);
}

function stopJastipProfilePolling() {
    if (jastipProfilePoll) clearInterval(jastipProfilePoll);
    jastipProfilePoll = null;
}

function stopJastipChatPolling() {
    if (jastipChat.timer) clearInterval(jastipChat.timer);
    jastipChat.timer = null;
}

function refreshJastipListsSoon() {
    if (jastipChat.refreshTimer) return;
    jastipChat.refreshTimer = setTimeout(() => {
        jastipChat.refreshTimer = null;
        if (jastipChat.role === 'admin' && typeof window.renderPoAdmin === 'function') {
            Promise.resolve(window.renderPoAdmin()).catch(() => {});
        } else if (isProfileJastipVisible()) {
            renderProfileJastip({ silent: true });
        }
    }, 400);
}

async function fetchJastipMessages(requestId) {
    const { data, error } = await sb.from('jastip_messages')
        .select('id, request_id, sender_role, sender_name, body, read_by_customer, read_by_admin, created_at')
        .eq('request_id', requestId)
        .order('created_at', { ascending: true })
        .limit(200);
    if (error) throw error;
    return data || [];
}

function renderJastipChatMessages(messages) {
    const list = document.getElementById('jastip-chat-messages');
    if (!list) return;

    if (!messages || messages.length === 0) {
        list.innerHTML = '<div class="text-center py-8 px-4 space-y-1"><p class="text-xs font-extrabold text-slate-700">Belum ada pesan</p><p class="text-[11px] font-semibold text-slate-500 leading-relaxed">Tulis pertanyaan soal barang ini. Admin membalas di percakapan yang sama.</p></div>';
        return;
    }

    list.innerHTML = messages.map((message) => {
        const mine = message.sender_role === jastipChat.role;
        const sender = message.sender_role === 'admin' ? 'Admin' : (message.sender_name || 'Customer');
        const when = formatTimestampOrRaw(message.created_at, '');
        const bubble = mine
            ? 'bg-lilac-600 text-white rounded-br-md'
            : 'bg-white border border-slate-200 text-slate-700 rounded-bl-md';
        const meta = mine ? 'text-white' : 'text-slate-500';
        return `<div class="flex ${mine ? 'justify-end' : 'justify-start'}">
            <div class="max-w-[85%] rounded-2xl px-3 py-2 space-y-1 ${bubble}">
                <p class="text-[10px] font-bold ${meta}">${escapeHtml(sender)}${when ? ` · ${escapeHtml(when)}` : ''}</p>
                <p class="text-xs font-medium leading-relaxed whitespace-pre-line break-words">${escapeHtml(message.body)}</p>
            </div>
        </div>`;
    }).join('');

    list.scrollTop = list.scrollHeight;
}

async function loadJastipChatMessages(options = {}) {
    const markRead = options.markRead !== false;
    const silent = Boolean(options.silent);
    const requestId = jastipChat.requestId;
    if (!sb || !requestId || !isJastipChatOpen()) return;

    const list = document.getElementById('jastip-chat-messages');
    if (!list) return;
    if (!silent) list.innerHTML = '<p class="text-center text-xs font-semibold text-slate-500 py-8">Memuat pesan...</p>';

    try {
        const messages = await fetchJastipMessages(requestId);
        if (jastipChat.requestId !== requestId || !isJastipChatOpen()) return;
        renderJastipChatMessages(messages);

        const readColumn = jastipChat.role === 'admin' ? 'read_by_admin' : 'read_by_customer';
        const unreadFromOther = messages.some((message) => message.sender_role !== jastipChat.role && message[readColumn] === false);
        if (markRead && unreadFromOther) {
            const { error } = await sb.rpc('jastip_mark_messages_read', { p_request_id: requestId });
            if (error) {
                console.warn('Gagal menandai chat titip cari sudah dibaca:', error.message);
            } else {
                refreshJastipListsSoon();
            }
        }
    } catch (err) {
        console.warn('Gagal memuat chat titip cari:', err?.message || err);
        if (!silent) {
            list.innerHTML = '<div class="text-center py-8 px-4 space-y-1"><p class="text-xs font-extrabold text-rose-600">Chat belum bisa dimuat</p><p class="text-[11px] font-semibold text-slate-500 leading-relaxed">Coba lagi beberapa saat. Kalau masih gagal, minta admin memeriksa pembaruan database chat.</p></div>';
        }
    }
}

function openJastipChat(requestId, role, title, subtitle) {
    if (!requestId || !sb) return;
    stopJastipChatPolling();
    jastipChat.requestId = requestId;
    jastipChat.role = role === 'admin' ? 'admin' : 'customer';

    const titleEl = document.getElementById('jastip-chat-title');
    const subtitleEl = document.getElementById('jastip-chat-subtitle');
    const input = document.getElementById('jastip-chat-input');
    if (titleEl) titleEl.textContent = title || 'Chat Titip Cari';
    if (subtitleEl) subtitleEl.textContent = subtitle || (jastipChat.role === 'admin' ? 'Balasan untuk customer' : 'Chat dengan admin PICIQUW');
    if (input) {
        input.value = '';
        input.placeholder = jastipChat.role === 'admin' ? 'Tulis balasan untuk customer...' : 'Tulis pesan untuk admin...';
    }

    openModal('jastip-chat-modal');
    if (input) {
        try { input.focus({ preventScroll: true }); } catch (err) { input.focus(); }
    }
    loadJastipChatMessages({ markRead: true, silent: false });

    jastipChat.timer = setInterval(() => {
        if (!isJastipChatOpen()) {
            stopJastipChatPolling();
            return;
        }
        loadJastipChatMessages({ markRead: true, silent: true });
    }, 15000);
}

async function sendJastipChatMessage(event) {
    if (event && typeof event.preventDefault === 'function') event.preventDefault();
    const requestId = jastipChat.requestId;
    const input = document.getElementById('jastip-chat-input');
    const body = (input?.value || '').trim();
    if (!sb || !requestId) return;
    if (!body) {
        showToast('Tulis pesan dulu ya.', 'error');
        return;
    }

    try {
        const { error } = await sb.rpc('jastip_send_message', { p_request_id: requestId, p_body: body });
        if (error) throw error;
        if (input) input.value = '';
        await loadJastipChatMessages({ markRead: true, silent: true });
        refreshJastipListsSoon();
    } catch (err) {
        console.warn('Gagal mengirim pesan titip cari:', err?.message || err);
        showToast(err?.message || 'Gagal mengirim pesan.', 'error');
    }
}

// ==================== TAB BARANG DITIMBUN ====================
// Barang yang sudah Lunas dengan opsi Ditimbun disimpan admin, lalu bisa
// digabung jadi satu pengiriman packing Shopee.
let stockpileSelected = [];

function stockpileItems() {
    return (state.myInvoices || []).filter(inv =>
        inv.delivery_option === 'ditimbun' && inv.status === 'Lunas' && !inv.cancelled_at
    );
}

function stockpileDays(inv) {
    const start = inv.lunas_at || inv.created_at;
    if (!start) return 0;
    return Math.max(0, Math.floor((serverNow() - new Date(start).getTime()) / DAY_IN_MS));
}

// Berat hanya ditampilkan kalau admin sudah menimbang. Angka karangan tidak dipakai.
function stockpileWeightText(items) {
    const known = items.reduce((sum, inv) => sum + (Number(inv.weight_grams) || 0), 0);
    const missing = items.some(inv => !Number(inv.weight_grams));
    if (known <= 0) return 'belum ditimbang admin';
    return `${known.toLocaleString('id-ID')} gram${missing ? ' (sebagian belum ditimbang)' : ''}`;
}

function renderProfileStockpile() {
    const list = document.getElementById('stockpile-list');
    const empty = document.getElementById('stockpile-empty');
    const summary = document.getElementById('stockpile-summary');
    const actions = document.getElementById('stockpile-actions');
    const label = document.getElementById('stockpile-selected-label');
    if (!list || !empty || !summary || !actions || !label) return;

    const items = stockpileItems();
    stockpileSelected = stockpileSelected.filter(code => items.some(inv => inv.invoice_code === code));

    empty.classList.toggle('hidden', items.length > 0);
    list.classList.toggle('hidden', items.length === 0);

    const oldest = items.reduce((max, inv) => Math.max(max, stockpileDays(inv)), 0);
    summary.textContent = items.length
        ? `${items.length} barang tersimpan. Paling lama ${oldest} hari. Total berat ${stockpileWeightText(items)}.`
        : 'Belum ada barang yang ditimbun.';

    list.innerHTML = items.map(inv => {
        const checked = stockpileSelected.includes(inv.invoice_code);
        const weight = Number(inv.weight_grams) || 0;
        const args = encodeURIComponent(JSON.stringify([inv.invoice_code]));
        return `
            <div class="rounded-2xl bg-white border ${checked ? 'border-purple-400 ring-2 ring-purple-100' : 'border-slate-200'} p-3.5">
                <label class="flex items-start gap-3 cursor-pointer">
                    <input type="checkbox"${checked ? ' checked' : ''} data-act="toggleStockpileItem" data-act-on="change" data-act-args="${args}" aria-label="Pilih ${escapeHtml(inv.invoice_code)}" class="mt-0.5 w-5 h-5 accent-purple-600 shrink-0">
                    <span class="min-w-0 flex-1 space-y-1">
                        <span class="block text-xs font-extrabold text-slate-800">${escapeHtml(inv.invoice_code)}</span>
                        <span class="block text-[11px] text-slate-600 leading-relaxed">${escapeHtml(inv.items_desc || 'Barang titipan')}</span>
                        <span class="block text-[11px] font-bold text-purple-700">${stockpileDays(inv)} hari disimpan · ${weight ? `${weight.toLocaleString('id-ID')} gram` : 'belum ditimbang'}</span>
                    </span>
                </label>
            </div>`;
    }).join('');

    actions.classList.toggle('hidden', stockpileSelected.length === 0);
    const picked = items.filter(inv => stockpileSelected.includes(inv.invoice_code));
    label.textContent = `${picked.length} barang dipilih · total berat ${stockpileWeightText(picked)}`;
}

function toggleStockpileItem(code) {
    if (!code) return;
    const index = stockpileSelected.indexOf(code);
    if (index >= 0) stockpileSelected.splice(index, 1);
    else stockpileSelected.push(code);
    renderProfileStockpile();
}

async function requestStockpileMerge() {
    if (!sb || !state.customer) {
        showToast('Masuk ke akun kamu dulu ya.');
        return;
    }
    if (stockpileSelected.length === 0) {
        showToast('Pilih dulu barang yang mau digabung.');
        return;
    }

    const codes = [...stockpileSelected];
    try {
        const { error } = await sb.rpc('request_stockpile_merge', { p_codes: codes });
        if (error) throw error;
        stockpileSelected = [];
        state.myInvoices = await fetchMyInvoices();
        renderProfileStockpile();
        showToast('Permintaan gabung packing terkirim. Admin membuat satu link checkout untuk barang itu.');
    } catch (err) {
        showToast(err?.message || 'Permintaan gagal dikirim. Coba lagi.');
    }
}

// ==================== ALAMAT TERSIMPAN ====================
async function loadSavedAddresses() {
    if (!sb || !state.customer) {
        state.savedAddresses = [];
        renderProfileAddress();
        return;
    }
    try {
        const { data, error } = await sb.from('saved_addresses')
            .select('*')
            .eq('user_id', state.customer.id)
            .order('is_default', { ascending: false })
            .order('created_at', { ascending: false });
        if (error) throw error;
        state.savedAddresses = Array.isArray(data) ? data : [];
    } catch (err) {
        state.savedAddresses = [];
        console.warn('Alamat tersimpan belum bisa dimuat:', err?.message || err);
    }
    renderProfileAddress();
}

function renderProfileAddress() {
    const nameEl = document.getElementById('profile-address-name');
    const detailEl = document.getElementById('profile-address-detail');
    if (nameEl && detailEl) {
        const profile = state.profile || {};
        const name = profile.full_name || state.customer?.name || '';
        const contact = profile.contact ? ` (${profile.contact})` : '';
        nameEl.textContent = name ? `${name}${contact}` : 'Nama belum diisi';
        detailEl.textContent = profile.address || 'Alamat belum diisi. Klik Ubah alamat untuk menambahkan.';
    }

    const list = document.getElementById('profile-saved-addresses');
    if (list) {
        const rows = state.savedAddresses || [];
        list.innerHTML = rows.length === 0
            ? '<p class="text-xs text-slate-400 font-medium">Belum ada alamat tersimpan. Tambahkan lewat form di bawah.</p>'
            : rows.map(addr => `
                <div class="p-3 rounded-2xl border ${addr.is_default ? 'border-purple-300 bg-purple-50/60' : 'border-slate-200 bg-white'} space-y-1.5">
                    <div class="flex flex-wrap items-center justify-between gap-2">
                        <p class="text-xs font-extrabold text-slate-800">${escapeHtml(addr.label || 'Alamat')}${addr.is_default ? ' <span class="ml-1 px-2 py-0.5 rounded-full bg-purple-600 text-white text-[9px] font-extrabold uppercase">Utama</span>' : ''}</p>
                        <div class="flex items-center gap-1.5">
                            ${addr.is_default ? '' : `<button type="button" data-act="setDefaultSavedAddress" data-act-args="${encodeURIComponent(JSON.stringify([addr.id]))}" class="px-2 py-1 rounded-lg bg-white border border-purple-200 text-[10px] font-extrabold text-purple-700">Jadikan utama</button>`}
                            <button type="button" data-act="editSavedAddress" data-act-args="${encodeURIComponent(JSON.stringify([addr.id]))}" class="px-2 py-1 rounded-lg bg-white border border-slate-200 text-[10px] font-extrabold text-slate-600">Edit</button>
                            <button type="button" data-act="deleteSavedAddress" data-act-args="${encodeURIComponent(JSON.stringify([addr.id]))}" class="px-2 py-1 rounded-lg bg-rose-50 border border-rose-200 text-[10px] font-extrabold text-rose-600">Hapus</button>
                        </div>
                    </div>
                    <p class="text-[11px] font-bold text-slate-700">${escapeHtml(addr.recipient_name || '-')} · ${escapeHtml(addr.phone || '-')}</p>
                    <p class="text-[11px] text-slate-500 leading-relaxed whitespace-pre-line">${escapeHtml(addr.address || '-')}</p>
                </div>`).join('');
    }

    fillCheckoutAddressSelect();
}

function fillCheckoutAddressSelect() {
    const wrap = document.getElementById('checkout-saved-address-wrap');
    const select = document.getElementById('checkout-saved-address');
    if (!wrap || !select) return;
    const rows = state.savedAddresses || [];
    wrap.classList.toggle('hidden', rows.length === 0);
    const current = select.value;
    select.innerHTML = '<option value="">Tidak memakai alamat tersimpan</option>' + rows.map(addr =>
        `<option value="${escapeHtml(addr.id)}">${escapeHtml(addr.label || 'Alamat')} · ${escapeHtml(addr.recipient_name || '')} · ${escapeHtml(String(addr.address || '').slice(0, 60))}</option>`
    ).join('');
    if (current && rows.some(addr => String(addr.id) === String(current))) select.value = current;
}

function applySavedAddressToNote(addressId) {
    if (!addressId) return;
    const addr = (state.savedAddresses || []).find(row => String(row.id) === String(addressId));
    if (!addr) return;
    const note = document.getElementById('checkout-note-input');
    if (note) {
        note.value = `Kirim ke: ${addr.recipient_name || ''} (${addr.phone || ''}) - ${addr.address || ''}`.slice(0, 200);
    }
    const nameInput = document.getElementById('checkout-name-input');
    if (nameInput && !nameInput.value.trim() && addr.recipient_name) nameInput.value = addr.recipient_name;
    const contactInput = document.getElementById('checkout-contact-input');
    if (contactInput && !contactInput.value.trim() && addr.phone) contactInput.value = addr.phone;
    showToast('Alamat tersimpan dipakai di catatan pesanan.');
}

function resetAddressForm() {
    ['addr-id-input', 'addr-label-input', 'addr-recipient-input', 'addr-phone-input', 'addr-text-input'].forEach(id => {
        const el = document.getElementById(id);
        if (el) el.value = '';
    });
    const def = document.getElementById('addr-default-input');
    if (def) def.checked = false;
    const title = document.getElementById('addr-form-title');
    if (title) title.textContent = 'Tambah Alamat Baru';
}

function editSavedAddress(id) {
    const addr = (state.savedAddresses || []).find(row => String(row.id) === String(id));
    if (!addr) return;
    const set = (elId, value) => { const el = document.getElementById(elId); if (el) el.value = value || ''; };
    set('addr-id-input', addr.id);
    set('addr-label-input', addr.label || '');
    set('addr-recipient-input', addr.recipient_name || '');
    set('addr-phone-input', addr.phone || '');
    set('addr-text-input', addr.address || '');
    const def = document.getElementById('addr-default-input');
    if (def) def.checked = Boolean(addr.is_default);
    const title = document.getElementById('addr-form-title');
    if (title) title.textContent = 'Edit Alamat';
    document.getElementById('addr-recipient-input')?.focus();
}

async function handleSaveAddress(event) {
    event.preventDefault();
    if (!sb || !state.customer) {
        showToast('Masuk ke akun customer dulu ya.', 'error');
        return;
    }
    const id = (document.getElementById('addr-id-input')?.value || '').trim();
    const payload = {
        user_id: state.customer.id,
        label: (document.getElementById('addr-label-input')?.value || '').trim().slice(0, 30) || 'Rumah',
        recipient_name: (document.getElementById('addr-recipient-input')?.value || '').trim().slice(0, 80),
        phone: (document.getElementById('addr-phone-input')?.value || '').trim().slice(0, 30),
        address: (document.getElementById('addr-text-input')?.value || '').trim().slice(0, 400),
        is_default: Boolean(document.getElementById('addr-default-input')?.checked)
    };
    if (!payload.recipient_name || !payload.phone || !payload.address) {
        showToast('Nama penerima, nomor HP, dan alamat wajib diisi.', 'error');
        return;
    }
    try {
        if (payload.is_default) {
            const clearRes = await sb.from('saved_addresses').update({ is_default: false }).eq('user_id', state.customer.id);
            if (clearRes.error) throw clearRes.error;
        }
        const res = id
            ? await sb.from('saved_addresses').update(payload).eq('id', id).eq('user_id', state.customer.id).select().maybeSingle()
            : await sb.from('saved_addresses').insert([payload]).select().maybeSingle();
        if (res.error) throw res.error;

        await sb.from('profiles').update({ address: payload.address, contact: payload.phone }).eq('user_id', state.customer.id);
        state.profile = { ...(state.profile || {}), address: payload.address, contact: payload.phone };
        if (state.profile?.full_name === undefined && payload.recipient_name) state.profile.full_name = payload.recipient_name;
        resetAddressForm();
        await loadSavedAddresses();
        showToast('Alamat tersimpan.');
    } catch (err) {
        const raw = String(err?.message || '');
        showToast(/saved_addresses|schema cache|does not exist/i.test(raw)
            ? 'Tabel alamat tersimpan belum ada. Jalankan supabase/fitur-operasional-desember.sql di Supabase SQL Editor.'
            : (raw || 'Gagal menyimpan alamat.'), 'error');
    }
}

async function deleteSavedAddress(id) {
    if (!sb || !state.customer) return;
    if (!window.confirm('Hapus alamat tersimpan ini?')) return;
    const { error } = await sb.from('saved_addresses').delete().eq('id', id).eq('user_id', state.customer.id);
    if (error) {
        showToast('Gagal menghapus alamat.', 'error');
        return;
    }
    await loadSavedAddresses();
    showToast('Alamat dihapus.');
}

async function setDefaultSavedAddress(id) {
    if (!sb || !state.customer) return;
    try {
        const clearRes = await sb.from('saved_addresses').update({ is_default: false }).eq('user_id', state.customer.id);
        if (clearRes.error) throw clearRes.error;
        const res = await sb.from('saved_addresses').update({ is_default: true }).eq('id', id).eq('user_id', state.customer.id);
        if (res.error) throw res.error;
        const addr = (state.savedAddresses || []).find(row => String(row.id) === String(id));
        if (addr) {
            await sb.from('profiles').update({ address: addr.address || '', contact: addr.phone || '' }).eq('user_id', state.customer.id);
            state.profile = { ...(state.profile || {}), address: addr.address || '', contact: addr.phone || '' };
        }
        await loadSavedAddresses();
        showToast('Alamat utama diperbarui.');
    } catch (err) {
        showToast(err?.message || 'Gagal menjadikan alamat utama.', 'error');
    }
}

// Tab "Alamat": alamat utama dari profil customer.

// Tab "Wishlist Tersimpan": produk yang disimpan customer.
function renderProfileWishlist() {
    const grid = document.getElementById('profile-wishlist-grid');
    const empty = document.getElementById('profile-wishlist-empty');
    if (!grid || !empty) return;

    const saved = new Set(state.wishlist || []);
    const items = (state.products || []).filter(p => saved.has(p.id) && p.is_active !== false);

    empty.classList.toggle('hidden', items.length > 0);
    grid.classList.toggle('hidden', items.length === 0);
    grid.innerHTML = items.map(product => wishlistRowHtml(product)).join('');
    if (window.lucide) lucide.createIcons();
}

function openEditProfileModal() {
    if (!state.customer) {
        openCustomerAuth('login');
        return;
    }
    fillProfileForm();
    openModal('edit-profile-modal');
}

// Angka ringkas di kartu profil: total pesanan, belum bayar, lunas, wishlist.
function updateProfileStats() {
    const invoices = state.myInvoices || [];
    const count = (status) => invoices.filter(inv => inv.status === status).length;
    const setText = (id, value) => {
        const el = document.getElementById(id);
        if (el) el.textContent = String(value);
    };

    setText('profile-stat-total', invoices.length);
    setText('profile-stat-unpaid', count('Belum Bayar'));
    setText('profile-stat-paid', count('Lunas'));
    setText('profile-stat-wishlist', (state.wishlist || []).length);
}

// Ringkasan singkat pesanan aktif di beranda. Hanya tampil untuk customer
// yang login, dan hilang lagi setelah keluar akun.
function renderHomeActiveOrders() {
    const box = document.getElementById('home-active-orders');
    if (!box) return;

    if (!state.customer) {
        box.classList.add('hidden');
        return;
    }

    const invoices = state.myInvoices || [];
    const aktif = invoices.filter(inv => ['Belum Bayar', 'Menunggu Verifikasi', 'Bukti Ditolak'].includes(inv.status));
    const belumBayar = invoices.filter(inv => inv.status === 'Belum Bayar').length;

    const textEl = document.getElementById('home-active-text');
    const noteEl = document.getElementById('home-active-note');

    if (textEl) {
        textEl.textContent = aktif.length > 0 ? `${aktif.length} pesanan aktif` : 'Tidak ada pesanan aktif';
    }
    if (noteEl) {
        noteEl.textContent = belumBayar > 0
            ? `${belumBayar} menunggu pembayaran`
            : (invoices.length > 0 ? 'Semua tagihan beres, terima kasih' : 'Belum ada pesanan');
    }

    box.classList.remove('hidden');
}

// "Pesan lagi": ambil rincian produk dari pesanan lama, lalu masukkan ke
// keranjang. Pesanan lama tanpa rincian produk diarahkan ke pencarian.
async function repeatOrder(invoiceCode) {
    if (!state.customer) {
        openCustomerAuth('login');
        return;
    }

    const inv = (state.myInvoices || []).find(row => row.invoice_code === invoiceCode);
    if (!inv || !sb) return;

    try {
        const { data, error } = await sb.from('order_items')
            .select('product_id,variant_id,qty')
            .eq('invoice_code', invoiceCode);
        if (error) throw error;

        const items = (data || []).filter(row => row.product_id);

        if (items.length === 0) {
            const keyword = String(inv.items_desc || '').split('\n')[0].trim().slice(0, 40);
            if (keyword) {
                state.marketSearch = keyword.toLowerCase();
                const searchEl = document.getElementById('market-search');
                if (searchEl) searchEl.value = keyword;
            }
            switchPage('market');
            showToast('Rincian produk pesanan ini belum tersimpan. Pencarian marketplace diisi dengan nama barangnya.', 'error');
            return;
        }

        for (const row of items) {
            addToCart(row.product_id, row.variant_id || null, Number(row.qty) || 1);
        }

        if (state.cart.length > 0) openCartModal();
    } catch (err) {
        console.error('Gagal memesan ulang:', err);
        showToast('Gagal memuat rincian pesanan lama. Coba lagi sebentar.', 'error');
    }
}

function renderOrdersPage() {
    const guestEl = document.getElementById('orders-guest');
    const accountEl = document.getElementById('orders-account');
    const listEl = document.getElementById('orders-list');
    const emptyEl = document.getElementById('orders-empty');
    if (!guestEl || !accountEl || !listEl || !emptyEl) return;

    const loggedIn = Boolean(state.customer);
    guestEl.classList.toggle('hidden', loggedIn);
    accountEl.classList.toggle('hidden', !loggedIn);
    document.getElementById('orders-profile')?.classList.toggle('hidden', !loggedIn);
    document.getElementById('orders-tools')?.classList.toggle('hidden', !loggedIn);
    document.getElementById('orders-stats')?.classList.toggle('hidden', !loggedIn);
    document.getElementById('orders-tabs')?.classList.toggle('hidden', !loggedIn);
    document.getElementById('orders-panel-card')?.classList.toggle('hidden', !loggedIn);
    document.getElementById('profile-tickets-card')?.classList.toggle('hidden', !loggedIn);

    if (!loggedIn) {
        listEl.innerHTML = '';
        listEl.classList.add('hidden');
        emptyEl.classList.add('hidden');
        return;
    }

    initPushUi().catch(() => {});
    document.getElementById('orders-name').textContent = state.customer.name || 'Kak';
    document.getElementById('orders-email').textContent = state.customer.email || '';

    fillProfileForm();
    updateProfileStats();
    renderProfileAddress();
    renderProfileWishlist();
    renderProfileRefunds();
    renderMyTickets();

    // Pesanan yang sudah lewat batas bayar langsung dibatalkan di sini.
    sweepExpiredOrders();

    const query = (document.getElementById('orders-search')?.value || '').toLowerCase().trim();
    const tokens = query.split(/\s+/).filter(Boolean);
    const dateFilter = document.getElementById('orders-date')?.value || '';
    const rows = (state.myInvoices || []).filter(inv => {
        const matchStatus = state.orderFilter === 'ALL' || inv.status === state.orderFilter;
        const created = inv.created_at ? new Date(inv.created_at) : null;
        const dateKey = localDateKey(created);
        const matchDate = !dateFilter || dateKey === dateFilter;
        const dateText = created && !Number.isNaN(created.getTime())
            ? `${formatDisplayDateTime(created)} ${dateKey} ${created.toLocaleDateString('id-ID')}`
            : '';
        const haystack = [
            inv.invoice_code,
            inv.items_desc,
            inv.status,
            inv.shipping_status,
            inv.batch_info,
            inv.customer_name,
            inv.tracking_number,
            dateText
        ].join(' ').toLowerCase();
        const matchSearch = tokens.length === 0 || tokens.every(token => haystack.includes(token));
        return matchStatus && matchDate && matchSearch;
    });

    const emptyTitle = emptyEl.querySelector('h3');
    if (emptyTitle) {
        emptyTitle.textContent = (state.orderFilter === 'ALL' && !query && !dateFilter)
            ? 'Belum ada pesanan'
            : 'Tidak ada pesanan yang cocok';
    }

    listEl.classList.toggle('hidden', rows.length === 0);
    emptyEl.classList.toggle('hidden', rows.length > 0);

    const visibleRows = rows.slice(0, state.orderLimit);
    listEl.innerHTML = visibleRows.map(inv => {
        const calc = calculateInvoicePenalty(inv);
        const created = inv.created_at ? new Date(inv.created_at) : null;
        const canCancel = inv.status === 'Belum Bayar' || inv.status === 'Bukti Ditolak';
        const tracking = (inv.tracking_number || '').trim();
        const isOpen = inv.status === 'Belum Bayar' || inv.status === 'Menunggu Verifikasi' || inv.status === 'Bukti Ditolak';

        return `
            <article class="mk-card rounded-3xl p-4 sm:p-5 space-y-3">
                <div class="flex items-start justify-between gap-3">
                    <div class="min-w-0">
                        <p class="text-[11px] font-bold text-slate-400">${created ? formatDisplayDateTime(created) : '-'}</p>
                        <p class="font-display font-black text-sm sm:text-base text-purple-700 tracking-wider">${escapeHtml(inv.invoice_code)}</p>
                    </div>
                    <span class="shrink-0">${getInvoiceStatusBadgeHtml(inv.status)}</span>
                </div>
                <p class="text-xs text-slate-600 whitespace-pre-line leading-relaxed">${escapeHtml(inv.items_desc || '-')}</p>
                ${tracking ? `<div class="flex items-center justify-between gap-2 text-[11px] text-slate-500"><span class="flex items-center gap-1.5 min-w-0"><i data-lucide="truck" class="w-3.5 h-3.5 shrink-0"></i> Resi: <span class="font-extrabold text-slate-700 truncate">${escapeHtml(tracking)}</span></span><a href="${escapeHtml(getCourierTrackingUrl(tracking))}" target="_blank" rel="noopener noreferrer" class="px-2.5 py-1 rounded-lg bg-tosca-50 border border-tosca-200 text-tosca-700 text-[10px] font-extrabold shrink-0">Lacak paket</a></div>` : ''}
                ${(inv.shipping_status || '').trim() ? `<div class="flex items-center gap-1.5 text-[11px] font-extrabold text-tosca-700"><i data-lucide="package-check" class="w-3.5 h-3.5"></i> ${escapeHtml(inv.shipping_status)}</div>` : ''}
                ${inv.status === 'Lunas' && (inv.shipping_status || '').trim() === 'Dikirim' ? `<button type="button" data-act="confirmOrderReceived" data-act-args="${encodeURIComponent(JSON.stringify([inv.invoice_code]))}" class="w-full min-h-[44px] px-3.5 py-2.5 rounded-2xl bg-emerald-50 border border-emerald-200 hover:bg-emerald-100 text-emerald-700 text-xs font-extrabold transition">Pesanan sudah diterima</button>` : ''}
                ${orderExpiryLineHtml(inv)}
                <div class="flex items-center justify-between gap-3 pt-2 border-t border-slate-100">
                    <span class="text-[11px] font-bold text-slate-400 uppercase tracking-wider">Total</span>
                    <span class="font-display font-black text-base text-slate-800">${formatRupiah(calc.totalAmount)}</span>
                </div>
                <div class="flex flex-wrap items-center gap-2">
                    <button type="button" data-open-invoice="${escapeHtml(inv.invoice_code)}" class="flex-1 py-2.5 rounded-2xl bg-gradient-to-r from-purple-600 to-pink-500 hover:from-purple-700 hover:to-pink-600 text-white text-xs font-extrabold transition">${isOpen ? 'Lihat &amp; Bayar' : 'Lihat Detail'}</button>
                    <button type="button" data-act="openOrderDetail" data-act-args="${encodeURIComponent(JSON.stringify([inv.invoice_code]))}" class="px-3.5 py-2.5 rounded-2xl bg-white border border-slate-200 hover:bg-slate-50 text-slate-700 text-xs font-extrabold shrink-0 transition">Rincian</button>
                    ${canCancel ? `<button type="button" data-cancel-invoice="${escapeHtml(inv.invoice_code)}" class="px-3.5 py-2.5 rounded-2xl bg-rose-50 border border-rose-200 hover:bg-rose-100 text-rose-600 text-xs font-extrabold shrink-0 transition">Batalkan</button>` : ''}
                    ${inv.status === 'Lunas' ? `<button type="button" data-act="openReviewModal" data-act-args="${encodeURIComponent(JSON.stringify(["customer", (escapeHtml(inv.invoice_code))]))}" class="px-3.5 py-2.5 rounded-2xl bg-amber-50 border border-amber-200 hover:bg-amber-100 text-amber-700 text-xs font-extrabold shrink-0 transition">Ulasan</button>` : ''}
                    <button type="button" data-repeat-invoice="${escapeHtml(inv.invoice_code)}" class="px-3.5 py-2.5 rounded-2xl bg-purple-50 border border-purple-200 hover:bg-purple-100 text-purple-700 text-xs font-extrabold shrink-0 transition">Beli lagi</button>
                </div>
            </article>`;
    }).join('') + renderLoadMoreHtml('orders', rows.length, visibleRows.length);
}

// ==================== RINCIAN PESANAN & TAUTAN LACAK ====================
function buildOrderTimelineSteps(inv) {
    const ship = (inv.shipping_status || '').trim();
    const cancelled = inv.status === 'Dibatalkan';
    const isPoDp = isPoDpInvoice(inv);
    if (cancelled) {
        return [
            { label: 'Pesanan dibuat', done: true, at: inv.created_at },
            { label: 'Dibatalkan', done: true, at: inv.cancelled_at }
        ];
    }
    if (isPoDp) {
        return [
            { label: 'Tagihan DP dibuat', done: true, at: inv.created_at },
            { label: 'DP lunas', done: inv.status === 'Lunas', at: inv.lunas_at || inv.paid_at_server }
        ];
    }
    return [
        { label: 'Pesanan dibuat', done: true, at: inv.created_at },
        { label: 'Pembayaran lunas', done: inv.status === 'Lunas', at: inv.lunas_at || inv.paid_at_server },
        { label: 'Dikemas', done: ['Dikemas', 'Dikirim', 'Selesai'].includes(ship), at: inv.packed_at || null },
        { label: 'Dikirim', done: ['Dikirim', 'Selesai'].includes(ship), at: inv.shipped_at || null },
        { label: 'Selesai', done: ship === 'Selesai', at: inv.delivered_at || null }
    ];
}

function orderTimelineChipsHtml(steps) {
    return `<div class="flex flex-wrap gap-1.5">${(steps || []).map((step, index) => `
        <div class="flex-1 min-w-[92px] p-2.5 rounded-xl border ${step.done ? 'bg-tosca-50 border-tosca-200' : 'bg-slate-50 border-slate-200'}">
            <div class="flex items-center gap-1.5">
                <span class="w-5 h-5 rounded-full flex items-center justify-center text-[10px] font-extrabold ${step.done ? 'bg-tosca-500 text-white' : 'bg-slate-200 text-slate-500'}">${step.done ? '✓' : index + 1}</span>
                <span class="text-[11px] font-extrabold ${step.done ? 'text-tosca-800' : 'text-slate-500'} leading-tight">${escapeHtml(step.label)}</span>
            </div>
            ${step.at ? `<p class="text-[10px] text-slate-400 mt-1 font-semibold">${escapeHtml(formatTimestampOrRaw(step.at, ''))}</p>` : ''}
        </div>`).join('')}</div>`;
}

async function openOrderDetail(codeRaw) {
    const code = String(codeRaw || '').trim().toUpperCase();
    const inv = (state.myInvoices || []).find(row => String(row.invoice_code || '').toUpperCase() === code);
    if (!inv) {
        showToast('Pesanan tidak ditemukan.', 'error');
        return;
    }

    const body = document.getElementById('order-detail-body');
    const subtitle = document.getElementById('order-detail-subtitle');
    if (!body) return;
    if (subtitle) subtitle.textContent = `Tagihan ${inv.invoice_code}`;
    body.innerHTML = '<p class="text-xs font-semibold text-slate-500">Memuat rincian pesanan...</p>';
    openModal('order-detail-modal');

    const calc = calculateInvoicePenalty(inv);
    const steps = buildOrderTimelineSteps(inv);
    const proofUrl = (inv.proof_path || inv.proof_url) ? await getProofDisplayUrl(inv) : '';
    const packingUrl = safeHttpUrl(inv.packing_photo_url);
    const tracking = (inv.tracking_number || '').trim();
    const created = inv.created_at ? formatDisplayDateTime(new Date(inv.created_at)) : '-';
    const proofNote = String(inv.proof_note || '').trim();

    const proofSection = proofUrl
        ? `<div class="space-y-2">
                <img src="${escapeHtml(proofUrl)}" alt="Bukti bayar ${escapeHtml(inv.invoice_code)}" class="w-full max-h-72 object-contain rounded-2xl border border-slate-200 bg-slate-50">
                <button type="button" data-act="openImageLightbox" data-act-args="${encodeURIComponent(JSON.stringify([proofUrl, 'Bukti bayar ' + (inv.invoice_code || '')]))}" class="w-full min-h-[40px] px-3 py-2 rounded-xl bg-white border border-slate-200 hover:bg-slate-50 text-slate-700 text-[11px] font-extrabold flex items-center justify-center gap-1.5 transition">
                    <i data-lucide="zoom-in" class="w-3.5 h-3.5"></i> Lihat ukuran penuh
                </button>
            </div>`
        : `<p class="text-xs font-semibold text-slate-500">${inv.status === 'Belum Bayar' || inv.status === 'Bukti Ditolak' ? 'Belum ada bukti pembayaran yang bisa ditampilkan.' : 'Bukti pembayaran tidak bisa ditampilkan saat ini.'}</p>`;

    const packingSection = packingUrl
        ? `<div class="space-y-2">
                <img src="${escapeHtml(packingUrl)}" alt="Foto packing ${escapeHtml(inv.invoice_code)}" loading="lazy" class="w-full max-h-72 object-contain rounded-2xl border border-slate-200 bg-slate-50">
                <button type="button" data-act="openImageLightbox" data-act-args="${encodeURIComponent(JSON.stringify([packingUrl, 'Foto packing ' + (inv.invoice_code || '')]))}" class="w-full min-h-[40px] px-3 py-2 rounded-xl bg-white border border-slate-200 hover:bg-slate-50 text-slate-700 text-[11px] font-extrabold flex items-center justify-center gap-1.5 transition">
                    <i data-lucide="zoom-in" class="w-3.5 h-3.5"></i> Lihat ukuran penuh
                </button>
            </div>`
        : `<p class="text-xs font-semibold text-slate-500">Belum ada foto packing. Foto muncul setelah admin mengemas pesanan.</p>`;

    body.innerHTML = `
        <div class="space-y-3">
            <div class="flex items-start justify-between gap-3">
                <div class="min-w-0">
                    <p class="text-[11px] font-bold text-slate-400">${escapeHtml(created)}</p>
                    <p class="font-display font-black text-sm sm:text-base text-purple-700 tracking-wider break-all">${escapeHtml(inv.invoice_code)}</p>
                    <p class="text-xs font-bold text-slate-600">${escapeHtml(inv.customer_name || state.customer?.name || 'Pembeli')}${inv.batch_info ? ' • ' + escapeHtml(inv.batch_info) : ''}</p>
                </div>
                <span class="shrink-0">${getInvoiceStatusBadgeHtml(inv.status)}</span>
            </div>
            <div class="p-3 rounded-2xl bg-slate-50 border border-slate-200">
                <p class="text-[10px] font-extrabold uppercase tracking-wider text-slate-500 mb-1.5">Isi pesanan</p>
                <p class="text-xs text-slate-700 whitespace-pre-line leading-relaxed">${escapeHtml(inv.items_desc || '-')}</p>
            </div>
            <div>
                <p class="text-[10px] font-extrabold uppercase tracking-wider text-slate-500 mb-1.5">Riwayat status</p>
                ${orderTimelineChipsHtml(steps)}
            </div>
            <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div class="p-3 rounded-2xl border border-slate-200 space-y-2">
                    <p class="text-[10px] font-extrabold uppercase tracking-wider text-slate-500">Bukti bayar</p>
                    ${proofSection}
                    ${proofNote ? `<p class="text-[11px] font-semibold text-slate-500">Catatan: ${escapeHtml(proofNote)}</p>` : ''}
                </div>
                <div class="p-3 rounded-2xl border border-slate-200 space-y-2">
                    <p class="text-[10px] font-extrabold uppercase tracking-wider text-slate-500">Pengiriman</p>
                    <p class="text-[11px] font-bold text-slate-600">Status: ${escapeHtml((inv.shipping_status || '').trim() || 'Belum diproses')}</p>
                    ${tracking ? `<div class="flex items-center justify-between gap-2"><p class="text-[11px] font-bold text-slate-500 flex items-center gap-1.5 min-w-0"><i data-lucide="truck" class="w-3.5 h-3.5 shrink-0"></i> Resi: <span class="text-slate-800 truncate">${escapeHtml(tracking)}</span></p><a href="${escapeHtml(getCourierTrackingUrl(tracking))}" target="_blank" rel="noopener noreferrer" class="px-2.5 py-1 rounded-lg bg-tosca-50 border border-tosca-200 text-tosca-700 text-[10px] font-extrabold shrink-0">Lacak paket</a></div>` : '<p class="text-[11px] font-semibold text-slate-500">Nomor resi belum tersedia.</p>'}
                    ${packingSection}
                </div>
            </div>
            <div class="flex items-center justify-between gap-3 pt-2 border-t border-slate-100">
                <span class="text-[11px] font-bold text-slate-400 uppercase tracking-wider">Total</span>
                <span class="font-display font-black text-base text-slate-800">${formatRupiah(calc.totalAmount)}</span>
            </div>
            ${String(inv.admin_note || '').trim() ? `<p class="text-[11px] font-semibold text-slate-500">Catatan admin: ${escapeHtml(inv.admin_note)}</p>` : ''}
            <div class="flex flex-wrap gap-2">
                ${isOpen ? `<button type="button" data-act="openOrderFromDetail" data-act-args="${encodeURIComponent(JSON.stringify([inv.invoice_code]))}" class="flex-1 min-h-[44px] px-3.5 py-2.5 rounded-2xl bg-gradient-to-r from-purple-600 to-pink-500 hover:from-purple-700 hover:to-pink-600 text-white text-xs font-extrabold transition">Bayar / Unggah Bukti</button>` : ''}
                <button type="button" data-act="shareOrderStatus" data-act-args="${encodeURIComponent(JSON.stringify([inv.invoice_code]))}" class="flex-1 min-h-[44px] px-3.5 py-2.5 rounded-2xl bg-tosca-50 border border-tosca-200 hover:bg-tosca-100 text-tosca-700 text-xs font-extrabold flex items-center justify-center gap-1.5 transition">
                    <i data-lucide="share-2" class="w-3.5 h-3.5"></i> Bagikan tautan status
                </button>
                <button type="button" data-act="revokeOrderShare" data-act-args="${encodeURIComponent(JSON.stringify([inv.invoice_code]))}" class="min-h-[44px] px-3.5 py-2.5 rounded-2xl bg-white border border-slate-200 hover:bg-slate-50 text-slate-600 text-xs font-extrabold transition">Cabut tautan</button>
            </div>
            <p class="text-[10px] font-semibold text-slate-500">Tautan status hanya menampilkan status, resi, dan isi pesanan. Data kontak dan bukti bayar tidak ikut terbagi.</p>
        </div>`;
    lucide.createIcons();
}

function openOrderFromDetail(codeRaw) {
    closeModal('order-detail-modal');
    openMyInvoice(codeRaw);
}

async function shareOrderStatus(codeRaw) {
    const code = String(codeRaw || '').trim().toUpperCase();
    if (!sb || !state.customer) {
        showToast('Masuk ke akun dulu untuk membagikan status pesanan.', 'error');
        return;
    }
    try {
        const { data, error } = await sb.rpc('get_or_create_order_share', { p_code: code });
        if (error) throw error;
        const token = String(data || '').trim();
        if (!token) throw new Error('Tautan kosong');
        const url = `${window.location.origin}/?lacak=${encodeURIComponent(token)}`;
        await copyText(url, 'Tautan status pesanan disalin. Siapa pun yang punya tautan ini bisa melihat status pesanan.');
    } catch (err) {
        console.error(err);
        showToast('Gagal membuat tautan status. Pastikan migrasi supabase/fitur-lengkap-desember.sql sudah dijalankan.', 'error');
    }
}

async function revokeOrderShare(codeRaw) {
    const code = String(codeRaw || '').trim().toUpperCase();
    if (!sb || !state.customer) return;
    try {
        const { error } = await sb.rpc('revoke_order_share', { p_code: code });
        if (error) throw error;
        showToast('Tautan status pesanan dicabut.');
    } catch (err) {
        console.error(err);
        showToast('Gagal mencabut tautan status.', 'error');
    }
}

function renderSharedOrderBody(row) {
    const invLike = { ...row, paid_at_server: row.paid_at || null };
    const steps = buildOrderTimelineSteps(invLike);
    const tracking = (row.tracking_number || '').trim();
    const created = row.created_at ? formatDisplayDateTime(new Date(row.created_at)) : '-';
    const updated = row.updated_at ? formatTimestampOrRaw(row.updated_at, '') : '';
    return `
        <div class="space-y-3">
            <div class="flex items-start justify-between gap-3">
                <div class="min-w-0">
                    <p class="text-[11px] font-bold text-slate-400">${escapeHtml(created)}</p>
                    <p class="font-display font-black text-base sm:text-lg text-purple-700 tracking-wider break-all">${escapeHtml(row.invoice_code)}</p>
                    <p class="text-xs font-bold text-slate-600">${escapeHtml(row.customer_name || 'Pembeli')}${row.batch_info ? ' • ' + escapeHtml(row.batch_info) : ''}</p>
                </div>
                <span class="shrink-0">${getInvoiceStatusBadgeHtml(row.status)}</span>
            </div>
            <div class="p-3 rounded-2xl bg-slate-50 border border-slate-200">
                <p class="text-[10px] font-extrabold uppercase tracking-wider text-slate-500 mb-1.5">Isi pesanan</p>
                <p class="text-xs text-slate-700 whitespace-pre-line leading-relaxed">${escapeHtml(row.items_desc || '-')}</p>
            </div>
            <div>
                <p class="text-[10px] font-extrabold uppercase tracking-wider text-slate-500 mb-1.5">Riwayat status</p>
                ${orderTimelineChipsHtml(steps)}
            </div>
            ${(row.shipping_status || '').trim() ? `<div class="flex items-center gap-1.5 text-[11px] font-extrabold text-tosca-700"><i data-lucide="package-check" class="w-3.5 h-3.5"></i> ${escapeHtml(row.shipping_status)}</div>` : ''}
            ${tracking ? `<div class="flex items-center justify-between gap-2"><p class="text-[11px] font-bold text-slate-500 flex items-center gap-1.5 min-w-0"><i data-lucide="truck" class="w-3.5 h-3.5 shrink-0"></i> Resi: <span class="text-slate-800 truncate">${escapeHtml(tracking)}</span></p><a href="${escapeHtml(getCourierTrackingUrl(tracking))}" target="_blank" rel="noopener noreferrer" class="px-2.5 py-1 rounded-lg bg-tosca-50 border border-tosca-200 text-tosca-700 text-[10px] font-extrabold shrink-0">Lacak paket</a></div>` : ''}
            <div class="flex items-center justify-between gap-3 pt-2 border-t border-slate-100">
                <span class="text-[11px] font-bold text-slate-400 uppercase tracking-wider">Total</span>
                <span class="font-display font-black text-base text-slate-800">${formatRupiah(Number(row.amount) || 0)}</span>
            </div>
            ${updated ? `<p class="text-[10px] font-semibold text-slate-400">Terakhir diperbarui ${escapeHtml(updated)}</p>` : ''}
        </div>`;
}

async function openSharedOrder(tokenRaw) {
    const token = String(tokenRaw || '').trim();
    const body = document.getElementById('order-share-body');
    if (!body) return;
    body.innerHTML = '<p class="text-xs font-semibold text-slate-500">Memuat status pesanan...</p>';
    openModal('order-share-modal');
    if (!token || !sb) {
        body.innerHTML = '<div class="p-4 rounded-2xl bg-rose-50 border border-rose-200 text-xs font-bold text-rose-700">Tautan tidak ditemukan atau sudah dicabut pemilik pesanan.</div>';
        return;
    }
    try {
        const { data, error } = await sb.rpc('get_shared_order', { p_token: token });
        if (error) throw error;
        const row = Array.isArray(data) ? data[0] : data;
        if (!row) {
            body.innerHTML = '<div class="p-4 rounded-2xl bg-rose-50 border border-rose-200 text-xs font-bold text-rose-700">Tautan tidak ditemukan atau sudah dicabut pemilik pesanan.</div>';
            lucide.createIcons();
            return;
        }
        body.innerHTML = renderSharedOrderBody(row);
        lucide.createIcons();
    } catch (err) {
        console.error(err);
        body.innerHTML = '<div class="p-4 rounded-2xl bg-rose-50 border border-rose-200 text-xs font-bold text-rose-700">Status pesanan belum bisa dimuat. Minta pemilik pesanan membuat tautan baru.</div>';
    }
}

// ==================== PENGINGAT AKUN CUSTOMER ====================
// Notifikasi pribadi dari admin, mis. pengingat Open PO. Disimpan di
// customer_notifications dan dibaca hanya oleh pemilik akun lewat RLS.
async function fetchCustomerNotifications() {
    if (!sb || !state.customer) return [];
    try {
        const { data, error } = await sb.from('customer_notifications')
            .select('id,kind,title,body,action_label,action_url,read_at,created_at')
            .is('dismissed_at', null)
            .order('created_at', { ascending: false })
            .limit(5);
        if (error) {
            if (!/does not exist|schema cache/i.test(error.message || '')) {
                console.warn('Gagal memuat pengingat akun:', error.message);
            }
            return [];
        }
        return data || [];
    } catch (err) {
        return [];
    }
}

function renderCustomerNotifications() {
    const box = document.getElementById('customer-notif-banner');
    if (!box) return;
    const rows = state.customer ? (state.customerNotifications || []) : [];
    const item = rows.find(row => !row.dismissed_at);
    if (!item) {
        box.classList.add('hidden');
        box.innerHTML = '';
        return;
    }

    box.classList.remove('hidden');
    box.innerHTML = `<div role="status" class="flex items-start gap-3 p-3.5 sm:p-4 rounded-3xl bg-gradient-to-r from-lilac-50 via-white to-tosca-50 border-2 border-lilac-200 shadow-sm">
        <span class="w-9 h-9 rounded-2xl bg-lilac-100 text-lilac-700 flex items-center justify-center shrink-0"><i data-lucide="bell" class="w-4 h-4" aria-hidden="true"></i></span>
        <div class="min-w-0 flex-1 space-y-0.5">
            <p class="text-xs sm:text-sm font-extrabold text-slate-800">${escapeHtml(item.title || 'Pengingat')}</p>
            <p class="text-[11px] sm:text-xs font-semibold text-slate-600 leading-relaxed">${escapeHtml(item.body || '')}</p>
            <div class="flex flex-wrap items-center gap-2 pt-2">
                ${item.action_label ? `<button type="button" data-act="openCustomerNotification" data-act-args="${encodeURIComponent(JSON.stringify([item.id]))}" class="inline-flex items-center min-h-[44px] px-3.5 py-2 rounded-xl bg-lilac-600 hover:bg-lilac-700 text-white text-[11px] font-extrabold transition">${escapeHtml(item.action_label)}</button>` : ''}
                <button type="button" data-act="dismissCustomerNotification" data-act-args="${encodeURIComponent(JSON.stringify([item.id]))}" class="inline-flex items-center min-h-[44px] px-3.5 py-2 rounded-xl bg-white border border-slate-200 hover:bg-slate-50 text-slate-600 text-[11px] font-extrabold transition">Tutup</button>
            </div>
        </div>
    </div>`;
    if (typeof lucide !== 'undefined' && lucide.createIcons) lucide.createIcons();
}

async function finishCustomerNotification(item) {
    if (!item || !sb || !state.customer) return;
    const stamp = new Date().toISOString();
    try {
        const { error } = await sb.from('customer_notifications')
            .update({ dismissed_at: stamp, read_at: item.read_at || stamp })
            .eq('id', item.id)
            .eq('user_id', state.customer.id);
        if (error) console.warn('Gagal menutup pengingat:', error.message);
    } catch (err) { /* tetap tutup di layar */ }
}

async function dismissCustomerNotification(id) {
    const item = (state.customerNotifications || []).find(row => String(row.id) === String(id));
    if (!item) return;
    state.customerNotifications = (state.customerNotifications || []).filter(row => String(row.id) !== String(id));
    renderCustomerNotifications();
    await finishCustomerNotification(item);
}

async function openCustomerNotification(id) {
    const item = (state.customerNotifications || []).find(row => String(row.id) === String(id));
    if (!item) return;
    state.customerNotifications = (state.customerNotifications || []).filter(row => String(row.id) !== String(id));
    renderCustomerNotifications();
    await finishCustomerNotification(item);
    const url = String(item.action_url || '');
    if (/open-po/i.test(url)) switchPage('po');
    else if (/^https?:\/\//i.test(url)) window.open(url, '_blank', 'noopener');
}

// ==================== TIKET BANTUAN CUSTOMER ====================
// Ambil tiket milik akun yang login lewat RPC (berisi thread pesan). Kalau SQL
// baru belum dijalankan, kembali ke tabel lama supaya tiket tetap terbaca.
async function fetchMyTickets() {
    if (!sb || !state.customer) return [];
    try {
        const { data, error } = await sb.rpc('get_my_support_tickets');
        if (!error && Array.isArray(data)) return data;
    } catch (err) { /* pakai cara lama */ }
    try {
        const { data, error } = await sb.from('support_tickets').select('*').eq('user_id', state.customer.id).order('created_at', { ascending: false }).limit(50);
        return error ? [] : (data || []);
    } catch (err) {
        return [];
    }
}

const TICKET_STATUS_BADGE = {
    Baru: 'bg-amber-50 text-amber-700 border-amber-200',
    Diproses: 'bg-sky-50 text-sky-700 border-sky-200',
    Selesai: 'bg-tosca-50 text-tosca-700 border-tosca-200'
};

function ticketThreadHtml(ticket, source, contact) {
    const messages = Array.isArray(ticket.messages) ? ticket.messages : [];
    const list = messages.length
        ? messages
        : [
            { sender: 'customer', message: ticket.message, created_at: ticket.created_at },
            ...(ticket.admin_reply ? [{ sender: 'admin', message: ticket.admin_reply, created_at: ticket.updated_at }] : [])
        ];
    const bubbles = list.map(msg => {
        const textHtml = msg.message
            ? `<p class="text-[11px] text-slate-700 leading-relaxed whitespace-pre-line">${escapeHtml(msg.message)}</p>`
            : '';
        const att = safeHttpUrl(msg.attachment_url);
        const photoHtml = att
            ? `<a href="${escapeHtml(att)}" target="_blank" rel="noopener noreferrer" class="block w-fit" aria-label="Buka lampiran foto tiket ukuran penuh"><img src="${escapeHtml(att)}" alt="Lampiran foto tiket" loading="lazy" class="mt-1.5 w-36 h-28 object-cover rounded-xl border border-slate-200 bg-white"></a>`
            : '';
        return `
        <div class="p-2.5 rounded-xl ${msg.sender === 'admin' ? 'bg-lilac-50 border border-lilac-200' : 'bg-slate-50 border border-slate-200'}">
            <p class="text-[10px] font-extrabold uppercase tracking-wider mb-0.5 ${msg.sender === 'admin' ? 'text-lilac-700' : 'text-slate-500'}">${msg.sender === 'admin' ? 'Admin' : 'Kamu'} · ${escapeHtml(formatTimestampOrRaw(msg.created_at, '-'))}</p>
            ${textHtml}${photoHtml}
        </div>`;
    }).join('');
    const arg = encodeURIComponent(JSON.stringify([ticket.id, source, contact || null]));
    return `
        <div class="rounded-2xl bg-white border border-slate-200 p-3.5 space-y-2">
            <div class="flex items-start justify-between gap-2">
                <div class="min-w-0">
                    <p class="text-xs font-extrabold text-slate-800">${escapeHtml(ticket.category || 'Lainnya')} · ${escapeHtml(ticket.invoice_code || '-')}</p>
                    <p class="text-[10px] font-semibold text-slate-400">${escapeHtml(formatTimestampOrRaw(ticket.created_at, '-'))}</p>
                </div>
                <span class="shrink-0 px-2.5 py-0.5 rounded-full border text-[10px] font-extrabold ${TICKET_STATUS_BADGE[ticket.status] || TICKET_STATUS_BADGE.Baru}">${escapeHtml(ticket.status || 'Baru')}</span>
            </div>
            <div class="space-y-1.5">${bubbles}</div>
            <div class="flex flex-col sm:flex-row gap-2">
                <div class="flex-1 min-w-0 space-y-1.5">
                    <textarea id="ticket-reply-${source}-${escapeHtml(ticket.id)}" rows="2" maxlength="1000" placeholder="Tulis balasan untuk admin..." class="w-full px-3 py-2 rounded-xl bg-white border border-slate-200 text-[11px] text-slate-700 outline-none"></textarea>
                    <label class="flex items-center gap-1.5 text-[10px] font-bold text-slate-500">
                        <input type="file" id="ticket-reply-photo-${source}-${escapeHtml(ticket.id)}" accept="image/*" aria-label="Lampiran foto balasan tiket" class="block max-w-full text-[10px] text-slate-500 file:mr-2 file:px-2 file:py-1 file:rounded-lg file:border-0 file:bg-lilac-50 file:text-lilac-700 file:text-[10px] file:font-extrabold">
                        <span class="shrink-0">Lampiran foto (opsional)</span>
                    </label>
                </div>
                <button type="button" data-act="replySupportTicket" data-act-args="${arg}" class="self-start sm:self-center px-3.5 py-2 rounded-xl bg-lilac-600 hover:bg-lilac-700 text-white text-[11px] font-extrabold shrink-0 transition">Kirim Balasan</button>
            </div>
        </div>`;
}

async function replySupportTicket(ticketId, source, contact) {
    if (!sb || state.ticketReplyBusy) return;
    const input = document.getElementById(`ticket-reply-${source}-${ticketId}`);
    const photoInput = document.getElementById(`ticket-reply-photo-${source}-${ticketId}`);
    const message = (input?.value || '').trim();
    const file = photoInput?.files?.[0] || null;
    if (!message && !file) {
        showToast('Tulis balasan atau lampirkan foto dulu.', 'error');
        return;
    }
    if (file && file.type && !/^image\//i.test(file.type)) {
        showToast('Lampiran harus berupa gambar JPG atau PNG.', 'error');
        return;
    }

    state.ticketReplyBusy = true;
    try {
        let attachmentUrl = null;
        if (file) {
            if (photoInput) photoInput.disabled = true;
            attachmentUrl = await uploadSupportTicketPhoto(file);
        }
        const { error } = await sb.rpc('reply_support_ticket', {
            p_ticket_id: ticketId,
            p_message: message,
            p_contact: contact || null,
            p_attachment_url: attachmentUrl
        });
        if (error) throw error;
        showToast(file ? 'Balasan dan foto terkirim ke admin.' : 'Balasan terkirim ke admin.');
        if (state.customer) {
            state.myTickets = await fetchMyTickets();
            renderMyTickets();
        }
        if (state.activeCustomerInvoice) refreshInvoiceTickets(state.activeCustomerInvoice);
    } catch (err) {
        console.error('Balas tiket error:', err);
        const raw = String(err?.message || 'Gagal mengirim balasan tiket.');
        showToast(/could not find the function|function .* does not exist/i.test(raw)
            ? 'Fitur lampiran foto tiket belum aktif. Jalankan supabase/fitur-klaim-wishlist-kalender-tiket.sql dulu.'
            : raw, 'error');
    } finally {
        state.ticketReplyBusy = false;
        const freshInput = document.getElementById(`ticket-reply-photo-${source}-${ticketId}`);
        if (freshInput) freshInput.disabled = false;
    }
}

// Thread tiket di halaman tagihan. Tamu cukup memakai kode + kontak pemesan
// yang sudah dipakai untuk membuka tagihan.
async function refreshInvoiceTickets(inv) {
    const area = document.getElementById('inv-ticket-area');
    if (!area || !sb || !inv || !inv.invoice_code) return;
    const code = String(inv.invoice_code).trim();
    const contact = state.customer
        ? ''
        : (state.invoiceContacts?.[code] || (document.getElementById('inv-contact-input')?.value || '').trim());
    let rows = [];
    try {
        const { data, error } = await sb.rpc('get_my_support_tickets', {
            p_invoice_code: code,
            p_contact: contact || null
        });
        if (!error && Array.isArray(data)) rows = data;
    } catch (err) { /* belum ada tiket atau SQL belum jalan */ }
    if (!rows.length) {
        area.classList.add('hidden');
        area.innerHTML = '';
        return;
    }
    area.classList.remove('hidden');
    area.innerHTML = `<p class="text-[11px] font-extrabold uppercase tracking-wider text-slate-500 px-1">Tiket bantuan tagihan ini</p>`
        + rows.map(t => ticketThreadHtml(t, 'invoice', contact || null)).join('');
    if (typeof lucide !== 'undefined' && lucide.createIcons) lucide.createIcons();
}

function renderMyTickets() {
    const list = document.getElementById('profile-tickets-list');
    const empty = document.getElementById('profile-tickets-empty');
    if (!list || !empty) return;

    const rows = state.myTickets || [];
    empty.classList.toggle('hidden', rows.length > 0);
    list.classList.toggle('hidden', rows.length === 0);
    if (rows.length === 0) {
        list.innerHTML = '';
        return;
    }

    list.innerHTML = rows.map(ticket => ticketThreadHtml(ticket, 'profile', null)).join('');
}

function resetSupportTicketPhoto() {
    state.supportTicketPhotoFile = null;
    const input = document.getElementById('support-ticket-photo');
    if (input) input.value = '';
    const preview = document.getElementById('support-ticket-photo-preview');
    if (preview) preview.classList.add('hidden');
    const img = document.getElementById('support-ticket-photo-img');
    if (img) img.removeAttribute('src');
    const name = document.getElementById('support-ticket-photo-name');
    if (name) name.textContent = '';
}

function previewSupportTicketPhoto(event) {
    const file = event?.target?.files?.[0];
    if (!file) {
        resetSupportTicketPhoto();
        return;
    }
    if (file.type && !/^image\//i.test(file.type)) {
        showToast('Lampiran harus berupa gambar JPG atau PNG.', 'error');
        resetSupportTicketPhoto();
        return;
    }
    state.supportTicketPhotoFile = file;
    const reader = new FileReader();
    reader.onload = (ev) => {
        const img = document.getElementById('support-ticket-photo-img');
        if (img) img.src = ev.target.result;
        const name = document.getElementById('support-ticket-photo-name');
        if (name) name.textContent = `${file.name} (${Math.max(1, Math.round(file.size / 1024))} KB, akan dikompres)`;
        document.getElementById('support-ticket-photo-preview')?.classList.remove('hidden');
    };
    reader.readAsDataURL(file);
}

function removeSupportTicketPhoto() {
    resetSupportTicketPhoto();
}

async function uploadSupportTicketPhoto(file) {
    if (!sb) throw new Error('Situs belum terhubung ke database.');
    const blob = await compressUploadPhoto(file, { maxWidth: 1000, quality: 0.72, maxBytes: 420 * 1024 });
    const path = `tickets/${createUploadId()}.jpg`;
    const { error: upError } = await sb.storage.from(SUPPORT_BUCKET).upload(path, blob, {
        contentType: 'image/jpeg',
        cacheControl: '31536000',
        upsert: false
    });
    if (upError) {
        console.error('Upload foto tiket error:', upError);
        throw new Error(/bucket|not found|policy|row-level/i.test(upError.message || '')
            ? 'Gagal mengunggah foto tiket. Pastikan supabase/fitur-klaim-wishlist-kalender-tiket.sql sudah dijalankan.'
            : ('Gagal mengunggah foto tiket: ' + (upError.message || 'coba lagi.')));
    }
    const { data } = sb.storage.from(SUPPORT_BUCKET).getPublicUrl(path);
    if (!data?.publicUrl) throw new Error('URL foto tiket tidak bisa dibuat.');
    return data.publicUrl;
}

function openSupportTicketForActive() {
    const inv = state.activeCustomerInvoice;
    if (!inv) {
        showToast('Buka tagihan dulu untuk membuat tiket.', 'error');
        return;
    }
    const codeInput = document.getElementById('support-ticket-invoice-code');
    const codeLabel = document.getElementById('support-ticket-code');
    const category = document.getElementById('support-ticket-category');
    const message = document.getElementById('support-ticket-message');
    const contact = document.getElementById('support-ticket-contact');
    const contactWrap = document.getElementById('support-ticket-contact-wrap');
    if (codeInput) codeInput.value = inv.invoice_code || '';
    if (codeLabel) codeLabel.textContent = inv.invoice_code || '-';
    if (category) category.value = 'Pembayaran';
    if (message) message.value = '';
    if (contact) contact.value = state.profile?.contact || state.invoiceContacts?.[inv.invoice_code] || (document.getElementById('inv-contact-input')?.value || '').trim() || '';
    if (contactWrap) contactWrap.classList.toggle('hidden', Boolean(state.customer));
    resetSupportTicketPhoto();
    openModal('support-ticket-modal');
}

async function handleSubmitSupportTicket(e) {
    if (e && typeof e.preventDefault === 'function') e.preventDefault();
    if (!sb) return;
    const code = (document.getElementById('support-ticket-invoice-code')?.value || '').trim();
    const category = document.getElementById('support-ticket-category')?.value || 'Lainnya';
    const message = (document.getElementById('support-ticket-message')?.value || '').trim();
    const contact = (document.getElementById('support-ticket-contact')?.value || '').trim();
    const photoInput = document.getElementById('support-ticket-photo');
    const file = state.supportTicketPhotoFile || photoInput?.files?.[0] || null;
    if (!code) {
        showToast('Kode tagihan tidak ditemukan. Muat ulang tagihan lalu coba lagi.', 'error');
        return;
    }
    if (!message) {
        showToast('Tulis dulu masalah yang ingin disampaikan.', 'error');
        return;
    }
    if (!state.customer && !contact) {
        showToast('Isi kontak LINE/WhatsApp yang dipakai saat memesan.', 'error');
        return;
    }
    if (file && file.type && !/^image\//i.test(file.type)) {
        showToast('Lampiran harus berupa gambar JPG atau PNG.', 'error');
        return;
    }

    const submitBtn = document.getElementById('support-ticket-submit');
    const oldText = submitBtn ? submitBtn.textContent : '';
    if (submitBtn) {
        submitBtn.disabled = true;
        submitBtn.textContent = file ? 'Mengompres & mengunggah foto...' : 'Mengirim tiket...';
    }

    try {
        let attachmentUrl = null;
        if (file) attachmentUrl = await uploadSupportTicketPhoto(file);

        const { error } = await sb.rpc('create_support_ticket', {
            p_invoice_code: code,
            p_category: category,
            p_message: message,
            p_contact: contact || null,
            p_attachment_url: attachmentUrl
        });
        if (error) throw error;
        closeModal('support-ticket-modal');
        resetSupportTicketPhoto();
        showToast(file ? 'Tiket dan foto terkirim. Balasan admin tampil di halaman tagihan dan Profil Saya.' : 'Tiket bantuan terkirim. Balasan admin tampil di halaman tagihan dan Profil Saya.');
        if (state.customer) {
            state.myTickets = await fetchMyTickets();
            renderMyTickets();
        }
        if (state.activeCustomerInvoice) refreshInvoiceTickets(state.activeCustomerInvoice);
    } catch (err) {
        console.error('Buat tiket error:', err);
        const raw = String(err?.message || 'Gagal mengirim tiket bantuan.');
        showToast(/could not find the function|function .* does not exist/i.test(raw)
            ? 'Fitur lampiran foto tiket belum aktif. Jalankan supabase/fitur-klaim-wishlist-kalender-tiket.sql dulu.'
            : raw, 'error');
    } finally {
        if (submitBtn) {
            submitBtn.disabled = false;
            submitBtn.textContent = oldText;
        }
    }
}

// ==================== FOTO PROFIL CUSTOMER ====================
// Foto dipotong persegi di tengah, lalu diperkecil (±320px) dan dikompres JPEG
// sebelum diunggah, jadi file di storage kecil (<100 KB) dan hemat kuota.
async function compressAvatarToBlob(file, size = 320, quality = 0.82) {
    return new Promise((resolve, reject) => {
        const fail = (message) => reject(new Error(message));
        const reader = new FileReader();
        reader.onerror = () => fail('Gagal membaca file. Coba pilih gambar lain (JPG atau PNG).');
        reader.onload = (event) => {
            const img = new Image();
            img.onerror = () => fail('Gambar tidak bisa dibuka. Format HEIC/HEIF tidak didukung, ubah dulu ke JPG.');
            img.onload = () => {
                try {
                    const side = Math.min(img.width, img.height);
                    if (!side) {
                        fail('Ukuran gambar tidak terbaca. Coba pilih gambar lain.');
                        return;
                    }
                    const canvas = document.createElement('canvas');
                    canvas.width = size;
                    canvas.height = size;
                    const ctx = canvas.getContext('2d');
                    // Latar putih supaya PNG transparan tidak jadi hitam.
                    ctx.fillStyle = '#FFFFFF';
                    ctx.fillRect(0, 0, size, size);
                    ctx.drawImage(
                        img,
                        Math.round((img.width - side) / 2),
                        Math.round((img.height - side) / 2),
                        side,
                        side,
                        0, 0, size, size
                    );
                    canvas.toBlob(blob => {
                        if (blob) resolve(blob);
                        else fail('Foto gagal dikompres. Coba pilih gambar lain.');
                    }, 'image/jpeg', quality);
                } catch (err) {
                    console.error('Kompresi avatar error:', err);
                    fail('Foto gagal diproses. Coba pilih gambar lain.');
                }
            };
            img.src = event.target.result;
        };
        reader.readAsDataURL(file);
    });
}

// Pisahkan URL publik storage jadi { bucket, path } yang boleh kita kelola.
function parseAvatarUrl(url) {
    const raw = String(url || '');
    const marker = '/storage/v1/object/public/';
    const index = raw.indexOf(marker);
    if (index === -1) return null;

    const rest = raw.slice(index + marker.length).split('?')[0];
    const slash = rest.indexOf('/');
    if (slash === -1) return null;

    const bucket = rest.slice(0, slash);
    const path = rest.slice(slash + 1);
    if (!path) return null;
    if (bucket !== AVATAR_BUCKET && bucket !== REVIEW_BUCKET) return null;
    return { bucket, path };
}

// Hapus file avatar lama (best effort: kalau gagal, foto baru tetap dipakai).
async function deleteAvatarFile(url) {
    if (!sb) return;
    const target = parseAvatarUrl(url);
    if (!target) return;
    try {
        const { error } = await sb.storage.from(target.bucket).remove([target.path]);
        if (error) console.warn('Gagal menghapus foto profil lama:', error.message);
    } catch (err) {
        console.warn('Gagal menghapus foto profil lama:', err?.message || err);
    }
}

// Unggah foto profil. Bucket utama piciquw-avatars; kalau bucket/policy-nya
// belum dibuat (skrip supabase/avatar-profil.sql belum jalan), otomatis pakai
// bucket foto ulasan yang sudah publik & boleh ditulis customer, supaya fitur
// tetap bisa dipakai tanpa menyiapkan database lebih dulu.
async function uploadAvatarBlob(blob, userId) {
    const random = Array.from(crypto.getRandomValues(new Uint8Array(4)), b => b.toString(16).padStart(2, '0')).join('');
    const stamp = `${Date.now()}-${random}`;
    const attempts = [
        { bucket: AVATAR_BUCKET, path: `avatars/${userId}/${stamp}.jpg` },
        { bucket: REVIEW_BUCKET, path: `reviews/avatars/${userId}-${stamp}.jpg` }
    ];

    let lastError = null;
    for (const attempt of attempts) {
        const { error } = await sb.storage
            .from(attempt.bucket)
            .upload(attempt.path, blob, { contentType: 'image/jpeg', cacheControl: '31536000', upsert: false });

        if (!error) {
            const { data } = sb.storage.from(attempt.bucket).getPublicUrl(attempt.path);
            return { url: data?.publicUrl || '', bucket: attempt.bucket, path: attempt.path };
        }

        lastError = error;
        const raw = String(error?.message || '');
        const canFallback = /bucket not found|nosuchbucket|row-level security|violates row-level|permission denied|unauthorized/i.test(raw);
        if (!canFallback) throw error;
        console.warn(`Upload avatar ke ${attempt.bucket} gagal, mencoba bucket cadangan:`, raw);
    }

    throw lastError || new Error('Foto profil gagal diunggah.');
}

// Simpan URL foto profil. Utamanya kolom profiles.avatar_url; kalau kolom itu
// belum ada, URL pendek disimpan di metadata akun (auth.users), tidak perlu
// perubahan tabel sama sekali.
async function saveAvatarUrl(url) {
    if (!state.customer) return 'none';
    const nowIso = new Date().toISOString();

    const { data, error } = await sb.from('profiles')
        .update({ avatar_url: url, updated_at: nowIso })
        .eq('user_id', state.customer.id)
        .select('user_id');

    if (!error && Array.isArray(data) && data.length > 0) {
        state.profile = { ...(state.profile || {}), avatar_url: url };
        state.customer = { ...(state.customer || {}), avatar_url: url };
        return 'profile';
    }

    const missingColumn = error && (error.code === '42703' || /avatar_url|column .* does not exist/i.test(error.message || ''));
    if (error && !missingColumn) throw error;

    if (!missingColumn) {
        // Akun lama (mis. login LINE) kadang belum punya baris profil. Buat barisnya
        // sekarang supaya foto tersimpan, bukan hanya di metadata.
        const fullName = (state.profile?.full_name || state.customer.name || '').trim();
        const { error: insertError } = await sb.from('profiles').insert({
            user_id: state.customer.id,
            full_name: fullName,
            avatar_url: url,
            updated_at: nowIso
        });
        if (!insertError) {
            state.profile = { ...(state.profile || {}), user_id: state.customer.id, full_name: fullName, avatar_url: url };
            state.customer = { ...(state.customer || {}), avatar_url: url };
            return 'profile';
        }
        const { error: retryError } = await sb.from('profiles')
            .update({ avatar_url: url, updated_at: nowIso })
            .eq('user_id', state.customer.id);
        if (!retryError) {
            state.profile = { ...(state.profile || {}), avatar_url: url };
            state.customer = { ...(state.customer || {}), avatar_url: url };
            return 'profile';
        }
        throw insertError;
    }

    const { data: metaData, error: metaError } = await sb.auth.updateUser({ data: { avatar_url: url } });
    if (metaError) throw metaError;

    const saved = metaData?.user?.user_metadata?.avatar_url || url;
    state.customer = { ...(state.customer || {}), avatar_url: saved };
    return 'metadata';
}

function getAvatarInitial() {
    const source = (state.profile?.full_name || state.customer?.name || state.customer?.email || 'K').trim();
    return (source.charAt(0) || 'K').toUpperCase();
}

// Pasang foto profil (atau huruf awal nama) di kartu sapaan & form profil.
function renderProfileAvatar() {
    const url = safeHttpUrl(state.profile?.avatar_url || state.customer?.avatar_url || '');
    const initial = getAvatarInitial();

    [
        ['orders-avatar-img', 'orders-avatar-initial'],
        ['profile-avatar-img', 'profile-avatar-initial'],
        ['page-avatar-img', 'page-avatar-initial']
    ].forEach(([imgId, initialId]) => {
        const img = document.getElementById(imgId);
        const initialEl = document.getElementById(initialId);
        if (img) {
            if (url) {
                if (img.getAttribute('src') !== url) img.src = url;
                img.classList.remove('hidden');
            } else {
                img.classList.add('hidden');
                img.removeAttribute('src');
            }
        }
        if (initialEl) {
            initialEl.textContent = initial;
            initialEl.classList.toggle('hidden', Boolean(url));
        }
    });

    const removeBtn = document.getElementById('profile-avatar-remove');
    if (removeBtn) removeBtn.classList.toggle('hidden', !url);

    const pageAvatar = document.getElementById('page-avatar');
    if (pageAvatar) pageAvatar.classList.toggle('hidden', !state.customer);

    syncAccountAvatar();
}

function setAvatarNote(text) {
    const note = document.getElementById('profile-avatar-note');
    if (!note) return;
    note.textContent = text || '';
    note.classList.toggle('hidden', !text);
}

// Terjemahkan error Supabase storage/profil jadi pesan yang bisa ditindaklanjuti.
function describeAvatarError(err) {
    const raw = String(err?.message || err || '').trim();
    const code = String(err?.code || err?.statusCode || '');

    if (/bucket not found|nosuchbucket/i.test(raw)) {
        return 'Bucket penyimpanan foto belum ada. Jalankan supabase/avatar-profil.sql di Supabase SQL Editor.';
    }
    if (code === '42703' || /avatar_url|column .* does not exist/i.test(raw)) {
        return 'Kolom avatar_url belum ada di tabel profiles. Jalankan supabase/avatar-profil.sql di Supabase SQL Editor.';
    }
    if (/permission denied for table users/i.test(raw)) {
        return 'Izin simpan profil ditolak database. Jalankan supabase/perbaikan-profil-line.sql di Supabase SQL Editor.';
    }
    if (/row-level security|violates row-level|new row violates|permission denied|unauthorized/i.test(raw)) {
        return 'Izin upload foto ditolak (policy storage). Jalankan ulang supabase/avatar-profil.sql bagian policy, atau buat policy lewat Dashboard → Storage → piciquw-avatars.';
    }
    if (/batas 10 foto|10 foto ulasan|10 foto per hari/i.test(raw)) {
        return 'Batas ganti foto profil per hari sudah tercapai. Coba lagi besok ya.';
    }
    if (/maximum allowed size|too large|payload/i.test(raw)) {
        return 'Ukuran file terlalu besar untuk bucket. Coba foto lain (JPG/PNG).';
    }
    if (/mime|content type/i.test(raw)) {
        return 'Format file ditolak. Pakai JPG atau PNG.';
    }
    return raw ? `Gagal mengunggah foto profil: ${raw}` : 'Gagal mengunggah foto profil. Coba lagi sebentar.';
}

async function handleAvatarPick(event) {
    const input = event.target;
    const file = input.files && input.files[0];
    if (!file) return;

    if (!state.customer || !sb) {
        showToast('Masuk akun dulu untuk mengganti foto profil.', 'error');
        input.value = '';
        return;
    }

    if (!/^image\//.test(file.type)) {
        showToast('Pilih file gambar (JPG atau PNG).', 'error');
        input.value = '';
        return;
    }

    const btn = document.getElementById('profile-avatar-btn');
    const originalLabel = btn ? btn.textContent : '';
    if (btn) {
        btn.disabled = true;
        btn.textContent = 'Mengunggah…';
    }

    setAvatarNote('');
    let uploaded = null;

    try {
        const blob = await compressAvatarToBlob(file, 320, 0.82);
        uploaded = await uploadAvatarBlob(blob, state.customer.id);
        if (!uploaded.url) throw new Error('URL foto profil tidak terbentuk.');

        const oldUrl = state.profile?.avatar_url || state.customer?.avatar_url || '';
        await saveAvatarUrl(uploaded.url);

        renderProfileAvatar();
        if (oldUrl && oldUrl !== uploaded.url) deleteAvatarFile(oldUrl);
        showToast(`Foto profil diperbarui (${Math.max(1, Math.round(blob.size / 1024))} KB) ✨`);
    } catch (err) {
        console.error('Gagal mengganti foto profil:', {
            message: err?.message,
            code: err?.code || err?.statusCode,
            status: err?.status,
            bucket: uploaded?.bucket,
            path: uploaded?.path
        });

        const friendly = describeAvatarError(err);
        setAvatarNote(friendly);
        showToast(friendly, 'error');

        if (uploaded?.bucket && uploaded?.path) {
            try { await sb.storage.from(uploaded.bucket).remove([uploaded.path]); } catch (_) { /* best effort */ }
        }
    } finally {
        if (btn) {
            btn.disabled = false;
            btn.textContent = originalLabel || 'Ganti foto';
        }
        input.value = '';
    }
}

async function handleAvatarRemove() {
    if (!sb || !state.customer) return;
    const oldUrl = state.profile?.avatar_url || state.customer?.avatar_url || '';
    if (!oldUrl) return;

    const btn = document.getElementById('profile-avatar-remove');
    if (btn) btn.disabled = true;

    try {
        const { error } = await sb.from('profiles')
            .update({ avatar_url: '', updated_at: new Date().toISOString() })
            .eq('user_id', state.customer.id);

        const missingColumn = error && (error.code === '42703' || /avatar_url|column .* does not exist/i.test(error.message || ''));
        if (error && !missingColumn) throw error;

        // Metadata akun selalu dibersihkan, apa pun jalur penyimpanan sebelumnya.
        const { error: metaError } = await sb.auth.updateUser({ data: { avatar_url: '' } });
        if (metaError) throw metaError;

        state.profile = { ...(state.profile || {}), avatar_url: '' };
        state.customer = { ...(state.customer || {}), avatar_url: '' };
        renderProfileAvatar();
        deleteAvatarFile(oldUrl);
        showToast('Foto profil dihapus.');
    } catch (err) {
        console.warn('Gagal menghapus foto profil:', err?.message || err);
        showToast('Gagal menghapus foto profil. Coba lagi.', 'error');
    } finally {
        if (btn) btn.disabled = false;
    }
}

function fillProfileForm() {
    const profile = state.profile || {};
    renderProfileAvatar();
    const setValue = (id, value) => {
        const el = document.getElementById(id);
        if (!el || document.activeElement === el) return;
        el.value = value || '';
    };

    setValue('profile-name-input', profile.full_name || state.customer?.name || '');
    setValue('profile-contact-input', profile.contact || '');
    setValue('profile-address-input', profile.address || '');

    const channel = document.getElementById('profile-channel-input');
    if (channel && document.activeElement !== channel) channel.value = profile.contact_channel || 'line';
}

async function handleSaveProfile(e) {
    e.preventDefault();
    if (!sb || !state.customer) return;

    const btn = document.getElementById('profile-save-btn');
    const payload = {
        user_id: state.customer.id,
        // email sengaja tidak dikirim: trigger database mengisi email dari akun
        // auth, dan kolom itu tidak boleh diubah customer.
        full_name: document.getElementById('profile-name-input').value.trim(),
        contact: document.getElementById('profile-contact-input').value.trim(),
        contact_channel: document.getElementById('profile-channel-input').value,
        address: document.getElementById('profile-address-input').value.trim(),
        updated_at: new Date().toISOString()
    };

    btn.disabled = true;
    btn.textContent = 'Menyimpan...';

    try {
        const { error } = await sb.from('profiles').upsert(payload, { onConflict: 'user_id' });
        if (error) throw error;

        // Gabungkan supaya avatar_url (tidak ikut dikirim di form) tidak hilang.
        state.profile = { ...(state.profile || {}), ...payload };
        if (payload.full_name) state.customer.name = payload.full_name;
        renderProfileAvatar();

        const note = document.getElementById('profile-save-note');
        if (note) {
            note.classList.remove('hidden');
            setTimeout(() => note.classList.add('hidden'), 2500);
        }

        renderOrdersPage();
        closeModal('edit-profile-modal');
        showToast('Profil tersimpan.');
    } catch (err) {
        console.error('Simpan profil error:', err);
        const raw = String(err?.message || '');
        const friendly = /permission denied for table users/i.test(raw)
            ? 'Izin simpan profil ditolak database. Jalankan supabase/perbaikan-profil-line.sql di Supabase SQL Editor.'
            : (raw || 'Gagal menyimpan profil.');
        showToast(friendly, 'error');
    } finally {
        btn.disabled = false;
        btn.textContent = 'Simpan Profil';
    }
}

function setOrderFilter(filter) {
    state.orderFilter = filter;
    document.querySelectorAll('.order-filter-pill').forEach(btn => {
        btn.className = btn.dataset.orderFilter === filter
            ? 'order-filter-pill px-3 py-1.5 rounded-xl text-[11px] font-extrabold bg-purple-600 text-white'
            : 'order-filter-pill px-3 py-1.5 rounded-xl text-[11px] font-bold bg-white text-slate-600 border border-slate-200';
    });
    renderOrdersPage();
}

function localDateKey(date) {
    if (!date || Number.isNaN(date.getTime())) return '';
    return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

async function confirmOrderReceived(code) {
    if (!sb || !state.customer) {
        openCustomerAuth('login');
        showToast('Masuk ke akun pemilik pesanan dulu untuk konfirmasi pesanan diterima.', 'error');
        return;
    }
    if (!code) return;
    if (!window.confirm(`Tandai pesanan ${code} sudah diterima? Status pengiriman menjadi Selesai.`)) return;

    try {
        const { error } = await sb.rpc('confirm_order_received', { p_code: code });
        if (error) throw error;
        showToast('Pesanan ditandai sudah diterima. Terima kasih!');
        state.myInvoices = await fetchMyInvoices();
        const fresh = (state.myInvoices || []).find(row => row.invoice_code === code);
        if (fresh && state.activeCustomerInvoice && state.activeCustomerInvoice.invoice_code === code) {
            state.activeCustomerInvoice = { ...state.activeCustomerInvoice, ...fresh };
            renderCustomerInvoiceResult();
        }
        renderOrdersPage();
    } catch (err) {
        const raw = String(err?.message || 'Gagal menandai pesanan diterima.');
        showToast(/could not find the function|function .* does not exist|does not exist|schema cache/i.test(raw)
            ? 'Fitur konfirmasi pesanan belum aktif. Jalankan supabase/fitur-lanjutan-customer.sql dulu.'
            : raw, 'error');
    }
}

async function handleCancelOrder(code) {
    if (!sb || !state.customer) return;
    if (!window.confirm(`Batalkan pesanan ${code}? Stok akan dikembalikan ke marketplace.`)) return;

    try {
        const { error } = await sb.rpc('cancel_marketplace_order', { p_code: code });
        if (error) throw error;

        showToast('Pesanan dibatalkan dan stok sudah dikembalikan.');
        await fetchAllData();
        renderOrdersPage();
    } catch (err) {
        console.error('Batal pesanan error:', err);
        showToast(err?.message || 'Gagal membatalkan pesanan.', 'error');
    }
}

// Perkiraan link chat dari teks kontak bebas (dipakai tombol "Chat" admin).
function guessChatUrl(contact) {
    const raw = String(contact || '').trim();
    if (!raw) return '';
    if (raw.startsWith('@')) return `https://t.me/${raw.slice(1)}`;
    if (/^[+0-9][0-9\s-]{6,}$/.test(raw)) return `https://wa.me/${raw.replace(/[^0-9]/g, '')}`;
    return `https://line.me/ti/p/~${raw.replace(/^~/, '')}`;
}

// ==================== NOTIFIKASI LINE / TELEGRAM (ADMIN) ====================
function openNotifyModal(code) {
    if (!state.user) return;
    const inv = state.invoices.find(i => i.invoice_code === code);
    if (!inv) return;

    const link = `${getSiteBase()}/?kode=${encodeURIComponent(inv.invoice_code)}`;
    let body = '';

    if (isPoDpInvoice(inv)) {
        if (inv.status === 'Lunas') {
            body = 'DP Open PO kamu sudah kami terima. Slot kamu terkunci. Sisa pembayaran akan diinfokan admin.';
        } else if (inv.status === 'Menunggu Verifikasi') {
            body = 'Bukti pembayaran DP kamu sudah kami terima dan sedang diverifikasi admin. Mohon tunggu sebentar ya 🙏';
        } else if (inv.status === 'Bukti Ditolak') {
            body = 'Bukti pembayaran DP kamu belum bisa kami terima. Mohon unggah ulang bukti bayar lewat link tagihan di bawah ya.';
        } else if (inv.status === 'Dibatalkan') {
            body = 'Tagihan DP ini sudah dibatalkan karena slot dilepas. Kalau ini bukan kamu, balas pesan ini ya.';
        } else {
            body = `Tagihan DP sebesar ${formatRupiah(calculateInvoicePenalty(inv).totalAmount)} masih menunggu pembayaran. Slot ditahan 24 jam.`;
        }
    } else if (inv.status === 'Lunas') {
        body = inv.delivery_option === 'ditimbun'
            ? 'Pembayaranmu sudah LUNAS dan barang akan ditimbun dulu sesuai pilihanmu. Terima kasih! ✨'
            : 'Pembayaranmu sudah LUNAS. Jangan lupa lanjutkan checkout packing Shopee lewat link tagihan di bawah ya 🛍️';
    } else if (inv.status === 'Menunggu Verifikasi') {
        body = 'Bukti pembayaranmu sudah kami terima dan sedang diverifikasi admin. Mohon tunggu sebentar ya 🙏';
    } else if (inv.status === 'Bukti Ditolak') {
        body = 'Bukti pembayaranmu belum bisa kami terima (buram / nominal tidak sesuai). Mohon unggah ulang bukti bayar lewat link tagihan di bawah ya.';
    } else if (inv.status === 'Dibatalkan') {
        body = 'Pesanan ini sudah dibatalkan dan stok sudah dikembalikan. Kalau ini bukan kamu, balas pesan ini ya.';
    } else {
        const penaltyNote = isStockpileInvoice(inv)
            ? 'Barang ditimbun bebas denda'
            : 'Bebas denda 3 hari sejak tagihan dibuat';
        body = `Tagihanmu sebesar ${formatRupiah(calculateInvoicePenalty(inv).totalAmount)} masih menunggu pembayaran. ${penaltyNote}, tapi pesanan otomatis dibatalkan setelah 1x24 jam.`;
    }

    document.getElementById('notify-subtitle').textContent = `${inv.invoice_code} • ${inv.customer_name || 'customer'}`;
    const expiryNote = inv.status === 'Belum Bayar' && isMarketplaceOrder(inv)
        ? '\n\nCatatan: pesanan otomatis dibatalkan kalau belum dibayar dalam 1x24 jam.'
        : '';

    document.getElementById('notify-text').value =
        `Halo ${inv.customer_name || 'Kak'}! Ini update pesanan PICIQUW kamu.\n\nKode tagihan: ${inv.invoice_code}\n\n${body}${expiryNote}\n\nCek tagihan: ${link}`;
    openModal('notify-modal');
}

function shareNotifyTo(channel) {
    const text = (document.getElementById('notify-text')?.value || '').trim();
    if (!text) {
        showToast('Pesan masih kosong.', 'error');
        return;
    }

    const url = channel === 'telegram'
        ? `https://t.me/share/url?url=${encodeURIComponent(getSiteBase())}&text=${encodeURIComponent(text)}`
        : `https://line.me/R/msg/text/?${encodeURIComponent(text)}`;

    window.open(url, '_blank', 'noopener');
}

// LINE mengirim nama sebagai `name`, bukan `full_name`, sehingga profil yang
// dibuat trigger database bisa kosong. Saat akun LINE masuk, nama dari akun
// diisikan sekali ke profil supaya daftar pelanggan admin tidak "Tanpa nama".
async function syncLineProfileName() {
    if (!sb || !state.customer?.is_line) return;
    if (String(state.profile?.full_name || '').trim()) return;

    const name = String(state.customer.name || '').trim().slice(0, 80);
    if (!name) return;

    const payload = {
        user_id: state.customer.id,
        email: state.customer.email || '',
        full_name: name,
        updated_at: new Date().toISOString()
    };

    try {
        const { error } = await sb.from('profiles').upsert(payload, { onConflict: 'user_id' });
        if (error) {
            console.warn('Gagal mengisi nama profil LINE:', error.message);
            return;
        }
        state.profile = { ...(state.profile || {}), ...payload };
    } catch (err) {
        console.warn('Gagal mengisi nama profil LINE:', err?.message || err);
    }
}

function fetchMyProfile() {
    if (!sb || !state.customer) return Promise.resolve(null);

    return sb.from('profiles').select('*').eq('user_id', state.customer.id).maybeSingle()
        .then(({ data, error }) => {
            if (error) {
                console.warn('Gagal memuat profil:', error.message);
                return null;
            }
            return data || null;
        })
        .catch(err => {
            console.warn('Gagal memuat profil:', err?.message || err);
            return null;
        });
}

async function openMyInvoice(code) {
    let invoice = state.myInvoices.find(row => row.invoice_code === code);
    if (!invoice) return;

    // Buka tagihan yang sudah lewat batas bayar: batalkan dulu supaya customer
    // tidak bisa lagi mengirim bukti pembayaran.
    if (invoice.status === 'Belum Bayar' && isOrderExpired(invoice)) {
        await sweepExpiredOrders();
        invoice = state.myInvoices.find(row => row.invoice_code === code) || invoice;
    }

    state.activeCustomerInvoice = invoice;
    state.formInvoiceKey = null;   // isi form bukti bayar mengikuti tagihan yang dibuka
    document.getElementById('invoice-not-found').classList.add('hidden');
    switchPage('billing');
    renderCustomerInvoiceResult();
    document.getElementById('customer-invoice-result').scrollIntoView({ behavior: 'smooth', block: 'start' });
}

function openLoginModal() {
    document.getElementById('admin-password-input').value = '';
    document.getElementById('login-error').classList.add('hidden');
    newCaptcha('admin');
    openModal('login-modal');
    setTimeout(() => document.getElementById('admin-email-input').focus(), 100);
}

// Pesan error login. Kegagalan karena email/password (atau akun bukan admin) tetap dibuat umum
// supaya tidak membocorkan info akun; penyebab teknis (koneksi, kunci, konfirmasi email) dijelaskan.
function describeLoginError(error) {
    const generic = 'Email atau password salah!';
    let host = '(SUPABASE_URL tidak valid)';
    try { host = new URL(SUPABASE_URL).host; } catch (_) {}
    console.error('Login admin gagal | project:', host, '| kode:', error?.code || error?.status || '-', '|', error?.message || '(akun bukan admin)');

    if (!error) return generic;

    const msg = String(error.message || '');
    const code = String(error.code || '');
    if (code === 'email_not_confirmed' || /not confirmed/i.test(msg)) {
        return 'Email admin belum dikonfirmasi. Di Supabase buka Authentication > Users, lalu konfirmasi email itu (atau buat ulang user dengan "Auto Confirm User").';
    }
    if (error.status === 0 || /AuthRetryableFetchError|failed to fetch|networkerror|load failed/i.test(`${error.name} ${msg}`)) {
        return 'Tidak bisa terhubung ke Supabase. Periksa SUPABASE_URL di js/config.js dan koneksi internet.';
    }
    if (error.status === 404) {
        return 'Alamat Supabase tidak ditemukan (404). SUPABASE_URL di js/config.js harus berbentuk https://xxxx.supabase.co tanpa /rest/v1.';
    }
    if (error.status === 401 || /api key|apikey|jwt/i.test(msg)) {
        return 'Kunci Supabase tidak valid. Periksa SUPABASE_ANON_KEY di js/config.js (pakai Publishable key).';
    }
    if (error.status === 429 || code === 'over_request_rate_limit') {
        return 'Terlalu banyak percobaan login. Tunggu beberapa menit lalu coba lagi.';
    }
    return generic;
}

async function handleAdminLogin(e) {
    e.preventDefault();
    if (!sb) return;

    const email = document.getElementById('admin-email-input').value.trim();
    const password = document.getElementById('admin-password-input').value;
    const btn = document.getElementById('login-submit-btn');
    const errBox = document.getElementById('login-error');

    if (honeypotFilled('admin-login-extra')) {
        errBox.textContent = 'Verifikasi gagal. Muat ulang halaman lalu coba lagi.';
        errBox.classList.remove('hidden');
        return;
    }

    if (loginGuardBlocked()) {
        errBox.textContent = 'Terlalu banyak percobaan masuk. Coba lagi beberapa menit lagi.';
        errBox.classList.remove('hidden');
        return;
    }

    if (!checkCaptcha('admin')) return;

    btn.disabled = true;
    btn.textContent = 'Memeriksa...';
    errBox.classList.add('hidden');

    const { data, error } = await sb.auth.signInWithPassword({ email, password });

    btn.disabled = false;
    btn.textContent = 'Masuk ke Admin Mode';

    // Cek keanggotaan admin langsung dari database (tabel admins).
    const adminUser = (!error && data?.user) ? await resolveAdmin(data.user) : null;

    if (error) {
        recordLoginFail();
        logLoginFailure(email, 'Login admin gagal');
        errBox.textContent = error.message === 'Invalid login credentials'
            ? 'Email atau password salah!'
            : `Gagal login: ${error.message}`;
        errBox.classList.remove('hidden');
        newCaptcha('admin');
    } else if (!adminUser) {
        recordLoginFail();
        // Password benar, tapi akun tidak lolos pemeriksaan admin. Penyebabnya
        // dibedakan supaya pemilik situs tidak bingung saat database belum siap.
        await sb.auth.signOut();
        logLoginFailure(email, 'Akun bukan admin');
        const lookup = state.adminLookupError || '';
        errBox.textContent = /could not find the table|does not exist|schema cache/i.test(lookup)
            ? 'Password benar, tapi tabel admins belum siap. Jalankan supabase/setup.sql lalu daftarkan email admin di tabel admins.'
            : /permission denied|row-level security/i.test(lookup)
                ? 'Password benar, tapi tabel admins tidak bisa dibaca (aturan RLS). Jalankan ulang supabase/setup.sql supaya policy admin terpasang.'
                : 'Password benar, tapi email ini belum terdaftar di tabel admins.';
        errBox.classList.remove('hidden');
    } else if (await adminSessionNeedsMfa()) {
        // Password benar. Semua admin wajib menyelesaikan 2FA sebelum masuk.
        closeModal('login-modal');
        await startAdminMfaGate(adminUser);
    } else {
        closeModal('login-modal');
        clearLoginGuard();
        noteAdminActivity();
        // Catatan login dibaca bot Telegram untuk mengabari admin.
        sb.rpc('log_admin_login').catch(() => {});
        await refreshAdminRoleInfo();
        await fetchAllData();
        showToast('Selamat datang kembali, Kak! Admin Mode aktif.');
    }
}

async function logoutAdmin() {
    if (!sb) return;
    await sb.auth.signOut();
    state.invoices = [];
    showToast('Berhasil keluar dari Admin Mode.');
}

function openBatchModal() {
    document.getElementById('batch-modal-title').textContent = 'Tambah Batch Baru';
    document.getElementById('edit-batch-id').value = '';
    document.getElementById('batch-group').value = state.selectedGroup === 'boy' ? 'boy' : 'girl';
    document.getElementById('batch-country').value = state.selectedCountry || 'KR';
    const existingCount = state.batches.filter(b =>
        getBatchGroup(b) === state.selectedGroup && getBatchCountry(b) === (state.selectedCountry || 'KR')
    ).length;
    document.getElementById('batch-name').value = `Batch ${existingCount + 1}`;
    document.getElementById('batch-note').value = '';
    document.querySelector('input[name="batch-status"][value="Pre-order (PO)"]').checked = true;
    openModal('batch-modal');
}

function openEditBatchModal(id) {
    const batch = state.batches.find(b => b.id === id);
    if (!batch) return;
    document.getElementById('batch-modal-title').textContent = 'Edit Info Batch';
    document.getElementById('edit-batch-id').value = batch.id;
    document.getElementById('batch-group').value = getBatchGroup(batch);
    document.getElementById('batch-country').value = getBatchCountry(batch);
    document.getElementById('batch-name').value = batch.name;
    document.getElementById('batch-note').value = batch.note || '';
    const radio = document.querySelector(`input[name="batch-status"][value="${batch.status}"]`);
    if (radio) radio.checked = true;
    openModal('batch-modal');
}

async function handleSaveBatch(e) {
    e.preventDefault();
    if (!state.user || !sb) return;

    const id = document.getElementById('edit-batch-id').value;
    const payload = {
        group_type: document.getElementById('batch-group').value === 'boy' ? 'boy' : 'girl',
        country: document.getElementById('batch-country').value,
        name: document.getElementById('batch-name').value.trim(),
        status: document.querySelector('input[name="batch-status"][value]:checked').value,
        note: document.getElementById('batch-note').value.trim()
        // updated_at_server diisi trigger database (jam server), bukan jam perangkat admin.
    };

    closeModal('batch-modal');

    const { error } = id
        ? await sb.from('batches').update(payload).eq('id', id)
        : await sb.from('batches').insert([payload]);

    if (error) {
        console.error(error);
        showToast('Gagal menyimpan data batch.', 'error');
    } else {
        state.selectedGroup = payload.group_type;
        state.selectedCountry = payload.country;
        await fetchAllData();
        showToast(`${payload.name} berhasil disimpan!`);
    }
}

async function quickUpdateStatus(id, newStatus) {
    if (!state.user || !sb) return;
    const { error } = await sb
        .from('batches')
        .update({ status: newStatus })   // updated_at_server diisi trigger database
        .eq('id', id);

    if (error) {
        showToast('Gagal mengubah status.', 'error');
    } else {
        await fetchAllData();
        showToast(`Status diubah ke ${newStatus}`);
    }
}

// Delete Modal
let deleteTarget = { type: null, id: null };
function openDeleteModal(type, id, label) {
    deleteTarget = { type, id };
    document.getElementById('delete-modal-desc').textContent = `Apakah kamu yakin ingin menghapus "${label}"?`;
    openModal('delete-modal');
}

document.getElementById('confirm-delete-btn').addEventListener('click', async () => {
    if (!state.user || !sb || !deleteTarget.id) return;
    const { type, id } = deleteTarget;
    deleteTarget = { type: null, id: null };
    closeModal('delete-modal');

    if (type === 'invoice') {
        if (!state.isOwner) {
            showToast('Hanya owner yang bisa menghapus tagihan.', 'error');
            return;
        }
        const inv = (state.invoices || []).find(row => String(row.id) === String(id));
        if (!await requireAdminReauth(`Menghapus tagihan ${inv?.invoice_code || 'ini'} butuh password admin.`)) return;
    }

    // Primary key tiap tabel berbeda (voucher memakai kode, bukan uuid).
    const tableMap = {
        invoice: { table: 'invoices', pk: 'id' },
        product: { table: 'products', pk: 'id' },
        market_section: { table: 'market_sections', pk: 'id' },
        voucher: { table: 'vouchers', pk: 'code' },
        qna_item: { table: 'qna_items', pk: 'id' },
        qna_category: { table: 'qna_categories', pk: 'id' },
        batch: { table: 'batches', pk: 'id' }
    };
    const target = tableMap[type] || tableMap.batch;
    const table = target.table;

    // Admin grup hanya boleh menghapus produk grupnya sendiri.
    const deleteScope = getScopedAdminGroup();
    if (type === 'product' && deleteScope) {
        const productRow = (state.products || []).find(p => String(p.id) === String(id));
        if (!productRow || getProductGroup(productRow) !== deleteScope) {
            showToast(`${scopedAdminRoleLabel()} hanya bisa menghapus produk ${groupLabel(deleteScope)}.`, 'error');
            return;
        }
    }

    // Foto produk harus ikut dihapus dari storage, bukan hanya barisnya dari tabel.
    let storageUrls = [];
    if (type === 'product') {
        const { data: productRow } = await sb.from('products').select('image_url').eq('id', id).maybeSingle();
        storageUrls = [productRow?.image_url];
    }

    const { error } = type === 'invoice'
        ? await sb.rpc('admin_delete_invoice', { p_id: id })
        : await sb.from(table).delete().eq(target.pk, id);

    if (!error && storageUrls.length > 0) {
        await deleteStorageUrls(storageUrls);
    }
    if (!error && type === 'product') {
        state.cart = state.cart.filter(item => item.product_id !== id);
        saveCart();
    }
    if (error) {
        reportDeniedAccess(type === 'invoice' ? 'Hapus tagihan' : 'Hapus data admin', error);
        showToast('Gagal menghapus data.', 'error');
    } else {
        await fetchAllData();
        // Jangan tampilkan pesan sukses kalau tagihan ternyata masih ada.
        if (type === 'invoice' && (state.invoices || []).some(inv => inv.id === id)) {
            showToast('Tagihan gagal dihapus. Muat ulang halaman lalu coba lagi.', 'error');
            return;
        }
        // Baris yang dihapus juga harus hilang dari daftar "Kelola Section" yang sedang terbuka.
        if (!document.getElementById('section-manager-modal')?.classList.contains('hidden')) {
            renderSectionManagerList();
        }
        if (!document.getElementById('qna-manager-modal')?.classList.contains('hidden')) {
            renderQnaManager();
            renderQnaPills();
            renderQnaSection();
        }
        showToast('Data berhasil dihapus.');
    }
});

// Country Settings
async function toggleCountryComingSoon(countryCode = state.selectedCountry) {
    if (!state.user || !sb) return;
    if (!state.isOwner) {
        showToast('Hanya owner yang bisa mengubah pengaturan negara.', 'error');
        return;
    }
    const nextVal = !state.comingSoonMap[countryCode];
    const { error } = await sb.from('country_settings').upsert({ country: countryCode, coming_soon: nextVal });

    if (error) {
        showToast('Gagal mengubah status negara.', 'error');
    } else {
        state.comingSoonMap[countryCode] = nextVal;
        renderAll();
        renderSettingsCountryList();
        showToast(`Status ${countryCode} diperbarui!`);
    }
}

function openSettingsModal() {
    if (!state.user || !state.isOwner) {
        showToast('Hanya owner yang bisa mengubah pengaturan negara.', 'error');
        return;
    }
    renderSettingsCountryList();
    renderSettingsRateForm();
    openModal('settings-modal');
}

// --- Kurs kalkulator (disimpan di country_settings) ---
function getSettingsRateCountry() {
    return document.getElementById('settings-rate-country')?.value || 'KR';
}

function renderSettingsRateForm() {
    const select = document.getElementById('settings-rate-country');
    if (!select) return;

    if (!select.options.length) {
        select.innerHTML = Object.entries(SIM_COUNTRY_RATES)
            .map(([code, info]) => `<option value="${code}">${escapeHtml(info.name)}</option>`)
            .join('');
    }

    const code = SIM_COUNTRY_RATES[getSettingsRateCountry()] ? getSettingsRateCountry() : 'KR';
    const rates = getSimulationRates(code);

    const kursInput = document.getElementById('settings-rate-kurs');
    if (kursInput) kursInput.value = rates.kurs;

    const hint = document.getElementById('settings-rate-kurs-hint');
    if (hint) {
        const updatedAt = state.simOverrides[code]?.updatedAt;
        const tanggal = updatedAt ? new Date(updatedAt).toLocaleDateString('id-ID', { day: 'numeric', month: 'short', year: 'numeric' }) : '';
        hint.textContent = `${rates.symbol}1 = ${formatRupiah(rates.kurs)}${tanggal ? ` · diperbarui ${tanggal}` : ''}`;
    }

    const status = document.getElementById('settings-rate-status');
    if (status) status.textContent = rates.custom ? 'Nilai khusus admin' : 'Nilai bawaan';
}

async function saveCountryRate(reset = false) {
    if (!state.user || !sb) {
        showToast('Masuk sebagai admin dulu untuk mengubah kurs.', 'error');
        return;
    }
    if (!state.isOwner) {
        showToast('Hanya owner yang bisa mengubah kurs negara.', 'error');
        return;
    }

    const code = SIM_COUNTRY_RATES[getSettingsRateCountry()] ? getSettingsRateCountry() : 'KR';
    const base = SIM_COUNTRY_RATES[code];

    let kurs = base.kurs;

    if (!reset) {
        kurs = Number(document.getElementById('settings-rate-kurs')?.value);
        if (!(kurs > 0)) return showToast('Kurs harus lebih dari 0.', 'error');
    }

    const updatedAt = new Date().toISOString();
    let { error } = await sb.from('country_settings').upsert({ country: code, kurs, kurs_updated_at: updatedAt });

    // Database lama belum punya kolom kurs_updated_at: simpan kursnya saja.
    if (error) {
        const retry = await sb.from('country_settings').upsert({ country: code, kurs });
        error = retry.error;
    }

    if (error) {
        showToast('Gagal menyimpan kurs. Pastikan kolom kurs sudah ada di database.', 'error');
        return;
    }

    state.simOverrides[code] = { kurs, updatedAt };
    renderSettingsRateForm();
    if (!document.getElementById('page-simulasi')?.classList.contains('hidden')) renderSimulationPage();
    showToast(`Kurs ${base.name} disimpan: ${base.symbol}1 = ${formatRupiah(kurs)}`);
}

function renderSettingsCountryList() {
    const container = document.getElementById('settings-country-list');
    container.innerHTML = COUNTRIES.map(c => {
        const isCS = state.comingSoonMap[c.code];
        return `
            <div class="flex items-center justify-between p-3 rounded-2xl bg-slate-50 border border-slate-100">
                <div class="flex items-center gap-2.5 text-xs font-bold text-slate-700">
                    ${c.flag}
                    <span>${c.name} (${c.fullName})</span>
                </div>
                <button 
                    type="button"
                    data-act="toggleCountryComingSoon" data-act-args="${encodeURIComponent(JSON.stringify([(c.code)]))}"
                    class="px-3.5 py-1.5 rounded-xl text-xs font-extrabold transition ${
                        isCS ? 'bg-lilac-100 text-lilac-700 hover:bg-lilac-200' : 'bg-tosca-100 text-tosca-700 hover:bg-tosca-200'
                    }"
                >
                    ${isCS ? 'Coming Soon' : 'Aktif'}
                </button>
            </div>
        `;
    }).join('');
}

// Helpers
// ====== OPSI BARANG: CO SHOPEE / DITIMBUN ======
function getDeliveryLabel(option) {
    if (option === 'co_shopee') return 'CO Shopee';
    if (option === 'ditimbun') return 'Ditimbun';
    return 'Belum memilih';
}

function getDeliveryBadgeHtml(option) {
    if (option === 'co_shopee') {
        return `<span class="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-extrabold bg-orange-100 text-orange-700 border border-orange-200">🛍️ CO Shopee</span>`;
    }
    if (option === 'ditimbun') {
        return `<span class="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-extrabold bg-lilac-100 text-lilac-700 border border-lilac-200">📦 Ditimbun</span>`;
    }
    return `<span class="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-slate-100 text-slate-500 border border-slate-200">❔ Opsi barang belum dipilih</span>`;
}

function setDeliveryOptionRadio(value) {
    document.querySelectorAll('input[name="delivery-option"]').forEach(r => {
        r.checked = r.value === value;
    });
    const err = document.getElementById('delivery-option-error');
    if (err) err.classList.add('hidden');
}

function toggleInvoiceShopeeLinkVisibility() {
    const opt = document.getElementById('inv-delivery-option-input').value;
    document.getElementById('inv-shopee-link-wrap').classList.toggle('hidden', opt === 'ditimbun');
}

function toggleLunasShopeeVisibility() {
    const isStockpile = document.getElementById('lunas-delivery-option-input').value === 'ditimbun';
    document.getElementById('lunas-shopee-wrap').classList.toggle('hidden', isStockpile);
    document.getElementById('lunas-stockpile-note').classList.toggle('hidden', !isStockpile);
}

function normalizeUrl(url) {
    if (!url) return '';
    const trimmed = String(url).trim();
    if (!trimmed) return '';
    return /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
}

function formatRupiah(num) {
    return 'Rp ' + Number(num || 0).toLocaleString('id-ID');
}

function formatDisplayDateTime(dateObj) {
    if (!dateObj || isNaN(dateObj.getTime())) return '-';
    const months = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des'];
    return `${dateObj.getDate()} ${months[dateObj.getMonth()]} ${dateObj.getFullYear()}, ${String(dateObj.getHours()).padStart(2, '0')}:${String(dateObj.getMinutes()).padStart(2, '0')}`;
}

// Tampilkan waktu dari kolom timestamptz server. Kalau yang tersimpan masih teks lama
// (format "29 Nov 2026, 14:35"), tampilkan apa adanya supaya tidak jadi "Invalid Date".
function formatTimestampOrRaw(value, fallback = 'Baru saja') {
    if (!value) return fallback;
    const parsed = new Date(value);
    return isNaN(parsed.getTime()) ? String(value) : formatDisplayDateTime(parsed);
}

function escapeHtml(str) {
    if (!str) return '';
    return String(str).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#039;');
}

// ==================== MARKETPLACE (READY STOCK) ====================
// Customer memesan produk -> RPC create_marketplace_order membuat tagihan PCQ-MKT-...,
// lalu pembayaran memakai alur Cek Tagihan yang sudah ada (QRIS/transfer + bukti bayar).
// Produk yang boleh dilihat (customer hanya melihat yang aktif; admin melihat semua).
function getMarketBaseProducts() {
    return state.user ? state.products : state.products.filter(p => p.is_active);
}

function getMarketGroupProducts() {
    const group = state.marketGroup === 'boy' ? 'boy' : 'girl';
    return getMarketBaseProducts().filter(p => getProductGroup(p) === group);
}

function getMarketCategories() {
    const categories = getMarketGroupProducts()
        .map(p => (p.category || '').trim())
        .filter(Boolean);
    return [...new Set(categories)].sort((a, b) => a.localeCompare(b, 'id'));
}

// Daftar semua foto produk: cover (image_url) + galeri (image_urls), tanpa duplikat.
function getProductImages(product) {
    if (!product) return [];
    const list = [product.image_url, ...(Array.isArray(product.image_urls) ? product.image_urls : [])];
    return [...new Set(list.map(safeHttpUrl).filter(Boolean))];
}

// Rentang harga untuk filter katalog. Angka dalam rupiah.
const MARKET_PRICE_RANGES = {
    'ALL': null,
    'under-150': { min: 0, max: 150000 },
    '150-400': { min: 150000, max: 400000 },
    'over-400': { min: 400000, max: Infinity }
};

// Besar diskon (0..1) untuk urutan "Diskon Besar".
function discountRatio(product) {
    const price = Number(product.price) || 0;
    const original = Number(product.original_price) || 0;
    return (original > price && price > 0) ? (original - price) / original : 0;
}

function getVisibleProducts() {
    const keyword = (state.marketSearch || '').trim().toLowerCase();
    let list = getMarketGroupProducts();

    // Filter "Wishlist": hanya produk yang ada di wishlist (akun atau perangkat).
    if (state.marketWishlistOnly) {
        const saved = new Set(state.wishlist || []);
        list = list.filter(p => saved.has(p.id));
    }

    if (state.marketCategory !== 'ALL') {
        list = list.filter(p => (p.category || '').trim() === state.marketCategory);
    }

    // Filter negara asal (kolom origin_country di tabel products).
    if (state.marketCountry !== 'ALL') {
        list = list.filter(p => (p.origin_country || '').trim() === state.marketCountry);
    }

    // Filter grup/artis (kolom artist di tabel products).
    if (state.marketArtist !== 'ALL') {
        list = list.filter(p => (p.artist || '').trim() === state.marketArtist);
    }

    // Filter rentang harga produk.
    const range = MARKET_PRICE_RANGES[state.marketPriceRange];
    if (range) {
        list = list.filter(p => {
            const value = Number(p.price) || 0;
            return value >= range.min && value < range.max;
        });
    }

    if (keyword) {
        list = list.filter(p =>
            `${p.name || ''} ${p.category || ''} ${p.artist || ''} ${p.description || ''}`.toLowerCase().includes(keyword)
        );
    }

    const sorted = list.slice();
    switch (state.marketSort) {
        case 'price_asc':  sorted.sort((a, b) => Number(a.price) - Number(b.price)); break;
        case 'price_desc': sorted.sort((a, b) => Number(b.price) - Number(a.price)); break;
        case 'discount':   sorted.sort((a, b) => discountRatio(b) - discountRatio(a)); break;
        default:           sorted.sort((a, b) => new Date(b.created_at || 0) - new Date(a.created_at || 0));
    }
    return sorted;
}

function handleMarketSearchInput(value) {
    state.marketSearch = value;
    scheduleMarketSearch();
}

function handleMarketSortChange(value) {
    state.marketSort = value;
    renderMarketplace();
}

function setMarketCategory(category) {
    state.marketCategory = category;
    renderMarketplace();
}

function setMarketCountry(country) {
    state.marketCountry = country;
    renderMarketplace();
}

function setMarketArtist(artist) {
    state.marketArtist = artist;
    renderMarketplace();
}

function setMarketGroup(group) {
    state.marketGroup = group === 'boy' ? 'boy' : 'girl';
    state.marketArtist = 'ALL';
    state.marketCategory = 'ALL';
    state.marketCountry = 'ALL';
    state.marketPriceRange = 'ALL';
    state.marketWishlistOnly = false;
    renderMarketplace();
}

function renderMarketGroups() {
    const container = document.getElementById('market-group-tabs');
    const note = document.getElementById('market-group-note');
    if (!container) return;

    const base = getMarketBaseProducts();
    const groups = [
        { code: 'girl', label: 'Girl Group', icon: '🎀' },
        { code: 'boy', label: 'Boy Group', icon: '💙' }
    ];
    container.innerHTML = groups.map(group => {
        const active = state.marketGroup === group.code;
        const count = base.filter(p => getProductGroup(p) === group.code).length;
        return `<button type="button" role="tab" aria-selected="${active ? 'true' : 'false'}" data-act="setMarketGroup" data-act-args="${encodeURIComponent(JSON.stringify([group.code]))}" class="inline-flex items-center gap-1.5 px-3.5 sm:px-4 py-2 rounded-xl text-xs font-extrabold transition ${active ? 'bg-purple-600 text-white shadow-sm' : 'text-slate-600 hover:bg-white'} ">
            <span aria-hidden="true">${group.icon}</span>
            <span>${group.label}</span>
            <span class="px-1.5 py-0.5 rounded-full text-[10px] font-black ${active ? 'bg-white/25 text-white' : 'bg-purple-100 text-purple-700'}">${count}</span>
        </button>`;
    }).join('');

    if (note) note.textContent = state.marketGroup === 'boy'
        ? 'Produk Boy Group PICIQUW'
        : 'Produk Girl Group PICIQUW';
}

function handleMarketPriceFilterChange(value) {
    state.marketPriceRange = MARKET_PRICE_RANGES[value] === undefined ? 'ALL' : value;
    renderMarketplace();
}

// Chip negara asal, dibangun dari produk yang punya kolom origin_country.
function renderMarketCountries() {
    const wrap = document.getElementById('market-countries-wrap');
    const container = document.getElementById('market-countries');
    if (!wrap || !container) return;

    const countries = [...new Set(getMarketGroupProducts()
        .map(p => (p.origin_country || '').trim())
        .filter(Boolean))].sort((a, b) => a.localeCompare(b, 'id'));

    if (state.marketCountry !== 'ALL' && !countries.includes(state.marketCountry)) {
        state.marketCountry = 'ALL';
    }

    wrap.classList.toggle('hidden', countries.length === 0);
    if (countries.length === 0) return;

    const chips = [{ key: 'ALL', label: 'Semua negara' }, ...countries.map(c => ({ key: c, label: c }))];
    container.innerHTML = chips.map(chip => {
        const active = state.marketCountry === chip.key;
        const style = active
            ? 'bg-purple-600 text-white border-purple-600 shadow-sm'
            : 'bg-white text-slate-600 border-slate-200 hover:border-purple-300 hover:bg-purple-50';
        return `<button type="button" data-market-country="${escapeHtml(chip.key)}" class="${style} px-3.5 py-1.5 rounded-full border text-xs font-semibold transition whitespace-nowrap">${escapeHtml(chip.label)}</button>`;
    }).join('');
}

// Chip grup/artis, dibangun dari kolom artist pada produk yang sudah terisi.
function renderMarketArtists() {
    const wrap = document.getElementById('market-artists-wrap');
    const container = document.getElementById('market-artists');
    if (!wrap || !container) return;

    const artists = [...new Set(getMarketGroupProducts()
        .map(p => (p.artist || '').trim())
        .filter(Boolean))].sort((a, b) => a.localeCompare(b, 'id'));

    if (state.marketArtist !== 'ALL' && !artists.includes(state.marketArtist)) {
        state.marketArtist = 'ALL';
    }

    wrap.classList.toggle('hidden', artists.length === 0);
    if (artists.length === 0) return;

    const chips = [{ key: 'ALL', label: 'Semua grup' }, ...artists.map(name => ({ key: name, label: name }))];
    container.innerHTML = chips.map(chip => {
        const active = state.marketArtist === chip.key;
        const style = active
            ? 'bg-pink-700 text-white border-pink-700 shadow-sm'
            : 'bg-white text-slate-600 border-slate-200 hover:border-pink-300 hover:bg-pink-50';
        return `<button type="button" data-market-artist="${escapeHtml(chip.key)}" class="${style} px-3.5 py-1.5 rounded-full border text-xs font-semibold transition whitespace-nowrap">${escapeHtml(chip.label)}</button>`;
    }).join('');
}

// Chip kategori dibangun dari data produk, jadi admin tidak perlu mengurus daftar kategori terpisah.
function renderMarketCategories() {
    const wrap = document.getElementById('market-categories-wrap');
    const container = document.getElementById('market-categories');
    if (!wrap || !container) return;

    const categories = getMarketCategories();
    if (state.marketCategory !== 'ALL' && !categories.includes(state.marketCategory)) {
        state.marketCategory = 'ALL';
    }

    const chips = [{ key: 'ALL', label: 'Semua' }, ...categories.map(c => ({ key: c, label: c }))];
    wrap.classList.toggle('hidden', chips.length <= 1);

    container.innerHTML = chips.map(chip => {
        const active = state.marketCategory === chip.key;
        const style = active
            ? 'bg-lilac-600 text-white border-lilac-500 shadow-sm'
            : 'bg-white text-slate-600 border-slate-200 hover:border-lilac-300 hover:bg-lilac-50';
        return `<button type="button" data-market-category="${escapeHtml(chip.key)}" class="${style} px-3.5 sm:px-4 py-1.5 rounded-full border text-xs sm:text-[13px] font-semibold transition whitespace-nowrap">${escapeHtml(chip.label)}</button>`;
    }).join('');
}

// Kartu ringkas untuk baris rekomendasi (dipakai customer & admin).
function marketCardHtml(product, compact = false) {
    const image = safeHttpUrl(product.image_url);
    const stock = Number(product.stock) || 0;
    const soldOut = Boolean(product.is_sold_out) || stock <= 0;
    const showStock = product.show_stock !== false;
    const sold = Number(product.sold_count) || 0;
    const price = Number(product.price) || 0;
    const originalPrice = Number(product.original_price) || 0;
    const hasDiscount = originalPrice > price && price > 0;
    const discountPercent = hasDiscount ? Math.max(1, Math.round((1 - price / originalPrice) * 100)) : 0;

    const media = image
        ? `<img src="${escapeHtml(image)}"${optimizedImgAttrs(image, [256, 384, 640], '(max-width: 640px) 45vw, 300px')} alt="${escapeHtml(product.name)}" loading="lazy" decoding="async" class="w-full ${compact ? 'h-32 sm:h-36' : 'h-40'} object-cover">`
        : `<div class="w-full ${compact ? 'h-32 sm:h-36' : 'h-40'} flex items-center justify-center text-purple-300 bg-purple-50"><i data-lucide="image-off" class="w-8 h-8"></i></div>`;

    const action = state.user
        ? (canAdminManageProduct(product)
            ? `<button type="button" data-act="openProductModal" data-act-args="${encodeURIComponent(JSON.stringify([(product.id)]))}" class="text-[11px] font-extrabold text-slate-500 hover:text-slate-700 shrink-0">Edit</button>`
            : '<span class="text-[11px] font-extrabold text-slate-400 shrink-0">Lihat</span>')
        : soldOut
            ? `<span class="text-[11px] font-extrabold text-rose-500 shrink-0">Sold Out</span>
               <button type="button" data-act="openRestockQuick" data-act-args="${encodeURIComponent(JSON.stringify([(product.id)]))}" title="Kabari saat restock" aria-label="Kabari saat restock" class="shrink-0 p-1 rounded-lg text-rose-600 hover:bg-rose-50 transition"><i data-lucide="bell" class="w-3.5 h-3.5"></i></button>`
            : `<button type="button" data-act="openCheckoutModal" data-act-args="${encodeURIComponent(JSON.stringify([(product.id)]))}" class="text-[11px] font-extrabold text-purple-700 hover:text-purple-800 shrink-0">Beli</button>`;

    const wishlisted = isWishlisted(product.id);
    const heartButton = state.user
        ? ''
        : `<button type="button" data-act="toggleWishlistFromCard" data-act-args="${encodeURIComponent(JSON.stringify(["$event", (product.id)]))}" title="${wishlisted ? 'Hapus dari wishlist' : 'Tambah ke wishlist'}" aria-label="Wishlist" class="shrink-0 p-1 rounded-lg ${wishlisted ? 'text-rose-500 bg-rose-50' : 'text-slate-300 hover:text-rose-500'} transition"><i data-lucide="heart" class="w-3.5 h-3.5"></i></button>`;

    return `
        <div data-market-card="${escapeHtml(product.id)}" class="snap-start shrink-0 w-36 sm:w-44 mk-card rounded-2xl overflow-hidden flex flex-col cursor-pointer">
            <div class="relative bg-purple-50">
                ${media}
                ${soldOut ? '<span class="absolute top-2 left-2 px-2 py-0.5 rounded-full bg-rose-600 text-white border border-rose-700 text-[10px] font-extrabold uppercase tracking-wide">Sold Out</span>' : ''}
                ${hasDiscount ? `<span class="absolute top-2 right-2 px-1.5 py-0.5 rounded-full bg-purple-600 text-white text-[9px] font-extrabold shadow-sm">-${discountPercent}%</span>` : ''}
            </div>
            <div class="p-2.5 flex-1 flex flex-col gap-1">
                <h3 class="font-bold text-[11px] sm:text-xs text-slate-800 leading-snug line-clamp-2">${escapeHtml(product.name)}</h3>
                <div class="mt-auto pt-1 flex items-center justify-between gap-1">
                    <div class="min-w-0">
                        <span class="font-display font-black text-xs sm:text-sm text-purple-700">${formatRupiah(product.price)}</span>
                        ${hasDiscount ? `<span class="block text-[9px] sm:text-[10px] text-slate-400 line-through leading-none">${formatRupiah(originalPrice)}</span>` : ''}
                    </div>
                    <div class="flex items-center gap-1 shrink-0">
                        ${heartButton}
                        ${action}
                    </div>
                </div>
                <span class="text-[10px] text-slate-400 font-semibold">${sold} terjual${showStock && !soldOut ? ` · Stok ${stock}` : ''}</span>
            </div>
        </div>`;
}

const SECTION_SORT_LABELS = {
    manual: 'Sesuai urutan saya',
    sold: 'Terjual terbanyak',
    price_asc: 'Harga termurah',
    newest: 'Produk terbaru'
};

let sectionDraft = null;

function getSectionsSorted() {
    return (state.marketSections || [])
        .slice()
        .sort((a, b) => (Number(a.display_order) || 0) - (Number(b.display_order) || 0));
}

function getSectionItems(sectionId) {
    return (state.marketSectionItems || [])
        .filter(item => item.section_id === sectionId)
        .sort((a, b) => (Number(a.position) || 0) - (Number(b.position) || 0));
}

// Produk pada satu baris: hanya yang dipilih admin, urut sesuai sort_mode.
function getSectionProducts(section) {
    const byId = new Map(getMarketGroupProducts().map(p => [p.id, p]));
    const items = getSectionItems(section.id);
    const positions = new Map(items.map((item, index) => [item.product_id, index]));

    const selected = items.map(item => byId.get(item.product_id)).filter(Boolean);
    const mode = section.sort_mode || 'manual';

    if (mode === 'sold') {
        selected.sort((a, b) => (Number(b.sold_count) || 0) - (Number(a.sold_count) || 0));
    } else if (mode === 'price_asc') {
        selected.sort((a, b) => Number(a.price) - Number(b.price));
    } else if (mode === 'newest') {
        selected.sort((a, b) => new Date(b.created_at || 0) - new Date(a.created_at || 0));
    } else {
        selected.sort((a, b) => (positions.get(a.id) ?? 0) - (positions.get(b.id) ?? 0));
    }

    return selected.slice(0, Math.max(1, Number(section.max_items) || 8));
}

// Semua baris aktif dirender berurutan; baris kosong otomatis tidak tampil.
function renderMarketFeatured() {
    const container = document.getElementById('market-featured');
    if (!container) return;

    // Klik kartu membuka detail produk. Tombol di dalam kartu (hati, Beli, Edit)
    // tidak ikut membuka detail.
    if (container.dataset.clickReady !== '1') {
        container.dataset.clickReady = '1';
        container.addEventListener('click', (event) => {
            if (event.target.closest('button, a, input, select')) return;
            const card = event.target.closest('[data-market-card]');
            if (!card) return;
            const productId = card.dataset.marketCard;
            if (productId && typeof openProductDetail === 'function') openProductDetail(productId);
        });
    }

    const featuredHtml = getSectionsSorted()
        .filter(section => section.is_active)
        .map(section => {
            const products = getSectionProducts(section);
            if (products.length === 0) return '';

            return `
                <section>
                    <div class="flex items-end justify-between gap-3 mb-3">
                        <div class="min-w-0">
                            <h2 class="font-display font-black text-lg sm:text-2xl text-slate-800">${escapeHtml(section.title || '')}</h2>
                            ${section.subtitle ? `<p class="text-[11px] sm:text-sm text-slate-500 font-medium">${escapeHtml(section.subtitle)}</p>` : ''}
                        </div>
                        <button type="button" data-market-see-all class="text-xs sm:text-sm font-extrabold text-orange-600 hover:text-orange-700 shrink-0 transition">Lihat semua</button>
                    </div>
                    <div class="flex gap-3 sm:gap-4 overflow-x-auto pb-2 snap-x">
                        ${products.map(p => marketCardHtml(p, true)).join('')}
                    </div>
                </section>`;
        })
        .join('');
    setHtmlIfChanged(container, featuredHtml);

    refreshIcons();
}

// ---------- Admin: kelola baris rekomendasi ----------

function openSectionManagerModal() {
    if (!state.user) return;
    renderSectionManagerList();
    openModal('section-manager-modal');
}

function renderSectionManagerList() {
    const list = document.getElementById('section-manager-list');
    if (!list) return;

    const sections = getSectionsSorted();

    if (sections.length === 0) {
        list.innerHTML = `<p class="text-xs text-slate-400 font-medium text-center py-4">Belum ada baris. Klik "Tambah Section" untuk membuat baris pertama.</p>`;
        return;
    }

    list.innerHTML = sections.map((section, index) => {
        const count = getSectionItems(section.id).length;
        const meta = [
            `${count} produk`,
            SECTION_SORT_LABELS[section.sort_mode] || SECTION_SORT_LABELS.manual,
            section.is_active ? null : 'Disembunyikan',
            count === 0 ? 'tidak tampil (kosong)' : null
        ].filter(Boolean).join(' • ');

        return `
            <div class="flex items-center gap-2 p-2.5 rounded-2xl border-2 border-slate-200 bg-white">
                <div class="flex flex-col gap-1 shrink-0">
                    <button type="button" data-section-move="up" data-section-id="${escapeHtml(section.id)}" ${index === 0 ? 'disabled' : ''} class="w-6 h-6 rounded-lg bg-slate-100 text-slate-600 text-[11px] font-black disabled:opacity-30">↑</button>
                    <button type="button" data-section-move="down" data-section-id="${escapeHtml(section.id)}" ${index === sections.length - 1 ? 'disabled' : ''} class="w-6 h-6 rounded-lg bg-slate-100 text-slate-600 text-[11px] font-black disabled:opacity-30">↓</button>
                </div>
                <div class="min-w-0 flex-1">
                    <p class="font-extrabold text-xs sm:text-sm text-slate-800 truncate">${escapeHtml(section.title || '(tanpa judul)')}</p>
                    <p class="text-[10px] sm:text-[11px] text-slate-400 font-semibold truncate">${escapeHtml(meta)}</p>
                </div>
                <button type="button" data-section-edit="${escapeHtml(section.id)}" class="px-2.5 py-1.5 rounded-xl bg-white border border-slate-200 hover:bg-slate-50 text-slate-700 text-[11px] font-extrabold shrink-0">Edit</button>
                <button type="button" data-delete-type="market_section" data-delete-id="${escapeHtml(section.id)}" data-delete-label="${escapeHtml(section.title || 'baris ini')}" class="px-2.5 py-1.5 rounded-xl bg-rose-50 border border-rose-200 hover:bg-rose-100 text-rose-700 text-[11px] font-extrabold shrink-0">Hapus</button>
            </div>`;
    }).join('');

    lucide.createIcons();
}

async function moveSection(sectionId, direction) {
    if (!state.user || !sb) return;

    const sections = getSectionsSorted();
    const index = sections.findIndex(section => section.id === sectionId);
    const target = direction === 'up' ? index - 1 : index + 1;
    if (index < 0 || target < 0 || target >= sections.length) return;

    [sections[index], sections[target]] = [sections[target], sections[index]];

    // Tulis ulang seluruh urutan (1..n) supaya tidak terjebak di display_order yang sama.
    const results = await Promise.all(sections.map((section, position) =>
        sb.from('market_sections').update({ display_order: position + 1 }).eq('id', section.id)
    ));

    if (results.some(result => result.error)) {
        showToast('Gagal mengubah urutan baris.', 'error');
        return;
    }

    await fetchAllData();
    renderSectionManagerList();
}

function openSectionEditorModal(sectionId) {
    if (!state.user) return;

    const section = sectionId ? getSectionsSorted().find(item => item.id === sectionId) : null;

    sectionDraft = {
        id: section ? section.id : null,
        items: section ? getSectionItems(section.id).map(item => item.product_id) : []
    };

    const heading = document.getElementById('section-editor-heading');
    if (heading) heading.textContent = section ? 'Edit Baris Rekomendasi' : 'Baris Rekomendasi Baru';

    document.getElementById('section-title-input').value = section ? (section.title || '') : '';
    document.getElementById('section-subtitle-input').value = section ? (section.subtitle || '') : '';
    document.getElementById('section-sort-input').value = section ? (section.sort_mode || 'manual') : 'manual';
    document.getElementById('section-max-input').value = section ? (Number(section.max_items) || 8) : 8;
    document.getElementById('section-active-input').checked = section ? Boolean(section.is_active) : true;
    document.getElementById('section-product-search').value = '';

    renderSectionEditorLists();
    openModal('section-editor-modal');
}

function closeSectionEditor() {
    sectionDraft = null;
    closeModal('section-editor-modal');
}

function renderSectionEditorLists() {
    if (!sectionDraft) return;

    const selectedList = document.getElementById('section-selected-list');
    const pickerList = document.getElementById('section-picker-list');
    if (!selectedList || !pickerList) return;

    const products = state.products || [];
    const byId = new Map(products.map(product => [product.id, product]));

    const selectedHtml = sectionDraft.items.map((productId, index) => {
        const product = byId.get(productId);
        if (!product) return '';

        return `
            <div class="flex items-center gap-2 p-2 rounded-xl bg-white border border-slate-200">
                <span class="text-[10px] font-black text-slate-400 w-3 shrink-0">${index + 1}</span>
                <span class="min-w-0 flex-1 text-[11px] font-bold text-slate-700 truncate">${escapeHtml(product.name)}</span>
                <button type="button" data-section-item-move="up" data-item-index="${index}" ${index === 0 ? 'disabled' : ''} class="w-6 h-6 rounded-lg bg-slate-100 text-[10px] font-black text-slate-600 disabled:opacity-30 shrink-0">↑</button>
                <button type="button" data-section-item-move="down" data-item-index="${index}" ${index === sectionDraft.items.length - 1 ? 'disabled' : ''} class="w-6 h-6 rounded-lg bg-slate-100 text-[10px] font-black text-slate-600 disabled:opacity-30 shrink-0">↓</button>
                <button type="button" data-section-item-remove="${index}" class="w-6 h-6 rounded-lg bg-rose-50 text-[11px] font-black text-rose-600 shrink-0">×</button>
            </div>`;
    }).join('');

    selectedList.innerHTML = selectedHtml || `<p class="text-[11px] text-slate-400 font-medium">Belum ada produk dipilih.</p>`;

    const keyword = (document.getElementById('section-product-search')?.value || '').trim().toLowerCase();
    const available = products.filter(product =>
        !sectionDraft.items.includes(product.id) &&
        (!keyword || (product.name || '').toLowerCase().includes(keyword))
    );

    if (available.length === 0) {
        pickerList.innerHTML = `<p class="text-[11px] text-slate-400 font-medium">${products.length === 0 ? 'Belum ada produk. Tambahkan produk dulu di panel admin.' : 'Tidak ada produk lain yang bisa ditambahkan.'}</p>`;
        return;
    }

    pickerList.innerHTML = available.map(product => `
        <button type="button" data-section-item-add="${escapeHtml(product.id)}" class="w-full flex items-center gap-2 p-2 rounded-xl bg-white border border-slate-200 hover:border-orange-300 hover:bg-orange-50 text-left transition">
            <span class="min-w-0 flex-1 text-[11px] font-bold text-slate-700 truncate">${escapeHtml(product.name)}</span>
            <span class="text-[10px] font-extrabold text-slate-400 shrink-0">${formatRupiah(product.price)}</span>
            <span class="text-sm font-black text-orange-500 shrink-0">+</span>
        </button>`).join('');
}

function addSectionItem(productId) {
    if (!sectionDraft || !productId) return;
    if (sectionDraft.items.includes(productId)) return;
    sectionDraft.items.push(productId);
    renderSectionEditorLists();
}

function removeSectionItem(index) {
    if (!sectionDraft || index < 0 || index >= sectionDraft.items.length) return;
    sectionDraft.items.splice(index, 1);
    renderSectionEditorLists();
}

function moveSectionItem(index, direction) {
    if (!sectionDraft) return;

    const target = direction === 'up' ? index - 1 : index + 1;
    if (target < 0 || target >= sectionDraft.items.length) return;

    [sectionDraft.items[index], sectionDraft.items[target]] = [sectionDraft.items[target], sectionDraft.items[index]];
    renderSectionEditorLists();
}

async function handleSaveSection(e) {
    e.preventDefault();
    if (!state.user || !sb) return;

    const title = document.getElementById('section-title-input').value.trim();
    if (!title) {
        showToast('Judul baris wajib diisi.', 'error');
        return;
    }

    const saveBtn = document.getElementById('section-save-btn');
    saveBtn.disabled = true;
    saveBtn.textContent = 'Menyimpan...';

    try {
        const payload = {
            title,
            subtitle: document.getElementById('section-subtitle-input').value.trim(),
            sort_mode: document.getElementById('section-sort-input').value,
            max_items: Math.min(48, Math.max(1, Math.floor(Number(document.getElementById('section-max-input').value) || 8))),
            is_active: document.getElementById('section-active-input').checked
        };

        let sectionId = sectionDraft ? sectionDraft.id : null;

        if (sectionId) {
            const { error } = await sb.from('market_sections').update(payload).eq('id', sectionId);
            if (error) throw error;
        } else {
            const nextOrder = getSectionsSorted().reduce((max, section) => Math.max(max, Number(section.display_order) || 0), 0) + 1;
            const { data, error } = await sb.from('market_sections')
                .insert([{ ...payload, display_order: nextOrder }])
                .select()
                .single();
            if (error) throw error;
            sectionId = data.id;
        }

        // Susunan produk ditulis ulang supaya posisi sesuai urutan di editor.
        const { error: clearError } = await sb.from('market_section_products').delete().eq('section_id', sectionId);
        if (clearError) throw clearError;

        const items = sectionDraft ? sectionDraft.items : [];
        if (items.length > 0) {
            const rows = items.map((productId, position) => ({ section_id: sectionId, product_id: productId, position }));
            const { error: insertError } = await sb.from('market_section_products').insert(rows);
            if (insertError) throw insertError;
        }

        sectionDraft = null;
        closeModal('section-editor-modal');
        await fetchAllData();
        renderSectionManagerList();
        showToast('Baris rekomendasi disimpan!');
    } catch (err) {
        console.error('Simpan baris rekomendasi error:', err);
        showToast(err?.message || 'Gagal menyimpan baris rekomendasi.', 'error');
    } finally {
        saveBtn.disabled = false;
        saveBtn.textContent = 'Simpan';
    }
}

// ==================== VARIAN PRODUK ====================
// Satu produk bisa punya beberapa varian (mis. per member) dengan harga & stok sendiri.
// Produk tanpa varian tetap memakai harga/stok di tabel products.
function getProductVariants(productId) {
    return state.productVariants
        .filter(v => v.product_id === productId && v.is_active !== false)
        .sort((a, b) => (Number(a.display_order) || 0) - (Number(b.display_order) || 0));
}

function getProductVariant(variantId) {
    return state.productVariants.find(v => v.id === variantId) || null;
}

function hasProductVariants(product) {
    return Boolean(product) && getProductVariants(product.id).length > 0;
}

function renderMarketplace() {
    const grid = document.getElementById('product-grid');
    const emptyState = document.getElementById('product-empty');
    const adminPanel = document.getElementById('market-admin-panel');
    if (!grid || !emptyState || !adminPanel) return;

    adminPanel.classList.toggle('hidden', !state.user);
    renderMarketGroups();
    renderMarketCategories();
    renderMarketCountries();
    renderMarketArtists();
    renderCartBadge();

    const products = getVisibleProducts();
    const keywordNow = (state.marketSearch || '').trim().toLowerCase();
    if (keywordNow && products.length === 0) {
        if (keywordNow !== lastNoResultQuery) {
            lastNoResultQuery = keywordNow;
            if (window.piqTrack) window.piqTrack('search_no_result', { query: keywordNow });
        }
    } else if (!keywordNow) {
        lastNoResultQuery = '';
    }
    emptyState.classList.toggle('hidden', products.length > 0);
    renderMarketFeatured();

    const totalLabel = document.getElementById('market-total-label');
    if (totalLabel) totalLabel.textContent = `${products.length} produk lagi dibuka`;

    const emptyTitle = document.getElementById('product-empty-title');
    const emptyDesc = document.getElementById('product-empty-desc');
    if (emptyTitle && emptyDesc) {
        const isFiltered = state.marketCategory !== 'ALL' || state.marketCountry !== 'ALL' || state.marketArtist !== 'ALL' || state.marketPriceRange !== 'ALL' || state.marketWishlistOnly || Boolean((state.marketSearch || '').trim());
        const groupLabel = state.marketGroup === 'boy' ? 'Boy Group' : 'Girl Group';
        if (state.marketWishlistOnly && products.length === 0) {
            emptyTitle.textContent = 'Wishlist kamu masih kosong';
            emptyDesc.textContent = 'Tap ikon hati di foto produk untuk menyimpannya ke wishlist, lalu buka filter ini lagi.';
        } else if (isFiltered) {
            emptyTitle.textContent = 'Tidak ada produk yang cocok';
            emptyDesc.textContent = 'Coba longgarkan filter harga/negara, hapus kata kunci, atau kembali ke "Semua".';
        } else {
            emptyTitle.textContent = `Belum ada produk ${groupLabel}`;
            emptyDesc.textContent = `Pantau terus halaman ini, atau cek update di LINE/X admin ya ✨`;
        }
    }

    const gridHtml = products.map(product => {
        const image = safeHttpUrl(product.image_url);
        const stock = Number(product.stock) || 0;
        const soldOut = Boolean(product.is_sold_out) || stock <= 0;
        const showStock = product.show_stock !== false;
        const nonaktif = !product.is_active;

        const media = image
            ? `<img src="${escapeHtml(image)}"${optimizedImgAttrs(image, [320, 480, 640], '(max-width: 640px) 90vw, 340px')} alt="${escapeHtml(product.name)}" loading="lazy" decoding="async" class="w-full h-56 sm:h-64 object-cover transition duration-300 group-hover:scale-[1.03]">`
            : `<div class="w-full h-56 sm:h-64 flex flex-col items-center justify-center gap-2 text-purple-300 bg-purple-50"><i data-lucide="image-off" class="w-9 h-9"></i><span class="text-[11px] font-bold">Tanpa foto</span></div>`;

        const category = (product.category || '').trim();
        const variants = getProductVariants(product.id);
        const wishlisted = isWishlisted(product.id);

        const price = Number(product.price) || 0;
        const originalPrice = Number(product.original_price) || 0;
        const hasDiscount = originalPrice > price && price > 0;
        const discountPercent = hasDiscount ? Math.max(1, Math.round((1 - price / originalPrice) * 100)) : 0;

        const saveAmount = hasDiscount ? originalPrice - price : 0;



        // Label kecil di atas foto: kategori, stok, jumlah varian.
        const pills = [
            category ? `<span class="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-white text-slate-700 text-[11px] font-bold shadow-sm"><span class="w-1.5 h-1.5 rounded-full bg-purple-600"></span>${escapeHtml(category)}</span>` : '',
            (showStock && !soldOut) ? `<span class="inline-flex items-center px-2.5 py-1 rounded-full bg-white text-teal-700 text-[11px] font-bold shadow-sm">Stok ${stock}</span>` : '',
            (showStock && !soldOut && stock === 1) ? '<span class="inline-flex items-center px-2.5 py-1 rounded-full bg-amber-100 text-amber-700 text-[11px] font-bold shadow-sm">Sisa 1</span>' : '',
            variants.length > 0 ? `<span class="inline-flex items-center px-2.5 py-1 rounded-full bg-white text-purple-700 text-[11px] font-bold shadow-sm">${variants.length} varian</span>` : '',
            nonaktif ? '<span class="inline-flex items-center px-2.5 py-1 rounded-full bg-slate-800 text-white text-[11px] font-bold shadow-sm">Nonaktif</span>' : ''
        ].filter(Boolean).join('');

        const action = state.user
            ? (canAdminManageProduct(product)
                ? `<div class="flex flex-wrap items-center gap-1.5">
                    <button type="button" data-act="openProductModal" data-act-args="${encodeURIComponent(JSON.stringify([(product.id)]))}" class="px-2.5 py-1.5 rounded-xl bg-white border border-slate-200 hover:bg-slate-50 text-slate-700 text-[11px] font-extrabold transition">Edit</button>
                    <button type="button" data-act="toggleProductSoldOut" data-act-args="${encodeURIComponent(JSON.stringify([(product.id)]))}" class="px-2.5 py-1.5 rounded-xl ${product.is_sold_out ? 'bg-rose-600 border border-rose-700 text-white' : 'bg-white border border-slate-200 hover:bg-slate-50 text-slate-700'} text-[11px] font-extrabold transition">${product.is_sold_out ? 'Batalkan Sold Out' : 'Tandai Sold Out'}</button>
                    <button type="button" data-act="toggleProductActive" data-act-args="${encodeURIComponent(JSON.stringify([(product.id)]))}" class="px-2.5 py-1.5 rounded-xl bg-white border border-slate-200 hover:bg-slate-50 text-slate-700 text-[11px] font-extrabold transition">${nonaktif ? 'Aktifkan' : 'Sembunyikan'}</button>
                    <button type="button" data-delete-type="product" data-delete-id="${escapeHtml(product.id)}" data-delete-label="${escapeHtml(product.name)}" class="px-2.5 py-1.5 rounded-xl bg-rose-50 border border-rose-200 hover:bg-rose-100 text-rose-700 text-[11px] font-extrabold transition">Hapus</button>
                </div>`
                : `<p class="text-[11px] font-semibold text-slate-400">Produk ${groupLabel(getProductGroup(product))} hanya bisa dikelola Admin ${groupLabel(getProductGroup(product))} atau owner.</p>`)
            : `<div class="space-y-2">
                    <div class="flex items-center gap-2">
                        <button type="button" data-act="addToCart" data-act-args="${encodeURIComponent(JSON.stringify([(product.id)]))}" ${soldOut ? 'disabled' : ''} class="flex-1 px-3 py-2.5 rounded-2xl ${soldOut ? 'bg-slate-200 text-slate-400 cursor-not-allowed' : 'bg-white border border-purple-200 hover:bg-purple-50 text-purple-700'} text-xs font-extrabold flex items-center justify-center gap-1.5 transition">
                            <i data-lucide="shopping-cart" class="w-3.5 h-3.5"></i>
                            <span>Keranjang</span>
                        </button>
                        <button type="button" data-act="openCheckoutModal" data-act-args="${encodeURIComponent(JSON.stringify([(product.id)]))}" ${soldOut ? 'disabled' : ''} class="flex-1 px-3 py-2.5 rounded-2xl ${soldOut ? 'bg-slate-200 text-slate-400 cursor-not-allowed' : 'bg-gradient-to-r from-purple-600 to-pink-500 hover:from-purple-700 hover:to-pink-600 text-white shadow-sm'} text-xs font-extrabold flex items-center justify-center gap-1.5 transition">
                            <i data-lucide="${soldOut ? 'ban' : 'shopping-bag'}" class="w-3.5 h-3.5"></i>
                            <span>${soldOut ? 'Sold Out' : 'Beli Sekarang'}</span>
                        </button>
                    </div>
                    ${soldOut ? `<button type="button" data-act="openRestockQuick" data-act-args="${encodeURIComponent(JSON.stringify([(product.id)]))}" class="w-full px-3 py-2.5 rounded-2xl bg-rose-50 border border-rose-200 hover:bg-rose-100 text-rose-700 text-xs font-extrabold flex items-center justify-center gap-1.5 transition">
                        <i data-lucide="bell" class="w-3.5 h-3.5"></i>
                        <span>Kabari Saya saat restock</span>
                    </button>` : ''}
                </div>`;

        return `
            <article class="mk-card rounded-3xl overflow-hidden flex flex-col ${nonaktif ? 'opacity-70 border-dashed' : ''}">
                <div class="relative bg-purple-50 cursor-pointer overflow-hidden group" data-act="openProductDetail" data-act-args="${encodeURIComponent(JSON.stringify([(product.id)]))}">
                    ${media}
                    ${hasDiscount ? `<span class="absolute top-3 left-3 px-3 py-1.5 rounded-full bg-rose-500 text-white text-xs font-extrabold shadow-sm">-${discountPercent}%</span>` : ''}
                    ${soldOut && !hasDiscount ? '<span class="absolute top-3 left-3 px-3 py-1.5 rounded-full bg-slate-900/80 text-white text-[11px] font-extrabold uppercase tracking-wide">Sold Out</span>' : ''}
                    <button type="button" data-act="toggleWishlistFromCard" data-act-args="${encodeURIComponent(JSON.stringify(["$event", (product.id)]))}" class="wish-btn ${wishlisted ? 'is-on' : ''}" aria-label="${wishlisted ? 'Hapus dari wishlist' : 'Tambah ke wishlist'}" aria-pressed="${wishlisted ? 'true' : 'false'}" title="Wishlist">
                        <i data-lucide="heart" class="w-4 h-4"></i>
                    </button>
                    ${pills ? `<div class="absolute bottom-3 left-3 right-3 flex flex-wrap gap-1.5">${pills}</div>` : ''}
                </div>
                <div class="p-4 sm:p-5 flex-1 flex flex-col">
                    <h3 class="font-display font-extrabold text-base sm:text-lg text-slate-900 leading-snug">${escapeHtml(product.name)}</h3>
                    ${product.description ? `<p class="mt-1.5 text-xs sm:text-sm text-slate-500 leading-relaxed line-clamp-2">${escapeHtml(product.description)}</p>` : ''}
                    <p class="mt-2 text-[11px] font-semibold text-amber-700 leading-relaxed flex items-start gap-1.5">
                        <i data-lucide="package" class="w-3.5 h-3.5 shrink-0 mt-px"></i>
                        <span>Harga belum termasuk packing. Biaya packing dibayar terpisah lewat checkout Shopee.</span>
                    </p>
                    <div class="mt-auto pt-3">
                        <div class="flex items-end justify-between gap-2 border-t border-slate-100 pt-3">
                            <div class="min-w-0">
                                ${variants.length > 0 ? '<span class="block text-[10px] font-bold uppercase tracking-wider text-slate-400">Mulai dari</span>' : ''}
                                <span class="price-nowrap font-display font-extrabold text-lg sm:text-xl text-purple-700">${formatRupiah(price)}</span>
                                ${hasDiscount ? `<span class="block text-xs font-bold text-slate-400 line-through mt-0.5">${formatRupiah(originalPrice)}</span>` : ''}
                            </div>
                            ${saveAmount > 0 ? `<span class="shrink-0 px-2.5 py-1 rounded-xl bg-emerald-100 text-emerald-700 text-[11px] font-extrabold">Hemat ${formatRupiah(saveAmount)}</span>` : ''}
                        </div>
                        <div class="mt-3">${action}</div>
                    </div>
                </div>
            </article>`;
    }).join('');
    setHtmlIfChanged(grid, gridHtml);

    refreshIcons();
}

// ==================== DETAIL PRODUK ====================
function getDetailProduct() {
    return state.products.find(p => p.id === state.detailProductId) || null;
}

function openProductDetail(productId) {
    const product = state.products.find(p => p.id === productId);
    if (!product) return;
    if (window.piqTrack) window.piqTrack('product_view', { product_id: String(productId).slice(0, 40) });

    state.detailProductId = productId;
    state.detailVariantId = null;   // mulai dari varian pertama yang masih ada stok
    state.detailQty = 1;
    renderProductDetail();
    openModal('product-detail-modal');
}

function setDetailImage(src) {
    const img = document.getElementById('detail-main-image');
    const placeholder = document.getElementById('detail-no-image');
    if (!img || !placeholder) return;

    if (src) {
        img.src = src;
        img.classList.remove('hidden');
        placeholder.classList.add('hidden');
    } else {
        img.src = '';
        img.classList.add('hidden');
        placeholder.classList.remove('hidden');
    }
}

function renderProductDetail() {
    const product = getDetailProduct();
    if (!product) return;

    const images = getProductImages(product);

    // Produk bervarian: harga & stok mengikuti varian yang dipilih.
    const variants = getProductVariants(product.id);
    const selectedVariant = variants.find(v => v.id === state.detailVariantId)
        || variants.find(v => (Number(v.stock) || 0) > 0)
        || variants[0]
        || null;
    if (selectedVariant) state.detailVariantId = selectedVariant.id;

    const unitPrice = selectedVariant ? (Number(selectedVariant.price) || 0) : (Number(product.price) || 0);
    const stock = selectedVariant ? (Number(selectedVariant.stock) || 0) : (Number(product.stock) || 0);
    const soldOut = selectedVariant
        ? stock <= 0
        : (Boolean(product.is_sold_out) || stock <= 0);
    const showStock = product.show_stock !== false;
    const category = (product.category || '').trim();

    setDetailImage(images[0] || '');
    renderDetailSpecs(product, { stock, soldOut, showStock, category, variants });

    const thumbsEl = document.getElementById('detail-thumbs');
    if (thumbsEl) {
        thumbsEl.innerHTML = images.length > 1
            ? images.map((url, index) => `<button type="button" data-act="setDetailImage" data-act-args="${encodeURIComponent(JSON.stringify([(escapeHtml(url))]))}" class="shrink-0 w-14 h-14 rounded-xl overflow-hidden border-2 ${index === 0 ? 'border-orange-400' : 'border-transparent'} hover:border-orange-300 transition"><img src="${escapeHtml(url)}" alt="" loading="lazy" decoding="async" class="w-full h-full object-cover"></button>`).join('')
            : '';
        thumbsEl.classList.toggle('hidden', images.length <= 1);
    }

    const soldOutBadge = document.getElementById('detail-soldout-badge');
    if (soldOutBadge) soldOutBadge.classList.toggle('hidden', !soldOut);

    const badgesEl = document.getElementById('detail-badges');
    if (badgesEl) {
        badgesEl.innerHTML = [
            category ? `<span class="px-2.5 py-1 rounded-full bg-slate-100 text-slate-600 border border-slate-200 text-[11px] font-extrabold">${escapeHtml(category)}</span>` : '',
            soldOut
                ? '<span class="px-2.5 py-1 rounded-full bg-rose-600 text-white text-[11px] font-extrabold uppercase">Sold Out</span>'
                : (showStock ? `<span class="px-2.5 py-1 rounded-full bg-tosca-100 text-tosca-600 border border-tosca-200 text-[11px] font-extrabold">Stok ${stock}</span>` : '')
        ].filter(Boolean).join('');
    }

    document.getElementById('detail-name').textContent = product.name || '';
    document.getElementById('detail-price').textContent = formatRupiah(unitPrice);

    // Harga coret + badge diskon di detail produk (hanya untuk produk tanpa varian).
    const detailOriginal = document.getElementById('detail-original-price');
    const detailDiscount = document.getElementById('detail-discount-badge');
    const basePrice = Number(product.original_price) || 0;
    const detailHasDiscount = !selectedVariant && basePrice > unitPrice && unitPrice > 0;
    if (detailOriginal) {
        detailOriginal.classList.toggle('hidden', !detailHasDiscount);
        if (detailHasDiscount) detailOriginal.textContent = formatRupiah(basePrice);
    }
    if (detailDiscount) {
        detailDiscount.classList.toggle('hidden', !detailHasDiscount);
        if (detailHasDiscount) {
            detailDiscount.textContent = `-${Math.max(1, Math.round((1 - unitPrice / basePrice) * 100))}%`;
        }
    }

    const detailSave = document.getElementById('detail-save');
    if (detailSave) {
        const saved = detailHasDiscount ? basePrice - unitPrice : 0;
        detailSave.classList.toggle('hidden', !(saved > 0));
        if (saved > 0) detailSave.textContent = `Hemat ${formatRupiah(saved)}`;
    }

    // Jumlah beli tidak boleh melebihi stok yang tersedia.
    const maxQty = Math.min(10, Math.max(1, stock));
    state.detailQty = Math.min(maxQty, Math.max(1, Number(state.detailQty) || 1));
    const detailQtyEl = document.getElementById('detail-qty');
    if (detailQtyEl) detailQtyEl.textContent = String(state.detailQty);

    renderDetailVariants(variants, selectedVariant, showStock);

    const descEl = document.getElementById('detail-desc');
    descEl.textContent = product.description || 'Tanpa deskripsi tambahan.';

    const metaParts = [`${Number(product.sold_count) || 0} terjual`];
    if (showStock && !soldOut) metaParts.push(`stok ${stock}`);
    document.getElementById('detail-meta').textContent = metaParts.join(' · ');

    const restockEl = document.getElementById('detail-restock');
    if (restockEl) restockEl.classList.toggle('hidden', !soldOut || Boolean(state.user));

    // Status tombol wishlist di modal detail produk.
    const detailWishBtn = document.getElementById('detail-wish-btn');
    if (detailWishBtn) {
        const savedToWishlist = isWishlisted(product.id);
        detailWishBtn.classList.toggle('is-on', savedToWishlist);
        detailWishBtn.setAttribute('aria-pressed', savedToWishlist ? 'true' : 'false');
        const wishLabel = detailWishBtn.querySelector('[data-wish-label]');
        if (wishLabel) wishLabel.textContent = savedToWishlist ? 'Tersimpan' : 'Wishlist';
    }

    const buyBtn = document.getElementById('detail-buy-btn');
    const cartBtn = document.getElementById('detail-cart-btn');
    if (buyBtn) {
        buyBtn.disabled = soldOut;
        buyBtn.innerHTML = `<i data-lucide="${soldOut ? 'ban' : 'shopping-bag'}" class="w-4 h-4"></i> ${soldOut ? 'Sold Out' : 'Beli Sekarang'}`;
        buyBtn.classList.toggle('opacity-40', soldOut);
        buyBtn.classList.toggle('cursor-not-allowed', soldOut);
    }
    if (cartBtn) {
        cartBtn.disabled = soldOut;
        cartBtn.classList.toggle('opacity-40', soldOut);
        cartBtn.classList.toggle('cursor-not-allowed', soldOut);
    }

    lucide.createIcons();
}

// Ringkasan info produk di modal detail. Hanya menampilkan data yang memang ada
// di tabel products, jadi tidak ada keterangan karangan.
function renderDetailSpecs(product, info) {
    const wrap = document.getElementById('detail-specs');
    if (!wrap) return;

    const row = (icon, html) => `<div class="flex items-start gap-2 leading-relaxed">
        <i data-lucide="${icon}" class="w-3.5 h-3.5 text-purple-600 shrink-0 mt-0.5"></i>
        <span class="text-slate-600 font-semibold">${html}</span>
    </div>`;

    const rows = [];
    const origin = (product.origin_country || '').trim();
    if (origin) rows.push(row('globe', `Negara asal: <b class="text-slate-800">${escapeHtml(origin)}</b>`));
    if (info.category) rows.push(row('tag', `Kategori: <b class="text-slate-800">${escapeHtml(info.category)}</b>`));
    if (info.variants.length > 0) rows.push(row('layers', `<b class="text-slate-800">${info.variants.length} varian</b> bisa dipilih`));
    if (info.showStock) {
        rows.push(row('package', info.soldOut
            ? 'Stok sedang habis'
            : `Stok: <b class="text-slate-800">${info.stock}</b>`));
    }
    rows.push(row('receipt', 'Bisa digabung 1 tagihan dengan item lain'));

    wrap.innerHTML = rows.join('');
}

// Tombol − / + jumlah di modal detail produk.
function changeDetailQty(delta) {
    const product = getDetailProduct();
    if (!product) return;

    const variants = getProductVariants(product.id);
    const variant = variants.find(v => v.id === state.detailVariantId) || null;
    const stock = variant ? (Number(variant.stock) || 0) : (Number(product.stock) || 0);
    const maxQty = Math.min(10, Math.max(1, stock));

    state.detailQty = Math.min(maxQty, Math.max(1, (Number(state.detailQty) || 1) + delta));
    const qtyEl = document.getElementById('detail-qty');
    if (qtyEl) qtyEl.textContent = String(state.detailQty);
}

// Daftar pilihan varian di halaman detail produk (mirip pilihan varian marketplace).
function renderDetailVariants(variants, selectedVariant, showStock) {
    const wrap = document.getElementById('detail-variants');
    const list = document.getElementById('detail-variant-list');
    const countEl = document.getElementById('detail-variant-count');
    if (!wrap || !list) return;

    wrap.classList.toggle('hidden', variants.length === 0);
    if (countEl) countEl.textContent = variants.length > 0 ? `${variants.length} varian` : '';

    list.innerHTML = variants.map(variant => {
        const stock = Number(variant.stock) || 0;
        const selected = Boolean(selectedVariant) && variant.id === selectedVariant.id;
        const stockLabel = stock <= 0
            ? 'Habis'
            : (showStock ? (stock === 1 ? 'Sisa 1' : `Sisa ${stock}`) : 'Tersedia');

        return `
            <button type="button" data-variant-id="${escapeHtml(variant.id)}" class="w-full flex items-center gap-3 px-3.5 py-3 text-left transition ${selected ? 'bg-purple-50' : 'bg-white hover:bg-slate-50'} ${stock <= 0 ? 'opacity-55' : ''}">
                <span class="w-4 h-4 rounded-full border-2 ${selected ? 'border-purple-600' : 'border-slate-300'} flex items-center justify-center shrink-0">
                    ${selected ? '<span class="w-2 h-2 rounded-full bg-purple-600"></span>' : ''}
                </span>
                <span class="min-w-0 flex-1 text-xs font-bold text-slate-700 truncate">${escapeHtml(variant.name)}</span>
                <span class="text-right shrink-0">
                    <span class="block text-xs font-extrabold text-slate-800">${formatRupiah(variant.price)}</span>
                    <span class="block text-[11px] font-bold ${stock <= 0 ? 'text-rose-500' : 'text-tosca-600'}">${stockLabel}</span>
                </span>
            </button>`;
    }).join('');
}

function selectProductVariant(variantId) {
    if (!variantId || state.detailVariantId === variantId) return;
    state.detailVariantId = variantId;
    renderProductDetail();
}

function buyFromDetail() {
    const product = getDetailProduct();
    if (!product) return;
    closeModal('product-detail-modal');
    openCheckoutModal(product.id, state.detailVariantId, state.detailQty || 1);
}

function addToCartFromDetail() {
    const product = getDetailProduct();
    if (!product) return;
    addToCart(product.id, state.detailVariantId, state.detailQty || 1);
}

// Link produk bisa dibagikan (?page=market&produk=<id>) untuk jualan di LINE/X.
// Alamat dasar situs (SITE_URL, atau lokasi halaman saat ini kalau belum diisi).
function getSiteBase() {
    return String(typeof SITE_URL === 'string' ? SITE_URL : '').trim().replace(/\/+$/, '')
        || `${window.location.origin}${window.location.pathname.replace(/index\.html$/i, '').replace(/\/+$/, '')}`;
}

// Alamat balik untuk login dan reset password. Supabase hanya menerima alamat
// yang terdaftar di Redirect URLs, jadi yang dikirim selalu alamat situs resmi.
const AUTH_ALLOWED_HOSTS = [
    'piciquw-website2-main.vercel.app',
    'lokcdown5214.github.io',
    'localhost', '127.0.0.1'
];

function authRedirectUrl() {
    const base = getSiteBase();
    try {
        const host = new URL(base).hostname.toLowerCase();
        const allowed = AUTH_ALLOWED_HOSTS.some(item => host === item || host.endsWith('.' + item));
        return `${allowed ? base : window.location.origin}/`;
    } catch (e) {
        return `${window.location.origin}/`;
    }
}

// Nama file halaman produk harus sama dengan scripts/gen-product-pages.js.
function productPageSlug(name) {
    return String(name || 'produk')
        .toLowerCase()
        .normalize('NFKD')
        .replace(/[^a-z0-9\s-]/g, '')
        .trim()
        .replace(/\s+/g, '-')
        .slice(0, 60) || 'produk';
}

// Tautan dibagikan memakai halaman statis produk/<slug>-<8 huruf id>.html.
// Halaman itu punya og:image dan og:title sendiri, jadi pratinjau di WhatsApp
// menampilkan foto dan nama produk, bukan beranda.
function getProductShareUrl(productId) {
    const product = (state.products || []).find(p => p.id === productId);
    if (!product) return `${getSiteBase()}?page=market&produk=${encodeURIComponent(productId)}`;
    const file = `${productPageSlug(product.name)}-${String(product.id).slice(0, 8)}.html`;
    // getSiteBase() tidak berakhiran garis miring, jadi garis miring ditulis di sini.
    return `${getSiteBase()}/produk/${file}`;
}

function shareProduct() {
    const product = getDetailProduct();
    if (!product) return;
    copyText(getProductShareUrl(product.id), 'Link produk disalin, tinggal paste ke LINE/X!');
}

async function submitRestockRequest() {
    const product = getDetailProduct();
    if (!product || !sb) return;

    const input = document.getElementById('detail-restock-input');
    const contact = (input?.value || '').trim();
    if (!contact) {
        showToast('Isi LINE/WhatsApp kamu dulu ya.', 'error');
        input?.focus();
        return;
    }

    try {
        const { error } = await sb.rpc('request_restock', { p_product_id: product.id, p_contact: contact });
        if (error) throw error;
        if (input) input.value = '';
        showToast('Siap! Admin akan kabari kamu saat produk ini restock.');
    } catch (err) {
        console.error('Permintaan restock error:', err);
        showToast(err?.message || 'Gagal mengirim permintaan.', 'error');
    }
}

// Tombol cepat "Kabari" di kartu produk yang habis.
function openRestockQuick(productId) {
    const product = (getMarketBaseProducts() || []).find(p => p.id === productId);
    if (!product) return;

    state.quickRestockProductId = productId;
    const title = document.getElementById('restock-quick-title');
    if (title) title.textContent = product.name || 'Produk habis';
    const input = document.getElementById('restock-quick-input');
    if (input) input.value = '';
    openModal('restock-quick-modal');
    setTimeout(() => input?.focus(), 60);
}

async function submitQuickRestock() {
    const productId = state.quickRestockProductId;
    if (!productId || !sb) return;

    const input = document.getElementById('restock-quick-input');
    const contact = (input?.value || '').trim();
    if (!contact) {
        showToast('Isi LINE/WhatsApp kamu dulu ya.', 'error');
        input?.focus();
        return;
    }

    const button = document.getElementById('restock-quick-submit');
    if (button) button.disabled = true;
    try {
        const { error } = await sb.rpc('request_restock', { p_product_id: productId, p_contact: contact });
        if (error) throw error;
        if (input) input.value = '';
        closeModal('restock-quick-modal');
        showToast('Siap! Admin akan kabari kamu saat produk ini restock.');
    } catch (err) {
        console.error('Permintaan restock cepat error:', err);
        showToast(err?.message || 'Gagal mengirim permintaan.', 'error');
    } finally {
        if (button) button.disabled = false;
    }
}

// ==================== OPEN PO, SLOT, KALENDER, JASTIP ====================
// Data PO disimpan di tabel po_sessions, po_slots, dan jastip_requests
// (lihat supabase/open-po.sql). Slot berstatus: available, held, booked.
const PO_MARKETPLACES = ['Bunjang', 'Mercari', 'Xianyu', 'Lainnya'];

function getPoState() {
    if (!state.po || typeof state.po !== 'object') {
        state.po = { sessions: [], slots: [], loaded: false, tab: 'po', bookingSlotId: null, bookingSlotIds: [], calendarIdx: 0, error: '', activeSessionId: null, deckFlipped: false, selectedSlotIds: [] };
    }
    return state.po;
}

// Sisa waktu dalam teks pendek. Kalau sudah lewat, PO dianggap tutup.
function poCountdownText(iso) {
    const end = new Date(iso).getTime();
    if (!iso || !Number.isFinite(end)) return 'Jadwal menyusul';
    const left = end - Date.now();
    if (left <= 0) return 'Waktu open PO sudah selesai';

    const days = Math.floor(left / 86400000);
    const hours = Math.floor((left % 86400000) / 3600000);
    const minutes = Math.floor((left % 3600000) / 60000);
    const seconds = Math.floor((left % 60000) / 1000);
    if (days > 0) return `${days} hari ${hours} jam`;
    if (hours > 0) return `${hours} jam ${minutes} menit`;
    return `${minutes} menit ${seconds} detik`;
}

function updatePoCountdowns() {
    document.querySelectorAll('[data-po-countdown]').forEach((el) => {
        el.textContent = poCountdownText(el.dataset.poCountdown);
    });
}

function startPoTicker() {
    updatePoCountdowns();
}

function stopPoTicker() {
    // Tidak ada interval sendiri: hitung mundur PO ikut startCountdownTicker.
}

async function loadPoData(force = false) {
    const po = getPoState();
    if (!sb) return;
    if (po.loaded && !force) {
        renderPoPage();
        return;
    }

    try {
        // Slot yang lewat 24 jam dilepas oleh cron dengan service role.

        // Tabel po_slots tertutup untuk publik (lihat supabase/po-slot-publik.sql).
        // Tampilan publik hanya butuh nama, status, dan sesi slot, jadi baca view
        // po_slots_public. Panel admin tetap membaca tabel po_slots.
        const [sessionsRes, slotsRes] = await Promise.all([
            sb.from('po_sessions').select('*').eq('is_active', true).order('closes_at', { ascending: true }),
            sb.from('po_slots_public').select('id, session_id, member_name, status, hold_until, created_at')
        ]);
        if (sessionsRes.error) throw sessionsRes.error;
        if (slotsRes.error) throw slotsRes.error;

        po.sessions = sessionsRes.data || [];
        po.slots = slotsRes.data || [];
        po.error = '';
        po.loaded = true;
    } catch (err) {
        console.error('Gagal memuat data Open PO:', err);
        po.error = err?.message || 'Gagal memuat jadwal PO.';
    }

    renderPoPage();
}

function switchPoTab(tab) {
    const po = getPoState();
    po.tab = ['po', 'kalender', 'jastip'].includes(tab) ? tab : 'po';
    renderPoPage();
}

function renderPoPage() {
    const page = document.getElementById('page-po');
    if (!page) return;
    const po = getPoState();

    document.querySelectorAll('[data-po-tab]').forEach((btn) => {
        const active = btn.dataset.poTab === po.tab;
        btn.className = `po-tab flex-1 whitespace-nowrap px-3.5 py-2 rounded-xl text-[11px] sm:text-sm font-extrabold transition ${active
            ? 'bg-lilac-600 text-white shadow-sm'
            : 'text-slate-600 hover:bg-lilac-50'}`;
        btn.setAttribute('aria-selected', active ? 'true' : 'false');
    });

    document.querySelectorAll('[data-po-panel]').forEach((panel) => {
        panel.classList.toggle('hidden', panel.dataset.poPanel !== po.tab);
    });

    renderPoSessions();
    renderPoCalendar();
    if (po.tab === 'jastip') syncJastipFormState();
    if (po.tab === 'po' || po.tab === 'kalender') startPoTicker();
    if (window.lucide) lucide.createIcons();
}

// Desain Bias Deck & Flip: satu PO aktif tampil sebagai kartu besar yang bisa
// dibalik, slot member tampil sebagai dek photocard di sebelahnya.
function poDeckSlotMarkup(slot, closed) {
    const po = getPoState();
    const status = slot.status || 'available';
    const available = status === 'available' && !closed;
    const selected = (po.selectedSlotIds || []).includes(slot.id);
    const label = selected ? 'Dipilih' : status === 'available' ? 'Kosong' : status === 'held' ? 'Menunggu DP' : 'Terisi';
    const initials = String(slot.member_name || 'S').trim().slice(0, 2).toUpperCase();
    const tileStyle = selected
        ? 'bg-lavender/10 border-lavender ring-2 ring-lavender/35'
        : available
            ? 'bg-white border-dust hover:border-lavender'
            : 'bg-[#FDF2F8] border-blossom/70 opacity-85 cursor-not-allowed';
    const faceStyle = selected
        ? 'btn-gradient text-white'
        : available
            ? 'bg-gradient-to-br from-[#FAF3FC] to-[#EAF7EC] text-lavender'
            : 'bg-blossom/25 text-[#9B3E78]';
    const labelStyle = selected ? 'text-lavender' : available ? 'text-emerald-700' : 'text-[#9B3E78]';

    return `<button type="button" data-act="selectPoDeckSlot" data-act-args="${encodeURIComponent(JSON.stringify([slot.id]))}" ${available ? '' : 'disabled'}
        class="po-pc-tile rounded-2xl p-2.5 border text-left flex flex-col justify-between gap-2 ${tileStyle}">
        <div class="aspect-[4/3] rounded-xl flex items-center justify-center relative overflow-hidden ${faceStyle}">
            <span class="text-xl font-extrabold tracking-tight">${escapeHtml(initials)}</span>
            ${selected ? '<span class="absolute top-1.5 right-1.5 px-1.5 py-0.5 rounded-full bg-white text-lavender text-[9px] font-extrabold">✓</span>' : ''}
        </div>
        <div class="min-w-0">
            <div class="text-xs font-extrabold text-slate-900 truncate">${escapeHtml(slot.member_name || 'Slot')}</div>
            <div class="text-[10px] font-semibold ${labelStyle}">${label}</div>
        </div>
    </button>`;
}

// ==================== INGATKAN AKU SAAT PO BUKA ====================
// Pembeli tanpa akun cukup mengisi kontak. Permintaan masuk ke tabel
// po_reminders lewat RPC request_po_reminder (lihat supabase/po-ingatkan.sql).
let poReminderSessionId = null;

function openPoReminder(sessionId) {
    const po = getPoState();
    const session = (po.sessions || []).find(row => row.id === sessionId) || null;
    poReminderSessionId = session ? session.id : null;

    const title = document.getElementById('po-reminder-title');
    if (title) {
        title.textContent = session
            ? `${session.title || 'Open PO'}${session.batch_label ? ` (${session.batch_label})` : ''}`
            : 'Open PO berikutnya';
    }

    const input = document.getElementById('po-reminder-input');
    if (input) input.value = '';
    openModal('po-reminder-modal');
    setTimeout(() => input?.focus(), 60);
}

async function submitPoReminder() {
    if (!sb) return;
    const input = document.getElementById('po-reminder-input');
    const contact = (input?.value || '').trim();
    if (!contact) {
        showToast('Isi LINE/WhatsApp kamu dulu ya.', 'error');
        input?.focus();
        return;
    }

    const button = document.getElementById('po-reminder-submit');
    if (button) button.disabled = true;
    try {
        const { error } = await sb.rpc('request_po_reminder', {
            p_session_id: poReminderSessionId,
            p_contact: contact
        });
        if (error) throw error;
        if (input) input.value = '';
        closeModal('po-reminder-modal');
        showToast('Siap! Admin akan kabari kamu saat PO dibuka.');
    } catch (err) {
        console.error('Permintaan ingatkan PO error:', err);
        showToast(err?.message || 'Gagal mengirim permintaan.', 'error');
    } finally {
        if (button) button.disabled = false;
    }
}

function selectPoDeck(sessionId) {
    const po = getPoState();
    if (po.activeSessionId === sessionId) return;
    po.activeSessionId = sessionId;
    po.deckFlipped = false;
    po.selectedSlotIds = [];
    renderPoSessions();
}

function togglePoDeckFlip() {
    const po = getPoState();
    po.deckFlipped = !po.deckFlipped;
    renderPoSessions();
}

function selectPoDeckSlot(slotId) {
    const po = getPoState();
    const slot = (po.slots || []).find(s => s.id === slotId);
    if (!slot || (slot.status || 'available') !== 'available') return;
    const picked = po.selectedSlotIds || [];
    po.selectedSlotIds = picked.includes(slotId)
        ? picked.filter(id => id !== slotId)
        : [...picked, slotId];
    renderPoSessions();
}

function claimPoDeckSlot() {
    const po = getPoState();
    const ids = (po.selectedSlotIds || []).filter(Boolean);
    if (ids.length > 0) openPoSlotBooking(ids);
}

// ==================== EKSPOR .ICS JADWAL PO & COMEBACK ====================
function icsEscape(value) {
    return String(value == null ? '' : value)
        .replace(/\\/g, '\\\\')
        .replace(/\r?\n/g, '\\n')
        .replace(/,/g, '\\,')
        .replace(/;/g, '\\;');
}

function icsUtc(value) {
    const date = value instanceof Date ? value : new Date(value);
    if (Number.isNaN(date.getTime())) return '';
    return date.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z');
}

function icsDateOnly(value) {
    const raw = String(value || '').trim();
    const match = raw.match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (match) return `${match[1]}${match[2]}${match[3]}`;
    const date = new Date(raw);
    if (Number.isNaN(date.getTime())) return '';
    return `${date.getUTCFullYear()}${String(date.getUTCMonth() + 1).padStart(2, '0')}${String(date.getUTCDate()).padStart(2, '0')}`;
}

function icsNextDay(day) {
    if (!/^\d{8}$/.test(day || '')) return '';
    const date = new Date(Date.UTC(Number(day.slice(0, 4)), Number(day.slice(4, 6)) - 1, Number(day.slice(6, 8))));
    date.setUTCDate(date.getUTCDate() + 1);
    return `${date.getUTCFullYear()}${String(date.getUTCMonth() + 1).padStart(2, '0')}${String(date.getUTCDate()).padStart(2, '0')}`;
}

function icsIndoDate(value, dateOnly = false) {
    const raw = String(value || '').trim();
    const date = dateOnly && /^\d{4}-\d{2}-\d{2}/.test(raw)
        ? new Date(`${raw.slice(0, 10)}T00:00:00+07:00`)
        : new Date(raw);
    if (Number.isNaN(date.getTime())) return '-';
    return date.toLocaleDateString('id-ID', { day: 'numeric', month: 'long', year: 'numeric', timeZone: dateOnly ? 'Asia/Jakarta' : undefined });
}

function buildPoCalendarIcs(session, kind) {
    const isClose = kind === 'close';
    const title = session.title || session.artist || 'Open PO';
    const summary = isClose ? `Tutup PO: ${title}` : `Rilis Comeback: ${title}`;
    const lines = [
        'BEGIN:VCALENDAR',
        'VERSION:2.0',
        'PRODID:-//PICIQUW//Jadwal PO dan Comeback//ID',
        'CALSCALE:GREGORIAN',
        'METHOD:PUBLISH',
        'BEGIN:VEVENT',
        `UID:piciquw-po-${String(session.id || 'session')}-${isClose ? 'close' : 'release'}@piciquw`,
        `DTSTAMP:${icsUtc(new Date())}`
    ];

    if (isClose) {
        const start = new Date(session.closes_at);
        if (Number.isNaN(start.getTime())) throw new Error('Tanggal tutup PO belum tersedia.');
        lines.push(`DTSTART:${icsUtc(start)}`);
        lines.push(`DTEND:${icsUtc(new Date(start.getTime() + 60 * 60 * 1000))}`);
    } else {
        const day = icsDateOnly(session.release_date);
        if (!day) throw new Error('Tanggal rilis belum tersedia.');
        lines.push(`DTSTART;VALUE=DATE:${day}`);
        lines.push(`DTEND;VALUE=DATE:${icsNextDay(day)}`);
    }

    const details = [];
    if (session.artist) details.push(`Artis: ${session.artist}`);
    if (session.batch_label) details.push(`Batch: ${session.batch_label}`);
    if (session.closes_at) details.push(`Tutup PO: ${icsIndoDate(session.closes_at)}`);
    if (session.release_date) details.push(`Tanggal rilis: ${icsIndoDate(session.release_date, true)}`);
    if (session.eta_ina) details.push(`Estimasi tiba di INA: ${session.eta_ina}`);
    details.push('Jadwal bisa berubah. Cek halaman Open PO PICIQUW untuk info terbaru.');

    const origin = typeof SITE_URL === 'string' && SITE_URL ? SITE_URL.replace(/\/+$/, '') : window.location.origin;
    lines.push(`SUMMARY:${icsEscape(summary)}`);
    lines.push(`DESCRIPTION:${icsEscape(details.join('\n'))}`);
    lines.push('LOCATION:Online - PICIQUW');
    lines.push(`URL:${origin}/open-po`);
    lines.push('BEGIN:VALARM');
    lines.push('ACTION:DISPLAY');
    lines.push(`DESCRIPTION:${icsEscape(summary)}`);
    lines.push(isClose ? 'TRIGGER:-PT2H' : 'TRIGGER:-P1D');
    lines.push('END:VALARM');
    lines.push('END:VEVENT', 'END:VCALENDAR');
    return `${lines.join('\r\n')}\r\n`;
}

function downloadPoCalendar(sessionId, kind) {
    const po = getPoState();
    const session = (po.sessions || []).find(row => String(row.id) === String(sessionId));
    if (!session) {
        showToast('Jadwal PO tidak ditemukan. Muat ulang halaman lalu coba lagi.', 'error');
        return;
    }

    const eventKind = kind === 'close' ? 'close' : 'release';
    try {
        const ics = buildPoCalendarIcs(session, eventKind);
        const blob = new Blob([ics], { type: 'text/calendar;charset=utf-8' });
        const url = URL.createObjectURL(blob);
        const safeTitle = String(session.title || 'po').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'po';
        const link = document.createElement('a');
        link.href = url;
        link.download = `piciquw-${eventKind === 'close' ? 'tutup-po' : 'rilis'}-${safeTitle}.ics`;
        document.body.appendChild(link);
        link.click();
        link.remove();
        setTimeout(() => URL.revokeObjectURL(url), 1500);
        showToast(eventKind === 'close' ? 'File kalender tutup PO diunduh. Buka file .ics untuk menyimpannya.' : 'File kalender rilis diunduh. Buka file .ics untuk menyimpannya.');
    } catch (err) {
        showToast(err?.message || 'Gagal membuat file kalender.', 'error');
    }
}

function renderPoSessions() {
    const list = document.getElementById('po-session-list');
    if (!list) return;
    const po = getPoState();

    if (po.error) {
        list.innerHTML = `<div class="clean-card rounded-3xl p-6 text-center space-y-2">
            <p class="text-sm font-extrabold text-slate-700">Jadwal PO belum bisa dimuat.</p>
            <p class="text-xs font-semibold text-slate-400">Coba muat ulang halaman sebentar lagi.</p>
        </div>`;
        return;
    }

    const sessions = (po.sessions || []).slice().sort((a, b) => new Date(a.closes_at) - new Date(b.closes_at));
    if (sessions.length === 0) {
        list.innerHTML = `<div class="clean-card rounded-3xl p-6 text-center space-y-2">
            <p class="text-sm font-extrabold text-slate-700">Belum ada PO yang dibuka.</p>
            <p class="text-xs font-semibold text-slate-400">Jadwal muncul di sini setelah admin menambahkannya. Sementara itu, titip cari barang lewat tab Titip Cari.</p>
            <div class="pt-1">
                <button type="button" data-act="openPoReminder" data-act-args="%5B%5D" class="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl border-2 border-lilac-200 bg-white hover:bg-lilac-50 text-lilac-700 text-xs font-extrabold transition">
                    <i data-lucide="bell" class="w-4 h-4"></i> Ingatkan aku saat PO buka
                </button>
            </div>
        </div>`;
        if (window.lucide) lucide.createIcons();
        return;
    }

    if (!sessions.some(s => s.id === po.activeSessionId)) {
        po.activeSessionId = sessions[0].id;
        po.deckFlipped = false;
        po.selectedSlotIds = [];
    }

    const session = sessions.find(s => s.id === po.activeSessionId) || sessions[0];
    const slots = (po.slots || []).filter(s => s.session_id === session.id);
    const quota = Number(session.quota_total) || slots.length;
    const taken = slots.filter(s => (s.status || 'available') !== 'available').length;
    const free = Math.max(0, slots.length - taken);
    const closed = new Date(session.closes_at).getTime() <= Date.now();
    // Slot habis lebih dulu dianggap sold out, walau jamnya juga sudah lewat.
    const soldOut = slots.length > 0 && free === 0;
    const locked = closed || soldOut;
    const closedDate = session.closes_at
        ? new Date(session.closes_at).toLocaleDateString('id-ID', { day: 'numeric', month: 'short', year: 'numeric' })
        : '';
    const price = Number(session.price_estimate) || 0;
    const dp = Number(session.dp_amount) || 0;
    const release = session.release_date
        ? new Date(session.release_date).toLocaleDateString('id-ID', { day: 'numeric', month: 'long', year: 'numeric' })
        : '';
    const eta = session.eta_ina || '';
    const cover = safeHttpUrl(session.cover_url);

    po.selectedSlotIds = (po.selectedSlotIds || []).filter(id => {
        const row = slots.find(s => s.id === id);
        return row && (row.status || 'available') === 'available' && !locked;
    });
    const selectedSlots = slots.filter(s => po.selectedSlotIds.includes(s.id));

    const nav = sessions.map((row) => {
        const rowSlots = (po.slots || []).filter(s => s.session_id === row.id);
        const rowTaken = rowSlots.filter(s => (s.status || 'available') !== 'available').length;
        const rowFree = Math.max(0, rowSlots.length - rowTaken);
        const active = row.id === session.id;
        const rowCover = safeHttpUrl(row.cover_url);
        return `<button type="button" data-act="selectPoDeck" data-act-args="${encodeURIComponent(JSON.stringify([row.id]))}" aria-pressed="${active ? 'true' : 'false'}" class="shrink-0 flex items-center gap-2.5 px-3 py-2 rounded-2xl border transition ${active ? 'bg-white border-lavender ring-2 ring-lavender/25 shadow-sm' : 'bg-white/75 border-dust hover:border-lavender'}">
            ${rowCover
                ? `<img src="${escapeHtml(rowCover)}" alt="${escapeHtml(row.title || 'Open PO')}" loading="lazy" class="w-9 h-9 rounded-xl object-cover border border-dust/60">`
                : `<span class="w-9 h-9 rounded-xl bg-lilac-100 text-lilac-600 flex items-center justify-center text-[10px] font-extrabold">PO</span>`}
            <span class="text-left">
                <span class="block text-xs font-bold text-slate-900 whitespace-nowrap max-w-[11rem] truncate">${escapeHtml(row.title || 'Open PO')}</span>
                <span class="block text-[10px] font-semibold text-slate-500">${escapeHtml(row.batch_label || 'Batch')} • <span class="text-lavender font-semibold">${rowFree} kosong</span></span>
            </span>
        </button>`;
    }).join('');

    const facts = [
        `Kuota: ${quota > 0 ? `${taken}/${quota} terisi` : 'menyusul'}`,
        `Slot kosong: ${free}`,
        release ? `Rilis: ${release}` : '',
        eta ? `Estimasi tiba di INA: ${eta}` : ''
    ].filter(Boolean);

    list.innerHTML = `<div class="space-y-4">
        <div class="flex items-center gap-2.5 overflow-x-auto pb-1" role="group" aria-label="Pilih sesi Open PO">${nav}</div>

        <section id="po-deck" class="clean-card rounded-3xl p-4 sm:p-6 grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
            <div class="lg:col-span-5 space-y-3 w-full">
                <div class="po-flip-card ${po.deckFlipped ? 'is-flipped' : ''} cursor-pointer select-none" role="button" tabindex="0" data-act="togglePoDeckFlip">
                    <div class="po-flip-inner relative w-full aspect-square">
                        <div class="po-flip-face absolute inset-0 rounded-3xl overflow-hidden border border-dust bg-[#FAF3F9] shadow-md">
                            ${cover
                                ? `<img src="${escapeHtml(cover)}" alt="Promosi ${escapeHtml(session.artist || session.title || 'artis')}" loading="lazy" class="w-full h-full object-cover">`
                                : `<div class="w-full h-full flex flex-col items-center justify-center gap-2 bg-gradient-to-br from-lilac-100 to-pink-200 text-lilac-700">
                                        <span class="font-display text-2xl font-black tracking-wide">PICIQUW</span>
                                        <span class="text-[11px] font-bold">Open PO</span>
                                    </div>`}
                            <div class="absolute top-3 left-3 flex flex-wrap gap-1.5 pr-3">
                                <span class="px-2.5 py-1 rounded-full text-[11px] font-bold bg-white/90 text-lavender">${escapeHtml(session.country || 'KR')}${session.batch_label ? ` • ${escapeHtml(session.batch_label)}` : ''}</span>
                                ${soldOut ? '' : `<span class="px-2.5 py-1 rounded-full text-[11px] font-bold ${closed ? 'bg-slate-100 text-slate-500' : 'bg-emerald-100 text-emerald-700'}">${free} Kosong</span>`}
                            </div>
                            ${soldOut || closed ? `<div class="absolute top-3 right-3">
                                <span class="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-bold border ${soldOut ? 'bg-[#FDF2F8] text-[#9B3E78] border-blossom/70' : 'bg-slate-100/95 text-slate-600 border-slate-200'}">
                                    <i data-lucide="${soldOut ? 'sparkles' : 'lock'}" class="w-3 h-3"></i>${soldOut ? 'Sold Out (0 Kosong)' : 'Pemesanan Ditutup'}
                                </span>
                            </div>` : ''}
                            ${soldOut || closed ? `<div class="absolute inset-3 rounded-2xl border-2 border-dashed ${soldOut ? 'border-[#D480BB]/70' : 'border-[#C9A7B4]/70'} flex items-end justify-center pb-16 pointer-events-none">
                                <span class="px-3.5 py-1.5 rounded-lg border-2 text-[11px] font-extrabold tracking-wider shadow-sm -rotate-2 ${soldOut ? 'bg-[#FDF2F8] border-[#D480BB]/60 text-[#9B3E78]' : 'bg-[#F4F1F3]/95 border-slate-300 text-slate-600'}">${soldOut ? '♥ ALL CLAIMED ♥' : '★ BATCH CLOSED ★'}</span>
                            </div>` : ''}
                            <div class="absolute bottom-3 inset-x-3 px-3 py-2 rounded-2xl bg-white/90 backdrop-blur-sm border border-dust/80 flex items-center justify-between gap-2 text-xs">
                                <span class="font-bold text-slate-900">Klik kartu untuk lihat detail</span>
                                <span class="text-lavender font-bold shrink-0">↻ Flip</span>
                            </div>
                        </div>
                        <div class="po-flip-face po-flip-back absolute inset-0 rounded-3xl border border-lavender/40 bg-gradient-to-br from-[#FAF3FC] to-white p-5 flex flex-col justify-between gap-4 shadow-md">
                            <div class="space-y-2">
                                <div class="flex items-center justify-between gap-2">
                                    <span class="text-xs font-extrabold uppercase tracking-wider text-lavender">Detail &amp; Inclusions</span>
                                    <span class="text-xs font-bold text-petal shrink-0">↻ Kembali</span>
                                </div>
                                <h3 class="font-display text-lg font-extrabold text-slate-900 leading-snug">${escapeHtml(session.title || 'Open PO')}${session.batch_label ? ` (${escapeHtml(session.batch_label)})` : ''}</h3>
                                <ul class="text-xs text-slate-600 space-y-1.5 list-disc list-inside pt-1">
                                    ${facts.map((fact) => `<li>${escapeHtml(fact)}</li>`).join('')}
                                    ${session.notes ? `<li>${escapeHtml(session.notes)}</li>` : ''}
                                </ul>
                            </div>
                            <div class="p-3 rounded-2xl bg-[#FDF2F8] border border-blossom/60 text-xs space-y-1">
                                <div class="flex justify-between gap-2"><span>Estimasi Harga</span><strong>${price > 0 ? formatRupiah(price) : 'Menunggu admin'}</strong></div>
                                <div class="flex justify-between gap-2 text-[#9B3E78]"><span>Down Payment (DP)</span><strong>${dp > 0 ? formatRupiah(dp) : 'Tanpa DP'}</strong></div>
                                <div class="flex justify-between gap-2"><span>Rilis / Est. INA</span><strong>${escapeHtml([release || 'Menyusul', eta].filter(Boolean).join(' / '))}</strong></div>
                            </div>
                        </div>
                    </div>
                </div>
                <div class="flex items-start justify-between gap-2 px-1 text-xs text-slate-500">
                    ${soldOut
                        ? `<span class="shrink-0">Status kuota:</span>
                           <span class="min-w-0 text-right break-words font-extrabold text-[#9B3E78]">Full Slot (${taken}/${slots.length} Terisi)</span>`
                        : closed
                        ? `<span class="shrink-0">Status batch:</span>
                           <span class="min-w-0 text-right break-words font-extrabold text-slate-600">Ditutup${closedDate ? ` • ${escapeHtml(closedDate)}` : ''}</span>`
                        : `<span class="shrink-0">Tutup batch dalam:</span>
                           <span class="min-w-0 text-right break-words font-mono font-extrabold text-[#9B3E78]" data-po-countdown="${escapeHtml(session.closes_at || '')}">${poCountdownText(session.closes_at)}</span>`}
                </div>
            </div>

            <div class="lg:col-span-7 space-y-4 w-full">
                <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                    <div class="min-w-0">
                        <h2 class="font-display text-2xl font-extrabold text-slate-900 leading-snug">${escapeHtml(session.title || 'Open PO')}</h2>
                        <p class="text-xs sm:text-sm text-slate-500">${dp > 0
                            ? `Pilih kartu photocard bias favoritmu untuk klaim slot DP ${formatRupiah(dp)}.`
                            : 'Pilih kartu photocard bias favoritmu untuk klaim slot.'}</p>
                    </div>
                    <button type="button" data-act="togglePoDeckFlip" class="self-start shrink-0 px-3 py-1.5 rounded-full text-xs font-semibold bg-lavender/15 text-lavender hover:bg-lavender/25 transition">
                        ${po.deckFlipped ? 'Lihat Foto Produk' : 'Lihat Detail & Harga'}
                    </button>
                </div>

                ${soldOut
                    ? `<p class="px-3 py-2 rounded-xl bg-[#FDF2F8] border border-blossom/70 text-[11px] font-bold text-[#9B3E78]">Semua slot sudah terisi. Batch ini sold out.</p>`
                    : closed
                    ? `<div class="flex flex-col sm:flex-row sm:items-center justify-between gap-2 px-3 py-2 rounded-xl bg-amber-50 border border-amber-200">
                        <p class="text-[11px] font-bold text-amber-700">Waktu open PO sudah selesai. Slot tidak bisa diklaim lagi.</p>
                        <button type="button" data-act="openPoReminder" data-act-args="${encodeURIComponent(JSON.stringify([session.id]))}" class="self-start sm:self-auto shrink-0 inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-white border border-amber-300 hover:bg-amber-100 text-amber-800 text-[11px] font-extrabold transition">
                            <i data-lucide="bell" class="w-3.5 h-3.5"></i> Ingatkan aku saat PO buka
                        </button>
                    </div>`
                    : ''}

                ${slots.length > 0
                    ? `<div class="grid grid-cols-2 sm:grid-cols-4 gap-3">${slots.map(slot => poDeckSlotMarkup(slot, locked)).join('')}</div>`
                    : `<p class="text-[11px] font-semibold text-slate-400">Slot member belum dibuka.</p>`}

                <div class="p-3.5 rounded-2xl bg-[#FAF6FC] border border-dust/80 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div class="text-xs">
                        <span class="text-slate-600">Dipilih:</span>
                        <strong class="text-slate-900">${selectedSlots.length > 0 ? escapeHtml(selectedSlots.map(s => s.member_name || 'Slot').join(', ')) : 'Belum ada slot'}</strong>
                        ${selectedSlots.length > 0 && dp > 0 ? `<span class="ml-2 font-extrabold text-[#9B3E78]">(${selectedSlots.length} slot • ${formatRupiah(dp * selectedSlots.length)})</span>` : ''}
                        <p class="text-[10px] font-semibold text-slate-400 mt-1">Bisa pilih lebih dari satu slot.</p>
                    </div>
                    <button type="button" data-act="claimPoDeckSlot" ${selectedSlots.length > 0 && !locked ? '' : 'disabled'} class="px-4 py-2.5 rounded-xl text-xs font-bold transition ${selectedSlots.length > 0 && !locked ? 'btn-gradient text-white shadow-sm' : 'bg-slate-200 text-slate-600 cursor-not-allowed'}">
                        ${soldOut ? 'Slot Habis' : closed ? 'Open PO Selesai' : !isLoggedIn() ? 'Masuk untuk Klaim Slot' : selectedSlots.length > 1 ? `Klaim ${selectedSlots.length} Slot & Buat Invoice` : 'Klaim Slot & Buat Invoice'}
                    </button>
                </div>

                <div class="flex flex-wrap items-center gap-2">
                    ${session.closes_at ? `<button type="button" data-act="downloadPoCalendar" data-act-args="${encodeURIComponent(JSON.stringify([session.id, 'close']))}" class="inline-flex items-center gap-1.5 min-h-[40px] px-3.5 py-2 rounded-xl border border-lilac-200 bg-white hover:bg-lilac-50 text-[11px] font-extrabold text-lilac-700 transition">
                        <i data-lucide="calendar-plus" class="w-3.5 h-3.5"></i> Tambah ke Kalender: Tutup PO
                    </button>` : ''}
                    ${session.release_date ? `<button type="button" data-act="downloadPoCalendar" data-act-args="${encodeURIComponent(JSON.stringify([session.id, 'release']))}" class="inline-flex items-center gap-1.5 min-h-[40px] px-3.5 py-2 rounded-xl border border-lilac-200 bg-white hover:bg-lilac-50 text-[11px] font-extrabold text-lilac-700 transition">
                        <i data-lucide="calendar-plus" class="w-3.5 h-3.5"></i> Tambah ke Kalender: Rilis
                    </button>` : ''}
                </div>
            </div>
        </section>
    </div>`;

    if (window.lucide) lucide.createIcons();
}

// Desain kalender: Music Drop Player. Satu rilis tampil besar di player,
// rilis lain masuk antrean di bawahnya dan bisa diklik.
function selectPoCalendarTrack(idx) {
    const po = getPoState();
    po.calendarIdx = Math.max(0, Number(idx) || 0);
    renderPoCalendar();
    if (window.lucide) lucide.createIcons();
}

function poCalendarCoverMarkup(session, className) {
    const cover = safeHttpUrl(session.cover_url);
    if (cover) {
        return `<img src="${escapeHtml(cover)}" alt="Promosi ${escapeHtml(session.artist || session.title || 'artis')}" loading="lazy" class="${className} object-cover">`;
    }
    return `<div class="${className} bg-gradient-to-br from-lilac-300 to-pink-400 flex items-center justify-center">
        <i data-lucide="disc-3" class="w-10 h-10 text-white"></i>
    </div>`;
}

function renderPoCalendar() {
    const player = document.getElementById('po-calendar-player');
    if (!player) return;
    const po = getPoState();
    const queue = document.getElementById('po-calendar-queue');
    const queueWrap = document.getElementById('po-calendar-queue-wrap');

    const rows = (po.sessions || [])
        .filter(s => Boolean(s.release_date))
        .sort((a, b) => new Date(a.release_date) - new Date(b.release_date));

    if (rows.length === 0) {
        if (queue) queue.innerHTML = '';
        if (queueWrap) queueWrap.classList.add('hidden');
        player.innerHTML = `<div class="text-center space-y-2">
            <p class="text-sm font-extrabold text-slate-700">Kalender comeback masih kosong.</p>
            <p class="text-xs font-semibold text-slate-400">Tanggal rilis muncul di sini setelah admin mengisinya di sesi PO.</p>
        </div>`;
        return;
    }

    const activeIdx = Math.min(Math.max(0, Number(po.calendarIdx) || 0), rows.length - 1);
    po.calendarIdx = activeIdx;

    const session = rows[activeIdx];
    const slots = (po.slots || []).filter(s => s.session_id === session.id);
    const quota = Number(session.quota_total) || slots.length;
    const taken = slots.filter(s => (s.status || 'available') !== 'available').length;
    const pct = quota > 0 ? Math.min(100, Math.round((taken / quota) * 100)) : 0;
    const date = new Date(session.release_date);
    const day = date.toLocaleDateString('id-ID', { day: '2-digit' });
    const month = date.toLocaleDateString('id-ID', { month: 'short' }).toUpperCase();
    const fullDate = date.toLocaleDateString('id-ID', { day: 'numeric', month: 'long', year: 'numeric' });
    const closed = new Date(session.closes_at).getTime() <= Date.now();
    // Judul sesi berisi nama artis, kolom artist berisi kategori atau tim.
    const title = session.title || session.artist || 'Comeback';
    const sub = [session.artist, session.batch_label].filter(Boolean).join(' • ');

    player.innerHTML = `<div class="flex flex-col md:flex-row items-center gap-6">
        <div class="relative w-44 h-44 shrink-0">
            ${poCalendarCoverMarkup(session, 'w-44 h-44 rounded-3xl shadow-xl border-2 border-white relative z-10')}
            <div class="hidden sm:flex absolute -right-5 top-1/2 -translate-y-1/2 w-24 h-24 rounded-full bg-[#2D223B] border-4 border-tosca-400 items-center justify-center animate-spin po-vinyl-spin" aria-hidden="true">
                <div class="w-6 h-6 rounded-full bg-pink-500"></div>
            </div>
        </div>

        <div class="flex-1 w-full text-center md:text-left space-y-2.5">
            <div class="flex items-center justify-center md:justify-start gap-2">
                <div class="flex items-end gap-0.5 h-6" aria-hidden="true">
                    <span class="po-eq-bar w-1 bg-lilac-500 rounded-full"></span>
                    <span class="po-eq-bar w-1 bg-pink-500 rounded-full"></span>
                    <span class="po-eq-bar w-1 bg-lilac-500 rounded-full"></span>
                    <span class="po-eq-bar w-1 bg-pink-500 rounded-full"></span>
                </div>
                <span class="text-xs font-extrabold uppercase tracking-wider text-pink-500">${closed ? 'Open PO Selesai' : 'Now Dropping'} • ${escapeHtml(day)} ${escapeHtml(month)}</span>
            </div>
            <h2 class="font-display text-2xl sm:text-3xl font-extrabold text-[#2D223B]">${escapeHtml(title)}</h2>
            <p class="text-xs sm:text-sm text-slate-500">${escapeHtml(sub ? `${sub} • ${fullDate}` : fullDate)}</p>
            <div class="pt-1">
                <div class="flex justify-between gap-2 text-[11px] font-semibold text-slate-500 mb-1">
                    <span>Slot PO Terisi</span>
                    <span class="text-lilac-600 font-bold">${taken}/${quota > 0 ? quota : '-'}${quota > 0 ? ` (${pct}%)` : ''}</span>
                </div>
                <div class="h-2 rounded-full bg-lilac-50 overflow-hidden">
                    <div class="h-full bg-gradient-to-r from-lilac-500 to-pink-500" data-width="${pct}"></div>
                </div>
            </div>
            <div class="flex flex-wrap items-center justify-center md:justify-start gap-2.5 pt-2">
                <button type="button" data-act="openPoSession" data-act-args="${encodeURIComponent(JSON.stringify([(session.id)]))}" class="btn-gradient text-white text-xs sm:text-sm font-bold px-6 py-2.5 rounded-full shadow">
                    ${closed ? 'Lihat Detail PO' : 'Ikut PO Sekarang'}
                </button>
                <button type="button" data-act="downloadPoCalendar" data-act-args="${encodeURIComponent(JSON.stringify([session.id, 'release']))}" class="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-full border border-lilac-200 bg-white hover:bg-lilac-50 text-xs font-bold text-lilac-700 transition">
                    <i data-lucide="calendar-plus" class="w-3.5 h-3.5"></i> Tambah ke Kalender
                </button>
                <span class="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-full border text-xs font-bold ${closed ? 'border-amber-300 text-amber-700 bg-amber-50' : 'border-tosca-400 text-lilac-600 bg-white'}">
                    <i data-lucide="clock" class="w-3.5 h-3.5"></i>
                    <span data-po-countdown="${escapeHtml(session.closes_at || '')}">${poCountdownText(session.closes_at)}</span>
                </span>
            </div>
        </div>
    </div>`;
    applyDataWidths(player);

    if (!queue || !queueWrap) return;

    queue.innerHTML = rows.map((row, idx) => {
        const rowDate = new Date(row.release_date);
        const rowDay = rowDate.toLocaleDateString('id-ID', { day: '2-digit' });
        const rowMonth = rowDate.toLocaleDateString('id-ID', { month: 'short' }).toUpperCase();
        const rowSlots = (po.slots || []).filter(s => s.session_id === row.id);
        const rowQuota = Number(row.quota_total) || rowSlots.length;
        const rowTaken = rowSlots.filter(s => (s.status || 'available') !== 'available').length;
        const active = idx === activeIdx;
        return `<button type="button" data-act="selectPoCalendarTrack" data-act-args="${encodeURIComponent(JSON.stringify([idx]))}" class="w-full flex items-center justify-between gap-3 p-2.5 rounded-2xl border transition ${active ? 'bg-lilac-50 border-lilac-500/40' : 'border-transparent hover:bg-lilac-50/60'}">
            <div class="flex items-center gap-3 min-w-0">
                <span class="w-5 shrink-0 text-xs font-bold text-lilac-600">0${idx + 1}</span>
                ${poCalendarCoverMarkup(row, 'w-11 h-11 rounded-xl shrink-0')}
                <div class="min-w-0 text-left">
                    <div class="font-display font-bold text-sm text-[#2D223B] truncate">${escapeHtml(row.title || row.artist || 'Comeback')}</div>
                    <div class="text-[11px] text-slate-500 truncate">${escapeHtml(rowDay)} ${escapeHtml(rowMonth)}${row.artist ? ` • ${escapeHtml(row.artist)}` : ''}</div>
                </div>
            </div>
            <span class="shrink-0 px-2.5 py-1 rounded-full bg-emerald-50 text-emerald-700 text-[10px] font-bold">${rowTaken}/${rowQuota > 0 ? rowQuota : '-'}</span>
        </button>`;
    }).join('');
    queueWrap.classList.remove('hidden');
}

function openPoSession(sessionId) {
    const po = getPoState();
    po.tab = 'po';
    po.activeSessionId = sessionId;
    po.deckFlipped = false;
    po.selectedSlotIds = [];
    renderPoPage();
    const deck = document.getElementById('po-deck');
    if (deck) deck.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

// Slot PO hanya untuk akun terdaftar. Tamu diarahkan masuk dulu, lalu bisa
// memilih slot lagi. Database juga menolak pesanan tanpa sesi login.
function isLoggedIn() {
    return Boolean(state.user || state.customer);
}

// Satu form dipakai untuk satu atau beberapa slot sekaligus.
function openPoSlotBooking(slotIds) {
    const po = getPoState();
    const ids = (Array.isArray(slotIds) ? slotIds : [slotIds]).filter(Boolean);
    const slots = ids.map(id => (po.slots || []).find(s => s.id === id)).filter(Boolean);
    if (slots.length === 0) return;
    const session = (po.sessions || []).find(s => s.id === slots[0].session_id);
    if (session && new Date(session.closes_at).getTime() <= Date.now()) {
        showToast('Waktu open PO sudah selesai.', 'error');
        return;
    }

    if (!isLoggedIn()) {
        showToast('Masuk ke akun PICIQUW dulu untuk booking slot PO.', 'error');
        openCustomerAuth('login');
        return;
    }

    po.bookingSlotIds = slots.map(s => s.id);
    po.bookingSlotId = slots[0].id;
    const title = document.getElementById('po-slot-title');
    if (title) {
        const names = slots.map(s => s.member_name || 'Slot').join(', ');
        title.textContent = `${names}${session ? ` • ${session.title}` : ''}`;
    }
    const nameInput = document.getElementById('po-slot-input-name');
    if (nameInput) nameInput.value = state.customer?.name || '';
    const contactInput = document.getElementById('po-slot-input-contact');
    if (contactInput) contactInput.value = state.profile?.contact || '';
    openModal('po-slot-modal');
    setTimeout(() => nameInput?.focus(), 60);
}

async function submitPoSlotBooking() {
    const po = getPoState();
    const ids = (po.bookingSlotIds && po.bookingSlotIds.length > 0)
        ? po.bookingSlotIds
        : (po.bookingSlotId ? [po.bookingSlotId] : []);
    if (ids.length === 0 || !sb) return;
    const slot = (po.slots || []).find(row => row.id === ids[0]);

    const name = (document.getElementById('po-slot-input-name')?.value || '').trim();
    const contact = (document.getElementById('po-slot-input-contact')?.value || '').trim();
    if (!name) {
        showToast('Isi nama kamu dulu ya.', 'error');
        return;
    }
    if (!contact) {
        showToast('Isi LINE/WhatsApp kamu dulu ya.', 'error');
        return;
    }

    const button = document.getElementById('po-slot-submit');
    if (button) button.disabled = true;
    try {
        // Beberapa slot dalam satu pesanan memakai satu tagihan DP gabungan.
        const missingFn = (err) => err?.code === '42883' || /could not find the function|function .* does not exist/i.test(err?.message || '');
        let code = null;
        const fallbackCodes = [];
        let failed = 0;
        const multi = await sb.rpc('po_hold_slots', { p_slot_ids: ids, p_name: name, p_contact: contact });
        if (!multi.error) {
            code = multi.data;
        } else if (missingFn(multi.error)) {
            // Fungsi gabungan belum dipasang: pakai fungsi lama per slot.
            for (const slotId of ids) {
                const one = await sb.rpc('po_slot_hold', { p_slot_id: slotId, p_name: name, p_contact: contact });
                if (one.error) { failed += 1; continue; }
                if (one.data) fallbackCodes.push(one.data);
            }
            if (fallbackCodes.length === 0) throw multi.error;
        } else {
            throw multi.error;
        }

        const session = (po.sessions || []).find(row => row.id === slot?.session_id);
        const dp = Number(session?.dp_amount) || 0;
        const slotCount = code ? ids.length : fallbackCodes.length;
        const totalDp = dp * slotCount;

        po.bookingSlotIds = [];
        po.selectedSlotIds = [];
        closeModal('po-slot-modal');
        await loadPoData(true);

        const note = failed > 0 ? ` ${failed} slot lain gagal karena sudah diambil orang lain.` : '';
        if (dp > 0) {
            showToast(`${slotCount} slot ditahan 24 jam. Tagihan DP ${formatRupiah(totalDp)} sudah dibuat.${note}`, failed > 0 ? 'error' : undefined);
            openInvoiceByCode(code || fallbackCodes[0]);
        } else {
            showToast(`Slot ditahan 24 jam. Kode booking: ${code || fallbackCodes.join(', ')}.${note}`, failed > 0 ? 'error' : undefined);
        }
    } catch (err) {
        console.error('Gagal menahan slot PO:', err);
        showToast(err?.message || 'Gagal menahan slot.', 'error');
    } finally {
        if (button) button.disabled = false;
    }
}

async function submitJastipRequest(event) {
    if (event && typeof event.preventDefault === 'function') event.preventDefault();
    if (!sb) return;

    // Titip cari terikat ke akun supaya progresnya bisa dipantau customer.
    if (!currentAccountId()) {
        showToast('Masuk dulu untuk titip cari barang.', 'error');
        openCustomerAuth('login');
        return;
    }

    const name = (document.getElementById('jastip-customer')?.value || '').trim();
    const contact = (document.getElementById('jastip-contact')?.value || '').trim();
    const url = (document.getElementById('jastip-url')?.value || '').trim();
    if (honeypotFilled('jastip-extra')) {
        showToast('Permintaan tidak bisa dikirim. Muat ulang halaman lalu coba lagi.', 'error');
        return;
    }
    if (!name) {
        showToast('Isi nama customer dulu ya.', 'error');
        return;
    }
    if (!contact) {
        showToast('Isi LINE/WhatsApp kamu dulu ya.', 'error');
        return;
    }
    if (!url) {
        showToast('Tempel link barangnya dulu ya.', 'error');
        return;
    }
    if (!checkCaptcha('jastip')) return;

    const budgetDigits = (document.getElementById('jastip-budget')?.value || '').replace(/\D/g, '');

    try {
        const { error } = await sb.rpc('request_jastip', {
            p_marketplace: document.getElementById('jastip-market')?.value || '',
            p_item_url: url,
            p_item_name: (document.getElementById('jastip-name')?.value || '').trim(),
            p_note: (document.getElementById('jastip-note')?.value || '').trim(),
            p_budget: budgetDigits ? Number(budgetDigits) : null,
            p_contact: contact,
            p_customer_name: name
        });
        if (error) throw error;

        showToast('Titip cari terkirim. Cek statusnya di Profil Saya, tab Titip Cari.');
        newCaptcha('jastip');
        document.getElementById('jastip-url').value = '';
        document.getElementById('jastip-name').value = '';
        document.getElementById('jastip-budget').value = '';
        document.getElementById('jastip-note').value = '';
    } catch (err) {
        console.error('Gagal mengirim request jastip:', err);
        showToast(err?.message || 'Gagal mengirim request.', 'error');
    }
}

// Tombol di kalkulator: bawa hasil hitungan ke form titip cari.
function applySimulationToJastip() {
    const totalText = (document.getElementById('sim-total')?.textContent || '').trim();
    const country = getSimulationCountry();
    const note = document.getElementById('jastip-note');
    if (note) {
        note.value = `Hitungan kalkulator: ${totalText || 'belum diisi'} (${country.name || country.short || ''}${country.symbol ? `, ${country.symbol}` : ''}). Mohon dicek ulang saat penawaran.`;
    }

    switchPage('po');
    switchPoTab('jastip');
    const market = document.getElementById('jastip-market');
    if (market && country.code === 'KR') market.value = 'Bunjang';
    else if (market && country.code === 'JP') market.value = 'Mercari';
    else if (market && country.code === 'CH') market.value = 'Xianyu';
    setTimeout(() => document.getElementById('jastip-url')?.focus(), 120);
}

// ==================== KERANJANG ====================
const CART_STORAGE_KEY = 'piciquw_cart';

// Satu baris keranjang = produk + varian (produk tanpa varian: variant_id null).
function cartKey(productId, variantId) {
    return `${productId}::${variantId || ''}`;
}

function loadCart() {
    try {
        const raw = JSON.parse(localStorage.getItem(CART_STORAGE_KEY) || '[]');
        if (!Array.isArray(raw)) return [];
        return raw
            .filter(item => item && typeof item.product_id === 'string')
            .map(item => ({
                product_id: item.product_id,
                variant_id: (typeof item.variant_id === 'string' && item.variant_id) ? item.variant_id : null,
                qty: Math.min(10, Math.max(1, Math.floor(Number(item.qty) || 1)))
            }))
            .slice(0, 10);
    } catch (_) {
        return [];
    }
}

function saveCart() {
    try {
        localStorage.setItem(CART_STORAGE_KEY, JSON.stringify(state.cart));
    } catch (_) {
        // Mode privat / storage penuh: keranjang tetap jalan di memori.
    }
    renderCartBadge();
    pushCartToAccount();
}

// Keranjang ikut tersimpan di akun, jadi tidak hilang saat customer pindah
// perangkat. Kalau tabel carts belum ada di database, keranjang tetap jalan
// di perangkat ini dan peringatan hanya ditulis sekali.
let cartSyncWarned = false;

async function pushCartToAccount() {
    if (!sb || !state.customer || state.user) return;

    try {
        const del = await sb.from('carts').delete().eq('user_id', state.customer.id);
        if (del.error) throw del.error;
        if (state.cart.length === 0) return;

        const rows = state.cart.map(item => ({
            user_id: state.customer.id,
            product_id: item.product_id,
            variant_id: item.variant_id || null,
            qty: item.qty
        }));
        const ins = await sb.from('carts').insert(rows);
        if (ins.error) throw ins.error;
    } catch (err) {
        if (!cartSyncWarned) {
            cartSyncWarned = true;
            console.warn('Keranjang belum tersimpan ke akun:', err?.message || err);
        }
    }
}

// Saat login: gabungkan keranjang di perangkat dengan keranjang di akun.
// Barang yang ada di dua tempat diambil jumlah yang lebih besar.
async function mergeCartFromAccount() {
    if (!sb || !state.customer) return;

    try {
        const { data, error } = await sb.from('carts')
            .select('product_id,variant_id,qty')
            .eq('user_id', state.customer.id);
        if (error) throw error;

        const merged = new Map();
        for (const item of state.cart) merged.set(cartKey(item.product_id, item.variant_id), item);
        for (const row of data || []) {
            const key = cartKey(row.product_id, row.variant_id);
            const local = merged.get(key);
            merged.set(key, {
                product_id: row.product_id,
                variant_id: row.variant_id || null,
                qty: Math.min(10, Math.max(Number(local?.qty) || 1, Number(row.qty) || 1))
            });
        }

        state.cart = [...merged.values()].slice(0, 10);
        saveCart();
        renderCartModal();
        renderCartBadge();
    } catch (err) {
        if (!cartSyncWarned) {
            cartSyncWarned = true;
            console.warn('Keranjang akun belum dimuat:', err?.message || err);
        }
    }
}

// Saat tab kembali aktif (atau jendela difokuskan), ambil ulang keranjang dari akun.
// Akun menjadi sumber kebenaran supaya perubahan di perangkat lain ikut terbawa.
let cartLastPullAt = 0;
async function pullCartFromAccount() {
    if (!sb || !state.customer || state.user) return;
    const now = Date.now();
    if (now - cartLastPullAt < 8000) return;
    cartLastPullAt = now;

    try {
        const { data, error } = await sb.from('carts')
            .select('product_id,variant_id,qty')
            .eq('user_id', state.customer.id);
        if (error) throw error;
        const remote = (data || [])
            .filter(row => row && typeof row.product_id === 'string')
            .map(row => ({
                product_id: row.product_id,
                variant_id: row.variant_id || null,
                qty: Math.min(10, Math.max(1, Math.floor(Number(row.qty) || 1)))
            })).slice(0, 10);
        if (JSON.stringify(remote) === JSON.stringify(state.cart)) return;
        state.cart = remote;
        try { localStorage.setItem(CART_STORAGE_KEY, JSON.stringify(state.cart)); } catch (_) { /* mode privat */ }
        renderCartBadge();
        renderCartModal();
    } catch (err) {
        if (!cartSyncWarned) {
            cartSyncWarned = true;
            console.warn('Keranjang akun belum dimuat:', err?.message || err);
        }
    }
}

// Hanya produk & varian yang masih ada dan aktif yang dihitung.
function getCartRows() {
    return state.cart
        .map(item => ({
            ...item,
            product: state.products.find(p => p.id === item.product_id),
            variant: item.variant_id ? getProductVariant(item.variant_id) : null
        }))
        .filter(row => row.product && row.product.is_active !== false)
        .filter(row => row.variant_id
            ? Boolean(row.variant) && row.variant.is_active !== false
            : !hasProductVariants(row.product));
}

function getCartRowPrice(row) {
    return Number(row.variant ? row.variant.price : row.product.price) || 0;
}

function getCartRowStock(row) {
    return Math.max(0, Number(row.variant ? row.variant.stock : row.product.stock) || 0);
}

function getCartRowLabel(row) {
    return row.variant ? `${row.product.name}, ${row.variant.name}` : row.product.name;
}

function pruneCart() {
    const rows = getCartRows();
    const clean = rows.map(row => ({
        product_id: row.product_id,
        variant_id: row.variant_id || null,
        qty: row.qty
    }));

    if (clean.length !== state.cart.length) {
        state.cart = clean;
        saveCart();
    }
}

function getCartTotal() {
    return getCartRows().reduce((sum, row) => sum + getCartRowPrice(row) * row.qty, 0);
}

// Selisih harga asli dan harga jual, hanya untuk item yang memang diskon.
function getCartSavings() {
    return getCartRows().reduce((sum, row) => {
        const original = Number(row.variant ? row.variant.original_price : row.product.original_price) || 0;
        const price = getCartRowPrice(row);
        return original > price ? sum + (original - price) * row.qty : sum;
    }, 0);
}

function addToCart(productId, variantId = null, qty = 1) {
    if (state.user) return;

    if (!state.customer) {
        openCustomerAuth('login');
        showToast('Masuk atau daftar akun dulu, ya.', 'error');
        return;
    }

    const product = state.products.find(p => p.id === productId);
    if (!product) return;

    // Satu keranjang hanya untuk satu grup, supaya tagihan marketplace tercatat
    // sebagai Girl Group atau Boy Group dengan jelas.
    const productGroup = getProductGroup(product);
    const cartRows = getCartRows();
    if (cartRows.length > 0) {
        const cartGroups = new Set(cartRows.map(row => getProductGroup(row.product)));
        if (cartGroups.size > 1) {
            showToast('Keranjang berisi produk Girl Group dan Boy Group. Hapus salah satu grup dulu.', 'error');
            return;
        }
        const cartGroup = [...cartGroups][0];
        if (cartGroup !== productGroup) {
            showToast(`Keranjang hanya untuk satu grup. Selesaikan atau kosongkan keranjang ${groupLabel(cartGroup)} dulu sebelum menambah produk ${groupLabel(productGroup)}.`, 'error');
            return;
        }
    }

    const variants = getProductVariants(productId);

    // Produk bervarian wajib dipilih variannya dulu di halaman detail.
    if (variants.length > 0 && !variantId) {
        openProductDetail(productId);
        showToast('Pilih varian dulu ya, lalu klik Keranjang lagi.');
        return;
    }

    const variant = variantId ? variants.find(v => v.id === variantId) : null;
    if (variantId && !variant) return;

    const stock = variant ? (Number(variant.stock) || 0) : (Number(product.stock) || 0);
    const soldOut = variant ? stock <= 0 : (product.is_sold_out || stock <= 0);

    if (soldOut) {
        showToast(variant ? `Varian "${variant.name}" sedang habis.` : 'Produk ini sedang sold out.', 'error');
        return;
    }

    const maxQty = Math.min(10, Math.max(1, stock));
    const key = cartKey(productId, variant ? variant.id : null);
    const existing = state.cart.find(item => cartKey(item.product_id, item.variant_id) === key);

    const wantQty = Math.min(maxQty, Math.max(1, Math.floor(Number(qty) || 1)));

    if (existing) {
        if (existing.qty >= maxQty) {
            showToast(`Jumlah di keranjang sudah mencapai batas stok (${maxQty}).`, 'error');
            return;
        }
        existing.qty = Math.min(maxQty, existing.qty + wantQty);
    } else {
        if (state.cart.length >= 10) {
            showToast('Keranjang maksimal 10 item per pesanan.', 'error');
            return;
        }
        state.cart.push({ product_id: productId, variant_id: variant ? variant.id : null, qty: wantQty });
    }

    saveCart();
    if (window.piqTrack) window.piqTrack('add_to_cart', { product_id: String(productId).slice(0, 40) });
    showToast('Ditambahkan ke keranjang 🛒');
}

function changeCartQty(key, delta) {
    const row = state.cart.find(item => cartKey(item.product_id, item.variant_id) === key);
    if (!row) return;

    const cartRow = getCartRows().find(item => cartKey(item.product_id, item.variant_id) === key);
    const maxQty = Math.min(10, Math.max(1, cartRow ? getCartRowStock(cartRow) : 1));
    row.qty = Math.min(maxQty, Math.max(1, row.qty + delta));

    saveCart();
    renderCartModal();
}

function removeFromCart(key) {
    state.cart = state.cart.filter(item => cartKey(item.product_id, item.variant_id) !== key);
    saveCart();
    renderCartModal();
}

function renderCartBadge() {
    const badge = document.getElementById('market-cart-count');
    if (!badge) return;
    const count = state.cart.reduce((sum, item) => sum + item.qty, 0);
    const visible = count > 0 && !state.user && Boolean(state.customer);
    badge.textContent = String(count);
    badge.classList.toggle('hidden', !visible);
    badge.classList.toggle('flex', visible);
}

function openCartModal() {
    if (state.user) {
        showToast('Keranjang hanya untuk customer.', 'error');
        return;
    }
    if (!state.customer) {
        openCustomerAuth('login');
        showToast('Masuk atau daftar akun dulu untuk memesan.', 'error');
        return;
    }
    pruneCart();
    renderCartModal();
    openModal('cart-modal');
}

function renderCartModal() {
    const itemsEl = document.getElementById('cart-items');
    const emptyEl = document.getElementById('cart-empty');
    const totalEl = document.getElementById('cart-total');
    const checkoutBtn = document.getElementById('cart-checkout-btn');
    if (!itemsEl || !emptyEl || !totalEl) return;

    const rows = getCartRows();

    emptyEl.classList.toggle('hidden', rows.length > 0);
    itemsEl.classList.toggle('hidden', rows.length === 0);

    itemsEl.innerHTML = rows.map(row => {
        const { product, variant, qty } = row;
        const key = cartKey(row.product_id, row.variant_id);
        const maxQty = Math.min(10, Math.max(1, getCartRowStock(row)));
        const image = safeHttpUrl(product.image_url);

        return `
            <div class="flex items-center gap-2.5 p-2 rounded-2xl bg-white border border-slate-200">
                ${image
                    ? `<img src="${escapeHtml(optimizedImageUrlOrRaw(image, 256))}"${optimizedImgAttrs(image, [256], '48px')} alt="" loading="lazy" decoding="async" class="w-12 h-12 rounded-xl object-cover bg-slate-100 shrink-0">`
                    : '<div class="w-12 h-12 rounded-xl bg-slate-100 shrink-0"></div>'}
                <div class="min-w-0 flex-1">
                    <p class="text-[11px] font-bold text-slate-800 truncate">${escapeHtml(product.name)}</p>
                    ${variant ? `<p class="text-[10px] font-bold text-slate-400 truncate">${escapeHtml(variant.name)}</p>` : ''}
                    <p class="text-[11px] font-extrabold text-orange-600">${formatRupiah(getCartRowPrice(row))}</p>
                </div>
                <div class="flex items-center gap-1 shrink-0">
                    <button type="button" data-act="changeCartQty" data-act-args="${encodeURIComponent(JSON.stringify([(key), -1]))}" class="w-6 h-6 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-600 text-xs font-black">−</button>
                    <span class="w-6 text-center text-xs font-extrabold text-slate-700">${qty}</span>
                    <button type="button" data-act="changeCartQty" data-act-args="${encodeURIComponent(JSON.stringify([(key), 1]))}" ${qty >= maxQty ? 'disabled' : ''} class="w-6 h-6 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-600 text-xs font-black disabled:opacity-30">+</button>
                </div>
                <button type="button" data-act="removeFromCart" data-act-args="${encodeURIComponent(JSON.stringify([(key)]))}" class="w-6 h-6 rounded-lg bg-rose-50 hover:bg-rose-100 text-rose-600 text-[11px] font-black shrink-0">✕</button>
            </div>`;
    }).join('');

    totalEl.textContent = formatRupiah(getCartTotal());
    const savingsEl = document.getElementById('cart-savings');
    if (savingsEl) savingsEl.textContent = formatRupiah(getCartSavings());
    if (checkoutBtn) checkoutBtn.disabled = rows.length === 0;
    lucide.createIcons();
}

function startCartCheckout() {
    if (!state.customer) {
        openCustomerAuth('login');
        showToast('Masuk atau daftar akun dulu untuk memesan.', 'error');
        return;
    }
    pruneCart();

    if (getCartRows().length === 0) {
        showToast('Keranjangmu masih kosong.', 'error');
        return;
    }

    state.checkoutMode = 'cart';
    state.checkoutProductId = null;
    resetVoucher();
    if (window.piqTrack) window.piqTrack('begin_checkout', { source: 'cart', items_count: getCartRows().length, product_id: String(getCartRows()[0]?.product_id || 'cart').slice(0, 40) });
    closeModal('cart-modal');
    prepareCheckoutModal();
    openModal('market-checkout-modal');
}

// Menyesuaikan isi modal checkout untuk mode satuan (Beli) atau keranjang.
function prepareCheckoutModal() {
    const isCart = state.checkoutMode === 'cart';

    // Nama pemesan otomatis diisi dari nama akun customer (masih bisa diubah).
    const nameInput = document.getElementById('checkout-name-input');
    if (nameInput && !nameInput.value.trim() && state.customer) {
        nameInput.value = state.customer.name || '';
    }

    // Kontak dari profil dipakai lagi supaya customer tidak mengetik ulang.
    const contactInput = document.getElementById('checkout-contact-input');
    if (contactInput && !contactInput.value.trim() && state.profile?.contact) {
        contactInput.value = state.profile.contact;
    }

    fillCheckoutAddressSelect();

    const singleEl = document.getElementById('checkout-single');
    const qtyWrapEl = document.getElementById('checkout-qty-wrap');
    const itemsEl = document.getElementById('checkout-items');

    if (singleEl) singleEl.classList.toggle('hidden', isCart);
    if (qtyWrapEl) qtyWrapEl.classList.toggle('hidden', isCart);

    if (itemsEl) {
        itemsEl.classList.toggle('hidden', !isCart);
        itemsEl.innerHTML = isCart
            ? getCartRows().map(row => `
                <div class="flex items-center justify-between gap-2 text-[11px]">
                    <span class="min-w-0 flex-1 text-slate-700 font-bold truncate">${escapeHtml(getCartRowLabel(row))} <span class="text-slate-400">×${row.qty}</span></span>
                    <span class="font-extrabold text-slate-800 shrink-0">${formatRupiah(getCartRowPrice(row) * row.qty)}</span>
                </div>`).join('')
            : '';
    }

    updateCheckoutTotal();
}

function openCheckoutModal(productId, variantId = null, qty = 1) {
    const product = state.products.find(p => p.id === productId);
    if (!product) return;

    if (!state.customer) {
        openCustomerAuth('login');
        showToast('Masuk atau daftar akun dulu untuk memesan.', 'error');
        return;
    }

    const variants = getProductVariants(productId);
    if (variants.length > 0 && !variantId) {
        openProductDetail(productId);
        showToast('Pilih varian dulu ya, lalu klik Beli Sekarang.');
        return;
    }

    const variant = variantId ? variants.find(v => v.id === variantId) : null;
    if (variantId && !variant) return;

    const stock = variant ? (Number(variant.stock) || 0) : (Number(product.stock) || 0);

    // Pengaman tambahan: tombol memang sudah disabled, tapi state bisa berubah (realtime).
    if (variant ? stock <= 0 : (product.is_sold_out || stock <= 0)) {
        showToast(variant ? `Varian "${variant.name}" sedang habis.` : 'Produk ini sedang sold out.', 'error');
        return;
    }

    state.checkoutProductId = productId;
    state.checkoutVariantId = variant ? variant.id : null;
    state.checkoutMode = 'single';
    resetVoucher();
    if (window.piqTrack) window.piqTrack('begin_checkout', { product_id: String(productId).slice(0, 40) });

    const image = safeHttpUrl(product.image_url);
    const imageEl = document.getElementById('checkout-image');
    if (image) {
        imageEl.src = optimizedImageUrlOrRaw(image, 640);
        imageEl.classList.remove('hidden');
    } else {
        imageEl.src = '';
        imageEl.classList.add('hidden');
    }

    document.getElementById('checkout-name').textContent = product.name;

    const variantEl = document.getElementById('checkout-variant');
    if (variantEl) {
        variantEl.textContent = variant ? `Varian: ${variant.name}` : '';
        variantEl.classList.toggle('hidden', !variant);
    }

    document.getElementById('checkout-price').textContent = formatRupiah(variant ? variant.price : product.price);
    const checkoutStockEl = document.getElementById('checkout-stock');
    if (checkoutStockEl) {
        checkoutStockEl.textContent = `Stok tersedia: ${stock}`;
        checkoutStockEl.classList.toggle('hidden', product.show_stock === false);
    }

    const qtyInput = document.getElementById('checkout-qty');
    qtyInput.max = String(Math.max(1, stock));
    qtyInput.value = String(Math.min(Math.max(1, Math.floor(Number(qty) || 1)), Math.max(1, stock)));
    prepareCheckoutModal();
    openModal('market-checkout-modal');
}

// Subtotal sebelum voucher, dihitung dari isi keranjang atau qty pada mode satuan.
function getCheckoutSubtotal() {
    if (state.checkoutMode === 'cart') return getCartTotal();

    const product = state.products.find(p => p.id === state.checkoutProductId);
    if (!product) return 0;

    const variant = state.checkoutVariantId ? getProductVariant(state.checkoutVariantId) : null;
    const unitPrice = Number(variant ? variant.price : product.price) || 0;
    const maxQty = Math.max(1, Number(variant ? variant.stock : product.stock) || 1);
    const rawQty = Number(document.getElementById('checkout-qty')?.value) || 1;
    const qty = Math.min(Math.max(1, Math.floor(rawQty)), maxQty);
    return unitPrice * qty;
}

// Tombol − dan + di modal Buat Pesanan. Batas atasnya sama dengan atribut max input.
function stepCheckoutQty(delta) {
    const input = document.getElementById('checkout-qty');
    if (!input) return;

    const max = Math.max(1, Number(input.max) || 1);
    const current = Math.min(Math.max(1, Math.floor(Number(input.value) || 1)), max);
    input.value = String(Math.min(Math.max(1, current + (Number(delta) || 0)), max));
    updateCheckoutTotal();
}

function updateCheckoutTotal() {
    const totalEl = document.getElementById('checkout-total');
    if (!totalEl) return;

    const subtotal = getCheckoutSubtotal();
    const discount = Math.min(subtotal, Math.max(0, Number(state.voucher.discount) || 0));

    const discountRow = document.getElementById('checkout-discount-row');
    const discountEl = document.getElementById('checkout-discount');
    if (discountEl) discountEl.textContent = `-${formatRupiah(discount)}`;
    if (discountRow) discountRow.classList.toggle('hidden', discount <= 0);

    totalEl.textContent = formatRupiah(subtotal - discount);
}

function resetVoucher() {
    state.voucher = { code: '', discount: 0 };

    const input = document.getElementById('checkout-voucher-input');
    if (input) input.value = '';

    const msg = document.getElementById('checkout-voucher-msg');
    if (msg) {
        msg.textContent = '';
        msg.classList.add('hidden');
    }

    updateCheckoutTotal();
}

// Potongan hanya untuk tampilan; server menghitung ulang saat pesanan dibuat.
async function applyVoucherCode() {
    if (!sb) return;

    const input = document.getElementById('checkout-voucher-input');
    const msg = document.getElementById('checkout-voucher-msg');
    const code = (input?.value || '').trim().toUpperCase();

    if (!code) {
        showToast('Isi kode voucher dulu.', 'error');
        return;
    }

    try {
        const { data, error } = await sb.rpc('check_voucher', { p_code: code, p_total: getCheckoutSubtotal() });
        if (error) throw error;

        const row = Array.isArray(data) ? data[0] : data;

        if (!row || row.valid !== true) {
            state.voucher = { code: '', discount: 0 };
            if (msg) {
                msg.textContent = row?.message || 'Kode voucher tidak valid.';
                msg.className = 'text-[11px] font-bold text-rose-600';
                msg.classList.remove('hidden');
            }
            updateCheckoutTotal();
            return;
        }

        state.voucher = { code, discount: Number(row.discount) || 0 };
        if (msg) {
            msg.textContent = `Voucher ${code} dipakai, hemat ${formatRupiah(state.voucher.discount)}`;
            msg.className = 'text-[11px] font-bold text-tosca-600';
            msg.classList.remove('hidden');
        }
        updateCheckoutTotal();
    } catch (err) {
        console.error('Cek voucher error:', err);
        showToast(err?.message || 'Gagal memeriksa voucher.', 'error');
    }
}

async function handleMarketOrder(e) {
    e.preventDefault();
    if (!sb) return;

    const isCart = state.checkoutMode === 'cart';
    const product = state.products.find(p => p.id === state.checkoutProductId);

    let items = [];
    if (isCart) {
        items = getCartRows().map(row => ({
            product_id: row.product_id,
            variant_id: row.variant_id || null,
            qty: row.qty
        }));
    } else if (product) {
        const qtyInput = document.getElementById('checkout-qty');
        const variant = state.checkoutVariantId ? getProductVariant(state.checkoutVariantId) : null;
        const maxQty = Math.max(1, Number(variant ? variant.stock : product.stock) || 1);
        const qty = Math.min(Math.max(1, Math.floor(Number(qtyInput.value) || 1)), maxQty);
        items = [{ product_id: product.id, variant_id: variant ? variant.id : null, qty }];
    }

    if (items.length === 0) {
        showToast('Tidak ada produk untuk dipesan.', 'error');
        return;
    }

    if (items.length > 10) {
        showToast('Maksimal 10 produk per pesanan.', 'error');
        return;
    }

    if (isCart) {
        const cartGroups = new Set(getCartRows().map(row => getProductGroup(row.product)));
        if (cartGroups.size > 1) {
            showToast('Keranjang berisi produk Girl Group dan Boy Group. Buat pesanan terpisah untuk tiap grup.', 'error');
            return;
        }
    }

    const submitBtn = document.getElementById('checkout-submit-btn');
    const submitLabel = document.getElementById('checkout-submit-label');
    submitBtn.disabled = true;
    if (submitLabel) submitLabel.textContent = 'Memproses...';

    try {
        const { data, error } = await sb.rpc('create_marketplace_order', {
            p_items: items,
            p_customer_name: document.getElementById('checkout-name-input').value.trim(),
            p_contact: document.getElementById('checkout-contact-input').value.trim(),
            p_note: document.getElementById('checkout-note-input').value.trim(),
            p_voucher_code: state.voucher.code || null
        });
        if (error) throw error;

        const invoiceCode = Array.isArray(data) ? data[0] : data;
        if (window.piqTrack) window.piqTrack('order_created', { items_count: items.length, product_id: String(items[0]?.product_id || '').slice(0, 40) });
        closeModal('market-checkout-modal');
        document.getElementById('market-checkout-modal').querySelector('form').reset();

        if (isCart) {
            state.cart = [];
            saveCart();
        }
        state.checkoutMode = 'single';
        state.checkoutProductId = null;
        state.checkoutVariantId = null;
        resetVoucher();

        await fetchAllData();
        showToast(`Pesanan dibuat! Kode tagihanmu: ${invoiceCode}`);

        // Langsung bawa customer ke tagihannya supaya bisa bayar tanpa menyalin kode.
        switchPage('billing');
        document.getElementById('customer-invoice-code').value = invoiceCode;
        await lookupInvoiceByCode(invoiceCode);
    } catch (err) {
        console.error('Buat pesanan error:', err);
        showToast(err?.message || 'Gagal membuat pesanan.', 'error');
    } finally {
        submitBtn.disabled = false;
        if (submitLabel) submitLabel.textContent = 'Buat Pesanan & Lanjut Bayar';
    }
}

// ====== KEAMANAN & WAKTU SERVER ======
// Alamat dari database hanya boleh https. http:// diterima hanya saat situs
// dibuka dari localhost, supaya pengembangan mudah dan data asli tetap aman.
function safeHttpUrl(url) {
    const raw = String(url || '').trim();
    if (!raw) return '';
    try {
        const u = new URL(raw, window.location.href);
        const isLocal = ['localhost', '127.0.0.1', '[::1]'].includes(window.location.hostname);
        if (u.protocol === 'https:') return u.href;
        if (u.protocol === 'http:' && isLocal) return u.href;
        return '';
    } catch (e) {
        return '';
    }
}

// Link checkout bebas domain, tidak dibatasi ke domain Shopee saja. Tetap
// wajib http atau https supaya link berbahaya seperti javascript: ditolak.
function safeShopeeUrl(url) {
    const raw = String(url || '').trim();
    if (!raw) return '';
    try {
        const u = new URL(raw, window.location.href);
        if (u.protocol !== 'https:' && u.protocol !== 'http:') return '';
        return u.href;
    } catch (e) {
        return '';
    }
}

// ====== CAPTCHA SEDERHANA, HONEYPOT, DAN BATAS LOGIN ======
// Ini penahan bot sederhana. Penahan utama tetap batas jumlah permintaan
// per jaringan di database dan di endpoint AI.
const PUBLIC_CAPTCHA = {
    admin:  { question: 'admin-login-captcha-q', input: 'admin-login-captcha', answer: null },
    jastip: { question: 'jastip-captcha-q', input: 'jastip-captcha', answer: null },
    guest:  { question: 'guest-captcha-q', input: 'guest-captcha', answer: null }
};

function newCaptcha(key) {
    const slot = PUBLIC_CAPTCHA[key];
    if (!slot) return;

    const a = 2 + Math.floor(Math.random() * 8);
    const b = 2 + Math.floor(Math.random() * 8);
    slot.answer = a + b;

    const question = document.getElementById(slot.question);
    if (question) question.textContent = `${a} + ${b} = ?`;
    const input = document.getElementById(slot.input);
    if (input) input.value = '';
}

function checkCaptcha(key) {
    const slot = PUBLIC_CAPTCHA[key];
    if (!slot) return true;

    const input = document.getElementById(slot.input);
    const value = Number(String(input?.value || '').replace(/\D/g, ''));
    if (slot.answer === null || value !== slot.answer) {
        showToast('Jawaban verifikasi belum benar. Coba lagi.', 'error');
        newCaptcha(key);
        return false;
    }
    return true;
}

function refreshAdminCaptcha() { newCaptcha('admin'); }
function refreshJastipCaptcha() { newCaptcha('jastip'); }
function refreshGuestCaptcha() { newCaptcha('guest'); }

// Kolom jebakan yang tidak terlihat. Kalau terisi, pengirimnya bot.
function honeypotFilled(id) {
    const el = document.getElementById(id);
    return Boolean(el && String(el.value || '').trim());
}

// Batas percobaan login admin di perangkat ini: 5 kali gagal dalam 15 menit.
const ADMIN_LOGIN_GUARD_KEY = 'pcq_admin_login_guard';
const ADMIN_LOGIN_MAX_FAILS = 5;
const ADMIN_LOGIN_WINDOW_MS = 15 * 60 * 1000;

function readLoginGuard() {
    try {
        const raw = JSON.parse(localStorage.getItem(ADMIN_LOGIN_GUARD_KEY) || '{}');
        return { fails: Number(raw.fails) || 0, since: Number(raw.since) || 0 };
    } catch (e) {
        return { fails: 0, since: 0 };
    }
}

function loginGuardBlocked() {
    const guard = readLoginGuard();
    if (guard.fails < ADMIN_LOGIN_MAX_FAILS) return false;
    return Date.now() - guard.since < ADMIN_LOGIN_WINDOW_MS;
}

function recordLoginFail() {
    const guard = readLoginGuard();
    const fresh = Date.now() - guard.since > ADMIN_LOGIN_WINDOW_MS;
    const next = { fails: fresh ? 1 : guard.fails + 1, since: fresh ? Date.now() : guard.since };
    try { localStorage.setItem(ADMIN_LOGIN_GUARD_KEY, JSON.stringify(next)); } catch (e) { /* penyimpanan penuh */ }
}

function clearLoginGuard() {
    try { localStorage.removeItem(ADMIN_LOGIN_GUARD_KEY); } catch (e) { /* abaikan */ }
}

// ====== VERIFIKASI ULANG UNTUK AKSI SENSITIF ADMIN ======
// Set Lunas dan perubahan rekening meminta password lagi, jadi sesi yang
// dibiarkan terbuka di komputer orang lain tidak bisa dipakai begitu saja.
let reauthResolver = null;

function requireAdminReauth(reason) {
    const modal = document.getElementById('reauth-modal');
    if (!state.user || !modal) return Promise.resolve(false);

    const reasonEl = document.getElementById('reauth-reason');
    if (reasonEl) reasonEl.textContent = reason || 'Aksi ini butuh password admin.';
    const input = document.getElementById('reauth-password');
    if (input) input.value = '';
    document.getElementById('reauth-error')?.classList.add('hidden');
    openModal('reauth-modal');
    setTimeout(() => document.getElementById('reauth-password')?.focus(), 120);

    return new Promise(resolve => { reauthResolver = resolve; });
}

function finishReauth(result) {
    closeModal('reauth-modal');
    const resolve = reauthResolver;
    reauthResolver = null;
    if (resolve) resolve(Boolean(result));
}

async function submitReauth(event) {
    if (event) event.preventDefault();
    if (!sb || !state.user?.email) return finishReauth(false);

    const password = document.getElementById('reauth-password')?.value || '';
    const errorBox = document.getElementById('reauth-error');
    const btn = document.getElementById('reauth-submit');

    if (!password) {
        if (errorBox) { errorBox.textContent = 'Isi password admin dulu.'; errorBox.classList.remove('hidden'); }
        return;
    }

    if (btn) { btn.disabled = true; btn.textContent = 'Memeriksa...'; }
    // Cek password langsung ke endpoint token tanpa menyimpan sesi baru.
    // Dengan begitu sesi admin yang sudah lolos 2FA (aal2) tidak turun level.
    let ok = false;
    let failMessage = '';
    try {
        const base = normalizeSupabaseUrl(SUPABASE_URL);
        const res = await fetch(base + '/auth/v1/token?grant_type=password', {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                apikey: SUPABASE_ANON_KEY,
                Authorization: 'Bearer ' + SUPABASE_ANON_KEY
            },
            body: JSON.stringify({ email: state.user.email, password })
        });
        ok = res.ok;
        if (!ok) {
            let data = {};
            try { data = await res.json(); } catch (e) { /* bukan JSON */ }
            const msg = String(data.error_description || data.msg || data.error || '');
            failMessage = /invalid|credentials/i.test(msg) || res.status === 400
                ? 'Password salah. Coba lagi.'
                : (res.status === 429
                    ? 'Terlalu banyak percobaan. Tunggu beberapa menit lalu coba lagi.'
                    : 'Gagal memeriksa password. Coba lagi.');
        }
    } catch (err) {
        failMessage = 'Tidak bisa terhubung ke server. Periksa koneksi internet lalu coba lagi.';
    }

    if (btn) { btn.disabled = false; btn.textContent = 'Lanjutkan'; }

    if (!ok) {
        if (errorBox) { errorBox.textContent = failMessage || 'Password salah. Coba lagi.'; errorBox.classList.remove('hidden'); }
        return;
    }

    finishReauth(true);
}

function cancelReauth() { finishReauth(false); }

// ====== KELUAR OTOMATIS SAAT ADMIN TIDAK AKTIF ======
const ADMIN_IDLE_MS = 20 * 60 * 1000;
let lastAdminActivity = Date.now();

function noteAdminActivity() { lastAdminActivity = Date.now(); }

function startAdminIdleWatch() {
    ['pointerdown', 'keydown', 'touchstart'].forEach(type => {
        document.addEventListener(type, noteAdminActivity, { passive: true });
    });

    setInterval(() => {
        if (!state.user) return;
        if (Date.now() - lastAdminActivity < ADMIN_IDLE_MS) return;
        lastAdminActivity = Date.now();
        showToast('Admin Mode ditutup karena tidak ada aktivitas selama 20 menit.');
        logoutAdmin();
    }, 60 * 1000);
}

// Jam server (selisih terhadap jam perangkat), supaya hitungan denda tidak bergantung pada jam HP customer.
function serverNow() {
    return Date.now() + (state.serverOffsetMs || 0);
}

async function syncServerTime() {
    if (!sb) return;
    try {
        const t0 = Date.now();
        const { data, error } = await sb.rpc('server_now');
        const t1 = Date.now();
        if (error || !data) return;
        const serverMs = new Date(data).getTime();
        if (Number.isNaN(serverMs)) return;
        state.serverOffsetMs = serverMs - Math.round((t0 + t1) / 2);
    } catch (e) {
        console.warn('Sinkron jam server gagal, memakai jam perangkat.', e);
    }
}

// Satu handler klik untuk tombol yang membawa data dari database lewat data-attribute,
// sehingga tidak ada lagi nilai dari database yang disisipkan ke dalam atribut onclick.
document.addEventListener('click', (e) => {
    const reviewPhotoBtn = e.target.closest('[data-review-photo]');
    if (reviewPhotoBtn) {
        openImageLightbox(reviewPhotoBtn.dataset.reviewPhoto, `Foto testimoni, ${reviewPhotoBtn.dataset.reviewAuthor || 'Pembeli PICIQUW'}`);
        return;
    }

    const proofBtn = e.target.closest('[data-proof-path], [data-proof-url]');
    if (proofBtn) {
        openInvoiceProof(proofBtn.dataset.proofPath || '', proofBtn.dataset.proofUrl || '', proofBtn.dataset.proofTitle || 'Bukti Bayar');
        return;
    }

    const myInvoiceBtn = e.target.closest('[data-open-invoice]');
    if (myInvoiceBtn) {
        openMyInvoice(myInvoiceBtn.dataset.openInvoice);
        return;
    }

    const cancelOrderBtn = e.target.closest('[data-cancel-invoice]');
    if (cancelOrderBtn) {
        handleCancelOrder(cancelOrderBtn.dataset.cancelInvoice);
        return;
    }

    const repeatOrderBtn = e.target.closest('[data-repeat-invoice]');
    if (repeatOrderBtn) {
        repeatOrder(repeatOrderBtn.dataset.repeatInvoice);
        return;
    }

    const loadMoreBtn = e.target.closest('[data-load-more]');
    if (loadMoreBtn) {
        const kind = loadMoreBtn.dataset.loadMore;
        if (kind === 'admin-invoices') {
            state.adminInvoiceLimit += 20;
            renderAdminInvoices();
        } else if (kind === 'customers') {
            state.customerLimit += 20;
            renderCustomerList();
        } else if (kind === 'orders') {
            state.orderLimit += 12;
            renderOrdersPage();
        }
        return;
    }

    const variantRemove = e.target.closest('[data-variant-remove]');
    if (variantRemove) {
        variantRemove.parentElement?.remove();
        updateProductVariantSummary();
        return;
    }

    // Pilihan varian hanya di halaman detail produk (baris varian admin memakai data-variant-id juga).
    const variantPick = e.target.closest('#detail-variant-list [data-variant-id]');
    if (variantPick) {
        selectProductVariant(variantPick.dataset.variantId);
        return;
    }

    const categoryChip = e.target.closest('[data-market-category]');
    if (categoryChip) {
        setMarketCategory(categoryChip.dataset.marketCategory);
        return;
    }

    const countryChip = e.target.closest('[data-market-country]');
    if (countryChip) {
        setMarketCountry(countryChip.dataset.marketCountry);
        return;
    }

    const artistChip = e.target.closest('[data-market-artist]');
    if (artistChip) {
        setMarketArtist(artistChip.dataset.marketArtist);
        return;
    }

    const qnaPill = e.target.closest('[data-qna-cat]');
    if (qnaPill) {
        setQnaCategory(qnaPill.dataset.qnaCat);
        return;
    }

    const qnaCatMove = e.target.closest('[data-qna-cat-move]');
    if (qnaCatMove) {
        moveQnaCategory(qnaCatMove.dataset.qnaCatId, qnaCatMove.dataset.qnaCatMove);
        return;
    }

    const qnaItemMove = e.target.closest('[data-qna-item-move]');
    if (qnaItemMove) {
        moveQnaItem(qnaItemMove.dataset.qnaItemId, qnaItemMove.dataset.qnaItemMove);
        return;
    }

    const qnaItemEdit = e.target.closest('[data-qna-item-edit]');
    if (qnaItemEdit) {
        openQnaItemEditor(qnaItemEdit.dataset.qnaItemEdit);
        return;
    }

    const qnaCatRename = e.target.closest('[data-qna-cat-rename]');
    if (qnaCatRename) {
        renameQnaCategory(qnaCatRename.dataset.qnaCatRename);
        return;
    }

    const qnaFormat = e.target.closest('[data-qna-format]');
    if (qnaFormat) {
        handleQnaFormat(qnaFormat.dataset.qnaFormat);
        return;
    }

    const sectionEdit = e.target.closest('[data-section-edit]');
    if (sectionEdit) {
        openSectionEditorModal(sectionEdit.dataset.sectionEdit);
        return;
    }

    const sectionMove = e.target.closest('[data-section-move]');
    if (sectionMove) {
        moveSection(sectionMove.dataset.sectionId, sectionMove.dataset.sectionMove);
        return;
    }

    const sectionItemMove = e.target.closest('[data-section-item-move]');
    if (sectionItemMove) {
        moveSectionItem(Number(sectionItemMove.dataset.itemIndex), sectionItemMove.dataset.sectionItemMove);
        return;
    }

    const sectionItemRemove = e.target.closest('[data-section-item-remove]');
    if (sectionItemRemove) {
        removeSectionItem(Number(sectionItemRemove.dataset.sectionItemRemove));
        return;
    }

    const sectionItemAdd = e.target.closest('[data-section-item-add]');
    if (sectionItemAdd) {
        addSectionItem(sectionItemAdd.dataset.sectionItemAdd);
        return;
    }

    if (e.target.closest('[data-market-see-all]')) {
        setMarketCategory('ALL');
        document.getElementById('product-grid').scrollIntoView({ behavior: 'smooth', block: 'start' });
        return;
    }

    const el = e.target.closest('[data-copy], [data-lightbox], [data-delete-type]');
    if (!el) return;
    if (el.hasAttribute('data-copy')) {
        copyText(el.dataset.copy, el.dataset.copyMsg || 'Disalin!');
    } else if (el.hasAttribute('data-lightbox')) {
        openImageLightbox(el.dataset.lightbox, el.dataset.lightboxTitle || 'Preview Gambar');
    } else if (el.hasAttribute('data-delete-type')) {
        openDeleteModal(el.dataset.deleteType, el.dataset.deleteId, el.dataset.deleteLabel || '');
    }
});

async function copyText(text, successMsg = 'Disalin!') {
    const value = String(text ?? '');

    // Jalur 1: Clipboard API. Di WebView (browser dalam LINE/Instagram) API ini sering
    // tidak tersedia atau ditolak, sehingga dulu tombol Salin diam saja.
    if (navigator.clipboard && navigator.clipboard.writeText) {
        try {
            await navigator.clipboard.writeText(value);
            showToast(successMsg);
            return;
        } catch (err) {
            console.warn('Clipboard API gagal, pakai fallback:', err);
        }
    }

    // Jalur 2: textarea + execCommand('copy') untuk browser lama / WebView.
    let copied = false;
    try {
        const area = document.createElement('textarea');
        area.value = value;
        area.setAttribute('readonly', '');
        area.style.position = 'fixed';
        area.style.top = '-1000px';
        area.style.opacity = '0';
        document.body.appendChild(area);
        area.select();
        area.setSelectionRange(0, value.length);
        copied = document.execCommand('copy');
        document.body.removeChild(area);
    } catch (err) {
        console.warn('Fallback copy gagal:', err);
        copied = false;
    }

    if (copied) {
        showToast(successMsg);
        return;
    }

    // Jalur 3: tidak bisa menyalin otomatis -> tampilkan teksnya agar bisa disalin manual.
    showToast(`Gagal menyalin otomatis. Salin manual: ${value}`, 'error');
}

// ==================== POPUP PENGUMUMAN BROADCAST ====================
const SITE_POPUP_SEEN_KEY = 'piciquw-popup-seen-v1';
let activeSitePopup = null;
const sitePopupSeenMemory = new Set();

function readSeenSitePopups() {
    const ids = new Set(sitePopupSeenMemory);
    try {
        const raw = localStorage.getItem(SITE_POPUP_SEEN_KEY);
        const parsed = raw ? JSON.parse(raw) : [];
        if (Array.isArray(parsed)) parsed.forEach(id => ids.add(String(id)));
    } catch (err) { /* localStorage tidak tersedia */ }
    return ids;
}

function rememberSitePopup(id) {
    if (!id) return;
    sitePopupSeenMemory.add(String(id));
    try {
        const ids = [...readSeenSitePopups()].slice(-50);
        localStorage.setItem(SITE_POPUP_SEEN_KEY, JSON.stringify(ids));
    } catch (err) { /* localStorage tidak tersedia */ }
}

function safeSitePopupUrl(url) {
    const raw = String(url || '').trim();
    if (!raw) return '/';
    if (raw.startsWith('/') && !raw.startsWith('//')) return raw;
    try {
        const parsed = new URL(raw);
        if (parsed.protocol === 'https:') return parsed.href;
    } catch (err) { /* link tidak valid */ }
    return '/';
}

function closeSitePopup() {
    const current = activeSitePopup;
    activeSitePopup = null;
    if (current && current.id) rememberSitePopup(current.id);
    closeModal('site-popup-modal');
}

function showSitePopup(campaign) {
    if (!campaign || !campaign.id || state.user || state.currentPage === 'dashboard') return;
    if (getOpenModal()) return;
    const modal = document.getElementById('site-popup-modal');
    const titleEl = document.getElementById('site-popup-title');
    const bodyEl = document.getElementById('site-popup-body');
    const link = document.getElementById('site-popup-link');
    if (!modal || !titleEl || !bodyEl || !link) return;

    titleEl.textContent = String(campaign.title || '');
    bodyEl.textContent = String(campaign.body || '');
    const url = safeSitePopupUrl(campaign.url);
    link.href = url;
    if (/^https:\/\//i.test(url)) {
        link.target = '_blank';
        link.rel = 'noopener noreferrer';
    } else {
        link.removeAttribute('target');
        link.removeAttribute('rel');
    }
    link.onclick = () => {
        if (activeSitePopup && activeSitePopup.id) rememberSitePopup(activeSitePopup.id);
        activeSitePopup = null;
    };

    activeSitePopup = campaign;
    openModal('site-popup-modal');
}

async function loadSitePopups() {
    if (!sb || state.user) return;
    const { data, error } = await sb.rpc('active_site_popups');
    if (error || !Array.isArray(data)) return;
    const rows = data.filter(row => row && row.id && String(row.title || '').trim() && String(row.body || '').trim());
    if (rows.length === 0) return;
    const latest = rows[0];
    if (readSeenSitePopups().has(String(latest.id))) return;
    showSitePopup(latest);
}

// Modal bisa dipakai keyboard: fokus pindah ke isi modal, Tab berputar di
// dalamnya, Escape menutup, dan fokus kembali ke tombol pembuka.
let lastFocusedBeforeModal = null;

function openModal(id) {
    const el = document.getElementById(id);
    if (!el) return;
    lastFocusedBeforeModal = document.activeElement;
    el.classList.remove('hidden');
    el.classList.add('flex');
    el.setAttribute('role', 'dialog');
    el.setAttribute('aria-modal', 'true');

    const focusTarget = el.querySelector('[autofocus], input:not([type="hidden"]), select, textarea, button');
    if (focusTarget) {
        try { focusTarget.focus({ preventScroll: true }); } catch (err) { focusTarget.focus(); }
    }
}

function closeModal(id) {
    const el = document.getElementById(id);
    if (!el) return;
    el.classList.add('hidden');
    el.classList.remove('flex');
    el.removeAttribute('aria-modal');

    if (lastFocusedBeforeModal && document.contains(lastFocusedBeforeModal) && typeof lastFocusedBeforeModal.focus === 'function') {
        try { lastFocusedBeforeModal.focus({ preventScroll: true }); } catch (err) { /* elemen sudah hilang */ }
    }
    lastFocusedBeforeModal = null;
}

function getOpenModal() {
    return [...document.querySelectorAll('[id$="-modal"]')]
        .find(el => !el.classList.contains('hidden')) || null;
}

// Tab dan Shift+Tab berputar di dalam modal yang sedang terbuka.
function trapModalFocus(modal, event) {
    const items = [...modal.querySelectorAll('a[href], button:not([disabled]), input:not([type="hidden"]):not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])')]
        .filter(el => el.offsetParent !== null);
    if (items.length === 0) return;

    const first = items[0];
    const last = items[items.length - 1];
    if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
    }
}

document.addEventListener('keydown', event => {
    const modal = getOpenModal();
    if (!modal) return;
    if (event.key === 'Escape') {
        event.preventDefault();
        if (modal.id === 'site-popup-modal') closeSitePopup();
        else closeModal(modal.id);
        return;
    }
    if (event.key === 'Tab') trapModalFocus(modal, event);
});

function openImageLightbox(src, title = 'Preview Gambar') {
    document.getElementById('lightbox-img').src = safeHttpUrl(src);
    document.getElementById('lightbox-title').textContent = title;
    openModal('lightbox-modal');
}

function showToast(message, type = 'success') {
    const container = document.getElementById('toast-container');
    const toast = document.createElement('div');
    const bg = type === 'error' ? 'bg-rose-600 text-white' : 'bg-slate-800 text-white';
    toast.className = `${bg} px-4 py-3.5 rounded-2xl shadow-xl text-xs font-bold flex items-center gap-2.5 pointer-events-auto transform transition-all duration-300 max-w-full`;
    toast.innerHTML = `<span class="shrink-0">${type === 'error' ? '⚠️' : '✨'}</span><span>${escapeHtml(message)}</span>`;
    container.appendChild(toast);
    setTimeout(() => {
        toast.classList.add('opacity-0', '-translate-y-2');
        setTimeout(() => toast.remove(), 300);
    }, 3000);
}

// ==================== TESTIMONI / ULASAN ====================
function getProductNameById(productId) {
    if (!productId) return '';
    const product = (state.products || []).find(p => p.id === productId);
    return product ? product.name : '';
}

function reviewStarsHtml(rating) {
    const value = Math.max(1, Math.min(5, Number(rating) || 5));
    return `<span class="text-amber-500 tracking-tight" aria-label="${value} dari 5 bintang">${'★'.repeat(value)}<span class="text-slate-200">${'★'.repeat(5 - value)}</span></span>`;
}

// ==================== BERANDA: SOROTAN PRODUK, PENCAPAIAN & NAVIGASI BAWAH ====================
// Sorotan produk memakai gaya kartu bertumpuk (photocard): kartu depan bisa di-tap
// untuk buka detail, geser kiri/kanan atau klik titik untuk pindah kartu.
// Angka pencapaian diatur sekali di HOME_STATS (js/config.js).
const HOME_STACK_GRADIENTS = [
    ['#E0CDED', '#BCE2C5'],
    ['#F3CDE5', '#E0CDED'],
    ['#D7EFDC', '#BB90D6'],
    ['#EFE4F7', '#BCE2C5'],
    ['#F9E5F1', '#CDADE0'],
    ['#EFE4F7', '#EFE4F7']
];
const HOME_CAROUSEL_DELAY = 6000;

let homeStackProducts = [];
let homeStackIndex = 0;
let homeStackKey = '';
let homeStackTimer = null;
let homeStackReduced = false;

// Angka "pesanan selesai" & "testimoni pembeli" menghitung naik dari 0 saat
// bagian itu pertama kali terlihat (sekali per muat halaman, ±1,1 detik).
let homeStatsAnimated = false;
let homeStatsObserver = null;

function renderHomeStats() {
    const stats = getHomeSettingsStats();
    const reduced = Boolean(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);

    setHomeCountTarget('home-stat-orders', stats.ordersDone, reduced);

    // Testimoni diunggah manual oleh admin, jadi jumlah dan rating diisi lewat
    // Pengaturan Beranda (tabel home_settings, cadangannya HOME_STATS).
    setHomeCountTarget('home-stat-testimonials', stats.testimonials, reduced);

    const ratingEl = document.getElementById('home-stat-rating');
    if (ratingEl) {
        const rating = Math.max(0, Math.min(5, Number(stats.rating) || 0));
        ratingEl.textContent = rating.toFixed(1);
        const starsEl = document.getElementById('home-stat-rating-stars');
        if (starsEl) starsEl.textContent = '★'.repeat(Math.round(rating));
    }

    const sinceEl = document.getElementById('home-stat-since');
    if (sinceEl) sinceEl.textContent = String(stats.since || '');

    document.getElementById('home-stats')?.setAttribute('aria-busy', 'false');

    if (!homeStatsAnimated && !homeStatsObserver) initHomeStatsCounter();
}

function setHomeCountTarget(id, value, reduced) {
    const el = document.getElementById(id);
    if (!el) return;
    const end = Math.max(0, Math.floor(Number(value) || 0));
    el.dataset.countTarget = String(end);
    // Sudah pernah dihitung (atau user minta gerakan dikurangi): langsung angka akhir.
    el.textContent = (homeStatsAnimated || reduced) ? end.toLocaleString('id-ID') : '0';
}

function initHomeStatsCounter() {
    const section = document.getElementById('home-stats');
    const reduced = Boolean(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);

    const showFinal = () => {
        homeStatsAnimated = true;
        ['home-stat-orders', 'home-stat-testimonials'].forEach(id => {
            const el = document.getElementById(id);
            if (el) el.textContent = (Number(el.dataset.countTarget) || 0).toLocaleString('id-ID');
        });
    };

    if (!section || reduced || typeof IntersectionObserver !== 'function') {
        showFinal();
        return;
    }

    homeStatsObserver = new IntersectionObserver(entries => {
        if (!entries.some(entry => entry.isIntersecting)) return;
        homeStatsAnimated = true;
        if (homeStatsObserver) homeStatsObserver.disconnect();
        homeStatsObserver = null;
        animateHomeStats();
    }, { threshold: 0.35 });

    homeStatsObserver.observe(section);
}

function animateHomeStats() {
    const targets = ['home-stat-orders', 'home-stat-testimonials']
        .map(id => document.getElementById(id))
        .filter(Boolean);
    if (targets.length === 0) return;

    const duration = 1100;
    const start = performance.now();
    const step = now => {
        const progress = Math.min((now - start) / duration, 1);
        const eased = 1 - Math.pow(1 - progress, 3);
        targets.forEach(el => {
            const end = Number(el.dataset.countTarget) || 0;
            el.textContent = Math.round(end * eased).toLocaleString('id-ID');
        });
        if (progress < 1) requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
}

function renderHomeCarousel() {
    const section = document.getElementById('home-carousel');
    const stack = document.getElementById('home-stack');
    const seg = document.getElementById('home-seg');
    if (!section || !stack || !seg) return;

    // Urutan produk diatur admin (Pengaturan Beranda). Kalau admin belum memilih,
    // dipakai produk terlaris supaya beranda tidak kosong.
    const base = (typeof getMarketBaseProducts === 'function' ? getMarketBaseProducts() : []);
    const chosenIds = getHomeCarouselProductIds();
    let products;
    if (chosenIds.length > 0) {
        const byId = new Map(base.map(product => [product.id, product]));
        products = chosenIds.map(id => byId.get(id)).filter(Boolean);
    } else {
        products = base.slice().sort((a, b) => (Number(b.sold_count) || 0) - (Number(a.sold_count) || 0));
    }
    products = products.slice(0, 8);

    if (products.length === 0) {
        section.classList.add('hidden');
        stopHomeCarousel();
        return;
    }
    section.classList.remove('hidden');
    section.setAttribute('aria-busy', 'false');

    const key = products.map(product => product.id).join('|');
    if (key !== homeStackKey) {
        homeStackKey = key;
        homeStackIndex = 0;
        // Kerangka awal disembunyikan dari pembaca layar. Setelah kartu asli
        // masuk, atribut dilepas supaya tombol produk bisa dibaca dan difokus.
        stack.removeAttribute('aria-hidden');
        stack.innerHTML = products.map((product) => `
            <button type="button" class="photo-card" data-product-id="${escapeHtml(product.id)}" aria-label="Buka ${escapeHtml(product.name)}">
                <span class="photo-card-art">${escapeHtml(product.name || '')}</span>
            </button>`).join('');
        stack.querySelectorAll('.photo-card-art').forEach((art, index) => {
            const product = products[index];
            const image = safeHttpUrl(product?.image_url);
            if (image) {
                art.style.backgroundImage = `url("${optimizedImageUrlOrRaw(image, 640)}")`;
            } else {
                const gradient = HOME_STACK_GRADIENTS[index % HOME_STACK_GRADIENTS.length];
                art.style.backgroundImage = `linear-gradient(150deg, ${gradient[0]}, ${gradient[1]})`;
            }
        });
        seg.innerHTML = products.map((product, index) => `
            <button type="button" data-home-dot="${index}" role="tab" aria-selected="false" aria-label="Produk ${index + 1}: ${escapeHtml(product.name || '')}"></button>`).join('');
        initHomeCarousel();
        initHomeCarouselArrows();

        // Kartu terdepan diunduh lebih dulu supaya tidak tampil kosong sesaat.
        products.slice(0, 3).forEach(product => {
            const url = safeHttpUrl(product.image_url);
            if (!url) return;
            const preload = new Image();
            preload.decoding = 'async';
            preload.src = optimizedImageUrlOrRaw(url, 640);
        });
    }
    homeStackProducts = products;

    layoutHomeStack();
    startHomeCarousel();
}

// Coverflow: kartu tengah tegak paling depan, kartu lain miring & mundur ke
// samping (perspective diatur di css/style.css). Di layar sempit hanya tiga
// kartu yang tampil supaya tidak melebar keluar layar.
let homeStackLayoutKey = '';
let homeStackWidth = 0;
let homeStackObserver = null;

function layoutHomeStack(position = homeStackIndex) {
    const stack = document.getElementById('home-stack');
    if (!stack) return;
    const cards = [...stack.querySelectorAll('.photo-card')];
    const total = cards.length;
    if (total === 0) return;

    // Lebar tumpukan dipantau lewat ResizeObserver, bukan dibaca tiap kali.
    // Membaca clientWidth memaksa browser menghitung tata letak saat itu juga.
    if (!homeStackObserver && typeof ResizeObserver === 'function') {
        homeStackObserver = new ResizeObserver((entries) => {
            const width = Math.round(entries[0]?.contentRect?.width || 0);
            if (!width || width === homeStackWidth) return;
            homeStackWidth = width;
            homeStackLayoutKey = '';
            layoutHomeStack();
        });
        homeStackObserver.observe(stack);
    }
    if (!homeStackWidth) homeStackWidth = stack.clientWidth || 0;

    // Susunan kartu hanya ditata ulang kalau produk, posisi, atau lebar layar
    // berubah. Tanpa ini, tiap klik menu menulis ulang transform 8 kartu.
    const layoutKey = `${homeStackKey}|${position}|${homeStackWidth}`;
    if (layoutKey === homeStackLayoutKey) return;
    homeStackLayoutKey = layoutKey;

    homeStackIndex = ((homeStackIndex % total) + total) % total;

    const stackWidth = homeStackWidth;
    const maxDepth = stackWidth < 460 ? 1 : 2;
    const cardWidth = parseFloat(getComputedStyle(cards[0]).width) || 210;
    // Kartu paling luar ditempel ke tepi tumpukan supaya kipasnya rata dengan
    // lebar section, bukan mengumpul di tengah dengan sisa ruang kiri-kanan.
    // Kartu diputar 30 derajat per tingkat dan didorong ke belakang, jadi lebar
    // tampil dan jarak antar kartunya lebih kecil dari ukuran aslinya.
    const persp = 1100 / (1100 + maxDepth * 100);
    const halfFace = cardWidth * (maxDepth === 1 ? 0.43 : 0.31);
    const room = Math.max(cardWidth * 0.5, stackWidth / 2 - halfFace - 14);
    const spread = Math.round(Math.min(100, Math.max(30, room / (maxDepth * cardWidth * persp) * 100)));

    cards.forEach((card, index) => {
        let offset = ((index - position) % total + total) % total;
        if (offset > total / 2) offset -= total;
        const depth = Math.abs(offset);
        const hidden = depth > maxDepth;

        card.style.transform = `translateX(${offset * spread}%) translateZ(${-depth * 100}px) rotateY(${-offset * 30}deg) scale(${1 - depth * 0.05})`;
        card.style.zIndex = String(Math.round(10 - depth));
        card.style.opacity = hidden ? '0' : String(Math.max(0, Math.min(1, 1 - Math.max(0, depth - 1) * 0.35)));
        card.style.filter = `brightness(${1 - Math.min(depth, 1) * 0.28})`;
        card.style.pointerEvents = hidden ? 'none' : 'auto';
        card.tabIndex = hidden ? -1 : 0;
        card.setAttribute('aria-hidden', hidden ? 'true' : 'false');
    });

    const shown = Math.round(((position % total) + total) % total);
    const product = homeStackProducts[shown];
    if (product) {
        const name = document.getElementById('home-cap-name');
        const price = document.getElementById('home-cap-price');
        const orders = document.getElementById('home-cap-orders');
        if (name) name.textContent = product.name || '';
        if (price) {
            const now = Number(product.price) || 0;
            const before = Number(product.original_price) || 0;
            if (before > now && now > 0) {
                const percent = Math.max(1, Math.round((1 - now / before) * 100));
                price.innerHTML = `Mulai ${formatRupiah(now)} <span class="old">${formatRupiah(before)}</span> <span class="off">-${percent}%</span>`;
            } else {
                price.textContent = 'Mulai ' + formatRupiah(now);
            }
        }
        if (orders) {
            const sold = Number(product.sold_count) || 0;
            orders.textContent = sold > 0 ? `${sold.toLocaleString('id-ID')} pesanan` : 'Produk baru';
        }
    }

    document.querySelectorAll('#home-seg button').forEach((dot, index) => {
        const active = index === shown;
        dot.classList.toggle('is-active', active);
        dot.setAttribute('aria-selected', active ? 'true' : 'false');
    });
}

function stepHomeStack(direction = 1) {
    if (homeStackProducts.length < 2) return;
    homeStackIndex += direction;
    layoutHomeStack();
}

function startHomeCarousel() {
    stopHomeCarousel();
    if (homeStackReduced || homeStackProducts.length < 2 || document.hidden) return;
    homeStackTimer = setInterval(() => stepHomeStack(1), HOME_CAROUSEL_DELAY);
}

function stopHomeCarousel() {
    if (homeStackTimer) clearInterval(homeStackTimer);
    homeStackTimer = null;
}

// Tombol panah kiri/kanan untuk pengunjung yang tidak menggeser kartu.
// Autoplay berhenti setelah panah dipakai, jadi isi tidak bergeser sendiri.
function initHomeCarouselArrows() {
    const prev = document.getElementById('home-prev');
    const next = document.getElementById('home-next');
    if (!prev || !next || prev.dataset.ready === '1') return;
    prev.dataset.ready = '1';
    prev.addEventListener('click', () => { stopHomeCarousel(); stepHomeStack(-1); });
    next.addEventListener('click', () => { stopHomeCarousel(); stepHomeStack(1); });
}

// Dipanggil sekali saja: kartu dibuat ulang saat daftar produk berubah, tapi
// elemen #home-stack tetap sama sehingga listener tidak dobel.
function initHomeCarousel() {
    const stack = document.getElementById('home-stack');
    const seg = document.getElementById('home-seg');
    if (!stack || stack.dataset.ready === '1') return;
    stack.dataset.ready = '1';

    homeStackReduced = Boolean(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);

    // Lebar kolom berubah saat jendela di-resize / rotasi HP: hitung ulang
    // posisi kartu supaya tumpukan tetap pas mengisi wadah.
    let resizeTimer = null;
    const scheduleStackLayout = () => {
        if (resizeTimer) clearTimeout(resizeTimer);
        resizeTimer = setTimeout(() => {
            resizeTimer = null;
            if (homeStackProducts.length > 0) layoutHomeStack();
        }, 150);
    };
    window.addEventListener('resize', scheduleStackLayout);

    // ResizeObserver: lebar wadah bisa berubah tanpa event resize jendela
    // (mis. sidebar/bilah alamat HP), jadi posisi kartu ikut dihitung ulang.
    if (typeof ResizeObserver === 'function') {
        const stackResizeObserver = new ResizeObserver(scheduleStackLayout);
        stackResizeObserver.observe(stack);
    }

    let startX = 0;
    let startY = 0;
    let pointerId = null;
    let dragging = false;
    let dragOffset = 0;
    let suppressClick = false;

    stack.addEventListener('pointerdown', event => {
        if (event.pointerType === 'mouse' && event.button !== 0) return;
        startX = event.clientX;
        startY = event.clientY;
        pointerId = event.pointerId;
        dragging = false;
        dragOffset = 0;
        suppressClick = false;
        stopHomeCarousel();
    });

    stack.addEventListener('pointermove', event => {
        if (pointerId === null || event.pointerId !== pointerId) return;
        const dx = event.clientX - startX;
        const dy = event.clientY - startY;
        if (!dragging && Math.abs(dx) > 8 && Math.abs(dx) > Math.abs(dy)) {
            dragging = true;
            stack.classList.add('is-dragging');
            try { stack.setPointerCapture(pointerId); } catch (_) { /* browser lama */ }
        }
        if (!dragging) return;
        // 140px geseran = 1 kartu, sama seperti preview coverflow.
        dragOffset = -dx / 140;
        layoutHomeStack(homeStackIndex + dragOffset);
    });

    const endDrag = () => {
        stack.classList.remove('is-dragging');
        if (dragging) {
            homeStackIndex = Math.round(homeStackIndex + dragOffset);
            dragOffset = 0;
            dragging = false;
            // Geser tidak boleh ikut membuka detail produk.
            suppressClick = true;
            setTimeout(() => { suppressClick = false; }, 350);
            layoutHomeStack();
        }
        pointerId = null;
        startHomeCarousel();
    };

    stack.addEventListener('pointerup', endDrag);
    stack.addEventListener('pointercancel', endDrag);

    stack.addEventListener('click', event => {
        if (suppressClick) return;
        const card = event.target.closest('.photo-card');
        if (!card) return;
        const cards = [...stack.querySelectorAll('.photo-card')];
        const index = cards.indexOf(card);
        // Kartu samping: pilih dulu. Kartu depan: buka detail produk.
        if (index >= 0 && index !== homeStackIndex) {
            homeStackIndex = index;
            layoutHomeStack();
            startHomeCarousel();
            return;
        }
        const productId = card.dataset.productId;
        if (productId && typeof openProductDetail === 'function') openProductDetail(productId);
    });

    if (seg) {
        seg.addEventListener('click', event => {
            const dot = event.target.closest('button[data-home-dot]');
            if (!dot) return;
            homeStackIndex = Number(dot.dataset.homeDot) || 0;
            layoutHomeStack();
            startHomeCarousel();
        });
    }

    document.addEventListener('visibilitychange', () => {
        if (document.hidden) stopHomeCarousel();
        else startHomeCarousel();
    });
}

// Navigasi bawah HP: tombol yang tampil dan tombol aktif mengikuti menu header
// (Dashboard hanya untuk admin, "Masuk" hilang setelah admin login).
function markBottomNavActive(page) {
    const subPages = ['tracker', 'billing', 'simulasi'];
    let navKey = subPages.includes(page) ? 'layanan' : page;
    if (navKey === 'orders') navKey = 'account';
    document.querySelectorAll('[data-bottom-nav]').forEach(item => {
        item.classList.toggle('is-active', item.dataset.bottomNav === navKey);
    });
}

function syncBottomNav() {
    const grid = document.getElementById('bottom-nav-grid');
    if (!grid) return;

    const dashboard = document.getElementById('bottom-nav-dashboard');
    if (dashboard) dashboard.classList.toggle('hidden', !state.user);
    const cashflowNav = document.getElementById('bottom-nav-cashflow');
    if (cashflowNav) cashflowNav.classList.toggle('hidden', !state.user || !adminCan('finance'));

    // Jumlah kolom mengikuti tombol yang benar-benar tampil.
    const visible = [...grid.querySelectorAll('[data-bottom-nav]')].filter(item => !item.classList.contains('hidden'));
    grid.style.gridTemplateColumns = `repeat(${Math.max(visible.length, 1)}, minmax(0, 1fr))`;

    markBottomNavActive(state.currentPage);
}

// ---------- Admin: atur produk carousel & angka pencapaian beranda ----------
// Disimpan di tabel home_settings (satu baris, id = 'default'). Kalau barisnya
// belum ada / tabel belum dibuat, beranda memakai nilai bawaan js/config.js.
let homeSettingsDraft = null;

function getHomeSettingsStats() {
    const stored = state.homeSettings && typeof state.homeSettings.stats === 'object' && state.homeSettings.stats
        ? state.homeSettings.stats
        : {};
    const base = typeof HOME_STATS === 'object' && HOME_STATS ? HOME_STATS : {};
    const pick = (key, fallback) => {
        const value = stored[key];
        const number = Number(value);
        return value === null || value === undefined || value === '' || !Number.isFinite(number) ? fallback : number;
    };
    return {
        ordersDone: Math.max(0, Math.floor(pick('ordersDone', Number(base.ordersDone) || 0))),
        testimonials: Math.max(0, Math.floor(pick('testimonials', Number(base.testimonials) || 0))),
        rating: Math.min(5, Math.max(0, pick('rating', Number(base.rating) || 0))),
        since: Math.floor(pick('since', Number(base.since) || 0))
    };
}

function getHomeCarouselProductIds() {
    const list = state.homeSettings && Array.isArray(state.homeSettings.carousel_product_ids)
        ? state.homeSettings.carousel_product_ids
        : [];
    return list.map(id => String(id)).filter(Boolean);
}

function openHomeSettings() {
    if (!state.user) return;
    const stats = getHomeSettingsStats();
    homeSettingsDraft = { items: getHomeCarouselProductIds() };

    document.getElementById('home-stat-orders-input').value = stats.ordersDone;
    document.getElementById('home-stat-testimonials-input').value = stats.testimonials;
    document.getElementById('home-stat-rating-input').value = stats.rating.toFixed(1);
    document.getElementById('home-stat-since-input').value = stats.since;

    const search = document.getElementById('home-product-search');
    if (search) search.value = '';

    renderHomeSettingsLists();
    openModal('home-settings-modal');
}

function closeHomeSettings() {
    homeSettingsDraft = null;
    closeModal('home-settings-modal');
}

function renderHomeSettingsLists() {
    if (!homeSettingsDraft) return;
    const selectedList = document.getElementById('home-selected-list');
    const pickerList = document.getElementById('home-picker-list');
    if (!selectedList || !pickerList) return;

    const products = state.products || [];
    const byId = new Map(products.map(product => [product.id, product]));

    selectedList.innerHTML = homeSettingsDraft.items.map((productId, index) => {
        const product = byId.get(productId);
        return `
            <div class="flex items-center gap-2 p-2 rounded-xl bg-white border border-slate-200">
                <span class="text-[10px] font-black text-slate-400 w-3 shrink-0">${index + 1}</span>
                <span class="min-w-0 flex-1 text-[11px] font-bold text-slate-700 truncate">${escapeHtml(product ? product.name : 'Produk tidak ditemukan')}</span>
                <button type="button" data-act="moveHomeProduct" data-act-args="${encodeURIComponent(JSON.stringify([index, -1]))}" ${index === 0 ? 'disabled' : ''} class="w-6 h-6 rounded-lg bg-slate-100 text-[10px] font-black text-slate-600 disabled:opacity-30 shrink-0">↑</button>
                <button type="button" data-act="moveHomeProduct" data-act-args="${encodeURIComponent(JSON.stringify([index, 1]))}" ${index === homeSettingsDraft.items.length - 1 ? 'disabled' : ''} class="w-6 h-6 rounded-lg bg-slate-100 text-[10px] font-black text-slate-600 disabled:opacity-30 shrink-0">↓</button>
                <button type="button" data-act="removeHomeProduct" data-act-args="${encodeURIComponent(JSON.stringify([index]))}" class="w-6 h-6 rounded-lg bg-rose-50 text-[11px] font-black text-rose-600 shrink-0">×</button>
            </div>`;
    }).join('') || '<p class="text-[11px] text-slate-500 font-medium">Belum ada produk dipilih. Kalau kosong, beranda otomatis memakai produk terlaris.</p>';

    const keyword = (document.getElementById('home-product-search')?.value || '').trim().toLowerCase();
    const available = products.filter(product =>
        !homeSettingsDraft.items.includes(product.id) &&
        (!keyword || (product.name || '').toLowerCase().includes(keyword))
    );

    if (available.length === 0) {
        pickerList.innerHTML = `<p class="text-[11px] text-slate-400 font-medium">${products.length === 0 ? 'Belum ada produk. Tambahkan produk dulu di halaman Marketplace.' : 'Tidak ada produk lain yang bisa ditambahkan.'}</p>`;
        return;
    }

    pickerList.innerHTML = available.slice(0, 30).map(product => `
        <button type="button" data-act="addHomeProduct" data-act-args="${encodeURIComponent(JSON.stringify([(escapeHtml(product.id))]))}" class="w-full flex items-center gap-2 p-2 rounded-xl bg-white border border-slate-200 hover:border-lilac-300 hover:bg-lilac-50 text-left transition">
            <span class="min-w-0 flex-1 text-[11px] font-bold text-slate-700 truncate">${escapeHtml(product.name)}</span>
            <span class="text-[10px] font-extrabold text-slate-400 shrink-0">${formatRupiah(product.price)}</span>
            <span class="text-sm font-black text-lilac-500 shrink-0">+</span>
        </button>`).join('');
}

function addHomeProduct(productId) {
    if (!homeSettingsDraft || !productId) return;
    if (homeSettingsDraft.items.includes(productId)) return;
    if (homeSettingsDraft.items.length >= 8) {
        showToast('Maksimal 8 produk di carousel beranda.', 'error');
        return;
    }
    homeSettingsDraft.items.push(productId);
    renderHomeSettingsLists();
}

function removeHomeProduct(index) {
    if (!homeSettingsDraft || index < 0 || index >= homeSettingsDraft.items.length) return;
    homeSettingsDraft.items.splice(index, 1);
    renderHomeSettingsLists();
}

function moveHomeProduct(index, direction) {
    if (!homeSettingsDraft) return;
    const target = index + direction;
    if (target < 0 || target >= homeSettingsDraft.items.length) return;
    [homeSettingsDraft.items[index], homeSettingsDraft.items[target]] = [homeSettingsDraft.items[target], homeSettingsDraft.items[index]];
    renderHomeSettingsLists();
}

async function handleSaveHomeSettings(event) {
    event.preventDefault();
    if (!state.user || !sb || !homeSettingsDraft) return;

    const readNumber = (id, fallback) => {
        const raw = String(document.getElementById(id).value || '').replace(/\./g, '').replace(',', '.');
        const value = Number(raw);
        return Number.isFinite(value) ? value : fallback;
    };

    const stats = {
        ordersDone: Math.max(0, Math.floor(readNumber('home-stat-orders-input', 0))),
        testimonials: Math.max(0, Math.floor(readNumber('home-stat-testimonials-input', 0))),
        rating: Math.round(Math.min(5, Math.max(0, readNumber('home-stat-rating-input', 5))) * 10) / 10,
        since: Math.max(1900, Math.min(2100, Math.floor(readNumber('home-stat-since-input', 2023))))
    };

    const saveBtn = document.getElementById('home-settings-save-btn');
    saveBtn.disabled = true;
    saveBtn.textContent = 'Menyimpan...';

    try {
        const items = homeSettingsDraft.items.slice();
        const { error } = await sb.from('home_settings').upsert({
            id: 'default',
            carousel_product_ids: items,
            stats,
            updated_at: new Date().toISOString()
        }, { onConflict: 'id' });
        if (error) throw error;

        // Beranda langsung pakai angka yang baru disimpan, tidak menunggu
        // pengambilan ulang data dari server (yang bisa gagal saat sinyal jelek).
        state.homeSettings = { id: 'default', carousel_product_ids: items, stats };

        homeSettingsDraft = null;
        closeModal('home-settings-modal');
        await fetchAllData();
        renderHomeCarousel();
        renderHomeStats();
        showToast('Tampilan beranda disimpan!');
    } catch (err) {
        console.error('Simpan pengaturan beranda error:', err);
        const missingTable = String(err?.code || '') === '42P01' || /home_settings/i.test(String(err?.message || ''));
        showToast(
            missingTable
                ? 'Tabel home_settings belum ada. Jalankan supabase/setup.sql dulu.'
                : (err?.message || 'Gagal menyimpan pengaturan beranda.'),
            'error'
        );
    } finally {
        saveBtn.disabled = false;
        saveBtn.textContent = 'Simpan';
    }
}

// ==================== CERITA DARI PEMBELI (COLLECT BOOK) ====================
// Enam kartu per halaman di layar lebar (3 kolom x 2 baris), empat kartu di
// ponsel (2 kolom x 2 baris). Warna kartu berputar ungu, pink, dan tosca seperti
// desain acuan. Semua isi diambil dari tabel reviews.
const TESTI_PER_PAGE = 6;
const TESTI_PER_PAGE_MOBILE = 4;
let testiPerPageNow = 0;
const TESTI_TINTS = ['purple', 'pink', 'teal'];
const TESTI_TINT_CLASSES = {
    purple: { border: 'border-purple-200/70', pocket: 'from-purple-100/60 to-indigo-50/70', avatar: 'bg-purple-400', pill: 'bg-purple-50 text-lavender' },
    pink: { border: 'border-pink-200/70', pocket: 'from-pink-100/60 to-rose-50/70', avatar: 'bg-pink-300', pill: 'bg-pink-50 text-pink-700' },
    teal: { border: 'border-teal-200/70', pocket: 'from-teal-100/50 to-emerald-50/60', avatar: 'bg-teal-400', pill: 'bg-teal-50 text-teal-700' }
};

let testiPageIndex = 0;

// Bintang SVG. Bintang di atas nilai rating dibuat pucat, jadi rating 3 atau 4
// tidak terlihat seperti 5.
function testiStarSvgs(rating, sizeClass = 'w-3.5 h-3.5') {
    const value = Math.max(0, Math.min(5, Math.round(Number(rating) || 5)));
    let html = '';

    for (let i = 1; i <= 5; i += 1) {
        html += `<svg viewBox="0 0 24 24" class="${sizeClass} ${i > value ? 'text-amber-200' : 'text-amber-400'}" fill="currentColor" aria-hidden="true"><path d="M12 2.6l2.8 5.9 6.4.8-4.7 4.4 1.2 6.4L12 17l-5.7 3.1 1.2-6.4L2.8 9.3l6.4-.8L12 2.6Z"/></svg>`;
    }

    return html;
}

function testiStarsHtml(rating, sizeClass) {
    const value = Math.max(0, Math.min(5, Math.round(Number(rating) || 5)));
    return `<span class="flex items-center gap-0.5" role="img" aria-label="Bintang ${value} dari 5">${testiStarSvgs(rating, sizeClass)}</span>`;
}

// Tanggal singkat untuk kartu testimoni ("6 Des 2026"). Nilai lama yang sudah
// berbentuk teks (mis. "6 Des 2026, 15:59") dipotong supaya tidak dobel.
function formatReviewDate(value) {
    if (!value) return '';

    const date = new Date(value);
    if (!Number.isNaN(date.getTime())) {
        return new Intl.DateTimeFormat('id-ID', { day: 'numeric', month: 'short', year: 'numeric' }).format(date);
    }

    return String(value).split(',')[0].trim();
}

// Nama produk yang diulas, kalau ulasan terikat ke produk di tabel products.
function getReviewItemName(review) {
    if (!review?.product_id) return '';
    const product = (state.products || []).find(p => p.id === review.product_id);
    return product ? String(product.name || '').trim() : '';
}

function getTestiTint(index) {
    return TESTI_TINT_CLASSES[TESTI_TINTS[index % TESTI_TINTS.length]];
}

function tstPublishedReviews() {
    const list = Array.isArray(state.reviews) ? state.reviews : [];
    return list.filter(r => r.is_published !== false && (r.comment || '').trim() !== '');
}

function testimonialCardHtml(review, index) {
    const reviewer = (review.reviewer_name || 'Pembeli PICIQUW').trim() || 'Pembeli PICIQUW';
    const initial = (reviewer.charAt(0) || 'P').toUpperCase();
    const rating = Math.max(0, Math.min(5, Math.round(Number(review.rating) || 5)));
    const quote = (review.comment || '').trim();
    const photoUrl = safeHttpUrl(review.photo_url);
    const dateText = formatReviewDate(review.created_at);
    const item = getReviewItemName(review);
    const tint = getTestiTint(index);
    const verified = Boolean(review.invoice_id);

    const media = photoUrl
        ? `<img src="${escapeHtml(photoUrl)}"${optimizedImgAttrs(photoUrl, [320, 640], '(max-width: 640px) 45vw, 320px')} alt="Foto unboxing dari ${escapeHtml(reviewer)}" loading="lazy" decoding="async" class="w-full h-full object-cover">`
        : `<div class="w-full h-full flex items-center justify-center"><span class="font-display font-extrabold text-3xl text-white/90">${escapeHtml(initial)}</span></div>`;

    return `
        <article data-act="openTestiModal" data-act-args="${encodeURIComponent(JSON.stringify([(review.id)]))}" class="testi-card cursor-pointer rounded-2xl bg-white border-2 ${tint.border} p-2.5 sm:p-3 flex flex-col justify-between gap-2.5 sm:gap-3 shadow-sm">
            <div class="rounded-xl bg-gradient-to-br ${tint.pocket} p-1.5">
                <div class="relative aspect-[16/10] rounded-lg overflow-hidden bg-gradient-to-br ${tint.pocket}">
                    ${media}
                    ${item ? `<span class="absolute bottom-2 left-2 max-w-[85%] truncate px-2 py-0.5 rounded-full bg-white/95 text-slate-700 text-[10px] font-bold shadow-sm">${escapeHtml(item)}</span>` : ''}
                </div>
            </div>

            <div class="px-0.5 sm:px-1 space-y-2 flex-1">
                <div class="flex flex-wrap items-center justify-between gap-x-2 gap-y-1">
                    ${testiStarsHtml(rating)}
                    ${dateText ? `<span class="ml-auto whitespace-nowrap text-[10px] sm:text-[11px] font-medium text-slate-400 shrink-0">${escapeHtml(dateText)}</span>` : ''}
                </div>
                <p class="text-xs sm:text-[13px] text-slate-700 leading-relaxed line-clamp-2 sm:line-clamp-3">${escapeHtml(quote)}</p>
            </div>

            <div class="px-0.5 sm:px-1 pt-2.5 border-t border-slate-100 flex items-center justify-between gap-2">
                <div class="flex items-center gap-2 sm:gap-2.5 min-w-0">
                    <div class="w-7 h-7 sm:w-8 sm:h-8 rounded-full ${tint.avatar} text-white font-display font-bold text-xs flex items-center justify-center shrink-0">${escapeHtml(initial)}</div>
                    <div class="min-w-0">
                        <p class="text-xs font-bold text-slate-900 truncate">${escapeHtml(reviewer)}</p>
                        <p class="text-[10px] sm:text-[11px] font-semibold text-lavender truncate">Pembeli PICIQUW</p>
                    </div>
                </div>
                ${verified ? `<span class="hidden sm:inline-flex items-center gap-1 px-2 py-0.5 rounded-full ${tint.pill} text-[10px] font-bold shrink-0">
                    <i data-lucide="badge-check" class="w-3 h-3"></i> Verified
                </span>` : ''}
            </div>
        </article>`;
}

// Kartu ajakan saat belum ada ulasan sama sekali.
function testimonialEmptyHtml() {
    return `
        <article class="col-span-full rounded-2xl border-2 border-dashed border-purple-200 bg-purple-50/60 p-6 sm:p-8 text-center space-y-3">
            <div class="w-12 h-12 mx-auto rounded-2xl bg-white border border-purple-100 text-purple-500 flex items-center justify-center">
                <i data-lucide="sparkles" class="w-6 h-6"></i>
            </div>
            <p class="font-display font-extrabold text-base text-slate-900">Belum ada cerita dari pembeli</p>
            <p class="text-xs sm:text-sm text-slate-500 max-w-md mx-auto leading-relaxed">Jadi yang pertama berbagi pengalaman belanja bersama PICIQUW. Ulasan bisa dikirim setelah pesananmu berstatus lunas.</p>
            <button type="button" data-act="handleAccountClick" data-act-args="${encodeURIComponent(JSON.stringify([]))}" class="px-5 py-2.5 rounded-full btn-gradient text-white text-xs font-extrabold shadow-sm transition">Bagikan Pengalamanmu</button>
        </article>`;
}

// Jumlah kartu per halaman mengikuti lebar layar.
function testiPerPage() {
    return window.matchMedia('(min-width: 640px)').matches ? TESTI_PER_PAGE : TESTI_PER_PAGE_MOBILE;
}

function paintTestimonialPage() {
    const grid = document.getElementById('testi-grid');
    if (!grid) return;

    const perPage = testiPerPage();
    testiPerPageNow = perPage;

    const reviews = tstPublishedReviews();
    const pages = Math.max(1, Math.ceil(reviews.length / perPage));
    testiPageIndex = Math.min(Math.max(0, testiPageIndex), pages - 1);

    const start = testiPageIndex * perPage;
    const slice = reviews.slice(start, start + perPage);

    setHtmlIfChanged(grid, slice.length > 0
        ? slice.map((review, i) => testimonialCardHtml(review, start + i)).join('')
        : testimonialEmptyHtml());

    // Halaman terakhir yang isinya kurang dari satu halaman penuh tetap memakai
    // tinggi halaman penuh, supaya ukuran sampul tidak mengecil.
    if (slice.length >= perPage) {
        grid.style.minHeight = '';
        requestAnimationFrame(() => {
            if (grid.children.length >= perPage) grid.style.minHeight = `${grid.offsetHeight}px`;
        });
    }

    // Ringkasan rating: rata-rata dan jumlah ulasan asli.
    const summary = document.getElementById('testi-summary');
    if (summary) {
        summary.classList.toggle('hidden', reviews.length === 0);
        summary.classList.toggle('inline-flex', reviews.length > 0);

        if (reviews.length > 0) {
            const total = reviews.reduce((sum, r) => sum + (Number(r.rating) || 0), 0);
            const average = total / reviews.length;

            const averageEl = document.getElementById('testi-average');
            if (averageEl) averageEl.textContent = average.toFixed(1);

            const countEl = document.getElementById('testi-count-label');
            if (countEl) countEl.textContent = `${reviews.length} ulasan`;

            const starsEl = document.getElementById('testi-summary-stars');
            if (starsEl) starsEl.innerHTML = testiStarSvgs(average, 'w-4 h-4');
        }
    }

    const indicator = document.getElementById('testi-page-indicator');
    if (indicator) indicator.textContent = `${testiPageIndex + 1} / ${pages}`;

    const pagination = document.getElementById('testi-pagination');
    if (pagination) {
        pagination.classList.toggle('hidden', pages < 2);
        pagination.classList.toggle('flex', pages > 1);
    }

    const prev = document.getElementById('testi-prev');
    const next = document.getElementById('testi-next');
    if (prev) prev.disabled = testiPageIndex <= 0;
    if (next) next.disabled = testiPageIndex >= pages - 1;

    refreshIcons();
}

function testiPage(direction) {
    const grid = document.getElementById('testi-grid');
    const perPage = testiPerPage();
    const pages = Math.max(1, Math.ceil(tstPublishedReviews().length / perPage));
    const nextIndex = testiPageIndex + (direction < 0 ? -1 : 1);
    if (nextIndex < 0 || nextIndex > pages - 1) return;

    const reduced = Boolean(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
    if (!grid || reduced) {
        testiPageIndex = nextIndex;
        paintTestimonialPage();
        return;
    }

    // Halaman berganti seperti membuka lembar buku: lembar lama berputar
    // menjauh, lalu lembar baru masuk dari sisi sebaliknya.
    testiPageIndex = nextIndex;
    const arah = direction < 0 ? 'prev' : 'next';
    const keluar = 'testi-turn-out-' + arah;
    const masuk = 'testi-turn-in-' + arah;
    grid.classList.remove('testi-turn-out-prev', 'testi-turn-out-next', 'testi-turn-in-prev', 'testi-turn-in-next');
    void grid.offsetWidth;
    grid.classList.add(keluar);

    const selesaiKeluar = (event) => {
        if (event && event.target !== grid) return;
        grid.classList.remove(keluar);
        paintTestimonialPage();
        void grid.offsetWidth;
        grid.classList.add(masuk);
        grid.addEventListener('animationend', (eventMasuk) => {
            if (eventMasuk.target !== grid) return;
            grid.classList.remove(masuk);
        }, { once: true });
    };

    grid.addEventListener('animationend', selesaiKeluar, { once: true });
    // Jaring pengaman: kalau animasi tidak jalan (mis. tab tersembunyi),
    // halaman baru tetap dipasang.
    setTimeout(() => {
        if (grid.classList.contains(keluar)) selesaiKeluar(null);
    }, 420);
}

// Kalau layar melebar atau menyempit, jumlah kartu per halaman ikut berubah.
window.addEventListener('resize', () => {
    if (!document.getElementById('testi-grid')) return;
    if (testiPerPage() === testiPerPageNow) return;
    paintTestimonialPage();
});

// Modal foto + cerita lengkap satu testimoni.
function openTestiModal(reviewId) {
    const review = (state.reviews || []).find(r => r.id === reviewId);
    const content = document.getElementById('testi-modal-content');
    if (!review || !content) return;

    const index = Math.max(0, tstPublishedReviews().findIndex(r => r.id === reviewId));
    const tint = getTestiTint(index);
    const reviewer = (review.reviewer_name || 'Pembeli PICIQUW').trim() || 'Pembeli PICIQUW';
    const initial = (reviewer.charAt(0) || 'P').toUpperCase();
    const quote = (review.comment || '').trim();
    const photoUrl = safeHttpUrl(review.photo_url);
    const dateText = formatReviewDate(review.created_at);
    const item = getReviewItemName(review);

    const media = photoUrl
        ? `<button type="button" data-act="openImageLightbox" data-act-args="${encodeURIComponent(JSON.stringify([(photoUrl), `Foto testimoni, ${reviewer}`]))}" class="block w-full aspect-[16/10] bg-purple-50 overflow-hidden">
                <img src="${escapeHtml(photoUrl)}" alt="Foto unboxing dari ${escapeHtml(reviewer)}" class="w-full h-full object-cover">
            </button>`
        : `<div class="w-full aspect-[16/10] bg-gradient-to-br ${tint.pocket} flex items-center justify-center">
                <span class="font-display font-extrabold text-4xl text-white/90">${escapeHtml(initial)}</span>
           </div>`;

    content.innerHTML = `
        ${media}
        <div class="p-5 sm:p-6 space-y-4">
            <div class="flex items-center justify-between gap-2 flex-wrap">
                ${item ? `<span class="px-3 py-1 rounded-full ${tint.pill} text-xs font-bold max-w-full truncate">${escapeHtml(item)}</span>` : '<span></span>'}
                ${dateText ? `<span class="text-xs font-medium text-slate-400">${escapeHtml(dateText)}</span>` : ''}
            </div>
            ${testiStarsHtml(review.rating, 'w-4 h-4')}
            <p class="text-sm sm:text-base text-slate-700 leading-relaxed">${escapeHtml(quote)}</p>
            <div class="pt-3 border-t border-slate-100 flex items-center gap-3">
                <div class="w-9 h-9 rounded-full ${tint.avatar} text-white font-display font-bold text-sm flex items-center justify-center">${escapeHtml(initial)}</div>
                <div class="min-w-0">
                    <p class="text-sm font-bold text-slate-900 truncate">${escapeHtml(reviewer)}</p>
                    <p class="text-xs font-semibold text-lavender">Pembeli PICIQUW${review.invoice_id ? ' • Verified' : ''}</p>
                </div>
            </div>
        </div>`;

    openModal('testi-modal');
    lucide.createIcons();
}

function renderTestimonials() {
    const list = Array.isArray(state.reviews) ? state.reviews : [];

    // Beranda: collect book 3x2 dengan tombol halaman.
    if (document.getElementById('testi-grid')) {
        paintTestimonialPage();
    }

    // Dashboard admin: semua testimoni, termasuk yang masih draf.
    const adminEl = document.getElementById('dash-review-list');
    if (adminEl) {
        adminEl.innerHTML = list.length === 0
            ? '<p class="text-xs text-slate-400 font-medium">Belum ada testimoni. Klik "Tambah Testimoni" untuk memasukkan testimoni lama.</p>'
            : list.map(r => `
                <div class="flex items-start gap-2 p-2.5 rounded-xl ${r.is_published === false ? 'bg-slate-100' : 'bg-slate-50'}">
                    <div class="min-w-0 flex-1">
                        <p class="text-xs font-extrabold text-slate-800 truncate">${escapeHtml(r.reviewer_name || 'Pembeli')} <span class="text-[10px] font-bold text-slate-400">${reviewStarsHtml(r.rating)}</span></p>
                        <p class="text-[11px] text-slate-500 leading-snug line-clamp-2">${escapeHtml(r.comment)}</p>
                        <p class="text-[10px] text-slate-400 mt-0.5">${escapeHtml(r.source === 'admin' ? 'Ditambah admin' : 'Ulasan customer')}${formatReviewDate(r.created_at) ? ` • ${escapeHtml(formatReviewDate(r.created_at))}` : ''}${r.is_published === false ? ' • draf' : ''}${r.photo_url ? ' • <span class="text-tosca-600 font-bold">📷 ada foto</span>' : ''}</p>
                    </div>
                    <div class="flex flex-col gap-1 shrink-0">
                        <button type="button" data-act="toggleReviewPublished" data-act-args="${encodeURIComponent(JSON.stringify([(escapeHtml(r.id)), r.is_published === false]))}" class="px-2 py-1 rounded-lg bg-white border border-slate-200 text-[10px] font-extrabold text-slate-600">${r.is_published === false ? 'Terbitkan' : 'Sembunyikan'}</button>
                        <button type="button" data-act="deleteReview" data-act-args="${encodeURIComponent(JSON.stringify([(escapeHtml(r.id))]))}" class="px-2 py-1 rounded-lg bg-rose-50 text-[10px] font-extrabold text-rose-600">Hapus</button>
                    </div>
                </div>`).join('');
    }
}

function openReviewModal(mode = 'customer', code = '') {
    const isAdmin = mode === 'admin';
    if (!document.getElementById('review-modal')) return;

    document.getElementById('review-mode-input').value = isAdmin ? 'admin' : 'customer';
    document.getElementById('review-code-input').value = code || '';
    document.getElementById('review-modal-title').textContent = isAdmin ? 'Tambah Testimoni' : 'Beri Ulasan';
    document.getElementById('review-modal-subtitle').textContent = isAdmin
        ? 'Masukkan testimoni lama atau dari chat customer supaya ikut tampil di beranda.'
        : (code ? `Ulasan untuk pesanan ${code}.` : 'Ceritakan pengalamanmu setelah pesanan lunas.');

    document.getElementById('review-admin-fields').classList.toggle('hidden', !isAdmin);
    const publishRow = document.getElementById('review-publish-row');
    publishRow.classList.toggle('hidden', !isAdmin);
    publishRow.classList.toggle('flex', isAdmin);
    document.getElementById('review-save-btn').textContent = isAdmin ? 'Simpan Testimoni' : 'Kirim Ulasan';

    const nameInput = document.getElementById('review-name-input');
    if (nameInput) nameInput.value = '';

    const productSelect = document.getElementById('review-product-input');
    if (productSelect) {
        productSelect.innerHTML = '<option value="">Tidak terkait produk tertentu</option>'
            + (state.products || []).map(p => `<option value="${escapeHtml(p.id)}">${escapeHtml(p.name)}</option>`).join('');
        productSelect.value = '';
    }

    const dateInput = document.getElementById('review-date-input');
    if (dateInput) {
        dateInput.value = localDateKey(new Date());
        dateInput.max = localDateKey(new Date());
        dateInput.required = isAdmin;
    }

    document.getElementById('review-rating-input').value = '5';
    document.getElementById('review-comment-input').value = '';
    const publishInput = document.getElementById('review-publish-input');
    if (publishInput) publishInput.checked = true;

    state.reviewPhotoFile = null;
    const photoInput = document.getElementById('review-photo-input');
    if (photoInput) photoInput.value = '';
    document.getElementById('review-photo-preview-box')?.classList.add('hidden');

    openModal('review-modal');
    lucide.createIcons();
}

function previewReviewPhoto(e) {
    const file = e.target.files?.[0];
    if (!file) return;
    state.reviewPhotoFile = file;

    const reader = new FileReader();
    reader.onload = (event) => {
        const img = document.getElementById('review-photo-preview');
        if (img) img.src = event.target.result;
        document.getElementById('review-photo-preview-box')?.classList.remove('hidden');
    };
    reader.readAsDataURL(file);
}

function clearReviewPhoto() {
    state.reviewPhotoFile = null;
    const input = document.getElementById('review-photo-input');
    if (input) input.value = '';
    document.getElementById('review-photo-preview-box')?.classList.add('hidden');
    document.getElementById('review-photo-preview')?.removeAttribute('src');
}

// Unggah foto testimoni ke bucket publik piciquw-reviews, lalu kembalikan URL publiknya.
async function uploadReviewPhoto(file) {
    if (!sb) throw new Error('Supabase belum siap. Muat ulang halaman lalu coba lagi.');

    const ownerId = state.customer?.id || state.user?.id;
    if (!ownerId) throw new Error('Masuk dulu ke akun untuk mengunggah foto.');

    warnIfPhotoHasGps(file);
    const blob = await compressImageToBlob(file, 1200, 0.82);
    const random = Array.from(crypto.getRandomValues(new Uint8Array(6)), b => b.toString(16).padStart(2, '0')).join('');
    const path = `reviews/${ownerId}-${Date.now()}-${random}.jpg`;

    const { error } = await sb.storage
        .from(REVIEW_BUCKET)
        .upload(path, blob, { contentType: 'image/jpeg', cacheControl: '31536000', upsert: false });

    if (error) {
        // Batas 10 foto/hari dijaga di database (fungsi register_review_upload).
        const raw = error.message || '';
        if (/row-level security|policy|permission|Batas 10/i.test(raw)) {
            throw new Error('Foto ulasan gagal diunggah: batas 10 foto per hari sudah tercapai, atau sesi kamu kedaluwarsa. Coba lagi besok atau simpan ulasan tanpa foto.');
        }
        throw error;
    }

    const { data } = sb.storage.from(REVIEW_BUCKET).getPublicUrl(path);
    return data?.publicUrl || null;
}

async function refreshReviews() {
    if (!sb) return;
    try {
        const { data, error } = await loadPublicReviews();
        if (!error) state.reviews = data || [];
    } catch (err) {
        console.warn('Gagal memuat ulang testimoni:', err?.message || err);
    }
    renderTestimonials();
}

async function handleSaveReview(e) {
    e.preventDefault();
    if (!sb) return;

    const mode = document.getElementById('review-mode-input').value;
    const code = document.getElementById('review-code-input').value;
    const rating = Number(document.getElementById('review-rating-input').value) || 5;
    const comment = document.getElementById('review-comment-input').value.trim();

    if (!comment) {
        showToast('Tulis dulu testimoni/ulasannya.', 'error');
        return;
    }

    const btn = document.getElementById('review-save-btn');
    btn.disabled = true;
    btn.textContent = 'Menyimpan...';

    try {
        // Foto diunggah dulu; kalau gagal, ulasan tidak jadi dikirim setengah jalan.
        let photoUrl = null;
        if (state.reviewPhotoFile) {
            btn.textContent = 'Mengunggah foto...';
            photoUrl = await uploadReviewPhoto(state.reviewPhotoFile);
            btn.textContent = 'Menyimpan...';
        }

        if (mode === 'admin') {
            if (!state.user) throw new Error('Masuk sebagai admin dulu.');
            const name = document.getElementById('review-name-input').value.trim();
            if (!name) throw new Error('Nama pembeli wajib diisi.');

            const dateValue = document.getElementById('review-date-input')?.value || '';
            const chosenDate = dateValue ? new Date(`${dateValue}T12:00:00`) : new Date();
            if (Number.isNaN(chosenDate.getTime())) throw new Error('Tanggal testimoni tidak valid.');

            const { error } = await sb.from('reviews').insert({
                product_id: document.getElementById('review-product-input').value || null,
                reviewer_name: name.slice(0, 60),
                rating,
                comment: comment.slice(0, 600),
                photo_url: photoUrl,
                is_published: document.getElementById('review-publish-input').checked,
                source: 'admin',
                created_at: chosenDate.toISOString()
            });
            if (error) throw error;
            showToast('Testimoni tersimpan.');
        } else {
            if (!state.customer) throw new Error('Masuk ke akun customer dulu untuk mengirim ulasan.');
            if (!code) throw new Error('Kode pesanan tidak terbaca. Buka ulang halaman Profil Saya.');

            const { error } = await sb.rpc('submit_review', {
                p_code: code,
                p_rating: rating,
                p_comment: comment,
                p_photo_url: photoUrl
            });
            if (error) throw error;
            showToast('Ulasan terkirim. Terima kasih! ✨');
        }

        closeModal('review-modal');
        clearReviewPhoto();
        await refreshReviews();
    } catch (err) {
        showToast(err?.message || 'Gagal menyimpan testimoni.', 'error');
    } finally {
        btn.disabled = false;
        btn.textContent = mode === 'admin' ? 'Simpan Testimoni' : 'Kirim Ulasan';
    }
}

async function toggleReviewPublished(id, next) {
    if (!state.user || !sb) return;
    const { error } = await sb.from('reviews').update({ is_published: Boolean(next) }).eq('id', id);
    if (error) {
        showToast('Gagal mengubah status testimoni.', 'error');
        return;
    }
    const row = (state.reviews || []).find(r => r.id === id);
    if (row) row.is_published = Boolean(next);
    renderTestimonials();
    showToast(next ? 'Testimoni ditampilkan di beranda.' : 'Testimoni disembunyikan (draf).');
}

async function deleteReview(id) {
    if (!state.user || !sb) return;
    if (!window.confirm('Hapus testimoni ini? Tindakan tidak bisa dibatalkan.')) return;
    const { error } = await sb.from('reviews').delete().eq('id', id);
    if (error) {
        showToast('Gagal menghapus testimoni.', 'error');
        return;
    }
    state.reviews = (state.reviews || []).filter(r => r.id !== id);
    renderTestimonials();
    showToast('Testimoni dihapus.');
}

// ==================== LINIMASA PESANAN & CETAK NOTA ====================
function renderInvoiceTimeline(inv) {
    const el = document.getElementById('inv-timeline');
    if (!el || !inv) return;

    const ship = (inv.shipping_status || '').trim();
    const tracking = (inv.tracking_number || '').trim();
    const cancelled = inv.status === 'Dibatalkan';

    const isPoDp = isPoDpInvoice(inv);
    const steps = buildOrderTimelineSteps(inv);

    el.classList.remove('hidden');
    el.innerHTML = `
        <div class="p-4 sm:p-5 rounded-2xl bg-white border border-slate-200 space-y-3">
            <div class="flex flex-wrap items-center justify-between gap-2">
                <span class="block text-xs font-extrabold uppercase tracking-wider text-slate-500">Status Pesanan</span>
                <div class="flex flex-wrap items-center gap-1.5">
                    ${state.customer && inv.status === 'Lunas' && ship === 'Dikirim' ? `<button type="button" data-act="confirmOrderReceived" data-act-args="${encodeURIComponent(JSON.stringify([(inv.invoice_code)]))}" class="px-3 py-1.5 rounded-xl bg-emerald-50 border border-emerald-200 hover:bg-emerald-100 text-emerald-700 text-[11px] font-extrabold flex items-center gap-1.5 transition"><i data-lucide="package-check" class="w-3.5 h-3.5"></i> Pesanan Diterima</button>` : ''}
                    <button type="button" data-act="downloadInvoicePdf" data-act-args="${encodeURIComponent(JSON.stringify([(inv.invoice_code)]))}" class="px-3 py-1.5 rounded-xl bg-lilac-50 border border-lilac-200 hover:bg-lilac-100 text-lilac-700 text-[11px] font-extrabold flex items-center gap-1.5 transition">
                        <i data-lucide="download" class="w-3.5 h-3.5"></i> Unduh PDF
                    </button>
                    <button type="button" data-act="downloadInvoiceImage" data-act-args="${encodeURIComponent(JSON.stringify([(inv.invoice_code)]))}" class="px-3 py-1.5 rounded-xl bg-tosca-50 border border-tosca-200 hover:bg-tosca-100 text-tosca-700 text-[11px] font-extrabold flex items-center gap-1.5 transition">
                        <i data-lucide="download" class="w-3.5 h-3.5"></i> Unduh Gambar
                    </button>
                    <button type="button" data-act="printInvoice" data-act-args="${encodeURIComponent(JSON.stringify([(escapeHtml(inv.invoice_code))]))}" class="px-3 py-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-[11px] font-extrabold flex items-center gap-1.5 transition">
                        <i data-lucide="printer" class="w-3.5 h-3.5"></i> Cetak Nota
                    </button>
                </div>
            </div>
            <div class="flex flex-wrap gap-1.5">
                ${steps.map((step, index) => `
                    <div class="flex-1 min-w-[92px] p-2.5 rounded-xl border ${step.done ? 'bg-tosca-50 border-tosca-200' : 'bg-slate-50 border-slate-200'}">
                        <div class="flex items-center gap-1.5">
                            <span class="w-5 h-5 rounded-full flex items-center justify-center text-[10px] font-extrabold ${step.done ? 'bg-tosca-500 text-white' : 'bg-slate-200 text-slate-500'}">${step.done ? '✓' : index + 1}</span>
                            <span class="text-[11px] font-extrabold ${step.done ? 'text-tosca-800' : 'text-slate-500'} leading-tight">${escapeHtml(step.label)}</span>
                        </div>
                        ${step.at ? `<p class="text-[10px] text-slate-400 mt-1 font-semibold">${escapeHtml(formatTimestampOrRaw(step.at, ''))}</p>` : ''}
                    </div>`).join('')}
            </div>
            ${tracking ? `<div class="flex items-center justify-between gap-2"><p class="text-[11px] font-bold text-slate-500 flex items-center gap-1.5 min-w-0"><i data-lucide="truck" class="w-3.5 h-3.5 shrink-0"></i> Resi: <span class="text-slate-800 truncate">${escapeHtml(tracking)}</span></p><a href="${escapeHtml(getCourierTrackingUrl(tracking))}" target="_blank" rel="noopener noreferrer" class="px-2.5 py-1 rounded-lg bg-tosca-50 border border-tosca-200 text-tosca-700 text-[10px] font-extrabold shrink-0">Lacak paket</a></div>` : ''}
            ${!cancelled && inv.status === 'Lunas' && !ship ? `<p class="text-[11px] text-slate-400 font-semibold">${isPoDp ? 'DP sudah diterima. Slot kamu terkunci.' : 'Pesanan sudah dibayar dan menunggu diproses admin.'}</p>` : ''}
        </div>`;
}

function findInvoiceForPrint(code) {
    const key = String(code || '').toUpperCase();
    const candidates = [];
    if (state.activeCustomerInvoice) candidates.push(state.activeCustomerInvoice);
    candidates.push(...(state.myInvoices || []), ...(state.invoices || []));
    return candidates.find(inv => (inv.invoice_code || '').toUpperCase() === key) || null;
}

function printInvoice(code) {
    const inv = findInvoiceForPrint(code);
    if (!inv) {
        showToast('Data tagihan tidak ditemukan untuk dicetak.', 'error');
        return;
    }

    const area = document.getElementById('print-area');
    if (!area) return;

    const calc = calculateInvoicePenalty(inv);
    const created = inv.created_at ? formatDisplayDateTime(new Date(inv.created_at)) : '-';

    area.innerHTML = `
        <div class="print-sheet">
            <div class="print-head">
                <div>
                    <h1>PICIQUW</h1>
                    <p>Nota / Label Paket</p>
                </div>
                <div class="print-code">${escapeHtml(inv.invoice_code)}</div>
            </div>
            <table class="print-table">
                <tr><th>Nama penerima</th><td>${escapeHtml(inv.customer_name || '-')}</td></tr>
                <tr><th>Kategori / batch</th><td>${escapeHtml(inv.batch_info || 'Pesanan PICIQUW')}</td></tr>
                <tr><th>Tanggal tagihan</th><td>${escapeHtml(created)}</td></tr>
                <tr><th>Status pembayaran</th><td>${escapeHtml(inv.status)}</td></tr>
                <tr><th>Status pengiriman</th><td>${escapeHtml(inv.shipping_status || 'Belum diproses')}</td></tr>
                <tr><th>Resi</th><td>${escapeHtml(inv.tracking_number || '-')}</td></tr>
                <tr><th>Opsi barang</th><td>${escapeHtml(isPoDpInvoice(inv) ? 'DP Open PO' : getDeliveryLabel(inv.delivery_option))}</td></tr>
            </table>
            <div class="print-items">
                <h2>Isi pesanan</h2>
                <pre>${escapeHtml(inv.items_desc || '-')}</pre>
            </div>
            <table class="print-table print-total">
                <tr><td>Subtotal</td><td>${formatRupiah(calc.baseAmount)}</td></tr>
                ${calc.penalty > 0 ? `<tr><td>Denda ${calc.lateDays} hari</td><td>${formatRupiah(calc.penalty)}</td></tr>` : ''}
                <tr class="print-grand"><th>Total</th><th>${formatRupiah(calc.totalAmount)}</th></tr>
            </table>
            <p class="print-foot">Dicetak ${escapeHtml(formatDisplayDateTime(new Date()))}, PICIQUW</p>
        </div>`;

    area.classList.remove('hidden');
    document.body.classList.add('printing-invoice');

    const cleanup = () => {
        area.classList.add('hidden');
        area.innerHTML = '';
        document.body.classList.remove('printing-invoice');
        window.removeEventListener('afterprint', cleanup);
    };
    window.addEventListener('afterprint', cleanup);

    setTimeout(() => {
        window.print();
        setTimeout(cleanup, 1500);
    }, 60);
}

// ==================== EKSPOR TAGIHAN PDF / GAMBAR ====================
function wrapCanvasLines(ctx, text, maxWidth) {
    const lines = [];
    String(text || '').split(/\r?\n/).forEach(paragraph => {
        const words = paragraph.split(/\s+/).filter(Boolean);
        if (words.length === 0) {
            lines.push('');
            return;
        }
        let line = '';
        words.forEach(word => {
            const test = line ? `${line} ${word}` : word;
            if (line && ctx.measureText(test).width > maxWidth) {
                lines.push(line);
                line = word;
            } else {
                line = test;
            }
        });
        lines.push(line);
    });
    return lines;
}

function buildInvoiceExportCanvas(inv) {
    const calc = calculateInvoicePenalty(inv);
    const width = 1000;
    const pad = 56;
    const contentWidth = width - pad * 2;
    const fontFamily = '"Plus Jakarta Sans", Arial, sans-serif';
    const isPoDp = isPoDpInvoice(inv);
    const created = inv.created_at ? new Date(inv.created_at) : null;
    const deadline = isPoDp && created ? new Date(created.getTime() + DAY_IN_MS) : calc.deadlineDate;
    const ship = (inv.shipping_status || '').trim();
    const tracking = (inv.tracking_number || '').trim();

    const rows = [
        ['Nama Customer', inv.customer_name || '-'],
        ['Batch / Kategori', inv.batch_info || 'Pesanan PICIQUW'],
        ['Tanggal Tagihan', created ? formatDisplayDateTime(created) : '-'],
        [isPoDp ? 'Batas Bayar DP' : 'Batas Bayar', formatDisplayDateTime(deadline)],
        ['Status Pembayaran', inv.status || '-'],
        ['Status Pengiriman', ship || 'Belum diproses'],
        ...(tracking ? [['Nomor Resi', tracking]] : []),
        ['Opsi Barang', isPoDp ? 'DP Open PO' : getDeliveryLabel(inv.delivery_option)]
    ];

    const measure = document.createElement('canvas').getContext('2d');
    measure.font = `600 20px ${fontFamily}`;
    const itemLines = wrapCanvasLines(measure, inv.items_desc || '-', contentWidth - 32);

    const rowHeight = 42;
    let height = pad + 96 + 30 + rows.length * rowHeight + 26;
    height += 50 + itemLines.length * 30 + 34;
    height += 36 + (calc.penalty > 0 ? 34 : 0) + 52 + 60 + pad;

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = Math.max(900, height);
    const ctx = canvas.getContext('2d');

    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    let y = pad;
    ctx.fillStyle = '#5B21B6';
    ctx.font = `800 38px ${fontFamily}`;
    ctx.fillText('PICIQUW', pad, y + 30);
    ctx.fillStyle = '#64748B';
    ctx.font = `600 18px ${fontFamily}`;
    ctx.fillText('Tagihan / Invoice', pad, y + 60);

    ctx.textAlign = 'right';
    ctx.fillStyle = '#1E293B';
    ctx.font = `800 28px ${fontFamily}`;
    ctx.fillText(inv.invoice_code || '-', width - pad, y + 28);
    ctx.fillStyle = inv.status === 'Lunas' ? '#047857' : (inv.status === 'Dibatalkan' ? '#64748B' : '#B45309');
    ctx.font = `800 18px ${fontFamily}`;
    ctx.fillText(inv.status || '-', width - pad, y + 58);
    ctx.textAlign = 'left';

    y += 92;
    ctx.strokeStyle = '#E2E8F0';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(pad, y);
    ctx.lineTo(width - pad, y);
    ctx.stroke();
    y += 28;

    rows.forEach(([label, value]) => {
        ctx.fillStyle = '#64748B';
        ctx.font = `700 16px ${fontFamily}`;
        ctx.fillText(label, pad, y);
        ctx.fillStyle = '#1E293B';
        ctx.font = `700 20px ${fontFamily}`;
        const lines = wrapCanvasLines(ctx, value, contentWidth - 250);
        ctx.fillText(lines[0] || '-', pad + 240, y);
        y += rowHeight;
    });

    ctx.strokeStyle = '#E2E8F0';
    ctx.beginPath();
    ctx.moveTo(pad, y - 8);
    ctx.lineTo(width - pad, y - 8);
    ctx.stroke();
    y += 26;

    ctx.fillStyle = '#5B21B6';
    ctx.font = `800 18px ${fontFamily}`;
    ctx.fillText('Rincian Pesanan', pad, y);
    y += 34;
    ctx.fillStyle = '#334155';
    ctx.font = `600 20px ${fontFamily}`;
    itemLines.forEach(line => {
        ctx.fillText(line || ' ', pad, y);
        y += 30;
    });
    y += 16;

    ctx.strokeStyle = '#E2E8F0';
    ctx.beginPath();
    ctx.moveTo(pad, y);
    ctx.lineTo(width - pad, y);
    ctx.stroke();
    y += 42;

    const totalRow = (label, value, bold = false) => {
        ctx.fillStyle = bold ? '#1E293B' : '#64748B';
        ctx.font = `${bold ? '800' : '700'} ${bold ? 24 : 18}px ${fontFamily}`;
        ctx.fillText(label, pad, y);
        ctx.textAlign = 'right';
        ctx.fillStyle = bold ? '#5B21B6' : '#1E293B';
        ctx.fillText(value, width - pad, y);
        ctx.textAlign = 'left';
        y += bold ? 52 : 34;
    };

    totalRow('Subtotal', formatRupiah(calc.baseAmount));
    if (calc.penalty > 0) totalRow(`Denda ${calc.lateDays} hari`, formatRupiah(calc.penalty));
    totalRow('Total', formatRupiah(calc.totalAmount), true);

    ctx.strokeStyle = '#E2E8F0';
    ctx.beginPath();
    ctx.moveTo(pad, y);
    ctx.lineTo(width - pad, y);
    ctx.stroke();
    y += 34;
    ctx.fillStyle = '#94A3B8';
    ctx.font = `600 14px ${fontFamily}`;
    ctx.fillText(`Dicetak ${formatDisplayDateTime(new Date())} · Dokumen otomatis dari situs PICIQUW`, pad, y);

    return canvas;
}

function canvasToBlob(canvas, type, quality) {
    return new Promise((resolve, reject) => {
        canvas.toBlob(blob => {
            if (blob) resolve(blob);
            else reject(new Error('Gagal membuat file tagihan.'));
        }, type, quality);
    });
}

function triggerBlobDownload(blob, filename) {
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
}

function buildInvoicePdfBlob(jpegBytes, imgWidth, imgHeight) {
    const encoder = new TextEncoder();
    const pageW = 595.28;
    const pageH = 841.89;
    const margin = 28;
    const maxW = pageW - margin * 2;
    const maxH = pageH - margin * 2;
    let drawW = maxW;
    let drawH = drawW * imgHeight / imgWidth;
    if (drawH > maxH) {
        drawH = maxH;
        drawW = drawH * imgWidth / imgHeight;
    }
    const x = (pageW - drawW) / 2;
    const y = (pageH - drawH) / 2;
    const content = encoder.encode(`q ${drawW.toFixed(2)} 0 0 ${drawH.toFixed(2)} ${x.toFixed(2)} ${y.toFixed(2)} cm /Im0 Do Q\n`);
    const chunks = [];
    const offsets = [];
    let pos = 0;
    const push = (part) => {
        const bytes = typeof part === 'string' ? encoder.encode(part) : part;
        chunks.push(bytes);
        pos += bytes.length;
    };

    push('%PDF-1.4\n');
    offsets[1] = pos;
    push('1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n');
    offsets[2] = pos;
    push('2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n');
    offsets[3] = pos;
    push(`3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${pageW} ${pageH}] /Resources << /XObject << /Im0 4 0 R >> >> /Contents 5 0 R >>\nendobj\n`);
    offsets[4] = pos;
    push(`4 0 obj\n<< /Type /XObject /Subtype /Image /Width ${imgWidth} /Height ${imgHeight} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpegBytes.length} >>\nstream\n`);
    push(jpegBytes);
    push('\nendstream\nendobj\n');
    offsets[5] = pos;
    push(`5 0 obj\n<< /Length ${content.length} >>\nstream\n`);
    push(content);
    push('endstream\nendobj\n');

    const xrefPos = pos;
    let xref = 'xref\n0 6\n0000000000 65535 f \n';
    for (let i = 1; i <= 5; i += 1) {
        xref += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
    }
    push(xref);
    push(`trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${xrefPos}\n%%EOF\n`);

    return new Blob(chunks, { type: 'application/pdf' });
}

function invoiceExportFilename(inv, extension) {
    const code = String(inv?.invoice_code || 'tagihan').replace(/[^A-Za-z0-9._-]+/g, '-');
    return `tagihan-${code}.${extension}`;
}

async function downloadInvoiceImage(code) {
    const inv = findInvoiceForPrint(code);
    if (!inv) {
        showToast('Data tagihan tidak ditemukan untuk diunduh.', 'error');
        return;
    }
    try {
        const canvas = buildInvoiceExportCanvas(inv);
        const blob = await canvasToBlob(canvas, 'image/png');
        triggerBlobDownload(blob, invoiceExportFilename(inv, 'png'));
        showToast('Gambar tagihan diunduh.');
    } catch (err) {
        console.error('Unduh gambar tagihan error:', err);
        showToast(err?.message || 'Gagal mengunduh gambar tagihan.', 'error');
    }
}

async function downloadInvoicePdf(code) {
    const inv = findInvoiceForPrint(code);
    if (!inv) {
        showToast('Data tagihan tidak ditemukan untuk diunduh.', 'error');
        return;
    }
    try {
        const canvas = buildInvoiceExportCanvas(inv);
        const jpeg = await canvasToBlob(canvas, 'image/jpeg', 0.92);
        const bytes = new Uint8Array(await jpeg.arrayBuffer());
        const pdf = buildInvoicePdfBlob(bytes, canvas.width, canvas.height);
        triggerBlobDownload(pdf, invoiceExportFilename(inv, 'pdf'));
        showToast('PDF tagihan diunduh.');
    } catch (err) {
        console.error('Unduh PDF tagihan error:', err);
        showToast(err?.message || 'Gagal mengunduh PDF tagihan.', 'error');
    }
}

// ==================== PENGINGAT TAGIHAN VIA LINE ====================
function buildInvoiceReminderText(inv) {
    const calc = calculateInvoicePenalty(inv);
    const shareUrl = `${window.location.origin}${window.location.pathname}?kode=${encodeURIComponent(inv.invoice_code)}`;
    const deadline = formatDisplayDateTime(calc.deadlineDate);

    return [
        `Halo ${inv.customer_name || 'Kak'}! 👋`,
        '',
        'Pengingat tagihan PICIQUW:',
        `• Kode: ${inv.invoice_code}`,
        `• Total: ${formatRupiah(calc.totalAmount)}`,
        `• Batas bayar tanpa denda: ${deadline}`,
        '',
        `Cek & upload bukti bayar di sini:\n${shareUrl}`,
        '',
        'Kalau sudah transfer, kirim screenshot buktinya biar langsung kami proses ✨'
    ].join('\n');
}

function remindInvoiceViaLine(code) {
    const inv = findInvoiceForPrint(code);
    if (!inv) {
        showToast('Data tagihan tidak ditemukan.', 'error');
        return;
    }

    const text = buildInvoiceReminderText(inv);
    const url = `https://line.me/R/msg/text/?${encodeURIComponent(text)}`;
    const win = window.open(url, '_blank', 'noopener');

    if (!win) {
        copyText(text, 'LINE tidak bisa dibuka otomatis, pesan pengingat sudah disalin, tempel di chat customer.');
        return;
    }

    showToast('LINE dibuka dengan pesan pengingat. Pilih chat customer lalu kirim.');
}

// ==================== BANNER PENGUMUMAN ====================
// ---------- Optimasi gambar lewat Vercel ----------
// Vercel memperkecil gambar saat diminta (/_vercel/image) lalu mengirim WebP atau
// AVIF sesuai dukungan browser. Hanya gambar dari folder assets dan Supabase yang
// diizinkan di vercel.json. Di localhost URL asli dipakai supaya gambar tetap tampil.
const IMAGE_OPTIMIZER_WIDTHS = [384, 640, 828, 1080, 1600];
// Banner tampil selebar 1152 px di desktop (max-w-6xl), jadi 1200 sudah cukup.
// Daftar ini harus sama dengan imagesrcset di scripts/build-deploy.js, kalau
// tidak preload dan gambar aslinya menjadi dua unduhan terpisah.
const BANNER_WIDTHS = [640, 1200];

function isOptimizableImage(src) {
    const value = String(src || '').trim();
    if (/^assets\/[A-Za-z0-9._-]+\.(jpg|jpeg|png)$/i.test(value)) return true;
    try {
        const url = new URL(value);
        return /^https?:$/.test(url.protocol)
            && /\.supabase\.co$/i.test(url.hostname)
            && url.pathname.startsWith('/storage/v1/object/public/');
    } catch (err) {
        return false;
    }
}

// ==================== MODE HEMAT DATA ====================
// Aktif sendiri saat browser meminta hemat data atau jaringan lambat (2G/3G).
// Efeknya: animasi dimatikan (lewat kelas di <html>) dan gambar dimuat lebih kecil.
const DATA_SAVER_KEY = 'piciquw-hemat-data';
let dataSaver = false;

function detectDataSaver() {
    try {
        const saved = localStorage.getItem(DATA_SAVER_KEY);
        if (saved === 'on') return true;
        if (saved === 'off') return false;
    } catch (_) {
        // Mode privat: pakai deteksi jaringan saja.
    }

    const conn = navigator.connection || navigator.mozConnection || navigator.webkitConnection;
    if (!conn) return false;
    if (conn.saveData === true) return true;
    return ['slow-2g', '2g', '3g'].includes(String(conn.effectiveType || ''));
}

function initDataSaver() {
    dataSaver = detectDataSaver();
    document.documentElement.classList.toggle('hemat-data', dataSaver);
}

function optimizedImageUrl(src, width) {
    if (location.protocol !== 'https:' || !isOptimizableImage(src)) return '';
    const target = dataSaver ? Math.min(width, 384) : width;
    return '/_vercel/image?url=' + encodeURIComponent(src) + '&w=' + target + '&q=75';
}

// Latar gambar (background-image) tidak bisa memakai srcset, jadi cukup satu
// ukuran. Lewat optimizer, cache-nya jadi satu tahun juga, bukan satu jam dari
// Supabase Storage.
function optimizedImageUrlOrRaw(src, width) {
    return optimizedImageUrl(src, width) || src;
}

// Mengembalikan atribut srcset dan sizes, atau string kosong bila gambar tidak bisa dioptimasi.
function optimizedImgAttrs(src, widths, sizes) {
    if (!isOptimizableImage(src)) return '';
    // Mode hemat data: satu ukuran kecil saja, jangan unduh beberapa ukuran.
    const source = dataSaver ? [384] : (Array.isArray(widths) ? widths : IMAGE_OPTIMIZER_WIDTHS);
    const list = source
        .map(width => [optimizedImageUrl(src, width), width])
        .filter(([url]) => Boolean(url))
        .map(([url, width]) => url + ' ' + width + 'w');
    if (list.length === 0) return '';
    return ' srcset="' + escapeHtml(list.join(', ')) + '" sizes="' + escapeHtml(sizes) + '"';
}

// Gambar banner boleh dari folder assets (contoh bawaan) atau URL https Supabase.
function safeBannerImage(raw) {
    const value = String(raw || '').trim();
    if (!value) return '';
    if (/^assets\/[A-Za-z0-9._-]+\.(jpg|jpeg|png|webp)$/i.test(value)) return value;
    return safeHttpUrl(value);
}

function renderSiteAnnouncement() {
    const bar = document.getElementById('site-announcement');
    if (!bar) return;

    const ann = state.announcement || {};
    const message = (ann.message || '').trim();
    const image = safeBannerImage(ann.image_url);

    // Banner bergambar boleh tampil tanpa teks. Banner teks wajib punya pesan.
    if (ann.is_active !== true || (!message && !image)) {
        bar.classList.add('hidden');
        bar.classList.remove('is-loading');
        bar.innerHTML = '';
        return;
    }

    const link = safeHttpUrl(ann.link_url);

    bar.classList.remove('hidden');
    bar.classList.remove('is-loading');

    // Kalau ada link, seluruh banner menjadi tautan yang bisa diklik.
    const openTag = link
        ? '<a href="' + escapeHtml(link) + '" target="_blank" rel="noopener noreferrer" class="block cursor-pointer">'
        : '<div>';
    const closeTag = link ? '</a>' : '</div>';

    // Banner bergambar: teks ditaruh di atas gambar dengan bayangan gelap di kiri.
    if (image) {
        const overlay = message
            ? '<div class="absolute inset-0 bg-gradient-to-r from-slate-900/90 via-slate-900/50 to-transparent flex items-center px-4 sm:px-8 pointer-events-none">'
                + '<div class="max-w-[78%] sm:max-w-[46%]">'
                + '<p class="text-white font-display font-black text-sm sm:text-2xl leading-snug drop-shadow">' + escapeHtml(message) + '</p>'
                + '</div></div>'
            : '';
        // Banner adalah elemen LCP di HP: ukuran kecil dipilih lewat srcset, dan
        // width/height menjaga ruang gambar supaya tata letak tidak bergeser.
        bar.innerHTML = openTag
            + '<div class="relative w-full overflow-hidden">'
            + '<img src="' + escapeHtml(image) + '"'
            + optimizedImgAttrs(image, BANNER_WIDTHS, '(max-width: 768px) 100vw, 1152px')
            + ' alt="Banner PICIQUW" width="1600" height="900" loading="eager" fetchpriority="high" decoding="async" class="w-full object-cover">'
            + overlay
            + '</div>'
            + closeTag;
        return;
    }

    // Banner teks saja (kalau gambar belum diunggah).
    bar.innerHTML = openTag
        + '<div class="max-w-7xl mx-auto flex items-start sm:items-center gap-2 px-4 sm:px-5 py-2.5">'
        + '<span class="shrink-0">📣</span><span class="min-w-0 break-words text-xs sm:text-sm font-bold">' + escapeHtml(message) + '</span>'
        + '</div>'
        + closeTag;
}

async function handleUploadAnnouncementImage(e) {
    const file = e.target.files?.[0];
    if (!file || !sb || !state.user) return;

    warnIfPhotoHasGps(file);
    showToast('Mengunggah gambar banner...');
    try {
        // 1400 px cukup untuk banner selebar layar; versi kecil dibuat otomatis
        // oleh optimizer Vercel saat halaman dibuka.
        const blob = await compressImageToBlob(file, 1400, 0.78, 16 / 9);
        const random = Array.from(crypto.getRandomValues(new Uint8Array(5)), b => b.toString(16).padStart(2, '0')).join('');
        const path = 'banners/banner-' + Date.now() + '-' + random + '.jpg';

        const { error } = await sb.storage.from(STORAGE_BUCKET).upload(path, blob, { contentType: 'image/jpeg', cacheControl: '31536000', upsert: false });
        if (error) throw error;

        const { data: pub } = sb.storage.from(STORAGE_BUCKET).getPublicUrl(path);
        const url = pub?.publicUrl || '';
        if (!url) throw new Error('Link gambar tidak terbentuk.');

        const hidden = document.getElementById('announcement-image-url');
        if (hidden) hidden.value = url;

        const preview = document.getElementById('announcement-image-preview');
        if (preview) { preview.src = url; preview.classList.remove('hidden'); }

        showToast('Gambar banner siap. Klik Simpan Pengumuman untuk memakai.');
    } catch (err) {
        console.error(err);
        showToast(err?.message || 'Gagal mengunggah gambar banner.', 'error');
    } finally {
        e.target.value = '';
    }
}

function fillAnnouncementForm() {
    const messageEl = document.getElementById('announcement-message');
    if (!messageEl || !state.user || document.activeElement === messageEl) return;

    const ann = state.announcement || {};
    messageEl.value = ann.message || '';

    const hiddenImage = document.getElementById('announcement-image-url');
    if (hiddenImage) hiddenImage.value = ann.image_url || '';

    const preview = document.getElementById('announcement-image-preview');
    if (preview) {
        const src = safeBannerImage(ann.image_url);
        if (src) { preview.src = src; preview.classList.remove('hidden'); }
        else { preview.classList.add('hidden'); preview.removeAttribute('src'); }
    }

    const linkEl = document.getElementById('announcement-link');
    const activeEl = document.getElementById('announcement-active');

    if (linkEl) linkEl.value = ann.link_url || '';
    if (activeEl) activeEl.checked = ann.is_active === true;
}

async function handleSaveAnnouncement(e) {
    e.preventDefault();
    if (!state.user || !sb) return;

    const payload = {
        id: 1,
        message: document.getElementById('announcement-message').value.trim().slice(0, 200),
        link_url: document.getElementById('announcement-link').value.trim(),
        link_label: '',
        image_url: (document.getElementById('announcement-image-url').value || '').trim(),
        is_active: document.getElementById('announcement-active').checked,
        updated_at: new Date().toISOString()
    };

    const { error } = await sb.from('site_announcement').upsert(payload);
    if (error) {
        showToast('Gagal menyimpan pengumuman.', 'error');
        return;
    }

    state.announcement = payload;
    renderSiteAnnouncement();
    showToast(payload.is_active && (payload.message || payload.image_url) ? 'Pengumuman tampil di situs.' : 'Pengumuman disimpan (nonaktif).');
}

// ==================== LACAK PAKET ====================
function getCourierTrackingUrl(tracking) {
    const awb = String(tracking || '').trim();
    if (!awb) return 'https://www.google.com/search?q=lacak+paket';

    const clean = awb.replace(/\s+/g, '').toUpperCase();
    if (/^JP\d{8,}/.test(clean)) return 'https://www.jet.co.id/track?awb=' + encodeURIComponent(clean);
    if (/^(CGK|JNE)/.test(clean)) return 'https://www.jne.co.id/tracking-package?awb=' + encodeURIComponent(clean);
    if (/^(00\d{8,}|SICEPAT)/.test(clean)) return 'https://www.sicepat.com/checkAwb?awb=' + encodeURIComponent(clean);
    if (/^1\d{10,}/.test(clean)) return 'https://anteraja.id/tracking?awb=' + encodeURIComponent(clean);
    return 'https://www.google.com/search?q=' + encodeURIComponent('lacak paket ' + clean);
}

// ==================== WISHLIST ====================
const WISHLIST_LOCAL_KEY = 'piciquw-wishlist-v1';

// Wishlist tamu (belum login) disimpan di perangkat ini, lalu digabung ke akun
// otomatis saat mereka login sebagai customer.
function readLocalWishlist() {
    try {
        const raw = JSON.parse(localStorage.getItem(WISHLIST_LOCAL_KEY) || '[]');
        return Array.isArray(raw) ? raw.filter(id => typeof id === 'string' && id) : [];
    } catch {
        return [];
    }
}

function writeLocalWishlist(ids) {
    try {
        localStorage.setItem(WISHLIST_LOCAL_KEY, JSON.stringify(ids || []));
    } catch {
        // Mode privat / storage penuh: wishlist tetap jalan selama sesi ini.
    }
}

function isWishlisted(productId) {
    return (state.wishlist || []).includes(productId);
}

// Segarkan tombol hati, grid, dan modal detail sekaligus.
function refreshWishlistUI() {
    syncWishlistButton();
    renderMarketplace();
    renderWishlistDrawer();
    renderProfileWishlist();
    if (state.detailProductId) renderProductDetail();
    if (window.lucide) lucide.createIcons();
}

// Panel geser wishlist: daftar barang yang disimpan customer.
function openWishlistDrawer() {
    renderWishlistDrawer();
    openModal('wishlist-drawer');
}

function renderWishlistDrawer() {
    const listEl = document.getElementById('wishlist-items');
    const emptyEl = document.getElementById('wishlist-empty');
    if (!listEl || !emptyEl) return;

    const saved = new Set(state.wishlist || []);
    const items = (state.products || []).filter(p => saved.has(p.id) && p.is_active !== false);

    emptyEl.classList.toggle('hidden', items.length > 0);
    listEl.classList.toggle('hidden', items.length === 0);
    listEl.innerHTML = items.map(product => wishlistRowHtml(product)).join('');
    if (window.lucide) lucide.createIcons();
}

function wishlistRowHtml(product) {
    const image = safeHttpUrl(product.image_url);
    const args = encodeURIComponent(JSON.stringify([product.id]));

    return `
        <div class="flex items-center gap-3 p-3 rounded-2xl bg-white border border-purple-100">
            ${image
                ? `<img src="${escapeHtml(optimizedImageUrlOrRaw(image, 256))}"${optimizedImgAttrs(image, [256], '56px')} alt="" loading="lazy" decoding="async" class="w-14 h-14 rounded-xl object-cover bg-purple-50 shrink-0">`
                : '<div class="w-14 h-14 rounded-xl bg-purple-50 shrink-0"></div>'}
            <div class="min-w-0 flex-1">
                <p class="text-xs font-bold text-slate-900 truncate">${escapeHtml(product.name)}</p>
                <p class="text-xs font-extrabold text-purple-700">${formatRupiah(product.price)}</p>
            </div>
            <button type="button" data-act="openWishlistProduct" data-act-args="${args}" class="px-2.5 py-1.5 rounded-xl bg-purple-50 hover:bg-purple-100 text-purple-700 text-[11px] font-extrabold transition">Lihat</button>
            <button type="button" data-act="toggleWishlist" data-act-args="${args}" class="w-7 h-7 rounded-xl bg-rose-50 hover:bg-rose-100 text-rose-600 flex items-center justify-center shrink-0" aria-label="Hapus dari wishlist"><i data-lucide="trash-2" class="w-3.5 h-3.5"></i></button>
        </div>`;
}

async function shareWishlist() {
    if (!state.customer) {
        openCustomerAuth('login');
        showToast('Masuk ke akun dulu untuk membagikan wishlist.', 'error');
        return;
    }
    if (!sb) return;
    if (!(state.wishlist || []).length) {
        showToast('Wishlist masih kosong. Simpan produk dulu sebelum dibagikan.', 'error');
        return;
    }

    try {
        const { data, error } = await sb.rpc('share_my_wishlist');
        if (error) throw error;
        const token = String(data || '').trim();
        if (!token) throw new Error('Link wishlist gagal dibuat.');

        const url = new URL(siteBasePath(), location.href);
        url.searchParams.set('wishlist', token);
        const shareUrl = url.toString();

        const input = document.getElementById('wishlist-share-url');
        if (input) input.value = shareUrl;
        const wa = document.getElementById('wishlist-share-wa');
        if (wa) wa.href = 'https://wa.me/?text=' + encodeURIComponent(`Wishlist PICIQUW-ku: ${shareUrl}`);

        const drawer = document.getElementById('wishlist-drawer');
        if (drawer && !drawer.classList.contains('hidden')) closeModal('wishlist-drawer');
        openModal('wishlist-share-modal');
        if (window.lucide) lucide.createIcons();
    } catch (err) {
        console.error('Bagikan wishlist error:', err);
        const raw = String(err?.message || 'Gagal membuat link wishlist.');
        showToast(/could not find the function|function .* does not exist|does not exist|schema cache/i.test(raw)
            ? 'Fitur bagikan wishlist belum aktif. Jalankan supabase/fitur-lanjutan-customer.sql dulu.'
            : raw, 'error');
    }
}

function copyWishlistShareUrl() {
    const input = document.getElementById('wishlist-share-url');
    const value = (input?.value || '').trim();
    if (!value) {
        showToast('Link wishlist belum dibuat.', 'error');
        return;
    }
    copyText(value, 'Link wishlist disalin. Kirim ke teman atau keluarga.');
}

function sharedWishlistRowHtml(row) {
    const product = (state.products || []).find(p => p.id === row.product_id);
    const name = row.name || product?.name || 'Produk';
    const image = safeHttpUrl(row.image_url || product?.image_url || '');
    const price = Number(row.price) || 0;
    const original = Number(row.original_price) || 0;
    const stock = Number(row.stock) || 0;
    const soldOut = Boolean(row.is_sold_out) || stock <= 0;
    const hasDiscount = original > price && price > 0;

    return `
        <div class="flex items-center gap-3 p-3 rounded-2xl bg-white border border-purple-100">
            ${image
                ? `<img src="${escapeHtml(optimizedImageUrlOrRaw(image, 256))}"${optimizedImgAttrs(image, [256], '56px')} alt="${escapeHtml(name)}" width="56" height="56" loading="lazy" decoding="async" class="w-14 h-14 rounded-xl object-cover bg-purple-50 shrink-0">`
                : '<div class="w-14 h-14 rounded-xl bg-purple-50 shrink-0"></div>'}
            <div class="min-w-0 flex-1">
                <p class="text-xs font-bold text-slate-900 truncate">${escapeHtml(name)}</p>
                <p class="text-xs font-extrabold text-purple-700">${formatRupiah(price)}${hasDiscount ? ` <span class="text-[10px] font-bold text-slate-400 line-through">${formatRupiah(original)}</span>` : ''}</p>
                <p class="text-[10px] font-bold ${soldOut ? 'text-rose-600' : 'text-emerald-700'}">${soldOut ? 'Sedang habis' : `Stok ${stock}`}</p>
            </div>
            <div class="flex flex-col gap-1.5 shrink-0">
                <button type="button" data-act="openSharedWishlistProduct" data-act-args="${encodeURIComponent(JSON.stringify([row.product_id]))}" class="min-h-[36px] px-2.5 py-1.5 rounded-xl bg-purple-50 hover:bg-purple-100 text-purple-700 text-[11px] font-extrabold transition">Lihat</button>
                <button type="button" data-act="addSharedWishlistToCart" data-act-args="${encodeURIComponent(JSON.stringify([row.product_id]))}" ${soldOut ? 'disabled' : ''} class="min-h-[36px] px-2.5 py-1.5 rounded-xl ${soldOut ? 'bg-slate-100 text-slate-400 cursor-not-allowed' : 'bg-emerald-50 hover:bg-emerald-100 text-emerald-700'} text-[11px] font-extrabold transition">Keranjang</button>
            </div>
        </div>`;
}

function openSharedWishlistProduct(productId) {
    closeModal('shared-wishlist-modal');
    openProductDetail(productId);
}

function addSharedWishlistToCart(productId) {
    closeModal('shared-wishlist-modal');
    addToCart(productId);
}

async function openSharedWishlist(token) {
    const body = document.getElementById('shared-wishlist-body');
    const title = document.getElementById('shared-wishlist-title');
    const subtitle = document.getElementById('shared-wishlist-subtitle');
    if (!body) return;

    const clean = String(token || '').trim();
    if (title) title.textContent = 'Wishlist temanmu';
    if (subtitle) subtitle.textContent = 'Produk yang sedang diincar.';
    body.innerHTML = '<p class="text-xs font-semibold text-slate-500 text-center py-8">Memuat wishlist...</p>';
    openModal('shared-wishlist-modal');

    if (!sb || !clean) {
        body.innerHTML = '<div class="text-center py-10 space-y-2"><div class="text-4xl">💜</div><p class="text-sm font-extrabold text-slate-700">Wishlist tidak ditemukan</p><p class="text-xs text-slate-500 leading-relaxed">Link mungkin salah atau pemiliknya sudah menghapus produk dari wishlist.</p></div>';
        return;
    }

    try {
        const { data, error } = await sb.rpc('get_shared_wishlist', { p_token: clean });
        if (error) throw error;
        const rows = Array.isArray(data) ? data : [];
        if (rows.length === 0) {
            body.innerHTML = '<div class="text-center py-10 space-y-2"><div class="text-4xl">💜</div><p class="text-sm font-extrabold text-slate-700">Wishlist tidak ditemukan</p><p class="text-xs text-slate-500 leading-relaxed">Link mungkin salah atau pemiliknya sudah menghapus produk dari wishlist.</p></div>';
            if (window.lucide) lucide.createIcons();
            return;
        }
        const owner = String(rows[0].owner_name || 'Pembeli PICIQUW').trim() || 'Pembeli PICIQUW';
        if (title) title.textContent = `Wishlist ${owner}`;
        if (subtitle) subtitle.textContent = `${rows.length} produk disimpan. Harga dan stok mengikuti marketplace.`;
        body.innerHTML = rows.map(row => sharedWishlistRowHtml(row)).join('');
        if (window.lucide) lucide.createIcons();
    } catch (err) {
        console.error('Gagal memuat wishlist bersama:', err);
        const raw = String(err?.message || '');
        const missing = /could not find the function|function .* does not exist|schema cache|does not exist/i.test(raw);
        body.innerHTML = `<div class="text-center py-10 space-y-2"><p class="text-sm font-extrabold text-rose-600">${missing ? 'Fitur wishlist bersama belum aktif' : 'Wishlist gagal dimuat'}</p><p class="text-xs text-slate-500 leading-relaxed">${missing ? 'Jalankan supabase/fitur-lanjutan-customer.sql di Supabase SQL Editor.' : 'Coba buka ulang link beberapa saat lagi.'}</p></div>`;
    }
}

function openWishlistProduct(productId) {
    closeModal('wishlist-drawer');
    openProductDetail(productId);
}

async function toggleWishlist(productId) {
    if (!productId) return;
    const saved = isWishlisted(productId);

    // Tamu: simpan di perangkat supaya wishlist tetap bisa dipakai tanpa akun.
    if (!state.customer) {
        state.wishlist = saved
            ? state.wishlist.filter(id => id !== productId)
            : [...state.wishlist, productId];
        writeLocalWishlist(state.wishlist);
        refreshWishlistUI();
        showToast(saved ? 'Dihapus dari wishlist.' : 'Ditambahkan ke wishlist ❤');
        return;
    }

    if (!sb) return;

    const { error } = saved
        ? await sb.from('wishlists').delete().eq('user_id', state.customer.id).eq('product_id', productId)
        : await sb.from('wishlists').insert([{ user_id: state.customer.id, product_id: productId }]);

    if (error) {
        console.warn('Gagal mengubah wishlist:', error.message);
        showToast('Gagal mengubah wishlist. Coba lagi sebentar.', 'error');
        return;
    }

    state.wishlist = saved
        ? state.wishlist.filter(id => id !== productId)
        : [...state.wishlist, productId];

    refreshWishlistUI();
    showToast(saved ? 'Dihapus dari wishlist.' : 'Ditambahkan ke wishlist ❤');
}

function setWishlistOnly(enabled) {
    state.marketWishlistOnly = Boolean(enabled);

    if (state.marketWishlistOnly && (state.wishlist || []).length === 0) {
        showToast('Wishlist masih kosong. Tap ikon hati di produk untuk menyimpannya.');
    }

    syncWishlistButton();
    renderMarketplace();
}

function syncWishlistButton() {
    const btn = document.getElementById('market-wishlist-btn');
    if (!btn) return;

    const count = (state.wishlist || []).length;
    // Isi tombol hanya ditulis ulang kalau jumlahnya berubah. Kalau tidak,
    // ikon hati dibuat ulang dan seluruh halaman dipindai ulang oleh lucide.
    if (btn.dataset.wishlistCount === String(count)) return;
    btn.dataset.wishlistCount = String(count);
    btn.innerHTML = '<i data-lucide="heart" class="w-4 h-4"></i> Wishlist (' + count + ')';
    refreshIcons();
}

// ==================== LOGIN LINE ====================
// LINE dipasang sebagai Custom OAuth/OIDC Provider di Supabase dengan
// identifier `custom:line`. Selama provider itu belum dibuat/diaktifkan di
// Dashboard, tombol ini menampilkan pesan bahwa login LINE belum tersedia.
async function loginWithLine() {
    if (!sb) return;

    const errorBox = document.getElementById('customer-auth-error');
    try {
        // Login LINE bukan reset password, jadi tanda reset lama dibuang.
        clearRecoveryFlag();
        const { error } = await sb.auth.signInWithOAuth({
            provider: 'custom:line',
            options: {
                // Alamat balik tetap, dan Supabase menambahkan state + nonce sendiri
                // (alur PKCE) untuk mencegah login palsu.
                redirectTo: authRedirectUrl(),
                // openid wajib: endpoint userinfo LINE menolak token yang
                // hanya punya izin profile.
                scopes: 'openid profile'
            }
        });
        if (error) throw error;
    } catch (err) {
        const message = String(err?.message || err);
        if (errorBox) {
            errorBox.textContent = /provider|not enabled|unsupported/i.test(message)
                ? 'Login LINE belum diaktifkan admin (Supabase > Authentication > Providers > custom:line).'
                : 'Gagal membuka login LINE: ' + message;
            errorBox.classList.remove('hidden');
        }
        showToast('Login LINE belum tersedia.', 'error');
    }
}

// ==================== CARI TAGIHAN LAMA TANPA AKUN ====================
async function searchGuestInvoices(e) {
    if (e) e.preventDefault();
    if (!sb) return;

    const name = (document.getElementById('guest-invoice-name')?.value || '').trim();
    const contact = (document.getElementById('guest-invoice-contact')?.value || '').trim();
    const resultBox = document.getElementById('guest-invoice-results');
    const btn = document.getElementById('guest-invoice-search-btn');

    if (honeypotFilled('guest-invoice-extra')) {
        showToast('Pencarian tidak bisa diproses. Muat ulang halaman lalu coba lagi.', 'error');
        return;
    }

    if (name.length < 3) {
        showToast('Tulis nama panggilan minimal 3 huruf.', 'error');
        return;
    }

    // Kontak wajib: nama saja mudah ditebak, jadi server menolak pencarian
    // tanpa kontak supaya tagihan orang lain tidak ikut terbuka.
    if (contact.length < 4) {
        showToast('Isi kontak LINE/WhatsApp yang dulu dipakai, minimal 4 karakter.', 'error');
        return;
    }

    if (!checkCaptcha('guest')) return;

    if (btn) { btn.disabled = true; btn.textContent = 'Mencari...'; }
    try {
        const { data, error } = await sb.rpc('find_guest_invoices', { p_name: name, p_contact: contact });
        if (error) throw error;

        state.guestInvoices = Array.isArray(data) ? data : (data ? [data] : []);
        if (!resultBox) return;

        resultBox.classList.remove('hidden');
        resultBox.innerHTML = state.guestInvoices.length === 0
            ? '<p class="text-xs text-slate-500 font-semibold">Tidak ada tagihan dengan nama dan kontak itu. Cek ejaan nama dan kontaknya ya.</p>'
            : state.guestInvoices.map(inv => {
                const meta = [
                    inv.batch_info || 'Pesanan PICIQUW',
                    inv.amount == null ? 'buka untuk lihat nominal' : formatRupiah(getInvoiceBaseAmount(inv)),
                    inv.status || ''
                ].filter(Boolean).join(' • ');

                return '<div class="flex items-center justify-between gap-2 p-3 rounded-xl bg-slate-50 border border-slate-200">'
                    + '<div class="min-w-0"><p class="font-display font-black text-sm text-lilac-700 tracking-wider">' + escapeHtml(inv.invoice_code) + '</p>'
                    + '<p class="text-[11px] text-slate-500 font-semibold">' + escapeHtml(meta) + '</p></div>'
                    + '<button type="button" data-act="openInvoiceByCode" data-act-args="' + encodeURIComponent(JSON.stringify([inv.invoice_code])) + '" class="px-3 py-1.5 rounded-xl bg-lilac-600 hover:bg-lilac-600 text-white text-[11px] font-extrabold shrink-0">Buka</button>'
                    + '</div>';
            }).join('');
    } catch (err) {
        if (resultBox) {
            const message = String(err?.message || 'Gagal mencari tagihan.');
            resultBox.classList.remove('hidden');
            resultBox.innerHTML = '<p class="text-xs text-rose-600 font-bold">' + escapeHtml(message) + '</p>';
        }
    } finally {
        if (btn) { btn.disabled = false; btn.textContent = 'Cari Tagihan'; }
    }
}

function openInvoiceByCode(code) {
    switchPage('billing');
    const input = document.getElementById('customer-invoice-code');
    if (input) input.value = code;
    lookupInvoiceByCode(code);
}

// ==================== FOTO PAKET & KABAR TELEGRAM ====================
function renderInvoiceExtras(inv) {
    const packBox = document.getElementById('inv-packing-photo');
    if (packBox) {
        const photo = safeHttpUrl(inv.packing_photo_url);
        if (photo) {
            packBox.classList.remove('hidden');
            const img = document.getElementById('inv-packing-photo-img');
            if (img) img.src = photo;
            const btn = document.getElementById('inv-packing-photo-view');
            if (btn) btn.onclick = () => openImageLightbox(photo, 'Foto paket ' + inv.invoice_code);
        } else {
            packBox.classList.add('hidden');
        }
    }

    const tgBox = document.getElementById('inv-telegram-box');
    if (!tgBox || !inv.invoice_code) return;

    const command = '/start ' + inv.invoice_code;
    tgBox.classList.remove('hidden');

    const codeEl = document.getElementById('inv-telegram-command');
    if (codeEl) codeEl.textContent = command;

    const linkEl = document.getElementById('inv-telegram-link');
    if (linkEl) linkEl.href = 'https://t.me/piciquw_track_bot?start=' + encodeURIComponent(inv.invoice_code);

    const copyBtn = document.getElementById('inv-telegram-copy');
    if (copyBtn) copyBtn.onclick = () => copyText(command, 'Perintah Telegram disalin, tempel di chat bot.');
}

async function uploadPackingPhoto(invoiceId, inputEl) {
    const file = inputEl?.files?.[0];
    if (!file || !sb || !state.user) return;

    const inv = (state.invoices || []).find(row => row.id === invoiceId);
    if (!inv) return;

    inputEl.disabled = true;
    showToast('Mengunggah foto paket...');

    try {
        warnIfPhotoHasGps(file);
        const blob = await compressImageToBlob(file, 1100, 0.8);
        const random = Array.from(crypto.getRandomValues(new Uint8Array(5)), b => b.toString(16).padStart(2, '0')).join('');
        const path = 'packing/' + inv.invoice_code + '-' + Date.now() + '-' + random + '.jpg';

        const { error: uploadErr } = await sb.storage
            .from(STORAGE_BUCKET)
            .upload(path, blob, { contentType: 'image/jpeg', cacheControl: '31536000', upsert: false });
        if (uploadErr) throw uploadErr;

        const { data: pub } = sb.storage.from(STORAGE_BUCKET).getPublicUrl(path);
        const url = pub?.publicUrl || '';

        const { error: updateErr } = await sb.rpc('admin_save_invoice', { p_id: invoiceId, p_data: { packing_photo_url: url } });
        if (updateErr) throw updateErr;

        inv.packing_photo_url = url;
        renderAdminInvoices();
        showToast('Foto paket tersimpan, customer bisa melihatnya.');
    } catch (err) {
        console.error(err);
        showToast(err?.message || 'Gagal mengunggah foto paket.', 'error');
    } finally {
        inputEl.disabled = false;
        inputEl.value = '';
    }
}

// ==================== KEBIJAKAN PEMBATALAN, REFUND & PENITIPAN ====================
// Isinya diatur admin dari Dashboard. Halaman QnA & Kontak menampilkannya sebagai accordion.
function getActivePolicies() {
    return (state.policies || []).filter(p =>
        p && p.is_active !== false && String(p.question || '').trim() && String(p.answer || '').trim()
    );
}

function renderHelpPolicies() {
    const list = document.getElementById('help-policy-list');
    const empty = document.getElementById('help-policy-empty');
    if (!list) return;

    const items = getActivePolicies();
    if (!items.length) {
        list.innerHTML = '';
        if (empty) empty.classList.remove('hidden');
        return;
    }
    if (empty) empty.classList.add('hidden');

    list.innerHTML = items.map((policy, index) =>
        '<details class="p-3.5 rounded-2xl bg-slate-50 border border-slate-200"' + (index === 0 ? ' open' : '') + '>'
        + '<summary class="text-xs sm:text-sm font-extrabold text-slate-800 cursor-pointer">' + escapeHtml(policy.question) + '</summary>'
        + '<p class="text-xs sm:text-sm text-slate-600 leading-relaxed mt-2 policy-answer">' + escapeHtml(policy.answer) + '</p>'
        + '</details>'
    ).join('');
}

function renderPolicyAdmin() {
    const list = document.getElementById('dash-policy-list');
    if (!list) return;

    // Jangan hapus ketikan admin saat data lain ter-refresh (realtime).
    if (document.activeElement && list.contains(document.activeElement)) return;

    if (!state.user) {
        list.innerHTML = '';
        return;
    }

    const items = state.policies || [];
    if (!items.length) {
        list.innerHTML = '<p class="text-[11px] text-slate-400 font-semibold py-2">Belum ada kebijakan. Tambahkan lewat form di bawah (atau jalankan setup.sql untuk mengisi contoh awal).</p>';
        return;
    }

    list.innerHTML = items.map(policy => {
        const id = Number(policy.id);
        return '<div class="p-3 rounded-2xl bg-slate-50 border border-slate-200 space-y-2">'
            + '<div class="flex items-center justify-between gap-2">'
            + '<span class="text-[10px] font-extrabold uppercase tracking-wider text-slate-400">Urutan ' + escapeHtml(String(policy.sort_order ?? 0)) + '</span>'
            + '<button type="button" data-act="deletePolicyItem" data-act-args="' + encodeURIComponent(JSON.stringify([id])) + '" class="text-[10px] font-extrabold text-rose-500 hover:text-rose-600 transition">Hapus</button>'
            + '</div>'
            + '<input type="text" id="policy-question-' + id + '" maxlength="120" value="' + escapeHtml(policy.question || '') + '" class="w-full px-3.5 py-2 rounded-xl bg-white border-2 border-slate-200 focus:border-lilac-500 outline-none text-xs font-bold text-slate-800">'
            + '<textarea id="policy-answer-' + id + '" rows="3" maxlength="800" class="w-full px-3.5 py-2 rounded-xl bg-white border-2 border-slate-200 focus:border-lilac-500 outline-none text-xs text-slate-700 leading-relaxed">' + escapeHtml(policy.answer || '') + '</textarea>'
            + '<div class="flex items-center justify-between gap-2">'
            + '<label class="flex items-center gap-2 text-[10px] font-bold text-slate-500"><input type="checkbox" id="policy-active-' + id + '" class="w-3.5 h-3.5 accent-lilac-500"' + (policy.is_active !== false ? ' checked' : '') + '> Tampilkan</label>'
            + '<button type="button" data-act="savePolicyItem" data-act-args="' + encodeURIComponent(JSON.stringify([id])) + '" class="px-3.5 py-2 rounded-xl bg-lilac-600 hover:bg-lilac-700 text-white text-[11px] font-extrabold transition">Simpan Perubahan</button>'
            + '</div>'
            + '</div>';
    }).join('');
}

async function savePolicyItem(id) {
    if (!sb || !state.user) return;

    const questionEl = document.getElementById('policy-question-' + id);
    const answerEl = document.getElementById('policy-answer-' + id);
    const activeEl = document.getElementById('policy-active-' + id);
    if (!questionEl || !answerEl) return;

    const question = questionEl.value.trim().slice(0, 120);
    const answer = answerEl.value.trim().slice(0, 800);
    if (!question || !answer) {
        showToast('Pertanyaan dan jawaban tidak boleh kosong.', 'error');
        return;
    }

    const payload = {
        question,
        answer,
        is_active: activeEl ? activeEl.checked : true,
        updated_at: new Date().toISOString()
    };

    const { error } = await sb.from('site_policies').update(payload).eq('id', id);
    if (error) {
        showToast(error.message || 'Gagal menyimpan kebijakan.', 'error');
        return;
    }

    const row = (state.policies || []).find(p => Number(p.id) === Number(id));
    if (row) Object.assign(row, payload);
    renderHelpPolicies();
    renderPolicyAdmin();
    showToast('Kebijakan diperbarui.');
}

async function addPolicyItem() {
    if (!sb || !state.user) return;

    const questionEl = document.getElementById('new-policy-question');
    const answerEl = document.getElementById('new-policy-answer');
    const question = (questionEl?.value || '').trim().slice(0, 120);
    const answer = (answerEl?.value || '').trim().slice(0, 800);
    if (!question || !answer) {
        showToast('Isi pertanyaan dan jawaban dulu.', 'error');
        return;
    }

    const sortOrder = (state.policies || []).reduce((max, p) => Math.max(max, Number(p.sort_order) || 0), 0) + 1;
    const { data, error } = await sb.from('site_policies').insert({ question, answer, sort_order: sortOrder }).select().single();
    if (error) {
        showToast(error.message || 'Gagal menambah kebijakan.', 'error');
        return;
    }

    state.policies = [...(state.policies || []), data];
    if (questionEl) questionEl.value = '';
    if (answerEl) answerEl.value = '';
    renderHelpPolicies();
    renderPolicyAdmin();
    showToast('Kebijakan baru ditambahkan.');
}

async function deletePolicyItem(id) {
    if (!sb || !state.user) return;
    if (!confirm('Hapus kebijakan ini?')) return;

    const { error } = await sb.from('site_policies').delete().eq('id', id);
    if (error) {
        showToast(error.message || 'Gagal menghapus kebijakan.', 'error');
        return;
    }

    state.policies = (state.policies || []).filter(p => Number(p.id) !== Number(id));
    renderHelpPolicies();
    renderPolicyAdmin();
    showToast('Kebijakan dihapus.');
}

// ==================== HAPUS AKUN (UU PDP) ====================
// Customer berhak menghapus akunnya sendiri. Fungsi RPC delete_my_account()
// hanya menghapus data milik pemanggil (lihat supabase/hapus-akun.sql).
function openDeleteAccountModal() {
    const input = document.getElementById('delete-account-confirm');
    if (input) input.value = '';
    openModal('delete-account-modal');
}

async function confirmDeleteAccount() {
    if (!sb || !state.customer) {
        showToast('Masuk ke akun customer dulu untuk menghapus akun.', 'error');
        return;
    }

    const input = document.getElementById('delete-account-confirm');
    if ((input?.value || '').trim().toUpperCase() !== 'HAPUS') {
        showToast('Ketik HAPUS dulu untuk melanjutkan.', 'error');
        return;
    }

    const { error } = await sb.rpc('delete_my_account');
    if (error) {
        showToast('Gagal menghapus akun: ' + (error.message || 'coba lagi nanti'), 'error');
        return;
    }

    try { localStorage.removeItem(HOME_SNAPSHOT_KEY); } catch (err) { /* mode privat */ }
    await sb.auth.signOut();
    state.customer = null;
    state.customerNotifications = [];
    renderAccountUI();
    renderCustomerNotifications();
    closeModal('delete-account-modal');
    showToast('Akunmu sudah dihapus. Terima kasih sudah berbelanja di PICIQUW.');
    switchPage('home');
}

// Foto dari kamera HP sering menyimpan lokasi GPS di EXIF. Semua gambar
// digambar ulang lewat canvas sebelum diunggah, jadi data itu tidak ikut terkirim.
// Fungsi ini hanya memberi tahu supaya customer tidak kaget.
async function warnIfPhotoHasGps(file) {
    try {
        const head = new Uint8Array(await file.slice(0, 64 * 1024).arrayBuffer());
        if (head[0] !== 0xFF || head[1] !== 0xD8) return;
        const text = new TextDecoder('latin1').decode(head);
        if (text.includes('GPS')) {
            showToast('Foto berisi data lokasi GPS. Data lokasi dihapus otomatis saat foto diunggah.');
        }
    } catch (err) {
        // File tidak terbaca: pesan error muncul saat kompresi.
    }
}

// PWA: cache aset statis supaya situs tetap terbuka saat sinyal jelek.
if ('serviceWorker' in navigator && location.protocol !== 'file:') {
    window.addEventListener('load', () => {
        navigator.serviceWorker.register('sw.js').catch(err => {
            console.warn('Service worker gagal didaftarkan:', err?.message || err);
        });
    });
}

// Halaman produk hasil generate (scripts/gen-product-pages.js) membuka
// index.html?produk=<id>. Tunggu data produk siap, lalu buka detailnya.
window.addEventListener('load', () => {
    const params = new URLSearchParams(window.location.search);

    // QR verifikasi tagihan: index.html?verify=PCQ-...
    const verifyCode = params.get('verify');
    if (verifyCode) openInvoiceVerification(verifyCode);

    const productId = params.get('produk');
    if (!productId) return;

    let tries = 0;
    const timer = setInterval(() => {
        tries += 1;
        if ((state.products || []).some(product => product.id === productId)) {
            clearInterval(timer);
            switchPage('market');
            openProductDetail(productId);
        } else if (tries > 24) {
            clearInterval(timer);
        }
    }, 250);
});

window.addEventListener('DOMContentLoaded', initApp);
