-- Temporary landing table for the one-off copy of the old Neon database
-- (/api/admin/neon-export). Each Neon row is kept verbatim as JSON text, so
-- nothing is lost or converted on the way; it is merged into the real tables
-- afterwards with SQL, and this table is dropped once the move is done.
--
-- Holds OAuth tokens: RLS on with no policies, so only the service role can
-- read or write it.
create table if not exists public.neon_import_rows (
  id          bigserial primary key,
  run_id      text not null,
  table_name  text not null,
  row_text    text not null,
  created_at  timestamptz not null default now()
);

create index if not exists neon_import_rows_run_table_idx
  on public.neon_import_rows (run_id, table_name);

alter table public.neon_import_rows enable row level security;
revoke all on public.neon_import_rows from anon, authenticated;
