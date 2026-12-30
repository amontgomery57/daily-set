import { useEffect, useMemo, useRef, useState } from 'react'
import { GameCard, MiniCard, missReason } from './App.jsx'
import { setsOn, third } from './tablegame.js'
import { store } from './tableroom.js'
import { DECK, Frame, ShareButton, mono, plain, primary, serif } from './table.jsx'
import { MINUTES, NEW_BOARD_COST, SIZES, randomBoard, readSettings, refill, settingsCode } from './timed.js'

// ===== Timed: as many SETs as you can before the clock runs out =====
const LAST = 'daily-set:timed-last';   // settings used last
const BEST = 'daily-set:timed-best';   // best score for each group of settings
const bests = () => { try { return JSON.parse(store.get(BEST)) || {}; } catch { return {}; } };
const clock = (ms) => { const s = Math.ceil(Math.max(0, ms) / 1000); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };
const sets = (n) => `${n} ${n === 1 ? 'SET' : 'SETs'}`;
const mins = (n) => `${n} ${n === 1 ? 'minute' : 'minutes'}`;

function Choice({ label, options, value, onChange }) {
  return (
    <div role="group" aria-label={label} className="flex items-center justify-between gap-3 py-1.5">
      <span className="text-[14px] text-stone-700">{label}</span>
      <span className="inline-flex border border-stone-300 rounded-md overflow-hidden bg-white">
        {options.map(([v, text]) => (
          <button key={v} type="button" aria-pressed={value === v} onClick={() => onChange(v)}
            className={`h-10 px-3 min-w-[52px] text-[14px] font-semibold border-l border-stone-300 first:border-l-0
                        ${value === v ? 'bg-stone-800 text-white' : 'text-stone-700'}`}>{text}</button>
        ))}
      </span>
    </div>
  );
}

// Also shown on the test site's home page.
export function TimedSettings({ initial, onStart }) {
  const [s, setS] = useState(() => initial || readSettings(store.get(LAST)));
  const pick = (k) => (v) => setS({ ...s, [k]: v });
  const best = bests()[settingsCode(s)];
  return (
    <div>
      <Choice label="Minutes" options={MINUTES.map((m) => [m, m])} value={s.min} onChange={pick('min')} />
      <Choice label="Cards" options={SIZES.map((n) => [n, n])} value={s.size} onChange={pick('size')} />
      <Choice label="Found cards" options={[['replace', 'Replaced'], ['stay', 'Stay']]} value={s.found} onChange={pick('found')} />
      <p className="text-[13px] text-stone-600 leading-snug mt-1 mb-3 min-h-[36px]">
        {s.found === 'replace' ? 'Three new cards come in after every SET.'
          : `Cards stay and can be used again. Find them all for a new board, or swap a board early for ${NEW_BOARD_COST / 1000} seconds.`}
        {best ? ` Your best: ${sets(best)}.` : ''}
      </p>
      <button type="button" className={`${primary} w-full`}
        onClick={() => { store.set(LAST, settingsCode(s)); onStart(s); }}>Start</button>
    </div>
  );
}

function Game({ s, onAgain, onLeave }) {
  const limit = s.min * 60000;
  const [board, setBoard] = useState(() => randomBoard(s.size));
  const [here, setHere] = useState([]);      // SETs found on this board, when cards stay
  const [finds, setFinds] = useState([]);    // {t, cards}
  const [misses, setMisses] = useState(0);
  const [picked, setPicked] = useState([]);
  const [wrong, setWrong] = useState(null);
  const [note, setNote] = useState('');
  const [ms, setMs] = useState(0);
  const [paused, setPaused] = useState(false);
  const [oldBest] = useState(() => bests()[settingsCode(s)] || 0);
  const watch = useRef({ base: 0, since: null });
  const done = ms >= limit;
  const running = !paused && !done;
  const read = () => watch.current.base + (watch.current.since ? Date.now() - watch.current.since : 0);

  useEffect(() => {
    if (!running) return undefined;
    const w = watch.current;
    w.since = Date.now();
    const id = setInterval(() => setMs(w.base + Date.now() - w.since), 100);
    return () => { clearInterval(id); w.base += Date.now() - w.since; w.since = null; };
  }, [running]);
  useEffect(() => {
    const hide = () => { if (document.hidden) setPaused(true); };
    document.addEventListener('visibilitychange', hide);
    return () => document.removeEventListener('visibilitychange', hide);
  }, []);
  useEffect(() => {
    if (!wrong) return undefined;
    const id = setTimeout(() => { setWrong(null); setPicked([]); }, 3000);
    return () => clearTimeout(id);
  }, [wrong]);
  const score = finds.length;
  useEffect(() => {
    if (done && score > (bests()[settingsCode(s)] || 0)) store.set(BEST, JSON.stringify({ ...bests(), [settingsCode(s)]: score }));
  }, [done, score, s]);

  const onBoard = useMemo(() => setsOn(board), [board]);
  const left = onBoard.filter((x) => !here.includes(x.join()));

  const tap = (c) => {
    if (!running || wrong || read() >= limit) return;
    const next = picked.includes(c) ? picked.filter((x) => x !== c) : [...picked, c];
    setNote('');
    if (next.length < 3) { setPicked(next); return; }
    if (third(next[0], next[1]) !== next[2]) {
      setPicked(next); setMisses((n) => n + 1);
      setWrong({ cards: next, why: missReason(...next.map((x) => DECK[x])) });
      return;
    }
    const key = [...next].sort((a, b) => a - b).join();
    setPicked([]);
    if (here.includes(key)) { setNote('You already found that one.'); return; }
    setFinds([...finds, { t: read(), cards: next }]);
    if (s.found === 'replace') setBoard(refill(board, next));
    else if (left.length === 1) { setBoard(randomBoard(s.size)); setHere([]); setNote('That was all of them. New board.'); }
    else setHere([...here, key]);
  };
  const swap = () => {
    if (!running || wrong) return;
    watch.current.base += NEW_BOARD_COST;
    setMs(read());
    setBoard(randomBoard(s.size)); setHere([]); setPicked([]); setNote(`New board. ${NEW_BOARD_COST / 1000} seconds used.`);
  };

  const last = finds[score - 1];
  const gaps = finds.map((f, i) => f.t - (i ? finds[i - 1].t : 0));
  const row = 'py-2 text-right font-bold tabular-nums';
  const about = `${mins(s.min)}, ${s.size} cards`;

  return (
    <Frame title={`Timed: ${about}`} onLeave={onLeave}>
      <main className="w-full max-w-2xl mx-auto px-3 pt-3 pb-6 flex-1">
        {done ? (
          <>
            <h2 className="text-2xl font-bold" style={serif}>Time&rsquo;s up. You found {sets(score)}.</h2>
            <p className="text-[14px] text-stone-600 mt-1">
              {score > oldBest ? (oldBest ? `New best for these settings. It was ${oldBest}.` : 'Your first score with these settings.') : `Your best with these settings is ${oldBest}.`}
            </p>
            <table className="w-full text-[15px] text-left border-collapse my-4 border-b border-stone-300">
              <tbody>
                {[['SETs per minute', (score / s.min).toFixed(1)],
                  ['Quickest SET', score ? `${(Math.min(...gaps) / 1000).toFixed(1)}s` : 'None'],
                  ['Wrong picks', misses]].map(([k, v]) => (
                    <tr key={k} className="border-t border-stone-300"><td className="py-2">{k}</td><td className={row} style={mono}>{v}</td></tr>
                ))}
              </tbody>
            </table>
            <div className="flex flex-wrap gap-2">
              <button type="button" className={primary} onClick={onAgain}>Play again</button>
              <ShareButton label="Challenge someone" title="Timed SET" url={`${window.location.origin}/timed#${settingsCode(s)}`}
                text={`I found ${sets(score)} in ${mins(s.min)} (${s.size} cards). Beat that:`} />
              <button type="button" className={plain} onClick={onLeave}>Change settings</button>
            </div>
            {left.length > 0 && (
              <>
                <h3 className="text-lg font-bold mt-7 mb-2" style={serif}>{sets(left.length)} left on the last board</h3>
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-x-5 gap-y-3">
                  {left.map((x) => (
                    <span key={x.join()} className="grid grid-cols-3 gap-1">{x.map((c) => <MiniCard key={c} card={DECK[c]} />)}</span>
                  ))}
                </div>
              </>
            )}
          </>
        ) : (
          <>
            <div className="flex items-end justify-between mb-2">
              <div>
                <div className={`text-3xl font-bold leading-none tabular-nums ${limit - ms <= 10000 ? 'text-red-700' : ''}`} style={mono} role="timer">{clock(limit - ms)}</div>
                <button type="button" onClick={() => setPaused(!paused)} className="text-[13px] font-semibold text-stone-700 underline underline-offset-2 py-1.5">{paused ? 'Resume' : 'Pause'}</button>
              </div>
              <div className="text-right">
                <div className="text-3xl font-bold leading-none tabular-nums" style={mono} data-testid="score">{score}</div>
                <div className="text-[13px] text-stone-600 py-1.5">{score === 1 ? 'SET' : 'SETs'} found</div>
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
                  <GameCard key={i} card={DECK[c]} selected={picked.includes(c)} flashing={wrong?.cards.includes(c) ? 'bad' : null}
                    marked={here.some((k) => k.split(',').includes(String(c)))} onClick={() => tap(c)} />
                ))}
              </div>
            )}
            <div className="mt-3 min-h-[60px] flex items-start justify-between gap-3 text-[14px]">
              <div aria-live="polite">
                {wrong ? <span className="text-red-600 font-medium">Not a SET: {wrong.why}. Wait 3 seconds.</span>
                  : <span className="text-stone-700">{note}</span>}
                {!wrong && !note && last && !paused && (
                  <span className="grid grid-cols-3 gap-1" style={{ width: 126 }}>{last.cards.map((c) => <MiniCard key={c} card={DECK[c]} />)}</span>
                )}
              </div>
              {s.found === 'stay' && !paused && (
                <button type="button" className={`${plain} flex-shrink-0`} onClick={swap}>New board (&minus;{NEW_BOARD_COST / 1000}s)</button>
              )}
            </div>
          </>
        )}
      </main>
    </Frame>
  );
}

export default function TimedPage() {
  const [start] = useState(() => {
    const code = window.location.hash.slice(1);
    return { s: code ? readSettings(code) : null, go: code.endsWith('-go') };
  });
  const [play, setPlay] = useState(start.go ? { id: 1, s: start.s } : null);
  const [initial, setInitial] = useState(start.s);
  // A reload shouldn't start another game by itself.
  useEffect(() => { if (start.go) window.history.replaceState(null, '', '/timed'); }, [start]);
  if (play) {
    return <Game key={play.id} s={play.s} onAgain={() => setPlay({ ...play, id: play.id + 1 })}
      onLeave={() => { setInitial(play.s); setPlay(null); window.scrollTo(0, 0); }} />;
  }
  return (
    <Frame title="Timed">
      <main className="w-full max-w-md mx-auto p-4 pt-6">
        <h2 className="text-2xl font-bold" style={serif}>Find as many SETs as you can</h2>
        <p className="text-[15px] text-stone-600 mt-1 mb-4 leading-snug">Every board is random, so there could be one SET showing or a dozen.</p>
        <TimedSettings initial={initial} onStart={(s) => { setPlay({ id: 1, s }); window.scrollTo(0, 0); }} />
      </main>
    </Frame>
  );
}
