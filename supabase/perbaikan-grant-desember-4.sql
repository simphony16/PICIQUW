-- Perbaikan grant untuk fitur Desember 4.
-- Jalankan sekali di Supabase SQL Editor setelah fitur-desember-4.sql.
-- Tanpa ini, service_role (API analitik, log AI, email) dan insert catatan
-- customer oleh admin akan ditolak karena sequence/table grant belum ada.

grant select, insert, update, delete on public.support_tickets to service_role;
grant select, insert on public.ai_question_logs to service_role;
grant select, insert, update, delete on public.customer_notes to service_role;
grant select, insert, update, delete on public.customer_tags to service_role;
grant select, insert, update, delete on public.analytics_events to service_role;
grant select, insert, update, delete on public.email_outbox to service_role;

grant usage, select on sequence public.ai_question_logs_id_seq to service_role;
grant usage, select on sequence public.analytics_events_id_seq to service_role;
grant usage, select on sequence public.customer_notes_id_seq to service_role, authenticated;
grant usage, select on sequence public.email_outbox_id_seq to service_role;

select 'perbaikan-grant-desember-4 selesai.' as status;
