// Racing a saved game ("ghost"). Everyone racing it gets the same deck in the
// same order. A finished game is just the deck's seed plus what was found and
// when, small enough to travel inside its own link, so nothing is stored on a
// server.
import { addPlayer, call, deal, newGame, setsOn } from './tablegame.js'

const VERSION = 1;

export function newSeed() { return crypto.getRandomValues(new Uint32Array(1))[0]; }

// Never change this shuffle: every saved game depends on it.
function seededDeck(seed) {
  let a = seed >>> 0;
  const rnd = () => {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const d = Array.from({ length: 81 }, (_, i) => i);
  for (let i = 80; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [d[i], d[j]] = [d[j], d[i]]; }
  return d;
}

// The table after these finds, or null if they couldn't have happened.
export function replay(seed, finds) {
  const g = newGame('SOLO');
  addPlayer(g, 'me', 'me');
  deal(g, seededDeck(seed));
  for (const f of finds) if (call(g, 'me', f.cards, 0) !== 'ok') return null;
  return g;
}

// A made-up opponent who clears a fresh deck at about `pace` seconds a SET.
export function computerRun(name, pace) {
  const seed = newSeed(), finds = [];
  for (let t = 0; ;) {
    const g = replay(seed, finds);
    if (g.status === 'done') return { seed, name, wrong: 0, finds };
    const on = setsOn(g.board);
    t += Math.round(pace * 100 * (0.3 + 1.4 * Math.random())) * 10;
    finds.push({ t, cards: on[Math.floor(Math.random() * on.length)] });
  }
}

export const runTime = (run) => run.finds[run.finds.length - 1].t;

// run: {seed, name, wrong, finds: [{t: ms, cards: [a, b, c]}]}
export function encodeRun(run) {
  const name = new TextEncoder().encode(run.name).slice(0, 80);
  const out = [VERSION, run.seed >>> 24, (run.seed >>> 16) & 255, (run.seed >>> 8) & 255, run.seed & 255,
    Math.min(255, run.wrong), name.length, ...name];
  let last = 0;
  for (const f of run.finds) {
    const at = Math.round(f.t / 10);  // hundredths of a second
    let d = Math.max(0, at - last); last = Math.max(last, at);
    while (d > 127) { out.push((d & 127) | 128); d = Math.floor(d / 128); }
    out.push(d, ...f.cards);
  }
  return btoa(String.fromCharCode(...out)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

// -> run, or null for a link that's broken, cut short or not a finished game.
export function decodeRun(code) {
  try {
    if (!code || code.length > 2000) return null;
    const b = Uint8Array.from(atob(code.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
    if (b[0] !== VERSION) return null;
    const seed = ((b[1] << 24) | (b[2] << 16) | (b[3] << 8) | b[4]) >>> 0;
    let i = 7 + b[6], last = 0;
    const name = new TextDecoder().decode(b.slice(7, i)).slice(0, 20), finds = [];
    while (i < b.length) {
      let d = 0, k = 1;
      while (b[i] > 127) { d += (b[i++] & 127) * k; k *= 128; }
      d += b[i++] * k; last += d;
      finds.push({ t: last * 10, cards: [b[i], b[i + 1], b[i + 2]] });
      i += 3;
    }
    if (!finds.length || replay(seed, finds)?.status !== 'done') return null;
    return { seed, name, wrong: b[5], finds };
  } catch { return null; }
}
