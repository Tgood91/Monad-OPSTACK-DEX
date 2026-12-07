# Changelog: what we changed, and why

One short entry per merged pull request, newest first. Each says **what** changed
and **the logic behind it**. Full detail, tests and caveats are on the linked PR.

## Strategies: Druckenmiller and Ronin join Seykota on the Bushido tab

- **Druckenmiller — The Macro Tide** (`druckenmillerSignal`, `server/bushido.js`): reads the existing five-market
  regime from `server/macro.js` (ETH, BTC, AERO, VIRTUAL, DEGEN vs their 26-day EMA). RISK-ON → LONG, RISK-OFF →
  SHORT, NEUTRAL → WAIT ("no fat pitch"), UNAVAILABLE → WAIT. Confidence scales with how lopsided the vote is
  (3 of 5 → 77%, 5 of 5 → 95%). Virtue gate: Yu ≥ 0.6 (conviction), Jin ≥ 0.5 (liquidity).
  Why: Druckenmiller trades liquidity and only sizes up when the picture is clear; the regime already exists, so the
  strategy reuses it instead of fetching anything new.
- **Ronin — The Lone Contrarian** (`roninSignal`): mean reversion on the same hourly ETH closes as Seykota. BUY when
  RSI(14) ≤ 30 and price is ≥ 1.5σ below its 20-period mean; SELL on the mirror image; otherwise WAIT ("no stretch
  to fade", with the RSI and σ shown). Virtue gate: Gi ≥ 0.6, Rei ≥ 0.5 (fade trades are frequent, so fees matter).
  Why: a masterless samurai does not follow the crowd. It is the counterweight to Seykota's trend following, so the
  two often disagree on purpose.
- Gates use one shared helper: applied only when every gated score is known, otherwise the signal runs and is marked
  `gateChecked: false` (same rule as Seykota; no invented score decides it).
- `GET /api/bushido/dashboard` now also passes `getMarket()` (cached 5 minutes, already warmed at startup); either
  feed failing leaves its strategies on WAIT. The strategy detail card shows each strategy's one-line description.
- `POST /api/bushido/signal` takes an optional `strategy` (`seykota` default, `ronin`, `druckenmiller`) and answers
  `{ strategy, signal }`. Seykota and Ronin need `prices`; Druckenmiller needs none (it reads the server's regime).
  An unknown strategy is a 400 that lists the valid ones. Old callers (no `strategy`) get Seykota as before, now
  with a `strategy` field beside `signal`. One dispatcher, `strategySignal`, serves this route and the dashboard.
- `server/bushido.js` and `test/bushido-intel.test.js` added to the Prettier lists (the test file was restyled).
- Checked against a local server: all three strategies, the unknown-strategy 400 and the missing-prices 400 (the
  Druckenmiller call read live Coinbase data). Not verified: the live page on a phone (not deployed from here); the
  Ronin thresholds are not backtested; the Agent job still uses Seykota only.

## Warriors: helmet portraits and a roster of everyone in the Dojo

- **Portraits** (`src/dojo/warrior-art.js`): each warrior is drawn as a kabuto (samurai helmet) from its wallet
  address and its on-chain numbers. The address picks the lacquer colour and the crest. The level adds gold studs
  (1–12), reputation raises the crest, honor sets the mood-ring colour, and the growth stage's kanji sits on the
  front plate. The portrait replaces the app icon on the "Your Dojo" card.
- **Warriors of the Dojo** (`src/WarriorsRoster.jsx`, Bushido tab, under the Dojo card): every registered warrior,
  ranked by level, then honor, reputation and join date. Your own warrior is outlined. Tap a helmet for its rank,
  stage, level, honor, reputation, achievements, mood and days in the Dojo, plus an explorer link. Read-only.
- **`GET /api/warriors`** (`server/warriors.js`): Monad's public RPCs refuse log ranges over about 100 blocks and
  the Dojo spans millions, so the list is a seed file (`server/data/warriors-seed.json`, the three warriors read
  from the `WarriorInitiated` logs on 2026-12-02) plus newer warriors from Etherscan's v2 logs API (chain 143) when
  `ETHERSCAN_API_KEY` is set in the server environment. Each warrior's numbers are read live with
  `warriors(address)`. The list is cached for two minutes, and a list where every read failed is not cached.
  Without the key, or if Etherscan errors, the roster shows the seed and says so. `/api/health` reports
  `keys.etherscan`.
- **Why:** the owner asked for a UI for the warriors. Until now a warrior was a level and two bars, and no one could
  see the other warriors.
- Tested: 362 of 362 tests (11 new: the art, the ranking, the seed, the Etherscan path, the fallbacks and the
  cache), the format check and the build. Run live against Monad, the endpoint reads all three warriors (level 1,
  honor 72, reputation 50). With a key, the live logs list the same three.
- Not verified: the roster in a browser (the check was stopped part-way), and on Render (needs
  `ETHERSCAN_API_KEY` in the environment for the live path).

## Dojo Pass on Base (0.0005 ETH), next to the Monad pass

- **New contract:** a second Dojo Pass on Base, `0x9969524fd59A13317b6d43b14CC315A6A6C8b25e`. It is the same
  `BushidoDojoGate` source as the Monad pass (compiled from the Sourcify files and checked against the Monad bytecode
  first), verified on Basescan. Owner and treasury are `0xBA39…ab111`, so every sale goes straight to the treasury.
  The fee is 0.0005 ETH. The deploy burner set the fee, then handed over ownership, so it controls nothing.
- **Dojo card:** it reads the pass on both chains. Without a pass, it offers the Monad pass in MON and, under it,
  **"Or get it on Base · 0.0005 ETH"**. The button switches the wallet to Base, dry-runs, then asks for a signature,
  the same steps as the Monad buttons. A pass on either chain counts ("Dojo Pass ✓ (Base)"). The footer links the
  Base pass on Basescan.
- **Pass perks** (`server/perks.js`): the server now checks Monad, then Base. A Base outage never blocks a Monad
  holder, and a Monad outage is only reported if Base also says no.
- **Base is optional.** If Base doesn't answer, the card loads from Monad as before and simply doesn't offer Base.
- **Why:** the owner wanted the pass on sale on Base for ETH, Base being the app's main chain. The pass is a
  yes/no flag, so a second contract on Base sells the same thing; nothing on Monad changed.
- Tested: 351 of 351 tests (new ones for the Base reads, the offer, the transaction, the chain switch and the
  two-chain perks check), the build, and the new code run live against Monad and Base (the owner reads as a holder,
  an empty wallet does not). A simulated `purchasePass` at 0.0005 ETH passes, and at 0.0004 ETH it is refused.
- Not verified: a real purchase of the Base pass (no ETH was spent).

## Ethereum and Arbitrum swaps, and 166 more coins across eight chains

- **New swap chains: Ethereum (1) and Arbitrum (42161)** in `src/dex/chains.js`, with wallet networks in
  `src/config.js` and a first Bushido-panel amount in `src/bushido-swap.js`. RPCs checked 2026-12-01 (chain id, block
  height, `eth_call`, `eth_estimateGas`, CORS from the live site): 4 for Ethereum, 6 for Arbitrum.
- Sources there: KyberSwap, LI.FI, Velora, 1inch and 0x, each quoted live (0.01 ETH -> USDC, all within 0.5%).
  Zerion refused (the test wallet holds no ETH there), Coinbase has no key, and the app's Uniswap adapter does not
  cover these chains, so they are left off. There is no Bushido router on these chains yet, so swaps go direct.
- **Coins:** candidates came from the Uniswap, SushiSwap, PancakeSwap (Ethereum, Arbitrum, Base and BNB Chain),
  Superchain, Arbitrum, Trader Joe and Monad token lists. A coin was kept only if it is on at least two lists for that
  chain, the lists agree on its decimals, it has contract code with those decimals on-chain, and it prices from the
  native coin through KyberSwap (LI.FI on Ink) at about $20 and $200 with under 0.5% loss at both sizes (loosened from
  0.25% at the larger size on the owner's request). Tokenised stocks, funds, vault shares and LP tokens are left out,
  and so is any coin whose symbol already exists on that chain.
- Added: Ethereum 84, BNB Chain 45, Arbitrum 19, Optimism 7, Base 6, Unichain 3, Ink 1, Avalanche 1 (Monad none).
- `npm run verify:chains` passes on Ethereum and Arbitrum. Two tests assumed the old table (Ethereum as an unsupported
  chain; "118 coins on Base"); they now use Polygon and the live count.
- Not verified: a real swap on Ethereum or Arbitrum, and a real swap of any of the new coins. The liquidity check is a
  quote at one moment; a coin can thin out later. Some coins have quirks the router handles but quotes may not show,
  for example PAXG charges a small transfer fee.

## 1inch and 0x through the Bushido router too (Base and BNB Chain)

- On Base and BNB Chain, 1inch and 0x swaps now go through the router like KyberSwap, LI.FI and Velora:
  `withBushido` wraps both adapters, and `ROUTED_AGGREGATORS` lists 1inch's Aggregation Router v6
  (`0x111111125421cA6dc452d289314280a0f8842A65`) and 0x's AllowanceHolder (`0x0000000000001fF3684f28c67538d4D072C22734`),
  both pre-approved on the router at deployment and present at the same address on both chains.
- The app's 0.25% integrator fee is waived on these routed swaps (the router's 0.30% replaces it), as for the other
  sources. Because 1inch and 0x are called through our server with our keys, the server only waives the fee when the
  1inch `from` / 0x `taker` is a Bushido router (`feeWaived` and `BUSHIDO_ROUTER_TAKERS` in `server/fee.js`): a
  wallet cannot ask for a fee-free quote. A test keeps the server's router list equal to the app's.
- Monad: 1inch and 0x stay direct (not approved on the Monad router).
- Checked live (2026-12-01) through the app's own wrapped adapters against the live server: Base ETH -> USDC and
  USDC -> AERO, BNB Chain BNB -> USDT and USDT -> CAKE, for both sources, all simulate cleanly through the router
  (token allowances simulated with a state override). The live server still had the old code, so those quotes
  included the 0.25% fee; the fee-free path is covered by unit tests only.
- Not verified: a real 1inch or 0x swap through the router.

## Monad swaps through the Bushido router (once the owner approves the aggregators)

- On Monad, KyberSwap and LI.FI swaps can go through the owner's BushidoMonadRouter
  `0x7779995984A2B01bac368c4Ee5142eBE39605973` (`BUSHIDO_ROUTERS.monad`, `ROUTED_AGGREGATORS.monad`). Velora does
  not support Monad.
- That router differs from the Base/BNB one: its swap entry is `executeExternalSwap` (same arguments) and it has no
  `effectiveFeeBps`, so the app works the fee out as the contract does: `baseFeeBps` (30) less the virtue discount
  from the registry's `getVirtueScore` (`monadFeeBps`).
- LI.FI's Monad contract is `0x026F252016A7C47CDEf1F05a3Fc9E20C92a49C37` (from a live LI.FI quote), not the diamond
  address used on other chains.
- **Inactive until the owner approves the two aggregators on the router** (`setRouterApproval(aggregator, true)` from
  `0xBA39…b111`). Until then the router reports them as not approved and Monad swaps go direct, as today.
- Checked live by simulation, with the two approvals set only inside the simulation (eth_call state override):
  MON -> USDC and USDC -> WMON through the router, for both sources, simulate cleanly.
- Not verified: a real Monad swap through the router (needs the owner's approvals first).

## BNB Chain swaps through the Bushido router too

- On BNB Chain, KyberSwap, LI.FI and Velora swaps now go through the router as on Base
  (`src/dex/bushido-router.js`: `BUSHIDO_ROUTERS.bsc`, `ROUTED_AGGREGATORS.bsc`). Same flow, fee and fallbacks.
- The BNB Chain router is at the same address, `0x99977791B2634b669967CeDe05D213fe555b3546`: deployed 2026-12-01 with
  the Base CREATE2 salt and byte-identical implementation (`0xecdD838b…8ee0`) and virtue registry
  (`0x36dA6719…4186`), all verified on BscScan. Owner `0xBA39…b111`, treasury `0xd001…1745`, 0.30%.
- The three aggregators have the same addresses on BNB Chain (code checked on-chain) and are approved on the router.
  The Base Odos address (empty on BNB Chain) was switched off on the router by the owner.
- Checked live through the app's own adapter code: BNB -> USDT and USDT -> CAKE quote through the router for all
  three sources, and the router calls simulate cleanly (USDT allowance simulated with a state override).
- Not verified: a real BNB Chain swap through the live site. BNB output stays direct, as ETH output does on Base.
- More BNB Chain RPCs to fall back on (`src/dex/chains.js`, `src/bridge.js`, `server/stargate.js`), eleven in all.
  Each was checked on 2026-12-01 for chain id, block height, `eth_call`, `eth_estimateGas` and CORS from
  bushido-dapp.onrender.com. Left out: binance.llamarpc.com, bsc.api.onfinality.io and bsc-pokt.nodies.app
  (no answer), and bsc.meowrpc.com (refuses `eth_call`). `bsc.drpc.org` was rate-limited during the check;
  it is kept last.

## Base swaps through the Bushido router (0x999777…)

- On Base, KyberSwap, LI.FI and Velora swaps now go through the owner's router
  `0x99977791B2634b669967CeDe05D213fe555b3546` (BushidoBaseAggregatorRouter, UUPS proxy, verified on Basescan)
  instead of straight to the aggregator. New module `src/dex/bushido-router.js`, tests in `test/bushido-router.test.js`.
- How: the app reads the router (paused, aggregator approved, `effectiveFeeBps(wallet)`), quotes the aggregator for
  the amount after the router's fee with the router as sender and receiver, checks the built call targets the
  expected aggregator with the right ETH value, and sends `executeSwap(...)` to the router. The wallet approves the
  router, not the aggregator. The router takes its fee to its treasury, enforces the minimum output and pays the user.
- Fees: on routed swaps the app's own 0.25% integrator fee is switched off, and the router's fee applies instead
  (0.30% base, lowered by the virtue score, paid to treasury `0xd0013e8944008CdA7CA8e81b3ACC0f9438871745`). The fee
  line and the quote row ("via Bushido") say so.
- Falls back to the direct route when: no wallet is connected yet, the router is paused or has not approved that
  aggregator, the router cannot be read, the output is native ETH, or the chain is not Base. Kill switch:
  `BUSHIDO_ROUTING_ENABLED` in the module.
- Checked live (2026-12-01) through the app's own adapter code: all three sources quote through the router for
  ETH -> USDC and USDC -> AERO, and the ETH -> USDC router calls dry-run cleanly from the owner's wallet.
- Not verified: a real swap sent through the live site after this change. The ERC-20 input path was not dry-run
  here (the test wallet has not approved the router); the same contract code was proven with a real USDC -> WETH
  swap on an earlier deployment.

## Gas estimate from our RPCs, not the wallet's

- Swaps and approvals now estimate gas on our public RPC (with 20% headroom) and hand the wallet a ready
  `gasLimit` (`publicGasLimit` in `src/simulate.js`, `gasLimitFor` in `src/utils/web3.js`, used in `src/main.js`
  and `approveToken`). If our RPC cannot answer, the wallet estimates as before.
- Why: the owner's Velora and KyberSwap swaps on Base failed after a clean dry-run with `invalid numeric value
  (argument="%response", value={ "message": "You have exceeded your limit of 5 requests per minute…" })`. ethers
  asked the wallet's own RPC for `eth_estimateGas`, and it answered with a rate-limit object instead of a number.
  The dry-run already used our RPC; this makes the send step follow the same rule.
- Not verified: a real swap with a wallet after this change (unit tests only). The wallet's RPC still picks the
  nonce and fees; if it rate-limits those too, the error can come back.

## More Base RPCs to fall back on

- Base now has five browser RPCs (`src/dex/chains.js`, `src/bridge.js`): added `base-rpc.publicnode.com` and
  `base-mainnet.public.blastapi.io` after `mainnet.base.org`, `base.api.pocket.network` and `base.drpc.org`.
  The server lists (`server/x402-local.js` settler reads, `server/stargate.js` quote calls) get those plus
  `base-pokt.nodies.app`.
- Why: `mainnet.base.org` cuts callers off at 25 requests per second; more fallbacks mean fewer failed reads.
- Each was checked on 2026-11-30 with `eth_blockNumber` and a CORS preflight from this site's origin.
  `base-pokt.nodies.app` sends no CORS header, so it is server-only. Left out of the owner's list: `base.llamarpc.com`
  (525), `developer-access-mainnet.base.org` (no answer), `base.meowrpc.com` (no `eth_call`), `1rpc.io/base` and
  `base.api.onfinality.io/public` (need a key / rate-limited).
- Not verified: a real browser session on the live site using the new RPCs (only the list order changed; the
  fallback code is unchanged).

## One URL: the Bushido sites under bushido-dapp.onrender.com

- The dApp server now proxies the other Render sites under path prefixes: `/dojo/` (Dojo hub), `/meta/` (badge and
  Torii metadata), `/faucet/runes/` (Runes PoW faucet, including its WebSockets), `/faucet/solving/` (solving
  faucet API), `/solving/` and `/future/` (bushido-future). New module `server/site-proxy.js` (Node built-ins only),
  tests in `test/site-proxy.test.js`. The Base Sepolia PoW faucet stays on its own URL (owner's choice).
- Asked for by the owner: one address for every site, with no domain to buy.
- Sites with absolute paths (the PoW faucet's `/api`, `/ws`, `/js`; bushido-future's `/assets`) get their HTML,
  JS, CSS and JSON rewritten to carry the prefix. A referer-based fallback catches root paths built at run time.
  Redirects are rewritten, `/dojo` redirects to `/dojo/` so relative links resolve, and a sleeping upstream gives a
  502 with a retry hint.
- Mounted before `express.json()` so request bodies stream through untouched, and outside the `/api` rate limiter.
- All proxied sites now share the dApp's origin (and its browser storage). They are all the owner's own sites.
- Not verified: a full PoW mining session through the proxy (the faucet's captcha stops automated tests; the
  WebSocket pass-through is covered by a unit test with a fake upstream). The original onrender.com URLs keep working.

## A real `/healthz` for Render's health check

- `GET /healthz` now answers with JSON instead of the front page: `200` with `{ ok: true, checks: { server, site },
  uptimeSeconds, commit, time }` when the process is serving and `dist/index.html` exists; `503` when the built site
  is missing. `Cache-Control: no-store`. New module `server/healthz.js`, tests in `test/healthz.test.js`.
- Before this, `/healthz` fell through to the SPA fallback and always returned the 35 KB front page with `200`, so
  Render's health check (`healthCheckPath: /healthz`) could never fail, even with a broken server.
- It checks only this process, not Uniswap, Zerion or the RPCs: an upstream outage must not make Render restart a
  healthy server. Key status stays on `/api/health`. It returns no secrets or key values.
- Registered before the SPA fallback and outside the `/api` rate limiter, so Render's probes are never throttled.



## Bushido-Trades: the registration file lists its MCP tools and A2A skill

- The ERC-8004 registration file (`/.well-known/agent-registration.json`) now names the MCP tools
  (`prepare_swap_job`, `list_base_coins`) and the A2A skill (`base-swap-quote`), under both `tools`/`skills`
  (what 8004scan reads, seen on other agents) and `mcpTools`/`a2aSkills` (the ERC-8004 best-practice names).
- Why: 8004scan showed our MCP with no tools and A2A with no skills, and a service score of 0. A test keeps the
  lists in step with what `/mcp` and the agent card really offer.
- Not verified: 8004scan only re-reads on an on-chain URI event, so the owner must sign a refresh
  (`deploy/erc8004/refresh.html`). Whether the service score then rises is up to 8004scan.

## Bushido-Trades: the ETH signal job now takes $0.10 to $10

- The signal job's trade size is now $0.10 to $10 (was $1 to $10,000), and the default is $10 (was $100). The
  server (`parseJob`, `SIGNAL_MIN_USD` / `SIGNAL_MAX_USD`) and the Agent tab's terminal (`signal $10`) agree.
  Asked for by the owner as a first guard rail: small trades while the agent is new.
- Swap jobs (`{ sell, buy, amount }`) are unchanged: they are sized in the coin sold and have no dollar cap.
  The owner chose to limit the signal job only.

## Base: CADD (CAD Digital), now 118 coins

- Added CADD `0x16F93eBC5320C89EfC8701577efe49d14A276a06` (18 decimals), read on Base: name "CAD Digital Inc",
  symbol CADD, about 6.46M supply (an upgradeable proxy). KyberSwap from USDC: 0.07% loss at $20, 0.20% at $200;
  about $80K of liquidity (GeckoTerminal). Address given by the owner. Not on the Uniswap or Superchain token lists.
## Owner's coins: five on Monad (CHOG, four wrapped xStocks), five on BNB Chain, four on Avalanche

- Monad: CHOG, wNVDAx, wTSLAx, wMUx and wSPYx. BNB Chain: TWT (Trust Wallet), FLOKI, BabyDoge, THE (THENA) and
  LISTA (Lista DAO). Avalanche: JOE, COQ, PNG (Pangolin) and QI (BENQI). Added at the owner's request.
- Each was read on its own chain: contract code present, on-chain symbol matches, decimals as listed (FLOKI and
  BabyDoge have **9**). `npm run verify:chains -- --chain monad|bsc|avalanche` reports no failures.
- The four xStocks are not on Monad's official token list; the trending-coins screen (below) left them out for that
  reason. The owner chose to list them. Tokenised stocks can restrict who may hold them.
- Liquidity (KyberSwap from the wrapped native coin, `--prices`):
  - BNB Chain, loss at about $20 / $200: TWT 0.21% / 0.29%, FLOKI 0.49% / 0.59%, BabyDoge 0.25% / 0.26%,
    THE 0.49% / 1.32%, LISTA 0.73% / 0.91%. All five are over the usual 0.5% / 0.25% bar at one size or both
    (THE and LISTA most), so larger swaps will show more price impact. Listed anyway at the owner's request.
  - Avalanche, loss at about $20 / $200 (second run): JOE 0.30% / 0.31%, COQ -0.06% / 0.30%, PNG 0.38% / 0.21%,
    QI -0.17% / 0.25%. Close to the usual bar; JOE and COQ just over at $200.
  - GHO on Avalanche (the owner also asked for it) is real (`Gho Token`, 18 decimals) but KyberSwap had no route from
    AVAX on two tries, and only about 82k GHO exist there, so it was **not** listed: it could not be swapped.
  - Monad: not measurable on 2026-11-24. The check reported about -35% / -11% for **every** Monad coin, USDC and
    WETH included, so the reference price it compares against is off, not the pools. These five are unscreened.
- LINK on Monad (`0x76f257B1…10A9`, Chainlink LINK bridged over CCIP, on Monad's official token list) was looked up at
  the owner's request but **not** listed: about 2.9 LINK exist on Monad and KyberSwap had no route on two tries.
- Not verified: a real swap of any of the new coins; source-by-source quotes through the app's adapters.

## README: a real Bushido-Trades job, and the A2A/MCP endpoints

- README gets a "Bushido-Trades in action" section with the owner's phone screenshot of a real paid job (USDC to
  DEGEN: best quote 1inch ahead of 0x, the market regime, the trend warning, the Basescan payment link), saved as
  `docs/images/agent-job-degen.jpg`, plus where other agents reach it (A2A, MCP, x402) and its 8004scan page.
- The API reference row for the agent now lists `/a2a`, `/mcp` and which `.well-known` file is which.
- Docs only: no code change.
## MCP endpoint for Bushido-Trades

- New `POST /mcp` (`server/mcp.js`): an MCP server over Streamable HTTP (plain JSON replies, no SSE; `GET /mcp`
  answers 405; notifications get 202). Protocol versions 2025-06-18, 2025-03-26 and 2024-11-05.
- Two free tools, nothing charged or executed: `prepare_swap_job` (checks a swap against the Base coin list and
  returns the exact paid job body for `/api/agent/job` plus its x402 payment, 0.01 USDC on Base) and
  `list_base_coins` (the verified Base list, optional search). The job logic is shared with `/a2a`
  (`prepareJob` in `server/a2a.js`).
- The ERC-8004 registration file now lists an `MCP` service (`/mcp`, 2025-06-18). No on-chain change needed.
- Checked: 6 new tests; the official MCP TypeScript client (`@modelcontextprotocol/sdk` 1.17.0) connected to a local
  server, listed both tools and called both. Not verified: a specific AI app (Claude, Cursor, …) connecting to the
  live URL.
## A2A agent card and endpoint for Bushido-Trades

- `/.well-known/agent-card.json` is now an A2A (Agent2Agent 0.3.0) agent card: name, description, icon, one skill
  ("Best Base swap price", paid 0.01 USDC per job via x402), JSON-RPC at `/a2a`. A2A clients look for their card at
  exactly that path, which used to serve the ERC-8004 registration file.
- New `POST /a2a` (`server/a2a.js`): A2A JSON-RPC `message/send`. A request such as "swap 25 USDC to AERO" (or a data
  part `{ sell, buy, amount, taker }`) is checked against the Base coin list and answered with the exact job body
  and the x402 payment for `/api/agent/job`. Nothing is charged or executed there. Other methods get JSON-RPC errors.
- The ERC-8004 registration file stays at `/.well-known/agent-registration.json` and now lists an `A2A` service.
- Order matters: the registry's tokenURI for agent 1219431 must point at `agent-registration.json` BEFORE this
  deploys (owner sends `setAgentURI(1219431, …/agent-registration.json)`; both URLs serve the same file until then).
- Checked: 5 new tests (card, text parsing, message/send, data part and bad input, JSON-RPC errors); a local server
  served the card, answered `/a2a` and still served the registration file; the `setAgentURI` call simulated from the
  owner wallet succeeds. Not verified: a real third-party A2A client talking to it.
## Retired file for the duplicate ERC-8004 agent 1218803

- The owner's wallet registered Bushido-Trades twice on the Base Identity Registry: 1218803 first, then 1219431 (the
  live one). Both pointed at the same registration file, which only lists 1219431, so explorers showed two
  "Bushido-Trades" with one of them unlisted.
- New `/.well-known/agent-retired-1218803.json`: `active: false`, no x402, no pricing, named
  "Bushido-Trades (retired duplicate)", listing agent 1218803 and telling readers the live agent is 1219431.
- It takes effect when the owner sends one transaction from the agent's owner wallet:
  `setAgentURI(1218803, "https://bushido-dapp.onrender.com/.well-known/agent-retired-1218803.json")` on
  `0x8004A169…a432`. Simulated from the owner wallet against Base mainnet: it succeeds. Not sent from here.
## ERC-8004 registration file: real image, a browsable "web" service, agentWallet

- The registration file the Identity Registry points to (`tokenURI` of agent 1219431 =
  `/.well-known/agent-card.json`) had an empty `image` and a `web` service pointing at the paid job endpoint, which
  only answers POST behind x402, so explorers showed no image and a "web" link that opens nothing.
- Now: `image` is the app's 512 px icon (absolute URL); `services` lists `web` (the site), `x402` (the paid job
  endpoint) and `agentWallet` (`eip155:8453:` + the pay-to wallet, which is the agent wallet the registry already
  returns for agent 1219431). Nothing on-chain changes: the tokenURI stays the same URL.
- Checked: unit test updated; on-chain, `tokenURI(1219431)` is this URL and `getAgentWallet(1219431)` is the pay-to
  wallet. Not verified: how a specific 8004 explorer renders it until it re-reads the file.
## Android app mode: Back button, haptics, app styles and the dojo backdrop

- In the Android app (Tgood91/Bushido-dApp-android opens `/?source=pwa` in Chrome) the system Back button used to leave
  the app from any tab, and from an open coin/chain sheet, because tab switches replace the history entry. Now, in the
  app only, Back closes an open sheet first, then returns from another tab to Swap, and only then leaves the app.
  Closing a sheet with × or a pick also removes its Back step, so Back never has to be pressed twice.
- App mode (`src/android-app.js`) is Android plus a sign of the app: `?source=pwa`, an `android-app://` referrer or the
  installed PWA; remembered for the browser session. The website, desktop and iPhone behave exactly as before: there,
  tab switches still add no history entries.
- Short vibrations when a swap or bridge is confirmed (Android app only).
- App-only styles (`.android-app` in `Bushido-dApp/pwa.css`): safe-area padding, no pull-to-refresh (it could reload
  the page mid-swap), no grey tap flash, and the owner's Bushido art (frog samurai, Fuji, the eight virtue stones) as
  a darkened, fixed backdrop (`Bushido-dApp/backdrop.jpg`, 432 kB, loaded only in the app). It replaced a first
  picture whose "Decentralize" lettering could not be cropped cleanly on every screen. Anchored 20% from the left, a
  phone shows the whole frog and his sword; wider screens widen the view toward Fuji. The header, which sits straight on the art, gets a
  lighter subtitle and a text shadow so it reads over the cherry blossom.
- Samsung check (Playwright profiles): Galaxy S24 (also with Samsung Internet's user agent), A55, Z Flip 7, Z Fold 7
  folded and unfolded, Tab S9: app mode on, Back steps and sheet close correct, no sideways scroll, no page errors.
- Checked: `npm test` (new `test/android-app.test.js`), `npm run build`, and a production build in Playwright as a
  Pixel 7 with `?source=pwa`: tab → tab → Back lands on Swap; Back closes an open sheet and stays on the page; × does
  not leave an extra Back step; no page errors; the plain URL gets no app class and no extra history.
  Not verified: on a real Android phone in the TWA, and vibration (not observable in a headless browser).

## Trending coins: 6 on Base (now 117), 5 on BNB Chain (now 34), none on Monad

- Candidates: GeckoTerminal's trending pools (24 h, 3 pages) on Base, BNB Chain and Monad: 155 tokens. Each was read
  on its own chain (symbol, decimals, code), priced through KyberSwap from the wrapped native coin (loss under 0.5% at
  $20 and 0.25% at $200) and needed at least $10,000 of pool liquidity. `npm run verify:chains` reports no failures on
  Base and BNB Chain.
- Base: GOOGLc, MSTRc, METAc and ANTc (tokenised stocks at Coinbase's `0xB2000…` address family, like the other `…c`
  stocks; ANTc is a pre-IPO private-company token), TIBBIR and VELVET.
- BNB Chain: $BANANA (Banana For Scale), COLLECT, mubarak, TAG and BANK (Lorenzo).
- Monad: none. The 12 that passed the price test are all wrapped tokenised stocks (wNVDAx, wTSLAx, wSPYx, …) that are
  not on Monad's official token list, which the Monad list requires.
- Left out on Base although they passed: a second "AERO" (`0x3f5b…a4Ee`, about $18M liquidity, not the listed AERO),
  SOL (`0x3119…`, Base issuer unconfirmed), and a token named "Base" (`0x5eAa…`; no official Base token exists, and
  $52M a day of volume on $0.76M liquidity looks like wash trading).
- `test/agent-terminal.test.js` expects the new Base count (117). Not verified: no real swap of a new coin was sent.
## Links straight to a tab (`/#agent`)

- Owner's ask: a link that opens the Agent tab, to paste elsewhere. `https://bushido-dapp.onrender.com/#agent` now opens
  it; `#swap`, `#bridge`, `#intel`, `#bushido` and `#rewards` work the same way. Switching tabs updates the address
  bar (without adding history entries), so the current tab's link can always be copied. A plain URL still opens Swap.
- Checked: a production build in a 390px browser for `/#agent` and `/#rewards`, tab clicks updating the hash, and a hash
  change switching tabs; no page errors.

## Agent terminal: tell Bushido-Trades which coin you want your money in

- Owner's ask: a terminal where users tell the agent what coins to swap their money into. The Agent tab's chat is now
  a terminal (`src/agent-window.js`; reading and printing in `src/agent-terminal.js`, unit-tested). People type
  `swap 100 USDC to AERO`, `put $50 into ETH`, `buy VIRTUAL with 0.05 ETH`, `sell 0.1 ETH` (into USDC) or
  `signal $100` (the older ETH-signal job), plus `help`, `coins [search]`, `status`, `open`, `cancel`, `clear`.
  Quick-command buttons cover the common ones for phones.
- Coins are read against the verified Base list (`src/dex/chains.js`, 111 coins) on both sides, with a few common
  names (bitcoin -> cbBTC, dollars -> USDC). Nothing is guessed: an unknown coin gets "Did you mean AERO?", a missing
  amount gets "How much USDC?", "buy 100 AERO" (an amount to receive) is explained, dollars on a non-dollar coin are
  refused, and amounts are checked against the coin's decimals.
- A request becomes a plan first; only `hire` (or the Hire button) asks for the 0.01 USDC payment, with the same
  x402 flow as before (signature, no gas, collected only after the job runs). `open` hands the result to the Swap
  tab, which quotes it again and dry-runs it before any signature.
- Server: `POST /api/agent/job` also takes `{ sell, buy, amount, taker }` for any two coins on the Base list (checked
  before payment). The job asks every keyed source for that pair and returns the best and every answer, plus the
  market read: the regime, and when the agent tracks the coin (ETH, BTC, AERO, VIRTUAL, DEGEN) whether the trade goes
  with or against its trend. The `{ asset: "ETH", amountUsd }` job is unchanged. Terminal output is written as text,
  never HTML.
- Checked: 306 tests (new: the phrasings, amounts and refusals above against the real coin list; swap jobs on any
  pair with per-coin decimals; the with/against read; a paid swap job through the payment flow; a bad coin refused
  before payment). A 390px pass on a local server: greeting, a misspelt coin, a plan enabling Hire, `coins aer`, a
  quick command, a rendered result; no sideways scroll, no page errors. Not verified: a real paid swap job, and real
  quotes for other pairs (the quote keys are only on Render).
- README brought up to date: Base-first (Base is the default chain and wallet network), the Agent tab and its
  terminal, the agent and market-regime endpoints, Intel answering from live data instead of sample figures, and the
  new files in the project layout.


## Agent fix: market regime from Coinbase data (Yahoo Finance removed), so jobs can read ETH again

- The bug: on the live site every Agent job failed with "ETH price feed unavailable". The macro feed read everything
  (ETH, BTC, rates, the dollar, credit) from Yahoo Finance, and Yahoo refuses requests from Render's servers: a fresh
  read on the live site had 0 of 7 series. It never showed before because `/api/macro` did not exist until #48.
- Owner's call: drop Yahoo and rebuild on Coinbase data. The regime is now five markets traded on Base, from the
  majors out to the riskiest: ETH, BTC, AERO (Base DeFi), VIRTUAL (AI agents), DEGEN (memes). All five are listed on
  Coinbase (checked: each product online with daily candles), and Coinbase's public candles already work from Render
  (the Bushido tab uses them). Each market votes +1/-1 against its 26-day EMA; >= +3 RISK-ON, <= -3 RISK-OFF, else
  NEUTRAL; fewer than 3 readable is UNAVAILABLE (never guessed from a partial count).
- Backup: if Coinbase cannot answer for a market, its most liquid Base pool on GeckoTerminal (CoinGecko's on-chain
  data, also already used live by the Intel tab) is read instead. The pool lookup only runs when a backup is needed,
  because GeckoTerminal's public API allows about 30 calls a minute per IP.
- `server/market-data.js`: candles kept 30 minutes, up to two retries on 429/5xx (Retry-After honoured), the last
  good copy (marked stale) when a source still refuses; GeckoTerminal calls paced one at a time. The server fills the
  cache at start; the computed market is kept 5 minutes.
- The Agent tab pauses hiring ("Paused", before anyone signs) when the ETH series cannot be read. Job results say
  "Market regime: RISK-OFF (score -5, 5 of 5 markets)" and name the data source. Texts no longer claim a
  Druckenmiller macro read. `/macro.html` shows each market's source and how many were read, and its tables scroll
  inside their cards on a phone instead of the whole page.
- Checked: 296 tests (new: five markets from Coinbase with no GeckoTerminal or Yahoo request, RISK-ON/OFF/NEUTRAL,
  the GeckoTerminal backup after three Coinbase refusals with a single pool lookup, UNAVAILABLE below 3 markets, retry
  after a 429, the stale copy, cache lifetimes, hiring paused without market data). Live from this sandbox: all five
  markets from Coinbase in 0.4 s (RISK-OFF -5); a job ran through its market step to a quote request (ETH $1,602,
  HOLD_SHORT, CONFIRMED SHORT, sell $100 of ETH for USDC). A 390px pass on `/macro.html` and the Agent tab: no
  sideways scroll, no page errors. Not verified: the feed running on Render itself (after merge), and a paid job.

## Agent tab: hire Bushido-Trades with the keys already on Render (no Coinbase key needed)

- Owner's call: use the current infrastructure and only the keys already set on Render. Render has no Coinbase (CDP)
  key, so the agent's x402 payments are now collected by the server itself (`server/x402-local.js`) when no outside
  facilitator is set. The payer signs a USDC `transferWithAuthorization` (EIP-3009, no gas); the server submits it on
  Base from the one wallet key it already holds, the faucet burner (`FAUCET_PRIVATE_KEY`, `0x4342…9BdE`), which only
  pays the gas. The USDC goes from the payer straight to the fee wallet (`AGENT_PAY_TO`); the burner never holds it
  and cannot redirect it (the signature fixes `to` and `value`). `X402_SETTLER_KEY` can move this to another burner.
- Before any job runs, the payment is checked: payTo, amount, time window, the EIP-712 signature (ordinary wallets),
  the payer's USDC, that the authorization is unused, a dry run of the transfer from the burner (also checks smart
  wallets), and that the burner has the gas. A job that fails is not collected; a payment sent twice at once gets 409.
  Sends are queued one at a time (one key, one nonce sequence).
- The burner has 0.000114 ETH on Base today. One collection is about 87k gas (about $0.002 at today's fees), so that
  covers about 100 paid jobs. When it runs low, the Agent tab shows "Paused" with the reason and nothing is charged;
  top it up by hand like the faucet. `DISABLED_SOURCES=agent` switches hiring off; `/api/health` shows `agent: "self"`.
- The job now asks every keyed quote source on the server at once (0x, 1inch, Uniswap, Zerion; Uniswap and Zerion
  only when a wallet is given), returns the best and lists every answer. If none answers, the job fails and is not
  charged.
- Agent tab redesigned for talking to and hiring the agent: a profile (name, what it does, price, quote sources,
  status chip, ERC-8004 id once `AGENT_ID` is set), a conversation where each hire and its result appear, quick sizes
  ($50, $100, $500) and "Hire for 0.01 USDC". The opening message is built from the server's own price and sources.
- Checked: 287 tests (new: the settler's checks with real EIP-712 signatures, queueing, pending and reverted sends;
  what the tab signs is accepted by the settler; the best-of-all-sources logic; the 409 guard; result escaping). On
  Base, read-only (eth_call with a state override, nothing sent): a real signature from a throwaway wallet settles
  from the burner's address on the real USDC contract, a tampered one reverts, and an empty payer is refused before
  any job. Against a local server: an unfunded settler shows "paused", a signed payment from an empty wallet gets 402
  `insufficient_funds`, `DISABLED_SOURCES=agent` gives 503. A 390px browser pass on the production build: profile,
  greeting, quick sizes and a result bubble, no sideways scroll. Not verified: no real USDC payment has been collected,
  and no real 0x, 1inch, Uniswap or Zerion quote was fetched (their keys are only on Render).
- Vite dev mode (`npm run dev`) shows a page error from a dependency (`readable-stream` inside `@reown/appkit-siwx`
  reads `process.version`), which stops the page's script. Not caused by this change and not in the production build.


## Base is the main chain, made-up data removed, and an Agent tab for paid Bushido-Trades jobs

- Base is the default everywhere the app used to start on Monad: AppKit's `defaultNetwork` (a freshly connected wallet
  is moved to Base), the Swap tab (0.01 ETH to USDC), the Bushido tab's swap panel fallback, and the Intel tab (Base is
  the chain used when a question names none; starter questions are about Base). The Dojo, the faucet and the bridge's
  Base-to-Monad default are unchanged, because their contracts and purpose are on Monad.
- Made-up data removed, per the owner: the Intel tab's canned "sample" answers (`server/Dex-intellegence.js`, fixed
  SQL results and charts) are deleted; a question live data cannot answer now gets a plain "I only answer from live
  data" reply. Virtue scores no longer default to an invented 50% when the registry is not connected: they are `null`,
  shown as "—" with "virtue registry not connected", and the Seykota and macro virtue gates stay "not checked" /
  "unknown" instead of being decided by that invented number. The unused thirdweb mockups in the repo root
  (`custom-wallet-buttons`, `walletConnect`, `walletModalConnect`, with `"...."` client IDs) are deleted. Test doubles
  in `test/` stay: they never reach users and CI depends on them.
- `/api/macro` added: `public/macro.html` was live but called a route that did not exist; it now gets the real
  macro feed from `server/macro.js`.
- New Agent tab (`src/agent-window.js`, pure helpers in `src/agent-core.js`): runs a paid Bushido-Trades job from the
  connected wallet. It reads the price from the server, checks USDC on Base from our public RPCs, moves the wallet to
  Base, and asks for a signature (EIP-3009 `TransferWithAuthorization`, no gas) for exactly the server's price, refusing
  anything that is not x402 `exact` on Base or is over 1 USDC. The result shows the verdict, regime, Seykota trend,
  quote and the payment on Basescan. "Open in Swap" hands the trade to the Swap tab, which quotes and dry-runs it
  before any transaction is signed. While the server has no facilitator, the tab says payments are not on yet and the
  button stays off.
- Checked: 269 tests (new: a real EIP-712 signature over the typed data recovers to the payer; requirement checks;
  result display); build; a 390px-wide browser pass on the built app against a local server: Swap opens on Base with a
  live ETH to USDC quote, the Agent tab fits with no sideways scroll and shows the payments-off state, "Open in Swap"
  filled USDC to ETH and got a live quote, the Intel tab gave the plain reply, `/api/macro` and the null virtue scores
  answered. Not verified: no wallet was connected, no payment was signed or settled, and no paid job has run.


## Bushido-Trades: paid ERC-8004 agent endpoint (x402, 0.01 USDC per job on Base)

- New `POST /api/agent/job` (`server/agent-job.js`). One job = the Druckenmiller macro regime blended with the Seykota
  EMA trend for ETH (`server/macro.js`, unchanged except `blend` is now exported), plus a 0x swap quote on Base in that
  direction: USDC to WETH for a long, WETH to USDC for a short, nothing for a neutral or conflicted verdict. Body:
  `{ asset: "ETH", amountUsd: 1-10000 (default 100), taker? }`; with a `taker` the quote includes an unsigned
  transaction for that wallet to sign. The server never holds funds.
- Why: the agent is being registered on the ERC-8004 Identity Registry on Base (`0x8004A169…a432`) with this URL as
  its service endpoint and a price of 0.01 USDC per job, so the URL has to exist and has to charge.
- Payment is x402 v1 (`exact`, USDC on Base, to `0xBA39…b111`, the existing fee wallet). Unpaid requests get 402 with
  the requirements. Paid requests: verify, run the job, then settle; a job that fails is never settled, so the caller
  is not charged, and a settle failure returns 402 with no result. Bad input gets 400 before any payment is touched.
- Facilitator: Coinbase CDP's x402 facilitator, signed per request with the CDP key the server already uses
  (`CDP_API_KEY_ID` / `CDP_API_KEY_SECRET`). `X402_FACILITATOR_URL` overrides it. With neither, the endpoint answers
  503 and charges nothing. `/api/health` shows `keys.agentPayments`. Optional env: `AGENT_PAY_TO`,
  `AGENT_PRICE_USDC`, `AGENT_PUBLIC_URL`, `AGENT_ID` (adds the registry back-reference to the agent card).
- `GET /api/agent/job` describes the job; `GET /.well-known/agent-card.json` (and `agent-registration.json`) serves the
  ERC-8004 registration file.
- Checked: USDC (`name` "USD Coin", `version` "2", 6 decimals) and WETH (18) read on Base; 14 unit tests with fakes
  (402 flow, verify/settle order, no charge on failure, long/short/none quotes, CDP vs custom facilitator); the
  server run locally answered all four routes; the live macro feed returned data (RISK-OFF, ETH CONFIRMED SHORT).
  Not verified: no real payment was made; the CDP facilitator was never called (no CDP key here, and Render's health
  shows `coinbase: false`); no real 0x quote was fetched (no 0x key here).








## Swap: prefer Velora when it is within 0.20% of the best quote, and always show the fee

- Owner's call (Brief C): the automatic route is Velora whenever its quote is at least the best quote minus
  `VELORA_PREFER_THRESHOLD_BPS` (20 = 0.20%), because Velora pays the partner fee to the fee wallet inside the swap.
  Otherwise the best quote, as before. No Velora quote (for example on Monad): the best, no special case. A source the
  user taps always wins and survives re-quotes for the same pair. Logic in `src/dex/route-pick.js` (one constant),
  used by `renderQuotes` in `src/main.js`. Quote fetching and every source's parameters are unchanged.
- Never silent: when Velora is picked but is not the best, an amber line under the route says so, e.g. "Velora route
  (within 0.2% of best; this quote is 0.04% below it) · includes 0.25% partner fee". The BEST badge stays on the
  real best quote.
- The swap screen had no fee disclosure at all, so the quote details now have a "Fee" row: "0.25% Bushido fee, already
  included in this quote" for Velora, KyberSwap, 0x and 1inch, and "No Bushido fee on this route" for the others.
- Checked: unit tests for the threshold edge, Velora-best, no Velora, manual pick and a sub-0.01% gap; a run of the
  built app against live Base quotes (0.05 ETH to USDC) picked Velora 0.04% behind KyberSwap and showed the label;
  tapping Aerodrome selected it, removed the label and kept it after a re-quote. Not verified: the 0x and 1inch fee
  shown assumes Render's FEE_BPS is unset (default 25); no real swap was sent.
## Base: 73 more coins (now 111), including tokenised stocks

- Candidates: 523 Base tokens from the Uniswap and Superchain token lists and GeckoTerminal's busiest Base pools.
  Each was read on Base (symbol, decimals, code) and priced through KyberSwap from ETH (loss under 0.5% at $20 and
  0.25% at $200); 45 passed. The owner then ruled out anything under $10,000 of pool liquidity (GeckoTerminal's
  total reserve across Base pools). `npm run verify:chains -- --chain base` reports no failures.
- Added: superOETHb, ZORA, wstETH, msETH, MORPHO, msUSD, PAXG, UNI, WBTC, rETH, KNC, DOLA, crvUSD, eUSD, XSGD, jEUR,
  tGBP, PROS, QUID, VFY, EDGE, LMTS, FUN, AXIS, AX1, INFI, cbLTC, deSPXA (tokenised S&P 500 fund) and 11 tokenised
  stocks: AAPLc, AMDc, AMZNc, AVGOc, HIMSc, MSFTc, MUc, NFLXc, NVDAc, SKHYc, SNDKc.
- Left out although they passed the price test: CHAR (about $4,000 of liquidity); DXTR (just over $10,000 of
  liquidity but about $1.7M a day of volume, a wash-trading pattern); SOL, HYPE and ICP on Base (big names whose
  Base issuer could not be confirmed, so a lookalike is possible); and a second token called AERO
  (`0x3f5b…a4Ee`, about $19M of liquidity) that is not the AERO already listed (`0x9401…8631`). Worth checking
  whether Aerodrome has moved to a new token. Coinbase's cbADA and cbMEGA failed the price test.
- Then, at the owner's request ("don't worry about liquidity, finish 111 tokens"), 34 more from the coins that
  have a KyberSwap route but miss the loss rule, kept to under 2% loss at $20 and $200 and taken in order of pool
  liquidity: cbADA, SPCXc and BEc (tokenised stocks), ADS, POD, KTA, MAG7.ssi, FAI, BNKR, HUNT, apxUSD, NOCK, ROLL,
  TOSHI, FLOCK, SAPIEN, AVNT, YFI, AIXBT, GHST, doginme, MAMO, REPPO, B3, KEYCAT, Basecat, PARTI, AWE, CHECK,
  DEGEN, TRUST, OPG, RECALL, CP. Expect more price impact on these. Still left out: coins with no route, broken
  prices (100% loss or large gains, a sign of a trap token), a token named "Claude", and UP (two different tokens
  share the symbol on Base).
- Not verified: the tokenised stocks' issuer (they share the address pattern of Coinbase's cbHYPE and cbZEC, but no
  official source was checked) and which countries may hold them; no real swap of a new coin was sent.
## Faucet: 0.5 MON to any wallet, once every 4 hours

- Owner's call: the faucet now pays **0.5 MON** (was 0.05 by default, 0.1 on the live site) to **any wallet,
  whatever it holds or has done**, once every 4 hours (`FAUCET_COOLDOWN_HOURS`, default 4). The old rule (only
  wallets with no transactions and under 0.02 MON) is gone, and so is `FAUCET_MIN_BALANCE_MON`.
- The same 4-hour wait applies per visitor IP, so one visitor cannot claim again by switching to a fresh wallet. The
  daily cap (100) and the reserve stay. A refused claim says when the next one is allowed ("You can claim again in
  2h 5m"), and the ponds on the Rewards and Bushido tabs show that, greyed out.
- Trade-off, plainly: the waits are kept in the server's memory, so every deploy or restart clears them, and someone
  using many networks can claim more often. The faucet wallet's balance stays the hard limit: at 0.5 per claim,
  a 0.64 MON wallet covers no claim at all (it stops below drip + 0.1 reserve) until it is topped up.
- The live site sets `FAUCET_DRIP_MON=0.1` in Render, which overrides the new default: it must be changed to 0.5 (or
  removed) there for the new amount to apply.
- Tests: faucet rules rewritten for the new behaviour (any balance, 4-hour wait per wallet and per IP, wait shown).
  Not verified: no real claim was sent from this environment.
## Intel: ride out GeckoTerminal's rate limit

- GeckoTerminal's free API allows about 30 calls a minute per address and was refusing the live server (429), so
  "Top pools" and "Most traded tokens" questions often showed "Live data could not be read".
- Now: GeckoTerminal answers are kept 15 minutes (its per-chain DEX list 6 hours; other sources still 5 minutes);
  a refused read (429, 5xx, timeout) waits 2 seconds and tries once more; identical requests from several visitors
  share one call; and if it is still refused, the last copy read in the past 24 hours is shown, labelled amber
  "Saved copy from GeckoTerminal · read HH:MM (the source is busy right now)". The "read" time is now the time the
  figures were actually read, not the time of the question. With no saved copy it still says plainly it could not read.
- Checked: unit tests for the retry, the 15-minute cache and the stale copy; a live run from this environment answered
  "Top pools on Base", "Most traded tokens on Monad" and "Top pools on Monad". Not verified: how often Render's address
  is refused after this change (to be seen on the live site).
## Bushido tab: the Dojo pond is the starter-MON button too

- When a connected wallet can claim free starter MON, the koi pond in the "Your Dojo" card (Bushido tab) becomes the
  claim button, with the same frosted label as the Rewards tab's pond ("Get 0.1 free MON for gas", "Working…" while it
  runs). It replaces the separate blue button that sat above the pond, so there is one place to tap, and the faucet
  note shows under the pond. A successful claim now also refreshes the wallet balances, like the Rewards pond does.
- When the wallet cannot claim (already has gas, or the faucet is off), the pond is just the garden, as before.
- Rewards tab: the faucet pond used to disappear for a connected wallet that already has MON, so most connected
  visitors (including the owner) never saw it. It now stays on screen, greyed out, labelled "No claim needed" with the
  reason underneath; it is only absent when the faucet is switched off. (`src/faucet-button.js`, test updated.)
- Not verified: the claim was not exercised with a real wallet, and the card only shows when a wallet is connected,
  so it was not seen in a browser from this environment (tests and build only).
## Velora partner fee now actually paid (direct transfer)

- The Velora quote and build calls sent `partner` and `partnerFeeBps` but never `partnerAddress`, which is the field
  Velora pays out to, so no fee was ever collected on Velora swaps (no fee leg on-chain, Fee Claimer balance 0).
- Both calls now send `partnerAddress` (the fee wallet in `src/dex/fee.js`); the quote also carries `partnerFeeBps`
  so the price shown already includes the 0.25% fee; the build call sets `isDirectFeeTransfer: true`, so Velora sends
  its 85% share (about 0.2125% of the trade) to that wallet inside the swap itself.
- Checked against Velora's live API on Base (USDC to WETH, $20): the quote returns `partnerFee: 0.25`, the build call
  is accepted and its calldata contains the fee wallet. Not verified: no real swap was sent from here, so the fee
  transfer has not yet been seen on-chain.
## Unreleased: 9 more coins on Optimism, BNB Chain and Avalanche
**What:** `src/dex/chains.js` gains `USDC.e`, `wstETH`, `rETH` and `USX` on Optimism; `XVS`, `RHEA`, `SPACE` and `UP` on BNB Chain; `XAUt0` on Avalanche.
**Why:** this finishes the owner's import file. The first pricing run for Optimism and BNB Chain was stopped partway, leaving 195 candidates unpriced; they have now all been priced. Of those 195, 8 pass the usual rule (read on the chain, then under 0.5% loss at about $20 and 0.25% at about $200 through KyberSwap from the native coin); 138 are too thin and 49 have no route. `XAUt0` on Avalanche had passed in the first run and was left out of the last change.
**Naming:** Optimism's bridged USDC calls itself plain `USDC` on-chain, so it is labelled `USDC.e` to keep it apart from native USDC. The token the list calls `UNITAS` on BNB Chain has the on-chain symbol `UP`, which is the label used.
**Verified:** `npm run verify:chains` reads every listed coin on its chain with no failures; tests and the build pass.
**Not verified:** no real swap of a new coin was sent, and selling each coin back was not tested (prices were checked buying from the native coin only). `USX` and `XVS` priced slightly in the buyer's favour at $20 (KyberSwap's dollar values for small coins are approximate).

## Unreleased: 41 more coins on Base, Monad and BNB Chain, a searchable coin list, and a live Intel tab
**What, coins:** Base's list in `src/dex/chains.js` grows from 2 to 38 and Monad's from 20 to 22. Base gains cbBTC, USDT, DAI, cbETH, AERO, VIRTUAL, AAVE, EURC, USDbC, tBTC and 26 more; Monad gains EURW and USDat. BNB Chain gains AAVE, ASTER and DNA, the three from the import file that passed before that check was stopped.
**How they were picked:** two candidate sets. The owner's import file (Uniswap and SushiSwap token lists, 2,216 entries, 208 of them on Base and Monad), and the busiest pools over the last 14 days on GeckoTerminal for Base and Monad, with SushiSwap's Base pools and PancakeSwap's Monad pools pulled separately. Every candidate was then read on its own chain (symbol, decimals, contract code) and priced through KyberSwap from the native coin: under 0.5% loss at about $20 and 0.25% at about $200, the same rule as the Monad list. Most failed that rule (on Base: 139 too thin, 57 with no route). `FLUX` and `WMTX` were dropped because the file's decimals did not match the chain. **Passed the price rule but left out:** on Monad, eight tokens that are not on Monad's official token list, which this list has always required (tokenised stocks NVDAx, TSLAx, SPYx, wNVDAx, wTSLAx, wMUx, and the wrappers wnUSDT0 and wnAUSD); on Base, four tokenised stocks (SNDKc, MSTRc, SPCXc, NVDAc), in line with the README's rule against tokenised funds, and two little-known tokens from SushiSwap's pools (BCDB, MACP) whose issuers could not be confirmed and which were not tested for selling back. A Base token calling itself `Anthropic` also passed the price rule and was left out: its issuer could not be confirmed and it carries a real company's name.
**What, coin list:** the pop-up list (`src/token-picker.js`) gets a search box when it holds more than 12 entries, because Base and Monad no longer fit on one screen.
**What, Intel tab:** new `server/intel-live.js`. Questions about DEX volume, pools, most-traded tokens, chain comparisons and Merkl rewards are now answered from live, keyless data: DeFi Llama (DEX volume, with a 14-day column, and TVL), GeckoTerminal (pools, one DEX's pools on a chain, tokens) and Merkl (live reward campaigns, ranked by rewards paid per day, with the best rate taken only from campaigns holding at least $100K). Live answers carry a green "Live data from ..." label with the time read; a failed read says so and shows no figures; answers are cached for five minutes. Anything else still gets the older canned answers under the amber "Sample data" label.
**Why:** the owner asked for the highest-volume coins on Base and Monad and for an Intel tab that knows real numbers, including Merkl. The sample answers were fixed figures from September.
**Verified:** `npm run verify:chains` reads every listed coin on its chain with no failures; 9 new tests (`test/intel-live.test.js`, one more in `test/token-picker.test.js`), 238 pass; the build succeeds. Seven real questions were run against the three services and six returned real figures.
**Not verified:** "PancakeSwap on Monad" in the Intel tab was refused by GeckoTerminal's rate limit during testing and has not been seen working live. No real swap of any new coin was sent. Prices were checked buying from the native coin only: selling each new coin back was not tested. About 195 Optimism and BNB Chain candidates from the import file were never priced (that check was stopped partway), and 1 Avalanche coin that passed is not in this change.

## Unreleased: Base Builder Code attribution (ERC-8021)
**What:** transactions the app sends **on Base** now carry the project's Builder Code (`bc_zjp6vs17`, project Bushido-gang-dex) as an ERC-8021 suffix on their calldata. New `src/attribution.js` builds the suffix with `Attribution.toDataSuffix` from `ox/erc8021` (as Base's spec says) and exposes `withBuilderCode(tx, chainId)`, which adds it only for chain 8453 and never twice. Applied to: Swap tab swaps, the Bushido tab's swaps, token approvals (`approveToken`), and the Stargate bridge transaction. `ox` 0.14.59 added as a direct dependency (the version viem already ships).
**Why:** Base attributes onchain activity to a registered project by this suffix; the Base App adds it by itself, but every other wallet and browser needs the app to add it. Contracts ignore trailing calldata, so the call is unchanged. The suffix is added before the dry-run, so the simulated call is exactly the signed one.
**Why not the spec's viem/wagmi setup:** the app sends through ethers and Reown AppKit, with no viem wallet client or wagmi hooks to configure, so the suffix is appended by hand. viem is present only as a dependency of AppKit (2.55 and 2.57, both above the 2.45 the spec asks for).
**Left out on purpose:** Relay deposits (Relay matches a deposit by its calldata, so extra bytes could break the match; not tested), NEAR Intents deposits (plain transfers to a deposit address), the Stargate bridge's own approval, Merkl claims, 1inch Fusion (a signed order, not a transaction), and everything on other chains. No Coinbase smart-account or `sendCalls` path exists in the app.
**Verified:** 4 new tests (`test/attribution.test.js`): the suffix decodes back to the code, ends in the 8021 marker, Base only, not doubled. A USDC `approve` carrying the suffix dry-runs successfully on Base. 229 tests pass; the build succeeds.
**Not verified:** no real transaction was sent, so the suffix has not been seen on Basescan or in Base's attribution checker, and the Base dashboard has not been checked. Aggregator router calls with the suffix were not dry-run (that needs a funded wallet).

## Unreleased: the app now waits properly while a token is being approved
**What:** a shared wait function, `waitForAllowance` (`src/wait-allowance.js`), used after every token approval: the Swap tab's Approve button and the Stargate and Relay bridge flows. It polls our own RPC until the allowance covers the amount (12 tries, 1.5 seconds apart), retries a failed read quietly, and reports whether the approval showed up. The Approve button now says "Approve USDC in your wallet…", then "Approval sent. Waiting for the chain to show it…", then "Approved ✓". If the chain still has not shown it after about 18 seconds it says so in amber instead of red.
**Why:** two problems. First, a bug: the Swap tab waited on the approval twice (`approveToken` already waits for the transaction, then the button called `.wait()` on the result, which has no such method), so a successful approval could end with a red "Approval failed". Second, the wallet's RPC and ours can be a block apart, so right after an approval our next read or dry-run could still see no allowance and report a revert that was not real. Relay already had a private loop for this; Stargate and the Swap tab had nothing.
**Verified:** 4 new tests in `test/wait-allowance.test.js` (already approved, appears after a few polls, a failed read is retried, gives up cleanly); 225 tests pass; the build succeeds.
**Not verified:** no real approval was sent (no wallet here), so the on-screen messages have not been seen in a wallet browser.

## Unreleased: 12 more Avalanche coins in the swap list
**What:** Avalanche's list in `src/dex/chains.js` grows from 5 to 17: sAVAX, avUSD, WBTC.e, LINK.e, DAI.e, EURC, SolvBTC, USDC.e, USDT.e, FRAX, AUSD and axlUSDC.
**Why and how they were picked:** candidates came from LFJ's (Trader Joe's) published Avalanche token list (156 coins), ranked by how much value DeFi Llama's pool data shows sitting in Avalanche pools that hold each coin, and cross-checked against SushiSwap's Avalanche list. The 31 with real pool value were then read on Avalanche itself (symbol, decimals) and priced on KyberSwap buying $20 and $200 with USDC. Only coins under 0.5% loss at $20 and 0.25% at $200 were kept, the same rule as the Monad list.
**Left out, with the reason:** JOE, AAVE.e, XAVA, COQ, QI, BEAM and savUSD (over the $200 limit, 0.3% to 1%); ggAVAX, rsAVAX, HUSKY, HERESY, SHRAP and PRIME (thin, 1% to 56%); SOL, WBTC and YAK (KyberSwap's dollar figures for them were nonsensical, so the loss could not be measured).
**Verified:** `npm run verify:chains` reads all 17 on Avalanche with no failures; 221 tests pass; the build succeeds.
**Not verified:** the new coins were priced through KyberSwap only, not through each of the app's other sources; no swap was sent; explorer links were not opened by hand; no browser pass on the picker.

## Unreleased: NEAR Intents stops using retired token ids (Avalanche, BNB Chain, Polygon)
**What:** `server/near.js` now drops every entry 1Click marks "(DEPRECATED)" before the token list is used (`isDeprecated`). The Bridge tab's Avalanche list is now exactly AVAX, USDC and USDT with the current Omni ids (`nep141:avax.omdep.near`, `nep141:avax-0xb97e….omdep.near`, `nep141:avax-0x9702….omdep.near`); BNB Chain loses its retired duplicates the same way. A test fixture that still named a retired Avalanche id was updated, and one test was added.
**Why:** after NEAR's November 2026 upgrade, 1Click's `/v0/tokens` lists each Avalanche, BNB Chain and Polygon coin twice: the retired HOT `nep245` id first, then the Omni `nep141` replacement. Our lookup took the first match, so quotes for those chains were being built on the retired id, and the picker showed each coin twice (once as "AVAX(DEPRECATED)"). Nothing is hard-coded: ids, addresses and decimals still come from the live list. The filter keys on the "(DEPRECATED)" marker, not on the `nep245` prefix, because Monad, Optimism and others still use live `nep245` ids.
**Checked, no change needed:** no code calls the closed Bridge API (deposit addresses come from the 1Click quote), and status handling reads only 1Click's `status` field, never `nearTxHashes`.
**Verified:** against the live 1Click API through the app's own server: Avalanche lists the three coins once each; dry quotes AVAX (Avalanche) to USDC (Base) and USDC (Base) to AVAX; direct 1Click dry quotes AVAX to USDC and USDC to AVAX on Avalanche (the app itself only bridges between different chains); Monad's list unchanged. 221 tests pass.
**Not verified:** no real bridge was sent; no browser pass on the picker (checked through `/api/near/tokens`, which feeds it).

## Unreleased: Relay added as a bridge provider (and Ink and Unichain can now be bridged)
**What:** a fourth bridge provider, Relay (relay.link), in the Bridge tab. It covers Base, Optimism, Ethereum, Monad, Arbitrum, Avalanche, BNB Chain, **Ink and Unichain**; until now no provider here reached Ink or Unichain, and Avalanche to Monad had no route. New `server/relay.js` with `/api/relay/tokens`, `/api/relay/quote` and `/api/relay/status`, a Relay flow in `src/bridge.js`, and two Relay canary routes (Base to Monad, Base to Ink) on the health strip. Provider order is NEAR Intents, Stargate, Relay, Aori, so existing routes keep their current default.
**Why:** Relay's public API needs no key and quoted every chain pair tried in well under a second. It works by having the wallet send ordinary transactions (an approval for ERC-20s, then one deposit into Relay's depository contract); a solver pays out on the destination chain.
**The safety check:** the wallet is about to sign what a third party returned, so the server refuses a quote unless every transaction in it is what the user asked for (`checkRelayQuote`): on the origin chain, from the user's wallet, to a contract Relay itself publishes for that chain, for exactly the amount entered (approvals are exact, never unlimited), with the user's wallet as recipient and refund address. Signature steps and any unexpected step are refused. Only `to`, `data`, `value` and `chainId` are passed on to the browser. In the browser a fresh quote is taken when Bridge is pressed (quotes go stale in seconds; a move of more than 1% stops and shows the new amount), and each transaction is dry-run on our own RPC before the wallet is asked to sign.
**Verified:** these routes against the live Relay API through the app's own server code (Base USDC to Monad MON, Base ETH to Ink ETH, Ink ETH to Unichain USDC, Monad MON to BNB USDC, and the "amount too small" error); the checked deposit transaction dry-runs successfully on Base; the health strip shows Relay live; the Bridge tab at phone width lists Ink and Unichain and offers Relay. 10 new tests in `test/relay.test.js` and `test/bridge-route.test.js`.
**Not verified:** no real bridge was sent (no wallet here), so the signing, status polling to "success" and the refund path have not been exercised with real funds. The token list is Relay's own solver list, not our verified table. The published-contract check compares two Relay endpoints, so it catches a wrong or tampered quote but not Relay itself changing both.

## Unreleased: dependency updates (in-range only)
**What:** refreshed both lockfiles (`package-lock.json`, `server/package-lock.json`) for a named set of packages only. No `package.json` range changed and no major version moved. Front end: postcss 8.4.49 → 8.5.32, autoprefixer 10.4.20 → 10.6.2, @vitejs/plugin-react 4.3.4 → 4.7.0, tailwindcss 3.4.17 → 3.4.19. Server: express 5.2.1 → 5.3.0, dotenv 18.0.6 → 18.0.10, and the patched body-parser 2.4.0, qs 6.17.1 and follow-redirects 1.16.3.
**Why:** `npm audit` reported 23 issues in the front end and 6 in the server. This clears the ones that have a compatible fix: the server goes from 6 to 3 (the body-parser and follow-redirects highs and the qs moderate are gone) and the front end from 23 to 22 (postcss, 4 advisories). Checked the way CI runs it (Node 20, clean `npm ci`): 210 of 210 tests pass, `npm run build` succeeds, the server starts and answers `/api/health`.
**A trap found on the way:** a blanket `npm update` was tried first and broke CI. It moved the Coinbase SDK chain (@coinbase/cdp-sdk 1.60 → 1.61, which pulls @solana/errors 8 and commander 15), and commander 15 requires Node 22.12 or newer. That chain is an *optional* dependency of the wallet library, so on Node 20 npm silently skipped all of it, including `axios`, which the 1inch Fusion SDK imports; `test/fusion.test.js` then failed to load. Nothing warned at install time. So this change updates packages by name and leaves the Coinbase SDK where it was (1.60 in the front end, 1.58 on the server). Before updating it, move CI and the host to Node 22.
**Still reported by `npm audit`, left on purpose:** zod (no fixed version is published for the range Reown AppKit and the CDP SDK use; AppKit is already at its newest, 1.8.24); Vite 5 and esbuild (the fix is Vite 8, a major upgrade; the advisories are about the dev server, not the built site); the 1inch Fusion SDK chain (ws, an older ethers), where npm's only "fix" is a downgrade to 2.4.5. npm also offers downgrades of appkit-siwx (to 1.5.3) and cdp-sdk (to 1.7.0); not taken. React 19, Tailwind 4, Vite 8 and lucide-react 1.x are major upgrades and belong in their own changes.
**Not verified:** a real wallet connection or a real swap.

## Unreleased: Dojo Pass perks, verified
**What:** a wallet that holds a Dojo Pass can unlock a 3× quote allowance (the cap on how many price lookups it can make per minute). One free signature (no transaction, no gas) lasts 7 days. The card shows the button, then "Pass perks are on until …".
**Why:** perks need the server to *trust* that a visitor holds a pass, and a wallet address alone proves nothing. So the wallet signs a short plain message, the server checks the signer and asks Monad itself whether that wallet holds a pass, then issues a signed token the limiter honours. The message is time-stamped (5 minutes) so it can't be replayed, the token can't be forged or edited, and it only raises a request limit: it never touches funds. Set `PERKS_SECRET` in Render so tokens survive restarts (without it, holders re-sign after a restart); `PERK_QUOTE_MULTIPLIER` changes the 3×.

## Unreleased: fix a stray closing tag that pushed the whole app out of its page wrapper
**What:** removed one stray `</div>` in `index.html`. The page's main wrapper (`.container`) was closing right after the Connect row, so the tab bar and every tab below it sat outside the wrapper.
**Why:** that stray tag was left behind when the short-lived header faucet button was removed (the pond change). Effects on the live site: an extra 80px gap under the Connect row on phones (the wrapper's bottom padding), and on desktop the app lost the wrapper's 560px width limit and centring. Fixed by deleting the tag. Measured in a browser before and after: the gap goes from 96px to 16px, and on a 1280px screen the app is back in its centred 560px column. New test `test/page-structure.test.js` fails if the wrapper is ever closed before the tab bar (checked: it fails on the broken page and passes on the fixed one).

## Unreleased: repo knowledge baked in for integrations (CLAUDE.md, refreshed skills, a live chain check)
**What:** a new root `CLAUDE.md` (commands, how the owner works, hard rules, the data-verification rule, where things live, known gaps) and refreshed skill files in `dex-skills/`: `dex-chain-config` (rewritten around the real add-a-chain process and verification), `dex-swap-engine` (the real function names, server-side 0x, the dry-run rules), `dex-bridge`, `dex-audit`, `dex-test` and `dex-deploy` (stale claims corrected) and a new `dex-dojo-faucet` (the Dojo contracts, pass perks, faucet and pond button). Also `npm run verify:chains` (`scripts/verify-chain-data.mjs`), a read-only live check of the chain table, and `test/docs-links.test.js`, which fails if the docs name a file that doesn't exist.
**Why:** so any assistant or developer opening the repo gets the project's rules and recipes automatically, without building a separate agent. The old skill files had drifted and some guidance was now wrong or harmful: they called 0x's key browser-safe (it is server-side), said `TRUST_PROXY=1` for nginx only (it is 3 on Render), named functions that don't exist (`executeSwap`), described a Vitest/msw setup the repo doesn't use, and listed a NEAR key variable that isn't read. The new checker turns the by-hand verification done for the Monad, BNB and Avalanche coin lists (and the Stargate audit) into one command: run now, it passes on all seven chains (every RPC, every token's code and decimals), and a deliberately wrong decimals value or a bad checksum makes it fail with exit code 1. Specific personal wallet addresses are left out of the docs (they describe roles instead).

## Unreleased: the chain pills become one menu button
**What:** the row of seven chain pills on the Swap tab, and the one in the Bushido swap panel, is now a single button showing the current chain (with its colour dot and a hamburger icon). Tapping it opens a "Choose network" list with every chain and the active one outlined. Picking one switches chains exactly as the pills did.
**Why:** with BNB Chain and Avalanche added there were seven pills, which already scrolled sideways on a phone. One button keeps the screen calm and gives the list room to grow. It reuses the same slide-up sheet as the coin and bridge dropdowns, so it behaves the same everywhere and works in wallet browsers that never show native pickers. Checked in a phone-sized browser: the menu lists all seven, the pair follows the pick (BNB → USDC, AVAX → USDC), Escape closes it, and in the Bushido panel picking Avalanche made the wallet switch networks (so the wallet library accepts the new chains).
## Unreleased: swaps on BNB Chain and Avalanche
**What:** the Swap tab and the Bushido swap panel now work on BNB Chain and Avalanche (7 chains in all). BNB Chain: BNB, USDC, USDT, BTCB, ETH, CAKE. Avalanche: AVAX, USDC, USDt, BTC.b, WETH.e. Quotes come from LI.FI, KyberSwap, Velora, 1inch and 0x. The wallet can switch to either chain, and the Bushido panel opens each with a small first amount (0.01 BNB, 0.1 AVAX).
**Why:** the bridges already move money to BNB Chain and Avalanche (Stargate, Aori, NEAR), so people arrive there with funds and nothing to do with them in the app. Nothing was added from memory: each chain's RPCs were tried, every token was read on its own chain (symbol, decimals) and priced through KyberSwap at about $20 and $200 (keeping under 0.5% and 0.25% loss; JOE on Avalanche missed that and was left out), and each source was run through the app's own quote code against the live server: all five quoted within about 0.3% of each other (0.03 BNB → about 20.9 USDC; 2.5 AVAX → about 20.4 USDC). BNB's USDC and USDT have **18 decimals**, the same trap that broke Stargate from BNB, so a test pins it. Zerion refused the test request and Uniswap's code excludes these chains, so both stay off there until verified; Fusion is not offered (it can't sell the native coin). New test: `test/chains-table.test.js` checks every chain's data (valid addresses, decimals, RPC count, sources). It also found that Ink has only one RPC, a gap that is not fixed here.
**Not yet verified:** a real swap transaction on either chain (needs a wallet with BNB or AVAX), and the BscScan and Snowtrace links, which block automated requests, as MonadVision does.

## Unreleased: fix the Stargate token table (9 of 15 entries were wrong)
**What:** corrected the hand-copied Stargate token table in `server/stargate.js`. Eight token addresses were typo'd, truncated (39 hex characters instead of 40, one 42) or wrongly cased, so they failed the address checksum, and BNB Chain's USDC and USDT were given 6 decimals when they have 18. Every address now matches what its own Stargate pool reports on-chain (`pool.token()`), BNB stablecoins are 18 decimals, and a new test (`test/stargate-table.test.js`) fails if any address stops being valid or BNB's decimals change.
**Why:** Stargate looked "down" from several chains. It wasn't: the quote calls use the pool addresses (all correct), but the browser uses the token address for balances and approvals, and ethers rejects a bad address. So bridging from Optimism, Arbitrum, Avalanche, Ethereum-USDT and BNB broke at that step, while Base and Ethereum USDC (which happened to be right) worked, which is why the health strip, which only probes Base routes, stayed green. BNB also sent amounts 12 orders of magnitude too small. Tested all 75 chain/token routes through the server: 51 quoted before, 59 now.
**Not fixed, not ours:** 16 USDT routes (all touching Optimism or Arbitrum) still revert inside Stargate's own contracts with custom errors, and two Ethereum USDT routes failed because our server's Ethereum RPC answered with a gateway error (HTTP 525) on that run. Neither is a table problem. Aori's quote service has been returning 500 errors and is genuinely down. The health strip should also probe an Optimism or Arbitrum route, not only Base ones, so this kind of break shows up.

## Unreleased: the koi pond is the faucet's claim button (Rewards tab)
**What:** at the top of the Rewards tab, the garden pond itself is a button for the free starter MON. Not connected: it reads "Connect & claim 0.1 MON free", opens the wallet connect, and when the wallet connects it checks eligibility and claims by itself. A coin drops into the pond while it works; ripples spread and the label turns green ("✓ 0.1 MON sent", with a link to the transaction) when the MON lands. It hides itself for wallets that already have gas (unless tapped, then it says why), and is absent if the faucet is off. The label is frosted glass (a translucent version of the Connect gradient with a soft blur and a light edge) so the pond shows through while the text stays readable. It is a real button: keyboard-reachable, announced to screen readers, and the animation stops for people who prefer reduced motion.
**Why:** the faucet offer used to live only inside the Dojo card, after you had connected, so the people who most need free gas had to find the Bushido tab and connect first. The pond makes claiming a single tap. Safeguards: it only claims after you tap (a tap stays armed for 2 minutes, so an unrelated later connect never sends anything), it never claims for a wallet the server says doesn't need it, errors are amber and retryable, and the claim still goes through the server's own rules (one per wallet, one per visitor per day, daily cap). Checked in a browser with a stand-in wallet and a faked faucet server: one claim request, for the connected wallet, then the sent state. A header button was tried first and replaced by this.

## Unreleased: the health page shows how the server sees each visitor's address
**What:** `/api/health` now includes a `proxy` section: the `TRUST_PROXY` setting in effect, the address the server uses for you (`yourIp`), the forwarded-address chain it received, and whether a CDN is in front.
**Why:** per-visitor limits (request limits and the faucet's one-claim-per-visitor-per-day) depend on `TRUST_PROXY` being the right number for the host. Render sits behind Cloudflare, so there may be two hops, and a wrong number fails silently: too low lumps many visitors under one Cloudflare address; too high lets a visitor fake theirs. Checked with a simulated visitor-plus-CDN chain: 1 reports the CDN's address, 2 reports the visitor's. This lets us read the right answer from the live site instead of guessing. It only reports the caller's own request data back to them.

## Unreleased: correct the README and code comments about the Dojo contracts' source
**What:** the README and a comment in `src/dojo/dojo-core.js` said the Dojo contracts' source was unpublished. It is public: all three are verified on Sourcify ("perfect" match). The docs now name each contract (`BushidoDojoGate`, `BushidoProtocol`, `BushidoVirtueRegistry`), say what each really stores and who can change it, and show where to read the source.
**Why:** the claim came from Monadscan, which does not list the contracts as verified, and was repeated without asking Sourcify. A wrong statement about what a contract can do is worse than none. Reading the source also showed that the Warrior's two meters are called `honor` and `reputation` on-chain, not "Vitality" and "Focus" as the card labels them, and that only `honor` can change (owner only). The labels are flagged in the docs; renaming them is left as a separate change. Docs and comments only: no behaviour changed.

## Unreleased: README rewritten to match what is built
**What:** the README now covers everything in the app: the five tabs, the 20 Monad coins and how they were chosen, the swap and bridge flows, the "review before you pay" deposit screen, the Dojo (pass, warrior, garden, ranks, bow, verified pass perks, faucet), the safety model, every environment variable, deploying, testing, the API and the project layout.
**Why:** the old README predated most of this work. It said 10 quote sources, listed the wrong chains, described the Bushido swap panel as Base-only, and did not mention the Dojo, the faucet, perks, the coin picker or the bridge health strip. A README that is wrong is worse than a short one. It also records one correction found while writing it: `/healthz` only returns the front page; the real status endpoint is `/api/health`.

## Unreleased: swap hash is a real link, and the Bushido tab links to the Bushido code
**What:** after a swap on the Bushido tab, the transaction hash is now a clickable link to that transaction on the chain's explorer (Monadscan on Monad). The swap panel also shows "Bushido code on GitHub" with links to the two public repos whose names contain "virtuals": `bushido-virtuals` and `bushido-virtuals0`.
**Why:** the swap result was plain text ("Swapped ✓ via kyberswap — 0xfbc92f8e…"), so there was nothing to tap to see the transaction, and nothing on the page pointed to the code behind the Bushido virtues. A link is only made for a well-formed 66-character hash on a chain that has an explorer; otherwise the hash stays plain text.

## Unreleased: "Simulation failed: Call failed" no longer blocks swaps the chain would accept
**What:** the dry-run check before a swap now asks our public Monad RPC first and the wallet second. A real on-chain revert still blocks the swap, with its reason. If the wallet's connection just refuses the check (a bare "Call failed"), the public RPC answers instead. If nobody can answer, nothing is sent and the message says "Couldn't check this right now", not that the swap would fail. A wallet that can't cover the amount now says "Not enough in this wallet to cover this amount plus gas". The Operations log only records "high" for a genuine revert; everything else is a warning.
**Why:** some wallet browsers refuse `eth_call` through the wallet and answer "Call failed". That is the wallet declining to answer, not the swap failing, but it was reported as "Simulation failed" and logged as high severity (it filled the Operations log with false alarms). Same root cause as the missing balances: reads should not depend on the wallet. Not yet seen working in a real wallet browser.

## Unreleased: Monad is the default network
**What:** the wallet library's default network is now Monad (it was Base), and Monad is first in the network list.
**Why:** on connect the library moves the wallet to its default network. With Base as the default, a wallet that was already on Monad got pulled to Base the moment it connected, which fought the rest of the app (it starts on Monad). Checked with a stand-in wallet: starting on Monad it stays on Monad, and starting on Base it is moved to Monad. Wallets on other chains are still moved on connect, just to Monad now, and you can switch to any chain from the pills as before.

## Unreleased: more Monad tokens in the picker
**What:** the Monad coin list goes from 2 to 20: MON and USDC as before, plus WMON (wrapped MON), plus USDT0, WETH, WBTC, AUSD, sMON (Kintsu staked MON), gMON, shMON (ShMonad), and from Monad's official token list GHO, cbBTC, LBTC, Cake, avUSD, mUSD, XAUt0 (Tether Gold), aprMON (aPriori staked MON) and syrupUSDC (Maple), and MONAZ (MonazolaM, the owner's own Clanker token; its pool is small, about $2k, so keep swaps small).
**Why:** these are the coins people actually hold on Monad, and the new picker made a longer list usable. Nothing was added from memory alone: each contract was read on Monad itself (name, symbol and decimals all matched) and each got a live KyberSwap route from MON (1000 MON, about $16.60, priced into every one with no visible price loss). MON and USDC stay first so existing defaults and the Bushido panel don't change. Only coins with real liquidity belong here; adding one is a single line in `src/dex/chains.js`.
**WMON:** it is the same contract the app already used to stand in for MON, now listed as an ordinary token you can hold and trade. Picking MON on one side and WMON on the other says so plainly (they are the same value) instead of the vague "Pick two different tokens"; wrapping and unwrapping directly is not built yet.
**Source and screening:** monadvision.com sits behind a bot check that blocks automated reads, so the list comes from Monad's official token list on GitHub (125 tokens), which explorers use. All 125 were checked: 124 matched on-chain (the 125th is native MON, which has no contract), but only 63 had any KyberSwap route and many of those priced at a 30-100% loss or an impossible gain (no real liquidity or a bad price feed). Kept: coins within 0.5% at $16 and 0.25% at $166, and only standard transferable tokens. Left out on purpose: mcMON (1.6% loss at just $166), tokenised bonds and money-market funds (JAAA, KTB, CETES...) and vault shares, which can restrict who may hold them.

## Unreleased: coin and chain pickers that open in every wallet browser
**What:** the coin pills (MON, USDC) and the chain/provider dropdowns now open our own list, a sheet that slides up from the bottom, instead of the phone's native dropdown. The original field is still there underneath, so everything else in the app works as before.
**Why:** in Zerion's in-app browser, tapping a coin pill highlighted it but no list ever dropped down, because some wallet browsers never show native pickers. A list drawn by the page itself works anywhere. Checked in a phone-sized browser: tap opens the list, picking a coin updates the field and the pill.

## Unreleased: the Bushido swap panel starts on, and stays on, the chain your wallet is really on
**What:** the panel now asks the wallet itself which chain it is on (`eth_chainId`) instead of trusting AppKit's cached value, re-checks when you return to the tab, and uses that same answer when it confirms a chain switch.
**Why:** inside Zerion's in-app browser AppKit kept reporting Base while the wallet was already on Monad. The panel opened on Base with 0.001 ETH, and tapping Monad asked AppKit to switch to a chain the wallet was already on. No change event ever fired, so the switch never "confirmed". Asking the wallet removes the disagreement.

## Unreleased: balances show up in wallet in-app browsers
**What:** the Swap tab's "Balance" lines now read from our public chain RPCs first (with their fallbacks), fall back to the wallet's own connection, and retry once before giving up.
**Why:** in Zerion's in-app browser the wallet connection quietly refused balance reads, so both lines showed "Balance: —" even though quotes and swaps worked. Reading a balance doesn't need the wallet, so it no longer depends on it. Checked against the real chain: this wallet reads 15.73 MON and 0.18 USDC on Monad.

## Unreleased: Dojo garden, pet growth stages and daily bow
**What:** the Dojo card now opens on a late-1800s Japanese garden (torii gate, arched bridge, koi pond, stone lantern, maple, dojo hall). Your warrior has five ranks (Deshi, Samurai, Rōnin, Sensei, Meijin) with a progress bar to the next. The garden always shows its fullest look (five koi, a lit lantern, a red maple). A free daily "bow" keeps a streak. The card also warns when your wallet is low on MON for gas.
**Why:** the live Warrior contract only lets its owner change stats, so the pet could never grow. Growth is now *calculated* from what the contract does hold (level, days in the dojo) plus the bow streak, so it feels alive without a new contract. Honest limits: the streak is stored on this device only, and nothing is written on-chain. A shared leaderboard or on-chain growth needs a server store or a new contract, which are separate decisions.

## Unreleased: one wallet signature now covers every chain
**What:** switching chains no longer asks you to sign a message again. The sign-in you make once is reused on Base, Monad, Optimism, Ink, Unichain and Ethereum for the same wallet, and the check is remembered for 60 seconds so fast switches don't hit the sign-in service each time.
**Why:** the sign-in library only accepted a signature made on the *same* chain you were on, so every switch triggered a new prompt, and declining it sent you back to the last signed chain (the "can't leave Base" symptom). A signature proves you own the address, and an address is identical on every EVM chain, so reusing it is safe. Different wallets and non-EVM chains still need their own signature.

## Unreleased: red only when something has really stayed broken
**What:** a one-off glitch no longer shows red. The rule is the same in three read-only places:
- **Bridge health strip:** a failed check is retried once right away (if the retry works, the route is simply
  live). A failure that survives is **amber** ("unstable: check 1 of 3, may be a glitch"). Only three failed checks in
  a row, at least a minute apart, turn a route **red** ("down for about N min"). Clicking Re-probe repeatedly can't
  rush it, and one good check wipes the count. "Not configured" is unchanged (grey, never counted).
- **Dojo card:** the Monad read is retried once; if it still fails it is an amber "Can't reach Monad right now. This is
  usually brief." with Try again, not red.
- **Rewards tab:** loading rewards, opportunities or one chain is retried once; a failure is amber with "Tap Refresh".
Red is kept for things that are really wrong: a mismatched deposit address, a claim, swap or transaction that failed.
**Why:** a single failed probe used to turn a provider red at once, so a one-second hiccup looked like an outage.
Checked on the real providers (Aori, which is genuinely down, now starts amber at check 1 of 3) and in a real
browser. `src/utils/retry.js` and 11 new tests, using a fake clock so none of them wait.

## Unreleased: Bushido swap panel works on every chain, and a refused network switch is no longer silent
**What:** the gated swap panel on the Bushido tab is no longer fixed to ETH to USDC on Base. It has chain buttons
(Base, Monad, Optimism, Ink, Unichain), starts on the wallet's chain (or Monad if the wallet is on a chain the app
can't swap on), follows the wallet when it changes network, and swaps the chain's own coin to USDC (MON on Monad).
If the wallet refuses a switch, or says yes and never moves, the panel now says so. Also fixed: the amount and
slippage boxes stuck out of the card on a phone and their numbers were dark on dark.
**Why:** on the Bushido page the panel always pulled the wallet back to Base (`switchNetwork('base')`), so a
Monad user could not stay on Monad. Separately, the wallet library swallows a refused switch unless asked
(`throwOnFailure`), which our code never did anywhere, so a failed switch looked like "it won't let me".
`src/bushido-swap.js`, 7 new tests, checked in a real browser with a stand-in wallet (follows Base, switches to
Monad, refusal, never moves, unsupported chain). A real wallet was not tested here.

## Unreleased: safer deposit screen for NEAR Intents bridges
**What:** the box that appears after you create a bridge intent is now a "Review before you pay" screen:
what you send and receive (with the minimum), your wallet as the receiver, where a refund goes (and the refund
fee), the time, the provider, and the real deadline. A short "Why does my wallet need the funds?" explains that
a bridge doesn't move your coins: you pay on the source chain and the bridge's liquidity providers pay you on
the other from their own funds, so the money plus a little gas coin must be in your wallet first. "Send deposit
from wallet" is the main button; sending manually is tucked under "Advanced" with a warning about fake
look-alike addresses. Code in `src/bridge-deposit.js` and `src/bridge-deposit-ui.js`.
**Why:** the old box was a bare address, "Send exactly…" and "Copy address", with no destination, receiver or
refund address, exactly what a scam prompt looks like, and it said the address expires in "~10 min" when the
real deadline is 24 hours. Worse, nothing checked the address: it reached the page through our server.
**The check:** before the send button turns on, the browser asks NEAR's own status service (not our server) about
that exact address and confirms NEAR recorded it with YOUR wallet as both receiver and refund address, for the
amount and token you chose, as a live unexpired quote. A mismatch (including a look-alike of your address) shows
a red "Do not pay this address", keeps the button off and keeps the address off the page. If NEAR can't be
reached, nothing can be sent until "Check again" succeeds. The server now passes the deadline and refund fee
through. 16 new tests, plus the same check run against NEAR's real record for a real, unpaid intent. A real
deposit was not made here.

## Unreleased: Monad faucet for new Dojo wallets
**What:** a small faucet on Monad mainnet (chain 143). A wallet with no activity there sees "Get 0.05 free
MON for gas" on the Dojo card, so it can enter the Dojo or buy a Dojo Pass. `server/faucet.js`, routes
`/api/faucet/status` and `/api/faucet/claim`. Off until `FAUCET_PRIVATE_KEY` is set.
**Why:** a new user with no MON can't pay the gas to claim their card. A drip of 0.05 MON (about $0.001)
covers both actions with room to spare.
**Safety:** this is the first time the server holds a key, so it is built to lose little: a dedicated wallet
with a few MON, a fixed drip, claims only for wallets that never sent a transaction and hold under 0.02 MON
(one drip per wallet, since spending it needs a transaction), one claim per visitor per day, a daily cap,
sends one at a time, an alert when the wallet runs low or empty, and the key is never returned, logged or
shown. Remove the key or set `FAUCET_DISABLED=1` to switch it off. Tested with fake chain responses (13
tests), read-only against real Monad (your wallet refused, a fresh one eligible, an empty faucet answers
cleanly), and in the real card. No real MON was sent: that needs your funded faucet wallet.

## Unreleased: Dojo card, phase 1 (Dojo Pass and Dojo pet on Monad)
**What:** a "Your Dojo" card at the top of the Bushido tab, read live from three contracts on Monad
mainnet (deployed by `0x00EA…`, no published source):
- **Dojo Pass** `0x2647faf3aaa708d0b9a110744790e1f637fcca53`: `purchasePass()` costs 0.001 MON (to the treasury).
- **Warrior, the Dojo pet** `0xafa3dd46746e39a89d411260d93e7514ab99b96e`: `enterDojo()` registers one warrior per wallet.
- **Bushido Honor** `0x46d5f4924f833cd4054a36eaefa3beca6cd92a7e`: the virtue registry. Not used yet.

The card shows pass status and the pet (level, mood, Vitality and Focus meters, days in the dojo), with
two buttons: "Get your Dojo Pass" and "Enter the Dojo". Both switch the wallet to Monad, dry-run first, then
ask for the signature. No perks yet. Code in `src/dojo/` and `src/DojoCard.jsx`; 13 new tests.
**Why:** the contracts were deployed but invisible in the app. Phase 1 makes them part of the product with
the smallest safe step: show the state, and let a wallet take the two actions. The pass and the warrior are
independent (`enterDojo()` does not check for a pass), so the card shows both side by side.
**Limits:** only the contract owner can change a pet's stats, so the app displays them and cannot grow
them; the stat names (Vitality, Focus) and the mood are our labels, kept in `STAT_LABELS`, since the
contract publishes none. Checked in a real browser against live Monad data (your wallet shows a pass and a
level 1 warrior), a new wallet, and Monad not answering; a real pass purchase or entry was not signed here.

## Unreleased: KyberSwap client ID
**What:** quote and swap-build requests to KyberSwap now send `x-client-id: bushido-dapp`.
**Why:** a real swap on Monad showed KyberSwap tagging the trade `null:bushido-dapp.onrender.com`:
the `null` was the missing app name. With the header, KyberSwap records the trade as coming from
`bushido-dapp`. Checked first that KyberSwap's browser rules allow the header on both requests
(a header they didn't allow would have broken the whole KyberSwap row, as happened with 0x),
then against the real API (the tag appears in the swap data) and in a real browser (no failed
requests, KyberSwap still quotes).

## Verified on-chain (real wallet tests, 7 Nov 2026)
Transactions made from a connected wallet through the app, checked on the block explorers.

| Feature | Evidence |
|---|---|
| **Swap, KyberSwap (Monad)** | 0.0777 USDC to 4.718 WMON, succeeded, 21:28 UTC. `0x38565fcb1913a59dc1d1ae1c6cdb898e8223364a7c7a10775c9639fa05f877bb`. The swap data carries the source tag `bushido-dapp.onrender.com`. |
| **Swap, 1inch (Monad)** | Approve then swap, 2 WMON to USDC, succeeded, 20:32 UTC. `0xcf43098cbf99f5cb160f308807eb23251f9160db59a9fbd0f6a302a4c7067f6e` |
| **Swaps on Monad, 8 Nov 2026, 22:09 to 22:10 UTC** | 1 MON each, all succeeded: KyberSwap `0xde3fd12c8a885c690cf957fe2d50ec09937651d3a161ec0d9b377b1e2ae61455` and `0xf5dd30e2e2c3f4fe826fa94ace0f98dbc9accfa41ba859bd9d05a754b890eeb8`; 1inch `0x6155ed7377aeb098628ac857c44a64394cdaa59e52576a1f819c463388fb9171`; LI.FI `0x431f3b9b09c6f0f4cc299e948bfde98e84788fe4411fd37d0957caab0e4218fd` (LI.FI's native-to-token swap function). |
| **One failed swap (Monad, 21:28 UTC)** | 1inch `0x6e12a3940f801c3566576494c8831f7f3a6b4178c3f0680d8ca4334198443960`: reverted with a contract error before mining (a replay one block earlier also reverts, with or without extra gas), so the route or price had moved past the tolerance. It is not an out-of-gas failure: Monad charges the full gas limit on every transaction. Cost about 0.0325 MON. The next swap (KyberSwap, same minute) succeeded. |
| **Bridge, NEAR Intents, Base to Avalanche** | 0.30 USDC deposit on Base at 20:34:17 UTC (`0x97bcfe73b151b31e42728f8dd49d96c674cc73648ed4b9f515efa59600a37ada`), 0.035812 AVAX delivered on Avalanche at 20:35:00 UTC (`0x2a7c09f619b7b92a953a4d43332b2d8a4a3c2c9753d9120a1e7107a00d22b809`): 43 seconds, matching the quoted rate. |
| **Merkl claim (Monad)** | 7 tokens in one claim, succeeded. `0xce9b3703af85824cb6da9b279637403e9ab8c7c9625d79b9a344b571d29c27e1` |

Not seen on-chain yet: a 0x swap on Monad, a Fusion gasless order, Stargate and Aori bridges, a Base or Ethereum Merkl claim.

## #5: Bridge health monitor (brought up to date and merged)
**What:** a status strip at the top of the Bridge tab: one chip per provider (live, degraded, down,
not configured) with the probed routes, timings and a Re-probe button. The server probes each
provider with a real 1 USDC quote on its test routes (read-only, nothing is ever submitted),
caches the result for 5 minutes, and serves it at `/api/bridge/health`.
**Why:** a bridge can be paused or erroring without any sign until someone tries to use it. A quote
that fails is the earliest signal, so the page shows it before you start. It found Aori's outage
the first time it ran. The PR was written before the Bridge tab was reworked, so it was merged
onto the current layout (the strip sits above the gas card and the route-first form). A provider
that is not set up on this server (1inch Fusion+ needs a vault that only exists on the original
dev machine) now reads "not configured" instead of "down".

## Unreleased: guardrails for keeping every source on
**What:** (1) sources that can't serve the pair (Zerion on Monad, Fusion on a native-coin sale,
Uniswap/Zerion/Coinbase with no wallet connected) are skipped without a call and left out of the
list; (2) quote lookups get their own request limit (400 a minute) apart from the general 90;
(3) quotes appear as each source answers ("3 quoted, 2 still checking") instead of after the
slowest one, and an older slow request can no longer overwrite a newer one; (4) a server
`DISABLED_SOURCES` setting turns any source off with no code change.
**Why:** all sources stay on by default because every one can win on some pair. But one quote
makes up to 10 requests (about 6 through the server), and the old shared limit of 90 a minute
meant about 15 quotes locked a visitor out, after which every source failed. Calls that could
never succeed were still paid for and waited on, the whole list waited for the slowest source
(up to 8 seconds), and a provider outage (like Aori's) had no off-switch. A test that needed
fixing along the way: a failing source is now paused for a minute, so tests reset that state.

## Unreleased: Bridge asks for the route first, then the provider
**What:** on the Bridge tab, From and To come first and list every chain any provider supports;
"Bridge via" moved below them and lists only the providers that can carry that route (NEAR Intents,
Stargate, Aori). If your provider can't do a new route it switches to one that can. A route no
provider supports says so ("No bridge supports Arbitrum to Polygon yet") instead of failing later.
The routing rules live in `src/bridge-route.js` and are tested.
**Why:** the old order made you pick a provider before you knew what you wanted to do, and the
provider then silently limited which chains and tokens you could pick. People think "Base to Monad",
not "Aori". Provider-specific steps (deposit address, Stargate transaction, Aori signed order) are
unchanged. Checked in a browser, including the "Get gas" card; a real bridge was not run here.

## Unreleased: the Android app moved to its own repository
**What:** `Bushido-dApp-android/` is removed from this repository. The Kotlin Android Studio project
now lives at the root of [Tgood91/Bushido-dApp-android](https://github.com/Tgood91/Bushido-dApp-android), with its own README and CHANGELOG.
The README, `.gitignore` and the comment in `server/assetlinks.js` point there now.
`/.well-known/assetlinks.json` (`server/assetlinks.js`, `ANDROID_CERT_SHA256`,
`ANDROID_PACKAGE_NAME`) stays here, because the site has to serve it; the package ID it defaults
to is unchanged.
**Why:** the owner asked for the Android app to live in its own repository.
**Verified:** `./gradlew test lint assembleDebug` passes in the new repository; `npm test` and
`format:check` pass here.
**Not verified:** nothing has run on a phone (see the entry below).

## Unreleased: Android app rewritten as a Kotlin Android Studio project
**What:** `Bushido-dApp-android/` is now a real Android Studio project (Gradle Kotlin DSL, Kotlin
2.1, Android Gradle Plugin 8.9, min SDK 25, target SDK 36) instead of a Bubblewrap / PWABuilder
config. `BushidoLauncherActivity` extends `LauncherActivity` from Google's android-browser-helper and
opens the site as a Trusted Web Activity; `LaunchUrl.kt` is plain Kotlin that accepts only
`https://bushido-dapp.onrender.com/...` links (shortcuts, tapped links) and adds `source=pwa`,
with JUnit tests. The manifest carries the TWA settings that `twa-manifest.json` used to (start
URL, colours, portrait, splash, Custom Tabs fallback, Swap/Bridge shortcuts, `autoVerify` link
filter, `asset_statements`). Icons are generated from `Bushido-dApp/icons` (adaptive on Android 8+).
Release signing reads a git-ignored `keystore.properties`; `twa-manifest.json` is gone.
**Why:** the owner asked for the Android project in pure Kotlin. It stays a Trusted Web Activity,
not a native rewrite of the DEX, for the reason recorded above: Reown's Android SDK has no email
or social login, and the TWA keeps those plus instant site updates. The old folder needed Node and
Bubblewrap to produce an app; this one opens in Android Studio and builds with `./gradlew`.
**Verified here:** `./gradlew test lint assembleDebug assembleRelease bundleRelease` on JDK 21 with
SDK platform 36: 4 unit tests pass, lint reports 0 errors (26 advisory warnings: newer library
versions, legacy 7.1 icon shape), the signed release APK (0.7 MB after R8) and `.aab` build and
`apksigner verify` accepts them (with a throwaway key, not committed). The merged manifest and
shortcuts were checked with `aapt2`. `npm test` (238) and `format:check` still pass.
**Not verified:** nothing ran on a phone or emulator: the Chrome handshake, the hidden address
bar after `ANDROID_CERT_SHA256` is set, social login inside the app and wallet app links.

## Unreleased: Prettier and `bun run format`
**What:** Prettier, a `.prettierrc.json`, and scripts `format`, `format:check` and `format:all`.
`format` covers the files added in this work; `format:all` formats the whole project.
**Why:** the project had no formatter. Formatting only the new files keeps the diff reviewable;
the rest can be formatted later in one separate commit with `format:all`.

## Unreleased: Android app (Trusted Web Activity)
**What:** `Bushido-dApp-android/` (build settings and a step-by-step guide) and a server route,
`/.well-known/assetlinks.json` (`server/assetlinks.js`), that proves to Android the app belongs
to this site. It reads `ANDROID_CERT_SHA256` and optionally `ANDROID_PACKAGE_NAME`.
**Why:** the user wanted an Android app, with social login. Reown's Swift and Android SDKs
have no email or social login, so a native app would lose it. A Trusted Web Activity runs the
web app in Chrome, so social login keeps working and site updates reach the app instantly.
Android only hides the browser bar if the site vouches for the app, hence the route. The
server side is tested; the APK build and a real phone were not.

## Unreleased: "getNetwork is not a function" when swapping with a connected wallet
**What:** the app's `getNetwork()` helper now reads the wallet's chain from AppKit's
`getCaipNetwork()` (`src/utils/network.js`).
**Why:** it called `appKit.getNetwork()`, which does not exist in the installed AppKit
(1.8.24). The swap code asks for the current chain as soon as a wallet is connected, so
every connected swap failed with "getNetwork is not a function". It never showed before
because nothing runs that call until a wallet is connected. A small test now builds a
fake AppKit without `getNetwork` to keep it from coming back. A live wallet swap was not
tested here.

## Unreleased: working Claim button for Merkl rewards
**What:** the Rewards tab's Claim button now works and is always visible. Each chain shows
an active button when something can be claimed, or a disabled one saying why ("Nothing to
claim", or "Not ready yet" with the 8-hour note). Ethereum shows a gas warning for small
amounts. The claim steps are now build, switch chain, simulate, sign, wait
(`src/merkl-claim.js`, `src/merkl-view.js`). Ethereum was added as a wallet network.
**Why:** the old button crashed when clicked: it called `.request()` on the wallet object,
which the app's ethers provider doesn't have. It also had no dry-run before signing (the
Swap tab always has one), hid itself when nothing was ready so it looked missing, and
could not switch wallets to Ethereum, where most of the test wallet's rewards were. The
claim data itself was already right: it dry-ran successfully on real data on Ethereum,
Base and Monad. Confirmed with a real signed claim on Monad: tx 0xce9b3703af85824cb6da9b279637403e9ab8c7c9625d79b9a344b571d29c27e1
(7 tokens in one claim, 1,424,523 gas, about 0.145 MON, against roughly $0.03 of rewards).

## Unreleased: 0x quotes moved to the server
**What:** 0x quotes now go through `/api/zerox/quote` (`server/zerox.js`). The key is read
from `ZEROX_API_KEY`, or the old `VITE_0X_API_KEY` name so an existing setting keeps working.
**Why:** the 0x row always showed "temporarily unavailable" even with a valid key. 0x v2
needs a `0x-version` request header, and 0x's browser (CORS) rules don't allow that header,
so the browser blocked every call before it left the page. A server call works, and the key
no longer has to sit in the public web page. Checked against real 0x on Base and Monad.

## Unreleased: "Buffer is not defined" when connecting a wallet
**What:** a browser `Buffer` polyfill (`src/shims/buffer-global.js`, using the
`buffer` package) loaded first in `src/main.js`.
**Why:** Reown AppKit's sign-in code and an Ethereum helper library call Node's
`Buffer` directly. Browsers don't have it, so connecting crashed with "Buffer is
not defined". Providing it globally fixes the cause instead of patching each
caller. Checked in a real browser that `Buffer` exists and encodes correctly;
a full wallet sign-in was not tested here.

## Unreleased: welcome line in the wallet sign-in message
**What:** the sign-in prompt now reads "Welcome bushido warriors. Enjoy exploring
the bushido beta dex." between the address and the URI (`BushidoAuthentication`
in `src/config.js`).
**Why:** the sign-in prompt is the first thing a new user sees from the app, and
it was a bare technical block. The text goes in the standard SIWE "statement"
slot, so it is part of what the wallet signs. AppKit offers no option for it, so
a small subclass sets it. The message format was checked offline; a live
sign-in was not tested.

## #12: CHANGELOG and PR template
**What:** this file, plus a pull request template with a Why section.
**Why:** the reasoning behind each change lived only in chat; it now sits next to
the code, and every new PR is asked for its "why" up front.

## #11: Swap screen redesign; install banner removed
**What:** matching tab icons, one scrolling row of chain pills, big "You pay / You
receive" cards, a route card showing the best source and "+x% vs next" with a
*compare* link, slippage buttons above the Swap button, safety checks, sources
folded away. The "Add to Home Screen" banner is gone.
**Why:** the old screen pushed slippage to the bottom, spent half the page on
source chips, and used 10px labels. People care about one answer first (the best
price), so that comes first and the detail is one tap away. Slippage sits next to
the button because it affects the trade you are about to sign. The install banner
only took up space; installing still works from the browser menu (Chrome on
Android may show its own prompt).

## #10: 1inch Fusion, Bushido panels, retry/pause, icons, MIT license
**What:** gasless swaps through 1inch Fusion; a Virtue Compass, gated swap panel
and Operations log in the Bushido tab (high-severity errors emailed via Resend);
failing quote sources are retried once, then paused (1m, 2m, 5m, 15m, 30m);
the torii app icons with metadata; the MIT license.
**Why:** Fusion lets the user swap without holding gas, and the server relay keeps
the 1inch key off the phone. The swap panel refuses any trade whose dry-run
simulation fails or whose slippage is outside 0.1%–1%, because a blocked trade
costs nothing and a bad one can. Retrying once then pausing keeps a broken
service (Aori was returning 500s) from slowing every quote, without hammering
it. Signing and sending are never retried, since a retry could double-spend.

## #9: Social logins, 1inch Business host, Fusion SDK, router labels
**What:** Google, X, Discord, Farcaster, Apple, GitHub and Facebook sign-in;
1inch calls move to `api.1inch.com`; the Fusion SDK is added; router comments
corrected (the `0x1111…2A65` address is V6, not V5).
**Why:** social login lets people without a wallet in hand try the app. 1inch's
current docs use the `.com` host, so we follow them. The SDK was added ahead of
the Fusion work. Wrong labels mislead anyone auditing the code.

## #8: Reown Authentication (SIWX)
**What:** after connecting, the wallet signs a one-time message and Reown keeps
the session.
**Why:** proves the person controls the address they connected with, without
spending gas.

## #7: Swap fixes, ⛽ Get gas over HOT Protocol, Vercel support
**What:** KyberSwap and Velora transaction builders fixed; dead RPCs replaced;
a "Get gas" card on the Bridge tab (pay USDC, receive native gas, $0.28
minimum, many HOT Protocol chains); the server can run on Vercel.
**Why:** simulating every source on-chain showed the default (KyberSwap) was
building transactions to no address, so the default swap always failed. Get gas
solves the new-chain problem: you cannot move anything on a chain where you hold
no gas. It reuses the existing bridge form, so no new money-moving code was added.

## #6: Bushido-dApp (UX fixes, installable app, rename)
**What:** the main button moved under "To" and became "Connect wallet" when
disconnected; honest labels ("API key not set", not "no liquidity"); one button
style with readable contrast; 44px tap targets; installable PWA that never caches
prices; renamed from "Multi-Chain DEX".
**Why:** a design critique found the button was below the first screen, the
contrast was too low to read, and labels blamed liquidity for missing keys. The
app caches only its own files so quotes are always live.

## #4: Merkl Rewards (views + claiming)
**What:** a Rewards tab listing opportunities and the wallet's claimable rewards,
with a Claim button.
**Why:** keyless and non-custodial: the server only prepares the transaction and
the user signs. The exact claim pipeline was dry-run on-chain before opening.

## #3: Test suite and CI
**What:** 11 tests; CI now runs on pull requests, not only on release.
**Why:** the old workflow ran `npm test` with no test script, so it always
failed. Tests that fail on the old code (Uniswap slippage, Zerion parsing) now
guard those fixes.

## #2: Intel and Bushido tabs, Aave-style wallet modal, Zerion parsing fix
**What:** DEX Intelligence (sample data, labelled), the Bushido dashboard wired to
the connected wallet, themed wallet modal, Zerion quotes parsed correctly.
**Why:** the Bushido signal never received price history, so it always said
"Waiting for setup". Zerion quotes were being thrown away as `[object Object]`.

## #1: Uniswap slippage fix, env-based keys, deploy guide, Monad default
**What:** Uniswap slippage sent as a percent; Uniswap and 1inch keys read from
environment variables; `TRUST_PROXY`; `DEPLOY.md`; the app opens on Monad.
**Why:** Uniswap was receiving `50` as a *percent*, so every swap allowed 50%
slippage and was open to sandwich attacks. Keys previously came only from a
vault that exists on one dev machine. Behind a proxy, rate limiting saw one IP
for everyone without `TRUST_PROXY`.
