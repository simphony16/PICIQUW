-- ==================================================
-- BEBAS DENDA UNTUK BARANG DITIMBUN DAN MASA PENITIPAN
-- ==================================================
-- Jalankan di Supabase Dashboard > SQL Editor > New query, lalu Run.
-- Aman dijalankan berulang. Jalankan setelah supabase/keamanan-kode-tagihan.sql.
--
-- Isi:
--   1. Trigger yang selalu mengosongkan denda untuk tagihan opsi Ditimbun.
--   2. Bersihkan denda lama pada tagihan Ditimbun.
--   3. get_customer_invoice() mengembalikan denda 0 untuk tagihan Ditimbun.
-- ==================================================

-- 1. Trigger: denda selalu 0 untuk opsi Ditimbun.
create or replace function public.reset_penalty_ditimbun()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
    if new.delivery_option = 'ditimbun' then
        new.late_days := 0;
        new.penalty_amount := 0;
    end if;
    return new;
end;
$$;

drop trigger if exists trg_reset_penalty_ditimbun on public.invoices;
create trigger trg_reset_penalty_ditimbun
    before insert or update on public.invoices
    for each row execute function public.reset_penalty_ditimbun();

-- 2. Bersihkan denda lama yang sempat tersimpan pada tagihan Ditimbun.
update public.invoices
   set late_days = 0,
       penalty_amount = 0
 where delivery_option = 'ditimbun'
   and (coalesce(late_days, 0) <> 0 or coalesce(penalty_amount, 0) <> 0);

-- 3. get_customer_invoice(): denda 0 untuk opsi Ditimbun.
create or replace function public.get_customer_invoice(p_code text, p_contact text default null)
returns table (
    invoice_code     text,
    customer_name    text,
    batch_info       text,
    amount           numeric,
    status           text,
    created_at       timestamptz,
    lunas_at         timestamptz,
    items_desc       text,
    admin_note       text,
    delivery_option  text,
    shopee_link      text,
    proof_url        text,
    proof_path       text,
    proof_note       text,
    tracking_number  text,
    paid_at          timestamptz,
    penalty_days     integer,
    penalty_amount   numeric,
    total_due        numeric,
    needs_contact    boolean,
    needs_login      boolean
)
language plpgsql
security definer
set search_path = ''
as $$
declare
    v_code          text := upper(btrim(coalesce(p_code, '')));
    v_contact       text := lower(btrim(coalesce(p_contact, '')));
    v_inv           public.invoices;
    v_now           timestamptz := clock_timestamp();
    v_grace         timestamptz;
    v_end           timestamptz;
    v_days          integer := 0;
    v_admin         boolean := public.is_admin();
    v_sensitive     boolean := false;
    v_need_login    boolean := false;
    v_need_contact  boolean := false;
begin
    if v_code = '' or length(v_code) > 64 then
        return;
    end if;

    perform public.check_lookup_throttle();

    select * into v_inv from public.invoices i where upper(btrim(i.invoice_code)) = v_code limit 1;

    if not found then
        insert into public.invoice_lookup_misses (client_key) values (public.request_client_key());
        delete from public.invoice_lookup_misses d where d.created_at < now() - interval '1 day';
        return;
    end if;

    if v_admin then
        v_sensitive := true;
    elsif v_inv.user_id is not null then
        if auth.uid() = v_inv.user_id then
            v_sensitive := true;
        else
            v_need_login := true;
        end if;
    elsif btrim(coalesce(v_inv.customer_contact, '')) <> ''
          and v_contact <> ''
          and v_contact = lower(btrim(v_inv.customer_contact)) then
        v_sensitive := true;
    else
        v_need_contact := true;
    end if;

    -- Barang ditimbun dan masa penitipan bebas denda.
    if v_inv.delivery_option = 'ditimbun' then
        v_days := 0;
    else
        v_grace := v_inv.created_at + interval '3 days';
        v_end := case when v_inv.status = 'Lunas' and v_inv.lunas_at is not null
                      then v_inv.lunas_at else v_now end;
        if v_end > v_grace then
            v_days := ceil(extract(epoch from (v_end - v_grace)) / 86400.0)::integer;
        end if;
        v_days := greatest(0, least(3650, v_days));
    end if;

    if v_sensitive and coalesce(v_inv.proof_path, '') <> '' then
        insert into public.proof_access (client_key, object_name, expires_at)
        values (public.request_client_key(), v_inv.proof_path, v_now + interval '2 hours');
        delete from public.proof_access a where a.expires_at < now() - interval '1 day';
    end if;

    invoice_code    := v_inv.invoice_code;
    customer_name   := v_inv.customer_name;
    batch_info      := v_inv.batch_info;
    amount          := v_inv.amount;
    status          := v_inv.status;
    created_at      := v_inv.created_at;
    lunas_at        := v_inv.lunas_at;
    items_desc      := v_inv.items_desc;
    admin_note      := case when v_sensitive then v_inv.admin_note else '' end;
    delivery_option := v_inv.delivery_option;
    shopee_link     := case when v_inv.status in ('Menunggu Verifikasi', 'Lunas')
                             and v_inv.delivery_option is distinct from 'ditimbun'
                            then v_inv.shopee_link else '' end;
    proof_url       := case when v_sensitive then v_inv.proof_url else null end;
    proof_path      := case when v_sensitive then v_inv.proof_path else null end;
    proof_note      := case when v_sensitive then v_inv.proof_note else null end;
    tracking_number := v_inv.tracking_number;
    paid_at         := v_inv.paid_at_server;
    penalty_days    := v_days;
    penalty_amount  := v_days * 2000;
    total_due       := greatest(0, round(coalesce(v_inv.amount, 0))) + (v_days * 2000);
    needs_contact   := v_need_contact;
    needs_login     := v_need_login;
    return next;
end;
$$;

revoke all on function public.get_customer_invoice(text, text) from public;
grant execute on function public.get_customer_invoice(text, text) to anon, authenticated;

notify pgrst, 'reload schema';

select 'bebas-denda-ditimbun selesai.' as status;
