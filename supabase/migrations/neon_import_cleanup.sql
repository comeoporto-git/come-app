-- The move from Neon is done and checked (every table matched Neon row for
-- row): drop the landing table, which held a second copy of the Google
-- tokens, and its loader. pre_neon_backup (the old May copies) stays for now.
drop function if exists public.neon_import_apply(text);
drop table if exists public.neon_import_rows;
