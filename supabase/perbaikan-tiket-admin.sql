-- ==================================================
-- PERBAIKAN AKSES TIKET BANTUAN UNTUK ADMIN
-- ==================================================
-- Jalankan di Supabase Dashboard > SQL Editor > New query, lalu Run.
-- Aman dijalankan berulang. Perlu supabase/fitur-desember-4.sql dan
-- supabase/perbaikan-tiket.sql sudah jalan.
--
-- Isi:
--   1. Pasang ulang policy dan grant tabel support_tickets serta thread pesan.
--   2. RPC admin_list_support_tickets: baca semua tiket beserta pesan untuk
--      admin yang lolos 2FA, tanpa bergantung pada policy baca tabel.
-- ==================================================

-- 1. Policy dan grant tabel tiket.
alter table public.support_tickets enable row level security;
alter table public.support_ticket_messages enable row level security;

drop policy if exists "support_tickets_baca_sendiri" on public.support_tickets;
create policy "support_tickets_baca_sendiri" on public.support_tickets
    for select to authenticated
    using (user_id = auth.uid() or (select public.is_admin()));

drop policy if exists "support_tickets_admin_semua" on public.support_tickets;
create policy "support_tickets_admin_semua" on public.support_tickets
    for all to authenticated
    using ((select public.is_admin()))
    with check ((select public.is_admin()));

revoke all on public.support_tickets from public, anon, authenticated;
grant select, insert, update, delete on public.support_tickets to authenticated;
grant select, insert, update, delete on public.support_tickets to service_role;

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
grant select, insert, update, delete on public.support_ticket_messages to authenticated;
grant select, insert, update, delete on public.support_ticket_messages to service_role;
grant usage, select on sequence public.support_ticket_messages_id_seq to authenticated, service_role;

-- 2. Daftar tiket untuk admin, lengkap dengan thread pesannya.
create or replace function public.admin_list_support_tickets()
returns table (
    id            uuid,
    invoice_code  text,
    user_id       uuid,
    customer_name text,
    contact       text,
    category      text,
    message       text,
    status        text,
    assigned_to   text,
    admin_reply   text,
    created_at    timestamptz,
    updated_at    timestamptz,
    messages      jsonb
)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
    if not public.is_admin() then
        raise exception 'Hanya admin dengan sesi 2FA aktif yang boleh melihat tiket.' using errcode = '42501';
    end if;

    return query
    select t.id, t.invoice_code, t.user_id, t.customer_name, t.contact, t.category,
           t.message, t.status, t.assigned_to, t.admin_reply, t.created_at, t.updated_at,
           coalesce((
               select jsonb_agg(jsonb_build_object(
                   'sender', m.sender, 'message', m.message,
                   'author', m.author, 'created_at', m.created_at
               ) order by m.created_at)
                 from public.support_ticket_messages m
                where m.ticket_id = t.id
           ), '[]'::jsonb) as messages
      from public.support_tickets t
     order by t.created_at desc
     limit 100;
end;
$$;

revoke all on function public.admin_list_support_tickets() from public, anon;
grant execute on function public.admin_list_support_tickets() to authenticated;

notify pgrst, 'reload schema';

select 'perbaikan-tiket-admin selesai.' as status;
