-- ==================================================
-- PERBAIKAN OUTBOX EMAIL (ADMIN)
-- ==================================================
-- Jalankan di Supabase Dashboard > SQL Editor > New query, lalu Run.
-- Aman dijalankan berulang.
--
-- Admin boleh membaca email_outbox, termasuk yang berstatus failed, supaya
-- bisa mengecek dan mengirim ulang. Customer dan tamu tetap tidak bisa.
-- ==================================================

drop policy if exists "email_outbox_admin_baca" on public.email_outbox;
create policy "email_outbox_admin_baca" on public.email_outbox
    for select to authenticated
    using ((select public.is_admin()));

grant select on public.email_outbox to authenticated;
grant select, insert, update, delete on public.email_outbox to service_role;
grant usage, select on sequence public.email_outbox_id_seq to service_role;

select 'perbaikan-email-outbox selesai.' as status;
