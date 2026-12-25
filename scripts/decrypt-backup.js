#!/usr/bin/env bun
/**
 * Dekripsi backup PICIQUW yang dibuat oleh scripts/backup.js.
 *
 * CARA PAKAI
 *   PICIQUW_BACKUP_KEY=sb_backup_xxx bun run backup:decrypt <folder-backup> <folder-tujuan>
 *
 * Kunci bisa berupa PICIQUW_BACKUP_KEY (base64 32 byte) atau
 * PICIQUW_BACKUP_PASSPHRASE (minimal 12 karakter), sama seperti saat backup.
 * Hasil dekripsi berupa file JSON/CSV biasa. Simpan di folder yang aman dan
 * hapus setelah selesai dipakai.
 */

import { readFileSync, writeFileSync, mkdirSync, readdirSync } from "node:fs";
import { basename, join } from "node:path";
import { createDecipheriv, scryptSync } from "node:crypto";

const inputDir = process.argv[2];
const outputDir = process.argv[3];

if (!inputDir || !outputDir) {
  console.error("Pakai: bun run scripts/decrypt-backup.js <folder-backup> <folder-tujuan>");
  process.exit(1);
}

const rawKey = process.env.PICIQUW_BACKUP_KEY || "";
const passphrase = process.env.PICIQUW_BACKUP_PASSPHRASE || "";

if (!rawKey && passphrase.length < 12) {
  console.error(
    "Setel PICIQUW_BACKUP_KEY (base64 32 byte) atau PICIQUW_BACKUP_PASSPHRASE (minimal 12 karakter)."
  );
  process.exit(1);
}

let rawKeyBuffer = null;
if (rawKey) {
  rawKeyBuffer = Buffer.from(rawKey, "base64");
  if (rawKeyBuffer.length !== 32) {
    console.error("PICIQUW_BACKUP_KEY harus base64 dari 32 byte kunci.");
    process.exit(1);
  }
}

mkdirSync(outputDir, { recursive: true });

const files = readdirSync(inputDir).filter((name) => name.endsWith(".enc"));
if (files.length === 0) {
  console.error("Tidak ada file .enc di folder itu.");
  process.exit(1);
}

for (const name of files) {
  const envelope = JSON.parse(readFileSync(join(inputDir, name), "utf8"));
  if (envelope.format !== "piciquw-backup-v1" || envelope.alg !== "aes-256-gcm") {
    console.error(`Format tidak dikenal: ${name}`);
    process.exit(1);
  }

  let key;
  if (envelope.kdf === "raw") {
    if (!rawKeyBuffer) {
      console.error(`${name} butuh PICIQUW_BACKUP_KEY.`);
      process.exit(1);
    }
    key = rawKeyBuffer;
  } else if (envelope.kdf === "scrypt") {
    if (!passphrase) {
      console.error(`${name} butuh PICIQUW_BACKUP_PASSPHRASE.`);
      process.exit(1);
    }
    key = scryptSync(passphrase, Buffer.from(envelope.salt, "base64"), 32);
  } else {
    console.error(`KDF tidak dikenal: ${name}`);
    process.exit(1);
  }

  try {
    const decipher = createDecipheriv(
      "aes-256-gcm",
      key,
      Buffer.from(envelope.iv, "base64")
    );
    decipher.setAAD(Buffer.from("piciquw-backup-v1"));
    decipher.setAuthTag(Buffer.from(envelope.tag, "base64"));
    const plain = Buffer.concat([
      decipher.update(Buffer.from(envelope.data, "base64")),
      decipher.final()
    ]);
    const outName = basename(name, ".enc");
    writeFileSync(join(outputDir, outName), plain);
    console.log(`  ok ${name} -> ${outName}`);
  } catch (err) {
    console.error(`Gagal mendekripsi ${name}. Kunci salah atau file rusak.`);
    process.exit(1);
  }
}

console.log(`\nSelesai. File dekripsi ada di: ${outputDir}`);
console.log("Folder itu berisi data pribadi. Hapus setelah selesai dipakai.");
