create table if not exists squadron_ejects (
  id text primary key,
  saved_usd double precision not null,
  signature text,
  created_at timestamptz not null default now()
);
