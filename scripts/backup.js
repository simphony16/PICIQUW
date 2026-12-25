#!/usr/bin/env bun
/**
 * Backup data PICIQUW dari Supabase ke folder lokal di luar proyek.
 *
 * CARA PAKAI
 *   SUPABASE_SERVICE_ROLE_KEY=sb_secret_xxx bun run backup
 *
 *   Key diambil HANYA dari environment variable, tidak pernah ditulis ke file
 *   dan tidak pernah dicetak. Ambil nilainya di:
 *   Supabase -> Project Settings -> API Keys -> Secret keys (service_role).
 *   Key ini melewati Row Level Security, jadi JANGAN disimpan di js/config.js,
 *   jangan di-commit, dan jangan dikirim lewat chat.
 *
 * HASIL
 *   %LOCALAPPDATA%/piciquw-backups/2026-11-30_183500/invoices.json.enc
 *   %LOCALAPPDATA%/piciquw-backups/2026-11-30_183500/invoices.csv.enc
 *   %LOCALAPPDATA%/piciquw-backups/2026-11-30_183500/_manifest.json
 *   Semua file data dienkripsi AES-256-GCM. File polos tidak ditulis ke disk.
 *   Folder backup sengaja di luar folder proyek supaya tidak ikut tersalin ke
 *   .deploy, git, atau folder yang tersinkron ke cloud publik.
 *   Lokasi lain bisa diatur lewat environment variable PICIQUW_BACKUP_DIR.
 *
 * KUNCI ENKRIPSI
 *   Isi PICIQUW_BACKUP_KEY dengan base64 dari 32 byte acak, atau
 *   PICIQUW_BACKUP_PASSPHRASE minimal 12 karakter. Kunci tidak disimpan di
 *   folder backup. Simpan kunci terpisah dan aman; tanpa kunci, backup tidak
 *   bisa dibuka.
 *
 * MENJADWALKAN OTOMATIS (Windows)
 *   Simpan key di User environment variable dulu:
 *     setx SUPABASE_SERVICE_ROLE_KEY "sb_secret_xxx"
 *     setx PICIQUW_BACKUP_KEY "base64-32-byte-anda"
 *   Lalu daftarkan tugas harian jam 21:00 sekali saja:
 *     bun run backup:install
 *   (skrip ini membuat Task Scheduler "PICIQUW Backup" dengan Bun yang sedang dipakai).
 *
 *   Di hosting/cron Linux: `0 21 * * * cd /path/website && bun run backup`.
 *   Hapus tugas: schtasks /delete /tn "PICIQUW Backup" /f
 */

import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { homedir } from "node:os";
import { spawnSync } from "node:child_process";
import { createCipheriv, randomBytes, scryptSync } from "node:crypto";

const TABLES = [
  "batches",
  "country_settings",
  "payment_settings",
  "invoices",
  "order_items",
  "products",
  "product_variants",
  "vouchers",
  "market_sections",
  "market_section_products",
  "profiles",
  "admins",
  "qna_categories",
  "qna_items",
  "restock_requests",
  "invoice_lookup_misses",
  "wishlists",
  "carts",
  "telegram_links"
];
const PAGE_SIZE = 1000;

const baseUrl = (process.env.SUPABASE_URL || "https://xljplqzbbvrvrsvruhvg.supabase.co").replace(/\/+$/, "");
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY || "";
const backupKeyRaw = process.env.PICIQUW_BACKUP_KEY || "";
const backupPassphrase = process.env.PICIQUW_BACKUP_PASSPHRASE || "";

// Daftarkan backup harian ke Windows Task Scheduler (tanpa perlu mengetik schtasks manual).
if (process.argv.includes("--install-task")) {
  const taskName = "PICIQUW Backup";
  const bunPath = process.execPath;
  const scriptPath = join(process.cwd(), "scripts", "backup.js");

  const result = spawnSync(
    "schtasks",
    ["/create", "/tn", taskName, "/tr", `"${bunPath}" "${scriptPath}"`, "/sc", "daily", "/st", "21:00", "/f"],
    { stdio: "inherit", shell: true }
  );

  if (result.status !== 0) {
    console.error("\nGagal mendaftarkan tugas. Jalankan terminal sebagai administrator lalu ulangi.");
    process.exit(result.status || 1);
  }

  console.log(`\nTugas "${taskName}" terdaftar: setiap hari 21:00.`);
  console.log("Pastikan SUPABASE_SERVICE_ROLE_KEY sudah disimpan sebagai User environment variable (setx).");
  process.exit(0);
}

if (!serviceKey) {
  console.error(
    "SUPABASE_SERVICE_ROLE_KEY belum diset.\n" +
      "Jalankan seperti ini (key tidak disimpan di file mana pun):\n" +
      "  SUPABASE_SERVICE_ROLE_KEY=sb_secret_xxx bun run backup\n" +
      "Key diambil di Supabase -> Project Settings -> API Keys -> Secret keys."
  );
  process.exit(1);
}

function getBackupKey() {
  if (backupKeyRaw) {
    const raw = Buffer.from(backupKeyRaw, "base64");
    if (raw.length !== 32) {
      throw new Error("PICIQUW_BACKUP_KEY harus base64 dari 32 byte kunci.");
    }
    return { key: raw, kdf: "raw", salt: "" };
  }

  if (backupPassphrase.length >= 12) {
    const salt = randomBytes(16);
    return {
      key: scryptSync(backupPassphrase, salt, 32),
      kdf: "scrypt",
      salt: salt.toString("base64")
    };
  }

  throw new Error(
    "Kunci backup belum diset. Isi PICIQUW_BACKUP_KEY (base64 32 byte) atau " +
      "PICIQUW_BACKUP_PASSPHRASE (minimal 12 karakter). Backup polos tidak ditulis."
  );
}

function encryptText(text, keyInfo) {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", keyInfo.key, iv);
  cipher.setAAD(Buffer.from("piciquw-backup-v1"));
  const data = Buffer.concat([cipher.update(text, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();

  return JSON.stringify({
    format: "piciquw-backup-v1",
    alg: "aes-256-gcm",
    kdf: keyInfo.kdf,
    salt: keyInfo.salt,
    iv: iv.toString("base64"),
    tag: tag.toString("base64"),
    data: data.toString("base64")
  });
}

async function fetchTable(table) {
  const rows = [];
  let from = 0;
  for (;;) {
    const res = await fetch(`${baseUrl}/rest/v1/${table}?select=*`, {
      headers: {
        apikey: serviceKey,
        Authorization: `Bearer ${serviceKey}`,
        Range: `${from}-${from + PAGE_SIZE - 1}`,
        "Range-Unit": "items"
      }
    });
    if (!res.ok) {
      const body = (await res.text()).slice(0, 300);
      throw new Error(`tabel "${table}" gagal (HTTP ${res.status}): ${body}`);
    }
    const page = await res.json();
    rows.push(...page);
    if (page.length < PAGE_SIZE) break;
    from += PAGE_SIZE;
  }
  return rows;
}

function toCsv(rows) {
  if (!rows.length) return "";
  const columns = [];
  for (const row of rows) for (const key of Object.keys(row)) if (!columns.includes(key)) columns.push(key);

  const cell = (value) => {
    if (value === null || value === undefined) return "";
    const text = typeof value === "object" ? JSON.stringify(value) : String(value);
    return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
  };

  return [columns.join(","), ...rows.map((row) => columns.map((c) => cell(row[c])).join(","))].join("\r\n") + "\r\n";
}

const now = new Date();
const pad = (n) => String(n).padStart(2, "0");
const stamp = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}_${pad(now.getHours())}${pad(
  now.getMinutes()
)}${pad(now.getSeconds())}`;
const backupRoot = process.env.PICIQUW_BACKUP_DIR
  || join(process.env.LOCALAPPDATA || join(homedir(), ".local", "share"), "piciquw-backups");
const outDir = join(backupRoot, stamp);

let keyInfo;
try {
  keyInfo = getBackupKey();
} catch (err) {
  console.error(err.message);
  process.exit(1);
}

mkdirSync(outDir, { recursive: true });

const manifest = {
  dibuat: new Date().toISOString(),
  sumber: baseUrl,
  enkripsi: "AES-256-GCM",
  kunci: keyInfo.kdf === "raw" ? "PICIQUW_BACKUP_KEY" : "PICIQUW_BACKUP_PASSPHRASE",
  tabel: {},
  gagal: {}
};
let failed = 0;

for (const table of TABLES) {
  try {
    const rows = await fetchTable(table);
    writeFileSync(join(outDir, `${table}.json.enc`), encryptText(JSON.stringify(rows, null, 2), keyInfo));
    writeFileSync(join(outDir, `${table}.csv.enc`), encryptText(toCsv(rows), keyInfo));
    manifest.tabel[table] = rows.length;
    console.log(`  ok    ${table.padEnd(22)} ${rows.length} baris`);
  } catch (err) {
    failed++;
    manifest.gagal[table] = String(err.message || err);
    console.error(`  GAGAL ${table.padEnd(22)} ${err.message || err}`);
  }
}

writeFileSync(join(outDir, "_manifest.json"), JSON.stringify(manifest, null, 2));
console.log(`\nFolder backup: ${outDir}`);

if (failed) {
  console.error(`${failed} tabel gagal di-backup. Backup TIDAK lengkap — periksa pesan di atas.`);
  process.exit(1);
}
console.log("Backup selesai dan lengkap.");
