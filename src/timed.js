import { setsOn } from './tablegame.js'

// Rules of the timed game. Boards are drawn at random from all 81 cards with no
// set number of SETs; the only promise is that there's always at least one.
export const MINUTES = [1, 3, 5];
export const SIZES = [12, 16, 20];
export const NEW_BOARD_COST = 5000;  // ms, for swapping a board you're stuck on

const rand = (n) => Math.floor(Math.random() * n);

export function randomBoard(size) {
  for (;;) {
    const d = Array.from({ length: 81 }, (_, i) => i);
    for (let i = 0; i < size; i++) { const j = i + rand(81 - i); [d[i], d[j]] = [d[j], d[i]]; }
    const board = d.slice(0, size);
    if (setsOn(board).length) return board;
  }
}

// Swap a found SET for three random cards that aren't on the board.
export function refill(board, found) {
  for (;;) {
    const next = [...board], used = new Set(board);
    for (const c of found) {
      let n; do n = rand(81); while (used.has(n));
      used.add(n);
      next[board.indexOf(c)] = n;
    }
    if (setsOn(next).length) return next;
  }
}

// Settings travel in the address: /timed#3-16-replace, plus -go to start at once.
export const DEFAULTS = { min: 3, size: 16, found: 'replace' };
export const settingsCode = (s) => `${s.min}-${s.size}-${s.found}`;
export function readSettings(code) {
  const [min, size, found] = String(code || '').split('-');
  return {
    min: MINUTES.includes(+min) ? +min : DEFAULTS.min,
    size: SIZES.includes(+size) ? +size : DEFAULTS.size,
    found: found === 'stay' || found === 'replace' ? found : DEFAULTS.found,
  };
}
