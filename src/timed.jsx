import { useEffect, useMemo, useRef, useState } from 'react'
import { GameCard, MiniCard } from './App.jsx'
import { SECONDS, SIZES, boardId, dayBoard, setsOn, sizeOf, third, today } from './timed.js'

// ===== 60 Seconds tab =====
// Two boards a day, 16 and 20 cards, the same for everyone: find as many SETs
// as you can in a minute. /timed#16 and /timed#20 open today's. An archive was
// built and set aside for now (commit e046f34).
// The first try on a board is the one that counts. Its clock never stops:
// leaving or reloading doesn't buy time. Scores are kept in this browser, per
// player, until there is a table for them.
const LIMIT = SECONDS * 1000;
const serif = { fontFamily: '"Georgia", serif' };
const mono = { fontFamily: '"Menlo", monospace' };
const primary = 'h-12 px-6 bg-red-700 hover:bg-red-800 text-white rounded-md font-semibold text-base';
const plain = 'h-12 px-4 bg-white border border-stone-300 hover:bg-stone-50 text-stone-800 rounded-md font-semibold text-[15px]';
const DECK = Array.from({ length: 81 }, (_, n) => ({
  color: ['red', 'green', 'purple'][n % 3],
  shape: ['oval', 'diamond', 'squiggle'][Math.floor(n / 3) % 3],
  shading: ['solid', 'striped', 'open'][Math.floor(n / 9) % 3],
  number: Math.floor(n / 27) + 1,
}));

const mem = new Map();   // when the browser blocks storage
const readJson = (k) => { try { return JSON.parse(localStorage.getItem(k)); } catch { return mem.get(k) ?? null; } };
const save = (k, v) => { mem.set(k, v); try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* memory only */ } };
const daysKey = (name) => `daily-set:timed-days:${encodeURIComponent(name.toLowerCase())}`;  // {date: {finds, wrong, ms, on}}
const nowKey = (name) => `daily-set:timed-now:${encodeURIComponent(name.toLowerCase())}`;    // counted game in progress

// The player was renamed: their boards go with them.
export function moveTimed(from, to) {
  if (from.toLowerCase() === to.toLowerCase()) return;
  const old = readJson(daysKey(from));
  if (old) save(daysKey(to), { ...old, ...readJson(daysKey(to)) });
  const running = readJson(nowKey(from));
  if (running) save(nowKey(to), running);
  try { localStorage.removeItem(daysKey(from)); localStorage.removeItem(nowKey(from)); } catch { /* ignore */ }
}

// Why three cards aren't a SET, from the first feature that fails.
function missReason(cards) {
  const [a, b, c] = cards.map((x) => DECK[x]);
  for (const k of ['color', 'shape', 'number', 'shading']) {
    const v = [a[k], b[k], c[k]];
    if (new Set(v).size !== 2) continue;
    const odd = v.find((x) => v.filter((y) => y === x).length === 1), pair = v.find((x) => x !== odd);
    if (k === 'shape') return `two ${pair}s, one ${odd}`;
    if (k === 'number') return `two cards with ${pair}, one with ${odd}`;
    const w = (x) => (x === 'open' ? 'empty' : x);
    return `two ${w(pair)}, one ${w(odd)}`;
  }
  return '';
}

const clock = (ms) => { const s = Math.ceil(Math.max(0, ms) / 1000); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };
const keyOf = (cards) => [...cards].sort((a, b) => a - b).join();
const showDay = (d, opts = { month: 'long', day: 'numeric' }) => new Date(Date.parse(d.slice(0, 10))).toLocaleDateString(undefined, { ...opts, timeZone: 'UTC' });

// Turn a counted game into that day's score. The first score for a day stays.
function finish(name, g, ms) {
  const days = readJson(daysKey(name)) || {};
  if (!days[g.date]) save(daysKey(name), { ...days, [g.date]: { finds: g.finds, wrong: g.wrong, ms, on: g.on } });
  save(nowKey(name), null);
}
// The counted game still running, if any. One that ran out while away is scored.
function runningGame(name) {
  const g = readJson(nowKey(name));
  if (!g) return null;
  if (Date.now() - g.start < LIMIT) return g;
  finish(name, g, LIMIT);
  return null;
}
function loadDays(name) { runningGame(name); return readJson(daysKey(name)) || {}; }

const Cards = ({ cards }) => <span className="grid grid-cols-3 gap-1">{cards.map((c) => <MiniCard key={c} card={DECK[c]} />)}</span>;
// The board as it was, with every SET on it numbered. Your finds come first, in
// the order you found them, then the ones you missed. A card carries the number
// of each SET it's in; picking a number shows just that SET's three cards.
function Review({ board, all, finds }) {
  const [on, setOn] = useState(null);
  const top = useRef(null);
  const got = finds.map((f) => keyOf(f.cards));
  const list = [...finds, ...all.filter((x) => !got.includes(keyOf(x))).map((cards) => ({ cards }))]
    .map((x, i) => ({ ...x, n: i + 1, found: i < finds.length }));
  const shown = list.find((x) => x.n === on);
  const pick = (n) => setOn(n === on ? null : n);
  const group = (title, rows, first) => rows.length > 0 && (
    <>
      <h3 className={`text-lg font-bold ${first ? 'mt-6' : 'mt-7'} mb-1 text-stone-800`} style={serif}>{title}</h3>
      <div className="grid grid-cols-2 gap-x-3 gap-y-1 -mx-1">
        {rows.map((x) => (
          <button key={x.n} type="button" aria-label={`Show SET ${x.n} on the board`} aria-pressed={x.n === on}
            onClick={() => { setOn(x.n); top.current?.scrollIntoView({ block: 'start' }); }}
            className={`flex items-center gap-1.5 p-1 rounded ${x.n === on ? 'ring-1 ring-inset ring-[#8F7340]' : ''}`}>
            <span className={`w-5 text-right text-[13px] tabular-nums ${x.found ? 'font-bold text-stone-900' : 'text-red-700'}`}>{x.n}</span>
            <span className="flex-1"><Cards cards={x.cards} /></span>
          </button>
        ))}
      </div>
    </>
  );
  return (
    <>
      <h3 ref={top} className="text-lg font-bold mt-7 text-stone-800 scroll-mt-2" style={serif}>Every SET on the board</h3>
      <p className="text-[14px] text-stone-600 leading-snug mb-3">
        Each number is a SET. {finds.length > 0 && finds.length < all.length && <><b className="text-stone-900">Bold</b> ones you found, <span className="text-red-700">red</span> ones you missed. </>}Tap one to see its cards.
      </p>
      <div role="group" aria-label="SETs on the board" className="grid grid-cols-8 gap-1.5 mb-3">
        {list.map((x) => (
          <button key={x.n} type="button" aria-pressed={x.n === on} onClick={() => pick(x.n)}
            aria-label={`SET ${x.n}, ${x.found ? 'found' : 'missed'}`}
            className={`h-10 rounded-md border text-[14px] tabular-nums
              ${x.n === on ? 'bg-stone-800 border-stone-800 text-white font-bold'
                : x.found ? 'bg-white border-stone-400 text-stone-900 font-bold' : 'bg-white border-stone-300 text-red-700'}`}>{x.n}</button>
        ))}
      </div>
      <div className="grid grid-cols-4 gap-x-2 gap-y-1">
        {board.map((c) => {
          const lit = shown?.cards.includes(c);
          return (
            <div key={c} data-card={c} className={shown && !lit ? 'opacity-30' : ''}>
              <GameCard card={DECK[c]} disabled marked={lit ? 'strong' : false} />
              <div className="min-h-[32px] pt-0.5 flex flex-wrap justify-center content-start gap-x-1.5 text-[12px] leading-[15px] tabular-nums">
                {list.filter((x) => x.cards.includes(c)).map((x) => (
                  <span key={x.n} className={x.found ? 'font-bold text-stone-900' : 'text-red-700'}>{x.n}</span>
                ))}
              </div>
            </div>
          );
        })}
      </div>
      {group('You found', list.filter((x) => x.found), true)}
      {group('You missed', list.filter((x) => !x.found), !finds.length)}
    </>
  );
}

// `counts` on the first try at a board; replays can be paused and aren't kept.
function Game({ name, date, counts, onDone, onQuit }) {
  const [resume] = useState(() => { const g = counts ? runningGame(name) : null; return g?.date === date ? g : null; });
  const [start] = useState(() => resume?.start ?? Date.now());
  const [board] = useState(() => dayBoard(date));
  const [finds, setFinds] = useState(resume?.finds || []);
  const [misses, setMisses] = useState(resume?.wrong || 0);
  const [picked, setPicked] = useState([]);
  const [wrong, setWrong] = useState(null);
  const [note, setNote] = useState('');
  const [ms, setMs] = useState(0);
  const [paused, setPaused] = useState(false);
  const watch = useRef({ base: 0, since: null });
  const read = () => (counts ? Date.now() - start
    : watch.current.base + (watch.current.since ? Date.now() - watch.current.since : 0));

  const all = useMemo(() => setsOn(board), [board]);
  const cleared = finds.length === all.length;
  const done = cleared || ms >= LIMIT;
  const running = !paused && !done;

  useEffect(() => {
    if (!running) return undefined;
    const w = watch.current;
    w.since = Date.now();
    const id = setInterval(() => setMs(counts ? Date.now() - start : w.base + Date.now() - w.since), 100);
    return () => { clearInterval(id); w.base += Date.now() - w.since; w.since = null; };
  }, [running, counts, start]);
  useEffect(() => {
    if (counts) return undefined;
    const hide = () => { if (document.hidden) setPaused(true); };
    document.addEventListener('visibilitychange', hide);
    return () => document.removeEventListener('visibilitychange', hide);
  }, [counts]);
  useEffect(() => {
    if (!wrong) return undefined;
    const id = setTimeout(() => { setWrong(null); setPicked([]); }, 3000);
    return () => clearTimeout(id);
  }, [wrong]);

  const tell = useRef(null);
  useEffect(() => { tell.current = onDone; });
  useEffect(() => {
    if (counts) {
      const g = { date, start, finds, wrong: misses, on: resume?.on ?? new Date(start).toISOString().slice(0, 10) };
      if (done) finish(name, g, cleared ? finds[finds.length - 1].t : LIMIT); else save(nowKey(name), g);
    }
    if (done) tell.current({ finds, wrong: misses, ms: cleared ? finds[finds.length - 1].t : LIMIT });
  }, [counts, name, date, start, finds, misses, done, cleared, resume]);

  const tap = (c) => {
    if (!running || wrong || read() >= LIMIT) return;
    const next = picked.includes(c) ? picked.filter((x) => x !== c) : [...picked, c];
    setNote('');
    if (next.length < 3) { setPicked(next); return; }
    if (third(next[0], next[1]) !== next[2]) {
      setPicked(next); setMisses((n) => n + 1);
      setWrong({ cards: next, why: missReason(next) });
      return;
    }
    const key = keyOf(next);
    setPicked([]);
    if (finds.some((f) => keyOf(f.cards) === key)) { setNote('You already found that one.'); return; }
    setFinds([...finds, { t: read(), cards: next }]);
  };

  const last = finds[finds.length - 1];
  if (done) return null;
  return (
    <main className="w-full max-w-2xl mx-auto px-3 pt-3 pb-6 flex-1">
        <div className="flex items-start justify-between mb-2 min-h-[56px]">
          <div>
            <div className={`text-3xl font-bold leading-none tabular-nums ${LIMIT - ms <= 10000 ? 'text-red-700' : ''}`} style={mono} role="timer">{clock(LIMIT - ms)}</div>
            {!counts && (
              <span className="flex gap-4 text-[13px] font-semibold text-stone-700">
                <button type="button" onClick={() => setPaused(!paused)} className="underline underline-offset-2 py-1.5">{paused ? 'Resume' : 'Pause'}</button>
                <button type="button" onClick={onQuit} className="underline underline-offset-2 py-1.5">Quit replay</button>
              </span>
            )}
          </div>
          <div className="text-right">
            <div className="text-3xl font-bold leading-none tabular-nums" style={mono} data-testid="score">{finds.length}</div>
            <div className="text-[13px] text-stone-600 py-1.5">{finds.length === 1 ? 'SET' : 'SETs'} found</div>
          </div>
        </div>
        {paused ? (
          <div className="text-center border border-stone-300 rounded-md bg-white py-16">
            <h2 className="text-xl font-bold mb-3" style={serif}>Paused</h2>
            <button type="button" className={primary} onClick={() => setPaused(false)}>Resume</button>
          </div>
        ) : (
          <div className="grid grid-cols-4 gap-2 sm:gap-3">
            {board.map((c, i) => (
              <GameCard key={i} card={DECK[c]} selected={picked.includes(c)} flashing={wrong?.cards.includes(c) ? 'bad' : null} onClick={() => tap(c)} />
            ))}
          </div>
        )}
        <div className="mt-3 min-h-[44px] text-[14px]" aria-live="polite">
          {wrong ? <span className="text-red-600 font-medium">Not a SET: {wrong.why}. Wait 3 seconds.</span>
            : <span className="text-stone-700">{note}</span>}
          {!wrong && !note && last && !paused && <span className="block" style={{ width: 126 }}><Cards cards={last.cards} /></span>}
        </div>
    </main>
  );
}

// How a finished game went. r: {finds, wrong, ms}, all: every SET on the board.
function Result({ title, sub, r, board, all, children }) {
  const gaps = r.finds.map((f, i) => f.t - (i ? r.finds[i - 1].t : 0));
  return (
    <>
      <h2 className="text-2xl font-bold text-stone-800" style={serif}>{title}</h2>
      <p className="text-[14px] text-stone-600 mt-1">{sub}</p>
      <table className="w-full text-[15px] text-left border-collapse my-4 border-b border-stone-300">
        <tbody>
          {[['Quickest SET', gaps.length ? `${(Math.min(...gaps) / 1000).toFixed(1)}s` : 'None'], ['Wrong picks', r.wrong]].map(([k, v]) => (
            <tr key={k} className="border-t border-stone-300">
              <td className="py-2">{k}</td><td className="py-2 text-right font-bold tabular-nums" style={mono}>{v}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="flex flex-col gap-2">{children}</div>
      <Review board={board} all={all} finds={r.finds} />
    </>
  );
}

function ShareButton({ date, n }) {
  const [msg, setMsg] = useState('');
  const share = async () => {
    // Doesn't say how many SETs were there: that would tell a friend before they play.
    const text = `Daily SET, 60 Seconds\n${showDay(date, { month: 'short', day: 'numeric' })}, ${sizeOf(date)} cards: ${n} ${n === 1 ? 'SET' : 'SETs'}\n${window.location.origin}/timed#${sizeOf(date)}`;
    if (navigator.share) {
      try { await navigator.share({ text }); return; } catch (e) { if (e?.name === 'AbortError') return; }
    }
    try { await navigator.clipboard.writeText(text); setMsg('Copied'); setTimeout(() => setMsg(''), 1800); } catch { setMsg("Couldn't copy"); }
  };
  return <button type="button" className={`${primary} w-full`} onClick={share} aria-live="polite">{msg || 'Share'}</button>;
}

// One board: the start screen, the game, then the result.
function Day({ name, date, onBack }) {
  const [days, setDays] = useState(() => loadDays(name));
  const [game, setGame] = useState(() => (runningGame(name)?.date === date ? { id: 1, counts: true } : null));
  const [replay, setReplay] = useState(null);
  const r = replay || days[date];
  const play = (counts) => {
    const other = counts && runningGame(name);   // starting a day ends any other one still running
    if (other && other.date !== date) finish(name, other, LIMIT);
    setReplay(null); setGame({ id: (game?.id || 0) + 1, counts }); window.scrollTo(0, 0);
  };
  const over = (res) => {
    if (!game.counts) setReplay(res);
    setDays(loadDays(name)); setGame({ ...game, over: true }); window.scrollTo(0, 0);
  };
  if (game && !game.over) {
    return <Game key={game.id} name={name} date={date} counts={game.counts} onDone={over} onQuit={() => setGame({ ...game, over: true })} />;
  }
  const label = `Today\u2019s ${sizeOf(date)}-card board`;
  const back = <button type="button" onClick={onBack} className="text-[14px] font-medium text-red-700 py-2 -mt-2 mb-1">‹ Both boards</button>;
  if (!r) {
    return (
      <main className="w-full max-w-md mx-auto px-4 pt-4 flex-1">
        {back}
        <h2 className="text-2xl font-bold text-stone-800" style={serif}>{label}</h2>
        <p className="text-[15px] text-stone-600 mt-1 mb-5 leading-snug">
          You have 60 seconds. Find as many SETs as you can. The clock can&rsquo;t be paused. You can replay the board afterward, but only this first score is saved.
        </p>
        <button type="button" className={`${primary} w-full`} onClick={() => play(true)}>Go</button>
      </main>
    );
  }
  const all = setsOn(dayBoard(date)), n = r.finds.length, left = all.length - n;
  return (
    <main className="w-full max-w-md mx-auto px-4 pt-4 flex-1">
      {back}
      <Result r={r} board={dayBoard(date)} all={all}
        title={left ? `You found ${n} of ${all.length} SETs` : `You found all ${all.length} SETs`}
        sub={replay ? `Replay, doesn\u2019t count. Your score for this board is ${days[date].finds.length}.`
          : left ? label : `${label}, with ${((LIMIT - r.ms) / 1000).toFixed(1)} seconds left`}>
        {!replay && <ShareButton date={date} n={n} />}
        <button type="button" className={`${plain} w-full`} onClick={() => play(false)}>Replay for practice</button>
      </Result>
    </main>
  );
}

// Today's two boards.
function Front({ name, onOpen }) {
  const [days] = useState(() => loadDays(name));
  return (
    <main className="w-full max-w-md mx-auto px-4 pt-5 flex-1">
      <h2 className="text-2xl font-bold text-stone-800" style={serif}>How many SETs can you find in 60 seconds?</h2>
      <p className="text-[15px] text-stone-600 mt-1 mb-4 leading-snug">Two boards today, the same for everyone. Try both and see which size you like.</p>
      <ul className="border-y border-stone-300">
        {SIZES.map((size) => {
          const id = boardId(today(), size), r = days[id];
          return (
            <li key={size} className="border-t border-stone-300 first:border-t-0 py-4 flex items-center gap-3">
              <span className="flex-1 min-w-0">
                <span className="block text-lg font-bold text-stone-800" style={serif}>{size} cards</span>
                <span className="block text-[14px] text-stone-600">{r ? `You found ${r.finds.length} of ${setsOn(dayBoard(id)).length}` : 'Not played yet'}</span>
              </span>
              <button type="button" className={r ? plain : primary} aria-label={`${r ? 'See result' : 'Play'}, ${size} cards`} onClick={() => onOpen(size)}>{r ? 'See result' : 'Play'}</button>
            </li>
          );
        })}
      </ul>
    </main>
  );
}

export default function TimedContent({ name }) {
  const [size, setSize] = useState(() => SIZES.find((n) => window.location.hash === `#${n}`) || null);
  const open = (n) => {
    try { window.history.replaceState(null, '', n ? `/timed#${n}` : '/timed'); } catch { /* ignore */ }
    setSize(n); window.scrollTo(0, 0);
  };
  return size ? <Day key={size} name={name} date={boardId(today(), size)} onBack={() => open(null)} /> : <Front name={name} onOpen={open} />;
}
