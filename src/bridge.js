import { waitForAllowance } from './wait-allowance.js';
import { withBuilderCode } from './attribution.js';
// Bridge pane — NEAR Intents cross-chain via the keyless 1Click API.
// Flow: quote (dry) → intent (wet, deposit address) → user deposits from wallet
// → deposit-submit → status poll until terminal.
// Shares the page's wallet bar with the swap pane (main.js owns it).

import { ethers } from 'ethers';
import { appKit } from './config.js';
import {
  isConnected, getAddress, getSigner, subscribeToAccountChanges,
} from './utils/web3.js';
import { ERC20_ABI } from './utils/abis.js';
import { resilient } from './dex/resilience.js';
import { runSimulation } from './simulate.js';
import { mountDeposit } from './bridge-deposit-ui.js';
import { haptic } from './android-app.js';
import {
  PROVIDER_LABELS, fromChainsAll, toChainsAll, providersFor, pickProvider,
} from './bridge-route.js';

/* ---------------- config ---------------- */
const BRIDGE_CHAINS = {
  base:     { chainId: 8453, label: 'Base',     native: 'ETH', explorer: 'https://basescan.org',            rpcs: ['https://mainnet.base.org', 'https://base.api.pocket.network', 'https://base.drpc.org', 'https://base-rpc.publicnode.com', 'https://base-mainnet.public.blastapi.io'] },
  optimism: { chainId: 10,   label: 'Optimism', native: 'ETH', explorer: 'https://optimistic.etherscan.io', rpcs: ['https://mainnet.optimism.io', 'https://optimism.drpc.org'] },
  ethereum: { chainId: 1,    label: 'Ethereum', native: 'ETH', explorer: 'https://etherscan.io',            rpcs: ['https://eth.drpc.org', 'https://ethereum-rpc.publicnode.com'] },
  monad:    { chainId: 143,  label: 'Monad',    native: 'MON', explorer: 'https://monadvision.com',         rpcs: ['https://rpc.monad.xyz', 'https://monad-mainnet.drpc.org'] },
  arbitrum: { chainId: 42161, label: 'Arbitrum', native: 'ETH', explorer: 'https://arbiscan.io',             rpcs: ['https://arb1.arbitrum.io/rpc'] },
  avalanche:{ chainId: 43114, label: 'Avalanche',native: 'AVAX',explorer: 'https://snowtrace.io',            rpcs: ['https://api.avax.network/ext/bc/C/rpc'] },
  bsc:      { chainId: 56,    label: 'BNB Chain',native: 'BNB', explorer: 'https://bscscan.com',              rpcs: ['https://bsc-rpc.publicnode.com', 'https://bsc-dataseed.bnbchain.org', 'https://bsc-mainnet.public.blastapi.io', 'https://bsc-dataseed.binance.org', 'https://bsc-dataseed1.defibit.io', 'https://bsc-dataseed1.ninicoin.io', 'https://bsc-dataseed2.binance.org', 'https://bsc-dataseed3.binance.org', 'https://bsc-dataseed4.binance.org', 'https://1rpc.io/bnb', 'https://bsc.drpc.org'] },
  // Reached through Relay only (RPCs and explorers as in src/dex/chains.js)
  ink:      { chainId: 57073, label: 'Ink',      native: 'ETH', explorer: 'https://explorer.inkonchain.com',  rpcs: ['https://rpc-gel.inkonchain.com'] },
  unichain: { chainId: 130,   label: 'Unichain', native: 'ETH', explorer: 'https://uniscan.xyz',              rpcs: ['https://unichain.drpc.org', 'https://mainnet.unichain.org'] },
  // HOT Protocol bridge chains, used as ⛽ Get gas destinations (RPCs checked 2026-11-05)
  polygon:  { chainId: 137,   label: 'Polygon',  native: 'POL', explorer: 'https://polygonscan.com',          rpcs: ['https://polygon.drpc.org'] },
  scroll:   { chainId: 534352,label: 'Scroll',   native: 'ETH', explorer: 'https://scrollscan.com',           rpcs: ['https://rpc.scroll.io', 'https://scroll.drpc.org'] },
  xlayer:   { chainId: 196,   label: 'X Layer',  native: 'OKB', explorer: 'https://www.oklink.com/xlayer',    rpcs: ['https://rpc.xlayer.tech', 'https://xlayerrpc.okx.com'] },
  adi:      { chainId: 36900, label: 'ADI',      native: 'ADI', explorer: null,                               rpcs: ['https://rpc.adifoundation.ai'] },
};

// Chains each bridge source supports. SOURCE_CHAINS lists where you can pay FROM
// (your wallet must be able to switch to it). NEAR Intents can also deliver TO
// the HOT Protocol bridge chains in NEAR_TO_ONLY.
const NEAR_TO_ONLY = ['bsc', 'avalanche', 'polygon', 'scroll', 'xlayer', 'adi'];
const SOURCE_CHAINS = {
  near: ['base', 'optimism', 'ethereum', 'monad'],
  stargate: ['ethereum', 'base', 'optimism', 'arbitrum', 'avalanche', 'bsc'],
  aori: ['ethereum', 'base', 'optimism', 'arbitrum', 'monad', 'bsc'],
  // Relay (server/relay.js RELAY_CHAINS): the only provider here that reaches Ink and Unichain.
  relay: ['base', 'optimism', 'ethereum', 'monad', 'arbitrum', 'avalanche', 'bsc', 'ink', 'unichain'],
};

const $ = id => document.getElementById('b' + id[0].toUpperCase() + id.slice(1));
const state = {
  source: 'near',
  fromChain: 'base', toChain: 'monad',
  fromTokens: [], toTokens: [],
  quote: null, intent: null,
  quoteTimer: null, statusTimer: null,
};

/* ---------------- api ---------------- */
async function api(path, opts = {}) {
  const res = await fetch(path, {
    ...opts,
    headers: { 'Content-Type': 'application/json', ...(opts.headers || {}) },
  });
  const j = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(j.error || `API ${res.status}`);
  return j;
}

async function loadTokens(chainKey) {
  const chainId = BRIDGE_CHAINS[chainKey].chainId;
  if (state.source === 'aori') {
    const { tokens } = await api(`/api/aori/tokens?chainKey=${chainKey}`);
    return tokens;
  }
  if (state.source === 'relay') {
    const { tokens } = await api(`/api/relay/tokens?chainId=${chainId}`);
    return tokens;
  }
  if (state.source === 'stargate') {
    const { tokens } = await api(`/api/stargate/tokens?chainId=${chainId}`);
    // Normalize to { symbol, ref, address, decimals } — Stargate is same-asset only.
    return tokens.map(t => ({
      symbol: t.symbol,
      ref: t.ref,
      address: t.ref === 'NATIVE' ? null : 'pool', // resolved server-side; 'pool' marks ERC-20
      decimals: t.ref === 'NATIVE' ? 18 : 6,
      stargate: true,
    }));
  }
  const { tokens } = await api(`/api/near/tokens?chainId=${chainId}`);
  return tokens;
}

function fillTokenSelect(selEl, tokens) {
  selEl.innerHTML = '';
  tokens.forEach((t, i) => selEl.add(new Option(t.symbol, i)));
}

/* ---------------- read provider ---------------- */
// Try each RPC in order; a dead first RPC used to make every balance read fail.
export async function readProvider(chainKey) {
  const cfg = BRIDGE_CHAINS[chainKey];
  for (const rpc of cfg.rpcs) {
    const p = new ethers.JsonRpcProvider(rpc, cfg.chainId, { staticNetwork: true });
    try {
      await Promise.race([p.getBlockNumber(), new Promise((_, r) => setTimeout(() => r(new Error('rpc timeout')), 6000))]);
      return p;
    } catch { p.destroy(); }
  }
  throw new Error(`No RPC reachable for ${cfg.label}`);
}

/* ---------------- wallet helpers ---------------- */
function walletProvider() {
  const wp = appKit.getWalletProvider();
  if (!wp) throw new Error('Wallet not connected');
  return wp;
}

async function ensureOnChain(chainKey) {
  const cfg = BRIDGE_CHAINS[chainKey];
  const wp = walletProvider();
  const hexId = '0x' + cfg.chainId.toString(16);
  try {
    await wp.request({ method: 'wallet_switchEthereumChain', params: [{ chainId: hexId }] });
  } catch (e) {
    if (e?.code === 4902 || /unknown|unrecognized/i.test(e?.message || '')) {
      await wp.request({
        method: 'wallet_addEthereumChain',
        params: [{
          chainId: hexId, chainName: cfg.label,
          nativeCurrency: { name: cfg.native, symbol: cfg.native, decimals: 18 },
          rpcUrls: cfg.rpcs, blockExplorerUrls: [cfg.explorer],
        }],
      });
    } else throw e;
  }
}

function setStatus(msg, kind = '') {
  $('txStatus').innerHTML = msg ? `<div class="status ${kind}">${msg}</div>` : '';
}

/* ---------------- rendering ---------------- */
// Route first: From/To list every chain any provider supports. The provider follows the route.
function renderChains() {
  const fromKeys = fromChainsAll(SOURCE_CHAINS);
  const toKeys = toChainsAll(SOURCE_CHAINS, NEAR_TO_ONLY);
  for (const [id, list] of [['fromChain', fromKeys], ['toChain', toKeys]]) {
    const s = $(id);
    s.innerHTML = '';
    for (const key of list) s.add(new Option(BRIDGE_CHAINS[key].label, key));
  }
  if (!fromKeys.includes(state.fromChain)) state.fromChain = fromKeys[0];
  if (!toKeys.includes(state.toChain) || state.toChain === state.fromChain) {
    state.toChain = toKeys.find(k => k !== state.fromChain);
  }
  $('fromChain').value = state.fromChain;
  $('toChain').value = state.toChain;
}

// "Bridge via" lists only the providers that can carry the chosen route.
function renderProviders() {
  const list = providersFor(state.fromChain, state.toChain, SOURCE_CHAINS, NEAR_TO_ONLY);
  const sel = $('bridgeSource');
  sel.innerHTML = '';
  for (const src of list) sel.add(new Option(PROVIDER_LABELS[src], src));
  if (list.includes(state.source)) sel.value = state.source;
  sel.disabled = list.length < 2;
  return list;
}

function resetFlow() {
  state.quote = null; state.intent = null;
  $('depositCard').style.display = 'none';
  $('statusCard').style.display = 'none';
  clearInterval(state.statusTimer);
}

// No provider can carry the chosen route (or both chains are the same).
function showNoRoute() {
  const same = state.fromChain === state.toChain;
  $('quoteBox').innerHTML = `<div class="status ${same ? 'error' : 'warn'}">${same
    ? 'Pick two different chains'
    : `No bridge supports ${BRIDGE_CHAINS[state.fromChain].label} to ${BRIDGE_CHAINS[state.toChain].label} yet. Try another chain.`}</div>`;
  $('quoteDetail').innerHTML = '';
  $('toAmount').value = '';
  $('bridgeBtn').disabled = true;
  $('bridgeBtn').textContent = same ? 'Select chains' : 'No route';
}

// The route changed: keep the provider if it still works, otherwise switch to one that does.
// `sides` are the token lists to reload; a provider switch reloads both (tokens differ per provider).
async function applyRoute(sides = ['from', 'to']) {
  resetFlow();
  const list = providersFor(state.fromChain, state.toChain, SOURCE_CHAINS, NEAR_TO_ONLY);
  const next = pickProvider(state.source, list);
  if (!next) {
    renderProviders();
    showNoRoute();
    return;
  }
  const switched = next !== state.source;
  state.source = next;
  renderProviders();
  try {
    await Promise.all((switched ? ['from', 'to'] : sides).map(refreshTokens));
  } catch (e) {
    $('quoteBox').innerHTML = `<div class="status error">Could not load bridge tokens: ${e.message.slice(0, 100)}</div>`;
  }
}

async function refreshTokens(side) {
  const chainKey = side === 'from' ? state.fromChain : state.toChain;
  const toks = await loadTokens(chainKey);
  const sel = $(side === 'from' ? 'fromToken' : 'toToken');
  if (side === 'from') { state.fromTokens = toks; fillTokenSelect(sel, toks); }
  else { state.toTokens = toks; fillTokenSelect(sel, toks); }
  // Sensible defaults: from = USDC if listed, to = native token if listed.
  // Stargate is same-asset only, so mirror the from-token on the to side.
  let defIdx;
  if (state.source === 'stargate' && side === 'to') {
    const fromSym = (state.fromTokens[Number($('fromToken').value)] || {}).symbol;
    defIdx = Math.max(0, toks.findIndex(t => t.symbol === fromSym));
  } else {
    defIdx = side === 'from'
      ? Math.max(0, toks.findIndex(t => t.symbol === 'USDC'))
      : Math.max(0, toks.findIndex(t => !t.address));
  }
  sel.selectedIndex = defIdx;
  if (side === 'from') updateBalance();
  scheduleQuote();
}

function selTokens() {
  const fi = state.fromTokens[Number($('fromToken').value)] || null;
  const ti = state.toTokens[Number($('toToken').value)] || null;
  return { fi, ti };
}

function tokenRef(t) { return t.address || 'native'; }

async function updateBalance() {
  const addr = getAddress();
  if (!addr) { $('fromBalance').textContent = 'Balance: —'; return; }
  const { fi } = selTokens();
  if (!fi) return;
  try {
    const p = await readProvider(state.fromChain);
    let label;
    if (!fi.address) {
      label = `${Number(ethers.formatUnits(await p.getBalance(addr), 18)).toLocaleString(undefined, { maximumFractionDigits: 4 })} ${fi.symbol}`;
    } else {
      const c = new ethers.Contract(fi.address, ERC20_ABI, p);
      const bal = await c.balanceOf(addr);
      label = `${Number(ethers.formatUnits(bal, fi.decimals)).toLocaleString(undefined, { maximumFractionDigits: 4 })} ${fi.symbol}`;
    }
    $('fromBalance').textContent = 'Balance: ' + label;
  } catch { $('fromBalance').textContent = 'Balance: —'; }
}

/* ---------------- quoting ---------------- */
function scheduleQuote() {
  clearTimeout(state.quoteTimer);
  state.quoteTimer = setTimeout(refreshQuote, 700);
}

async function refreshQuote() {
  const btn = $('bridgeBtn'), box = $('quoteBox'), detail = $('quoteDetail');
  if (!btn) return; // bridge pane not in DOM
  state.quote = null; state.intent = null;
  $('depositCard').style.display = 'none';
  $('statusCard').style.display = 'none';
  clearInterval(state.statusTimer);

  const wallet = getAddress();

  const amtStr = $('fromAmount').value;
  const { fi, ti } = selTokens();
  if (!fi || !ti) return;
  if (!providersFor(state.fromChain, state.toChain, SOURCE_CHAINS, NEAR_TO_ONLY).length) {
    showNoRoute();
    return;
  }
  if (!amtStr || parseFloat(amtStr) <= 0) {
    box.innerHTML = '<div class="status">Enter an amount to get a bridge quote</div>';
    detail.innerHTML = '';
    btn.disabled = true; btn.textContent = 'Enter an amount';
    $('toAmount').value = '';
    return;
  }
  if (!wallet) {
    // 1Click needs a real recipient address — no anonymous quotes.
    box.innerHTML = '<div class="status">Connect your wallet to get a bridge quote</div>';
    detail.innerHTML = '';
    btn.disabled = true; btn.textContent = 'Connect wallet to bridge';
    $('toAmount').value = '';
    return;
  }

  const sourceLabel = PROVIDER_LABELS[state.source] || 'NEAR Intents';
  box.innerHTML = `<div class="status"><span class="spinner"></span>Quoting via ${sourceLabel}…</div>`;
  detail.innerHTML = '';
  btn.disabled = true;

  try {
    if (state.source === 'aori') {
      await refreshAoriQuote({ btn, box, detail, wallet, amtStr, fi, ti });
      return;
    }
    if (state.source === 'stargate') {
      await refreshStargateQuote({ btn, box, detail, wallet, amtStr, fi, ti });
      return;
    }
    if (state.source === 'relay') {
      await refreshRelayQuote({ btn, box, detail, wallet, amtStr, fi, ti });
      return;
    }
    const amountAtomic = ethers.parseUnits(amtStr, fi.decimals).toString();
    const { quote } = await resilient('bridge:near', () => api('/api/near/quote', {
      method: 'POST',
      body: JSON.stringify({
        fromChainId: BRIDGE_CHAINS[state.fromChain].chainId,
        toChainId: BRIDGE_CHAINS[state.toChain].chainId,
        fromToken: tokenRef(fi), toToken: tokenRef(ti),
        amountAtomic, wallet,
        slippageBps: 100,
      }),
    }));
    state.quote = { ...quote, fi, ti, amountAtomic };
    $('toAmount').value = Number(quote.amountOutFormatted).toLocaleString(undefined, { maximumFractionDigits: 6 });
    const rate = Number(quote.amountOutFormatted) / Number(quote.amountInFormatted);
    box.innerHTML = `<div class="status success">1 ${fi.symbol} → ${rate.toLocaleString(undefined, { maximumFractionDigits: 6 })} ${ti.symbol}</div>`;
    detail.innerHTML = `<div class="detail-grid">
      <span class="k">You receive</span><span class="v">${Number(quote.amountOutFormatted).toLocaleString(undefined, { maximumFractionDigits: 6 })} ${ti.symbol}${quote.amountOutUsd ? ` (~$${Number(quote.amountOutUsd).toFixed(2)})` : ''}</span>
      <span class="k">Min received</span><span class="v">${Number(ethers.formatUnits(BigInt(quote.minAmountOut), ti.decimals)).toLocaleString(undefined, { maximumFractionDigits: 6 })} ${ti.symbol}</span>
      <span class="k">Est. time</span><span class="v">~${quote.timeEstimateSec || '?'}s</span>
      <span class="k">Source</span><span class="v">NEAR Intents</span>
    </div>`;
    btn.disabled = !wallet;
    btn.textContent = wallet ? 'Bridge via NEAR Intents' : 'Connect wallet to bridge';
  } catch (e) {
    box.innerHTML = `<div class="status error">Quote failed: ${e.message.slice(0, 120)}</div>`;
    btn.disabled = true; btn.textContent = 'No quote';
  }
}

/* ---------------- Stargate quoting ---------------- */
async function refreshStargateQuote({ btn, box, detail, wallet, amtStr, fi, ti }) {
  // Same-asset only: USDC -> USDC, etc.
  if (fi.symbol !== ti.symbol) {
    box.innerHTML = '<div class="status error">Stargate bridges the same asset only — match the tokens</div>';
    btn.disabled = true; btn.textContent = 'Match tokens';
    return;
  }
  const amountAtomic = ethers.parseUnits(amtStr, fi.decimals).toString();
  const { quote } = await resilient('bridge:stargate', () => api('/api/stargate/quote', {
    method: 'POST',
    body: JSON.stringify({
      fromChainId: BRIDGE_CHAINS[state.fromChain].chainId,
      toChainId: BRIDGE_CHAINS[state.toChain].chainId,
      tokenRef: fi.ref, amountAtomic, recipient: wallet,
    }),
  }));
  state.quote = { ...quote, fi, ti, amountAtomic, stargate: true };
  const out = Number(ethers.formatUnits(BigInt(quote.amountReceived), fi.decimals));
  const inp = Number(amtStr);
  $('toAmount').value = out.toLocaleString(undefined, { maximumFractionDigits: 6 });
  const feeEth = Number(ethers.formatEther(BigInt(quote.nativeFee)));
  box.innerHTML = `<div class="status success">1 ${fi.symbol} → ${(out / inp).toLocaleString(undefined, { maximumFractionDigits: 6 })} ${ti.symbol}</div>`;
  detail.innerHTML = `<div class="detail-grid">
    <span class="k">You receive</span><span class="v">${out.toLocaleString(undefined, { maximumFractionDigits: 6 })} ${ti.symbol} on ${BRIDGE_CHAINS[state.toChain].label}</span>
    <span class="k">Bridge fee</span><span class="v">~${feeEth.toFixed(6)} ${BRIDGE_CHAINS[state.fromChain].native} (LayerZero message)</span>
    <span class="k">Source</span><span class="v">Stargate</span>
  </div>`;
  btn.disabled = !wallet;
  btn.textContent = wallet ? 'Bridge via Stargate' : 'Connect wallet to bridge';
}

/* ---------------- Relay quoting ---------------- */
function relayQuoteBody(wallet, fi, ti, amountAtomic) {
  return JSON.stringify({
    fromChainId: BRIDGE_CHAINS[state.fromChain].chainId,
    toChainId: BRIDGE_CHAINS[state.toChain].chainId,
    fromToken: tokenRef(fi), toToken: tokenRef(ti),
    amountAtomic, wallet,
  });
}

async function refreshRelayQuote({ btn, box, detail, wallet, amtStr, fi, ti }) {
  const amountAtomic = ethers.parseUnits(amtStr, fi.decimals).toString();
  const { quote } = await resilient('bridge:relay', () => api('/api/relay/quote', {
    method: 'POST', body: relayQuoteBody(wallet, fi, ti, amountAtomic),
  }));
  state.quote = { ...quote, fi, ti, amountAtomic, relay: true };
  const fmt = (v) => Number(ethers.formatUnits(BigInt(v), ti.decimals)).toLocaleString(undefined, { maximumFractionDigits: 6 });
  const out = Number(ethers.formatUnits(BigInt(quote.amountOut), ti.decimals));
  $('toAmount').value = fmt(quote.amountOut);
  box.innerHTML = `<div class="status success">1 ${fi.symbol} → ${(out / Number(amtStr)).toLocaleString(undefined, { maximumFractionDigits: 6 })} ${ti.symbol}</div>`;
  detail.innerHTML = `<div class="detail-grid">
    <span class="k">You receive</span><span class="v">${fmt(quote.amountOut)} ${ti.symbol} on ${BRIDGE_CHAINS[state.toChain].label}${quote.amountOutUsd ? ` (~$${Number(quote.amountOutUsd).toFixed(2)})` : ''}</span>
    <span class="k">Min received</span><span class="v">${fmt(quote.minAmountOut)} ${ti.symbol}</span>
    ${quote.feeUsd ? `<span class="k">Relay fee</span><span class="v">~$${Number(quote.feeUsd).toFixed(3)}</span>` : ''}
    <span class="k">Est. time</span><span class="v">~${quote.timeEstimateSec || '?'}s</span>
    <span class="k">Source</span><span class="v">Relay</span>
  </div>`;
  btn.disabled = !wallet;
  btn.textContent = wallet ? 'Bridge via Relay' : 'Connect wallet to bridge';
}

/* ---------------- Aori quoting ---------------- */
async function refreshAoriQuote({ btn, box, detail, wallet, amtStr, fi, ti }) {
  const amountAtomic = ethers.parseUnits(amtStr, fi.decimals).toString();
  const { order, fi: ofi, ti: oti } = await resilient('bridge:aori', () => api('/api/aori/quote', {
    method: 'POST',
    body: JSON.stringify({
      fromChainKey: state.fromChain,
      toChainKey: state.toChain,
      fromToken: fi.address || 'native',
      toToken: ti.address || 'native',
      amountAtomic, wallet,
    }),
  }));
  state.quote = { order, fi: ofi, ti: oti, amountAtomic, aori: true };
  const out = Number(ethers.formatUnits(BigInt(order.outputAmount), oti.decimals));
  const inp = Number(amtStr);
  $('toAmount').value = out.toLocaleString(undefined, { maximumFractionDigits: 6 });
  const estSec = Math.round(Number(order.estimatedTime || 4000) / 1000);
  box.innerHTML = `<div class="status success">1 ${ofi.symbol} → ${(out / inp).toLocaleString(undefined, { maximumFractionDigits: 6 })} ${oti.symbol}</div>`;
  detail.innerHTML = `<div class="detail-grid">
    <span class="k">You receive</span><span class="v">${out.toLocaleString(undefined, { maximumFractionDigits: 6 })} ${oti.symbol} on ${BRIDGE_CHAINS[state.toChain].label}</span>
    <span class="k">Est. time</span><span class="v">~${estSec}s (intent fill)</span>
    <span class="k">Source</span><span class="v">Aori</span>
  </div>`;
  btn.disabled = !wallet;
  btn.textContent = wallet ? 'Bridge via Aori' : 'Connect wallet to bridge';
}

/* ---------------- bridge flow ---------------- */
function renderSteps(activeIdx, failed = false) {
  const labels = ['Deposit', 'Processing', 'Done'];
  $('stepsBar').innerHTML = labels.map((l, i) => {
    const cls = failed && i === activeIdx ? 'failed' : i < activeIdx ? 'done' : i === activeIdx ? 'active' : '';
    return `<div class="step ${cls}">${l}</div>`;
  }).join('');
}

async function startBridge() {
  const wallet = getAddress();
  if (!state.quote || !wallet) return;
  if (state.quote.aori) return startAoriBridge(wallet);
  if (state.quote.stargate) return startStargateBridge(wallet);
  if (state.quote.relay) return startRelayBridge(wallet);
  const q = state.quote;
  const btn = $('bridgeBtn');
  try {
    btn.disabled = true;
    setStatus('<span class="spinner"></span>Creating bridge intent…');
    const { quote } = await api('/api/near/intent', {
      method: 'POST',
      body: JSON.stringify({
        fromChainId: BRIDGE_CHAINS[state.fromChain].chainId,
        toChainId: BRIDGE_CHAINS[state.toChain].chainId,
        fromToken: tokenRef(q.fi), toToken: tokenRef(q.ti),
        amountAtomic: q.amountAtomic, wallet, slippageBps: 100,
      }),
    });
    if (!quote.depositAddress) throw new Error('no deposit address returned');
    state.intent = { ...quote, fi: q.fi, ti: q.ti, amountAtomic: q.amountAtomic };

    $('depositCard').style.display = 'block';
    state.intent.verified = false;
    // The send button stays off until NEAR itself confirms this address is tied to your wallet.
    mountDeposit({
      box: $('depositBox'),
      intent: state.intent,
      wallet,
      fromChain: BRIDGE_CHAINS[state.fromChain],
      toChain: BRIDGE_CHAINS[state.toChain],
      onSend: sendDeposit,
      onVerified: (ok) => { if (state.intent) state.intent.verified = ok; },
    });
    setStatus('');
    btn.textContent = 'Intent created — review it below';
  } catch (e) {
    setStatus('Intent failed: ' + e.message.slice(0, 140), 'error');
    btn.disabled = false;
    btn.textContent = 'Bridge via NEAR Intents';
  }
}

async function sendDeposit() {
  const it = state.intent;
  if (!it) return;
  if (!it.verified) { setStatus('NEAR has not confirmed this address yet. Nothing was sent.', 'warn'); return; }
  const btn = document.getElementById('bSendDepositBtn');
  try {
    btn.disabled = true;
    setStatus('<span class="spinner"></span>Switching wallet to ' + BRIDGE_CHAINS[state.fromChain].label + '…');
    await ensureOnChain(state.fromChain);
    const signer = await getSigner();
    const amount = BigInt(it.amountAtomic);

    let sent;
    if (!it.fi.address) {
      setStatus('<span class="spinner"></span>Awaiting signature — native deposit…');
      sent = await signer.sendTransaction({ to: it.depositAddress, value: amount });
    } else {
      setStatus('<span class="spinner"></span>Awaiting signature — token deposit…');
      const c = new ethers.Contract(it.fi.address, ERC20_ABI, signer);
      sent = await c.transfer(it.depositAddress, amount);
    }
    const ex = BRIDGE_CHAINS[state.fromChain].explorer;
    setStatus(`<span class="spinner"></span>Deposit sent — <a href="${ex}/tx/${sent.hash}" target="_blank">view</a> · confirming…`);

    // Notify 1Click to speed up detection (best-effort), then poll status.
    try {
      await api('/api/near/deposit-submit', {
        method: 'POST',
        body: JSON.stringify({ depositAddress: it.depositAddress, txHash: sent.hash }),
      });
    } catch { /* optional */ }

    $('statusCard').style.display = 'block';
    renderSteps(0);
    $('statusBox').innerHTML = '<div class="status"><span class="spinner"></span>Waiting for deposit confirmation…</div>';
    setStatus('');
    pollStatus();
  } catch (e) {
    setStatus('Deposit failed: ' + (e.reason || e.message || '').slice(0, 140), 'error');
    btn.disabled = false;
  }
}

async function pollStatus() {
  clearInterval(state.statusTimer);
  const tick = async () => {
    try {
      const s = await api(`/api/near/status?depositAddress=${state.intent.depositAddress}`);
      const st = s.status;
      if (st === 'SUCCESS') {
        renderSteps(3);
        haptic('success');
        $('statusBox').innerHTML = `<div class="status success">Bridged ✓ ${Number(state.intent.amountOutFormatted).toLocaleString(undefined, { maximumFractionDigits: 6 })} ${state.intent.ti.symbol} on ${BRIDGE_CHAINS[state.toChain].label}</div>`;
        setStatus('Done ✓', 'success');
        clearInterval(state.statusTimer);
      } else if (['FAILED', 'REFUNDED', 'INCOMPLETE_DEPOSIT'].includes(st)) {
        renderSteps(st === 'FAILED' ? 1 : 0, true);
        $('statusBox').innerHTML = `<div class="status ${st === 'REFUNDED' ? 'warn' : 'error'}">${st === 'REFUNDED' ? 'Refunded — funds returned to your wallet' : st === 'INCOMPLETE_DEPOSIT' ? 'Incomplete deposit — partial amount sent' : 'Bridge failed'}</div>`;
        clearInterval(state.statusTimer);
      } else {
        const idx = st === 'PENDING_DEPOSIT' || st === 'KNOWN_DEPOSIT_TX' ? 0 : 1;
        renderSteps(idx);
        $('statusBox').innerHTML = `<div class="status"><span class="spinner"></span>${String(st).replace(/_/g, ' ').toLowerCase()}…</div>`;
      }
    } catch (e) {
      $('statusBox').innerHTML = `<div class="status warn">Status check failed: ${e.message.slice(0, 80)} — retrying…</div>`;
    }
  };
  await tick();
  state.statusTimer = setInterval(tick, 10000);
}

/* ---------------- Stargate bridge flow ---------------- */
async function startStargateBridge(wallet) {
  const q = state.quote;
  const btn = $('bridgeBtn');
  try {
    btn.disabled = true;
    setStatus('<span class="spinner"></span>Switching wallet to ' + BRIDGE_CHAINS[state.fromChain].label + '…');
    await ensureOnChain(state.fromChain);
    const signer = await getSigner();
    const amount = BigInt(q.amountAtomic);

    // ERC-20: approve the pool first (skip if allowance already covers it).
    if (!q.isNative && q.token && q.token !== ethers.ZeroAddress) {
      const token = new ethers.Contract(q.token, ERC20_ABI, signer);
      const allowance = await token.allowance(wallet, q.pool);
      if (allowance < amount) {
        setStatus('<span class="spinner"></span>Awaiting signature — approve ' + q.fi.symbol + '…');
        const tx = await token.approve(q.pool, amount);
        setStatus('<span class="spinner"></span>Approval confirming…');
        await tx.wait();
        await waitForAllowance(() => token.allowance(wallet, q.pool), amount);
      }
    }

    setStatus('<span class="spinner"></span>Building Stargate transaction…');
    const { tx } = await api('/api/stargate/build-tx', {
      method: 'POST',
      body: JSON.stringify({ quote: q, refundAddress: wallet }),
    });

    setStatus('<span class="spinner"></span>Awaiting signature — bridge via Stargate…');
    const sent = await signer.sendTransaction(
      withBuilderCode({ to: tx.to, data: tx.data, value: BigInt(tx.value) }, BRIDGE_CHAINS[state.fromChain].chainId),
    );
    const ex = BRIDGE_CHAINS[state.fromChain].explorer;
    $('statusCard').style.display = 'block';
    $('depositCard').style.display = 'none';
    renderSteps(1);
    $('statusBox').innerHTML = `<div class="status success">Bridge sent — <a href="${ex}/tx/${sent.hash}" target="_blank">view</a><br/>Tokens arrive on ${BRIDGE_CHAINS[state.toChain].label} in a few minutes via LayerZero.</div>`;
    setStatus('Done ✓', 'success');
    btn.textContent = 'Bridge via Stargate';
    btn.disabled = false;
  } catch (e) {
    setStatus('Bridge failed: ' + (e.reason || e.message || '').slice(0, 140), 'error');
    btn.disabled = false;
    btn.textContent = 'Bridge via Stargate';
  }
}

/* ---------------- Relay bridge flow ---------------- */
// The user's wallet sends the transactions the server checked (server/relay.js): an exact-amount approval for
// ERC-20s, then one deposit into Relay's depository. Each one is dry-run on our own RPC first; a revert means the
// wallet is never asked to sign. A solver then pays out on the destination chain.
async function startRelayBridge(wallet) {
  const prev = state.quote;
  const btn = $('bridgeBtn');
  const restore = () => { btn.disabled = false; btn.textContent = 'Bridge via Relay'; };
  try {
    btn.disabled = true;
    // Quotes go stale within seconds: take a fresh one for the transactions that will actually be signed.
    setStatus('<span class="spinner"></span>Getting a fresh Relay quote…');
    const { quote } = await api('/api/relay/quote', {
      method: 'POST', body: relayQuoteBody(wallet, prev.fi, prev.ti, prev.amountAtomic),
    });
    if (BigInt(quote.minAmountOut) < (BigInt(prev.minAmountOut) * 99n) / 100n) {
      state.quote = { ...quote, fi: prev.fi, ti: prev.ti, amountAtomic: prev.amountAtomic, relay: true };
      setStatus('The price moved by more than 1% since the quote. Nothing was sent: check the new amount and press Bridge again.', 'warn');
      scheduleQuote();
      return restore();
    }
    const chainId = BRIDGE_CHAINS[state.fromChain].chainId;
    setStatus('<span class="spinner"></span>Switching wallet to ' + BRIDGE_CHAINS[state.fromChain].label + '…');
    await ensureOnChain(state.fromChain);
    const signer = await getSigner();
    const reader = await readProvider(state.fromChain);

    let depositHash = null;
    for (const tx of quote.steps) {
      if (tx.chainId !== chainId) throw new Error('Relay returned a transaction for another chain');
      const what = tx.id === 'approve' ? `approve ${prev.fi.symbol}` : 'bridge via Relay';
      if (tx.id === 'approve') {
        // Skip the approval when the allowance already covers the amount.
        const spender = ethers.getAddress('0x' + tx.data.slice(34, 74));
        const allowance = await new ethers.Contract(tx.to, ERC20_ABI, reader).allowance(wallet, spender);
        if (allowance >= BigInt(prev.amountAtomic)) continue;
      }
      setStatus(`<span class="spinner"></span>Checking the transaction (${what})…`);
      const sim = await runSimulation([reader], { to: tx.to, data: tx.data, value: BigInt(tx.value), from: wallet });
      if (!sim.ok) {
        setStatus(sim.reverted ? `This would fail on-chain (${sim.reason}). Nothing was sent.` : `Not sent: ${sim.reason}`, sim.reverted || sim.funds ? 'error' : 'warn');
        return restore();
      }
      setStatus(`<span class="spinner"></span>Awaiting signature — ${what}…`);
      const sent = await signer.sendTransaction({ to: tx.to, data: tx.data, value: BigInt(tx.value) });
      if (tx.id === 'approve') {
        setStatus('<span class="spinner"></span>Approval confirming…');
        await sent.wait();
        // Our read RPC can lag the wallet's by a block: wait until it sees the allowance, or the next
        // dry-run would report a revert that is not real.
        const spender = ethers.getAddress('0x' + tx.data.slice(34, 74));
        const token = new ethers.Contract(tx.to, ERC20_ABI, reader);
        await waitForAllowance(() => token.allowance(wallet, spender), prev.amountAtomic);
      } else depositHash = sent.hash;
    }

    state.quote = { ...quote, fi: prev.fi, ti: prev.ti, amountAtomic: prev.amountAtomic, relay: true };
    const ex = BRIDGE_CHAINS[state.fromChain].explorer;
    $('statusCard').style.display = 'block';
    $('depositCard').style.display = 'none';
    renderSteps(1);
    $('statusBox').innerHTML = `<div class="status"><span class="spinner"></span>Deposit sent${ex && depositHash ? ` — <a href="${ex}/tx/${depositHash}" target="_blank">view</a>` : ''}. Waiting for Relay to deliver…</div>`;
    setStatus('');
    pollRelayStatus(quote.requestId);
  } catch (e) {
    setStatus('Relay bridge failed: ' + (e.reason || e.shortMessage || e.message || '').slice(0, 140), 'error');
    restore();
  }
}

function pollRelayStatus(requestId) {
  clearInterval(state.statusTimer);
  const q = state.quote;
  const btn = $('bridgeBtn');
  const done = () => { clearInterval(state.statusTimer); btn.disabled = false; btn.textContent = 'Bridge via Relay'; };
  const tick = async () => {
    try {
      const s = await api(`/api/relay/status?requestId=${requestId}`);
      if (s.status === 'success') {
        renderSteps(3);
        const ex = BRIDGE_CHAINS[state.toChain].explorer;
        const link = ex && s.txHashes[0] ? ` — <a href="${ex}/tx/${s.txHashes[0]}" target="_blank">view</a>` : '';
        haptic('success');
        $('statusBox').innerHTML = `<div class="status success">Bridged ✓ about ${Number(ethers.formatUnits(BigInt(q.amountOut), q.ti.decimals)).toLocaleString(undefined, { maximumFractionDigits: 6 })} ${q.ti.symbol} on ${BRIDGE_CHAINS[state.toChain].label}${link}</div>`;
        setStatus('Done ✓', 'success');
        done();
        updateBalance();
      } else if (s.status === 'failure' || s.status === 'refund') {
        renderSteps(1, true);
        $('statusBox').innerHTML = `<div class="status error">${s.status === 'refund' ? 'Relay could not deliver and refunded your wallet.' : 'Relay reported a failure. Funds are refunded to your wallet when a deposit cannot be filled.'}${s.details ? ' ' + s.details.replace(/[<>&]/g, '') : ''}</div>`;
        done();
      } else {
        renderSteps(1);
        $('statusBox').innerHTML = `<div class="status"><span class="spinner"></span>${s.status === 'pending' || s.status === 'submitted' ? 'Relay is delivering…' : 'Waiting for the deposit to confirm…'}</div>`;
      }
    } catch (e) {
      // A status glitch is not a failed bridge: amber, and keep checking.
      $('statusBox').innerHTML = `<div class="status warn">Status check failed (${e.message.slice(0, 80)}). Your bridge is unaffected; retrying…</div>`;
    }
  };
  tick();
  state.statusTimer = setInterval(tick, 4000);
}

/* ---------------- Aori bridge flow ---------------- */
// User signs the EIP-712 order; a maker fills it and delivers to the recipient.
async function startAoriBridge(wallet) {
  const q = state.quote;
  const btn = $('bridgeBtn');
  try {
    btn.disabled = true;
    setStatus('<span class="spinner"></span>Preparing Aori order…');
    const { domain, types, message } = await api('/api/aori/sign-data', {
      method: 'POST',
      body: JSON.stringify({ order: q.order, fromChainKey: state.fromChain }),
    });

    setStatus('<span class="spinner"></span>Awaiting signature — sign the bridge order…');
    const signer = await getSigner();
    const signature = await signer.signTypedData(domain, types, message);

    setStatus('<span class="spinner"></span>Submitting order to Aori…');
    await api('/api/aori/swap', {
      method: 'POST',
      body: JSON.stringify({ orderHash: q.order.orderHash, signature }),
    });

    $('statusCard').style.display = 'block';
    $('depositCard').style.display = 'none';
    renderSteps(1);
    $('statusBox').innerHTML = '<div class="status"><span class="spinner"></span>Order submitted — waiting for maker fill…</div>';
    setStatus('');
    pollAoriStatus();
  } catch (e) {
    setStatus('Aori bridge failed: ' + (e.reason || e.message || '').slice(0, 140), 'error');
    btn.disabled = false;
    btn.textContent = 'Bridge via Aori';
  }
}

async function pollAoriStatus() {
  clearInterval(state.statusTimer);
  const orderHash = state.quote.order.orderHash;
  const tick = async () => {
    try {
      const s = await api(`/api/aori/status?orderHash=${orderHash}`);
      const st = String(s.status || '').toLowerCase();
      if (st === 'completed' || st === 'filled') {
        renderSteps(3);
        haptic('success');
        $('statusBox').innerHTML = `<div class="status success">Bridged ✓ ${Number(ethers.formatUnits(BigInt(state.quote.order.outputAmount), state.quote.ti.decimals)).toLocaleString(undefined, { maximumFractionDigits: 6 })} ${state.quote.ti.symbol} on ${BRIDGE_CHAINS[state.toChain].label}</div>`;
        setStatus('Done ✓', 'success');
        clearInterval(state.statusTimer);
      } else if (['failed', 'cancelled', 'expired'].includes(st)) {
        renderSteps(1, true);
        $('statusBox').innerHTML = `<div class="status error">Bridge ${st}</div>`;
        clearInterval(state.statusTimer);
      } else {
        renderSteps(1);
        $('statusBox').innerHTML = `<div class="status"><span class="spinner"></span>${st || 'pending'}…</div>`;
      }
    } catch (e) {
      $('statusBox').innerHTML = `<div class="status warn">Status check failed: ${e.message.slice(0, 80)} — retrying…</div>`;
    }
  };
  await tick();
  state.statusTimer = setInterval(tick, 5000);
}

/* ---------------- events ---------------- */
function bindEvents() {
  $('bridgeBtn').onclick = startBridge;
  // Choosing a provider (only those that support the route are listed): tokens differ per provider.
  $('bridgeSource').addEventListener('change', e => {
    state.source = e.target.value;
    resetFlow();
    refreshTokens('from');
    refreshTokens('to');
  });
  $('fromChain').addEventListener('change', e => { state.fromChain = e.target.value; applyRoute(['from']); });
  $('toChain').addEventListener('change', e => { state.toChain = e.target.value; applyRoute(['to']); });
  $('fromToken').addEventListener('change', () => { updateBalance(); scheduleQuote(); });
  $('toToken').addEventListener('change', scheduleQuote);
  $('fromAmount').addEventListener('input', scheduleQuote);
  $('flipBtn').onclick = async () => {
    if (!providersFor(state.toChain, state.fromChain, SOURCE_CHAINS, NEAR_TO_ONLY).length) {
      setStatus(`${BRIDGE_CHAINS[state.toChain].label} is receive-only here: you can bridge to it, not from it.`, 'warn');
      return;
    }
    const fromSym = (selTokens().fi || {}).symbol, toSym = (selTokens().ti || {}).symbol;
    [state.fromChain, state.toChain] = [state.toChain, state.fromChain];
    $('fromChain').value = state.fromChain; $('toChain').value = state.toChain;
    await applyRoute(['from', 'to']);
    // Keep the same assets on each side after flipping, where the new lists have them.
    const fi = state.fromTokens.findIndex(t => t.symbol === toSym);
    const ti = state.toTokens.findIndex(t => t.symbol === fromSym);
    if (fi >= 0) $('fromToken').value = String(fi);
    if (ti >= 0) $('toToken').value = String(ti);
    updateBalance(); scheduleQuote();
  };
  $('maxBtn').onclick = async () => {
    const addr = getAddress();
    if (!addr) return;
    const { fi } = selTokens();
    if (!fi) return;
    try {
      const p = await readProvider(state.fromChain);
      if (!fi.address) {
        const bal = await p.getBalance(addr);
        $('fromAmount').value = ethers.formatUnits(bal * 95n / 100n, 18); // keep gas
      } else {
        const c = new ethers.Contract(fi.address, ERC20_ABI, p);
        $('fromAmount').value = ethers.formatUnits(await c.balanceOf(addr), fi.decimals);
      }
      scheduleQuote();
    } catch { /* ignore */ }
  };
}

subscribeToAccountChanges(() => { updateBalance(); scheduleQuote(); });

/* ---------------- gas refill preset (⛽ Get gas, src/gas.js) ---------------- */
// Fills the form for "pay USDC on one chain, receive the destination's native
// gas token". It runs through the same NEAR Intents flow as any bridge; on Monad
// and Optimism, NEAR Intents moves the funds over HOT Protocol's bridge.
export const GAS_MIN_USD = 0.28;
const HOT_ROUTED = new Set(['monad', 'optimism', ...NEAR_TO_ONLY]); // NEAR Intents assets v2_1.omni.hot.tg:*
export const GAS_CHAINS = [...SOURCE_CHAINS.near, ...NEAR_TO_ONLY]
  .map(k => ({ key: k, hot: HOT_ROUTED.has(k), payable: SOURCE_CHAINS.near.includes(k), ...BRIDGE_CHAINS[k] }));

export async function setupGasRefill({ toChain, fromChain, usd }) {
  if (!GAS_CHAINS.some(c => c.key === toChain) || !SOURCE_CHAINS.near.includes(fromChain)) throw new Error('chain not supported for gas refill');
  if (!(Number(usd) >= GAS_MIN_USD)) throw new Error(`Minimum gas refill is $${GAS_MIN_USD.toFixed(2)}`);
  if (toChain === fromChain) throw new Error('pay from a different chain than the one you need gas on');
  state.source = 'near';
  state.quote = null; state.intent = null;
  $('depositCard').style.display = 'none';
  $('statusCard').style.display = 'none';
  clearInterval(state.statusTimer);
  state.fromChain = fromChain; state.toChain = toChain;
  renderChains();
  renderProviders();
  await Promise.all([refreshTokens('from'), refreshTokens('to')]);
  const usdcIdx = state.fromTokens.findIndex(t => t.symbol === 'USDC');
  const nativeIdx = state.toTokens.findIndex(t => !t.address);
  if (usdcIdx < 0) throw new Error(`USDC isn't bridgeable from ${BRIDGE_CHAINS[fromChain].label}`);
  if (nativeIdx < 0) throw new Error(`${BRIDGE_CHAINS[toChain].native} isn't available on ${BRIDGE_CHAINS[toChain].label}`);
  $('fromToken').value = String(usdcIdx);
  $('toToken').value = String(nativeIdx);
  $('fromAmount').value = String(usd);
  updateBalance();
  scheduleQuote();
}

/* ---------------- init ---------------- */
if (document.getElementById('bBridgeBtn')) {
  renderChains();
  renderProviders();
  bindEvents();
  (async () => {
    try {
      await Promise.all([refreshTokens('from'), refreshTokens('to')]);
    } catch (e) {
      $('quoteBox').innerHTML = `<div class="status error">Could not load bridge tokens: ${e.message.slice(0, 100)}</div>`;
    }
  })();
}
