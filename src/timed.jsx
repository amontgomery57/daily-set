import { useEffect, useMemo, useRef, useState } from 'react'
import { GameCard, MiniCard, missReason } from './App.jsx'
import { setsOn, third } from './tablegame.js'
import { store } from './tableroom.js'
import { DECK, Frame, ShareButton, mono, plain, primary, serif } from './table.jsx'
import { FIRST_DAY, SECONDS, addDays, dayBoard, isDay, randomBoard, refill, today } from './timed.js'

// ===== Timed: as many SETs as you can in 60 seconds =====
// /timed is the front page (today, archive, random boards), /timed#2026-12-30
// is one day's board, /timed#stay-go or #replace-go starts a random one.
// On a day's board the first try is the one that counts. Its clock never
// stops: leaving or reloading doesn't buy time. Scores are kept in this
// browser only for now.
const LIMIT = SECONDS * 1000;
const DAYS = 'daily-set:timed-days';   // {date: {finds: [{t, cards}], wrong, ms, on}}
const NOW = 'daily-set:timed-now';     // the counted game in progress
const BEST = 'daily-set:timed-best';   // best on random boards: {stay20, replace20}
const readJson = (k) => { try { return JSON.parse(store.get(k)) || null; } catch { return null; } };
const save = (k, v) => store.set(k, JSON.stringify(v));

const clock = (ms) => { const s = Math.ceil(Math.max(0, ms) / 1000); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };
const sets = (n) => `${n} ${n === 1 ? 'SET' : 'SETs'}`;
const keyOf = (cards) => [...cards].sort((a, b) => a - b).join();
const showDay = (d, opts = { month: 'long', day: 'numeric' }) => new Date(Date.parse(d)).toLocaleDateString(undefined, { ...opts, timeZone: 'UTC' });

// Turn a counted game into that day's score. The first score for a day stays.
function finish(g, ms) {
  const days = readJson(DAYS) || {};
  if (!days[g.date]) save(DAYS, { ...days, [g.date]: { finds: g.finds, wrong: g.wrong, ms, on: g.on } });
  save(NOW, null);
}
// The counted game still running, if any. One that ran out while away is scored.
function runningGame() {
  const g = readJson(NOW);
  if (!g) return null;
  if (Date.now() - g.start < LIMIT) return g;
  finish(g, LIMIT);
  return null;
}
function loadDays() { runningGame(); return readJson(DAYS) || {}; }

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

// `date` for a day's board (with `counts` on the first try), or `found` for
// random boards: 'stay' or 'replace'.
function Game({ date, counts, found = 'stay', onDone, onLeave }) {
  const [resume] = useState(() => { const g = counts ? runningGame() : null; return g?.date === date ? g : null; });
  const [start] = useState(() => resume?.start ?? Date.now());
  const [board, setBoard] = useState(() => (date ? dayBoard(date) : randomBoard()));
  const [finds, setFinds] = useState(resume?.finds || []);
  const [here, setHere] = useState(() => finds.map((f) => keyOf(f.cards)));  // found on this board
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
  const cleared = !!date && here.length === all.length;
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
      if (done) finish(g, cleared ? finds[finds.length - 1].t : LIMIT); else save(NOW, g);
    }
    if (done) tell.current({ finds, wrong: misses, ms: cleared ? finds[finds.length - 1].t : LIMIT, board, here });
  }, [counts, date, start, finds, misses, done, cleared, resume, board, here]);

  const tap = (c) => {
    if (!running || wrong || read() >= LIMIT) return;
    const next = picked.includes(c) ? picked.filter((x) => x !== c) : [...picked, c];
    setNote('');
    if (next.length < 3) { setPicked(next); return; }
    if (third(next[0], next[1]) !== next[2]) {
      setPicked(next); setMisses((n) => n + 1);
      setWrong({ cards: next, why: missReason(...next.map((x) => DECK[x])) });
      return;
    }
    const key = keyOf(next);
    setPicked([]);
    if (here.includes(key)) { setNote('You already found that one.'); return; }
    setFinds([...finds, { t: read(), cards: next }]);
    if (!date && found === 'replace') setBoard(refill(board, next));
    else if (!date && here.length + 1 === all.length) { setBoard(randomBoard()); setHere([]); setNote('That was all of them. New board.'); }
    else setHere([...here, key]);
  };

  const last = finds[finds.length - 1];
  if (done) return null;
  return (
    <Frame title={date ? `60 seconds: ${showDay(date)}${counts ? '' : ', replay'}` : '60 seconds: random board'} onLeave={onLeave}>
      <main className="w-full max-w-2xl mx-auto px-3 pt-3 pb-6 flex-1">
        <div className="flex items-start justify-between mb-2 min-h-[56px]">
          <div>
            <div className={`text-3xl font-bold leading-none tabular-nums ${LIMIT - ms <= 10000 ? 'text-red-700' : ''}`} style={mono} role="timer">{clock(LIMIT - ms)}</div>
            {!counts && (
              <button type="button" onClick={() => setPaused(!paused)} className="text-[13px] font-semibold text-stone-700 underline underline-offset-2 py-1.5">{paused ? 'Resume' : 'Pause'}</button>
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
    </Frame>
  );
}

// How a finished game went. r: {finds, wrong, ms}, left: SETs not found.
function Result({ title, sub, r, left, leftTitle, children }) {
  const gaps = r.finds.map((f, i) => f.t - (i ? r.finds[i - 1].t : 0));
  return (
    <main className="w-full max-w-2xl mx-auto px-4 pt-5 pb-10 flex-1">
      <h2 className="text-2xl font-bold" style={serif}>{title}</h2>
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
      <div className="flex flex-wrap gap-2">{children}</div>
      <SetGrid title={leftTitle} list={left.map((cards) => ({ cards }))} />
    </main>
  );
}

// One day's board: the start screen, the game, then the result.
function Day({ date, onBack }) {
  const [days, setDays] = useState(loadDays);
  const [game, setGame] = useState(() => (runningGame()?.date === date ? { id: 1, counts: true } : null));
  const [replay, setReplay] = useState(null);
  const r = replay || days[date];
  const play = (counts) => {
    const other = counts && runningGame();   // starting a day ends any other one still running
    if (other && other.date !== date) finish(other, LIMIT);
    setReplay(null); setGame({ id: (game?.id || 0) + 1, counts }); window.scrollTo(0, 0);
  };
  if (game && !game.over) {
    return (
      <Game key={game.id} date={date} counts={game.counts} onLeave={onBack}
        onDone={(res) => { if (!game.counts) setReplay(res); setDays(loadDays()); setGame({ ...game, over: true }); window.scrollTo(0, 0); }} />
    );
  }
  const name = date === today() ? 'Today\u2019s board' : showDay(date);
  if (!r) {
    return (
      <Frame title="60 seconds">
        <main className="w-full max-w-md mx-auto p-4 pt-6">
          <h2 className="text-2xl font-bold" style={serif}>{name}</h2>
          <p className="text-[15px] text-stone-600 mt-1 mb-5 leading-snug">
            20 cards, 60 seconds. Find as many SETs as you can. Your first try is the one that counts, and the clock doesn&rsquo;t stop.
          </p>
          <button type="button" className={`${primary} w-full mb-2`} onClick={() => play(true)}>Play</button>
          <button type="button" className={`${plain} w-full`} onClick={onBack}>All boards</button>
        </main>
      </Frame>
    );
  }
  const all = setsOn(dayBoard(date)), got = r.finds.map((f) => keyOf(f.cards));
  const left = all.filter((x) => !got.includes(keyOf(x)));
  const n = r.finds.length;
  return (
    <Frame title={`60 seconds: ${showDay(date)}`}>
      <Result r={r} left={left} leftTitle={`${n ? 'The' : 'All'} ${left.length} you missed`}
        title={left.length ? `You found ${n} of ${all.length} SETs` : `You found all ${all.length} SETs`}
        sub={replay ? `Replay, doesn\u2019t count. Your score for this board is ${days[date].finds.length}.`
          : left.length ? `${name}, 20 cards` : `${name}, with ${((LIMIT - r.ms) / 1000).toFixed(1)} seconds left`}>
        {!replay && (
          <ShareButton main label="Share" title="SET in 60 seconds" url={`${window.location.origin}/timed#${date}`} copyText
            text={`SET in 60 seconds, ${showDay(date, { month: 'short', day: 'numeric' })}: I found ${n}`} />
        )}
        <button type="button" className={plain} onClick={() => play(false)}>Replay</button>
        <button type="button" className={plain} onClick={onBack}>All boards</button>
      </Result>
    </Frame>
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

// Today's board in brief, and random boards. Also on the test site's home page.
export function TodayBoard({ onOpen }) {
  const [days] = useState(loadDays);
  const r = days[today()];
  return (
    <button type="button" className={`${primary} w-full`} onClick={() => onOpen(today())}>
      {r ? `Today: ${r.finds.length} of ${setsOn(dayBoard(today())).length} found` : 'Play today\u2019s board'}
    </button>
  );
}
export function RandomBoards({ onStart }) {
  const [best] = useState(() => readJson(BEST) || {});
  return (
    <ul className="border-y border-stone-300">
      {[['stay', 'Cards stay', 'Like the daily. Find them all for a new board.'], ['replace', 'Cards replaced', 'Three new cards after every SET.']].map(([k, t, d]) => (
        <li key={k} className="border-t border-stone-300 first:border-t-0 py-2.5 flex items-center gap-3">
          <span className="flex-1 min-w-0">
            <span className="block text-[15px] font-semibold">{t}</span>
            <span className="block text-[13px] text-stone-600 leading-snug">{d}{best[`${k}20`] ? ` Your best: ${best[`${k}20`]}.` : ''}</span>
          </span>
          <button type="button" className={plain} aria-label={`Play, ${t.toLowerCase()}`} onClick={() => onStart(k)}>Play</button>
        </li>
      ))}
    </ul>
  );
}

function Front({ onOpen, onStart }) {
  const [days] = useState(loadDays);
  const played = Object.keys(days);
  let streak = 0;
  for (let d = days[today()] ? today() : addDays(today(), -1); days[d]?.on === d; d = addDays(d, -1)) streak++;
  return (
    <Frame title="60 seconds">
      <main className="w-full max-w-md mx-auto p-4 pt-6 pb-10">
        <h2 className="text-2xl font-bold" style={serif}>How many SETs can you find in 60 seconds?</h2>
        <p className="text-[15px] text-stone-600 mt-1 mb-4 leading-snug">Everyone gets the same 20 cards each day, with a different number of SETs every time.</p>
        <TodayBoard onOpen={onOpen} />
        <h3 className="text-lg font-bold mt-8 mb-2" style={serif}>Archive</h3>
        <p className="flex justify-between text-[14px] text-stone-700 mb-3 tabular-nums">
          <span>Played <b>{played.length}</b></span>
          <span>Streak <b>{streak}</b></span>
          <span>Most found <b>{played.length ? Math.max(...played.map((d) => days[d].finds.length)) : 0}</b></span>
        </p>
        <Calendar days={days} onPick={onOpen} />
        <h3 className="text-lg font-bold mt-8 mb-2" style={serif}>Random boards</h3>
        <RandomBoards onStart={onStart} />
      </main>
    </Frame>
  );
}

function RandomGame({ found, onBack }) {
  const [id, setId] = useState(1);
  const [r, setR] = useState(null);
  const again = () => { setR(null); setId(id + 1); window.scrollTo(0, 0); };
  const over = (res) => {
    const best = readJson(BEST) || {}, k = `${found}20`, n = res.finds.length;
    setR({ ...res, before: best[k] || 0 });
    if (n > (best[k] || 0)) save(BEST, { ...best, [k]: n });
    window.scrollTo(0, 0);
  };
  if (!r) return <Game key={id} found={found} onDone={over} onLeave={onBack} />;
  const n = r.finds.length, left = setsOn(r.board).filter((x) => !r.here.includes(keyOf(x)));
  return (
    <Frame title="60 seconds: random board">
      <Result r={r} left={left} leftTitle={`${sets(left.length)} left on the last board`} title={`You found ${sets(n)}`}
        sub={!r.before ? 'Your first score on random boards.' : n > r.before ? `New best. It was ${r.before}.` : `Your best is ${r.before}.`}>
        <button type="button" className={primary} onClick={again}>Play again</button>
        <button type="button" className={plain} onClick={onBack}>All boards</button>
      </Result>
    </Frame>
  );
}

const hash = () => window.location.hash.slice(1);
const go = (h) => { if (h) window.location.hash = h; else { window.history.pushState(null, '', '/timed'); window.dispatchEvent(new Event('hashchange')); } };
export default function TimedPage() {
  const [at, setAt] = useState(hash);
  useEffect(() => {
    const f = () => { setAt(hash()); window.scrollTo(0, 0); };
    window.addEventListener('hashchange', f);
    window.addEventListener('popstate', f);
    return () => { window.removeEventListener('hashchange', f); window.removeEventListener('popstate', f); };
  }, []);
  const back = () => go('');
  if (isDay(at)) return <Day key={at} date={at} onBack={back} />;
  const random = at.match(/^(stay|replace)-go$/);
  if (random) return <RandomGame key={at} found={random[1]} onBack={back} />;
  return <Front onOpen={go} onStart={(k) => go(`${k}-go`)} />;
}
