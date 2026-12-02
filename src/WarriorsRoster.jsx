// Warriors: everyone in the Dojo (BushidoProtocol on Monad), drawn as helmets from their address and live
// numbers (src/dojo/warrior-art.js). Read-only: the list comes from GET /api/warriors, nothing is signed here.
import React, { useEffect, useState } from 'react';
import { CHAINS } from './dex/chains.js';
import { warriorSvg } from './dojo/warrior-art.js';
import { warriorsView } from './dojo/warriors-view.js';
import { retryOnce } from './utils/retry.js';
import { STAT_LABELS } from './dojo/dojo-core.js';

const art = (w) => ({
  __html: warriorSvg(w.address, { ...w, stageKanji: w.stage.kanji }, { title: `${w.stage.name} ${w.short}` }),
});

export default function WarriorsRoster({ trader }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [open, setOpen] = useState(null);
  const explorer = CHAINS.monad.explorer;

  useEffect(() => {
    let live = true;
    retryOnce(async () => {
      const r = await fetch('/api/warriors');
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      return r.json();
    })
      .then((d) => live && setData(d))
      .catch(() => live && setError("Can't read the Dojo right now. This is usually brief."));
    return () => {
      live = false;
    };
  }, []);

  const v = data ? warriorsView(data, trader) : null;
  const sel = v && open ? v.warriors.find((w) => w.address === open) : null;

  return (
    <div className="rounded-xl border border-white/10 p-4 mb-6">
      <div className="flex items-baseline justify-between mb-3">
        <h3 className="font-semibold">⚔️ Warriors of the Dojo</h3>
        {v && <span className="text-xs opacity-60">{v.warriors.length} in the Dojo</span>}
      </div>
      {error && <div className="text-sm text-amber-300">{error}</div>}
      {!v && !error && <div className="text-sm opacity-60">Reading the Dojo from Monad…</div>}
      {v && v.warriors.length === 0 && (
        <div className="text-sm opacity-70">No warriors yet. Be the first to enter.</div>
      )}
      {sel && (
        <div className="rounded-lg border border-amber-400/30 bg-amber-400/5 p-3 mb-3 flex gap-4 items-start">
          <div className="w-28 h-28 shrink-0" dangerouslySetInnerHTML={art(sel)} />
          <div className="flex-1 min-w-0 text-sm">
            <div className="flex items-baseline justify-between gap-2">
              <span className="font-semibold">
                #{sel.rank} · {sel.stage.kanji} {sel.stage.name}
                {sel.you && <span className="ml-1 text-emerald-300">(you)</span>}
              </span>
              <button className="text-xs opacity-60 underline" onClick={() => setOpen(null)}>
                Close
              </button>
            </div>
            <a
              className="font-mono text-xs opacity-70 underline break-all"
              href={`${explorer}/address/${sel.address}`}
              target="_blank"
              rel="noopener noreferrer"
            >
              {sel.address}
            </a>
            <dl className="grid grid-cols-2 gap-x-3 gap-y-1 mt-2 text-xs">
              <dt className="opacity-60">Level</dt>
              <dd className="text-right tabular-nums">{sel.level}</dd>
              <dt className="opacity-60">{STAT_LABELS.vitality} (honor)</dt>
              <dd className="text-right tabular-nums">{sel.honor}</dd>
              <dt className="opacity-60">{STAT_LABELS.focus} (reputation)</dt>
              <dd className="text-right tabular-nums">{sel.reputation}</dd>
              <dt className="opacity-60">Achievements</dt>
              <dd className="text-right tabular-nums">{sel.achievements}</dd>
              <dt className="opacity-60">Mood</dt>
              <dd className="text-right">{sel.mood}</dd>
              <dt className="opacity-60">In the Dojo</dt>
              <dd className="text-right">
                {sel.days === 0 ? 'joined today' : `${sel.days} day${sel.days === 1 ? '' : 's'}`}
              </dd>
            </dl>
          </div>
        </div>
      )}
      {v && v.warriors.length > 0 && (
        <div className="grid grid-cols-3 sm:grid-cols-4 gap-3">
          {v.warriors.map((w) => (
            <button
              key={w.address}
              onClick={() => setOpen(open === w.address ? null : w.address)}
              aria-pressed={open === w.address}
              className={`rounded-lg border p-1.5 text-left bg-black/20 ${
                open === w.address ? 'border-amber-400' : w.you ? 'border-emerald-400/60' : 'border-white/10'
              }`}
            >
              <div className="aspect-square" dangerouslySetInnerHTML={art(w)} />
              <div className="text-[11px] mt-1 flex justify-between gap-1">
                <span className="opacity-60">#{w.rank}</span>
                <span className="font-medium">Lv {w.level}</span>
              </div>
              <div className="text-[10px] font-mono opacity-60 truncate">{w.you ? 'You' : w.short}</div>
            </button>
          ))}
        </div>
      )}
      {v?.note && <div className="text-[11px] opacity-50 mt-2">{v.note}</div>}
      {v?.unread > 0 && (
        <div className="text-[11px] opacity-50 mt-1">
          {v.unread} warrior{v.unread === 1 ? '' : 's'} couldn't be read just now.
        </div>
      )}
      <div className="text-[11px] opacity-50 mt-2">
        Helmets are drawn from each wallet and its on-chain numbers. Level adds studs, reputation raises the crest,
        honor sets the ring colour.
      </div>
    </div>
  );
}
