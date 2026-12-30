import { useEffect, useRef, useState } from 'react'
import { GameContent, formatMmSs, generateDailyPuzzle, isSet } from './App.jsx'
import { setUsedMark, useUsedMark } from './usedmark.jsx'

// ===== Test tab: outline or dots on used cards =====
// The daily puzzle's own screen, on past daily puzzles picked at random, so
// nobody sees today's board before playing it for real. The style can be
// switched at any point.
const LOG = 'daily-set:marks-log';   // [{date, mark: 'outline' | 'dots' | 'both', t}]
const log = () => { try { return JSON.parse(localStorage.getItem(LOG)) || []; } catch { return []; } };
const serif = { fontFamily: '"Georgia", serif' };
const STYLES = [['outline', 'Outline'], ['dots', 'Dots']];
const FIRST = Date.UTC(2026, 4, 18), DAY = 86400000;

function pickPuzzle() {
  const played = new Set(log().map((r) => r.date));
  const n = Math.floor((Date.now() - FIRST) / DAY);   // days before today
  for (let i = 0; ; i++) {
    const date = new Date(FIRST + Math.floor(Math.random() * n) * DAY).toISOString().slice(0, 10);
    if (i > 50 || !played.has(date)) return generateDailyPuzzle(date);
  }
}

function Play({ puzzle, active, onSolved }) {
  const mark = useUsedMark();
  const [started, setStarted] = useState(false);
  const [paused, setPaused] = useState(false);
  const [selected, setSelected] = useState([]);
  const [found, setFound] = useState([]);
  const [flash, setFlash] = useState(null);
  const clock = useRef({ ms: 0, since: null });
  const seen = useRef(new Set());            // styles shown during this puzzle
  const running = started && !paused && active;

  useEffect(() => {
    if (!running) return undefined;
    const c = clock.current;
    c.since = Date.now();
    return () => { c.ms += Date.now() - c.since; c.since = null; };
  }, [running]);
  useEffect(() => { if (found.length) seen.current.add(mark); }, [mark, found.length]);
  useEffect(() => {
    const hide = () => { if (document.hidden) setPaused(true); };
    document.addEventListener('visibilitychange', hide);
    return () => document.removeEventListener('visibilitychange', hide);
  }, []);
  useEffect(() => {
    if (!flash) return undefined;
    const id = setTimeout(() => { setSelected([]); setFlash(null); }, 900);
    return () => clearTimeout(id);
  }, [flash]);

  const toggle = (i) => {
    if (flash || !running) return;
    const next = selected.includes(i) ? selected.filter((x) => x !== i) : [...selected, i];
    if (next.length < 3) { setSelected(next); return; }
    const indices = [...next].sort((a, b) => a - b), key = indices.join('-');
    if (!isSet(...indices.map((x) => puzzle.cards[x]))) { setSelected(next); setFlash('bad'); return; }
    if (found.some((f) => f.key === key)) { setSelected(next); setFlash('dup'); return; }
    const all = [...found, { key, indices }];
    setSelected([]); setFound(all);
    if (all.length === puzzle.sets.length) {
      const c = clock.current;
      onSolved((c.ms + Date.now() - c.since) / 1000, seen.current.size > 1 ? 'both' : mark);
    }
  };

  return (
    <GameContent puzzle={puzzle} targetSets={puzzle.sets.length} foundSets={found} selected={selected} flash={flash}
      userPaused={started && paused} activeDate={puzzle.dateKey} isPlayingToday={false} needsStart={!started}
      onStart={() => setStarted(true)} onToggle={toggle} onPause={() => setPaused(true)} onResume={() => setPaused(false)} />
  );
}

export default function MarksTest({ active }) {
  const mark = useUsedMark();
  const [puzzle, setPuzzle] = useState(pickPuzzle);
  const [solved, setSolved] = useState(null);
  const [rows, setRows] = useState(log);
  const next = (style) => { setUsedMark(style); setPuzzle(pickPuzzle()); setSolved(null); window.scrollTo(0, 0); };
  const done = (t, style) => {
    const all = [...log(), { date: puzzle.dateKey, mark: style, t }];
    try { localStorage.setItem(LOG, JSON.stringify(all)); } catch { /* this visit only */ }
    setRows(all); setSolved({ t, style }); window.scrollTo(0, 0);
  };
  const button = 'h-12 px-4 w-full rounded-md font-semibold text-base';
  const other = mark === 'dots' ? STYLES[0] : STYLES[1], same = mark === 'dots' ? STYLES[1] : STYLES[0];
  return (
    <>
      {!solved && (
        <div role="group" aria-label="How used cards are marked" className="flex items-center justify-between gap-3 w-full max-w-6xl mx-auto px-3 pt-3">
          <span className="text-[14px] text-stone-700">Mark used cards with</span>
          <span className="inline-flex border border-stone-300 rounded-md overflow-hidden bg-white">
            {STYLES.map(([v, label]) => (
              <button key={v} type="button" aria-pressed={mark === v} onClick={() => setUsedMark(v)}
                className={`h-10 px-4 text-[14px] font-semibold ${mark === v ? 'bg-stone-800 text-white' : 'text-stone-700'}`}>{label}</button>
            ))}
          </span>
        </div>
      )}
      {solved ? (
        <main className="w-full max-w-md mx-auto px-4 pt-6 flex-1">
          <h2 className="text-2xl font-bold text-stone-800" style={serif}>Solved in {formatMmSs(solved.t)}</h2>
          <p className="text-[15px] text-stone-600 mt-1 mb-4">{solved.style === 'both' ? 'You switched styles during this one.' : `Used cards were marked with ${solved.style === 'dots' ? 'dots' : 'an outline'}.`}</p>
          <button type="button" className={`${button} bg-red-700 hover:bg-red-800 text-white`} onClick={() => next(other[0])}>Next puzzle, with {other[1].toLowerCase()}</button>
          <button type="button" className={`${button} mt-2 bg-white border border-stone-300 text-stone-800`} onClick={() => next(same[0])}>Next puzzle, with {same[1].toLowerCase()}</button>
          <table className="w-full text-[15px] text-left border-collapse mt-6 border-b border-stone-300">
            <thead className="text-[13px] text-stone-600"><tr><th className="font-normal py-1.5">Your puzzles</th><th className="font-normal text-right">Solved</th><th className="font-normal text-right">Average</th></tr></thead>
            <tbody>
              {STYLES.map(([v, label]) => {
                const mine = rows.filter((r) => r.mark === v);
                return (
                  <tr key={v} className="border-t border-stone-300">
                    <td className="py-2">{label}</td>
                    <td className="py-2 text-right font-bold tabular-nums">{mine.length}</td>
                    <td className="py-2 text-right font-bold tabular-nums">{mine.length ? formatMmSs(mine.reduce((x, r) => x + r.t, 0) / mine.length) : 'None yet'}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </main>
      ) : <Play key={puzzle.dateKey} puzzle={puzzle} active={active} onSolved={done} />}
    </>
  );
}
