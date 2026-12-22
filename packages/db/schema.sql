-- Kastrel schema, Postgres 16.
-- Money is numeric, never float. On-chain amounts are base units in numeric(78,0).
-- Ledger and journal tables are append-only: a correction is a new row.

create extension if not exists citext;
create extension if not exists pgcrypto;

create function forbid_change() returns trigger language plpgsql as $$
begin
  raise exception '% is append-only', tg_table_name;
end $$;

-- ───────────────────────── identity ─────────────────────────

create table accounts (
  id             uuid primary key default gen_random_uuid(),
  owner_address  text not null unique check (owner_address = lower(owner_address)),  -- the user's own wallet, signs in with SIWE
  referral_code  text not null unique,
  locale         text not null default 'en',
  status         text not null default 'active' check (status in ('active', 'restricted', 'banned')),
  created_at     timestamptz not null default now()
);

create table passkeys (
  id             uuid primary key default gen_random_uuid(),
  account_id     uuid not null references accounts,
  credential_id  text not null unique,
  public_key     bytea not null,
  sign_count     bigint not null default 0,
  created_at     timestamptz not null default now()
);

-- ───────────────────────── custody ─────────────────────────

-- One KastrelWallet contract per account (packages/chain). The user's own key owns it; the agent's
-- signer may be its operator, swap-only inside caps the owner sets. We hold no key that can move
-- funds out of it.
create table wallets (
  account_id     uuid primary key references accounts,
  chain_id       int not null,                    -- 99901 Elysium mainnet
  address        text not null unique check (address = lower(address)),  -- CREATE2 from the factory, salted by the owner
  owner_address  text not null check (owner_address = lower(owner_address)),  -- the sign-in wallet, accounts.owner_address
  operator       text,                            -- the agent's signer while the owner allows it
  deploy_tx      text,
  caught_up      boolean not null default false,  -- what happened in it before we knew it has been read
  created_at     timestamptz not null default now()
);

-- What the indexer read from the chain: deposits in, the owner's withdrawals out, swaps inside the
-- wallet (two rows, one per leg). Each row also posts one ledger row in the same transaction.
create table chain_entries (
  key           text primary key,                 -- chain:tx:log, plus :sold or :bought for a swap leg
  account_id    uuid not null references accounts,
  kind          text not null check (kind in ('deposit', 'withdrawal', 'swap')),
  token         text not null,
  amount        numeric(78, 0) not null check (amount <> 0),  -- signed base units, positive into the wallet
  usd_value     numeric(38, 8) not null,          -- signed, at the price when read (TWAP for KASTR)
  counterparty  text not null,                    -- sender of a deposit, recipient of a withdrawal, caller of a swap
  block_number  bigint not null,
  log_index     int not null,
  block_hash    text not null,
  status        text not null default 'posted' check (status in ('posted', 'reorged')),
  times         int not null default 1,           -- goes up when a replaced block brings the entry back; key#times is then its ledger ref
  seen_at       timestamptz not null default now()
);
create index chain_entries_recent on chain_entries (block_number) where status = 'posted';

-- The season's deposit rule follows the money entry by entry (heldDepositUsd in apps/worker/src/store.ts).
-- It is no sum over this table: a sum would still count HYPE that left through a swap in someone's own pool.

-- Owner actions the platform submits for the user (KastrelWallet.relay), so a user with no HYPE for
-- gas can still withdraw or change settings. The owner's signature is the authority: we can delay
-- one, never alter it. In the factory of 2026-12-22 a direct call does not cancel a waiting signature,
-- so no relayer may run on it; the next version of the wallet cancels them all.
create table relays (
  id          uuid primary key default gen_random_uuid(),
  account_id  uuid not null references accounts,
  wallet      text not null,
  nonce       numeric(78, 0) not null,
  call_data   text not null,
  deadline    timestamptz not null,
  signature   text not null,
  status      text not null default 'queued' check (status in ('queued', 'sent', 'confirmed', 'failed', 'expired')),
  tx_hash     text,
  error       text,
  created_at  timestamptz not null default now()
);
-- the wallet's nonce does not move when a relay fails, so only the live ones must be unique
create unique index relays_live on relays (wallet, nonce) where status in ('queued', 'sent', 'confirmed');

-- Every balance change, on-chain or paper. Balances are sums, never stored.
create table ledger_entries (
  id          bigint generated always as identity primary key,
  account_id  uuid not null references accounts,
  asset       text not null,                      -- KASTR, HYPE, USDC on chain; USD is the paper trading balance
  amount      numeric(38, 18) not null,           -- signed
  kind        text not null check (kind in (
                'deposit', 'withdrawal', 'swap', 'season_grant',
                'trade_margin', 'trade_payout', 'trade_fee', 'funding', 'reward_claim', 'adjustment')),
  ref_type    text not null,
  ref_id      text not null,
  created_at  timestamptz not null default now(),
  unique (account_id, asset, kind, ref_type, ref_id)  -- posting twice is a no-op
);
create trigger ledger_append_only before update or delete on ledger_entries
  for each row execute function forbid_change();
create view balances as
  select account_id, asset, sum(amount) as amount from ledger_entries group by account_id, asset;

-- ───────────────────────── paper trading ─────────────────────────

create table markets (
  id                text primary key,             -- BTC-PERP, KASTR-PERP
  base              text not null,
  price_source      text not null check (price_source in ('hyperliquid', 'pool')),
  max_leverage      int not null,
  min_notional      numeric not null,
  taker_fee         numeric not null,
  degen_from        int not null,
  degen_profit_fee  numeric not null,
  min_hold_ms       int not null,
  tiers             jsonb not null,               -- [{maxLeverage, maxNotional}]
  active            boolean not null default true
);

-- Kept for the whole season so any fill or liquidation can be replayed and checked.
create table marks (
  market_id  text not null references markets,
  at         timestamptz not null,
  mark       numeric not null,
  index      numeric not null,
  spot       numeric not null,
  primary key (market_id, at)
);

create table seasons (
  id                serial primary key,
  name              text not null,
  starts_at         timestamptz not null,
  ends_at           timestamptz not null,
  -- defaults mirror DEFAULT_RULES in packages/campaign/src/rules.ts
  starting_balance  numeric not null default 100000,     -- paper USD, the same for everyone, no refills
  min_deposit_usd   numeric not null default 100,
  min_volume_usd    numeric not null default 10000000,
  min_eligible_trades int not null default 5,
  max_drawdown      numeric not null default 0.3 check (max_drawdown > 0 and max_drawdown < 1),
  max_daily_loss    numeric not null default 0.1 check (max_daily_loss > 0 and max_daily_loss < 1),
  -- share of total KASTR supply in basis points; all seasons together stay within 200 (checked in code)
  pool_supply_bps   int not null check (pool_supply_bps > 0 and pool_supply_bps <= 200),
  pool_amount       numeric(78, 0),               -- KASTR base units, fixed from supply when scoring starts
  weights           jsonb not null,
  status            text not null default 'upcoming'
                    check (status in ('upcoming', 'live', 'scoring', 'published', 'claimable', 'closed')),
  snapshot_at       timestamptz,
  merkle_root       text,
  vesting           jsonb,                        -- {cliffDays, linearDays, unlockedAtClaim}
  check (ends_at > starts_at)
);

-- Joining is explicit. To qualify an entry also needs $100 deposited and the minimum volume.
-- Out is final for the season: a loss line crossed live, or a conduct finding after review.
create table season_entries (
  account_id  uuid not null references accounts,
  season_id   int not null references seasons,
  joined_at   timestamptz not null default now(),
  out_at      timestamptz,
  out_reason  text check (out_reason in (
                'max_drawdown', 'daily_loss', 'multi_account', 'wash_trading', 'collusion', 'exploit', 'automation_abuse')),
  peak_equity numeric,                             -- live loss-line state, see watchRisk
  day_open    numeric,
  primary key (account_id, season_id),
  check ((out_at is null) = (out_reason is null))
);

create table positions (
  id              uuid primary key default gen_random_uuid(),
  account_id      uuid not null references accounts,
  season_id       int not null references seasons,
  market_id       text not null references markets,
  side            text not null check (side in ('long', 'short')),
  qty             numeric not null check (qty > 0),
  entry           numeric not null,
  margin          numeric not null,
  leverage        numeric not null,
  degen           boolean not null,
  opened_by       text not null check (opened_by in ('user', 'agent')),
  approved        boolean not null default false,  -- agent trade the user tapped through
  kol_mirror_of   uuid references positions,
  take_profit     numeric,
  stop_loss       numeric,
  opened_at       timestamptz not null,
  closed_at       timestamptz,
  exit            numeric,
  close_reason    text check (close_reason in ('user', 'agent', 'take_profit', 'stop_loss', 'liquidation')),
  gross_pnl       numeric,
  fees            numeric not null default 0,
  funding         numeric not null default 0,
  payout          numeric,
  forfeited       boolean not null default false,
  part_of         uuid references positions,       -- a partial close is a row of its own; all parts of one position are one trade
  scoring_eligible boolean,
  mfe             numeric not null default 0,      -- best unrealized pnl while open
  mae             numeric not null default 0       -- worst unrealized pnl while open
);
create index positions_history on positions (account_id, opened_at desc);
create index positions_open on positions (market_id) where closed_at is null;

create table orders (
  id             uuid primary key default gen_random_uuid(),
  account_id     uuid not null references accounts,
  season_id      int not null references seasons,
  market_id      text not null references markets,
  side           text not null check (side in ('long', 'short')),
  kind           text not null check (kind in ('limit', 'stop')),
  trigger        numeric not null,
  margin         numeric not null,
  leverage       numeric not null,
  take_profit    numeric,
  stop_loss      numeric,
  reduce_only    boolean not null default false,
  placed_by      text not null check (placed_by in ('user', 'agent')),
  status         text not null default 'open' check (status in ('open', 'triggered', 'cancelled', 'rejected')),
  reject_reason  text,
  placed_at      timestamptz not null default now(),
  done_at        timestamptz
);
create index orders_open on orders (market_id, trigger) where status = 'open';

create table fills (
  id           bigint generated always as identity primary key,
  position_id  uuid not null references positions,
  order_id     uuid references orders,
  action       text not null check (action in ('open', 'close', 'partial_close', 'liquidation')),
  price        numeric not null,
  qty          numeric not null,
  fee          numeric not null,
  mark         numeric not null,
  spot         numeric not null,
  impact_bps   numeric not null,                   -- slippage from walking the book
  at           timestamptz not null
);
create trigger fills_append_only before update or delete on fills for each row execute function forbid_change();

create table position_events (
  id           bigint generated always as identity primary key,
  position_id  uuid not null references positions,
  kind         text not null check (kind in ('opened', 'tp_set', 'sl_set', 'partial_close', 'closed', 'liquidated', 'funding')),
  actor        text not null check (actor in ('user', 'agent', 'engine')),
  detail       jsonb not null default '{}',
  at           timestamptz not null default now()
);
create index position_events_by_position on position_events (position_id, at);

create table funding_payments (
  id           bigint generated always as identity primary key,
  position_id  uuid not null references positions,
  rate         numeric not null,
  amount       numeric not null,                   -- positive = paid
  mark         numeric not null,
  at           timestamptz not null
);

-- ───────────────────────── history and sharing ─────────────────────────

create table share_cards (
  slug          text primary key,                  -- short random id in the URL
  position_id   uuid not null references positions,
  account_id    uuid not null references accounts,
  show_size     boolean not null default false,    -- ROE only unless the user opts in
  show_handle   boolean not null default true,
  image_key     text,                              -- rendered OG image in blob storage
  views         int not null default 0,
  created_at    timestamptz not null default now()
);

-- ───────────────────────── campaign ─────────────────────────

create table season_stats_daily (
  season_id         int not null references seasons,
  account_id        uuid not null references accounts,
  day               date not null,
  eligible_trades   int not null default 0,
  volume_usd        numeric not null default 0,   -- notional of eligible trades, opens and closes
  trades_with_stop  int not null default 0,
  violations        int not null default 0,
  realized_pnl      numeric not null default 0,
  equity_close      numeric not null,
  max_drawdown      numeric not null default 0,
  primary key (season_id, account_id, day)
);

create table season_scores (
  season_id        int not null references seasons,
  account_id       uuid not null references accounts,
  consistency      numeric not null,
  risk_adjusted    numeric not null,
  discipline       numeric not null,
  base_score       numeric not null,
  referral_bonus   numeric not null default 0,
  final_score      numeric not null,
  allocation       numeric(78, 0) not null default 0,
  -- published with the results; entry gaps (not_joined, deposit_below_min, volume_below_min,
  -- too_few_trades) or the season_entries.out_reason
  excluded_reason  text,
  primary key (season_id, account_id)
);

create table claims (
  season_id    int not null references seasons,
  account_id   uuid not null references accounts,
  amount       numeric(78, 0) not null,
  proof        jsonb not null,
  claimed      numeric(78, 0) not null default 0,
  last_tx      text,
  primary key (season_id, account_id)
);

-- First touch, before the first trade, permanent.
create table referrals (
  referee_id   uuid primary key references accounts,
  referrer_id  uuid not null references accounts,
  code_used    text not null,
  bound_at     timestamptz not null default now(),
  check (referee_id <> referrer_id)
);
create index referrals_by_referrer on referrals (referrer_id);

create table referral_rewards (
  season_id      int not null references seasons,
  referee_id     uuid not null references accounts,
  referrer_id    uuid not null references accounts,
  qualified      boolean not null,
  referee_score  numeric not null,
  bonus          numeric not null,
  capped         boolean not null default false,
  primary key (season_id, referee_id)
);

-- ───────────────────────── anti-bot ─────────────────────────

-- Hashes only. Used to join accounts into clusters, never shown to anyone.
create table account_signals (
  account_id  uuid not null references accounts,
  kind        text not null check (kind in ('device', 'funding_wallet', 'withdraw_address', 'ip_block')),
  value_hash  text not null,
  first_seen  timestamptz not null default now(),
  last_seen   timestamptz not null default now(),
  primary key (account_id, kind, value_hash)
);
create index account_signals_by_value on account_signals (kind, value_hash);

create table risk_flags (
  id           bigint generated always as identity primary key,
  account_id   uuid not null references accounts,
  season_id    int references seasons,
  kind         text not null check (kind in ('rate_limit', 'churn', 'mirrored_pair', 'cluster', 'quote_abuse', 'manual')),
  severity     smallint not null check (severity between 1 and 3),
  detail       jsonb not null,
  created_at   timestamptz not null default now(),
  resolved_at  timestamptz,
  resolved_by  text,
  resolution   text check (resolution in ('cleared', 'excluded', 'banned'))
);

-- ───────────────────────── economic calendar ─────────────────────────

-- Macro releases for chart markers, the agent and the event guard. The weekly feed rewrites its
-- week on every poll; actual values are filled later, from the feed or from FRED.
create table econ_events (
  id             text primary key,                -- ff:USD:core-ppi-m-m:<unix seconds>
  at             timestamptz not null,
  country        text not null,                   -- USD, EUR, ... or All
  title          text not null,
  kind           text not null,                   -- cpi, ppi, pmi, jobs, rate, ... (classify in packages/market)
  impact         text not null check (impact in ('high', 'medium', 'low', 'holiday')),
  forecast       text,
  previous       text,
  actual         text,
  actual_source  text check (actual_source in ('forexfactory', 'fred')),
  source         text not null check (source in ('forexfactory', 'fred')),
  updated_at     timestamptz not null default now()
);
create index econ_events_at on econ_events (at);

-- ───────────────────────── KOL tracker ─────────────────────────

-- Read-only X link. The access token is used once to read the profile and then dropped.
create table social_links (
  account_id    uuid primary key references accounts,
  provider      text not null default 'x' check (provider = 'x'),
  x_user_id     text not null unique,
  handle        citext not null unique,
  display_name  text not null,
  avatar_url    text,
  followers     int,
  linked_at     timestamptz not null default now(),
  refreshed_at  timestamptz not null default now()
);

create table kol_profiles (
  account_id  uuid primary key references accounts,
  visibility  text not null default 'delayed' check (visibility in ('live', 'delayed', 'closed_only', 'private')),
  listed      boolean not null default false,       -- shown on the public board
  bio         text check (length(bio) <= 160),
  created_at  timestamptz not null default now()
);

create table follows (
  follower_id  uuid not null references accounts,
  kol_id       uuid not null references accounts,
  alerts       boolean not null default true,
  mirror       text not null default 'off' check (mirror in ('off', 'propose', 'auto')),  -- auto needs agent level 3
  size_ratio   numeric not null default 1,
  max_margin   numeric not null default 100,
  max_leverage numeric not null default 20,
  created_at   timestamptz not null default now(),
  primary key (follower_id, kol_id),
  check (follower_id <> kol_id)
);
create index follows_by_kol on follows (kol_id);

-- ───────────────────────── agent ─────────────────────────

create table agent_limits (
  account_id            uuid primary key references accounts,
  level                 smallint not null default 2 check (level between 0 and 3),
  kill_switch           boolean not null default false,
  markets               text[] not null,
  max_leverage          numeric not null default 20,
  max_margin_per_trade  numeric not null default 500,
  max_open_positions    int not null default 3,
  daily_loss_stop       numeric not null default 1000,
  min_confidence        numeric not null default 0.7 check (min_confidence between 0 and 1),
  updated_at            timestamptz not null default now()
);

create table agent_sessions (
  id                 uuid primary key default gen_random_uuid(),
  account_id         uuid not null references accounts,
  messages           jsonb not null default '[]',
  order_ids          text[] not null default '{}',
  done               jsonb not null default '{}',
  pending            jsonb not null default '[]',
  input_tokens       bigint not null default 0,
  output_tokens      bigint not null default 0,
  cache_read_tokens  bigint not null default 0,
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now()
);
create index agent_sessions_by_account on agent_sessions (account_id, updated_at desc);

-- Every tool call the agent made and what policy decided, shown to the user in the Journal tab.
create table agent_journal (
  id          bigint generated always as identity primary key,
  session_id  uuid not null references agent_sessions,
  account_id  uuid not null references accounts,
  tool        text not null,
  input       jsonb not null,
  decision    text not null check (decision in ('allow', 'ask', 'deny', 'invalid', 'approved', 'declined')),
  reason      text,
  result      jsonb,
  at          timestamptz not null default now()
);
create index agent_journal_by_account on agent_journal (account_id, at desc);
create trigger agent_journal_append_only before update or delete on agent_journal
  for each row execute function forbid_change();

create table alerts (
  id            uuid primary key default gen_random_uuid(),
  account_id    uuid not null references accounts,
  market_id     text not null references markets,
  price         numeric not null,
  direction     text not null check (direction in ('above', 'below')),
  note          text check (length(note) <= 140),
  created_by    text not null check (created_by in ('user', 'agent')),
  created_at    timestamptz not null default now(),
  triggered_at  timestamptz
);
create index alerts_live on alerts (market_id, price) where triggered_at is null;

-- ───────────────────────── notifications and admin ─────────────────────────

create table notification_channels (
  account_id  uuid not null references accounts,
  channel     text not null check (channel in ('telegram', 'webpush')),
  target      text not null,                       -- telegram chat id or push subscription json
  created_at  timestamptz not null default now(),
  primary key (account_id, channel)
);

create table notifications (
  id          bigint generated always as identity primary key,
  account_id  uuid not null references accounts,
  kind        text not null,                       -- fill, liquidation_near, liquidated, alert, approval, kol_trade, deposit, withdrawal
  payload     jsonb not null,
  created_at  timestamptz not null default now(),
  read_at     timestamptz
);
create index notifications_unread on notifications (account_id, created_at desc) where read_at is null;

create table admin_actions (
  id      bigint generated always as identity primary key,
  admin   text not null,
  action  text not null,
  target  text not null,
  detail  jsonb not null default '{}',
  at      timestamptz not null default now()
);
create trigger admin_actions_append_only before update or delete on admin_actions
  for each row execute function forbid_change();
