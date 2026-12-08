# Mayday

![Mayday](public/og.png)

Live app: [https://mayday-one-iota.vercel.app](https://mayday-one-iota.vercel.app)

Mayday is a non-custodial, 24/7 early-exit and rug-protection engine for Solana. It watches the live Jupiter executable exit value of tokens you have armed, and swaps that balance into USDC or a tokenized RWA (`GLDx`, `SPYx`, `NVDAx`) when the pool starts to break.

You keep the tokens. One signature delegates a specific balance. You can revoke that permission at any time.

![Live 3-column risk cockpit](docs/cockpit.jpg)

Live 3-column risk cockpit: 12-token scan, CoinGecko 5-minute OHLCV sparklines, weighted risk breakdown, and the live Alchemy balance watcher.

![Live Claude MCP wallet scan](docs/claude-mcp.jpg)

Live Claude `/api/mcp` wallet scan and risk triage.

| ![Approve handoff](docs/approve-handoff.png) | ![Rescue Blink](docs/rescue-blink.png) |
|---|---|
| Non-custodial 15-minute HMAC-signed `/approve` delegation screen. | Self-hosted Solana Action `/blink` rescue card. |

## How CoinGecko API is used

CoinGecko is Mayday's primary intelligence layer for risk scoring, drawdown sizing, and liquidity-cliff checks. It is not a fallback for those jobs. Every price, pool-liquidity read, 5-minute OHLCV sparkline, and risk score is grounded in this live CoinGecko API data. Jupiter quotes the executable exit. Solana RPC reads raw token balances.

Every REST call goes to `https://pro-api.coingecko.com/api/v3` with header `x-cg-pro-api-key` (`COINGECKO_API_KEY`). The client is `src/lib/seat/coingecko.ts`.

| Endpoint | Use |
|---|---|
| `/onchain/wallets/{address}/balances?networks=solana` | Wallet token balances and USD marks |
| `/onchain/wallets/{address}/pnl?networks=solana` | Realized PnL used to size the personal exit band |
| `/onchain/networks/solana/wallets/{address}/trades?per_page=100` | Recent buys and sells for that same band |
| `/onchain/networks/solana/tokens/{mint}/pools` | Pool reserve, 5-minute volume, price change, and buy/sell counts |
| `/onchain/networks/solana/pools/{pool}/ohlcv/minute?aggregate=5&limit=24` | About two hours of 5-minute closes for the cockpit sparkline |
| `/onchain/networks/solana/tokens/{mint}/info` | GT score and top-holder concentration |
| `/onchain/networks/solana/tokens/multi/{mints}` | Spot price, 24-hour change, and FDV |

The on-demand AI Risk Check can also call CoinGecko Pro MCP at `https://mcp.pro-api.coingecko.com/mcp` (`src/lib/seat/triage.functions.ts`) with the same key. If that call fails, Mayday uses the REST reads above. The tape does not wait on the MCP call.

Liquidity under $1,000 is **Thin pool**: the structural score is floored at 75, so an already-rugged pool cannot display Safe. Under $10,000 the label is **Watch** and the score is floored at 45.

The cockpit, `/approve`, and `/blink` each show a persistent [Data by CoinGecko API](https://www.coingecko.com/en/api) line. No CoinGecko key is stored in the repo. `COINGECKO_API_KEY` is server-only.

## How Solana is used

The wallet connects through the Wallet Standard, including Seeker Connect. The browser never holds the executor key.

**Delegation.** Auto-Protect is an SPL Token or Token-2022 `approve` for one mint and the full raw balance at that moment. **Protect all (1 signature)** and **Protect selected** batch those approves into one wallet transaction. Each mint gets its own guard. A later rescue sells **100%** of that approved amount. Manual Exit is separate and cockpit-only: **25% / 50% / 75% / 100%**. The atomic size is `pct === 100 ? rawBalance : (rawBalance * BigInt(pct)) / 100n`. Auto-Protect, `/approve`, `/blink`, and `/api/mcp` ignore that percentage.

**Balance watcher.** While a wallet is connected and the tab is visible, the cockpit diffs confirmed SOL, SPL, and Token-2022 balances every 8 seconds. Those reads are `getBalance` and `getTokenAccountsByOwner` posted to same-origin `/api/solana/rpc`. The server forwards them to Alchemy when `ALCHEMY_API_KEY` is the configured RPC. The key stays on the server. A changed balance or mint refreshes the scan. The cockpit keeps the top **12** tokens by USD value.

**Exits.** User-signed orders call `GET /swap/v2/order` with `slippageBps` omitted, so Jupiter RTSE sets dynamic slippage. A rejected RTSE request falls back to 500 bps, then 800. Delegated Auto-Protect rescues call `GET /swap/v2/build?slippageBps=rtse` and retry once at 800 bps on a fast dump, a liquidity cliff, or slippage error `0x1771` / `6001`.

**Actions.** Mayday hosts the Action itself: `GET /blink` and `GET/POST /api/actions/eject`, registered from `GET /actions.json`.

## Why static rug scores fail

A 5-minute structural score is a portrait of the pool: liquidity, buy/sell mix, holder concentration. A memecoin can run from nothing to a peak and back to nothing inside that window and still read "Safe."

Mayday keeps that score. It is what you see on screen, and it sets how wide your personal exit band is. It does not fire the swap by itself.

The score is computed in `src/lib/seat/risk-engine.ts` from CoinGecko pool and holder data. Liquidity under $1,000 is **Thin pool** and the score is floored at 75, so a dead pool cannot show Safe. Liquidity under $10,000 is **Watch**: the score is floored at 45, and a Hold is raised to Watch.

The trigger is a separate tape: a Jupiter quote for the exact armed balance, taken about every 10 seconds. The number that matters is how many USDC that balance can still sell for, not a score that was fine five minutes ago.

## How Auto-Protect works

Arming is an SPL Token `approve` (`createApproveCheckedInstruction`) for one mint, one token account, and the raw balance at that moment. SOL, USDC, and the xStock landing pads are not delegable. The tokens stay in your wallet. The executor can move only that approved amount, and only to swap it.

- **Protect all (1 signature)** and **Protect selected (1 signature)** batch those approves into one wallet transaction. Each mint gets its own guard.
- **Turn off** sends a revoke. After the delegate is cleared, the executor cannot move the token.
- **US-safe (USDC only)** forces the exit mint to USDC. With it off, the selected landing pad is `USDC`, `GLDx`, `SPYx`, or `NVDAx`.

The band is locked when you arm, from that wallet's CoinGecko on-chain round-trip rate. The base line is 70. Wallets that mostly hold stay near a **35%** drawdown. Active flippers tighten toward **18%**. A thin pool (under $100k liquidity) or a top holder above 30% tightens the band another 5–8 points, with a floor of 12%. A wallet whose line is 60 lands at about **30%**. Pumps do not change the band. They only raise the peak the band hangs from.

## Live tape trigger engine

Shipped in `5d0c1b5`. Implementation: `src/lib/seat/tape.ts`, `quoteExitTape` in `src/lib/seat/jupiter.ts`, and the tick in `src/lib/seat/autopilot.ts`. Vercel calls `GET /api/autopilot/tick` every minute (`vercel.json`). That request runs up to 6 passes, about 10 seconds apart, and stops by 55 seconds. Each pass handles at most 8 `ARMED` guards.

The quote is `GET https://api.jup.ag/swap/v2/order` with no `taker` and no `slippageBps`, a 3-second timeout, and `x-api-key`. Omitting `slippageBps` lets Jupiter's Real-Time Slippage Estimator (RTSE) set tolerance. If that RTSE request is rejected, the order is retried at 500 bps and then 800 bps. `transaction: null` is a valid quote. USD value is `outAmount / 1e6` against USDC (`EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v`). A timeout, 429, or 5xx leaves the guard `ARMED` and does not count as a dead pool.

The pool address is saved at arm time. Later liquidity reads use that pool. A missing CoinGecko reserve is unknown, not zero.

**Pumps never sell.** If the executable exit is higher than the peak, the peak moves up immediately, unless the print is more than 2× and liquidity fell. That print has to hold for one more check before it becomes the peak.

**Immediate exits**

| Code | Condition |
|---|---|
| `FAST_DUMP` | Exit value is down at least 45% from the peak, or at least 35% versus the previous check. A 25% one-check drop also fires if known liquidity fell at least 10%. |
| `LIQUIDITY_CLIFF` | Locked-pool liquidity is down at least 35% from the arm-time reserve, or at least 25% versus the previous check. |

**Anti-wick trailing stop** (`TRAILING_STOP`). Down by at least the personal band from the peak, and less than 45%. The first check only marks the dip. The next check, about 10–20 seconds later, sells if it is still through the band. A recovery clears the mark. A routine 20% wick should not sell.

**Slow bleed** (`SCORE_BLEED`). The structural score still crosses the wallet threshold. That path is the backup, not the fast path. It does not fire when known liquidity is under $1,000, or while a bad-quote streak is open (`src/lib/seat/autopilot.ts`).

**Delegated execution.** The rescue is not a Jupiter transaction signed as the user. The first attempt is `GET /swap/v2/build?slippageBps=rtse`, so RTSE estimates slippage for that token. The executor prepends an SPL delegate transfer of the approved balance, then signs one transaction. The user's destination is the armed pad. `FAST_DUMP`, `LIQUIDITY_CLIFF`, or a slippage failure (`0x1771` / `6001`) retries once at 800 bps. Failed attempts increment `retry_count`. After 3, the guard becomes `RETRY_EXHAUSTED` and polling stops.

Cockpit exits, `/blink`, `/approve`, and other signable orders use `GET /swap/v2/order` with `slippageBps` omitted, so RTSE runs there too. A caller may pass an explicit `slippageBps` instead. The 500-then-800 fallback applies only when Jupiter rejects the RTSE request.

**Dead pool.** A quote counts as dead when Jupiter has no route, or the exit is under $0.05 or under 2% of the armed exit while known liquidity is under $1,000. `bad_quote_streak` must hit 2 before the guard is marked `POOL_GONE`. No swap is broadcast. The tokens stay in the wallet.

## What it catches

| Situation | Result |
|---|---|
| Multi-minute dump, pool unwinding, or a collapse while you are asleep | Caught, if the token was already armed and a bid is still there. |
| Routine ~20% wick | Ignored. The trailing stop needs two checks. |
| Single-slot LP pull that empties the pool | Not caught in time. A 10-second quote cannot outrun one slot. Mayday exits while a pool is breaking. It is not insurance against a finished rug. |
| Pool already empty | `POOL_GONE`. No unfillable swap. Tokens stay put. |
| Token was never armed | Nothing moves. |

## Solana Actions and Blinks

Mayday hosts its own Action. It does not depend on a third-party Blink unfurler.

| Route | Role |
|---|---|
| `GET /actions.json` | Maps `/blink`, `/eject/**`, and `/api/actions/eject` to the Action. |
| `GET/POST /api/actions/eject` | Action metadata and the unsigned rescue transaction. You sign it in your wallet. |
| `GET /blink` | Interactive card. It loads the live Action, and a connected wallet can sign and submit it. |

Share links from the app point at `/blink?mint=…&token=…&pad=…&score=…`.

`GET /eject/$id` is the receipt page for a recorded exit.

## Stack and layout

TanStack Start (React 19, Vite, Nitro) on Vercel. Vercel Cron drives the watch loop. Neon Postgres stores guards and the community saved total; with `DATABASE_URL` unset, the server uses PGLite, then an in-memory bag if that is unavailable. Jupiter Swap API V2 quotes and builds, with RTSE slippage. CoinGecko On-Chain is the risk, liquidity, and band source (see above). Alchemy is the Solana RPC when `ALCHEMY_API_KEY` is set. Wallet connections use the Wallet Standard adapters, including Seeker Connect.

```
src/routes/index.tsx                 Cockpit
src/routes/approve.tsx               1-click MCP approval
src/routes/blink.tsx                 Self-hosted Blink card
src/routes/eject/$id.tsx             Receipt
src/routes/actions[.]json.ts         Solana Actions manifest
src/routes/api/actions/eject.ts      Action GET/POST
src/routes/api/mcp.ts                Agent MCP endpoint
src/routes/api/autopilot/tick.ts     Cron watch loop
src/routes/api/solana/rpc.ts         Same-origin RPC proxy
src/lib/mcp/                         Overview, intents, prepare, confirm
src/lib/seat/tape.ts                 Trigger rules
src/lib/seat/jupiter.ts              Quote, order, execute
src/lib/seat/autopilot.ts            Arm, revoke, tick, delegated swap
src/lib/seat/wallet-watcher.ts        8-second balance diff via /api/solana/rpc
src/lib/seat/coingecko.ts            On-chain reads
src/lib/seat/risk-engine.ts          Structural score and wallet band input
src/lib/seat/constants.ts            USDC, GLDx, SPYx, NVDAx mints
src/components/cockpit/              UI only
migrations/0002_squadron.sql         squadron_ejects
migrations/0003_autopilot.sql        autopilot_guards
migrations/0004_tape.sql             Tape columns on autopilot_guards
public/og.png                        Share image
vercel.json                          Cron: * * * * * → /api/autopilot/tick
```

`migrations/auth/0001_auth.sql` is not applied by `npm run db:migrate`. The migrator only reads `migrations/*.sql`.

## What the executor can do

`EXECUTOR_PRIVATE_KEY` signs only after you have approved a specific token account. It can transfer that approved raw amount and swap it to the pad you picked. It cannot move SOL, USDC, xStocks, or any token you did not approve, and it cannot take more than the approved amount.

`VITE_EXECUTOR_PUBLIC_KEY` is the address shown in the client. If it does not match the key, live broadcast stays off.

`Test 3AM rescue` on a live guard returns a simulated receipt and does not write the guard, claim it, or broadcast. Demo-wallet drills stay on the demo row. A cron request cannot force a live exit unless `Authorization: Bearer $CRON_SECRET` matches. In production, `GET /api/autopilot/tick` returns 401 when that secret is missing or wrong.

Revoke from the app, or revoke the SPL delegate in any wallet. Either one ends the permission.

## Setup & Running Locally

```bash
npm install
# Set DATABASE_URL to Neon or any Postgres URL, then:
npm run db:migrate
npm run dev          # http://127.0.0.1:8080
npm run build        # vite build, then db:migrate
npx tsc --noEmit
```

`db:migrate` applies `migrations/0002_squadron.sql`, `migrations/0003_autopilot.sql`, and `migrations/0004_tape.sql` in order. Each file runs once inside a transaction. `0004_tape.sql` is `ADD COLUMN IF NOT EXISTS`, so existing guards keep working. With no `DATABASE_URL`, migrate exits immediately and the local PGLite path applies the same files on startup.

Copy `.env.example`. Every value there is an empty placeholder. Do not commit real keys. Anything prefixed `VITE_` is visible in the browser.

| Variable | Where | Purpose |
|---|---|---|
| `VITE_SOLANA_RPC_URL` | Client and server | Solana RPC URL. Public in the browser. Prefer a keyless or restricted endpoint here. |
| `SOLANA_RPC_URL` | Server | Optional alias used when `VITE_SOLANA_RPC_URL` is unset. |
| `ALCHEMY_API_KEY` | Server | Alchemy key, or a full `https://` RPC URL. Used when the two variables above are unset. Not a `VITE_` variable. |
| `VITE_APP_URL` | Client and server | Public origin. Blinks and Open Graph tags. Production: `https://mayday-one-iota.vercel.app`. |
| `VITE_EXECUTOR_PUBLIC_KEY` | Client | Executor address. Public by design. Must match `EXECUTOR_PRIVATE_KEY`. |
| `EXECUTOR_PRIVATE_KEY` | Server | Base58 keypair (64 bytes), 32-byte seed, or a JSON byte array. Signs delegated rescues. |
| `JUPITER_API_KEY` | Server | `x-api-key` for `/swap/v2/order` and `/swap/v2/build`. |
| `COINGECKO_API_KEY` | Server | CoinGecko Pro / on-chain. Header `x-cg-pro-api-key`. |
| `XAI_API_KEY` | Server | Optional. Powers the on-demand AI risk check. The tape does not require it. |
| `DATABASE_URL` | Server | Neon or Postgres. Unset uses local PGLite, then memory. |
| `CRON_SECRET` | Server | Bearer token for `GET /api/autopilot/tick` in production, and for forced drills. Also signs MCP links when `MCP_INTENT_SECRET` is unset. |
| `MCP_INTENT_SECRET` | Server | HMAC for 15-minute `/approve` links. If unset, `CRON_SECRET` is used. If both are unset, prepare tools fail closed. |

## MCP server and 1-click approval

Agents can inspect a wallet and hand the user a signature. Mayday never signs, and the Auto-Protect executor key is not used to send these transactions.

Endpoint: `https://mayday-one-iota.vercel.app/api/mcp`

| Tool | What it does |
|---|---|
| `get_wallet_overview` | Finalized balances, risk badges (thin pools under $1,000, watch under $10,000), and armed guards. |
| `prepare_arm_autopilot` | `single`, `selected`, or `all`. Returns a 15-minute `/approve` link. `includeUnsignedTx` adds a user-signed SPL approve. `all` skips dust under $0.50, and pools under $1,000 liquidity. |
| `prepare_disarm_autopilot` | Same three modes (`single`, `selected`, `all`) for revoke. `all` revokes every armed guard. It does not reapply the dust filter. |
| `prepare_single_exit` | Jupiter tape quote plus a `/blink` link. `slippageBps` is optional. Omit it and Jupiter uses dynamic RTSE (`slippageMode: "dynamic/RTSE"`). Pass 50–1500 to enforce that exact cap. The unsigned swap, when requested, is the normal user-signed Jupiter order. |
| `confirm_guard_activation` | After an agent broadcasts an arm or disarm, verifies the finalized transaction and the on-chain delegate, then writes the guard. |

Two ways to finish:

- **1-click handoff.** The user opens `approveUrl`. If the connected wallet matches the intent, Approve & Sign builds a fresh blockhash and asks for one signature.
- **In-chat signing.** The agent sets `includeUnsignedTx: true`, the user's agent wallet signs `unsignedTransactionBase64`, and `confirm_guard_activation` checks the chain before Neon is updated.

Cursor or Claude Desktop:

```json
{
  "mcpServers": {
    "mayday": {
      "url": "https://mayday-one-iota.vercel.app/api/mcp"
    }
  }
}
```

`MCP_INTENT_SECRET` signs the links. If it is unset, `CRON_SECRET` is used. If both are unset, prepare tools fail closed.

## Roadmap

V2 is planned and not built. Nothing below runs in production. The current limit is the 10-second quote, not the swap itself.

- **Sub-second event streaming.** Replace 10-second cron polling with persistent CoinGecko WebSocket API streams: `OnchainTrade` for live pool swaps at about 0.1 seconds, and `OnchainPoolStats` for rolling buy/sell stats. Pair that with a dedicated Yellowstone gRPC or Jito ShredStream worker so a single-slot LP pull or a violent dump is seen in milliseconds, not on the next cron pass.
- **MEV-protected rescue execution.** Add Jito bundles and dynamic priority-fee escalation on top of Jupiter Swap V2 RTSE and the 800 bps crash fallback, so an emergency exit can still land in the next block when meme-coin blocks are congested.
- **Defensive routing and policy guardrails.** `GLDx`, `SPYx`, and `NVDAx` already exist as optional landing pads. V2 adds yield-bearing stablecoin exits, per-wallet policy caps, and proactive Telegram, X, and MCP alerts. SPL delegation stays non-custodial.
- **Native Solana Mobile / Seeker app.** Package the cockpit and the 1-tap `/approve` handoff with the Solana Mobile Wallet Adapter, and push a notification when a held token flips to Watch or Thin pool.
