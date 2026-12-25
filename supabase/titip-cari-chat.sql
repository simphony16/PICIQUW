-- ==================================================
-- CHAT TITIP CARI ANTARA CUSTOMER DAN ADMIN
-- ==================================================
-- Cara pakai: Supabase Dashboard > SQL Editor > New query, tempel file ini, Run.
-- Aman dijalankan berulang. Perlu supabase/open-po.sql dan
-- supabase/titip-cari-akun.sql sudah dijalankan.
--
-- Isi:
--   1. Tabel jastip_messages: satu baris per pesan di satu permintaan titip cari.
--   2. RLS: customer hanya bisa membaca pesan dari permintaannya sendiri,
--      admin bisa membaca semua. Menulis hanya lewat fungsi di bawah.
--   3. RPC jastip_send_message dan jastip_mark_messages_read.

-- ===================== 1. TABEL PESAN =====================
create table if not exists public.jastip_messages (
    id              uuid primary key default gen_random_uuid(),
    request_id      uuid not null references public.jastip_requests(id) on delete cascade,
    sender_role     text not null check (sender_role in ('customer', 'admin')),
    sender_name     text not null default '',
    body            text not null check (char_length(btrim(body)) between 1 and 1000),
    read_by_customer boolean not null default false,
    read_by_admin   boolean not null default false,
    created_at      timestamptz not null default now()
);

create index if not exists jastip_messages_request_idx
    on public.jastip_messages (request_id, created_at);

alter table public.jastip_messages enable row level security;
revoke all on public.jastip_messages from public, anon, authenticated;
grant select on public.jastip_messages to authenticated;
grant all on public.jastip_messages to service_role;

-- ===================== 2. HAK BACA =====================
create or replace function public.jastip_request_milik_saya(p_request_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
    select exists (
        select 1
          from public.jastip_requests r
         where r.id = p_request_id
           and r.user_id = auth.uid()
    );
$$;

revoke all on function public.jastip_request_milik_saya(uuid) from public, anon;
grant execute on function public.jastip_request_milik_saya(uuid) to authenticated, service_role;

drop policy if exists "jastip_messages_admin_baca" on public.jastip_messages;
create policy "jastip_messages_admin_baca" on public.jastip_messages
    for select to authenticated
    using ((select public.is_admin()));

drop policy if exists "jastip_messages_baca_sendiri" on public.jastip_messages;
create policy "jastip_messages_baca_sendiri" on public.jastip_messages
    for select to authenticated
    using (public.jastip_request_milik_saya(request_id));

-- ===================== 3. KIRIM PESAN =====================
create or replace function public.jastip_send_message(p_request_id uuid, p_body text)
returns public.jastip_messages
language plpgsql
security definer
set search_path = ''
as $$
declare
    v_uid   uuid := auth.uid();
    v_admin boolean := public.is_admin();
    v_req   public.jastip_requests;
    v_body  text := btrim(coalesce(p_body, ''));
    v_name  text;
    v_row   public.jastip_messages;
begin
    if v_uid is null then
        raise exception 'Masuk ke akun PICIQUW dulu untuk chat titip cari.' using errcode = 'P0001';
    end if;

    select * into v_req from public.jastip_requests where id = p_request_id;
    if not found then
        raise exception 'Permintaan titip cari tidak ditemukan.' using errcode = 'P0001';
    end if;

    if not v_admin and v_req.user_id is distinct from v_uid then
        raise exception 'Kamu tidak punya akses ke chat ini.' using errcode = 'P0001';
    end if;

    if v_body = '' then
        raise exception 'Tulis pesan dulu ya.' using errcode = 'P0001';
    end if;
    if char_length(v_body) > 1000 then
        v_body := left(v_body, 1000);
    end if;

    if v_admin then
        select nullif(btrim(coalesce(p.full_name, '')), '')
          into v_name
          from public.profiles p
         where p.user_id = v_uid;
        v_name := coalesce(v_name, nullif(split_part(coalesce(auth.jwt() ->> 'email', ''), '@', 1), ''), 'Admin');
    else
        v_name := nullif(btrim(coalesce(v_req.customer_name, '')), '');
        if v_name is null then
            select nullif(btrim(coalesce(p.full_name, '')), '')
              into v_name
              from public.profiles p
             where p.user_id = v_uid;
        end if;
        v_name := coalesce(v_name, 'Customer');
    end if;

    insert into public.jastip_messages
        (request_id, sender_role, sender_name, body, read_by_customer, read_by_admin)
    values
        (p_request_id,
         case when v_admin then 'admin' else 'customer' end,
         left(v_name, 80),
         v_body,
         not v_admin,
         v_admin)
    returning * into v_row;

    return v_row;
end;
$$;

revoke all on function public.jastip_send_message(uuid, text) from public, anon;
grant execute on function public.jastip_send_message(uuid, text) to authenticated, service_role;

-- ===================== 4. TANDAI SUDAH DIBACA =====================
create or replace function public.jastip_mark_messages_read(p_request_id uuid)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
    v_uid   uuid := auth.uid();
    v_admin boolean := public.is_admin();
    v_req   public.jastip_requests;
    v_count integer := 0;
begin
    if v_uid is null then
        raise exception 'Masuk ke akun PICIQUW dulu.' using errcode = 'P0001';
    end if;

    select * into v_req from public.jastip_requests where id = p_request_id;
    if not found then
        raise exception 'Permintaan titip cari tidak ditemukan.' using errcode = 'P0001';
    end if;

    if not v_admin and v_req.user_id is distinct from v_uid then
        raise exception 'Kamu tidak punya akses ke chat ini.' using errcode = 'P0001';
    end if;

    if v_admin then
        update public.jastip_messages
           set read_by_admin = true
         where request_id = p_request_id
           and sender_role = 'customer'
           and read_by_admin = false;
    else
        update public.jastip_messages
           set read_by_customer = true
         where request_id = p_request_id
           and sender_role = 'admin'
           and read_by_customer = false;
    end if;

    get diagnostics v_count = row_count;
    return v_count;
end;
$$;

revoke all on function public.jastip_mark_messages_read(uuid) from public, anon;
grant execute on function public.jastip_mark_messages_read(uuid) to authenticated, service_role;

-- Pemeriksaan:
--   select * from public.jastip_messages order by created_at desc limit 5;
