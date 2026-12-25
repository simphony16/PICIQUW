// Service worker PICIQUW: simpan aset statis supaya situs tetap terbuka saat sinyal jelek.
// Halaman HTML tetap diambil dari jaringan lebih dulu, jadi perubahan konten tidak tertahan cache.
const CACHE_NAME = 'piciquw-f0f6c930';
const PRECACHE = [
    './',
    './index.html',
    './404.html',
    './css/tailwind.css',
    './css/style.css',
    './js/asset-versions.js',
    './js/app.js',
    './js/content.js',
    './js/logo.js',
    './assets/logo-piciquw-256.jpg',
    './assets/logo-piciquw-800.jpg'
];

self.addEventListener('install', (event) => {
    event.waitUntil(
        caches.open(CACHE_NAME)
            .then((cache) => cache.addAll(PRECACHE).catch(() => undefined))
            .then(() => self.skipWaiting())
    );
});

self.addEventListener('activate', (event) => {
    event.waitUntil(
        caches.keys()
            .then((keys) => Promise.all(keys.filter((key) => key !== CACHE_NAME).map((key) => caches.delete(key))))
            .then(() => self.clients.claim())
    );
});

// Notifikasi push dari scripts/send-push.js (payload: { title, body, url }).
self.addEventListener('push', (event) => {
    let payload = { title: 'PICIQUW', body: '', url: './' };
    try {
        if (event.data) payload = { ...payload, ...event.data.json() };
    } catch (err) {
        if (event.data) payload.body = event.data.text();
    }

    event.waitUntil(self.registration.showNotification(payload.title || 'PICIQUW', {
        body: payload.body || '',
        icon: './assets/icon-192.png',
        badge: './assets/icon-192.png',
        data: { url: payload.url || './' },
        tag: payload.tag || undefined,
        renotify: Boolean(payload.tag),
        vibrate: [80, 40, 80]
    }));
});

self.addEventListener('notificationclick', (event) => {
    event.notification.close();
    let target = './';
    try {
        target = new URL(event.notification.data?.url || './', self.location.origin).href;
    } catch (err) {
        target = self.location.origin + '/index.html';
    }

    event.waitUntil(
        self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((list) => {
            for (const client of list) {
                if (client.url === target && 'focus' in client) return client.focus();
            }
            return self.clients.openWindow ? self.clients.openWindow(target) : undefined;
        })
    );
});

function storeCopy(request, response) {
    if (!response || !response.ok) return;
    const copy = response.clone();
    caches.open(CACHE_NAME).then((cache) => cache.put(request, copy)).catch(() => undefined);
}

async function cachedAsset(event) {
    const request = event.request;

    // Berkas ber-versi (?v=) dicari ke jaringan dulu, karena isinya dijamin
    // baru. Dulu salinan cache dipakai lebih dulu: kalau satu kali unduhan
    // sempat kena versi lama, berkas itu terus dipakai walau versinya berubah.
    if (new URL(request.url).searchParams.has('v')) {
        try {
            const response = await fetch(request);
            storeCopy(request, response);
            return response;
        } catch (err) {
            const cached = await caches.match(request);
            return cached || Response.error();
        }
    }

    // Salinan dengan alamat persis dipakai lebih dulu, lalu diperbarui di
    // belakang layar.
    const exact = await caches.match(request);
    if (exact) {
        fetch(request)
            .then((response) => storeCopy(request, response))
            .catch(() => undefined);
        return exact;
    }

    // Isi precache disimpan tanpa ?v=, sedangkan HTML meminta berkas ber-versi.
    // Tanpa ignoreSearch kunci cache tidak pernah cocok dan berkas selalu
    // diunduh ulang. Kalau yang ketemu hanya salinan versi lain, ambil versi
    // baru dari jaringan dulu supaya halaman tidak memakai JS/CSS lama.
    const fallback = await caches.match(request, { ignoreSearch: true });
    try {
        const response = await fetch(request);
        storeCopy(request, response);
        return response;
    } catch (err) {
        if (fallback) return fallback;
        return Response.error();
    }
}

self.addEventListener('fetch', (event) => {
    const request = event.request;
    if (request.method !== 'GET') return;

    const url = new URL(request.url);
    // Supabase, font, dan CDN lain jangan di-cache: datanya harus selalu segar.
    if (url.origin !== self.location.origin) return;

    // Dokumen HTML: jaringan dulu, cache hanya saat offline.
    if (request.mode === 'navigate' || (request.headers.get('accept') || '').includes('text/html')) {
        event.respondWith(
            fetch(request)
                .then((response) => {
                    storeCopy(request, response);
                    return response;
                })
                .catch(() => caches.match(request).then((cached) => cached || caches.match('./index.html')))
        );
        return;
    }

    // Aset statis: salinan cache dipakai dulu supaya cepat, versi baru diambil
    // di belakang layar untuk pemuatan berikutnya (stale-while-revalidate).
    // Nama cache ikut berubah setiap aset berubah, jadi versi lama tidak nyangkut.
    event.respondWith(cachedAsset(event));
});
