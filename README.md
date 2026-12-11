# Mayday — 24/7 Non-Custodial Rug Protection & Emergency Exit Agent for Solana

![Mayday](public/og.png)

| | |
|---|---|
| Live App | [https://mayday-one-iota.vercel.app](https://mayday-one-iota.vercel.app) |
| Demo Video (1:52) | [https://youtu.be/Hfr7QRmyR6k](https://youtu.be/Hfr7QRmyR6k) |
| Repository | [https://github.com/mekleo2/Mayday](https://github.com/mekleo2/Mayday) |
| Remote MCP Endpoint | [https://mayday-one-iota.vercel.app/api/mcp](https://mayday-one-iota.vercel.app/api/mcp) |
| Solana Actions Spec | [https://mayday-one-iota.vercel.app/actions.json](https://mayday-one-iota.vercel.app/actions.json) |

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

The transparent 5-factor score:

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

## Security & Mainnet Hardening

Verified on mainnet:

- On-chain parsed-transaction verification for `ApproveChecked` / `Approve` and `Revoke`, bound to the derived ATA, mint, and token program (`Tokenkeg…` and `TokenzQd…`).
- Authenticated 24/7 monitoring at `/api/autopilot/tick`, locked with `CRON_SECRET`. Unauthenticated `GET` and `POST` callers receive `401`. Each minute runs 6 checks about 10 seconds apart.
- Fail-safe market telemetry. An empty CoinGecko pool response, HTTP `429`, a timeout, or a missing or non-finite `reserve_in_usd` holds the tick and is never coerced to `$0` liquidity. A confirmed numeric zero-reserve pool still triggers `LIQUIDITY_CLIFF`.
- Prompt-injection and XSS defenses: token `symbol` and `name` are sanitized on MCP responses and AI triage prompts, Blink symbols are allowlisted, requests are rate-limited per IP, and TanStack Start is on the patched release line.

## For Judges

Try demo mode with no wallet, or connect Backpack or Phantom on mainnet. Auto-Protect uses native SPL delegation on an unverified hackathon domain, so some wallets (especially Phantom) show a standard domain warning before the signature.

## Stack

TanStack Start, Solana Mainnet, CoinGecko On-Chain API, Jupiter Swap V2 RTSE, Alchemy RPC, Neon Postgres, Vercel Cron.

Server-only names (no values in this repo): `COINGECKO_API_KEY`, `JUPITER_API_KEY`, `ALCHEMY_API_KEY`, `XAI_API_KEY`, `EXECUTOR_PRIVATE_KEY`, `DATABASE_URL`, `CRON_SECRET`, `MCP_INTENT_SECRET`.

Public `VITE_` names only: `VITE_SOLANA_RPC_URL`, `VITE_APP_URL`, `VITE_EXECUTOR_PUBLIC_KEY`. Never put a secret behind `VITE_`.

Data by [CoinGecko API](https://www.coingecko.com/en/api).

Mayday is an experimental mainnet prototype, not financial advice.
