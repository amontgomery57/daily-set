import { addBot, addPlayer, call, deal, newGame, removePlayer } from './tablegame.js'

// Connects one browser to a live table. Nothing is stored on a server: the
// players' browsers send each other short messages over a Supabase Realtime
// channel. The host's browser holds the deck and decides who called first. If
// the host drops out, the next player's browser takes over from the last copy
// of the game, so everyone's copy includes the deck (fine among friends, but
// someone determined could peek).
const WS = 'wss://ncujnlnlgzfxurlyfnzk.supabase.co/realtime/v1/websocket';
const KEY = 'sb_publishable_xD3sBJnHJ03O7Bv8xt1H9A_SXE8H6oL';
const HOST_SILENT = 10;    // seconds without the host before someone takes over
const PLAYER_SILENT = 20;  // seconds before a player shows as away

const mem = new Map();
export const store = {
  get(k) { try { return localStorage.getItem(k); } catch { return mem.get(k) ?? null; } },
  set(k, v) { mem.set(k, v); try { localStorage.setItem(k, v); } catch { /* memory only */ } },
};
const randomId = () => Array.from(crypto.getRandomValues(new Uint8Array(8)), (b) => b.toString(16).padStart(2, '0')).join('');
export function myId() {
  let id = store.get('daily-set:table-id');
  if (!id) { id = randomId(); store.set('daily-set:table-id', id); }
  return id;
}
const LETTERS = 'BCDFGHJKMNPQRSTVWXYZ23456789';  // no vowels: codes can't spell words
export const newCode = () => Array.from(crypto.getRandomValues(new Uint8Array(4)), (b) => LETTERS[b % LETTERS.length]).join('');
const saveKey = (code) => `daily-set:table:${code}`;

export class Room {
  constructor(code, { okName = () => true } = {}) {
    this.code = code; this.me = myId(); this.okName = okName;
    this.game = null; this.online = false; this.closed = false;
    this.listeners = new Set(); this.waiting = new Map(); this.seen = {};
    this.silent = 0; this.ref = 1; this.ticks = 0;
    this.snap = { game: null, online: false };
    this.connect();
    this.timer = setInterval(() => this.tick(), 1000);
  }
  subscribe = (f) => { this.listeners.add(f); return () => this.listeners.delete(f); };
  snapshot = () => this.snap;
  changed() {
    this.snap = { game: this.game && structuredClone(this.game), online: this.online };
    if (this.game) store.set(saveKey(this.code), JSON.stringify(this.game));
    this.listeners.forEach((f) => f());
  }
  get hosting() { return this.game?.host === this.me; }

  // --- channel ---
  connect() {
    const topic = `realtime:mp:${this.code}`;
    const ws = this.ws = new WebSocket(`${WS}?apikey=${KEY}&vsn=1.0.0`);
    ws.onopen = () => {
      ws.send(JSON.stringify({ topic, event: 'phx_join', ref: '1', join_ref: '1',
        payload: { config: { broadcast: { ack: false, self: false }, presence: { key: '' }, postgres_changes: [], private: false } } }));
    };
    ws.onmessage = (e) => {
      let m; try { m = JSON.parse(e.data); } catch { return; }
      if (m.topic !== topic) return;
      if (m.event === 'phx_reply' && m.ref === '1') {
        this.online = m.payload?.status === 'ok'; this.changed();
        if (this.online) { this.send({ t: 'hi' }); if (this.hosting) this.tell(); }
      }
      if (m.event === 'broadcast' && m.payload?.event === 'm') this.receive(m.payload.payload || {});
    };
    ws.onclose = () => {
      this.online = false; if (this.closed) return;
      this.changed(); this.retry = setTimeout(() => this.connect(), 2000);
    };
  }
  send(msg) {
    if (this.ws.readyState !== 1 || !this.online) return false;
    this.ws.send(JSON.stringify({ topic: `realtime:mp:${this.code}`, event: 'broadcast', ref: String(++this.ref), join_ref: '1',
      payload: { type: 'broadcast', event: 'm', payload: { ...msg, from: this.me } } }));
    return true;
  }
  tell() { this.send({ t: 'game', game: this.game }); }
  // Host only: something changed, so show it here and tell everyone.
  commit() { this.changed(); this.tell(); }

  receive(m) {
    if (m.t === 'game') { this.hear(m.game, m.from); return; }
    if (m.t === 'answer') {
      if (m.to === this.me) { this.waiting.get(m.n)?.(m.status); this.waiting.delete(m.n); }
      return;
    }
    if (m.t === 'handover') { if (m.to === this.me && this.game && m.from === this.game.host) this.takeOver(); return; }
    if (!this.hosting) return;
    const g = this.game, p = g.players.find((x) => x.id === m.from);
    this.seen[m.from] = this.ticks;
    if (p?.away) { p.away = false; g.v++; this.commit(); }
    if (m.t === 'hi') this.tell();
    if (m.t === 'join') {
      const status = this.okName(m.name) ? addPlayer(g, m.from, m.name) : 'bad_name';
      if (status === 'ok') this.commit();
      this.send({ t: 'answer', to: m.from, n: m.n, status });
    }
    if (m.t === 'call') {
      const status = call(g, m.from, m.cards, Date.now());
      if (status === 'ok') this.commit(); else this.tell();
      this.send({ t: 'answer', to: m.from, n: m.n, status });
    }
    if (m.t === 'leave') { removePlayer(g, m.from); this.commit(); }
  }

  // Another browser's copy. The higher epoch wins (a takeover raises it), then
  // the later version; two takeovers at once go to the lower id.
  hear(g, from) {
    if (!g || g.code !== this.code || g.host !== from || !Array.isArray(g.players)) return;
    const mine = this.game;
    const newer = !mine || g.epoch > mine.epoch
      || (g.epoch === mine.epoch && (g.host === mine.host ? g.v >= mine.v : g.host < mine.host));
    if (!newer) { if (this.hosting) this.tell(); return; }
    this.silent = 0;
    this.game = g;
    this.changed();
  }

  tick() {
    this.ticks++;
    const g = this.game;
    if (!g || !this.online) return;
    if (this.hosting) {
      let moved = false;
      for (const p of g.players) {
        if (p.bot || p.id === this.me || p.gone) continue;
        const away = this.ticks - (this.seen[p.id] ??= this.ticks) > PLAYER_SILENT;
        if (away !== p.away) { p.away = away; moved = true; }
      }
      if (moved) { g.v++; this.commit(); } else if (this.ticks % 3 === 0) this.tell();
      return;
    }
    if (!g.players.some((p) => p.id === this.me && !p.gone)) return;
    if (this.ticks % 5 === 0) this.send({ t: 'here' });
    if (document.hidden) { this.silent = 0; return; }
    // Counted in ticks, not clock time, so waking a phone isn't mistaken for
    // the host having gone.
    this.silent++;
    const next = g.players.filter((p) => !p.bot && !p.gone && !p.away && p.id !== g.host);
    const turn = next.findIndex((p) => p.id === this.me);
    if (turn >= 0 && this.silent > HOST_SILENT + turn * 4) this.takeOver();
  }
  takeOver() {
    const g = this.game, old = g.players.find((p) => p.id === g.host);
    if (old) old.away = true;
    g.host = this.me; g.epoch++; g.v++;
    this.seen = old ? { [old.id]: this.ticks - 999 } : {}; this.silent = 0;
    this.commit();
  }

  // --- what the screen calls ---
  ask(msg) {
    const n = randomId();
    return new Promise((done) => {
      this.waiting.set(n, done);
      if (!this.send({ ...msg, n })) { this.waiting.delete(n); done('offline'); return; }
      setTimeout(() => { if (this.waiting.delete(n)) done('offline'); }, 5000);
    });
  }
  // Waits for a copy of the game from whoever is at the table.
  async find() {
    for (let i = 0; i < 30 && !this.game; i++) await new Promise((r) => setTimeout(r, 200));
    if (this.game) return true;
    // Nobody answered. If this browser was hosting, bring its table back.
    let saved = null;
    try { saved = JSON.parse(store.get(saveKey(this.code))); } catch { /* none */ }
    if (saved?.host !== this.me) return false;
    this.game = saved; saved.epoch++; this.commit();
    return true;
  }
  start(name) {
    if (!this.okName(name)) return 'bad_name';
    this.game = newGame(this.code); this.game.host = this.me;
    const s = addPlayer(this.game, this.me, name);
    if (s === 'ok') this.commit(); else this.game = null;
    return s;
  }
  join(name) { return this.ask({ t: 'join', name }); }
  async call(cards, as = null) {
    if (!this.hosting) return as ? 'invalid' : this.ask({ t: 'call', cards });
    const s = call(this.game, as || this.me, cards, Date.now());
    if (s === 'ok') this.commit();
    return s;
  }
  act(action, arg) {
    if (!this.hosting) return;
    if (action === 'deal') deal(this.game);
    if (action === 'bot') addBot(this.game);
    if (action === 'remove') removePlayer(this.game, arg);
    this.commit();
  }
  leave() {
    const g = this.game;
    if (this.hosting) {
      // Hand over before going.
      const next = g.players.find((p) => !p.bot && !p.gone && !p.away && p.id !== this.me);
      removePlayer(g, this.me);
      if (next) {
        // Sent as the host for the last time; the new host carries on from it.
        this.send({ t: 'game', game: g });
        this.send({ t: 'handover', to: next.id });
      }
    } else this.send({ t: 'leave' });
    store.set(saveKey(this.code), 'null');
    this.game = null;
    setTimeout(() => this.close(), 300);
  }
  close() { this.closed = true; clearInterval(this.timer); clearTimeout(this.retry); this.ws.close(1000); }
}
