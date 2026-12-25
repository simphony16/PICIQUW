// Modul dashboard admin PICIQUW.
//
// Dipisah dari js/app.js supaya pengunjung biasa tidak ikut mengunduh kode
// dashboard, invoice, export, dan QnA admin. Dimuat oleh loadAdminModule()
// (js/app.js) setelah admin login, lalu fungsinya dipasang ke window.
(function () {
    // Email owner dibaca dari RPC admin_list(), bukan dari berkas publik.
    // Akun owner selalu admin penuh dan tidak boleh diubah atau dihapus admin lain.
    function isOwnerAdminEmail(email) {
        const owner = String(state.ownerEmail || '').trim().toLowerCase();
        return Boolean(owner) && String(email || '').trim().toLowerCase() === owner;
    }

    function isOwnerSession() {
        return Boolean(state.user && state.isOwner);
    }

    const ADMIN_MODULE_LABELS = {
        dashboard: 'Ringkasan',
        orders: 'Pesanan',
        products: 'Produk',
        po: 'Open PO',
        finance: 'Keuangan',
        broadcast: 'Broadcast',
        customers: 'Pelanggan',
        content: 'Konten',
        security: 'Keamanan'
    };
    const ADMIN_MODULE_KEYS = Object.keys(ADMIN_MODULE_LABELS);
    const ADMIN_ROLE_LABELS = {
        admin: 'Admin penuh',
        admin_girl: 'Admin Girl Group',
        admin_boy: 'Admin Boy Group',
        packer: 'Staf, hanya lihat'
    };

    function adminRoleLabel(role) {
        return ADMIN_ROLE_LABELS[role] || ADMIN_ROLE_LABELS.admin;
    }

    function adminRoleOptions(selected) {
        return Object.entries(ADMIN_ROLE_LABELS)
            .map(([value, label]) => `<option value="${value}"${selected === value ? ' selected' : ''}>${escapeHtml(label)}</option>`)
            .join('');
    }

    function adminModuleText(modules) {
        const list = Array.isArray(modules) ? modules : ADMIN_MODULE_KEYS;
        return list.map(key => ADMIN_MODULE_LABELS[key]).filter(Boolean).join(', ') || 'tanpa modul';
    }

    // ==================== KELOLA QnA (ADMIN) ====================
    function openQnaManager() {
        if (!state.user) return;
        renderQnaManager();
        openModal('qna-manager-modal');
    }

    function renderQnaManager() {
        const list = document.getElementById('qna-manager-list');
        if (!list) return;

        const categories = getQnaCategoryList();

        if (categories.length === 0) {
            list.innerHTML = '<p class="text-xs text-slate-400 font-medium text-center py-4">Belum ada kategori. Tambahkan kategori dulu di atas.</p>';
            return;
        }

        list.innerHTML = categories.map((category, categoryIndex) => {
            const items = state.qnaItems
                .filter(item => item.category_id === category.id)
                .sort((a, b) => (Number(a.display_order) || 0) - (Number(b.display_order) || 0));

            const itemRows = items.length === 0
                ? '<p class="text-[11px] text-slate-400 font-medium">Belum ada pertanyaan.</p>'
                : items.map((item, itemIndex) => `
                    <div class="flex items-center gap-1.5 p-2 rounded-xl bg-slate-50">
                        <div class="flex flex-col gap-0.5 shrink-0">
                            <button type="button" data-qna-item-move="up" data-qna-item-id="${escapeHtml(item.id)}" ${itemIndex === 0 ? 'disabled' : ''} class="w-5 h-5 rounded bg-white border border-slate-200 text-[9px] font-black text-slate-600 disabled:opacity-30">↑</button>
                            <button type="button" data-qna-item-move="down" data-qna-item-id="${escapeHtml(item.id)}" ${itemIndex === items.length - 1 ? 'disabled' : ''} class="w-5 h-5 rounded bg-white border border-slate-200 text-[9px] font-black text-slate-600 disabled:opacity-30">↓</button>
                        </div>
                        <p class="min-w-0 flex-1 text-[11px] font-bold text-slate-700 ${item.is_published ? '' : 'line-through opacity-60'}">${escapeHtml(item.question)}</p>
                        <button type="button" data-qna-item-edit="${escapeHtml(item.id)}" class="px-2 py-1 rounded-lg bg-white border border-slate-200 text-[10px] font-extrabold text-slate-600 shrink-0">Edit</button>
                        <button type="button" data-delete-type="qna_item" data-delete-id="${escapeHtml(item.id)}" data-delete-label="${escapeHtml(item.question)}" class="px-2 py-1 rounded-lg bg-rose-50 text-[10px] font-extrabold text-rose-600 shrink-0">Hapus</button>
                    </div>`).join('');

            return `
                <div class="p-3 rounded-2xl border-2 border-slate-200">
                    <div class="flex items-center gap-2 mb-2">
                        <div class="flex flex-col gap-1 shrink-0">
                            <button type="button" data-qna-cat-move="up" data-qna-cat-id="${escapeHtml(category.id)}" ${categoryIndex === 0 ? 'disabled' : ''} class="w-5 h-5 rounded bg-slate-100 text-[9px] font-black text-slate-600 disabled:opacity-30">↑</button>
                            <button type="button" data-qna-cat-move="down" data-qna-cat-id="${escapeHtml(category.id)}" ${categoryIndex === categories.length - 1 ? 'disabled' : ''} class="w-5 h-5 rounded bg-slate-100 text-[9px] font-black text-slate-600 disabled:opacity-30">↓</button>
                        </div>
                        <p class="min-w-0 flex-1 text-xs font-extrabold text-slate-800 truncate">${escapeHtml(category.name)}</p>
                        <span class="text-[10px] font-bold text-slate-400 shrink-0">${items.length} pertanyaan</span>
                        <button type="button" data-qna-cat-rename="${escapeHtml(category.id)}" class="px-2 py-1 rounded-lg bg-white border border-slate-200 text-[10px] font-extrabold text-slate-600 shrink-0">Ubah nama</button>
                        <button type="button" data-delete-type="qna_category" data-delete-id="${escapeHtml(category.id)}" data-delete-label="kategori ${escapeHtml(category.name)} beserta pertanyaannya" class="px-2 py-1 rounded-lg bg-rose-50 text-[10px] font-extrabold text-rose-600 shrink-0">Hapus</button>
                    </div>
                    <div class="space-y-1.5">${itemRows}</div>
                </div>`;
        }).join('');

        lucide.createIcons();
    }

    async function addQnaCategory() {
        if (!state.user || !sb) return;

        const input = document.getElementById('qna-new-category-input');
        const name = (input?.value || '').trim();
        if (!name) {
            showToast('Nama kategori wajib diisi.', 'error');
            return;
        }

        const nextOrder = getQnaCategoryList().reduce((max, category) => Math.max(max, Number(category.display_order) || 0), 0) + 1;
        const { error } = await sb.from('qna_categories').insert([{ name, display_order: nextOrder }]);

        if (error) {
            showToast(error.message?.toLowerCase().includes('duplicate') ? 'Kategori itu sudah ada.' : 'Gagal menambah kategori.', 'error');
            return;
        }

        if (input) input.value = '';
        await fetchAllData();
        renderQnaManager();
        renderQnaPills();
        renderQnaSection();
        showToast('Kategori ditambahkan.');
    }

    async function renameQnaCategory(categoryId) {
        if (!state.user || !sb) return;

        const category = getQnaCategoryList().find(row => row.id === categoryId);
        if (!category) return;

        const nextName = (prompt('Nama kategori baru:', category.name) || '').trim();
        if (!nextName || nextName === category.name) return;

        const { error } = await sb.from('qna_categories').update({ name: nextName }).eq('id', category.id);

        if (error) {
            showToast(error.message?.toLowerCase().includes('duplicate') ? 'Nama kategori itu sudah dipakai.' : 'Gagal mengganti nama kategori.', 'error');
            return;
        }

        await fetchAllData();
        renderQnaManager();
        renderQnaPills();
        renderQnaSection();
        showToast('Nama kategori diperbarui.');
    }

    // Menyisipkan tag format ke posisi kursor/teks yang diblok di kolom jawaban.
    function qnaWrapSelection(before, after, placeholder) {
        const input = document.getElementById('qna-item-answer-input');
        if (!input) return;

        const start = input.selectionStart ?? input.value.length;
        const end = input.selectionEnd ?? start;
        const selected = input.value.slice(start, end) || placeholder || '';

        input.setRangeText(before + selected + after, start, end, 'end');
        input.focus();
        input.setSelectionRange(start + before.length, start + before.length + selected.length);
    }

    function qnaInsertList() {
        const input = document.getElementById('qna-item-answer-input');
        if (!input) return;

        const start = input.selectionStart ?? input.value.length;
        const end = input.selectionEnd ?? start;
        const selected = input.value.slice(start, end).trim();
        const lines = (selected || 'Poin pertama\nPoin kedua')
            .split('\n')
            .map(line => line.trim())
            .filter(Boolean);

        const html = `<ul>${lines.map(line => `<li>${line}</li>`).join('')}</ul>`;

        input.setRangeText(html, start, end, 'end');
        input.focus();
        input.setSelectionRange(start + html.length, start + html.length);
    }

    function handleQnaFormat(tag) {
        if (tag === 'strong') return qnaWrapSelection('<strong>', '</strong>', 'teks tebal');
        if (tag === 'em') return qnaWrapSelection('<em>', '</em>', 'teks miring');
        if (tag === 'br') return qnaWrapSelection('<br>', '', '');
        if (tag === 'a') return qnaWrapSelection('<a href="https://">', '</a>', 'teks tautan');
        if (tag === 'ul') return qnaInsertList();
    }

    function openQnaItemEditor(itemId) {
        if (!state.user) return;

        const select = document.getElementById('qna-item-category-input');
        const categories = getQnaCategoryList();

        if (categories.length === 0) {
            showToast('Buat kategori QnA dulu.', 'error');
            return;
        }

        select.innerHTML = categories
            .map(category => `<option value="${escapeHtml(category.id)}">${escapeHtml(category.name)}</option>`)
            .join('');

        const item = itemId ? state.qnaItems.find(row => row.id === itemId) : null;

        document.getElementById('qna-item-heading').textContent = item ? 'Edit Pertanyaan' : 'Pertanyaan Baru';
        document.getElementById('qna-item-id-input').value = item ? item.id : '';
        select.value = item ? item.category_id : state.qnaCategory;
        document.getElementById('qna-item-question-input').value = item ? item.question : '';
        document.getElementById('qna-item-answer-input').value = item ? item.answer : '';
        document.getElementById('qna-item-published-input').checked = item ? Boolean(item.is_published) : true;

        openModal('qna-item-modal');
    }

    async function handleSaveQnaItem(e) {
        e.preventDefault();
        if (!state.user || !sb) return;

        const id = document.getElementById('qna-item-id-input').value;
        const saveBtn = document.getElementById('qna-item-save-btn');
        saveBtn.disabled = true;
        saveBtn.textContent = 'Menyimpan...';

        try {
            const categoryId = document.getElementById('qna-item-category-input').value;
            const payload = {
                category_id: categoryId,
                question: document.getElementById('qna-item-question-input').value.trim(),
                answer: document.getElementById('qna-item-answer-input').value.trim(),
                is_published: document.getElementById('qna-item-published-input').checked
            };

            if (!payload.question || !payload.answer) throw new Error('Pertanyaan dan jawaban wajib diisi.');

            if (id) {
                const { error } = await sb.from('qna_items').update(payload).eq('id', id);
                if (error) throw error;
            } else {
                const nextOrder = state.qnaItems
                    .filter(item => item.category_id === categoryId)
                    .reduce((max, item) => Math.max(max, Number(item.display_order) || 0), 0) + 1;

                const { error } = await sb.from('qna_items').insert([{ ...payload, display_order: nextOrder }]);
                if (error) throw error;
            }

            closeModal('qna-item-modal');
            await fetchAllData();
            renderQnaManager();
            renderQnaPills();
            renderQnaSection();
            showToast(id ? 'Pertanyaan diperbarui!' : 'Pertanyaan ditambahkan!');
        } catch (err) {
            console.error('Simpan QnA error:', err);
            showToast(err?.message || 'Gagal menyimpan pertanyaan.', 'error');
        } finally {
            saveBtn.disabled = false;
            saveBtn.textContent = 'Simpan';
        }
    }

    async function moveQnaCategory(categoryId, direction) {
        if (!state.user || !sb) return;

        const categories = getQnaCategoryList();
        const index = categories.findIndex(category => category.id === categoryId);
        const target = direction === 'up' ? index - 1 : index + 1;
        if (index < 0 || target < 0 || target >= categories.length) return;

        [categories[index], categories[target]] = [categories[target], categories[index]];

        const results = await Promise.all(categories.map((category, position) =>
            sb.from('qna_categories').update({ display_order: position + 1 }).eq('id', category.id)
        ));

        if (results.some(result => result.error)) {
            showToast('Gagal mengubah urutan kategori.', 'error');
            return;
        }

        await fetchAllData();
        renderQnaManager();
        renderQnaPills();
        renderQnaSection();
    }

    async function moveQnaItem(itemId, direction) {
        if (!state.user || !sb) return;

        const item = state.qnaItems.find(row => row.id === itemId);
        if (!item) return;

        const siblings = state.qnaItems
            .filter(row => row.category_id === item.category_id)
            .sort((a, b) => (Number(a.display_order) || 0) - (Number(b.display_order) || 0));

        const index = siblings.findIndex(row => row.id === itemId);
        const target = direction === 'up' ? index - 1 : index + 1;
        if (index < 0 || target < 0 || target >= siblings.length) return;

        [siblings[index], siblings[target]] = [siblings[target], siblings[index]];

        const results = await Promise.all(siblings.map((row, position) =>
            sb.from('qna_items').update({ display_order: position + 1 }).eq('id', row.id)
        ));

        if (results.some(result => result.error)) {
            showToast('Gagal mengubah urutan pertanyaan.', 'error');
            return;
        }

        await fetchAllData();
        renderQnaManager();
        renderQnaSection();
    }

    // ==================== REKAP BULANAN & GRAFIK OMZET ====================
    // Hitung 6 bulan terakhir dari data tagihan yang sudah dimuat admin.
    function formatCompactRupiah(value) {
        const number = Number(value) || 0;
        if (number >= 1000000000) return `Rp ${(number / 1000000000).toFixed(number % 1000000000 === 0 ? 0 : 1)}M`;
        if (number >= 1000000) return `Rp ${(number / 1000000).toFixed(number % 1000000 === 0 ? 0 : 1)}jt`;
        if (number >= 1000) return `Rp ${Math.round(number / 1000)}rb`;
        return formatRupiah(number);
    }

    // Ringkasan omzet dan pesanan dihitung database (RPC dashboard_summary),
    // sehingga angka tetap benar walau daftar tagihan di browser dibatasi.
    async function loadDashboardSummary() {
        if (!sb || !state.user) return false;
        state.dashboardLoading = true;
        try {
            const { data, error } = await sb.rpc('dashboard_summary');
            if (error) throw error;
            state.dashboardSummary = data || null;
            return Boolean(state.dashboardSummary);
        } catch (err) {
            console.warn('Ringkasan dashboard belum siap:', err?.message || err);
            state.dashboardSummary = null;
            return false;
        } finally {
            state.dashboardLoading = false;
        }
    }

    function getMonthlyReport() {
        const now = new Date();
        const months = [];

        for (let i = 5; i >= 0; i--) {
            const start = new Date(now.getFullYear(), now.getMonth() - i, 1);
            months.push({
                key: `${start.getFullYear()}-${start.getMonth()}`,
                label: start.toLocaleDateString('id-ID', { month: 'short' }),
                year: start.getFullYear(),
                omzet: 0,
                pesanan: 0,
                lunas: 0,
                customer: new Set()
            });
        }

        const index = new Map(months.map(month => [month.key, month]));

        // Kalau database sudah mengirim ringkasan, pakai angka itu.
        const summaryMonths = Array.isArray(state.dashboardSummary?.months) ? state.dashboardSummary.months : null;
        if (summaryMonths) {
            return months.map(month => {
                const row = summaryMonths.find(item => item.key === month.key);
                return row
                    ? {
                        ...month,
                        omzet: Number(row.omzet) || 0,
                        pesanan: Number(row.pesanan) || 0,
                        lunas: Number(row.lunas) || 0,
                        customer: new Set()
                    }
                    : month;
            });
        }

        (state.invoices || []).forEach(inv => {
            const created = new Date(inv.created_at || 0);
            if (Number.isNaN(created.getTime())) return;

            const orderBucket = index.get(`${created.getFullYear()}-${created.getMonth()}`);
            if (orderBucket) {
                orderBucket.pesanan += 1;
                if (inv.user_id) orderBucket.customer.add(inv.user_id);
            }

            if (inv.status !== 'Lunas') return;
            const paid = new Date(inv.paid_at_server || inv.lunas_at || inv.created_at || 0);
            if (Number.isNaN(paid.getTime())) return;
            const paidBucket = index.get(`${paid.getFullYear()}-${paid.getMonth()}`);
            if (!paidBucket) return;
            paidBucket.lunas += 1;
            paidBucket.omzet += calculateInvoicePenalty(inv).totalAmount;
        });

        return months;
    }

    function renderMonthlyReport() {
        const chart = document.getElementById('dash-monthly-chart');
        const table = document.getElementById('dash-monthly-table');
        if (!chart) return;

        const months = getMonthlyReport();
        const peak = Math.max(...months.map(month => month.omzet), 1);
        const totalOmzet = months.reduce((sum, month) => sum + month.omzet, 0);
        const totalPesanan = months.reduce((sum, month) => sum + month.pesanan, 0);

        const totalEl = document.getElementById('dash-monthly-total');
        if (totalEl) totalEl.textContent = formatRupiah(totalOmzet);
        const avgEl = document.getElementById('dash-monthly-avg');
        if (avgEl) avgEl.textContent = totalPesanan > 0 ? formatRupiah(Math.round(totalOmzet / totalPesanan)) : 'Rp 0';
        const countEl = document.getElementById('dash-monthly-orders');
        if (countEl) countEl.textContent = String(totalPesanan);

        chart.innerHTML = months.map(month => {
            const height = month.omzet > 0 ? Math.max(6, Math.round((month.omzet / peak) * 100)) : 2;
            const isCurrent = month.key === months[months.length - 1].key;
            return `
                <div class="flex-1 flex flex-col items-center justify-end gap-1.5 h-full" title="${escapeHtml(month.label)} ${month.year}: ${escapeHtml(formatRupiah(month.omzet))} dari ${month.lunas} tagihan lunas">
                    <span class="text-[9px] sm:text-[10px] font-extrabold text-slate-500 whitespace-nowrap">${month.omzet > 0 ? escapeHtml(formatCompactRupiah(month.omzet)) : ''}</span>
                    <div class="w-full rounded-t-xl ${isCurrent ? 'bg-gradient-to-t from-lilac-500 to-tosca-400' : 'bg-gradient-to-t from-lilac-300 to-tosca-200'}" data-height="${height}"></div>
                    <span class="text-[10px] font-extrabold ${isCurrent ? 'text-lilac-700' : 'text-slate-400'}">${escapeHtml(month.label)}</span>
                </div>`;
        }).join('');
        applyBarHeights(chart);

        if (table) {
            table.innerHTML = months.slice().reverse().map(month => `
                <tr class="border-b border-slate-100 last:border-0">
                    <td class="py-1.5 pr-2 font-bold text-slate-600 whitespace-nowrap">${escapeHtml(month.label)} ${month.year}</td>
                    <td class="py-1.5 px-2 font-extrabold text-tosca-700 text-right whitespace-nowrap">${escapeHtml(formatRupiah(month.omzet))}</td>
                    <td class="py-1.5 px-2 text-slate-500 text-right">${month.lunas}</td>
                    <td class="py-1.5 pl-2 text-slate-500 text-right">${month.pesanan}</td>
                </tr>`).join('');
        }
    }

    // ==================== PEMERIKSAAN KESIAPAN DATABASE ====================
    // Daftar ini mengikuti supabase/setup.sql. Kolom yang dicek adalah kolom yang
    // dipakai langsung oleh js/app.js, jadi kalau ada yang hilang ketahuan lebih awal.
    const DB_REQUIRED = [
        { table: 'admins',            columns: 'email' },
        { table: 'profiles',          columns: 'user_id, full_name, email' },
        { table: 'invoices',          columns: 'invoice_code, customer_name, amount, status, proof_path' },
        { table: 'products',          columns: 'name, price, stock, image_url, image_urls, origin_country, artist, group_type' },
        { table: 'product_variants',  columns: 'product_id, name, price, stock' },
        { table: 'restock_requests',  columns: 'product_id, contact, notified_at' },
        { table: 'stockpile_merges',  columns: 'invoice_codes, status' },
        { table: 'order_items',       columns: null },
        { table: 'batches',           columns: null },
        { table: 'country_settings',  columns: null },
        { table: 'payment_settings',  columns: null },
        { table: 'vouchers',          columns: null },
        { table: 'reviews',           columns: null },
        { table: 'qna_categories',    columns: null },
        { table: 'qna_items',         columns: null },
        { table: 'market_sections',   columns: null },
        { table: 'audit_log',         columns: null },
        { table: 'refunds',           columns: 'invoice_code, amount, status' },
        { table: 'cashflow_entries',  columns: 'group_type, entry_date, kind, amount' },
        { table: 'broadcast_campaigns', columns: 'title, channels, status' },
        { table: 'push_subscriptions', columns: 'endpoint, p256dh, auth' }
    ];

    async function checkDatabaseReadiness(options = {}) {
        if (!sb) return;
        state.dbCheckRunning = true;
        renderDbReadiness();

        const checks = [];
        for (const item of DB_REQUIRED) {
            const columns = item.columns || '*';
            // Query biasa (bukan head/count): HEAD ke tabel yang belum ada tetap dijawab 200.
            const { error } = await sb.from(item.table).select(columns).limit(1);
            if (!error) {
                checks.push({ category: 'Tabel & kolom', name: item.table, ok: true, detail: 'Tabel dan kolom tersedia.', fix: '' });
                continue;
            }

            const message = error.message || '';
            if (/permission denied|row-level security/i.test(message)) {
                checks.push({ category: 'Tabel & kolom', name: item.table, ok: null, detail: 'Perlu sesi admin untuk diperiksa.', fix: '' });
                continue;
            }

            const missingTable = /could not find the table|does not exist|schema cache/i.test(message) && !/column/i.test(message);
            checks.push({
                category: 'Tabel & kolom',
                name: item.table,
                ok: false,
                detail: missingTable
                    ? 'Tabel belum ada di database.'
                    : /column/i.test(message)
                        ? `Kolom belum ada (${columns === '*' ? '?' : columns}).`
                        : message.slice(0, 120),
                fix: missingTable || /column/i.test(message)
                    ? 'Jalankan supabase/setup.sql lalu migrasi fitur terkait.'
                    : ''
            });
        }

        try {
            const { data, error } = await sb.rpc('admin_health_check');
            if (error) {
                const missing = /could not find|does not exist|schema cache/i.test(error.message || '');
                checks.push({
                    category: 'Sistem',
                    name: 'Pemeriksaan fungsi, trigger, dan RLS',
                    ok: false,
                    detail: missing
                        ? 'RPC admin_health_check belum ada di database.'
                        : ('Gagal memeriksa: ' + (error.message || 'coba lagi.')).slice(0, 200),
                    fix: 'Jalankan supabase/kesehatan-keamanan-admin.sql di SQL Editor Supabase.'
                });
            } else {
                (Array.isArray(data) ? data : []).forEach(row => checks.push({
                    category: row.category || 'Sistem',
                    name: row.name || '-',
                    ok: row.ok === true,
                    detail: row.detail || '',
                    fix: row.fix || ''
                }));
            }
        } catch (err) {
            checks.push({
                category: 'Sistem',
                name: 'Pemeriksaan fungsi, trigger, dan RLS',
                ok: false,
                detail: (err?.message || 'Tidak bisa menjalankan pemeriksaan.').slice(0, 200),
                fix: 'Jalankan supabase/kesehatan-keamanan-admin.sql di SQL Editor Supabase.'
            });
        }

        state.dbCheck = { checks, checkedAt: new Date().toISOString() };
        state.dbCheckRunning = false;
        renderDbReadiness();

        if (!options.silent) {
            const broken = checks.filter(row => row.ok === false).length;
            showToast(broken === 0
                ? 'Semua pemeriksaan lolos: database, fungsi, trigger, dan RLS siap.'
                : `${broken} masalah ditemukan. Lihat daftar di kartu Kesehatan Sistem & Keamanan.`,
                broken === 0 ? 'success' : 'error');
        }
    }

    function renderDbReadiness() {
        const box = document.getElementById('db-check-result');
        const badge = document.getElementById('db-check-badge');
        const button = document.getElementById('db-check-button');
        if (!box) return;

        if (button) {
            button.disabled = Boolean(state.dbCheckRunning);
            button.textContent = state.dbCheckRunning ? 'Memeriksa...' : 'Periksa Database';
        }

        if (!state.dbCheck) {
            if (badge) {
                badge.textContent = state.dbCheckRunning ? 'Memeriksa...' : 'Belum diperiksa';
                badge.className = 'px-3 py-1 rounded-full bg-slate-100 text-slate-500 border border-slate-200 text-[11px] font-extrabold shrink-0';
            }
            box.innerHTML = '<p class="text-xs text-slate-400 font-medium">Klik "Periksa Database" untuk memeriksa tabel, kolom, versi fungsi, trigger, dan RLS di Supabase.</p>';
            return;
        }

        const checks = Array.isArray(state.dbCheck.checks) ? state.dbCheck.checks : [];
        const broken = checks.filter(row => row.ok === false);
        const skipped = checks.filter(row => row.ok === null);
        const passed = checks.filter(row => row.ok === true);
        const ok = broken.length === 0 && checks.length > 0;

        if (badge) {
            badge.textContent = ok ? 'Aman' : `${broken.length} perlu diperbaiki`;
            badge.className = ok
                ? 'px-3 py-1 rounded-full bg-tosca-100 text-tosca-700 border border-tosca-200 text-[11px] font-extrabold shrink-0'
                : 'px-3 py-1 rounded-full bg-rose-100 text-rose-700 border border-rose-200 text-[11px] font-extrabold shrink-0';
        }

        const categoryOrder = ['Sistem', 'Fungsi', 'Trigger', 'RLS', 'Tabel & kolom'];
        const categories = [...new Set(checks.map(row => row.category))]
            .sort((a, b) => {
                const ia = categoryOrder.indexOf(a);
                const ib = categoryOrder.indexOf(b);
                return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib);
            });

        const statusBadge = (row) => {
            if (row.ok === true) return '<span class="px-2 py-0.5 rounded-lg bg-tosca-50 border border-tosca-200 text-[10px] font-extrabold text-tosca-700">Lolos</span>';
            if (row.ok === null) return '<span class="px-2 py-0.5 rounded-lg bg-amber-50 border border-amber-200 text-[10px] font-extrabold text-amber-700">Lewat</span>';
            return '<span class="px-2 py-0.5 rounded-lg bg-rose-50 border border-rose-200 text-[10px] font-extrabold text-rose-700">Gagal</span>';
        };

        const summary = ok
            ? `<p class="text-xs font-bold text-tosca-700">${passed.length} pemeriksaan lolos${skipped.length > 0 ? `, ${skipped.length} dilewati` : ''}. Diperiksa ${escapeHtml(formatTimestampOrRaw(state.dbCheck.checkedAt))}.</p>`
            : `<p class="text-xs font-semibold text-rose-700">${broken.length} masalah ditemukan dari ${checks.length} pemeriksaan${skipped.length > 0 ? `, ${skipped.length} dilewati` : ''}. Diperiksa ${escapeHtml(formatTimestampOrRaw(state.dbCheck.checkedAt))}.</p>`;

        const brokenHtml = broken.length === 0 ? '' : `
            <div class="space-y-2">${broken.map(row => `
                <div class="p-3 rounded-2xl border border-rose-200 bg-rose-50 space-y-1">
                    <div class="flex flex-wrap items-center gap-1.5">
                        <span class="px-2 py-0.5 rounded-lg bg-white border border-rose-200 text-[10px] font-extrabold text-rose-700">${escapeHtml(row.category || 'Sistem')}</span>
                        <p class="text-xs font-extrabold text-rose-800 break-words">${escapeHtml(row.name || '-')}</p>
                    </div>
                    ${row.detail ? `<p class="text-[11px] font-semibold text-rose-700 break-words">${escapeHtml(row.detail)}</p>` : ''}
                    ${row.fix ? `<p class="text-[10px] font-semibold text-slate-600 break-words">Perbaikan: ${escapeHtml(row.fix)}</p>` : ''}
                </div>`).join('')}
            </div>`;

        const detailsHtml = categories.map(category => {
            const rows = checks.filter(row => row.category === category);
            const bad = rows.filter(row => row.ok === false).length;
            return `
                <details class="rounded-2xl border border-slate-200 bg-slate-50 p-3">
                    <summary class="text-[11px] font-extrabold text-slate-700 cursor-pointer">${escapeHtml(category)} (${rows.length - bad}/${rows.length} lolos)</summary>
                    <div class="mt-2 space-y-1.5">${rows.map(row => `
                        <div class="flex items-start gap-2 p-2 rounded-xl bg-white border border-slate-200">
                            <div class="shrink-0">${statusBadge(row)}</div>
                            <div class="min-w-0 flex-1">
                                <p class="text-[11px] font-extrabold text-slate-700 break-words">${escapeHtml(row.name || '-')}</p>
                                ${row.detail ? `<p class="text-[10px] font-semibold text-slate-500 break-words">${escapeHtml(row.detail)}</p>` : ''}
                                ${row.fix ? `<p class="text-[10px] font-semibold text-slate-500 break-words">Perbaikan: ${escapeHtml(row.fix)}</p>` : ''}
                            </div>
                        </div>`).join('')}
                    </div>
                </details>`;
        }).join('');

        box.innerHTML = `<div class="space-y-2">${summary}${brokenHtml}${detailsHtml}</div>`;
    }

    // ==================== DASHBOARD ADMIN ====================
    // ==================== PANEL TAMBAHAN DASHBOARD ====================
    // Isinya: status bot, rekap PO, laba 30 hari, catatan aktivitas, dan peran admin.
    async function loadDashExtra(force) {
        if (!sb) return null;
        if (state.dashExtra && !force) return state.dashExtra;
        if (state.dashExtraLoading) return state.dashExtra || null;
        state.dashExtraLoading = true;

        const safe = (promise) => promise.then(res => (res && !res.error ? res.data : [])).catch(() => []);

        const [bot, audit, admins, sessions, slots] = await Promise.all([
            safe(sb.from('bot_status').select('last_seen,note').eq('id', 'bot').limit(1)),
            safe(sb.from('audit_log').select('actor_email,table_name,action,summary,category,severity,created_at').order('created_at', { ascending: false }).limit(15)),
            safe(sb.rpc('admin_list')),
            safe(sb.from('po_sessions').select('id,title,artist,quota_total,closes_at,status').order('closes_at', { ascending: true }).limit(10)),
            safe(sb.from('po_slots').select('session_id,status,invoice_code'))
        ]);

        const adminRows = Array.isArray(admins) ? admins : [];
        state.dashExtra = { bot, audit, admins: adminRows, sessions, slots };
        state.dashExtraLoading = false;

        // Peran dan status owner dibaca dari database, untuk menyembunyikan tombol tulis.
        const myEmail = String(state.user?.email || '').toLowerCase();
        const mine = adminRows.find(row => String(row.email || '').toLowerCase() === myEmail);
        if (mine) state.adminRole = mine.role || 'admin';
        state.isOwner = Boolean(mine?.is_owner);
        state.adminModules = Array.isArray(mine?.modules) ? mine.modules : null;
        state.ownerEmail = String(adminRows.find(row => row.is_owner)?.email || '').toLowerCase();
        if (typeof applyAdminModuleVisibility === 'function') applyAdminModuleVisibility();

        return state.dashExtra;
    }

    function relativeTime(value) {
        if (!value) return 'belum pernah';
        const diff = Date.now() - new Date(value).getTime();
        if (!Number.isFinite(diff)) return 'belum pernah';
        const menit = Math.floor(diff / 60000);
        if (menit < 1) return 'beberapa detik lalu';
        if (menit < 60) return `${menit} menit lalu`;
        const jam = Math.floor(menit / 60);
        if (jam < 24) return `${jam} jam lalu`;
        return `${Math.floor(jam / 24)} hari lalu`;
    }

    async function renderDashExtra(force) {
        const box = document.getElementById('dash-extra');
        if (!box || !state.user) return;

        const data = await loadDashExtra(force);
        if (!data) return;

        const card = (title, body, note, module) => {
            if (module && typeof adminCan === 'function' && !adminCan(module)) return '';
            return `
            <section class="rounded-2xl border border-slate-200 bg-white p-4 space-y-2">
                <div class="flex flex-wrap items-center justify-between gap-2">
                    <h3 class="text-xs font-extrabold uppercase tracking-wider text-slate-500">${escapeHtml(title)}</h3>
                    ${note ? `<span class="text-[10px] font-bold text-slate-400">${escapeHtml(note)}</span>` : ''}
                </div>
                ${body}
            </section>`;
        };

        // 1. Status bot
        const bot = (data.bot || [])[0];
        const botSeen = bot?.last_seen ? new Date(bot.last_seen).getTime() : 0;
        const botMenit = botSeen ? Math.floor((Date.now() - botSeen) / 60000) : Infinity;
        const botHidup = botMenit <= 5;
        const botBody = `
            <p class="text-xs font-extrabold ${botHidup ? 'text-tosca-700' : 'text-rose-600'}">
                ${botHidup ? 'Bot hidup' : 'Bot mati atau tidak terhubung'}
            </p>
            <p class="text-[11px] font-semibold text-slate-500">Terakhir aktif: ${escapeHtml(relativeTime(bot?.last_seen))}</p>
            <button type="button" data-act="refreshDashExtra" data-act-args="%5B%5D" class="px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 text-[10px] font-extrabold text-slate-600">Muat ulang</button>`;

        // 2. Rekap PO: peserta belum bayar DP dan slot kosong
        const invoiceByCode = new Map((state.invoices || []).map(inv => [inv.invoice_code, inv]));
        const poSessions = (data.sessions || []).filter(row => (row.status || '') !== 'closed').slice(0, 5);
        const poBody = poSessions.length === 0
            ? '<p class="text-[11px] font-semibold text-slate-400">Belum ada sesi PO aktif.</p>'
            : poSessions.map(session => {
                const rows = (data.slots || []).filter(slot => slot.session_id === session.id);
                const kosong = rows.filter(slot => (slot.status || 'available') === 'available').length;
                const terisi = rows.filter(slot => (slot.status || 'available') === 'booked');
                const belumDp = terisi.filter(slot => {
                    const inv = slot.invoice_code ? invoiceByCode.get(slot.invoice_code) : null;
                    return !inv || inv.status !== 'Lunas';
                });
                return `
                    <div class="p-2 rounded-xl bg-slate-50 space-y-0.5">
                        <p class="text-[11px] font-extrabold text-slate-700">${escapeHtml(session.title)}${session.artist ? ` · ${escapeHtml(session.artist)}` : ''}</p>
                        <p class="text-[11px] font-semibold text-slate-500">Slot kosong: <b>${kosong}</b> · Terisi: <b>${rows.length - kosong}</b> · Belum bayar DP: <b>${belumDp.length}</b></p>
                        ${belumDp.length > 0 ? `<p class="text-[10px] font-semibold text-amber-700 break-words">Belum DP: ${belumDp.map(slot => escapeHtml(slot.invoice_code || 'tanpa kode')).join(', ')}</p>` : ''}
                    </div>`;
            }).join('');

        // 3. Laba 30 hari terakhir
        const batas = Date.now() - 30 * 24 * 60 * 60 * 1000;
        const lunas30 = (state.invoices || []).filter(inv => {
            if (inv.status !== 'Lunas') return false;
            const stamp = inv.paid_at_server || inv.lunas_at;
            const time = stamp ? new Date(stamp).getTime() : 0;
            return Number.isFinite(time) && time >= batas;
        });
        const omzet = lunas30.reduce((sum, inv) => sum + (Number(inv.amount) || 0), 0);
        const modal = lunas30.reduce((sum, inv) => sum + (Number(inv.cost_amount) || 0), 0);
        const laba = omzet - modal;
        const tanpaModal = lunas30.filter(inv => !(Number(inv.cost_amount) > 0)).length;
        const labaBody = `
            <p class="text-[11px] font-semibold text-slate-500">${lunas30.length} tagihan lunas, 30 hari terakhir</p>
            <div class="grid grid-cols-3 gap-2 text-center">
                <div class="rounded-xl bg-slate-50 p-2"><p class="text-[10px] font-bold text-slate-400">Omzet</p><p class="text-[11px] font-extrabold text-slate-800">${formatRupiah(omzet)}</p></div>
                <div class="rounded-xl bg-slate-50 p-2"><p class="text-[10px] font-bold text-slate-400">Modal</p><p class="text-[11px] font-extrabold text-slate-800">${formatRupiah(modal)}</p></div>
                <div class="rounded-xl bg-slate-50 p-2"><p class="text-[10px] font-bold text-slate-400">Laba</p><p class="text-[11px] font-extrabold ${laba >= 0 ? 'text-tosca-700' : 'text-rose-600'}">${formatRupiah(laba)}</p></div>
            </div>
            ${tanpaModal > 0 ? `<p class="text-[10px] font-semibold text-amber-700">${tanpaModal} tagihan belum diisi modal, jadi laba bisa terlihat lebih besar.</p>` : ''}`;

        // 4. Catatan aktivitas
        // Daftarnya dilipat supaya dashboard tidak jadi terlalu panjang.
        const auditRows = data.audit || [];
        const auditBody = auditRows.length === 0
            ? '<p class="text-[11px] font-semibold text-slate-400">Belum ada catatan aktivitas.</p>'
            : `<details class="audit-toggle">
                <summary>
                    <span>Lihat ${auditRows.length} catatan terbaru</span>
                    <i data-lucide="chevron-down" class="audit-chevron w-4 h-4"></i>
                </summary>
                <div class="audit-list">
                    ${auditRows.map(row => `
                <div class="p-2 rounded-xl bg-slate-50">
                    <p class="text-[11px] font-extrabold text-slate-700">${escapeHtml(row.action || '-')} · ${escapeHtml(row.table_name || '-')}${row.severity === 'critical' ? ' · Kritis' : (row.severity === 'warning' ? ' · Perhatian' : '')}</p>
                    <p class="text-[10px] font-semibold text-slate-500 break-words">${escapeHtml(row.summary || '')}</p>
                    <p class="text-[10px] text-slate-400">${escapeHtml(row.actor_email || '-')} · ${escapeHtml(formatTimestampOrRaw(row.created_at))}</p>
                </div>`).join('')}
                </div>
            </details>`;

        // 5. Peran admin
        const admins = data.admins || [];
        const ownerSession = isOwnerSession();
        const adminBody = admins.length === 0
            ? '<p class="text-[11px] font-semibold text-slate-400">Daftar admin belum bisa dibaca.</p>'
            : admins.map(row => {
                const owner = Boolean(row.is_owner);
                const roleLabel = adminRoleLabel(row.role);
                const rowModules = Array.isArray(row.modules) ? row.modules : ADMIN_MODULE_KEYS;
                const activeModules = rowModules.filter(key => ADMIN_MODULE_LABELS[key]);
                const moduleDetails = !owner && ownerSession
                    ? `<details class="w-full">
                        <summary class="text-[10px] font-extrabold text-slate-500 cursor-pointer">Modul akses (${activeModules.length}/${ADMIN_MODULE_KEYS.length})</summary>
                        <div class="grid grid-cols-2 sm:grid-cols-3 gap-1.5 mt-1.5">${ADMIN_MODULE_KEYS.map(key => `
                            <label class="flex items-center gap-1.5 text-[10px] font-bold text-slate-600">
                                <input type="checkbox" data-admin-module-check value="${key}" data-admin-email="${escapeHtml(row.email)}" ${activeModules.includes(key) ? 'checked' : ''} class="w-3.5 h-3.5 accent-orange-500">
                                ${escapeHtml(ADMIN_MODULE_LABELS[key])}
                            </label>`).join('')}
                        </div>
                    </details>`
                    : (!owner ? `<p class="text-[10px] font-semibold text-slate-400">${escapeHtml(roleLabel)} · ${activeModules.length} modul</p>` : '');
                return `
                <div class="p-2 rounded-xl bg-slate-50 space-y-1.5">
                    <div class="flex flex-wrap items-center justify-between gap-2">
                        <span class="text-[11px] font-extrabold text-slate-700 break-all min-w-0 flex-1">${escapeHtml(row.email)}</span>
                        ${owner
                            ? '<span class="px-2 py-1 rounded-lg bg-purple-50 border border-purple-200 text-[10px] font-extrabold text-purple-700">Admin penuh · owner · semua modul</span>'
                            : ownerSession
                                ? `<div class="flex items-center gap-1.5">
                        <select data-role-email="${escapeHtml(row.email)}" class="px-2 py-1 rounded-lg border border-slate-200 bg-white text-[10px] font-bold text-slate-700">
                            ${adminRoleOptions(row.role || 'admin')}
                        </select>
                        <button type="button" data-act="removeAdminEmail" data-act-args="${encodeURIComponent(JSON.stringify([(row.email)]))}" class="px-2 py-1 rounded-lg bg-rose-50 border border-rose-200 text-[10px] font-extrabold text-rose-600">Hapus</button>
                    </div>`
                                : `<span class="px-2 py-1 rounded-lg bg-slate-100 border border-slate-200 text-[10px] font-extrabold text-slate-500">${escapeHtml(roleLabel)}</span>`}
                    </div>
                    ${moduleDetails}
                </div>`;
            }).join('');

        box.innerHTML = card('Status bot Telegram', botBody, 'hidup kalau aktif dalam 5 menit', 'dashboard')
            + card('Rekap PO', poBody, '', 'po')
            + card('Laba 30 hari', labaBody, '', 'finance')
            + card('Catatan aktivitas', auditBody, auditRows.length > 0 ? 'klik untuk buka' : '', 'security')
            + card('Peran admin', adminBody + `<p class="text-[10px] font-semibold text-slate-400">${ownerSession ? 'Hanya owner yang bisa menambah, mengubah peran, modul, atau menghapus admin. Admin baru menerima undangan email untuk membuat password.' : 'Hanya owner yang bisa menambah, mengubah peran, modul, atau menghapus admin.'}</p>`, 'security');

        if (window.lucide) lucide.createIcons();
    }

    async function refreshDashExtra() {
        await renderDashExtra(true);
    }

    // Peran dan modul admin diubah langsung dari daftar, tanpa tombol simpan.
    document.addEventListener('change', (event) => {
        const check = event.target && event.target.closest ? event.target.closest('[data-admin-module-check]') : null;
        if (check) {
            const email = check.dataset.adminEmail || '';
            const modules = Array.from(document.querySelectorAll('[data-admin-module-check]'))
                .filter(el => el.dataset.adminEmail === email && el.checked)
                .map(el => el.value);
            updateAdminModules(email, modules);
            return;
        }
        const select = event.target && event.target.closest ? event.target.closest('[data-role-email]') : null;
        if (!select) return;
        updateAdminRole(select.dataset.roleEmail, select.value);
    });

    async function updateAdminModules(email, modules) {
        if (!sb || !email) return;
        if (!isOwnerSession()) {
            showToast('Hanya owner yang bisa mengubah modul admin.', 'error');
            await renderDashExtra(true);
            return;
        }
        if (isOwnerAdminEmail(email)) {
            showToast('Akun owner selalu punya semua modul.', 'error');
            await renderDashExtra(true);
            return;
        }
        const clean = (modules || []).filter(module => ADMIN_MODULE_KEYS.includes(module));
        const { error } = await sb.from('admins').update({ modules: clean }).eq('email', email);
        if (error) {
            if (typeof reportDeniedAccess === 'function') reportDeniedAccess('Ubah modul admin', error);
            showToast(/modules|column/i.test(error.message || '')
                ? 'Kolom modul belum ada. Jalankan supabase/kesehatan-keamanan-admin.sql dulu.'
                : 'Gagal mengubah modul admin.', 'error');
            state.dashExtra = null;
            await renderDashExtra(true);
            return;
        }
        state.dashExtra = null;
        await renderDashExtra(true);
        showToast('Modul akses admin diperbarui.');
    }

    async function updateAdminRole(email, role) {
        if (!sb || !email) return;
        if (!isOwnerSession()) {
            showToast('Hanya owner yang bisa mengubah peran admin.', 'error');
            await renderDashExtra(true);
            return;
        }
        if (isOwnerAdminEmail(email)) {
            showToast('Akun owner harus tetap admin penuh.', 'error');
            state.dashExtra = null;
            await renderDashExtra(true);
            return;
        }
        const next = ['packer', 'admin_girl', 'admin_boy'].includes(role) ? role : 'admin';
        const { error } = await sb.from('admins').update({ role: next }).eq('email', email);
        if (error) {
            if (typeof reportDeniedAccess === 'function') reportDeniedAccess('Ubah peran admin', error);
            showToast(/admins_role_valid|role|check constraint/i.test(error.message || '')
                ? 'Peran admin ini belum didukung database. Jalankan supabase/integrasi-tagihan-marketplace-cashflow-admin-girl.sql dulu.'
                : 'Gagal mengubah peran admin.', 'error');
            state.dashExtra = null;
            await renderDashExtra(true);
            return;
        }
        state.dashExtra = null;
        await renderDashExtra(true);
        showToast(next === 'packer'
            ? 'Akun itu kini hanya bisa melihat.'
            : (next === 'admin' ? 'Akun itu kini admin penuh.' : `Akun itu kini ${adminRoleLabel(next)}.`));
    }

    function renderDashboard() {
        if (!state.user) return;
        if (typeof applyAdminModuleVisibility === 'function') applyAdminModuleVisibility();

        // Minta ringkasan ke database sekali, lalu gambar ulang dashboard.
        if (!state.dashboardSummary && !state.dashboardLoading) {
            loadDashboardSummary().then(found => { if (found) renderDashboard(); });
        }

        const now = new Date();
        const sameMonth = (value) => {
            if (!value) return false;
            const date = new Date(value);
            return !Number.isNaN(date.getTime())
                && date.getMonth() === now.getMonth()
                && date.getFullYear() === now.getFullYear();
        };

        const summary = state.dashboardSummary;

        const revenue = summary
            ? Number(summary.revenue_month) || 0
            : state.invoices
                .filter(inv => inv.status === 'Lunas' && sameMonth(inv.paid_at_server || inv.lunas_at || inv.created_at))
                .reduce((sum, inv) => sum + calculateInvoicePenalty(inv).totalAmount, 0);

        const ordersThisMonth = summary
            ? Number(summary.orders_month) || 0
            : state.invoices
                .filter(inv => (inv.batch_info || '') === 'Marketplace' && sameMonth(inv.created_at))
                .length;

        const setText = (id, value) => {
            const el = document.getElementById(id);
            if (!el) return;
            el.textContent = value;
        };

        setText('dash-revenue', formatRupiah(revenue));
        setText('dash-orders', String(ordersThisMonth));
        setText('dash-pending', String(summary
            ? Number(summary.pending) || 0
            : state.invoices.filter(inv => inv.status === 'Menunggu Verifikasi').length));
        setText('dash-lowstock', String(summary
            ? Number(summary.lowstock) || 0
            : state.products.filter(p => p.is_active !== false && (Number(p.stock) || 0) < 3).length));

        renderMonthlyReport();
        renderProfitReport();
        renderProofQueue();
        renderDbReadiness();
        initPushUi();
        renderDashExtra();
        renderTaskCenter();
        renderAnalytics();
        renderSupportTickets();
        renderAiLogs();
        renderOpsCenter();
        renderPackingQueue();
        renderBroadcasts();
        renderRefunds();

        // Cek kesiapan database sekali per sesi admin, supaya tabel yang belum dibuat
        // langsung kelihatan di Dashboard (bukan baru ketahuan saat ada error).
        if (adminCan('security') && !state.dbCheck && !state.dbCheckRunning) checkDatabaseReadiness({ silent: true });

        // Produk terlaris (data sold_count dari pesanan marketplace)
        const topEl = document.getElementById('dash-top-products');
        if (topEl) {
            const top = Array.isArray(summary?.top_products) && summary.top_products.length > 0
                ? summary.top_products
                : [...state.products]
                    .sort((a, b) => (Number(b.sold_count) || 0) - (Number(a.sold_count) || 0))
                    .slice(0, 5);

            topEl.innerHTML = top.length === 0
                ? '<p class="text-xs text-slate-400 font-medium">Belum ada produk.</p>'
                : top.map(p => `
                    <div class="flex items-center justify-between gap-2 p-2 rounded-xl bg-slate-50">
                        <span class="min-w-0 flex-1 text-xs font-bold text-slate-700 truncate">${escapeHtml(p.name)}</span>
                        <span class="text-[11px] font-extrabold text-orange-600 shrink-0">${Number(p.sold_count) || 0} terjual</span>
                        <span class="text-[11px] font-bold text-slate-400 shrink-0">stok ${Number(p.stock) || 0}</span>
                    </div>`).join('');
        }

        // Permintaan restock
        const restockEl = document.getElementById('dash-restock-list');
        if (restockEl) {
            const requests = state.restockRequests || [];

            // Rekap singkat: berapa orang menunggu tiap produk dan berapa yang
            // belum dikabari. Daftar rinci tetap tampil di bawahnya.
            const perProduct = new Map();
            for (const row of requests) {
                const name = row.products?.name || 'Produk terhapus';
                const entry = perProduct.get(name) || { total: 0, pending: 0 };
                entry.total += 1;
                if (!row.notified_at) entry.pending += 1;
                perProduct.set(name, entry);
            }
            const pendingTotal = requests.filter(row => !row.notified_at).length;
            // Satu tombol untuk menyalin semua kontak yang belum dikabari, supaya
            // admin bisa blast sekali tempel.
            const pendingContacts = [...new Set(requests.filter(row => !row.notified_at).map(row => String(row.contact || '').trim()).filter(Boolean))];
            const recap = requests.length === 0 ? '' : `
                <div class="p-2.5 rounded-xl bg-orange-50 border border-orange-100 space-y-1">
                    <div class="flex flex-wrap items-center justify-between gap-1.5">
                        <p class="text-[11px] font-extrabold text-orange-700">${requests.length} permintaan restock, ${pendingTotal} belum dikabari</p>
                        ${pendingContacts.length > 0 ? `<button type="button" data-copy="${escapeHtml(pendingContacts.join('\n'))}" data-copy-msg="${pendingContacts.length} kontak disalin." class="px-2 py-1 rounded-lg bg-white border border-orange-200 text-[10px] font-extrabold text-orange-700">Salin ${pendingContacts.length} kontak</button>` : ''}
                    </div>
                    ${[...perProduct.entries()]
                        .sort((a, b) => b[1].pending - a[1].pending)
                        .slice(0, 5)
                        .map(([name, entry]) => `<p class="text-[11px] font-semibold text-orange-700">${escapeHtml(name)}: ${entry.pending} menunggu dari ${entry.total} permintaan</p>`)
                        .join('')}
                </div>`;

            const orderedRequests = requests.slice().sort((a, b) => Number(Boolean(a.notified_at)) - Number(Boolean(b.notified_at)));
            restockEl.innerHTML = requests.length === 0
                ? '<p class="text-xs text-slate-400 font-medium">Belum ada permintaan.</p>'
                : recap + orderedRequests.slice(0, 6).map(row => {
                    const productName = row.products?.name || 'Produk terhapus';
                    return `
                        <div class="flex items-center justify-between gap-2 p-2 rounded-xl bg-slate-50"${row.notified_at ? '' : ' data-restock-pending="1"'}>
                            <div class="min-w-0 flex-1">
                                <p class="text-xs font-bold text-slate-700 truncate">${escapeHtml(productName)}</p>
                                <p class="text-[10px] text-slate-400">${escapeHtml(formatTimestampOrRaw(row.created_at))}</p>
                            </div>
                            <div class="flex items-center gap-1.5 shrink-0 max-w-[50%]">
                                <button type="button" data-copy="${escapeHtml(row.contact)}" data-copy-msg="Kontak disalin!" class="text-[11px] font-extrabold text-orange-600 truncate">${escapeHtml(row.contact)}</button>
                                ${guessChatUrl(row.contact) ? `<a href="${escapeHtml(guessChatUrl(row.contact))}" target="_blank" rel="noopener" class="px-2 py-1 rounded-lg bg-white border border-slate-200 text-[10px] font-extrabold text-slate-600">Chat</a>` : ''}
                                ${row.notified_at ? '' : `<button type="button" data-act="openRestockNotify" data-act-args="${encodeURIComponent(JSON.stringify([(escapeHtml(row.product_id))]))}" class="px-2 py-1 rounded-lg bg-tosca-100 border border-tosca-200 text-[10px] font-extrabold text-tosca-700">Kabari</button>`}
                            </div>
                        </div>`;
                }).join('');
        }

        // Permintaan gabung packing barang titipan
        const mergeEl = document.getElementById('dash-merge-list');
        if (mergeEl) {
            const merges = (state.stockpileMerges || [])
                .filter(row => row.status === 'Baru' || row.status === 'Diproses')
                .sort((a, b) => Number(a.status !== 'Baru') - Number(b.status !== 'Baru'));

            mergeEl.innerHTML = merges.length === 0
                ? '<p class="text-xs text-slate-400 font-medium">Belum ada permintaan.</p>'
                : merges.slice(0, 6).map(row => {
                    const codes = (row.invoice_codes || []).join(', ');
                    const profile = (state.profiles || []).find(p => p.user_id === row.user_id);
                    const customer = (profile?.full_name || '').trim() || profile?.email || '';
                    return `
                        <div data-merge-status="${escapeHtml(row.status)}" class="p-2 rounded-xl bg-slate-50 flex items-center justify-between gap-2">
                            <div class="min-w-0 flex-1 space-y-0.5">
                                <p class="text-xs font-bold text-slate-700 break-words">${escapeHtml(codes)}</p>
                                <p class="text-[10px] text-slate-400 truncate">${escapeHtml(customer ? customer + ' · ' : '')}${escapeHtml(formatTimestampOrRaw(row.created_at))} · ${escapeHtml(row.status)}</p>
                            </div>
                            <button type="button" data-act="openMergeInvoiceModal" data-act-args="${encodeURIComponent(JSON.stringify([row.id]))}" class="px-2.5 py-1.5 rounded-lg bg-white border border-purple-200 text-[10px] font-extrabold text-purple-700 shrink-0">Buat Tagihan</button>
                        </div>`;
                }).join('');
        }

        // Voucher
        const voucherEl = document.getElementById('dash-voucher-list');
        if (voucherEl) {
            const vouchers = state.vouchers || [];

            voucherEl.innerHTML = vouchers.length === 0
                ? '<p class="text-xs text-slate-400 font-medium">Belum ada voucher.</p>'
                : vouchers.map(v => {
                    const valueText = v.kind === 'percent' ? `${Number(v.value) || 0}%` : formatRupiah(v.value);
                    const usage = v.max_uses ? `${v.used_count}/${v.max_uses} dipakai` : `${v.used_count}× dipakai`;
                    const minText = Number(v.min_total) > 0 ? ` • min ${formatRupiah(v.min_total)}` : '';
                    const stats = (state.voucherStats || {})[v.code];
                    const statsText = stats
                        ? ` • lunas ${Number(stats.paid_uses) || 0}× (${formatRupiah(stats.total_discount)})`
                        : '';

                    return `
                        <div class="flex items-center gap-2 p-2 rounded-xl ${v.is_active ? 'bg-slate-50' : 'bg-slate-100 opacity-70'}">
                            <div class="min-w-0 flex-1">
                                <p class="text-xs font-extrabold text-slate-800 truncate">${escapeHtml(v.code)} <span class="text-orange-600">${escapeHtml(valueText)}</span></p>
                                <p class="text-[10px] text-slate-400">${escapeHtml(usage + minText)}<span class="text-tosca-600 font-bold">${escapeHtml(statsText)}</span>${v.is_active ? '' : ' • nonaktif'}</p>
                            </div>
                            <button type="button" data-act="toggleVoucherActive" data-act-args="${encodeURIComponent(JSON.stringify([(escapeHtml(v.code))]))}" class="px-2 py-1 rounded-lg bg-white border border-slate-200 text-[10px] font-extrabold text-slate-600 shrink-0">${v.is_active ? 'Matikan' : 'Aktifkan'}</button>
                            <button type="button" data-delete-type="voucher" data-delete-id="${escapeHtml(v.code)}" data-delete-label="voucher ${escapeHtml(v.code)}" class="px-2 py-1 rounded-lg bg-rose-50 text-[10px] font-extrabold text-rose-600 shrink-0">Hapus</button>
                        </div>`;
                }).join('');
        }

        // Daftar admin
        const adminEl = document.getElementById('dash-admin-list');
        const ownerSession = isOwnerSession();
        const addBox = document.getElementById('dash-admin-add');
        if (addBox) addBox.classList.toggle('hidden', !ownerSession);
        const adminHint = document.getElementById('dash-admin-hint');
        if (adminHint) {
            adminHint.textContent = ownerSession
                ? 'Undangan email dikirim saat menambah admin baru. Atur modul akses di kartu Peran admin di atas.'
                : 'Hanya owner yang bisa menambah, mengubah peran, modul, atau menghapus admin.';
        }
        if (adminEl) {
            const emails = state.adminEmails;
            const primary = emails[0] || '';

            adminEl.innerHTML = emails.map(email => `
                <div class="flex items-center justify-between gap-2 p-2 rounded-xl bg-slate-50">
                    <span class="min-w-0 flex-1 text-xs font-bold text-slate-700 truncate">${escapeHtml(email)}</span>
                    ${isOwnerAdminEmail(email)
                        ? '<span class="text-[10px] font-extrabold text-slate-400 shrink-0">owner</span>'
                        : !ownerSession
                            ? '<span class="text-[10px] font-extrabold text-slate-400 shrink-0">admin</span>'
                            : email === primary
                                ? '<span class="text-[10px] font-extrabold text-slate-400 shrink-0">utama</span>'
                                : `<button type="button" data-act="removeAdminEmail" data-act-args="${encodeURIComponent(JSON.stringify([(escapeHtml(email))]))}" class="px-2 py-1 rounded-lg bg-rose-50 text-[10px] font-extrabold text-rose-600 shrink-0">Hapus</button>`}
                </div>`).join('');
        }

        renderCustomerList();
        loadOrderCronStatus();
        fillAnnouncementForm();
        renderTaskCenter();

        lucide.createIcons();
    }

    // ==================== ADMIN INVOICE, EXPORT & PAYMENT SETTINGS ====================
    const TASK_INVOICE_FILTERS = {
        near_expiry: {
            label: 'Tagihan mendekati kedaluwarsa',
            hint: 'Tagihan belum bayar atau bukti ditolak yang tenggatnya kurang dari 24 jam.'
        },
        link_missing: {
            label: 'Link Shopee packing belum diisi',
            hint: 'Tagihan CO Shopee yang link packing-nya masih kosong. Klik Edit untuk mengisi link.'
        },
        fined: {
            label: 'Tagihan terkena denda',
            hint: 'Tagihan yang sudah lewat tenggat dan dikenai denda.'
        }
    };

    function isNearExpiryInvoice(inv, now = Date.now()) {
        if (!['Belum Bayar', 'Bukti Ditolak'].includes(inv.status)) return false;
        const calc = calculateInvoicePenalty(inv);
        const left = calc.deadlineMs - now;
        return !calc.isOverdue && left > 0 && left <= 24 * 60 * 60 * 1000;
    }

    function isMissingShopeeLinkInvoice(inv) {
        return inv.delivery_option === 'co_shopee'
            && !getEffectiveShopeeLink(inv)
            && inv.status !== 'Dibatalkan'
            && !isPoDpInvoice(inv)
            && (inv.status === 'Lunas' || Boolean(inv.proof_path || inv.proof_url));
    }

    function isFinedInvoice(inv) {
        if (['Lunas', 'Dibatalkan'].includes(inv.status)) return false;
        const calc = calculateInvoicePenalty(inv);
        return calc.isOverdue && calc.penalty > 0;
    }

    function syncAdminInvoiceFilterPills() {
        document.querySelectorAll('.inv-filter-pill').forEach(btn => {
            btn.className = btn.dataset.invFilter === state.adminInvoiceFilter
                ? 'inv-filter-pill px-3 sm:px-3.5 py-1.5 rounded-xl text-[11px] sm:text-xs font-extrabold bg-lilac-600 text-white'
                : 'inv-filter-pill px-3 sm:px-3.5 py-1.5 rounded-xl text-[11px] sm:text-xs font-bold bg-slate-100 text-slate-600';
        });
    }

    function setAdminInvoiceFilter(filter) {
        state.adminInvoiceFilter = filter;
        state.adminInvoiceTaskFilter = '';
        syncAdminInvoiceFilterPills();
        renderAdminInvoices();
    }

    function applyAdminInvoiceTaskFilter(taskKey) {
        if (!TASK_INVOICE_FILTERS[taskKey]) return;
        state.adminInvoiceFilter = 'ALL';
        state.adminInvoiceTaskFilter = taskKey;
        syncAdminInvoiceFilterPills();
        renderAdminInvoices();
    }

    function clearAdminInvoiceTaskFilter() {
        state.adminInvoiceTaskFilter = '';
        state.adminInvoiceFilter = 'ALL';
        const search = document.getElementById('admin-invoice-search');
        if (search) search.value = '';
        syncAdminInvoiceFilterPills();
        renderAdminInvoices();
    }

    function renderAdminInvoiceTaskBanner() {
        const box = document.getElementById('admin-invoice-task-banner');
        if (!box) return;
        const task = TASK_INVOICE_FILTERS[state.adminInvoiceTaskFilter || ''];
        if (!task) {
            box.innerHTML = '';
            box.classList.add('hidden');
            return;
        }
        box.classList.remove('hidden');
        box.innerHTML = `
            <div class="flex flex-wrap items-start justify-between gap-2 p-3 rounded-2xl bg-lilac-50 border border-lilac-200">
                <div class="min-w-0 flex-1">
                    <p class="text-[11px] font-extrabold text-lilac-800">Menampilkan: ${escapeHtml(task.label)}</p>
                    <p class="text-[10px] font-semibold text-lilac-700 mt-0.5">${escapeHtml(task.hint)}</p>
                </div>
                <button type="button" data-act="clearAdminInvoiceTaskFilter" data-act-args="%5B%5D" class="shrink-0 px-2.5 py-1.5 rounded-lg bg-white border border-lilac-200 text-[10px] font-extrabold text-lilac-700">Tampilkan semua</button>
            </div>`;
    }

    function getFilteredAdminInvoices() {
        const query = (document.getElementById('admin-invoice-search')?.value || '').toLowerCase().trim();
        const taskFilter = state.adminInvoiceTaskFilter || '';
        const now = Date.now();
        return state.invoices.filter(inv => {
            const matchStatus = state.adminInvoiceFilter === 'ALL'
                || (state.adminInvoiceFilter === 'BELUM_BUKTI'
                    ? (!(inv.proof_path || inv.proof_url) && inv.status !== 'Lunas')
                    : inv.status === state.adminInvoiceFilter);
            const matchTask = !taskFilter
                || (taskFilter === 'near_expiry' && isNearExpiryInvoice(inv, now))
                || (taskFilter === 'link_missing' && isMissingShopeeLinkInvoice(inv))
                || (taskFilter === 'fined' && isFinedInvoice(inv));
            const matchSearch = !query ||
                inv.invoice_code.toLowerCase().includes(query) ||
                (inv.customer_name && inv.customer_name.toLowerCase().includes(query)) ||
                (inv.batch_info && inv.batch_info.toLowerCase().includes(query)) ||
                (inv.items_desc && inv.items_desc.toLowerCase().includes(query));
            return matchStatus && matchTask && matchSearch;
        });
    }

    function renderAdminInvoices() {
        if (!state.user) return;
        if (typeof adminCan === 'function' && !adminCan('orders') && !adminCan('finance')) return;
        const container = document.getElementById('admin-invoice-list');
        if (!container) return;
        const filtered = getFilteredAdminInvoices();
        renderAdminInvoiceTaskBanner();

        if (filtered.length === 0) {
            container.innerHTML = '<div class="col-span-full text-center py-8 text-xs text-slate-400 font-semibold">Belum ada data tagihan pada filter ini.</div>';
            return;
        }

        const visible = filtered.slice(0, state.adminInvoiceLimit);

        // Deteksi bukti bayar ganda: satu gambar dipakai untuk lebih dari satu tagihan.
        const hashCounts = new Map();
        state.invoices.forEach(row => {
            const hash = (row.proof_hash || '').trim();
            if (hash) hashCounts.set(hash, (hashCounts.get(hash) || 0) + 1);
        });

        container.innerHTML = visible.map(inv => {
            const shareUrl = `${window.location.origin}${window.location.pathname}?kode=${encodeURIComponent(inv.invoice_code)}`;
            const shopeeLink = getEffectiveShopeeLink(inv);
            const hasShopee = Boolean(shopeeLink);
            const isStockpile = inv.delivery_option === 'ditimbun';
            const needsLink = inv.delivery_option === 'co_shopee' && !hasShopee;
            const isPoDp = isPoDpInvoice(inv);
            const calc = calculateInvoicePenalty(inv);
            const isLunas = inv.status === 'Lunas';
            const p = (!isLunas && !calc.isOverdue) ? getRemainingParts(calc.deadlineMs) : null;

            return `
                <div data-invoice-code="${escapeHtml(inv.invoice_code)}" class="p-4 sm:p-5 rounded-2xl bg-slate-50/90 border border-slate-200 flex flex-col justify-between gap-4">
                    <div class="space-y-2.5">
                        <div class="flex flex-wrap items-start justify-between gap-2">
                            <div class="min-w-0">
                                <div class="flex items-center gap-2">
                                    <span class="font-display font-black text-base text-lilac-700 tracking-wider">${escapeHtml(inv.invoice_code)}</span>
                                    <button data-copy="${escapeHtml(inv.invoice_code)}" data-copy-msg="${escapeHtml('Kode ' + inv.invoice_code + ' disalin!')}" class="text-slate-400 hover:text-lilac-600" title="Salin Kode">
                                        <i data-lucide="copy" class="w-3.5 h-3.5"></i>
                                    </button>
                                    <button data-copy="${escapeHtml(shareUrl)}" data-copy-msg="Link langsung tagihan disalin!" class="text-slate-400 hover:text-tosca-600" title="Salin Link Langsung">
                                        <i data-lucide="link" class="w-3.5 h-3.5"></i>
                                    </button>
                                </div>
                                <div class="text-sm font-extrabold text-slate-800 mt-0.5">${escapeHtml(inv.customer_name)}</div>
                                <div class="text-[11px] text-slate-400 font-semibold">${escapeHtml(inv.batch_info || 'Pesanan PICIQUW')} &bull; <span class="text-lilac-600">${escapeHtml(groupLabel(getInvoiceGroup(inv)))}</span> &bull; Input: ${formatDisplayDateTime(calc.startDate)}</div>
                                ${getCustomerEmailForUserId(inv.user_id) ? `<div class="text-[11px] font-bold text-lilac-600 flex items-center gap-1 mt-0.5"><i data-lucide="user-check" class="w-3 h-3"></i> Akun: ${escapeHtml(getCustomerEmailForUserId(inv.user_id))}</div>` : ''}
                                <div class="mt-1.5">${isPoDp ? '<span class="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-extrabold bg-lilac-100 text-lilac-700 border border-lilac-200">DP Open PO</span>' : getDeliveryBadgeHtml(inv.delivery_option)}</div>
                            </div>
                            ${getInvoiceStatusBadgeHtml(inv.status)}
                            ${((inv.proof_hash || '').trim() && (hashCounts.get(inv.proof_hash) || 0) > 1)
                                ? '<span class="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-rose-100 text-rose-700 border border-rose-200 text-[10px] font-extrabold" title="Gambar bukti ini juga dipakai di tagihan lain">⚠️ Bukti ganda</span>'
                                : ''}
                        </div>

                        <p class="text-xs text-slate-600 bg-white p-2.5 rounded-xl border border-slate-100 whitespace-pre-line">${escapeHtml(inv.items_desc)}</p>

                        <div class="p-3 rounded-xl bg-white border border-slate-200/80 space-y-1">
                            <div class="flex items-center justify-between gap-2">
                                <div class="min-w-0">
                                    <span class="font-display font-black text-base text-tosca-700 block">${formatRupiah(calc.totalAmount)}</span>
                                    ${isStockpile && !isLunas ? `<span class="text-[11px] font-bold text-lilac-600 block">Barang ditimbun, bebas denda</span>` : calc.isOverdue ? `
                                        <span class="text-[11px] font-bold text-rose-600 block">
                                            Awal ${formatRupiah(calc.baseAmount)} + Denda ${calc.lateDays} hr (${formatRupiah(calc.penalty)})
                                        </span>
                                    ` : (!isLunas && p ? `
                                        <span data-admin-cd-deadline="${calc.deadlineMs}" class="text-[11px] font-bold text-tosca-600 block">
                                            ⏳ Sisa ${p.days}h ${String(p.hours).padStart(2, '0')}j ${String(p.minutes).padStart(2, '0')}m ${String(p.seconds).padStart(2, '0')}d
                                        </span>
                                    ` : `
                                        <span class="text-[11px] text-slate-400 block">Lunas tanpa denda</span>
                                    `)}
                                </div>
                                ${(inv.proof_path || inv.proof_url) ? `
                                    <button type="button" data-proof-path="${escapeHtml(inv.proof_path || '')}" data-proof-url="${escapeHtml(inv.proof_url || '')}" data-proof-title="${escapeHtml('Bukti Bayar, ' + inv.invoice_code)}" class="px-3 py-1.5 rounded-xl bg-lilac-100 hover:bg-lilac-200 text-lilac-700 text-xs font-extrabold flex items-center gap-1.5 shrink-0">
                                        <i data-lucide="image" class="w-3.5 h-3.5"></i> Bukti Bayar
                                    </button>
                                ` : '<span class="text-[11px] text-slate-400 italic shrink-0">Belum ada bukti</span>'}
                            </div>
                        </div>

                        <div>
                            ${isPoDp ? `
                                <span class="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-lilac-50 border border-lilac-200 text-[11px] font-bold text-lilac-700">
                                    DP Open PO, tidak perlu link Shopee
                                </span>
                            ` : isStockpile ? `
                                <span class="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-lilac-50 border border-lilac-200 text-[11px] font-bold text-lilac-700">
                                    📦 Ditimbun, tidak perlu link Shopee
                                </span>
                            ` : hasShopee ? `
                                <div class="flex items-center justify-between gap-2 px-3 py-1.5 rounded-xl bg-orange-50 border border-orange-200 text-[11px] text-orange-800">
                                    <span class="font-bold truncate flex items-center gap-1.5 min-w-0">
                                        <i data-lucide="shopping-bag" class="w-3.5 h-3.5 text-orange-500 shrink-0"></i>
                                        <span class="truncate">Link Shopee: ${escapeHtml(shopeeLink)}</span>
                                    </span>
                                    <button type="button" data-act="copyInvoiceShopeeLink" data-act-args="${encodeURIComponent(JSON.stringify([(inv.id)]))}" class="text-orange-600 hover:text-orange-800 font-extrabold shrink-0">Salin</button>
                                </div>
                            ` : `
                                <span class="inline-flex items-center gap-1 text-[11px] text-slate-400">
                                    <i data-lucide="shopping-bag" class="w-3 h-3"></i> ${needsLink ? '<strong class="text-orange-600">Customer pilih CO Shopee, link belum diisi</strong>' : 'Link Shopee packing belum diisi'}
                                </span>
                            `}
                        </div>

                        ${isLunas ? `<div class="flex items-center gap-2 text-[11px] font-bold text-slate-500">
                            <i data-lucide="package" class="w-3.5 h-3.5 text-tosca-600"></i> Pengiriman:
                            <select data-act="updateInvoiceShipping" data-act-on="change" data-act-args="${encodeURIComponent(JSON.stringify([(inv.id), "$value"]))}" class="px-2 py-1 rounded-lg bg-white border border-slate-200 text-[11px] font-bold">
                                ${['', 'Dikemas', 'Dikirim', 'Selesai'].map(s => `<option value="${s}" ${(inv.shipping_status || '') === s ? 'selected' : ''}>${s || 'Belum diproses'}</option>`).join('')}
                            </select>
                            <label class="ml-auto px-2 py-1 rounded-lg bg-orange-50 border border-orange-200 text-orange-700 text-[10px] font-extrabold cursor-pointer shrink-0">
                                ${inv.packing_photo_url ? 'Ganti foto paket' : 'Upload foto paket'}
                                <input type="file" accept="image/*" class="hidden" data-act="uploadPackingPhoto" data-act-on="change" data-act-args="${encodeURIComponent(JSON.stringify([(inv.id), "$this"]))}">
                            </label>
                            ${inv.packing_photo_url ? `<button type="button" data-act="openImageLightbox" data-act-args="${encodeURIComponent(JSON.stringify([(escapeHtml(inv.packing_photo_url)), "Foto paket " + (escapeHtml(inv.invoice_code))]))}" class="p-1.5 rounded-lg bg-tosca-50 text-tosca-700 shrink-0" title="Lihat foto paket"><i data-lucide="image" class="w-3.5 h-3.5"></i></button>` : ''}
                        </div>` : ''}
                        ${inv.proof_note ? `<div class="text-[11px] text-slate-500 italic">Catatan pengirim: "${escapeHtml(inv.proof_note)}"</div>` : ''}
                        ${(inv.paid_at_server || inv.paid_at) ? `<div class="text-[11px] text-tosca-600 font-bold flex items-center gap-1">
                            <i data-lucide="clock" class="w-3 h-3"></i>
                            Dibayar: ${escapeHtml(inv.paid_at_server ? formatTimestampOrRaw(inv.paid_at_server) : inv.paid_at)}
                        </div>` : ''}
                    </div>

                    <div class="pt-3 border-t border-slate-200/70 flex flex-wrap items-center justify-between gap-2">
                        <div class="flex items-center gap-1.5">
                            ${inv.status !== 'Lunas' ? `
                                <button data-act="openConfirmLunasModal" data-act-args="${encodeURIComponent(JSON.stringify([(inv.id)]))}" class="px-3 py-1.5 rounded-xl bg-tosca-500 hover:bg-tosca-600 text-white text-xs font-extrabold transition">
                                    ✅ Set Lunas
                                </button>
                            ` : ''}
                            <button data-act="openNotifyModal" data-act-args="${encodeURIComponent(JSON.stringify([(escapeHtml(inv.invoice_code))]))}" class="px-3 py-1.5 rounded-xl bg-white border border-orange-200 hover:bg-orange-50 text-orange-700 text-xs font-extrabold transition">
                                Kabari
                            </button>
                            ${inv.status !== 'Lunas' ? `
                                <button data-act="remindInvoiceViaLine" data-act-args="${encodeURIComponent(JSON.stringify([(escapeHtml(inv.invoice_code))]))}" class="px-3 py-1.5 rounded-xl bg-emerald-50 border border-emerald-200 hover:bg-emerald-100 text-emerald-700 text-xs font-extrabold transition" title="Buka LINE dengan pesan pengingat siap kirim">
                                    Ingatkan LINE
                                </button>
                            ` : ''}
                            <button data-act="printInvoice" data-act-args="${encodeURIComponent(JSON.stringify([(escapeHtml(inv.invoice_code))]))}" class="px-3 py-1.5 rounded-xl bg-white border border-slate-200 hover:bg-slate-100 text-slate-700 text-xs font-extrabold transition" title="Cetak nota / label paket">
                                Cetak
                            </button>
                            ${inv.status === 'Menunggu Verifikasi' ? `
                                <button data-act="quickUpdateInvoiceStatus" data-act-args="${encodeURIComponent(JSON.stringify([(inv.id), "Bukti Ditolak"]))}" class="px-3 py-1.5 rounded-xl bg-rose-100 hover:bg-rose-200 text-rose-700 text-xs font-bold transition">
                                    Tolak
                                </button>
                            ` : ''}
                        </div>
                        <div class="flex items-center gap-1.5">
                            <button data-act="openEditInvoiceModal" data-act-args="${encodeURIComponent(JSON.stringify([(inv.id)]))}" class="px-2.5 py-1.5 rounded-xl bg-white border border-slate-200 hover:bg-slate-100 text-slate-700 text-xs font-bold">
                                Edit
                            </button>
                            ${isOwnerSession() ? `
                            <button data-delete-type="invoice" data-delete-id="${escapeHtml(inv.id)}" data-delete-label="${escapeHtml(inv.invoice_code)}" aria-label="Hapus tagihan ${escapeHtml(inv.invoice_code)}" class="p-1.5 rounded-xl bg-rose-50 hover:bg-rose-100 text-rose-500">
                                <i data-lucide="trash-2" class="w-3.5 h-3.5"></i>
                            </button>` : ''}
                        </div>
                    </div>
                </div>
            `;
        }).join('') + renderLoadMoreHtml('admin-invoices', filtered.length, visible.length);

        lucide.createIcons();
    }

    // Kirim kabar Telegram langsung setelah admin menyimpan perubahan tagihan.
    // Kalau gagal, cron /api/telegram-cron tetap mengirim ulang di siklus berikutnya.
    function notifyTelegramOrder(invoiceCode) {
        const code = String(invoiceCode || '').trim().toUpperCase();
        if (!code || !sb) return;
        const fail = () => showToast('Perubahan tersimpan, tapi kabar Telegram gagal dikirim. Cron akan mencoba lagi.', 'error');
        Promise.resolve()
            .then(() => sb.auth.getSession())
            .then(({ data }) => {
                const token = data && data.session && data.session.access_token;
                if (!token) { fail(); return null; }
                return fetch('/api/notify-order', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
                    body: JSON.stringify({ invoice_code: code })
                });
            })
            .then((res) => {
                if (!res) return;
                return res.json().catch(() => ({})).then((data) => {
                    if (!res.ok || data.ok === false) fail();
                });
            })
            .catch(fail);
    }

    async function updateInvoiceShipping(id, value) {
        if (!state.user || !sb) return;
        const inv = state.invoices.find(i => i.id === id);
        const { error } = await sb.rpc('admin_save_invoice', { p_id: id, p_data: { shipping_status: value || '' } });
        if (error) {
            showToast('Gagal menyimpan status pengiriman.', 'error');
            return;
        }
        if (inv) inv.shipping_status = value || '';
        notifyTelegramOrder(inv && inv.invoice_code);
        showToast(value ? `Status pengiriman: ${value}` : 'Status pengiriman dikosongkan');
    }

    async function loadOrderCronStatus() {
        const badge = document.getElementById('order-cron-badge');
        if (!badge) return;
        if (!state.user || !sb) {
            badge.classList.add('hidden');
            return;
        }
        try {
            const { data, error } = await sb.rpc('order_cron_status');
            if (error) {
                badge.classList.add('hidden');
                return;
            }
            const aktif = data === true;
            badge.className = `px-3 py-2 rounded-2xl text-[11px] font-extrabold border ${aktif
                ? 'bg-tosca-50 text-tosca-700 border-tosca-200'
                : 'bg-amber-50 text-amber-700 border-amber-300'}`;
            badge.textContent = aktif ? '⏱️ Pembatalan otomatis aktif' : '⚠️ Jadwal pembatalan otomatis tidak aktif';
            badge.title = aktif
                ? 'pg_cron menjalankan expire_unpaid_orders() setiap jam. Hanya pesanan marketplace, tagihan manual admin tidak pernah dibatalkan otomatis.'
                : 'Aktifkan ekstensi pg_cron lalu jalankan ulang supabase/setup.sql supaya pesanan kedaluwarsa otomatis.';
        } catch (err) {
            badge.classList.add('hidden');
        }
    }

    // ==================== VOUCHER (ADMIN) ====================
    function openVoucherModal() {
        if (!state.user) return;

        document.getElementById('voucher-code-input').value = '';
        document.getElementById('voucher-kind-input').value = 'amount';
        document.getElementById('voucher-value-input').value = '';
        document.getElementById('voucher-min-input').value = '0';
        document.getElementById('voucher-max-input').value = '';

        openModal('voucher-modal');
    }

    async function handleSaveVoucher(e) {
        e.preventDefault();
        if (!state.user || !sb) return;

        const code = document.getElementById('voucher-code-input').value.trim().toUpperCase();
        if (!code) {
            showToast('Kode voucher wajib diisi.', 'error');
            return;
        }

        const saveBtn = document.getElementById('voucher-save-btn');
        saveBtn.disabled = true;
        saveBtn.textContent = 'Menyimpan...';

        try {
            const maxUsesRaw = document.getElementById('voucher-max-input').value;
            const payload = {
                code,
                kind: document.getElementById('voucher-kind-input').value,
                value: Math.max(0, Number(document.getElementById('voucher-value-input').value) || 0),
                min_total: Math.max(0, Number(document.getElementById('voucher-min-input').value) || 0),
                max_uses: maxUsesRaw === '' ? null : Math.max(1, Math.floor(Number(maxUsesRaw) || 1)),
                is_active: true
            };

            const { error } = await sb.from('vouchers').upsert(payload);
            if (error) throw error;

            closeModal('voucher-modal');
            await fetchAllData();
            showToast('Voucher disimpan!');
        } catch (err) {
            console.error('Simpan voucher error:', err);
            showToast(err?.message || 'Gagal menyimpan voucher.', 'error');
        } finally {
            saveBtn.disabled = false;
            saveBtn.textContent = 'Simpan';
        }
    }

    async function toggleVoucherActive(code) {
        if (!state.user || !sb) return;

        const voucher = (state.vouchers || []).find(v => v.code === code);
        if (!voucher) return;

        const { error } = await sb.from('vouchers').update({ is_active: !voucher.is_active }).eq('code', code);
        if (error) {
            showToast('Gagal mengubah status voucher.', 'error');
            return;
        }

        await fetchAllData();
        showToast(voucher.is_active ? 'Voucher dimatikan.' : 'Voucher diaktifkan.');
    }

    // ==================== ADMIN LAINNYA ====================
    async function requestAdminInvite(email, role) {
        const { data: { session } } = await sb.auth.getSession();
        if (!session || !session.access_token) throw new Error('Sesi login tidak ditemukan. Masuk ulang lalu coba lagi.');

        const response = await fetch('/api/kelola-admin', {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                Authorization: 'Bearer ' + session.access_token
            },
            body: JSON.stringify({ action: 'invite', email, role })
        });

        let data = null;
        try { data = await response.json(); } catch (err) { data = null; }
        if (!response.ok) throw new Error((data && data.error) || 'Gagal menambah admin.');
        return data || {};
    }

    async function addAdminEmail() {
        if (!state.user || !sb) return;
        if (!isOwnerSession()) {
            showToast('Hanya owner yang bisa menambah admin.', 'error');
            return;
        }

        const input = document.getElementById('dash-admin-email');
        const email = (input?.value || '').trim().toLowerCase();

        if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) {
            showToast('Format email tidak valid.', 'error');
            return;
        }
        if (isOwnerAdminEmail(email)) {
            showToast('Akun owner sudah ada dan tidak perlu ditambahkan.', 'error');
            return;
        }

        const roleInput = document.getElementById('dash-admin-role');
        const requestedRole = roleInput ? roleInput.value : 'admin';
        const role = ['packer', 'admin_girl', 'admin_boy'].includes(requestedRole) ? requestedRole : 'admin';
        const button = document.querySelector('[data-act="addAdminEmail"]');
        if (button) { button.disabled = true; button.textContent = 'Mengirim...'; }

        try {
            const result = await requestAdminInvite(email, role);
            if (input) input.value = '';
            await fetchAllData();
            showToast(result.message || 'Admin ditambahkan.');
        } catch (err) {
            const raw = String(err?.message || '');
            showToast(/fetch|network|load failed/i.test(raw)
                ? 'Gagal menghubungi server undangan. Buka lewat situs online lalu coba lagi.'
                : (raw || 'Gagal menambah admin.'), 'error');
        } finally {
            if (button) { button.disabled = false; button.textContent = 'Tambah'; }
        }
    }

    async function removeAdminEmail(email) {
        if (!state.user || !sb) return;
        if (!isOwnerSession()) {
            showToast('Hanya owner yang bisa menghapus admin.', 'error');
            return;
        }

        if (isOwnerAdminEmail(email)) {
            showToast('Akun owner tidak bisa dihapus.', 'error');
            return;
        }

        const primary = state.adminEmails[0] || '';
        if (primary && String(email).toLowerCase() === primary) {
            showToast('Admin utama tidak bisa dihapus.', 'error');
            return;
        }

        const { error } = await sb.from('admins').delete().eq('email', email);
        if (error) {
            showToast('Gagal menghapus admin.', 'error');
            return;
        }

        await fetchAllData();
        showToast('Admin dihapus.');
    }

    // ==================== EXPORT PRODUK ====================
    // SheetJS sekitar 1 MB dan hanya dipakai saat export Excel, jadi diunduh saat
    // tombolnya ditekan. Kalau gagal, pemanggil tetap punya jalur CSV.
    let xlsxLoader = null;
    function ensureXlsx() {
        if (window.XLSX) return Promise.resolve();
        if (!xlsxLoader) {
            xlsxLoader = new Promise((resolve, reject) => {
                const script = document.createElement('script');
                // SheetJS disimpan lokal (versi 0.20.3) dan hanya dimuat saat export,
                // jadi tidak ada permintaan ke CDN dan CSP tetap ketat.
                script.src = 'js/vendor/xlsx.full.min.js';
                script.onload = () => resolve();
                script.onerror = () => {
                    xlsxLoader = null;
                    reject(new Error('SheetJS gagal dimuat'));
                };
                document.head.appendChild(script);
            });
        }
        return xlsxLoader;
    }

    async function exportProductsToExcel() {
        if (!state.user) return;

        const products = (state.products || []).filter(canAdminManageProduct);
        if (products.length === 0) {
            showToast('Belum ada produk untuk diexport.', 'error');
            return;
        }

        const rows = products.map(p => ({
            'Nama Produk': p.name || '',
            'Grup': getProductGroup(p) === 'boy' ? 'Boy Group' : 'Girl Group',
            'Kategori': p.category || '',
            'Harga': Number(p.price) || 0,
            'Stok': Number(p.stock) || 0,
            'Terjual': Number(p.sold_count) || 0,
            'Status': p.is_active === false ? 'Nonaktif' : (p.is_sold_out ? 'Sold Out' : 'Tersedia'),
            'Stok Ditampilkan': p.show_stock === false ? 'Tidak' : 'Ya',
            'Dibuat': formatTimestampOrRaw(p.created_at)
        }));

        const fileName = `PICIQUW-Produk-${new Date().toISOString().slice(0, 10)}`;

        await ensureXlsx().catch(() => undefined);

        if (typeof window.XLSX === 'undefined') {
            const headers = Object.keys(rows[0]);
            const escapeCell = (value) => `"${String(value).replace(/"/g, '""')}"`;
            const csv = [headers.join(','), ...rows.map(row => headers.map(header => escapeCell(row[header])).join(','))].join('\n');
            const blob = new Blob(['\ufeff' + csv], { type: 'text/csv;charset=utf-8;' });
            const link = document.createElement('a');
            link.href = URL.createObjectURL(blob);
            link.download = `${fileName}.csv`;
            link.click();
            URL.revokeObjectURL(link.href);
            showToast('Library Excel belum siap, diunduh sebagai CSV.');
            return;
        }

        const ws = XLSX.utils.json_to_sheet(sanitizeSheetRows(rows));
        ws['!cols'] = [{ wch: 38 }, { wch: 16 }, { wch: 12 }, { wch: 8 }, { wch: 10 }, { wch: 12 }, { wch: 16 }, { wch: 22 }];

        const wb = XLSX.utils.book_new();
        XLSX.utils.book_append_sheet(wb, ws, 'Produk');
        XLSX.writeFile(wb, `${fileName}.xlsx`);
        showToast('Daftar produk berhasil diexport.');
    }

    // ==================== EXPORT EXCEL (.XLSX) & CSV (.CSV) ====================
    function openExportModal() {
        if (!state.user) return;
        if (state.invoices.length === 0) {
            showToast('Belum ada data tagihan untuk diexport.', 'error');
            return;
        }
        const allCount = state.invoices.length;
        const filteredCount = getFilteredAdminInvoices().length;

        document.getElementById('export-all-count-label').textContent = `${allCount} data tagihan`;
        document.getElementById('export-filtered-count-label').textContent = `${filteredCount} data tagihan`;

        const allRadio = document.querySelector('input[name="export-scope"][value="ALL"]');
        if (allRadio) allRadio.checked = true;

        updateExportModalSummary();
        openModal('export-report-modal');
    }

    function getExportTargetInvoices() {
        const scope = document.querySelector('input[name="export-scope"]:checked')?.value || 'ALL';
        return scope === 'FILTERED' ? getFilteredAdminInvoices() : state.invoices;
    }

    function updateExportModalSummary() {
        const target = getExportTargetInvoices();
        let sumBase = 0;
        let sumPenalty = 0;
        let sumTotal = 0;

        target.forEach(inv => {
            const calc = calculateInvoicePenalty(inv);
            sumBase += calc.baseAmount;
            sumPenalty += calc.penalty;
            sumTotal += calc.totalAmount;
        });

        document.getElementById('export-sum-count').textContent = `${target.length} tagihan`;
        document.getElementById('export-sum-base').textContent = formatRupiah(sumBase);
        document.getElementById('export-sum-penalty').textContent = formatRupiah(sumPenalty);
        document.getElementById('export-sum-total').textContent = formatRupiah(sumTotal);
    }

    // Excel menjalankan sel yang diawali = + - @ sebagai formula. Sel teks diberi
    // awalan ' supaya isinya hanya tampil sebagai teks.
    function sanitizeSheetRows(rows) {
        return rows.map(row => {
            const out = {};
            Object.keys(row).forEach(key => {
                const value = row[key];
                out[key] = (typeof value === 'string' && value !== '-' && /^[=+\-@\t\r]/.test(value))
                    ? `'${value}`
                    : value;
            });
            return out;
        });
    }

    function buildExportDataset(invoices) {
        let sumBase = 0;
        let sumPenalty = 0;
        let sumTotal = 0;
        let sumLateDays = 0;

        const rows = invoices.map((inv, index) => {
            const calc = calculateInvoicePenalty(inv);
            sumBase += calc.baseAmount;
            sumPenalty += calc.penalty;
            sumTotal += calc.totalAmount;
            sumLateDays += calc.lateDays;

            return {
                'No': index + 1,
                'Kode Tagihan': inv.invoice_code || '',
                'Nama Customer': inv.customer_name || '',
                'Batch / Kategori': inv.batch_info || 'Pesanan PICIQUW',
                'Grup': groupLabel(getInvoiceGroup(inv)),
                'Rincian Pesanan': (inv.items_desc || '').replace(/\r?\n/g, ' | '),
                'Status Pembayaran': inv.status || 'Belum Bayar',
                'Opsi Barang': getDeliveryLabel(inv.delivery_option),
                'Waktu Input Tagihan': formatDisplayDateTime(calc.startDate),
                'Batas Bebas Denda (3 Hari)': formatDisplayDateTime(calc.deadlineDate),
                'Waktu Lunas': calc.lunasDate ? formatDisplayDateTime(calc.lunasDate) : '-',
                'Keterlambatan (Hari)': calc.lateDays,
                'Tagihan Awal (Rp)': calc.baseAmount,
                'Denda Keterlambatan (Rp)': calc.penalty,
                'Total Tagihan (Rp)': calc.totalAmount,
                'Link Checkout Shopee': getEffectiveShopeeLink(inv) || '-',
                'Catatan Pengirim': inv.proof_note || '-',
                'Catatan Admin': inv.admin_note || '-',
                'Link Bukti Bayar': inv.proof_url || '-'
            };
        });

        rows.push({
            'No': '',
            'Kode Tagihan': 'TOTAL KESELURUHAN',
            'Nama Customer': `${invoices.length} Tagihan`,
            'Batch / Kategori': '',
            'Grup': '',
            'Rincian Pesanan': '',
            'Status Pembayaran': '',
            'Opsi Barang': '',
            'Waktu Input Tagihan': '',
            'Batas Bebas Denda (3 Hari)': '',
            'Waktu Lunas': '',
            'Keterlambatan (Hari)': sumLateDays,
            'Tagihan Awal (Rp)': sumBase,
            'Denda Keterlambatan (Rp)': sumPenalty,
            'Total Tagihan (Rp)': sumTotal,
            'Link Checkout Shopee': '',
            'Catatan Pengirim': '',
            'Catatan Admin': '',
            'Link Bukti Bayar': ''
        });

        return { rows, sumBase, sumPenalty, sumTotal };
    }

    function getExportFilename(ext) {
        const now = new Date();
        const yyyy = now.getFullYear();
        const mm = String(now.getMonth() + 1).padStart(2, '0');
        const dd = String(now.getDate()).padStart(2, '0');
        return `Laporan-Tagihan-PICIQUW-${yyyy}-${mm}-${dd}.${ext}`;
    }

    async function exportInvoicesToExcel() {
        const target = getExportTargetInvoices();
        if (target.length === 0) {
            showToast('Tidak ada data tagihan pada cakupan yang dipilih.', 'error');
            return;
        }

        await ensureXlsx().catch(() => undefined);

        if (typeof window.XLSX === 'undefined') {
            showToast('Library Excel belum siap, dialihkan ke download CSV...');
            exportInvoicesToCSV();
            return;
        }

        const { rows, sumBase, sumPenalty, sumTotal } = buildExportDataset(target);
        const wb = XLSX.utils.book_new();

        const wsDetail = XLSX.utils.json_to_sheet(sanitizeSheetRows(rows));
        wsDetail['!cols'] = [
            { wch: 5 },
            { wch: 16 },
            { wch: 24 },
            { wch: 22 },
            { wch: 40 },
            { wch: 22 },
            { wch: 22 },
            { wch: 24 },
            { wch: 22 },
            { wch: 20 },
            { wch: 18 },
            { wch: 22 },
            { wch: 20 },
            { wch: 32 },
            { wch: 25 },
            { wch: 25 },
            { wch: 32 }
        ];
        wsDetail['!cols'].splice(6, 0, { wch: 16 }); // lebar kolom "Opsi Barang"
        XLSX.utils.book_append_sheet(wb, wsDetail, 'Laporan Tagihan & Denda');

        const statuses = ['Lunas', 'Menunggu Verifikasi', 'Belum Bayar', 'Bukti Ditolak'];
        const recapRows = statuses.map(st => {
            const items = target.filter(i => i.status === st);
            let base = 0, pen = 0, tot = 0;
            items.forEach(i => {
                const c = calculateInvoicePenalty(i);
                base += c.baseAmount;
                pen += c.penalty;
                tot += c.totalAmount;
            });
            return {
                'Status Pembayaran': st,
                'Jumlah Tagihan': items.length,
                'Total Tagihan Awal (Rp)': base,
                'Total Denda (Rp)': pen,
                'Total Keseluruhan (Rp)': tot
            };
        });
        recapRows.push({
            'Status Pembayaran': 'TOTAL SEMUA STATUS',
            'Jumlah Tagihan': target.length,
            'Total Tagihan Awal (Rp)': sumBase,
            'Total Denda (Rp)': sumPenalty,
            'Total Keseluruhan (Rp)': sumTotal
        });

        const wsRecap = XLSX.utils.json_to_sheet(sanitizeSheetRows(recapRows));
        wsRecap['!cols'] = [
            { wch: 24 },
            { wch: 18 },
            { wch: 24 },
            { wch: 20 },
            { wch: 24 }
        ];
        XLSX.utils.book_append_sheet(wb, wsRecap, 'Rekap Status');

        XLSX.writeFile(wb, getExportFilename('xlsx'));
        closeModal('export-report-modal');
        showToast(`Laporan Excel (${target.length} tagihan) berhasil diunduh!`);
    }

    function exportInvoicesToCSV() {
        const target = getExportTargetInvoices();
        if (target.length === 0) {
            showToast('Tidak ada data tagihan pada cakupan yang dipilih.', 'error');
            return;
        }

        const { rows } = buildExportDataset(target);
        const headers = Object.keys(rows[0]);

        const escapeCsvCell = (val) => {
            let str = val === null || val === undefined ? '' : String(val);
            // Cegah CSV/formula injection: teks yang diawali = + - @ (atau tab/CR) diberi awalan '
            // supaya Excel tidak menjalankannya sebagai formula. Tanda "-" tunggal (placeholder) dibiarkan.
            if (typeof val === 'string' && str !== '-' && /^[=+\-@\t\r]/.test(str)) str = "'" + str;
            if (/[",\r\n;]/.test(str)) {
                return `"${str.replace(/"/g, '""')}"`;
            }
            return str;
        };

        const csvLines = [
            headers.map(escapeCsvCell).join(','),
            ...rows.map(row => headers.map(h => escapeCsvCell(row[h])).join(','))
        ];

        const csvContent = '\uFEFF' + csvLines.join('\r\n');
        const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
        const url = URL.createObjectURL(blob);

        const link = document.createElement('a');
        link.href = url;
        link.download = getExportFilename('csv');
        document.body.appendChild(link);
        link.click();
        document.body.removeChild(link);
        URL.revokeObjectURL(url);

        closeModal('export-report-modal');
        showToast(`Laporan CSV (${target.length} tagihan) berhasil diunduh!`);
    }

    function copyInvoiceShopeeLink(id) {
        const inv = state.invoices.find(i => i.id === id);
        const link = getEffectiveShopeeLink(inv);
        if (!link) return;
        copyText(link, 'Link checkout Shopee disalin!');
    }

    function generateRandomInvoiceCode() {
        const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
        let code = 'PCQ';
        // 16 karakter acak dari crypto (alfabet 32 karakter = 80 bit), format PCQ-XXXX-XXXX-XXXX-XXXX.
        const randomValues = new Uint32Array(16);
        crypto.getRandomValues(randomValues);
        for (let i = 0; i < 16; i++) {
            if (i % 4 === 0) code += '-';
            code += chars.charAt(randomValues[i] % chars.length);
        }
        document.getElementById('inv-code-input').value = code;
    }

    function toLocalDatetimeInputValue(dateObj) {
        const d = dateObj instanceof Date ? dateObj : new Date(dateObj);
        const pad = n => String(n).padStart(2, '0');
        return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
    }

    // Pencarian akun customer: cocokkan email atau nama panggilan (full_name).
    function findCustomerProfile(query) {
        const key = String(query || '').trim().toLowerCase();
        if (!key) return null;

        const profiles = state.profiles || [];
        return profiles.find(p => (p.email || '').toLowerCase() === key)
            || profiles.find(p => (p.full_name || '').trim().toLowerCase() === key)
            || null;
    }

    function getCustomerProfilesMatching(query) {
        const key = String(query || '').trim().toLowerCase();
        // Akun LINE bisa tidak punya email. Jangan buang profil seperti itu,
        // cukup buang profil yang nama dan emailnya sama-sama kosong.
        const profiles = (state.profiles || []).filter(p =>
            (p.email || '').trim() !== '' || (p.full_name || '').trim() !== ''
        );
        if (!key) return profiles.slice(0, 6);

        return profiles
            .filter(p => (p.email || '').toLowerCase().includes(key) || (p.full_name || '').toLowerCase().includes(key))
            .slice(0, 8);
    }

    function getCustomerEmailForUserId(userId) {
        if (!userId) return '';
        const profile = (state.profiles || []).find(p => p.user_id === userId);
        return profile ? (profile.email || '') : '';
    }

    function setInvoiceCustomerSelection(profile) {
        const uidInput = document.getElementById('inv-customer-user-id');
        const textInput = document.getElementById('inv-customer-email-input');
        const chip = document.getElementById('inv-customer-selected');
        const label = document.getElementById('inv-customer-selected-label');
        const box = document.getElementById('inv-customer-suggestions');

        if (!profile) {
            if (uidInput) uidInput.value = '';
            chip?.classList.add('hidden');
            chip?.classList.remove('flex');
            return;
        }

        if (uidInput) uidInput.value = profile.user_id || '';
        if (textInput) textInput.value = (profile.full_name || '').trim() || profile.email || '';
        if (label) {
            const name = (profile.full_name || '').trim() || 'Customer';
            label.textContent = `${name}, ${profile.email || 'tanpa email'}`;
        }
        chip?.classList.remove('hidden');
        chip?.classList.add('flex');
        box?.classList.add('hidden');
    }

    function clearInvoiceCustomerSelection() {
        state.invoiceCustomerCleared = true;
        setInvoiceCustomerSelection(null);
        const textInput = document.getElementById('inv-customer-email-input');
        if (textInput) {
            textInput.value = '';
            textInput.dataset.cleared = '1';
        }
    }

    function renderInvoiceCustomerSuggestions(query) {
        const box = document.getElementById('inv-customer-suggestions');
        if (!box) return;

        // Mengetik lagi berarti pilihan sebelumnya batal.
        state.invoiceCustomerCleared = false;
        const uidInput = document.getElementById('inv-customer-user-id');
        if (uidInput) uidInput.value = '';
        document.getElementById('inv-customer-selected')?.classList.add('hidden');

        const matches = getCustomerProfilesMatching(query);
        if (matches.length === 0) {
            box.classList.remove('hidden');
            box.innerHTML = '<div class="px-3 py-2.5 text-[11px] text-slate-400 font-semibold">Tidak ada akun yang cocok. Cek ejaan nama panggilan atau email customer.</div>';
            return;
        }

        box.classList.remove('hidden');
        box.innerHTML = matches.map(p => {
            const name = (p.full_name || '').trim() || 'Tanpa nama panggilan';
            return `<button type="button" data-act="pickInvoiceCustomer" data-act-args="${encodeURIComponent(JSON.stringify([(escapeHtml(p.user_id))]))}" class="w-full text-left px-3 py-2 hover:bg-lilac-50 border-b border-slate-100 last:border-0">
                <span class="block text-xs font-extrabold text-slate-800 truncate">${escapeHtml(name)}</span>
                <span class="block text-[10px] text-slate-400 truncate">${escapeHtml(p.email || 'Akun LINE tanpa email')}</span>
            </button>`;
        }).join('');
    }

    function pickInvoiceCustomer(userId) {
        const profile = (state.profiles || []).find(p => p.user_id === userId);
        if (!profile) return;
        state.invoiceCustomerCleared = false;
        setInvoiceCustomerSelection(profile);
    }

    function renderInvoiceCustomerOptions(selectedUserId = '') {
        state.invoiceCustomerCleared = false;

        const uidInput = document.getElementById('inv-customer-user-id');
        const textInput = document.getElementById('inv-customer-email-input');
        const chip = document.getElementById('inv-customer-selected');
        const box = document.getElementById('inv-customer-suggestions');

        if (uidInput) uidInput.value = '';
        if (textInput) {
            textInput.value = '';
            delete textInput.dataset.cleared;
        }
        const label = document.getElementById('inv-customer-selected-label');
        if (label) label.textContent = '';
        chip?.classList.add('hidden');
        chip?.classList.remove('flex');
        box?.classList.add('hidden');

        const profile = selectedUserId ? (state.profiles || []).find(p => p.user_id === selectedUserId) : null;
        if (profile) setInvoiceCustomerSelection(profile);

        const note = document.getElementById('inv-customer-link-note');
        if (note) {
            const known = (state.profiles || []).filter(p =>
                (p.email || '').trim() !== '' || (p.full_name || '').trim() !== ''
            ).length;
            note.innerHTML = known > 0
                ? `Cari pakai <strong>nama panggilan</strong> atau email dari <strong>${known} akun customer</strong>. Tagihan langsung muncul di halaman <strong>Profil Saya</strong> mereka tanpa perlu menulis kode.`
                : 'Belum ada akun customer terdaftar. Kosongkan kolom ini untuk membuat tagihan tanpa akun.';
        }
    }

    function syncInvoiceGroupInput(value) {
        const select = document.getElementById('inv-group-input');
        const note = document.getElementById('inv-group-note');
        const scoped = getScopedAdminGroup();
        const group = scoped || (value === 'boy' ? 'boy' : 'girl');
        if (select) {
            select.value = group;
            select.disabled = Boolean(scoped);
        }
        if (note) {
            note.textContent = scoped
                ? `${scopedAdminRoleLabel()} hanya bisa membuat dan mengelola tagihan ${groupLabel(scoped)}.`
                : 'Grup menentukan data tagihan masuk ke cashflow Girl Group atau Boy Group setelah Lunas.';
        }
    }

    function openInvoiceModal() {
        document.getElementById('invoice-modal-title').textContent = 'Buat Kode Tagihan Baru';
        document.getElementById('edit-invoice-id').value = '';
        generateRandomInvoiceCode();
        renderInvoiceCustomerOptions('');
        document.getElementById('inv-customer-input').value = '';
        const newContactInput = document.getElementById('inv-admin-contact-input');
        if (newContactInput) newContactInput.value = '';
        document.getElementById('inv-batch-input').value = '';
        syncInvoiceGroupInput('girl');
        document.getElementById('inv-amount-input').value = '';
        const costReset = document.getElementById('inv-cost-input');
        if (costReset) costReset.value = '';
        const weightReset = document.getElementById('inv-weight-input');
        if (weightReset) weightReset.value = '';
        document.getElementById('inv-status-input').value = 'Belum Bayar';
        document.getElementById('inv-created-at-input').value = toLocalDatetimeInputValue(new Date());
        document.getElementById('inv-items-input').value = '';
        document.getElementById('inv-shopee-link-input').value = '';
        document.getElementById('inv-note-input').value = '';
        document.getElementById('inv-tracking-input').value = '';
        document.getElementById('inv-delivery-option-input').value = '';
        toggleInvoiceShopeeLinkVisibility();
        openModal('invoice-modal');
    }

    // Buat tagihan manual langsung dari permintaan gabung packing. Form yang
    // sudah ada dipakai lagi, hanya diisi nama, kontak, dan daftar barangnya.
    function openMergeInvoiceModal(mergeId) {
        const merge = (state.stockpileMerges || []).find(row => row.id === mergeId);
        if (!merge) return;

        openInvoiceModal();

        const profile = (state.profiles || []).find(p => p.user_id === merge.user_id) || null;
        if (profile) {
            state.invoiceCustomerCleared = false;
            setInvoiceCustomerSelection(profile);
            const nameInput = document.getElementById('inv-customer-input');
            if (nameInput && !nameInput.value.trim()) {
                nameInput.value = (profile.full_name || '').trim() || profile.email || '';
            }
            const contactInput = document.getElementById('inv-admin-contact-input');
            if (contactInput && !contactInput.value.trim()) contactInput.value = (profile.contact || '').trim();
        }

        const codes = merge.invoice_codes || [];
        const rows = codes
            .map(code => (state.invoices || []).find(inv => inv.invoice_code === code))
            .filter(Boolean);

        const itemsInput = document.getElementById('inv-items-input');
        if (itemsInput) {
            itemsInput.value = rows.length
                ? rows.map(inv => `${inv.invoice_code}: ${inv.items_desc || 'Barang titipan'}`).join('\n')
                : `Gabung packing: ${codes.join(', ')}`;
        }

        const batchSource = rows.find(inv => (inv.batch_info || '').trim());
        if (batchSource) {
            document.getElementById('inv-batch-input').value = batchSource.batch_info;
            syncInvoiceGroupInput(getInvoiceGroup(batchSource));
        }

        const noteInput = document.getElementById('inv-note-input');
        if (noteInput) noteInput.value = `Tagihan gabung packing untuk ${codes.join(', ')}.`;

        document.getElementById('inv-delivery-option-input').value = 'co_shopee';
        toggleInvoiceShopeeLinkVisibility();
    }

    function openEditInvoiceModal(id) {
        const inv = state.invoices.find(i => i.id === id);
        if (!inv) return;
        document.getElementById('invoice-modal-title').textContent = 'Edit Tagihan Customer';
        document.getElementById('edit-invoice-id').value = inv.id;
        document.getElementById('inv-code-input').value = inv.invoice_code;
        document.getElementById('inv-customer-input').value = inv.customer_name || '';
        const editContactInput = document.getElementById('inv-admin-contact-input');
        if (editContactInput) editContactInput.value = inv.customer_contact || '';
        renderInvoiceCustomerOptions(inv.user_id || '');
        document.getElementById('inv-batch-input').value = inv.batch_info || '';
        syncInvoiceGroupInput(getInvoiceGroup(inv));
        document.getElementById('inv-amount-input').value = getInvoiceBaseAmount(inv);
        const costInput = document.getElementById('inv-cost-input');
        if (costInput) costInput.value = Number(inv.cost_amount) > 0 ? Number(inv.cost_amount) : '';
        const weightInput = document.getElementById('inv-weight-input');
        if (weightInput) weightInput.value = inv.weight_grams ? Number(inv.weight_grams) : '';
        document.getElementById('inv-status-input').value = inv.status || 'Belum Bayar';
        document.getElementById('inv-created-at-input').value = toLocalDatetimeInputValue(inv.created_at ? new Date(inv.created_at) : new Date());
        document.getElementById('inv-items-input').value = inv.items_desc || '';
        document.getElementById('inv-shopee-link-input').value = inv.shopee_link || '';
        document.getElementById('inv-note-input').value = inv.admin_note || '';
        document.getElementById('inv-tracking-input').value = inv.tracking_number || '';
        document.getElementById('inv-delivery-option-input').value = inv.delivery_option || '';
        toggleInvoiceShopeeLinkVisibility();
        openModal('invoice-modal');
    }

    async function handleSaveInvoice(e) {
        e.preventDefault();
        if (!state.user || !sb) return;

        const id = document.getElementById('edit-invoice-id').value;
        const existingInv = id ? state.invoices.find(i => i.id === id) : null;
        if (!existingInv && !adminCan('orders')) {
            showToast('Akun admin ini tidak punya akses ke modul Pesanan.', 'error');
            return;
        }
        if (existingInv && !adminCan('orders') && !adminCan('finance')) {
            showToast('Akun admin ini tidak punya akses ke modul Pesanan atau Keuangan.', 'error');
            return;
        }
        const rawShopee = document.getElementById('inv-shopee-link-input').value.trim();
        const shopeeHref = safeShopeeUrl(normalizeUrl(rawShopee));
        if (rawShopee && !shopeeHref) {
            showToast('Link harus berupa alamat http atau https yang valid.', 'error');
            return;
        }
        const createdInputVal = document.getElementById('inv-created-at-input').value;
        const createdAtIso = createdInputVal ? new Date(createdInputVal).toISOString() : new Date().toISOString();
        const newStatus = document.getElementById('inv-status-input').value;
        const deliveryOption = document.getElementById('inv-delivery-option-input').value || null;
        const weightValue = Number(document.getElementById('inv-weight-input')?.value || 0);
        const weightGrams = weightValue > 0 ? Math.round(weightValue) : null;

        const scopedGroup = getScopedAdminGroup();
        const invoiceGroup = scopedGroup || (document.getElementById('inv-group-input')?.value === 'boy' ? 'boy' : 'girl');
        if (existingInv && !canAdminSeeGroup(getInvoiceGroup(existingInv))) {
            showToast(`${scopedAdminRoleLabel()} hanya bisa mengelola tagihan ${groupLabel(scopedGroup)}.`, 'error');
            return;
        }

        const payload = {
            invoice_code: document.getElementById('inv-code-input').value.trim().toUpperCase(),
            customer_name: document.getElementById('inv-customer-input').value.trim(),
            batch_info: document.getElementById('inv-batch-input').value.trim(),
            group_type: invoiceGroup,
            amount: Number(document.getElementById('inv-amount-input').value) || 0,
            cost_amount: Number(document.getElementById('inv-cost-input')?.value) || 0,
            weight_grams: weightGrams,
            status: newStatus,
            created_at: createdAtIso,
            items_desc: document.getElementById('inv-items-input').value.trim(),
            shopee_link: shopeeHref,
            admin_note: document.getElementById('inv-note-input').value.trim(),
            tracking_number: document.getElementById('inv-tracking-input').value.trim(),
            customer_contact: (document.getElementById('inv-admin-contact-input')?.value || '').trim(),
            delivery_option: deliveryOption
        };

        // Ditimbun = tidak ada link Shopee
        if (deliveryOption === 'ditimbun') payload.shopee_link = '';

        if (newStatus === 'Lunas') {
            const lunasTimestamp = (existingInv && existingInv.status === 'Lunas' && existingInv.lunas_at)
                ? existingInv.lunas_at
                : new Date(serverNow()).toISOString();
            const previewCalc = calculateInvoicePenalty({ ...payload, lunas_at: lunasTimestamp });
            payload.lunas_at = lunasTimestamp;
            payload.late_days = previewCalc.lateDays;
            payload.penalty_amount = previewCalc.penalty;
        } else {
            payload.lunas_at = null;
            payload.late_days = 0;
            payload.penalty_amount = 0;
        }

        // Hubungkan tagihan ke akun customer (nama panggilan atau email), supaya otomatis
        // muncul di halaman "Profil Saya" miliknya tanpa perlu mengetik kode tagihan.
        const selectedUserId = (document.getElementById('inv-customer-user-id')?.value || '').trim();
        const typedQuery = (document.getElementById('inv-customer-email-input')?.value || '').trim();

        let linkedProfile = null;
        if (selectedUserId) {
            linkedProfile = (state.profiles || []).find(p => p.user_id === selectedUserId) || null;
        } else if (typedQuery) {
            // Dicocokkan persis ke seluruh daftar profil (bukan hanya 8 saran teratas),
            // supaya nama yang sama-sama muncul di saran tetap terdeteksi ambigu.
            const candidates = (state.profiles || []).filter(p =>
                (p.email || '').toLowerCase() === typedQuery.toLowerCase()
                || (p.full_name || '').trim().toLowerCase() === typedQuery.toLowerCase()
            );

            if (candidates.length > 1) {
                showToast(`Ada ${candidates.length} akun bernama "${typedQuery}". Pilih salah satu dari daftar saran (pakai email) supaya tidak salah akun.`, 'error');
                return;
            }

            if (candidates.length === 0) {
                showToast(`Akun customer "${typedQuery}" tidak ditemukan. Cek nama panggilan/emailnya, atau kosongkan kolom akun.`, 'error');
                return;
            }

            linkedProfile = candidates[0];
        }

        if (linkedProfile) {
            payload.user_id = linkedProfile.user_id;
            if (!payload.customer_name && (linkedProfile.full_name || '').trim()) payload.customer_name = linkedProfile.full_name.trim();
        } else if (state.invoiceCustomerCleared) {
            payload.user_id = null;
        } else if (existingInv && existingInv.user_id) {
            // Edit tanpa mengubah kolom akun: jangan sampai tautannya hilang.
            payload.user_id = existingInv.user_id;
        } else {
            payload.user_id = null;
        }

        if (existingInv) {
            const moneyChanged = ['amount', 'cost_amount', 'penalty_amount', 'discount_amount']
                .some(key => Number(payload[key] ?? 0) !== Number(existingInv[key] ?? 0));
            if (moneyChanged && !await requireAdminReauth(`Perubahan nominal tagihan ${existingInv.invoice_code} butuh password admin.`)) return;
        }

        state.invoiceCustomerCleared = false;

        closeModal('invoice-modal');

        const { error } = await sb.rpc('admin_save_invoice', { p_id: id || null, p_data: payload });

        if (error) {
            console.error(error);
            if (typeof reportDeniedAccess === 'function') reportDeniedAccess('Simpan tagihan', error);
            showToast(error.message || 'Gagal menyimpan tagihan (pastikan kolom SQL sudah dibuat).', 'error');
        } else {
            await fetchAllData();
            notifyTelegramOrder(payload.invoice_code);
            showToast(payload.user_id
                ? `Tagihan ${payload.invoice_code} tersimpan & sudah muncul di Profil Saya customer.`
                : `Tagihan ${payload.invoice_code} berhasil disimpan!`);
        }
    }

    function openConfirmLunasModal(id) {
        const inv = state.invoices.find(i => i.id === id);
        if (!inv) return;
        const calc = calculateInvoicePenalty(inv);

        document.getElementById('lunas-invoice-id').value = inv.id;
        document.getElementById('lunas-modal-subtitle').textContent = `${inv.invoice_code} • ${inv.customer_name}`;
        document.getElementById('lunas-base-amount').textContent = formatRupiah(calc.baseAmount);
        document.getElementById('lunas-penalty-label').textContent = inv.delivery_option === 'ditimbun'
            ? 'Denda (barang ditimbun bebas denda)'
            : `Denda Keterlambatan (${calc.lateDays} hari)`;
        document.getElementById('lunas-penalty-amount').textContent = calc.penalty > 0 ? `+ ${formatRupiah(calc.penalty)}` : 'Rp 0';
        document.getElementById('lunas-total-amount').textContent = formatRupiah(calc.totalAmount);
        document.getElementById('lunas-shopee-link-input').value = inv.shopee_link || '';
        document.getElementById('lunas-delivery-option-input').value = inv.delivery_option || '';
        toggleLunasShopeeVisibility();
        openModal('confirm-lunas-modal');
    }

    async function handleConfirmLunasSubmit(e) {
        e.preventDefault();
        if (!state.user || !sb) return;

        const id = document.getElementById('lunas-invoice-id').value;
        const inv = state.invoices.find(i => i.id === id);
        const lunasDeliveryOption = document.getElementById('lunas-delivery-option-input').value || null;
        const rawShopee = lunasDeliveryOption === 'ditimbun'
            ? ''
            : document.getElementById('lunas-shopee-link-input').value.trim();

        const shopeeHref = safeShopeeUrl(normalizeUrl(rawShopee));
        if (rawShopee && !shopeeHref) {
            showToast('Link harus berupa alamat http atau https yang valid.', 'error');
            return;
        }

        // Set Lunas mengubah uang customer, jadi password admin diminta sekali lagi.
        if (!await requireAdminReauth(`Konfirmasi Lunas untuk ${inv?.invoice_code || 'tagihan ini'} butuh password admin.`)) return;

        const nowIso = new Date(serverNow()).toISOString();

        const finalCalc = inv
            ? calculateInvoicePenalty({ ...inv, status: 'Lunas', lunas_at: nowIso })
            : { lateDays: 0, penalty: 0 };

        const payload = {
            status: 'Lunas',
            lunas_at: nowIso,
            late_days: finalCalc.lateDays,
            penalty_amount: finalCalc.penalty,
            delivery_option: lunasDeliveryOption,
            shopee_link: shopeeHref
        };

        closeModal('confirm-lunas-modal');

        const { error } = await sb.rpc('admin_save_invoice', { p_id: id, p_data: payload });
        if (error) {
            console.error(error);
            showToast('Gagal mengonfirmasi Lunas.', 'error');
        } else {
            await fetchAllData();
            notifyTelegramOrder(inv && inv.invoice_code);
            showToast(lunasDeliveryOption === 'ditimbun'
                ? 'Tagihan dikonfirmasi Lunas! Customer memilih ditimbun, tidak ada link Shopee.'
                : 'Tagihan dikonfirmasi Lunas! Perhitungan denda dihentikan & link Shopee siap.');
        }
    }

    async function quickUpdateInvoiceStatus(id, newStatus) {
        if (!state.user || !sb) return;
        if (!adminCan('orders')) {
            showToast('Akun admin ini tidak punya akses ke modul Pesanan.', 'error');
            return;
        }
        const inv = state.invoices.find(i => i.id === id);
        if (newStatus === 'Lunas' || inv?.status === 'Lunas') {
            if (!await requireAdminReauth(`Mengubah status Lunas tagihan ${inv?.invoice_code || 'ini'} butuh password admin.`)) {
                await fetchAllData();
                return;
            }
        }
        const updateData = { status: newStatus };
        if (newStatus !== 'Lunas') {
            updateData.lunas_at = null;
            updateData.late_days = 0;
            updateData.penalty_amount = 0;
        }
        const { error } = await sb.rpc('admin_save_invoice', { p_id: id, p_data: updateData });
        if (error) {
            if (typeof reportDeniedAccess === 'function') reportDeniedAccess('Ubah status tagihan', error);
            showToast('Gagal memperbarui status tagihan.', 'error');
        } else {
            await fetchAllData();
            notifyTelegramOrder(inv && inv.invoice_code);
            showToast(`Status tagihan diubah ke ${newStatus}`);
        }
    }

    // Payment Settings Modal
    function openPaymentSettingsModal() {
        if (!isOwnerSession()) {
            showToast('Hanya owner yang bisa mengatur QRIS dan rekening.', 'error');
            return;
        }
        document.getElementById('admin-qris-url').value = state.paymentSettings.qris_url || '';
        document.getElementById('admin-payment-note').value = state.paymentSettings.payment_note || '';
        document.getElementById('admin-shopee-packing-url').value = state.paymentSettings.shopee_packing_url || '';
        document.getElementById('admin-order-expiry-hours').value = state.paymentSettings.order_expiry_hours || 24;
        syncAdminQrisPreview();

        const listEl = document.getElementById('admin-payment-methods-list');
        listEl.innerHTML = '';
        const methods = state.paymentSettings.payment_methods || [];
        if (methods.length === 0) {
            addPaymentMethodRow();
        } else {
            methods.forEach(m => addPaymentMethodRow(m.label, m.number, m.holder));
        }
        openModal('payment-settings-modal');
    }

    function syncAdminQrisPreview() {
        const url = document.getElementById('admin-qris-url').value.trim();
        const img = document.getElementById('admin-qris-preview');
        if (url) {
            img.src = url;
            img.classList.remove('hidden');
        } else {
            img.classList.add('hidden');
        }
    }

    function addPaymentMethodRow(label = '', number = '', holder = '') {
        const listEl = document.getElementById('admin-payment-methods-list');
        const row = document.createElement('div');
        row.className = 'payment-method-row grid grid-cols-12 gap-2 items-center bg-slate-50 p-2.5 rounded-2xl border border-slate-200';
        row.innerHTML = `
            <input type="text" placeholder="Bank/Wallet" value="${escapeHtml(label)}" class="pm-label col-span-3 px-2.5 py-2 rounded-xl bg-white border border-slate-200 text-xs font-bold">
            <input type="text" placeholder="No. Rekening/HP" value="${escapeHtml(number)}" class="pm-number col-span-4 px-2.5 py-2 rounded-xl bg-white border border-slate-200 text-xs font-bold">
            <input type="text" placeholder="Atas Nama" value="${escapeHtml(holder)}" class="pm-holder col-span-4 px-2.5 py-2 rounded-xl bg-white border border-slate-200 text-xs font-medium">
            <button type="button" data-act="removeParentRow" data-act-args="${encodeURIComponent(JSON.stringify(['$this']))}" class="col-span-1 p-1.5 text-rose-500 hover:bg-rose-50 rounded-lg flex justify-center">
                <i data-lucide="x" class="w-4 h-4"></i>
            </button>
        `;
        listEl.appendChild(row);
        lucide.createIcons();
    }

    async function handleUploadAdminQris(e) {
        const file = e.target.files?.[0];
        if (!file || !sb || !state.user) return;
        if (!isOwnerSession()) {
            showToast('Hanya owner yang bisa mengubah QRIS dan rekening.', 'error');
            return;
        }

        showToast('Mengunggah gambar QRIS...');
        try {
            const fileExt = file.name.split('.').pop() || 'png';
            const filePath = `qris/qris-piciquw-${Date.now()}.${fileExt}`;
            const { error } = await sb.storage.from(STORAGE_BUCKET).upload(filePath, file, { cacheControl: '31536000', upsert: true });
            if (error) throw error;

            const { data: pubData } = sb.storage.from(STORAGE_BUCKET).getPublicUrl(filePath);
            document.getElementById('admin-qris-url').value = pubData.publicUrl;
            syncAdminQrisPreview();
            showToast('Gambar QRIS siap! Klik Simpan Pengaturan.');
        } catch (err) {
            console.error(err);
            showToast('Gagal upload gambar QRIS.', 'error');
        }
    }

    async function handleSavePaymentSettings(e) {
        e.preventDefault();
        if (!state.user || !sb) return;
        if (!isOwnerSession()) {
            showToast('Hanya owner yang bisa mengatur QRIS dan rekening.', 'error');
            return;
        }

        const packingUrl = document.getElementById('admin-shopee-packing-url').value.trim();
        const packingHref = safeShopeeUrl(normalizeUrl(packingUrl));
        if (packingUrl && !packingHref) {
            showToast('Link packing harus berupa alamat http atau https yang valid.', 'error');
            return;
        }

        // Rekening dan QRIS menentukan tujuan transfer customer, jadi diverifikasi ulang.
        if (!await requireAdminReauth('Mengubah rekening, QRIS, atau link Shopee butuh password admin.')) return;

        const methods = [];
        document.querySelectorAll('.payment-method-row').forEach(row => {
            const label = row.querySelector('.pm-label').value.trim();
            const number = row.querySelector('.pm-number').value.trim();
            const holder = row.querySelector('.pm-holder').value.trim();
            if (label && number) methods.push({ label, number, holder });
        });

        const payload = {
            id: 'default',
            qris_url: document.getElementById('admin-qris-url').value.trim(),
            payment_methods: methods,
            payment_note: document.getElementById('admin-payment-note').value.trim(),
            order_expiry_hours: Math.min(168, Math.max(1, Math.round(Number(document.getElementById('admin-order-expiry-hours').value) || 24))),
            shopee_packing_url: packingHref
        };

        let { error } = await sb.from('payment_settings').upsert(payload);
        // Database lama belum punya kolom shopee_packing_url: simpan sisanya dulu,
        // lalu beri tahu admin untuk menjalankan file SQL-nya.
        let linkColumnMissing = false;
        if (error && /shopee_packing_url/i.test(String(error.message || ''))) {
            linkColumnMissing = true;
            delete payload.shopee_packing_url;
            ({ error } = await sb.from('payment_settings').upsert(payload));
        }

        if (error) {
            console.error(error);
            showToast('Gagal menyimpan pengaturan pembayaran.', 'error');
        } else {
            closeModal('payment-settings-modal');
            await fetchAllData();
            showToast(linkColumnMissing
                ? 'Tersimpan, tapi link Shopee default belum bisa disimpan. Jalankan supabase/shopee-packing-default.sql dulu.'
                : 'Pengaturan QRIS, rekening & link Shopee berhasil disimpan!',
                linkColumnMissing ? 'error' : undefined);
        }
    }

    // ==================== LOG AKTIVITAS (ADMIN) ====================
    function renderAuditLog() {
        const list = document.getElementById('audit-log-list');
        if (!list) return;

        if (!state.auditLog.length) {
            list.innerHTML = '<p class="text-xs text-slate-400 font-medium text-center py-6">Belum ada aktivitas tercatat.</p>';
            return;
        }

        const tableLabels = {
            products: 'Produk', product_variants: 'Varian produk', invoices: 'Tagihan',
            vouchers: 'Voucher', batches: 'Batch', qna_categories: 'Kategori QnA',
            qna_items: 'QnA', market_sections: 'Section', market_section_products: 'Isi section',
            admins: 'Admin', auth: 'Login', access: 'Akses', akses: 'Akses',
            refunds: 'Refund', broadcast_campaigns: 'Broadcast', payment_settings: 'Pembayaran'
        };
        const actionLabels = {
            insert: 'menambah', update: 'mengubah', delete: 'menghapus',
            login: 'login', login_failed: 'login gagal', permission_denied: 'akses ditolak',
            admin_changed: 'admin diubah', amount_changed: 'nominal diubah',
            invoice_deleted: 'tagihan dihapus', refund_created: 'refund dibuat',
            refund_updated: 'refund diubah', refund_deleted: 'refund dihapus',
            broadcast_cancelled: 'broadcast dibatalkan', broadcast_deleted: 'broadcast dihapus'
        };
        const actionColors = {
            insert: 'bg-tosca-50 text-tosca-700 border-tosca-200',
            update: 'bg-amber-50 text-amber-700 border-amber-200',
            delete: 'bg-rose-50 text-rose-700 border-rose-200',
            login: 'bg-sky-50 text-sky-700 border-sky-200',
            login_failed: 'bg-rose-50 text-rose-700 border-rose-200',
            permission_denied: 'bg-rose-50 text-rose-700 border-rose-200',
            admin_changed: 'bg-purple-50 text-purple-700 border-purple-200',
            amount_changed: 'bg-amber-50 text-amber-700 border-amber-200',
            invoice_deleted: 'bg-rose-50 text-rose-700 border-rose-200',
            refund_created: 'bg-amber-50 text-amber-700 border-amber-200',
            refund_updated: 'bg-amber-50 text-amber-700 border-amber-200',
            refund_deleted: 'bg-rose-50 text-rose-700 border-rose-200'
        };
        const categoryLabels = { auth: 'Autentikasi', access: 'Akses', admin: 'Admin', money: 'Uang', activity: 'Aktivitas' };

        list.innerHTML = state.auditLog.map(row => {
            const table = tableLabels[row.table_name] || row.table_name;
            const action = actionLabels[row.action] || row.action;
            const color = actionColors[row.action] || 'bg-slate-50 text-slate-600 border-slate-200';
            const category = categoryLabels[row.category] || row.category || '';
            const severity = row.severity === 'critical' ? 'Kritis' : (row.severity === 'warning' ? 'Perhatian' : '');
            return `
                <div class="flex items-start gap-2.5 p-2.5 rounded-xl border border-slate-200 bg-white">
                    <span class="px-2 py-0.5 rounded-lg border text-[10px] font-extrabold shrink-0 ${color}">${escapeHtml(action)}</span>
                    <div class="min-w-0 flex-1">
                        <p class="text-[11px] font-bold text-slate-700 break-words">${escapeHtml(table)}${row.summary ? ` · ${escapeHtml(row.summary)}` : ''}</p>
                        <p class="text-[10px] text-slate-400 font-semibold break-words">${row.category ? escapeHtml(category) + ' · ' : ''}${severity ? escapeHtml(severity) + ' · ' : ''}${escapeHtml(row.actor_email || '-')} · ${escapeHtml(formatTimestampOrRaw(row.created_at, '-'))}</p>
                    </div>
                </div>`;
        }).join('');
    }

    function openAuditLog() {
        if (!state.user) return;
        renderAuditLog();
        openModal('audit-log-modal');
    }

    // ==================== DAFTAR PELANGGAN (ADMIN) ====================
    function renderCustomerList() {
        const list = document.getElementById('dash-customer-list');
        if (!list) return;

        const query = (document.getElementById('dash-customer-search')?.value || '').toLowerCase().trim();
        const segment = document.getElementById('dash-customer-segment')?.value || 'all';
        const templateKey = document.getElementById('dash-customer-wa-template')?.value || 'followup';
        const profiles = (state.profiles || []).filter(p => {
            const matchQuery = !query
                || (p.full_name || '').toLowerCase().includes(query)
                || (p.email || '').toLowerCase().includes(query)
                || (p.contact || '').toLowerCase().includes(query);
            if (!matchQuery) return false;
            if (segment === 'all') return true;
            const paidCount = (state.invoices || []).filter(inv => inv.user_id === p.user_id && inv.status === 'Lunas').length;
            return segment === 'repeat' ? paidCount >= 2 : paidCount < 2;
        });

        if (profiles.length === 0) {
            list.innerHTML = '<p class="text-xs text-slate-400 font-medium">Tidak ada customer pada filter ini.</p>';
            return;
        }

        const visibleProfiles = profiles.slice(0, state.customerLimit);

        list.innerHTML = visibleProfiles.map(p => {
            const orders = (state.invoices || []).filter(inv => inv.user_id === p.user_id);
            const paid = orders.filter(inv => inv.status === 'Lunas');
            const total = paid.reduce((sum, inv) => sum + calculateInvoicePenalty(inv).totalAmount, 0);
            const lastOrder = orders.reduce((latest, inv) => {
                const t = inv.created_at ? new Date(inv.created_at).getTime() : 0;
                return t > latest ? t : latest;
            }, 0);
            const isRepeat = paid.length >= 2;
            const chatUrl = guessChatUrl(p.contact);
            const waUrl = buildCustomerWhatsAppUrl(p, templateKey);

            return `
                <div class="flex items-center gap-2 p-2 rounded-xl bg-slate-50">
                    <div class="min-w-0 flex-1">
                        <div class="flex flex-wrap items-center gap-1.5">
                            <p class="text-xs font-extrabold text-slate-800 truncate">${escapeHtml(p.full_name || 'Tanpa nama')}</p>
                            <span class="px-2 py-0.5 rounded-full border text-[9px] font-extrabold ${isRepeat ? 'bg-tosca-50 text-tosca-700 border-tosca-200' : 'bg-slate-100 text-slate-500 border-slate-200'}">${isRepeat ? 'Repeat' : 'Baru'}</span>
                        </div>
                        <p class="text-[10px] text-slate-400 truncate">${escapeHtml(p.email || '-')}${p.contact ? ` • ${escapeHtml(p.contact)}` : ''}</p>
                        <p class="text-[10px] font-bold text-slate-500">${orders.length} pesanan · ${formatRupiah(total)} lunas · terakhir ${lastOrder ? escapeHtml(opsTime(lastOrder)) : '-'}</p>
                    </div>
                    <button type="button" data-act="openCustomerDetail" data-act-args="${encodeURIComponent(JSON.stringify([(p.user_id)]))}" class="px-2.5 py-1.5 rounded-lg bg-lilac-50 border border-lilac-200 text-[10px] font-extrabold text-lilac-700 shrink-0">Detail</button>
                    ${waUrl ? `<a href="${escapeHtml(waUrl)}" target="_blank" rel="noopener" class="px-2.5 py-1.5 rounded-lg bg-emerald-50 border border-emerald-200 text-[10px] font-extrabold text-emerald-700 shrink-0">WA</a>` : (chatUrl ? `<a href="${escapeHtml(chatUrl)}" target="_blank" rel="noopener" class="px-2.5 py-1.5 rounded-lg bg-white border border-slate-200 text-[10px] font-extrabold text-slate-600 shrink-0">Chat</a>` : '')}
                </div>`;
        }).join('') + (profiles.length > visibleProfiles.length
            ? `<button type="button" data-load-more="customers" class="w-full py-2 rounded-xl bg-white border border-slate-200 text-[11px] font-extrabold text-slate-600 hover:bg-slate-50 transition">Tampilkan lebih banyak (${visibleProfiles.length}/${profiles.length})</button>`
            : '');
    }

    // ==================== VARIAN PRODUK (ADMIN) ====================
    // Baris varian di form produk. Disimpan ke tabel product_variants saat produk disimpan.
    function renderProductVariantRows(variants) {
        const wrap = document.getElementById('product-variant-rows');
        if (!wrap) return;

        wrap.innerHTML = '';
        (variants || []).forEach(variant => addProductVariantRow(variant));
        updateProductVariantSummary();
    }

    function addProductVariantRow(variant) {
        const wrap = document.getElementById('product-variant-rows');
        if (!wrap) return;

        const row = document.createElement('div');
        row.className = 'flex items-center gap-1.5';
        row.dataset.variantId = variant?.id || '';
        row.innerHTML = `
            <input type="text" data-variant-name maxlength="80" placeholder="Nama varian (mis. JIYU SET)" value="${escapeHtml(variant?.name || '')}" class="flex-1 min-w-0 px-3 py-2 rounded-xl bg-white border border-orange-200 focus:border-orange-500 outline-none text-xs font-bold text-slate-800">
            <input type="number" data-variant-price min="0" step="500" placeholder="Harga" value="${variant ? Number(variant.price) : ''}" class="w-24 px-2.5 py-2 rounded-xl bg-white border border-orange-200 focus:border-orange-500 outline-none text-xs font-extrabold text-slate-800">
            <input type="number" data-variant-stock min="0" step="1" placeholder="Stok" value="${variant ? Number(variant.stock) : ''}" class="w-16 px-2.5 py-2 rounded-xl bg-white border border-orange-200 focus:border-orange-500 outline-none text-xs font-extrabold text-slate-800">
            <button type="button" data-variant-remove class="w-8 h-8 rounded-xl bg-rose-50 hover:bg-rose-100 text-rose-600 text-xs font-black shrink-0 transition">✕</button>`;

        wrap.appendChild(row);
        updateProductVariantSummary();
    }

    function updateProductVariantSummary() {
        const note = document.getElementById('product-variant-note');
        if (!note) return;

        const count = document.querySelectorAll('#product-variant-rows > div').length;
        note.textContent = count > 0
            ? `${count} varian. Harga produk = varian termurah, stok produk = total stok semua varian.`
            : 'Kosongkan kalau produk ini tidak punya varian.';
    }

    function collectProductVariantRows() {
        return Array.from(document.querySelectorAll('#product-variant-rows > div'))
            .map(row => ({
                id: row.dataset.variantId || null,
                name: (row.querySelector('[data-variant-name]')?.value || '').trim(),
                price: Math.max(0, Number(row.querySelector('[data-variant-price]')?.value) || 0),
                stock: Math.max(0, Math.floor(Number(row.querySelector('[data-variant-stock]')?.value) || 0))
            }))
            .filter(variant => variant.name !== '');
    }

    async function syncProductVariants(productId, draft) {
        const existing = state.productVariants.filter(v => v.product_id === productId);
        const keepIds = new Set(draft.filter(v => v.id).map(v => v.id));
        const removed = existing.filter(v => !keepIds.has(v.id)).map(v => v.id);

        if (removed.length > 0) {
            const { error } = await sb.from('product_variants').delete().in('id', removed);
            if (error) throw error;
        }

        for (let index = 0; index < draft.length; index += 1) {
            const variant = draft[index];
            const payload = {
                product_id: productId,
                name: variant.name,
                price: variant.price,
                stock: variant.stock,
                display_order: index + 1,
                is_active: true
            };

            const { error } = variant.id
                ? await sb.from('product_variants').update(payload).eq('id', variant.id)
                : await sb.from('product_variants').insert([payload]);

            if (error) throw error;
        }
    }

    function openProductModal(id) {
        if (!state.user) return;
        const product = id ? state.products.find(p => p.id === id) : null;
        const scopedGroup = getScopedAdminGroup();
        if (product && !canAdminManageProduct(product)) {
            showToast(`${scopedAdminRoleLabel()} hanya bisa mengelola produk ${groupLabel(scopedGroup)}.`, 'error');
            return;
        }

        state.productImageFiles = [];
        document.getElementById('product-modal-title').textContent = product ? 'Edit Produk' : 'Tambah Produk';
        document.getElementById('product-id-input').value = product ? product.id : '';
        document.getElementById('product-name-input').value = product ? product.name : '';
        document.getElementById('product-price-input').value = product ? Number(product.price) : '';
        const originalPriceInput = document.getElementById('product-original-price-input');
        if (originalPriceInput) originalPriceInput.value = product && Number(product.original_price) > 0 ? Number(product.original_price) : '';
        document.getElementById('product-stock-input').value = product ? Number(product.stock) : '';
        document.getElementById('product-category-input').value = product ? (product.category || '') : '';
        const originInput = document.getElementById('product-origin-input');
        if (originInput) originInput.value = product ? (product.origin_country || '') : '';
        const artistInput = document.getElementById('product-artist-input');
        if (artistInput) artistInput.value = product ? (product.artist || '') : '';
        document.getElementById('product-sold-input').value = product ? (Number(product.sold_count) || 0) : 0;
        document.getElementById('product-soldout-input').checked = product ? Boolean(product.is_sold_out) : false;
        document.getElementById('product-showstock-input').checked = product ? product.show_stock !== false : true;
        document.getElementById('product-desc-input').value = product ? (product.description || '') : '';
        document.getElementById('product-image-url-input').value = product ? (product.image_url || '') : '';
        document.getElementById('product-active-input').checked = product ? Boolean(product.is_active) : true;
        const groupInput = document.getElementById('product-group-input');
        if (groupInput) {
            groupInput.value = product ? getProductGroup(product) : (scopedGroup || (state.marketGroup === 'boy' ? 'boy' : 'girl'));
            groupInput.disabled = Boolean(scopedGroup);
        }
        const groupNote = document.getElementById('product-group-note');
        if (groupNote) groupNote.textContent = scopedGroup
            ? `${scopedAdminRoleLabel()} hanya bisa menambah dan mengelola produk ${groupLabel(scopedGroup)}.`
            : 'Produk Girl Group dan Boy Group tampil terpisah di Marketplace.';
        document.getElementById('product-images-input').value = '';
        renderProductImageFilesPreview();
        renderProductVariantRows(product ? state.productVariants.filter(v => v.product_id === product.id) : []);

        const existingWrap = document.getElementById('product-existing-thumbs');
        if (existingWrap) {
            const existingImages = product ? getProductImages(product) : [];
            existingWrap.innerHTML = existingImages
                .map(url => `<img src="${escapeHtml(url)}" alt="" class="w-full h-16 object-cover rounded-xl border border-slate-200">`)
                .join('');
            existingWrap.classList.toggle('hidden', existingImages.length === 0);
        }

        openModal('product-modal');
    }

    function handleProductImagesChange(e) {
        state.productImageFiles = Array.from(e.target.files || []).slice(0, 6);

        if (state.productImageFiles.length > 6) {
            showToast('Maksimal 6 foto per produk.', 'error');
        }

        renderProductImageFilesPreview();
    }

    function renderProductImageFilesPreview() {
        const wrap = document.getElementById('product-images-preview');
        if (!wrap) return;

        wrap.innerHTML = state.productImageFiles.map((file, index) => {
            const url = URL.createObjectURL(file);
            return `
                <div class="relative">
                    <img src="${url}" alt="" class="w-full h-16 object-cover rounded-xl border border-slate-200">
                    <span class="absolute top-1 left-1 px-1.5 py-0.5 rounded bg-slate-900/70 text-white text-[9px] font-bold">${index === 0 ? 'Utama' : index + 1}</span>
                </div>`;
        }).join('');

        wrap.classList.toggle('hidden', state.productImageFiles.length === 0);
    }

    async function handleSaveProduct(e) {
        e.preventDefault();
        if (!state.user || !sb) return;

        const id = document.getElementById('product-id-input').value;
        const saveBtn = document.getElementById('product-save-btn');
        saveBtn.disabled = true;
        saveBtn.textContent = 'Menyimpan...';

        const existingProduct = id ? state.products.find(p => p.id === id) : null;
        const groupInput = document.getElementById('product-group-input');
        const scopedGroup = getScopedAdminGroup();
        const groupType = scopedGroup || (groupInput?.value === 'boy' ? 'boy' : 'girl');

        try {
            if (existingProduct && !canAdminManageProduct(existingProduct)) {
                throw new Error(`${scopedAdminRoleLabel()} hanya bisa mengelola produk ${groupLabel(scopedGroup)}.`);
            }
            let imageUrl = document.getElementById('product-image-url-input').value.trim();

            // Foto baru -> kompres lalu unggah semuanya ke folder products/ di bucket yang sama.
            const uploadedUrls = [];
            for (const file of state.productImageFiles) {
                if (typeof warnIfPhotoHasGps === 'function') warnIfPhotoHasGps(file);
                const blob = await compressImageToBlob(file, 1200, 0.82);
                const suffix = Array.from(crypto.getRandomValues(new Uint8Array(6)), b => b.toString(16).padStart(2, '0')).join('');
                const path = `products/${Date.now()}-${suffix}.jpg`;
                const { error: uploadError } = await sb.storage
                    .from(STORAGE_BUCKET)
                    .upload(path, blob, { contentType: 'image/jpeg', cacheControl: '31536000', upsert: false });
                if (uploadError) throw uploadError;
                uploadedUrls.push(sb.storage.from(STORAGE_BUCKET).getPublicUrl(path).data.publicUrl);
            }

            if (uploadedUrls.length > 0) {
                imageUrl = uploadedUrls[0];
            }

            const finalImages = uploadedUrls.length > 0
                ? uploadedUrls
                : getProductImages({ image_url: imageUrl, image_urls: existingProduct?.image_urls || [] });

            const payload = {
                name: document.getElementById('product-name-input').value.trim(),
                group_type: groupType,
                category: document.getElementById('product-category-input').value.trim(),
                origin_country: (document.getElementById('product-origin-input')?.value || '').trim(),
                artist: (document.getElementById('product-artist-input')?.value || '').trim(),
                description: document.getElementById('product-desc-input').value.trim(),
                price: Number(document.getElementById('product-price-input').value) || 0,
                original_price: Number(document.getElementById('product-original-price-input')?.value) || 0,
                stock: Math.max(0, Math.floor(Number(document.getElementById('product-stock-input').value) || 0)),
                sold_count: Math.max(0, Math.floor(Number(document.getElementById('product-sold-input').value) || 0)),
                is_sold_out: document.getElementById('product-soldout-input').checked,
                show_stock: document.getElementById('product-showstock-input').checked,
                image_url: imageUrl || null,
                image_urls: finalImages,
                is_active: document.getElementById('product-active-input').checked
            };

            const draftVariants = collectProductVariantRows();

            // Produk disimpan lebih dulu supaya varian baru punya product_id yang pasti.
            const { data: savedRow, error } = id
                ? await sb.from('products').update(payload).eq('id', id).select('id').single()
                : await sb.from('products').insert([payload]).select('id').single();

            if (error) throw error;

            const productId = savedRow?.id || id;
            if (productId) await syncProductVariants(productId, draftVariants);

            // Foto lama di storage ikut dibersihkan kalau sudah tidak dipakai lagi.
            if (existingProduct) {
                const keep = new Set([imageUrl, ...finalImages]);
                const stale = getProductImages(existingProduct).filter(url => !keep.has(url));
                if (stale.length > 0) await deleteStorageUrls(stale);
            }

            state.productImageFiles = [];
            closeModal('product-modal');
            await fetchAllData();
            showToast(id ? 'Produk diperbarui!' : 'Produk baru ditambahkan!');

            // Ada customer yang menunggu restock? Langsung tawarkan untuk mengabari.
            if (productId && getPendingRestock(productId).length > 0) openRestockNotify(productId);
        } catch (err) {
            console.error('Simpan produk error:', err);
            const raw = String(err?.message || '');
            showToast(/group_type|schema cache/i.test(raw)
                ? 'Kolom grup produk belum ada. Jalankan supabase/cashflow-grup-admin.sql dulu.'
                : (raw || 'Gagal menyimpan produk.'), 'error');
        } finally {
            saveBtn.disabled = false;
            saveBtn.textContent = 'Simpan Produk';
        }
    }

    async function toggleProductActive(id) {
        if (!state.user || !sb) return;
        const product = state.products.find(p => p.id === id);
        if (!product) return;
        if (!canAdminManageProduct(product)) {
            showToast(`${scopedAdminRoleLabel()} hanya bisa mengelola produk ${groupLabel(getScopedAdminGroup())}.`, 'error');
            return;
        }

        const { error } = await sb.from('products').update({ is_active: !product.is_active }).eq('id', id);
        if (error) {
            showToast('Gagal mengubah status produk.', 'error');
            return;
        }
        await fetchAllData();
        showToast(product.is_active ? 'Produk disembunyikan dari marketplace.' : 'Produk ditampilkan kembali.');
    }

    async function toggleProductSoldOut(id) {
        if (!state.user || !sb) return;

                const product = state.products.find(p => p.id === id);

        if (!product) return;
        if (!canAdminManageProduct(product)) {
            showToast(`${scopedAdminRoleLabel()} hanya bisa mengelola produk ${groupLabel(getScopedAdminGroup())}.`, 'error');
            return;
        }

        // Stok 0 selalu sold out (dijaga juga oleh trigger database), jadi membatalkannya
        // hanya masuk akal setelah stok diisi ulang.
        if (product.is_sold_out && (Number(product.stock) || 0) <= 0) {
            showToast('Stok masih 0. Isi stok dulu supaya produk bisa tersedia lagi.', 'error');
            return;
        }

        const { error } = await sb.from('products').update({ is_sold_out: !product.is_sold_out }).eq('id', id);
        if (error) {
            showToast('Gagal mengubah status sold out.', 'error');
            return;
        }

        await fetchAllData();
        showToast(product.is_sold_out ? 'Produk kembali tersedia.' : 'Produk ditandai sold out.');
    }

    // --- Panel admin Open PO, slot member, dan titip cari ---
    function poSlotAdminChip(slot) {
        const status = slot.status || 'available';
        const invoiceTitle = slot.invoice_code ? ` title="Tagihan DP: ${escapeHtml(slot.invoice_code)}"` : '';
        const unpaidDp = ['booked', 'held'].includes(status)
            && Boolean(slot.invoice_code)
            && ((state.invoices || []).find(inv => inv.invoice_code === slot.invoice_code)?.status !== 'Lunas');
        const dpAttr = unpaidDp ? ' data-po-slot-unpaid="1"' : '';
        if (status === 'held') {
            return `<button type="button" data-act="confirmPoSlotDp" data-act-args="${encodeURIComponent(JSON.stringify([(slot.id)]))}"${invoiceTitle}${dpAttr} class="px-2 py-1 rounded-lg bg-amber-100 border border-amber-200 text-[10px] font-extrabold text-amber-800">${escapeHtml(slot.member_name)} · terima DP</button>`;
        }
        if (status === 'booked') {
            return `<button type="button" data-act="releasePoSlotAdmin" data-act-args="${encodeURIComponent(JSON.stringify([(slot.id)]))}"${invoiceTitle}${dpAttr} class="px-2 py-1 rounded-lg bg-rose-100 border border-rose-200 text-[10px] font-extrabold text-rose-800">${escapeHtml(slot.member_name)} · booked</button>`;
        }
        return `<span class="px-2 py-1 rounded-lg bg-slate-100 border border-slate-200 text-[10px] font-extrabold text-slate-500">${escapeHtml(slot.member_name)} · kosong</span>`;
    }

    // Gambar promosi artis untuk sesi PO dan Kalender Comeback.
    let poCoverFile = null;

    function setPoCoverPreview(url, note = '') {
        const wrap = document.getElementById('po-cover-preview-wrap');
        const img = document.getElementById('po-cover-preview');
        const noteEl = document.getElementById('po-cover-note');
        if (img) {
            if (url) {
                img.src = url;
            } else {
                img.removeAttribute('src');
            }
        }
        if (wrap) wrap.classList.toggle('hidden', !url);
        if (noteEl) noteEl.textContent = note;
    }

    // Link yang diketik menggantikan file yang tadi dipilih.
    function previewPoCover() {
        poCoverFile = null;
        const fileInput = document.getElementById('po-cover-input');
        if (fileInput) fileInput.value = '';
        const url = (document.getElementById('po-cover-url-input')?.value || '').trim();
        setPoCoverPreview(url);
    }

    function previewPoCoverFile(input) {
        const file = input?.files?.[0] || null;
        poCoverFile = file;
        if (!file) {
            const url = (document.getElementById('po-cover-url-input')?.value || '').trim();
            setPoCoverPreview(url);
            return;
        }
        setPoCoverPreview(URL.createObjectURL(file), `File dipilih: ${file.name}`);
    }

    function clearPoCover() {
        poCoverFile = null;
        const fileInput = document.getElementById('po-cover-input');
        if (fileInput) fileInput.value = '';
        const urlInput = document.getElementById('po-cover-url-input');
        if (urlInput) urlInput.value = '';
        setPoCoverPreview('');
    }

    async function renderPoAdmin() {
        if (!sb) return;
        if (typeof adminCan === 'function' && !adminCan('po')) return;
        const sessionList = document.getElementById('dash-po-list');
        const jastipList = document.getElementById('dash-jastip-list');

        try {
            const [sessionsRes, slotsRes, jastipRes] = await Promise.all([
                sb.from('po_sessions').select('*').order('closes_at', { ascending: true }).limit(20),
                sb.from('po_slots').select('*'),
                sb.from('jastip_requests').select('*').order('created_at', { ascending: false }).limit(20)
            ]);

            // Daftar minta diingatkan. Tabelnya baru ada setelah
            // supabase/po-ingatkan.sql dijalankan, jadi kegagalan di sini tidak
            // boleh menghentikan panel PO.
            let reminders = [];
            try {
                const reminderRes = await sb.from('po_reminders')
                    .select('id, session_title, contact, created_at')
                    .is('notified_at', null)
                    .order('created_at', { ascending: false })
                    .limit(30);
                if (!reminderRes.error) reminders = reminderRes.data || [];
            } catch (_) {
                reminders = [];
            }
            if (sessionsRes.error) throw sessionsRes.error;
            if (slotsRes.error) throw slotsRes.error;
            if (jastipRes.error) throw jastipRes.error;

            const sessions = sessionsRes.data || [];
            const slots = slotsRes.data || [];
            const jastip = jastipRes.data || [];

            state.poAdminSessions = sessions;
            state.poAdminSlots = slots;

            if (sessionList) {
                sessionList.innerHTML = sessions.length === 0
                    ? '<p class="text-[11px] font-semibold text-slate-400">Belum ada sesi PO.</p>'
                    : sessions.map(session => {
                        const rows = slots.filter(s => s.session_id === session.id);
                        const taken = rows.filter(s => (s.status || 'available') !== 'available').length;
                        const closes = session.closes_at
                            ? new Date(session.closes_at).toLocaleString('id-ID', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })
                            : '-';
                        return `<div class="rounded-2xl border border-slate-200 p-3 space-y-2 bg-white">
                            <div class="flex flex-wrap items-center justify-between gap-1.5">
                                <p class="text-xs font-extrabold text-slate-800">${escapeHtml(session.title)}${session.artist ? ` · ${escapeHtml(session.artist)}` : ''}</p>
                                <div class="flex items-center gap-1.5">
                                    <p class="text-[10px] font-bold text-slate-400">Tutup ${escapeHtml(closes)} · ${taken}/${Number(session.quota_total) || rows.length} slot</p>
                                    <button type="button" data-act="editPoSession" data-act-args="${encodeURIComponent(JSON.stringify([(session.id)]))}" class="px-2 py-1 rounded-lg bg-white border border-slate-200 text-[10px] font-extrabold text-slate-600">Edit</button>
                                </div>
                            </div>
                            <div class="flex flex-wrap gap-1.5">${rows.length ? rows.map(poSlotAdminChip).join('') : '<span class="text-[10px] font-semibold text-slate-400">Slot belum dibuat.</span>'}</div>
                        </div>`;
                    }).join('');
            }

            let jastipUnread = {};
            let jastipChatReady = true;
            if (jastip.length > 0) {
                try {
                    jastipUnread = await fetchJastipUnreadCounts(jastip.map(row => row.id), 'admin');
                } catch (chatErr) {
                    console.warn('Gagal memuat chat titip cari:', chatErr?.message || chatErr);
                    jastipChatReady = false;
                }
            }

            if (jastipList) {
                jastipList.innerHTML = jastip.length === 0
                    ? '<p class="text-[11px] font-semibold text-slate-400">Belum ada titip cari.</p>'
                    : jastip.map(row => {
                        const status = row.status || 'baru';
                        const statusLabel = { baru: 'Menunggu', ditawar: 'Ditawar', diterima: 'Deal', ditolak: 'Ditolak' }[status] || status;
                        // Admin hanya melihat tombol untuk status yang belum aktif.
                        const pilihan = [['ditawar', 'Ditawar'], ['diterima', 'Deal'], ['ditolak', 'Tolak']]
                            .filter(([key]) => key !== status);
                        const unread = Number(jastipUnread[row.id]) || 0;
                        const itemTitle = row.item_name || row.item_url || 'Titip cari';
                        const chatArgs = encodeURIComponent(JSON.stringify([row.id, 'admin', (row.customer_name || 'Tanpa nama'), itemTitle]));

                        return `<div data-jastip-status="${escapeHtml(status)}" class="rounded-2xl border border-slate-200 p-2.5 bg-white space-y-1">
                        <p class="text-xs font-extrabold text-slate-800 truncate">${escapeHtml(row.customer_name || 'Tanpa nama')}</p>
                        <p class="text-[11px] font-extrabold text-slate-700 truncate">${escapeHtml(itemTitle)}</p>
                        <p class="text-[10px] font-semibold text-slate-500">${escapeHtml(row.marketplace || '-')} · ${escapeHtml(row.contact || '-')}${row.budget ? ` · budget ${formatRupiah(row.budget)}` : ''}</p>
                        ${row.condition_note ? `<p class="text-[10px] font-semibold text-slate-400">${escapeHtml(row.condition_note)}</p>` : ''}
                        <div class="flex flex-wrap items-center gap-1.5 pt-0.5">
                            ${jastipChatReady
                                ? `<button type="button" data-act="openJastipChat" data-act-args="${chatArgs}" class="inline-flex items-center gap-1.5 min-h-[44px] px-3 py-2 rounded-xl bg-lilac-600 hover:bg-lilac-700 text-white text-[10px] font-extrabold transition">Chat customer${unread > 0 ? ` <span class="px-1.5 py-0.5 rounded-full bg-white text-lilac-800 text-[10px] font-black">${unread} baru</span>` : ''}</button>`
                                : '<span class="text-[10px] font-semibold text-amber-700">Chat belum aktif. Jalankan supabase/titip-cari-chat.sql.</span>'}
                            <a href="${escapeHtml(row.item_url || '#')}" target="_blank" rel="noopener noreferrer" class="px-2 py-1 rounded-lg bg-slate-100 border border-slate-200 text-[10px] font-extrabold text-slate-600">Buka link</a>
                            <span class="px-2 py-1 rounded-lg bg-lilac-50 border border-lilac-200 text-[10px] font-extrabold text-lilac-700">${escapeHtml(statusLabel)}</span>
                            ${pilihan.map(([key, label]) => `<button type="button" data-act="markJastipStatus" data-act-args="${encodeURIComponent(JSON.stringify([(row.id), key]))}" class="px-2 py-1 rounded-lg bg-white border border-slate-200 text-[10px] font-extrabold text-slate-600">${label}</button>`).join('')}
                        </div>
                    </div>`;
                    }).join('');
            }

            ensureJastipAdminPolling();

            const reminderList = document.getElementById('dash-po-reminder-list');
            if (reminderList) {
                reminderList.innerHTML = reminders.length === 0
                    ? '<p class="text-[11px] font-semibold text-slate-400">Belum ada yang minta diingatkan.</p>'
                    : reminders.map(row => `<div class="rounded-2xl border border-slate-200 p-2.5 bg-white flex items-center justify-between gap-2">
                        <div class="min-w-0">
                            <p class="text-xs font-extrabold text-slate-800 truncate">${escapeHtml(row.contact || '-')}</p>
                            <p class="text-[10px] font-semibold text-slate-500 truncate">${escapeHtml(row.session_title || 'Open PO berikutnya')} · ${escapeHtml(new Date(row.created_at).toLocaleString('id-ID', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }))}</p>
                        </div>
                        <button type="button" data-act="markPoReminderNotified" data-act-args="${encodeURIComponent(JSON.stringify([Number(row.id)]))}" class="shrink-0 px-2 py-1 rounded-lg bg-tosca-100 border border-tosca-200 text-[10px] font-extrabold text-tosca-700">Tandai</button>
                    </div>`).join('');
            }
        } catch (err) {
            console.error('Gagal memuat panel PO admin:', err);
            if (sessionList) sessionList.innerHTML = '<p class="text-[11px] font-semibold text-rose-500">Gagal memuat sesi PO. Jalankan supabase/perbaikan-akses-po.sql di Supabase, lalu muat ulang.</p>';
            if (jastipList) jastipList.innerHTML = '<p class="text-[11px] font-semibold text-rose-500">Gagal memuat titip cari.</p>';
        }

        if (window.lucide) lucide.createIcons();
    }

    let jastipAdminPoll = null;

    function ensureJastipAdminPolling() {
        if (jastipAdminPoll) return;
        jastipAdminPoll = setInterval(() => {
            if (!state.user || !sb || state.currentPage !== 'dashboard' || isJastipChatOpen()) return;
            renderPoAdmin().catch(() => {});
        }, 20000);
    }

    async function markPoReminderNotified(reminderId) {
        if (!sb) return;
        const { data: sent, error } = await sb.rpc('mark_po_reminder_notified', { p_reminder_id: reminderId });
        if (!error) {
            showToast(sent === true
                ? 'Pengingat dikirim ke akun customer.'
                : 'Ditandai. Customer belum tertaut ke akun, kabari manual ya.');
            await renderPoAdmin();
            return;
        }

        const missingFunction = /function|schema cache|does not exist|could not find/i.test(String(error.message || ''));
        if (!missingFunction) {
            showToast('Gagal menandai permintaan: ' + (error.message || 'coba lagi'), 'error');
            return;
        }

        // Sebelum SQL pengguna-pengingat-po.sql dijalankan, tetap tandai manual.
        const { data, error: fallbackError } = await sb.from('po_reminders')
            .update({ notified_at: new Date().toISOString() })
            .eq('id', reminderId)
            .select('id');

        if (fallbackError) {
            showToast('Gagal menandai permintaan: ' + (fallbackError.message || 'coba lagi'), 'error');
            return;
        }
        if (!Array.isArray(data) || data.length === 0) {
            showToast('Permintaan tidak bisa ditandai. Pastikan sesi 2FA admin masih aktif, lalu muat ulang.', 'error');
            return;
        }
        showToast('Ditandai. Jalankan supabase/pengguna-pengingat-po.sql agar pengingat masuk ke akun customer.');
        await renderPoAdmin();
    }

    async function handleSavePoSession(event) {
        if (event && typeof event.preventDefault === 'function') event.preventDefault();
        if (!sb) return;

        const title = (document.getElementById('po-title-input')?.value || '').trim();
        const closesRaw = document.getElementById('po-closes-input')?.value || '';
        if (!title) {
            showToast('Judul PO belum diisi.', 'error');
            return;
        }
        if (!closesRaw) {
            showToast('Tanggal tutup PO belum diisi.', 'error');
            return;
        }

        // Cegah salah input jam tutup: harus sesudah jam buka sesi.
        // Sesi baru memakai waktu sekarang sebagai jam buka.
        const sessionId = (document.getElementById('po-session-id-input')?.value || '').trim();
        const existingSession = sessionId
            ? (state.poAdminSessions || []).find(row => row.id === sessionId)
            : null;
        const opensAt = existingSession?.opens_at ? new Date(existingSession.opens_at) : new Date();
        const closesAt = new Date(closesRaw);

        if (Number.isNaN(closesAt.getTime())) {
            showToast('Jam tutup PO tidak valid. Pilih tanggal dan jam lagi.', 'error');
            return;
        }
        if (closesAt <= opensAt) {
            const opensText = opensAt.toLocaleString('id-ID', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
            showToast(`Jam tutup harus sesudah jam buka (${opensText}).`, 'error');
            return;
        }
        if (!sessionId && closesAt <= new Date()) {
            showToast('Jam tutup PO sudah lewat. Pilih waktu yang masih akan datang.', 'error');
            return;
        }

        const digits = (id) => (document.getElementById(id)?.value || '').replace(/\D/g, '');
        const quota = Number(digits('po-quota-input')) || 0;
        const names = (document.getElementById('po-slots-input')?.value || '')
            .split(',')
            .map(name => name.trim())
            .filter(Boolean)
            .slice(0, 60);

        const row = {
            title,
            artist: (document.getElementById('po-artist-input')?.value || '').trim(),
            country: document.getElementById('po-country-input')?.value || 'KR',
            batch_label: (document.getElementById('po-batch-input')?.value || '').trim(),
            closes_at: new Date(closesRaw).toISOString(),
            quota_total: quota || names.length,
            price_estimate: Number(digits('po-price-input')) || 0,
            dp_amount: Number(digits('po-dp-input')) || 0,
            release_date: document.getElementById('po-release-input')?.value || null,
            notes: (document.getElementById('po-notes-input')?.value || '').trim()
        };

        const slotNames = names.length > 0
            ? names
            : (sessionId ? [] : Array.from({ length: Math.min(quota, 30) }, (_, index) => `Slot ${index + 1}`));

        try {
            // File baru diunggah ke folder po-covers/. Kalau tidak ada file, pakai link yang diketik.
            let coverUrl = (document.getElementById('po-cover-url-input')?.value || '').trim();
            if (poCoverFile) {
                if (typeof warnIfPhotoHasGps === 'function') warnIfPhotoHasGps(poCoverFile);
                const blob = await compressImageToBlob(poCoverFile, 1200, 0.82);
                const suffix = Array.from(crypto.getRandomValues(new Uint8Array(6)), b => b.toString(16).padStart(2, '0')).join('');
                const path = `po-covers/${Date.now()}-${suffix}.jpg`;
                const { error: uploadError } = await sb.storage
                    .from(STORAGE_BUCKET)
                    .upload(path, blob, { contentType: 'image/jpeg', cacheControl: '31536000', upsert: false });
                if (uploadError) throw uploadError;
                coverUrl = sb.storage.from(STORAGE_BUCKET).getPublicUrl(path).data.publicUrl;
            }
            if (coverUrl && !/^https?:\/\//i.test(coverUrl)) {
                showToast('Link gambar harus diawali http:// atau https://', 'error');
                return;
            }
            row.cover_url = coverUrl || null;

            const { data: savedId, error } = await sb.rpc('admin_save_po_session', {
                p_id: sessionId || null,
                p_title: row.title,
                p_artist: row.artist,
                p_batch_label: row.batch_label,
                p_country: row.country,
                p_cover_url: row.cover_url,
                p_price_estimate: row.price_estimate,
                p_dp_amount: row.dp_amount,
                p_quota_total: row.quota_total,
                p_closes_at: row.closes_at,
                p_release_date: row.release_date,
                p_notes: row.notes,
                p_slots: slotNames
            });
            if (error) throw error;
            if (!savedId) throw new Error('Sesi PO gagal disimpan.');

            showToast(sessionId
                ? 'Sesi PO diperbarui.'
                : 'Sesi PO tersimpan dan sudah tampil di halaman Open PO.');

            cancelPoEdit();
            await renderPoAdmin();
        } catch (err) {
            console.error('Gagal menyimpan sesi PO:', err);
            const errMsg = String(err?.message || '');
            if (/admin_save_po_session|schema cache|does not exist/i.test(errMsg)) {
                showToast('Fungsi simpan PO belum ada. Jalankan supabase/perbaikan-simpan-po.sql dulu.', 'error');
                return;
            }
            if (err?.code === '42501') {
                await explainPoPermissionError();
                return;
            }
            showToast(err?.message || 'Gagal menyimpan sesi PO.', 'error');
        }
    }

    // Database menolak karena akun ini tidak dikenali sebagai admin.
    // Tampilkan email login dan hasil is_admin() supaya penyebabnya jelas.
    async function explainPoPermissionError() {
        let email = '-';
        let isAdmin = 'tidak bisa dibaca';
        try {
            const { data } = await sb.auth.getUser();
            email = data?.user?.email || '-';
            const { data: flag, error: flagError } = await sb.rpc('is_admin');
            isAdmin = flagError ? `error: ${flagError.message}` : String(flag);
        } catch (_) {
            // Biarkan nilai bawaan kalau pemeriksaan ikut gagal.
        }
        console.warn('Simpan PO ditolak database. Email login:', email, '| is_admin:', isAdmin);
        showToast(`Database menolak simpan. Email login: ${email}. is_admin: ${isAdmin}. Jalankan supabase/perbaikan-admin-po.sql.`, 'error');
    }

    // Samakan daftar slot dengan nama yang diketik admin. Slot yang sudah dipegang
    // customer tidak dihapus, supaya booking yang berjalan tidak hilang.
    async function syncPoSlots(sessionId, names) {
        if (!names.length) return;

        const current = (state.poAdminSlots || [])
            .filter(row => row.session_id === sessionId)
            .sort((a, b) => new Date(a.created_at || 0) - new Date(b.created_at || 0));

        const jobs = [];
        names.forEach((name, index) => {
            const existing = current[index];
            if (existing) {
                if (existing.member_name !== name) {
                    jobs.push(sb.from('po_slots')
                        .update({ member_name: name, updated_at: new Date().toISOString() })
                        .eq('id', existing.id));
                }
            } else {
                jobs.push(sb.from('po_slots').insert({ session_id: sessionId, member_name: name }));
            }
        });

        current.slice(names.length).forEach(slot => {
            if ((slot.status || 'available') === 'available') {
                jobs.push(sb.from('po_slots').delete().eq('id', slot.id));
            }
        });

        const results = await Promise.all(jobs);
        const failed = results.find(result => result.error);
        if (failed) throw failed.error;
    }

    function editPoSession(sessionId) {
        const session = (state.poAdminSessions || []).find(row => row.id === sessionId);
        if (!session) {
            showToast('Sesi PO tidak ditemukan. Muat ulang panel dulu.', 'error');
            return;
        }

        const setValue = (id, value) => {
            const el = document.getElementById(id);
            if (el) el.value = value ?? '';
        };

        setValue('po-session-id-input', session.id);
        setValue('po-title-input', session.title || '');
        setValue('po-artist-input', session.artist || '');
        setValue('po-country-input', session.country || 'KR');
        setValue('po-batch-input', session.batch_label || '');
        setValue('po-closes-input', session.closes_at ? toLocalDatetimeInputValue(session.closes_at) : '');
        setValue('po-release-input', session.release_date || '');
        setValue('po-quota-input', session.quota_total || '');
        setValue('po-price-input', session.price_estimate || '');
        setValue('po-dp-input', session.dp_amount || '');
        setValue('po-notes-input', session.notes || '');
        setValue('po-cover-url-input', session.cover_url || '');
        poCoverFile = null;
        const coverFileInput = document.getElementById('po-cover-input');
        if (coverFileInput) coverFileInput.value = '';
        setPoCoverPreview(session.cover_url || '');

        const slots = (state.poAdminSlots || [])
            .filter(row => row.session_id === sessionId)
            .sort((a, b) => new Date(a.created_at || 0) - new Date(b.created_at || 0));
        setValue('po-slots-input', slots.map(row => row.member_name).join(', '));

        const banner = document.getElementById('po-edit-banner');
        const title = document.getElementById('po-edit-title');
        if (title) title.textContent = session.title || 'Sesi PO';
        if (banner) banner.classList.remove('hidden');

        const btn = document.getElementById('po-save-btn');
        if (btn) btn.textContent = 'Perbarui Sesi PO';

        document.querySelector('form[data-act="handleSavePoSession"]')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }

    function cancelPoEdit() {
        const form = document.querySelector('form[data-act="handleSavePoSession"]');
        form?.reset?.();

        poCoverFile = null;
        setPoCoverPreview('');

        const idInput = document.getElementById('po-session-id-input');
        if (idInput) idInput.value = '';

        const banner = document.getElementById('po-edit-banner');
        if (banner) banner.classList.add('hidden');

        const btn = document.getElementById('po-save-btn');
        if (btn) btn.textContent = 'Simpan Sesi PO';
    }

    async function confirmPoSlotDp(slotId) {
        if (!sb) return;
        const slot = (state.poAdminSlots || []).find(row => row.id === slotId);
        const nowIso = new Date(serverNow()).toISOString();
        const { error } = await sb.from('po_slots')
            .update({ status: 'booked', hold_until: null, updated_at: nowIso })
            .eq('id', slotId);
        if (error) {
            showToast('Gagal mengunci slot.', 'error');
            return;
        }

        if (slot?.invoice_code) {
            const { error: invoiceError } = await sb.rpc('admin_save_invoice', {
                p_id: null,
                p_code: slot.invoice_code,
                p_data: { status: 'Lunas', lunas_at: nowIso, late_days: 0, penalty_amount: 0 }
            });
            if (invoiceError) {
                showToast('Slot terkunci, tetapi tagihan DP gagal diperbarui.', 'error');
                await renderPoAdmin();
                return;
            }
            notifyTelegramOrder(slot.invoice_code);
        }

        showToast('DP diterima. Slot terkunci dan tagihan DP ditandai Lunas.');
        await renderPoAdmin();
    }

    async function releasePoSlotAdmin(slotId) {
        if (!sb) return;
        const { error } = await sb.from('po_slots')
            .update({
                status: 'available',
                booking_name: null,
                booking_contact: null,
                booking_code: null,
                hold_until: null,
                updated_at: new Date().toISOString()
            })
            .eq('id', slotId);
        if (error) {
            showToast('Gagal membuka slot.', 'error');
            return;
        }
        showToast('Slot dibuka lagi untuk customer lain.');
        await renderPoAdmin();
    }

    async function markJastipStatus(id, status) {
        if (!sb) return;
        const { error } = await sb.from('jastip_requests').update({ status }).eq('id', id);
        if (error) {
            showToast('Gagal mengubah status titip cari.', 'error');
            return;
        }
        await renderPoAdmin();
        showToast('Status titip cari diperbarui. Customer melihatnya di Profil Saya.');
    }

    // ==================== TASK CENTER (ADMIN) ====================
    function taskScrollBehavior() {
        return window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth';
    }

    function focusTaskTarget(target) {
        if (!target) return false;
        document.querySelectorAll('.task-focus-target').forEach(node => node.classList.remove('task-focus-target'));
        target.classList.add('task-focus-target');
        if (!target.matches('button, a, input, select, textarea') && !target.hasAttribute('tabindex')) {
            target.setAttribute('tabindex', '-1');
        }
        target.scrollIntoView({ behavior: taskScrollBehavior(), block: 'center' });
        try {
            target.focus({ preventScroll: true });
        } catch (err) { /* browser lama tidak mendukung opsi focus */ }
        window.setTimeout(() => target.classList.remove('task-focus-target'), 5000);
        return true;
    }

    // Tiket yang belum selesai dan pesan terakhir dari customer lebih dari 24 jam.
    const TICKET_SLA_MS = 24 * 60 * 60 * 1000;

    function ticketThreadMessages(ticket) {
        if (ticket && Array.isArray(ticket.messages)) return ticket.messages;
        return (state.ticketMessages || []).filter(m => String(m.ticket_id) === String(ticket && ticket.id));
    }

    function ticketLastCustomerAt(ticket) {
        const messages = ticketThreadMessages(ticket);
        let last = 0;
        messages.forEach(msg => {
            if (!msg || msg.sender === 'admin') return;
            const at = msg.created_at ? new Date(msg.created_at).getTime() : 0;
            if (at > last) last = at;
        });
        if (!last && ticket && ticket.created_at) {
            const fallback = new Date(ticket.created_at).getTime();
            if (fallback > 0) last = fallback;
        }
        return last;
    }

    function isTicketUnansweredOverdue(ticket, now = Date.now()) {
        if (!ticket || (ticket.status || 'Baru') === 'Selesai') return false;
        const lastAt = ticketLastCustomerAt(ticket);
        return lastAt > 0 && now - lastAt > TICKET_SLA_MS;
    }

    function renderTaskCenter() {
        const box = document.getElementById('dash-task-center');
        if (!box) return;

        const invoices = state.invoices || [];
        const now = Date.now();
        const invByCode = new Map(invoices.map(inv => [inv.invoice_code, inv]));

        const verif = invoices.filter(inv => inv.status === 'Menunggu Verifikasi');
        const nearExpiry = invoices.filter(inv => isNearExpiryInvoice(inv, now));
        const belumKemas = getPackingQueue();
        const belumLink = invoices.filter(inv => isMissingShopeeLinkInvoice(inv));
        const mergePending = (state.stockpileMerges || []).filter(row => row.status === 'Baru');
        const slots = ((state.dashExtra && state.dashExtra.slots) || state.poAdminSlots || []);
        const slotBelumDp = slots.filter(slot => ['booked', 'held'].includes(slot.status || '') && slot.invoice_code && (invByCode.get(slot.invoice_code)?.status !== 'Lunas'));
        const jastipBaru = (state.jastipRequests || []).filter(row => (row.status || 'baru') === 'baru');
        const restockPending = (state.restockRequests || []).filter(row => !row.notified_at);
        const ticketsOpen = (state.supportTickets || []).filter(row => (row.status || 'Baru') !== 'Selesai');
        const ticketsOverdue = ticketsOpen.filter(row => isTicketUnansweredOverdue(row, now));
        const finedInvoices = invoices.filter(inv => isFinedInvoice(inv));
        const invoiceCodes = rows => rows.slice(0, 4).map(row => row.invoice_code).filter(Boolean);

        const items = [
            { key: 'verification', title: 'Bukti menunggu verifikasi', count: verif.length, invoiceCodes: invoiceCodes(verif), color: 'task-tone-yellow' },
            { key: 'near_expiry', title: 'Tagihan mendekati kedaluwarsa', count: nearExpiry.length, invoiceCodes: invoiceCodes(nearExpiry), color: 'task-tone-orange' },
            { key: 'unpacked', title: 'Lunas belum dikemas', count: belumKemas.length, invoiceCodes: invoiceCodes(belumKemas), color: 'task-tone-sky' },
            { key: 'missing_link', title: 'Link Shopee packing belum diisi', count: belumLink.length, invoiceCodes: invoiceCodes(belumLink), color: 'task-tone-blue' },
            { key: 'merge_pending', title: 'Merge barang ditimbun pending', count: mergePending.length, labels: mergePending.slice(0, 4).map(m => (m.invoice_codes || []).join(' + ')), color: 'task-tone-brown' },
            { key: 'po_dp', title: 'Slot PO belum bayar DP', count: slotBelumDp.length, labels: slotBelumDp.slice(0, 4).map(s => s.invoice_code), color: 'task-tone-pink' },
            { key: 'jastip_new', title: 'Titip Cari baru', count: jastipBaru.length, labels: jastipBaru.slice(0, 4).map(j => j.item_name || j.customer_name || '-'), color: 'task-tone-teal' },
            { key: 'restock_pending', title: 'Restock belum dikabari', count: restockPending.length, labels: restockPending.slice(0, 4).map(r => r.products?.name || r.contact || '-'), color: 'task-tone-green' },
            { key: 'tickets_open', title: 'Tiket bantuan belum selesai', count: ticketsOpen.length, labels: ticketsOpen.slice(0, 4).map(t => t.invoice_code || t.category || '-'), color: 'task-tone-purple' },
            { key: 'tickets_overdue', title: 'Tiket belum dijawab >24 jam', count: ticketsOverdue.length, labels: ticketsOverdue.slice(0, 4).map(t => t.invoice_code || t.category || '-'), color: 'task-tone-red' },
            { key: 'fined', title: 'Tagihan terkena denda', count: finedInvoices.length, invoiceCodes: invoiceCodes(finedInvoices), color: 'task-tone-red' }
        ];

        box.innerHTML = items.map(item => {
            const hasWork = item.count > 0;
            const codes = item.invoiceCodes || [];
            const labels = item.labels || [];
            const actionAttrs = hasWork
                ? `data-act="openTaskCenterItem" data-act-args="${encodeURIComponent(JSON.stringify([item.key]))}"`
                : 'disabled aria-disabled="true"';
            const accessibleLabel = hasWork
                ? `${item.title}, ${item.count} pekerjaan. Buka daftar.`
                : `${item.title}, tidak ada pekerjaan.`;
            return `
                <div class="p-3 rounded-2xl border ${item.color} flex flex-col gap-2">
                    <button type="button" ${actionAttrs} aria-label="${escapeHtml(accessibleLabel)}" class="task-card-action w-full text-left flex items-start justify-between gap-2 ${hasWork ? '' : 'opacity-70'}">
                        <span class="min-w-0 flex-1">
                            <span class="block text-[11px] font-extrabold leading-snug">${escapeHtml(item.title)}</span>
                            ${hasWork
                                ? '<span class="mt-1 inline-flex items-center gap-0.5 text-[10px] font-extrabold opacity-80">Lihat daftar <i data-lucide="chevron-right" aria-hidden="true" class="w-3 h-3"></i></span>'
                                : '<span class="mt-1 block text-[10px] font-semibold opacity-70">Tidak ada pekerjaan</span>'}
                        </span>
                        <span class="task-card-count shrink-0 px-2 py-0.5 rounded-full bg-white/80 border border-current text-[11px] font-black">${item.count}</span>
                    </button>
                    ${hasWork && codes.length > 0 ? `
                        <div class="flex flex-wrap gap-1">
                            ${codes.map(code => `<button type="button" data-act="openTaskInvoice" data-act-args="${encodeURIComponent(JSON.stringify([code]))}" aria-label="Buka tagihan ${escapeHtml(code)}" class="task-code-chip px-2 py-1 rounded-lg text-[10px] font-extrabold">${escapeHtml(code)}</button>`).join('')}
                            ${item.count > 4 ? `<span class="px-1 py-1 text-[10px] font-semibold opacity-80">+${item.count - 4} lagi</span>` : ''}
                        </div>` : ''}
                    ${hasWork && codes.length === 0 && labels.length > 0 ? `<p class="text-[10px] font-semibold opacity-80 truncate">${escapeHtml(labels.join(', '))}${item.count > 4 ? ` +${item.count - 4} lagi` : ''}</p>` : ''}
                </div>`;
        }).join('');
        if (window.lucide) lucide.createIcons();
    }

    async function openTaskCenterItem(key) {
        if (!state.user || !key) return;

        if (['verification', 'near_expiry', 'missing_link', 'fined'].includes(key)) {
            if (typeof switchPage === 'function') switchPage('billing', false);
            const search = document.getElementById('admin-invoice-search');
            if (search) search.value = '';
            if (key === 'verification') setAdminInvoiceFilter('Menunggu Verifikasi');
            else applyAdminInvoiceTaskFilter(key);
            const target = document.querySelector('#admin-invoice-list [data-invoice-code]') || document.getElementById('admin-billing-panel');
            focusTaskTarget(target);
            return;
        }

        if (state.currentPage !== 'dashboard' && typeof switchPage === 'function') switchPage('dashboard', false);

        if (key === 'unpacked') {
            renderPackingQueue();
            focusTaskTarget(document.querySelector('#dash-packing-list [data-packing-code]') || document.getElementById('packing-section'));
            return;
        }

        if (key === 'po_dp' || key === 'jastip_new') {
            await renderPoAdmin();
            const selector = key === 'po_dp' ? '#dash-po-list [data-po-slot-unpaid="1"]' : '#dash-jastip-list [data-jastip-status="baru"]';
            const fallback = document.getElementById(key === 'po_dp' ? 'po-admin-section' : 'jastip-admin-block');
            focusTaskTarget(document.querySelector(selector) || fallback);
            return;
        }

        if (key === 'tickets_open') {
            const status = document.getElementById('ticket-filter-status');
            const category = document.getElementById('ticket-filter-category');
            if (status) status.value = 'OPEN';
            if (category) category.value = 'ALL';
            renderSupportTickets();
            focusTaskTarget(document.querySelector('#dash-ticket-list [data-ticket-open="1"]') || document.getElementById('ticket-admin-section'));
            return;
        }

        if (key === 'tickets_overdue') {
            const status = document.getElementById('ticket-filter-status');
            const category = document.getElementById('ticket-filter-category');
            if (status) status.value = 'OVERDUE';
            if (category) category.value = 'ALL';
            renderSupportTickets();
            focusTaskTarget(document.querySelector('#dash-ticket-list [data-ticket-overdue="1"]') || document.getElementById('ticket-admin-section'));
            return;
        }

        if (key === 'merge_pending') {
            focusTaskTarget(document.querySelector('#dash-merge-list [data-merge-status="Baru"]') || document.getElementById('merge-packing-section'));
            return;
        }

        if (key === 'restock_pending') {
            focusTaskTarget(document.querySelector('#dash-restock-list [data-restock-pending="1"]') || document.getElementById('restock-admin-section'));
        }
    }

    function openTaskInvoice(codeRaw) {
        const code = String(codeRaw || '').trim().toUpperCase();
        if (!state.user || !code) return;
        if (typeof switchPage === 'function') switchPage('billing', false);
        state.adminInvoiceTaskFilter = '';
        state.adminInvoiceFilter = 'ALL';
        syncAdminInvoiceFilterPills();
        const search = document.getElementById('admin-invoice-search');
        if (search) search.value = code;
        renderAdminInvoices();
        const rows = Array.from(document.querySelectorAll('#admin-invoice-list [data-invoice-code]'));
        const row = rows.find(el => String(el.dataset.invoiceCode || '').toUpperCase() === code);
        if (!row) {
            showToast(`Tagihan ${code} tidak ditemukan di daftar.`, 'error');
            focusTaskTarget(document.getElementById('admin-billing-panel'));
            return;
        }
        focusTaskTarget(row);
    }

    // ==================== ANALITIK PRIVASI (ADMIN) ====================
    function p75(values) {
        if (!values.length) return 0;
        const sorted = values.slice().sort((a, b) => a - b);
        const index = Math.min(sorted.length - 1, Math.ceil(sorted.length * 0.75) - 1);
        return sorted[Math.max(0, index)];
    }

    function renderAnalytics() {
        const box = document.getElementById('dash-analytics');
        if (!box) return;
        const events = state.analyticsEvents || [];
        if (events.length === 0) {
            box.innerHTML = '<p class="text-xs text-slate-400 font-medium">Belum ada data analitik. Data terkumpul setelah pengunjung membuka situs.</p>';
            return;
        }

        const counts = {};
        const zeroSearch = new Map();
        const vitals = { LCP: [], INP: [], CLS: [] };
        const slowPage = new Map();
        const featureCount = new Map();
        const pageViews = new Map();
        const trafficSources = new Map();
        const productFunnel = new Map();

        events.forEach(row => {
            counts[row.event] = (counts[row.event] || 0) + 1;
            const meta = row.meta || {};
            if (row.event === 'search_no_result' && meta.query) {
                zeroSearch.set(meta.query, (zeroSearch.get(meta.query) || 0) + 1);
            }
            if (row.event === 'web_vital' && meta.metric && typeof meta.value === 'number') {
                const key = meta.metric === 'LCP' || meta.metric === 'INP' || meta.metric === 'CLS' ? meta.metric : '';
                if (key) vitals[key].push(meta.value);
            }
            if (row.event === 'feature_use' && typeof meta.load_ms === 'number') {
                const route = meta.page || row.path || '/';
                if (!slowPage.has(route)) slowPage.set(route, []);
                slowPage.get(route).push(meta.load_ms);
            }
            if (row.event === 'feature_use' && meta.feature) {
                featureCount.set(meta.feature, (featureCount.get(meta.feature) || 0) + 1);
            }
            if (row.event === 'page_view' && meta.page) {
                pageViews.set(meta.page, (pageViews.get(meta.page) || 0) + 1);
            }
            const sourceKey = meta.utm_source
                ? `${meta.utm_source}${meta.utm_medium ? ' / ' + meta.utm_medium : ''}${meta.utm_campaign ? ' / ' + meta.utm_campaign : ''}`
                : (meta.referrer ? 'Referrer: ' + meta.referrer : 'Langsung / tanpa UTM');
            trafficSources.set(sourceKey, (trafficSources.get(sourceKey) || 0) + 1);
            if (['product_view', 'begin_checkout', 'order_created', 'proof_uploaded'].includes(row.event)) {
                const pid = String(meta.product_id || '').trim();
                if (pid) {
                    if (!productFunnel.has(pid)) productFunnel.set(pid, { name: '', view: 0, checkout: 0, order: 0, paid: 0 });
                    const item = productFunnel.get(pid);
                    if (row.event === 'product_view') item.view += 1;
                    if (row.event === 'begin_checkout') item.checkout += 1;
                    if (row.event === 'order_created') item.order += 1;
                    if (row.event === 'proof_uploaded') item.paid += 1;
                }
            }
        });
        productFunnel.forEach((item, pid) => {
            const product = (state.products || []).find(p => String(p.id) === pid);
            if (product) item.name = product.name || '';
        });

        const views = counts.product_view || 0;
        const orders = counts.order_created || 0;
        const checkouts = counts.begin_checkout || 0;
        // Rasio lihat produk ke mulai checkout, bukan pesanan/lihat produk.
        const ratio = views > 0 ? Math.round((checkouts / views) * 100) : 0;

        const topZero = [...zeroSearch.entries()].sort((a, b) => b[1] - a[1]).slice(0, 6);
        const slowest = [...slowPage.entries()]
            .map(([page, list]) => ({ page, p75: Math.round(p75(list)), n: list.length }))
            .sort((a, b) => b.p75 - a.p75)
            .slice(0, 5);
        const topFeatures = [...featureCount.entries()].sort((a, b) => b[1] - a[1]).slice(0, 6);

        box.innerHTML = `
            <div class="grid grid-cols-2 sm:grid-cols-4 gap-2 text-center">
                <div class="p-2.5 rounded-xl bg-slate-50"><p class="text-[10px] font-bold text-slate-400">Lihat produk</p><p class="text-sm font-black text-slate-800">${views}</p></div>
                <div class="p-2.5 rounded-xl bg-slate-50"><p class="text-[10px] font-bold text-slate-400">Pesanan dibuat</p><p class="text-sm font-black text-slate-800">${orders}</p></div>
                <div class="p-2.5 rounded-xl bg-slate-50"><p class="text-[10px] font-bold text-slate-400">Lihat ke checkout</p><p class="text-sm font-black text-slate-800">${ratio}%</p><p class="text-[9px] font-semibold text-slate-400">${checkouts} checkout</p></div>
                <div class="p-2.5 rounded-xl bg-slate-50"><p class="text-[10px] font-bold text-slate-400">Event 30 hari</p><p class="text-sm font-black text-slate-800">${events.length}</p></div>
            </div>
            <div class="grid grid-cols-1 sm:grid-cols-3 gap-2 text-center">
                ${['LCP', 'INP', 'CLS'].map(metric => `<div class="p-2.5 rounded-xl bg-slate-50"><p class="text-[10px] font-bold text-slate-400">${metric} p75</p><p class="text-sm font-black text-slate-800">${vitals[metric].length ? (metric === 'CLS' ? p75(vitals[metric]).toFixed(3) : Math.round(p75(vitals[metric])) + ' ms') : '-'}</p></div>`).join('')}
            </div>
            <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div class="p-3 rounded-2xl bg-slate-50 space-y-1">
                    <p class="text-[11px] font-extrabold text-slate-700">Kata pencarian tanpa hasil</p>
                    ${topZero.length === 0 ? '<p class="text-[11px] text-slate-400">Belum ada.</p>' : topZero.map(([query, n]) => `<div class="flex justify-between gap-2 text-[11px] font-semibold text-slate-600"><span class="truncate">${escapeHtml(query)}</span><span class="font-extrabold text-slate-800">${n}×</span></div>`).join('')}
                </div>
                <div class="p-3 rounded-2xl bg-slate-50 space-y-1">
                    <p class="text-[11px] font-extrabold text-slate-700">Halaman paling lambat (p75 muat)</p>
                    ${slowest.length === 0 ? '<p class="text-[11px] text-slate-400">Belum ada.</p>' : slowest.map(row => `<div class="flex justify-between gap-2 text-[11px] font-semibold text-slate-600"><span class="truncate">${escapeHtml(row.page)}</span><span class="font-extrabold text-slate-800">${row.p75} ms (${row.n})</span></div>`).join('')}
                </div>
                <div class="p-3 rounded-2xl bg-slate-50 space-y-1">
                    <p class="text-[11px] font-extrabold text-slate-700">Fitur sering dipakai</p>
                    ${topFeatures.length === 0 ? '<p class="text-[11px] text-slate-400">Belum ada.</p>' : topFeatures.map(([name, n]) => `<div class="flex justify-between gap-2 text-[11px] font-semibold text-slate-600"><span class="truncate">${escapeHtml(name)}</span><span class="font-extrabold text-slate-800">${n}×</span></div>`).join('')}
                </div>
                <div class="p-3 rounded-2xl bg-slate-50 space-y-1">
                    <p class="text-[11px] font-extrabold text-slate-700">Kunjungan per halaman</p>
                    ${pageViews.size === 0 ? '<p class="text-[11px] text-slate-400">Belum ada.</p>' : [...pageViews.entries()].sort((a, b) => b[1] - a[1]).slice(0, 6).map(([page, n]) => `<div class="flex justify-between gap-2 text-[11px] font-semibold text-slate-600"><span class="truncate">${escapeHtml(page)}</span><span class="font-extrabold text-slate-800">${n}</span></div>`).join('')}
                </div>
                <div class="p-3 rounded-2xl bg-slate-50 space-y-1">
                    <p class="text-[11px] font-extrabold text-slate-700">Sumber trafik (UTM / referrer)</p>
                    ${trafficSources.size === 0 ? '<p class="text-[11px] text-slate-400">Belum ada.</p>' : [...trafficSources.entries()].sort((a, b) => b[1] - a[1]).slice(0, 8).map(([source, n]) => `<div class="flex justify-between gap-2 text-[11px] font-semibold text-slate-600"><span class="truncate">${escapeHtml(source)}</span><span class="font-extrabold text-slate-800">${n}</span></div>`).join('')}
                </div>
            </div>
            <div class="p-3 rounded-2xl bg-slate-50 space-y-2">
                <p class="text-[11px] font-extrabold text-slate-700">Funnel per produk (lihat → checkout → order → bayar)</p>
                ${productFunnel.size === 0 ? '<p class="text-[11px] text-slate-400">Belum ada event produk dengan product_id. Funnel terisi setelah customer membuka produk, mulai checkout, membuat pesanan, dan mengunggah bukti bayar.</p>' : [...productFunnel.entries()].sort((a, b) => b[1].view - a[1].view).slice(0, 12).map(([pid, item]) => {
                    const viewRate = item.view > 0 ? Math.round((item.checkout / item.view) * 100) : 0;
                    const payRate = item.checkout > 0 ? Math.round((item.paid / item.checkout) * 100) : 0;
                    return `<div class="flex flex-wrap items-center justify-between gap-2 text-[11px] font-semibold text-slate-600 border-b border-slate-200/70 pb-1.5">
                        <span class="min-w-0 flex-1 truncate">${escapeHtml(item.name || pid)}</span>
                        <span class="shrink-0 font-extrabold text-slate-800">${item.view} lihat · ${item.checkout} checkout (${viewRate}%) · ${item.order} order · ${item.paid} bayar (${payRate}%)</span>
                    </div>`;
                }).join('')}
            </div>`;
    }

    // ==================== TIKET BANTUAN (ADMIN) ====================
    async function refreshSupportTickets(silent = false) {
        if (!sb || !state.user) return;
        let tickets = null;
        let messages = null;

        // RPC admin membaca tiket langsung tanpa bergantung pada policy tabel.
        const rpcRes = await sb.rpc('admin_list_support_tickets');
        if (!rpcRes.error && Array.isArray(rpcRes.data)) {
            tickets = rpcRes.data;
            messages = [];
            tickets.forEach(ticket => {
                (Array.isArray(ticket.messages) ? ticket.messages : []).forEach(msg => {
                    messages.push({ ...msg, ticket_id: ticket.id });
                });
            });
        } else if (rpcRes.error) {
            const msg = String(rpcRes.error.message || '');
            const code = String(rpcRes.error.code || '');
            const missing = /could not find the function|schema cache|does not exist/i.test(msg);
            if (!missing) {
                if (code === '42501' || /2FA|Hanya admin/i.test(msg)) {
                    state.isAdminVerified = false;
                    state.supportTicketsError = '';
                    state.supportTickets = [];
                    state.ticketMessages = [];
                    renderSupportTickets();
                    if (!silent) showToast('Sesi admin belum terverifikasi 2FA.', 'error');
                    return;
                }
                console.warn('Gagal memuat tiket bantuan:', msg);
                state.supportTicketsError = msg || 'Gagal memuat tiket.';
                renderSupportTickets();
                if (!silent) showToast('Gagal memuat tiket bantuan.', 'error');
                return;
            }
        }

        // Sebelum SQL perbaikan-tiket-admin.sql dijalankan, pakai tabel langsung.
        if (tickets === null) {
            const [ticketsRes, messagesRes] = await Promise.all([
                sb.from('support_tickets').select('*').order('created_at', { ascending: false }).limit(100),
                sb.from('support_ticket_messages').select('*').order('created_at', { ascending: true }).limit(1000)
            ]);
            if (ticketsRes.error) {
                console.warn('Gagal memuat tiket bantuan:', ticketsRes.error.message);
                state.supportTicketsError = ticketsRes.error.message || 'Gagal memuat tiket.';
                renderSupportTickets();
                if (!silent) showToast('Gagal memuat tiket bantuan.', 'error');
                return;
            }
            tickets = ticketsRes.data || [];
            messages = messagesRes.error ? [] : (messagesRes.data || []);
        }

        state.supportTicketsError = '';
        state.supportTickets = tickets;
        state.ticketMessages = messages;
        // RLS mengembalikan daftar kosong tanpa error bila sesi admin belum aal2.
        state.isAdminVerified = null;
        if (state.supportTickets.length === 0) {
            try {
                const { data: ok, error: okError } = await sb.rpc('is_admin');
                if (!okError) state.isAdminVerified = Boolean(ok);
            } catch (err) { /* biarkan pesan kosong biasa */ }
        }
        renderSupportTickets();
        renderTaskCenter();
        if (!silent) showToast('Daftar tiket diperbarui.');
    }

    const TICKET_REPLY_TEMPLATES = [
        { key: 'greet', label: 'Sapaan & cek dulu', text: 'Halo, terima kasih sudah menghubungi PICIQUW. Pesanmu sudah kami terima dan sedang kami cek. Mohon tunggu sebentar ya.' },
        { key: 'payment', label: 'Bukti bayar sedang dicek', text: 'Halo, terima kasih sudah mengirim bukti pembayaran. Pembayaran sedang kami verifikasi. Kalau ada yang kurang, kami kabari lewat tiket ini ya.' },
        { key: 'proof_rejected', label: 'Bukti bayar ditolak', text: 'Halo, bukti pembayaran yang dikirim belum bisa kami terima. Mohon unggah ulang foto yang jelas dan pastikan nominal serta tujuan transfer sudah benar ya.' },
        { key: 'order', label: 'Cek status pesanan', text: 'Halo, untuk pesanan ini kami cek statusnya di sistem. Kalau ada kendala pembayaran atau pengiriman, kami kabari lagi lewat chat ini ya.' },
        { key: 'shipping', label: 'Info resi & pengiriman', text: 'Halo, pesananmu sudah kami proses. Resi dan status pengiriman terbaru bisa dilihat di halaman Profil Saya atau tautan lacak dari admin ya.' },
        { key: 'address', label: 'Ubah alamat pengiriman', text: 'Halo, perubahan alamat atau data pengiriman sudah kami catat. Pastikan nama penerima dan nomor HP sudah benar ya.' },
        { key: 'refund', label: 'Proses refund', text: 'Halo, permintaan refund kamu sudah kami terima. Proses dicek maksimal 1x24 jam dan dananya dikirim ke rekening yang terdaftar.' },
        { key: 'followup', label: 'Tunggu data customer', text: 'Halo, kami masih menunggu balasan atau data tambahan dari kamu supaya pesanan ini bisa segera kami proses ya.' },
        { key: 'done', label: 'Selesai ditangani', text: 'Halo, kendala untuk pesanan ini sudah selesai kami tangani. Terima kasih sudah order di PICIQUW!' }
    ];

    function renderSupportTickets() {
        const list = document.getElementById('dash-ticket-list');
        if (!list) return;
        if (state.supportTicketsError) {
            list.innerHTML = `<div class="p-3 rounded-2xl bg-rose-50 border border-rose-200 space-y-1">
                <p class="text-xs font-extrabold text-rose-700">Tiket bantuan gagal dimuat.</p>
                <p class="text-[11px] font-semibold text-rose-700 break-words">${escapeHtml(state.supportTicketsError)}</p>
                <p class="text-[11px] font-semibold text-rose-600">Pastikan sesi 2FA admin masih aktif, lalu klik Muat ulang. Bila masih gagal, cek policy tabel support_tickets di Supabase.</p>
            </div>`;
            return;
        }
        const allTickets = state.supportTickets || [];
        const statusFilter = document.getElementById('ticket-filter-status')?.value || 'ALL';
        const categoryFilter = document.getElementById('ticket-filter-category')?.value || 'ALL';
        const nowMs = Date.now();
        const tickets = allTickets.filter(ticket => {
            const ticketStatus = ticket.status || 'Baru';
            const matchStatus = statusFilter === 'ALL'
                || (statusFilter === 'OPEN' ? ticketStatus !== 'Selesai'
                    : statusFilter === 'OVERDUE' ? isTicketUnansweredOverdue(ticket, nowMs)
                        : ticketStatus === statusFilter);
            const matchCategory = categoryFilter === 'ALL' || (ticket.category || 'Lainnya') === categoryFilter;
            return matchStatus && matchCategory;
        }).sort((a, b) => {
            const overdueDiff = Number(isTicketUnansweredOverdue(b, nowMs)) - Number(isTicketUnansweredOverdue(a, nowMs));
            if (overdueDiff !== 0) return overdueDiff;
            return new Date(b.created_at || 0).getTime() - new Date(a.created_at || 0).getTime();
        });
        if (allTickets.length === 0) {
            list.innerHTML = state.isAdminVerified === false
                ? `<div class="p-3 rounded-2xl bg-amber-50 border border-amber-200 space-y-1">
                    <p class="text-xs font-extrabold text-amber-800">Sesi admin belum terverifikasi 2FA.</p>
                    <p class="text-[11px] font-semibold text-amber-700">Keluar dari Admin Mode, lalu masuk lagi dengan kode 6 digit authenticator. Setelah itu daftar tiket akan tampil.</p>
                </div>`
                : '<p class="text-xs text-slate-400 font-medium">Belum ada tiket bantuan. Klik Muat ulang setelah customer mengirim tiket.</p>';
            return;
        }
        if (tickets.length === 0) {
            list.innerHTML = '<p class="text-xs text-slate-400 font-medium">Tidak ada tiket pada filter ini.</p>';
            return;
        }

        // Simpan ketikan admin supaya muat ulang otomatis tidak menghapus balasan.
        const drafts = {};
        list.querySelectorAll('textarea[id^="ticket-reply-"]').forEach(el => { drafts[el.id] = el.value; });

        const admins = state.adminEmails || [];
        const statusStyle = {
            Baru: 'bg-amber-50 text-amber-700 border-amber-200',
            Diproses: 'bg-sky-50 text-sky-700 border-sky-200',
            Selesai: 'bg-tosca-50 text-tosca-700 border-tosca-200'
        };

        list.innerHTML = tickets.slice(0, 15).map(ticket => {
            const thread = (state.ticketMessages || []).filter(m => String(m.ticket_id) === String(ticket.id));
            const dueMs = ticket.sla_due_at ? new Date(ticket.sla_due_at).getTime() : 0;
            const firstMs = ticket.first_response_at ? new Date(ticket.first_response_at).getTime() : 0;
            const isClosed = (ticket.status || 'Baru') === 'Selesai';
            const overdue = isTicketUnansweredOverdue(ticket, nowMs);
            const late = (ticket.status || 'Baru') !== 'Selesai' && dueMs > 0 && nowMs > dueMs && !firstMs;
            const lateReplied = firstMs > 0 && dueMs > 0 && firstMs > dueMs;
            const slaText = ticket.first_response_at
                ? `Dibalas ${escapeHtml(formatTimestampOrRaw(ticket.first_response_at, '-'))}${lateReplied ? ' (lewat SLA)' : ''}`
                : (ticket.sla_due_at ? `Batas respons ${escapeHtml(formatTimestampOrRaw(ticket.sla_due_at, '-'))}` : 'SLA 24 jam');
            const threadHtml = thread.length
                ? thread.map(msg => {
                    const textHtml = msg.message
                        ? `<p class="text-[11px] text-slate-700 leading-relaxed whitespace-pre-line">${escapeHtml(msg.message)}</p>`
                        : '';
                    const att = /^https:\/\//i.test(String(msg.attachment_url || '')) ? String(msg.attachment_url) : '';
                    const photoHtml = att
                        ? `<a href="${escapeHtml(att)}" target="_blank" rel="noopener noreferrer" class="block w-fit" aria-label="Buka lampiran foto tiket ukuran penuh"><img src="${escapeHtml(att)}" alt="Lampiran foto tiket" loading="lazy" class="mt-1.5 w-40 h-28 object-cover rounded-xl border border-slate-200 bg-white"></a>`
                        : '';
                    return `
                    <div class="p-2.5 rounded-xl ${msg.sender === 'admin' ? 'bg-lilac-50 border border-lilac-200' : 'bg-white border border-slate-200'}">
                        <p class="text-[10px] font-extrabold uppercase tracking-wider mb-0.5 ${msg.sender === 'admin' ? 'text-lilac-700' : 'text-slate-500'}">${msg.sender === 'admin' ? 'Admin' : 'Customer'} · ${escapeHtml(formatTimestampOrRaw(msg.created_at, '-'))}</p>
                        ${textHtml}${photoHtml}
                    </div>`;
                }).join('')
                : `<p class="text-[11px] text-slate-700 leading-relaxed whitespace-pre-line">${escapeHtml(ticket.message || '')}</p>
                   ${ticket.admin_reply ? `<div class="p-2.5 rounded-xl bg-lilac-50 border border-lilac-200"><p class="text-[10px] font-extrabold text-lilac-700 uppercase tracking-wider mb-1">Balasan Admin</p><p class="text-[11px] text-slate-700 leading-relaxed whitespace-pre-line">${escapeHtml(ticket.admin_reply)}</p></div>` : ''}`;
            return `
            <div data-ticket-open="${isClosed ? '0' : '1'}"${overdue ? ' data-ticket-overdue="1"' : ''} class="p-3 rounded-2xl border ${overdue ? 'border-rose-300 bg-rose-50/60' : 'border-slate-200 bg-slate-50'} space-y-2">
                <div class="flex flex-wrap items-start justify-between gap-2">
                    <div class="min-w-0">
                        <p class="text-xs font-extrabold text-slate-800">${escapeHtml(ticket.category || 'Lainnya')} · ${escapeHtml(ticket.invoice_code || '-')}</p>
                        <p class="text-[10px] font-semibold text-slate-400">${escapeHtml(ticket.customer_name || 'Customer')} · ${escapeHtml(ticket.contact || '-')} · ${escapeHtml(formatTimestampOrRaw(ticket.created_at, '-'))}</p>
                    </div>
                    <div class="flex flex-wrap items-center gap-1.5">
                        ${overdue ? '<span class="px-2.5 py-0.5 rounded-full bg-rose-100 border border-rose-300 text-[10px] font-extrabold text-rose-700">Belum dijawab &gt;24 jam</span>' : ''}
                        ${!overdue && (late || lateReplied) ? '<span class="px-2.5 py-0.5 rounded-full bg-rose-50 border border-rose-200 text-[10px] font-extrabold text-rose-700">Terlambat SLA</span>' : ''}
                        <span class="px-2.5 py-0.5 rounded-full border text-[10px] font-extrabold ${statusStyle[ticket.status] || statusStyle.Baru}">${escapeHtml(ticket.status || 'Baru')}</span>
                    </div>
                </div>
                <p class="text-[10px] font-semibold ${overdue || late ? 'text-rose-600' : 'text-slate-400'}">${slaText}${isClosed ? ' · tiket selesai' : ''}${overdue ? ' · menunggu balasan admin' : ''}</p>
                <div class="space-y-1.5">${threadHtml}</div>
                <div class="flex flex-wrap items-center gap-2">
                    <select id="ticket-template-${escapeHtml(ticket.id)}" aria-label="Template balasan cepat" class="px-2 py-1.5 rounded-lg bg-white border border-slate-200 text-[10px] font-bold text-slate-700">
                        <option value="">Balasan cepat...</option>
                        ${TICKET_REPLY_TEMPLATES.map(tpl => `<option value="${escapeHtml(tpl.key)}">${escapeHtml(tpl.label)}</option>`).join('')}
                    </select>
                    <button type="button" data-act="applyTicketTemplate" data-act-args="${encodeURIComponent(JSON.stringify([ticket.id]))}" class="px-2.5 py-1.5 rounded-lg bg-white border border-lilac-200 text-[10px] font-extrabold text-lilac-700">Pakai template</button>
                </div>
                <textarea id="ticket-reply-${escapeHtml(ticket.id)}" rows="2" placeholder="Tulis balasan baru untuk customer..." class="w-full px-3 py-2 rounded-xl bg-white border border-slate-200 text-[11px] text-slate-700 outline-none"></textarea>
                <div class="flex flex-wrap items-center gap-2">
                    <select data-assign-ticket="${escapeHtml(ticket.id)}" aria-label="Assign tiket" class="px-2 py-1.5 rounded-lg bg-white border border-slate-200 text-[10px] font-bold text-slate-700">
                        <option value="">Belum di-assign</option>
                        ${admins.map(email => `<option value="${escapeHtml(email)}" ${ticket.assigned_to === email ? 'selected' : ''}>${escapeHtml(email)}</option>`).join('')}
                    </select>
                    <button type="button" data-act="saveSupportTicketReply" data-act-args="${encodeURIComponent(JSON.stringify([ticket.id]))}" class="px-3 py-1.5 rounded-lg bg-lilac-600 hover:bg-lilac-700 text-white text-[10px] font-extrabold">Kirim Balasan</button>
                    <button type="button" data-act="setSupportTicketStatus" data-act-args="${encodeURIComponent(JSON.stringify([ticket.id, 'Diproses']))}" class="px-3 py-1.5 rounded-lg bg-white border border-sky-200 text-sky-700 text-[10px] font-extrabold">Diproses</button>
                    <button type="button" data-act="setSupportTicketStatus" data-act-args="${encodeURIComponent(JSON.stringify([ticket.id, 'Selesai']))}" class="px-3 py-1.5 rounded-lg bg-tosca-100 border border-tosca-200 text-tosca-700 text-[10px] font-extrabold">Tutup</button>
                </div>
            </div>`;
        }).join('');

        Object.entries(drafts).forEach(([id, value]) => {
            if (!value) return;
            const el = document.getElementById(id);
            if (el) el.value = value;
        });
    }

    async function saveSupportTicketReply(id) {
        if (!sb) return;
        const reply = (document.getElementById(`ticket-reply-${id}`)?.value || '').trim();
        const row = (state.supportTickets || []).find(t => String(t.id) === String(id));
        if (!reply) {
            showToast('Tulis balasan dulu.', 'error');
            return;
        }
        const { error } = await sb.rpc('admin_reply_support_ticket', { p_ticket_id: id, p_message: reply });
        if (error) {
            // Sebelum SQL tiket dijalankan, simpan ke kolom lama supaya admin tetap jalan.
            const fallback = await sb.from('support_tickets').update({ admin_reply: reply, status: row && row.status === 'Baru' ? 'Diproses' : (row?.status || 'Diproses') }).eq('id', id);
            if (fallback.error) {
                showToast('Gagal mengirim balasan tiket. Jalankan supabase/perbaikan-tiket.sql lalu coba lagi.', 'error');
                return;
            }
        }
        state.ticketMessages = state.ticketMessages || [];
        state.ticketMessages.push({ ticket_id: String(id), sender: 'admin', message: reply, created_at: new Date().toISOString() });
        if (row) { row.admin_reply = reply; if (row.status === 'Baru') row.status = 'Diproses'; }
        renderSupportTickets();
        showToast('Balasan tiket dikirim. Customer dikabari lewat email.');
    }

    async function setSupportTicketStatus(id, status) {
        if (!sb) return;
        const next = status === 'Selesai' ? 'Selesai' : (status === 'Diproses' ? 'Diproses' : 'Baru');
        const { error } = await sb.from('support_tickets').update({ status: next }).eq('id', id);
        if (error) {
            showToast('Gagal mengubah status tiket.', 'error');
            return;
        }
        const row = (state.supportTickets || []).find(t => String(t.id) === String(id));
        if (row) row.status = next;
        renderSupportTickets();
        renderTaskCenter();
        showToast(next === 'Selesai' ? 'Tiket ditutup.' : `Status tiket: ${next}`);
    }

    async function assignSupportTicket(id, email) {
        if (!sb) return;
        const { error } = await sb.from('support_tickets').update({ assigned_to: email || '' }).eq('id', id);
        if (error) {
            showToast('Gagal assign tiket.', 'error');
            return;
        }
        const row = (state.supportTickets || []).find(t => String(t.id) === String(id));
        if (row) row.assigned_to = email || '';
        showToast(email ? `Tiket di-assign ke ${email}.` : 'Assign tiket dilepas.');
    }

    document.addEventListener('change', (event) => {
        const select = event.target && event.target.closest ? event.target.closest('[data-assign-ticket]') : null;
        if (select) assignSupportTicket(select.dataset.assignTicket, select.value);
    });

    // ==================== OUTBOX EMAIL (ADMIN) ====================
    function renderEmailOutbox() {
        const box = document.getElementById('dash-email-outbox');
        if (!box) return;
        const rows = state.emailOutbox || [];
        if (rows.length === 0) {
            box.innerHTML = '<p class="text-xs text-slate-400 font-medium">Belum ada email di outbox, atau tabel email_outbox belum bisa dibaca admin.</p>';
            return;
        }
        const style = {
            pending: 'bg-amber-50 text-amber-700 border-amber-200',
            sent: 'bg-tosca-50 text-tosca-700 border-tosca-200',
            failed: 'bg-rose-50 text-rose-700 border-rose-200',
            skipped: 'bg-slate-100 text-slate-600 border-slate-200'
        };
        const failed = rows.filter(r => r.status === 'failed').length;
        box.innerHTML = `
            <p class="text-[11px] font-semibold text-slate-500">${rows.length} email terakhir · ${failed} gagal</p>
            ${rows.slice(0, 30).map(row => `
                <div class="p-3 rounded-2xl border border-slate-200 bg-slate-50 space-y-1">
                    <div class="flex flex-wrap items-center justify-between gap-2">
                        <p class="text-xs font-extrabold text-slate-800 break-all">${escapeHtml(row.subject || '(tanpa subjek)')}</p>
                        <div class="flex items-center gap-1.5 shrink-0">
                            <span class="px-2.5 py-0.5 rounded-full border text-[10px] font-extrabold ${style[row.status] || style.skipped}">${escapeHtml(row.status || '-')}</span>
                            <button type="button" data-act="requeueOutbox" data-act-args="${encodeURIComponent(JSON.stringify(['email', row.id]))}" class="px-2 py-1 rounded-lg bg-white border border-slate-200 text-[10px] font-extrabold text-slate-600">Kirim ulang</button>
                        </div>
                    </div>
                                            <p class="text-[10px] font-semibold text-slate-500 break-all">${escapeHtml(row.event || '-')} · ${escapeHtml(row.recipient || '-')} · ${escapeHtml(opsTime(row.created_at))}</p>
                    ${Number(row.attempts) ? `<p class="text-[10px] font-semibold text-slate-400">Percobaan: ${Number(row.attempts)}${row.sent_at ? ' · Terkirim: ' + escapeHtml(formatTimestampOrRaw(row.sent_at, '-')) : ''}</p>` : ''}
                    ${row.last_error ? `<p class="text-[11px] font-bold text-rose-600 break-words">${escapeHtml(row.last_error)}</p>` : ''}
                </div>`).join('')}`;
    }

    // ==================== LOG TANYA PICIQUW (ADMIN) ====================
    function renderAiLogs() {
        const statsEl = document.getElementById('dash-ai-stats');
        const unansweredEl = document.getElementById('dash-ai-unanswered');
        const topEl = document.getElementById('dash-ai-top');
        if (!statsEl || !unansweredEl || !topEl) return;

        const logs = state.aiQuestionLogs || [];
        if (logs.length === 0) {
            statsEl.innerHTML = '';
            unansweredEl.innerHTML = '<p class="text-xs text-slate-400 font-medium">Belum ada log pertanyaan.</p>';
            topEl.innerHTML = '<p class="text-xs text-slate-400 font-medium">Belum ada data.</p>';
            return;
        }

        const unanswered = logs.filter(row => row.answered === false);
        const avgLatency = Math.round(logs.reduce((sum, row) => sum + (Number(row.latency_ms) || 0), 0) / logs.length);
        const totalCost = logs.reduce((sum, row) => sum + (Number(row.cost_usd) || 0), 0);

        statsEl.innerHTML = `
            <div class="p-2.5 rounded-xl bg-slate-50 text-center"><p class="text-[10px] font-bold text-slate-400">Total tanya</p><p class="text-sm font-black text-slate-800">${logs.length}</p></div>
            <div class="p-2.5 rounded-xl bg-slate-50 text-center"><p class="text-[10px] font-bold text-slate-400">Belum terjawab</p><p class="text-sm font-black ${unanswered.length ? 'text-rose-600' : 'text-slate-800'}">${unanswered.length}</p></div>
            <div class="p-2.5 rounded-xl bg-slate-50 text-center"><p class="text-[10px] font-bold text-slate-400">Rata-rata respons</p><p class="text-sm font-black text-slate-800">${(avgLatency / 1000).toFixed(1)} dtk</p></div>
            <div class="p-2.5 rounded-xl bg-slate-50 text-center"><p class="text-[10px] font-bold text-slate-400">Perkiraan biaya</p><p class="text-sm font-black text-slate-800">$${totalCost.toFixed(4)}</p></div>`;

        unansweredEl.innerHTML = unanswered.length === 0
            ? '<p class="text-xs text-slate-400 font-medium">Tidak ada pertanyaan yang gagal dijawab.</p>'
            : unanswered.slice(0, 10).map(row => `
                <div class="flex flex-wrap items-center justify-between gap-2 p-2.5 rounded-xl bg-rose-50 border border-rose-100">
                    <div class="min-w-0 flex-1">
                        <p class="text-[11px] font-bold text-slate-800 break-words">${escapeHtml(row.question || '-')}</p>
                        <p class="text-[10px] font-semibold text-slate-400">${escapeHtml(formatTimestampOrRaw(row.created_at, '-'))} · ${escapeHtml(row.source || '-')} · ${Math.round((Number(row.latency_ms) || 0) / 100) / 10} dtk</p>
                    </div>
                    <button type="button" data-act="makeQnaFromLog" data-act-args="${encodeURIComponent(JSON.stringify([row.id]))}" class="px-3 py-1.5 rounded-lg bg-white border border-lilac-200 text-lilac-700 text-[10px] font-extrabold shrink-0">Jadikan QnA</button>
                </div>`).join('');

        const counts = new Map();
        logs.forEach(row => {
            const key = String(row.question || '').trim().toLowerCase().slice(0, 90);
            if (!key) return;
            const entry = counts.get(key) || { question: row.question || key, n: 0, failed: 0 };
            entry.n += 1;
            if (row.answered === false) entry.failed += 1;
            counts.set(key, entry);
        });
        const top = [...counts.values()].sort((a, b) => b.n - a.n).slice(0, 10);
        topEl.innerHTML = top.length === 0
            ? '<p class="text-xs text-slate-400 font-medium">Belum ada data.</p>'
            : top.map(entry => `
                <div class="flex flex-wrap items-center justify-between gap-2 p-2 rounded-xl bg-slate-50">
                    <p class="text-[11px] font-bold text-slate-700 min-w-0 flex-1 break-words">${escapeHtml(entry.question)}</p>
                    <span class="text-[10px] font-extrabold text-slate-500 shrink-0">${entry.n}×${entry.failed ? ` · gagal ${entry.failed}×` : ''}</span>
                </div>`).join('');
    }

    function makeQnaFromLog(logId) {
        const log = (state.aiQuestionLogs || []).find(row => String(row.id) === String(logId));
        if (!log) return;
        const categories = getQnaCategoryList();
        if (categories.length === 0) {
            showToast('Buat kategori QnA dulu di Kelola QnA.', 'error');
            return;
        }
        const select = document.getElementById('qna-item-category-input');
        select.innerHTML = categories.map(category => `<option value="${escapeHtml(category.id)}">${escapeHtml(category.name)}</option>`).join('');
        document.getElementById('qna-item-heading').textContent = 'QnA Baru dari Log AI';
        document.getElementById('qna-item-id-input').value = '';
        select.value = state.qnaCategory || categories[0].id;
        document.getElementById('qna-item-question-input').value = log.question || '';
        document.getElementById('qna-item-answer-input').value = '';
        document.getElementById('qna-item-published-input').checked = true;
        openModal('qna-item-modal');
    }

    // ==================== CUSTOMER 360 (ADMIN) ====================
    async function openCustomerDetail(userId) {
        if (!state.user || !userId) return;
        state.customer360UserId = userId;
        document.getElementById('customer-360-body').innerHTML = '<p class="text-xs text-slate-400 font-medium text-center py-6">Memuat detail customer...</p>';
        openModal('customer-360-modal');
        await loadCustomer360(userId);
    }

    async function loadCustomer360(userId) {
        if (!sb) return;
        const body = document.getElementById('customer-360-body');
        const profile = (state.profiles || []).find(p => p.user_id === userId);
        if (!profile) {
            body.innerHTML = '<p class="text-xs text-rose-600 font-bold">Profil customer tidak ditemukan.</p>';
            return;
        }

        const invoices = (state.invoices || []).filter(inv => inv.user_id === userId);
        const activeInvoices = invoices.filter(inv => !['Lunas', 'Dibatalkan'].includes(inv.status));
        const jastip = (state.jastipRequests || []).filter(row => row.user_id === userId);
        const tickets = (state.supportTickets || []).filter(row => row.user_id === userId);
        const notes = (state.customerNotes || []).filter(row => row.user_id === userId);
        const tags = (state.customerTags || []).filter(row => row.user_id === userId).map(row => row.tag);

        let poSlots = [];
        try {
            const codes = invoices.map(inv => inv.invoice_code).filter(Boolean);
            const filters = [];
            if (codes.length) filters.push(`invoice_code.in.(${codes.join(',')})`);
            const contactClean = String(profile.contact || '').replace(/[(),*%]/g, '').trim();
            if (contactClean) filters.push(`booking_contact.ilike.%${contactClean}%`);
            if (filters.length) {
                const res = await sb.from('po_slots')
                    .select('id, session_id, member_name, status, booking_contact, invoice_code, created_at')
                    .or(filters.join(','))
                    .order('created_at', { ascending: false })
                    .limit(30);
                if (!res.error) poSlots = res.data || [];
            }
        } catch (err) { poSlots = []; }

        const others = (state.profiles || []).filter(p => p.user_id !== userId);

        body.innerHTML = `
            <div class="p-3.5 rounded-2xl bg-lilac-50 border border-lilac-200 space-y-1.5">
                <div class="flex flex-wrap items-center gap-2">
                    <p class="text-sm font-black text-slate-800">${escapeHtml(profile.full_name || 'Tanpa nama')}</p>
                    ${profile.is_flagged ? '<span class="px-2 py-0.5 rounded-full bg-rose-100 text-rose-700 border border-rose-200 text-[10px] font-extrabold">Ditandai bermasalah</span>' : ''}
                    ${profile.contact_verified ? '<span class="px-2 py-0.5 rounded-full bg-tosca-100 text-tosca-700 border border-tosca-200 text-[10px] font-extrabold">Kontak terverifikasi</span>' : ''}
                </div>
                <p class="text-[11px] font-semibold text-slate-600">${escapeHtml(profile.email || '-')} · ${escapeHtml(profile.contact || 'Kontak belum diisi')} (${escapeHtml(profile.contact_channel || '-')})</p>
                ${profile.is_flagged && profile.flag_reason ? `<p class="text-[11px] font-bold text-rose-700">Alasan: ${escapeHtml(profile.flag_reason)}</p>` : ''}
                <div class="flex flex-wrap gap-2 pt-1">
                    <button type="button" data-act="toggleCustomerContactVerified" data-act-args="${encodeURIComponent(JSON.stringify([userId]))}" class="px-3 py-1.5 rounded-lg bg-white border border-tosca-200 text-tosca-700 text-[10px] font-extrabold">${profile.contact_verified ? 'Batalkan verifikasi kontak' : 'Tandai kontak terverifikasi'}</button>
                    <button type="button" data-act="toggleCustomerFlag" data-act-args="${encodeURIComponent(JSON.stringify([userId]))}" class="px-3 py-1.5 rounded-lg bg-white border border-rose-200 text-rose-700 text-[10px] font-extrabold">${profile.is_flagged ? 'Hapus tanda bermasalah' : 'Tandai customer bermasalah'}</button>
                </div>
            </div>

            <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div class="p-3 rounded-2xl bg-slate-50 space-y-1.5">
                    <p class="text-[11px] font-extrabold text-slate-700">Tagihan aktif / belum dibayar (${activeInvoices.length})</p>
                    ${activeInvoices.length === 0 ? '<p class="text-[11px] text-slate-400">Tidak ada.</p>' : activeInvoices.slice(0, 8).map(inv => `<div class="flex justify-between gap-2 text-[11px] font-semibold"><span class="font-extrabold text-slate-800">${escapeHtml(inv.invoice_code)}</span><span class="text-slate-600">${escapeHtml(inv.status)} · ${escapeHtml(formatRupiah(calculateInvoicePenalty(inv).totalAmount))}</span></div>`).join('')}
                </div>
                <div class="p-3 rounded-2xl bg-slate-50 space-y-1.5">
                    <p class="text-[11px] font-extrabold text-slate-700">Riwayat PO &amp; Titip Cari</p>
                    ${poSlots.length === 0 && jastip.length === 0 ? '<p class="text-[11px] text-slate-400">Belum ada riwayat.</p>' : ''}
                    ${poSlots.slice(0, 5).map(slot => `<p class="text-[11px] font-semibold text-slate-600">PO slot ${escapeHtml(slot.member_name || '-')} · ${escapeHtml(slot.status || '-')} · ${escapeHtml(slot.invoice_code || '-')}</p>`).join('')}
                    ${jastip.slice(0, 5).map(row => `<p class="text-[11px] font-semibold text-slate-600">Titip Cari: ${escapeHtml(row.item_name || row.item_url || '-')} · ${escapeHtml(row.status || 'baru')}</p>`).join('')}
                </div>
            </div>

            <div class="p-3 rounded-2xl bg-slate-50 space-y-1.5">
                <p class="text-[11px] font-extrabold text-slate-700">Kontak terverifikasi</p>
                <p class="text-[11px] font-semibold text-slate-600">${profile.contact_verified ? `Terverifikasi ${profile.contact_verified_at ? escapeHtml(formatTimestampOrRaw(profile.contact_verified_at, '')) : ''}: ${escapeHtml(profile.contact || '-')}` : 'Belum diverifikasi admin.'}</p>
                ${tickets.length ? `<p class="text-[11px] font-semibold text-slate-600">Tiket bantuan: ${tickets.length} (${tickets.filter(t => t.status !== 'Selesai').length} terbuka)</p>` : ''}
            </div>

            <div class="p-3 rounded-2xl bg-slate-50 space-y-2">
                <p class="text-[11px] font-extrabold text-slate-700">Tag customer</p>
                <div class="flex flex-wrap gap-1.5">
                    ${tags.length === 0 ? '<span class="text-[11px] text-slate-400">Belum ada tag.</span>' : tags.map(tag => `<button type="button" data-act="removeCustomerTag" data-act-args="${encodeURIComponent(JSON.stringify([userId, tag]))}" class="px-2.5 py-1 rounded-full bg-white border border-lilac-200 text-[10px] font-extrabold text-lilac-700" title="Hapus tag">${escapeHtml(tag)} ✕</button>`).join('')}
                </div>
                <div class="flex gap-2">
                    <input type="text" id="customer-tag-input" maxlength="30" placeholder="Tag baru, contoh: langganan" aria-label="Tag baru" class="flex-1 min-w-0 px-3 py-2 rounded-xl bg-white border border-slate-200 text-[11px] font-bold text-slate-700 outline-none">
                    <button type="button" data-act="addCustomerTag" data-act-args="${encodeURIComponent(JSON.stringify([userId]))}" class="px-3 py-2 rounded-xl bg-slate-800 text-white text-[10px] font-extrabold shrink-0">Tambah Tag</button>
                </div>
            </div>

            <div class="p-3 rounded-2xl bg-slate-50 space-y-2">
                <p class="text-[11px] font-extrabold text-slate-700">Catatan internal (${notes.length})</p>
                ${notes.length === 0 ? '<p class="text-[11px] text-slate-400">Belum ada catatan.</p>' : notes.slice(0, 8).map(note => `<div class="p-2 rounded-xl bg-white border border-slate-200"><p class="text-[11px] text-slate-700 leading-relaxed break-words">${escapeHtml(note.note || '')}</p><p class="text-[10px] text-slate-400">${escapeHtml(note.actor_email || '-')} · ${escapeHtml(formatTimestampOrRaw(note.created_at, '-'))}</p></div>`).join('')}
                <div class="flex flex-col sm:flex-row gap-2">
                    <textarea id="customer-note-input" rows="2" maxlength="500" placeholder="Catatan internal baru..." aria-label="Catatan internal baru" class="flex-1 min-w-0 px-3 py-2 rounded-xl bg-white border border-slate-200 text-[11px] text-slate-700 outline-none"></textarea>
                    <button type="button" data-act="addCustomerNote" data-act-args="${encodeURIComponent(JSON.stringify([userId]))}" class="px-3 py-2 rounded-xl bg-slate-800 text-white text-[10px] font-extrabold shrink-0">Simpan Catatan</button>
                </div>
            </div>

            <div class="p-3 rounded-2xl bg-white border border-slate-200 space-y-2">
                <p class="text-[11px] font-extrabold text-slate-700">Gabung profil duplikat</p>
                <p class="text-[10px] font-semibold text-slate-500">Semua tagihan, PO, tiket, dan catatan profil duplikat dipindah ke profil ini, lalu profil duplikat dihapus.</p>
                <div class="flex flex-col sm:flex-row gap-2">
                    <select id="customer-merge-target" aria-label="Pilih profil duplikat" class="flex-1 min-w-0 px-3 py-2 rounded-xl bg-slate-50 border border-slate-200 text-[11px] font-bold text-slate-700">
                        <option value="">Pilih profil duplikat...</option>
                        ${others.map(p => `<option value="${escapeHtml(p.user_id)}">${escapeHtml((p.full_name || 'Tanpa nama') + ' · ' + (p.email || p.contact || p.user_id))}</option>`).join('')}
                    </select>
                    <button type="button" data-act="mergeCustomerProfile" data-act-args="${encodeURIComponent(JSON.stringify([userId]))}" class="px-3 py-2 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-[10px] font-extrabold shrink-0">Gabung ke profil ini</button>
                </div>
            </div>`;

        if (window.lucide) lucide.createIcons();
    }

    async function addCustomerNote(userId) {
        if (!sb) return;
        const input = document.getElementById('customer-note-input');
        const note = (input?.value || '').trim();
        if (!note) {
            showToast('Tulis catatan dulu.', 'error');
            return;
        }
        const { data, error } = await sb.from('customer_notes').insert([{ user_id: userId, note, actor_email: state.user?.email || '' }]).select().single();
        if (error) {
            showToast('Gagal menyimpan catatan. Pastikan SQL fitur-desember-4 sudah dijalankan.', 'error');
            return;
        }
        state.customerNotes = [data, ...(state.customerNotes || [])];
        showToast('Catatan internal ditambahkan.');
        await loadCustomer360(userId);
    }

    async function addCustomerTag(userId) {
        if (!sb) return;
        const input = document.getElementById('customer-tag-input');
        const tag = (input?.value || '').trim().toLowerCase().slice(0, 30);
        if (!tag) {
            showToast('Tulis tag dulu.', 'error');
            return;
        }
        const { error } = await sb.from('customer_tags').insert([{ user_id: userId, tag }]);
        if (error && !/duplicate/i.test(error.message || '')) {
            showToast('Gagal menambah tag. Pastikan SQL fitur-desember-4 sudah dijalankan.', 'error');
            return;
        }
        if (!(state.customerTags || []).some(row => row.user_id === userId && row.tag === tag)) {
            state.customerTags = [...(state.customerTags || []), { user_id: userId, tag }];
        }
        showToast('Tag ditambahkan.');
        await loadCustomer360(userId);
    }

    async function removeCustomerTag(userId, tag) {
        if (!sb) return;
        const { error } = await sb.from('customer_tags').delete().eq('user_id', userId).eq('tag', tag);
        if (error) {
            showToast('Gagal menghapus tag.', 'error');
            return;
        }
        state.customerTags = (state.customerTags || []).filter(row => !(row.user_id === userId && row.tag === tag));
        await loadCustomer360(userId);
    }

    async function toggleCustomerContactVerified(userId) {
        if (!sb) return;
        const profile = (state.profiles || []).find(p => p.user_id === userId);
        if (!profile) return;
        const next = !profile.contact_verified;
        const { error } = await sb.from('profiles').update({ contact_verified: next, contact_verified_at: next ? new Date().toISOString() : null }).eq('user_id', userId);
        if (error) {
            showToast('Gagal mengubah verifikasi kontak.', 'error');
            return;
        }
        profile.contact_verified = next;
        showToast(next ? 'Kontak ditandai terverifikasi.' : 'Verifikasi kontak dibatalkan.');
        await loadCustomer360(userId);
    }

    async function toggleCustomerFlag(userId) {
        if (!sb) return;
        const profile = (state.profiles || []).find(p => p.user_id === userId);
        if (!profile) return;
        const next = !profile.is_flagged;
        let reason = '';
        if (next) {
            reason = (window.prompt('Alasan customer ditandai bermasalah (mis. sering cancel):', profile.flag_reason || '') || '').trim().slice(0, 200);
            if (!reason) return;
        }
        const { error } = await sb.from('profiles').update({ is_flagged: next, flag_reason: reason }).eq('user_id', userId);
        if (error) {
            showToast('Gagal mengubah tanda customer.', 'error');
            return;
        }
        profile.is_flagged = next;
        profile.flag_reason = reason;
        showToast(next ? 'Customer ditandai bermasalah.' : 'Tanda bermasalah dihapus.');
        await loadCustomer360(userId);
    }

    async function mergeCustomerProfile(targetId) {
        if (!sb) return;
        const select = document.getElementById('customer-merge-target');
        const sourceId = select?.value || '';
        if (!sourceId) {
            showToast('Pilih profil duplikat dulu.', 'error');
            return;
        }
        if (!window.confirm('Gabung profil duplikat ke profil ini? Tagihan dan riwayatnya ikut pindah, profil duplikat dihapus.')) return;
        const { data, error } = await sb.rpc('admin_merge_profiles', { p_source: sourceId, p_target: targetId });
        if (error) {
            showToast('Gagal menggabung profil: ' + (error.message || 'coba lagi.'), 'error');
            return;
        }
        showToast('Profil duplikat digabung.');
        await fetchAllData();
        await loadCustomer360(targetId);
    }

    // ==================== OPS CENTER (ADMIN) ====================
    function opsTime(value) {
        if (!value) return '-';
        const date = new Date(value);
        if (Number.isNaN(date.getTime())) return String(value);
        return date.toLocaleString('id-ID', { timeZone: 'Asia/Jakarta', dateStyle: 'medium', timeStyle: 'short' });
    }

    function applyBarHeights(root) {
        if (!root) return;
        root.querySelectorAll('[data-height]').forEach((el) => {
            const value = Number(el.dataset.height);
            if (Number.isFinite(value)) el.style.height = `${Math.max(0, Math.min(100, value))}%`;
        });
    }

    function pushOutboxSource(row) {
        const key = String(row?.dedupe_key || '').trim();
        if (!key) return 'Manual / push uji';
        const prefix = key.split(':')[0];
        const labels = {
            email: 'Email',
            customer_notif: 'Notifikasi akun',
            broadcast: 'Broadcast',
            'refund-status-push': 'Refund',
            'wishlist-push-harga': 'Wishlist harga turun',
            'wishlist-push-stok': 'Wishlist stok menipis',
            'wishlist-push-restock': 'Wishlist stok kembali'
        };
        return labels[prefix] || prefix;
    }

    function renderOpsCenter() {
        renderHeartbeat();
        renderEmailOutbox();
        renderPushOutbox();
        renderPushDevices();
    }

    function renderHeartbeat() {
        const box = document.getElementById('dash-ops-heartbeat');
        if (!box) return;
        const beat = state.cronHeartbeat;
        if (!beat) {
            box.innerHTML = '<div class="p-3 rounded-2xl bg-amber-50 border border-amber-200 space-y-1"><p class="text-xs font-extrabold text-amber-800">Heartbeat cron belum tercatat.</p><p class="text-[11px] font-semibold text-amber-700">Pastikan supabase/fitur-operasional-desember.sql sudah dijalankan dan cron /api/telegram-cron aktif. Watchdog memberi alert Telegram bila cron mati lebih dari 15 menit.</p></div>';
            return;
        }
        const last = beat.last_run ? new Date(beat.last_run).getTime() : 0;
        const ageMin = last ? Math.max(0, Math.round((Date.now() - last) / 60000)) : null;
        const stale = !last || Date.now() - last > 15 * 60 * 1000;
        const status = beat.last_status === 'error' ? 'error' : (stale ? 'stale' : 'ok');
        const styles = {
            ok: 'bg-tosca-50 border-tosca-200 text-tosca-800',
            stale: 'bg-amber-50 border-amber-200 text-amber-800',
            error: 'bg-rose-50 border-rose-200 text-rose-800'
        };
        const labels = {
            ok: 'Cron aktif',
            stale: 'Cron terlambat lebih dari 15 menit',
            error: 'Cron terakhir gagal'
        };
        const detail = beat.detail && typeof beat.detail === 'object' ? beat.detail : {};
        box.innerHTML = `
            <div class="p-3 rounded-2xl border ${styles[status]} space-y-1.5">
                <div class="flex flex-wrap items-center justify-between gap-2">
                    <p class="text-xs font-extrabold">${escapeHtml(labels[status])}</p>
                    <span class="text-[10px] font-bold">${ageMin === null ? 'belum pernah' : ageMin + ' menit lalu'}</span>
                </div>
                <p class="text-[11px] font-semibold">Terakhir jalan: ${escapeHtml(opsTime(beat.last_run))} WIB</p>
                ${beat.last_error ? `<p class="text-[11px] font-bold break-words">Error: ${escapeHtml(beat.last_error)}</p>` : ''}
                <p class="text-[10px] font-semibold opacity-80">${escapeHtml(JSON.stringify(detail).slice(0, 240))}</p>
                ${beat.last_alert_at ? `<p class="text-[10px] font-semibold opacity-80">Alert Telegram terakhir: ${escapeHtml(opsTime(beat.last_alert_at))} (${escapeHtml(beat.last_alert_kind || '-')})</p>` : ''}
            </div>`;
    }

    async function refreshOpsCenter() {
        if (!sb || !state.user) return;
        const [emailRes, pushRes, hbRes, bRes, rRes, devRes] = await Promise.all([
            sb.from('email_outbox').select('*').order('created_at', { ascending: false }).limit(100),
            sb.from('push_outbox').select('*').order('created_at', { ascending: false }).limit(100),
            sb.from('cron_heartbeat').select('*').order('updated_at', { ascending: false }).limit(5),
            sb.from('broadcast_campaigns').select('*').order('created_at', { ascending: false }).limit(50),
            sb.from('refunds').select('*').order('created_at', { ascending: false }).limit(100),
            sb.rpc('admin_push_perangkat')
        ]);
        state.emailOutbox = emailRes.error ? [] : (emailRes.data || []);
        state.pushOutbox = pushRes.error ? [] : (pushRes.data || []);
        state.pushDevicesError = devRes.error
            ? (/could not find|does not exist|schema cache/i.test(devRes.error.message || '')
                ? 'Jalankan supabase/diagnostik-push.sql dulu.'
                : (devRes.error.message || 'Gagal membaca status perangkat.'))
            : '';
        state.pushDevices = devRes.error ? null : (devRes.data || []);
        state.cronHeartbeat = hbRes.error ? null : ((hbRes.data || []).find(row => row.id === 'telegram-cron') || (hbRes.data || [])[0] || null);
        state.broadcasts = bRes.error ? [] : (bRes.data || []);
        state.refunds = rRes.error ? [] : (rRes.data || []);
        renderOpsCenter();
        renderBroadcasts();
        renderRefunds();
        renderStockpileAdmin();
        showToast('Data Ops Center diperbarui.');
    }

    async function requeueOutbox(kind, id) {
        if (!sb) return;
        const label = kind === 'push' ? 'push' : 'email';
        if (!window.confirm(`Kirim ulang ${label} ini? Status akan kembali ke antrean.`)) return;
        const { error } = await sb.rpc('ops_requeue_outbox', { p_kind: label, p_id: Number(id) });
        if (error) {
            showToast(/could not find|does not exist|schema cache/i.test(error.message || '')
                ? 'RPC ops_requeue_outbox belum ada. Jalankan supabase/fitur-operasional-desember.sql dulu.'
                : ('Gagal mengantrekan ulang: ' + (error.message || 'coba lagi.')), 'error');
            return;
        }
        showToast(`Pesan ${label} dimasukkan lagi ke antrean. Cron akan mengirimkannya.`);
        await refreshOpsCenter();
    }

    function renderPushOutbox() {
        const box = document.getElementById('dash-push-outbox');
        if (!box) return;
        const rows = state.pushOutbox || [];
        if (rows.length === 0) {
            box.innerHTML = '<p class="text-xs text-slate-400 font-medium">Belum ada push di outbox, atau tabel push_outbox belum bisa dibaca admin.</p>';
            return;
        }
        const style = {
            pending: 'bg-amber-50 text-amber-700 border-amber-200',
            sent: 'bg-tosca-50 text-tosca-700 border-tosca-200',
            failed: 'bg-rose-50 text-rose-700 border-rose-200',
            skipped: 'bg-slate-100 text-slate-600 border-slate-200'
        };
        const failed = rows.filter(r => r.status === 'failed').length;
        box.innerHTML = `
            <p class="text-[11px] font-semibold text-slate-500 mb-1.5">${rows.length} push terakhir · ${failed} gagal</p>
            ${rows.slice(0, 30).map(row => `
                <div class="p-3 rounded-2xl border border-slate-200 bg-slate-50 space-y-1">
                    <div class="flex flex-wrap items-start justify-between gap-2">
                        <div class="min-w-0 flex-1">
                            <p class="text-xs font-extrabold text-slate-800 break-words">${escapeHtml(row.title || '(tanpa judul)')}</p>
                            <p class="text-[10px] font-semibold text-slate-500 break-all">${escapeHtml(pushOutboxSource(row))} · ${escapeHtml(row.user_id || '-')} · ${escapeHtml(opsTime(row.created_at))}</p>
                        </div>
                        <div class="flex items-center gap-1.5 shrink-0">
                            <span class="px-2.5 py-0.5 rounded-full border text-[10px] font-extrabold ${style[row.status] || style.skipped}">${escapeHtml(row.status || '-')}</span>
                            <button type="button" data-act="requeueOutbox" data-act-args="${encodeURIComponent(JSON.stringify(['push', row.id]))}" class="px-2 py-1 rounded-lg bg-white border border-slate-200 text-[10px] font-extrabold text-slate-600">Kirim ulang</button>
                        </div>
                    </div>
                    ${row.body ? `<p class="text-[11px] text-slate-600 break-words">${escapeHtml(String(row.body).slice(0, 160))}</p>` : ''}
                    ${row.last_error ? `<p class="text-[11px] font-bold text-rose-600 break-words">${escapeHtml(row.last_error)}</p>` : ''}
                </div>`).join('')}`;
    }

    function renderPushDevices() {
        const box = document.getElementById('dash-push-devices');
        if (!box) return;
        if (state.pushDevicesError) {
            box.innerHTML = `
                <div class="p-3 rounded-2xl bg-amber-50 border border-amber-200 space-y-1">
                    <p class="text-xs font-extrabold text-amber-800">Status perangkat belum bisa dibaca.</p>
                    <p class="text-[11px] font-semibold text-amber-700 break-words">${escapeHtml(state.pushDevicesError)}</p>
                </div>`;
            return;
        }
        if (!Array.isArray(state.pushDevices)) {
            box.innerHTML = '<p class="text-xs text-slate-400 font-medium">Memuat status perangkat push...</p>';
            return;
        }
        const rows = state.pushDevices;
        if (rows.length === 0) {
            box.innerHTML = '<p class="text-xs text-slate-400 font-medium">Belum ada perangkat push terdaftar.</p>';
            return;
        }
        const sent = rows.filter(row => row.last_status === 'sent').length;
        const failed = rows.filter(row => row.last_status === 'failed').length;
        const statusStyle = {
            sent: 'bg-tosca-50 text-tosca-700 border-tosca-200',
            failed: 'bg-rose-50 text-rose-700 border-rose-200'
        };
        const statusLabel = { sent: 'Terkirim', failed: 'Gagal' };
        box.innerHTML = `
            <p class="text-[11px] font-semibold text-slate-500 mb-1.5">${rows.length} perangkat · ${sent} terakhir terkirim · ${failed} gagal</p>
            <div class="space-y-2 max-h-72 overflow-y-auto pr-1">
                ${rows.map(row => `
                    <div class="p-3 rounded-2xl border border-slate-200 bg-slate-50 space-y-1">
                        <div class="flex flex-wrap items-start justify-between gap-2">
                            <div class="min-w-0 flex-1">
                                <p class="text-xs font-extrabold text-slate-800 break-words">${escapeHtml(row.pemilik || 'Akun tanpa nama')}</p>
                                <p class="text-[10px] font-semibold text-slate-500 break-all">${escapeHtml(row.label || 'Perangkat tanpa nama')} · ${escapeHtml(row.role || 'customer')} · terakhir aktif ${escapeHtml(opsTime(row.last_seen_at))}</p>
                            </div>
                            <span class="px-2.5 py-0.5 rounded-full border text-[10px] font-extrabold ${statusStyle[row.last_status] || 'bg-slate-100 text-slate-600 border-slate-200'}">${escapeHtml(statusLabel[row.last_status] || 'Belum ada kiriman')}</span>
                        </div>
                        ${row.last_sent_at ? `<p class="text-[10px] font-semibold text-slate-500">Terakhir dikirim: ${escapeHtml(opsTime(row.last_sent_at))} WIB</p>` : ''}
                        ${row.last_error ? `<p class="text-[11px] font-bold text-rose-600 break-words">${escapeHtml(row.last_error)}</p>` : ''}
                    </div>`).join('')}
            </div>`;
    }

    async function sendTestPush() {
        if (!sb) return;
        if (typeof adminCan === 'function' && !adminCan('security')) {
            showToast('Akun admin ini tidak punya akses ke modul Keamanan.', 'error');
            return;
        }
        const button = document.getElementById('btn-push-test');
        if (button) button.disabled = true;
        try {
            const { data, error } = await sb.rpc('admin_test_push');
            if (error) {
                if (typeof reportDeniedAccess === 'function') reportDeniedAccess('Kirim push uji', error);
                showToast(/could not find|does not exist|schema cache/i.test(error.message || '')
                    ? 'Fitur push uji belum ada. Jalankan supabase/diagnostik-push.sql dulu.'
                    : ('Gagal mengirim push uji: ' + (error.message || 'coba lagi.')), 'error');
                return;
            }
            const devices = Number(data?.devices) || 0;
            await refreshOpsCenter();
            showToast(`Push uji masuk antrean untuk ${devices} perangkat. Cron mengirimkannya dalam 1 menit.`);
        } catch (err) {
            console.error('Push uji error:', err);
            showToast('Gagal mengirim push uji.', 'error');
        } finally {
            if (button) button.disabled = false;
        }
    }

    // ==================== ANTREAN PACKING (ADMIN) ====================
    function getPackingQueue() {
        return (state.invoices || []).filter(inv => inv.status === 'Lunas'
            && !(inv.shipping_status || '').trim()
            && !isPoDpInvoice(inv)
            && inv.delivery_option !== 'ditimbun'
            && !inv.cancelled_at);
    }

    function renderPackingQueue() {
        const list = document.getElementById('dash-packing-list');
        if (!list) return;
        const queue = getPackingQueue();
        state.packingSelected = (state.packingSelected || []).filter(code => queue.some(inv => inv.invoice_code === code));
        if (queue.length === 0) {
            list.innerHTML = '<p class="text-xs text-slate-400 font-medium">Antrean packing kosong. Semua tagihan lunas sudah diproses.</p>';
            return;
        }
        list.innerHTML = `
            <p class="text-[11px] font-semibold text-slate-500">${queue.length} tagihan siap dikemas · ${state.packingSelected.length} dipilih</p>
            ${queue.slice(0, 60).map(inv => `
                <label data-packing-code="${escapeHtml(inv.invoice_code || '')}" class="flex items-start gap-2.5 p-3 rounded-2xl border ${state.packingSelected.includes(inv.invoice_code) ? 'border-orange-300 bg-orange-50' : 'border-slate-200 bg-slate-50'} cursor-pointer">
                    <input type="checkbox" data-packing-check value="${escapeHtml(inv.invoice_code)}" ${state.packingSelected.includes(inv.invoice_code) ? 'checked' : ''} class="mt-0.5 w-4 h-4 accent-orange-500 shrink-0">
                    <div class="min-w-0 flex-1">
                        <div class="flex flex-wrap items-center justify-between gap-1.5">
                            <p class="text-xs font-extrabold text-slate-800">${escapeHtml(inv.invoice_code || '-')}</p>
                            <span class="text-[10px] font-bold text-slate-500">${escapeHtml(inv.batch_info || 'Pesanan PICIQUW')}</span>
                        </div>
                        <p class="text-[11px] font-bold text-slate-700 truncate">${escapeHtml(inv.customer_name || '-')}${inv.customer_contact ? ' · ' + escapeHtml(inv.customer_contact) : ''}</p>
                        <p class="text-[11px] text-slate-500 line-clamp-2 whitespace-pre-line">${escapeHtml(String(inv.items_desc || '-').slice(0, 220))}</p>
                        <p class="text-[10px] font-semibold text-slate-400">${escapeHtml(getDeliveryLabel(inv.delivery_option))} · lunas ${escapeHtml(opsTime(inv.lunas_at || inv.paid_at_server || inv.created_at))}</p>
                    </div>
                </label>`).join('')}`;
    }

    async function refreshPackingQueue() {
        if (!sb || !state.user) return;
        const { data, error } = await sb.from('invoices').select('*').order('created_at', { ascending: false });
        if (error) {
            showToast('Gagal memuat antrean packing.', 'error');
            return;
        }
        state.invoices = (data || []).filter(inv => canAdminSeeGroup(getInvoiceGroup(inv)));
        renderPackingQueue();
        renderTaskCenter();
        showToast('Antrean packing diperbarui.');
    }

    function togglePackingSelectAll() {
        const queue = getPackingQueue();
        const allSelected = queue.length > 0 && queue.every(inv => (state.packingSelected || []).includes(inv.invoice_code));
        state.packingSelected = allSelected ? [] : queue.map(inv => inv.invoice_code);
        renderPackingQueue();
    }

    async function markPackingSelected() {
        if (!sb) return;
        const codes = state.packingSelected || [];
        if (codes.length === 0) {
            showToast('Pilih minimal satu tagihan dulu.', 'error');
            return;
        }
        const rows = (state.invoices || []).filter(inv => codes.includes(inv.invoice_code) && getPackingQueue().some(q => q.id === inv.id));
        const ids = rows.map(inv => inv.id).filter(Boolean);
        if (ids.length === 0) {
            showToast('Tagihan terpilih sudah tidak ada di antrean.', 'error');
            return;
        }
        if (!window.confirm(`Tandai ${ids.length} tagihan sebagai Dikemas?`)) return;
        const { data, error } = await sb.rpc('admin_bulk_mark_packed', { p_ids: ids });
        if (error) {
            showToast(/could not find|does not exist|schema cache/i.test(error.message || '')
                ? 'RPC admin_bulk_mark_packed belum ada. Jalankan supabase/fitur-operasional-desember.sql dulu.'
                : ('Gagal menandai dikemas: ' + (error.message || 'coba lagi.')), 'error');
            return;
        }
        rows.forEach(inv => { inv.shipping_status = 'Dikemas'; inv.packed_at = inv.packed_at || new Date().toISOString(); });
        state.packingSelected = [];
        renderPackingQueue();
        renderTaskCenter();
        renderAdminInvoices();
        showToast(`${Number(data) || rows.length} tagihan ditandai Dikemas.`);
    }

    function printPackingSelected() {
        const codes = state.packingSelected || [];
        if (codes.length === 0) {
            showToast('Pilih tagihan yang mau dicetak slip/labelnya.', 'error');
            return;
        }
        const area = document.getElementById('print-area');
        if (!area) return;
        const rows = codes.map(code => (state.invoices || []).find(inv => inv.invoice_code === code)).filter(Boolean);
        if (rows.length === 0) {
            showToast('Data tagihan tidak ditemukan.', 'error');
            return;
        }
        area.innerHTML = rows.map(inv => `
            <div class="print-sheet">
                <div class="print-head">
                    <div><h1>PICIQUW</h1><p>Slip Packing / Label Paket</p></div>
                    <div class="print-code">${escapeHtml(inv.invoice_code)}</div>
                </div>
                <table class="print-table">
                    <tr><th>Nama penerima</th><td>${escapeHtml(inv.customer_name || '-')}</td></tr>
                    <tr><th>Kontak</th><td>${escapeHtml(inv.customer_contact || '-')}</td></tr>
                    <tr><th>Batch</th><td>${escapeHtml(inv.batch_info || 'Pesanan PICIQUW')}</td></tr>
                    <tr><th>Grup</th><td>${escapeHtml(groupLabel(getInvoiceGroup(inv)))}</td></tr>
                    <tr><th>Opsi barang</th><td>${escapeHtml(getDeliveryLabel(inv.delivery_option))}</td></tr>
                    <tr><th>Status</th><td>${escapeHtml(inv.status)} · ${escapeHtml(inv.shipping_status || 'Belum diproses')}</td></tr>
                </table>
                <div class="print-items">
                    <h2>Isi pesanan</h2>
                    <pre>${escapeHtml(inv.items_desc || '-')}</pre>
                </div>
                <p class="print-foot">Dicetak ${escapeHtml(formatDisplayDateTime(new Date()))}, PICIQUW · ${escapeHtml(String(rows.length))} label</p>
            </div>`).join('');
        area.classList.remove('hidden');
        document.body.classList.add('printing-invoice');
        const cleanup = () => {
            area.classList.add('hidden');
            area.innerHTML = '';
            document.body.classList.remove('printing-invoice');
            window.removeEventListener('afterprint', cleanup);
        };
        window.addEventListener('afterprint', cleanup);
        setTimeout(() => { window.print(); setTimeout(cleanup, 1500); }, 60);
    }

    function validatePackingScan() {
        const input = document.getElementById('packing-scan-input');
        const result = document.getElementById('dash-packing-scan-result');
        const code = (input?.value || '').trim().toUpperCase();
        if (!code) {
            showToast('Ketik atau scan kode tagihan dulu.', 'error');
            return;
        }
        const inv = (state.invoices || []).find(row => String(row.invoice_code || '').toUpperCase() === code);
        if (!inv) {
            if (result) result.innerHTML = `<div class="p-3 rounded-2xl bg-rose-50 border border-rose-200"><p class="text-xs font-extrabold text-rose-700">Kode ${escapeHtml(code)} tidak ditemukan.</p></div>`;
            showToast('Kode tagihan tidak ditemukan.', 'error');
            return;
        }
        const queue = getPackingQueue();
        const eligible = queue.some(row => row.id === inv.id);
        if (!eligible) {
            const reason = inv.status !== 'Lunas' ? 'status belum Lunas' : ((inv.shipping_status || '').trim() ? 'sudah ' + inv.shipping_status : (inv.delivery_option === 'ditimbun' ? 'barang ditimbun' : 'bukan antrean packing'));
            if (result) result.innerHTML = `<div class="p-3 rounded-2xl bg-amber-50 border border-amber-200"><p class="text-xs font-extrabold text-amber-800">${escapeHtml(inv.invoice_code)} tidak valid untuk packing: ${escapeHtml(reason)}.</p></div>`;
            showToast('Tagihan tidak masuk antrean packing.', 'error');
            return;
        }
        state.packingSelected = state.packingSelected || [];
        if (!state.packingSelected.includes(inv.invoice_code)) state.packingSelected.push(inv.invoice_code);
        renderPackingQueue();
        if (result) result.innerHTML = `<div class="p-3 rounded-2xl bg-tosca-50 border border-tosca-200"><p class="text-xs font-extrabold text-tosca-800">${escapeHtml(inv.invoice_code)} valid dan sudah dipilih.</p><p class="text-[11px] font-semibold text-tosca-700">${escapeHtml(inv.customer_name || '-')} · ${escapeHtml(String(inv.items_desc || '-').slice(0, 120))}</p></div>`;
        if (input) input.value = '';
        input?.focus();
    }

    // ==================== BROADCAST NOTIFIKASI (ADMIN) ====================
    const BROADCAST_SEGMENTS = { all: 'Semua customer', repeat: 'Repeat (2+ lunas)', new: 'Baru / belum repeat', po: 'Peminat Open PO', restock: 'Peminat restock', wishlist: 'Punya wishlist' };
    const BROADCAST_CHANNEL_LABELS = { push: 'Push', email: 'Email', popup: 'Popup website' };

    function broadcastChannelText(channels) {
        return (channels || []).map(channel => BROADCAST_CHANNEL_LABELS[channel] || channel).join(' + ') || '-';
    }

    function renderBroadcastPreview() {
        const title = document.getElementById('broadcast-title')?.value || '';
        const body = document.getElementById('broadcast-body')?.value || '';
        const segment = document.getElementById('broadcast-segment')?.value || 'all';
        const push = Boolean(document.getElementById('broadcast-channel-push')?.checked);
        const email = Boolean(document.getElementById('broadcast-channel-email')?.checked);
        const popup = Boolean(document.getElementById('broadcast-channel-popup')?.checked);
        const scheduled = document.getElementById('broadcast-scheduled')?.value || '';
        const titleEl = document.getElementById('broadcast-preview-title');
        const bodyEl = document.getElementById('broadcast-preview-body');
        const metaEl = document.getElementById('broadcast-preview-meta');
        if (titleEl) titleEl.textContent = title.trim() || 'Judul broadcast';
        if (bodyEl) bodyEl.textContent = body.trim() || 'Isi pesan akan tampil di sini.';
        if (metaEl) {
            const channels = [push ? 'Push' : '', email ? 'Email' : '', popup ? 'Popup website' : ''].filter(Boolean).join(' + ') || 'belum ada saluran';
            const when = scheduled ? `dijadwalkan ${opsTime(scheduled)} WIB` : 'dikirim pada putaran cron berikutnya';
            metaEl.textContent = `${BROADCAST_SEGMENTS[segment] || segment} · ${channels} · ${when}`;
        }
    }

    async function handleSaveBroadcast(event) {
        event.preventDefault();
        if (!sb) return;
        if (!adminCan('broadcast')) {
            showToast('Akun admin ini tidak punya akses ke modul Broadcast.', 'error');
            return;
        }
        const title = (document.getElementById('broadcast-title')?.value || '').trim();
        const body = (document.getElementById('broadcast-body')?.value || '').trim();
        const url = (document.getElementById('broadcast-url')?.value || '').trim() || '/';
        const segment = document.getElementById('broadcast-segment')?.value || 'all';
        const channels = [];
        if (document.getElementById('broadcast-channel-push')?.checked) channels.push('push');
        if (document.getElementById('broadcast-channel-email')?.checked) channels.push('email');
        if (document.getElementById('broadcast-channel-popup')?.checked) channels.push('popup');
        const scheduledValue = document.getElementById('broadcast-scheduled')?.value || '';
        if (!title || !body) {
            showToast('Judul dan isi broadcast wajib diisi.', 'error');
            return;
        }
        if (channels.length === 0) {
            showToast('Pilih minimal satu saluran: push, email, atau popup website.', 'error');
            return;
        }
        const urlOk = (url.startsWith('/') && !url.startsWith('//') && !url.includes('\\') && !/\s/.test(url))
            || /^https:\/\/[A-Za-z0-9.-]+([/?#]\S*)?$/.test(url);
        if (!urlOk) {
            showToast('Link tujuan harus berupa path /... atau URL https:// yang valid.', 'error');
            return;
        }
        const scheduledAt = scheduledValue ? new Date(scheduledValue).toISOString() : new Date().toISOString();
        const { error } = await sb.rpc('admin_save_broadcast', {
            p_title: title, p_body: body, p_url: url, p_channels: channels, p_segment: segment, p_scheduled_at: scheduledAt
        });
        if (error) {
            if (typeof reportDeniedAccess === 'function') reportDeniedAccess('Simpan broadcast', error);
            showToast(/could not find|does not exist|schema cache/i.test(error.message || '')
                ? 'Fitur broadcast belum ada di database. Jalankan supabase/fitur-operasional-desember.sql dulu.'
                : ('Gagal menyimpan broadcast: ' + (error.message || 'coba lagi.')), 'error');
            return;
        }
        document.getElementById('broadcast-title').value = '';
        document.getElementById('broadcast-body').value = '';
        document.getElementById('broadcast-scheduled').value = '';
        renderBroadcastPreview();
        await refreshOpsCenter();
        showToast('Broadcast tersimpan dan masuk jadwal.');
    }

    async function cancelBroadcast(id) {
        if (!sb) return;
        if (!adminCan('broadcast')) {
            showToast('Akun admin ini tidak punya akses ke modul Broadcast.', 'error');
            return;
        }
        if (!window.confirm('Batalkan broadcast terjadwal ini?')) return;
        const { error } = await sb.rpc('admin_cancel_broadcast', { p_id: id });
        if (error) {
            if (typeof reportDeniedAccess === 'function') reportDeniedAccess('Batalkan broadcast', error);
            showToast('Gagal membatalkan broadcast: ' + (error.message || 'coba lagi.'), 'error');
            return;
        }
        showToast('Broadcast dibatalkan.');
        await refreshOpsCenter();
    }

    async function deleteBroadcast(id) {
        if (!sb) return;
        if (!adminCan('broadcast')) {
            showToast('Akun admin ini tidak punya akses ke modul Broadcast.', 'error');
            return;
        }
        const row = (state.broadcasts || []).find(item => String(item.id) === String(id));
        const hasPopup = Array.isArray(row?.channels) && row.channels.includes('popup');
        const message = hasPopup
            ? 'Hapus broadcast ini? Popup yang sudah tampil di situs ikut hilang.'
            : 'Hapus broadcast ini dari daftar? Riwayat broadcast ini tidak bisa dikembalikan.';
        if (!window.confirm(message)) return;
        const { error } = await sb.rpc('admin_delete_broadcast', { p_id: id });
        if (error) {
            if (typeof reportDeniedAccess === 'function') reportDeniedAccess('Hapus broadcast', error);
            showToast(/could not find|does not exist|schema cache/i.test(error.message || '')
                ? 'Fitur hapus broadcast belum ada. Jalankan supabase/kesehatan-keamanan-admin.sql dulu.'
                : ('Gagal menghapus broadcast: ' + (error.message || 'coba lagi.')), 'error');
            return;
        }
        showToast('Broadcast dihapus.');
        await refreshOpsCenter();
    }

    function renderBroadcasts() {
        const box = document.getElementById('dash-broadcast-list');
        if (!box) return;
        const rows = state.broadcasts || [];
        if (rows.length === 0) {
            box.innerHTML = '<p class="text-xs text-slate-400 font-medium">Belum ada broadcast. Buat yang pertama lewat form di atas.</p>';
            renderBroadcastPreview();
            return;
        }
        const statusStyle = {
            scheduled: 'bg-amber-50 text-amber-700 border-amber-200',
            processing: 'bg-sky-50 text-sky-700 border-sky-200',
            sent: 'bg-tosca-50 text-tosca-700 border-tosca-200',
            cancelled: 'bg-slate-100 text-slate-500 border-slate-200',
            failed: 'bg-rose-50 text-rose-700 border-rose-200'
        };
        box.innerHTML = rows.slice(0, 20).map(row => {
            const channels = Array.isArray(row.channels) ? row.channels : [];
            const popupActive = channels.includes('popup');
            const hasQueue = channels.some(channel => channel === 'push' || channel === 'email');
            const queueText = `Antrean push ${Number(row.stats?.push) || 0} · email ${Number(row.stats?.email) || 0}`;
            const deliveryText = popupActive
                ? `Popup website aktif${hasQueue ? ' · ' + queueText : ' · tidak memakai antrean push atau email'}`
                : queueText;
            const canDelete = ['sent', 'cancelled', 'failed'].includes(row.status);
            return `
            <div class="p-3 rounded-2xl border border-slate-200 bg-slate-50 space-y-1">
                <div class="flex flex-wrap items-start justify-between gap-2">
                    <div class="min-w-0 flex-1">
                        <p class="text-xs font-extrabold text-slate-800 break-words">${escapeHtml(row.title || '-')}</p>
                        <p class="text-[11px] text-slate-600 break-words">${escapeHtml(String(row.body || '').slice(0, 180))}</p>
                        <p class="text-[10px] font-semibold text-slate-400">${escapeHtml(BROADCAST_SEGMENTS[row.segment] || row.segment || '-')} · ${escapeHtml(broadcastChannelText(row.channels))} · jadwal ${escapeHtml(opsTime(row.scheduled_at))} WIB</p>
                        <p class="text-[10px] font-semibold ${popupActive ? 'text-tosca-700' : 'text-slate-400'}">${escapeHtml(deliveryText)}</p>
                    </div>
                    <div class="flex flex-wrap items-center gap-1.5 shrink-0">
                        <span class="px-2.5 py-0.5 rounded-full border text-[10px] font-extrabold ${statusStyle[row.status] || statusStyle.scheduled}">${escapeHtml(row.status || '-')}</span>
                        ${row.status === 'scheduled' ? `<button type="button" data-act="cancelBroadcast" data-act-args="${encodeURIComponent(JSON.stringify([row.id]))}" class="px-2 py-1 rounded-lg bg-white border border-rose-200 text-[10px] font-extrabold text-rose-600">Batalkan</button>` : ''}
                        ${canDelete ? `<button type="button" data-act="deleteBroadcast" data-act-args="${encodeURIComponent(JSON.stringify([row.id]))}" class="px-2 py-1 rounded-lg bg-white border border-rose-200 text-[10px] font-extrabold text-rose-600">Hapus</button>` : ''}
                    </div>
                </div>
            </div>`;
        }).join('');
        renderBroadcastPreview();
    }

    // ==================== REFUND & PENITIPAN (ADMIN) ====================
    function renderRefunds() {
        if (typeof adminCan === 'function' && !adminCan('finance')) return;
        const box = document.getElementById('dash-refund-list');
        if (box) {
            const rows = state.refunds || [];
            if (rows.length === 0) {
                box.innerHTML = '<p class="text-xs text-slate-400 font-medium">Belum ada catatan refund.</p>';
            } else {
                const statusStyle = {
                    Diajukan: 'bg-amber-50 text-amber-700 border-amber-200',
                    Disetujui: 'bg-sky-50 text-sky-700 border-sky-200',
                    Dibayar: 'bg-tosca-50 text-tosca-700 border-tosca-200',
                    Ditolak: 'bg-rose-50 text-rose-700 border-rose-200'
                };
                box.innerHTML = rows.slice(0, 40).map(row => `
                    <div class="p-3 rounded-2xl border border-slate-200 bg-slate-50 space-y-1.5">
                        <div class="flex flex-wrap items-start justify-between gap-2">
                            <div class="min-w-0 flex-1">
                                <p class="text-xs font-extrabold text-slate-800">${escapeHtml(row.invoice_code || '-')} · ${formatRupiah(row.amount || 0)}</p>
                                <p class="text-[11px] font-bold text-slate-600">${escapeHtml(row.customer_name || '-')} · ${escapeHtml(opsTime(row.created_at))} WIB</p>
                                ${row.reason ? `<p class="text-[11px] text-slate-500 break-words"><span class="font-bold text-slate-600">Alasan:</span> ${escapeHtml(row.reason)}</p>` : ''}
                                ${row.bank_account ? `<p class="text-[11px] text-slate-600 break-words"><span class="font-bold">Rekening tujuan:</span> ${escapeHtml(row.bank_account)}</p>` : ''}
                                ${(row.proof_path || row.proof_url) ? `<button type="button" data-act="openInvoiceProof" data-act-args="${encodeURIComponent(JSON.stringify([row.proof_path || '', row.proof_url || '', 'Bukti klaim refund ' + (row.invoice_code || '')]))}" class="text-[10px] font-extrabold text-lilac-600 underline">Lihat bukti refund</button>` : '<span class="text-[10px] font-semibold text-slate-400">Belum ada bukti</span>'}
                            </div>
                            <div class="flex flex-wrap items-center gap-1.5 shrink-0">
                                <span class="px-2.5 py-0.5 rounded-full border text-[10px] font-extrabold ${statusStyle[row.status] || statusStyle.Diajukan}">${escapeHtml(row.status || '-')}</span>
                                <select data-refund-status="${escapeHtml(row.id)}" aria-label="Ubah status refund" class="px-2 py-1 rounded-lg bg-white border border-slate-200 text-[10px] font-bold text-slate-700">
                                    ${['Diajukan', 'Disetujui', 'Dibayar', 'Ditolak'].map(s => `<option value="${s}" ${row.status === s ? 'selected' : ''}>${s}</option>`).join('')}
                                </select>
                                <button type="button" data-act="deleteRefund" data-act-args="${encodeURIComponent(JSON.stringify([row.id]))}" class="px-2 py-1 rounded-lg bg-rose-50 border border-rose-200 text-[10px] font-extrabold text-rose-600">Hapus</button>
                            </div>
                        </div>
                    </div>`).join('');
            }
        }
        renderStockpileAdmin();
    }

    async function handleSaveRefund(event) {
        event.preventDefault();
        if (!sb) return;
        if (!adminCan('finance')) {
            showToast('Akun admin ini tidak punya akses ke modul Keuangan.', 'error');
            return;
        }
        const amount = Number(document.getElementById('refund-amount')?.value || 0);
        if (!Number.isFinite(amount) || amount <= 0) {
            showToast('Nominal refund harus lebih dari 0.', 'error');
            return;
        }
        const invoiceCode = (document.getElementById('refund-invoice-code')?.value || '').trim().toUpperCase();
        const inv = (state.invoices || []).find(row => String(row.invoice_code || '').toUpperCase() === invoiceCode);
        const profile = inv?.user_id ? (state.profiles || []).find(p => p.user_id === inv.user_id) : null;
        const payload = {
            invoice_code: invoiceCode,
            user_id: inv?.user_id || null,
            customer_name: (document.getElementById('refund-customer-name')?.value || '').trim() || inv?.customer_name || profile?.full_name || '',
            amount,
            status: document.getElementById('refund-status')?.value || 'Diajukan',
            proof_url: (document.getElementById('refund-proof-url')?.value || '').trim(),
            reason: (document.getElementById('refund-reason')?.value || '').trim()
        };
        if (!await requireAdminReauth(`Mencatat refund ${formatRupiah(amount)} butuh password admin.`)) return;
        const { data, error } = await sb.from('refunds').insert([payload]).select().maybeSingle();
        if (error) {
            if (typeof reportDeniedAccess === 'function') reportDeniedAccess('Catat refund', error);
            showToast(/could not find|does not exist|schema cache/i.test(error.message || '')
                ? 'Tabel refunds belum ada. Jalankan supabase/fitur-operasional-desember.sql dulu.'
                : ('Gagal menyimpan refund: ' + (error.message || 'coba lagi.')), 'error');
            return;
        }
        if (data) state.refunds = [data, ...(state.refunds || [])];
        ['refund-invoice-code', 'refund-customer-name', 'refund-amount', 'refund-proof-url', 'refund-reason'].forEach(id => { const el = document.getElementById(id); if (el) el.value = ''; });
        renderRefunds();
        showToast('Refund dicatat di buku refund.');
    }

    async function updateRefundStatus(id, status) {
        if (!sb) return;
        if (!adminCan('finance')) {
            showToast('Akun admin ini tidak punya akses ke modul Keuangan.', 'error');
            await renderRefunds();
            return;
        }
        const next = ['Diajukan', 'Disetujui', 'Dibayar', 'Ditolak'].includes(status) ? status : 'Diajukan';
        if (next === 'Disetujui' || next === 'Dibayar') {
            if (!await requireAdminReauth(`Menyetujui refund ${formatRupiah((state.refunds || []).find(r => String(r.id) === String(id))?.amount || 0)} butuh password admin.`)) {
                renderRefunds();
                return;
            }
        }
        const { error } = await sb.from('refunds').update({ status: next }).eq('id', id);
        if (error) {
            if (typeof reportDeniedAccess === 'function') reportDeniedAccess('Ubah status refund', error);
            showToast('Gagal mengubah status refund.', 'error');
            return;
        }
        const row = (state.refunds || []).find(r => String(r.id) === String(id));
        if (row) row.status = next;
        renderRefunds();
        showToast('Status refund: ' + next);
    }

    async function deleteRefund(id) {
        if (!sb) return;
        if (!adminCan('finance')) {
            showToast('Akun admin ini tidak punya akses ke modul Keuangan.', 'error');
            return;
        }
        if (!window.confirm('Hapus catatan refund ini?')) return;
        if (!await requireAdminReauth('Menghapus catatan refund butuh password admin.')) return;
        const { error } = await sb.from('refunds').delete().eq('id', id);
        if (error) {
            if (typeof reportDeniedAccess === 'function') reportDeniedAccess('Hapus refund', error);
            showToast('Gagal menghapus refund.', 'error');
            return;
        }
        state.refunds = (state.refunds || []).filter(r => String(r.id) !== String(id));
        renderRefunds();
        showToast('Catatan refund dihapus.');
    }

    function getStockpileRows() {
        return (state.invoices || []).filter(inv => inv.delivery_option === 'ditimbun' && inv.status === 'Lunas' && !inv.cancelled_at);
    }

    function renderStockpileAdmin() {
        const box = document.getElementById('dash-stockpile-list');
        if (!box) return;
        const rows = getStockpileRows();
        if (rows.length === 0) {
            box.innerHTML = '<p class="text-xs text-slate-400 font-medium">Belum ada barang ditimbun berstatus Lunas.</p>';
            return;
        }
        box.innerHTML = rows.slice(0, 40).map(inv => {
            const days = Math.max(1, Math.min(365, Number(inv.stockpile_days) || 30));
            const start = inv.stockpile_since || inv.lunas_at || inv.paid_at_server || inv.created_at;
            const startMs = start ? new Date(start).getTime() : Date.now();
            const due = new Date(startMs + days * 86400000);
            const leftDays = Math.ceil((due.getTime() - Date.now()) / 86400000);
            return `
                <div class="p-3 rounded-2xl border ${leftDays <= 3 ? 'border-amber-300 bg-amber-50' : 'border-slate-200 bg-slate-50'} space-y-1.5">
                    <div class="flex flex-wrap items-center justify-between gap-2">
                        <div class="min-w-0">
                            <p class="text-xs font-extrabold text-slate-800">${escapeHtml(inv.invoice_code || '-')} · ${escapeHtml(inv.customer_name || '-')}</p>
                            <p class="text-[11px] font-semibold text-slate-500">Mulai ${escapeHtml(opsTime(start))} · batas ${escapeHtml(opsTime(due))} · ${leftDays >= 0 ? leftDays + ' hari lagi' : 'lewat ' + Math.abs(leftDays) + ' hari'}</p>
                            ${inv.stockpile_reminder_sent_at ? `<p class="text-[10px] font-semibold text-slate-400">Pengingat terakhir: ${escapeHtml(opsTime(inv.stockpile_reminder_sent_at))}</p>` : ''}
                        </div>
                        <div class="flex flex-wrap items-center gap-1.5 shrink-0">
                            <label class="text-[10px] font-bold text-slate-500" for="stockpile-days-${escapeHtml(inv.id)}">Masa (hari)</label>
                            <input type="number" id="stockpile-days-${escapeHtml(inv.id)}" min="1" max="365" value="${days}" class="w-16 px-2 py-1 rounded-lg bg-white border border-slate-200 text-[11px] font-extrabold text-slate-800">
                            <button type="button" data-act="saveStockpileDays" data-act-args="${encodeURIComponent(JSON.stringify([inv.id]))}" class="px-2.5 py-1.5 rounded-lg bg-white border border-slate-200 text-[10px] font-extrabold text-slate-600">Simpan</button>
                            <button type="button" data-act="remindStockpile" data-act-args="${encodeURIComponent(JSON.stringify([inv.id]))}" class="px-2.5 py-1.5 rounded-lg bg-amber-500 hover:bg-amber-600 text-white text-[10px] font-extrabold">Ingatkan</button>
                        </div>
                    </div>
                </div>`;
        }).join('');
    }

    async function saveStockpileDays(invoiceId) {
        if (!sb) return;
        const input = document.getElementById(`stockpile-days-${invoiceId}`);
        const days = Number(input?.value || 30);
        const { error } = await sb.rpc('admin_save_stockpile', { p_invoice_id: invoiceId, p_days: Math.max(1, Math.min(365, days)) });
        if (error) {
            showToast(/could not find|does not exist|schema cache/i.test(error.message || '')
                ? 'Fitur penitipan belum ada di database. Jalankan supabase/fitur-operasional-desember.sql dulu.'
                : ('Gagal menyimpan masa penitipan: ' + (error.message || 'coba lagi.')), 'error');
            return;
        }
        const inv = (state.invoices || []).find(row => String(row.id) === String(invoiceId));
        if (inv) { inv.stockpile_days = Math.max(1, Math.min(365, days)); inv.stockpile_reminder_sent_at = null; }
        renderStockpileAdmin();
        showToast('Masa penitipan disimpan.');
    }

    async function remindStockpile(invoiceId) {
        if (!sb) return;
        if (!window.confirm('Kirim pengingat penitipan ke customer sekarang?')) return;
        const { error } = await sb.rpc('admin_remind_stockpile', { p_invoice_id: invoiceId });
        if (error) {
            showToast('Gagal mengirim pengingat: ' + (error.message || 'coba lagi.'), 'error');
            return;
        }
        const inv = (state.invoices || []).find(row => String(row.id) === String(invoiceId));
        if (inv) inv.stockpile_reminder_sent_at = new Date().toISOString();
        renderStockpileAdmin();
        showToast('Pengingat penitipan dikirim ke notifikasi dan email customer.');
    }

    // ==================== CRM: WHATSAPP & SEGMEN ====================
    function buildCustomerWhatsAppUrl(profile, templateKey) {
        const raw = String(profile?.contact || '').trim();
        const digits = raw.replace(/[^0-9]/g, '');
        if (!digits || digits.length < 8) return '';
        const phone = digits.startsWith('62') ? digits : (digits.startsWith('0') ? '62' + digits.slice(1) : '62' + digits);
        const name = profile?.full_name || 'Kak';
        const templates = {
            followup: `Halo ${name}, terima kasih sudah order di PICIQUW! Kalau ada kendala atau mau order lagi, balas pesan ini ya.`,
            po: `Halo ${name}, Open PO baru sudah dibuka di PICIQUW! Cek katalog terbaru di situs dan amankan slotmu ya.`,
            restock: `Halo ${name}, ada restock dan promo baru di PICIQUW. Cek produk incaranmu sebelum kehabisan ya!`
        };
        return `https://wa.me/${phone}?text=${encodeURIComponent(templates[templateKey] || templates.followup)}`;
    }

    // ==================== ANALITIK: FUNNEL & CSV ====================
    function buildAnalyticsCsvRows() {
        const events = state.analyticsEvents || [];
        const counts = {};
        const sources = new Map();
        const funnel = new Map();
        events.forEach(row => {
            counts[row.event] = (counts[row.event] || 0) + 1;
            const meta = row.meta || {};
            const source = meta.utm_source || (meta.referrer ? 'ref:' + meta.referrer : (meta.utm_campaign ? 'campaign:' + meta.utm_campaign : 'direct'));
            sources.set(source, (sources.get(source) || 0) + 1);
            if (['product_view', 'begin_checkout', 'order_created', 'proof_uploaded'].includes(row.event)) {
                const pid = String(meta.product_id || '').trim();
                if (!pid) return;
                const key = pid;
                if (!funnel.has(key)) funnel.set(key, { product_id: key, name: '', view: 0, checkout: 0, order: 0, paid: 0 });
                const item = funnel.get(key);
                const product = (state.products || []).find(p => String(p.id) === key);
                if (product) item.name = product.name || '';
                if (row.event === 'product_view') item.view += 1;
                if (row.event === 'begin_checkout') item.checkout += 1;
                if (row.event === 'order_created') item.order += 1;
                if (row.event === 'proof_uploaded') item.paid += 1;
            }
        });
        const rows = [['jenis', 'kunci', 'nilai', 'detail']];
        Object.keys(counts).sort((a, b) => counts[b] - counts[a]).forEach(event => rows.push(['event', event, counts[event], '']));
        [...sources.entries()].sort((a, b) => b[1] - a[1]).forEach(([source, n]) => rows.push(['sumber_trafik', source, n, '']));
        [...funnel.values()].sort((a, b) => b.view - a.view).forEach(item => {
            rows.push(['funnel_produk', item.product_id, item.view, `nama=${item.name}; checkout=${item.checkout}; order=${item.order}; bayar=${item.paid}`]);
        });
        return rows;
    }

    function exportAnalyticsCSV() {
        const rows = buildAnalyticsCsvRows();
        if (rows.length <= 1) {
            showToast('Belum ada data analitik untuk diekspor.', 'error');
            return;
        }
        const csv = rows.map(r => r.map(cell => `"${String(cell === null || cell === undefined ? '' : cell).replace(/"/g, '""')}"`).join(',')).join('\r\n');
        const blob = new Blob(['\uFEFF' + csv], { type: 'text/csv;charset=utf-8;' });
        const url = URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.href = url;
        link.download = `piciquw-analitik-${new Date().toISOString().slice(0, 10)}.csv`;
        document.body.appendChild(link);
        link.click();
        link.remove();
        setTimeout(() => URL.revokeObjectURL(url), 4000);
        showToast('CSV analitik diunduh.');
    }

    // ==================== TIKET: TEMPLATE BALASAN CEPAT ====================
    function applyTicketTemplate(id) {
        const select = document.getElementById(`ticket-template-${id}`);
        const textarea = document.getElementById(`ticket-reply-${id}`);
        if (!select || !textarea) return;
        const template = TICKET_REPLY_TEMPLATES.find(tpl => tpl.key === select.value);
        if (template) {
            textarea.value = template.text;
            showToast('Template dimasukkan ke balasan. Edit dulu sebelum kirim.');
        }
        textarea.focus();
    }

    // ==================== ANTREAN VERIFIKASI BUKTI BAYAR ====================
    const PROOF_QUEUE = { currentId: null };

    function getProofQueueRows() {
        return (state.invoices || [])
            .filter(inv => inv && inv.status === 'Menunggu Verifikasi')
            .sort((a, b) => new Date(a.paid_at_server || a.created_at || 0) - new Date(b.paid_at_server || b.created_at || 0));
    }

    async function renderProofQueue() {
        const box = document.getElementById('proof-queue');
        if (!box || !state.user) return;
        const rows = getProofQueueRows();
        if (rows.length === 0) {
            PROOF_QUEUE.currentId = null;
            box.innerHTML = '<p class="text-xs font-semibold text-slate-500">Tidak ada bukti bayar yang menunggu verifikasi.</p>';
            return;
        }
        const current = rows.find(row => row.id === PROOF_QUEUE.currentId) || rows[0];
        PROOF_QUEUE.currentId = current.id;
        const index = rows.findIndex(row => row.id === current.id);
        const navBase = 'px-3 py-2 rounded-xl border text-[11px] font-extrabold transition';
        const navOff = 'bg-slate-100 text-slate-400 border-slate-200 cursor-not-allowed';
        const navOn = 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50';

        box.innerHTML = `
            <div class="flex flex-wrap items-center justify-between gap-2">
                <p class="text-[11px] font-extrabold text-slate-600">Bukti ${index + 1} dari ${rows.length}, urut paling lama menunggu</p>
                <div class="flex items-center gap-1.5">
                    <button type="button" data-act="proofQueueStep" data-act-args="${encodeURIComponent(JSON.stringify([-1]))}" ${index === 0 ? 'disabled' : ''} class="${navBase} ${index === 0 ? navOff : navOn}">Sebelumnya</button>
                    <button type="button" data-act="proofQueueStep" data-act-args="${encodeURIComponent(JSON.stringify([1]))}" ${index === rows.length - 1 ? 'disabled' : ''} class="${navBase} ${index === rows.length - 1 ? navOff : navOn}">Berikutnya</button>
                </div>
            </div>
            <div class="grid grid-cols-1 lg:grid-cols-2 gap-3 mt-3">
                <div id="proof-queue-image"><p class="text-xs font-semibold text-slate-500 p-4">Memuat foto bukti...</p></div>
                <div class="space-y-2">
                    <div class="p-3 rounded-2xl bg-slate-50 border border-slate-200 space-y-1">
                        <p class="font-display font-black text-sm text-purple-700 tracking-wider break-all">${escapeHtml(current.invoice_code)}</p>
                        <p class="text-xs font-bold text-slate-700">${escapeHtml(current.customer_name || '-')} · ${escapeHtml(current.customer_contact || '-')}</p>
                        <p class="text-[11px] font-semibold text-slate-500">${escapeHtml(current.batch_info || 'Tanpa batch')} · ${escapeHtml(formatTimestampOrRaw(current.paid_at_server || current.created_at, '-'))}</p>
                        <p class="text-xs font-extrabold text-slate-800">Nominal: ${escapeHtml(formatRupiah(Number(current.amount) || 0))}</p>
                        ${String(current.proof_note || '').trim() ? `<p class="text-[11px] font-semibold text-slate-500">Catatan customer: ${escapeHtml(current.proof_note)}</p>` : ''}
                        ${current.proof_hash ? `<p class="text-[10px] font-semibold text-slate-400 break-all">Hash bukti: ${escapeHtml(String(current.proof_hash).slice(0, 24))}...</p>` : ''}
                    </div>
                    <div class="flex flex-wrap gap-2">
                        <button type="button" data-act="openConfirmLunasModal" data-act-args="${encodeURIComponent(JSON.stringify([current.id]))}" class="flex-1 min-h-[44px] px-3.5 py-2.5 rounded-2xl bg-emerald-500 hover:bg-emerald-600 text-white text-xs font-extrabold transition">Setujui Lunas</button>
                        <button type="button" data-act="openTaskInvoice" data-act-args="${encodeURIComponent(JSON.stringify([current.invoice_code]))}" class="min-h-[44px] px-3.5 py-2.5 rounded-2xl bg-white border border-slate-200 hover:bg-slate-50 text-slate-700 text-xs font-extrabold transition">Buka Tagihan</button>
                    </div>
                    <div class="p-3 rounded-2xl border border-rose-200 bg-rose-50/60 space-y-2">
                        <label for="proof-queue-reject-note" class="block text-[11px] font-extrabold text-rose-700">Tolak bukti dengan catatan</label>
                        <textarea id="proof-queue-reject-note" rows="2" maxlength="300" placeholder="Contoh: nominal transfer tidak sesuai tagihan." class="w-full px-3 py-2 rounded-xl bg-white border border-rose-200 focus:border-rose-400 outline-none text-[11px] font-semibold text-slate-700"></textarea>
                        <button type="button" data-act="rejectProofQueue" data-act-args="${encodeURIComponent(JSON.stringify([current.id]))}" class="w-full min-h-[40px] px-3.5 py-2 rounded-xl bg-white border border-rose-200 hover:bg-rose-100 text-rose-700 text-xs font-extrabold transition">Tolak Bukti</button>
                    </div>
                </div>
            </div>`;
        if (window.lucide) lucide.createIcons();

        const imgWrap = document.getElementById('proof-queue-image');
        if (!imgWrap) return;
        const src = await getProofDisplayUrl(current);
        if (!document.body.contains(imgWrap) || PROOF_QUEUE.currentId !== current.id) return;
        imgWrap.innerHTML = src
            ? `<img src="${escapeHtml(src)}" alt="Bukti bayar ${escapeHtml(current.invoice_code)}" class="max-h-96 w-full object-contain rounded-2xl border border-slate-200 bg-slate-50">`
            : '<div class="h-48 rounded-2xl border border-slate-200 bg-slate-50 flex items-center justify-center text-xs font-semibold text-slate-500 px-4 text-center">Bukti bayar tidak bisa ditampilkan. File mungkin sudah dihapus atau tautan kedaluwarsa.</div>';
    }

    function proofQueueStep(delta) {
        const rows = getProofQueueRows();
        if (rows.length === 0) return;
        const currentIndex = rows.findIndex(row => row.id === PROOF_QUEUE.currentId);
        const next = Math.min(rows.length - 1, Math.max(0, (currentIndex < 0 ? 0 : currentIndex) + Number(delta || 0)));
        PROOF_QUEUE.currentId = rows[next].id;
        renderProofQueue();
    }

    async function rejectProofQueue(id) {
        if (!state.user || !sb) return;
        if (!adminCan('orders')) {
            showToast('Akun admin ini tidak punya akses ke modul Pesanan.', 'error');
            return;
        }
        const inv = (state.invoices || []).find(row => row.id === id);
        if (!inv) return;
        const note = (document.getElementById('proof-queue-reject-note')?.value || '').trim();
        if (!note) {
            showToast('Tulis catatan penolakan dulu supaya customer tahu yang perlu diperbaiki.', 'error');
            return;
        }
        const { error } = await sb.rpc('admin_save_invoice', { p_id: id, p_data: { status: 'Bukti Ditolak', admin_note: note } });
        if (error) {
            showToast('Gagal menolak bukti bayar.', 'error');
            return;
        }
        PROOF_QUEUE.currentId = null;
        await fetchAllData();
        notifyTelegramOrder(inv.invoice_code);
        showToast(`Bukti ${inv.invoice_code} ditolak, customer diminta unggah ulang.`);
    }

    // ==================== LAPORAN LABA PER BATCH / BULAN ====================
    const PROFIT_MONTH_LIMIT = 6;

    function getProfitReportRows(mode) {
        const paid = (state.invoices || []).filter(inv => inv && inv.status === 'Lunas');
        const groups = new Map();
        const monthKeys = [];
        const now = new Date();
        if (mode === 'batch') {
            paid.forEach(inv => {
                const key = String(inv.batch_info || '').trim() || 'Tanpa batch';
                const entry = groups.get(key) || { key, label: key, orders: 0, omzet: 0, modal: 0, laba: 0, weight: 0, missingCost: 0 };
                const amount = Number(inv.amount) || 0;
                const cost = Number(inv.cost_amount) || 0;
                entry.orders += 1;
                entry.omzet += amount;
                entry.modal += cost;
                entry.laba += amount - cost;
                entry.weight += Number(inv.weight_grams) || 0;
                if (!cost) entry.missingCost += 1;
                groups.set(key, entry);
            });
            return [...groups.values()].sort((a, b) => b.laba - a.laba || b.omzet - a.omzet);
        }
        for (let i = 0; i < PROFIT_MONTH_LIMIT; i += 1) {
            const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
            const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
            monthKeys.push(key);
            groups.set(key, {
                key,
                label: d.toLocaleDateString('id-ID', { month: 'short', year: 'numeric' }),
                orders: 0, omzet: 0, modal: 0, laba: 0, weight: 0, missingCost: 0
            });
        }
        paid.forEach(inv => {
            const date = new Date(inv.paid_at_server || inv.lunas_at || inv.created_at || 0);
            if (Number.isNaN(date.getTime())) return;
            const key = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`;
            const entry = groups.get(key);
            if (!entry) return;
            const amount = Number(inv.amount) || 0;
            const cost = Number(inv.cost_amount) || 0;
            entry.orders += 1;
            entry.omzet += amount;
            entry.modal += cost;
            entry.laba += amount - cost;
            entry.weight += Number(inv.weight_grams) || 0;
            if (!cost) entry.missingCost += 1;
        });
        return monthKeys.map(key => groups.get(key));
    }

    function renderProfitReport() {
        const table = document.getElementById('profit-report-table');
        const summary = document.getElementById('profit-report-summary');
        if (!table || !summary || !state.user) return;
        const mode = document.getElementById('profit-report-mode')?.value === 'batch' ? 'batch' : 'month';
        const rows = getProfitReportRows(mode);
        const totals = rows.reduce((acc, row) => {
            acc.orders += row.orders;
            acc.omzet += row.omzet;
            acc.modal += row.modal;
            acc.laba += row.laba;
            acc.weight += row.weight;
            acc.missingCost += row.missingCost;
            return acc;
        }, { orders: 0, omzet: 0, modal: 0, laba: 0, weight: 0, missingCost: 0 });
        const weightText = value => `${(value / 1000).toLocaleString('id-ID', { maximumFractionDigits: 2 })} kg`;
        const tiles = [
            { label: 'Omzet', value: formatRupiah(totals.omzet), tone: 'text-tosca-700' },
            { label: 'Modal', value: formatRupiah(totals.modal), tone: 'text-slate-800' },
            { label: 'Laba', value: formatRupiah(totals.laba), tone: totals.laba < 0 ? 'text-rose-600' : 'text-emerald-700' },
            { label: 'Berat', value: weightText(totals.weight), tone: 'text-slate-800' }
        ];
        summary.innerHTML = tiles.map(tile => `
            <div class="p-3 rounded-2xl bg-slate-50 border border-slate-200">
                <p class="text-[10px] font-extrabold uppercase tracking-wider text-slate-500">${escapeHtml(tile.label)}</p>
                <p class="font-display font-black text-sm sm:text-base ${tile.tone} mt-0.5">${escapeHtml(tile.value)}</p>
            </div>`).join('');
        if (!rows.some(row => row.orders > 0)) {
            table.innerHTML = '<p class="text-xs font-semibold text-slate-500 py-2">Belum ada tagihan Lunas pada periode ini.</p>';
            return;
        }
        table.innerHTML = `
            <table class="w-full text-[11px] sm:text-xs">
                <thead>
                    <tr class="text-slate-500 uppercase tracking-wider text-[10px]">
                        <th class="text-left font-extrabold pb-1 pr-2">${mode === 'batch' ? 'Batch' : 'Bulan'}</th>
                        <th class="text-right font-extrabold pb-1 px-2">Lunas</th>
                        <th class="text-right font-extrabold pb-1 px-2">Omzet</th>
                        <th class="text-right font-extrabold pb-1 px-2">Modal</th>
                        <th class="text-right font-extrabold pb-1 px-2">Laba</th>
                        <th class="text-right font-extrabold pb-1 pl-2">Berat</th>
                    </tr>
                </thead>
                <tbody>
                    ${rows.map(row => `
                        <tr class="border-t border-slate-100">
                            <td class="py-1.5 pr-2 font-extrabold text-slate-700">${escapeHtml(row.label)}${row.missingCost > 0 ? `<span class="block text-[9px] font-semibold text-amber-600">${row.missingCost} tanpa modal</span>` : ''}</td>
                            <td class="py-1.5 px-2 text-right font-semibold text-slate-600">${row.orders}</td>
                            <td class="py-1.5 px-2 text-right font-semibold text-slate-700">${escapeHtml(formatRupiah(row.omzet))}</td>
                            <td class="py-1.5 px-2 text-right font-semibold text-slate-600">${escapeHtml(formatRupiah(row.modal))}</td>
                            <td class="py-1.5 px-2 text-right font-extrabold ${row.laba < 0 ? 'text-rose-600' : 'text-emerald-700'}">${escapeHtml(formatRupiah(row.laba))}</td>
                            <td class="py-1.5 pl-2 text-right font-semibold text-slate-600">${escapeHtml(weightText(row.weight))}</td>
                        </tr>`).join('')}
                </tbody>
            </table>`;
    }

    function exportProfitReportCSV() {
        if (!adminCan('finance')) {
            showToast('Akun admin ini tidak punya akses ke modul Keuangan.', 'error');
            return;
        }
        const mode = document.getElementById('profit-report-mode')?.value === 'batch' ? 'batch' : 'month';
        const rows = getProfitReportRows(mode);
        if (!rows.some(row => row.orders > 0)) {
            showToast('Belum ada data laba untuk diekspor.', 'error');
            return;
        }
        const header = [mode === 'batch' ? 'Batch' : 'Bulan', 'Pesanan Lunas', 'Omzet', 'Modal', 'Laba', 'Berat (gram)', 'Tagihan tanpa modal'];
        const csvRows = [header, ...rows.map(row => [row.label, row.orders, row.omzet, row.modal, row.laba, row.weight, row.missingCost])];
        const csv = csvRows.map(row => row.map(cell => `"${String(cell === null || cell === undefined ? '' : cell).replace(/"/g, '""')}"`).join(',')).join('\r\n');
        const blob = new Blob(['\uFEFF' + csv], { type: 'text/csv;charset=utf-8;' });
        const url = URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.href = url;
        link.download = `piciquw-laba-${mode}-${new Date().toISOString().slice(0, 10)}.csv`;
        document.body.appendChild(link);
        link.click();
        link.remove();
        setTimeout(() => URL.revokeObjectURL(url), 4000);
        showToast('CSV laporan laba diunduh.');
    }

    // Cashflow internal per grup. Halaman ini hanya dibuka admin dengan modul Keuangan.
    const CASHFLOW_GROUPS = {
        girl: { label: 'Girl Group', icon: '🎀', tag: 'cf-tag-girl' },
        boy: { label: 'Boy Group', icon: '💙', tag: 'cf-tag-boy' }
    };
    const CASHFLOW_PALETTE = ['#A775C9', '#D480BB', '#DEAFC2', '#8FD6A0', '#E2D9D9', '#C9A7E0', '#F0C9E1'];
    const CASHFLOW_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des'];
    const cashflowUi = { tab: 'overview', group: 'all', period: 'all', search: '', kind: 'all', category: 'all' };

    function cashflowToday() {
        const now = new Date();
        return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
    }

    function cashflowDateText(value) {
        if (!value) return '-';
        const parsed = new Date(`${String(value).slice(0, 10)}T00:00:00`);
        if (Number.isNaN(parsed.getTime())) return String(value);
        return parsed.toLocaleDateString('id-ID', { day: '2-digit', month: 'short', year: 'numeric' });
    }

    function cashflowMonthKey(value) {
        const text = String(value || '').slice(0, 7);
        return /^\d{4}-\d{2}$/.test(text) ? text : '';
    }

    function cashflowMonthLabel(key) {
        const year = key.slice(0, 4);
        const month = Number(key.slice(5, 7));
        return `${CASHFLOW_MONTHS[month - 1] || key} ${year}`;
    }

    function cashflowCompactRp(value) {
        const number = Math.abs(Number(value) || 0);
        const sign = (Number(value) || 0) < 0 ? '-' : '';
        if (number >= 1000000000) return `${sign}Rp ${(number / 1000000000).toFixed(1).replace('.', ',')} M`;
        if (number >= 1000000) return `${sign}Rp ${(number / 1000000).toFixed(1).replace('.', ',')} jt`;
        if (number >= 1000) return `${sign}Rp ${Math.round(number / 1000)} rb`;
        return `${sign}Rp ${Math.round(number)}`;
    }

    function cashflowGroupOf(row) {
        return row && row.group_type === 'boy' ? 'boy' : 'girl';
    }

    function cashflowCategoryOf(row) {
        return String(row && row.category || '').trim() || 'Tanpa kategori';
    }

    function isSystemCashflow(row) {
        return Boolean(row && row.source_type);
    }

    function getCashflowGroups() {
        const scoped = getScopedAdminGroup();
        return scoped ? [scoped] : ['girl', 'boy'];
    }

    function normalizeCashflowUi() {
        const groups = getCashflowGroups();
        cashflowUi.tab = cashflowUi.tab === 'transactions' ? 'transactions' : 'overview';
        if (cashflowUi.group === 'all' && groups.length === 1) cashflowUi.group = groups[0];
        if (cashflowUi.group !== 'all' && !groups.includes(cashflowUi.group)) cashflowUi.group = groups.length === 1 ? groups[0] : 'all';
        if (cashflowUi.kind !== 'masuk' && cashflowUi.kind !== 'keluar') cashflowUi.kind = 'all';
    }

    function getCashflowAllowedRows() {
        return (state.cashflowEntries || []).filter(row => canAdminSeeGroup(cashflowGroupOf(row)));
    }

    function sortCashflowRows(rows) {
        return rows.slice().sort((a, b) => String(b.entry_date || '').localeCompare(String(a.entry_date || ''))
            || String(b.created_at || '').localeCompare(String(a.created_at || '')));
    }

    function getCashflowScopedRows() {
        return sortCashflowRows(getCashflowAllowedRows().filter(row => {
            const matchGroup = cashflowUi.group === 'all' || cashflowGroupOf(row) === cashflowUi.group;
            const matchPeriod = cashflowUi.period === 'all' || cashflowMonthKey(row.entry_date) === cashflowUi.period;
            return matchGroup && matchPeriod;
        }));
    }

    function filterCashflowTransactions(rows) {
        const query = String(cashflowUi.search || '').trim().toLowerCase();
        return rows.filter(row => {
            const kind = row.kind === 'keluar' ? 'keluar' : 'masuk';
            if (cashflowUi.kind !== 'all' && kind !== cashflowUi.kind) return false;
            if (cashflowUi.category !== 'all' && cashflowCategoryOf(row) !== cashflowUi.category) return false;
            if (!query) return true;
            return [row.category, row.description, row.created_by, cashflowCategoryOf(row), cashflowGroupOf(row)]
                .filter(Boolean)
                .some(value => String(value).toLowerCase().includes(query));
        });
    }

    function renderCashflowPeriodOptions() {
        const select = document.getElementById('cf-period-filter');
        if (!select) return;
        const keys = [...new Set(getCashflowAllowedRows().map(row => cashflowMonthKey(row.entry_date)).filter(Boolean))]
            .sort()
            .reverse();
        if (cashflowUi.period !== 'all' && !keys.includes(cashflowUi.period)) cashflowUi.period = 'all';
        select.innerHTML = '<option value="all">Semua Periode</option>'
            + keys.map(key => `<option value="${escapeHtml(key)}">${escapeHtml(cashflowMonthLabel(key))}</option>`).join('');
        select.value = cashflowUi.period;
    }

    function renderCashflowGroupFilter() {
        const box = document.getElementById('cf-group-filter');
        if (!box) return;
        const groups = getCashflowGroups();
        const options = (groups.length > 1 ? [{ value: 'all', label: 'Semua Grup' }] : [])
            .concat(groups.map(group => ({ value: group, label: `${CASHFLOW_GROUPS[group].icon} ${CASHFLOW_GROUPS[group].label}` })));
        box.innerHTML = options.map(option => {
            const active = cashflowUi.group === option.value;
            return `<button type="button" data-act="setCashflowGroup" data-act-args="${encodeURIComponent(JSON.stringify([option.value]))}" class="cf-group-btn${active ? ' is-active' : ''}" aria-pressed="${active ? 'true' : 'false'}">${escapeHtml(option.label)}</button>`;
        }).join('');
    }

    function renderCashflowScope() {
        const desc = document.getElementById('cf-scope-desc');
        if (!desc) return;
        const scoped = getScopedAdminGroup();
        desc.textContent = scoped
            ? `Akses ${scopedAdminRoleLabel()}: hanya cashflow ${groupLabel(scoped)}. Pemasukan tagihan dan penjualan marketplace masuk otomatis.`
            : 'Catat dan pantau pemasukan serta pengeluaran internal Girl Group dan Boy Group. Pemasukan tagihan dan penjualan marketplace masuk otomatis.';
    }

    function renderCashflowNotice() {
        const box = document.getElementById('cf-notice');
        if (!box) return;
        const raw = state.cashflowError || '';
        if (!raw) {
            box.textContent = '';
            box.className = 'cf-notice hidden';
            return;
        }
        const missingTable = /cashflow_entries|could not find|does not exist|schema cache/i.test(raw);
        box.textContent = missingTable
            ? 'Tabel cashflow_entries belum ada. Jalankan supabase/cashflow-grup-admin.sql di SQL Editor Supabase.'
            : raw;
        box.className = `cf-notice${missingTable ? '' : ' is-error'}`;
    }

    function renderCashflowTabs() {
        document.querySelectorAll('#page-cashflow [data-cf-tab]').forEach(button => {
            const active = button.dataset.cfTab === cashflowUi.tab;
            button.classList.toggle('is-active', active);
            button.setAttribute('aria-selected', active ? 'true' : 'false');
        });
        const overview = document.getElementById('cf-view-overview');
        const transactions = document.getElementById('cf-view-transactions');
        if (overview) overview.classList.toggle('hidden', cashflowUi.tab !== 'overview');
        if (transactions) transactions.classList.toggle('hidden', cashflowUi.tab !== 'transactions');
    }

    function renderCashflowKpis(rows) {
        const income = rows.filter(row => row.kind !== 'keluar');
        const expense = rows.filter(row => row.kind === 'keluar');
        const inflow = income.reduce((sum, row) => sum + (Number(row.amount) || 0), 0);
        const outflow = expense.reduce((sum, row) => sum + (Number(row.amount) || 0), 0);
        const net = inflow - outflow;
        const margin = inflow > 0 ? ((net / inflow) * 100).toFixed(1) : '0.0';
        const setText = (id, value) => {
            const el = document.getElementById(id);
            if (el) el.textContent = value;
        };
        setText('cf-kpi-in', formatRupiah(inflow));
        setText('cf-kpi-in-sub', `${income.length} catatan pemasukan`);
        setText('cf-kpi-out', formatRupiah(outflow));
        setText('cf-kpi-out-sub', `${expense.length} catatan pengeluaran`);
        setText('cf-kpi-net', formatRupiah(net));
        setText('cf-kpi-margin', `Margin ${margin}% dari kas masuk`);
        setText('cf-kpi-count', String(rows.length));
        setText('cf-kpi-count-sub', `${income.length} pemasukan · ${expense.length} pengeluaran`);
    }

    function renderCashflowTrendChart(rows) {
        const box = document.getElementById('cf-trend-chart');
        if (!box) return;
        if (rows.length === 0) {
            box.innerHTML = '<div class="cf-empty">Belum ada data cashflow pada filter ini.</div>';
            return;
        }
        const keys = rows.map(row => cashflowMonthKey(row.entry_date)).filter(Boolean).sort();
        const endKey = keys[keys.length - 1] || '';
        const endDate = endKey
            ? new Date(Number(endKey.slice(0, 4)), Number(endKey.slice(5, 7)) - 1, 1)
            : new Date();
        const months = [];
        for (let index = 5; index >= 0; index -= 1) {
            const date = new Date(endDate.getFullYear(), endDate.getMonth() - index, 1);
            const key = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`;
            months.push({
                key,
                short: CASHFLOW_MONTHS[date.getMonth()],
                full: `${CASHFLOW_MONTHS[date.getMonth()]} ${date.getFullYear()}`,
                inflow: 0,
                outflow: 0
            });
        }
        const byKey = new Map(months.map(month => [month.key, month]));
        rows.forEach(row => {
            const month = byKey.get(cashflowMonthKey(row.entry_date));
            if (!month) return;
            if (row.kind === 'keluar') month.outflow += Number(row.amount) || 0;
            else month.inflow += Number(row.amount) || 0;
        });
        const max = Math.max(1, ...months.map(month => Math.max(month.inflow, month.outflow)));
        const bars = months.map(month => {
            const inPct = month.inflow > 0 ? Math.max(4, Math.round((month.inflow / max) * 100)) : 0;
            const outPct = month.outflow > 0 ? Math.max(4, Math.round((month.outflow / max) * 100)) : 0;
            const title = `${month.full}: masuk ${formatRupiah(month.inflow)}, keluar ${formatRupiah(month.outflow)}`;
            return `<div class="cf-bar-group" title="${escapeHtml(title)}">
                <div class="cf-bar-stack">
                    <div class="cf-bar-col"><span class="cf-bar cf-bar-in${month.inflow > 0 ? '' : ' is-zero'}" data-height="${inPct}"></span></div>
                    <div class="cf-bar-col"><span class="cf-bar cf-bar-out${month.outflow > 0 ? '' : ' is-zero'}" data-height="${outPct}"></span></div>
                </div>
                <span class="cf-bar-label">${escapeHtml(month.short)}</span>
            </div>`;
        }).join('');
        box.innerHTML = `<div class="cf-trend-legend">
                <span><i class="cf-dot cf-dot-in"></i>Kas Masuk</span>
                <span><i class="cf-dot cf-dot-out"></i>Kas Keluar</span>
            </div>
            <div class="cf-bars" role="img" aria-label="Grafik kas masuk dan kas keluar bulanan">${bars}</div>`;
        applyBarHeights(box);
    }

    function renderCashflowExpenseChart(rows) {
        const box = document.getElementById('cf-expense-chart');
        if (!box) return;
        const totals = new Map();
        rows.filter(row => row.kind === 'keluar').forEach(row => {
            const name = cashflowCategoryOf(row);
            totals.set(name, (totals.get(name) || 0) + (Number(row.amount) || 0));
        });
        const sorted = [...totals.entries()]
            .map(([name, value]) => ({ name, value }))
            .filter(item => item.value > 0)
            .sort((a, b) => b.value - a.value);
        if (sorted.length === 0) {
            box.innerHTML = '<div class="cf-empty">Belum ada pengeluaran pada filter ini.</div>';
            return;
        }
        const slices = sorted.slice(0, 6);
        const rest = sorted.slice(6).reduce((sum, item) => sum + item.value, 0);
        if (rest > 0) slices.push({ name: 'Lainnya', value: rest });
        const total = slices.reduce((sum, item) => sum + item.value, 0);
        let cursor = 0;
        const stops = slices.map((item, index) => {
            const start = cursor;
            cursor += (item.value / total) * 100;
            return `${CASHFLOW_PALETTE[index % CASHFLOW_PALETTE.length]} ${start.toFixed(2)}% ${cursor.toFixed(2)}%`;
        }).join(', ');
        const legend = slices.map((item, index) => {
            const pct = ((item.value / total) * 100).toFixed(1).replace('.', ',');
            return `<div class="cf-legend-row">
                <i class="cf-dot" data-palette-index="${index % CASHFLOW_PALETTE.length}"></i>
                <span class="cf-legend-text">
                    <span class="cf-legend-name">${escapeHtml(item.name)}</span>
                    <span class="cf-legend-value">${escapeHtml(formatRupiah(item.value))} · ${pct}%</span>
                </span>
            </div>`;
        }).join('');
        box.innerHTML = `<div class="cf-donut" role="img" aria-label="Komposisi pengeluaran per kategori">
                <div class="cf-donut-center"><span>Total Keluar</span><strong>${escapeHtml(cashflowCompactRp(total))}</strong></div>
            </div>
            <div class="cf-legend">${legend}</div>`;
        const donut = box.querySelector('.cf-donut');
        if (donut) donut.style.background = `conic-gradient(${stops})`;
        box.querySelectorAll('.cf-legend-row .cf-dot').forEach((dot) => {
            const idx = Number(dot.dataset.paletteIndex);
            if (Number.isFinite(idx)) dot.style.background = CASHFLOW_PALETTE[idx % CASHFLOW_PALETTE.length];
        });
    }

    function renderCashflowGroupList(rows) {
        const box = document.getElementById('cf-group-list');
        if (!box) return;
        const groups = cashflowUi.group === 'all' ? getCashflowGroups() : [cashflowUi.group];
        box.innerHTML = groups.map(group => {
            const meta = CASHFLOW_GROUPS[group];
            const groupRows = rows.filter(row => cashflowGroupOf(row) === group);
            const inflow = groupRows.filter(row => row.kind !== 'keluar').reduce((sum, row) => sum + (Number(row.amount) || 0), 0);
            const outflow = groupRows.filter(row => row.kind === 'keluar').reduce((sum, row) => sum + (Number(row.amount) || 0), 0);
            const net = inflow - outflow;
            const netText = net < 0 ? `-${formatRupiah(Math.abs(net))}` : formatRupiah(net);
            return `<div class="cf-group-card" data-group="${group}">
                <div class="cf-group-head">
                    <span class="cf-group-name"><span aria-hidden="true">${meta.icon}</span>${meta.label}</span>
                    <span class="cf-group-count">${groupRows.length} catatan</span>
                </div>
                <div class="cf-group-metrics">
                    <div class="cf-group-metric"><span>Kas Masuk</span><strong class="is-in">${formatRupiah(inflow)}</strong></div>
                    <div class="cf-group-metric"><span>Kas Keluar</span><strong class="is-out">${formatRupiah(outflow)}</strong></div>
                    <div class="cf-group-metric"><span>Saldo</span><strong>${netText}</strong></div>
                </div>
            </div>`;
        }).join('');
    }

    function renderCashflowRecentTable(rows) {
        const body = document.getElementById('cf-recent-body');
        if (!body) return;
        const recent = rows.slice(0, 6);
        if (recent.length === 0) {
            body.innerHTML = '<tr><td colspan="4"><div class="cf-empty">Belum ada catatan cashflow pada filter ini.</div></td></tr>';
            return;
        }
        body.innerHTML = recent.map(row => {
            const group = cashflowGroupOf(row);
            const meta = CASHFLOW_GROUPS[group];
            const isIn = row.kind !== 'keluar';
            const amount = Number(row.amount) || 0;
            return `<tr>
                <td class="cf-td-date">${escapeHtml(cashflowDateText(row.entry_date))}</td>
                <td>
                    <div class="cf-td-desc">${escapeHtml(row.description || cashflowCategoryOf(row))}${isSystemCashflow(row) ? ' <span class="cf-source-badge">Otomatis</span>' : ''}</div>
                    <div class="cf-td-muted">${escapeHtml(cashflowCategoryOf(row))}</div>
                </td>
                <td><span class="cf-tag ${meta.tag}">${meta.icon} ${escapeHtml(meta.label)}</span></td>
                <td class="cf-td-amount ${isIn ? 'is-in' : 'is-out'}">${isIn ? '+' : '-'}${escapeHtml(formatRupiah(amount))}</td>
            </tr>`;
        }).join('');
    }

    function populateCashflowCategories(rows) {
        const select = document.getElementById('cf-tx-category');
        if (select) {
            const categories = [...new Set(rows.map(cashflowCategoryOf))].sort((a, b) => a.localeCompare(b, 'id'));
            if (cashflowUi.category !== 'all' && !categories.includes(cashflowUi.category)) cashflowUi.category = 'all';
            select.innerHTML = '<option value="all">Semua Kategori</option>'
                + categories.map(category => `<option value="${escapeHtml(category)}">${escapeHtml(category)}</option>`).join('');
            select.value = cashflowUi.category;
        }
        const list = document.getElementById('cf-category-list');
        if (list) {
            const allCategories = [...new Set(getCashflowAllowedRows().map(cashflowCategoryOf))].sort((a, b) => a.localeCompare(b, 'id'));
            list.innerHTML = allCategories.map(category => `<option value="${escapeHtml(category)}"></option>`).join('');
        }
        const kind = document.getElementById('cf-tx-kind');
        if (kind) kind.value = cashflowUi.kind;
        const search = document.getElementById('cf-tx-search');
        if (search && search.value !== cashflowUi.search) search.value = cashflowUi.search;
    }

    function renderCashflowTransactionTable() {
        const body = document.getElementById('cf-tx-body');
        if (!body) return;
        const rows = filterCashflowTransactions(getCashflowScopedRows());
        const inflow = rows.filter(row => row.kind !== 'keluar').reduce((sum, row) => sum + (Number(row.amount) || 0), 0);
        const outflow = rows.filter(row => row.kind === 'keluar').reduce((sum, row) => sum + (Number(row.amount) || 0), 0);
        const net = inflow - outflow;
        const count = document.getElementById('cf-tx-count');
        if (count) count.textContent = `${rows.length} transaksi`;
        const total = document.getElementById('cf-tx-total');
        if (total) total.textContent = `Net: ${net < 0 ? '-' : ''}${formatRupiah(Math.abs(net))}`;
        if (rows.length === 0) {
            body.innerHTML = '<tr><td colspan="7"><div class="cf-empty">Tidak ada transaksi yang cocok dengan filter.</div></td></tr>';
            return;
        }
        body.innerHTML = rows.map(row => {
            const group = cashflowGroupOf(row);
            const meta = CASHFLOW_GROUPS[group];
            const isIn = row.kind !== 'keluar';
            const amount = Number(row.amount) || 0;
            const args = encodeURIComponent(JSON.stringify([row.id, group]));
            return `<tr>
                <td class="cf-td-date">${escapeHtml(cashflowDateText(row.entry_date))}</td>
                <td><span class="cf-tag ${meta.tag}">${meta.icon} ${escapeHtml(meta.label)}</span></td>
                <td class="cf-td-desc">${escapeHtml(cashflowCategoryOf(row))}</td>
                <td class="cf-td-muted">${escapeHtml(row.description || '-')}${isSystemCashflow(row) ? ' <span class="cf-source-badge">Otomatis</span>' : ''}</td>
                <td class="cf-td-muted">${escapeHtml(row.created_by || '-')}</td>
                <td class="cf-td-amount ${isIn ? 'is-in' : 'is-out'}">${isIn ? '+' : '-'}${escapeHtml(formatRupiah(amount))}</td>
                <td class="cf-td-center">
                    ${isSystemCashflow(row) ? '<span class="cf-td-muted" title="Masuk otomatis dari tagihan. Ubah status tagihan untuk menghapus catatan ini.">-</span>' : `<button type="button" data-act="deleteCashflowEntry" data-act-args="${args}" aria-label="Hapus catatan cashflow" class="cf-del-btn">
                        <i data-lucide="trash-2" class="w-3.5 h-3.5"></i>
                    </button>`}
                </td>
            </tr>`;
        }).join('');
    }

    function renderCashflowPage() {
        if (!document.getElementById('page-cashflow') || !state.user) return;
        if (typeof adminCan === 'function' && !adminCan('finance')) return;
        normalizeCashflowUi();
        renderCashflowScope();
        renderCashflowPeriodOptions();
        renderCashflowGroupFilter();
        renderCashflowNotice();
        renderCashflowTabs();

        const baseRows = getCashflowScopedRows();
        populateCashflowCategories(baseRows);
        renderCashflowKpis(baseRows);
        renderCashflowTrendChart(baseRows);
        renderCashflowExpenseChart(baseRows);
        renderCashflowGroupList(baseRows);
        renderCashflowRecentTable(baseRows);
        renderCashflowTransactionTable();
        if (window.lucide) lucide.createIcons();
    }

    function setCashflowTab(tab) {
        cashflowUi.tab = tab === 'transactions' ? 'transactions' : 'overview';
        renderCashflowPage();
    }

    function setCashflowGroup(group) {
        const groups = getCashflowGroups();
        if (group === 'all' && groups.length > 1) cashflowUi.group = 'all';
        else if (groups.includes(group)) cashflowUi.group = group;
        else return;
        cashflowUi.category = 'all';
        renderCashflowPage();
    }

    function setCashflowPeriod(period) {
        const allowed = [...new Set(getCashflowAllowedRows().map(row => cashflowMonthKey(row.entry_date)).filter(Boolean))];
        cashflowUi.period = period === 'all' || allowed.includes(period) ? period : 'all';
        cashflowUi.category = 'all';
        renderCashflowPage();
    }

    function filterCashflow() {
        cashflowUi.search = (document.getElementById('cf-tx-search')?.value || '').trim();
        cashflowUi.kind = document.getElementById('cf-tx-kind')?.value || 'all';
        cashflowUi.category = document.getElementById('cf-tx-category')?.value || 'all';
        renderCashflowTransactionTable();
        if (window.lucide) lucide.createIcons();
    }

    function resetCashflowFilters() {
        cashflowUi.search = '';
        cashflowUi.kind = 'all';
        cashflowUi.category = 'all';
        const search = document.getElementById('cf-tx-search');
        const kind = document.getElementById('cf-tx-kind');
        const category = document.getElementById('cf-tx-category');
        if (search) search.value = '';
        if (kind) kind.value = 'all';
        if (category) category.value = 'all';
        renderCashflowTransactionTable();
        if (window.lucide) lucide.createIcons();
    }

    function openCashflowModal() {
        if (!state.user) return;
        if (typeof adminCan === 'function' && !adminCan('finance')) {
            showToast('Akun admin ini tidak punya akses ke modul Keuangan.', 'error');
            return;
        }
        const modal = document.getElementById('cashflow-modal');
        const groupBox = document.getElementById('cf-form-groups');
        if (!modal || !groupBox) return;
        const groups = getCashflowGroups();
        const preferred = cashflowUi.group !== 'all' && groups.includes(cashflowUi.group) ? cashflowUi.group : groups[0];
        groupBox.innerHTML = groups.map(group => {
            const meta = CASHFLOW_GROUPS[group];
            return `<label class="cf-segment-item">
                <input type="radio" name="group_type" value="${group}" class="cf-segment-input"${group === preferred ? ' checked' : ''}>
                <span>${meta.icon} ${escapeHtml(meta.label)}</span>
            </label>`;
        }).join('');
        const date = document.getElementById('cf-entry-date');
        const kind = document.getElementById('cf-entry-kind');
        const category = document.getElementById('cf-entry-category');
        const amount = document.getElementById('cf-entry-amount');
        const desc = document.getElementById('cf-entry-desc');
        if (date) date.value = cashflowToday();
        if (kind) kind.value = 'masuk';
        if (category) category.value = '';
        if (amount) amount.value = '';
        if (desc) desc.value = '';
        modal.classList.remove('hidden');
        document.body.style.overflow = 'hidden';
        requestAnimationFrame(() => amount?.focus());
    }

    function closeCashflowModal() {
        const modal = document.getElementById('cashflow-modal');
        if (modal) modal.classList.add('hidden');
        if (document.body.style.overflow === 'hidden') document.body.style.overflow = '';
    }

    function cashflowCsvCell(value) {
        let text = String(value ?? '');
        if (/^[=+\-@]/.test(text)) text = `'${text}`;
        return `"${text.replace(/"/g, '""')}"`;
    }

    function exportCashflowCsv() {
        if (!state.user) return;
        const base = getCashflowScopedRows();
        const rows = cashflowUi.tab === 'transactions' ? filterCashflowTransactions(base) : base;
        if (rows.length === 0) {
            showToast('Belum ada data cashflow untuk diexport.', 'error');
            return;
        }
        const header = ['Tanggal', 'Grup', 'Jenis', 'Kategori', 'Keterangan', 'Nominal', 'Dicatat Oleh'];
        const lines = [header.map(cashflowCsvCell).join(',')];
        rows.forEach(row => {
            const group = cashflowGroupOf(row);
            lines.push([
                String(row.entry_date || '').slice(0, 10),
                CASHFLOW_GROUPS[group].label,
                row.kind === 'keluar' ? 'Kas Keluar' : 'Kas Masuk',
                cashflowCategoryOf(row),
                row.description || '',
                Number(row.amount) || 0,
                row.created_by || ''
            ].map(cashflowCsvCell).join(','));
        });
        const blob = new Blob([`\uFEFF${lines.join('\r\n')}`], { type: 'text/csv;charset=utf-8' });
        const url = URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.href = url;
        link.download = `cashflow-internal-${cashflowToday()}.csv`;
        document.body.appendChild(link);
        link.click();
        link.remove();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
        showToast(`${rows.length} transaksi cashflow diexport.`);
    }

    async function handleSaveCashflow(event) {
        if (event && typeof event.preventDefault === 'function') event.preventDefault();
        if (!sb || !state.user) return;
        if (typeof adminCan === 'function' && !adminCan('finance')) {
            showToast('Akun admin ini tidak punya akses ke modul Keuangan.', 'error');
            return;
        }
        const checked = document.querySelector('#cf-form-groups input[name="group_type"]:checked');
        const safeGroup = checked && checked.value === 'boy' ? 'boy' : 'girl';
        if (!getCashflowGroups().includes(safeGroup)) {
            showToast(`${scopedAdminRoleLabel()} hanya bisa mengakses cashflow ${groupLabel(getScopedAdminGroup())}.`, 'error');
            return;
        }
        const dateValue = document.getElementById('cf-entry-date')?.value || '';
        const entryDate = /^\d{4}-\d{2}-\d{2}$/.test(dateValue) ? dateValue : cashflowToday();
        const kind = document.getElementById('cf-entry-kind')?.value === 'keluar' ? 'keluar' : 'masuk';
        const category = (document.getElementById('cf-entry-category')?.value || '').trim().slice(0, 60);
        const description = (document.getElementById('cf-entry-desc')?.value || '').trim().slice(0, 300);
        const amount = Math.round(Number(document.getElementById('cf-entry-amount')?.value || 0));
        if (!Number.isFinite(amount) || amount <= 0) {
            showToast('Nominal cashflow harus lebih dari 0.', 'error');
            return;
        }
        if (amount > 500000000000) {
            showToast('Nominal cashflow terlalu besar.', 'error');
            return;
        }
        const payload = {
            group_type: safeGroup,
            entry_date: entryDate,
            kind,
            category,
            description,
            amount,
            created_by: String(state.user.email || '').toLowerCase()
        };
        const { data, error } = await sb.from('cashflow_entries').insert([payload]).select().maybeSingle();
        if (error) {
            if (typeof reportDeniedAccess === 'function') reportDeniedAccess('Simpan cashflow', error);
            const missing = /could not find|does not exist|schema cache/i.test(error.message || '');
            showToast(missing
                ? 'Tabel cashflow_entries belum ada. Jalankan supabase/cashflow-grup-admin.sql dulu.'
                : ('Gagal menyimpan cashflow: ' + (error.message || 'coba lagi.')), 'error');
            return;
        }
        if (data) state.cashflowEntries = [data, ...(state.cashflowEntries || [])];
        state.cashflowError = '';
        if (cashflowUi.period !== 'all' && cashflowMonthKey(entryDate) !== cashflowUi.period) cashflowUi.period = 'all';
        if (cashflowUi.group !== 'all' && cashflowUi.group !== safeGroup) cashflowUi.group = getCashflowGroups().length > 1 ? 'all' : safeGroup;
        closeCashflowModal();
        renderCashflowPage();
        showToast(`Cashflow ${CASHFLOW_GROUPS[safeGroup].label} disimpan.`);
    }

    async function deleteCashflowEntry(id, group) {
        if (!sb) return;
        const safeGroup = group === 'boy' ? 'boy' : 'girl';
        if (!canAdminSeeGroup(safeGroup)) {
            showToast(`${scopedAdminRoleLabel()} hanya bisa mengakses cashflow ${groupLabel(getScopedAdminGroup())}.`, 'error');
            return;
        }
        const row = (state.cashflowEntries || []).find(item => String(item.id) === String(id));
        if (row && isSystemCashflow(row)) {
            showToast('Catatan ini masuk otomatis dari tagihan atau marketplace. Ubah status tagihannya untuk menghapus catatan ini.', 'error');
            return;
        }
        if (!window.confirm('Hapus catatan cashflow ini?')) return;
        const { error } = await sb.from('cashflow_entries').delete().eq('id', id).eq('group_type', safeGroup);
        if (error) {
            if (typeof reportDeniedAccess === 'function') reportDeniedAccess('Hapus cashflow', error);
            showToast('Gagal menghapus cashflow.', 'error');
            return;
        }
        state.cashflowEntries = (state.cashflowEntries || []).filter(row => String(row.id) !== String(id));
        renderCashflowPage();
        showToast('Catatan cashflow dihapus.');
    }

    document.addEventListener('keydown', (event) => {
        if (event.key !== 'Escape') return;
        const modal = document.getElementById('cashflow-modal');
        if (modal && !modal.classList.contains('hidden')) closeCashflowModal();
    });
    document.addEventListener('click', (event) => {
        if (event.target && event.target.id === 'cashflow-modal') closeCashflowModal();
    });

    // ==================== PENCARIAN GLOBAL ADMIN ====================
    function renderAdminGlobalSearch() {
        const input = document.getElementById('admin-global-search');
        const box = document.getElementById('admin-global-search-results');
        if (!input || !box) return;
        const query = input.value.trim().toLowerCase();
        if (!query) {
            box.classList.add('hidden');
            box.innerHTML = '';
            return;
        }
        const matches = (state.invoices || [])
            .filter(inv => inv && [inv.invoice_code, inv.customer_name, inv.customer_contact, inv.batch_info]
                .filter(Boolean)
                .some(value => String(value).toLowerCase().includes(query)))
            .slice(0, 8);
        if (matches.length === 0) {
            box.innerHTML = '<p class="px-3 py-2 text-[11px] font-semibold text-slate-500">Tidak ada tagihan yang cocok.</p>';
            box.classList.remove('hidden');
            return;
        }
        box.innerHTML = matches.map(inv => `
            <button type="button" data-act="adminGlobalSearchPick" data-act-args="${encodeURIComponent(JSON.stringify([inv.invoice_code]))}" class="w-full text-left px-3 py-2 rounded-xl hover:bg-slate-50 flex items-start justify-between gap-2">
                <span class="min-w-0">
                    <span class="block text-xs font-extrabold text-purple-700 tracking-wider truncate">${escapeHtml(inv.invoice_code)}</span>
                    <span class="block text-[11px] font-semibold text-slate-600 truncate">${escapeHtml(inv.customer_name || '-')}${inv.customer_contact ? ' · ' + escapeHtml(inv.customer_contact) : ''}</span>
                </span>
                <span class="shrink-0 text-[10px] font-extrabold text-slate-500">${escapeHtml(inv.status || '-')}</span>
            </button>`).join('');
        box.classList.remove('hidden');
        if (window.lucide) lucide.createIcons();
    }

    function adminGlobalSearchPick(code) {
        const input = document.getElementById('admin-global-search');
        const box = document.getElementById('admin-global-search-results');
        if (box) {
            box.classList.add('hidden');
            box.innerHTML = '';
        }
        if (input) input.value = '';
        openTaskInvoice(code);
    }

    document.addEventListener('click', (event) => {
        const box = document.getElementById('admin-global-search-results');
        if (!box || box.classList.contains('hidden')) return;
        const target = event.target;
        if (target && target.closest && (target.closest('#admin-global-search-results') || target.closest('#admin-global-search'))) return;
        box.classList.add('hidden');
    });

    document.addEventListener('keydown', (event) => {
        if (!state.user || state.currentPage !== 'dashboard') return;
        if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
        const active = document.activeElement;
        if (active && /^(INPUT|TEXTAREA|SELECT)$/.test(active.tagName)) return;
        const section = document.getElementById('proof-queue-section');
        if (!section || !section.querySelector('#proof-queue')) return;
        if (getProofQueueRows().length === 0) return;
        event.preventDefault();
        proofQueueStep(event.key === 'ArrowLeft' ? -1 : 1);
    });

    // Listener filter & input khusus panel admin.
    document.addEventListener('change', (event) => {
        const target = event.target;
        if (!target || !target.matches) return;
        if (target.matches('[data-packing-check]')) {
            const code = target.value;
            state.packingSelected = state.packingSelected || [];
            if (target.checked) {
                if (!state.packingSelected.includes(code)) state.packingSelected.push(code);
            } else {
                state.packingSelected = state.packingSelected.filter(item => item !== code);
            }
            renderPackingQueue();
        }
        if (target.id === 'ticket-filter-status' || target.id === 'ticket-filter-category') renderSupportTickets();
        if (target.id === 'dash-customer-segment' || target.id === 'dash-customer-wa-template') renderCustomerList();
    });
    document.addEventListener('change', (event) => {
        const select = event.target && event.target.closest ? event.target.closest('[data-refund-status]') : null;
        if (select) updateRefundStatus(select.dataset.refundStatus, select.value);
    });

    window.PICIQUW_ADMIN = {
        openQnaManager,
        renderQnaManager,
        addQnaCategory,
        renameQnaCategory,
        qnaWrapSelection,
        qnaInsertList,
        handleQnaFormat,
        openQnaItemEditor,
        handleSaveQnaItem,
        moveQnaCategory,
        moveQnaItem,
        formatCompactRupiah,
        getMonthlyReport,
        renderMonthlyReport,
        checkDatabaseReadiness,
        renderDbReadiness,
        renderDashboard,
        refreshDashExtra,
        updateAdminRole,
        setAdminInvoiceFilter,
        applyAdminInvoiceTaskFilter,
        clearAdminInvoiceTaskFilter,
        getFilteredAdminInvoices,
        renderAdminInvoices,
        updateInvoiceShipping,
        loadOrderCronStatus,
        openVoucherModal,
        handleSaveVoucher,
        toggleVoucherActive,
        addAdminEmail,
        removeAdminEmail,
        ensureXlsx,
        exportProductsToExcel,
        openExportModal,
        getExportTargetInvoices,
        updateExportModalSummary,
        buildExportDataset,
        getExportFilename,
        exportInvoicesToExcel,
        exportInvoicesToCSV,
        copyInvoiceShopeeLink,
        generateRandomInvoiceCode,
        toLocalDatetimeInputValue,
        findCustomerProfile,
        getCustomerProfilesMatching,
        getCustomerEmailForUserId,
        setInvoiceCustomerSelection,
        clearInvoiceCustomerSelection,
        renderInvoiceCustomerSuggestions,
        pickInvoiceCustomer,
        renderInvoiceCustomerOptions,
        openInvoiceModal,
        openMergeInvoiceModal,
        openEditInvoiceModal,
        handleSaveInvoice,
        openConfirmLunasModal,
        handleConfirmLunasSubmit,
        quickUpdateInvoiceStatus,
        openPaymentSettingsModal,
        syncAdminQrisPreview,
        addPaymentMethodRow,
        handleUploadAdminQris,
        handleSavePaymentSettings,
        renderAuditLog,
        openAuditLog,
        renderCustomerList,
        renderProductVariantRows,
        addProductVariantRow,
        updateProductVariantSummary,
        collectProductVariantRows,
        syncProductVariants,
        openProductModal,
        handleProductImagesChange,
        renderProductImageFilesPreview,
        handleSaveProduct,
        toggleProductActive,
        toggleProductSoldOut,
        renderPoAdmin,
        markPoReminderNotified,
        handleSavePoSession,
        editPoSession,
        cancelPoEdit,
        previewPoCover,
        previewPoCoverFile,
        clearPoCover,
        confirmPoSlotDp,
        releasePoSlotAdmin,
        markJastipStatus,
        renderTaskCenter,
        openTaskCenterItem,
        openTaskInvoice,
        renderAnalytics,
        refreshSupportTickets,
        renderSupportTickets,
        renderEmailOutbox,
        renderPushOutbox,
        renderOpsCenter,
        renderPushDevices,
        sendTestPush,
        refreshOpsCenter,
        requeueOutbox,
        renderPackingQueue,
        refreshPackingQueue,
        togglePackingSelectAll,
        markPackingSelected,
        printPackingSelected,
        validatePackingScan,
        renderBroadcasts,
        renderBroadcastPreview,
        handleSaveBroadcast,
        cancelBroadcast,
        deleteBroadcast,
        updateAdminModules,
        renderRefunds,
        handleSaveRefund,
        updateRefundStatus,
        deleteRefund,
        renderStockpileAdmin,
        saveStockpileDays,
        remindStockpile,
        exportAnalyticsCSV,
        applyTicketTemplate,
        renderAiLogs,
        makeQnaFromLog,
        openCustomerDetail,
        loadCustomer360,
        addCustomerNote,
        addCustomerTag,
        removeCustomerTag,
        toggleCustomerContactVerified,
        toggleCustomerFlag,
        mergeCustomerProfile,
        saveSupportTicketReply,
        setSupportTicketStatus,
        assignSupportTicket,
        renderProofQueue,
        proofQueueStep,
        rejectProofQueue,
        renderProfitReport,
        exportProfitReportCSV,
        renderCashflowPage,
        setCashflowTab,
        setCashflowGroup,
        setCashflowPeriod,
        filterCashflow,
        resetCashflowFilters,
        openCashflowModal,
        closeCashflowModal,
        exportCashflowCsv,
        handleSaveCashflow,
        deleteCashflowEntry,
        renderAdminGlobalSearch,
        adminGlobalSearchPick
    };
})();
