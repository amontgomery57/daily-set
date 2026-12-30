import { useEffect, useMemo, useRef, useState } from 'react'
import { GameCard, MiniCard, cleanName, makeAutoName, missReason, nameIsBlocked } from './App.jsx'
import { third } from './tablegame.js'
import { store } from './tableroom.js'
import { decodeRun, encodeRun, newSeed, replay, runTime } from './race.js'
import { GhostList, listGhost, useGhosts } from './ghosts.jsx'
import { DECK, Frame, Seat, ShareButton, mono, plain, primary, serif } from './table.jsx'

// ===== Play alone, and race a saved game =====
// /race plays a fresh deck. /race#GAME plays the same deck as a saved game,
// with its finds appearing as they happened.
const NOW = 'daily-set:race-now';   // game in progress, so a reload can pick it up
const SAVED = 'daily-set:races';    // this browser's finished games
const readJson = (k, none) => { try { return JSON.parse(store.get(k)) ?? none; } catch { return none; } };

const clock = (ms, tenths = false) => {
  const d = Math.floor(ms / 100), m = Math.floor(d / 600), s = Math.floor(d / 10) % 60;
  return `${m}:${String(s).padStart(2, '0')}${tenths ? `.${d % 10}` : ''}`;
};
const gap = (ms) => (ms < 60000 ? `${(ms / 1000).toFixed(1)}s` : clock(ms));
const raceUrl = (code) => `${window.location.origin}/race#${code}`;
const sets = (n) => `${n} ${n === 1 ? 'SET' : 'SETs'}`;

function Door({ ghost, broken, onStart }) {
  const [name, setName] = useState(() => store.get('daily-set:table-name') || store.get('daily-set:player-name') || makeAutoName());
  const [error, setError] = useState('');
  const ghosts = useGhosts();
  const [saved] = useState(() => readJson(SAVED, []).map((r) => ({ ...r, run: decodeRun(r.code) })).filter((r) => r.run));
  const start = () => {
    const n = name.trim();
    if (!n) setError('Enter a name first.');
    else if (nameIsBlocked(n)) setError("That name can't be used. Try another.");
    else { store.set('daily-set:table-name', n); onStart(n); }
  };
  const who = ghost && cleanName(ghost.name);
  return (
    <Frame title={ghost ? 'Race a ghost' : 'Play alone'}>
      <main className="w-full max-w-md mx-auto p-4 pt-6">
        <h2 className="text-2xl font-bold break-words" style={serif}>{ghost ? `Race ${who}\u2019s game` : 'Play a full deck alone'}</h2>
        <p className="text-[15px] text-stone-600 mt-1 mb-5 leading-snug">
          {ghost
            ? `You get the same deck in the same order. ${who} cleared it in ${clock(runTime(ghost))} with ${sets(ghost.finds.length)}. Finish faster to win.`
            : 'Clear the deck as fast as you can. Your game is saved as a ghost, so other people can race it whenever they like. Or race one of theirs below.'}
        </p>
        {broken && <p className="text-[14px] text-red-700 mb-4">That race link is incomplete, so the saved game can&rsquo;t be opened. Ask for it again, or play a new deck.</p>}
        <label htmlFor="rname" className="block text-[13px] font-semibold mb-1">Your name</label>
        <input id="rname" className="h-11 w-full px-3 border border-stone-300 rounded-md bg-white text-[16px]" value={name} maxLength={20}
          autoComplete="off" onChange={(e) => { setName(e.target.value); setError(''); }} />
        <p className="text-[14px] text-red-700 mt-2 min-h-[20px]" aria-live="polite">{error}</p>
        <button type="button" className={`${primary} w-full`} onClick={start}>{ghost ? 'Start the race' : 'Start'}</button>
        {!ghost && (
          <>
            <h3 className="text-lg font-bold mt-8 mb-1" style={serif}>Race someone</h3>
            <GhostList ghosts={ghosts} onRace={(code) => { if (name.trim() && !nameIsBlocked(name)) store.set('daily-set:table-name', name.trim()); window.location.hash = code; window.scrollTo(0, 0); }} />
          </>
        )}
        {!ghost && saved.length > 0 && (
          <>
            <h3 className="text-lg font-bold mt-8 mb-2" style={serif}>Your saved games</h3>
            <ul className="border-b border-stone-300">
              {saved.map(({ code, at, run }) => (
                <li key={code} className="border-t border-stone-300 py-2.5 flex flex-wrap items-center gap-2">
                  <span className="flex-1 min-w-[110px]">
                    <span className="block font-bold tabular-nums" style={mono}>{clock(runTime(run))}</span>
                    <span className="block text-[13px] text-stone-600">
                      {sets(run.finds.length)}, {new Date(at).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}
                    </span>
                  </span>
                  {Array.isArray(ghosts.rows) && !ghosts.rows.some((g) => g.code === code) && (
                    <button type="button" className={plain} onClick={() => listGhost(code, runTime(run)).catch(() => {}).then(ghosts.load)}>Add to the list</button>
                  )}
                  <ShareButton label="Share" url={raceUrl(code)} title="Race my SET game" text={shareText(run)} />
                </li>
              ))}
            </ul>
            <p className="text-[13px] text-stone-600 mt-2">Kept in this browser only. The links work for anyone.</p>
          </>
        )}
      </main>
    </Frame>
  );
}
const shareText = (run) => `I cleared a full SET deck in ${clock(runTime(run))}. Race my ghost:`;

function Race({ name, ghost, ghostCode, resume, onQuit, onNew, onList }) {
  const [seed] = useState(() => resume?.seed ?? ghost?.seed ?? newSeed());
  const [finds, setFinds] = useState(resume?.finds || []);
  const [misses, setMisses] = useState(resume?.wrong || 0);
  const [ms, setMs] = useState(resume?.ms || 0);
  const [paused, setPaused] = useState(!!resume);
  const [picked, setPicked] = useState([]);
  const [wrong, setWrong] = useState(null);
  const watch = useRef({ base: resume?.ms || 0, since: null });

  const game = useMemo(() => replay(seed, finds), [seed, finds]);
  const done = game.status === 'done';
  const running = !paused && !done;
  const read = () => watch.current.base + (watch.current.since ? Date.now() - watch.current.since : 0);

  // The clock. It stops while paused, and the ghost stops with it.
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

  // Keep the game in progress, about once a second.
  const second = Math.floor(ms / 1000);
  useEffect(() => {
    if (!done) store.set(NOW, JSON.stringify({ seed, finds, wrong: misses, ms: second * 1000, name, ghost: ghostCode }));
  }, [done, seed, finds, misses, second, name, ghostCode]);

  const mine = useMemo(() => ({ seed, name, wrong: misses, finds }), [seed, name, misses, finds]);
  const [listed, setListed] = useState('');
  const myCode = useMemo(() => (done ? encodeRun(mine) : null), [done, mine]);
  useEffect(() => {
    if (!myCode) return;
    store.set(NOW, 'null');
    const old = readJson(SAVED, []);
    if (!old.some((r) => r.code === myCode)) store.set(SAVED, JSON.stringify([{ code: myCode, at: Date.now() }, ...old].slice(0, 20)));
    // Put it on the open list, and count the race against the ghost's record.
    listGhost(myCode, runTime(mine), ghostCode).then((r) => setListed(r === 'ok' ? 'yes' : 'no')).catch(() => setListed('no'));
  }, [myCode, mine, ghostCode]);

  const tap = (c) => {
    if (!running || wrong) return;
    const next = picked.includes(c) ? picked.filter((x) => x !== c) : [...picked, c];
    if (next.length < 3) { setPicked(next); return; }
    if (third(next[0], next[1]) !== next[2]) {
      setPicked(next); setMisses((n) => n + 1);
      setWrong({ cards: next, why: missReason(...next.map((x) => DECK[x])) });
      setTimeout(() => { setWrong(null); setPicked([]); }, 3000);
      return;
    }
    const t = read();
    setPicked([]); setMs(t);
    setFinds([...finds, { t, cards: next }]);
  };

  const who = ghost ? cleanName(ghost.name) : '';
  const shown = done ? runTime(mine) : ms;
  const theirs = ghost ? ghost.finds.filter((f) => done || f.t <= ms) : [];
  const ghostLast = theirs[theirs.length - 1];
  const ghostDone = ghost && theirs.length === ghost.finds.length;
  const n = finds.length;
  // Your latest find against the ghost's find with the same number.
  const pace = ghost && n > 0 && n <= ghost.finds.length ? finds[n - 1].t - ghost.finds[n - 1].t : null;
  const diff = ghost && done ? runTime(mine) - runTime(ghost) : 0;
  const last = finds[n - 1];

  const quit = () => { store.set(NOW, 'null'); onQuit(); };
  const row = 'py-1.5 text-right font-bold tabular-nums';
  const slowest = (f) => Math.max(...f.map((x, i) => x.t - (i ? f[i - 1].t : 0)));

  return (
    <Frame title={ghost ? `Racing ${who}\u2019s ghost` : 'Play alone'} onLeave={quit}>
      <main className="w-full max-w-3xl mx-auto px-2 sm:px-4 pt-3 pb-6 flex-1">
        <div className="flex items-end justify-between gap-2 min-h-[58px] px-1 mb-2">
          <div className="w-[96px]">
            <div className="text-2xl font-bold leading-none tabular-nums" style={mono} role="timer">{clock(shown)}</div>
            {running && (
              <button type="button" onClick={() => setPaused(true)} className="text-[13px] font-semibold text-stone-700 underline underline-offset-2 py-1">Pause</button>
            )}
          </div>
          <div className="w-28">
            {ghost && (
              <Seat p={{ name: ghost.name, sets: theirs.length, tag: ghostDone ? `done, ${clock(runTime(ghost))}` : 'ghost' }}
                lead={theirs.length > n} justFound={running && !!ghostLast && ms - ghostLast.t < 1500} />
            )}
          </div>
          <div className="w-[96px] text-right text-[12px] text-stone-600 leading-tight">
            {!done && (
              <>
                <span className="text-lg font-bold text-stone-800 tabular-nums" style={mono}>{game.deck.length}</span><br />cards in deck
              </>
            )}
          </div>
        </div>

        <section aria-label="Table" className="rounded-[22px] sm:rounded-[28px] border-4 sm:border-[6px] border-[#CDB48A] bg-[#F3ECDF] px-2 py-3 sm:p-4 flex flex-col justify-center" style={{ minHeight: 340 }}>
          {done ? (
            <div className="px-1 py-3 text-center">
              <h2 className="text-xl font-bold leading-snug break-words" style={serif}>
                {!ghost ? 'Deck cleared' : Math.abs(diff) < 10 ? `Dead heat with ${who}` : diff < 0 ? `You beat ${who} by ${gap(-diff)}` : `${who} wins by ${gap(diff)}`}
              </h2>
              <table className="w-full max-w-xs mx-auto text-[15px] text-left border-collapse mt-3">
                {ghost && (
                  <thead className="text-[13px] text-stone-600">
                    <tr><th className="font-normal py-1" /><th className="font-normal text-right">You</th><th className="font-normal text-right pl-3 break-words">{who}</th></tr>
                  </thead>
                )}
                <tbody style={{ fontSize: 15 }}>
                  {[['Time', clock(runTime(mine), true), ghost && clock(runTime(ghost), true)],
                    ['SETs', n, ghost?.finds.length],
                    ['Wrong picks', misses, ghost?.wrong],
                    ['Longest wait', gap(slowest(finds)), ghost && gap(slowest(ghost.finds))]].map(([k, a, b]) => (
                      <tr key={k} className="border-t border-[#DCCBAA]">
                        <td className="py-1.5">{k}</td>
                        <td className={row} style={mono}>{a}</td>
                        {ghost && <td className={`${row} pl-3`} style={mono}>{b}</td>}
                      </tr>
                  ))}
                </tbody>
              </table>
              <p className="text-[14px] text-stone-700 mt-4 mb-2">
                {listed === 'yes' ? 'Your game is on the open list, so anyone can race it.'
                  : listed === 'no' ? 'Your game is saved here, but it couldn\u2019t be added to the open list. You can add it later from the race page.'
                  : 'Saving your game…'}
              </p>
              <div className="flex flex-wrap justify-center gap-2">
                <ShareButton main label="Share your ghost" url={raceUrl(myCode)} title="Race my SET game" text={shareText(mine)} />
                <button type="button" className={plain} onClick={onNew}>New deck</button>
                <button type="button" className={plain} onClick={onList}>Race someone</button>
              </div>
            </div>
          ) : paused ? (
            <div className="text-center py-10">
              <h2 className="text-xl font-bold mb-1" style={serif}>Paused</h2>
              <p className="text-[14px] text-stone-600 mb-4">{ghost ? 'The clock and the ghost are both stopped.' : 'The clock is stopped.'}</p>
              <button type="button" className={primary} onClick={() => setPaused(false)}>Resume</button>
            </div>
          ) : (
            <div className="grid grid-cols-3 gap-1.5 sm:gap-3 sm:grid-cols-none sm:grid-rows-3 sm:grid-flow-col sm:auto-cols-fr">
              {game.board.map((c, i) => (c < 0
                ? <span key={`gap${i}`} aria-hidden="true" style={{ aspectRatio: '4 / 3' }} />
                : <GameCard key={c} card={DECK[c]} selected={picked.includes(c)} flashing={wrong?.cards.includes(c) ? 'bad' : null} onClick={() => tap(c)} />))}
            </div>
          )}
        </section>

        {!done && (
          <>
            <div className="w-28 mx-auto mt-2"><Seat p={{ name, sets: n }} me lead={!!ghost && n > theirs.length} /></div>
            <div className="mt-1 text-center text-[14px] min-h-[64px] flex flex-col items-center gap-1" aria-live="polite">
              {wrong ? <span className="text-red-600 font-medium">Not a SET: {wrong.why}. Wait 3 seconds.</span> : (
                <>
                  {pace !== null && (
                    <span className="text-stone-700">SET {n}: <b>{gap(Math.abs(pace))} {pace <= 0 ? 'ahead of' : 'behind'}</b> {who}</span>
                  )}
                  {last && !paused && (
                    <span className="inline-grid grid-cols-3 gap-1" style={{ width: 126 }}>
                      {last.cards.map((c) => <MiniCard key={c} card={DECK[c]} />)}
                    </span>
                  )}
                  {game.last?.extra > 0 && <span className="text-[13px] text-stone-600">No SET was showing, so {game.last.extra} more cards were dealt.</span>}
                </>
              )}
            </div>
          </>
        )}
      </main>
    </Frame>
  );
}

const hashCode = () => window.location.hash.slice(1);

export default function RacePage() {
  const [code, setCode] = useState(hashCode);
  const ghost = useMemo(() => decodeRun(code), [code]);
  const [play, setPlay] = useState(() => {
    const r = readJson(NOW, null);
    if (!r || (r.ghost || '') !== hashCode() || !Array.isArray(r.finds) || !replay(r.seed, r.finds)) return null;
    return { id: 0, name: r.name, resume: r };
  });
  useEffect(() => {
    const f = () => { setPlay(null); setCode(hashCode()); };
    window.addEventListener('hashchange', f);
    return () => window.removeEventListener('hashchange', f);
  }, []);
  const fresh = (name) => {
    window.history.replaceState(null, '', '/race');
    setCode(''); setPlay((p) => ({ id: (p?.id || 0) + 1, name }));
  };
  if (!play) return <Door key={code} ghost={ghost} broken={!!code && !ghost} onStart={(name) => (code && !ghost ? fresh(name) : setPlay({ id: 1, name }))} />;
  return (
    <Race key={play.id} name={play.name} resume={play.resume} ghost={ghost} ghostCode={ghost ? code : ''}
      onQuit={() => setPlay(null)} onNew={() => fresh(play.name)}
      onList={() => { window.history.replaceState(null, '', '/race'); setCode(''); setPlay(null); }} />
  );
}
