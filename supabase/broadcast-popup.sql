-- Saluran popup website untuk Broadcast Notifikasi.
-- Jalankan di Supabase SQL Editor kalau supabase/fitur-operasional-desember.sql sudah pernah dijalankan.

create or replace function public.admin_save_broadcast(
    p_title text,
    p_body text,
    p_url text default '/',
    p_channels text[] default array['push']::text[],
    p_segment text default 'all',
    p_scheduled_at timestamptz default now()
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
    v_title    text := left(btrim(coalesce(p_title, '')), 120);
    v_body     text := left(btrim(coalesce(p_body, '')), 1000);
    v_url      text := left(btrim(coalesce(p_url, '')), 300);
    v_segment  text := lower(btrim(coalesce(p_segment, 'all')));
    v_channels text[];
    v_at       timestamptz := coalesce(p_scheduled_at, now());
    v_id       uuid;
begin
    if not public.is_admin() then
        raise exception 'Hanya admin dengan sesi 2FA aktif yang boleh membuat broadcast.' using errcode = '42501';
    end if;
    if v_title = '' or v_body = '' then
        raise exception 'Judul dan isi broadcast wajib diisi.' using errcode = 'P0001';
    end if;

    select array_agg(distinct c) into v_channels
      from unnest(coalesce(p_channels, '{}'::text[])) c
     where c in ('push', 'email', 'popup');
    if v_channels is null or array_length(v_channels, 1) is null then
        raise exception 'Pilih minimal satu saluran: push, email, atau popup website.' using errcode = 'P0001';
    end if;

    if v_segment not in ('all', 'repeat', 'new', 'po', 'restock', 'wishlist') then
        v_segment := 'all';
    end if;

    if v_url = '' then v_url := '/'; end if;
    if v_url ~ '^/' then
        if v_url ~ '^//' or v_url ~ '[\\[:space:]]' then
            raise exception 'Link tujuan harus berupa path /... atau URL https:// yang valid.' using errcode = 'P0001';
        end if;
    elsif v_url !~ '^https://[A-Za-z0-9.-]+([/?#][^[:space:]\\]*)?$' then
        raise exception 'Link tujuan harus berupa path /... atau URL https:// yang valid.' using errcode = 'P0001';
    end if;

    insert into public.broadcast_campaigns
        (title, body, url, channels, segment, status, scheduled_at, created_by)
    values
        (v_title, v_body, v_url, v_channels, v_segment, 'scheduled', v_at,
         coalesce(auth.jwt() ->> 'email', 'admin'))
    returning id into v_id;

    insert into public.audit_log (actor_email, table_name, action, row_id, summary)
    values (coalesce(auth.jwt() ->> 'email', 'admin'), 'broadcast_campaigns', 'insert', v_id::text,
            'Broadcast: ' || v_title || ' (' || array_to_string(v_channels, '+') || ', ' || v_segment || ')');
    return v_id;
end;
$$;
revoke all on function public.admin_save_broadcast(text, text, text, text[], text, timestamptz) from public, anon;
grant execute on function public.admin_save_broadcast(text, text, text, text[], text, timestamptz) to authenticated, service_role;

-- Popup website: hanya kampanye terkirim dengan saluran popup yang cocok dengan
-- segmen pengunjung. Pengunjung tanpa akun hanya menerima segmen "all".
create or replace function public.active_site_popups()
returns table (
    id uuid,
    title text,
    body text,
    url text,
    created_at timestamptz
)
language sql
stable
security definer
set search_path = ''
as $$
    select c.id, c.title, c.body, c.url, c.created_at
      from public.broadcast_campaigns c
     where 'popup' = any (c.channels)
       and c.status = 'sent'
       and c.sent_at is not null
       and btrim(c.title) <> ''
       and btrim(c.body) <> ''
       and (
           c.segment = 'all'
           or (
               auth.uid() is not null
               and exists (
                   select 1
                     from public.profiles p
                    where p.user_id = auth.uid()
                      and (
                          (c.segment = 'repeat' and (
                              select count(*) from public.invoices i
                               where i.user_id = p.user_id and i.status = 'Lunas'
                          ) >= 2)
                          or (c.segment = 'new' and (
                              select count(*) from public.invoices i
                               where i.user_id = p.user_id and i.status = 'Lunas'
                          ) <= 1)
                          or (c.segment = 'po' and exists (
                              select 1
                                from public.po_slots s
                                join public.invoices i
                                  on upper(btrim(i.invoice_code)) = upper(btrim(s.invoice_code))
                               where i.user_id = p.user_id
                          ))
                          or (c.segment = 'restock' and coalesce(btrim(p.contact), '') <> '' and exists (
                              select 1
                                from public.restock_requests r
                               where lower(btrim(r.contact)) = lower(btrim(p.contact))
                          ))
                          or (c.segment = 'wishlist' and exists (
                              select 1 from public.wishlists w where w.user_id = p.user_id
                          ))
                      )
               )
           )
       )
     order by c.sent_at desc
     limit 5;
$$;
revoke all on function public.active_site_popups() from public;
grant execute on function public.active_site_popups() to anon, authenticated, service_role;

notify pgrst, 'reload schema';
