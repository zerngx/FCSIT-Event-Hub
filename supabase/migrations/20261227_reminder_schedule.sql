-- Runs the reminder function every 15 minutes inside the database (Supabase Cron).
create extension if not exists pg_cron;

select cron.schedule('event-reminders', '*/15 * * * *', 'select public.send_event_reminders()');
