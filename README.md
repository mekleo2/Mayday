# Mayday — 24/7 Non-Custodial Rug Protection & Emergency Exit Agent for Solana

![Mayday](public/og.png)

| | |
|---|---|
| Live App | [https://mayday-one-iota.vercel.app](https://mayday-one-iota.vercel.app) |
| Demo Video (1:52) | [https://youtu.be/Hfr7QRmyR6k](https://youtu.be/Hfr7QRmyR6k) |
| Repository | [https://github.com/mekleo2/Mayday](https://github.com/mekleo2/Mayday) |
| Remote MCP Endpoint | [https://mayday-one-iota.vercel.app/api/mcp](https://mayday-one-iota.vercel.app/api/mcp) |
| Solana Actions Spec | [https://mayday-one-iota.vercel.app/actions.json](https://mayday-one-iota.vercel.app/actions.json) |

Mayday was built from scratch during the December 1–15, 2026 Long Tail: a CoinGecko API Hackathon on Solana.

Mayday watches a Solana wallet, scores every holding, and can exit a delegated balance into a verified safe haven without ever taking custody of the keys.

| ![Live cockpit](docs/cockpit.jpg) | ![Claude MCP scan](docs/claude-mcp.jpg) |
|---|---|
| Live risk cockpit | Claude MCP wallet scan |

| ![Approve handoff](docs/approve-handoff.png) | ![Rescue Blink](docs/rescue-blink.png) |
|---|---|
| 15-minute `/approve` handoff | Solana Rescue Blink |

## What Mayday Does

### Full-Wallet Live Risk Scanner

Scans every SPL and Token-2022 holding via the CoinGecko On-Chain API. The cockpit scores the top 20 first, then background batches of 20, with click-to-prioritize, search, and `Hide dust (< $0.01)`.

The transparent 5-factor score (0–100):

| Factor | Weight |
|---|---|
| Liquidity change | 35% |
| Buy/sell pressure | 25% |
| Volume vs. price | 15% |
| Liquidity vs. value | 15% |
| Security & holders | 10% |

Each token also gets about two hours of 5-minute OHLCV candles. The exit threshold is auto-calibrated from that wallet's on-chain trade history.

### Non-Custodial 24/7 Auto-Protect

Native SPL Token and Token-2022 `ApproveChecked` delegation, for one mint or Protect all (up to 8 mints in one signature). The approved amount is the mint's BigInt-exact balance. Tokens stay in the user's wallet. Mayday never receives a private key. Protection can be revoked on-chain at any time.

#### When an Armed Token Sells

Numbers below are the live checks in [`src/lib/seat/tape.ts`](src/lib/seat/tape.ts) and [`src/routes/api/autopilot/tick.ts`](src/routes/api/autopilot/tick.ts).

- **Cadence.** Each cron minute runs 6 passes (`LOOP_ITERS = 6`), about 10s apart (`LOOP_GAP_MS = 10_000`, stop by 55s). A pass reads up to 8 `ARMED` guards and stores `exit`, `high` (`highExitUsd`), `liq` (`armLiquidityUsd` / `prevLiquidityUsd`), and `streak` (`badQuoteStreak`).
- **`FAST_DUMP` (this tick).** Exit is at least 45% under the peak, or at least 35% under the previous quote, or at least 25% under the previous quote while liquidity also fell at least 10%.
- **`LIQUIDITY_CLIFF` (this tick).** Liquidity is at least 35% under the reserve at arm, or at least 25% under the previous tick. A confirmed `reserve_in_usd` of `0` is a 100% drop and fires when the armed or previous reserve was above 0.
- **`SCORE_BLEED` (this tick).** Structural score is at least the locked line (`threshold`: base `70`, clamped to 20–100 when armed) and liquidity is at least $1,000 and `badQuoteStreak` is 0.
- **`TRAILING_STOP` (2 ticks).** Drawdown from the peak is at least the locked band and under 45%. The band is 35% when the line is at least 70, 18% when it is at most 39, linear between those, then clamped to 15–38. Liquidity under $100,000 or a top holder above 30% subtracts 5 points (8 if both), with a floor of 12%. A missing band uses 30%. The first tick only marks the dip; the next tick sells.
- **Holds.** The first priced quote only records the baseline. Two dead quotes (`no_route`, or an exit under $0.05 or under 2% of the armed exit while liquidity is under $1,000) set `POOL_GONE` and do not swap. A missing or non-finite `reserve_in_usd`, an empty pool list, HTTP `429`, or a timeout holds the tick.
- **After a fire.** Jupiter Swap V2 sells the delegated raw balance into `USDC`, `GLDx`, `SPYx`, or `NVDAx` (RTSE, then one 800 bps retry on a fast dump, a cliff, or slippage `0x1771` / `6001`). Success sets the guard to `EXECUTED`. A failed send stays `ARMED` and counts a retry; the third failure sets `RETRY_EXHAUSTED` and leaves the tokens in the wallet.

### Safe-Haven Exits via Jupiter Swap V2 (RTSE)

Automatic or manual exits land in verified mainnet safe havens:

| Pad | Mint |
|---|---|
| `USDC` | `EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v` |
| `GLDx` (xStocks) | `Xsv9hRk1z5ystj9MhnA7Lq4vjSsLwzL2nxrwmwtD3re` |
| `SPYx` (xStocks) | `XsoCS1TfEyfFhfvj8EtZ528L3CaKBDBRqRapnBbDF2W` |
| `NVDAx` (xStocks) | `Xsc9qvGR1efVDFGLrVsmkzv3qi45LTBjeUKSPmx9qEh` |

`US-safe (USDC only)` forces every exit into USDC.

### Remote MCP Server (`/api/mcp` & `/approve`)

AI assistants such as Claude can scan a wallet, run AI risk triage, and mint an HMAC-signed `/approve` link that expires in 15 minutes. The user reviews and signs the native delegation in their own wallet.

### Shareable Solana Rescue Blinks (`/blink` & `/api/actions/eject`)

One-click, non-custodial emergency-exit Blinks. The action endpoints follow the Solana Actions CORS and metadata headers published at [`/actions.json`](https://mayday-one-iota.vercel.app/actions.json).

## How CoinGecko API Is Used

Every REST call is server-side to `https://pro-api.coingecko.com/api/v3` with header `x-cg-pro-api-key`. The client is [`src/lib/seat/coingecko.ts`](src/lib/seat/coingecko.ts). These are the endpoints that client actually calls:

| Method | Path | Used for |
|---|---|---|
| GET | `/onchain/wallets/{address}/balances?networks=solana` | Wallet token balances and USD marks |
| GET | `/onchain/wallets/{address}/pnl?networks=solana` | Realized PnL used to size the personal exit band |
| GET | `/onchain/networks/solana/wallets/{address}/trades?per_page=100` | Recent buys and sells for that same band |
| GET | `/onchain/networks/solana/tokens/{mint}/pools` | Pool `reserve_in_usd`, 5-minute volume, price change, buy/sell counts |
| GET | `/onchain/networks/solana/pools/{pool}/ohlcv/minute?aggregate=5&limit=24` | About two hours of 5-minute closes |
| GET | `/onchain/networks/solana/tokens/{mint}/info` | GT score and top-holder concentration |
| GET | `/onchain/networks/solana/tokens/multi/{mints}` | Spot price, 24-hour change, and FDV |
| GET | `/onchain/networks/solana/tokens/multi/{mints}?include=top_pools` | Batched price, FDV, and top-pool reserve for the scanner |

On-demand AI triage can also call CoinGecko Pro MCP at `https://mcp.pro-api.coingecko.com/mcp` ([`src/lib/seat/triage.functions.ts`](src/lib/seat/triage.functions.ts)). If that call fails, Mayday keeps the REST reads above. The tape does not wait on the MCP call.

CoinGecko is the intelligence layer from scan to exit:

- **Full-wallet scan.** Every SPL and Token-2022 holding is priced and queued. The cockpit enriches the top 20 first, then background batches of 20, with click-to-prioritize.
- **5-factor score.** Live price, pool liquidity (`reserve_in_usd`), buy/sell pressure, volume versus price, and security/holder data, plus the 2-hour 5-minute OHLCV candles, feed the 0–100 score in `src/lib/seat/risk-engine.ts`.
- **24/7 autopilot.** `/api/autopilot/tick` runs 6 checks per minute. A missing or non-finite `reserve_in_usd` is dropped and never written into the cache as `$0`. An empty pool list, HTTP `429`, or timeout holds the tick. A confirmed numeric zero-reserve pool still fires `LIQUIDITY_CLIFF`.
- **MCP and Blinks.** `/api/mcp` wallet scans and AI triage context, and the risk score on a Solana Rescue Blink, use the same pool, market, holder, and trade reads.
- **Pricing and routing.** Those prices size the exit from long-tail Solana tokens into verified safe havens, including tokenized stocks and commodities (`GLDx`, `SPYx`, `NVDAx`) and `USDC`.

`COINGECKO_API_KEY` stays strictly server-side. The cockpit, `/approve`, and `/blink` each show a persistent [Data by CoinGecko API](https://www.coingecko.com/en/api) line.

## How Solana Is Used

- **Wallets.** Mainnet connections use Backpack, Phantom, and the Solana Wallet Adapter (`@solana/wallet-adapter-react`, Wallet Standard, including Seeker Connect). Live SPL and Token-2022 balances are read through Alchemy Solana RPC via same-origin `/api/solana/rpc`.
- **Delegation.** Native non-custodial `ApproveChecked` and `Revoke` on SPL Token (`TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA`) and Token-2022 (`TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb`). One mint, or Protect all (up to 8 mints in one signature), capped to that mint's BigInt-exact balance. The signed transaction is parsed on-chain and must match the derived ATA, mint, and program before a guard arms.
- **Personal threshold.** On-chain wallet trade history (CoinGecko On-Chain trades and realized PnL) auto-calibrates each user's exit band. The band is locked when the token is armed.
- **Exits.** Live mainnet swaps go through Jupiter Swap V2 (RTSE) into verified Solana mainnet safe havens: `USDC`, `GLDx`, `SPYx`, and `NVDAx`.
- **Actions.** Spec-compliant Solana Actions and Rescue Blinks at `/actions.json`, `/api/actions/eject`, and `/blink` for a one-click non-custodial exit.

## Security & Mainnet Hardening

Verified on mainnet:

- On-chain parsed-transaction verification for `ApproveChecked` / `Approve` and `Revoke`, bound to the derived ATA, mint, and token program (`Tokenkeg…` and `TokenzQd…`).
- Authenticated 24/7 monitoring at `/api/autopilot/tick`, locked with `CRON_SECRET`. Unauthenticated `GET` and `POST` callers receive `401`. Each minute runs 6 checks about 10 seconds apart.
- Fail-safe market telemetry. An empty CoinGecko pool response, HTTP `429`, a timeout, or a missing or non-finite `reserve_in_usd` holds the tick and is never coerced to `$0` liquidity. A confirmed numeric zero-reserve pool still triggers `LIQUIDITY_CLIFF`.
- Prompt-injection and XSS defenses: token `symbol` and `name` are sanitized on MCP responses and AI triage prompts, Blink symbols are allowlisted, requests are rate-limited per IP, and TanStack Start is on the patched release line.

## For Judges

Try demo mode with no wallet, or connect Backpack or Phantom on mainnet. Auto-Protect uses native SPL delegation. Because this is an unverified hackathon domain, some wallets (especially Phantom) show a standard domain warning before the signature.

Live **Community saved** counts only confirmed mainnet rescues with a real Solana transaction signature—excluding demo wallets and simulated runs—and records avoided post-exit loss rather than gross swap volume (starting at $0 on confirmation until a live-delta check confirms downside avoided). Demo mode tracks its own isolated **Demo saved** counter in local storage.

## Local Setup

```bash
git clone https://github.com/mekleo2/Mayday.git
cd Mayday
npm install
cp .env.example .env
# Fill .env with your own keys. Leave a name blank to skip that feature.
npm run db:migrate
npm run dev
```

`npm run db:migrate` (`node scripts/migrate.mjs`) applies the SQL files in [`migrations/`](migrations/) to the Neon Postgres URL in `DATABASE_URL`. If `DATABASE_URL` is unset, the migrator skips and the local PGLite fallback applies the same files at startup. The dev server listens on port `8080`.

`.env.example` lists every required name with an empty value. No real keys are in the repo.

## Roadmap & Post-Hackathon Upgrades

### Near-Term Hardening & Audit Backlog

- Sync live on-chain ATA balance and delegated amount before quoting or swapping: auto-disarm on out-of-band revokes or full sells, and clamp exit size to min(liveBalance, liveDelegatedAmount) after partial out-of-band sells instead of ending on RETRY_EXHAUSTED.
- Resilient Neon reconnects, replacing the single-error fallthrough to in-memory guards.
- Clear the `Scanning…` badge when enrichment retries are exhausted, and give MCP `part: "full"` an explicit deadline.
- A custom verified domain so Phantom and Blowfish can allowlist the app, a strict Jupiter program-ID allowlist check, and cleanup of transitive wallet-adapter dependencies.

### Planned Feature Upgrades

- Sub-second WebSocket / Geyser pool-liquidity triggers.
- Custom per-token exit thresholds, trailing stops, and split safe-haven exits (for example 50% `USDC` / 50% `GLDx`).
- Real-time Telegram and X rescue alerts, plus Solana Mobile / Seeker polish.
- LP position protection and post-rescue yield parking.

## Stack

TanStack Start, Solana Mainnet, CoinGecko On-Chain API, Jupiter Swap V2 RTSE, Alchemy RPC, Neon Postgres, Vercel Cron.

Server-only names (no values in this repo): `COINGECKO_API_KEY`, `JUPITER_API_KEY`, `ALCHEMY_API_KEY`, `XAI_API_KEY`, `EXECUTOR_PRIVATE_KEY`, `DATABASE_URL`, `CRON_SECRET`, `MCP_INTENT_SECRET`.

Public `VITE_` names only: `VITE_SOLANA_RPC_URL`, `VITE_APP_URL`, `VITE_EXECUTOR_PUBLIC_KEY`. Never put a secret behind `VITE_`.

Data by [CoinGecko API](https://www.coingecko.com/en/api).

Mayday is an experimental mainnet prototype, not financial advice.
