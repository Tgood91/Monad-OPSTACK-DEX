// Warrior portraits: a kabuto (samurai helmet) drawn from the wallet address plus the warrior's live numbers.
// Pure functions, no dependencies, unit-tested. The same wallet always gets the same helmet colours and crest;
// the on-chain numbers change what grows on it:
//   level        -> number of gold studs on the helmet bowl (1-12)
//   honor        -> the mood ring around the portrait (same bands as petMood)
//   reputation   -> how tall the maedate (front crest) stands
//   growth stage -> the kanji on the crest plate (弟子, 侍, 浪人, 先生, 名人)
// Nothing here is written on-chain; it only draws what the Warrior contract already holds.

const LACQUERS = [
  { name: 'Shu vermilion', a: '#7f1d1d', b: '#ef4444' },
  { name: 'Kuro lacquer', a: '#111827', b: '#4b5563' },
  { name: 'Ai indigo', a: '#1e3a8a', b: '#60a5fa' },
  { name: 'Matcha', a: '#365314', b: '#a3e635' },
  { name: 'Fuji wisteria', a: '#4c1d95', b: '#c4b5fd' },
  { name: 'Kaki persimmon', a: '#7c2d12', b: '#fb923c' },
  { name: 'Sakura', a: '#831843', b: '#f9a8d4' },
  { name: 'Hagane steel', a: '#334155', b: '#cbd5e1' },
];
const CRESTS = ['crescent', 'horns', 'sun', 'flame'];
const MOOD = { Radiant: '#34d399', Ready: '#fbbf24', Steady: '#38bdf8', Weary: '#fb7185' };

function addrBytes(address) {
  const h = String(address || '')
    .toLowerCase()
    .replace(/^0x/, '');
  if (!/^[0-9a-f]{40}$/.test(h)) throw new Error(`not an address: ${address}`);
  return Array.from({ length: 20 }, (_, i) => parseInt(h.slice(i * 2, i * 2 + 2), 16));
}

const esc = (s) =>
  String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

/** Mood band from honor (the contract's name for the number the card calls Vitality). */
export function moodOf(honor) {
  if (honor >= 80) return 'Radiant';
  if (honor >= 60) return 'Ready';
  if (honor >= 40) return 'Steady';
  return 'Weary';
}

/** The look of one warrior: address genes plus its live numbers (all optional). */
export function warriorLook(address, { level = 1, honor = 0, reputation = 0, stageKanji = '弟子' } = {}) {
  const b = addrBytes(address);
  const lv = Math.max(1, Math.min(12, Math.floor(Number(level) || 1)));
  const rep = Math.max(0, Math.min(100, Number(reputation) || 0));
  const mood = moodOf(Number(honor) || 0);
  return {
    lacquer: LACQUERS[b[0] % LACQUERS.length],
    crest: CRESTS[b[1] % CRESTS.length],
    tilt: (b[2] % 7) - 3, // -3..3 degrees
    studs: lv,
    crestHeight: 18 + Math.round(rep * 0.32), // 18..50
    mood,
    ring: MOOD[mood],
    stageKanji: String(stageKanji || '弟子'),
  };
}

function crestPath(kind, h) {
  const top = 70 - h;
  switch (kind) {
    case 'horns': // kuwagata: two tall blades
      return `<path d="M88 74 C80 ${top + 20} 74 ${top + 6} 70 ${top} C84 ${top + 14} 94 ${top + 34} 96 72 Z"/><path d="M112 74 C120 ${top + 20} 126 ${top + 6} 130 ${top} C116 ${top + 14} 106 ${top + 34} 104 72 Z"/>`;
    case 'sun': // a disc on a short stem
      return `<rect x="97" y="${top + 16}" width="6" height="${74 - top - 16}"/><circle cx="100" cy="${top + 12}" r="13"/>`;
    case 'flame':
      return `<path d="M100 ${top} C112 ${top + 18} 118 ${top + 30} 108 74 L92 74 C82 ${top + 30} 88 ${top + 18} 100 ${top} Z"/>`;
    default: // crescent moon
      return `<path d="M72 ${top + 10} C82 ${top + 44} 118 ${top + 44} 128 ${top + 10} C116 ${top + 30} 84 ${top + 30} 72 ${top + 10} Z"/><rect x="97" y="${top + 28}" width="6" height="${74 - top - 28}"/>`;
  }
}

/**
 * SVG string (200×200 viewBox) of the warrior's helmet. Every drawn text is escaped and nothing is loaded from
 * outside, so it is safe to inline with dangerouslySetInnerHTML.
 */
export function warriorSvg(address, stats = {}, { title } = {}) {
  const L = warriorLook(address, stats);
  const id = `w${String(address).slice(2, 10).toLowerCase()}`;
  const studs = Array.from({ length: L.studs }, (_, i) => {
    const t = Math.PI * (0.12 + (0.76 * i) / Math.max(1, L.studs - 1));
    const x = L.studs === 1 ? 100 : 100 - 46 * Math.cos(t);
    const y = L.studs === 1 ? 86 : 120 - 40 * Math.sin(t);
    return `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="2.6" fill="#fcd34d"/>`;
  }).join('');
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 200" role="img" aria-label="${esc(title || `Warrior ${address.slice(0, 6)}…${address.slice(-4)}`)}">
<defs>
  <radialGradient id="${id}bg" cx=".5" cy=".4" r=".7"><stop offset="0" stop-color="${L.lacquer.b}" stop-opacity=".35"/><stop offset="1" stop-color="#0b0b10"/></radialGradient>
  <linearGradient id="${id}bowl" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${L.lacquer.b}"/><stop offset="1" stop-color="${L.lacquer.a}"/></linearGradient>
  <linearGradient id="${id}gold" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#fde68a"/><stop offset=".5" stop-color="#d4a017"/><stop offset="1" stop-color="#8a6a2a"/></linearGradient>
</defs>
<rect width="200" height="200" rx="28" fill="url(#${id}bg)"/>
<circle cx="100" cy="104" r="88" fill="none" stroke="${L.ring}" stroke-width="5" opacity=".9"/>
<g transform="rotate(${L.tilt} 100 110)">
  <g fill="url(#${id}gold)">${crestPath(L.crest, L.crestHeight)}</g>
  <path d="M50 122 C50 84 72 70 100 70 C128 70 150 84 150 122 Z" fill="url(#${id}bowl)" stroke="#0b0b10" stroke-width="2"/>
  <path d="M60 112 C70 96 84 90 100 90 C116 90 130 96 140 112" fill="none" stroke="#000" stroke-opacity=".25" stroke-width="2"/>
  ${studs}
  <path d="M40 124 L160 124 L170 140 C140 134 60 134 30 140 Z" fill="url(#${id}bowl)" stroke="#0b0b10" stroke-width="2"/>
  <path d="M30 140 C24 150 26 160 34 166 L56 150 Z M170 140 C176 150 174 160 166 166 L144 150 Z" fill="${L.lacquer.a}" stroke="#0b0b10" stroke-width="2"/>
  <path d="M66 130 L134 130 L128 160 C116 170 84 170 72 160 Z" fill="#1f1f27" stroke="#0b0b10" stroke-width="2"/>
  <path d="M78 142 L92 140 M108 140 L122 142" stroke="#f8fafc" stroke-opacity=".85" stroke-width="3" stroke-linecap="round"/>
  <path d="M84 156 C94 152 106 152 116 156" stroke="#94a3b8" stroke-width="2" fill="none"/>
  <rect x="84" y="${108 - 6}" width="32" height="16" rx="3" fill="#0b0b10" stroke="url(#${id}gold)" stroke-width="1.5"/>
  <text x="100" y="${108 + 6}" text-anchor="middle" font-family="'Hiragino Mincho ProN','Yu Mincho',serif" font-weight="700" font-size="${L.stageKanji.length > 1 ? 11 : 13}" fill="#fde68a">${esc(L.stageKanji)}</text>
</g>
</svg>`;
}
