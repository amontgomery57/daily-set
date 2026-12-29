// Rules of the live table, kept apart from the screen and the network. A game
// is plain data; every function changes it in place and bumps `v`.
export const MAX_PLAYERS = 30;
const WAIT_MS = 3000;  // after a wrong call

// Cards are 0-80, one base-3 digit per feature. The card completing a SET:
export const third = (a, b) => [1, 3, 9, 27].reduce((t, p) =>
  t + p * ((6 - Math.floor(a / p) % 3 - Math.floor(b / p) % 3) % 3), 0);

// SETs on the board; -1 is an empty spot.
export function setsOn(board) {
  const on = new Set(board), out = [];
  for (const a of board) for (const b of board) {
    if (a < 0 || b <= a) continue;
    const c = third(a, b);
    if (c > b && on.has(c)) out.push([a, b, c]);
  }
  return out;
}

const rand = (n) => {
  const a = new Uint32Array(1);
  crypto.getRandomValues(a);
  return a[0] % n;
};

export const newGame = (code) => ({
  code, status: 'lobby', v: 1, epoch: 1, round: 0, host: null, deck: [], board: [], last: null, players: [],
});

export function addPlayer(g, id, rawName, bot = false) {
  const back = g.players.find((p) => p.id === id);
  if (back) { back.gone = false; back.away = false; g.v++; return 'ok'; }
  if (g.players.filter((p) => !p.gone).length >= MAX_PLAYERS) return 'full';
  const base = String(rawName || '').replace(/\s+/g, ' ').trim().slice(0, 20);
  if (!base) return 'bad_name';
  let name = base;
  for (let i = 2; g.players.some((p) => p.name.toLowerCase() === name.toLowerCase()); i++) name = `${base.slice(0, 17)} ${i}`;
  g.players.push({ id, name, bot, sets: 0, wrong: 0, wait: 0, gone: false, away: false });
  g.v++;
  return 'ok';
}

const BOTS = ['Ada', 'Basil', 'Clover', 'Dot', 'Edgar', 'Fern', 'Gus', 'Hazel'];
export function addBot(g) {
  const free = BOTS.filter((n) => !g.players.some((p) => p.name === n));
  if (!free.length) return 'full';
  const n = free[rand(free.length)];
  return addPlayer(g, `bot-${n}`, n, true);
}

export function removePlayer(g, id) {
  const p = g.players.find((x) => x.id === id);
  if (!p) return;
  // Mid-game their SETs still count, so the seat stays, marked as left.
  if (g.status === 'playing' && p.sets > 0) p.gone = true;
  else g.players = g.players.filter((x) => x !== p);
  g.v++;
}

// Deal three more while no SET is showing; finish when the deck can't help.
function settle(g) {
  let extra = 0;
  while (!setsOn(g.board).length && g.deck.length >= 3) { g.board.push(...g.deck.splice(0, 3)); extra += 3; }
  if (!setsOn(g.board).length) g.status = 'done';
  return extra;
}

function shuffled() {
  const d = Array.from({ length: 81 }, (_, i) => i);
  for (let i = 80; i > 0; i--) { const j = rand(i + 1); [d[i], d[j]] = [d[j], d[i]]; }
  return d;
}
export function deal(g, d = shuffled()) {
  if (g.status === 'playing') return;
  g.players = g.players.filter((p) => !p.gone);
  for (const p of g.players) { p.sets = 0; p.wrong = 0; p.wait = 0; }
  g.board = d.slice(0, 12); g.deck = d.slice(12);
  g.status = 'playing'; g.round++; g.v++;
  g.last = { extra: settle(g) };
}

// Someone calls a SET. -> 'ok' | 'wrong' | 'late' | 'wait' | 'invalid'
export function call(g, id, cards, now) {
  const p = g.players.find((x) => x.id === id && !x.gone);
  if (!p || !Array.isArray(cards) || cards.length !== 3 || new Set(cards).size !== 3
      || cards.some((c) => !Number.isInteger(c) || c < 0 || c > 80)) return 'invalid';
  if (g.status !== 'playing' || !cards.every((c) => g.board.includes(c))) return 'late';
  if (p.wait > now) return 'wait';
  if (third(cards[0], cards[1]) !== cards[2]) { p.wrong++; p.wait = now + WAIT_MS; return 'wrong'; }

  const b = g.board, holes = cards.map((c) => b.indexOf(c)).sort((x, y) => x - y);
  for (const i of holes) b[i] = -1;
  if (b.length > 12) {
    // Extra cards were out: close up to the usual twelve instead of dealing.
    const end = b.length - 3, spare = b.slice(end).filter((c) => c >= 0);
    for (const i of holes) if (i < end) b[i] = spare.shift() ?? -1;
    b.length = end;
  } else if (g.deck.length >= 3) for (const i of holes) b[i] = g.deck.shift();
  p.sets++; g.v++;
  g.last = { by: id, cards, extra: settle(g) };
  return 'ok';
}
