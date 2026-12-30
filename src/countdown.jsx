import { useEffect, useMemo, useRef, useState } from 'react'
import { GameCard } from './App.jsx'
import { DECK, Review, missReason, mono, primary, serif } from './timed.jsx'
import { setsOn, third } from './timed.js'

// ===== Countdown =====
// Twelve cards and 10 seconds. Every SET adds time and its cards are replaced:
// 10 seconds for each of the first five, then a second less each time, down to 1. The game ends when the clock runs out. Cards are drawn at random
// with no deck to run out, and there's always at least one SET showing.
const START = 10000, CARDS = 12;
const bonus = (n) => Math.max(1, Math.min(10, 15 - n));   // seconds for the nth SET
const LOG = 'daily-set:countdown2';   // finished games in this browser: [{n, ms, at}]
const log = () => { try { return JSON.parse(localStorage.getItem(LOG)) || []; } catch { return []; } };
const secs = (ms) => (ms < 60000 ? `${(ms / 1000).toFixed(1)}s` : `${Math.floor(ms / 60000)}:${String(Math.floor(ms / 1000) % 60).padStart(2, '0')}`);

// New random cards in the empty spots (-1) of a board.
function fill(board, avoid = []) {
  for (;;) {
    const used = new Set([...board, ...avoid]);
    const next = board.map((c) => {
      if (c >= 0) return c;
      let n; do n = Math.floor(Math.random() * 81); while (used.has(n));
      used.add(n);
      return n;
    });
    if (setsOn(next).length) return next;
  }
}

function Game({ onOver }) {
  const [board, setBoard] = useState(() => fill(Array(CARDS).fill(-1)));
  const [finds, setFinds] = useState([]);   // ms into the game of each SET
  const [left, setLeft] = useState(START);
  const [picked, setPicked] = useState([]);
  const [wrong, setWrong] = useState('');
  const clock = useRef(null);               // {start, end}
  const over = useRef(null);
  useEffect(() => { over.current = () => onOver({ board, finds, ms: clock.current.end - clock.current.start }); });

  useEffect(() => {
    clock.current ??= { start: Date.now(), end: Date.now() + START };
    const id = setInterval(() => {
      const ms = clock.current.end - Date.now();
      setLeft(Math.max(0, ms));
      if (ms <= 0) { clearInterval(id); over.current(); }
    }, 50);
    return () => clearInterval(id);
  }, []);
  useEffect(() => {
    if (!wrong) return undefined;
    const id = setTimeout(() => { setWrong(''); setPicked([]); }, 900);
    return () => clearTimeout(id);
  }, [wrong]);

  const tap = (c) => {
    const now = Date.now();
    if (wrong || now >= clock.current.end) return;
    const next = picked.includes(c) ? picked.filter((x) => x !== c) : [...picked, c];
    if (next.length < 3) { setPicked(next); return; }
    if (third(next[0], next[1]) !== next[2]) { setPicked(next); setWrong(missReason(next)); return; }
    clock.current.end += bonus(finds.length + 1) * 1000;
    setLeft(clock.current.end - now);
    setPicked([]);
    setFinds([...finds, now - clock.current.start]);
    setBoard(fill(board.map((x) => (next.includes(x) ? -1 : x)), next));
  };

  const low = left <= 5000;
  return (
    <main className="w-full max-w-2xl mx-auto px-3 pt-3 pb-6 flex-1">
      <div className="flex items-start justify-between mb-2 min-h-[56px]">
        <div>
        <div className="flex items-baseline gap-2">
          <span className={`text-4xl font-bold leading-none tabular-nums ${low ? 'text-red-700' : 'text-stone-800'}`} style={mono} role="timer">
            {left < 10000 ? (Math.floor(left / 100) / 10).toFixed(1) : Math.floor(left / 1000)}
          </span>
          {finds.length > 0 && <Bonus key={finds.length} n={bonus(finds.length)} />}
        </div>
        <div className="text-[13px] text-stone-600 pt-1">Next SET +{bonus(finds.length + 1)}</div>
        </div>
        <div className="text-right">
          <div className="text-3xl font-bold leading-none tabular-nums text-stone-800" style={mono} data-testid="score">{finds.length}</div>
          <div className="text-[13px] text-stone-600 py-1.5">{finds.length === 1 ? 'SET' : 'SETs'} found</div>
        </div>
      </div>
      <div className="grid grid-cols-4 gap-2 sm:gap-3">
        {board.map((c, i) => (
          <GameCard key={i} card={DECK[c]} selected={picked.includes(c)} flashing={wrong && picked.includes(c) ? 'bad' : null} onClick={() => tap(c)} />
        ))}
      </div>
      <p className="mt-3 min-h-[24px] text-[14px] text-red-600 font-medium" aria-live="polite">{wrong && `Not a SET: ${wrong}`}</p>
    </main>
  );
}
// The time just won, beside the clock for a second after a find.
function Bonus({ n }) {
  const [on, setOn] = useState(true);
  useEffect(() => { const id = setTimeout(() => setOn(false), 1000); return () => clearTimeout(id); }, []);
  return on && <span className="text-lg font-bold text-stone-600" style={mono}>+{n}</span>;
}

export default function Countdown() {
  const [game, setGame] = useState(0);
  const [result, setResult] = useState(null);
  const all = useMemo(() => (result ? setsOn(result.board) : []), [result]);
  const play = () => { setResult(null); setGame(game + 1); window.scrollTo(0, 0); };
  const over = (r) => {
    const old = log(), best = Math.max(0, ...old.map((x) => x.n));
    try { localStorage.setItem(LOG, JSON.stringify([...old, { n: r.finds.length, ms: r.ms, at: Date.now() }].slice(-500))); } catch { /* this visit only */ }
    setResult({ ...r, best, games: old.length + 1 }); window.scrollTo(0, 0);
  };
  if (game && !result) return <Game key={game} onOver={over} />;
  if (!result) {
    const best = Math.max(0, ...log().map((x) => x.n));
    return (
      <main className="w-full max-w-md mx-auto px-4 pt-5 flex-1">
        <h2 className="text-2xl font-bold text-stone-800" style={serif}>How long can you last?</h2>
        <p className="text-[15px] text-stone-600 mt-1 mb-5 leading-snug">
          You start with 12 cards and 10 seconds. Every SET adds time and brings in three new cards. The first five add 10 seconds each, then it drops by a second each time, down to 1.
        </p>
        <button type="button" className={`${primary} w-full`} onClick={play}>Go</button>
        {best > 0 && <p className="text-[14px] text-stone-600 mt-3">Your best: {best} {best === 1 ? 'SET' : 'SETs'}</p>}
      </main>
    );
  }
  const n = result.finds.length, gaps = result.finds.map((t, i) => t - (i ? result.finds[i - 1] : 0));
  return (
    <main className="w-full max-w-2xl mx-auto px-3 pt-5 flex-1">
      <h2 className="text-2xl font-bold text-stone-800" style={serif}>You found {n} {n === 1 ? 'SET' : 'SETs'}</h2>
      <p className="text-[14px] text-stone-600 mt-1 mb-3">
        You lasted {secs(result.ms)}. {result.games === 1 ? '' : n > result.best ? `New best. It was ${result.best}.` : `Your best is ${result.best}.`}
      </p>
      <button type="button" className={`${primary} w-full`} onClick={play}>Play again</button>
      <Review board={result.board} all={all} finds={[]} missedTitle="Still on the board" />
      {n > 0 && (
        <table className="w-full text-[15px] text-left border-collapse mt-7 border-b border-stone-300">
          <tbody>
            {[['Quickest SET', Math.min(...gaps)], ['Slowest SET', Math.max(...gaps)]].map(([k, v]) => (
              <tr key={k} className="border-t border-stone-300"><td className="py-2">{k}</td><td className="py-2 text-right font-bold tabular-nums" style={mono}>{secs(v)}</td></tr>
            ))}
          </tbody>
        </table>
      )}
    </main>
  );
}
