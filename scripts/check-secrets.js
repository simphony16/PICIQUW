// Cek cepat: rahasia tidak boleh ikut ke file yang dikirim ke browser.
// Jalankan: bun run check:secrets
//
// Yang diperiksa: semua file situs (HTML, JS, CSS, service worker) dan folder api/.
// Pola yang dicari adalah bentuk kunci rahasia, bukan isi .env.

import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";

const ROOT = process.cwd();

const FILE_TARGET = /\.(html|js|css|json|webmanifest|txt|xml)$/i;
const SKIP_DIRS = new Set(["node_modules", "backups", ".git", ".agents", ".cloud-attachments", ".freebuff", ".vercel"]);

// Folder dan file yang memang dikirim ke browser.
const TARGETS = ["index.html", "404.html", "sw.js", "manifest.webmanifest", "js", "css", "api", "scripts"];

const RULES = [
    { name: "service_role key", pattern: /sb_secret_[A-Za-z0-9_-]{8,}/ },
    { name: "service_role (kata kunci)", pattern: /service_role\s*[:=]\s*['"][A-Za-z0-9._-]{16,}['"]/i },
    { name: "token bot Telegram", pattern: /\b\d{8,10}:[A-Za-z0-9_-]{30,}\b/ },
    { name: "kunci Google/Gemini", pattern: /AIza[0-9A-Za-z_-]{30,}/ },
    { name: "kunci OpenAI", pattern: /\bsk-[A-Za-z0-9]{24,}\b/ },
    { name: "kunci Anthropic", pattern: /sk-ant-[A-Za-z0-9_-]{20,}/ },
    { name: "VAPID privat", pattern: /VAPID_PRIVATE_KEY\s*[:=]\s*['"][^'"]{20,}['"]/i }
];

function walk(target, out) {
    let info;
    try {
        info = statSync(target);
    } catch {
        return;
    }

    if (info.isDirectory()) {
        for (const entry of readdirSync(target)) {
            if (SKIP_DIRS.has(entry)) continue;
            walk(join(target, entry), out);
        }
        return;
    }

    if (FILE_TARGET.test(target)) out.push(target);
}

const files = [];
for (const target of TARGETS) walk(join(ROOT, target), files);

const problems = [];
for (const file of files) {
    const rel = relative(ROOT, file).replace(/\\/g, "/");
    let text;
    try {
        text = readFileSync(file, "utf8");
    } catch {
        continue;
    }

    const lines = text.split(/\r?\n/);
    lines.forEach((line, index) => {
        for (const rule of RULES) {
            if (rule.pattern.test(line)) {
                problems.push(`${rel}:${index + 1}  ${rule.name}`);
            }
        }
    });
}

if (problems.length > 0) {
    console.error("Rahasia ditemukan di file yang dikirim ke browser:");
    for (const item of problems) console.error("  " + item);
    console.error("\nPindahkan nilai itu ke .env (server saja), lalu ganti kuncinya di penyedia layanan.");
    process.exit(1);
}

console.log(`Aman: ${files.length} file situs diperiksa, tidak ada kunci rahasia di frontend.`);
