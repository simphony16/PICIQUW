-- Tautan Telegram untuk melacak pesanan.
--
-- Kenapa perlu: bot dulu hanya mau menyambungkan chat kalau customer mengetik
-- kontak LINE/WhatsApp yang sama dengan kolom customer_contact di tagihan.
-- Banyak tagihan dibuat tanpa kontak, jadi /start tidak pernah berhasil.
-- Sekarang customer menekan tombol "Hubungkan Telegram" di halaman tagihan,
-- lalu bot mengenali token sekali pakai itu.
--
-- Jalankan di SQL Editor Supabase. Aman dijalankan ulang.

create table if not exists public.telegram_claims (
    token        text primary key,
    invoice_code text not null,
    created_at   timestamptz not null default now(),
    expires_at   timestamptz not null,
    used_at      timestamptz
);

create index if not exists telegram_claims_code_idx
    on public.telegram_claims (invoice_code, created_at desc);

alter table public.telegram_claims enable row level security;

-- Hanya fungsi di bawah dan service role (bot) yang menyentuh tabel ini.
revoke all on public.telegram_claims from anon, authenticated;

-- Customer menekan tombol, dapat token 30 menit, lalu membuka bot dengan token
-- itu. Token sekali pakai dan tidak bisa ditebak (UUID tanpa tanda hubung).
create or replace function public.make_telegram_claim(p_code text)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
    v_code   text := upper(btrim(coalesce(p_code, '')));
    v_token  text;
    v_recent integer;
begin
    if v_code = '' then
        raise exception 'Kode tagihan kosong.' using errcode = 'P0001';
    end if;

    if not exists (
        select 1 from public.invoices i
         where upper(btrim(i.invoice_code)) = v_code
           and coalesce(i.status, '') <> 'Dibatalkan'
    ) then
        raise exception 'Tagihan tidak ditemukan atau sudah dibatalkan.' using errcode = 'P0001';
    end if;

    -- Batas 10 tautan per tagihan per jam, supaya token tidak bisa dipakai
    -- untuk membanjiri bot.
    select count(*) into v_recent
      from public.telegram_claims c
     where c.invoice_code = v_code
       and c.created_at > now() - interval '1 hour';

    if v_recent >= 10 then
        raise exception 'Terlalu banyak permintaan tautan untuk tagihan ini. Coba lagi nanti.' using errcode = 'P0001';
    end if;

    v_token := replace(gen_random_uuid()::text, '-', '');

    insert into public.telegram_claims (token, invoice_code, expires_at)
    values (v_token, v_code, now() + interval '30 minutes');

    -- Bersihkan token lama supaya tabel tidak menumpuk.
    delete from public.telegram_claims where expires_at < now() - interval '1 day';

    return v_token;
end;
$$;

revoke all on function public.make_telegram_claim(text) from public;
grant execute on function public.make_telegram_claim(text) to anon, authenticated;
