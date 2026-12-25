-- Titip cari barang jadi milik akun.
--
-- Perubahan:
--   1. Permintaan menyimpan user_id dan nama customer.
--   2. Kirim permintaan wajib login (fungsi menolak pemanggil tanpa sesi).
--   3. Customer bisa membaca permintaannya sendiri, jadi statusnya tampil di
--      Profil Saya. Admin tetap melihat semua.
--   4. Waktu perubahan status dicatat supaya customer lihat kabar terbaru.
--
-- Jalankan di SQL Editor Supabase. Aman dijalankan ulang. Perlu
-- supabase/open-po.sql sudah dijalankan (tabel jastip_requests sudah ada).

-- ===================== 1. KOLOM PEMILIK =====================
alter table public.jastip_requests
    add column if not exists user_id uuid references auth.users(id) on delete set null;
alter table public.jastip_requests
    add column if not exists customer_name text not null default '';
alter table public.jastip_requests
    add column if not exists status_updated_at timestamptz not null default now();

create index if not exists jastip_requests_user_idx
    on public.jastip_requests (user_id, created_at desc);

-- ===================== 2. WAKTU STATUS BERUBAH =====================
create or replace function public.touch_jastip_status()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
    if new.status is distinct from old.status then
        new.status_updated_at := now();
    end if;
    return new;
end;
$$;

drop trigger if exists trg_jastip_status_time on public.jastip_requests;
create trigger trg_jastip_status_time
    before update on public.jastip_requests
    for each row execute function public.touch_jastip_status();

revoke all on function public.touch_jastip_status() from public, anon, authenticated;

-- ===================== 3. HAK BACA =====================
-- Admin: semua baris (policy jastip_admin_semua dari open-po.sql).
-- Customer: hanya barisnya sendiri.
drop policy if exists "jastip_baca_sendiri" on public.jastip_requests;
create policy "jastip_baca_sendiri" on public.jastip_requests
    for select to authenticated
    using (user_id = auth.uid());

grant select on public.jastip_requests to authenticated;

-- ===================== 4. KIRIM PERMINTAAN (WAJIB LOGIN) =====================
-- Versi lama tanpa nama customer dihapus supaya hanya ada satu jalur kirim.
drop function if exists public.request_jastip(text, text, text, text, numeric, text);

create or replace function public.request_jastip(
    p_marketplace   text,
    p_item_url      text,
    p_item_name     text,
    p_note          text,
    p_budget        numeric,
    p_contact       text,
    p_customer_name text default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
    v_key     text := public.request_client_key();
    v_contact text := left(btrim(coalesce(p_contact, '')), 80);
    v_name    text := left(btrim(coalesce(p_customer_name, '')), 80);
    v_url     text := left(btrim(coalesce(p_item_url, '')), 400);
    v_recent  integer;
    v_id      uuid;
begin
    if auth.uid() is null then
        raise exception 'Masuk ke akun PICIQUW dulu untuk titip cari barang.' using errcode = 'P0001';
    end if;

    -- Nama boleh kosong dari form, asal profil akun punya nama.
    if v_name = '' then
        select left(btrim(coalesce(p.full_name, '')), 80) into v_name
          from public.profiles p
         where p.id = auth.uid();
    end if;
    v_name := coalesce(v_name, '');

    if v_contact = '' then
        raise exception 'Isi LINE/WhatsApp kamu dulu ya.' using errcode = 'P0001';
    end if;
    if v_url = '' then
        raise exception 'Tempel link barangnya dulu ya.' using errcode = 'P0001';
    end if;
    if v_url !~* '^https?://' then
        raise exception 'Link harus diawali http:// atau https://' using errcode = 'P0001';
    end if;

    select count(*) into v_recent
      from public.jastip_requests
     where client_key = v_key
       and created_at > now() - interval '1 hour';

    if v_recent >= 5 then
        raise exception 'Sudah ada beberapa kiriman dari jaringan ini. Coba lagi nanti ya.' using errcode = 'P0001';
    end if;

    insert into public.jastip_requests
        (contact, marketplace, item_url, item_name, condition_note, budget, client_key, user_id, customer_name)
    values (
        v_contact,
        left(btrim(coalesce(p_marketplace, '')), 30),
        v_url,
        left(btrim(coalesce(p_item_name, '')), 140),
        left(btrim(coalesce(p_note, '')), 600),
        nullif(p_budget, 0),
        v_key,
        auth.uid(),
        v_name
    )
    returning id into v_id;

    return v_id;
end;
$$;

revoke all on function public.request_jastip(text, text, text, text, numeric, text, text)
    from public, anon;
grant execute on function public.request_jastip(text, text, text, text, numeric, text, text)
    to authenticated;
