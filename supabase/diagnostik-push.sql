-- ==================================================
-- DIAGNOSTIK PUSH: STATUS KIRIM PER PERANGKAT & PUSH UJI
-- ==================================================
-- Jalankan setelah supabase/notifikasi-push-customer.sql,
-- supabase/fitur-operasional-desember.sql, dan
-- supabase/kesehatan-keamanan-admin.sql.
-- Supabase Dashboard > SQL Editor > New query, tempel file ini, Run.
-- Aman dijalankan berulang.
--
-- Isi:
--   1. Kolom status kirim terakhir pada push_subscriptions.
--   2. admin_push_perangkat(): daftar perangkat dan status kirim terakhir.
--   3. admin_test_push(): memasukkan satu push uji untuk perangkat admin.
-- ==================================================

alter table public.push_subscriptions add column if not exists last_status text not null default '';
alter table public.push_subscriptions add column if not exists last_error text not null default '';
alter table public.push_subscriptions add column if not exists last_sent_at timestamptz;

-- 1. Daftar perangkat push untuk Ops Center.
create or replace function public.admin_push_perangkat()
returns table (
    id           uuid,
    label        text,
    role         text,
    pemilik      text,
    last_seen_at timestamptz,
    last_status  text,
    last_sent_at timestamptz,
    last_error   text
)
language plpgsql
security definer
set search_path = ''
as $$
begin
    perform public.admin_require_module('security');

    return query
        select ps.id,
               ps.label,
               ps.role,
               coalesce(
                   nullif(btrim(p.full_name), ''),
                   nullif(btrim(p.email), ''),
                   'Akun tanpa nama'
               ) as pemilik,
               ps.last_seen_at,
               ps.last_status,
               ps.last_sent_at,
               ps.last_error
          from public.push_subscriptions ps
          left join public.profiles p on p.user_id = ps.user_id
         where ps.user_id is not null
         order by ps.last_seen_at desc nulls last, ps.created_at desc
         limit 100;
end;
$$;

revoke all on function public.admin_push_perangkat() from public, anon;
grant execute on function public.admin_push_perangkat() to authenticated;

-- 2. Push uji ke perangkat milik admin yang sedang masuk.
create or replace function public.admin_test_push()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
    v_uid     uuid := auth.uid();
    v_devices integer := 0;
    v_recent  integer := 0;
    v_id      bigint;
begin
    perform public.admin_require_module('security');

    if v_uid is null then
        raise exception 'Masuk ke akun PICIQUW dulu.' using errcode = 'P0001';
    end if;

    select count(*) into v_devices
      from public.push_subscriptions
     where user_id = v_uid;

    if v_devices = 0 then
        raise exception 'Akun ini belum punya perangkat push terdaftar. Buka Profil lalu aktifkan Notifikasi push di perangkat ini.'
            using errcode = 'P0001';
    end if;

    select count(*) into v_recent
      from public.push_outbox
     where user_id = v_uid
       and title = 'Push uji PICIQUW'
       and created_at > now() - interval '1 minute';

    if v_recent >= 3 then
        raise exception 'Tunggu sebentar sebelum mengirim push uji lagi.' using errcode = 'P0001';
    end if;

    insert into public.push_outbox (user_id, title, body, url)
    values (
        v_uid,
        'Push uji PICIQUW',
        'Push uji dari Ops Center. Notifikasi perangkat ini aktif.',
        '/profil'
    )
    returning id into v_id;

    return jsonb_build_object('outbox_id', v_id, 'devices', v_devices);
end;
$$;

revoke all on function public.admin_test_push() from public, anon;
grant execute on function public.admin_test_push() to authenticated;

notify pgrst, 'reload schema';

select 'diagnostik-push selesai.' as status;
