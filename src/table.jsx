import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { GameCard, MiniCard, SharedSvgDefs, cleanName, makeAutoName, missReason, nameIsBlocked } from './App.jsx'
import { MAX_PLAYERS, setsOn, third } from './tablegame.js'
import { Lobby, Room, newCode, store } from './tableroom.js'

// ===== Live table =====
// SET with a real 81-card deck, each player on their own device. Rules are in
// tablegame.js, the connection in tableroom.js; this file draws the table.
const serif = { fontFamily: '"Georgia", serif' };
const mono = { fontFamily: '"Menlo", monospace' };

// Card number 0-80 -> card, one base-3 digit per feature.
const DECK = Array.from({ length: 81 }, (_, n) => ({
  color: ['red', 'green', 'purple'][n % 3],
  shape: ['oval', 'diamond', 'squiggle'][Math.floor(n / 3) % 3],
  shading: ['solid', 'striped', 'open'][Math.floor(n / 9) % 3],
  number: Math.floor(n / 27) + 1,
}));

const ERRORS = {
  not_found: 'That table has closed. Pick another or start your own.',
  full: `This table is full (${MAX_PLAYERS} players).`,
  bad_name: "That name can't be used. Try another.",
};
const OFFLINE = "Couldn't connect. Check your connection and try again.";
const openRoom = (code) => new Room(code, { okName: (n) => !!String(n || '').trim() && !nameIsBlocked(n) });

// Seats run clockwise from your left: up the left side, across the top, down
// the right. You're always at the bottom.
function seatPlan(players, me) {
  const i = Math.max(0, players.findIndex((p) => p.id === me));
  const others = [...players.slice(i + 1), ...players.slice(0, me ? i : 0)];
  if (!me && players[0]) others.unshift(players[0]);
  const n = others.length;
  const side = n < 2 ? 0 : Math.min(4, Math.max(1, Math.floor(n / 3)));
  return { left: others.slice(0, side).reverse(), top: others.slice(side, n - side), right: others.slice(n - side) };
}

// A player's pile of SETs: card backs, one per SET up to five.
function Pile({ n }) {
  const k = Math.min(n, 5);
  return (
    <span className="relative block" style={{ width: 26 + 4, height: 18 + 8 }} aria-hidden="true">
      {k === 0 && <span className="absolute bottom-0 left-0 rounded-[3px] border border-dashed border-stone-300" style={{ width: 26, height: 18 }} />}
      {Array.from({ length: k }, (_, i) => (
        <span key={i} className="absolute rounded-[3px] bg-red-700 border border-white"
              style={{ width: 26, height: 18, left: i, bottom: i * 2 }} />
      ))}
    </span>
  );
}

function Seat({ p, me, lead, justFound, onRemove }) {
  const label = cleanName(p.name);
  return (
    <div className={`flex flex-col items-center text-center min-w-0 w-full ${p.gone || p.away ? 'opacity-50' : ''}`}
         aria-label={`${label}: ${p.sets} ${p.sets === 1 ? 'SET' : 'SETs'}`}>
      <span className="flex items-end gap-1">
        <Pile n={p.sets} />
        <span className={`text-lg leading-none font-bold tabular-nums ${lead ? 'text-red-700' : 'text-stone-800'}`} style={mono}>{p.sets}</span>
      </span>
      <span className={`mt-1 max-w-full truncate px-1 text-[12px] leading-tight rounded font-semibold
                        ${justFound ? 'bg-stone-800 text-white' : 'text-stone-700'}`}>
        {me ? 'You' : label}
      </span>
      {p.tag && <span className="text-[10.5px] text-stone-500 leading-tight">{p.tag}</span>}
      {(p.bot || p.away || p.gone) && (
        <span className="text-[10.5px] text-stone-500 leading-tight">{p.gone ? 'left' : p.away ? 'away' : 'computer'}</span>
      )}
      {onRemove && (
        <button type="button" onClick={onRemove} className="text-[11px] text-red-700 font-semibold py-1">Remove</button>
      )}
    </div>
  );
}

function Frame({ title = 'Live table', onLeave, children }) {
  return (
    <div className="min-h-screen bg-stone-50 text-stone-800 flex flex-col">
      <SharedSvgDefs />
      <header className="bg-red-700 text-white">
        <div className="max-w-5xl mx-auto relative px-4 py-3 text-center">
          <h1 className="text-base sm:text-lg font-semibold leading-tight" style={serif}>
            The Daily <span className="italic">SET</span> Puzzle
          </h1>
          <p className="text-[12px] text-red-100 truncate px-16">{title}</p>
          {onLeave && (
            <button type="button" onClick={onLeave}
              className="absolute right-3 top-1/2 -translate-y-1/2 h-9 px-3 text-[13px] font-semibold border border-white/60 rounded-md">
              Leave
            </button>
          )}
        </div>
      </header>
      {children}
    </div>
  );
}

const primary = 'h-11 px-5 bg-red-700 hover:bg-red-800 text-white rounded-md font-semibold text-[15px] disabled:opacity-50';
const plain = 'h-11 px-4 bg-white border border-stone-300 hover:bg-stone-50 text-stone-800 rounded-md font-semibold text-[14px]';

// Open tables, as announced by their hosts.
function OpenTables({ busy, onJoin }) {
  const [lobby, setLobby] = useState(null);
  useEffect(() => { const l = new Lobby(); setLobby(l); return () => l.close(); }, []);
  return lobby && <OpenTablesList lobby={lobby} busy={busy} onJoin={onJoin} />;
}
function OpenTablesList({ lobby, busy, onJoin }) {
  const { ready, online, tables } = useSyncExternalStore(lobby.subscribe, lobby.snapshot);
  const open = tables.filter((t) => t.names.length);
  if (!open.length) {
    return (
      <p className="text-[15px] text-stone-600 border-t border-stone-300 py-4">
        {ready ? 'No tables are open right now. Start one and it will show up here for everyone.'
          : online ? 'Looking for tables…' : 'Connecting…'}
      </p>
    );
  }
  return (
    <ul className="border-b border-stone-300">
      {open.map((t) => {
        const names = t.names.map(cleanName);
        const n = t.names.length + t.bots;
        const who = names.slice(0, 4).join(', ') + (names.length > 4 ? ` and ${names.length - 4} more` : '')
          + (t.bots ? `, ${t.bots} computer ${t.bots === 1 ? 'player' : 'players'}` : '');
        return (
          <li key={t.code} className="flex items-center gap-3 border-t border-stone-300 py-2.5">
            <div className="flex-1 min-w-0">
              <div className="font-semibold text-[15px] truncate">{names[0]}&rsquo;s table</div>
              <div className="text-[13px] text-stone-600 leading-snug break-words">{who}</div>
              <div className="text-[13px] text-stone-600">
                {t.status === 'playing' ? `Playing, ${t.left} cards left in the deck` : t.status === 'done' ? 'Between games' : 'Waiting to deal'}
              </div>
            </div>
            <button type="button" disabled={busy || n >= MAX_PLAYERS} className={`${plain} flex-shrink-0 disabled:opacity-50`}
              aria-label={`Join ${names[0]}'s table`} onClick={() => onJoin(t.code)}>
              {n >= MAX_PLAYERS ? 'Full' : 'Join'}
            </button>
          </li>
        );
      })}
    </ul>
  );
}

function Door({ initialCode, onEnter }) {
  const [name, setName] = useState(() => store.get('daily-set:table-name') || store.get('daily-set:player-name') || makeAutoName());
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const go = async (table) => {
    if (busy) return;
    if (!name.trim()) { setError('Enter a name first.'); return; }
    setBusy(true); setError('');
    const room = openRoom(table || newCode());
    for (let i = 0; i < 30 && !room.online; i++) await new Promise((r) => setTimeout(r, 200));
    const status = !room.online ? 'offline' : !table ? room.start(name)
      : (await room.find()) ? await room.join(name) : 'not_found';
    if (status === 'ok') { store.set('daily-set:table-name', name.trim()); onEnter(room); return; }
    room.close();
    setError(ERRORS[status] || OFFLINE);
    setBusy(false);
  };
  return (
    <Frame>
      <main className="w-full max-w-md mx-auto p-4 pt-6">
        <h2 className="text-2xl font-bold" style={serif}>Play with a full deck</h2>
        <p className="text-[15px] text-stone-600 mt-1 mb-5 leading-snug">
          Everyone plays the same cards at once. Spot a SET first and it goes in your pile. Most SETs when the deck runs out wins.
        </p>
        <label htmlFor="tname" className="block text-[13px] font-semibold mb-1">Your name</label>
        <input id="tname" className="h-11 w-full px-3 border border-stone-300 rounded-md bg-white text-[16px]" value={name} maxLength={20}
          autoComplete="off" onChange={(e) => { setName(e.target.value); setError(''); }} />
        {initialCode && (
          <button type="button" disabled={busy} className={`${primary} w-full mt-4`} onClick={() => go(initialCode)}>Join this table</button>
        )}
        <p className="text-[14px] text-red-700 mt-2 min-h-[20px]" aria-live="polite">{busy ? '' : error}</p>
        <h3 className="text-lg font-bold mt-3 mb-2" style={serif}>{initialCode ? 'Other open tables' : 'Open tables'}</h3>
        <OpenTables busy={busy} onJoin={go} />
        <button type="button" disabled={busy} className={`${initialCode ? plain : primary} w-full mt-4`} onClick={() => go(null)}>
          {busy ? 'One moment…' : 'Start a table'}
        </button>
        <p className="text-[15px] text-stone-600 mt-8 pt-4 border-t border-stone-300 leading-snug">
          Nobody around? <a href="/race" className="font-semibold text-red-700">Play a deck alone</a> and save it as a ghost for others to race.
        </p>
      </main>
    </Frame>
  );
}

function ShareButton({ label, url, title, text, main, copyText }) {
  const [msg, setMsg] = useState('');
  const share = async () => {
    if (navigator.share && /Mobi|Android/i.test(navigator.userAgent)) {
      try { await navigator.share({ title, text, url }); return; }
      catch (e) { if (e?.name === 'AbortError') return; }
    }
    try { await navigator.clipboard.writeText(copyText ? `${text}\n${url}` : url); setMsg(copyText ? 'Copied' : 'Link copied'); } catch { setMsg(url); }
  };
  return (
    <>
      <button type="button" onClick={share} className={main ? primary : plain}>{label}</button>
      <span className="text-[13px] text-stone-600 basis-full break-all empty:hidden" aria-live="polite">{msg}</span>
    </>
  );
}

// The host's device plays for the computer players: each one spots a random
// SET 8 to 40 seconds after the cards change, usually around 18.
function useComputers(game, amHost, claim) {
  const ref = useRef(null);
  useEffect(() => { ref.current = { game, claim }; });
  const ids = game?.players.filter((p) => p.bot && !p.gone).map((p) => p.id).join() || '';
  const on = amHost && game?.status === 'playing';
  const round = game?.round;
  useEffect(() => {
    if (!on || !ids) return undefined;
    const timers = {};
    const think = (id) => {
      timers[id] = setTimeout(async () => {
        const all = setsOn(ref.current.game.board);
        if (all.length) await ref.current.claim(all[Math.floor(Math.random() * all.length)], id);
        if (id in timers) think(id);
      }, 8000 + Math.min(32000, -Math.log(1 - Math.random()) * 14000));
    };
    ids.split(',').forEach(think);
    return () => { for (const id of Object.keys(timers)) { clearTimeout(timers[id]); delete timers[id]; } };
  }, [on, ids, round]);
}

function Table({ room, onLeft }) {
  const { game, online } = useSyncExternalStore(room.subscribe, room.snapshot);
  const { code, me } = room;
  const [picked, setPicked] = useState([]);
  const [wrong, setWrong] = useState(null);     // {cards, why} while the 3-second wait runs
  const [note, setNote] = useState('');
  const sending = useRef(false);

  const mine = game.players.find((p) => p.id === me && !p.gone);
  const amHost = !!mine && game.host === me;
  const claim = useCallback((cards, as = null) => room.call(cards, as), [room]);
  useComputers(game, amHost, claim);
  const act = (action, arg = null) => room.act(action, arg);

  // Cards someone else just took can't stay picked.
  const sel = picked.filter((c) => game.board.includes(c));

  const tap = async (c) => {
    if (!mine || wrong || sending.current || game.status !== 'playing') return;
    setNote('');
    const next = sel.includes(c) ? sel.filter((x) => x !== c) : [...sel, c];
    setPicked(next);
    if (next.length < 3) return;
    if (third(next[0], next[1]) !== next[2]) {
      // Known wrong already: show why at once, and tell the server so the wait is real.
      setWrong({ cards: next, why: missReason(...next.map((x) => DECK[x])) });
      setTimeout(() => { setWrong(null); setPicked([]); }, 3000);
      claim(next);
      return;
    }
    sending.current = true;
    const s = await claim(next);
    sending.current = false;
    setPicked([]);
    if (s === 'late') setNote('Someone got there first.');
    else if (s === 'offline') setNote("That didn't go through. Try again.");
  };

  const leave = () => { onLeft(); room.leave(); };

  const seats = useMemo(() => seatPlan(game.players, mine ? me : null), [game.players, me, mine]);
  const best = Math.max(0, ...game.players.map((p) => p.sets));
  const last = game.last;
  const finder = last?.by && game.players.find((p) => p.id === last.by);
  const seat = (p) => (
    <Seat key={p.id} p={p} me={p.id === me} lead={best > 0 && p.sets === best}
      justFound={game.status === 'playing' && last?.by === p.id}
      onRemove={amHost && game.status === 'lobby' && p.id !== me ? () => act('remove', p.id) : null} />
  );
  const hostName = cleanName(game.players.find((p) => p.id === game.host)?.name || 'the host');
  const ranked = [...game.players].sort((a, b) => b.sets - a.sets);
  const winners = ranked.filter((p) => p.sets === best);
  const nameOf = (p) => (p.id === me ? 'You' : cleanName(p.name));

  return (
    <Frame onLeave={leave}>
      <main className="w-full max-w-5xl mx-auto px-2 sm:px-4 pt-3 pb-6 flex-1">
        <div className="grid gap-x-1 sm:gap-x-4 gap-y-2 grid-cols-[50px_minmax(0,1fr)_50px] sm:grid-cols-[96px_minmax(0,1fr)_96px]">
          <div className="col-span-3 grid gap-x-2 gap-y-2 justify-center px-1"
               style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(64px, 88px))' }}>
            {seats.top.map(seat)}
          </div>
          <div className="flex flex-col justify-around gap-3 items-center">{seats.left.map(seat)}</div>

          <section aria-label="Table" className="rounded-[22px] sm:rounded-[28px] border-4 sm:border-[6px] border-[#CDB48A] bg-[#F3ECDF] px-1.5 py-3 sm:p-4 flex flex-col justify-center" style={{ minHeight: 300 }}>
            {game.status === 'lobby' && (
              <div className="text-center px-1 py-4">
                <h2 className="text-xl font-bold break-words" style={serif}>{amHost ? 'Your table is open' : `${hostName}\u2019s table`}</h2>
                <p className="text-[14px] text-stone-600 mt-1 mb-4 leading-snug">Anyone can join from the list of open tables, now or after the deal.</p>
                <div className="flex flex-wrap justify-center gap-2">
                  <ShareButton label="Invite people" url={`${window.location.origin}/t/${code}`} title="SET live table" text="Come play SET" />
                  {amHost && <button type="button" className={plain} onClick={() => act('bot')}>Add a computer player</button>}
                </div>
                {amHost
                  ? <button type="button" className={`${primary} mt-3`} onClick={() => act('deal')}>Deal the cards</button>
                  : <p className="text-[14px] text-stone-700 mt-4">Waiting for {hostName} to deal.</p>}
              </div>
            )}

            {game.status === 'playing' && (
              <div className="grid grid-cols-3 gap-1.5 sm:gap-3 sm:grid-cols-none sm:grid-rows-3 sm:grid-flow-col sm:auto-cols-fr">
                {game.board.map((c, i) => (c < 0
                  ? <span key={`gap${i}`} aria-hidden="true" style={{ aspectRatio: '4 / 3' }} />
                  : <GameCard key={c} card={DECK[c]} selected={sel.includes(c)}
                      flashing={wrong?.cards.includes(c) ? 'bad' : null} disabled={!mine} onClick={() => tap(c)} />))}
              </div>
            )}

            {game.status === 'done' && (
              <div className="px-1 py-3 text-center">
                <h2 className="text-xl font-bold leading-snug" style={serif}>
                  {winners.length > 1 ? `Tie: ${winners.map(nameOf).join(' and ')}`
                    : winners[0]?.id === me ? 'You win' : `${nameOf(winners[0])} wins`}
                </h2>
                <p className="text-[13px] text-stone-600 mb-3">The deck is out and there are no SETs left.</p>
                <table className="w-full max-w-xs mx-auto text-[15px] text-left border-collapse">
                  <tbody>
                    {ranked.map((p) => (
                      <tr key={p.id} className="border-t border-[#DCCBAA]">
                        <td className="py-1.5 pr-2 w-6 text-stone-500 tabular-nums">{1 + ranked.filter((q) => q.sets > p.sets).length}</td>
                        <td className={`py-1.5 break-words ${p.id === me ? 'font-bold' : ''}`}>{nameOf(p)}</td>
                        <td className="py-1.5 text-right font-bold tabular-nums" style={mono}>{p.sets}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                {amHost
                  ? <button type="button" className={`${primary} mt-4`} onClick={() => act('deal')}>Deal again</button>
                  : <p className="text-[14px] text-stone-700 mt-4">Waiting for {hostName} to deal again.</p>}
              </div>
            )}
          </section>

          <div className="flex flex-col justify-around gap-3 items-center">{seats.right.map(seat)}</div>

          <div className="col-span-3 flex items-start justify-between gap-2 pt-1 min-h-[64px]">
            <div className="w-[88px] text-[12px] text-stone-600 leading-tight">
              {game.status === 'playing' && (
                <>
                  <span className="text-lg font-bold text-stone-800 tabular-nums" style={mono}>{game.deck.length}</span><br />
                  cards in deck
                </>
              )}
            </div>
            <div className="w-24">{mine ? seat(mine) : null}</div>
            <div className="w-[88px]" />
          </div>
        </div>

        <div className="mt-2 text-center text-[14px] min-h-[44px] flex flex-col items-center gap-1" aria-live="polite">
          {!online && <span className="text-red-700">Connection lost. Trying again…</span>}
          {wrong ? <span className="text-red-600 font-medium">Not a SET: {wrong.why}. Wait 3 seconds.</span>
            : note ? <span className="text-stone-700 font-medium">{note}</span>
            : game.status === 'playing' && finder ? (
              <span className="flex items-center gap-2 text-stone-700">
                <span><b>{nameOf(finder)}</b> found</span>
                <span className="inline-grid grid-cols-3 gap-1" style={{ width: 126 }}>
                  {last.cards.map((c) => <MiniCard key={c} card={DECK[c]} />)}
                </span>
              </span>
            ) : null}
          {game.status === 'playing' && last?.extra > 0 && !wrong && (
            <span className="text-[13px] text-stone-600">There was no SET showing, so {last.extra} more cards were dealt.</span>
          )}
          {!mine && <button type="button" className={plain} onClick={leave}>You&rsquo;re not at this table. Join it</button>}
        </div>
      </main>
    </Frame>
  );
}

export default function LiveTable({ initialCode }) {
  const [room, setRoom] = useState(null);
  const [code, setCode] = useState(initialCode);
  const [checking, setChecking] = useState(!!initialCode);

  // A reload at /t/CODE goes straight back to your seat.
  useEffect(() => {
    if (!initialCode) return undefined;
    let cancelled = false;
    const r = openRoom(initialCode);
    r.find().then((found) => {
      if (cancelled) return;
      if (found && r.game.players.some((p) => p.id === r.me && !p.gone)) setRoom(r); else r.close();
      setChecking(false);
    });
    return () => { cancelled = true; r.close(); };
  }, [initialCode]);

  const enter = (r) => {
    setCode(r.code); setRoom(r);
    window.history.replaceState(null, '', `/t/${r.code}`);
  };
  const left = () => { setRoom(null); setCode(null); window.history.replaceState(null, '', '/table'); };
  if (checking) return <Frame><p className="text-center text-stone-500 p-10">Finding the table…</p></Frame>;
  if (room) return <Table key={code} room={room} onLeft={left} />;
  return <Door key={code || ''} initialCode={code} onEnter={enter} />;
}

// Shared with race.jsx.
export { DECK, Frame, Seat, ShareButton, mono, plain, primary, serif };
