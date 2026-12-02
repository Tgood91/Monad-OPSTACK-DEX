// "Your Dojo" card for the top of the Bushido tab: the Dojo Pass and the Warrior (the Dojo pet),
// both read from Monad mainnet. Phase 1: display plus two buttons (get a pass, enter the dojo).
// Nothing here changes a pet's stats (only the contract owner can), and there are no pass perks yet.
import React, { useCallback, useEffect, useState } from 'react';
import { CHAINS } from './dex/chains.js';
import { reportOps } from './bushido-gate.js';
import {
  DOJO,
  claimFaucet,
  dojoChainFor,
  dojoTx,
  dojoView,
  loadDojo,
  loadFaucet,
  loadMonBalance,
} from './dojo/dojo-core.js';
import { bow, bowedToday, growthStage, isLowGas, liveStreak, loadBow, saveBow } from './dojo/growth.js';
import DojoPond from './DojoPond.jsx';
import { warriorSvg } from './dojo/warrior-art.js';
import { loadPerk, unlockPerks } from './perks-client.js';
import { runDojoTx } from './dojo/dojo-tx.js';
import { retryOnce } from './utils/retry.js';

const MOOD_RING = {
  Radiant: 'ring-emerald-400',
  Ready: 'ring-amber-400',
  Steady: 'ring-sky-400',
  Weary: 'ring-rose-400',
};

export default function DojoCard({ trader }) {
  const [data, setData] = useState(null);
  const [faucet, setFaucet] = useState(null);
  const [loading, setLoading] = useState(!!trader);
  const [error, setError] = useState('');
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);
  const [bowRec, setBowRec] = useState(() => (trader ? loadBow(trader) : null));
  const [monWei, setMonWei] = useState(null);
  const [perk, setPerk] = useState(() => (trader ? loadPerk(trader) : null));
  const explorer = CHAINS.monad.explorer;

  const refresh = useCallback(async () => {
    if (!trader) return;
    setLoading(true);
    setError('');
    try {
      // One quiet retry first: a one-second hiccup should never reach the screen.
      const [d, f] = await retryOnce(() => Promise.all([loadDojo(trader), loadFaucet(trader)]));
      setData(d);
      setFaucet(f);
      setBowRec(loadBow(trader));
      setPerk(loadPerk(trader));
      loadMonBalance(trader).then(setMonWei); // fail-soft: null means no gas warning
    } catch (e) {
      setError(String(e.message || e).slice(0, 140));
    } finally {
      setLoading(false);
    }
  }, [trader]);
  useEffect(() => {
    refresh();
  }, [refresh]);

  async function act(id) {
    setBusy(true);
    setMsg('');
    try {
      const [web3, cfg] = await Promise.all([import('./utils/web3.js'), import('./config.js')]);
      if (!web3.isConnected()) throw new Error('Connect a wallet first');
      const tx = dojoTx(id, data.fee, data.baseFee);
      const chain = dojoChainFor(id);
      const say = {
        switch: `Switching your wallet to ${chain.name}…`,
        simulate: 'Checking it will succeed…',
        sign:
          id === 'pass' || id === 'passBase'
            ? 'Confirm the Dojo Pass in your wallet…'
            : 'Confirm entering the Dojo in your wallet…',
        wait: 'Sent. Waiting for confirmation…',
      };
      const r = await runDojoTx({
        chainId: chain.chainId,
        chainName: chain.name,
        from: trader,
        tx,
        getChainId: async () => (await web3.getWalletEthersProvider().getNetwork()).chainId,
        switchChain: async (cid) => cfg.appKit.switchNetwork(cfg.appKitNetworkForChainId(cid)),
        simulate: (t) => web3.simulateTx({ to: t.to, data: t.data, value: t.value, from: t.from }),
        send: async (t) => (await web3.getSigner()).sendTransaction({ to: t.to, data: t.data, value: t.value }),
        onStage: (stage) => setMsg(say[stage] || ''),
      });
      setMsg(`Done ✓ ${r.hash.slice(0, 12)}…`);
      await refresh();
    } catch (e) {
      const m = String(e.shortMessage || e.reason || e.message || e).slice(0, 160);
      setMsg('Not sent: ' + m);
      reportOps('warn', 'dojo', m);
    } finally {
      setBusy(false);
    }
  }

  async function unlock() {
    setBusy(true);
    setMsg('Confirm the message in your wallet. It is only a signature: no transaction and no gas.');
    try {
      const web3 = await import('./utils/web3.js');
      if (!web3.isConnected()) throw new Error('Connect a wallet first');
      const rec = await unlockPerks(trader, { signMessage: async (m) => (await web3.getSigner()).signMessage(m) });
      setPerk(rec);
      setMsg(`Pass perks are on for 7 days: ${rec.multiplier}× quote allowance.`);
    } catch (e) {
      setMsg('Perks not unlocked: ' + String(e.shortMessage || e.reason || e.message || e).slice(0, 160));
    } finally {
      setBusy(false);
    }
  }

  function doBow() {
    const next = bow(bowRec || undefined);
    saveBow(trader, next);
    setBowRec(next);
    setMsg(
      next.streak > 1
        ? `You bowed. ${next.streak} days in a row.`
        : 'You bowed. Come back tomorrow to keep the streak.',
    );
  }

  async function claimStarter() {
    setBusy(true);
    setMsg('Sending your starter MON…');
    try {
      const r = await claimFaucet(trader);
      setMsg(`Starter MON sent ✓ ${r.amountMon} MON · ${r.hash.slice(0, 12)}…`);
      window.dispatchEvent(new CustomEvent('bushido:faucet-sent', { detail: { address: trader } }));
      await refresh();
    } catch (e) {
      setMsg('No starter MON: ' + String(e.message || e).slice(0, 160));
    } finally {
      setBusy(false);
    }
  }

  const v = dojoView({ connected: !!trader, loading, error, data, faucet });
  const stage = growthStage({
    days: v.pet?.days || 0,
    level: v.pet?.level || 1,
    streak: liveStreak(bowRec),
  });
  const fmtBal = (w) => String(parseFloat((Number(w) / 1e18).toFixed(4)));
  const Btn = ({ action, secondary }) => (
    <button
      disabled={busy}
      onClick={() => act(action.id)}
      className={
        secondary
          ? 'w-full rounded border border-amber-400/60 bg-transparent text-amber-300 font-semibold p-2 disabled:opacity-40'
          : 'w-full rounded border-0 bg-amber-500/90 text-black font-semibold p-2 disabled:opacity-40'
      }
    >
      {busy ? 'Working…' : action.label}
    </button>
  );

  return (
    <div className="rounded-lg border border-white/10 p-4 mb-6" data-testid="dojo-card">
      <div className="flex items-center justify-between mb-3">
        <span className="font-semibold">⛩ Your Dojo</span>
        {v.kind === 'ready' && (
          <span
            className={`text-xs px-2 py-0.5 rounded-full border ${v.pass.has ? 'border-emerald-400/50 text-emerald-300' : 'border-white/20 opacity-70'}`}
          >
            {v.pass.badge}
          </span>
        )}
      </div>

      {v.kind !== 'ready' && (
        <div className={`text-sm ${v.kind === 'error' ? 'text-amber-300' : 'opacity-60'}`}>
          {v.message}
          {v.kind === 'error' && (
            <button onClick={refresh} className="ml-2 underline">
              Try again
            </button>
          )}
        </div>
      )}

      {v.kind === 'ready' && (
        <>
          {monWei !== null && isLowGas(monWei) && !v.faucet && (
            <div className="text-xs text-amber-300 mb-3">
              Low on MON for gas ({fmtBal(monWei)} MON). Swaps and Dojo buttons on Monad need a little MON.
            </div>
          )}
          {v.faucet ? (
            // Free starter MON: the pond itself is the button (same idea as the Rewards tab's pond).
            <div
              role="button"
              tabIndex={busy || !v.faucet.available ? -1 : 0}
              aria-disabled={busy || !v.faucet.available}
              aria-label={`${v.faucet.label}. Tap the pond.`}
              data-testid="dojo-faucet-pond"
              className={busy || !v.faucet.available ? 'cursor-default' : 'cursor-pointer hover:brightness-110'}
              onClick={() => !busy && v.faucet.available && claimStarter()}
              onKeyDown={(e) => {
                if ((e.key === 'Enter' || e.key === ' ') && !busy && v.faucet.available) {
                  e.preventDefault();
                  claimStarter();
                }
              }}
            >
              <DojoPond
                stageIndex={stage.index}
                bowed={bowedToday(bowRec)}
                streak={liveStreak(bowRec)}
                name={`${stage.name}, ${stage.blurb}. Tap it to claim free MON.`}
              >
                <span className="absolute left-0 right-0 bottom-2.5 flex justify-center pointer-events-none">
                  <span
                    className="px-4 py-2.5 rounded-full font-bold text-sm text-white text-center max-w-[92%] border border-white/40"
                    style={{
                      background: v.faucet.available
                        ? 'linear-gradient(248.86deg,rgba(182,80,158,.58) 10.51%,rgba(23,126,135,.58) 93.41%)'
                        : 'rgba(42,42,53,.62)',
                      backdropFilter: 'blur(7px)',
                      WebkitBackdropFilter: 'blur(7px)',
                      textShadow: '0 1px 3px rgba(0,0,0,.75)',
                    }}
                  >
                    {busy ? 'Working…' : v.faucet.label}
                  </span>
                </span>
              </DojoPond>
              <div className="text-xs opacity-80 -mt-1 mb-3 text-center">{v.faucet.note}</div>
            </div>
          ) : (
            <DojoPond
              stageIndex={stage.index}
              bowed={bowedToday(bowRec)}
              streak={liveStreak(bowRec)}
              name={`${stage.name}, ${stage.blurb}`}
            />
          )}
          {v.pet.registered && (
            <div className="mb-3">
              <div className="flex items-baseline justify-between">
                <span className="font-medium">
                  {stage.kanji} {stage.name}
                </span>
                <span className="text-xs opacity-70">
                  {stage.next ? `${stage.next.left} to ${stage.next.name}` : 'Highest rank'}
                </span>
              </div>
              <div className="h-1.5 rounded bg-white/10 overflow-hidden mt-1">
                <div
                  className="h-full rounded bg-gradient-to-r from-rose-500 to-amber-400"
                  style={{ width: `${stage.pct}%` }}
                />
              </div>
              <div className="text-[11px] opacity-60 mt-1">{stage.blurb}</div>
              <button
                disabled={bowedToday(bowRec)}
                onClick={doBow}
                className="mt-2 w-full rounded border border-rose-400/50 bg-transparent text-rose-200 font-semibold p-2 disabled:opacity-50"
              >
                {bowedToday(bowRec)
                  ? `Bowed today · ${liveStreak(bowRec)} day streak`
                  : 'Bow to your dojo (free, daily)'}
              </button>
              <div className="text-[11px] opacity-50 mt-1">
                The streak is kept on this device. Growth is calculated in the app; nothing is written on-chain.
              </div>
            </div>
          )}
          {v.pet.registered ? (
            <div className="flex gap-4 items-center">
              <div
                role="img"
                aria-label={`Your warrior, ${stage.name}`}
                className={`w-20 h-20 shrink-0 rounded-2xl ring-4 overflow-hidden ${MOOD_RING[v.pet.mood] || 'ring-white/20'}`}
                dangerouslySetInnerHTML={{
                  __html: warriorSvg(trader, {
                    level: data.warrior.level,
                    honor: data.warrior.vitality,
                    reputation: data.warrior.focus,
                    stageKanji: stage.kanji,
                  }),
                }}
              />
              <div className="flex-1 min-w-0">
                <div className="flex items-baseline justify-between">
                  <span className="font-medium">Level {v.pet.level}</span>
                  <span className="text-sm opacity-80">{v.pet.mood}</span>
                </div>
                <div className="text-xs opacity-60 mb-2">
                  {v.pet.days === 0 ? 'Joined today' : `In the dojo ${v.pet.days} day${v.pet.days === 1 ? '' : 's'}`}
                </div>
                {v.pet.meters.map((m) => (
                  <div key={m.label} className="mb-1.5">
                    <div className="flex justify-between text-xs opacity-70">
                      <span>{m.label}</span>
                      <span className="tabular-nums">{m.value}</span>
                    </div>
                    <div className="h-1.5 rounded bg-white/10 overflow-hidden">
                      <div
                        className="h-full rounded bg-gradient-to-r from-amber-500 to-emerald-500"
                        style={{ width: `${m.pct}%` }}
                      />
                    </div>
                  </div>
                ))}
              </div>
            </div>
          ) : (
            <div>
              <div className="text-sm opacity-70 mb-2">
                You haven't entered the Dojo yet. Each wallet gets one warrior.
              </div>
              <Btn action={v.pet.action} />
            </div>
          )}
          {v.pass.has && (
            <div className="rounded border border-emerald-400/30 bg-emerald-400/5 p-3 mt-3">
              {perk ? (
                <div className="text-xs text-emerald-200">
                  Pass perks are on: {perk.multiplier}× quote allowance until{' '}
                  {new Date(perk.exp).toLocaleDateString([], { dateStyle: 'medium' })}.
                </div>
              ) : (
                <>
                  <div className="text-xs opacity-80 mb-2">
                    Your Dojo Pass gives you a {3}× quote allowance. Unlock it with one free signature (valid 7 days).
                  </div>
                  <button
                    disabled={busy}
                    onClick={unlock}
                    className="w-full rounded border border-emerald-400/60 bg-transparent text-emerald-300 font-semibold p-2 disabled:opacity-40"
                  >
                    {busy ? 'Working…' : 'Unlock Pass perks'}
                  </button>
                </>
              )}
            </div>
          )}
          {!v.pass.has && (
            <div className="mt-3">
              <Btn action={v.pass.action} secondary />
              {v.pass.altAction && (
                <div className="mt-2">
                  <Btn action={v.pass.altAction} secondary />
                </div>
              )}
            </div>
          )}
        </>
      )}

      {msg && <div className="text-xs mt-2 opacity-80">{msg}</div>}
      <div className="text-[11px] opacity-60 mt-3">
        On Monad ·{' '}
        <a
          className="underline text-sky-300"
          href={`${explorer}/address/${DOJO.pass}`}
          target="_blank"
          rel="noopener noreferrer"
        >
          Pass
        </a>
        {' · '}
        <a
          className="underline text-sky-300"
          href={`${explorer}/address/${DOJO.warrior}`}
          target="_blank"
          rel="noopener noreferrer"
        >
          Warrior
        </a>
        {' · '}
        <a
          className="underline text-sky-300"
          href={`${DOJO.basePass.explorer}/address/${DOJO.basePass.address}`}
          target="_blank"
          rel="noopener noreferrer"
        >
          Pass on Base
        </a>
      </div>
    </div>
  );
}
