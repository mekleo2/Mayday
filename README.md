# Mayday

Mayday is a non-custodial Solana cockpit. It watches long-tail memecoins and, on structural failure, swaps them into tokenized RWAs (`NVDAx`, `SPYx`, `GLDx`) or `USDC`.

Three ways out:

- **Manual panic button.** Flip the cover and pull. You sign a Jupiter Swap V2 transaction. Dead Man's Switch walks slippage from 100 to 300 to 500 bps.
- **Squadron Blinks.** A confirmed eject mints a shareable Solana Action. The same receipt renders at `/eject/$id` when a chat unfurler drops the card.
- **Auto-Pilot Guard.** `ApproveChecked` delegates only the selected memecoin ATA and its exact raw balance to an executor. **ARM ALL (1-SIGNATURE)** batches every non-safe-haven SPL approve into one wallet transaction and writes one server guard per mint. A Vercel cron ticks those guards every minute. SOL, USDC, and xStocks are refused. **DISARM / REVOKE** clears the delegate on-chain.

No Rust program. No custodial wallet. The executor never receives a user seed.

## Verified mainnet integration

CoinGecko Analyst (`https://pro-api.coingecko.com/api/v3`, header `x-cg-pro-api-key`). `networks=solana` is explicit on wallet routes because the default is `eth,base`.

| Path | Use |
|---|---|
| `GET /onchain/wallets/{address}/balances?networks=solana` | SPL balances |
| `GET /onchain/wallets/{address}/pnl?networks=solana` | Pilot flight record |
| `GET /onchain/networks/solana/wallets/{address}/trades` | Round-trip and hold time |
| `GET /onchain/networks/solana/tokens/{mint}/pools` | Pool for the risk engine |
| `GET /onchain/networks/solana/pools/{pool}/ohlcv/minute?aggregate=5&limit=24` | Liquidity spark |
| `GET /onchain/networks/solana/tokens/{mint}/info` | GT score and holders |
| `GET /onchain/networks/solana/tokens/multi/{mints}` | Live 24h change for the landing pads |

Grounded triage calls Grok only when `XAI_API_KEY` is set. The model must query CoinGecko (MCP or the local fetchers) before it returns `HOLD`, `WATCH`, or `EJECT_NOW`. No key, or a timeout, falls back to the deterministic risk engine. Missing CoinGecko data keeps the archived demo tape on the glass.

Jupiter Swap V2 (`https://api.jup.ag`, header `x-api-key`):

| Path | Use |
|---|---|
| `GET /swap/v2/order` | Manual eject. Integer raw balance. Ladder 100 → 300 → 500 bps until `transaction` is present. |
| `POST /swap/v2/execute` | Body `{ signedTransaction, requestId }` after the wallet signs. |
| `GET /swap/v2/build` | Auto-Pilot only. `taker` is the executor, `destinationTokenAccount` is the user's output ATA, `slippageBps=300`. |

Solana Actions:

| Route | Role |
|---|---|
| `GET /actions.json` | Action rules. `Access-Control-Allow-Origin: *`, `X-Action-Version`, `X-Blockchain-Ids`. |
| `GET/POST /api/actions/eject` | Blink transaction. You sign. `?demo=1` stays simulated. |
| `GET /eject/$id` | Squadron receipt when the action card does not unfurl. |

Landing pads are hardcoded mints, never ticker lookups.

| Pad | Standard | Mint |
|---|---|---|
| GLDx | Token-2022 | `Xsv9hRk1z5ystj9MhnA7Lq4vjSsLwzL2nxrwmwtD3re` |
| SPYx | Token-2022 | `XsoCS1TfEyfFhfvj8EtZ528L3CaKBDBRqRapnBbDF2W` |
| NVDAx | Token-2022 | `Xsc9qvGR1efVDFGLrVsmkzv3qi45LTBjeUKSPmx9qEh` |
| USDC | SPL Token | `EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v` |

## Security

The cockpit never asks for a secret key. Phantom, Solflare, Backpack, and Seeker Connect sign on the device.

Delegation is `createApproveCheckedInstruction` on one associated token account for the exact raw balance. The delegate is `VITE_EXECUTOR_PUBLIC_KEY`, derived from the server-only `EXECUTOR_PRIVATE_KEY`. Native SOL, wSOL, USDC, GLDx, SPYx, and NVDAx are rejected on the client and again in the server arm handler.

A rescue, when both the executor key and `JUPITER_API_KEY` are set, is one executor-signed transaction: transfer the approved balance with the executor as delegate, swap through Jupiter into the user's own output ATA, and close the executor's temporary input account. If either key is missing, or the wallet is the demo wallet, the same path records a simulated Black Box and does not broadcast.

`DISARM / REVOKE` builds `createRevokeInstruction` for that ATA. The user signs it. The guard cannot be cleared from a different browser unless the on-chain delegate is already gone.

`GET /api/autopilot/tick` is the watchdog. If `CRON_SECRET` is set, the request must send `Authorization: Bearer <CRON_SECRET>` or it receives `401`. Unset, local dev and `POST` cockpit triggers still run. A guard moves `ARMED → EXECUTING → EXECUTED` so two overlapping ticks cannot swap the same mint twice. Transient quote or RPC errors return it to `ARMED`.

`DATABASE_URL` selects Neon Postgres. Unset, `src/lib/db.ts` uses an in-process PGLite database. If that client cannot open, Auto-Pilot and Squadron keep their rows in server memory for the life of the process.

## Local quickstart

```bash
npm install
cp .env.example .env
npm run dev
```

The dev server listens on port `8080`. Open the cockpit, choose **Demo Wallet**, and run **Replay Historical Rug** or **SIMULATE 3AM RUG TRIGGER** with no keys filled in.

```bash
npm run build
```

## Vercel

Framework is declared in `vercel.json` as `tanstack-start`. The same file schedules `GET /api/autopilot/tick` every minute (`* * * * *`), which needs Vercel Pro.

1. Import the repository. Do not commit `.env`.
2. Set the variables from `.env.example` in the project environment. Leave secrets empty only if you want the archived demo.
3. Set `DATABASE_URL` to a Postgres connection string so armed guards survive cold starts.
4. Set `CRON_SECRET` to a long random string. Vercel sends it as `Authorization: Bearer …` on the cron GET.
5. Set `VITE_APP_URL` to the production origin so Blink icon and action links are absolute.
6. Set `VITE_EXECUTOR_PUBLIC_KEY` to the public key of `EXECUTOR_PRIVATE_KEY`, and fund that account with a little SOL for fees. It never needs the user's tokens sitting in it.
7. Deploy. Confirm a manual `POST /api/autopilot/tick` still runs, and an unauthenticated `GET` returns `401` once `CRON_SECRET` is set.
