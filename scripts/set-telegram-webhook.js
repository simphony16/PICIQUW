#!/usr/bin/env bun
// Memasang webhook Telegram ke endpoint cloud PICIQUW.
// Jalankan setelah deploy: bun run telegram:webhook
// Butuh di .env: TELEGRAM_BOT_TOKEN, TELEGRAM_WEBHOOK_SECRET, dan opsional
// TELEGRAM_TRACK_BOT_TOKEN. Token tidak pernah dicetak.

const { readFileSync } = require('node:fs');
const path = require('node:path');

const envPath = path.join(__dirname, '..', '.env');
const env = {};
try {
    for (const line of readFileSync(envPath, 'utf8').split(/\r?\n/)) {
        const match = line.match(/^([A-Z0-9_]+)=(.*)$/);
        if (match) env[match[1]] = match[2].trim();
    }
} catch (err) {
    console.error('.env tidak ditemukan.');
    process.exit(1);
}

const args = process.argv.slice(2);
const baseArg = args.find((arg) => arg.startsWith('--base='));
const baseUrl = String(baseArg ? baseArg.slice('--base='.length) : 'https://piciquw-website2-main.vercel.app').replace(/\/+$/, '');

const botToken = env.TELEGRAM_BOT_TOKEN || '';
const trackToken = env.TELEGRAM_TRACK_BOT_TOKEN || '';
const webhookSecret = env.TELEGRAM_WEBHOOK_SECRET || '';
const trackEnabled = Boolean(trackToken && trackToken !== botToken);

if (!botToken || !webhookSecret || webhookSecret.length < 16) {
    console.error('TELEGRAM_BOT_TOKEN dan TELEGRAM_WEBHOOK_SECRET (minimal 16 karakter) harus ada di .env.');
    process.exit(1);
}

async function setWebhook(token, url) {
    const res = await fetch(`https://api.telegram.org/bot${token}/setWebhook`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
            url,
            secret_token: webhookSecret,
            allowed_updates: ['message'],
            drop_pending_updates: false
        })
    });
    const data = await res.json().catch(() => ({}));
    if (!data.ok) throw new Error(data.description || `HTTP ${res.status}`);
}

try {
    if (trackEnabled) {
        await setWebhook(botToken, `${baseUrl}/api/telegram-webhook?bot=admin`);
        await setWebhook(trackToken, `${baseUrl}/api/telegram-webhook?bot=track`);
        console.log('Webhook bot admin dan bot customer terpasang.');
    } else {
        await setWebhook(botToken, `${baseUrl}/api/telegram-webhook?bot=main`);
        console.log('Webhook bot utama terpasang (admin + customer).');
    }
} catch (err) {
    console.error('Gagal memasang webhook Telegram:', err.message);
    process.exit(1);
}
