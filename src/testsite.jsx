// Test site only (branch `test`, test.dailyset.net). Never merge this file to main.
//
// Reads come from the live database, so boards, medians and leaderboards are
// real. Nothing a tester does is written there: anything not on the READS list
// is answered here, and results stay in this browser's storage. The exceptions
// are Send feedback, which reaches the normal inbox marked "[test site]", and
// the list of saved games to race, which has its own table (test_ghosts).
import { useState } from 'react'
import { UsedMarkToggle } from './usedmark.jsx'
import { CLIENT_ID, googleTest } from './google.jsx'

const LIVE = 'https://ncujnlnlgzfxurlyfnzk.supabase.co';
const READS = new Set(['day_medians', 'field_pace_cached', 'group_days', 'group_leaderboard',
  'group_lookup', 'lb_days', 'leaderboard', 'my_stats', 'player_days', 'stats_page']);

const realFetch = window.fetch.bind(window);
const reply = (v) => new Response(JSON.stringify(v ?? null), {
  status: 200, headers: { 'Content-Type': 'application/json' },
});

const mineIn = (name) => {
  const pre = `daily-set:mine2:${encodeURIComponent(String(name || '').toLowerCase())}:`;
  const out = {};
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k?.startsWith(pre)) { try { out[k.slice(pre.length)] = JSON.parse(localStorage.getItem(k)); } catch { /* skip */ } }
    }
  } catch { /* storage blocked */ }
  return out;
};
const myName = () => { try { return localStorage.getItem('daily-set:player-name'); } catch { return null; } };

// The live spelling of a name ("eliza" -> "Eliza"), so its history shows up.
async function spelling(name) {
  try {
    const q = encodeURIComponent(String(name).replace(/[\\%_*]/g, '\\$&'));
    const res = await realFetch(`${LIVE}/rest/v1/results?name=ilike.${q}&select=name&limit=1`, { headers: keys });
    return (await res.json())?.[0]?.name || name;
  } catch { return name; }
}
let keys = {};

// --- Google sign-in, kept in this browser only ---------------------------
// Links live in LINKS as {scrambled Google number: player name}. They survive
// "Start over", which stands in for picking up a different device; that
// player's test results are set aside too and come back on sign-in.
// This only reads Google's credential. The live version must check its
// signature on the server.
const LINKS = 'daily-set-test:google', SAVED = 'daily-set-test:saved';
const getJ = (k) => { try { return JSON.parse(localStorage.getItem(k)) || {}; } catch { return {}; } };
const putJ = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* ignore */ } };
const same = (a, b) => String(a).toLowerCase() === String(b).toLowerCase();
async function googleId(credential) {
  let sub = null;
  if (!CLIENT_ID) sub = /^standin:\d$/.test(credential) ? credential : null;
  else {
    try {
      const p = JSON.parse(atob(credential.split('.')[1].replace(/-/g, '+').replace(/_/g, '/')));
      if (p.aud === CLIENT_ID && p.exp * 1000 > Date.now()) sub = p.sub;
    } catch { /* not a credential */ }
  }
  if (!sub) return null;
  const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`daily-set:${sub}`));
  return [...new Uint8Array(d)].map((x) => x.toString(16).padStart(2, '0')).join('');
}
async function googleCall(fn, b) {
  const links = getJ(LINKS);
  if (fn === 'google_linked') return Object.values(links).some((n) => same(n, b.p_name));
  if (fn === 'google_unlink') {
    putJ(LINKS, Object.fromEntries(Object.entries(links).filter(([, n]) => !same(n, b.p_name))));
    return 'ok';
  }
  const id = await googleId(b.p_credential);
  if (fn === 'google_link') {
    if (!id) return 'invalid';
    if (links[id] && !same(links[id], b.p_name)) return 'in_use';
    putJ(LINKS, { ...links, [id]: b.p_name });
    return 'ok';
  }
  if (!id) return { status: 'invalid' };
  if (!links[id]) return { status: 'new' };
  for (const [k, v] of Object.entries(getJ(SAVED)[links[id].toLowerCase()] || {})) {
    if (!localStorage.getItem(k)) localStorage.setItem(k, v);
  }
  return { status: 'ok', name: links[id] };
}
function startOver() {
  try {
    const links = getJ(LINKS), saved = getJ(SAVED);
    for (const n of Object.values(links)) {
      const pre = `daily-set:mine2:${encodeURIComponent(n.toLowerCase())}:`;
      const mine = Object.fromEntries(Object.entries(localStorage).filter(([k]) => k.startsWith(pre)));
      saved[n.toLowerCase()] = { ...saved[n.toLowerCase()], ...mine };
    }
    localStorage.clear();
    putJ(LINKS, links); putJ(SAVED, saved);
  } catch { /* ignore */ }
  window.location.replace('/');
}

// Until there is a Google client ID: two pretend accounts, plainly labelled.
function StandIn({ onCredential }) {
  const [open, setOpen] = useState(false);
  const btn = 'w-full h-11 px-3 rounded-md border border-stone-300 bg-white text-stone-800 text-[14px] font-semibold hover:bg-stone-50';
  if (!open) return <button type="button" onClick={() => setOpen(true)} className={btn}>Continue with Google</button>;
  return (
    <div className="p-3 rounded-md border border-dashed border-stone-400 bg-stone-50 flex flex-col gap-2">
      <p className="text-[12.5px] text-stone-600 leading-snug">
        Not connected to Google yet. Pick a pretend Google account:
      </p>
      {[1, 2].map((n) => (
        <button key={n} type="button" className={btn}
          onClick={() => { setOpen(false); onCredential(`standin:${n}`); }}>Pretend account {n}</button>
      ))}
    </div>
  );
}
googleTest.StandIn = StandIn;

async function answer(fn, b, opts) {
  if (fn.startsWith('google_')) return googleCall(fn, b);
  switch (fn) {
    case 'claim_name': return 'ok';          // any name works here, no password
    case 'name_has_password': return false;
    case 'sign_in_password': return 'ok';    // the password is not sent anywhere
    case 'create_account': return 'created';
    case 'sign_out_device': return 'ok';
    case 'account_info': return { ok: true, name: await spelling(b.p_name), hasPassword: false, devices: 1, joined: null, puzzles: null };
    case 'my_groups': return [];
    case 'submit_result': case 'submit_survivor': return 'ok';
    case 'submit_feedback': {
      const body = { ...b, p_name: null, p_secret: null,
        p_message: `[test site${b.p_name ? `, ${b.p_name}` : ''}] ${b.p_message}`.slice(0, 1000) };
      return (await realFetch(`${LIVE}/rest/v1/rpc/submit_feedback`, { ...opts, body: JSON.stringify(body) })).json();
    }
    case 'group_join': case 'group_create': case 'group_update': case 'group_admin': case 'group_leave':
      return { status: 'test_site' };
    default: return 'unavailable';
  }
}

window.fetch = async (input, opts = {}) => {
  const u = String(input?.url || input);
  if (!u.startsWith(LIVE)) return realFetch(input, opts);
  const url = new URL(u);
  const h = opts.headers || {};
  if (h.apikey) keys = { apikey: h.apikey, Authorization: h.Authorization };
  const fn = url.pathname.split('/rpc/')[1];
  if (fn) {
    // The list of saved games to race has its own table, used only here.
    if (READS.has(fn) || fn.startsWith('test_ghost_')) return realFetch(input, opts);
    let b = {}; try { b = JSON.parse(opts.body || '{}'); } catch { /* none */ }
    return reply(await answer(fn, b, opts));
  }
  if ((opts.method || 'GET').toUpperCase() !== 'GET') return new Response(null, { status: 204 });

  // One day's results: add this browser's own time, which the server never got.
  const res = await realFetch(input, opts);
  const date = url.searchParams.get('date')?.replace(/^eq\./, '');
  if (!res.ok || !url.pathname.endsWith('/results') || !date || url.searchParams.get('name')) return res;
  const me = myName(), r = me && mineIn(me)[date], rows = await res.json();
  if (r && !rows.some((x) => x.name === me)) {
    if (url.searchParams.get('select') === 'splits') { if (r.splits) rows.push({ splits: r.splits }); }
    else rows.push({ name: me, time_seconds: r.time, completed_at: r.completedAt });
  }
  return reply(rows);
};

export function TestBar({ page }) {
  return (
    <div className="bg-stone-800 text-white text-[13px] leading-snug">
    <details>
      <summary className="flex items-center justify-between gap-3 px-3 py-2 cursor-pointer list-none max-w-6xl mx-auto">
        <span>Test site. Nothing here counts on dailyset.net.</span>
        <span className="underline underline-offset-2 flex-shrink-0">What&rsquo;s new</span>
      </summary>
      <div className="px-3 pb-3 max-w-6xl mx-auto space-y-2">
        <ul className="list-disc pl-5 space-y-1">
          <li>60 seconds: a daily board of 20 cards. Find as many SETs as you can in a minute, then try past days in its archive.</li>
          <li>Google sign-in{CLIENT_ID ? '' : ' (pretend accounts for now)'}: tap your name at the top right and link Google. Then press &ldquo;Start over&rdquo; below to act like a new device, and sign in with Google to get your player back.</li>
          <li>Set database: every possible SET, how often it has come up and whether you&rsquo;ve found it. It&rsquo;s at the top of Stats.</li>
          <li>Archive: each day shows its difficulty in stars, and you can filter by Easy, Medium or Hard.</li>
          <li>Live table: play SET with a full deck. See who&rsquo;s playing and join any open table.</li>
          <li>Race a ghost: play a full deck alone, then send the link so others can race your saved game. Or race a computer.</li>
          <li>Cards you&rsquo;ve used in a SET stay marked. Try both styles with the switch below: an outline, or a dot for each SET the card is in. Tap a SET you&rsquo;ve found to see which cards are in it.</li>
          <li>For your first 5 puzzles, a wrong pick says what&rsquo;s wrong with it.</li>
          <li>After you finish, &ldquo;How you found them&rdquo; compares each SET with other players.</li>
        </ul>
        <p>Tell Aaron what you think with &ldquo;Send feedback&rdquo; at the bottom of the finish screen.</p>
        <button type="button" onClick={startOver}
          className="px-3 py-1.5 border border-stone-400 rounded font-semibold">Start over as a new player</button>
      </div>
    </details>
    {page !== 'home' && (
      <div className="px-3 pb-2 max-w-6xl mx-auto flex items-center justify-between gap-3 flex-wrap">
        <a href="/" className="underline underline-offset-2 font-semibold">All prototypes</a>
        {page === 'daily' && <UsedMarkToggle />}
      </div>
    )}
    </div>
  );
}
