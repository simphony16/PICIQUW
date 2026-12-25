// Menyiapkan secret cloud bot Telegram dan file SQL lokal untuk Supabase.
//
//   bun run scripts/setup-telegram-cloud.js
//
// Yang dilakukan:
//   1. Membuat TELEGRAM_WEBHOOK_SECRET dan TELEGRAM_CRON_SECRET di .env kalau belum ada.
//   2. Menulis supabase/telegram-cloud.local.sql (berisi secret Vault, tidak ikut git).
// Nilai secret tidak pernah dicetak ke layar.

const { existsSync, readFileSync, writeFileSync } = require('node:fs');
const { randomBytes } = require('node:crypto');
const path = require('node:path');

const root = path.join(__dirname, '..');
const envPath = path.join(root, '.env');
const templatePath = path.join(root, 'supabase', 'telegram-cloud.sql');
const localSqlPath = path.join(root, 'supabase', 'telegram-cloud.local.sql');

if (!existsSync(envPath)) {
    console.error('.env tidak ditemukan.');
    process.exit(1);
}
if (!existsSync(templatePath)) {
    console.error('supabase/telegram-cloud.sql tidak ditemukan.');
    process.exit(1);
}

let envText = readFileSync(envPath, 'utf8');
const values = {};
for (const line of envText.split(/\r?\n/)) {
    const match = line.match(/^([A-Z0-9_]+)=(.*)$/);
    if (match) values[match[1]] = match[2].trim();
}

let changed = false;
for (const name of ['TELEGRAM_WEBHOOK_SECRET', 'TELEGRAM_CRON_SECRET']) {
    if (!values[name]) {
        values[name] = randomBytes(24).toString('hex');
        envText = envText.replace(/\s*$/, '\n') + `${name}=${values[name]}\n`;
        changed = true;
    }
}
if (changed) writeFileSync(envPath, envText);

const template = readFileSync(templatePath, 'utf8');
const vaultBlock = `-- File lokal: sudah berisi secret cron. Jangan di-commit.\n` +
`do $$\ndeclare\n    v_id uuid;\nbegin\n` +
`    select id into v_id from vault.secrets where name = 'piciquw_telegram_cron_secret' limit 1;\n` +
`    if v_id is null then\n` +
`        perform vault.create_secret('${values.TELEGRAM_CRON_SECRET}', 'piciquw_telegram_cron_secret', 'Secret cron bot Telegram PICIQUW');\n` +
`    else\n` +
`        perform vault.update_secret(v_id, '${values.TELEGRAM_CRON_SECRET}');\n` +
`    end if;\nend $$;\n\n`;

writeFileSync(localSqlPath, vaultBlock + template);

console.log('Secret webhook dan cron siap di .env.');
console.log('File SQL lokal ditulis: supabase/telegram-cloud.local.sql');
