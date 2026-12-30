import { useCallback, useEffect, useState } from 'react'
import { cleanName } from './App.jsx'
import { store } from './tableroom.js'
import { decodeRun, runTime } from './race.js'
import { mono, plain } from './table.jsx'

// ===== The open list of saved games to race =====
// Test site only for now: the list lives in its own table, test_ghosts.
const API = 'https://ncujnlnlgzfxurlyfnzk.supabase.co/rest/v1/rpc/';
const KEY = 'sb_publishable_xD3sBJnHJ03O7Bv8xt1H9A_SXE8H6oL';
async function rpc(fn, args) {
  const r = await fetch(API + fn, {
    method: 'POST', body: JSON.stringify(args),
    headers: { apikey: KEY, Authorization: `Bearer ${KEY}`, 'Content-Type': 'application/json' },
  });
  if (!r.ok) throw new Error(`${fn} ${r.status}`);
  return r.json();
}
// Marks which games this browser put on the list, so it can take them off.
function owner() {
  let id = store.get('daily-set:race-owner');
  if (!id) {
    id = Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, '0')).join('');
    store.set('daily-set:race-owner', id);
  }
  return id;
}
export const listGhost = (code, ms, vs) => rpc('test_ghost_save', { p_code: code, p_time_ms: Math.round(ms), p_owner: owner(), p_vs: vs || null });

const clock = (ms) => { const s = Math.floor(ms / 1000); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };
const times = (n) => (n === 1 ? 'once' : n === 2 ? 'twice' : `${n} times`);
function record({ raced, beaten }) {
  if (!raced) return 'not raced yet';
  return `raced ${times(raced)}, ${beaten ? `beaten ${times(beaten)}` : 'never beaten'}`;
}

export function useGhosts() {
  const [rows, setRows] = useState(null);   // null while loading, 'error' if it failed
  const load = useCallback(() => rpc('test_ghost_list', { p_owner: owner() })
    .then((r) => setRows(r.map((g) => ({ ...g, run: decodeRun(g.code) })).filter((g) => g.run)))
    .catch(() => setRows('error')), []);
  useEffect(() => { load(); }, [load]);
  const remove = async (id) => {
    try { await rpc('test_ghost_remove', { p_id: id, p_owner: owner() }); } catch { /* the reload shows it's still there */ }
    load();
  };
  return { rows, load, remove };
}

export function GhostList({ ghosts, start = 10, onRace }) {
  const { rows, load, remove } = ghosts;
  const [fast, setFast] = useState(false);
  const [show, setShow] = useState(start);
  if (rows === null) return <p className="text-[15px] text-stone-600 border-t border-stone-300 py-4">Loading saved games…</p>;
  if (rows === 'error') {
    return (
      <p className="text-[15px] text-stone-600 border-t border-stone-300 py-4">
        Couldn&rsquo;t load the list. <button type="button" className="font-semibold text-red-700" onClick={load}>Try again</button>
      </p>
    );
  }
  if (!rows.length) return <p className="text-[15px] text-stone-600 border-t border-stone-300 py-4">No saved games yet. Finish a deck and yours will be the first.</p>;
  const sorted = fast ? [...rows].sort((a, b) => runTime(a.run) - runTime(b.run)) : rows;
  return (
    <>
      <div className="flex gap-4 text-[13px] mb-1.5" role="group" aria-label="Order">
        {[[false, 'Newest'], [true, 'Fastest']].map(([v, t]) => (
          <button key={t} type="button" aria-pressed={fast === v} onClick={() => setFast(v)}
            className={`py-1 ${fast === v ? 'font-semibold text-stone-900 underline underline-offset-4' : 'text-stone-600'}`}>{t}</button>
        ))}
      </div>
      <ul className="border-b border-stone-300">
        {sorted.slice(0, show).map((g) => (
          <li key={g.id} className="border-t border-stone-300 py-2.5 flex items-center gap-3">
            <span className="flex-1 min-w-0">
              <span className="flex items-baseline gap-2">
                <span className="text-[15px] font-semibold truncate">{cleanName(g.run.name)}</span>
                {g.mine && <span className="text-[13px] text-stone-600 flex-shrink-0">yours</span>}
              </span>
              <span className="block text-[13px] text-stone-600 leading-snug">{g.run.finds.length} SETs, {record(g)}</span>
              {g.mine && <button type="button" className="text-[13px] font-semibold text-red-700 py-1" onClick={() => remove(g.id)}>Take off the list</button>}
            </span>
            <span className="text-[15px] font-bold tabular-nums" style={mono}>{clock(runTime(g.run))}</span>
            <button type="button" className={plain} aria-label={`Race ${cleanName(g.run.name)}, ${clock(runTime(g.run))}`} onClick={() => onRace(g.code)}>Race</button>
          </li>
        ))}
      </ul>
      {rows.length > show && <button type="button" className="text-[14px] font-semibold text-red-700 py-3" onClick={() => setShow(show + 20)}>Show more</button>}
    </>
  );
}
