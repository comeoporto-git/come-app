-- Moves the tables the app kept in Neon (DATABASE_URL) into Supabase with
-- Neon's exact structure, so the code (ON CONFLICT targets, uuid ids…) works
-- unchanged once DATABASE_URL points here.
--
-- 1. The 9 old Supabase copies (a stale May snapshot, unused by the app) are
--    kept in schema pre_neon_backup first.
-- 2. All 12 tables are recreated as in Neon, empty, RLS on (the app connects
--    as the owner; nothing reads them through the public API).
-- 3. neon_import_apply(run_id) fills them from neon_import_rows in one
--    transaction and checks every row count against Neon's report; any
--    mismatch rolls the whole thing back.

create schema if not exists pre_neon_backup;
revoke all on schema pre_neon_backup from anon, authenticated;

do $$
declare t text;
begin
  foreach t in array array['users','accounts','sessions','verification_token','bank_transactions',
                           'enablebanking_sessions','sync_logs','ai_corrections','supplier_mappings'] loop
    if to_regclass('public.' || t) is not null and to_regclass('pre_neon_backup.' || t) is null then
      execute format('create table pre_neon_backup.%I as table public.%I', t, t);
    end if;
  end loop;
end $$;

drop table if exists public.accounts, public.sessions, public.users, public.verification_token,
  public.bank_transaction_comments, public.bank_transactions, public.enablebanking_sessions,
  public.sync_logs, public.ai_corrections, public.supplier_mappings, public.plaid_items,
  public.role_permissions;

create table public.users (
  id serial primary key,
  name varchar(255),
  email varchar(255) unique,
  "emailVerified" timestamptz,
  image text
);

create table public.accounts (
  id serial primary key,
  "userId" integer not null references public.users(id) on delete cascade,
  type varchar(255) not null,
  provider varchar(255) not null,
  "providerAccountId" varchar(255) not null,
  refresh_token text,
  access_token text,
  expires_at bigint,
  id_token text,
  scope text,
  session_state text,
  token_type text
);

create table public.sessions (
  id serial primary key,
  "userId" integer not null references public.users(id) on delete cascade,
  expires timestamptz not null,
  "sessionToken" varchar(255) not null unique
);

create table public.verification_token (
  identifier text not null,
  expires timestamptz not null,
  token text not null,
  primary key (identifier, token)
);

create table public.bank_transactions (
  id serial primary key,
  transaction_id text not null unique,
  account_uid text not null,
  institution_name text not null,
  amount numeric(12,2) not null,
  currency text not null default 'EUR',
  credit_debit text not null,
  transaction_date date not null,
  booking_date date,
  merchant_name text,
  remittance_info text,
  raw jsonb,
  created_at timestamptz not null default now()
);
create index bank_transactions_date_idx on public.bank_transactions (transaction_date desc);

create table public.bank_transaction_comments (
  id serial primary key,
  transaction_id text not null references public.bank_transactions(transaction_id) on delete cascade,
  author_email text not null,
  author_name text,
  body text not null,
  created_at timestamptz not null default now()
);
create index bank_transaction_comments_txn_idx on public.bank_transaction_comments (transaction_id, created_at);

create table public.enablebanking_sessions (
  id serial primary key,
  session_id text not null unique,
  institution_name text not null,
  account_ids text not null default '[]',
  valid_until timestamptz,
  last_fetched_at timestamptz,
  created_at timestamptz default now()
);

create table public.sync_logs (
  id serial primary key,
  ran_at timestamptz not null default now(),
  trigger text not null,
  fetched integer not null default 0,
  matched integer not null default 0,
  unmatched integer not null default 0,
  flagged integer not null default 0,
  errors jsonb not null default '[]'::jsonb,
  fatal_error text
);

create table public.plaid_items (
  id uuid primary key default gen_random_uuid(),
  access_token text not null,
  item_id text not null unique,
  institution_name text not null default 'Crédito Agrícola',
  cursor text,
  created_at timestamptz not null default now()
);

create table public.role_permissions (
  id serial primary key,
  feature_key text not null,
  role text not null,
  enabled boolean not null default true,
  updated_at timestamptz not null default now(),
  unique (feature_key, role)
);

create table public.supplier_mappings (
  id uuid primary key default gen_random_uuid(),
  receipt_text text not null,
  correct_name text not null,
  confirmed_count integer not null default 1,
  created_at timestamptz not null default now(),
  unique (receipt_text, correct_name)
);
create index supplier_mappings_count_idx on public.supplier_mappings (confirmed_count desc);

-- image_url keeps only links; the receipt photos that Neon held inline stay
-- in Neon, identified here by image_md5 / image_len.
create table public.ai_corrections (
  id uuid primary key default gen_random_uuid(),
  image_url text not null,
  ai_extracted jsonb not null,
  human_corrected jsonb not null,
  created_at timestamptz not null default now(),
  image_md5 text,
  image_len integer
);
create index ai_corrections_created_at_idx on public.ai_corrections (created_at desc);

do $$
declare t text;
begin
  foreach t in array array['users','accounts','sessions','verification_token','bank_transactions',
                           'bank_transaction_comments','enablebanking_sessions','sync_logs','plaid_items',
                           'role_permissions','supplier_mappings','ai_corrections'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
  end loop;
end $$;

create or replace function public.neon_import_apply(p_run_id text)
returns jsonb
language plpgsql
set search_path = public
as $$
declare
  t text;
  expected int;
  got int;
  report jsonb;
  neon_last bigint;
  max_id bigint;
  result jsonb := '{}'::jsonb;
  tables text[] := array['users','accounts','sessions','verification_token','bank_transactions',
                         'bank_transaction_comments','enablebanking_sessions','sync_logs','plaid_items',
                         'role_permissions','supplier_mappings'];
begin
  select row_text::jsonb into report from neon_import_rows where run_id = p_run_id and table_name = '__done__';
  if report is null then
    raise exception 'Run % is missing or incomplete', p_run_id;
  end if;

  truncate public.accounts, public.sessions, public.users, public.verification_token,
    public.bank_transaction_comments, public.bank_transactions, public.enablebanking_sessions,
    public.sync_logs, public.plaid_items, public.role_permissions, public.supplier_mappings,
    public.ai_corrections;

  foreach t in array tables loop
    execute format(
      'insert into public.%1$I select (jsonb_populate_record(null::public.%1$I, row_text::jsonb)).*
         from neon_import_rows where run_id = $1 and table_name = %2$L', t, t)
      using p_run_id;
  end loop;

  -- Rows exported with the photo already replaced by its md5 ('ai_corrections'
  -- in new runs, 'ai_corrections_slim' for the first run).
  insert into public.ai_corrections (id, image_url, ai_extracted, human_corrected, created_at, image_md5, image_len)
  select (j->>'id')::uuid, coalesce(j->>'image_url', ''), j->'ai_extracted', j->'human_corrected',
         (j->>'created_at')::timestamptz, j->>'image_md5', (j->>'image_len')::int
  from (select row_text::jsonb j from neon_import_rows
        where run_id = p_run_id and table_name in ('ai_corrections', 'ai_corrections_slim')) s;

  foreach t in array tables || array['ai_corrections'] loop
    expected := (report -> t ->> 'rows')::int;
    execute format('select count(*) from public.%I', t) into got;
    if expected is distinct from got then
      raise exception 'Table %: Neon had % rows, Supabase got %', t, expected, got;
    end if;
    result := result || jsonb_build_object(t, got);
  end loop;

  -- Continue each id sequence exactly where Neon was (never below the highest id).
  foreach t in array array['users','accounts','sessions','bank_transactions','bank_transaction_comments',
                           'enablebanking_sessions','sync_logs','role_permissions'] loop
    select (q->>'last_value')::bigint into neon_last
      from neon_import_rows r, jsonb_array_elements(r.row_text::jsonb -> 'sequences') q
      where r.run_id = p_run_id and r.table_name = '__schema__' and q->>'sequencename' = t || '_id_seq';
    execute format('select max(id) from public.%I', t) into max_id;
    perform setval(pg_get_serial_sequence('public.' || t, 'id'),
                   greatest(coalesce(neon_last, 0), coalesce(max_id, 0), 1),
                   neon_last is not null or max_id is not null);
  end loop;

  return result;
end $$;

revoke all on function public.neon_import_apply(text) from public, anon, authenticated;
