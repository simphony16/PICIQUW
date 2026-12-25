-- ==================================================
-- PERBAIKAN KEAMANAN LANGGANAN PUSH
-- ==================================================
-- Jalankan di Supabase Dashboard > SQL Editor > New query, lalu Run.
-- Aman dijalankan berulang.
--
-- Yang diperbaiki:
--   1. Anon tidak bisa lagi INSERT/UPDATE/DELETE langsung ke push_subscriptions.
--   2. RPC register_push_subscription hanya untuk user yang login, memeriksa
--      endpoint harus https dan layanan push resmi, serta membatasi jumlah
--      langganan per akun per jam.
--   3. RPC unregister_push_subscription hanya untuk user yang login dan hanya
--      menghapus langganan miliknya sendiri.
--   4. Menghapus baris lama yang endpoint-nya bukan layanan push resmi.
-- ==================================================

-- 1. Tutup akses tulis langsung ke tabel. Baca & hapus admin tetap lewat RLS is_admin().
drop policy if exists "push_subscriptions_daftar" on public.push_subscriptions;
revoke insert, update, delete on public.push_subscriptions from anon, authenticated;
grant select on public.push_subscriptions to authenticated;
grant select, insert, update, delete on public.push_subscriptions to service_role;

-- 2. Hapus langganan lama dengan endpoint di luar allowlist (mis. hasil spam SSRF).
delete from public.push_subscriptions
 where endpoint !~ '^https://[^[:space:]@\\]+$'
    or (
        lower(split_part(substring(endpoint from '^https://([^/?#]+)'), ':', 1)) not in (
            'fcm.googleapis.com',
            'updates.push.services.mozilla.com',
            'web.push.apple.com'
        )
        and lower(split_part(substring(endpoint from '^https://([^/?#]+)'), ':', 1))
            !~ '^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)*\.notify\.windows\.com$'
    );

-- 3. RPC daftar langganan dengan validasi endpoint dan batas per akun.
create or replace function public.register_push_subscription(
    p_endpoint text,
    p_p256dh   text,
    p_auth     text,
    p_role     text default 'customer',
    p_label    text default ''
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
    v_endpoint  text := left(btrim(coalesce(p_endpoint, '')), 2000);
    v_p256dh    text := left(btrim(coalesce(p_p256dh, '')), 500);
    v_auth      text := left(btrim(coalesce(p_auth, '')), 500);
    v_label     text := left(btrim(coalesce(p_label, '')), 90);
    v_role      text := case when public.is_admin() then 'admin' else 'customer' end;
    v_uid       uuid := auth.uid();
    v_authority text;
    v_host      text;
    v_sudah_ada boolean;
    v_per_jam   integer;
    v_total     integer;
begin
    if v_uid is null then
        raise exception 'Masuk dulu untuk mengaktifkan notifikasi push.' using errcode = 'P0001';
    end if;

    if v_endpoint = '' or v_p256dh = '' or v_auth = '' then
        raise exception 'Data langganan push tidak lengkap.' using errcode = 'P0001';
    end if;

    if v_endpoint !~ '^https://[^[:space:]@\\]+$' then
        raise exception 'Alamat langganan push tidak valid.' using errcode = 'P0001';
    end if;

    v_authority := lower(substring(v_endpoint from '^https://([^/?#]+)'));
    v_host := split_part(v_authority, ':', 1);

    if not (
        v_host in ('fcm.googleapis.com', 'updates.push.services.mozilla.com', 'web.push.apple.com')
        or v_host ~ '^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)*\.notify\.windows\.com$'
    ) then
        raise exception 'Alamat langganan push bukan layanan push yang didukung.' using errcode = 'P0001';
    end if;

    select exists (
        select 1 from public.push_subscriptions where endpoint = v_endpoint
    ) into v_sudah_ada;

    if not v_sudah_ada then
        select count(*) into v_per_jam
          from public.push_subscriptions
         where user_id = v_uid
           and created_at > now() - interval '1 hour';
        if v_per_jam >= 5 then
            raise exception 'Terlalu banyak pendaftaran perangkat push dalam satu jam. Coba lagi nanti.' using errcode = 'P0001';
        end if;

        select count(*) into v_total
          from public.push_subscriptions
         where user_id = v_uid;
        if v_total >= 20 then
            raise exception 'Batas jumlah perangkat push untuk akun ini sudah tercapai.' using errcode = 'P0001';
        end if;
    end if;

    insert into public.push_subscriptions
        (endpoint, p256dh, auth, role, label, user_id, last_seen_at)
    values
        (v_endpoint, v_p256dh, v_auth, v_role, v_label, v_uid, now())
    on conflict (endpoint) do update
       set p256dh = excluded.p256dh,
           auth = excluded.auth,
           role = excluded.role,
           label = excluded.label,
           user_id = excluded.user_id,
           last_seen_at = now();
end;
$$;

revoke all on function public.register_push_subscription(text, text, text, text, text) from public, anon;
grant execute on function public.register_push_subscription(text, text, text, text, text) to authenticated, service_role;

-- 4. RPC hapus langganan: hanya user login dan hanya miliknya sendiri.
create or replace function public.unregister_push_subscription(p_endpoint text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
    v_uid uuid := auth.uid();
begin
    if v_uid is null then
        return;
    end if;

    delete from public.push_subscriptions
     where endpoint = btrim(coalesce(p_endpoint, ''))
       and user_id = v_uid;
end;
$$;

revoke all on function public.unregister_push_subscription(text) from public, anon;
grant execute on function public.unregister_push_subscription(text) to authenticated, service_role;

notify pgrst, 'reload schema';

select 'perbaikan-push-keamanan selesai.' as status;
