-- ==================================================
-- PERBAIKAN TIKET BANTUAN
-- ==================================================
-- Jalankan di Supabase Dashboard > SQL Editor > New query, lalu Run.
-- Aman dijalankan berulang. Perlu supabase/fitur-desember-4.sql sudah jalan.
--
-- Isi:
--   1. Tabel support_ticket_messages untuk balasan berantai.
--   2. create_support_ticket tanpa blokir 10 menit, kirim email ke admin.
--   3. reply_support_ticket untuk customer akun maupun tamu.
--   4. get_my_support_tickets untuk customer dan tamu melihat tiket lagi.
--   5. admin_reply_support_ticket untuk membalas dan mengabari customer.
-- ==================================================

-- 1. Thread pesan tiket.
create table if not exists public.support_ticket_messages (
    id          bigint generated always as identity primary key,
    ticket_id   uuid not null references public.support_tickets (id) on delete cascade,
    sender      text not null default 'customer' check (sender in ('customer', 'admin')),
    author      text not null default '',
    message     text not null default '',
    created_at  timestamptz not null default now()
);
create index if not exists support_ticket_messages_ticket_idx
    on public.support_ticket_messages (ticket_id, created_at asc);

alter table public.support_ticket_messages enable row level security;

drop policy if exists "support_ticket_messages_admin_semua" on public.support_ticket_messages;
create policy "support_ticket_messages_admin_semua" on public.support_ticket_messages
    for all to authenticated
    using ((select public.is_admin()))
    with check ((select public.is_admin()));

drop policy if exists "support_ticket_messages_baca_sendiri" on public.support_ticket_messages;
create policy "support_ticket_messages_baca_sendiri" on public.support_ticket_messages
    for select to authenticated
    using (
        exists (
            select 1 from public.support_tickets t
             where t.id = ticket_id and t.user_id = auth.uid()
        )
    );

revoke all on public.support_ticket_messages from public, anon, authenticated;
grant select, insert, update, delete on public.support_ticket_messages to authenticated;  -- dibatasi policy admin
grant select, insert, update, delete on public.support_ticket_messages to service_role;
grant usage, select on sequence public.support_ticket_messages_id_seq to authenticated, service_role;

-- Pindahkan pesan lama dan balasan lama ke thread.
insert into public.support_ticket_messages (ticket_id, sender, message, created_at, author)
select t.id, 'customer', t.message, t.created_at, 'Customer'
  from public.support_tickets t
 where coalesce(btrim(t.message), '') <> ''
   and not exists (select 1 from public.support_ticket_messages m where m.ticket_id = t.id);

insert into public.support_ticket_messages (ticket_id, sender, message, created_at, author)
select t.id, 'admin', t.admin_reply, coalesce(t.updated_at, t.created_at), 'Admin'
  from public.support_tickets t
 where coalesce(btrim(t.admin_reply), '') <> ''
   and not exists (
       select 1 from public.support_ticket_messages m
        where m.ticket_id = t.id and m.sender = 'admin'
   );

-- 2. Buat tiket baru: tanpa blokir 10 menit, pesan masuk thread, admin dikabari email.
create or replace function public.create_support_ticket(
    p_invoice_code text,
    p_category     text,
    p_message      text,
    p_contact      text default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
    v_code    text := upper(btrim(coalesce(p_invoice_code, '')));
    v_cat     text := btrim(coalesce(p_category, 'Lainnya'));
    v_msg     text := left(btrim(coalesce(p_message, '')), 1000);
    v_contact text := left(btrim(coalesce(p_contact, '')), 80);
    v_inv     public.invoices;
    v_id      uuid;
    v_uid     uuid := auth.uid();
    v_admin   record;
begin
    if v_code = '' then
        raise exception 'Kode tagihan wajib diisi.' using errcode = 'P0001';
    end if;
    if v_msg = '' then
        raise exception 'Tulis dulu masalah yang ingin disampaikan.' using errcode = 'P0001';
    end if;
    if v_cat not in ('Pembayaran', 'Refund', 'Ubah Alamat', 'Pesanan', 'Akun', 'Lainnya') then
        v_cat := 'Lainnya';
    end if;

    select * into v_inv from public.invoices i where upper(btrim(i.invoice_code)) = v_code limit 1;
    if not found then
        raise exception 'Tagihan tidak ditemukan.' using errcode = 'P0001';
    end if;

    if v_inv.user_id is not null then
        if v_uid is null then
            raise exception 'Masuk ke akun pemilik tagihan dulu untuk membuat tiket.' using errcode = 'P0001';
        end if;
        if v_uid <> v_inv.user_id and not public.is_admin() then
            raise exception 'Tagihan ini milik akun lain.' using errcode = 'P0001';
        end if;
    else
        if v_contact = '' then
            raise exception 'Isi kontak LINE/WhatsApp yang dipakai saat memesan.' using errcode = 'P0001';
        end if;
        if lower(v_contact) <> lower(btrim(coalesce(v_inv.customer_contact, ''))) and not public.is_admin() then
            raise exception 'Kontak tidak cocok dengan data pemesan tagihan ini.' using errcode = 'P0001';
        end if;
    end if;

    insert into public.support_tickets (invoice_code, user_id, customer_name, contact, category, message)
    values (v_code, coalesce(v_inv.user_id, v_uid), v_inv.customer_name, coalesce(nullif(v_contact, ''), v_inv.customer_contact), v_cat, v_msg)
    returning id into v_id;

    insert into public.support_ticket_messages (ticket_id, sender, author, message)
    values (v_id, 'customer', coalesce(nullif(v_inv.customer_name, ''), 'Customer'), v_msg);

    -- Kabari semua admin lewat outbox email.
    for v_admin in
        select lower(btrim(a.email)) as email from public.admins a
         where coalesce(btrim(a.email), '') <> ''
    loop
        perform public.enqueue_email(
            'support_ticket_new',
            v_admin.email,
            'Tiket bantuan baru: ' || v_code,
            'Halo Admin,' || E'\n\nTiket baru dari ' || coalesce(nullif(v_inv.customer_name, ''), 'Customer')
                || ' (' || coalesce(nullif(v_inv.customer_contact, ''), v_contact, '-') || ')' || E'\nKategori: ' || v_cat
                || E'\nTagihan: ' || v_code || E'\n\nPesan:\n' || v_msg
                || E'\n\nBalas dari Panel Admin di situs PICIQUW.\n\nSalam,\nPICIQUW',
            null
        );
    end loop;

    return v_id;
end;
$$;
revoke all on function public.create_support_ticket(text, text, text, text) from public;
grant execute on function public.create_support_ticket(text, text, text, text) to anon, authenticated;

-- 3. Customer atau tamu membalas tiket yang sudah ada.
create or replace function public.reply_support_ticket(
    p_ticket_id uuid,
    p_message   text,
    p_contact   text default null
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
    v_msg     text := left(btrim(coalesce(p_message, '')), 1000);
    v_t       public.support_tickets;
    v_inv     public.invoices;
    v_uid     uuid := auth.uid();
    v_contact text := lower(btrim(coalesce(p_contact, '')));
    v_admin   record;
begin
    if v_msg = '' then
        raise exception 'Tulis dulu balasanmu.' using errcode = 'P0001';
    end if;

    select * into v_t from public.support_tickets where id = p_ticket_id;
    if not found then
        raise exception 'Tiket tidak ditemukan.' using errcode = 'P0001';
    end if;

    if public.is_admin() then
        null;
    elsif v_t.user_id is not null then
        if v_uid is null or v_uid <> v_t.user_id then
            raise exception 'Tiket ini milik akun lain.' using errcode = '42501';
        end if;
    else
        select * into v_inv from public.invoices i
         where upper(btrim(i.invoice_code)) = upper(btrim(v_t.invoice_code)) limit 1;
        if not found then
            raise exception 'Tagihan tiket ini tidak ditemukan.' using errcode = 'P0001';
        end if;
        if v_contact = ''
           or v_contact <> lower(btrim(coalesce(nullif(v_t.contact, ''), v_inv.customer_contact, ''))) then
            raise exception 'Kontak tidak cocok dengan data pemesan tiket ini.' using errcode = 'P0001';
        end if;
    end if;

    insert into public.support_ticket_messages (ticket_id, sender, author, message)
    values (p_ticket_id, 'customer', coalesce(nullif(v_t.customer_name, ''), 'Customer'), v_msg);

    update public.support_tickets
       set status = case when status = 'Selesai' then 'Baru' else status end
     where id = p_ticket_id;

    for v_admin in
        select lower(btrim(a.email)) as email from public.admins a
         where coalesce(btrim(a.email), '') <> ''
    loop
        perform public.enqueue_email(
            'support_ticket_reply_customer',
            v_admin.email,
            'Balasan customer di tiket: ' || v_t.invoice_code,
            'Halo Admin,' || E'\n\nCustomer ' || coalesce(nullif(v_t.customer_name, ''), 'Customer')
                || ' membalas tiket ' || v_t.invoice_code || E':\n\n' || v_msg
                || E'\n\nBuka Panel Admin untuk membalas.\n\nSalam,\nPICIQUW',
            null
        );
    end loop;
end;
$$;
revoke all on function public.reply_support_ticket(uuid, text, text) from public;
grant execute on function public.reply_support_ticket(uuid, text, text) to anon, authenticated;

-- 4. Daftar tiket untuk customer login (tanpa argumen) atau tamu (kode + kontak).
create or replace function public.get_my_support_tickets(
    p_invoice_code text default null,
    p_contact      text default null
)
returns table (
    id            uuid,
    invoice_code  text,
    category      text,
    message       text,
    status        text,
    admin_reply   text,
    assigned_to   text,
    created_at    timestamptz,
    updated_at    timestamptz,
    messages      jsonb
)
language plpgsql
security definer
set search_path = ''
as $$
declare
    v_uid     uuid := auth.uid();
    v_code    text := upper(btrim(coalesce(p_invoice_code, '')));
    v_contact text := lower(btrim(coalesce(p_contact, '')));
    v_inv     public.invoices;
    v_ticket_owner boolean := false;
begin
    if v_uid is not null and v_code = '' then
        return query
        select t.id, t.invoice_code, t.category, t.message, t.status, t.admin_reply,
               t.assigned_to, t.created_at, t.updated_at,
               coalesce((
                   select jsonb_agg(jsonb_build_object(
                       'sender', m.sender, 'message', m.message,
                       'author', m.author, 'created_at', m.created_at
                   ) order by m.created_at)
                   from public.support_ticket_messages m where m.ticket_id = t.id
               ), '[]'::jsonb) as messages
          from public.support_tickets t
         where t.user_id = v_uid
         order by t.created_at desc;
        return;
    end if;

    if v_code = '' then
        return;
    end if;

    select * into v_inv from public.invoices i
     where upper(btrim(i.invoice_code)) = v_code limit 1;
    if not found then
        return;
    end if;

    if not public.is_admin() then
        if v_inv.user_id is not null then
            if v_uid is null or v_uid <> v_inv.user_id then
                return;
            end if;
        else
            if v_uid is not null then
                select exists(
                    select 1 from public.support_tickets t
                     where upper(btrim(t.invoice_code)) = v_code and t.user_id = v_uid
                ) into v_ticket_owner;
            end if;
            if not v_ticket_owner
               and (v_contact = ''
                    or v_contact <> lower(btrim(coalesce(v_inv.customer_contact, '')))) then
                return;
            end if;
        end if;
    end if;

    return query
    select t.id, t.invoice_code, t.category, t.message, t.status, t.admin_reply,
           t.assigned_to, t.created_at, t.updated_at,
           coalesce((
               select jsonb_agg(jsonb_build_object(
                   'sender', m.sender, 'message', m.message,
                   'author', m.author, 'created_at', m.created_at
               ) order by m.created_at)
               from public.support_ticket_messages m where m.ticket_id = t.id
           ), '[]'::jsonb) as messages
      from public.support_tickets t
     where upper(btrim(t.invoice_code)) = v_code
     order by t.created_at desc;
end;
$$;
revoke all on function public.get_my_support_tickets(text, text) from public;
grant execute on function public.get_my_support_tickets(text, text) to anon, authenticated;

-- 5. Admin membalas tiket: simpan ke thread dan kabari customer lewat email.
create or replace function public.admin_reply_support_ticket(
    p_ticket_id uuid,
    p_message   text
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
    v_msg   text := left(btrim(coalesce(p_message, '')), 1000);
    v_t     public.support_tickets;
    v_email text;
    v_name  text;
begin
    if not public.is_admin() then
        raise exception 'Hanya admin dengan sesi 2FA aktif yang boleh membalas tiket.' using errcode = '42501';
    end if;
    if v_msg = '' then
        raise exception 'Tulis balasan dulu.' using errcode = 'P0001';
    end if;

    select * into v_t from public.support_tickets where id = p_ticket_id;
    if not found then
        raise exception 'Tiket tidak ditemukan.' using errcode = 'P0001';
    end if;

    insert into public.support_ticket_messages (ticket_id, sender, author, message)
    values (p_ticket_id, 'admin', coalesce(auth.jwt() ->> 'email', 'Admin'), v_msg);

    update public.support_tickets
       set admin_reply = v_msg,
           status = case when status = 'Baru' then 'Diproses' else status end
     where id = p_ticket_id;

    select lower(btrim(p.email)) into v_email
      from public.profiles p
     where p.user_id = coalesce(
         v_t.user_id,
         (select i.user_id from public.invoices i
           where upper(btrim(i.invoice_code)) = upper(btrim(v_t.invoice_code)) limit 1)
     )
     limit 1;

    if coalesce(v_email, '') <> '' then
        v_name := coalesce(nullif(btrim(v_t.customer_name), ''), 'Kak');
        perform public.enqueue_email(
            'support_ticket_reply',
            v_email,
            'Balasan tiket bantuan: ' || v_t.invoice_code,
            'Halo ' || v_name || E',\n\nAdmin membalas tiket bantuanmu:\n\n' || v_msg
                || E'\n\nBuka halaman Cek Tagihan atau Profil Saya di situs PICIQUW untuk membaca dan membalas lagi.\n\nSalam,\nPICIQUW',
            null
        );
    end if;
end;
$$;
revoke all on function public.admin_reply_support_ticket(uuid, text) from public, anon;
grant execute on function public.admin_reply_support_ticket(uuid, text) to authenticated;

select 'perbaikan-tiket selesai.' as status;
