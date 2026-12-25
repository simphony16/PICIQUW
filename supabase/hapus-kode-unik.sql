-- ==================================================
-- HAPUS KODE UNIK: PEMBERSIHAN SISA
-- ==================================================
-- Cara pakai: Supabase Dashboard > SQL Editor > New query, tempel file ini, Run.
--
-- Semua langkah aman dijalankan berulang, termasuk kalau kolom unique_code
-- sudah tidak ada di tabel invoices.
--
-- SESUDAH FILE INI: jalankan supabase/setup.sql sekali. Fungsi checkout,
-- get_customer_invoice(), dan create_manual_invoice() masih menyebut kolom
-- unique_code versi lama, jadi harus dibuat ulang dari setup.sql.
-- ==================================================

drop trigger if exists trg_invoice_unique_code on public.invoices;
drop function if exists public.assign_invoice_unique_code();
drop index if exists public.invoices_unique_code_unpaid_idx;
alter table public.invoices drop constraint if exists invoices_unique_code_check;

-- Tagihan lama: kode unik dikeluarkan dari nominal, lalu kolomnya dibuang.
do $$
begin
    if exists (
        select 1 from information_schema.columns
         where table_schema = 'public' and table_name = 'invoices' and column_name = 'unique_code'
    ) then
        execute 'update public.invoices set amount = greatest(0, coalesce(amount, 0) - coalesce(unique_code, 0)), unique_code = 0 where coalesce(unique_code, 0) > 0';
        execute 'alter table public.invoices drop column unique_code';
    end if;
end;
$$;
