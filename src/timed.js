// Rules of the timed game: 20 cards, 60 seconds, no set number of SETs.
export const SECONDS = 60;
export const SIZE = 20;

// Cards are 0-80, one base-3 digit per feature. The card completing a SET:
export const third = (a, b) => [1, 3, 9, 27].reduce((t, p) =>
  t + p * ((6 - Math.floor(a / p) % 3 - Math.floor(b / p) % 3) % 3), 0);
export function setsOn(board) {
  const on = new Set(board), out = [];
  for (const a of board) for (const b of board) {
    if (b <= a) continue;
    const c = third(a, b);
    if (c > b && on.has(c)) out.push([a, b, c]);
  }
  return out;
}

// ----- The daily board -----
// Everyone gets the same board on the same date, worked out from the date
// alone. Never change `dayBoard`: every past score depends on it. New rules
// need a new version that applies from a set date onward.
export const FIRST_DAY = '2026-12-01';  // test site; set to the launch date before going live
const VERSION = 'timed-1';
function seeded(text) {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
  let a = h >>> 0;
  return () => {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
export function dayBoard(date) {
  for (let n = 0; ; n++) {
    const board = shuffled(seeded(`${VERSION}|${date}|${n}`)).slice(0, SIZE);
    if (setsOn(board).length) return board;
  }
}
function shuffled(random) {
  const d = Array.from({ length: 81 }, (_, i) => i);
  for (let i = 80; i > 0; i--) { const j = Math.floor(random() * (i + 1)); [d[i], d[j]] = [d[j], d[i]]; }
  return d;
}
// Days turn over at midnight UTC, like the daily puzzle.
export const today = () => new Date().toISOString().slice(0, 10);
export const addDays = (date, n) => new Date(Date.parse(date) + n * 86400000).toISOString().slice(0, 10);
export const isDay = (s) => /^\d{4}-\d\d-\d\d$/.test(s) && !Number.isNaN(Date.parse(s))
  && addDays(s, 0) === s && s >= FIRST_DAY && s <= today();
