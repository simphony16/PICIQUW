-- Cari tagihan lama tanpa akun: nama panggilan wajib, kontak opsional.
--
-- Jalankan sekali di Supabase -> SQL Editor (pilih project PICIQUW), lalu klik Run.
-- Aman dijalankan berulang: fungsinya diganti, bukan ditambah.
--
-- Kenapa nominal & status disembunyikan saat kontak kosong:
-- nama panggilan mudah ditebak, dan kode tagihan adalah kunci untuk membuka
-- tagihan. Tanpa pembatasan, siapa pun bisa mengetik nama umum dan langsung
-- melihat nominal pesanan orang lain. Dengan aturan ini, hasil nama-saja hanya
-- berisi kode + batch, dan detail baru terbuka setelah kodenya dipakai.
-- Percobaan salah tetap dibatasi 8 kali per 10 menit per IP.

drop function if exists public.find_guest_invoices(text, text);

create or replace function public.find_guest_invoices(p_name text, p_contact text default null)
returns table (
    invoice_code text,
    status       text,
    amount       numeric,
    created_at   timestamptz,
    batch_info   text
)
language plpgsql
security definer
set search_path = ''
as $$
declare
    v_name    text := lower(btrim(coalesce(p_name, '')));
    v_contact text := lower(btrim(coalesce(p_contact, '')));
    v_found   integer := 0;
begin
    if length(v_name) < 3 then
        raise exception 'Nama panggilan minimal 3 huruf.' using errcode = 'P0001';
    end if;

    perform public.check_lookup_throttle();

    return query
        select i.invoice_code,
               case when v_contact = '' then null::text else i.status end,
               case when v_contact = '' then null::numeric else i.amount end,
               i.created_at,
               i.batch_info
          from public.invoices i
         where lower(btrim(i.customer_name)) = v_name
           and (v_contact = '' or lower(btrim(i.customer_contact)) = v_contact)
         order by i.created_at desc
         limit 10;

    get diagnostics v_found = row_count;

    if v_found = 0 then
        insert into public.invoice_lookup_misses (client_key) values (public.request_client_key());
        delete from public.invoice_lookup_misses d where d.created_at < now() - interval '1 day';
    end if;
end;
$$;

revoke all on function public.find_guest_invoices(text, text) from public;
grant execute on function public.find_guest_invoices(text, text) to anon, authenticated;
