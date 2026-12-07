create table if not exists autopilot_guards (
  id text primary key,
  wallet_address text not null,
  mint text not null,
  symbol text not null,
  decimals integer not null,
  token_program_id text not null,
  user_input_ata text not null,
  approved_raw_amount text not null,
  parachute_pad text not null,
  status text not null,
  armed_at timestamptz not null default now(),
  usd_value double precision not null default 0,
  threshold integer not null default 55,
  holding_json text not null default '',
  signature text,
  solscan text,
  note text,
  demo boolean not null default false,
  drill_nonce text not null,
  approve_signature text
);

create index if not exists autopilot_guards_status_idx on autopilot_guards (status);
