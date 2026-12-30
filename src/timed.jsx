import { useEffect, useMemo, useRef, useState } from 'react'
import { GameCard, MiniCard } from './App.jsx'
import { FIRST_DAY, SECONDS, addDays, dayBoard, isDay, setsOn, third, today } from './timed.js'

// ===== 60 Seconds tab =====
// The same 20 cards for everyone each day: find as many SETs as you can in a
// minute. The address is /timed, or /timed#2026-12-30 for one day's board.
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
const showDay = (d, opts = { month: 'long', day: 'numeric' }) => new Date(Date.parse(d)).toLocaleDateString(undefined, { ...opts, timeZone: 'UTC' });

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
function SetGrid({ title, list }) {
  if (!list.length) return null;
  return (
    <>
      <h3 className="text-lg font-bold mt-7 mb-2" style={serif}>{title}</h3>
      <div className="grid grid-cols-2 sm:grid-cols-3 gap-x-5 gap-y-3">
        {list.map(({ cards, t }) => (
          <div key={keyOf(cards)}>
            <Cards cards={cards} />
            {t !== undefined && <span className="block text-[12px] text-stone-600 tabular-nums mt-0.5" style={mono}>{(t / 1000).toFixed(1)}s</span>}
          </div>
        ))}
      </div>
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

// How a finished game went. r: {finds, wrong, ms}, left: SETs not found.
function Result({ title, sub, r, left, leftTitle, children }) {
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
      <SetGrid title={leftTitle} list={left.map((cards) => ({ cards }))} />
    </>
  );
}

function ShareButton({ date, n }) {
  const [msg, setMsg] = useState('');
  const share = async () => {
    // Doesn't say how many SETs were there: that would tell a friend before they play.
    const text = `Daily SET, 60 Seconds\n${showDay(date, { month: 'short', day: 'numeric' })}: ${n} ${n === 1 ? 'SET' : 'SETs'}\n${window.location.origin}/timed#${date}`;
    if (navigator.share) {
      try { await navigator.share({ text }); return; } catch (e) { if (e?.name === 'AbortError') return; }
    }
    try { await navigator.clipboard.writeText(text); setMsg('Copied'); setTimeout(() => setMsg(''), 1800); } catch { setMsg("Couldn't copy"); }
  };
  return <button type="button" className={`${primary} w-full`} onClick={share} aria-live="polite">{msg || 'Share'}</button>;
}

// One day's board: the start screen, the game, then the result.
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
  const label = date === today() ? 'Today\u2019s board' : showDay(date);
  const back = <button type="button" onClick={onBack} className="text-[14px] font-medium text-red-700 py-2 -mt-2 mb-1">‹ All boards</button>;
  if (!r) {
    return (
      <main className="w-full max-w-md mx-auto px-4 pt-4 flex-1">
        {back}
        <h2 className="text-2xl font-bold text-stone-800" style={serif}>{label}</h2>
        <p className="text-[15px] text-stone-600 mt-1 mb-5 leading-snug">
          20 cards, 60 seconds. Find as many SETs as you can. Your first try is the one that counts, and the clock doesn&rsquo;t stop.
        </p>
        <button type="button" className={`${primary} w-full`} onClick={() => play(true)}>Go</button>
      </main>
    );
  }
  const all = setsOn(dayBoard(date)), got = r.finds.map((f) => keyOf(f.cards));
  const left = all.filter((x) => !got.includes(keyOf(x)));
  const n = r.finds.length;
  return (
    <main className="w-full max-w-md mx-auto px-4 pt-4 flex-1">
      {back}
      <Result r={r} left={left} leftTitle={`${n ? 'The' : 'All'} ${left.length} you missed`}
        title={left.length ? `You found ${n} of ${all.length} SETs` : `You found all ${all.length} SETs`}
        sub={replay ? `Replay, doesn\u2019t count. Your score for this board is ${days[date].finds.length}.`
          : left.length ? label : `${label}, with ${((LIMIT - r.ms) / 1000).toFixed(1)} seconds left`}>
        {!replay && <ShareButton date={date} n={n} />}
        <button type="button" className={`${plain} w-full`} onClick={() => play(false)}>Replay for practice</button>
      </Result>
    </main>
  );
}

// A month of boards. Each played day shows how many of its SETs were found.
function Calendar({ days, onPick }) {
  const now = today();
  const [month, setMonth] = useState(now.slice(0, 7));
  const [y, m] = month.split('-').map(Number);
  const blanks = new Date(Date.UTC(y, m - 1, 1)).getUTCDay(), count = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const step = (n) => setMonth(new Date(Date.UTC(y, m - 1 + n, 1)).toISOString().slice(0, 7));
  const arrow = 'w-11 h-11 flex items-center justify-center rounded-md border border-stone-300 bg-white text-stone-700 text-lg leading-none disabled:opacity-30';
  return (
    <>
      <div className="flex items-center justify-between mb-2">
        <button type="button" className={arrow} aria-label="Previous month" disabled={month <= FIRST_DAY.slice(0, 7)} onClick={() => step(-1)}>‹</button>
        <span className="font-semibold" style={serif}>{showDay(`${month}-01`, { month: 'long', year: 'numeric' })}</span>
        <button type="button" className={arrow} aria-label="Next month" disabled={month >= now.slice(0, 7)} onClick={() => step(1)}>›</button>
      </div>
      <div className="grid grid-cols-7 gap-1 text-center">
        {['S', 'M', 'T', 'W', 'T', 'F', 'S'].map((d, i) => <span key={i} className="text-[11px] text-stone-500 font-semibold">{d}</span>)}
        {Array.from({ length: blanks }, (_, i) => <span key={`b${i}`} />)}
        {Array.from({ length: count }, (_, i) => {
          const date = `${month}-${String(i + 1).padStart(2, '0')}`, r = days[date], open = isDay(date);
          const total = r && setsOn(dayBoard(date)).length;
          return (
            <button key={date} type="button" disabled={!open} onClick={() => onPick(date)}
              aria-label={`${showDay(date)}${r ? `, found ${r.finds.length} of ${total}` : open ? ', not played' : ''}`}
              className={`h-12 rounded-md border flex flex-col items-center justify-center leading-tight disabled:opacity-35
                ${r ? 'bg-stone-800 border-stone-800 text-white' : 'bg-white border-stone-300 text-stone-800'}
                ${date === now ? 'ring-2 ring-red-700 ring-offset-1' : ''}`}>
              <span className={r ? 'text-[11px] text-stone-300' : 'text-[14px]'}>{i + 1}</span>
              {r && <span className="text-[12px] font-bold tabular-nums" style={mono}>{r.finds.length}/{total}</span>}
            </button>
          );
        })}
      </div>
    </>
  );
}

function Front({ name, onOpen }) {
  const [days] = useState(() => loadDays(name));
  const played = Object.keys(days), r = days[today()];
  let streak = 0;
  for (let d = r ? today() : addDays(today(), -1); days[d]?.on === d; d = addDays(d, -1)) streak++;
  return (
    <main className="w-full max-w-md mx-auto px-4 pt-5 flex-1">
      <h2 className="text-2xl font-bold text-stone-800" style={serif}>How many SETs can you find in 60 seconds?</h2>
      <p className="text-[15px] text-stone-600 mt-1 mb-4 leading-snug">Everyone gets the same 20 cards each day, with a different number of SETs every time.</p>
      {r && <p className="text-[15px] text-stone-800 font-semibold mb-2">You found {r.finds.length} of {setsOn(dayBoard(today())).length} today.</p>}
      <button type="button" className={`${r ? plain : primary} w-full`} onClick={() => onOpen(today())}>{r ? 'See today\u2019s result' : 'Play today\u2019s board'}</button>
      <h3 className="text-lg font-bold mt-8 mb-2 text-stone-800" style={serif}>Past boards</h3>
      <p className="flex justify-between text-[14px] text-stone-700 mb-3 tabular-nums">
        <span>Played <b>{played.length}</b></span>
        <span>Streak <b>{streak}</b></span>
        <span>Most found <b>{played.length ? Math.max(...played.map((d) => days[d].finds.length)) : 0}</b></span>
      </p>
      <Calendar days={days} onPick={onOpen} />
    </main>
  );
}

export default function TimedContent({ name }) {
  const [date, setDate] = useState(() => { const h = window.location.hash.slice(1); return isDay(h) ? h : null; });
  const open = (d) => {
    try { window.history.replaceState(null, '', d ? `/timed#${d}` : '/timed'); } catch { /* ignore */ }
    setDate(d); window.scrollTo(0, 0);
  };
  return date ? <Day key={date} name={name} date={date} onBack={() => open(null)} /> : <Front name={name} onOpen={open} />;
}
