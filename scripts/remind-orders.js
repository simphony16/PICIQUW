#!/usr/bin/env bun
/**
 * Pengingat tagihan PICIQUW lewat Telegram.
 *
 * Dua mode:
 *
 * 1. Mode dekat kedaluwarsa (bawaan, untuk admin)
 *      bun run remind
 *    Mengabari admin soal pesanan yang sisa waktunya <= 6 jam.
 *
 * 2. Mode H-3 dan H-1 (untuk customer)
 *      bun run remind --at=3d,1d
 *    Mengirim pengingat ke chat Telegram customer yang sudah terhubung ke
 *    tagihannya, saat sisa waktu pembayaran 3 hari dan 1 hari.
 *    Catatan: batas bayar bawaan hanya 24 jam, jadi H-3 baru muncul kalau
 *    order_expiry_hours di Pengaturan Admin diubah menjadi 72 jam atau lebih.
 *
 * Opsi lain:
 *   --dry-run     tampilkan pesan tanpa mengirim
 *   --hours=6     (mode 1) kirim pengingat untuk pesanan yang sisa waktunya <= 6 jam
 *
 * Key & token diambil HANYA dari environment variable, tidak pernah ditulis ke file.
 * Penjadwalan: lihat "PENJADWALAN" di bawah.
 */

import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { join } from "node:path";

const args = process.argv.slice(2);
const dryRun = args.includes("--dry-run");
const hoursArg = args.find((a) => a.startsWith("--hours="));
const remindWithinHours = Math.max(1, Number(hoursArg ? hoursArg.split("=")[1] : 6) || 6);

// --at=3d,1d  ->  [72, 24]
const atArg = args.find((a) => a.startsWith("--at="));
const stages = atArg
  ? atArg
      .split("=")[1]
      .split(",")
      .map((raw) => {
        const match = String(raw).trim().match(/^(\d+)d$/i);
        return match ? Number(match[1]) * 24 : 0;
      })
      .filter((hours) => hours > 0)
      .sort((a, b) => b - a)
  : [];

const baseUrl = (process.env.SUPABASE_URL || "https://xljplqzbbvrvrsvruhvg.supabase.co").replace(/\/+$/, "");
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY || "";
const botToken = process.env.TELEGRAM_BOT_TOKEN || "";
const chatId = process.env.TELEGRAM_CHAT_ID || "";
// Pengingat customer dikirim lewat bot tracking, kalau tokennya ada.
const customerToken = process.env.TELEGRAM_TRACK_BOT_TOKEN || botToken;

if (!serviceKey) {
  console.error("SUPABASE_SERVICE_ROLE_KEY belum diset (jangan disimpan di file proyek).");
  process.exit(1);
}
if (!dryRun && !botToken) {
  console.error("TELEGRAM_BOT_TOKEN belum diset. Tambahkan --dry-run untuk mencoba tanpa kirim.");
  process.exit(1);
}
if (!dryRun && stages.length === 0 && !chatId) {
  console.error("TELEGRAM_CHAT_ID belum diset. Tambahkan --dry-run untuk mencoba tanpa kirim.");
  process.exit(1);
}

const stateFile = join(process.cwd(), "backups", "_reminder-state.json");

/** @returns {Record<string, string>} kunci -> waktu kirim terakhir (ISO) */
function loadState() {
  try {
    if (!existsSync(stateFile)) return {};
    return JSON.parse(readFileSync(stateFile, "utf8"));
  } catch {
    return {};
  }
}

function saveState(state) {
  try {
    writeFileSync(stateFile, JSON.stringify(state, null, 2));
  } catch (err) {
    console.warn("Gagal menyimpan state pengingat:", err.message || err);
  }
}

function rupiah(value) {
  return "Rp " + Number(value || 0).toLocaleString("id-ID");
}

const headers = { apikey: serviceKey, Authorization: `Bearer ${serviceKey}` };

async function rest(path) {
  const res = await fetch(`${baseUrl}/rest/v1/${path}`, { headers });
  if (!res.ok) {
    const body = (await res.text()).slice(0, 300);
    throw new Error(`gagal mengambil data (HTTP ${res.status}): ${body}`);
  }
  return res.json();
}

// Pesanan marketplace yang belum dibayar dan belum lewat batas waktu.
async function fetchUnpaidOrders(expiryHours) {
  const oldest = new Date(Date.now() - expiryHours * 3600 * 1000).toISOString();
  // Semua jenis pesanan ikut diingatkan, bukan hanya Marketplace.
  const url =
    `${baseUrl}/rest/v1/invoices?select=*` +
    `&status=eq.Belum%20Bayar` +
    `&created_at=gte.${encodeURIComponent(oldest)}` +
    `&order=created_at.asc&limit=200`;
  const res = await fetch(url, { headers });
  if (!res.ok) {
    const body = (await res.text()).slice(0, 300);
    throw new Error(`gagal mengambil tagihan (HTTP ${res.status}): ${body}`);
  }
  return res.json();
}

// Mode lama: hanya pesanan yang masuk jendela pengingat admin.
async function fetchExpiringOrders(expiryHours) {
  const now = Date.now();
  const oldest = new Date(now - expiryHours * 3600 * 1000).toISOString();
  const newest = new Date(now - (expiryHours - remindWithinHours) * 3600 * 1000).toISOString();

  const url =
    `${baseUrl}/rest/v1/invoices?select=*` +
    `&status=eq.Belum%20Bayar&batch_info=eq.Marketplace` +
    `&created_at=gte.${encodeURIComponent(oldest)}&created_at=lte.${encodeURIComponent(newest)}` +
    `&order=created_at.asc&limit=50`;

  const res = await fetch(url, { headers });
  if (!res.ok) {
    const body = (await res.text()).slice(0, 300);
    throw new Error(`gagal mengambil tagihan (HTTP ${res.status}): ${body}`);
  }
  return res.json();
}

// chat_id customer yang sudah menautkan tagihannya, per kode tagihan.
async function fetchLinkedChats() {
  try {
    const rows = await rest("telegram_links?select=chat_id,scope&is_active=eq.true&limit=1000");
    const map = new Map();
    for (const row of rows) {
      if (!row.scope || row.scope === "all") continue;
      const list = map.get(row.scope) || [];
      list.push(String(row.chat_id));
      map.set(row.scope, list);
    }
    return map;
  } catch (err) {
    console.warn("Lewati daftar tautan Telegram:", err.message);
    return new Map();
  }
}

async function sendTelegram(text, targetChat, token) {
  const res = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ chat_id: targetChat, text, parse_mode: "HTML", disable_web_page_preview: true })
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || data.ok !== true) {
    throw new Error(`Telegram menolak pesan: ${data.description || res.status}`);
  }
}

const settingsRows = await rest("payment_settings?select=order_expiry_hours&id=eq.default").catch(() => []);
const expiryHours = Math.min(168, Math.max(1, Number(settingsRows?.[0]?.order_expiry_hours) || 24));

const orders = stages.length > 0 ? await fetchUnpaidOrders(expiryHours) : await fetchExpiringOrders(expiryHours);
const linkedChats = stages.length > 0 ? await fetchLinkedChats() : new Map();
const state = loadState();
const sent = [];
let tanpaChat = 0;

for (const inv of orders) {
  const createdMs = new Date(inv.created_at).getTime();
  const expiresMs = createdMs + expiryHours * 3600 * 1000;
  const hoursLeft = (expiresMs - Date.now()) / 3600000;
  const minutesLeft = Math.max(0, Math.round(hoursLeft * 60));

  let key = inv.invoice_code;
  let label = "";

  if (stages.length > 0) {
    if (hoursLeft <= 0) continue;

    // Ambang terdekat yang sudah dilewati. Sisa 60 jam = H-3, sisa 20 jam = H-1.
    const reached = stages.filter((hours) => hoursLeft <= hours);
    if (reached.length === 0) continue;
    const stage = Math.min(...reached);
    const days = Math.round(stage / 24);
    key = `${inv.invoice_code}:H${days}`;
    label = `H-${days}`;
  }

  const last = state[key] ? new Date(state[key]).getTime() : 0;
  if (last && Date.now() - last < 12 * 3600 * 1000) continue;

  const sisa = label
    ? `Sisa waktu: ± ${Math.max(1, Math.floor(hoursLeft / 24))} hari (${minutesLeft} menit)`
    : `Sisa waktu: ± ${minutesLeft} menit lagi`;

  const text =
    `<b>Pengingat pembayaran PICIQUW</b>\n` +
    `Kode: <code>${key.split(":")[0]}</code>\n` +
    `Nama: ${inv.customer_name || "-"}\n` +
    `Total: <b>${rupiah(inv.amount)}</b>\n` +
    `${sisa}\n\n` +
    `Selesaikan pembayaran sebelum pesanan dibatalkan otomatis ya.`;

  if (dryRun) {
    console.log(`[dry-run] ${key} — sisa ${minutesLeft} menit\n${text}\n`);
    continue;
  }

  // Mode H-3/H-1: kirim ke chat customer yang sudah terhubung.
  if (stages.length > 0) {
    const targets = linkedChats.get(inv.invoice_code) || [];
    if (targets.length === 0) {
      tanpaChat += 1;
      continue;
    }
    for (const target of targets) {
      try {
        await sendTelegram(text, target, customerToken);
        sent.push(key);
        console.log(`  terkirim ${key} ke ${target} (sisa ${minutesLeft} menit)`);
      } catch (err) {
        console.error(`  GAGAL ${key} ke ${target}: ${err.message || err}`);
      }
    }
    state[key] = new Date().toISOString();
    continue;
  }

  try {
    await sendTelegram(text, chatId, botToken);
    state[key] = new Date().toISOString();
    sent.push(key);
    console.log(`  terkirim ${key} (sisa ${minutesLeft} menit)`);
  } catch (err) {
    console.error(`  GAGAL ${key}: ${err.message || err}`);
  }
}

if (!dryRun && sent.length) saveState(state);
console.log(`\nSelesai. ${orders.length} pesanan diperiksa, ${sent.length} pesan terkirim.`);
if (tanpaChat > 0) {
  console.log(`${tanpaChat} pesanan belum punya chat Telegram customer, jadi tidak dikirimi pengingat.`);
}
