// What the Warriors roster shows, from GET /api/warriors. Pure, unit-tested.
import { growthStage } from './growth.js';
import { moodOf } from './warrior-art.js';
import { daysSince } from './dojo-core.js';

/**
 * Ranked warriors: level, then honor, then reputation, then who joined first. `me` (any case) is flagged.
 * The growth stage uses days in the Dojo and level only: check-in streaks live on each owner's device.
 */
export function warriorsView(data, me = '', nowSec = Math.floor(Date.now() / 1000)) {
  const mine = String(me || '').toLowerCase();
  const list = (data?.warriors || [])
    .filter((w) => !w.unread)
    .map((w) => {
      const days = daysSince(w.createdAt, nowSec);
      const stage = growthStage({ days, level: w.level });
      return {
        ...w,
        you: w.address.toLowerCase() === mine,
        short: `${w.address.slice(0, 6)}…${w.address.slice(-4)}`,
        days,
        idleDays: daysSince(w.lastActivity, nowSec),
        mood: moodOf(w.honor),
        stage: { name: stage.name, kanji: stage.kanji },
      };
    })
    .sort((a, b) => b.level - a.level || b.honor - a.honor || b.reputation - a.reputation || a.createdAt - b.createdAt)
    .map((w, i) => ({ ...w, rank: i + 1 }));
  return {
    warriors: list,
    unread: (data?.warriors || []).filter((w) => w.unread).length,
    note: data?.note || '',
    youIn: list.some((w) => w.you),
  };
}
