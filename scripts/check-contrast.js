// Cek kontras warna halaman dengan axe-core lewat Chrome DevTools Protocol.
//
//   bun run check:contrast [url]
//
// Alat bantu pemeriksaan, bukan bagian dari situs. Chrome dibuka headless, jadi
// tidak mengganggu jendela yang sedang dipakai.
const { spawn } = require('child_process');
const { mkdtempSync, readFileSync, rmSync } = require('fs');
const os = require('os');
const path = require('path');

const URL_TO_CHECK = process.argv[2] || 'https://piciquw-website2-main.vercel.app/';
const PORT = 9333;
const CHROME = process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const profile = mkdtempSync(path.join(os.tmpdir(), 'piciquw-axe-'));
const axeSource = readFileSync(path.join(__dirname, '../node_modules/axe-core/axe.min.js'), 'utf8');

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function waitForDebugger() {
    for (let i = 0; i < 60; i += 1) {
        try {
            const res = await fetch(`http://127.0.0.1:${PORT}/json/version`);
            if (res.ok) return;
        } catch (err) {
            // Chrome belum siap.
        }
        await sleep(250);
    }
    throw new Error('Chrome tidak membuka port debug.');
}

function connect(url) {
    return new Promise((resolve, reject) => {
        const ws = new WebSocket(url);
        const pending = new Map();
        let nextId = 1;

        ws.onopen = () => resolve({
            send(method, params = {}) {
                const id = nextId++;
                ws.send(JSON.stringify({ id, method, params }));
                return new Promise((res, rej) => pending.set(id, { res, rej }));
            },
            close: () => ws.close()
        });
        ws.onerror = (event) => reject(new Error('Gagal membuka WebSocket: ' + event.message));
        ws.onmessage = (event) => {
            const msg = JSON.parse(event.data);
            if (!msg.id || !pending.has(msg.id)) return;
            const { res, rej } = pending.get(msg.id);
            pending.delete(msg.id);
            if (msg.error) rej(new Error(msg.error.message));
            else res(msg.result);
        };
    });
}

async function main() {
    const chrome = spawn(CHROME, [
        '--headless=new',
        '--disable-gpu',
        '--no-first-run',
        '--no-default-browser-check',
        `--remote-debugging-port=${PORT}`,
        `--user-data-dir=${profile}`,
        'about:blank'
    ], { stdio: 'ignore' });

    try {
        await waitForDebugger();
        const tab = await (await fetch(`http://127.0.0.1:${PORT}/json/new?${encodeURIComponent(URL_TO_CHECK)}`, { method: 'PUT' })).json();
        const cdp = await connect(tab.webSocketDebuggerUrl);

        await cdp.send('Page.enable');
        await cdp.send('Runtime.enable');
        await cdp.send('Emulation.setDeviceMetricsOverride', {
            width: 1440, height: 900, deviceScaleFactor: 1, mobile: false
        });
        await cdp.send('Page.navigate', { url: URL_TO_CHECK });
        await sleep(6000);

        await cdp.send('Runtime.evaluate', { expression: axeSource, allowUnsafeEvalBlockedByCSP: true });
        const result = await cdp.send('Runtime.evaluate', {
            expression: `axe.run(document, { runOnly: ['color-contrast'] }).then(r => JSON.stringify(r.violations))`,
            awaitPromise: true,
            returnByValue: true
        });

        const violations = JSON.parse(result.result.value || '[]');
        if (violations.length === 0) {
            console.log('Tidak ada masalah kontras.');
        } else {
            violations.forEach((violation) => {
                violation.nodes.forEach((node) => {
                    console.log(node.target.join(' '));
                    console.log('  ' + node.html.slice(0, 160));
                    console.log('  ' + (node.any?.[0]?.message || '').split('\n')[0]);
                });
            });
            console.log(`Total elemen bermasalah: ${violations.reduce((n, v) => n + v.nodes.length, 0)}`);
        }

        cdp.close();
    } finally {
        chrome.kill();
        // Chrome kadang masih memegang berkas profil sebentar; gagal hapus tidak
        // boleh membuat pemeriksaan dianggap gagal.
        try {
            rmSync(profile, { recursive: true, force: true });
        } catch (err) {
            // Biarkan folder sementara dibersihkan sistem.
        }
    }
}

main().catch((err) => {
    console.error(err);
    process.exit(1);
});
