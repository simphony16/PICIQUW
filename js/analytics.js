// Analitik ramah privasi PICIQUW.
//
// Tidak memakai cookie, tidak menyimpan data pribadi, tidak mengirim nomor
// invoice/email/nomor HP. Semua event dikirim ke /api/analytics yang menyimpan
// data ke tabel analytics_events (hanya admin yang bisa membaca).
(function () {
    if (typeof window === 'undefined') return;
    if (!/^https?:$/.test(location.protocol)) return;

    const sentVitals = new Set();
    const TRAFFIC_KEY = 'piciquw_traffic_source';
    const UTM_KEYS = ['utm_source', 'utm_medium', 'utm_campaign', 'utm_content', 'utm_term'];

    function readTrafficSource() {
        try {
            const saved = JSON.parse(sessionStorage.getItem(TRAFFIC_KEY) || 'null');
            if (saved && typeof saved === 'object') return saved;
        } catch (err) { /* mode privat */ }

        const source = {};
        try {
            const params = new URLSearchParams(location.search);
            UTM_KEYS.forEach((key) => {
                const value = String(params.get(key) || '').trim().slice(0, 80);
                if (value) source[key] = value;
            });
            const ref = String(document.referrer || '').trim().slice(0, 160);
            if (ref) {
                const refUrl = new URL(ref);
                if (refUrl.origin !== location.origin && /^https?:$/.test(refUrl.protocol)) {
                    source.referrer = refUrl.hostname.slice(0, 80);
                }
            }
        } catch (err) { /* URL tidak valid */ }

        try { sessionStorage.setItem(TRAFFIC_KEY, JSON.stringify(source)); } catch (err) { /* mode privat */ }
        return source;
    }

    const trafficSource = readTrafficSource();

    // Path dibersihkan dari query, email, kode tagihan, nomor, dan karakter
    // yang tidak perlu sebelum dikirim ke server.
    function cleanPath(value) {
        const raw = '/' + String(value || '').replace(/^\/+/, '');
        const cleaned = raw
            .replace(/[?#].*$/, '')
            .replace(/[\w.+-]+@[\w-]+\.[\w.-]+/g, '[email]')
            .replace(/\bPCQ-[A-Z0-9-]{4,}\b/gi, '[kode]')
            .replace(/\+?\d[\d\s-]{8,}\d/g, '[nomor]')
            .replace(/[^A-Za-z0-9/_\-.[\] ]/g, '-')
            .replace(/-{2,}/g, '-')
            .slice(0, 160);
        return cleaned && cleaned !== '/' ? cleaned : '/';
    }

    const device = () => {
        const w = window.innerWidth || 0;
        if (w < 768) return 'mobile';
        if (w < 1024) return 'tablet';
        return 'desktop';
    };
    const connection = () => {
        const c = navigator.connection || navigator.mozConnection || navigator.webkitConnection;
        return c && c.effectiveType ? String(c.effectiveType).slice(0, 12) : 'unknown';
    };

    function cleanMeta(meta) {
        const out = Object.assign({ device: device(), connection: connection() }, trafficSource, meta || {});
        Object.keys(out).forEach((key) => {
            if (out[key] && typeof out[key] === 'object') delete out[key];
            if (key === 'page' && typeof out[key] === 'string') out[key] = cleanPath(out[key]);
        });
        return out;
    }

    window.piqTrack = function (event, meta) {
        try {
            const payload = JSON.stringify({
                event: String(event || ''),
                path: cleanPath(location.pathname || '/'),
                meta: cleanMeta(meta)
            });
            if (navigator.sendBeacon) {
                const blob = new Blob([payload], { type: 'application/json' });
                if (navigator.sendBeacon('/api/analytics', blob)) return;
            }
            fetch('/api/analytics', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: payload,
                keepalive: true
            }).catch(() => undefined);
        } catch (err) {
            // Analitik tidak boleh mengganggu pengalaman pengguna.
        }
    };

    function reportVital(metric, value, extra) {
        if (!Number.isFinite(value)) return;
        const path = cleanPath(location.pathname || '/');
        const key = metric + ':' + path;
        if (sentVitals.has(key)) return;
        sentVitals.add(key);
        window.piqTrack('web_vital', Object.assign({ metric, value: Math.round(value * 100) / 100, page: path }, extra || {}));
    }

    // LCP (Largest Contentful Paint). Nilai LCP bisa berubah sampai pengguna
    // berinteraksi atau menutup halaman, jadi nilai terakhir dikirim saat
    // halaman disembunyikan atau ditutup, bukan elemen pertama yang terlihat.
    try {
        if (typeof PerformanceObserver === 'function') {
            let lcpValue = 0;
            const lcpObserver = new PerformanceObserver((list) => {
                const entries = list.getEntries();
                if (!entries.length) return;
                const last = entries[entries.length - 1];
                if (last && Number.isFinite(last.startTime)) lcpValue = last.startTime;
            });
            lcpObserver.observe({ type: 'largest-contentful-paint', buffered: true });
            const sendLcp = () => {
                if (lcpValue > 0) reportVital('LCP', lcpValue, { page: location.pathname });
            };
            document.addEventListener('visibilitychange', () => {
                if (document.visibilityState === 'hidden') sendLcp();
            });
            window.addEventListener('pagehide', sendLcp);
        }
    } catch (err) { /* browser lama */ }

    // CLS (Cumulative Layout Shift)
    try {
        if (typeof PerformanceObserver === 'function') {
            let cls = 0;
            const clsObserver = new PerformanceObserver((list) => {
                for (const entry of list.getEntries()) {
                    if (!entry.hadRecentInput) cls += entry.value || 0;
                }
            });
            clsObserver.observe({ type: 'layout-shift', buffered: true });
            document.addEventListener('visibilitychange', () => {
                if (document.visibilityState === 'hidden') reportVital('CLS', cls, { page: location.pathname });
            });
            window.addEventListener('pagehide', () => reportVital('CLS', cls, { page: location.pathname }));
        }
    } catch (err) { /* browser lama */ }

    // INP (Interaction to Next Paint), memakai Event Timing API.
    try {
        if (typeof PerformanceObserver === 'function') {
            let worst = 0;
            const inpObserver = new PerformanceObserver((list) => {
                for (const entry of list.getEntries()) {
                    if (entry.interactionId && entry.duration) worst = Math.max(worst, entry.duration);
                }
            });
            inpObserver.observe({ type: 'event', buffered: true, durationThreshold: 16 });
            document.addEventListener('visibilitychange', () => {
                if (document.visibilityState === 'hidden' && worst > 0) reportVital('INP', worst, { page: location.pathname });
            });
            window.addEventListener('pagehide', () => {
                if (worst > 0) reportVital('INP', worst, { page: location.pathname });
            });
        }
    } catch (err) { /* browser lama */ }

    // Waktu muat halaman sederhana dicatat sebagai feature_use terpisah supaya
    // page_view tidak terhitung dua kali.
    window.addEventListener('load', () => {
        setTimeout(() => {
            try {
                const nav = performance.getEntriesByType('navigation')[0];
                if (nav && nav.domContentLoadedEventEnd) {
                    window.piqTrack('feature_use', {
                        feature: 'page_load',
                        page: location.pathname,
                        load_ms: Math.round(nav.domContentLoadedEventEnd)
                    });
                }
            } catch (err) { /* abaikan */ }
        }, 1200);
    });
})();
