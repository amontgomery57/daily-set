// Test site only (branch `test`, test.dailyset.net). Never merge this file to main.
//
// Reads come from the live database, so boards, medians and leaderboards are
// real. Nothing a tester does is written there: anything not on the READS list
// is answered here, and results stay in this browser's storage. The one
// exception is Send feedback, which reaches the normal inbox marked
// "[test site]". Earlier prototypes (race a ghost, live table, set database and
// more) are kept on the branch prototypes-2026-12-29.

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

// 60 Seconds scores from Dec 29 weren't kept per player: give them to this one.
try {
  const old = localStorage.getItem('daily-set:timed-days'), me = myName();
  if (old && me) {
    const k = `daily-set:timed-days:${encodeURIComponent(me.toLowerCase())}`;
    if (!localStorage.getItem(k)) localStorage.setItem(k, old);
    localStorage.removeItem('daily-set:timed-days');
  }
} catch { /* ignore */ }

function startOver() {
  try { localStorage.clear(); } catch { /* ignore */ }
  window.location.replace('/');
}

async function answer(fn, b, opts) {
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
    if (READS.has(fn)) return realFetch(input, opts);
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

export function TestBar() {
  return (
    <details className="bg-stone-800 text-white text-[13px] leading-snug">
      <summary className="flex items-center justify-between gap-3 px-3 py-2 cursor-pointer list-none max-w-6xl mx-auto">
        <span>Test site. Nothing here counts on dailyset.net.</span>
        <span className="underline underline-offset-2 flex-shrink-0">About</span>
      </summary>
      <div className="px-3 pb-3 max-w-6xl mx-auto space-y-2">
        <p>New here: the 60 Seconds tab. Everything else is the same as dailyset.net.</p>
        <button type="button" onClick={startOver}
          className="px-3 py-1.5 border border-stone-400 rounded font-semibold">Start over as a new player</button>
      </div>
    </details>
  );
}
