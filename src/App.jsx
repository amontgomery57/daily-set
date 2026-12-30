import React, { useState, useEffect, useMemo, useRef } from 'react';
import { useUsedMark } from './usedmark.jsx';
import { GoogleButton, GOOGLE_MSG, googleReady } from './google.jsx';

// ===== SET game constants =====
const COLORS = { purple: '#6B2D8C', green: '#1B8B3A', red: '#C9252D' };
const COLOR_KEYS = ['purple', 'green', 'red'];
const SHAPES = ['oval', 'diamond', 'squiggle'];
const SHADINGS = ['solid', 'striped', 'open'];
const NUMBERS = [1, 2, 3];
const PUZZLE_VERSION = '1';

// Name blocklist — racial slurs and the f-slur only (ordinary profanity is
// allowed). Mirrors the server-side public.name_is_blocked() check in Supabase,
// which is the real enforcement point; this copy just gives instant feedback so
// the person isn't surprised by a rejection after submitting. Normalises common
// evasions: case, spacing/punctuation, and leetspeak digit swaps.
const SLUR_PATTERN = /(nigg|nigr|niger|faggot|fagot|chink|kike|spick|spic|wetback|coon|gook|beaner|tranny|retard)/;
function nameIsBlocked(raw) {
  if (!raw) return false;
  let base = raw.toLowerCase().replace(/[0345$@!]/g, (c) =>
    ({ '0': 'o', '3': 'e', '4': 'a', '5': 's', $: 's', '@': 'a', '!': 'i' }[c] || c));
  const v1 = base.replace(/1/g, 'i').replace(/[^a-z]/g, '');
  const v2 = base.replace(/1/g, 'l').replace(/[^a-z]/g, '');
  return SLUR_PATTERN.test(v1) || SLUR_PATTERN.test(v2)
      || ['fag', 'coon'].includes(v1) || ['fag', 'coon'].includes(v2);
}

// Display safety net: mask any slur that somehow reached stored data (e.g. from
// before the block existed) so it never renders in the UI. Keeps first letter,
// replaces the rest with asterisks.
function cleanName(raw) {
  if (raw && nameIsBlocked(raw)) return raw[0] + '*'.repeat(Math.max(1, raw.length - 1));
  return raw;
}

// ===== Automatic names for new players =====
// New visitors start playing at once under a friendly made-up name, kept by
// this browser (with its private secret) and shown on the leaderboard. They
// can change it or add a password any time. The name is only registered on
// the server when they press Start, so visitors who leave register nothing.
const AUTO_ADJ = ['Swift', 'Clever', 'Sunny', 'Brave', 'Quiet', 'Lucky', 'Bright', 'Happy', 'Calm', 'Bold',
  'Quick', 'Jolly', 'Witty', 'Merry', 'Keen', 'Cozy', 'Zippy', 'Gentle', 'Mighty', 'Snowy'];
const AUTO_ANIMAL = ['Otter', 'Fox', 'Panda', 'Koala', 'Falcon', 'Badger', 'Dolphin', 'Owl', 'Lynx', 'Tiger',
  'Rabbit', 'Penguin', 'Beaver', 'Heron', 'Turtle', 'Moose', 'Robin', 'Seal', 'Puffin', 'Gecko'];
const AUTO_PENDING_KEY = 'daily-set:auto-name-pending';
function makeAutoName() {
  const pick = (a) => a[Math.floor(Math.random() * a.length)];
  return `${pick(AUTO_ADJ)} ${pick(AUTO_ANIMAL)} ${10 + Math.floor(Math.random() * 90)}`;
}
function autoPendingName() {
  try { return localStorage.getItem(AUTO_PENDING_KEY); } catch { return null; }
}
function setAutoPendingName(n) {
  try { if (n) localStorage.setItem(AUTO_PENDING_KEY, n); else localStorage.removeItem(AUTO_PENDING_KEY); } catch { /* ignore */ }
}

// ===== Play detail (no personal info) =====
// Device type, screen size, time zone, language and build, sent with a
// finished puzzle's tap/pause detail and with unfinished-puzzle records.
const BUILD_ID = typeof __BUILD_ID__ !== 'undefined' ? __BUILD_ID__ : 'dev';
function deviceInfo() {
  try {
    const w = window.innerWidth, h = window.innerHeight;
    return {
      device: w < 640 ? 'phone' : w < 1024 ? 'tablet' : 'desktop',
      touch: !!window.matchMedia?.('(pointer: coarse)').matches,
      vw: Math.round(w / 10) * 10, vh: Math.round(h / 10) * 10,
      dpr: Math.round((window.devicePixelRatio || 1) * 10) / 10,
      tz: -new Date().getTimezoneOffset(),
      lang: (navigator.language || '').slice(0, 10),
      build: BUILD_ID,
    };
  } catch { return { build: BUILD_ID }; }
}
// The referring site's host name only (e.g. classroom.google.com), or 'direct'.
function referrerHost() {
  try {
    const h = document.referrer ? new URL(document.referrer).hostname : '';
    return !h || h === window.location.hostname ? 'direct' : h.slice(0, 60);
  } catch { return 'direct'; }
}

// ===== Deck / set logic =====
function generateDeck() {
  const deck = [];
  for (const c of COLOR_KEYS)
    for (const s of SHAPES)
      for (const sh of SHADINGS)
        for (const n of NUMBERS)
          deck.push({ color: c, shape: s, shading: sh, number: n });
  return deck;
}

function isSet(a, b, c) {
  for (const attr of ['color', 'shape', 'shading', 'number']) {
    const vals = new Set([a[attr], b[attr], c[attr]]);
    if (vals.size === 2) return false;
  }
  return true;
}

function findAllSets(cards) {
  const sets = [];
  for (let i = 0; i < cards.length; i++)
    for (let j = i + 1; j < cards.length; j++)
      for (let k = j + 1; k < cards.length; k++)
        if (isSet(cards[i], cards[j], cards[k])) sets.push([i, j, k]);
  return sets;
}

// ===== Weekly Survivor helpers =====
// Cards as ints 0..80 (base-3 digits = color,shape,shading,number) with a
// precomputed pair-completion table: SURV_THIRD[a][b] = the unique card
// completing a set with a and b. decodeCard maps an int to the card-object
// shape the visual components already use.
const SURV_DIGITS = [];
for (let c = 0; c < 81; c++) {
  let x = c; const d = [];
  for (let i = 0; i < 4; i++) { d.push(x % 3); x = (x / 3) | 0; }
  SURV_DIGITS.push(d);
}
const SURV_THIRD = Array.from({ length: 81 }, () => new Int8Array(81));
for (let a = 0; a < 81; a++) for (let b = 0; b < 81; b++) {
  if (a === b) continue;
  let code = 0, mul = 1;
  for (let i = 0; i < 4; i++) {
    const t = (6 - SURV_DIGITS[a][i] - SURV_DIGITS[b][i]) % 3;
    code += t * mul; mul *= 3;
  }
  SURV_THIRD[a][b] = code;
}
function decodeCard(c) {
  const d = SURV_DIGITS[c];
  return { color: COLOR_KEYS[d[0]], shape: SHAPES[d[1]], shading: SHADINGS[d[2]], number: NUMBERS[d[3]] };
}
function survivorShuffledDeck() {
  const a = Array.from({ length: 81 }, (_, i) => i);
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}
// every card that would complete a set with some pair on the board
function survivorPoisonSet(board) {
  const p = new Set();
  for (let i = 0; i < board.length; i++)
    for (let j = i + 1; j < board.length; j++)
      p.add(SURV_THIRD[board[i]][board[j]]);
  for (const c of board) p.delete(c);
  return p;
}
const SURVIVOR_MAX_PASSES = 10;

// ===== Weekly Puzzle rotation =====
// One puzzle type per ISO week. Add new types here as they ship (e.g.
// 'fourteen', 'magic-plane', 'needle', 'hub') and they enter the cycle.
// NOTE: the (y*53+w) index is fine while the rotation has one entry; when
// it grows, switch to a Monday-epoch week count so the cycle is seamless
// across year boundaries.
const WEEKLY_ROTATION = ['survivor'];
const WEEKLY_TYPE_META = {
  survivor: { title: 'Survivor', unit: 'cards' },
};
function weeklyTypeForKey(weekKey) {
  const [y, w] = weekKey.split('-W').map(Number);
  return WEEKLY_ROTATION[(y * 53 + w) % WEEKLY_ROTATION.length];
}

// 4-char mask of which attributes are all-different in a set, in the order
// color,shape,shading,number ('1' = all-differ, '0' = all-same). E.g. three
// red solid ovals in counts 1/2/3 -> "0001".
// Why three cards aren't a SET, e.g. "two red, one green": the first feature
// where exactly two match.
const NEW_PLAYER_GAMES = 5;  // finished puzzles before the reason stops showing
function missReason(a, b, c) {
  for (const k of ['color', 'shape', 'number', 'shading']) {
    const v = [a[k], b[k], c[k]];
    if (new Set(v).size !== 2) continue;
    const odd = v.find((x) => v.filter((y) => y === x).length === 1);
    const pair = v.find((x) => x !== odd);
    if (k === 'shape') return `two ${pair}s, one ${odd}`;
    if (k === 'number') return `two cards with ${pair}, one with ${odd}`;
    const w = (x) => (x === 'open' ? 'empty' : x);
    return `two ${w(pair)}, one ${w(odd)}`;
  }
  return '';
}

function setDiffMask(a, b, c) {
  let m = '';
  for (const attr of ['color', 'shape', 'shading', 'number']) {
    m += new Set([a[attr], b[attr], c[attr]]).size === 3 ? '1' : '0';
  }
  return m;
}

// ===== Puzzle difficulty scoring =====
// Structural metrics, independent of the player:
//   avgVars: average number of varying attributes across the 6 sets (1.0-4.0).
//     A set varying in only 1 attribute (three red solid ovals, just 1/2/3 of
//     them) is a "gimme"; one varying in all 4 looks maximally different and
//     is the hardest to recognize. Empirically the strongest single predictor.
//   decoys: cards that belong to no set at all. They still have to be
//     visually evaluated and dismissed, which costs scan time. Real but weak.
//
// v3 (July 2026): refit against 1,338 solves over 368 multi-player puzzle
// days (7 players with 20+ plays; within-player standardized log solve times;
// puzzle difficulty = mean standardized residual across that day's solvers).
//   raw = 1.0*avgVars + 0.141*decoys
//
// What changed from v2 and why:
//   - v2 used raw = 0.75*avgVars + 1.0*decoys - 0.25*nCompact. Those weights
//     were fit on ~98 puzzle days, and nearly every conclusion from that
//     sample turned out to be noise. With ~4x the data:
//       avgVars   r = +0.374  (v2-era estimate said ~0.02 — "dead". It is not
//                              dead; it is the dominant term.)
//       decoys    r = +0.111  (v2-era estimate said +0.35 — overstated.)
//       nCompact  r = -0.006  (no signal at all; dropped.)
//   - The v2 weights were also miscalibrated in *raw units*: decoys spans 0-6
//     while avgVars spans ~2-4, so weighting decoys at 1.0 let the weakest
//     term dominate the composite. That is why the v2 score only reached
//     r=0.212 against real difficulty despite containing the right variables.
//
// Result: score-vs-difficulty correlation 0.212 -> 0.395, i.e. variance
// explained 4.5% -> 15.6%. Star tiers now separate ~3x more strongly:
//     1-star mean z = -0.416   (v2: -0.113)
//     2-star mean z = -0.025   (v2: -0.026)
//     3-star mean z = +0.325   (v2: +0.158)
// For a player who averages ~83s, that is roughly 69s / 82s / 96s by tier.
//
// The honest limit: 15.6% is a real improvement but still leaves ~84% of the
// variance unexplained by board structure. The same puzzle has produced a
// 181s solve and a 451s solve from two different people. The score is
// directionally useful, not precise. ScoringContent says so plainly.
//
// Oct 2026 out-of-sample check (6,399 solves on 600 days, all completed after
// v3 shipped; 76 players with 20+ solves): r = 0.37, and an OLS refit on that
// data alone gives decoys/avgVars = 0.157 vs v3's 0.141 — weights hold. With
// big days the day-level r is higher (0.64 on 152 days with 20+ regulars;
// split-half reliability of day difficulty ~0.61 at 8+ per half), so most of
// the "unexplained 84%" above was small-sample noise. Per individual solve,
// r = 0.21 (~5%). Tier mean z (658 days): -0.49 / -0.09 / +0.17.
//
// Dec 2026 check (23,197 solves by 236 players with 20+ solves; day effect =
// log time vs the player's own surrounding solves; 425 days with 8+ regulars):
// r = 0.58, or 0.64 on the 188 days with 40+. Tiers play at 0.83x / 1.03x /
// 1.16x of a player's usual time, and a random 3-star day beats a random
// 1-star day 91% of the time. ~20 other features and a boosted-tree model were
// tried. The best simple alternative (avgVars + 1.5*sd of SETs per card
// - 0.3*count of one-difference SETs) reaches r = 0.62 but only moves the
// 3-star/1-star gap from 39% to 42% while re-rating 15% of past puzzles, so
// the formula was left alone.
const RAW_SCORE_MIN = 1.808;  // min raw composite over all real daily puzzles
const RAW_SCORE_MAX = 3.808;  // max raw composite over all real daily puzzles
// Cut points on the 0-10 scale. Measured mix (Oct 2026, both the 1,484
// generated daily puzzles and a 466k-puzzle Monte-Carlo of the 6-set pool):
// ~18% 1-star / ~62% 2-star / ~20% 3-star. Note a large spike of puzzles sits
// at exactly 6.665, just under SCORE_CUT_HARD, so nudging that cut moves ~10%
// of puzzles between 2 and 3 stars.
const SCORE_CUT_EASY = 3.46;  // < this -> 1 star
const SCORE_CUT_HARD = 6.67;  // >= this -> 3 stars; between -> 2 stars

// Mirrored server-side by public.puzzle_difficulty_level() (puzzles.level),
// which the leaderboard's star-tier columns and profiles use. If this formula,
// its constants, or PUZZLE_VERSION change, update that SQL function too.
function computePuzzleDifficulty(puzzle) {
  if (!puzzle || !puzzle.sets || !puzzle.cards) return null;
  const { cards, sets } = puzzle;
  if (!sets.length) return null;

  // 1. Average varying attributes per set (1.0 - 4.0)
  let totalVars = 0;
  for (const [i, j, k] of sets) {
    const a = cards[i], b = cards[j], c = cards[k];
    let v = 0;
    for (const attr of ['color', 'shape', 'shading', 'number']) {
      if (new Set([a[attr], b[attr], c[attr]]).size === 3) v++;
    }
    totalVars += v;
  }
  const avgVars = totalVars / sets.length;

  // 2. Per-card memberships -> decoys (cards in zero sets)
  const memberships = new Array(cards.length).fill(0);
  for (const [i, j, k] of sets) { memberships[i]++; memberships[j]++; memberships[k]++; }
  const decoys = memberships.filter(m => m === 0).length;

  // Raw composite, then normalize to 0-10 using the real-puzzle bounds.
  // Clamp in case a puzzle lands slightly outside the observed range.
  const rawScore = 1.0 * avgVars + 0.141 * decoys;
  const normalized = ((rawScore - RAW_SCORE_MIN) / (RAW_SCORE_MAX - RAW_SCORE_MIN)) * 10;
  const score = Math.max(0, Math.min(10, normalized));
  const level = score < SCORE_CUT_EASY ? 'easy'
              : score < SCORE_CUT_HARD ? 'medium'
              :                          'hard';

  return { avgVars, decoys, rawScore, score, level };
}

// ===== Seeded RNG =====
function hashString(s) {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function mulberry32(seed) {
  let s = seed >>> 0;
  return function () {
    s = (s + 0x6D2B79F5) | 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function seededShuffle(arr, rand) {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

function generateDailyPuzzle(dateKey) {
  const deck = generateDeck();
  let best = null;
  let bestDiff = Infinity;
  for (let attempt = 0; attempt < 3000; attempt++) {
    const rand = mulberry32(hashString(`${PUZZLE_VERSION}:${dateKey}:${attempt}`));
    const cards = seededShuffle(deck, rand).slice(0, 12);
    const sets = findAllSets(cards);
    if (sets.length === 6) return { cards, sets, dateKey };
    const diff = Math.abs(sets.length - 6);
    if (diff < bestDiff) { bestDiff = diff; best = { cards, sets, dateKey }; }
  }
  return best;
}

// ===== Date helpers (UTC) =====
function utcDateKey(d = new Date()) {
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, '0');
  const day = String(d.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function dateKeyToUTC(dateKey) {
  const [y, m, d] = dateKey.split('-').map(Number);
  return Date.UTC(y, m - 1, d);
}

function msUntilNextUtcMidnight() {
  const now = new Date();
  const tomorrow = new Date(now);
  tomorrow.setUTCHours(24, 0, 0, 0);
  return tomorrow.getTime() - now.getTime();
}

function formatCountdown(ms) {
  if (ms <= 0) return 'now';
  const total = Math.floor(ms / 1000);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  if (h > 0) return `${h}h ${m}m`;
  if (m > 0) return `${m}m ${s}s`;
  return `${s}s`;
}

function formatMmSs(s) {
  // Times are stored as seconds with hundredths precision (e.g. 123.45 → "2:03.45").
  // Integer values from older saved data still format cleanly (e.g. 123 → "2:03.00").
  const safe = typeof s === 'number' && isFinite(s) ? s : 0;
  const cs = Math.round(safe * 100);  // round first, so 239.997 reads 4:00.00, not 3:60.00
  const m = Math.floor(cs / 6000);
  return `${m}:${((cs - m * 6000) / 100).toFixed(2).padStart(5, '0')}`;
}

// Compact variant for dense tables (e.g. the Players standings), where six
// numeric columns have to fit a 400px phone. One decimal instead of two:
// 123.45 -> "2:03.4". Averages don't need hundredths to be comparable.
function formatMmSs1(s) {
  const safe = typeof s === 'number' && isFinite(s) ? s : 0;
  const ds = Math.round(safe * 10);  // round first, as above
  const m = Math.floor(ds / 600);
  return `${m}:${((ds - m * 600) / 10).toFixed(1).padStart(4, '0')}`;
}

// Ultra-compact for dense/scrolling tables. Drops the "0:" on sub-minute
// times so a 9.5s split reads "9.5" not "0:09.5"; times a minute or over
// switch to m:ss with no decimal ("1:17", "6:29"). Keeps every value short.
function formatCompact(s) {
  if (typeof s !== 'number' || !isFinite(s)) return '—';
  if (s < 59.95) return s.toFixed(1);
  const whole = Math.round(s);   // round first, so 179.7 reads 3:00, not 2:60
  const m = Math.floor(whole / 60);
  const sec = whole % 60;
  return `${m}:${String(sec).padStart(2, '0')}`;
}

// "3rd", "24th", "1st" — used only for the personal-history callouts below.
function ordinal(n) {
  const s = ['th', 'st', 'nd', 'rd'], v = n % 100;
  return `${n}${s[(v - 20) % 10] || s[v] || s[0]}`;
}

// A player needs at least this many completed puzzles before we show the
// "vs your own history" panel — below this a histogram is too sparse to be
// meaningful and just looks like noise.
const MIN_HISTORY_FOR_PANEL = 5;

// Buckets a player's own times into `binCount` equal-width bins for the
// completion-screen histogram, and locates which bin this puzzle's time
// falls in. Returns null if there isn't enough history (caller checks
// MIN_HISTORY_FOR_PANEL first, but this also guards directly).
function buildPersonalHistogram(times, thisTime, binCount = 7) {
  if (!times.length) return null;
  const min = Math.min(...times), max = Math.max(...times);
  if (max - min < 0.01) {
    // Every game finished in essentially the same time — one flat bin.
    return { bins: [times.length], min, max, thisIdx: 0, thisPct: 50, flat: true };
  }
  const width = (max - min) / binCount;
  const bins = new Array(binCount).fill(0);
  for (const t of times) {
    let idx = Math.floor((t - min) / width);
    if (idx >= binCount) idx = binCount - 1;
    if (idx < 0) idx = 0;
    bins[idx]++;
  }
  let thisIdx = Math.floor((thisTime - min) / width);
  if (thisIdx >= binCount) thisIdx = binCount - 1;
  if (thisIdx < 0) thisIdx = 0;
  const thisPct = Math.max(3, Math.min(97, ((thisTime - min) / (max - min)) * 100));
  return { bins, min, max, thisIdx, thisPct, flat: false };
}

// A player needs at least this many split-recorded solves before the
// "where your time goes" pace chart is worth showing — fewer than this and
// per-position medians are too noisy to read as a real pattern. Lower than
// the private analytics dashboard's own n>=10 bar, since this is a smaller,
// friendlier readout rather than a statistical claim.
const MIN_SPLITS_FOR_PACE_CHART = 5;
// A puzzle's median finish time is shown (finish screen, Archive) only once
// this many people have finished it — below that one slow or fast player
// moves it too much to mean anything.
const DAY_MEDIAN_MIN_SOLVES = 50;

// A splits array holds cumulative seconds per set, in find order. Convert
// to per-position gaps: how long each individual set took to find, timed
// from the previous find (or from puzzle start, for the first set).
function splitsToGaps(splits) {
  return splits.map((s, i) => (i === 0 ? s.t : s.t - splits[i - 1].t));
}

function computeMedian(arr) {
  if (!arr.length) return null;
  const sorted = [...arr].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0 ? (sorted[mid - 1] + sorted[mid]) / 2 : sorted[mid];
}

// Builds per-set-position median gaps across a set of solves (each with a
// `splits` array). Returns one entry per position (0 = 1st set found) with
// its median gap and sample size. A handful of historical puzzles with
// fewer than 6 sets just contribute nothing to the later positions rather
// than skewing or crashing them.
function buildPaceByPosition(solves, maxPositions = 6) {
  const byPos = Array.from({ length: maxPositions }, () => []);
  for (const row of solves) {
    if (!row.splits || !row.splits.length) continue;
    const gaps = splitsToGaps(row.splits);
    gaps.forEach((g, i) => { if (i < maxPositions) byPos[i].push(g); });
  }
  return byPos.map((gaps) => ({ median: computeMedian(gaps), n: gaps.length }));
}

function formatLongDate(dateKey) {
  return new Date(dateKeyToUTC(dateKey)).toLocaleDateString(undefined, {
    weekday: 'long', month: 'long', day: 'numeric', timeZone: 'UTC',
  });
}

function formatShortDate(dateKey) {
  return new Date(dateKeyToUTC(dateKey)).toLocaleDateString(undefined, {
    month: 'short', day: 'numeric', timeZone: 'UTC',
  });
}

function shortWeekday(dateKey, upper = false) {
  const s = new Date(dateKeyToUTC(dateKey)).toLocaleDateString(undefined, {
    weekday: 'short', timeZone: 'UTC',
  });
  return upper ? s.toUpperCase() : s;
}

// ISO-8601 week key in UTC (weeks run Mon 00:00 UTC to Sun 24:00 UTC),
// e.g. '2026-W24'. Used to bucket Weekly Survivor scores.
function utcIsoWeekKey(d = new Date()) {
  const date = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
  const day = date.getUTCDay() || 7;             // Mon=1..Sun=7
  date.setUTCDate(date.getUTCDate() + 4 - day);  // shift to nearest Thursday
  const yearStart = new Date(Date.UTC(date.getUTCFullYear(), 0, 1));
  const week = Math.ceil(((date - yearStart) / 86400000 + 1) / 7);
  return `${date.getUTCFullYear()}-W${String(week).padStart(2, '0')}`;
}
function msUntilNextUtcMonday() {
  const now = new Date();
  const day = now.getUTCDay() || 7;              // Mon=1..Sun=7
  const next = new Date(now);
  next.setUTCDate(now.getUTCDate() + (8 - day));
  next.setUTCHours(0, 0, 0, 0);
  return next.getTime() - now.getTime();
}

// ===== Storage backend =====
// Supabase project for dailyset.net. The publishable key is designed to be
// public — Row Level Security on the results/puzzles tables controls what
// anyone can do (read + insert only). Safe to commit and to ship to clients.
const SUPABASE_URL = 'https://ncujnlnlgzfxurlyfnzk.supabase.co';
const SUPABASE_KEY = 'sb_publishable_xD3sBJnHJ03O7Bv8xt1H9A_SXE8H6oL';
const USE_SUPABASE = Boolean(SUPABASE_URL && SUPABASE_KEY);

const hasStorage = () =>
  typeof window !== 'undefined' && window.storage &&
  typeof window.storage.get === 'function';

const LS_NAME = 'daily-set:player-name';
const LS_SECRET = 'daily-set:player-secret';

const lsGetName = () => { try { return localStorage.getItem(LS_NAME); } catch { return null; } };
const lsSetName = (n) => { try { localStorage.setItem(LS_NAME, n); } catch {} };

// --- Ownership secret ---------------------------------------------------
// Each player's name is protected by a long random secret held on their
// device. It's created silently the first time they play (or the first time
// an existing player opens a build that has this code), registered against
// their name server-side, and sent with every result submission. Nobody ever
// has to see or type it in the normal case — but it IS the only proof that
// you're you, so it's surfaced as a copyable "sync code" for moving devices.
const lsGetSecret = () => { try { return localStorage.getItem(LS_SECRET); } catch { return null; } };
const lsSetSecret = (s) => { try { localStorage.setItem(LS_SECRET, s); } catch {} };

function generateSecret() {
  try {
    if (typeof crypto !== 'undefined' && crypto.randomUUID) {
      return `${crypto.randomUUID()}-${crypto.randomUUID()}`.replace(/-/g, '').slice(0, 40);
    }
    if (typeof crypto !== 'undefined' && crypto.getRandomValues) {
      const a = new Uint8Array(20);
      crypto.getRandomValues(a);
      return Array.from(a, (b) => b.toString(16).padStart(2, '0')).join('');
    }
  } catch {}
  // Last-resort fallback; only reached on ancient browsers with no crypto.
  return `${Date.now().toString(36)}${Math.random().toString(36).slice(2)}${Math.random().toString(36).slice(2)}`.slice(0, 40);
}
// This device's own results, cached per player name. Classroom computers are
// shared: if the cache weren't keyed by name, the next student to type their
// name would see (and syncLocalToCloud would upload) the previous student's
// whole history — which is how ~1,400 duplicate rows got into results before
// Nov 2026. Legacy un-namespaced entries ('daily-set:mine:<date>') are left
// alone and never read: on a shared computer they hold several students'
// results mixed together, so there's no telling whose they are (adopting them
// into the current player's namespace re-created ~380 duplicates in Nov 2026).
// Their real owners' results are already on the server.
const LS_MINE2_PREFIX = 'daily-set:mine2:';
const mineKey = (name, d) => `${LS_MINE2_PREFIX}${encodeURIComponent(String(name || '').toLowerCase())}:${d}`;
const lsGetResult = (name, d) => {
  try { const v = localStorage.getItem(mineKey(name, d)); return v ? JSON.parse(v) : null; }
  catch { return null; }
};
const lsSetResult = (name, d, r) => {
  try { localStorage.setItem(mineKey(name, d), JSON.stringify(r)); } catch {}
};
const lsListResults = (name) => {
  const out = {};
  const prefix = mineKey(name, '');
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k && k.startsWith(prefix)) {
        try { out[k.substring(prefix.length)] = JSON.parse(localStorage.getItem(k)); }
        catch {}
      }
    }
  } catch {}
  return out;
};

async function sbFetch(path, opts = {}) {
  const res = await fetch(`${SUPABASE_URL}/rest/v1${path}`, {
    ...opts,
    headers: {
      apikey: SUPABASE_KEY,
      Authorization: `Bearer ${SUPABASE_KEY}`,
      'Content-Type': 'application/json',
      ...(opts.headers || {}),
    },
  });
  if (!res.ok) throw new Error(`Supabase ${res.status}: ${await res.text()}`);
  if (res.status === 204) return null;
  return res.json();
}

// PostgREST caps every response at a fixed number of rows server-side (1000
// by default). A large `limit=` in the URL can only make a page SMALLER than
// that cap, never larger — so a single request silently truncates any table
// with more than ~1000 rows. This walks the whole result set in pages using
// the Range header and concatenates them. `path` must already include its
// select/order; do NOT put a limit on it.
async function sbFetchAll(path, pageSize = 1000) {
  const all = [];
  let from = 0;
  // hard stop so a bug can never spin forever (100 pages = 100k rows)
  for (let guard = 0; guard < 100; guard++) {
    const to = from + pageSize - 1;
    const res = await fetch(`${SUPABASE_URL}/rest/v1${path}`, {
      headers: {
        apikey: SUPABASE_KEY,
        Authorization: `Bearer ${SUPABASE_KEY}`,
        'Content-Type': 'application/json',
        Range: `${from}-${to}`,
        'Range-Unit': 'items',
      },
    });
    if (!res.ok) throw new Error(`Supabase ${res.status}: ${await res.text()}`);
    const page = res.status === 204 ? [] : await res.json();
    all.push(...page);
    // Short page (or empty) means we've reached the end.
    if (!page.length || page.length < pageSize) break;
    from += pageSize;
  }
  return all;
}

// Call a security-definer Postgres function. Writes go through these rather
// than straight table POSTs, so the server can verify the caller actually
// owns the name they're submitting under.
async function sbRpc(fn, args) {
  const res = await fetch(`${SUPABASE_URL}/rest/v1/rpc/${fn}`, {
    method: 'POST',
    headers: {
      apikey: SUPABASE_KEY,
      Authorization: `Bearer ${SUPABASE_KEY}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(args),
  });
  if (!res.ok) throw new Error(`Supabase rpc ${fn} ${res.status}: ${await res.text()}`);
  return res.json();
}

// Tiny cached-fetch helper for the aggregate queries (loadBoard,
// loadPlayerDays, loadStatsPage, ...). Archives, Stats, and every player
// profile each call these independently on mount with no coordination —
// browsing Archives -> Stats -> two player profiles fires the same
// multi-hundred-row fetch four times in a few seconds with no caching.
// This dedupes concurrent calls and reuses a recent result for `ttlMs`,
// so a normal browsing burst costs one network round trip instead of one
// per component. Each consumer gets its own slot, keyed by name, so they
// don't collide. Not used for anything that intentionally polls for
// freshness (e.g. the completion screen's 15s leaderboard refresh) —
// this is only for the broad historical queries.
const HISTORY_CACHE_TTL_MS = 60_000;
const _cache = {};
function cachedFetch(key, ttlMs, fetchFn) {
  const now = Date.now();
  const slot = _cache[key];
  if (slot?.data !== undefined && now - slot.ts < ttlMs) return Promise.resolve(slot.data);
  if (slot?.inFlight) return slot.inFlight;
  const p = fetchFn().then((data) => {
    _cache[key] = { data, ts: Date.now(), inFlight: null };
    return data;
  }).catch((e) => {
    delete _cache[key]; // don't cache failures
    throw e;
  });
  _cache[key] = { ...(slot || {}), inFlight: p };
  return p;
}
function invalidateCache(key) { delete _cache[key]; }
function invalidateCachePrefix(prefix) {
  for (const k of Object.keys(_cache)) if (k.startsWith(prefix)) delete _cache[k];
}

const Storage = {
  async getName() {
    if (USE_SUPABASE) return lsGetName();
    if (hasStorage()) {
      try { const r = await window.storage.get('player:name', false); return r?.value || null; }
      catch { return null; }
    }
    return lsGetName();
  },
  async setName(name) {
    if (USE_SUPABASE) { lsSetName(name); return; }
    if (hasStorage()) {
      try { await window.storage.set('player:name', name, false); } catch (e) { console.error(e); }
      return;
    }
    lsSetName(name);
  },

  // --- Identity / ownership ---------------------------------------------
  getSecret() { return lsGetSecret(); },
  setSecret(s) { lsSetSecret(s); },

  // Ensure this device has a secret, creating one if needed. Returns it.
  ensureSecret() {
    let s = lsGetSecret();
    if (!s) { s = generateSecret(); lsSetSecret(s); }
    return s;
  },

  // Try to own `name` with `secret`. Server returns one of:
  //   'claimed'      - the name was unowned; it's ours now
  //   'ok'           - already ours (secret matches) — normal returning player
  //   'taken'        - owned by someone else's secret
  //   'invalid'      - malformed name/secret
  //   'unavailable'  - network/server problem (we fail OPEN, see below)
  //
  // We deliberately fail OPEN on network errors: if Supabase is unreachable
  // we let the player keep playing under their existing local name rather
  // than locking them out of a puzzle over a flaky connection. The server is
  // still the thing that enforces writes, so a spoofer gains nothing by
  // forcing this path.
  async claimName(name, secret) {
    if (!USE_SUPABASE) return 'claimed';
    try {
      const r = await sbRpc('claim_name', { p_name: name, p_secret: secret });
      return typeof r === 'string' ? r : 'unavailable';
    } catch (e) {
      console.error('claimName:', e);
      return 'unavailable';
    }
  },
  // Password sign-in (pilot, Nov 2026): a name may have a password. A correct
  // one registers this device's own secret for the name server-side, so the
  // device then passes every normal ownership check.
  async nameHasPassword(name) {
    if (!USE_SUPABASE) return false;
    try { return (await sbRpc('name_has_password', { p_name: name })) === true; }
    catch { return false; }
  },
  // -> 'ok' | 'wrong' | 'locked' | 'no_password' | 'invalid' | 'unavailable'
  async signInPassword(name, password) {
    if (!USE_SUPABASE) return 'unavailable';
    try {
      const r = await sbRpc('sign_in_password', { p_name: name, p_password: password, p_secret: Storage.ensureSecret() });
      return typeof r === 'string' ? r : 'unavailable';
    } catch { return 'unavailable'; }
  },
  // Google sign-in. The server keeps only a scrambled Google account number
  // next to the player name; signing in registers this device's own secret,
  // exactly as a password does.
  // -> {status: 'ok', name} | {status: 'new' | 'invalid' | 'unavailable'}
  async googleSignIn(credential) {
    try {
      const r = await sbRpc('google_sign_in', { p_credential: credential, p_secret: Storage.ensureSecret() });
      return r?.status ? r : { status: 'unavailable' };
    } catch { return { status: 'unavailable' }; }
  },
  // -> 'ok' | 'in_use' | 'invalid' | 'unauthorized' | 'unavailable'
  googleLink(name, credential) {
    return Storage._acct('google_link', { p_name: name, p_credential: credential });
  },
  googleUnlink(name) { return Storage._acct('google_unlink', { p_name: name }); },
  async googleLinked(name) {
    if (!USE_SUPABASE || !name || !googleReady()) return false;
    try { return (await sbRpc('google_linked', { p_name: name, p_secret: Storage.ensureSecret() })) === true; }
    catch { return false; }
  },
  // Accounts (username = player name, plus a password). current: this
  // device's existing name, to rename it (everything moves) while creating.
  // -> 'created' | 'upgraded' | 'renamed' | 'taken' | 'exists' | 'weak' |
  //    'invalid' | 'unauthorized' | 'unavailable'
  async createAccount(name, password, current = null) {
    if (!USE_SUPABASE) return 'unavailable';
    try {
      const r = await sbRpc('create_account', { p_name: name, p_secret: Storage.ensureSecret(), p_password: password, p_current: current });
      invalidateCachePrefix('');
      return typeof r === 'string' ? r : 'unavailable';
    } catch { return 'unavailable'; }
  },
  // Anonymous tallies (no names, no ids): sign-in paths such as
  // 'sync_code_used', plus daily usage counts: 'site_open' (every load),
  // 'daily_device' (first load of the day in this browser), 'name_screen_shown'
  // and 'puzzle_started'. Only the event word and its time are stored.
  noteEvent(event) {
    if (!USE_SUPABASE) return;
    sbRpc('note_event', { p_event: event }).catch(() => {});
  },
  // Anonymous tally with a short detail (a referring host, a tab name).
  noteEventDetail(event, detail) {
    if (!USE_SUPABASE) return;
    sbRpc('note_event_detail', { p_event: event, p_detail: String(detail || '') }).catch(() => {});
  },
  // Tap, pause and device detail for a result this device just submitted.
  saveResultMeta(dateKey, name, meta) {
    if (!USE_SUPABASE || !name) return;
    sbRpc('submit_result_meta', { p_name: name, p_secret: Storage.ensureSecret(), p_date: dateKey, p_meta: meta }).catch(() => {});
  },
  // Anonymous record of a puzzle left unfinished. keepalive lets it go out
  // while the page is closing.
  notePlay(play) {
    if (!USE_SUPABASE) return;
    try {
      fetch(`${SUPABASE_URL}/rest/v1/rpc/note_play`, {
        method: 'POST', keepalive: true,
        headers: { apikey: SUPABASE_KEY, Authorization: `Bearer ${SUPABASE_KEY}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ p: play }),
      }).catch(() => {});
    } catch { /* ignore */ }
  },

  // --- My account (Dec 2026) --------------------------------------------
  // Every action that changes or removes an account asks for its password
  // too (when it has one): many players share classroom computers.
  // -> {ok, name, hasPassword, devices, joined, puzzles} | null
  async accountInfo(name) {
    if (!USE_SUPABASE || !name) return null;
    try { return await sbRpc('account_info', { p_name: name, p_secret: Storage.ensureSecret() }); }
    catch { return null; }
  },
  // The registered spelling of a name this device is signed in to ("eliza" ->
  // "Eliza"); the name unchanged if it can't be confirmed.
  async registeredName(name) {
    const info = await Storage.accountInfo(name);
    const reg = info?.ok ? info.name : null;
    return reg && reg.toLowerCase() === String(name).trim().toLowerCase() ? reg : name;
  },
  async _acct(fn, args) {
    if (!USE_SUPABASE) return 'unavailable';
    try {
      const r = await sbRpc(fn, { p_secret: Storage.ensureSecret(), ...args });
      return typeof r === 'string' ? r : 'unavailable';
    } catch { return 'unavailable'; }
  },
  // -> 'ok' | 'wrong' | 'locked' | 'weak' | 'no_password' | 'unauthorized' | 'unavailable'
  changePassword(name, oldPw, newPw) {
    return Storage._acct('change_password', { p_name: name, p_old: oldPw, p_new: newPw });
  },
  // -> 'ok' | 'taken' | 'invalid' | 'wrong' | 'locked' | 'unauthorized' | 'unavailable'
  async changeUsername(name, password, next) {
    const r = await Storage._acct('change_username', { p_name: name, p_password: password || null, p_new: next });
    if (r === 'ok') invalidateCachePrefix('');
    return r;
  },
  signOutOthers(name, password) {
    return Storage._acct('sign_out_others', { p_name: name, p_password: password || null });
  },
  signOutDevice(name) {
    return Storage._acct('sign_out_device', { p_name: name });
  },
  async deleteAccount(name, password) {
    const r = await Storage._acct('delete_account', { p_name: name, p_password: password || null });
    if (r === 'ok') invalidateCachePrefix('');
    return r;
  },
  // Personal stats beyond player_days: set-type speeds, accuracy, standing.
  async loadMyStats(name) {
    if (!USE_SUPABASE || !name) return null;
    return cachedFetch(`me:${name}`, HISTORY_CACHE_TTL_MS, () => sbRpc('my_stats', { p_name: name }));
  },
  signOutLocal() {
    try { localStorage.removeItem(LS_NAME); } catch { /* ignore */ }
  },
  // Splits for one of the player's own results, for the share text's pace
  // bar. The local copy has them right after a solve; on a later visit the
  // cached result is time-only, so fall back to the results row.
  async getMySplits(dateKey, playerName) {
    const local = lsGetResult(playerName, dateKey);
    if (local && Array.isArray(local.splits) && local.splits.length) return local.splits;
    if (!USE_SUPABASE || !playerName) return null;
    try {
      const rows = await sbFetch(
        `/results?date=eq.${encodeURIComponent(dateKey)}&name=eq.${encodeURIComponent(playerName)}&select=splits&limit=1`
      );
      const sp = rows && rows.length ? rows[0].splits : null;
      return Array.isArray(sp) && sp.length ? sp : null;
    } catch { return null; }
  },
  // Everyone's finds for one puzzle, for the finish-screen breakdown.
  async loadDaySplits(dateKey) {
    if (!USE_SUPABASE) return [];
    return cachedFetch(`dsplits:${dateKey}`, HISTORY_CACHE_TTL_MS, () => sbFetch(
      `/results?date=eq.${encodeURIComponent(dateKey)}&splits=not.is.null&select=splits`));
  },
  async getMyResult(dateKey, playerName) {
    if (USE_SUPABASE && playerName) {
      try {
        const rows = await sbFetch(
          `/results?date=eq.${encodeURIComponent(dateKey)}&name=eq.${encodeURIComponent(playerName)}&select=time_seconds,completed_at&limit=1`
        );
        if (rows && rows.length) {
          const r = { time: rows[0].time_seconds, completedAt: rows[0].completed_at };
          lsSetResult(playerName, dateKey, r);  // cache locally
          return r;
        }
        return lsGetResult(playerName, dateKey);  // nothing in supabase; fall back to local cache
      } catch { return lsGetResult(playerName, dateKey); }
    }
    if (USE_SUPABASE) return lsGetResult(playerName, dateKey);
    if (hasStorage()) {
      try {
        const r = await window.storage.get(`mine:${dateKey}`, false);
        return r ? JSON.parse(r.value) : null;
      } catch { return null; }
    }
    return lsGetResult(playerName, dateKey);
  },
  async loadMyResults(playerName) {
    if (USE_SUPABASE && playerName) {
      try {
        const rows = await sbFetch(
          `/results?name=eq.${encodeURIComponent(playerName)}&select=date,time_seconds,completed_at`
        );
        const out = {};
        for (const row of rows || []) {
          out[row.date] = { time: row.time_seconds, completedAt: row.completed_at };
          lsSetResult(playerName, row.date, out[row.date]);  // cache locally
        }
        // Merge in this player's local-only entries (saves that never reached
        // the server).
        const local = lsListResults(playerName);
        for (const [d, r] of Object.entries(local)) {
          if (!out[d]) out[d] = r;
        }
        return out;
      } catch { return lsListResults(playerName); }
    }
    if (USE_SUPABASE) return lsListResults(playerName);
    if (hasStorage()) {
      try {
        const list = await window.storage.list('mine:', false);
        const keys = list?.keys || [];
        const results = {};
        await Promise.all(keys.map(async (key) => {
          try {
            const r = await window.storage.get(key, false);
            if (r) results[key.substring('mine:'.length)] = JSON.parse(r.value);
          } catch {}
        }));
        return results;
      } catch { return {}; }
    }
    return lsListResults(playerName);
  },
  // Practice replays go to their own table, never to results/. Deliberately
  // fire-and-forget and failure-tolerant: this is analytics, and nothing about
  // a practice game should be able to disrupt the player's experience. No
  // local caching either — there's nothing in the app that reads it back.
  async savePracticeResult(dateKey, name, time, splits, misses) {
    if (!USE_SUPABASE || !name) return;
    try {
      await sbFetch('/practice_results', {
        method: 'POST',
        headers: { Prefer: 'return=minimal' },
        body: JSON.stringify({
          date: dateKey,
          name,
          time_seconds: time,
          splits: splits && splits.length ? splits : null,
          misses: Array.isArray(misses) ? misses : null,
          completed_at: Date.now(),
        }),
      });
    } catch (e) {
      // Swallow: practice logging must never surface to the player.
      console.error('savePracticeResult:', e);
    }
  },
  async saveResult(dateKey, name, time, splits, misses) {
    // A fresh solve changes the shared history query's answer — invalidate
    // so the player sees their own result immediately instead of waiting out
    // the cache TTL. (fieldSplits is left to expire on its own; one solve
    // barely moves a field-wide median, and it's an expensive query to
    // refetch on every single save across every player.)
    for (const pre of ['lb:', 'pd:', 'stats:']) invalidateCachePrefix(pre);
    const payload = { time, completedAt: Date.now() };
    if (splits && splits.length) payload.splits = splits;
    // Always attach misses, including the empty array — "solved with zero
    // wrong guesses" is a real signal, and indistinguishable from "this
    // client predates miss tracking" if we drop empties.
    if (Array.isArray(misses)) payload.misses = misses;
    if (USE_SUPABASE) {
      lsSetResult(name, dateKey, payload);
      try {
        // Verified write: the server checks name+secret before inserting.
        // The result is always kept locally first (above), so even if this
        // fails the player still sees their time and syncLocalToCloud will
        // retry the push on next load.
        const r = await sbRpc('submit_result', {
          p_name: name,
          p_secret: Storage.ensureSecret(),
          p_date: dateKey,
          p_time_seconds: time,
          p_completed_at: payload.completedAt,
          p_splits: payload.splits || null,
          p_misses: payload.misses || null,
        });
        if (r !== 'ok') console.error('saveResult rejected:', r);
      } catch (e) { console.error('saveResult:', e); }
      return;
    }
    if (hasStorage()) {
      const json = JSON.stringify(payload);
      try {
        await window.storage.set(`mine:${dateKey}`, json, false);
        await window.storage.set(`result:${dateKey}:${name}`, json, true);
      } catch (e) { console.error(e); }
      return;
    }
    lsSetResult(name, dateKey, payload);
  },
  // Save the puzzle cards for a given date. Idempotent — same date always
  // generates the same cards, so we silently skip duplicates. Called once
  // per puzzle load so we end up with a row for every puzzle anyone touches.
  async savePuzzle(dateKey, cards) {
    if (!cards || !cards.length) return;
    if (USE_SUPABASE) {
      try {
        await sbFetch('/puzzles', {
          method: 'POST',
          headers: { Prefer: 'resolution=ignore-duplicates,return=minimal' },
          body: JSON.stringify({
            date: dateKey,
            cards,
            created_at: Date.now(),
          }),
        });
      } catch (e) { console.error('savePuzzle:', e); }
      return;
    }
    if (hasStorage()) {
      try { await window.storage.set(`puzzle:${dateKey}`, JSON.stringify(cards), true); }
      catch (e) { console.error(e); }
      return;
    }
    // local-only mode: skip (deterministic from date anyway)
  },
  // Push any local results that the cloud doesn't have yet. This fixes the
  // case where a save attempt failed silently (transient network, schema
  // mismatch, etc.) — the result lives in localStorage so the user sees it
  // in their own view, but it never reached the global leaderboard / daily
  // log. Called on app load after the name is known. ignore-duplicates means
  // it's safe to re-run; rows already in cloud are silently skipped.
  async syncLocalToCloud(playerName) {
    if (!USE_SUPABASE || !playerName) return { pushed: 0 };
    try {
      const rows = await sbFetch(
        `/results?name=eq.${encodeURIComponent(playerName)}&select=date`
      );
      const cloudDates = new Set((rows || []).map((r) => r.date));
      const local = lsListResults(playerName);
      const missing = Object.entries(local).filter(([d]) => !cloudDates.has(d));
      if (missing.length === 0) return { pushed: 0 };
      let pushed = 0;
      const secret = Storage.ensureSecret();
      for (const [date, payload] of missing) {
        if (!payload || typeof payload.time !== 'number') continue;
        try {
          const r = await sbRpc('submit_result', {
            p_name: playerName,
            p_secret: secret,
            p_date: date,
            p_time_seconds: payload.time,
            p_completed_at: payload.completedAt || Date.now(),
            p_splits: payload.splits || null,
            p_misses: payload.misses || null,
          });
          if (r === 'ok') pushed++;
          else console.error(`syncLocalToCloud: rejected for ${date}:`, r);
        } catch (e) {
          console.error(`syncLocalToCloud: failed for ${date}:`, e);
        }
      }
      if (pushed > 0) console.log(`syncLocalToCloud: pushed ${pushed} result(s) to cloud`);
      return { pushed };
    } catch (e) {
      console.error('syncLocalToCloud:', e);
      return { pushed: 0 };
    }
  },
  // --- Weekly Survivor ---
  async saveSurvivorResult(week, name, score, passesUsed, board) {
    if (!USE_SUPABASE) return;
    try {
      const r = await sbRpc('submit_survivor', {
        p_name: name,
        p_secret: Storage.ensureSecret(),
        p_week: week,
        p_score: score,
        p_passes_used: passesUsed,
        p_board: board || null,
      });
      if (r !== 'ok') console.error('saveSurvivorResult rejected:', r);
    } catch (e) { console.error('saveSurvivorResult:', e); }
  },
  // Best score per player for one week, with attempt counts.
  async loadSurvivorWeek(week) {
    if (!USE_SUPABASE) return [];
    try {
      const rows = await sbFetch(
        `/survivor_results?week=eq.${encodeURIComponent(week)}&select=name,score,passes_used,completed_at`
      );
      const byName = {};
      for (const r of rows || []) {
        const cur = byName[r.name];
        if (!cur) byName[r.name] = { name: r.name, best: r.score, attempts: 1, bestAt: r.completed_at };
        else {
          cur.attempts++;
          if (r.score > cur.best || (r.score === cur.best && r.completed_at < cur.bestAt)) {
            cur.best = r.score; cur.bestAt = r.completed_at;
          }
        }
      }
      // rank: score desc, earlier best wins ties
      return Object.values(byName).sort((a, b) => b.best - a.best || a.bestAt - b.bestAt);
    } catch { return []; }
  },
  // Past champions: winner per week (excluding the given current week).
  async loadSurvivorChampions(excludeWeek) {
    if (!USE_SUPABASE) return [];
    try {
      const rows = await sbFetchAll(
        '/survivor_results?select=week,name,score,completed_at&order=week.desc'
      );
      const byWeek = {};
      for (const r of rows || []) {
        if (r.week === excludeWeek) continue;
        const cur = byWeek[r.week];
        if (!cur || r.score > cur.score || (r.score === cur.score && r.completed_at < cur.completed_at)) {
          byWeek[r.week] = r;
        }
      }
      return Object.values(byWeek).sort((a, b) => b.week.localeCompare(a.week));
    } catch { return []; }
  },
  async loadLeaderboard(dateKey) {
    if (USE_SUPABASE) {
      try {
        const rows = await sbFetch(
          `/results?date=eq.${encodeURIComponent(dateKey)}&select=name,time_seconds,completed_at`
        );
        const out = {};
        for (const row of rows || []) {
          out[row.name] = { time: row.time_seconds, completedAt: row.completed_at };
        }
        return out;
      } catch { return {}; }
    }
    if (hasStorage()) {
      const prefix = `result:${dateKey}:`;
      try {
        const list = await window.storage.list(prefix, true);
        const keys = list?.keys || [];
        const results = {};
        await Promise.all(keys.map(async (key) => {
          try {
            const r = await window.storage.get(key, true);
            if (r) results[key.substring(prefix.length)] = JSON.parse(r.value);
          } catch {}
        }));
        return results;
      } catch { return {}; }
    }
    return {};
  },
  // Fetch one player's own split-recorded solves — scoped by name, so most
  // profile views (players below the pace-chart threshold) never trigger
  // the heavier field-wide query below.
  async loadPlayerSplits(playerName) {
    if (USE_SUPABASE && playerName) {
      try {
        const rows = await sbFetch(
          `/results?name=eq.${encodeURIComponent(playerName)}&splits=not.is.null&select=date,splits&order=date.desc&limit=2000`
        );
        return rows || [];
      } catch { return []; }
    }
    return [];
  },
  // ---- Server-side aggregates ------------------------------------------
  // Leaderboard, Archives, profiles and Stats used to download every result
  // row (and every splits array) and aggregate in the browser — ~5 MB and a
  // dozen sequential requests per visit by Oct 2026, growing ~1,500 rows a
  // week. These call Postgres functions (aggregation_rpcs migrations) that
  // return 1-120 KB instead. Each is cached for a minute client-side; a new
  // solve invalidates them (saveResult). puzzles.level is the server copy of
  // computePuzzleDifficulty — change both together.

  // Week / month / all-time board. from=null means all-time.
  // -> { days, earliest, players:[{name,n,avg,med,wins,contested,easy,medium,hard,g:[6]}],
  //      visitors:[{name,n,avg}] }
  async loadBoard(from, to) {
    if (!USE_SUPABASE) return { days: 0, earliest: null, players: [], visitors: [] };
    return cachedFetch(`lb:board:${from}:${to}`, HISTORY_CACHE_TTL_MS,
      () => sbRpc('leaderboard', { p_from: from, p_to: to }));
  },
  // "Earlier days" under Leaderboard > Today. -> { days:[{date,n,winner,t,level}], more }
  async loadEarlierDays(before, limit) {
    if (!USE_SUPABASE) return { days: [], more: false };
    return cachedFetch(`lb:days:${before}:${limit}`, HISTORY_CACHE_TTL_MS,
      () => sbRpc('lb_days', { p_before: before, p_limit: limit }));
  },
  // One player's solves with that day's rank and finisher count.
  // -> [[date, time, rank, total, level], ...] newest first
  async loadPlayerDays(name) {
    if (!USE_SUPABASE || !name) return [];
    return cachedFetch(`pd:${name}`, HISTORY_CACHE_TTL_MS,
      () => sbRpc('player_days', { p_name: name }));
  },
  // Median finish time per puzzle date, only for dates with at least
  // DAY_MEDIAN_MIN_SOLVES finishes. -> { 'YYYY-MM-DD': [n, medianSeconds] }
  async loadDayMedians() {
    if (!USE_SUPABASE) return {};
    return cachedFetch('daymed', HISTORY_CACHE_TTL_MS * 5,
      () => sbRpc('day_medians', { p_min: DAY_MEDIAN_MIN_SOLVES }));
  },
  // Field-wide median gap for the 1st..6th set. -> [{median, n}] x6
  async loadFieldPace() {
    if (!USE_SUPABASE) return [];
    return cachedFetch('pace', HISTORY_CACHE_TTL_MS, () => sbRpc('field_pace_cached', {}));
  },
  // Everything the Stats tab shows, plus the viewer's personal records.
  async loadStatsPage(name) {
    if (!USE_SUPABASE) return null;
    return cachedFetch(`stats:${name || ''}`, HISTORY_CACHE_TTL_MS,
      () => sbRpc('stats_page', { p_name: name || null }));
  },

  // --- Groups (class codes) ---------------------------------------------
  // A group is a named list of player names plus a permanent 6-character
  // join code. Membership is by player name, verified with this device's
  // secret (groups_* migrations). Group boards reuse the same aggregation
  // as the public board, restricted to the member list.
  // -> [{id, name, code, owner, isOwner, members:[names]}]
  async myGroups(name) {
    if (!USE_SUPABASE || !name) return [];
    return cachedFetch(`groups:${name}`, HISTORY_CACHE_TTL_MS,
      () => sbRpc('my_groups', { p_name: name, p_secret: Storage.ensureSecret() }));
  },
  // Feedback box. Name is attached only if this device owns it (server
  // verifies the secret); otherwise it's stored without a name.
  // -> 'ok' | 'invalid' | 'limited'
  async submitFeedback(name, role, message, view) {
    if (!USE_SUPABASE) return 'ok';
    return sbRpc('submit_feedback', {
      p_name: name || null,
      p_secret: name ? Storage.ensureSecret() : null,
      p_role: role, p_message: message, p_view: view || null,
    });
  },
  // -> {name, owner, size} or null
  async lookupGroup(code) {
    if (!USE_SUPABASE) return null;
    return sbRpc('group_lookup', { p_code: code });
  },
  async _groupMutation(fn, args) {
    const r = await sbRpc(fn, { ...args, p_secret: Storage.ensureSecret() });
    invalidateCachePrefix('groups:');
    return r;
  },
  // -> {status: ok|unauthorized|not_found|removed|limit|full, group}
  joinGroup(name, code) { return Storage._groupMutation('group_join', { p_name: name, p_code: code }); },
  // -> {status: ok|unauthorized|invalid|limit, group}
  createGroup(name, groupName) {
    return Storage._groupMutation('group_create', { p_name: name, p_group_name: groupName });
  },
  // action 'rename' (arg = new name) | 'new_code'
  updateGroup(name, id, action, arg = null) {
    return Storage._groupMutation('group_update',
      { p_name: name, p_group_id: id, p_action: action, p_arg: arg });
  },
  // owner only: action 'remove' (arg = member name) | 'delete'
  adminGroup(name, id, action, arg = null) {
    return Storage._groupMutation('group_admin',
      { p_name: name, p_group_id: id, p_action: action, p_arg: arg });
  },
  leaveGroup(name, id) {
    return Storage._groupMutation('group_leave', { p_name: name, p_group_id: id });
  },
  // Same shape as loadBoard / loadEarlierDays, restricted to members.
  async loadGroupBoard(group, from, to) {
    if (!USE_SUPABASE || !group?.members?.length) return { days: 0, earliest: null, players: [], visitors: [] };
    return cachedFetch(`lb:g${group.id}:${group.members.length}:${from}:${to}`, HISTORY_CACHE_TTL_MS,
      () => sbRpc('group_leaderboard', { p_names: group.members, p_from: from, p_to: to }));
  },
  async loadGroupDays(group, before, limit) {
    if (!USE_SUPABASE || !group?.members?.length) return { days: [], more: false };
    return cachedFetch(`lb:gdays${group.id}:${group.members.length}:${before}:${limit}`, HISTORY_CACHE_TTL_MS,
      () => sbRpc('group_days', { p_names: group.members, p_before: before, p_limit: limit }));
  },
};

// Join codes: 6 characters from an alphabet with no lookalikes (no 0/O,
// 1/I/L). Shown as "K7Q 4MP"; typed with or without the space.
const GROUP_CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
function normGroupCode(raw) {
  return String(raw || '').toUpperCase().split('').filter((c) => GROUP_CODE_ALPHABET.includes(c)).join('').slice(0, 6);
}
function prettyGroupCode(code) { return code ? `${code.slice(0, 3)} ${code.slice(3)}` : ''; }
function groupLink(code) { return `https://dailyset.net/j/${code}`; }
// Code from a /j/CODE path or ?join=CODE, or null.
function joinCodeFromLocation() {
  try {
    const m = window.location.pathname.match(/^\/j\/([A-Za-z0-9 -]{4,12})\/?$/);
    const raw = m ? m[1] : new URLSearchParams(window.location.search).get('join');
    const code = normGroupCode(raw);
    return code.length === 6 ? code : null;
  } catch { return null; }
}
const GROUP_SCOPE_KEY = 'dailyset:lbScope';
function lsGetScope() { try { return localStorage.getItem(GROUP_SCOPE_KEY); } catch { return null; } }
function lsSetScope(v) { try { localStorage.setItem(GROUP_SCOPE_KEY, String(v)); } catch { /* ignore */ } }

// Group-flavored copy shared by the join sheet and the landing banner.
const JOIN_ERRORS = {
  not_found: "No group has that code. Check it with whoever shared it.",
  removed: "You were removed from this group. Ask the owner for a new code.",
  limit: "You're in the maximum of 25 groups. Leave one to join another.",
  full: 'This group is full (500 members).',
  unauthorized: "Couldn't confirm your name on this device. Try again in a moment.",
};

// ===== Visual: SET shapes =====
function ShapeSvg({ shape, color, shading }) {
  const hex = COLORS[color];
  let fill;
  if (shading === 'solid') fill = hex;
  else if (shading === 'open') fill = 'white';
  else fill = `url(#stripes-${color})`;
  const stroke = hex;
  const sw = 3;
  return (
    <svg viewBox="0 0 50 100" preserveAspectRatio="xMidYMid meet"
         style={{ display: 'block', width: '100%', height: '100%' }}>
      {shape === 'oval' && (
        <rect x="4" y="8" width="42" height="84" rx="21" ry="21"
          fill={fill} stroke={stroke} strokeWidth={sw} />
      )}
      {shape === 'diamond' && (
        <polygon points="25,5 47,50 25,95 3,50"
          fill={fill} stroke={stroke} strokeWidth={sw} strokeLinejoin="round" />
      )}
      {shape === 'squiggle' && (
        <path
          d="M 10 12 C 22 4, 36 8, 42 18 C 47 28, 32 36, 28 46
             C 24 56, 42 60, 44 72 C 46 86, 32 96, 18 92
             C 6 88, 4 76, 10 66 C 16 56, 24 50, 22 40
             C 20 30, 6 28, 8 18 C 8 14, 9 13, 10 12 Z"
          fill={fill} stroke={stroke} strokeWidth={sw} strokeLinejoin="round"
        />
      )}
    </svg>
  );
}

const CARD_ASPECT = '4 / 3';
const SHAPE_HEIGHT = '70%';
const SHAPE_ASPECT = '1 / 2';

function CardBody({ card }) {
  const items = Array(card.number).fill(0);
  return (
    <div className="absolute inset-0 flex items-center justify-center" style={{ gap: '4%' }}>
      {items.map((_, i) => (
        <div key={i} className="flex-shrink-0"
             style={{ height: SHAPE_HEIGHT, aspectRatio: SHAPE_ASPECT }}>
          <ShapeSvg shape={card.shape} color={card.color} shading={card.shading} />
        </div>
      ))}
    </div>
  );
}

function GameCard({ card, selected, flashing, marked, dots = 0, onClick, disabled }) {
  const border = flashing === 'bad' ? 'border-red-500 ring-2 ring-red-300 bg-red-50/40'
                : flashing === 'dup' ? 'border-amber-500 ring-2 ring-amber-300 bg-amber-50/40'
                : selected ? 'border-blue-500 ring-2 ring-blue-300 bg-blue-50/50'
                : marked === 'strong' ? 'border-[#8F7340] bg-white'
                : marked ? 'border-[#CDB48A] bg-white'
                : 'border-gray-200 bg-white';
  return (
    <button
      onClick={onClick}
      disabled={disabled}
      style={{ aspectRatio: CARD_ASPECT, touchAction: 'manipulation' }}
      className={`relative w-full rounded-lg border-2 ${border}
        overflow-hidden transition-colors duration-100 shadow-sm select-none
        ${disabled ? '' : 'hover:border-gray-400 hover:shadow active:scale-[0.98]'}`}
    >
      <CardBody card={card} />
      {dots > 0 && (
        <span aria-hidden="true" className="absolute inset-x-0 bottom-[3px] flex justify-center gap-[3px] pointer-events-none">
          {Array.from({ length: dots }, (_, i) => (
            <span key={i} className="w-1 h-1 sm:w-1.5 sm:h-1.5 rounded-full bg-[#B0925C]" />
          ))}
        </span>
      )}
    </button>
  );
}

function MiniCard({ card }) {
  if (!card) {
    return (
      <div className="w-full border border-gray-200 rounded bg-gray-50/40"
           style={{ aspectRatio: CARD_ASPECT }} />
    );
  }
  return (
    <div style={{ aspectRatio: CARD_ASPECT }}
         className="relative w-full border border-gray-300 rounded bg-white overflow-hidden shadow-sm">
      <CardBody card={card} />
    </div>
  );
}

function SharedSvgDefs() {
  return (
    <svg width="0" height="0" style={{ position: 'absolute' }} aria-hidden="true">
      <defs>
        {COLOR_KEYS.map((c) => (
          <pattern key={c} id={`stripes-${c}`}
                   patternUnits="userSpaceOnUse" width="5" height="5">
            <rect width="5" height="5" fill="white" />
            <line x1="0" y1="0" x2="0" y2="5" stroke={COLORS[c]} strokeWidth="1.8" />
          </pattern>
        ))}
      </defs>
    </svg>
  );
}

function PreviewModeBanner() {
  if (USE_SUPABASE) return null;
  if (hasStorage()) return null;
  return (
    <div className="bg-amber-100 border-b border-amber-300 text-amber-900 text-xs px-3 py-1.5 text-center">
      <strong>Local mode</strong> — results save to this browser only. Set
      SUPABASE_URL and SUPABASE_KEY at the top of App.jsx to enable the
      shared leaderboard.
    </div>
  );
}

// ===== Header (brand bar) =====
// ===== New Year touches (Dec 2026): party hat on the S of SET, sparks by the
// date, 2027 hanging under Today's Puzzle (it would cover text on the other
// tabs). They switch off by themselves at
// the end of Jan 1, 2027 in the player's own time zone.
const HOLIDAY = new Date() < new Date(2027, 0, 2);
function PartyHat() {
  return (
    <svg aria-hidden="true" viewBox="0 0 30 36"
      style={{ position: 'absolute', left: '-0.1em', top: '-0.47em', width: '0.7em', height: '0.84em',
               transform: 'rotate(-15deg)', pointerEvents: 'none' }}>
      <path d="M15 6L27 31Q15 36 3 31Z" fill="#facc15" />
      <path d="M11.2 14L20.6 17.6L22.6 21.8L8.9 18.8ZM6.8 23.2L24.7 26.2L26.6 30.2L4.8 27.4Z" fill="#7f1d1d" />
      <circle cx="15" cy="5.5" r="4.5" fill="#ffffff" />
    </svg>
  );
}
function Spark() {
  return (
    <svg aria-hidden="true" width="10" height="10" viewBox="0 0 20 20" className="inline-block align-[-1px] mx-1.5">
      <path d="M10 7V1M10 13v6M7 10H1M13 10h6M7.9 7.9 5.4 5.4M12.1 7.9l2.5-2.5M7.9 12.1l-2.5 2.5M12.1 12.1l2.5 2.5"
        stroke="#fde047" strokeWidth="2" strokeLinecap="round" />
    </svg>
  );
}
const YEAR_DIGITS = [
  { d: 'M1.6 4.6C1.6 -.2 8.6 -.2 8.6 4.6C8.6 8.4 2.6 10.4 1.6 15H9', drop: 4 },
  { d: 'M5.2 1C.4 1 .4 15 5.2 15C10 15 10 1 5.2 1Z', drop: 10 },
  { d: 'M1.6 4.6C1.6 -.2 8.6 -.2 8.6 4.6C8.6 8.4 2.6 10.4 1.6 15H9', drop: 6 },
  { d: 'M1.2 1H9C6.4 5.6 4.4 10 4.2 15', drop: 12 },
];
function HangingYear() {
  return (
    <svg aria-hidden="true" width="66" height="31" viewBox="0 0 66 31"
      className="absolute left-1/2 top-full -ml-[33px] z-10 pointer-events-none overflow-visible">
      {YEAR_DIGITS.map(({ d, drop }, i) => {
        const x = 3 + i * 16.5;
        return (
          <g key={i} className="holiday-digit" style={{ transformOrigin: `${x + 5}px 0px`, animationDelay: `${-1.1 * i}s` }}>
            <path d={`M${x + 5} 0V${drop}`} stroke="#78716c" strokeWidth="1" />
            <g transform={`translate(${x} ${drop})`} fill="none" strokeLinecap="round" strokeLinejoin="round">
              <path d={d} stroke="#854d0e" strokeWidth="4.2" />
              <path d={d} stroke="#facc15" strokeWidth="2.5" />
            </g>
          </g>
        );
      })}
    </svg>
  );
}

function Header({ dateKey, name, onRename, onGroups, onCreateAccount }) {
  return (
    <header className="bg-red-700 text-white shadow-md">
      <div className="max-w-6xl mx-auto relative px-4 py-2.5" style={{ minHeight: 58 }}>
        <div className="text-center">
          <h1 className="text-base sm:text-lg font-semibold tracking-wide leading-tight"
              style={{ fontFamily: '"Georgia", serif' }}>
            The Daily <span className="italic">{HOLIDAY
              ? <><span className="relative inline-block">S<PartyHat /></span>ET</>
              : 'SET'}</span> Puzzle
          </h1>
          {dateKey && (
            <p className="text-[11px] text-red-100 mt-0.5">
              {HOLIDAY && <Spark />}{formatLongDate(dateKey)}{HOLIDAY && <Spark />}
            </p>
          )}
        </div>
        {name && onGroups && (
          <button onClick={onGroups}
            className="absolute left-3 top-1/2 -translate-y-1/2 h-8 px-2.5 rounded-full
                       border border-white/50 bg-white/10 hover:bg-white/20 text-white
                       flex items-center gap-1.5 text-[11.5px] font-semibold transition-colors"
            title="Join or start a group" aria-label="Groups">
            <GroupIcon size={15} />
            <span className="max-[359px]:hidden">Groups</span>
          </button>
        )}
        {name && onRename && (
          <div className="absolute top-1.5 right-3 flex flex-col items-end leading-tight text-right">
            <button onClick={onRename} className="flex flex-col items-end group" title="My account">
              <span className="text-[9px] uppercase tracking-wider text-red-200 font-semibold">
                playing as
              </span>
              <span className="text-[12px] font-semibold text-white max-w-[82px] sm:max-w-[150px] truncate
                               group-hover:underline underline-offset-2">
                {cleanName(name)} ›
              </span>
              {!onCreateAccount && (
                <span className="text-[9px] text-red-200 group-hover:text-white">My account</span>
              )}
            </button>
            {onCreateAccount && (
              <button onClick={onCreateAccount}
                className="mt-0.5 h-[18px] px-2 rounded-full bg-white text-red-800 text-[10px] font-semibold
                           leading-none hover:bg-red-50 whitespace-nowrap">
                Create account
              </button>
            )}
          </div>
        )}
      </div>
    </header>
  );
}

// ===== Tab bar =====
function TabBar({ activeTab, onChange }) {
  const tabs = [
    { id: 'game', label: "Today's Puzzle" },
    { id: 'archives', label: 'Archive' },
    { id: 'leaderboard', label: 'Leaderboard' },
    { id: 'stats', label: 'Stats' },
    // { id: 'survivor', label: 'Weekly Puzzle' },  // hidden — WIP, re-enable to restore
  ];
  return (
    <nav className="bg-white border-b border-stone-200">
      <div className="max-w-6xl mx-auto flex">
        {tabs.map(t => {
          const isActive = activeTab === t.id;
          return (
            <button key={t.id}
              onClick={() => onChange(t.id)}
              className={`flex-1 px-1 py-3 text-[12.5px] font-medium transition-colors relative whitespace-nowrap
                         ${isActive
                           ? 'text-red-700'
                           : 'text-stone-500 hover:text-stone-800'}`}>
              {t.label}
              {isActive && (
                <span className="absolute left-0 right-0 bottom-0 h-0.5 bg-red-700">
                  {HOLIDAY && t.id === 'game' && <HangingYear />}
                </span>
              )}
            </button>
          );
        })}
      </div>
    </nav>
  );
}

function GroupIcon({ size = 14 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor"
         strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <circle cx="9" cy="8" r="3.5" /><path d="M2.5 20c0-3.6 2.9-6 6.5-6s6.5 2.4 6.5 6" />
      <path d="M16 4.6a3.5 3.5 0 0 1 0 6.8" /><path d="M18.5 14.4c1.9.8 3 2.9 3 5.6" />
    </svg>
  );
}

// ===== Name entry (own screen, no chrome) =====
// onSubmit(name, syncCode) resolves to a status string: 'ok' | 'taken' |
// 'invalid' | 'unavailable'. On 'taken' we reveal the sync-code field, which
// is how someone reclaims their own name on a new device (or after clearing
// their browser). mySecret, when present, is shown as this device's own sync
// code so it can be copied to another phone.
// joining: preview of a group the player arrived to join via /j/CODE
// ({name, owner, size}), or null.
// mode: 'device' (new player: just a name, remembered by this device — the
//                 default; an account can be added after the first puzzle),
//       'create' (username + password),
//       'signin' (returning player on a new device: username + password, or
//                 a sync code for names made before accounts existed),
//       'rename' (existing player changing name; shows their sync code).
function NameEntry({ initial, initialMode, onSubmit, onCreate, onGoogle, onCancel, mySecret, joining }) {
  const [gCred, setGCred] = useState(null);   // Google account with no player yet
  const [gMsg, setGMsg] = useState(null);
  const [mode, setMode] = useState(initialMode || (initial ? 'rename' : 'device'));
  const [input, setInput] = useState(initial || '');
  const [syncCode, setSyncCode] = useState('');
  const [showSync, setShowSync] = useState(false);
  const [status, setStatus] = useState(null);
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  const [password, setPassword] = useState('');
  const [showPw, setShowPw] = useState(false);
  const pwPrompt = status === 'password' || status === 'wrong_password' || status === 'locked';
  const wantsPw = mode === 'create' || (mode === 'signin' && !showSync) || pwPrompt;

  const trimmed = input.trim();
  const blocked = nameIsBlocked(trimmed);
  const valid = trimmed.length > 0 && trimmed.length <= 20 && !blocked;
  const pwOk = mode === 'create' ? password.length >= 4 : password.length > 0;
  const canSubmit = valid && !busy && (!wantsPw || pwOk) && (!(mode === 'signin' && showSync) || syncCode.trim().length >= 16);

  // Known Google account: straight in. New one: ask for a name to go with it.
  const google = async (credential) => {
    setBusy(true); setGMsg(null); setStatus(null);
    const res = await onGoogle(credential, null);
    setBusy(false);
    if (res === 'ok') return;
    if (res === 'new') { switchMode('device'); setInput(''); setGCred(credential); }
    else setGMsg(GOOGLE_MSG[res] || GOOGLE_MSG.unavailable);
  };

  const switchMode = (m) => { setGCred(null); setGMsg(null); setMode(m); setStatus(null); setPassword(''); setShowSync(false); setSyncCode(''); };

  const submit = async () => {
    if (!canSubmit) return;
    setBusy(true);
    setStatus(null);
    let res;
    if (gCred && !pwPrompt && !showSync) res = await onGoogle(gCred, trimmed);
    else if (mode === 'create') res = await onCreate(trimmed, password);
    else if (mode === 'signin') res = showSync ? await onSubmit(trimmed, syncCode.trim(), '') : await onSubmit(trimmed, '', password);
    else res = await onSubmit(trimmed, showSync ? syncCode.trim() : '', pwPrompt ? password : '');
    setBusy(false);
    if (res === 'ok') return;
    if (res === 'taken') {
      if (mode === 'create' || gCred) setStatus('taken_account');
      else if (mode === 'signin') setStatus('bad_code');
      else { setStatus('taken'); setShowSync(true); }
    } else if (res === 'password' || res === 'wrong_password' || res === 'locked') {
      setStatus(res); setShowSync(false);
      if (res !== 'password') setPassword('');
    } else if (res === 'no_account') { setStatus('no_account'); setPassword(''); }
    else if (res === 'weak') setStatus('weak');
    else if (res === 'invalid') setStatus('invalid');
    else if (res === 'in_use') setGMsg(GOOGLE_MSG.in_use);
    else setStatus('unavailable');
  };

  const copySecret = async () => {
    try {
      await navigator.clipboard.writeText(mySecret);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {}
  };

  const heading = gCred ? 'Pick your name'
    : mode === 'create' ? 'Create your account'
    : mode === 'signin' ? 'Sign in'
    : mode === 'device' ? "What's your name?"
    : 'Change your name';
  const buttonLabel = busy ? 'Checking…'
    : mode === 'create' ? (joining ? 'Create account and join' : 'Create account and play')
    : mode === 'signin' ? 'Sign in'
    : initial ? 'Save' : joining ? 'Join and start playing' : 'Start playing';
  const linkBtn = 'text-red-700 font-medium underline underline-offset-2 hover:text-red-900';

  return (
    <div className="min-h-screen bg-stone-50 flex items-center justify-center p-4"
         style={{ fontFamily: '"Inter", system-ui, sans-serif' }}>
      <div className="bg-white rounded-xl p-6 max-w-md w-full shadow-lg">
        <h1 className="text-2xl font-bold mb-1 text-center"
            style={{ fontFamily: '"Georgia", serif' }}>
          The Daily <span className="italic text-red-700">SET</span> Puzzle
        </h1>
        <p className="text-stone-600 text-sm text-center mb-5">
          A fresh 6-set puzzle every day. Same puzzle for everyone.
        </p>

        {joining && (
          <div className="flex gap-3 items-center p-3 mb-4 rounded-lg bg-stone-100 border border-stone-200">
            <div className="w-10 h-10 rounded-full bg-stone-800 text-white flex items-center justify-center flex-shrink-0">
              <GroupIcon size={20} />
            </div>
            <div className="leading-tight min-w-0">
              <div className="text-xs text-stone-500">You're joining</div>
              <div className="text-[15px] font-bold truncate">{joining.name}</div>
              <div className="text-[11.5px] text-stone-500 truncate">
                Started by {cleanName(joining.owner)} · {joining.size} member{joining.size === 1 ? '' : 's'}
              </div>
            </div>
          </div>
        )}

        {mode !== 'rename' && (
          <h2 className="text-lg font-bold mb-3" style={{ fontFamily: '"Georgia", serif' }}>{heading}</h2>
        )}

        {gCred && (
          <p className="-mt-1 mb-3 text-[13px] text-stone-600 leading-snug">
            This Google account isn&rsquo;t linked to a player yet. Already play here?{' '}
            <button type="button" onClick={() => switchMode('signin')} className={linkBtn}>Sign in the usual way</button>,
            then link Google under My account.
          </p>
        )}
        {(mode === 'signin' || mode === 'create') && onGoogle && googleReady() && (
          <>
            <GoogleButton onCredential={google} onBlocked={() => setGMsg("Google sign-in couldn't load on this network. Use your password instead.")} />
            {gMsg && <p role="alert" className="mt-2 text-sm text-red-700">{gMsg}</p>}
            <div className="flex items-center gap-3 my-4 text-xs text-stone-500">
              <span className="flex-1 h-px bg-stone-200" />or<span className="flex-1 h-px bg-stone-200" />
            </div>
          </>
        )}
        {gCred && gMsg && <p role="alert" className="mb-3 text-sm text-red-700">{gMsg}</p>}

        <label htmlFor="ne-name" className="block text-sm font-medium text-stone-700 mb-1">
          {mode === 'create' || mode === 'signin' ? 'Username' : 'Your name'}
        </label>
        <input
          id="ne-name" type="text" value={input}
          onChange={(e) => { setInput(e.target.value); setStatus(null); if (pwPrompt) setPassword(''); }}
          onKeyDown={(e) => { if (e.key === 'Enter') submit(); }}
          maxLength={20}
          placeholder="e.g. Aaron"
          autoFocus
          autoComplete={mode === 'signin' ? 'username' : 'off'}
          autoCapitalize="off" spellCheck={false}
          className={`w-full px-3 py-2 border rounded-md focus:outline-none focus:ring-2
                     ${status === 'taken' || status === 'taken_account'
                       ? 'border-red-400 focus:ring-red-500'
                       : 'border-stone-300 focus:ring-red-500'}`}
        />
        {(mode === 'create' || mode === 'device' || joining) && mode !== 'signin' && (
          <p className="mt-1.5 text-[11.5px] text-stone-500 leading-snug">
            It shows on the leaderboard. Use a first name or nickname, not your full name.
          </p>
        )}

        {wantsPw && (
          <div className="mt-3">
            <label htmlFor="pw" className="block text-sm font-medium text-stone-700 mb-1">Password</label>
            <div className="relative">
              <input id="pw" type={showPw ? 'text' : 'password'} value={password}
                autoFocus={pwPrompt}
                autoComplete={mode === 'create' ? 'new-password' : 'current-password'}
                onChange={(e) => { setPassword(e.target.value); if (status === 'weak' || status === 'no_account') setStatus(null); }}
                onKeyDown={(e) => { if (e.key === 'Enter') submit(); }}
                maxLength={64}
                className={`w-full pl-3 pr-16 py-2 border rounded-md focus:outline-none focus:ring-2 focus:ring-red-500
                           ${status === 'wrong_password' || status === 'locked' || status === 'weak' ? 'border-red-400' : 'border-stone-300'}`} />
              <button type="button" onClick={() => setShowPw((v) => !v)}
                className="absolute right-1 top-1/2 -translate-y-1/2 h-8 px-2 text-xs font-medium text-stone-600 hover:text-stone-900">
                {showPw ? 'Hide' : 'Show'}
              </button>
            </div>
            {mode === 'create' && status !== 'weak' && (
              <p className="mt-1.5 text-[11.5px] text-stone-500">At least 4 characters. You'll use it to sign in on other devices.</p>
            )}
            {status === 'weak' && <p className="mt-1.5 text-sm text-red-700">Passwords need 4 to 64 characters.</p>}
            {pwPrompt && (
              <p className={`mt-1.5 text-sm ${status === 'password' ? 'text-stone-500' : 'text-red-700'}`}>
                {status === 'password' ? <><strong>{trimmed}</strong> has an account. Enter its password to play as {trimmed} on this device.</>
                  : status === 'locked' ? 'Too many tries. Wait 15 minutes and try again.'
                  : "That's not the password. Try again."}
              </p>
            )}
          </div>
        )}

        {status === 'taken_account' && (
          <div className="mt-2 text-sm text-red-700 bg-red-50 border border-red-200 rounded-md px-3 py-2">
            <strong>That username is taken.</strong> Pick a different one, or{' '}
            <button type="button" onClick={() => switchMode('signin')} className={linkBtn}>sign in</button> if it's yours.
          </div>
        )}
        {status === 'no_account' && (
          <div className="mt-2 text-sm text-stone-700 bg-stone-50 border border-stone-200 rounded-md px-3 py-2">
            <strong>{trimmed}</strong> doesn't have a password yet. If it's yours and you have its sync code,{' '}
            <button type="button" onClick={() => { setShowSync(true); setStatus(null); }} className={linkBtn}>use the sync code</button>.
          </div>
        )}
        {status === 'bad_code' && (
          <p className="mt-2 text-sm text-red-700">That sync code doesn't match {trimmed}. Check it and try again.</p>
        )}
        {status === 'taken' && (
          <div className="mt-2 text-sm text-red-700 bg-red-50 border border-red-200
                          rounded-md px-3 py-2">
            <strong>That name's taken.</strong> Pick a different one — or, if it's
            yours, paste your sync code below to claim it on this device.
          </div>
        )}
        {blocked && (
          <p className="mt-2 text-sm text-red-700">That name isn't allowed. Please choose another.</p>
        )}
        {status === 'invalid' && !blocked && (
          <p className="mt-2 text-sm text-red-700">That name can't be used. Try another.</p>
        )}
        {status === 'unavailable' && (
          <p className="mt-2 text-sm text-amber-700">
            Couldn't reach the server. Check your connection and try again.
          </p>
        )}

        {showSync && (
          <div className="mt-3">
            <label htmlFor="ne-sync" className="block text-sm font-medium text-stone-700 mb-1">
              Sync code {mode !== 'signin' && <span className="text-stone-400 font-normal">(optional)</span>}
            </label>
            <input
              id="ne-sync" type="text" value={syncCode}
              onChange={(e) => { setSyncCode(e.target.value); if (status === 'bad_code') setStatus(null); }}
              onKeyDown={(e) => { if (e.key === 'Enter') submit(); }}
              placeholder="Paste the code from your other device"
              className="w-full px-3 py-2 border border-stone-300 rounded-md text-sm
                         focus:outline-none focus:ring-2 focus:ring-red-500"
              style={{ fontFamily: '"Menlo", monospace' }}
            />
            <p className="text-xs text-stone-400 mt-1">
              Find it under “Change name” on the device you normally play on.
            </p>
          </div>
        )}

        <div className="flex gap-2 mt-4">
          {onCancel && (
            <button onClick={onCancel}
              className="flex-1 px-4 py-2 bg-stone-100 hover:bg-stone-200
                         text-stone-700 rounded-md font-medium transition-colors">
              Cancel
            </button>
          )}
          <button
            onClick={submit}
            disabled={!canSubmit}
            className="flex-1 px-4 py-2.5 bg-red-700 hover:bg-red-800 text-white
                       rounded-md font-medium
                       disabled:opacity-50 disabled:cursor-not-allowed
                       transition-colors"
          >
            {buttonLabel}
          </button>
        </div>

        {mode === 'create' && (
          <div className="mt-4 flex flex-col items-center gap-2 text-sm text-stone-600">
            <p>Already have an account?{' '}<button type="button" onClick={() => switchMode('signin')} className={linkBtn}>Sign in</button></p>
            <button type="button" onClick={() => switchMode('device')} className="text-xs text-stone-500 hover:text-stone-800 underline underline-offset-2">
              Skip for now: just play on this device
            </button>
          </div>
        )}
        {mode === 'signin' && (
          <div className="mt-4 flex flex-col items-center gap-2 text-sm text-stone-600">
            <p>New here?{' '}<button type="button" onClick={() => switchMode('device')} className={linkBtn}>Just enter your name</button></p>
            {!showSync ? (
              <button type="button" onClick={() => { setShowSync(true); setStatus(null); }} className="text-xs text-stone-500 hover:text-stone-800 underline underline-offset-2">
                No password? Use a sync code instead
              </button>
            ) : (
              <button type="button" onClick={() => { setShowSync(false); setSyncCode(''); setStatus(null); }} className="text-xs text-stone-500 hover:text-stone-800 underline underline-offset-2">
                Use a password instead
              </button>
            )}
          </div>
        )}
        {mode === 'device' && onCreate && (
          <div className="mt-4 flex flex-col items-center gap-1 text-sm text-stone-600">
            <p>Already have an account?{' '}<button type="button" onClick={() => switchMode('signin')} className={linkBtn}>Sign in</button></p>
          </div>
        )}

        {mySecret && (
          <div className="mt-5 pt-4 border-t border-stone-200">
            <div className="text-[11px] uppercase tracking-wider text-stone-500 font-semibold mb-1">
              Your sync code
            </div>
            <p className="text-xs text-stone-500 mb-2 leading-relaxed">
              This is what proves this name is yours. Paste it into another device
              to play as <strong>{initial}</strong> there. Keep it to yourself.
            </p>
            <div className="flex gap-2">
              <input
                readOnly value={mySecret}
                onFocus={(e) => e.target.select()}
                className="flex-1 min-w-0 px-2 py-1.5 bg-stone-50 border border-stone-200
                           rounded text-xs text-stone-600"
                style={{ fontFamily: '"Menlo", monospace' }}
              />
              <button onClick={copySecret}
                className="px-3 py-1.5 bg-stone-100 hover:bg-stone-200 rounded
                           text-xs font-medium text-stone-700 transition-colors flex-shrink-0">
                {copied ? 'Copied ✓' : 'Copy'}
              </button>
            </div>
          </div>
        )}

        <p className="text-xs text-stone-400 mt-3 text-center">
          Your name and times will be visible to others playing this puzzle.
        </p>
        {joining && mode === 'device' && !showSync && (
          <p className="text-xs text-stone-400 mt-1 text-center">
            Already play on another device?{' '}
            <button type="button" onClick={() => setShowSync(true)}
              className="text-red-700 underline underline-offset-2">Use your sync code</button>
          </p>
        )}
      </div>
    </div>
  );
}

// ===== Finish-screen leaderboard =====
// Short version of the day's board: podium, 4th-10th, and the player's own
// spot with the people either side of it. Small groups are listed in full.
const FINISH_TOP = 10;
const FINISH_SHOW_ALL = 15;
function FinishBoard({ results, currentName, onPlayerClick, onOpenLeaderboard, fullLabel }) {
  const entries = Object.entries(results).sort((a, b) => a[1].time - b[1].time);
  if (entries.length === 0) {
    return (
      <div className="text-center text-stone-400 text-sm italic py-3">
        No times yet — be the first!
      </div>
    );
  }
  const me = entries.findIndex(([n]) => n === currentName);
  const topEnd = entries.length <= FINISH_SHOW_ALL ? entries.length : FINISH_TOP;
  const nearFrom = Math.max(topEnd, me - 1);
  const near = me >= topEnd ? entries.slice(nearFrom, me + 2) : [];
  const row = ([n, res], i) => {
    const isMe = n === currentName;
    return (
      <button key={n} onClick={() => onPlayerClick(n)}
        className={`w-full flex items-center px-2.5 py-[3px] border-b border-stone-100 text-left text-[12.5px]
                   ${isMe ? 'bg-red-50 hover:bg-red-100' : 'hover:bg-stone-50'}`}>
        <span className="w-7 flex-shrink-0 text-stone-400 tabular-nums text-[10.5px]">{i + 1}</span>
        <span className={`flex-1 min-w-0 truncate font-semibold ${isMe ? 'text-red-800' : 'text-stone-800'}`}>
          {cleanName(n)}{isMe && <span className="text-stone-400 font-normal text-[10.5px]"> (you)</span>}
        </span>
        <span className={`flex-shrink-0 tabular-nums text-[12px] ${isMe ? 'text-red-700 font-bold' : 'text-stone-700'}`}
              style={{ fontFamily: '"Menlo", monospace' }}>{formatMmSs(res.time)}</span>
      </button>
    );
  };
  return (
    <div className="border border-stone-200 rounded-md overflow-hidden">
      <Podium currentName={currentName} onPlayerClick={onPlayerClick}
        items={entries.slice(0, 3).map(([n, res]) => ({ name: n, value: formatMmSs(res.time) }))} />
      {entries.slice(3, topEnd).map((e, k) => row(e, k + 3))}
      {near.length > 0 && (
        <>
          {nearFrom > topEnd && (
            <div className="text-center text-stone-400 text-[11px] leading-none py-1 border-b border-stone-100" aria-hidden="true">···</div>
          )}
          {near.map((e, k) => row(e, nearFrom + k))}
        </>
      )}
      {onOpenLeaderboard && (
        <button onClick={onOpenLeaderboard}
          className="w-full py-2 text-xs font-semibold text-red-700 hover:bg-stone-50">
          {fullLabel}
        </button>
      )}
    </div>
  );
}

// ===== Stat card =====
function StatCard({ label, value, sub, accent }) {
  return (
    <div className="bg-white rounded-md shadow-sm p-3 text-center">
      <div className="text-[10px] text-stone-500 uppercase tracking-wider font-semibold">{label}</div>
      <div className={`text-xl font-semibold mt-0.5 tabular-nums ${accent || 'text-stone-800'}`}
           style={{ fontFamily: typeof value === 'string' && value.includes(':') ? '"Menlo", monospace' : undefined }}>
        {value}
        {sub && <span className="text-sm text-stone-400 font-normal ml-1">{sub}</span>}
      </div>
    </div>
  );
}

// ===== Difficulty badge =====
// Shows a 1-3 filled-star rating with an optional word label ("Medium").
// When onClick is provided, renders as a button with a small info icon so it
// reads as an interactive element that explains itself when tapped.
// Three buckets: easy / medium / hard -> 1 / 2 / 3 filled stars.
const DIFFICULTY_TIERS = {
  'easy':   { stars: 1, label: 'Easy',   color: '#15803d' },
  'medium': { stars: 2, label: 'Medium', color: '#d97706' },
  'hard':   { stars: 3, label: 'Hard',   color: '#b91c1c' },
};
const DIFFICULTY_ORDER = ['easy', 'medium', 'hard'];

function DifficultyBadge({ difficulty, showLabel = false, onClick, className = '' }) {
  if (!difficulty) return null;
  const { level } = difficulty;
  const tier = DIFFICULTY_TIERS[level] || DIFFICULTY_TIERS['medium'];
  const { stars, label } = tier;
  const inner = (
    <span className={`inline-flex items-baseline gap-1 ${className}`}>
      <span aria-label={`${label} — ${stars} of 3 stars`} className="text-red-600"
            style={{ whiteSpace: 'nowrap', letterSpacing: '0.05em' }}>
        {'★'.repeat(stars)}<span className="text-stone-300">{'★'.repeat(3 - stars)}</span>
      </span>
      {showLabel && <span className="text-stone-600 font-medium">{label}</span>}
      {onClick && (
        <span className="text-stone-400 ml-0.5" aria-hidden="true"
              style={{ fontSize: '0.9em' }}>ⓘ</span>
      )}
    </span>
  );
  if (onClick) {
    return (
      <button onClick={(e) => { e.stopPropagation(); onClick(); }}
              className="hover:text-red-700 transition-colors cursor-pointer"
              title="How is difficulty scored?">
        {inner}
      </button>
    );
  }
  return inner;
}

// ===== Pause overlay (replaces cards while paused) =====
// Like the in-game header, the pause screen deliberately doesn't show elapsed
// time — that's reserved for the completion screen.
function PauseOverlay({ foundCount, targetCount, onResume }) {
  return (
    <div className="bg-white rounded-lg border-2 border-stone-200 shadow-sm
                    flex flex-col items-center justify-center text-center py-16 px-6"
         style={{ minHeight: '380px' }}>
      <div className="text-5xl mb-3">⏸</div>
      <h2 className="text-lg font-semibold text-stone-600 mb-2">Paused</h2>
      <p className="text-sm text-stone-500 mb-6">
        {foundCount} / {targetCount} sets found
      </p>
      <button onClick={onResume}
        className="px-8 py-3 bg-red-700 hover:bg-red-800 text-white
                   rounded-md font-semibold transition-colors shadow-sm text-lg">
        Resume →
      </button>
    </div>
  );
}

// ===== "Ready to play?" (brand-new players only, over the blurred board) =====
// The cards stay blurred so nobody can study the board before the clock runs.
function ReadyOverlay({ isPlayingToday, practice, activeDate, onStart, onHowTo }) {
  return (
    <div role="dialog" aria-modal="true" aria-labelledby="ready-title"
         className="bg-white rounded-xl border border-stone-200 shadow-xl w-full max-w-sm
                    flex flex-col items-center text-center py-6 px-5">
      <h2 id="ready-title" className="text-2xl font-bold text-stone-800 mb-1.5" style={{ fontFamily: '"Georgia", serif' }}>
        Ready to play?
      </h2>
      <p className="text-sm text-stone-600 mb-1">
        {practice ? `Practice replay of ${formatShortDate(activeDate)}`
          : isPlayingToday ? "Today's puzzle" : `Puzzle from ${formatShortDate(activeDate)}`}
      </p>
      <p className="text-sm text-stone-500 mb-4 max-w-xs">
        Find all 6 SETs in the 12 cards. The clock starts when you press Go.
      </p>
      <button onClick={onStart} autoFocus
        className="px-10 py-3 bg-red-700 hover:bg-red-800 text-white rounded-md font-semibold
                   transition-colors shadow-sm text-lg">
        Go
      </button>
      <p className="text-sm text-stone-600 mt-4">
        New to SET?{' '}
        <button onClick={onHowTo} className="text-red-700 font-medium underline underline-offset-2 hover:text-red-900">
          How to play
        </button>
      </p>
    </div>
  );
}

// ===== Game content (active timer + cards/overlay + sidebar) =====
// The timer runs the whole time but is hidden during play — the player only
// sees their final time on the completion screen. This reduces clock anxiety
// and keeps the focus on the puzzle itself.
function GameContent({ puzzle, targetSets, time, foundSets, selected, flash,
                       userPaused, name, isPlayingToday, practice, activeDate,
                       onToggle, onPause, onResume, onRename, onOpenScoring,
                       needsStart, onStart, onHowTo, explainMisses }) {
  const difficulty = useMemo(() => computePuzzleDifficulty(puzzle), [puzzle]);
  // Every card already used in a found SET keeps a faint outline, or a dot for
  // each SET it's in (see usedmark.jsx). Tapping a row
  // in "SETs Found" darkens that SET's outline until it's tapped again.
  const [peekKey, setPeekKey] = useState(null);
  const fresh = foundSets.length === 0;
  useEffect(() => { setPeekKey(null); }, [puzzle, fresh]);
  const usedMark = useUsedMark();
  const uses = (i) => foundSets.filter((s) => s.indices.includes(i)).length;
  const peek = foundSets.find((s) => s.key === peekKey) || null;
  const dupKey = flash === 'dup' ? [...selected].sort((a, b) => a - b).join('-') : null;
  // The reason for a wrong pick stays up until the next card is tapped.
  const [missNote, setMissNote] = useState('');
  useEffect(() => {
    if (flash === 'bad') {
      setMissNote(explainMisses && selected.length === 3 ? missReason(...selected.map((i) => puzzle.cards[i])) : '');
    } else if (selected.length > 0 || fresh) setMissNote((n) => (selected.length > 0 ? '' : n));
  }, [flash, selected, puzzle, explainMisses, fresh]);
  useEffect(() => { setMissNote(''); }, [puzzle]);
  return (
    <>
      {practice && (
        <div className="bg-amber-50 border-b border-amber-200 text-amber-800 text-[11.5px]
                        font-medium text-center py-1.5 px-3">
          🎯 Practice mode — this replay doesn't count toward your stats
        </div>
      )}
      <div className="text-center pt-3 pb-1">
        {!userPaused && !needsStart && (
          <div className="flex items-center justify-center">
            <button onClick={onPause}
              className="px-3 py-1.5 text-stone-600 hover:text-stone-900 hover:bg-stone-200
                         rounded text-sm font-medium transition-colors"
              title="Pause">
              ⏸ Pause
            </button>
          </div>
        )}
        <div className="text-xs text-stone-500 mt-1 flex items-center justify-center gap-2 flex-wrap">
          {/* Difficulty stays hidden for today's puzzle until it's solved,
              so it can't anchor expectations mid-solve. Archived puzzles
              show it up front. */}
          {difficulty && !isPlayingToday && (
            <>
              <DifficultyBadge difficulty={difficulty} showLabel
                               onClick={onOpenScoring} />
              <span className="text-stone-300">·</span>
            </>
          )}
          <span>{foundSets.length} / {targetSets} sets found</span>
          {!needsStart && (<>
          <span className="text-stone-300">·</span>
          <span>
            playing as{' '}
            <button onClick={onRename}
                    className="underline underline-offset-2 hover:text-stone-700">
              {name}
            </button>
          </span>
          </>)}
        </div>
        {!isPlayingToday && (
          <div className="text-xs text-stone-500 mt-0.5 italic">
            Archived puzzle from {formatShortDate(activeDate)}
          </div>
        )}
      </div>

      <main className="flex-1 flex flex-col lg:flex-row gap-4 p-3 max-w-6xl w-full mx-auto">
        <section className="flex-1">
          {needsStart ? (
            <div className="relative" style={{ minHeight: 340 }}>
              <div aria-hidden="true" inert="" className="pointer-events-none select-none"
                   style={{ filter: 'blur(22px)', opacity: 0.6 }}>
                <div className="grid grid-cols-4 gap-2 sm:gap-3">
                  {puzzle.cards.map((card, i) => <GameCard key={i} card={card} disabled />)}
                </div>
              </div>
              <div className="absolute inset-0 flex items-center justify-center p-2">
                <ReadyOverlay isPlayingToday={isPlayingToday} practice={practice}
                              activeDate={activeDate} onStart={onStart} onHowTo={onHowTo} />
              </div>
            </div>
          ) : userPaused ? (
            <PauseOverlay
              foundCount={foundSets.length}
              targetCount={targetSets}
              onResume={onResume}
            />
          ) : (
            <>
              <div className="grid grid-cols-4 gap-2 sm:gap-3">
                {puzzle.cards.map((card, i) => {
                  const isSel = selected.includes(i);
                  const isFlashing = isSel && flash ? flash : null;
                  return (
                    <GameCard key={i} card={card}
                              selected={isSel} flashing={isFlashing}
                              marked={peek?.indices.includes(i) ? 'strong' : usedMark === 'outline' && uses(i) > 0}
                              dots={usedMark === 'dots' ? uses(i) : 0}
                              onClick={() => onToggle(i)} />
                  );
                })}
              </div>
              <div className="h-6 text-center text-sm mt-3 font-medium">
                {(flash === 'bad' || (!flash && missNote && selected.length === 0)) && (
                  <span className="text-red-600">Not a SET{missNote && `: ${missNote}`}</span>
                )}
                {flash === 'dup' && <span className="text-amber-600">Already found</span>}
                {!flash && selected.length > 0 && (
                  <span className="text-stone-500">{selected.length} selected</span>
                )}
              </div>
            </>
          )}
        </section>

        <aside className="lg:w-72 lg:flex-shrink-0">
          <div className="text-center text-sm italic text-stone-600 mb-2"
               style={{ fontFamily: '"Georgia", serif' }}>
            <span className="font-semibold">SETs</span> Found{' '}
            <span className="text-stone-400 not-italic">({foundSets.length}/{targetSets})</span>
          </div>
          <div className="bg-white rounded-md border border-stone-300 p-2 shadow-sm">
            <div className="space-y-0.5">
              {Array.from({ length: targetSets }).map((_, row) => {
                // Hidden while paused, like the board.
                const set = userPaused ? null : foundSets[row];
                const cards = [0, 1, 2].map((col) => (
                  <MiniCard key={col} card={set ? puzzle.cards[set.indices[col]] : null} />
                ));
                if (!set) return <div key={row} className="grid grid-cols-3 gap-1.5 p-1">{cards}</div>;
                const on = set.key === peekKey;
                return (
                  <button key={row} type="button" aria-pressed={on}
                    aria-label={`SET ${row + 1}: show its cards on the board`}
                    onClick={() => setPeekKey(on ? null : set.key)}
                    style={{ touchAction: 'manipulation' }}
                    className={`grid grid-cols-3 gap-1.5 p-1 w-full rounded transition-colors
                      ${set.key === dupKey ? 'bg-amber-200' : on ? 'ring-1 ring-inset ring-[#8F7340]' : 'hover:bg-stone-100'}`}>
                    {cards}
                  </button>
                );
              })}
            </div>
          </div>
        </aside>
      </main>
    </>
  );
}

// ===== Personal history panel (completion screen) =====
// Shows how this puzzle's time compares to the player's own track record —
// a histogram of their own times with this one marked, plus a plain-language
// callout. Renders nothing below MIN_HISTORY_FOR_PANEL games: a histogram of
// three points isn't a distribution, it's noise, and would just confuse a
// new player rather than orient them.
function PersonalHistoryCard({ myResults, thisTime, thisDateKey }) {
  // Exclude this puzzle's own entry from the comparison set by date, not by
  // matching its time value — matching by value would let today's row tie
  // with itself and silently inflate "faster than X%" past 100%.
  const { totalN, otherTimes, allTimes } = useMemo(() => {
    const entries = Object.entries(myResults || {});
    const all = entries.map(([, r]) => r.time).filter((t) => typeof t === 'number');
    const other = entries
      .filter(([d]) => d !== thisDateKey)
      .map(([, r]) => r.time)
      .filter((t) => typeof t === 'number');
    return { totalN: all.length, otherTimes: other, allTimes: all };
  }, [myResults, thisDateKey]);

  const stats = useMemo(() => {
    if (totalN < MIN_HISTORY_FOR_PANEL) return null;
    const slower = otherTimes.filter((t) => t > thisTime + 0.005).length;
    const faster = otherTimes.filter((t) => t < thisTime - 0.005).length;
    const tied = otherTimes.length - slower - faster;
    // "Faster than X% of your games" — measured against every OTHER game,
    // so today doesn't count itself. Ties split credit between the two sides.
    const fasterThanPct = otherTimes.length > 0
      ? Math.round(((slower + tied / 2) / otherTimes.length) * 100)
      : 100;
    const rank = faster + Math.ceil(tied / 2) + 1; // 1 = personal best
    const hist = buildPersonalHistogram(allTimes, thisTime, 7);
    return { fasterThanPct, rank, hist };
  }, [otherTimes, allTimes, thisTime, totalN]);

  if (!stats) return null;
  const { fasterThanPct, rank, hist } = stats;
  const n = totalN;

  return (
    <div className="border-t border-stone-200 pt-4 mt-4">
      <h3 className="text-sm font-semibold text-stone-700 mb-2">
        Vs. your own history <span className="text-stone-400 font-normal">· {n} games</span>
      </h3>
      <div className="bg-stone-50 rounded-md p-3 pt-5">
        <div className="relative" style={{ height: '56px' }}>
          {!hist.flat && (
            <>
              <div className="absolute w-px bg-red-600" style={{ left: `${hist.thisPct}%`, top: 0, bottom: 0 }} />
              <div className="absolute text-[9px] font-semibold text-red-700 whitespace-nowrap"
                   style={{ left: `${hist.thisPct}%`, top: '-15px', transform: 'translateX(-50%)' }}>
                this {formatMmSs(thisTime)}
              </div>
            </>
          )}
          <div className="absolute inset-0 flex items-end gap-1">
            {hist.bins.map((count, i) => {
              const maxCount = Math.max(...hist.bins, 1);
              const heightPct = count === 0 ? 0 : Math.max(10, Math.round((count / maxCount) * 100));
              const isThisBin = i === hist.thisIdx;
              return (
                <div key={i}
                     className={`flex-1 rounded-t transition-all ${isThisBin ? 'bg-red-300' : 'bg-stone-300'}`}
                     style={{ height: `${heightPct}%` }} />
              );
            })}
          </div>
        </div>
        {!hist.flat && (
          <div className="flex justify-between text-[10px] text-stone-400 mt-1 font-mono"
               style={{ fontFamily: '"Menlo", monospace' }}>
            <span>{formatMmSs(hist.min)}</span>
            <span>{formatMmSs(hist.max)}</span>
          </div>
        )}
      </div>
      <p className="text-sm text-stone-700 mt-2">
        <span className="text-red-700 font-semibold">Faster than {fasterThanPct}%</span> of your games
        <span className="text-stone-400"> · </span>
        your <span className="font-semibold">{ordinal(rank)}-best</span> ever
      </p>
    </div>
  );
}

// ===== How you found them (completion screen) =====
// Each find beside the median player's 1st, 2nd ... 6th find on this puzzle,
// or beside the player's own usual pace when too few people have finished it.
// Closed, it is one line; open, tapping a row marks that SET on the board.
const OWN_PACE_MIN = 5;
const findSecs = (s) => (s < 99.95 ? s.toFixed(1) : formatCompact(s));
const medianGaps = (list) => {
  const gaps = list.filter((sp) => Array.isArray(sp) && sp.length === 6).map(splitsToGaps);
  return { n: gaps.length, med: [0, 1, 2, 3, 4, 5].map((i) => computeMedian(gaps.map((g) => g[i]))) };
};
function SolveBreakdown({ dateKey, name, puzzle, ownSplits }) {
  const [data, setData] = useState(null);
  const [open, setOpen] = useState(false);
  const [pick, setPick] = useState(null);
  useEffect(() => {
    let cancelled = false;
    setData(null); setOpen(false); setPick(null);
    (async () => {
      const mine = ownSplits?.length ? ownSplits : await Storage.getMySplits(dateKey, name);
      if (!Array.isArray(mine) || mine.length !== puzzle.sets.length) return;
      const day = await Storage.loadDaySplits(dateKey).catch(() => []);
      const field = medianGaps((day || []).map((r) => r.splits));
      let ref = null;
      if (field.n >= DAY_MEDIAN_MIN_SOLVES) ref = { ...field, kind: 'field' };
      else {
        const past = (await Storage.loadPlayerSplits(name)).filter((r) => r.date !== dateKey);
        const own = medianGaps(past.map((r) => r.splits));
        if (own.n >= OWN_PACE_MIN) ref = { ...own, kind: 'own' };
      }
      if (cancelled) return;
      const order = {};
      if (ref?.kind === 'field') {
        for (const { splits } of day) {
          if (!Array.isArray(splits) || splits.length !== 6) continue;
          splits.forEach((x, i) => { (order[[...x.idx].sort((a, b) => a - b).join('-')] ||= [0, 0, 0, 0, 0, 0])[i]++; });
        }
      }
      setData({ mine, gaps: splitsToGaps(mine), ref, order });
    })();
    return () => { cancelled = true; };
  }, [dateKey, name, puzzle, ownSplits]);
  if (!data) return null;
  const { mine, gaps, ref, order } = data;
  const last = gaps.length - 1;
  const diffs = gaps.map((g, i) => (ref ? g - ref.med[i] : g));
  const worst = diffs.indexOf(Math.max(...diffs));
  const nth = (i) => (i === last ? 'last' : ordinal(i + 1));
  const than = ref?.kind === 'own' ? 'your usual' : 'the median';
  const ahead = diffs.filter((d) => d < 0).length;
  const say = (i) => `Your ${nth(i)} SET took ${findSecs(gaps[i])}${gaps[i] < 99.95 ? 's' : ''}` +
    (ref ? `; ${than} is ${findSecs(ref.med[i])}${ref.med[i] < 99.95 ? 's' : ''}.` : ', your longest.');
  const line = !ref ? say(worst)
    : ahead === 6 ? `Faster than ${than} on all 6. ${say(diffs.indexOf(Math.min(...diffs)))}`
    : ahead === 0 ? say(worst)
    : `Faster than ${than} on ${ahead} of 6. ${say(worst)}`;
  const sel = pick ?? worst;
  const selKey = [...mine[sel].idx].sort((a, b) => a - b).join('-');
  const ord = order[selKey];
  const tot = ord ? ord.reduce((a, b) => a + b, 0) : 0;
  const cols = { display: 'grid', gridTemplateColumns: ref ? '14px 96px 1fr 1fr 1fr' : '14px 96px 1fr', gap: 8, alignItems: 'center' };
  return (
    <div className="border-t border-stone-200 pt-3 mb-4">
      <button type="button" aria-expanded={open} className="w-full text-left flex items-start gap-2"
        onClick={() => { if (!open) Storage.noteEventDetail('ui_click', 'breakdown_open'); setOpen(!open); }}>
        <span className="flex-1 min-w-0">
          <span className="block text-sm font-semibold text-stone-700">How you found them</span>
          <span className="block text-[13px] text-stone-600 leading-snug mt-0.5">{line}</span>
        </span>
        <span className="text-[13px] font-semibold text-red-700 flex-shrink-0">{open ? 'Close' : 'See all 6 ›'}</span>
      </button>
      {open && (
        <div className="mt-3">
          <div className="grid grid-cols-4 gap-1.5">
            {puzzle.cards.map((c, i) => (
              <GameCard key={i} card={c} disabled marked={mine[sel].idx.includes(i)} />
            ))}
          </div>
          <p className="text-[12.5px] text-stone-600 mt-2 mb-2 min-h-[18px]" aria-live="polite">
            {tot > 0 && <>{Math.round(100 * ord[0] / tot)}% of players found this one first, {Math.round(100 * ord[5] / tot)}% found it last.</>}
          </p>
          <div style={cols} className="text-[11px] text-stone-500 text-right px-1.5 pb-1">
            <span /><span className="text-left">SET</span><span>You</span>
            {ref && <><span>{ref.kind === 'own' ? 'Your usual' : 'Median'}</span><span>Gap</span></>}
          </div>
          {gaps.map((g, i) => (
            <button key={i} type="button" onClick={() => setPick(i)} aria-pressed={i === sel} style={cols}
              className={`w-full text-right text-[13px] tabular-nums px-1.5 py-1 border-t border-stone-200
                ${i === sel ? 'bg-stone-200' : 'hover:bg-stone-50'}`}>
              <span className="text-stone-500">{i + 1}</span>
              <span className="grid grid-cols-3 gap-1">
                {mine[i].idx.map((c) => <MiniCard key={c} card={puzzle.cards[c]} />)}
              </span>
              <span className="font-semibold text-stone-900">{findSecs(g)}</span>
              {ref && (
                <>
                  <span className="text-stone-600">{findSecs(ref.med[i])}</span>
                  <span className={diffs[i] > 0 ? 'text-red-700' : 'text-stone-600'}>
                    {diffs[i] > 0 ? '+' : '\u2212'}{findSecs(Math.abs(diffs[i]))}
                  </span>
                </>
              )}
            </button>
          ))}
          {ref && (
            <p className="text-[11px] text-stone-500 border-t border-stone-200 pt-2">
              {ref.kind === 'own'
                ? `Your median 1st, 2nd ... 6th find over ${ref.n} other puzzles. Too few people have played this one to compare.`
                : `Median 1st, 2nd ... 6th find of ${ref.n} players on this puzzle.`}
            </p>
          )}
        </div>
      )}
    </div>
  );
}

// ===== Share result =====
// The sendable text, Wordle-style: date, time, and one square per set
// marked by how long that find took. No name, rank, streak or difficulty,
// and nothing that gives away the cards. Speed symbols, not green/red squares:
// Wordle-trained readers took a red square to mean a wrong guess.
const SHARE_FAST_S = 15;   // under this: fast
const SHARE_MID_S = 25;    // under this: medium; otherwise slow
const SHARE_FAST = '\u26A1';       // ⚡
const SHARE_MID = '\u{1F3C3}';     // 🏃
const SHARE_SLOW = '\u{1F422}';    // 🐢
function buildShareText(dateKey, time, splits) {
  const lines = [`Daily SET \u00b7 ${formatShortDate(dateKey)}`, `\u23f1 ${formatMmSs(time)}`];
  if (splits && splits.length) {
    lines.push(splitsToGaps(splits).map((g) =>
      g < SHARE_FAST_S ? SHARE_FAST : g < SHARE_MID_S ? SHARE_MID : SHARE_SLOW).join(''));
  }
  lines.push('dailyset.net');
  return lines.join('\n');
}

// Phone: the share sheet (Messages, WhatsApp...). Otherwise: copy the text.
function ShareResultButton({ dateKey, time, name, isToday }) {
  const [splits, setSplits] = useState(null);
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    let cancelled = false;
    Storage.getMySplits(dateKey, name).then((sp) => { if (!cancelled) setSplits(sp); });
    return () => { cancelled = true; };
  }, [dateKey, name, time]);
  const share = async () => {
    const text = buildShareText(dateKey, time, splits);
    // Two tallies per tap: the tap itself, then how it ended (sent through the
    // share sheet, sheet dismissed, copied, or clipboard blocked), with the
    // device class and whether it was today's puzzle. Nothing about the player.
    const ctx = `dev=${deviceInfo().device};day=${isToday ? 'today' : 'archive'};bar=${splits && splits.length ? 1 : 0}`;
    const outcome = (how) => Storage.noteEventDetail('ui_click', `share_${how};${ctx}`);
    Storage.noteEventDetail('ui_click', 'share_result');
    if (typeof navigator !== 'undefined' && navigator.share) {
      try { await navigator.share({ text }); outcome('sent'); return; }
      catch (e) { if (e && e.name === 'AbortError') { outcome('cancelled'); return; } }
    }
    try {
      await navigator.clipboard.writeText(text);
      outcome('copied');
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch { outcome('blocked'); }
  };
  return (
    <button onClick={share}
      className="mt-4 w-full h-12 inline-flex items-center justify-center gap-2
                 bg-red-700 hover:bg-red-800 text-white rounded-md
                 text-base font-semibold transition-colors">
      {!copied && (
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"
             strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M12 3v12" /><path d="M7 8l5-5 5 5" /><path d="M5 13v6a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-6" />
        </svg>
      )}
      {copied ? 'Copied to clipboard \u2713' : 'Share'}
    </button>
  );
}

// ===== Completed content =====
function CompletedContent({ result, leaderboard, name, isPlayingToday, practice, dateKey,
                            msUntilTomorrow, puzzle, myResults, onPlayToday, onPlayerClick,
                            nextUnplayedDate, onPlayDate, onPractice,
                            onRefresh, refreshing, onRename, onOpenScoring,
                            groups = [], scope = 'all', onScopeChange, onOpenLeaderboard,
                            onCreateAccount }) {
  const difficulty = useMemo(() => computePuzzleDifficulty(puzzle), [puzzle]);
  // Group scope narrows the same day's results to that group's members.
  const group = groups.find((g) => g.id === scope) || null;
  const shown = useMemo(() => {
    if (!group) return leaderboard;
    const m = new Set(group.members.map((x) => x.toLowerCase()));
    return Object.fromEntries(Object.entries(leaderboard).filter(([n]) => m.has(n.toLowerCase())));
  }, [leaderboard, group]);
  // Rank within the shown field, derived from the same leaderboard data already
  // being fetched — no extra query, just a small header callout.
  const rankInfo = useMemo(() => {
    const entries = Object.entries(shown).sort((a, b) => a[1].time - b[1].time);
    const idx = entries.findIndex(([n]) => n === name);
    if (idx === -1 || (!group && entries.length < 2)) return null;
    return { rank: idx + 1, total: entries.length };
  }, [shown, name, group]);
  const stillToPlay = group ? Math.max(0, group.members.length - Object.keys(shown).length) : 0;
  // Everyone's median for this puzzle, from the same leaderboard rows as the
  // rank, so the two always agree. Hidden until DAY_MEDIAN_MIN_SOLVES.
  const dayMedian = useMemo(() => {
    const times = Object.values(leaderboard || {}).map((r) => Number(r?.time))
      .filter((t) => isFinite(t) && t > 0);
    return times.length >= DAY_MEDIAN_MIN_SOLVES ? { med: computeMedian(times), n: times.length } : null;
  }, [leaderboard]);
  // What to do next, right under the result where people see it.
  const stepBtn = 'flex-1 min-w-0 h-11 px-2 border border-stone-300 hover:bg-stone-50 text-stone-800 rounded-md text-[13.5px] font-semibold transition-colors';
  const nextSteps = (
    <>
      <div className={`flex gap-2 ${practice ? 'mt-4' : 'mt-2'}`}>
        <button onClick={onPractice} className={stepBtn}>{practice ? 'Practice again' : 'Replay for practice'}</button>
        {nextUnplayedDate && (
          <button onClick={() => onPlayDate(nextUnplayedDate)} className={stepBtn}>{isPlayingToday ? 'Play the archive' : 'Next archive puzzle'}</button>
        )}
      </div>
      {isPlayingToday ? (
        <p className="mt-2.5 text-xs text-stone-500">Next puzzle in {formatCountdown(msUntilTomorrow)}</p>
      ) : (
        <button onClick={onPlayToday} className="mt-2.5 text-[13px] font-semibold text-red-700 hover:text-red-900">
          Today's puzzle ›
        </button>
      )}
      {practice && isPlayingToday && (
        <button onClick={onPlayToday} className="mt-1.5 text-[13px] font-semibold text-red-700 hover:text-red-900">
          Back to today's result
        </button>
      )}
    </>
  );
  return (
    <main className="flex-1 flex items-start justify-center p-4">
      <div className="max-w-md w-full bg-white rounded-xl shadow-md p-4">
        <div className="text-center mb-4">
          <h2 className="text-xl font-bold"
              style={{ fontFamily: '"Georgia", serif' }}>
            {practice ? 'Practice complete!'
                      : isPlayingToday ? "You finished today's puzzle!"
                      : "Puzzle complete!"}
          </h2>
          <p className="text-4xl font-mono font-bold text-red-700 mt-1 tabular-nums"
             style={{ fontFamily: '"Menlo", monospace' }}>
            {formatMmSs(result.time)}
          </p>
          {dayMedian && (
            <p className="text-xs text-stone-500 mt-1 tabular-nums">
              Median <span className="font-semibold text-stone-700"
                           style={{ fontFamily: '"Menlo", monospace' }}>{formatCompact(dayMedian.med)}</span>
              {' '}· {dayMedian.n.toLocaleString()} players
            </p>
          )}
          {practice ? (
            <p className="text-xs text-amber-700 bg-amber-50 border border-amber-200
                          rounded-full inline-block px-3 py-1 mt-2">
              Replay of {formatShortDate(dateKey)} — doesn't count
            </p>
          ) : !isPlayingToday && (
            <p className="text-xs text-stone-500 mt-1">
              Archived puzzle · {formatShortDate(dateKey)}
            </p>
          )}
          {difficulty && (
            <button onClick={onOpenScoring} title="How difficulty is scored"
              className="mt-1.5 inline-flex items-center gap-1.5 text-xs text-stone-500 hover:text-stone-800">
              Difficulty <DifficultyBadge difficulty={difficulty} showLabel />
              <span className="text-red-700" aria-hidden="true">›</span>
            </button>
          )}
          {!practice && <ShareResultButton dateKey={dateKey} time={result.time} name={name} isToday={isPlayingToday} />}
          {nextSteps}
        </div>

        {/* Not on replays: a second go at a known board isn't comparable. */}
        {!practice && (
          <SolveBreakdown dateKey={dateKey} name={name} puzzle={puzzle} ownSplits={result.splits} />
        )}

        {!practice && (
        <div className="border-t border-stone-200 pt-4 mb-4">
          {groups.length > 0 && (
            <div className="flex gap-1.5 mb-2.5 overflow-x-auto pb-0.5" style={{ scrollbarWidth: 'none' }}>
              {groups.map((g) => (
                <ScopeChip key={g.id} active={group?.id === g.id} onClick={() => onScopeChange(g.id)}>
                  {g.name}
                </ScopeChip>
              ))}
              <ScopeChip active={!group} onClick={() => onScopeChange('all')}>Everyone</ScopeChip>
            </div>
          )}
          <div className="flex items-center justify-between mb-2 gap-2">
            {group ? (
              <h3 className="text-sm font-semibold text-stone-700 min-w-0">
                {rankInfo
                  ? <>{ordinal(rankInfo.rank)} of {rankInfo.total} in {group.name}</>
                  : group.name}
                {isPlayingToday && stillToPlay > 0 && (
                  <span className="text-stone-400 font-normal"> · {stillToPlay} still to play</span>
                )}
              </h3>
            ) : (
              <h3 className="text-sm font-semibold text-stone-700">
                Leaderboard
                {rankInfo && (
                  <span className="text-stone-400 font-normal">
                    {' '}· you're {ordinal(rankInfo.rank)} of {rankInfo.total}
                  </span>
                )}
              </h3>
            )}
            <button onClick={onRefresh} disabled={refreshing}
              className="text-xs text-stone-500 hover:text-stone-700 disabled:opacity-50 flex-shrink-0">
              {refreshing ? 'Refreshing…' : '↻ Refresh'}
            </button>
          </div>
          <FinishBoard results={shown} currentName={name} onPlayerClick={onPlayerClick}
            onOpenLeaderboard={onOpenLeaderboard}
            fullLabel={group ? `Full ${group.name} board ›` : `All ${Object.keys(shown).length} players ›`} />
        </div>
        )}

        {!practice && onCreateAccount && (
          <div className="mb-4 p-3 rounded-lg bg-stone-50 border border-stone-200 text-center">
            <p className="text-[13px] text-stone-600 leading-snug">
              Want to play as <strong>{cleanName(name)}</strong> on other phones or computers?
            </p>
            <button onClick={onCreateAccount}
              className="mt-2 px-4 py-1.5 bg-red-700 hover:bg-red-800 text-white rounded-md text-sm font-medium">
              Create an account
            </button>
          </div>
        )}

        <PersonalHistoryCard myResults={myResults} thisTime={result.time} thisDateKey={dateKey} />

        <div className="text-center mt-4">
          <button onClick={onRename}
            className="text-xs text-stone-400 hover:text-stone-600">
            Playing as <span className="font-medium">{name}</span> · My account
          </button>
        </div>
      </div>
    </main>
  );
}

// Finished while it was still that day's puzzle? Puzzle days are UTC days, so
// this compares UTC dates (the evening before, in the US, counts).
const solvedOnDay = (dateKey, result) =>
  !!result?.completedAt && utcDateKey(new Date(Number(result.completedAt))) <= dateKey;

// A past puzzle's level, worked out once per date (about 1ms each).
const _levels = {};
const levelOf = (dateKey) => (_levels[dateKey] ||= computePuzzleDifficulty(generateDailyPuzzle(dateKey)).level);
// The archive's difficulty filter, kept while the page stays open so it is
// still on after playing a puzzle.
let archiveLevel = 'all';

// ===== Archives content =====
// NYT-style monthly calendar. Each cell shows just the day number; the cell
// background carries completion state (solid red = solved, white card =
// unplayed past, dashed faded = future, red ring = today). Solved cells get a
// small medal in the corner when the player ranked 1st/2nd/3rd among 2+
// players that day. Tapping a cell expands a detail strip below with the
// puzzle's difficulty, the player's time (if solved), rank info, and a
// play/play-again button. Month nav arrows let users browse any prior month.
function ArchivesContent({ myResults, todayKey, currentName, initialDate,
                           onPlayDate, onPractice, onOpenScoring }) {
  const todayMonth = todayKey.substring(0, 7);  // "2026-05"
  const [viewMonth, setViewMonth] = useState((initialDate || todayKey).substring(0, 7));
  const [selectedDate, setSelectedDate] = useState(initialDate || todayKey);
  // 'all' or a level. Opening a particular day always shows everything.
  const [level, setLevelState] = useState(initialDate ? 'all' : archiveLevel);

  // Medals need this player's rank among everyone who solved each day. The
  // server returns just this player's days with rank + finisher count.
  const [myDays, setMyDays] = useState({});
  useEffect(() => {
    let cancelled = false;
    Storage.loadPlayerDays(currentName)
      .then((rows) => {
        if (cancelled) return;
        const m = {};
        for (const [date, , rank, total] of rows || []) m[date] = { rank, total };
        setMyDays(m);
      })
      .catch(() => {});
    return () => { cancelled = true; };
  }, [currentName]);

  // Median finish time per date (only dates with enough finishes).
  const [dayMedians, setDayMedians] = useState({});
  useEffect(() => {
    let cancelled = false;
    Storage.loadDayMedians()
      .then((m) => { if (!cancelled && m && typeof m === 'object') setDayMedians(m); })
      .catch(() => {});
    return () => { cancelled = true; };
  }, []);

  // === Lifetime stats (overall, not per visible month — the calendar lets
  // you browse around but your numbers stay yours) ===
  const lifetime = useMemo(() => {
    const dates = Object.keys(myResults);
    const played = dates.length;
    const times = dates.map((d) => myResults[d].time).filter((t) => t != null);
    const best = times.length ? Math.min(...times) : null;
    const playedSet = new Set(dates);
    let streak = 0;
    let cursor = todayKey;
    if (!playedSet.has(cursor)) {
      cursor = utcDateKey(new Date(dateKeyToUTC(cursor) - 86400000));
    }
    while (playedSet.has(cursor)) {
      streak++;
      cursor = utcDateKey(new Date(dateKeyToUTC(cursor) - 86400000));
    }
    return { played, best, streak };
  }, [myResults, todayKey]);

  // === Month grid generation ===
  const monthCells = useMemo(() => {
    const [y, m] = viewMonth.split('-').map(Number);
    const firstDayOfWeek = new Date(Date.UTC(y, m - 1, 1)).getUTCDay();
    const lastDay = new Date(Date.UTC(y, m, 0)).getUTCDate();
    const cells = [];
    for (let i = 0; i < firstDayOfWeek; i++) cells.push(null);
    for (let d = 1; d <= lastDay; d++) {
      const dateKey = `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
      // Today's level stays hidden until it is solved, so no filter matches it.
      const known = dateKey < todayKey || (dateKey === todayKey && !!myResults[dateKey]);
      cells.push({ day: d, dateKey, level: known ? levelOf(dateKey) : null });
    }
    return cells;
  }, [viewMonth, todayKey, myResults]);

  // === Difficulty filter ===
  const monthCount = useMemo(() => {
    const c = {};
    for (const lv of ['all', ...DIFFICULTY_ORDER]) {
      const m = monthCells.filter((x) => x?.level && (lv === 'all' || x.level === lv));
      c[lv] = { n: m.length, open: m.filter((x) => !myResults[x.dateKey]).length };
    }
    return c;
  }, [monthCells, myResults]);
  // The latest unplayed puzzle at this level before `before`.
  const findUnplayed = (lv, before) => {
    let d = before;
    for (let i = 0; i < 1000; i++) {
      d = addDaysKey(d, -1);
      if (!myResults[d] && levelOf(d) === lv) return d;
    }
    return null;
  };
  const jumpToUnplayed = (lv, before) => {
    const d = findUnplayed(lv, before);
    if (d) { setViewMonth(d.slice(0, 7)); setSelectedDate(d); }
  };
  const pickLevel = (lv) => {
    archiveLevel = lv;
    setLevelState(lv);
    Storage.noteEventDetail('ui_click', `archive_level_${lv}`);
    if (lv !== 'all' && !(selectedDate < todayKey && levelOf(selectedDate) === lv)) selectInMonth(viewMonth, lv);
  };
  // Pick a day at this level in the month: the latest unplayed, else the latest.
  const selectInMonth = (month, lv) => {
    const [y, m] = month.split('-').map(Number);
    let any = null;
    for (let d = new Date(Date.UTC(y, m, 0)).getUTCDate(); d >= 1; d--) {
      const k = `${month}-${String(d).padStart(2, '0')}`;
      if (k >= todayKey || levelOf(k) !== lv) continue;
      if (!myResults[k]) { setSelectedDate(k); return true; }
      any ||= k;
    }
    if (any) setSelectedDate(any);
    return !!any;
  };

  const monthLabel = useMemo(() => {
    const [y, m] = viewMonth.split('-').map(Number);
    return new Date(Date.UTC(y, m - 1, 1)).toLocaleDateString(undefined, {
      year: 'numeric', month: 'long', timeZone: 'UTC',
    });
  }, [viewMonth]);

  // Forward nav stops at today's month — no future months to browse.
  const canGoForward = viewMonth < todayMonth;

  const changeMonth = (delta) => {
    const [y, m] = viewMonth.split('-').map(Number);
    const next = new Date(Date.UTC(y, m - 1 + delta, 1));
    goToMonth(utcDateKey(next).substring(0, 7));
  };

  // Month picker (tap the month name): jump straight to any month instead of
  // stepping one at a time. Shows how many puzzles you solved in each month.
  const [pickerOpen, setPickerOpen] = useState(false);
  const [pickerYear, setPickerYear] = useState(Number(viewMonth.slice(0, 4)));
  const pickerRef = useRef(null);
  const solvedByMonth = useMemo(() => {
    const c = {};
    for (const d of Object.keys(myResults)) c[d.slice(0, 7)] = (c[d.slice(0, 7)] || 0) + 1;
    return c;
  }, [myResults]);
  useEffect(() => {
    if (!pickerOpen) return;
    const onDown = (e) => { if (pickerRef.current && !pickerRef.current.contains(e.target)) setPickerOpen(false); };
    const onKey = (e) => { if (e.key === 'Escape') setPickerOpen(false); };
    document.addEventListener('pointerdown', onDown);
    window.addEventListener('keydown', onKey);
    return () => { document.removeEventListener('pointerdown', onDown); window.removeEventListener('keydown', onKey); };
  }, [pickerOpen]);
  const todayYear = Number(todayMonth.slice(0, 4));

  // Swipe the calendar left/right on touch screens to change month.
  const swipeRef = useRef(null);
  const onTouchStart = (e) => { const t = e.touches[0]; swipeRef.current = { x: t.clientX, y: t.clientY }; };
  const onTouchEnd = (e) => {
    const s0 = swipeRef.current; swipeRef.current = null;
    if (!s0) return;
    const t = e.changedTouches[0];
    const dx = t.clientX - s0.x, dy = t.clientY - s0.y;
    if (Math.abs(dx) < 50 || Math.abs(dx) < Math.abs(dy) * 1.5) return;
    if (dx > 0) changeMonth(-1); else if (canGoForward) changeMonth(1);
  };

  const goToMonth = (newMonth) => {
    if (newMonth > todayMonth) return;
    setViewMonth(newMonth);
    setPickerOpen(false);
    // Auto-select a useful day in the new month so the detail strip stays
    // populated: today for the current month, otherwise the last day of that
    // month (so any solved-day medals are visible right away). With a filter
    // on, a day at that level.
    if (level !== 'all' && selectInMonth(newMonth, level)) return;
    if (newMonth === todayMonth) {
      setSelectedDate(todayKey);
    } else {
      const [ny, nm] = newMonth.split('-').map(Number);
      const last = new Date(Date.UTC(ny, nm, 0)).getUTCDate();
      setSelectedDate(`${ny}-${String(nm).padStart(2, '0')}-${String(last).padStart(2, '0')}`);
    }
  };

  // === Medal computation per date (for the current player) ===
  // Only awarded when 2+ players solved that day — no rank in a solo round.
  const medalFor = (dateKey) => {
    const d = myDays[dateKey];
    if (!d || d.total < 2) return null;
    return d.rank === 1 ? 'gold' : d.rank === 2 ? 'silver' : d.rank === 3 ? 'bronze' : null;
  };
  const playerCount = (dateKey) => myDays[dateKey]?.total || 0;

  // === Selected day info for the detail strip ===
  // Difficulty is computed only for the selected date (one generateDailyPuzzle
  // per selection, ~50ms worst case) rather than for every visible cell.
  const selectedInfo = useMemo(() => {
    if (!selectedDate) return null;
    const result = myResults[selectedDate];
    const isToday = selectedDate === todayKey;
    const isFuture = selectedDate > todayKey;
    const medal = result ? medalFor(selectedDate) : null;
    const count = playerCount(selectedDate);
    const difficulty = computePuzzleDifficulty(generateDailyPuzzle(selectedDate));
    const dm = dayMedians[selectedDate];
    const median = Array.isArray(dm) && dm[0] >= DAY_MEDIAN_MIN_SOLVES ? { n: dm[0], med: Number(dm[1]) } : null;
    return { result, isToday, isFuture, medal, count, difficulty, median };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedDate, myResults, myDays, todayKey, dayMedians]);

  const MEDAL = { gold: '🥇', silver: '🥈', bronze: '🥉' };
  const RANK_WORD = { gold: '1st', silver: '2nd', bronze: '3rd' };

  return (
    <main className="flex-1 p-3 max-w-md w-full mx-auto">
      {/* Lifetime stats */}
      <div className="bg-white rounded-md shadow-sm mb-4 p-4">
        <div className="grid grid-cols-3 gap-2 divide-x divide-stone-200">
          <div className="text-center">
            <div className="text-[10px] text-stone-500 uppercase tracking-wider font-semibold">Played</div>
            <div className="text-xl font-semibold text-stone-800 mt-0.5 tabular-nums">
              {lifetime.played}
            </div>
          </div>
          <div className="text-center">
            <div className="text-[10px] text-stone-500 uppercase tracking-wider font-semibold">Streak</div>
            <div className="text-xl font-semibold text-red-700 mt-0.5 tabular-nums">
              {lifetime.streak}<span className="text-sm text-stone-500 font-normal ml-1">
                {lifetime.streak === 1 ? 'day' : 'days'}
              </span>
            </div>
          </div>
          <div className="text-center">
            <div className="text-[10px] text-stone-500 uppercase tracking-wider font-semibold">Best</div>
            <div className="text-xl font-semibold text-stone-800 mt-0.5 tabular-nums"
                 style={{ fontFamily: '"Menlo", monospace' }}>
              {lifetime.best != null ? formatMmSs(lifetime.best) : '—'}
            </div>
          </div>
        </div>
      </div>

      {/* Month navigation */}
      <div className="flex items-center justify-between mb-3 px-1">
        <button onClick={() => changeMonth(-1)}
          aria-label="Previous month"
          className="w-9 h-9 flex items-center justify-center rounded-md
                     border border-stone-300 text-stone-600 hover:bg-stone-100
                     transition-colors text-lg leading-none">
          ‹
        </button>
        <div className="relative" ref={pickerRef}>
          <button onClick={() => { setPickerYear(Number(viewMonth.slice(0, 4))); setPickerOpen((o) => !o); }}
            aria-haspopup="dialog" aria-expanded={pickerOpen}
            className="flex items-center gap-1.5 px-3 h-9 rounded-md border border-stone-300 bg-white
                       text-base font-semibold text-stone-800 hover:bg-stone-50"
            style={{ fontFamily: '"Georgia", serif' }}>
            {monthLabel}
            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5"
                 className={`text-stone-500 transition-transform ${pickerOpen ? 'rotate-180' : ''}`}>
              <path d="M6 9l6 6 6-6" />
            </svg>
          </button>
          {pickerOpen && (
            <div role="dialog" aria-label="Choose a month"
                 className="absolute left-1/2 -translate-x-1/2 top-11 z-30 w-72 bg-white rounded-lg shadow-lg border border-stone-200 p-3">
              <div className="flex items-center justify-between mb-2">
                <button onClick={() => setPickerYear((y) => y - 1)} aria-label="Previous year"
                  className="w-8 h-8 rounded-md text-stone-600 hover:bg-stone-100 text-lg leading-none">‹</button>
                <span className="font-semibold text-stone-800" style={{ fontFamily: '"Georgia", serif' }}>{pickerYear}</span>
                <button onClick={() => setPickerYear((y) => y + 1)} disabled={pickerYear >= todayYear} aria-label="Next year"
                  className="w-8 h-8 rounded-md text-stone-600 hover:bg-stone-100 text-lg leading-none disabled:opacity-30">›</button>
              </div>
              <div className="grid grid-cols-3 gap-1.5">
                {Array.from({ length: 12 }, (_, i) => {
                  const key = `${pickerYear}-${String(i + 1).padStart(2, '0')}`;
                  const future = key > todayMonth;
                  const n = solvedByMonth[key] || 0;
                  const days = new Date(Date.UTC(pickerYear, i + 1, 0)).getUTCDate();
                  const active = key === viewMonth;
                  return (
                    <button key={key} disabled={future} onClick={() => goToMonth(key)}
                      aria-label={`${key}${n ? `, ${n} solved` : ''}`}
                      className={`rounded-md py-1.5 text-sm flex flex-col items-center leading-tight
                        ${active ? 'bg-stone-800 text-white' : 'hover:bg-stone-100 text-stone-800'}
                        ${key === todayMonth && !active ? 'ring-1 ring-red-700' : ''}
                        disabled:opacity-30 disabled:hover:bg-transparent`}>
                      <span className="font-medium">
                        {new Date(Date.UTC(2000, i, 1)).toLocaleDateString(undefined, { month: 'short', timeZone: 'UTC' })}
                      </span>
                      <span className={`text-[10.5px] tabular-nums ${n ? (active ? 'text-red-200' : 'text-red-700') : (active ? 'text-stone-300' : 'text-stone-400')}`}>
                        {future ? '\u00a0' : n ? `${n}/${days}` : '–'}
                      </span>
                    </button>
                  );
                })}
              </div>
              {viewMonth !== todayMonth && (
                <button onClick={() => goToMonth(todayMonth)}
                  className="w-full mt-2 text-xs text-red-700 font-medium hover:text-red-900">
                  Back to this month
                </button>
              )}
            </div>
          )}
        </div>
        <button onClick={() => changeMonth(1)}
          disabled={!canGoForward}
          aria-label="Next month"
          className="w-9 h-9 flex items-center justify-center rounded-md
                     border border-stone-300 text-stone-600 hover:bg-stone-100
                     disabled:opacity-30 disabled:cursor-not-allowed
                     transition-colors text-lg leading-none">
          ›
        </button>
      </div>

      {/* Difficulty filter */}
      <div role="group" aria-label="Filter by difficulty"
           className="grid grid-cols-4 bg-white border border-stone-300 rounded-md overflow-hidden mb-2">
        {['all', ...DIFFICULTY_ORDER].map((lv, i) => {
          const on = level === lv, stars = DIFFICULTY_TIERS[lv]?.stars;
          return (
            <button key={lv} type="button" aria-pressed={on} onClick={() => pickLevel(lv)}
              className={`min-h-[44px] py-1 text-[13px] font-semibold leading-tight ${i ? 'border-l border-stone-200' : ''}
                ${on ? 'bg-stone-800 text-white' : 'text-stone-800 hover:bg-stone-50'}`}>
              {stars ? DIFFICULTY_TIERS[lv].label : 'All'}
              {stars && (
                <span aria-hidden="true" className={`block text-[10px] ${on ? 'text-white' : 'text-red-600'}`}>{'★'.repeat(stars)}</span>
              )}
            </button>
          );
        })}
      </div>
      <div className="flex items-center justify-between gap-2 min-h-[28px] mb-2 px-1 text-[12px] text-stone-600 tabular-nums">
        <span aria-live="polite">
          {monthCount[level].n} {level === 'all' ? '' : `${level} `}{monthCount[level].n === 1 ? 'puzzle' : 'puzzles'}, {monthCount[level].open} not played
        </span>
        {level !== 'all' && (
          <button type="button" onClick={() => jumpToUnplayed(level, selectedDate > todayKey ? todayKey : selectedDate)}
            className="py-1.5 font-semibold text-red-700 hover:text-red-900">
            Next unplayed {level} ›
          </button>
        )}
      </div>

      {/* Weekday headers */}
      <div className="grid grid-cols-7 gap-1.5 mb-1.5 px-1">
        {['S','M','T','W','T','F','S'].map((d, i) => (
          <div key={i}
               className="text-center text-[10px] text-stone-400 uppercase font-semibold tracking-wider">
            {d}
          </div>
        ))}
      </div>

      {/* Calendar grid */}
      <div className="grid grid-cols-7 gap-1.5 px-1" onTouchStart={onTouchStart} onTouchEnd={onTouchEnd}>
        {monthCells.map((cell, idx) => {
          if (!cell) return <div key={`empty-${idx}`} className="aspect-square" />;
          const { day, dateKey, level: dayLevel } = cell;
          const off = level !== 'all' && dayLevel !== level;  // filtered out: faded, still tappable
          const result = myResults[dateKey];
          const isToday = dateKey === todayKey;
          const isFuture = dateKey > todayKey;
          const isSelected = dateKey === selectedDate;
          const solved = !!result;
          const medal = solved ? medalFor(dateKey) : null;

          const stateClass = solved
            ? 'bg-red-700 text-white border-0'
            : isFuture
              ? 'bg-transparent text-stone-400 border border-dashed border-stone-300 opacity-55'
              : 'bg-white text-stone-900 border border-stone-200';

          // Today's red ring and the selection dark ring stack via box-shadow
          // because Tailwind's ring utilities don't easily compose two rings.
          const shadows = [];
          if (isToday) shadows.push('0 0 0 2px #B91C1C');
          if (isSelected) shadows.push(isToday ? '0 0 0 4px #292524' : '0 0 0 2px #292524');
          const inlineStyle = {
            boxShadow: shadows.length ? shadows.join(', ') : undefined,
            transform: isSelected ? 'scale(1.08)' : undefined,
            zIndex: isSelected ? 1 : undefined,
            opacity: off ? 0.22 : undefined,
            touchAction: 'manipulation',
          };

          const label = `${dateKey}`
            + (solved ? ' solved' : isToday ? ' today' : isFuture ? ' future' : '')
            + (dayLevel ? ` ${dayLevel}` : '')
            + (medal ? ` ${RANK_WORD[medal]} of ${playerCount(dateKey)} players` : '');

          return (
            <button key={dateKey}
              onClick={() => setSelectedDate(dateKey)}
              aria-label={label}
              style={inlineStyle}
              className={`aspect-square rounded-md text-sm font-medium
                          flex flex-col items-center justify-center leading-none relative select-none
                          transition-transform duration-100 ${stateClass}`}>
              {day}
              {dayLevel && (
                <span aria-hidden="true" className={`text-[8px] leading-none mt-[3px] ${solved ? 'text-white' : 'text-red-600'}`}>
                  {'★'.repeat(DIFFICULTY_TIERS[dayLevel].stars)}
                </span>
              )}
              {medal && (
                <span aria-hidden="true"
                  className="absolute"
                  style={{ top: 1, right: 2, fontSize: 11, lineHeight: 1,
                           filter: 'drop-shadow(0 0 1px rgba(0,0,0,0.35))' }}>
                  {MEDAL[medal]}
                </span>
              )}
            </button>
          );
        })}
      </div>

      {/* Detail strip for the selected day */}
      {selectedInfo && (
        <ArchiveDetailStrip
          dateKey={selectedDate}
          info={selectedInfo}
          MEDAL={MEDAL}
          RANK_WORD={RANK_WORD}
          onPlay={() => onPlayDate(selectedDate)}
          onPractice={() => onPractice(selectedDate)}
          onOpenScoring={onOpenScoring}
        />
      )}

      {/* Legend */}
      <div className="flex items-center gap-3 mt-3 text-[11px] text-stone-500 flex-wrap px-1">
        <span className="flex items-center gap-1.5">
          <span className="w-3.5 h-3.5 rounded-sm bg-red-700" />
          solved
        </span>
        <span className="flex items-center gap-1.5">
          <span className="w-3.5 h-3.5 rounded-sm bg-white border border-stone-300" />
          not played
        </span>
        <span className="flex items-center gap-1.5">
          <span className="w-3.5 h-3.5 rounded-sm"
                style={{ boxShadow: 'inset 0 0 0 2px #B91C1C' }} />
          today
        </span>
        <span className="flex items-center gap-1">
          <span aria-hidden="true">🥇🥈🥉</span>
          <span>daily rank</span>
        </span>
        <span className="flex items-center gap-1">
          <span aria-hidden="true" className="text-red-600">★</span>
          <span>difficulty</span>
        </span>
      </div>

      <p className="text-[11px] text-stone-400 text-center mt-4 mb-2">
        A new puzzle drops every day at midnight UTC.
      </p>
    </main>
  );
}

// Detail strip rendered below the calendar grid, varying its layout by whether
// the selected day was solved, is today, is in the future, or is an unplayed
// past day.
function ArchiveDetailStrip({ dateKey, info, MEDAL, RANK_WORD,
                              onPlay, onPractice, onOpenScoring }) {
  const { result, isToday, isFuture, medal, count, difficulty, median } = info;
  // Today's median stays hidden until you've solved it, like its difficulty.
  const medianLine = median && (
    <div className="text-xs text-stone-500 mt-1.5 tabular-nums">
      Median <span className="font-semibold text-stone-700"
                   style={{ fontFamily: '"Menlo", monospace' }}>{formatCompact(median.med)}</span>
      {' '}· {median.n.toLocaleString()} players
    </div>
  );
  const dateLong = formatLongDate(dateKey);
  const wrap = "bg-white border border-stone-200 rounded-md mt-4 p-4 shadow-sm";

  if (isToday && !result) {
    return (
      <div className={wrap}>
        <div className="flex items-start justify-between mb-3 gap-3">
          <div className="min-w-0">
            <div className="text-[11px] uppercase tracking-wider text-red-700 font-semibold">
              Today
            </div>
            <div className="text-base font-medium mt-0.5"
                 style={{ fontFamily: '"Georgia", serif' }}>
              {dateLong}
            </div>
          </div>
          {/* No difficulty badge here: today's difficulty is hidden until
              the puzzle is solved. */}
        </div>
        <button onClick={onPlay}
          className="w-full bg-red-700 hover:bg-red-800 text-white rounded-md
                     py-2.5 text-sm font-medium transition-colors">
          Play today's puzzle →
        </button>
      </div>
    );
  }

  if (result) {
    return (
      <div className={wrap}>
        <div className="flex items-start justify-between gap-3 mb-3">
          <div className="min-w-0">
            <div className="text-base font-medium"
                 style={{ fontFamily: '"Georgia", serif' }}>
              {dateLong}
            </div>
            <div className="text-xs text-stone-500 mt-1 flex items-center gap-1.5 flex-wrap">
              <span>{solvedOnDay(dateKey, result) ? 'Solved on the day'
                : result.completedAt ? `Solved ${formatPlayedDate(utcDateKey(new Date(Number(result.completedAt))))}` : 'Solved'}</span>
              {difficulty && (
                <>
                  <span className="text-stone-300">·</span>
                  <DifficultyBadge difficulty={difficulty} onClick={onOpenScoring} />
                </>
              )}
            </div>
            {medal && (
              <div className="text-xs text-stone-700 mt-1.5 inline-flex items-center gap-1">
                <span aria-hidden="true">{MEDAL[medal]}</span>
                <span>{RANK_WORD[medal]} of {count} players</span>
              </div>
            )}
            {medianLine}
          </div>
          <div className="text-2xl font-semibold text-red-700 tabular-nums flex-shrink-0"
               style={{ fontFamily: '"Menlo", monospace' }}>
            {formatMmSs(result.time)}
          </div>
        </div>
        <button onClick={onPractice}
          className="w-full bg-transparent hover:bg-stone-50 border border-stone-300
                     text-stone-700 rounded-md py-2 text-sm font-medium
                     transition-colors">
          Play again
        </button>
        <p className="text-[10.5px] text-stone-400 text-center mt-1.5">
          Practice replay — won't affect your saved time or the leaderboard.
        </p>
      </div>
    );
  }

  if (isFuture) {
    return (
      <div className={wrap}>
        <div className="flex items-start justify-between">
          <div>
            <div className="text-base font-medium text-stone-600"
                 style={{ fontFamily: '"Georgia", serif' }}>
              {dateLong}
            </div>
            <div className="text-xs text-stone-400 mt-1">
              Drops at midnight UTC
            </div>
          </div>
          <span className="text-stone-400 text-lg" aria-hidden="true">🔒</span>
        </div>
      </div>
    );
  }

  // Unsolved past
  return (
    <div className={wrap}>
      <div className="flex items-start justify-between gap-3 mb-3">
        <div className="min-w-0">
          <div className="text-base font-medium"
               style={{ fontFamily: '"Georgia", serif' }}>
            {dateLong}
          </div>
          <div className="text-xs text-stone-500 mt-1 flex items-center gap-1.5 flex-wrap">
            <span>not played</span>
            {difficulty && (
              <>
                <span className="text-stone-300">·</span>
                <DifficultyBadge difficulty={difficulty} onClick={onOpenScoring} />
              </>
            )}
          </div>
          {medianLine}
        </div>
      </div>
      <button onClick={onPlay}
        className="w-full bg-red-700 hover:bg-red-800 text-white rounded-md
                   py-2.5 text-sm font-medium transition-colors">
        Play this puzzle →
      </button>
    </div>
  );
}

// Compact 1-3 star glyph used as a column header. Filled stars stay red so
// they read as the same rating shown on a puzzle.
function TierStars({ stars }) {
  return (
    <span style={{ whiteSpace: 'nowrap', letterSpacing: '-0.03em' }}>
      <span className="text-red-600">{'★'.repeat(stars)}</span>
      <span className="text-stone-300">{'★'.repeat(3 - stars)}</span>
    </span>
  );
}

// ===== Stats (community set-anatomy dashboard) =====
// The crux is the "anatomy of a set" analysis: every SET varies in 1-4 of its
// four attributes, and that "type" (recorded as a 4-bit mask on each found set)
// turns out to drive how fast and how early it's found. Everything here is
// computed live from the splits every player has recorded.

function pctFmt(x) { return x == null ? '—' : `${Math.round(x * 10) / 10}%`; }
function secFmt(x) { return x == null ? '—' : `${(Math.round(x * 10) / 10).toFixed(1)}s`; }

// One example set per "number of varying attributes", used purely for the
// visual in the gradient card. Cards are literal so MiniCard can render them.
const EXAMPLE_SETS = {
  1: [
    { color: 'red', shape: 'oval', shading: 'solid', number: 1 },
    { color: 'red', shape: 'oval', shading: 'solid', number: 2 },
    { color: 'red', shape: 'oval', shading: 'solid', number: 3 },
  ],
  2: [
    { color: 'green', shape: 'diamond', shading: 'solid', number: 1 },
    { color: 'green', shape: 'diamond', shading: 'striped', number: 2 },
    { color: 'green', shape: 'diamond', shading: 'open', number: 3 },
  ],
  3: [
    { color: 'red', shape: 'oval', shading: 'solid', number: 2 },
    { color: 'green', shape: 'diamond', shading: 'striped', number: 2 },
    { color: 'purple', shape: 'squiggle', shading: 'open', number: 2 },
  ],
  4: [
    { color: 'red', shape: 'oval', shading: 'solid', number: 1 },
    { color: 'green', shape: 'diamond', shading: 'striped', number: 2 },
    { color: 'purple', shape: 'squiggle', shading: 'open', number: 3 },
  ],
};

// Card-spacing card: example board slots (0-11, row-major on the 4x3 grid).
const SPACING_EXAMPLES = { 1: [1, 4, 5], 2: [0, 2, 6], 3: [0, 3, 10] };
const SPACING_LABELS = { 1: 'All touching', 2: '1 card apart', 3: '2 cards apart' };

// ===== Stats: Me =====
// The player's own numbers. Daily results only (archive replays don't count),
// medians throughout. days: player_days rows [date, time, rank, n, level];
// me: my_stats payload; field: the community stats (for "everyone" columns).
function MyStats({ days, me, field, todayKey, onOpenArchive }) {
  const m = useMemo(() => {
    const byDate = {};
    for (const [d, t, , , level] of days) byDate[d] = { t: Number(t), level };
    const dates = Object.keys(byDate).sort();
    const times = dates.map((d) => byDate[d].t);
    // Streaks: consecutive days played on the day. The current streak is
    // still alive if today isn't played yet but yesterday was.
    let best = 0, run = 0, prev = null;
    for (const d of dates) {
      run = prev && addDaysKey(prev, 1) === d ? run + 1 : 1;
      best = Math.max(best, run); prev = d;
    }
    let cur = 0;
    let c = byDate[todayKey] ? todayKey : addDaysKey(todayKey, -1);
    while (byDate[c]) { cur++; c = addDaysKey(c, -1); }
    const last30 = [];
    for (let i = 29; i >= 0; i--) { const d = addDaysKey(todayKey, -i); last30.push({ d, t: byDate[d]?.t ?? null }); }
    const l30 = last30.filter((x) => x.t != null).map((x) => x.t);
    const l30Med = medianOf(l30);
    const l30Cap = l30.length ? Math.min(Math.max(...l30), (l30Med || 0) * 3) : 1;
    const byLevel = {};
    for (const lv of DIFFICULTY_ORDER) {
      const ts = dates.filter((d) => byDate[d].level === lv).map((d) => byDate[d].t);
      byLevel[lv] = { med: medianOf(ts), n: ts.length };
    }
    // 12-week calendar, Monday-first columns ending with this week.
    const start = addDaysKey(mondayOf(todayKey), -7 * 11);
    const weeks = [];
    for (let w = 0; w < 12; w++) {
      const col = [];
      for (let i = 0; i < 7; i++) { const d = addDaysKey(start, w * 7 + i); col.push({ d, on: !!byDate[d], future: d > todayKey }); }
      weeks.push(col);
    }
    return {
      n: dates.length, since: dates[0] || null, cur, best,
      typical: medianOf(times), fastest: times.length ? Math.min(...times) : null,
      last30, l30n: l30.length, l30Med, l30Cap: l30Cap || 1, byLevel, weeks,
      calCount: weeks.flat().filter((x) => x.on).length,
    };
  }, [days, todayKey]);

  const card = "bg-white rounded-lg shadow-sm p-3 mb-3";
  const ctitle = "text-[13px] font-bold text-stone-900 mb-0.5";
  const csub = "text-[11px] text-stone-400 mb-3 leading-snug";
  const mono = { fontFamily: '"Menlo", monospace' };
  const sinceLbl = m.since ? new Date(dateKeyToUTC(m.since)).toLocaleDateString(undefined,
    { month: 'short', year: '2-digit', timeZone: 'UTC' }).replace(' ', " '") : null;

  const tiles = [
    { v: m.cur, l: 'day streak', sub: `best ${m.best}` },
    { v: m.n, l: m.n === 1 ? 'puzzle' : 'puzzles', sub: sinceLbl ? `since ${sinceLbl}` : null },
    { v: formatCompact(m.typical), l: 'typical time', sub: 'your median' },
    { v: formatCompact(m.fastest), l: 'best time', sub: m.fastest != null ? formatMmSs1(m.fastest) : null },
  ];

  const fieldGrad = {};
  for (const g of (field.gradient || [])) fieldGrad[g.nvary] = g.median;
  const myGrad = {};
  for (const g of (me?.gradient || [])) myGrad[g.nvary] = g;
  const gradRows = [1, 2, 3, 4].filter((k) => myGrad[k]?.n >= 3 && fieldGrad[k] != null);
  const gradMax = Math.max(1, ...gradRows.map((k) => Math.max(myGrad[k].median, fieldGrad[k])));
  const fieldLv = me?.field?.byLevel || {};
  const lvRows = DIFFICULTY_ORDER.filter((lv) => m.byLevel[lv].n > 0);
  const acc = me?.acc, facc = me?.field?.acc;
  const pct = (a) => (a && a.n ? Math.round((100 * a.clean) / a.n) : null);

  return (
    <>
      <div className="grid grid-cols-2 gap-2 mb-3">
        {tiles.map((x) => (
          <div key={x.l} className="bg-white rounded-lg shadow-sm px-3 py-2.5">
            <div className="text-[22px] font-extrabold text-red-800 tabular-nums leading-tight" style={mono}>{x.v}</div>
            <div className="text-[11.5px] font-semibold text-stone-700">{x.l}</div>
            {x.sub && <div className="text-[10.5px] text-stone-400">{x.sub}</div>}
          </div>
        ))}
      </div>

      <div className={card}>
        <div className={ctitle}>Last 30 days</div>
        <div className={csub}>
          {m.l30n ? <>{m.l30n} day{m.l30n === 1 ? '' : 's'} played · median {formatCompact(m.l30Med)}</> : 'No puzzles in the last 30 days.'}
        </div>
        <div className="relative flex items-end gap-[2px]" style={{ height: 84 }}>
          {m.l30Med != null && (
            <div className="absolute left-0 right-0 border-t border-dashed border-stone-400"
                 style={{ bottom: `${Math.min(100, (100 * m.l30Med) / m.l30Cap)}%` }} aria-hidden="true" />
          )}
          {m.last30.map((x) => (
            <div key={x.d} className="flex-1 h-full flex items-end"
                 title={x.t != null ? `${formatShortDate(x.d)}: ${formatMmSs1(x.t)}` : `${formatShortDate(x.d)}: not played`}>
              {x.t != null
                ? <div className="w-full rounded-t-sm bg-red-700" style={{ height: `${Math.max(4, Math.min(100, (100 * x.t) / m.l30Cap))}%` }} />
                : <div className="w-full h-[3px] rounded bg-stone-200" />}
            </div>
          ))}
        </div>
        <div className="flex justify-between text-[9.5px] text-stone-400 mt-1">
          <span>{formatShortDate(m.last30[0].d)}</span><span>taller = slower · dashed = median</span><span>today</span>
        </div>
      </div>

      <div className={card}>
        <div className={ctitle}>Days you played</div>
        <div className={csub}>Last 12 weeks · {m.calCount} of the day's puzzles solved on the day</div>
        <div className="flex gap-[3px] justify-center">
          <div className="flex flex-col gap-[3px] mr-1 text-[8.5px] text-stone-400 leading-none">
            {['M', 'T', 'W', 'T', 'F', 'S', 'S'].map((l, i) => (
              <div key={i} className="h-[17px] flex items-center">{i % 2 === 0 ? l : ''}</div>
            ))}
          </div>
          {m.weeks.map((col, w) => (
            <div key={w} className="flex flex-col gap-[3px]">
              {col.map((c) => (
                <div key={c.d} title={formatShortDate(c.d)}
                     className={`w-[17px] h-[17px] rounded-[3px]
                       ${c.future ? 'bg-transparent' : c.on ? 'bg-red-700' : 'bg-stone-100'}
                       ${c.d === todayKey ? 'ring-2 ring-stone-900 ring-offset-1' : ''}`} />
              ))}
            </div>
          ))}
        </div>
      </div>

      {gradRows.length > 0 && (
        <div className={card}>
          <div className={ctitle}>How fast you spot each kind of set</div>
          <div className={csub}>Median seconds to find a set, by how many of its four attributes vary.</div>
          {gradRows.map((k) => (
            <div key={k} className="py-2 border-t border-stone-100 first:border-t-0">
              <div className="text-[11.5px] font-bold text-stone-800 mb-1">
                {k === 4 ? 'All 4 vary' : `${k} ${k === 1 ? 'varies' : 'vary'}`}
              </div>
              {[['You', myGrad[k].median, 'bg-red-700', 'text-red-800'], ['Everyone', fieldGrad[k], 'bg-stone-300', 'text-stone-500']].map(([l, v, bg, tc]) => (
                <div key={l} className="flex items-center gap-2 mt-0.5">
                  <span className="text-[10px] text-stone-500 w-14">{l}</span>
                  <div className="flex-1 h-2.5 bg-stone-50 rounded-full overflow-hidden">
                    <div className={`h-full rounded-full ${bg}`} style={{ width: `${(100 * v) / gradMax}%` }} />
                  </div>
                  <span className={`text-[11px] font-extrabold tabular-nums w-10 text-right ${tc}`} style={mono}>{secFmt(v)}</span>
                </div>
              ))}
            </div>
          ))}
        </div>
      )}

      {lvRows.length > 0 && (
        <div className={card}>
          <div className={ctitle}>By difficulty</div>
          <div className={csub}>Median solve time on each kind of puzzle.</div>
          <div className="grid grid-cols-[1fr_auto_auto] gap-x-4 gap-y-1.5 items-baseline text-[12px]">
            <span /><span className="text-[10px] text-stone-400 font-semibold text-right">YOU</span>
            <span className="text-[10px] text-stone-400 font-semibold text-right">EVERYONE</span>
            {lvRows.map((lv) => (
              <React.Fragment key={lv}>
                <span className="text-stone-700">
                  <DifficultyBadge difficulty={{ level: lv }} showLabel />
                  <span className="text-[10px] text-stone-400 ml-1.5">{m.byLevel[lv].n}</span>
                </span>
                <span className="font-extrabold text-red-800 tabular-nums text-right" style={mono}>{formatCompact(m.byLevel[lv].med)}</span>
                <span className="font-bold text-stone-500 tabular-nums text-right" style={mono}>{formatCompact(fieldLv[lv] ?? null)}</span>
              </React.Fragment>
            ))}
          </div>
        </div>
      )}

      {acc && acc.n > 0 && facc && (
        <div className={card}>
          <div className={ctitle}>Accuracy</div>
          <div className={csub}>Puzzles finished without once picking three cards that weren't a set. Based on your {acc.n} puzzle{acc.n === 1 ? '' : 's'} with guesses recorded.</div>
          <div className="grid grid-cols-2 gap-2">
            {[['You', acc, 'text-red-800'], ['Everyone', facc, 'text-stone-500']].map(([l, a, tc]) => (
              <div key={l} className="rounded-lg bg-stone-50 border border-stone-100 py-2.5 text-center">
                <div className={`text-[20px] font-extrabold tabular-nums ${tc}`} style={mono}>{pct(a)}%</div>
                <div className="text-[10.5px] text-stone-500">{l} · no wrong guesses</div>
                <div className="text-[10px] text-stone-400 mt-0.5">median wrong guesses {Math.round(a.medBad ?? 0)}</div>
              </div>
            ))}
          </div>
        </div>
      )}

      <button onClick={onOpenArchive}
        className="w-full flex justify-between items-center h-11 px-3 mb-1 rounded-lg bg-white shadow-sm text-[13px] font-semibold text-stone-800">
        <span>Every puzzle you've played</span><span className="text-red-700">›</span>
      </button>
    </>
  );
}

// "Dec 22", with the year added for any other year ("Dec 22 '25").
function formatPlayedDate(dateKey) {
  const short = formatShortDate(dateKey);
  return dateKey.slice(0, 4) === utcDateKey().slice(0, 4) ? short : `${short} ’${dateKey.slice(2, 4)}`;
}

// ===== Stats: every puzzle you've played =====
// One dense row per daily result. Tap a heading to sort, a row to open that
// day in the archive.
function PlayedTable({ currentName, onBack, onOpenDate }) {
  const [days, setDays] = useState(undefined);
  const [sort, setSort] = useState({ by: 'date', dir: -1 });
  useEffect(() => {
    let cancelled = false;
    Storage.loadPlayerDays(currentName)
      .then((d) => { if (!cancelled) setDays(Array.isArray(d) ? d : []); })
      .catch(() => { if (!cancelled) setDays([]); });
    return () => { cancelled = true; };
  }, [currentName]);

  const rows = useMemo(() => {
    const out = (days || []).map(([date, t, rank, total, level]) => ({
      date, time: Number(t), rank, total, level: DIFFICULTY_ORDER.indexOf(level),
    }));
    const { by, dir } = sort;
    return out.sort((a, b) => {
      if (by !== 'date') {
        const d = a[by] - b[by];
        if (d) return d * dir;
        if (by === 'rank' && a.total !== b.total) return b.total - a.total;
        return a.date < b.date ? 1 : -1;
      }
      return (a.date < b.date ? -1 : 1) * dir;
    });
  }, [days, sort]);

  const FIRST = { date: -1, time: 1, rank: 1, level: -1 };
  const pick = (by) => setSort((s) => (s.by === by ? { by, dir: -s.dir } : { by, dir: FIRST[by] }));
  const mono = { fontFamily: '"Menlo", monospace' };
  const th = (by, label, align) => (
    <th scope="col" aria-sort={sort.by === by ? (sort.dir > 0 ? 'ascending' : 'descending') : 'none'}
      className="p-0 font-semibold border-b border-stone-300 bg-stone-50">
      <button onClick={() => pick(by)}
        className={`w-full h-8 px-2 text-[11px] whitespace-nowrap ${align} ${sort.by === by ? 'text-stone-900' : 'text-stone-500'}`}>
        {label}<span aria-hidden="true" className="inline-block w-2.5 text-center">{sort.by === by ? (sort.dir > 0 ? '↑' : '↓') : ''}</span>
      </button>
    </th>
  );

  return (
    <main className="flex-1 p-3 max-w-2xl w-full mx-auto">
      <button onClick={onBack} className="text-[13px] font-medium text-red-700 hover:text-red-900 h-8 -mt-1">‹ Stats</button>
      <div className="flex items-baseline justify-between mb-2">
        <h2 className="text-lg font-bold text-stone-900" style={{ fontFamily: '"Georgia", serif' }}>Every puzzle you've played</h2>
        {days && <span className="text-[12px] text-stone-500 tabular-nums">{rows.length.toLocaleString()}</span>}
      </div>
      {days === undefined ? (
        <div className="text-center text-stone-500 py-10">Loading…</div>
      ) : rows.length === 0 ? (
        <div className="text-stone-500 text-sm py-6">Puzzles you finish will be listed here.</div>
      ) : (
        <div className="bg-white border border-stone-200 rounded-md overflow-clip">
          <table className="w-full border-separate border-spacing-0 text-[13px] tabular-nums">
            <thead className="sticky top-0 z-10">
              <tr>
                {th('date', 'Date', 'text-left')}{th('time', 'Time', 'text-right')}{th('rank', 'Rank', 'text-right')}{th('level', 'Level', 'text-left')}
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.date} onClick={() => onOpenDate(r.date)}
                  className="cursor-pointer hover:bg-stone-50 [&>td]:border-b [&>td]:border-stone-100">
                  <td className="px-2 h-[30px] whitespace-nowrap">
                    <button className="text-stone-800" aria-label={`Open ${r.date} in the archive`}>
                      <span className="inline-block w-[30px] text-left text-stone-400">{shortWeekday(r.date)}</span>{formatPlayedDate(r.date)}
                    </button>
                  </td>
                  <td className="px-2 text-right font-semibold text-stone-900 pr-4" style={mono}>{formatMmSs(r.time)}</td>
                  <td className="px-2 text-right whitespace-nowrap pr-4 text-stone-800">{r.rank}<span className="text-stone-400"> / {r.total}</span></td>
                  <td className="px-2">{r.level >= 0 ? <DifficultyBadge difficulty={{ level: DIFFICULTY_ORDER[r.level] }} /> : <span className="text-stone-300">—</span>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </main>
  );
}

function StatsContent({ currentName, onOpenScoring, todayKey, view, onViewChange, onOpenArchive, onOpenSets }) {
  // All aggregation happens server-side (stats_page RPC, cached ~10 min on
  // the server); this just reshapes the result into what the cards draw.
  // Two views: Me (this player's own numbers) and Everyone (community stats
  // with the player's own marks on them).
  const [raw, setRaw] = useState(null);
  const [me, setMe] = useState(undefined);     // my_stats payload; undefined = loading
  const [days, setDays] = useState(undefined); // player_days rows
  const [showMore, setShowMore] = useState(false);
  useEffect(() => {
    let cancelled = false;
    Storage.loadStatsPage(currentName)
      .then((d) => { if (!cancelled) setRaw(d || {}); })
      .catch(() => { if (!cancelled) setRaw({}); });
    Storage.loadMyStats(currentName)
      .then((d) => { if (!cancelled) setMe(d || null); })
      .catch(() => { if (!cancelled) setMe(null); });
    Storage.loadPlayerDays(currentName)
      .then((d) => { if (!cancelled) setDays(Array.isArray(d) ? d : []); })
      .catch(() => { if (!cancelled) setDays([]); });
    return () => { cancelled = true; };
  }, [currentName]);
  // Nothing played yet: Me has nothing to show, so open on Everyone.
  const tab = view === 'everyone' || (days && days.length === 0) ? 'everyone' : 'me';

  const stats = useMemo(() => {
    if (!raw) return null;
    const pick = (obj, k) => (obj && obj[k]) || { median: null, n: 0 };

    const gradRows = raw.gradient || [];
    const gradient = [1, 2, 3, 4].map((k) => {
      const g = gradRows.find((r) => r.nvary === k);
      return g
        ? { nvary: k, median: g.median, n: g.n, pctFirst: g.pctFirst, pctLast: g.pctLast }
        : { nvary: k, median: null, n: 0, pctFirst: null, pctLast: null };
    });
    const gMax = Math.max(...gradient.map((g) => g.median || 0)) || 1;

    // Card spacing: k = widest gap between the set's cards on the 4x3 board
    // (1 = all touching incl. diagonals, 2 = one card between, 3 = two between).
    const spRows = raw.spacing || [];
    const spacing = [1, 2, 3].map((k) => {
      const r = spRows.find((x) => x.k === k);
      return r ? { k, median: r.median, n: r.n, pctFirst: r.pctFirst, pctLast: r.pctLast }
               : { k, median: null, n: 0, pctFirst: null, pctLast: null };
    });

    const shading = ['solid', 'striped', 'open'].map((k) => ({ k, ...pick(raw.shading, k) }));
    const shMax = Math.max(...shading.map((x) => x.median || 0)) || 1;

    const color = ['red', 'green', 'purple'].map((k) => ({ k, ...pick(raw.color, k) }));
    const colMedians = color.map((c) => c.median).filter((v) => v != null);
    const colorSpread = colMedians.length ? Math.max(...colMedians) - Math.min(...colMedians) : null;

    const wall = [0, 1, 2, 3, 4].map((k) => ({ k, ...pick(raw.wall, String(k)) }));
    const wallVals = wall.map((w) => w.median).filter((v) => v != null);
    const wallMax = wallVals.length ? Math.max(...wallVals) : 1;
    // Bars start a little below the smallest bucket so the band separates
    // visibly; rounded down to a clean 5s.
    const wallBase = wallVals.length ? Math.max(0, Math.floor((Math.min(...wallVals) - 3) / 5) * 5) : 0;

    const opening = [1, 2, 3, 4].map((k) => ({ k, ...pick(raw.opening, String(k)) }));
    const opVals = opening.map((o) => o.median).filter((v) => v != null);
    const opMax = opVals.length ? Math.max(...opVals) : 1;
    const opCenter = raw.opCenter ?? null;
    const opMaxDev = opVals.length && opCenter != null
      ? Math.max(...opVals.map((v) => Math.abs(v - opCenter))) : 1;

    const mine = raw.mine || {};
    return {
      totalSolves: raw.totalSolves || 0, totalSets: raw.totalSets || 0, players: raw.players || 0,
      gradient, gMax, spacing, shading, shMax, color, colorSpread,
      wall, wallMax, wallBase, opening, opMax, opCenter, opMaxDev,
      fastestSolve: raw.fastest?.t ?? null, fastestSolveHolder: raw.fastest?.name ?? null,
      fastestOpeningSet: raw.fastestOpen?.t ?? null, fastestOpenHolder: raw.fastestOpen?.name ?? null,
      myFastest: mine.fastest ?? null, myFastestOpen: mine.fastestOpen ?? null, mySolveCount: mine.n || 0,
    };
  }, [raw]);

  const toggle = (<>
    <div role="tablist" aria-label="Whose stats" className="grid grid-cols-2 gap-1 p-1 mb-3 rounded-lg bg-stone-200/70">
      {[['me', 'Me'], ['everyone', 'Everyone']].map(([k, l]) => (
        <button key={k} role="tab" aria-selected={tab === k} onClick={() => onViewChange(k)}
          className={`h-9 rounded-md text-[13px] font-semibold transition-colors
                      ${tab === k ? 'bg-white text-stone-900 shadow-sm' : 'text-stone-600 hover:text-stone-900'}`}>
          {l}
        </button>
      ))}
    </div>
    <button type="button" onClick={onOpenSets}
      className="w-full flex items-center justify-between gap-3 text-left bg-white border border-stone-200 rounded-md px-3 py-2.5 mb-3 hover:bg-stone-50">
      <span>
        <span className="block text-[13px] font-bold text-stone-900">Set database</span>
        <span className="block text-[12px] text-stone-600">All 1,080 sets, how often each comes up and which you've found</span>
      </span>
      <span aria-hidden="true" className="text-red-700 text-lg leading-none">›</span>
    </button>
  </>);

  if (tab === 'me') {
    if (days === undefined || me === undefined || !stats) {
      return <main className="flex-1 p-3 max-w-2xl w-full mx-auto">{toggle}
        <div className="text-center text-stone-500 py-10">Loading…</div></main>;
    }
    return (
      <main className="flex-1 p-3 max-w-2xl w-full mx-auto">
        {toggle}
        <MyStats days={days} me={me} field={stats} todayKey={todayKey} onOpenArchive={onOpenArchive} />
      </main>
    );
  }

  if (!stats) {
    return <main className="flex-1 p-3 max-w-2xl w-full mx-auto">{toggle}
      <div className="text-center text-stone-500 py-10">Loading…</div></main>;
  }

  const S = stats;
  const card = "bg-white rounded-lg shadow-sm p-3 mb-3";
  const ctitle = "text-[13px] font-bold text-stone-900 mb-0.5";
  const csub = "text-[11px] text-stone-400 mb-3 leading-snug";
  const myGrad = {};
  for (const g of (me?.gradient || [])) if (g.n >= 5) myGrad[g.nvary] = g.median;
  const mySpace = {};
  for (const g of (me?.spacing || [])) if (g.n >= 5) mySpace[g.k] = g.median;

  return (
    <main className="flex-1 p-3 max-w-2xl w-full mx-auto">
      {toggle}
      {/* hero */}
      <div className="grid grid-cols-3 gap-2 mb-3">
        {[[S.totalSolves.toLocaleString(), 'solves'],
          [S.totalSets >= 1000 ? `${(S.totalSets / 1000).toFixed(1)}k` : S.totalSets, 'sets found'],
          [S.players, 'players']].map(([v, l]) => (
          <div key={l} className="bg-white rounded-lg shadow-sm py-2.5 text-center">
            <div className="text-lg font-extrabold text-red-800 tabular-nums"
                 style={{ fontFamily: '"Menlo", monospace' }}>{v}</div>
            <div className="text-[9px] uppercase tracking-wide text-stone-400 font-bold mt-0.5">{l}</div>
          </div>
        ))}
      </div>

      {me?.standing && me.median != null && me.n >= 5 && (
        <div className={card}>
          <div className={ctitle}>Where you stand</div>
          <div className="text-[12.5px] text-stone-700 leading-snug mt-1">
            Your typical time, <b className="tabular-nums">{formatCompact(me.median)}</b>, is faster than{' '}
            <b>{me.standing.faster}%</b> of the {me.standing.of.toLocaleString()} players with 5+ puzzles.
          </div>
          <div className="relative h-2 rounded-full mt-3 mb-1"
               style={{ background: 'linear-gradient(90deg,#e7e5e4,#b91c1c)' }}>
            <div className="absolute -top-1 w-1 h-4 rounded bg-stone-900"
                 style={{ left: `calc(${Math.min(100, Math.max(0, me.standing.faster))}% - 2px)` }} />
          </div>
          <div className="flex justify-between text-[9.5px] text-stone-400">
            <span>slower</span><span>faster</span>
          </div>
        </div>
      )}

      {/* section header */}
      <div className="text-center mb-2.5 px-1">
        <div className="text-lg font-extrabold" style={{ fontFamily: '"Georgia", serif' }}>
          The anatomy of a set
        </div>
        <div className="text-[11px] text-stone-500 mt-1 leading-snug">
          Every set varies in 1 to 4 of its four attributes: color, shape, shading and number.
        </div>
      </div>

      {/* CARD A — gradient */}
      <div className={card}>
        <div className={ctitle}>Find time by set type</div>
        <div className={csub}>Median seconds to find each type of set, and how often it is the first or last set found in a puzzle.</div>
        {S.gradient.map((g) => (
          <div key={g.nvary} className="flex items-center gap-2.5 py-2 border-t border-stone-100 first:border-t-0">
            <div className="flex gap-0.5 flex-shrink-0" style={{ width: 78 }}>
              {EXAMPLE_SETS[g.nvary].map((c, i) => (
                <div key={i} style={{ width: 24 }}><MiniCard card={c} /></div>
              ))}
            </div>
            <div className="flex-1 min-w-0">
              <div className="text-[11.5px] font-bold text-stone-800">
                Varies in {g.nvary} attribute{g.nvary > 1 ? 's' : ''}
              </div>
              <div className="flex items-center gap-1.5 mt-1">
                <div className="relative flex-1 h-2 bg-stone-100 rounded-full">
                  <div className="h-full rounded-full"
                       style={{ width: `${(100 * (g.median || 0)) / S.gMax}%`,
                                background: 'linear-gradient(90deg,#e6a8a3,#b91c1c)' }} />
                  {myGrad[g.nvary] != null && (
                    <div className="absolute -top-1 w-[3px] h-4 rounded bg-stone-900" title="You"
                         style={{ left: `calc(${Math.min(100, (100 * myGrad[g.nvary]) / S.gMax)}% - 1.5px)` }} />
                  )}
                </div>
                <span className="text-[11.5px] font-extrabold text-red-800 tabular-nums w-9 text-right"
                      style={{ fontFamily: '"Menlo", monospace' }}>{secFmt(g.median)}</span>
              </div>
              <div className="text-[9.5px] text-stone-400 mt-1">
                found <b className="text-stone-600">first</b> {pctFmt(g.pctFirst)} · <b className="text-stone-600">last</b> {pctFmt(g.pctLast)}
                {myGrad[g.nvary] != null && <> · <b className="text-stone-900">you {secFmt(myGrad[g.nvary])}</b></>}
              </div>
            </div>
          </div>
        ))}
      </div>

      {/* CARD — card spacing (same scale as set type so the two compare) */}
      {S.spacing.some((r) => r.median != null) && (
      <div className={card}>
        <div className={ctitle}>Find time by card spacing</div>
        <div className={csub}>Median seconds to find a set, by the gap between its two farthest cards. Diagonal neighbors count as touching.</div>
        {S.spacing.map((r) => (
          <div key={r.k} className="flex items-center gap-2.5 py-2 border-t border-stone-100 first:border-t-0">
            <div className="grid grid-cols-4 gap-0.5 flex-shrink-0" style={{ width: 78 }} aria-hidden="true">
              {Array.from({ length: 12 }).map((_, i) => (
                <div key={i} className={`rounded-sm ${SPACING_EXAMPLES[r.k].includes(i) ? 'bg-red-700' : 'bg-white border border-stone-300'}`}
                     style={{ height: 13 }} />
              ))}
            </div>
            <div className="flex-1 min-w-0">
              <div className="text-[11.5px] font-bold text-stone-800">{SPACING_LABELS[r.k]}</div>
              <div className="flex items-center gap-1.5 mt-1">
                <div className="relative flex-1 h-2 bg-stone-100 rounded-full">
                  <div className="h-full rounded-full"
                       style={{ width: `${Math.min(100, (100 * (r.median || 0)) / S.gMax)}%`,
                                background: 'linear-gradient(90deg,#e6a8a3,#b91c1c)' }} />
                  {mySpace[r.k] != null && (
                    <div className="absolute -top-1 w-[3px] h-4 rounded bg-stone-900" title="You"
                         style={{ left: `calc(${Math.min(100, (100 * mySpace[r.k]) / S.gMax)}% - 1.5px)` }} />
                  )}
                </div>
                <span className="text-[11.5px] font-extrabold text-red-800 tabular-nums w-9 text-right"
                      style={{ fontFamily: '"Menlo", monospace' }}>{secFmt(r.median)}</span>
              </div>
              <div className="text-[9.5px] text-stone-400 mt-1">
                found <b className="text-stone-600">first</b> {pctFmt(r.pctFirst)} · <b className="text-stone-600">last</b> {pctFmt(r.pctLast)}
                {mySpace[r.k] != null && <> · <b className="text-stone-900">you {secFmt(mySpace[r.k])}</b></>}
              </div>
            </div>
          </div>
        ))}
      </div>
      )}

      <button onClick={() => setShowMore((v) => !v)} aria-expanded={showMore}
        className="w-full flex justify-between items-center h-11 px-3 mb-3 rounded-lg bg-white shadow-sm text-[13px] font-semibold text-stone-800">
        <span>More on how sets are found</span>
        <span className="text-red-700">{showMore ? '−' : '›'}</span>
      </button>
      {showMore && (<>
      {/* CARD B — shading */}
      <div className={card}>
        <div className={ctitle}>Find time by shading</div>
        <div className={csub}>Median seconds to find a set whose three cards all share the same shading.</div>
        {S.shading.map((s) => {
          const label = s.k[0].toUpperCase() + s.k.slice(1);
          const col = s.k === 'solid' ? '#b91c1c' : s.k === 'striped' ? '#c9433c' : '#e07a72';
          return (
            <div key={s.k} className="flex items-center gap-2.5 py-2 border-t border-stone-100 first:border-t-0">
              <div style={{ width: 22 }}><MiniCard card={{ color: 'red', shape: 'oval', shading: s.k, number: 1 }} /></div>
              <div className="text-[11.5px] font-bold text-stone-800" style={{ width: 58 }}>All {label.toLowerCase()}</div>
              <div className="flex-1 h-3.5 bg-stone-100 rounded overflow-hidden">
                <div className="h-full rounded" style={{ width: `${(100 * (s.median || 0)) / S.shMax}%`, background: col }} />
              </div>
              <span className="text-[11px] font-extrabold text-stone-700 tabular-nums w-10 text-right"
                    style={{ fontFamily: '"Menlo", monospace' }}>{secFmt(s.median)}</span>
            </div>
          );
        })}
      </div>

      {/* CARD — color null result */}
      <div className={card}>
        <div className={ctitle}>Find time by color</div>
        <div className={csub}>Median seconds to find a set whose three cards all share the same color.</div>
        <div className="flex items-stretch gap-2">
          {S.color.map((c) => (
            <div key={c.k} className="flex-1 text-center rounded-lg py-2.5"
                 style={{ background: '#faf7f5', border: '1px solid #f0e8e2' }}>
              <div className="mx-auto mb-1.5" style={{ width: 20 }}>
                <MiniCard card={{ color: c.k, shape: 'oval', shading: 'solid', number: 1 }} />
              </div>
              <div className="text-[13px] font-extrabold tabular-nums" style={{ fontFamily: '"Menlo", monospace', color: COLORS[c.k] }}>
                {secFmt(c.median)}
              </div>
              <div className="text-[9px] uppercase tracking-wide text-stone-400 font-bold mt-0.5">{c.k}</div>
            </div>
          ))}
        </div>
      </div>

      {/* CARD C — all-different wall (bars scaled from a baseline so the band separates) */}
      <div className={card}>
        <div className={ctitle}>Solve time by all-different sets</div>
        <div className={csub}>Median puzzle solve time, grouped by how many of the puzzle's sets vary in all 4 attributes.</div>
        <div className="flex items-end gap-2.5" style={{ height: 130, paddingTop: 18 }}>
          {S.wall.map((w) => {
            const span = Math.max(1, S.wallMax - S.wallBase);
            const h = w.median == null ? 0 : Math.max(4, (100 * (w.median - S.wallBase)) / span);
            return (
              <div key={w.k} className="flex-1 flex flex-col items-center justify-end h-full">
                <div className="text-[10.5px] font-extrabold text-stone-800 tabular-nums mb-1"
                     style={{ fontFamily: '"Menlo", monospace' }}>{w.median == null ? '—' : formatCompact(w.median)}</div>
                <div className="w-full rounded-t"
                     style={{ height: `${h}%`, minHeight: 3,
                              background: w.k >= 4 ? 'linear-gradient(180deg,#c9433c,#7f1d1d)' : 'linear-gradient(180deg,#e6a8a3,#b91c1c)' }} />
                <div className="text-[10px] text-stone-400 font-semibold mt-1.5">{w.k}</div>
              </div>
            );
          })}
        </div>
        <div className="text-[10px] text-stone-400 text-center mt-1.5">
          ↑ heights scaled from {formatCompact(S.wallBase)} · number of all-different sets in the puzzle →
        </div>
        <div className="mt-3 pt-2.5 border-t border-stone-100 text-[11px]">
          <button onClick={onOpenScoring} className="text-red-700 underline underline-offset-2">How difficulty is scored →</button>
        </div>
      </div>

      {/* CARD D — opening tell (diverging from the overall median) */}
      <div className={card}>
        <div className={ctitle}>Solve time by the first set found</div>
        <div className={csub}>
          Solves are grouped by which type of set the player happened to find first. Each bar is that group's
          median total solve time, as a difference from the overall median of{' '}
          {S.opCenter == null ? '—' : formatCompact(S.opCenter)}.
        </div>
        <div className="pt-1">
          {S.opening.map((o) => {
            const dev = (o.median == null || S.opCenter == null) ? 0 : o.median - S.opCenter;
            const w = S.opMaxDev ? (44 * Math.abs(dev)) / S.opMaxDev : 0;  // up to ~44% each side
            const slower = dev > 0;
            const label = null;   // no difficulty wording here: this chart measures
                                  // total solve time, not how hard a set is to spot.
            return (
              <div key={o.k} className="flex items-center gap-2.5 py-2 border-t border-stone-100 first:border-t-0">
                <div className="flex-shrink-0" style={{ width: 62 }}>
                  <div className="text-[10.5px] font-bold text-stone-700 leading-tight">{o.k}-attr</div>
                  {label && <div className="text-[9px] text-stone-400">{label}</div>}
                </div>
                <div className="relative flex-1" style={{ height: 20 }}>
                  <div className="absolute bg-stone-300" style={{ left: '50%', top: -3, bottom: -3, width: 1.5 }} />
                  {o.median != null && (
                    slower
                      ? <div className="absolute rounded" style={{ left: '50%', top: 3, height: 14, width: `${w}%`, background: '#dc9b4a' }} />
                      : <div className="absolute rounded" style={{ right: '50%', top: 3, height: 14, width: `${w}%`, background: '#1d4ed8' }} />
                  )}
                </div>
                <div className={`text-[11px] font-extrabold tabular-nums flex-shrink-0 text-right ${slower ? 'text-amber-700' : 'text-blue-700'}`}
                     style={{ fontFamily: '"Menlo", monospace', width: 46 }}>
                  {o.median == null ? '—' : `${dev >= 0 ? '+' : '−'}${Math.abs(Math.round(dev))}s`}
                </div>
              </div>
            );
          })}
        </div>
        <div className="flex justify-between text-[9.5px] text-stone-400 mt-2 px-0.5">
          <span className="text-blue-600 font-semibold">← faster than typical</span>
          <span className="text-amber-600 font-semibold">slower →</span>
        </div>
      </div>

      </>)}

      {/* records + personal best */}
      <div className={card}>
        <div className="text-[10px] uppercase tracking-wider text-stone-400 font-bold mb-0.5">
          The record books
        </div>
        <div className={csub}>Community record, who holds it, and your own best.</div>
        {(() => {
          const iHoldSolve = S.fastestSolveHolder === currentName;
          const iHoldOpen = S.fastestOpenHolder === currentName;
          const rows = [
            {
              ic: '⚡', label: 'Fastest solve ever',
              holder: S.fastestSolveHolder,
              rec: S.fastestSolve == null ? '—' : formatCompact(S.fastestSolve),
              iHold: iHoldSolve,
              mine: (!iHoldSolve && S.myFastest != null) ? `you ${formatCompact(S.myFastest)}` : null,
            },
            {
              ic: '🎯', label: 'Fastest opening set',
              holder: S.fastestOpenHolder,
              rec: S.fastestOpeningSet == null ? '—' : secFmt(S.fastestOpeningSet),
              iHold: iHoldOpen,
              mine: (!iHoldOpen && S.myFastestOpen != null) ? `you ${secFmt(S.myFastestOpen)}` : null,
            },
            {
              ic: '🏅', label: 'Your personal best',
              holder: null,
              rec: S.myFastest == null ? '—' : formatCompact(S.myFastest),
              iHold: false,
              mine: S.mySolveCount ? `across ${S.mySolveCount} solves` : null,
              mineMuted: true,
            },
          ];
          return rows.map((r) => (
            <div key={r.label} className="flex items-center gap-2.5 py-2 border-t border-stone-100 first:border-t-0">
              <span className="text-base w-5 text-center flex-shrink-0">{r.ic}</span>
              <span className="flex-1 min-w-0">
                <span className="block text-[11.5px] text-stone-700 font-semibold leading-tight">{r.label}</span>
                {r.holder && (
                  <span className={`block text-[10px] leading-tight mt-0.5 ${r.iHold ? 'text-blue-700 font-semibold' : 'text-stone-400'}`}>
                    {cleanName(r.holder)}{r.iHold ? ' (you)' : ''}
                  </span>
                )}
              </span>
              <span className="text-right flex-shrink-0">
                <span className="block text-[13px] font-extrabold text-red-800 tabular-nums leading-tight"
                      style={{ fontFamily: '"Menlo", monospace' }}>{r.rec}</span>
                {r.mine && (
                  <span className={`block text-[9.5px] font-bold tabular-nums leading-tight
                                   ${r.mineMuted ? 'text-stone-400' : 'text-blue-700'}`}
                        style={{ fontFamily: r.mineMuted ? undefined : '"Menlo", monospace' }}>{r.mine}</span>
                )}
              </span>
            </div>
          ));
        })()}
      </div>

      <p className="text-center text-[10px] text-stone-400 mt-1">
        Live from every finished puzzle · set types decoded from tap history
      </p>
    </main>
  );
}

// ===== Set database =====
// All 1,080 possible SETs: how often each has come up in a daily puzzle, when
// this player found it, and where in the solve people tend to find it. Boards
// come from the puzzle generator (about 1ms each), so the counts are always
// current and need no query. Finds for one SET are read when its page opens.
// Today's puzzle is left out until this player has solved it.
const SETDB_FIRST_DAY = '2026-05-18';  // the first daily puzzle
const SETDB_COLORS = ['red', 'green', 'purple'];
const SETDB_ATTRS = ['color', 'shape', 'shading', 'number'];
const SETDB_POW = [27, 9, 3, 1];
const setCardId = (c) => SETDB_COLORS.indexOf(c.color) * 27 + SHAPES.indexOf(c.shape) * 9
  + SHADINGS.indexOf(c.shading) * 3 + c.number - 1;
const setCardOf = (id) => ({ color: SETDB_COLORS[Math.floor(id / 27)], shape: SHAPES[Math.floor(id / 9) % 3],
  shading: SHADINGS[Math.floor(id / 3) % 3], number: id % 3 + 1 });
const setDigit = (id, m) => Math.floor(id / m) % 3;
const setThird = (a, b) => SETDB_POW.reduce((n, m) => n + ((6 - setDigit(a, m) - setDigit(b, m)) % 3) * m, 0);
const setKeyOf = (ids) => [...ids].sort((x, y) => x - y).join('-');
const setCardName = (id) => { const c = setCardOf(id); return `${c.number} ${c.shading} ${c.color} ${c.shape}`; };
const setSetName = (ids) => ids.map(setCardName).join(', ');

const SETDB_ALL = (() => {
  const out = [];
  for (let a = 0; a < 81; a++) for (let b = a + 1; b < 81; b++) {
    const c = setThird(a, b);
    if (c > b) {
      const diffs = SETDB_ATTRS.filter((_, i) => setDigit(a, SETDB_POW[i]) !== setDigit(b, SETDB_POW[i]));
      out.push({ key: `${a}-${b}-${c}`, ids: [a, b, c], k: diffs.length, diffs });
    }
  }
  return out;
})();

// { set key: [{ date, idx }] }, newest first. idx = where its cards sat on the board.
const _setDays = {};
function setAppearances(lastDay) {
  const out = {};
  for (let d = lastDay; d >= SETDB_FIRST_DAY; d = addDaysKey(d, -1)) {
    _setDays[d] ||= (() => {
      const p = generateDailyPuzzle(d);
      return p.sets.map((s) => ({ key: setKeyOf(s.map((i) => setCardId(p.cards[i]))), idx: s.join('-') }));
    })();
    for (const { key, idx } of _setDays[d]) (out[key] ||= []).push({ date: d, idx });
  }
  return out;
}

// Share of finds made 1st, 2nd ... 6th, for SETs with 1-4 attributes changing
// (all daily puzzles, May 18 - Dec 21, 2026). The comparison line on a SET's page.
const SETDB_TYPE_ORDER = {
  1: [6236, 3398, 1904, 1298, 957, 869], 2: [9204, 8601, 7361, 6014, 5280, 5033],
  3: [6542, 8598, 9519, 9911, 9922, 9941], 4: [1386, 2771, 4584, 6145, 7209, 7525],
};
const SETDB_MIN_FINDS = 20;
const SETDB_TINT = ['#dedbd8', '#fde9a9', '#fbcb4a', '#e08a0b', '#8f4a04'];
const SETDB_CARD_TINT = ['#ffffff', '#fef3c7', '#fcdf82', '#f9c33a', '#ef9f14'];
const SETDB_SECTIONS = [null, ['One thing changes', 4, 9], ['Two things change', 2, 18],
  ['Three things change', 2, 18], ['Everything changes', 1, 36]];
const seenText = (n) => (n === 0 ? 'Never seen' : `Seen ${n}×`);
const seenTitle = (n) => (n === 0 ? 'Never in a daily puzzle' : n === 1 ? 'Seen once' : `Seen ${n} times`);
const groupName = (diffs) => {
  if (diffs.length === 4) return 'All four';
  if (diffs.length === 3) return `Same ${SETDB_ATTRS.find((a) => !diffs.includes(a))}`;
  const s = diffs.join(' + ');
  return s[0].toUpperCase() + s.slice(1);
};

function SetTile({ s, onOpen }) {
  return (
    <button type="button" onClick={() => onOpen(s.key)}
      aria-label={`${setSetName(s.ids)}. ${seenText(s.days.length)}${s.found ? '' : ', not found yet'}`}
      className="min-w-0 bg-white border border-stone-200 rounded-md px-[5px] pt-1.5 pb-1 text-center hover:border-stone-400">
      <span className="grid grid-cols-3 gap-[3px]" style={s.found ? undefined : { opacity: 0.28, filter: 'grayscale(1)' }}>
        {s.ids.map((id) => <MiniCard key={id} card={setCardOf(id)} />)}
      </span>
      <span className="block text-[11px] text-stone-600 mt-1 tabular-nums">{seenText(s.days.length)}</span>
    </button>
  );
}

function SetTint({ label, items }) {
  return (
    <div className="flex items-center flex-wrap gap-x-2.5 gap-y-1 text-[12px] text-stone-600 tabular-nums">
      <span>{label}</span>
      {items.map(([bg, l]) => (
        <span key={l} className="inline-flex items-center gap-1">
          <span className="w-3 h-3 border border-stone-300" style={{ background: bg }} />{l}
        </span>
      ))}
    </div>
  );
}

function SetList({ sets, view, setView, onOpen }) {
  const { type, show, sort, n } = view;
  const list = useMemo(() => {
    const lastFound = (s) => s.found ? s.days.find((d) => d.solved).date : '';
    return sets
      .filter((s) => (!type || s.k === type)
        && (show === 'all' || (show === 'mine' && s.found) || (show === 'missing' && !s.found)
          || (show === 'never' && !s.days.length)))
      .sort((x, y) => sort === 'recent' ? (lastFound(y) > lastFound(x) ? 1 : lastFound(y) < lastFound(x) ? -1 : 0)
        : (sort === 'most' ? 1 : -1) * (y.days.length - x.days.length));
  }, [sets, type, show, sort]);
  const select = 'flex-1 min-w-0 h-11 px-2 text-[14px] border border-stone-300 rounded-md bg-white text-stone-900';
  return (
    <>
      <div className="text-[12px] text-stone-600 mb-1.5">How many attributes change</div>
      <div className="grid grid-cols-5 bg-white border border-stone-300 rounded-md overflow-hidden">
        {[0, 1, 2, 3, 4].map((k) => {
          const g = k ? sets.filter((s) => s.k === k) : sets;
          const on = type === k;
          return (
            <button key={k} type="button" aria-pressed={on} onClick={() => setView({ type: k, n: 60 })}
              className={`min-h-[48px] py-1.5 tabular-nums ${k ? 'border-l border-stone-200' : ''}
                ${on ? 'bg-red-700 text-white' : 'text-stone-900 hover:bg-stone-50'}`}>
              <span className="block text-[14px] font-bold">{k || 'All'}</span>
              <span className="block text-[11px]">{k ? `${g.filter((s) => s.found).length}/${g.length}` : 'sets'}</span>
            </button>
          );
        })}
      </div>
      <div className="flex gap-2 my-2.5">
        <select aria-label="Which sets" value={show} onChange={(e) => setView({ show: e.target.value, n: 60 })} className={select}>
          <option value="all">All sets</option><option value="mine">Ones I've found</option>
          <option value="missing">Ones I'm missing</option><option value="never">Never in a daily</option>
        </select>
        <select aria-label="Sort" value={sort} onChange={(e) => setView({ sort: e.target.value, n: 60 })} className={select}>
          <option value="most">Most seen</option><option value="least">Least seen</option>
          <option value="recent">Found most recently</option>
        </select>
      </div>
      <div className="flex justify-between text-[12px] text-stone-600 mb-2 tabular-nums">
        <span>{list.length.toLocaleString()} {list.length === 1 ? 'set' : 'sets'}</span><span>Faded = not found yet</span>
      </div>
      <div className="grid grid-cols-3 gap-1.5">
        {list.slice(0, n).map((s) => <SetTile key={s.key} s={s} onOpen={onOpen} />)}
      </div>
      {list.length > n && (
        <button type="button" onClick={() => setView({ n: n + 60 })}
          className="w-full h-11 mt-2.5 border border-stone-300 rounded-md bg-white text-[13px] font-semibold text-stone-900 hover:bg-stone-50">
          Show more
        </button>
      )}
    </>
  );
}

function SetGroups({ sets, view, setView, onOpen }) {
  const groups = useMemo(() => {
    const m = {};
    for (const s of sets) (m[s.diffs.join('+')] ||= { key: s.diffs.join('+'), diffs: s.diffs, sets: [] }).sets.push(s);
    for (const g of Object.values(m)) g.sets.sort((x, y) => y.days.length - x.days.length || y.found - x.found);
    return Object.values(m);
  }, [sets]);
  const seen = view.mode === 'seen';
  const cur = groups.find((g) => g.key === view.group);
  if (cur) {
    return (
      <>
        <button type="button" onClick={() => setView({ group: '' })}
          className="block h-11 -mt-2 text-[13px] font-medium text-red-700 hover:text-red-900">‹ All groups</button>
        <h3 className="text-[16px] font-bold text-stone-900">{groupName(cur.diffs)}</h3>
        <div className="text-[13px] text-stone-600 mt-0.5 mb-2.5 tabular-nums">
          {cur.sets.filter((s) => s.days.length).length} of {cur.sets.length} seen, {cur.sets.filter((s) => s.found).length} found by you
        </div>
        <div className="grid grid-cols-3 gap-1.5">
          {cur.sets.map((s) => <SetTile key={s.key} s={s} onOpen={onOpen} />)}
        </div>
      </>
    );
  }
  return (
    <>
      <div className="flex items-center justify-between mb-2">
        <div className="text-[13px] text-stone-600">Each square is one set</div>
        <div role="group" aria-label="Color squares by" className="flex border border-stone-300 rounded-md overflow-hidden bg-white">
          {[['seen', 'Times seen'], ['mine', 'Found by you']].map(([k, l]) => (
            <button key={k} type="button" aria-pressed={view.mode === k} onClick={() => setView({ mode: k })}
              className={`h-11 px-3 text-[13px] font-semibold ${view.mode === k ? 'bg-stone-900 text-white' : 'text-stone-900'}`}>{l}</button>
          ))}
        </div>
      </div>
      {seen ? <SetTint label="Times seen" items={SETDB_TINT.map((bg, i) => [bg, ['0', '1', '2', '3', '4+'][i]])} />
        : <SetTint label="Found" items={[[SETDB_TINT[0], 'Not yet'], ['#b91c1c', 'Yes']]} />}
      {[1, 2, 3, 4].map((k) => {
        const [title, cols, cells] = SETDB_SECTIONS[k];
        return (
          <section key={k}>
            <h3 className="text-[13px] font-bold text-stone-900 mt-3.5 mb-1.5">{title}</h3>
            <div className="grid gap-2.5" style={{ gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))` }}>
              {groups.filter((g) => g.diffs.length === k).map((g) => {
                const order = seen ? g.sets : [...g.sets].sort((x, y) => y.found - x.found);
                const hits = g.sets.filter((s) => (seen ? s.days.length : s.found)).length;
                return (
                  <button key={g.key} type="button" onClick={() => setView({ group: g.key })}
                    aria-label={`${groupName(g.diffs)}: ${hits} of ${g.sets.length} ${seen ? 'seen' : 'found by you'}`}
                    className="min-w-0 min-h-[44px] text-left text-stone-900">
                    <span className="flex justify-between gap-1 text-[12px] mb-1 whitespace-nowrap tabular-nums">
                      <span>{groupName(g.diffs)}</span><span className="text-stone-600">{hits}/{g.sets.length}</span>
                    </span>
                    <span className="grid gap-px" style={{ gridTemplateColumns: `repeat(${cells}, minmax(0, 1fr))` }}>
                      {order.map((s) => (
                        <span key={s.key} className="h-2"
                          style={{ background: seen ? SETDB_TINT[Math.min(4, s.days.length)] : s.found ? '#b91c1c' : SETDB_TINT[0] }} />
                      ))}
                    </span>
                  </button>
                );
              })}
            </div>
          </section>
        );
      })}
    </>
  );
}

function SetCardChart({ sets, view, setView, onOpen }) {
  const { a, b } = view;
  const { by, use, lo, step } = useMemo(() => {
    const m = {}, u = Array(81).fill(0);
    for (const s of sets) { m[s.key] = s; for (const i of s.ids) u[i] += s.days.length; }
    const low = Math.min(...u);
    return { by: m, use: u, lo: low, step: (Math.max(...u) - low) / 5 || 1 };
  }, [sets]);
  const setOf = (x, y) => by[setKeyOf([x, y, setThird(x, y)])];
  const trio = a !== null && b !== null ? setOf(a, b) : null;
  const tap = (i) => {
    if (a === null || b !== null) setView({ a: i, b: null });
    else if (a === i) setView({ a: null, b: null });
    else setView({ b: i });
  };
  const most = (l) => [...l].sort((x, y) => y.days.length - x.days.length);
  let title, sub, tiles;
  if (trio) {
    const mine = trio.days.filter((d) => d.solved).length;
    title = seenTitle(trio.days.length);
    sub = !trio.days.length ? 'These three make a set, but it hasn’t come up yet.'
      : mine ? `You've found it ${mine === 1 ? 'once' : `${mine} times`}.` : 'You haven’t found it yet.';
    tiles = [trio];
  } else if (a !== null) {
    const own = sets.filter((s) => s.ids.includes(a));
    title = setCardName(a);
    sub = `${own.filter((s) => s.days.length).length} of its 40 sets have come up. Tap a second card to see the set they make.`;
    tiles = most(own);
  } else {
    title = 'Most seen sets'; sub = 'Tap any card above to see its 40 sets.'; tiles = most(sets).slice(0, 12);
  }
  return (
    <>
      <div className="grid grid-cols-3 gap-[5px]">
        {[0, 1, 2].flatMap((c) => [1, 0, 2].map((sh) => (
          <div key={`${c}${sh}`} className="grid grid-cols-3 gap-0.5">
            {[2, 1, 0].flatMap((sd) => [0, 1, 2].map((n) => {
              const i = c * 27 + sh * 9 + sd * 3 + n;
              const on = trio ? trio.ids.includes(i) : i === a;
              const lvl = a === null ? Math.floor((use[i] - lo) / step) : i === a ? 0 : setOf(a, i).days.length;
              return (
                <button key={i} type="button" onClick={() => tap(i)} aria-label={setCardName(i)} aria-pressed={on}
                  className="relative h-[38px] sm:h-[46px] min-w-0 border border-stone-300 rounded-[3px] flex items-center"
                  style={{ background: SETDB_CARD_TINT[Math.min(4, lvl)], opacity: trio && !on ? 0.35 : 1,
                           boxShadow: on ? '0 0 0 2px #1d4ed8' : undefined, zIndex: on ? 1 : undefined }}>
                  <span className="relative block w-full max-w-[44px] mx-auto" style={{ aspectRatio: CARD_ASPECT }}>
                    <CardBody card={setCardOf(i)} />
                  </span>
                </button>
              );
            }))}
          </div>
        )))}
      </div>
      <div className="mt-2.5 mb-3.5">
        <SetTint label={a === null ? 'Times in a set' : 'Times seen'}
          items={SETDB_CARD_TINT.map((bg, i) => [bg, a === null ? `${Math.ceil(lo + i * step)}+` : ['0', '1', '2', '3', '4+'][i]])} />
      </div>
      <div className="flex items-center justify-between gap-3">
        <h3 className="text-[15px] font-bold text-stone-900">{title}</h3>
        {a !== null && (
          <button type="button" onClick={() => setView({ a: null, b: null })}
            className="h-11 -my-3 pl-3 text-[13px] font-semibold text-red-700 hover:text-red-900">Clear</button>
        )}
      </div>
      <div className="text-[13px] text-stone-600 mt-0.5 mb-2.5">{sub}</div>
      <div className="grid grid-cols-3 gap-1.5">
        {tiles.map((s) => <SetTile key={s.key} s={s} onOpen={onOpen} />)}
      </div>
    </>
  );
}

function SetDetail({ s, places, onBack, onOpenDate }) {
  // Where in the solve everyone found it, over every puzzle it was in.
  const [order, setOrder] = useState(undefined);  // undefined = loading, null = failed
  useEffect(() => {
    let cancelled = false;
    setOrder(undefined);
    Promise.all(s.days.map((d) => Storage.loadDaySplits(d.date).then((rows) => {
      const h = [0, 0, 0, 0, 0, 0];
      for (const { splits } of rows || []) {
        if (!Array.isArray(splits) || splits.length !== 6) continue;
        const i = splits.findIndex((x) => [...x.idx].sort((p, q) => p - q).join('-') === d.idx);
        if (i >= 0) h[i]++;
      }
      return h;
    }))).then((hs) => { if (!cancelled) setOrder([0, 1, 2, 3, 4, 5].map((i) => hs.reduce((t, h) => t + h[i], 0))); })
      .catch(() => { if (!cancelled) setOrder(null); });
    return () => { cancelled = true; };
  }, [s]);
  const same = SETDB_ATTRS.filter((x) => !s.diffs.includes(x));
  const total = order ? order.reduce((x, y) => x + y, 0) : 0;
  const typ = SETDB_TYPE_ORDER[s.k], typTotal = typ.reduce((x, y) => x + y, 0);
  const p = (order || []).map((v) => v / (total || 1)), q = typ.map((v) => v / typTotal);
  const max = Math.max(...p, ...q);
  const pct = (v) => `${Math.round(v * 100)}%`;
  const solved = s.days.filter((d) => d.solved), hidden = s.days.length - solved.length;
  const box = 'bg-white border border-stone-200 rounded-md mt-2.5';
  return (
    <>
      <button type="button" onClick={onBack} className="block h-11 -mt-1 text-[13px] font-medium text-red-700 hover:text-red-900">‹ Set database</button>
      <div role="img" aria-label={setSetName(s.ids)} className="grid grid-cols-3 gap-2">
        {s.ids.map((id) => (
          <div key={id} className="relative bg-white border border-stone-300 rounded-md" style={{ aspectRatio: CARD_ASPECT }}>
            <CardBody card={setCardOf(id)} />
          </div>
        ))}
      </div>
      <h2 className="text-xl font-bold text-stone-900 mt-3.5" style={{ fontFamily: '"Georgia", serif' }}>{seenTitle(s.days.length)}</h2>
      <div className="text-[13px] text-stone-600">
        Different: {s.diffs.join(', ')}{same.length > 0 && `. Same: ${same.join(', ')}`}
      </div>

      {s.days.length > 0 && order === undefined && <div className={`${box} p-3 text-[13px] text-stone-500`}>Loading finds…</div>}
      {order === null && <div className={`${box} p-3 text-[13px] text-stone-500`}>Couldn't load finds. Go back and open this set again.</div>}
      {total >= SETDB_MIN_FINDS && (
        <>
          <div className={`${box} grid grid-cols-3 divide-x divide-stone-200 tabular-nums`}>
            {[[(order.reduce((t, v, i) => t + v * (i + 1), 0) / total).toFixed(1), 'average place, out of 6'],
              [pct(p[0]), 'of players found it first'], [pct(p[5]), 'of players found it last']].map(([v, l]) => (
              <div key={l} className="px-3 py-2.5">
                <div className="text-xl font-bold text-stone-900">{v}</div>
                <div className="text-[11px] text-stone-600 leading-tight mt-0.5">{l}</div>
              </div>
            ))}
          </div>
          <div className={`${box} p-3`}>
            <h3 className="text-[13px] font-bold text-stone-900">When players find it</h3>
            <div className="text-[12px] text-stone-600 mt-0.5 tabular-nums">
              {total.toLocaleString()} finds. Black line: all sets with {s.k} {s.k === 1 ? 'attribute' : 'attributes'} changing.
            </div>
            <div className="grid grid-cols-6 gap-2 mt-3 text-center text-[11px] tabular-nums">
              {p.map((v, i) => (
                <div key={i}>
                  <div className="text-stone-900 mb-1">{pct(v)}</div>
                  <div className="relative h-24 border-b border-stone-400">
                    <div className="absolute inset-x-1 bottom-0" style={{ background: '#dc8a8a', height: `${v / max * 94}%` }} />
                    <div className="absolute inset-x-0 h-0.5 bg-stone-900" style={{ bottom: `${q[i] / max * 94}%` }} />
                  </div>
                  <div className="text-stone-600 mt-1">{ordinal(i + 1)}</div>
                </div>
              ))}
            </div>
          </div>
        </>
      )}

      <div className={`${box} overflow-hidden text-[13px] tabular-nums`}>
        <div className="flex justify-between px-3 py-2 text-[11px] font-semibold text-stone-600 bg-stone-50 border-b border-stone-300">
          <span>{s.days.length ? 'Puzzle' : 'No daily puzzles yet'}</span>{solved.length > 0 && <span>You found it</span>}
        </div>
        {solved.map((d) => {
          const at = (places[d.date] || []).findIndex((x) => x === d.idx);
          return (
            <button key={d.date} type="button" onClick={() => onOpenDate(d.date)}
              className="w-full flex justify-between px-3 py-2.5 border-b border-stone-100 text-stone-900 hover:bg-stone-50">
              <span>{shortWeekday(d.date)} {formatPlayedDate(d.date)}</span><span>{at >= 0 ? ordinal(at + 1) : 'Yes'}</span>
            </button>
          );
        })}
        {hidden > 0 && (
          <div className="px-3 py-2.5 text-stone-600">
            {solved.length ? `${hidden} more ${hidden === 1 ? 'puzzle' : 'puzzles'}` : `${hidden} ${hidden === 1 ? 'puzzle' : 'puzzles'}`} you haven't played
          </div>
        )}
      </div>
    </>
  );
}

function SetDatabase({ name, myResults, todayKey, onBack, onOpenDate }) {
  const [view, patch] = useState({ tab: 'groups', type: 0, show: 'all', sort: 'most', n: 60, mode: 'seen', group: '', a: null, b: null });
  const setView = (o) => patch((v) => ({ ...v, ...o }));
  const [open, setOpen] = useState('');
  const scrollRef = useRef(0);
  const sets = useMemo(() => {
    const days = setAppearances(myResults[todayKey] ? todayKey : addDaysKey(todayKey, -1));
    return SETDB_ALL.map((s) => {
      const d = (days[s.key] || []).map((x) => ({ ...x, solved: !!myResults[x.date] }));
      return { ...s, days: d, found: d.some((x) => x.solved) };
    });
  }, [myResults, todayKey]);

  // The order this player found each puzzle's SETs in: { date: [idx, ...] }
  const [places, setPlaces] = useState({});
  useEffect(() => {
    let cancelled = false;
    const add = (out, date, splits) => {
      if (Array.isArray(splits)) out[date] = splits.map((x) => [...x.idx].sort((p, q) => p - q).join('-'));
    };
    Storage.loadPlayerSplits(name).catch(() => []).then((rows) => {
      if (cancelled) return;
      const out = {};
      for (const [d, r] of Object.entries(lsListResults(name))) add(out, d, r?.splits);
      for (const r of rows || []) add(out, r.date, r.splits);
      setPlaces(out);
    });
    return () => { cancelled = true; };
  }, [name]);

  const openSet = (key) => {
    scrollRef.current = window.scrollY;
    Storage.noteEventDetail('ui_click', 'setdb_open_set');
    setOpen(key);
    requestAnimationFrame(() => window.scrollTo(0, 0));
  };
  const closeSet = () => { setOpen(''); requestAnimationFrame(() => window.scrollTo(0, scrollRef.current)); };

  const cur = open && sets.find((s) => s.key === open);
  const found = sets.filter((s) => s.found).length;
  const Tab = view.tab === 'list' ? SetList : view.tab === 'chart' ? SetCardChart : SetGroups;
  return (
    <main className="flex-1 p-3 max-w-md w-full mx-auto">
      {cur ? <SetDetail s={cur} places={places} onBack={closeSet} onOpenDate={onOpenDate} /> : (
        <>
          <button type="button" onClick={onBack} className="block h-8 -mt-1 text-[13px] font-medium text-red-700 hover:text-red-900">‹ Stats</button>
          <div className="flex items-baseline justify-between gap-2">
            <h2 className="text-xl font-bold text-stone-900" style={{ fontFamily: '"Georgia", serif' }}>Set database</h2>
            <span className="text-[13px] text-stone-600 tabular-nums">
              You've found <b className="text-stone-900">{found.toLocaleString()}</b> of 1,080
            </span>
          </div>
          <div className="h-1.5 bg-stone-200 rounded-sm overflow-hidden mt-2">
            <div className="h-full bg-red-700" style={{ width: `${found / 10.8}%` }} />
          </div>
          <p className="text-[12px] text-stone-600 mt-1.5 mb-3">Counts every daily puzzle since May 18, 2026.</p>
          <div role="tablist" aria-label="View" className="grid grid-cols-3 bg-white border border-stone-300 rounded-md overflow-hidden mb-3.5">
            {[['groups', 'Groups'], ['list', 'List'], ['chart', 'Card chart']].map(([k, l], i) => (
              <button key={k} type="button" role="tab" aria-selected={view.tab === k}
                onClick={() => { Storage.noteEventDetail('ui_click', `setdb_${k}`); setView({ tab: k, group: '' }); }}
                className={`h-11 text-[13px] font-semibold ${i ? 'border-l border-stone-200' : ''}
                  ${view.tab === k ? 'bg-red-700 text-white' : 'text-stone-900 hover:bg-stone-50'}`}>{l}</button>
            ))}
          </div>
          <Tab sets={sets} view={view} setView={setView} onOpen={openSet} />
        </>
      )}
    </main>
  );
}

// ===== Leaderboard (Today / Week / Month / All-time) =====
// One tab, one axis: the time window. Every view answers "rank these players
// over this period". Depth scales with what the window can actually support —
// a single day has no average or median, so Today shows the raw time and the
// gap to the winner instead. Week, Month and All-time share ONE table shape
// (14 columns) so the columns never move; cells the window can't fill show a
// dash and populate as the window grows.
const LB_MIN_PUZZLES = 3;    // finishes needed to qualify on Week/Month/All-time
const DAYS_PAGE = 7;         // "Earlier days" page size on the Today view
const LB_MEDAL_MIN_ALL = 20; // finishes needed for an All-time medal
const LB_PAGE = 50;          // players per page on every leaderboard view
const DAY_PREVIEW = 10;      // players listed when an earlier day is opened

function mondayOf(dateKey) {
  const t = dateKeyToUTC(dateKey);
  const dow = (new Date(t).getUTCDay() + 6) % 7;   // 0 = Monday
  return utcDateKey(new Date(t - dow * 86400000));
}
function addDaysKey(dateKey, n) {
  return utcDateKey(new Date(dateKeyToUTC(dateKey) + n * 86400000));
}
function monthStartOf(dateKey) { return dateKey.slice(0, 8) + '01'; }
function addMonthsKey(dateKey, n) {
  const [y, m] = dateKey.split('-').map(Number);
  return utcDateKey(new Date(Date.UTC(y, m - 1 + n, 1)));
}
function medianOf(nums) {
  if (!nums.length) return null;
  const a = [...nums].sort((x, y) => x - y);
  const mid = a.length >> 1;
  return a.length % 2 ? a[mid] : Math.round(((a[mid - 1] + a[mid]) / 2) * 100) / 100;
}
const avgOf = (a) => (a.length ? Math.round((a.reduce((s, t) => s + t, 0) / a.length) * 100) / 100 : null);

function ScopeChip({ active, onClick, icon, children }) {
  return (
    <button onClick={onClick} aria-pressed={active}
      className={`flex-shrink-0 h-8 px-3 rounded-full border text-xs font-semibold whitespace-nowrap
                 flex items-center gap-1.5 max-w-[60vw] transition-colors
                 ${active ? 'bg-stone-800 border-stone-800 text-white'
                          : 'bg-white border-stone-300 text-stone-700 hover:bg-stone-50'}`}>
      {icon && <GroupIcon size={14} />}
      <span className="truncate">{children}</span>
    </button>
  );
}

// The top three on a stepped podium: 2nd, 1st, 3rd. items = up to three
// {name, value, sub}, best first.
const PODIUM = [
  { medal: '🥇', step: 36, bg: '#e6bf4f', fg: '#6b4e0a', wash: '#fdf6e3' },
  { medal: '🥈', step: 26, bg: '#c3c8ce', fg: '#4a5058', wash: '#f6f7f8' },
  { medal: '🥉', step: 18, bg: '#d3a077', fg: '#6a3d18', wash: '#fbf3ec' },
];
function Podium({ items, currentName, onPlayerClick }) {
  return (
    <div className="grid grid-cols-3 gap-1.5 items-end px-2 pt-2.5 border-b border-stone-200">
      {[1, 0, 2].map((i) => {
        const p = items[i];
        if (!p) return <span key={i} />;
        const { medal, step, bg, fg, wash } = PODIUM[i];
        const first = i === 0;
        const isMe = p.name === currentName;
        return (
          <button key={i} onClick={() => onPlayerClick(p.name)}
            aria-label={`${ordinal(i + 1)}: ${cleanName(p.name)}, ${p.value}`}
            className="min-w-0 text-center rounded-t-md overflow-hidden hover:brightness-[0.98]"
            style={{ background: wash }}>
            <span className="block px-1 pt-1.5 pb-1.5">
              <span className={`block leading-none ${first ? 'text-[32px]' : 'text-[25px]'}`} aria-hidden="true">{medal}</span>
              <span className={`block mt-1 font-bold leading-tight break-words line-clamp-2
                               ${first ? 'text-[16px]' : 'text-[13.5px]'}
                               ${isMe ? 'text-red-800' : 'text-stone-900'}`}
                    style={{ fontFamily: '"Georgia", serif' }}>
                {cleanName(p.name)}
                {isMe && <span className="text-stone-400 font-normal text-[11px]"> (you)</span>}
              </span>
              <span className={`block mt-0.5 font-bold tabular-nums text-stone-800 ${first ? 'text-[18px]' : 'text-[14px]'}`}
                    style={{ fontFamily: '"Menlo", monospace' }}>{p.value}</span>
              {p.sub && <span className="block text-[10px] text-stone-500 tabular-nums">{p.sub}</span>}
            </span>
            <span className="flex items-center justify-center font-bold text-[13px] leading-none"
                  style={{ height: step, background: bg, color: fg }} aria-hidden="true">{i + 1}</span>
          </button>
        );
      })}
    </div>
  );
}

// groups: the player's groups; scope: group id or 'all'. With a group in
// scope every view (Today, Week, Month, All-time, Earlier days) is the same
// board restricted to that group's members.
function LeaderboardContent({ todayKey, initialDay, currentName, onPlayerClick, onOpenScoring,
                              groups = [], scope = 'all', onScopeChange, onOpenJoin, onOpenGroup }) {
  const group = groups.find((g) => g.id === scope) || null;
  const memberLower = useMemo(
    () => (group ? new Set(group.members.map((m) => m.toLowerCase())) : null),
    [group]
  );
  const inScope = (n) => !memberLower || memberLower.has(String(n).toLowerCase());
  const scopeKey = group ? `g${group.id}:${group.members.length}` : 'all';
  const [showNotYet, setShowNotYet] = useState(false);
  const [period, setPeriod] = useState('today');   // today | week | month | all
  const [anchorDay, setAnchorDay] = useState(initialDay || todayKey);
  const [anchorWeek, setAnchorWeek] = useState(() => mondayOf(todayKey));
  const [anchorMonth, setAnchorMonth] = useState(() => monthStartOf(todayKey));
  const [sortKey, setSortKey] = useState('avg');
  const [sortAsc, setSortAsc] = useState(true);
  const [daysShown, setDaysShown] = useState(DAYS_PAGE);
  const [expandedDays, setExpandedDays] = useState(() => new Set());
  const [showVisitors, setShowVisitors] = useState(false);
  const [pageState, setPageState] = useState({ key: '', page: 0 });
  const listRef = useRef(null);
  const meRowRef = useRef(null);
  const [jumpToMe, setJumpToMe] = useState(0);
  useEffect(() => {
    if (jumpToMe) meRowRef.current?.scrollIntoView({ block: 'center' });
  }, [jumpToMe]);

  // Difficulty badge for the day being viewed under Today (one puzzle, cheap).
  const anchorDifficulty = useMemo(
    () => computePuzzleDifficulty(generateDailyPuzzle(anchorDay)),
    [anchorDay]
  );

  // ---- window bounds -------------------------------------------------
  let from, to, title;
  if (period === 'today') {
    from = to = anchorDay;
    title = formatLongDate(anchorDay);
  } else if (period === 'week') {
    from = anchorWeek; to = addDaysKey(anchorWeek, 6);
    title = `${formatShortDate(from)} – ${formatShortDate(to)}`;
  } else if (period === 'month') {
    from = anchorMonth; to = addDaysKey(addMonthsKey(anchorMonth, 1), -1);
    title = new Date(dateKeyToUTC(anchorMonth))
      .toLocaleDateString(undefined, { month: 'long', year: 'numeric', timeZone: 'UTC' });
  } else {
    from = null; to = todayKey;   // all-time: no lower bound (server caches this one)
    title = 'All time';
  }

  // ---- data -----------------------------------------------------------
  // Today = that one day's rows (small). Week/Month/All-time = per-player
  // aggregates computed server-side (leaderboard RPC). Earlier days = one
  // summary row per day; a day's full list loads only when it's expanded.
  const boardKey = period === 'today' ? null : `${scopeKey}|${from}|${to}`;
  const [board, setBoard] = useState(null);          // { key, data }
  const [todayData, setTodayData] = useState(null);  // { date, rows }
  const [earlier, setEarlier] = useState(null);      // { anchor, data }
  const [dayDetail, setDayDetail] = useState({});    // date -> sorted entries

  useEffect(() => {
    if (boardKey === null) return;
    let cancelled = false;
    (group ? Storage.loadGroupBoard(group, from, to) : Storage.loadBoard(from, to))
      .then((data) => { if (!cancelled) setBoard({ key: boardKey, data }); })
      .catch(() => { if (!cancelled) setBoard({ key: boardKey, data: null }); });
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [boardKey]);

  useEffect(() => {
    if (period !== 'today') return;
    let cancelled = false;
    Storage.loadLeaderboard(anchorDay)
      .then((rows) => { if (!cancelled) setTodayData({ date: anchorDay, rows }); });
    return () => { cancelled = true; };
  }, [period, anchorDay]);

  useEffect(() => {
    if (period !== 'today') return;
    let cancelled = false;
    const earlierKey = `${scopeKey}|${anchorDay}`;
    (group ? Storage.loadGroupDays(group, anchorDay, daysShown)
           : Storage.loadEarlierDays(anchorDay, daysShown))
      .then((data) => { if (!cancelled) setEarlier({ anchor: earlierKey, data }); })
      .catch(() => {});
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [period, anchorDay, daysShown, scopeKey]);
  const earlierReady = earlier?.anchor === `${scopeKey}|${anchorDay}`;

  const loading = period === 'today'
    ? todayData?.date !== anchorDay
    : board?.key !== boardKey;
  const boardData = !loading && period !== 'today' ? board?.data : null;

  const players = useMemo(() => {
    if (period === 'today') {
      if (!todayData || todayData.date !== anchorDay) return [];
      return Object.entries(todayData.rows || {})
        .filter(([name]) => inScope(name))
        .map(([name, r]) => ({ name, n: 1, time: r.time, avg: r.time, completedAt: r.completedAt }));
    }
    if (!boardData) return [];
    return (boardData.players || []).map((p) => ({
      name: p.name,
      n: p.n,
      avg: p.avg,
      med: p.med,
      winPct: p.contested > 0 ? Math.round((1000 * p.wins) / p.contested) / 10 : null,
      wins: p.wins,
      contested: p.contested,
      tiers: { easy: p.easy, medium: p.medium, hard: p.hard },
      gaps: p.g || [null, null, null, null, null, null],
    }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [period, todayData, anchorDay, boardData, memberLower]);

  // Members with no time on the day being viewed (group scope, Today only).
  const notYet = useMemo(() => {
    if (!group || period !== 'today' || !todayData || todayData.date !== anchorDay) return [];
    const done = new Set(Object.keys(todayData.rows || {}).map((n) => n.toLowerCase()));
    return group.members.filter((m) => !done.has(m.toLowerCase()));
  }, [group, period, todayData, anchorDay]);

  const subtitle = period === 'today'
    ? (loading ? '…' : group ? `${players.length} of ${group.members.length} finished`
                             : `${players.length} finished`)
    : period === 'week' ? (anchorWeek === mondayOf(todayKey) ? 'this week' : 'Mon–Sun')
    : period === 'month' ? (anchorMonth === monthStartOf(todayKey) ? 'this month' : 'full month')
    : (boardData ? `${boardData.days} puzzle days` : '…');

  const isToday = period === 'today';
  // The server already splits qualified players (n >= 3, LB_MIN_PUZZLES)
  // from visitors; keep the two thresholds in sync.
  const qualified = players;
  const visitors = isToday || !boardData ? [] : (boardData.visitors || []);

  const sortVal = (p) => {
    if (sortKey === 'n') return p.n;
    if (sortKey === 'winPct') return p.winPct;
    if (sortKey === 'med') return p.med;
    if (sortKey.startsWith('g')) return p.gaps[Number(sortKey.slice(1))];
    if (sortKey === 'easy' || sortKey === 'medium' || sortKey === 'hard') return p.tiers[sortKey];
    return p.avg;
  };
  const rows = useMemo(() => {
    const arr = [...qualified];
    if (isToday) { arr.sort((a, b) => a.time - b.time || a.completedAt - b.completedAt); return arr; }
    arr.sort((a, b) => {
      const av = sortVal(a), bv = sortVal(b);
      if (av == null && bv == null) return a.avg - b.avg;
      if (av == null) return 1;        // nulls always sink
      if (bv == null) return -1;
      return sortAsc ? av - bv : bv - av;
    });
    return arr;
  }, [qualified, isToday, sortKey, sortAsc]);

  const winnerTime = rows.length ? rows[0].time : null;

  // ---- paging: any change of window, group or sort goes back to page 1 ----
  const pageKey = `${period}|${from}|${scopeKey}|${sortKey}|${sortAsc}`;
  const pageCount = Math.max(1, Math.ceil(rows.length / LB_PAGE));
  const page = pageState.key === pageKey ? Math.min(pageState.page, pageCount - 1) : 0;
  const pageStart = page * LB_PAGE;
  // Today's top three are on the podium, so its list starts at 4th. The wide
  // tables keep them, since the podium can't show all 14 columns.
  const listStart = isToday && page === 0 ? 3 : pageStart;
  const pageRows = rows.slice(listStart, pageStart + LB_PAGE);
  const goToPage = (n) => {
    setPageState({ key: pageKey, page: n });
    listRef.current?.scrollIntoView({ block: 'start' });
  };
  const myIndex = rows.findIndex((p) => p.name === currentName);
  // Medals always go to the best average, whatever column the table is sorted by.
  const podium = isToday
    ? rows.slice(0, 3).map((p, i) => ({
        name: p.name, value: formatCompact(p.time),
        sub: i === 0 ? 'fastest' : `+${formatCompact(p.time - winnerTime)}`,
      }))
    : qualified.filter((p) => period !== 'all' || p.n >= LB_MEDAL_MIN_ALL)
        .sort((a, b) => a.avg - b.avg).slice(0, 3).map((p) => ({
        name: p.name, value: formatCompact(p.avg), sub: `avg of ${p.n}`,
      }));
  // The all-time crown goes to the best WIN RATE, not the fastest average — a
  // more meaningful "champion" than raw speed. Require a floor of contested
  // days so a 2-for-2 newcomer can't out-crown a season-long regular; among
  // those, highest win% wins, ties broken by more wins then faster average.
  const CROWN_MIN_CONTESTED = 10;
  const leader = useMemo(() => {
    if (period !== 'all') return null;
    const eligible = qualified.filter((p) => p.winPct != null && p.contested >= CROWN_MIN_CONTESTED);
    if (!eligible.length) return rows[0] || null;   // fallback: nobody has enough contested days
    return [...eligible].sort((a, b) =>
      (b.winPct - a.winPct) || (b.wins - a.wins) || (a.avg - b.avg))[0];
  }, [period, qualified, rows]);

  const step = (dir) => {
    if (period === 'today') setAnchorDay((d) => addDaysKey(d, dir));
    else if (period === 'week') setAnchorWeek((w) => addDaysKey(w, dir * 7));
    else if (period === 'month') setAnchorMonth((m) => addMonthsKey(m, dir));
  };
  const atNewest = period === 'today' ? anchorDay >= todayKey
                 : period === 'week' ? anchorWeek >= mondayOf(todayKey)
                 : period === 'month' ? anchorMonth >= monthStartOf(todayKey)
                 : true;

  const toggleDay = (d) => {
    setExpandedDays((prev) => {
      const next = new Set(prev);
      next.has(d) ? next.delete(d) : next.add(d);
      return next;
    });
    if (!dayDetail[d]) {
      Storage.loadLeaderboard(d).then((rows) => {
        const entries = Object.entries(rows || {})
          .map(([n, r]) => ({ name: n, time: r.time, completedAt: r.completedAt }))
          .sort((a, b) => a.time - b.time || a.completedAt - b.completedAt);
        setDayDetail((prev) => ({ ...prev, [d]: entries }));
      });
    }
  };

  const pager = pageCount > 1 && (
    <div className="flex items-center justify-between border-t border-stone-200 text-[12px] font-semibold">
      <button onClick={() => goToPage(page - 1)} disabled={page === 0}
        className="px-3 py-2.5 text-red-700 hover:bg-stone-50 disabled:text-stone-300">‹ Previous</button>
      <span className="text-stone-500 font-normal tabular-nums">
        {pageStart + 1}–{Math.min(pageStart + LB_PAGE, rows.length)} of {rows.length}
      </span>
      <button onClick={() => goToPage(page + 1)} disabled={page >= pageCount - 1}
        className="px-3 py-2.5 text-red-700 hover:bg-stone-50 disabled:text-stone-300">Next ›</button>
    </div>
  );

  // 14 columns, identical for week / month / all-time.
  const COLS = [
    { k: 'name',   node: 'Player', w: 96 },
    { k: 'n',      node: '#', w: 46 },
    { k: 'winPct', node: 'Win %', w: 54 },
    { k: 'avg',    node: 'Avg', w: 52 },
    { k: 'med',    node: 'Median', w: 56 },
    { k: 'easy',   node: <TierStars stars={1} />, w: 48, grp: true },
    { k: 'medium', node: <TierStars stars={2} />, w: 48, grp: true },
    { k: 'hard',   node: <TierStars stars={3} />, w: 48, grp: true },
    { k: 'g0', node: '1st', w: 44 }, { k: 'g1', node: '2nd', w: 44 },
    { k: 'g2', node: '3rd', w: 44 }, { k: 'g3', node: '4th', w: 44 },
    { k: 'g4', node: '5th', w: 44 }, { k: 'g5', node: '6th', w: 46 },
  ];

  return (
    <main className="flex-1 p-3 max-w-2xl w-full mx-auto">
      {/* scope chips: only for players in at least one group */}
      {groups.length > 0 && (
        <div className="flex gap-1.5 mb-2.5 overflow-x-auto -mx-3 px-3 pb-0.5" style={{ scrollbarWidth: 'none' }}>
          <ScopeChip active={!group} onClick={() => onScopeChange('all')}>Everyone</ScopeChip>
          {groups.map((g) => (
            <ScopeChip key={g.id} active={group?.id === g.id} onClick={() => onScopeChange(g.id)} icon>
              {g.name}
            </ScopeChip>
          ))}
          <button onClick={onOpenJoin}
            className="flex-shrink-0 h-8 px-3 rounded-full border border-dashed border-stone-400
                       text-stone-600 text-xs font-semibold hover:bg-white whitespace-nowrap">
            + Join or create
          </button>
        </div>
      )}

      {groups.length === 0 && onOpenJoin && (
        <button onClick={onOpenJoin}
          className="w-full mb-2.5 flex items-center gap-2 px-3 py-2.5 bg-white border border-stone-200
                     rounded-lg text-left text-xs text-stone-600 hover:bg-stone-50 transition-colors">
          <span className="w-7 h-7 rounded-full bg-stone-100 text-stone-700 flex items-center justify-center flex-shrink-0">
            <GroupIcon size={15} />
          </span>
          <span className="flex-1 min-w-0">Play with a class or friends</span>
          <span className="text-red-700 font-semibold flex-shrink-0">Join or start a group ›</span>
        </button>
      )}

      {/* period pills */}
      <div className="flex gap-1.5 mb-2.5">
        {[['today','Today'],['week','Week'],['month','Month'],['all','All-time']].map(([id, label]) => (
          <button key={id} onClick={() => setPeriod(id)}
            className={`flex-1 py-1.5 rounded-full text-[11.5px] font-semibold border transition-colors
                       ${period === id
                         ? 'bg-red-700 border-red-700 text-white'
                         : 'bg-white border-stone-300 text-stone-600 hover:bg-stone-50'}`}>
            {label}
          </button>
        ))}
      </div>

      {/* window heading */}
      <div className="flex items-center justify-between mb-2.5">
        {period !== 'all' ? (
          <button onClick={() => step(-1)}
            className="w-8 h-8 rounded-lg bg-white border border-stone-300 text-stone-600
                       flex items-center justify-center hover:bg-stone-50 flex-shrink-0">‹</button>
        ) : <span className="w-8" />}
        <div className="text-center leading-tight px-2 min-w-0">
          <div className="font-bold text-[15px] truncate" style={{ fontFamily: '"Georgia", serif' }}>
            {title}
          </div>
          <div className="text-[10.5px] text-stone-400 mt-0.5 flex items-center justify-center gap-1.5">
            <span>{subtitle}</span>
            {isToday && anchorDifficulty && (
              <>
                <span className="text-stone-300">·</span>
                <button onClick={onOpenScoring} title="How difficulty is scored">
                  <DifficultyBadge difficulty={anchorDifficulty} />
                </button>
              </>
            )}
          </div>
        </div>
        {period !== 'all' ? (
          <button onClick={() => step(1)} disabled={atNewest}
            className={`w-8 h-8 rounded-lg bg-white border border-stone-300 text-stone-600
                       flex items-center justify-center hover:bg-stone-50 flex-shrink-0
                       ${atNewest ? 'opacity-30' : ''}`}>›</button>
        ) : <span className="w-8" />}
      </div>

      <div className="bg-white rounded-md shadow-sm overflow-hidden">
        {!loading && podium.length > 0 && (
          <Podium items={podium} currentName={currentName} onPlayerClick={onPlayerClick} />
        )}

        {/* best win rate, all-time only */}
        {!loading && leader && (
          <button onClick={() => onPlayerClick(leader.name)}
            className="w-full flex items-center gap-2 text-left px-2.5 py-1.5 border-b border-stone-200
                       text-[12px] hover:bg-stone-50">
            <span aria-hidden="true">👑</span>
            <span className="flex-1 min-w-0 truncate text-stone-500">
              <span className="font-semibold text-stone-800">{cleanName(leader.name)}</span>
              {' · '}{leader.wins} {leader.wins === 1 ? 'win' : 'wins'} in {leader.contested}
            </span>
            <span className="flex-shrink-0 text-stone-500">
              <span className="font-bold tabular-nums" style={{ fontFamily: '"Menlo", monospace', color: '#94721a' }}>
                {leader.winPct}%
              </span> win rate
            </span>
          </button>
        )}

        {/* your place, when it's further down than the first screen */}
        {!loading && myIndex >= 10 && (
          <button onClick={() => { setPageState({ key: pageKey, page: Math.floor(myIndex / LB_PAGE) }); setJumpToMe((n) => n + 1); }}
            className="w-full flex items-center justify-between px-2.5 py-1.5 bg-red-50 hover:bg-red-100
                       border-b border-stone-200 text-[12px] text-red-800">
            <span><span className="font-bold">You: {ordinal(myIndex + 1)}</span> of {rows.length}</span>
            <span className="font-semibold">Show my row ›</span>
          </button>
        )}

        <div ref={listRef} />
        {loading ? (
          <div className="py-10 text-center text-stone-400 text-sm">Loading…</div>
        ) : rows.length === 0 ? (
          <div className="py-10 text-center text-stone-400 text-sm italic">
            {isToday ? (group ? 'No one in this group has finished this puzzle yet.' : 'Nobody has finished this puzzle yet.')
                     : `No one reached ${LB_MIN_PUZZLES} puzzles in this window.`}
          </div>
        ) : isToday ? pageRows.length > 0 && (
          /* ---------- TODAY: time + gap to winner ---------- */
          <table className="w-full table-fixed border-collapse">
            <colgroup>
              <col style={{ width: '46%' }} /><col style={{ width: '27%' }} /><col style={{ width: '27%' }} />
            </colgroup>
            <thead>
              <tr>
                <th className="px-1 pl-2.5 py-1 bg-stone-50 border-b border-stone-200 text-left
                               text-[10px] uppercase tracking-tight font-bold text-stone-400">Player</th>
                <th className="px-1 py-1 bg-stone-50 border-b border-stone-200 text-right
                               text-[10px] uppercase tracking-tight font-bold text-stone-400">Time</th>
                <th className="px-1 pr-2.5 py-1 bg-stone-50 border-b border-stone-200 text-right
                               text-[10px] uppercase tracking-tight font-bold text-stone-400">Behind</th>
              </tr>
            </thead>
            <tbody>
              {pageRows.map((p, k) => {
                const i = listStart + k;
                const isMe = p.name === currentName;
                return (
                  <tr key={p.name} ref={isMe ? meRowRef : null} onClick={() => onPlayerClick(p.name)}
                      className={`cursor-pointer transition-colors
                                 ${isMe ? 'bg-red-50 hover:bg-red-100' : 'hover:bg-stone-50'}`}>
                    <td className={`px-1 pl-2.5 py-[3px] border-b border-stone-100 text-[12.5px] font-semibold
                                   whitespace-nowrap overflow-hidden text-ellipsis
                                   ${isMe ? 'text-red-800' : 'text-stone-800'}`}>
                      <span className="inline-block w-7 text-stone-400 font-normal tabular-nums text-[10.5px]">{i + 1}</span>
                      {cleanName(p.name)}
                      {isMe && <span className="text-stone-400 font-normal text-[10.5px]"> (you)</span>}
                    </td>
                    <td className={`px-1 py-[3px] text-right border-b border-stone-100 tabular-nums text-[12px]
                                   font-bold ${isMe ? 'text-red-700' : 'text-stone-800'}`}
                        style={{ fontFamily: '"Menlo", monospace' }}>
                      {formatCompact(p.time)}
                    </td>
                    <td className="px-1 pr-2.5 py-[3px] text-right border-b border-stone-100 tabular-nums
                                   text-[12px] text-stone-500"
                        style={{ fontFamily: '"Menlo", monospace' }}>
                      {`+${formatCompact(p.time - winnerTime)}`}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        ) : (
          /* ---------- WEEK / MONTH / ALL-TIME: the 14-column table ---------- */
          <>
            <div className="overflow-x-auto">
              <table className="border-collapse" style={{ minWidth: '860px', width: '100%' }}>
                <thead>
                  <tr>
                    {COLS.map(({ k, node, w, grp }) => {
                      const active = sortKey === k;
                      const isName = k === 'name';
                      return (
                        <th key={k} style={{ width: w, ...(isName ? { background: '#fafaf9' } : {}) }}
                          onClick={() => {
                            if (isName) return;
                            if (sortKey === k) setSortAsc((v) => !v);
                            else { setSortKey(k); setSortAsc(k !== 'n' && k !== 'winPct'); }
                          }}
                          className={`py-1.5 border-b border-stone-200 text-[9.5px] uppercase tracking-tight
                                     font-bold whitespace-nowrap select-none
                                     ${isName ? 'text-left pl-2.5 pr-2 sticky left-0 z-30'
                                              : 'text-right px-1 cursor-pointer hover:bg-stone-100'}
                                     ${grp ? 'bg-emerald-50/60' : 'bg-stone-50'}
                                     ${active ? 'text-red-700' : 'text-stone-400'}`}>
                          {node}
                          {active && <span className="ml-0.5 text-[8px]">{sortAsc ? '▲' : '▼'}</span>}
                        </th>
                      );
                    })}
                  </tr>
                </thead>
                <tbody>
                  {pageRows.map((p, k) => {
                    const i = listStart + k;
                    const isMe = p.name === currentName;
                    const rowBg = isMe ? '#fef2f2' : '#fff';
                    const cell = (v, extra = '', grp = false) => (
                      <td className={`px-1 py-[3px] text-right border-b border-stone-100 tabular-nums
                                     text-[12px] ${v == null ? 'text-stone-300' : extra}
                                     ${grp ? 'bg-emerald-50/40' : ''}`}
                          style={{ fontFamily: '"Menlo", monospace' }}>
                        {v == null ? '—' : formatCompact(v)}
                      </td>
                    );
                    return (
                      <tr key={p.name} ref={isMe ? meRowRef : null} onClick={() => onPlayerClick(p.name)}
                          className={`cursor-pointer transition-colors
                                     ${isMe ? 'hover:bg-red-100' : 'hover:bg-stone-50'}`}
                          style={{ background: rowBg }}>
                        <td className={`pl-2.5 pr-2 py-[3px] border-b border-stone-100 text-[12.5px] font-semibold
                                       whitespace-nowrap sticky left-0 z-20
                                       ${isMe ? 'text-red-800' : 'text-stone-800'}`}
                            style={{ background: rowBg }}>
                          <span className="inline-block w-7 text-stone-400 font-normal tabular-nums text-[10.5px]">{i + 1}</span>
                          {cleanName(p.name)}
                          {isMe && <span className="text-stone-400 font-normal text-[10.5px]"> (you)</span>}
                        </td>
                        <td className="px-1 py-[3px] text-right border-b border-stone-100 tabular-nums
                                       text-stone-400 text-[11.5px]"
                            style={{ fontFamily: '"Menlo", monospace' }}>{p.n}</td>
                        <td className={`px-1 py-[3px] text-right border-b border-stone-100 tabular-nums text-[11.5px]
                                       ${p.winPct == null ? 'text-stone-300'
                                         : p.winPct > 0 ? 'text-stone-700 font-semibold' : 'text-stone-300'}`}
                            style={{ fontFamily: '"Menlo", monospace' }}
                            title={p.contested ? `${p.wins} of ${p.contested} contested days` : 'no contested days'}>
                          {p.winPct == null ? '—' : `${p.winPct}%`}
                        </td>
                        {cell(p.avg, `font-bold ${isMe ? 'text-red-700' : 'text-stone-800'}`)}
                        {cell(p.med, 'text-stone-600')}
                        {cell(p.tiers.easy, 'text-stone-600', true)}
                        {cell(p.tiers.medium, 'text-stone-600', true)}
                        {cell(p.tiers.hard, 'text-stone-600', true)}
                        {p.gaps.map((g, gi) => (
                          <React.Fragment key={gi}>{cell(g, 'text-stone-500')}</React.Fragment>
                        ))}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <div className="text-[9.5px] text-stone-400 text-right px-2.5 pt-1 italic">
              ← swipe · 14 columns →
            </div>
            {pager}
            {visitors.length > 0 && (
              <>
                {showVisitors && visitors
                  .sort((a, b) => a.avg - b.avg)
                  .map((p) => {
                    const isMe = p.name === currentName;
                    return (
                      <button key={p.name} onClick={() => onPlayerClick(p.name)}
                        className={`w-full flex items-center justify-between px-3 py-2 border-t border-stone-100
                                   transition-colors text-left
                                   ${isMe ? 'bg-red-50 hover:bg-red-100' : 'hover:bg-stone-50'}`}>
                        <span className={`text-sm font-medium ${isMe ? 'text-red-800' : 'text-stone-700'}`}>
                          {cleanName(p.name)}
                        </span>
                        <span className="text-[10.5px] text-stone-500 tabular-nums"
                              style={{ fontFamily: '"Menlo", monospace' }}>
                          {p.n} pz · avg {formatCompact(p.avg)}
                        </span>
                      </button>
                    );
                  })}
                <button onClick={() => setShowVisitors((v) => !v)}
                  className="w-full py-2 bg-stone-50 hover:bg-stone-100 text-stone-500 text-[11px]
                             font-medium border-t border-stone-200 transition-colors">
                  {showVisitors
                    ? 'Hide ▴'
                    : `+ ${visitors.length} under ${LB_MIN_PUZZLES} puzzles ▾`}
                </button>
              </>
            )}
          </>
        )}

        {isToday && !loading && pager}
        {isToday && !loading && notYet.length > 0 && (
          <>
            <button onClick={() => setShowNotYet((v) => !v)}
              className="w-full flex justify-between items-center gap-3 px-2.5 py-2.5 bg-stone-50
                         hover:bg-stone-100 border-t border-stone-200 text-[11.5px] text-stone-600">
              <span className="font-medium flex-shrink-0">
                {anchorDay === todayKey ? 'Not finished yet' : "Didn't play"} · {notYet.length}
              </span>
              <span className="text-stone-400 truncate">
                {showNotYet ? 'Hide ▴'
                  : `${notYet.slice(0, 3).map(cleanName).join(', ')}${notYet.length > 3 ? `, +${notYet.length - 3}` : ''} ▾`}
              </span>
            </button>
            {showNotYet && (
              <div className="px-2.5 py-2 border-t border-stone-100 text-[12px] text-stone-500 leading-relaxed">
                {notYet.map(cleanName).join(', ')}
              </div>
            )}
          </>
        )}

        <div className="text-[10px] text-stone-400 px-2.5 py-2 bg-stone-50 border-t border-stone-200 leading-relaxed">
          {isToday && group
            ? `Members of ${group.name} who finished this puzzle. ‹ › steps through past days.`
            : isToday
            ? 'Everyone who finished this puzzle. ‹ › steps through past days.'
            : `${LB_MIN_PUZZLES}+ puzzles to qualify${period === 'all' ? `, ${LB_MEDAL_MIN_ALL}+ for a medal` : ''}. Win % counts contested days only. Tap a column to sort, or a row for that player's profile.`}
        </div>
      </div>

      {group ? (
        <div className="mt-2.5 w-full flex items-center gap-2 pl-3 pr-1.5 py-1.5 bg-white
                        border border-stone-200 rounded-lg text-xs text-stone-600">
          <button onClick={() => onOpenGroup(group.id)} className="flex-1 min-w-0 text-left py-1 hover:underline underline-offset-2">
            <span className="block truncate">
              <span className="font-semibold text-stone-800">{group.name}</span>
              {' · '}{group.members.length} member{group.members.length === 1 ? '' : 's'}
              {' · '}code <span className="font-bold tracking-wider" style={{ fontFamily: '"Menlo", monospace' }}>
                {prettyGroupCode(group.code)}
              </span>
            </span>
            <span className="text-red-700 font-semibold">Group page ›</span>
          </button>
          <InviteButton group={group}
            className="h-9 px-3 rounded-lg bg-stone-800 hover:bg-stone-900 text-white text-xs font-semibold flex-shrink-0" />
        </div>
      ) : null}

      {/* ---------- Earlier days: the day-by-day list, only under Today ---------- */}
      {isToday && (
        <>
          <div className="text-[10px] uppercase tracking-widest text-stone-400 font-bold mt-4 mb-1.5 px-1">
            Earlier days
          </div>
          <div className="bg-white rounded-md shadow-sm overflow-hidden">
            {earlierReady && earlier.data.days.length === 0 && (
              <div className="py-4 text-center text-stone-400 text-[11.5px] italic">No earlier days.</div>
            )}
            {(earlierReady ? earlier.data.days : []).map((day) => {
              const date = day.date;
              const winner = { name: day.winner, time: day.t };
              const open = expandedDays.has(date);
              const diff = day.level ? { level: day.level } : null;
              const expandable = day.n > 1;
              const entries = dayDetail[date] && dayDetail[date].filter((e) => inScope(e.name));
              return (
                <div key={date} className={`border-t border-stone-100 first:border-t-0 ${open ? 'bg-stone-50' : ''}`}>
                  <div role={expandable ? 'button' : undefined}
                       tabIndex={expandable ? 0 : undefined}
                       onClick={expandable ? () => toggleDay(date) : undefined}
                       onKeyDown={expandable ? (e) => {
                         if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); toggleDay(date); }
                       } : undefined}
                       className={`flex items-center gap-2.5 px-2.5 py-1.5
                                  ${expandable ? 'cursor-pointer hover:bg-stone-50' : ''}`}>
                    <div className="flex-shrink-0 whitespace-nowrap text-[12px] font-bold text-stone-800" style={{ width: '74px' }}>
                      <span className="inline-block w-7 text-[9px] text-stone-400 tracking-wider">{shortWeekday(date, true)}</span>
                      {formatShortDate(date)}
                    </div>
                    <div className="flex-1 min-w-0 flex items-center gap-1.5">
                      <span className="flex-shrink-0 text-[12px]" aria-hidden="true">🥇</span>
                      <button onClick={(ev) => { ev.stopPropagation(); onPlayerClick(winner.name); }}
                        className={`font-semibold text-[12.5px] truncate hover:underline underline-offset-2
                                   ${winner.name === currentName ? 'text-red-800' : 'text-stone-800'}`}>
                        {cleanName(winner.name)}
                      </button>
                      <span className="flex-shrink-0 tabular-nums text-[11.5px] font-semibold"
                            style={{ fontFamily: '"Menlo", monospace', color: '#b08a24' }}>
                        {formatCompact(winner.time)}
                      </span>
                    </div>
                    <div className="flex-shrink-0 flex items-center gap-2">
                      {diff && (
                        <button onClick={(ev) => { ev.stopPropagation(); onOpenScoring(); }}
                                className="text-[10px]" title="How difficulty is scored">
                          <DifficultyBadge difficulty={diff} />
                        </button>
                      )}
                      <span className="text-[10.5px] text-stone-400 tabular-nums w-6 text-right">
                        {day.n}
                      </span>
                      <span className="text-stone-300 text-[11px] w-2 text-right">
                        {expandable ? (open ? '⌄' : '›') : ''}
                      </span>
                    </div>
                  </div>
                  {open && expandable && (
                    <div className="pb-2 pl-[94px] pr-3">
                      {!entries && (
                        <div className="text-[11px] text-stone-400 py-0.5">Loading…</div>
                      )}
                      {entries && entries.slice(1, DAY_PREVIEW).map((e, i) => (
                        <div key={e.name} className="flex items-center justify-between py-0.5">
                          <span className="text-[12px] text-stone-600 min-w-0 truncate">
                            <span className="inline-block w-5 text-stone-400">{i + 2}</span>
                            <button onClick={() => onPlayerClick(e.name)}
                              className={`hover:underline underline-offset-2
                                         ${e.name === currentName ? 'text-red-800 font-medium' : ''}`}>
                              {cleanName(e.name)}
                            </button>
                          </span>
                          <span className="tabular-nums text-[11px] text-stone-500 flex-shrink-0"
                                style={{ fontFamily: '"Menlo", monospace' }}>
                            {formatCompact(e.time)}
                          </span>
                        </div>
                      ))}
                      {entries && entries.length > DAY_PREVIEW && (
                        <button onClick={() => { setAnchorDay(date); window.scrollTo(0, 0); }}
                          className="mt-1 text-[11.5px] font-semibold text-red-700 hover:text-red-900">
                          All {entries.length} players ›
                        </button>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
            {earlierReady && earlier.data.more && (
              <button onClick={() => setDaysShown((n) => n + DAYS_PAGE)}
                className="w-full py-2 bg-stone-50 hover:bg-stone-100 text-stone-500 text-[11px]
                           font-medium border-t border-stone-100 transition-colors">
                Show {DAYS_PAGE} more days ▾
              </button>
            )}
          </div>
        </>
      )}
    </main>
  );
}

// ===== Moving-average completion-time chart =====
// An interactive time-series of a player's completion time, smoothed into a
// moving average. Raw solves render as faint dots (clamped so one outlier
// doesn't flatten the scale); the red line is the moving average over a
// selectable window. The line deliberately doesn't start until a full window
// of solves exists — a 1- or 2-sample "average" is noise and produces a fake
// ramp from the corner. Cumulative ("All") waits for CUMULATIVE_MIN solves.
const MIN_SOLVES_FOR_TREND = 12;   // don't show the card below this
const CUMULATIVE_MIN = 10;         // "All" needs this many before it plots

function MovingAverageChart({ series }) {
  // series: [{ date, time }] oldest-first
  const [win, setWin] = useState(14);
  const [hoverI, setHoverI] = useState(null);
  const svgRef = useRef(null);

  const n = series.length;
  const W = 340, H = 150, PADL = 4, PADR = 4, PADT = 8, PADB = 8;

  const ma = useMemo(() => {
    const out = [];
    if (win <= 0) {
      let s = 0;
      for (let i = 0; i < n; i++) { s += series[i].time; out.push(i + 1 >= CUMULATIVE_MIN ? s / (i + 1) : null); }
      return out;
    }
    for (let i = 0; i < n; i++) {
      if (i + 1 < win) { out.push(null); continue; }
      let s = 0;
      for (let j = i - win + 1; j <= i; j++) s += series[j].time;
      out.push(s / win);
    }
    return out;
  }, [series, win, n]);

  const real = useMemo(() => ma.map((v, i) => ({ v, i })).filter((o) => o.v != null), [ma]);
  if (!real.length) return null;   // window longer than history; nothing to draw
  const start = real[0].i;
  const maVals = real.map((o) => o.v);
  const rawCap = 200;
  const maxMA = Math.max(...maVals), minMA = Math.min(...maVals);
  const yMax = Math.min(rawCap, Math.max(maxMA * 1.15, 90));
  const yMin = Math.max(0, minMA * 0.7);

  const x = (i) => PADL + (n === 1 ? 0 : (i / (n - 1)) * (W - PADL - PADR));
  const y = (v) => PADT + (1 - (Math.min(v, yMax) - yMin) / (yMax - yMin || 1)) * (H - PADT - PADB);

  let dots = '';
  for (let i = 0; i < n; i++) {
    dots += `<circle cx="${x(i).toFixed(1)}" cy="${y(series[i].time).toFixed(1)}" r="1.1" fill="#d6d3d1"/>`;
  }
  let path = 'M', area = `M${x(start).toFixed(1)} ${H - PADB} L`;
  real.forEach((o, k) => {
    const seg = `${x(o.i).toFixed(1)} ${y(o.v).toFixed(1)} `;
    path += (k === 0 ? seg + 'L' : seg);
    area += seg;
  });
  area += `L${x(real[real.length - 1].i).toFixed(1)} ${H - PADB} Z`;

  let grid = '';
  const step = yMax > 150 ? 60 : yMax > 90 ? 30 : 20;
  for (let g = Math.ceil(yMin / step) * step; g < yMax; g += step) {
    const gy = y(g).toFixed(1);
    grid += `<line x1="0" y1="${gy}" x2="${W}" y2="${gy}" stroke="#f0efed" stroke-width="1"/>`;
    grid += `<text x="2" y="${(gy - 2).toFixed(1)}" font-size="7" fill="#c4beb6">${formatCompact(g)}</text>`;
  }

  let hi = hoverI == null ? n - 1 : hoverI;
  if (hi < start) hi = start;
  const cursor =
    `<line x1="${x(hi).toFixed(1)}" y1="${PADT}" x2="${x(hi).toFixed(1)}" y2="${H - PADB}" ` +
    `stroke="#b91c1c" stroke-width="1" stroke-dasharray="2 2" opacity="0.5"/>` +
    `<circle cx="${x(hi).toFixed(1)}" cy="${y(ma[hi]).toFixed(1)}" r="3.5" fill="#b91c1c" stroke="#fff" stroke-width="1.5"/>`;

  const svgHtml =
    grid +
    `<path d="${area}" fill="#b91c1c" opacity="0.06"/>` +
    dots +
    `<path d="${path}" fill="none" stroke="#b91c1c" stroke-width="2" stroke-linejoin="round"/>` +
    cursor;

  const firstReal = ma[start], last = ma[n - 1];
  const delta = last - firstReal;
  const pct = firstReal ? Math.round((100 * delta) / firstReal) : 0;
  const recent = last - ma[Math.max(start, n - 15)];
  const dir = recent < -1 ? 'improving' : recent > 1 ? 'slipping' : 'holding steady';
  const dirClass = recent < -1 ? 'text-green-700' : recent > 1 ? 'text-amber-700' : 'text-stone-600';
  const deltaClass = delta < 0 ? 'text-green-700' : 'text-amber-700';
  const winLabel = win <= 0 ? 'cumulative' : `${win}-solve`;

  const onMove = (e) => {
    const el = svgRef.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    const frac = (e.clientX - r.left) / r.width;
    setHoverI(Math.max(0, Math.min(n - 1, Math.round(frac * (n - 1)))));
  };

  return (
    <div className="bg-white rounded-md shadow-sm p-3 mb-3">
      <div className="text-[10px] text-stone-500 uppercase tracking-wider font-semibold mb-1">
        Completion time trend
        <span className="normal-case font-normal text-stone-400"> · moving average</span>
      </div>
      <div className="flex items-baseline justify-between mb-0.5">
        <div>
          <span className="text-2xl font-bold text-red-800 tabular-nums"
                style={{ fontFamily: '"Menlo", monospace' }}>
            {formatCompact(ma[hi])}
          </span>
          <span className="text-[10.5px] text-stone-400 ml-1">avg</span>
        </div>
        <span className="text-[10.5px] text-stone-600 font-semibold tabular-nums">
          {series[hi].date}
        </span>
      </div>
      <svg ref={svgRef} viewBox="0 0 340 150" preserveAspectRatio="none"
           style={{ display: 'block', width: '100%', touchAction: 'none' }}
           onPointerMove={onMove}
           onPointerLeave={() => setHoverI(null)}
           dangerouslySetInnerHTML={{ __html: svgHtml }} />
      <div className="flex gap-3 text-[10.5px] text-stone-400 mt-1.5">
        <span className="flex items-center gap-1.5">
          <span className="inline-block rounded-sm" style={{ width: 11, height: 3, background: '#d6d3d1' }} /> each solve
        </span>
        <span className="flex items-center gap-1.5">
          <span className="inline-block rounded-sm" style={{ width: 11, height: 3, background: '#b91c1c' }} /> {winLabel} average
        </span>
      </div>
      <div className="flex gap-1 mt-2.5">
        {[[7, '7'], [14, '14'], [30, '30'], [0, 'All']].map(([w, label]) => (
          <button key={label} onClick={() => setWin(w)}
            className={`flex-1 py-1 rounded-md text-[11px] font-semibold border transition-colors
                       ${win === w
                         ? 'bg-red-700 border-red-700 text-white'
                         : 'bg-white border-stone-200 text-stone-600 hover:bg-stone-50'}`}>
            {label}
          </button>
        ))}
      </div>
      <p className="text-[11px] text-stone-600 mt-2.5 pt-2 border-t border-stone-100 leading-relaxed">
        Currently <span className={`font-semibold ${dirClass}`}>{dir}</span> — your {winLabel} average
        is <b>{formatCompact(last)}</b>,{' '}
        <span className={`font-semibold ${deltaClass}`}>
          {delta < 0 ? `down ${Math.abs(pct)}%` : `up ${pct}%`}
        </span>{' '}since you started tracking.
      </p>
    </div>
  );
}

// ===== Player detail stats =====
function PlayerStatsContent({ player, todayKey, currentName, onBack, onOpenScoring }) {
  // This player's solves with each day's rank + finisher count + difficulty,
  // aggregated server-side (player_days).
  const [days, setDays] = useState(null);
  useEffect(() => {
    let cancelled = false;
    setDays(null);
    Storage.loadPlayerDays(player)
      .then((rows) => { if (!cancelled) setDays(rows || []); })
      .catch(() => { if (!cancelled) setDays([]); });
    return () => { cancelled = true; };
  }, [player]);

  // Pace-chart data: scoped fetch first (cheap), then the field-wide medians
  // (one small cached aggregate) only if this player clears the threshold.
  const [mySplits, setMySplits] = useState(null);
  const [fieldPaceData, setFieldPaceData] = useState(null);
  useEffect(() => {
    setMySplits(null);
    Storage.loadPlayerSplits(player).then(setMySplits);
  }, [player]);
  useEffect(() => {
    if (mySplits && mySplits.length >= MIN_SPLITS_FOR_PACE_CHART && fieldPaceData === null) {
      Storage.loadFieldPace().then(setFieldPaceData).catch(() => {});
    }
  }, [mySplits, fieldPaceData]);

  if (days === null) {
    return (
      <main className="flex-1 flex items-center justify-center text-stone-500">
        Loading…
      </main>
    );
  }

  const entries = days.map(([date, time, rank, total, level]) => ({ date, time, rank, total, level }));
  entries.sort((a, b) => b.date.localeCompare(a.date));

  if (entries.length === 0) {
    return (
      <main className="flex-1 p-4 max-w-2xl w-full mx-auto">
        <button onClick={onBack}
          className="text-sm text-red-700 hover:text-red-900 font-medium mb-3 inline-flex items-center gap-1">
          ← All players
        </button>
        <h2 className="text-2xl font-bold text-stone-800 mb-2"
            style={{ fontFamily: '"Georgia", serif' }}>
          {cleanName(player)}
          {player === currentName && (
            <span className="text-base text-stone-400 font-normal ml-2">(you)</span>
          )}
        </h2>
        <div className="text-stone-500 italic mt-6 text-center">No games played yet.</div>
      </main>
    );
  }

  const times = entries.map(e => e.time);
  const played = times.length;
  const best = Math.min(...times);
  const avg = Math.round(times.reduce((s, t) => s + t, 0) / played * 100) / 100;
  const sortedTimes = [...times].sort((a, b) => a - b);
  const median = sortedTimes.length % 2 === 0
    ? Math.round((sortedTimes[sortedTimes.length / 2 - 1] + sortedTimes[sortedTimes.length / 2]) / 2 * 100) / 100
    : sortedTimes[Math.floor(sortedTimes.length / 2)];

  // Difficulty tier of each played puzzle comes back with the rows (puzzles.level,
  // the server copy of computePuzzleDifficulty), so no puzzle regeneration here.
  const difficultyByDate = {};
  for (const e of entries) {
    difficultyByDate[e.date] = e.level ? { level: e.level } : null;
  }
  const tierStats = DIFFICULTY_ORDER.map((level) => {
    const ts = entries
      .filter((e) => difficultyByDate[e.date]?.level === level)
      .map((e) => e.time);
    if (ts.length === 0) return { level, n: 0 };
    return {
      level,
      n: ts.length,
      best: Math.min(...ts),
      avg: Math.round(ts.reduce((s, t) => s + t, 0) / ts.length * 100) / 100,
    };
  });

  const multiPlayerEntries = entries.filter(e => e.total > 1);
  const wins = multiPlayerEntries.filter(e => e.rank === 1).length;
  const podiums = multiPlayerEntries.filter(e => e.rank <= 3).length;

  // Streaks
  const playedDates = new Set(entries.map(e => e.date));
  const sortedDates = [...playedDates].sort();
  let bestStreak = 0, curStreak = 0, prevDate = null;
  for (const d of sortedDates) {
    if (prevDate !== null) {
      const diffDays = Math.round((dateKeyToUTC(d) - dateKeyToUTC(prevDate)) / 86400000);
      curStreak = diffDays === 1 ? curStreak + 1 : 1;
    } else {
      curStreak = 1;
    }
    if (curStreak > bestStreak) bestStreak = curStreak;
    prevDate = d;
  }

  let currentStreak = 0;
  let cursor = todayKey;
  if (!playedDates.has(cursor)) {
    cursor = utcDateKey(new Date(dateKeyToUTC(cursor) - 86400000));
  }
  while (playedDates.has(cursor)) {
    currentStreak++;
    cursor = utcDateKey(new Date(dateKeyToUTC(cursor) - 86400000));
  }

  // Pace chart: only ready once this player clears the threshold AND the
  // field-wide comparison data has loaded. Below the threshold, or while
  // still loading, paceReady is false and the card just doesn't render.
  const paceReady = mySplits && mySplits.length >= MIN_SPLITS_FOR_PACE_CHART
    && Array.isArray(fieldPaceData) && fieldPaceData.length > 0;
  let myPace = null, fieldPace = null, paceMax = 1, paceTakeaway = null;
  if (paceReady) {
    myPace = buildPaceByPosition(mySplits);
    fieldPace = myPace.map((_, i) => fieldPaceData[i] || { median: null, n: 0 });
    const allVals = [...myPace, ...fieldPace].map((p) => p.median).filter((v) => v != null);
    paceMax = allVals.length ? Math.max(...allVals) : 1;
    let bestIdx = -1, bestAbsGap = -Infinity, bestGap = 0;
    for (let i = 0; i < myPace.length; i++) {
      if (myPace[i].median != null && fieldPace[i].median != null) {
        const gap = myPace[i].median - fieldPace[i].median;
        if (Math.abs(gap) > bestAbsGap) { bestAbsGap = Math.abs(gap); bestIdx = i; bestGap = gap; }
      }
    }
    if (bestIdx >= 0) {
      const label = bestIdx === myPace.length - 1 ? 'last-set hunt' : `${ordinal(bestIdx + 1)}-set find`;
      const mine = myPace[bestIdx].median.toFixed(1);
      const field = fieldPace[bestIdx].median.toFixed(1);
      const who = cleanName(player);
      paceTakeaway = bestGap > 0
        ? <>{who}'s <b>{label}</b> is the slowest part compared with the field — {mine}s vs field {field}s.</>
        : <>{who}'s <b>{label}</b> is where they gain the most ground — {mine}s vs field {field}s.</>;
    }
  }

  return (
    <main className="flex-1 p-3 max-w-2xl w-full mx-auto">
      <button onClick={onBack}
        className="text-sm text-red-700 hover:text-red-900 font-medium mb-3 inline-flex items-center gap-1">
        ← All players
      </button>
      <h2 className="text-2xl font-bold text-stone-800 mb-3"
          style={{ fontFamily: '"Georgia", serif' }}>
        {cleanName(player)}
        {player === currentName && (
          <span className="text-base text-stone-400 font-normal ml-2">(you)</span>
        )}
      </h2>

      <div className="grid grid-cols-3 gap-2 mb-3">
        <StatCard label="Played" value={played} />
        <StatCard label="Best" value={formatMmSs(best)} />
        <StatCard label="Average" value={formatMmSs(avg)} />
        <StatCard label="Median" value={formatMmSs(median)} />
        <StatCard label="Current streak" value={currentStreak}
                  sub={currentStreak === 1 ? 'day' : 'days'}
                  accent="text-red-700" />
        <StatCard label="Best streak" value={bestStreak}
                  sub={bestStreak === 1 ? 'day' : 'days'} />
      </div>

      <div className="bg-white rounded-md shadow-sm p-3 mb-3">
        <div className="text-[10px] text-stone-500 uppercase tracking-wider font-semibold mb-1.5">
          Times by difficulty
        </div>
        <div className="divide-y divide-stone-100">
          {tierStats.map(({ level, n, best: tBest, avg: tAvg }) => {
            const tier = DIFFICULTY_TIERS[level];
            return (
              <div key={level} className="flex items-center justify-between py-1.5 gap-2">
                <span className="text-sm flex items-baseline gap-1.5 min-w-0">
                  <span className="text-red-600" style={{ whiteSpace: 'nowrap', letterSpacing: '0.05em' }}>
                    {'★'.repeat(tier.stars)}<span className="text-stone-300">{'★'.repeat(3 - tier.stars)}</span>
                  </span>
                  <span className="text-stone-700 font-medium">{tier.label}</span>
                </span>
                {n === 0 ? (
                  <span className="text-xs text-stone-300 italic">not played</span>
                ) : (
                  <span className="text-xs text-stone-600 font-mono tabular-nums text-right flex-shrink-0"
                        style={{ fontFamily: '"Menlo", monospace' }}>
                    best {formatMmSs(tBest)} · avg {formatMmSs(tAvg)} · {n}d
                  </span>
                )}
              </div>
            );
          })}
        </div>
      </div>

      {paceReady && (
        <div className="bg-white rounded-md shadow-sm p-3 mb-3">
          <div className="text-[10px] text-stone-500 uppercase tracking-wider font-semibold mb-1.5">
            Where the time goes
            <span className="normal-case font-normal text-stone-400"> · {mySplits.length} timed solves</span>
          </div>
          <div className="flex items-center gap-3 text-[11px] text-stone-500 mb-2">
            <span className="flex items-center gap-1 min-w-0">
              <span className="w-2.5 h-2.5 rounded-sm bg-red-600 inline-block flex-shrink-0" />
              <span className="truncate">{cleanName(player)}</span>
            </span>
            <span className="flex items-center gap-1">
              <span className="w-2.5 h-2.5 rounded-sm bg-stone-300 inline-block" /> Field median
            </span>
          </div>
          <div className="flex items-end gap-2">
            {myPace.map((mine, i) => {
              const field = fieldPace[i];
              const mineH = mine.median != null ? Math.max(4, Math.round((mine.median / paceMax) * 100)) : 0;
              const fieldH = field.median != null ? Math.max(4, Math.round((field.median / paceMax) * 100)) : 0;
              return (
                <div key={i} className="flex-1 flex flex-col items-center">
                  <div className="text-[8px] text-red-700 font-semibold h-3 leading-3">
                    {mine.median != null ? mine.median.toFixed(1) : ''}
                  </div>
                  <div className="flex items-end gap-0.5 w-full justify-center" style={{ height: '84px' }}>
                    <div className="w-2.5 rounded-t bg-red-600" style={{ height: `${mineH}%` }}
                         title={mine.median != null ? `You: ${mine.median.toFixed(1)}s` : 'no data'} />
                    <div className="w-2.5 rounded-t bg-stone-300" style={{ height: `${fieldH}%` }}
                         title={field.median != null ? `Field: ${field.median.toFixed(1)}s` : 'no data'} />
                  </div>
                  <div className="text-[9px] text-stone-400 mt-1">
                    {i === myPace.length - 1 ? 'last' : ordinal(i + 1)}
                  </div>
                </div>
              );
            })}
          </div>
          {paceTakeaway && (
            <p className="text-xs text-stone-600 mt-3 pt-2 border-t border-stone-100 leading-relaxed">
              {paceTakeaway}
            </p>
          )}
        </div>
      )}

      {entries.length >= MIN_SOLVES_FOR_TREND && (
        <MovingAverageChart
          series={[...entries].reverse().map((e) => ({ date: e.date, time: e.time }))}
        />
      )}

      {multiPlayerEntries.length > 0 && (
        <div className="bg-white rounded-md shadow-sm p-3 mb-3">
          <div className="text-[10px] text-stone-500 uppercase tracking-wider font-semibold mb-1">
            Head-to-head
          </div>
          <div className="text-sm text-stone-700">
            <span className="font-semibold">{wins}</span>{' '}
            {wins === 1 ? 'win' : 'wins'}
            <span className="text-stone-400 mx-1">·</span>
            <span className="font-semibold">{podiums}</span> top-3
            <span className="text-stone-400 mx-1">·</span>
            across {multiPlayerEntries.length}{' '}
            multiplayer {multiPlayerEntries.length === 1 ? 'day' : 'days'}
            {wins > 0 && (
              <span className="text-stone-500">
                {' '}({Math.round(100 * wins / multiPlayerEntries.length)}% win rate)
              </span>
            )}
          </div>
        </div>
      )}

      <h3 className="text-xs uppercase tracking-wider text-stone-500 mb-2 px-1 font-semibold">
        Puzzles played
      </h3>
      <div className="bg-white rounded-md shadow-sm divide-y divide-stone-100 overflow-hidden">
        {entries.map((e) => {
          const isBest = e.time === best;
          return (
            <div key={e.date} className="flex items-center justify-between px-4 py-2.5">
              <div className="flex items-center gap-3 min-w-0">
                <span className="text-stone-500 uppercase text-[11px] font-semibold tracking-wider w-9 flex-shrink-0">
                  {shortWeekday(e.date, true)}
                </span>
                <span className="text-sm text-stone-800 font-medium">
                  {formatShortDate(e.date)}
                </span>
                {difficultyByDate[e.date] && (
                  <DifficultyBadge difficulty={difficultyByDate[e.date]}
                                   onClick={onOpenScoring}
                                   className="text-[11px]" />
                )}
                {e.total > 1 && (
                  <span className="text-[11px] text-stone-500">
                    {e.rank === 1 ? '🥇'
                      : e.rank === 2 ? '🥈'
                      : e.rank === 3 ? '🥉'
                      : `#${e.rank} of ${e.total}`}
                  </span>
                )}
              </div>
              <span className={`font-mono tabular-nums text-sm
                               ${isBest ? 'text-red-700 font-semibold' : 'text-stone-700'}`}
                    style={{ fontFamily: '"Menlo", monospace' }}>
                {formatMmSs(e.time)}
                {isBest && <span className="ml-1 text-[10px] uppercase tracking-wider">best</span>}
              </span>
            </div>
          );
        })}
      </div>
    </main>
  );
}

// ===== Weekly Survivor =====
// Arcade weekly: build the biggest set-free board from a freshly shuffled
// deck (random each attempt — a fixed weekly deck would reward memorizing
// the order). Keep or pass each dealt card; 10 passes per run; keeping a
// card that completes a set with two board cards ends the run. Scores
// bucket into ISO weeks (Mon 00:00 UTC reset); leaderboard takes each
// player's best. Every attempt is stored for later analysis.
function SurvivorContent({ name, onPlayerClick }) {
  const week = utcIsoWeekKey();
  const [deck, setDeck] = useState(() => survivorShuffledDeck());
  const [pos, setPos] = useState(0);
  const [board, setBoard] = useState([]);
  const [passes, setPasses] = useState(SURVIVOR_MAX_PASSES);
  const [dead, setDead] = useState(null);        // { card, sets }
  const [saving, setSaving] = useState(false);
  const [weekBoard, setWeekBoard] = useState(null);  // weekly leaderboard rows

  const current = pos < deck.length ? deck[pos] : null;
  const poison = useMemo(() => survivorPoisonSet(board), [board]);
  const remaining = deck.length - pos - (current !== null ? 1 : 0);
  const poisonLeft = useMemo(() => {
    let n = 0;
    for (let i = pos + 1; i < deck.length; i++) if (poison.has(deck[i])) n++;
    return n;
  }, [deck, pos, poison]);

  const refreshWeek = () => { Storage.loadSurvivorWeek(week).then(setWeekBoard); };
  useEffect(refreshWeek, [week]);  // eslint-disable-line react-hooks/exhaustive-deps

  const deckExhausted = current === null && !dead;
  const runOver = Boolean(dead) || deckExhausted;

  // Persist the attempt exactly once when a run ends.
  const savedRef = useRef(false);
  useEffect(() => {
    if (!runOver || savedRef.current || !name) return;
    savedRef.current = true;
    setSaving(true);
    (async () => {
      await Storage.saveSurvivorResult(week, name, board.length, SURVIVOR_MAX_PASSES - passes, board);
      const rows = await Storage.loadSurvivorWeek(week);
      setWeekBoard(rows);
      setSaving(false);
    })();
  }, [runOver, name, week, board, passes]);

  const keep = () => {
    if (current === null || dead) return;
    if (poison.has(current)) {
      const sets = [];
      for (let i = 0; i < board.length; i++)
        for (let j = i + 1; j < board.length; j++)
          if (SURV_THIRD[board[i]][board[j]] === current) sets.push([board[i], board[j], current]);
      setDead({ card: current, sets });
      return;
    }
    setBoard((b) => [...b, current]);
    setPos((p) => p + 1);
  };

  const pass = () => {
    if (current === null || dead || passes <= 0) return;
    setPasses((p) => p - 1);
    setPos((p) => p + 1);
  };

  const reset = () => {
    setDeck(survivorShuffledDeck());
    setPos(0); setBoard([]); setPasses(SURVIVOR_MAX_PASSES); setDead(null);
    savedRef.current = false;
  };

  const killCards = useMemo(() => {
    if (!dead) return new Set();
    const s = new Set();
    for (const trio of dead.sets) for (const c of trio) s.add(c);
    return s;
  }, [dead]);

  const myBest = weekBoard ? weekBoard.find((r) => r.name === name) : null;
  const daysLeft = Math.ceil(msUntilNextUtcMonday() / 86400000);

  return (
    <main className="flex-1 p-3 max-w-md w-full mx-auto">
      <div className="text-center mb-3">
        <h2 className="text-xl font-bold text-stone-900" style={{ fontFamily: '"Georgia", serif' }}>
          Weekly <span className="text-red-700 italic">Puzzle</span>
        </h2>
        <div className="mt-1.5 mb-1">
          <span className="inline-block bg-red-700 text-white text-[10px] uppercase tracking-widest
                           font-bold px-2.5 py-1 rounded-full">
            This week: Survivor
          </span>
        </div>
        <p className="text-[11.5px] text-stone-500 mt-1 leading-snug">
          Build the biggest board with <strong>no set</strong>. Keep or pass each
          card; a kept card that completes a set ends the run. Unlimited tries —
          your best this week counts. A new puzzle type arrives Monday 00:00 UTC
          ({daysLeft} {daysLeft === 1 ? 'day' : 'days'} left).
        </p>
      </div>

      {/* status strip */}
      <div className="bg-white rounded-md shadow-sm flex divide-x divide-stone-100 text-center mb-3">
        <div className="flex-1 py-2">
          <div className="text-lg font-bold text-stone-800 tabular-nums leading-none">{board.length}</div>
          <div className="text-[8.5px] uppercase tracking-wider text-stone-500 font-bold mt-0.5">on board</div>
        </div>
        <div className="flex-1 py-2">
          <div className={`text-lg font-bold tabular-nums leading-none ${passes <= 2 ? 'text-red-700' : 'text-stone-800'}`}>{passes}</div>
          <div className="text-[8.5px] uppercase tracking-wider text-stone-500 font-bold mt-0.5">passes left</div>
        </div>
        <div className="flex-1 py-2">
          <div className="text-lg font-bold text-stone-800 tabular-nums leading-none">
            {poisonLeft}<span className="text-[11px] text-stone-400 font-normal">/{remaining}</span>
          </div>
          <div className="text-[8.5px] uppercase tracking-wider text-stone-500 font-bold mt-0.5">poison in deck</div>
        </div>
        <div className="flex-1 py-2">
          <div className="text-lg font-bold text-stone-800 tabular-nums leading-none">{myBest ? myBest.best : '—'}</div>
          <div className="text-[8.5px] uppercase tracking-wider text-stone-500 font-bold mt-0.5">week best</div>
        </div>
      </div>

      {/* dealt card / end states */}
      {dead ? (
        <div className="bg-white rounded-xl shadow-md border-2 border-red-200 p-4 text-center mb-3">
          <div className="text-3xl mb-1">💀</div>
          <h3 className="text-lg font-bold text-stone-900" style={{ fontFamily: '"Georgia", serif' }}>
            That card made a set.
          </h3>
          <p className="text-sm text-stone-600 mt-1 mb-2">
            You survived to <strong className="text-red-700">{board.length}</strong> cards
            {dead.sets.length > 1 && ` — and it completed ${dead.sets.length} sets at once`}.
          </p>
          <div className="inline-block mb-1" style={{ width: '84px' }}>
            <div style={{ aspectRatio: '4 / 3' }}
                 className="relative w-full rounded-lg border-2 border-red-500 ring-2 ring-red-300 bg-white overflow-hidden shadow">
              <CardBody card={decodeCard(dead.card)} />
            </div>
          </div>
          <p className="text-[11px] text-stone-400 mb-3">
            {saving ? 'saving score…' : `the killing set${dead.sets.length > 1 ? 's are' : ' is'} highlighted below`}
          </p>
          <button onClick={reset}
            className="px-7 py-2.5 bg-red-700 hover:bg-red-800 text-white rounded-md font-semibold transition-colors">
            Play again
          </button>
        </div>
      ) : deckExhausted ? (
        <div className="bg-white rounded-xl shadow-md border-2 border-green-200 p-4 text-center mb-3">
          <div className="text-3xl mb-1">🏆</div>
          <h3 className="text-lg font-bold text-stone-900" style={{ fontFamily: '"Georgia", serif' }}>
            Deck exhausted — you out-survived it!
          </h3>
          <p className="text-sm text-stone-600 mt-1 mb-3">
            {board.length} cards, no set. {saving ? 'Saving…' : 'Remarkable.'}
          </p>
          <button onClick={reset}
            className="px-7 py-2.5 bg-red-700 hover:bg-red-800 text-white rounded-md font-semibold transition-colors">
            Play again
          </button>
        </div>
      ) : (
        <div className="bg-white rounded-xl shadow-md p-4 mb-3">
          <div className="text-[10px] uppercase tracking-wider text-stone-400 font-bold text-center mb-2">
            Card {pos + 1} of {deck.length} — keep it or pass?
          </div>
          <div className="flex items-center justify-center gap-3">
            <button onClick={pass} disabled={passes <= 0}
              className="px-4 py-2.5 rounded-md font-semibold text-sm bg-stone-100 text-stone-600
                         hover:bg-stone-200 disabled:opacity-35 disabled:cursor-not-allowed transition-colors">
              Pass ({passes})
            </button>
            <div style={{ width: '104px' }} className="flex-shrink-0">
              <div style={{ aspectRatio: '4 / 3' }}
                   className="relative w-full rounded-lg border-2 border-stone-300 bg-white overflow-hidden shadow">
                <CardBody card={decodeCard(current)} />
              </div>
            </div>
            <button onClick={keep}
              className="px-4 py-2.5 rounded-md font-semibold text-sm bg-red-700 text-white hover:bg-red-800 transition-colors">
              Keep it
            </button>
          </div>
          <p className="text-[10px] text-stone-400 text-center mt-2 italic">
            no warnings — you have to spot the danger yourself
          </p>
        </div>
      )}

      {/* board */}
      <div className="flex items-baseline justify-between mb-1.5 px-1">
        <span className="text-[11px] uppercase tracking-wider text-stone-500 font-semibold">Your board</span>
        <span className="text-[10px] text-stone-400">{board.length} / 20 possible</span>
      </div>
      <div className="bg-white rounded-md border border-stone-200 shadow-sm p-2 min-h-[80px] mb-4">
        {board.length === 0 && !dead ? (
          <div className="text-center text-stone-300 italic text-sm py-5">empty — keep your first card</div>
        ) : (
          <div className="grid grid-cols-5 gap-1.5">
            {board.map((c) => (
              <div key={c} style={{ aspectRatio: '4 / 3' }}
                   className={`relative w-full rounded border bg-white overflow-hidden shadow-sm transition-all
                              ${killCards.has(c) ? 'border-red-500 ring-2 ring-red-300' : 'border-stone-200'}
                              ${dead && !killCards.has(c) ? 'opacity-35' : ''}`}>
                <CardBody card={decodeCard(c)} />
              </div>
            ))}
            {dead && (
              <div style={{ aspectRatio: '4 / 3' }}
                   className="relative w-full rounded border-2 border-red-500 ring-2 ring-red-300 bg-red-50 overflow-hidden shadow">
                <CardBody card={decodeCard(dead.card)} />
              </div>
            )}
          </div>
        )}
      </div>

      {/* weekly leaderboard */}
      <div className="flex items-baseline justify-between mb-1.5 px-1">
        <span className="text-[11px] uppercase tracking-wider text-stone-500 font-semibold">
          This week's leaderboard
        </span>
        <span className="text-[10px] text-stone-400">{week} · best of unlimited tries</span>
      </div>
      <div className="bg-white rounded-md shadow-sm overflow-hidden mb-3">
        {weekBoard === null ? (
          <div className="text-center text-stone-400 text-sm py-4">Loading…</div>
        ) : weekBoard.length === 0 ? (
          <div className="text-center text-stone-400 text-sm italic py-4">
            No runs yet this week — set the bar!
          </div>
        ) : (
          weekBoard.slice(0, 10).map((r, i) => {
            const isMe = r.name === name;
            const medal = i === 0 ? '🥇' : i === 1 ? '🥈' : i === 2 ? '🥉' : null;
            return (
              <div key={r.name}
                   className={`flex items-center justify-between px-3 py-2 border-t border-stone-100 first:border-t-0
                              ${isMe ? 'bg-red-50' : ''}`}>
                <span className="flex items-center gap-2 min-w-0">
                  <span className="text-base w-5 inline-block text-center flex-shrink-0">
                    {medal || <span className="text-stone-400 text-sm">{i + 1}</span>}
                  </span>
                  <button onClick={() => onPlayerClick(r.name)}
                          className={`text-sm font-medium truncate hover:underline underline-offset-2 text-left
                                     ${isMe ? 'text-red-800' : 'text-stone-800'}`}>
                    {cleanName(r.name)}{isMe && <span className="text-stone-400 font-normal"> (you)</span>}
                  </button>
                </span>
                <span className="text-sm flex-shrink-0 ml-2">
                  <span className="font-bold text-stone-800 tabular-nums">{r.best}</span>
                  <span className="text-stone-400 text-[11px]"> cards · {r.attempts} {r.attempts === 1 ? 'try' : 'tries'}</span>
                </span>
              </div>
            );
          })
        )}
      </div>

      <p className="text-[10px] text-stone-400 text-center leading-relaxed px-2">
        "Poison in deck" counts the undealt cards that would complete a set with a
        pair on your board right now. The mathematical ceiling is 20 cards
        (Pellegrino, 1971) — any 21 must contain a set. Even a perfect player
        averages ~14.
      </p>
    </main>
  );
}

// ===== Scoring explanation page =====
// ===== How to play =====
const HOWTO_SET = [
  { color: 'red', shape: 'oval', shading: 'solid', number: 1 },
  { color: 'green', shape: 'oval', shading: 'solid', number: 2 },
  { color: 'purple', shape: 'oval', shading: 'solid', number: 3 },
];
const HOWTO_SET2 = [
  { color: 'red', shape: 'diamond', shading: 'open', number: 2 },
  { color: 'green', shape: 'squiggle', shading: 'striped', number: 2 },
  { color: 'purple', shape: 'oval', shading: 'solid', number: 2 },
];
const HOWTO_NOT = [
  { color: 'red', shape: 'squiggle', shading: 'striped', number: 1 },
  { color: 'red', shape: 'diamond', shading: 'striped', number: 2 },
  { color: 'green', shape: 'oval', shading: 'striped', number: 3 },
];
function HowToRow({ cards, ok, lines }) {
  return (
    <div className={`rounded-lg border p-3 mb-3 ${ok ? 'border-emerald-300 bg-emerald-50/60' : 'border-red-200 bg-red-50/60'}`}>
      <div className="grid grid-cols-3 gap-2 max-w-sm mb-2.5">
        {cards.map((c, i) => <MiniCard key={i} card={c} />)}
      </div>
      <p className={`text-sm font-semibold mb-1 ${ok ? 'text-emerald-800' : 'text-red-800'}`}>{ok ? 'This is a SET' : 'Not a SET'}</p>
      <ul className="text-sm text-stone-700 space-y-0.5">
        {lines.map((l, i) => <li key={i}>{l}</li>)}
      </ul>
    </div>
  );
}
function HowToContent({ onBack, onPlay }) {
  const h3 = 'font-semibold text-stone-800 text-lg mb-1.5 mt-6';
  return (
    <main className="flex-1 p-3 max-w-2xl w-full mx-auto">
      <button onClick={onBack}
        className="text-sm text-red-700 hover:text-red-900 font-medium mb-3 inline-flex items-center gap-1">
        ← Back
      </button>
      <h2 className="text-2xl font-bold text-stone-800 mb-2" style={{ fontFamily: '"Georgia", serif' }}>
        How to play
      </h2>
      <p className="text-stone-700 leading-relaxed">
        Every day there's one new puzzle, the same for everyone: 12 cards with exactly
        6 SETs hidden in them. Find all 6 as fast as you can.
      </p>

      <h3 className={h3} style={{ fontFamily: '"Georgia", serif' }}>Every card has four features</h3>
      <ul className="text-stone-700 space-y-1">
        <li><strong>Number:</strong> one, two or three shapes</li>
        <li><strong>Shape:</strong> oval, diamond or squiggle</li>
        <li><strong>Color:</strong> red, green or purple</li>
        <li><strong>Shading:</strong> solid, striped or empty</li>
      </ul>

      <h3 className={h3} style={{ fontFamily: '"Georgia", serif' }}>What makes a SET</h3>
      <p className="text-stone-700 leading-relaxed mb-3">
        A SET is <strong>3 cards</strong> where each feature is either <strong>all the same</strong> or
        <strong> all different</strong> across the three cards.
      </p>
      <HowToRow cards={HOWTO_SET} ok lines={[
        'Number: 1, 2, 3 (all different)', 'Shape: all ovals (all the same)',
        'Color: red, green, purple (all different)', 'Shading: all solid (all the same)']} />
      <HowToRow cards={HOWTO_SET2} ok lines={[
        'Number: two on each card (all the same)', 'Shape, color and shading: all different']} />
      <HowToRow cards={HOWTO_NOT} ok={false} lines={[
        'Color: red, red, green. Two match and one is different, so it fails.',
        'Number, shape and shading are fine, but one bad feature is enough.']} />
      <p className="text-sm text-stone-600 leading-relaxed">
        <strong>Tip:</strong> if two cards share a feature and the third doesn't, it's not a SET.
        Any two cards have exactly one card that completes their SET, so pick two and picture the third.
      </p>

      <h3 className={h3} style={{ fontFamily: '"Georgia", serif' }}>Playing the daily puzzle</h3>
      <ul className="text-stone-700 space-y-1.5 list-disc pl-5">
        <li>The clock starts when the puzzle opens. It stays hidden until you finish.</li>
        <li>Tap three cards to pick a SET. A wrong pick flashes "Not a SET"; keep going.</li>
        <li>SETs you find appear in the "SETs Found" box. Find all 6 to finish.</li>
        <li>You can pause any time. The clock stops while paused.</li>
        <li>Your time goes on the leaderboard. Play past days in the <strong>Archive</strong>.</li>
      </ul>

      {onPlay && (
        <div className="text-center mt-8 mb-4">
          <button onClick={onPlay}
            className="px-8 py-3 bg-red-700 hover:bg-red-800 text-white rounded-md font-semibold transition-colors shadow-sm">
            Play today's puzzle
          </button>
        </div>
      )}
    </main>
  );
}

// ===== Difficulty page =====
// Kept to what matters: the two causes, the formula with its weights drawn to
// scale, and what each rating looks like. "Variety" is avgVars. The formula is
// computePuzzleDifficulty's with the 0-10 scaling multiplied out (x5).
// Averages are over 2.3M random 6-SET puzzles (the 1,635 daily ones match);
// full ranges there: variety 1.33-2.33 / 2.17-3.00 / 2.83-4.00, decoys 0-3 at
// every rating. Times come from the Dec 2026 check described above
// computePuzzleDifficulty, scaled to a player whose usual time is 2:00.
// [level, score, variety, decoys, seconds]
const DIFFICULTY_ROWS = [
  ['easy', `< ${SCORE_CUT_EASY}`, '2.2', '1.0', 100],
  ['medium', `${SCORE_CUT_EASY}–${SCORE_CUT_HARD}`, '2.7', '1.1', 124],
  ['hard', `≥ ${SCORE_CUT_HARD}`, '3.1', '1.7', 139],
];
// Points each variable adds to the 0-10 score, per unit.
const VARIETY_POINTS = 5;
const DECOY_POINTS = 0.705;
const LOW_VARIETY_SET = [1, 2, 3].map((number) => ({ color: 'red', shape: 'oval', shading: 'solid', number }));
const HIGH_VARIETY_SET = [
  { color: 'red', shape: 'diamond', shading: 'solid', number: 1 },
  { color: 'green', shape: 'squiggle', shading: 'striped', number: 2 },
  { color: 'purple', shape: 'oval', shading: 'open', number: 3 },
];
function ScoringContent({ onBack }) {
  const h3 = 'font-semibold text-stone-800 text-lg mb-2 mt-7';
  const body = 'text-stone-700 text-[15px] leading-relaxed';
  const serif = { fontFamily: '"Georgia", serif' };
  const mono = { fontFamily: '"Menlo", monospace' };
  return (
    <main className="flex-1 p-3 max-w-md w-full mx-auto">
      <button onClick={onBack}
        className="text-sm text-red-700 hover:text-red-900 font-medium mb-3 inline-flex items-center gap-1">
        ← Back
      </button>
      <h2 className="text-2xl font-bold text-stone-800 mb-2" style={serif}>What makes a puzzle hard</h2>

      <p className={body}>
        <strong className="text-red-700">Variety</strong> is how many of the four features (color,
        shape, shading, number) differ within a SET, averaged over all 6 SETs. The more that
        differ, the harder a SET is to spot.
      </p>
      <div className="grid grid-cols-2 gap-4 mt-2.5">
        {[['1 feature differs', LOW_VARIETY_SET], ['4 features differ', HIGH_VARIETY_SET]].map(([label, cards]) => (
          <div key={label}>
            <div className="grid grid-cols-3 gap-1">
              {cards.map((c, i) => <MiniCard key={i} card={c} />)}
            </div>
            <p className="text-xs text-stone-500 mt-1.5 text-center">{label}</p>
          </div>
        ))}
      </div>
      <p className={`${body} mt-4`}>
        <strong className="text-stone-900">Decoys</strong> are cards that aren't in any SET.
      </p>

      <h3 className={h3} style={serif}>The formula</h3>
      <div className="text-center text-[13px] text-stone-600 whitespace-nowrap" style={mono}>
        score = <span className="font-bold text-red-700">{VARIETY_POINTS} × variety</span>
        {' + '}<span className="font-bold text-stone-900">{DECOY_POINTS} × decoys</span>{' − 9.04'}
      </div>
      <div className="mt-4 space-y-2">
        {[['+1 variety', VARIETY_POINTS, 'bg-red-700', 'text-red-700'],
          ['+1 decoy', DECOY_POINTS, 'bg-stone-800', 'text-stone-900']].map(([label, pts, bar, text]) => (
          <div key={label} className="flex items-center text-[13px]">
            <span className={`w-20 flex-shrink-0 font-semibold ${text}`}>{label}</span>
            <span className="flex-1 flex items-center">
              <span className={`h-6 ${bar}`} style={{ width: `${(pts / VARIETY_POINTS) * 74}%` }} aria-hidden="true" />
              <span className="pl-2 whitespace-nowrap tabular-nums text-stone-700">+{pts.toFixed(1)} points</span>
            </span>
          </div>
        ))}
      </div>

      <h3 className={h3} style={serif}>The ratings</h3>
      <table className="w-full text-[13.5px] border-y border-stone-200">
        <thead>
          <tr className="text-[11.5px] text-stone-500">
            <th className="py-1.5 text-left font-medium">Rating</th>
            {['Score', 'Variety', 'Decoys', 'Time*'].map((h) => (
              <th key={h} className="py-1.5 pl-1.5 text-right font-medium">{h}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {DIFFICULTY_ROWS.map(([level, score, variety, decoys, secs]) => (
            <tr key={level} className="border-t border-stone-200 tabular-nums whitespace-nowrap text-stone-800">
              <td className="py-2"><DifficultyBadge difficulty={{ level }} showLabel /></td>
              <td className="py-2 pl-1.5 text-right">{score}</td>
              <td className="py-2 pl-1.5 text-right">{variety}</td>
              <td className="py-2 pl-1.5 text-right">{decoys}</td>
              <td className="py-2 pl-1.5 text-right">{formatCompact(secs)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="text-xs text-stone-500 mt-1.5">Scores run 0–10. Variety and decoys are averages.<br />*For a player who usually takes 2:00.</p>
    </main>
  );
}

// ===== Groups: join / create sheet =====
// Bottom sheet opened from the Leaderboard ("+ Join or create", or the
// discreet link for players in no group) and from a /j/CODE link when the
// player already has a name.
// ===== Feedback box =====
// A small sheet for teachers and students to suggest changes. Messages go to
// the feedback table (submit_feedback); nobody else can read them.
const FEEDBACK_ROLES = [['student', 'Student'], ['teacher', 'Teacher'], ['other', 'Other']];
function FeedbackSheet({ name, view, onClose }) {
  const [role, setRole] = useState(null);
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [sent, setSent] = useState(false);

  useEffect(() => {
    const onKey = (e) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const trimmed = message.trim();
  const valid = role && trimmed.length >= 3 && trimmed.length <= 1000;
  const send = async () => {
    if (busy || !valid) return;
    setBusy(true); setError(null);
    try {
      const r = await Storage.submitFeedback(name, role, trimmed, view);
      if (r === 'ok') { setSent(true); setBusy(false); return; }
      setError(r === 'limited' ? "Thanks! We've had a lot of feedback today. Please try again tomorrow."
             : 'Please write a little more (3 to 1000 characters).');
    } catch { setError("Couldn't reach the server. Check your connection and try again."); }
    setBusy(false);
  };

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center">
      <div className="absolute inset-0 bg-stone-900/45" onClick={onClose} />
      <div role="dialog" aria-modal="true" aria-labelledby="feedback-title"
           className="relative w-full max-w-md bg-white rounded-t-2xl px-4 pt-2.5 pb-7 flex flex-col gap-3.5
                      max-h-[92vh] overflow-y-auto">
        <div className="self-center w-10 h-1 rounded bg-stone-300" />
        <div className="flex justify-between items-center">
          <h2 id="feedback-title" className="text-xl font-bold" style={{ fontFamily: '"Georgia", serif' }}>
            {sent ? 'Thank you!' : 'Send feedback'}
          </h2>
          <button onClick={onClose} aria-label="Close"
            className="w-9 h-9 rounded-full bg-stone-100 text-stone-600 flex items-center justify-center hover:bg-stone-200">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"
                 strokeLinecap="round" aria-hidden="true"><path d="M6 6l12 12" /><path d="M18 6L6 18" /></svg>
          </button>
        </div>

        {sent ? (
          <>
            <p className="text-sm text-stone-700 leading-snug">
              Your feedback was sent. We read every message and use it to improve the Daily SET.
            </p>
            <button onClick={onClose}
              className="h-12 rounded-[10px] bg-red-700 hover:bg-red-800 text-white text-[15px] font-semibold transition-colors">
              Done
            </button>
          </>
        ) : (
          <>
            <div className="flex flex-col gap-1.5">
              <div className="text-[13px] font-semibold text-stone-700">I'm a…</div>
              <div className="flex gap-2" role="radiogroup" aria-label="I'm a">
                {FEEDBACK_ROLES.map(([k, label]) => (
                  <ScopeChip key={k} active={role === k} onClick={() => { setRole(k); setError(null); }}>
                    {label}
                  </ScopeChip>
                ))}
              </div>
            </div>
            <div className="flex flex-col gap-1.5">
              <label htmlFor="feedback-msg" className="text-[13px] font-semibold text-stone-700">
                What should we change or fix?
              </label>
              <textarea id="feedback-msg" value={message} maxLength={1000} rows={5}
                onChange={(e) => { setMessage(e.target.value); setError(null); }}
                placeholder="Ideas, problems, anything you'd like to be different."
                className="px-3 py-2.5 rounded-lg border border-stone-300 text-[15px] leading-snug resize-none
                           focus:outline-none focus:ring-2 focus:ring-red-500" />
              <div className="text-[11.5px] text-stone-500 leading-snug">
                {name ? <>Sent as <strong>{cleanName(name)}</strong>. </> : null}
                Please don't include personal details like your full name, email or school.
              </div>
            </div>
            {error && <p className="text-sm text-red-700">{error}</p>}
            <button onClick={send} disabled={busy || !valid}
              className="h-12 rounded-[10px] bg-red-700 hover:bg-red-800 text-white text-[15px] font-semibold
                         disabled:opacity-50 disabled:cursor-not-allowed transition-colors">
              {busy ? 'Sending…' : 'Send'}
            </button>
          </>
        )}
      </div>
    </div>
  );
}

function JoinSheet({ name, initialCode, initialMode = 'join', onClose, onJoined, onCreated }) {
  const [mode, setMode] = useState(initialMode);
  const [codeInput, setCodeInput] = useState(initialCode ? prettyGroupCode(initialCode) : '');
  const [preview, setPreview] = useState(null);   // { code, info } info null = no such group
  const [groupName, setGroupName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const code = normGroupCode(codeInput);

  useEffect(() => {
    const onKey = (e) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  useEffect(() => {
    setError(null);
    if (code.length !== 6) { setPreview(null); return; }
    let cancelled = false;
    const t = setTimeout(() => {
      Storage.lookupGroup(code)
        .then((info) => { if (!cancelled) setPreview({ code, info: info || null }); })
        .catch(() => { if (!cancelled) setPreview(null); });
    }, 150);
    return () => { cancelled = true; clearTimeout(t); };
  }, [code]);

  const join = async () => {
    if (busy || code.length !== 6) return;
    setBusy(true); setError(null);
    try {
      const r = await Storage.joinGroup(name, code);
      if (r?.status === 'ok') { onJoined(r.group); return; }
      setError(JOIN_ERRORS[r?.status] || 'Something went wrong. Try again.');
    } catch { setError("Couldn't reach the server. Check your connection and try again."); }
    setBusy(false);
  };

  const trimmedGroup = groupName.trim().replace(/\s+/g, ' ');
  const groupValid = trimmedGroup.length > 0 && trimmedGroup.length <= 40 && !nameIsBlocked(trimmedGroup);
  const create = async () => {
    if (busy || !groupValid) return;
    setBusy(true); setError(null);
    try {
      const r = await Storage.createGroup(name, trimmedGroup);
      if (r?.status === 'ok') { onCreated(r.group); return; }
      setError(r?.status === 'invalid' ? "That name can't be used. Try another."
             : r?.status === 'limit' ? 'You already own 25 groups, the maximum.'
             : JOIN_ERRORS[r?.status] || 'Something went wrong. Try again.');
    } catch { setError("Couldn't reach the server. Check your connection and try again."); }
    setBusy(false);
  };

  const info = preview?.code === code ? preview.info : undefined;  // undefined = not looked up yet

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center">
      <div className="absolute inset-0 bg-stone-900/45" onClick={onClose} />
      <div role="dialog" aria-modal="true" aria-labelledby="join-title"
           className="relative w-full max-w-md bg-white rounded-t-2xl px-4 pt-2.5 pb-7 flex flex-col gap-3.5
                      max-h-[92vh] overflow-y-auto">
        <div className="self-center w-10 h-1 rounded bg-stone-300" />
        <div className="flex justify-between items-center">
          <h2 id="join-title" className="text-xl font-bold" style={{ fontFamily: '"Georgia", serif' }}>
            {mode === 'join' ? 'Join a group' : 'Start a group'}
          </h2>
          <button onClick={onClose} aria-label="Close"
            className="w-9 h-9 rounded-full bg-stone-100 text-stone-600 flex items-center justify-center hover:bg-stone-200">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"
                 strokeLinecap="round" aria-hidden="true"><path d="M6 6l12 12" /><path d="M18 6L6 18" /></svg>
          </button>
        </div>

        {mode === 'join' ? (
          <>
            <div className="flex flex-col gap-1.5">
              <label htmlFor="group-code" className="text-[13px] font-semibold text-stone-700">Group code</label>
              <input id="group-code" type="text" value={codeInput} autoComplete="off" autoCapitalize="characters"
                spellCheck={false} autoFocus={!initialCode} maxLength={9}
                onChange={(e) => setCodeInput(e.target.value)}
                onKeyDown={(e) => { if (e.key === 'Enter') join(); }}
                placeholder="ABC 123"
                className="h-[52px] px-3.5 rounded-[10px] border-2 border-stone-800 text-2xl font-bold uppercase
                           tracking-[0.14em] text-stone-900 placeholder:text-stone-300 focus:outline-none
                           focus:ring-2 focus:ring-red-500"
                style={{ fontFamily: '"Menlo", monospace' }} />
              <div className="text-[11.5px] text-stone-500">Ask your teacher or group owner for it.</div>
            </div>

            {code.length === 6 && info && (
              <div className="flex gap-3 items-center p-3 rounded-[10px] bg-green-50 border border-green-200">
                <div className="w-9 h-9 rounded-full bg-green-800 text-white flex items-center justify-center flex-shrink-0">
                  <GroupIcon size={18} />
                </div>
                <div className="leading-tight min-w-0">
                  <div className="text-sm font-bold truncate">{info.name}</div>
                  <div className="text-xs text-stone-600 truncate">
                    Started by {cleanName(info.owner)} · {info.size} member{info.size === 1 ? '' : 's'}
                  </div>
                </div>
              </div>
            )}
            {code.length === 6 && info === null && !error && (
              <p className="text-sm text-red-700">{JOIN_ERRORS.not_found}</p>
            )}
            {error && <p className="text-sm text-red-700">{error}</p>}

            <button onClick={join} disabled={busy || code.length !== 6 || info === null}
              className="h-12 rounded-[10px] bg-red-700 hover:bg-red-800 text-white text-[15px] font-semibold
                         disabled:opacity-50 disabled:cursor-not-allowed transition-colors">
              {busy ? 'Joining…' : info ? `Join ${info.name}` : 'Join'}
            </button>

            <div className="flex items-center gap-2.5 text-stone-400 text-xs">
              <div className="flex-1 h-px bg-stone-200" />or<div className="flex-1 h-px bg-stone-200" />
            </div>
            <button onClick={() => { setMode('create'); setError(null); }}
              className="h-[46px] rounded-[10px] border border-stone-300 bg-white text-stone-800 text-sm font-semibold
                         hover:bg-stone-50">
              Start your own group
            </button>
            <div className="text-[11.5px] text-stone-500 text-center leading-snug">
              For a class, a family or a group of friends. You can be in more than one.
            </div>
          </>
        ) : (
          <>
            <div className="flex flex-col gap-1.5">
              <label htmlFor="group-name" className="text-[13px] font-semibold text-stone-700">Group name</label>
              <input id="group-name" type="text" value={groupName} maxLength={40} autoFocus
                onChange={(e) => { setGroupName(e.target.value); setError(null); }}
                onKeyDown={(e) => { if (e.key === 'Enter') create(); }}
                placeholder="e.g. 4th period"
                className="h-11 px-3 rounded-lg border border-stone-300 text-[15px] focus:outline-none
                           focus:ring-2 focus:ring-red-500" />
              <div className="text-[11.5px] text-stone-500 leading-snug">
                You'll get a code and a link to share. You own the group as <strong>{cleanName(name)}</strong>.
              </div>
            </div>
            {trimmedGroup && nameIsBlocked(trimmedGroup) && (
              <p className="text-sm text-red-700">That name isn't allowed. Please choose another.</p>
            )}
            {error && <p className="text-sm text-red-700">{error}</p>}
            <button onClick={create} disabled={busy || !groupValid}
              className="h-12 rounded-[10px] bg-red-700 hover:bg-red-800 text-white text-[15px] font-semibold
                         disabled:opacity-50 disabled:cursor-not-allowed transition-colors">
              {busy ? 'Creating…' : 'Create group'}
            </button>
            <button onClick={() => { setMode('join'); setError(null); }}
              className="text-sm text-stone-600 hover:text-stone-800 py-1">
              ‹ I have a code
            </button>
          </>
        )}
      </div>
    </div>
  );
}

// ===== Groups: group page =====
// Owner: rename, copy link, issue a new code, remove members, delete.
// Member: see the code and roster, leave. justCreated shows the "ready"
// card with the big code first (right after creating).
function CopyButton({ text, label = 'Copy', copiedLabel = 'Copied ✓', className = '' }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch { /* clipboard blocked; the text is selectable */ }
  };
  return <button onClick={copy} className={className}>{copied ? copiedLabel : label}</button>;
}

// "Invite": the phone's share sheet when there is one (Messages, WhatsApp,
// email...), otherwise copy the join link. The link works for people who have
// never played: they land on the name screen with "You're joining <group>".
function InviteButton({ group, className = '', label = 'Invite' }) {
  const [copied, setCopied] = useState(false);
  const url = groupLink(group.code);
  const invite = async () => {
    const text = `Join "${group.name}" on The Daily SET Puzzle`;
    if (typeof navigator !== 'undefined' && navigator.share) {
      try { await navigator.share({ title: 'The Daily SET Puzzle', text, url }); return; }
      catch (e) { if (e && e.name === 'AbortError') return; }
    }
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch { /* clipboard blocked; the link is shown on the group page */ }
  };
  return (
    <button onClick={invite} className={`inline-flex items-center justify-center gap-1.5 ${className}`}>
      <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"
           strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M12 3v12" /><path d="M7 8l5-5 5 5" /><path d="M5 13v6a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-6" />
      </svg>
      {copied ? 'Link copied ✓' : label}
    </button>
  );
}

function GroupPage({ group, name, todayKey, justCreated, onDismissCreated, onBack,
                     onGroupUpdated, onGroupGone, onPlayerClick }) {
  const [today, setToday] = useState(null);       // name(lower) -> time
  const [renaming, setRenaming] = useState(false);
  const [newName, setNewName] = useState(group.name);
  const [confirm, setConfirm] = useState(null);   // 'code' | 'delete' | 'leave' | {remove: name}
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [showAll, setShowAll] = useState(false);

  useEffect(() => {
    let cancelled = false;
    Storage.loadLeaderboard(todayKey).then((rows) => {
      if (cancelled) return;
      const m = {};
      for (const [n, r] of Object.entries(rows || {})) m[n.toLowerCase()] = r.time;
      setToday(m);
    }).catch(() => {});
    return () => { cancelled = true; };
  }, [todayKey]);

  const run = async (fn, after) => {
    if (busy) return;
    setBusy(true); setError(null);
    try {
      const r = await fn();
      if (r?.status === 'ok') { setConfirm(null); after(r); }
      else setError(r?.status === 'invalid' ? "That name can't be used. Try another."
                  : r?.status === 'not_owner' ? 'Only the owner can do that.'
                  : r?.status === 'owner' ? 'You own this group. Delete it instead.'
                  : r?.status === 'not_found' ? 'This group no longer exists.'
                  : JOIN_ERRORS[r?.status] || 'Something went wrong. Try again.');
    } catch (e) {
      // 404 = the server function isn't deployed yet (group_leave / group_admin).
      setError(/ 404\b/.test(String(e?.message))
        ? "This isn't switched on yet. Try again later."
        : "Couldn't reach the server. Check your connection and try again.");
    }
    setBusy(false);
  };

  const link = groupLink(group.code);
  const owner = group.isOwner;
  const finishedCount = today ? group.members.filter((m) => today[m.toLowerCase()] != null).length : 0;
  const LIMIT = 12;
  const members = showAll ? group.members : group.members.slice(0, LIMIT);
  const btn2 = 'h-9 px-3 rounded-lg border border-stone-300 bg-white text-stone-700 text-xs font-semibold hover:bg-stone-50';

  if (justCreated) {
    return (
      <main className="flex-1 p-3 max-w-md w-full mx-auto flex flex-col gap-3">
        <button onClick={onBack} className="self-start text-[13px] font-semibold text-red-700 hover:text-red-900">‹ Leaderboard</button>
        <div className="bg-white rounded-xl shadow-sm px-4 py-5 flex flex-col gap-4">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-full bg-green-100 text-green-800 flex items-center justify-center flex-shrink-0">
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4"
                   strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5" /></svg>
            </div>
            <div className="min-w-0">
              <div className="text-xl font-bold truncate" style={{ fontFamily: '"Georgia", serif' }}>{group.name} is ready</div>
              <div className="text-xs text-stone-500">You own this group as {cleanName(name)}</div>
            </div>
          </div>
          <div className="text-center px-3 py-4 rounded-[10px] bg-stone-100 border border-stone-200">
            <div className="text-[11px] font-bold tracking-widest text-stone-500">JOIN CODE</div>
            <div className="text-[40px] font-bold tracking-[0.12em] mt-1 leading-none"
                 style={{ fontFamily: '"Menlo", monospace' }}>{prettyGroupCode(group.code)}</div>
            <div className="text-xs text-stone-500 mt-2">Put it on the board. It never expires.</div>
          </div>
          <InviteButton group={group} label="Send invite link"
            className="h-12 rounded-lg bg-stone-800 hover:bg-stone-900 text-white text-[15px] font-semibold" />
          <div className="flex flex-col gap-1.5">
            <label htmlFor="group-link" className="text-xs font-semibold text-stone-700">Or copy the link</label>
            <div className="flex gap-2">
              <input id="group-link" readOnly value={link.replace('https://', '')} onFocus={(e) => e.target.select()}
                className="flex-1 min-w-0 h-11 px-3 rounded-lg border border-stone-300 bg-stone-50 text-sm text-stone-700"
                style={{ fontFamily: '"Menlo", monospace' }} />
              <CopyButton text={link}
                className="h-11 px-4 rounded-lg bg-stone-800 hover:bg-stone-900 text-white text-[13px] font-semibold flex-shrink-0" />
            </div>
          </div>
          <div className="text-[12.5px] text-stone-700 leading-normal flex flex-col gap-1.5">
            <div className="font-semibold">How people join</div>
            <div>New players: open the link, pick a first name or nickname, and they're in. They don't need to have played before.</div>
            <div>Already playing: Leaderboard › Join or create › type the code.</div>
          </div>
          <button onClick={onDismissCreated}
            className="h-[46px] rounded-lg bg-red-700 hover:bg-red-800 text-white text-[15px] font-semibold">
            Open group page
          </button>
        </div>
      </main>
    );
  }

  return (
    <main className="flex-1 p-3 max-w-md w-full mx-auto flex flex-col gap-2.5">
      <button onClick={onBack} className="self-start text-[13px] font-semibold text-red-700 hover:text-red-900">‹ Leaderboard</button>

      <div className="bg-white rounded-xl shadow-sm p-3.5 flex flex-col gap-3">
        {renaming ? (
          <div className="flex flex-col gap-2">
            <label htmlFor="rename-group" className="text-xs font-semibold text-stone-700">Group name</label>
            <input id="rename-group" value={newName} maxLength={40} autoFocus
              onChange={(e) => setNewName(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') run(() => Storage.updateGroup(name, group.id, 'rename', newName.trim()),
                  (r) => { onGroupUpdated(r.group); setRenaming(false); });
                if (e.key === 'Escape') setRenaming(false);
              }}
              className="h-10 px-3 rounded-lg border border-stone-300 text-[15px] focus:outline-none focus:ring-2 focus:ring-red-500" />
            <div className="flex gap-2">
              <button disabled={busy || !newName.trim()}
                onClick={() => run(() => Storage.updateGroup(name, group.id, 'rename', newName.trim()),
                  (r) => { onGroupUpdated(r.group); setRenaming(false); })}
                className="h-9 px-4 rounded-lg bg-red-700 hover:bg-red-800 text-white text-xs font-semibold disabled:opacity-50">
                Save
              </button>
              <button onClick={() => { setRenaming(false); setNewName(group.name); setError(null); }} className={btn2}>Cancel</button>
            </div>
          </div>
        ) : (
          <div className="flex justify-between items-start gap-2">
            <div className="min-w-0">
              <h2 className="text-[22px] font-bold leading-tight break-words" style={{ fontFamily: '"Georgia", serif' }}>{group.name}</h2>
              <div className="text-xs text-stone-500 mt-0.5">
                {group.members.length} member{group.members.length === 1 ? '' : 's'}
                {' · '}{owner ? 'you own this group' : `started by ${cleanName(group.owner)}`}
              </div>
            </div>
            {owner && (
              <button onClick={() => { setNewName(group.name); setRenaming(true); }} className={`${btn2} flex-shrink-0 h-8`}>Rename</button>
            )}
          </div>
        )}

        <div className="flex items-center gap-2 p-2.5 rounded-lg bg-stone-100">
          <div className="flex-1 min-w-0">
            <div className="text-[10.5px] font-bold tracking-widest text-stone-500">JOIN CODE</div>
            <div className="text-xl font-bold tracking-[0.1em]" style={{ fontFamily: '"Menlo", monospace' }}>
              {prettyGroupCode(group.code)}
            </div>
          </div>
          <InviteButton group={group}
            className="h-9 px-3 rounded-lg bg-stone-800 hover:bg-stone-900 text-white text-xs font-semibold flex-shrink-0" />
          {owner && (
            <button onClick={() => setConfirm('code')} className={`${btn2} flex-shrink-0 flex items-center gap-1`}>
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"
                   strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M20 11a8 8 0 0 0-14.3-4.9L4 8" /><path d="M4 4v4h4" />
                <path d="M4 13a8 8 0 0 0 14.3 4.9L20 16" /><path d="M20 20v-4h-4" />
              </svg>
              New code
            </button>
          )}
        </div>
        {confirm === 'code' ? (
          <div className="flex items-center gap-2 flex-wrap text-xs text-stone-700">
            <span className="flex-1 min-w-[10rem]">Issue a new code? The current one stops working. Everyone already in stays in.</span>
            <button disabled={busy} onClick={() => run(() => Storage.updateGroup(name, group.id, 'new_code'), (r) => onGroupUpdated(r.group))}
              className="h-8 px-3 rounded-lg bg-stone-800 text-white font-semibold disabled:opacity-50">New code</button>
            <button onClick={() => setConfirm(null)} className={`${btn2} h-8`}>Cancel</button>
          </div>
        ) : owner && (
          <div className="text-[11.5px] text-stone-500 leading-snug">A new code stops the old one working. Everyone already in stays in.</div>
        )}
      </div>

      {error && <div className="text-sm text-red-700 bg-red-50 border border-red-200 rounded-md px-3 py-2">{error}</div>}

      <div className="bg-white rounded-xl shadow-sm overflow-hidden">
        <div className="flex justify-between px-3.5 py-2.5 bg-stone-50 border-b border-stone-200 text-[10.5px] font-bold tracking-wider text-stone-500">
          <span>MEMBERS</span>
          <span>TODAY{today ? ` · ${finishedCount} of ${group.members.length}` : ''}</span>
        </div>
        {members.map((m) => {
          const t = today ? today[m.toLowerCase()] : undefined;
          const isMe = m === name;
          const isOwnerRow = m.toLowerCase() === String(group.owner).toLowerCase();
          const confirming = confirm && confirm.remove === m;
          return (
            <div key={m} className={`border-b border-stone-100 ${isMe ? 'bg-red-50' : ''}`}>
              <div className="flex items-center gap-2.5 pl-3.5 pr-1.5 py-1.5 min-h-[44px]">
                <button onClick={() => onPlayerClick(m)}
                  className={`flex-1 min-w-0 text-left text-[13px] font-semibold truncate hover:underline underline-offset-2
                             ${isMe ? 'text-red-800' : 'text-stone-800'}`}>
                  {cleanName(m)}
                  {isMe && <span className="text-stone-400 font-normal text-[11px]"> (you)</span>}
                  {isOwnerRow && <span className="text-stone-400 font-normal text-[11px]"> · owner</span>}
                </button>
                <span className={`text-xs tabular-nums ${t != null ? 'text-stone-800' : 'text-stone-400'}`}
                      style={{ fontFamily: '"Menlo", monospace' }}>
                  {today ? (t != null ? formatCompact(t) : 'not yet') : ''}
                </span>
                {owner && !isOwnerRow ? (
                  <button onClick={() => setConfirm({ remove: m })} aria-label={`Remove ${cleanName(m)}`}
                    className="w-9 h-9 rounded-lg text-stone-400 hover:text-stone-700 hover:bg-stone-100 flex items-center justify-center flex-shrink-0">
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"
                         strokeLinecap="round" aria-hidden="true"><path d="M6 6l12 12" /><path d="M18 6L6 18" /></svg>
                  </button>
                ) : owner ? <span className="w-9 flex-shrink-0" /> : null}
              </div>
              {confirming && (
                <div className="flex items-center gap-2 flex-wrap px-3.5 pb-2.5 text-xs text-stone-700">
                  <span className="flex-1 min-w-[9rem]">Remove {cleanName(m)} from {group.name}?</span>
                  <button disabled={busy}
                    onClick={() => run(() => Storage.adminGroup(name, group.id, 'remove', m), (r) => onGroupUpdated(r.group))}
                    className="h-8 px-3 rounded-lg bg-red-700 text-white font-semibold disabled:opacity-50">Remove</button>
                  <button onClick={() => setConfirm(null)} className={`${btn2} h-8`}>Cancel</button>
                </div>
              )}
            </div>
          );
        })}
        {group.members.length > LIMIT && (
          <button onClick={() => setShowAll((v) => !v)}
            className="w-full py-2.5 bg-stone-50 hover:bg-stone-100 text-xs font-medium text-stone-500">
            {showAll ? 'Show fewer ▴' : `Show all ${group.members.length} ▾`}
          </button>
        )}
      </div>

      {owner && (
        <div className="text-[11.5px] text-stone-500 leading-snug px-1">
          Removing someone takes them off this group's board. They can't rejoin unless you issue a new code.
        </div>
      )}

      {confirm === 'delete' || confirm === 'leave' ? (
        <div className="bg-white rounded-xl shadow-sm p-3 flex items-center gap-2 flex-wrap text-xs text-stone-700">
          <span className="flex-1 min-w-[10rem]">
            {confirm === 'delete'
              ? `Delete ${group.name} for everyone? Times stay on the public board.`
              : `Leave ${group.name}? You'd need the code to rejoin.`}
          </span>
          <button disabled={busy}
            onClick={() => run(
              () => confirm === 'delete' ? Storage.adminGroup(name, group.id, 'delete') : Storage.leaveGroup(name, group.id),
              () => onGroupGone(group.id))}
            className="h-8 px-3 rounded-lg bg-red-700 text-white font-semibold disabled:opacity-50">
            {confirm === 'delete' ? 'Delete group' : 'Leave'}
          </button>
          <button onClick={() => setConfirm(null)} className={`${btn2} h-8`}>Cancel</button>
        </div>
      ) : (
        <button onClick={() => setConfirm(owner ? 'delete' : 'leave')}
          className="self-start px-1 py-1.5 text-xs font-semibold text-red-700 hover:text-red-900">
          {owner ? 'Delete group' : 'Leave group'}
        </button>
      )}
    </main>
  );
}

// ===== Create account (existing player) =====
// Adds a password to the current name, so every puzzle, stat and group stays
// exactly where it is. Changing the username here renames the player and
// moves all of it to the new name (server: create_account with p_current).
function moveLocalResults(from, to) {
  try {
    const src = mineKey(from, ''), keys = [];
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k && k.startsWith(src)) keys.push(k);
    }
    for (const k of keys) {
      const d = k.substring(src.length);
      if (!localStorage.getItem(mineKey(to, d))) localStorage.setItem(mineKey(to, d), localStorage.getItem(k));
      localStorage.removeItem(k);
    }
  } catch { /* ignore */ }
}

function clearLocalResults(name) {
  try {
    const src = mineKey(name, ''), keys = [];
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k && k.startsWith(src)) keys.push(k);
    }
    keys.forEach((k) => localStorage.removeItem(k));
  } catch { /* ignore */ }
}

const ACCT_MSG = {
  wrong: 'That password is wrong.',
  locked: 'Too many wrong tries. Wait 15 minutes and try again.',
  weak: 'Passwords need 4 to 64 characters.',
  taken: 'That username is taken. Pick a different one.',
  invalid: "That name can't be used. Try another.",
  unauthorized: "Couldn't confirm this device is signed in to this name.",
  unavailable: "Couldn't reach the server. Try again in a moment.",
  no_password: "This name doesn't have a password yet.",
};

function PwInput({ id, label, value, onChange, onEnter, autoComplete = 'current-password', autoFocus }) {
  const [show, setShow] = useState(false);
  return (
    <div className="flex flex-col gap-1">
      <label htmlFor={id} className="text-[12.5px] font-semibold text-stone-700">{label}</label>
      <div className="relative">
        <input id={id} type={show ? 'text' : 'password'} value={value} maxLength={64} autoComplete={autoComplete}
          autoFocus={autoFocus} onChange={(e) => onChange(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter' && onEnter) onEnter(); }}
          className="w-full h-11 pl-3 pr-16 rounded-md border border-stone-300 text-[15px] focus:outline-none focus:ring-2 focus:ring-red-500" />
        <button type="button" onClick={() => setShow((v) => !v)}
          className="absolute right-1 top-1/2 -translate-y-1/2 h-9 px-2 text-xs font-medium text-stone-600 hover:text-stone-900">
          {show ? 'Hide' : 'Show'}
        </button>
      </div>
    </div>
  );
}

// ===== My account =====
// Opened by tapping your name in the header. Players with a password manage
// their sign-in here; players without one get the Create account card first.
function AccountContent({ name, hasAccount, hasGoogle, onLinkGoogle, onUnlinkGoogle, puzzles, since, groups, onBack, onOpenStats, onOpenGroup,
                          onOpenJoin, onCreateAccount, onChangeName, onSwitch, onRenamed, onSignedOut,
                          onDeleted }) {
  const [info, setInfo] = useState(null);
  const [panel, setPanel] = useState(null);   // username | password | others | signout | delete
  const [f, setF] = useState({});             // form fields for the open panel
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState(null);       // {panel, text, ok}
  const [showCode, setShowCode] = useState(false);
  const secret = Storage.getSecret() || '';

  const loadInfo = () => Storage.accountInfo(name).then(setInfo);
  useEffect(() => {
    let cancelled = false;
    Storage.accountInfo(name).then((v) => { if (!cancelled) setInfo(v); });
    return () => { cancelled = true; };
  }, [name, hasAccount]);

  const open = (p) => { setPanel(panel === p ? null : p); setF({}); setMsg(null); };
  const set = (k) => (v) => { setF((x) => ({ ...x, [k]: v })); setMsg(null); };
  const run = async (fn, okText, after) => {
    setBusy(true); setMsg(null);
    const r = await fn();
    setBusy(false);
    if (r === 'ok') { setMsg({ panel: null, text: okText, ok: true }); setPanel(null); setF({}); if (after) after(); }
    else setMsg({ panel, text: ACCT_MSG[r] || ACCT_MSG.unavailable });
  };

  const devices = info?.devices || 1;
  const sinceLbl = since ? new Date(dateKeyToUTC(since)).toLocaleDateString(undefined,
    { month: 'short', year: 'numeric', timeZone: 'UTC' }) : null;
  const count = info?.puzzles ?? puzzles;
  const section = "bg-white rounded-lg shadow-sm overflow-hidden mb-3";
  const shead = "px-3.5 py-2.5 bg-stone-50 border-b border-stone-200 text-[10.5px] font-bold tracking-wider text-stone-500";
  const row = "flex items-center gap-2.5 px-3.5 py-2.5 border-b border-stone-100 last:border-b-0";
  const smallBtn = "h-9 px-3 rounded-lg border border-stone-300 bg-white text-stone-700 text-[12px] font-semibold hover:bg-stone-50 flex-shrink-0";
  const primary = "h-11 rounded-lg bg-red-700 hover:bg-red-800 text-white text-[14px] font-semibold disabled:opacity-50 disabled:cursor-not-allowed";
  const err = (p) => msg && msg.panel === p && !msg.ok && <p className="text-[12.5px] text-red-700">{msg.text}</p>;
  const linkRow = (label, sub, onClick, key) => (
    <button key={key} onClick={onClick} className={`${row} w-full text-left hover:bg-stone-50`}>
      <span className="flex-1 min-w-0 leading-snug">
        <span className="block text-[14px] font-semibold text-stone-900">{label}</span>
        {sub && <span className="block text-[11.5px] text-stone-500">{sub}</span>}
      </span>
      <span className="text-red-700" aria-hidden="true">›</span>
    </button>
  );

  return (
    <main className="flex-1 p-3 max-w-md w-full mx-auto">
      <button onClick={onBack} className="text-[13px] font-semibold text-red-700 hover:text-red-900 mb-3">‹ Back</button>

      <div className="flex items-center gap-3 mb-3">
        <div className={`w-[52px] h-[52px] rounded-full flex items-center justify-center flex-shrink-0 text-[24px] font-bold
                         ${hasAccount ? 'bg-red-700 text-white' : 'bg-stone-200 text-stone-700'}`}
             style={{ fontFamily: '"Georgia", serif' }} aria-hidden="true">
          {cleanName(name).charAt(0).toUpperCase()}
        </div>
        <div className="min-w-0">
          <h1 className="text-2xl font-bold truncate" style={{ fontFamily: '"Georgia", serif' }}>{cleanName(name)}</h1>
          <div className="text-[12px] text-stone-500">
            {[sinceLbl && `Playing since ${sinceLbl}`, `${count} puzzle${count === 1 ? '' : 's'}`,
              hasAccount === false && hasGoogle === false && 'only this device knows you'].filter(Boolean).join(' · ')}
          </div>
        </div>
      </div>

      {msg?.ok && msg.text && (
        <div role="status" className="mb-3 px-3 py-2.5 rounded-lg bg-green-50 border border-green-200 text-[13px] text-green-900">{msg.text}</div>
      )}

      <div className={section}>{linkRow('My stats', null, onOpenStats)}</div>

      {hasAccount === false && hasGoogle === false && (
        <div className="bg-white rounded-lg border-2 border-stone-800 p-3.5 mb-3 flex flex-col gap-2.5">
          <h2 className="text-[15px] font-bold">Create an account</h2>
          <p className="text-[12.5px] text-stone-600 leading-relaxed">
            Add a password so you can sign in on any phone or computer. Your {count} puzzle{count === 1 ? '' : 's'}, stats and groups come with you.
          </p>
          <button onClick={onCreateAccount} className={primary}>Create account</button>
        </div>
      )}

      {googleReady() && hasGoogle !== null && (
        <div className={section}>
          <h2 className={shead}>GOOGLE</h2>
          {hasGoogle ? (
            <>
              <div className={row}>
                <span className="flex-1 leading-snug">
                  <span className="block text-[14px] font-semibold">Linked</span>
                  <span className="block text-[11.5px] text-stone-500">Use &ldquo;Continue with Google&rdquo; to sign in on any device.</span>
                </span>
                <button onClick={() => open('google')} className={smallBtn} aria-expanded={panel === 'google'}>
                  {panel === 'google' ? 'Cancel' : 'Unlink'}</button>
              </div>
              {panel === 'google' && (
                <div className="px-3.5 py-3 bg-stone-50 flex flex-col gap-2.5">
                  <p className="text-[12.5px] text-stone-600">
                    {hasAccount ? "You'll still have your password. " : "You have no password, so your sync code will be the only way to sign in elsewhere. "}
                    Your puzzles, stats and groups stay.
                  </p>
                  {err('google')}
                  <button className={primary} disabled={busy} onClick={() => run(onUnlinkGoogle, 'Google unlinked.')}>
                    {busy ? 'Unlinking…' : 'Unlink Google'}</button>
                </div>
              )}
            </>
          ) : (
            <div className="px-3.5 py-3 flex flex-col gap-2.5">
              <p className="text-[12.5px] text-stone-600 leading-relaxed">
                Link Google to <strong>{cleanName(name)}</strong> to sign in anywhere without a password. We don&rsquo;t keep your email or real name.
              </p>
              <GoogleButton
                onCredential={async (c) => {
                  const r = await onLinkGoogle(c);
                  setMsg(r === 'ok' ? { panel: null, text: `Google is linked to ${cleanName(name)}.`, ok: true }
                    : { panel: 'glink', text: GOOGLE_MSG[r] || GOOGLE_MSG.unavailable });
                }}
                onBlocked={() => setMsg({ panel: 'glink', text: "Google sign-in couldn't load on this network." })} />
              {err('glink')}
            </div>
          )}
        </div>
      )}

      {hasAccount && (
        <div className={section}>
          <h2 className={shead}>SIGN-IN</h2>
          <div className={row}>
            <span className="flex-1 leading-tight"><span className="block text-[11.5px] text-stone-500">Username</span>
              <span className="block text-[14px] font-semibold">{cleanName(name)}</span></span>
            <button onClick={() => open('username')} className={smallBtn} aria-expanded={panel === 'username'}>
              {panel === 'username' ? 'Cancel' : 'Change'}</button>
          </div>
          {panel === 'username' && (
            <div className="px-3.5 py-3 bg-stone-50 border-b border-stone-100 flex flex-col gap-2.5">
              <div className="flex flex-col gap-1">
                <label htmlFor="acct-newname" className="text-[12.5px] font-semibold text-stone-700">New username</label>
                <input id="acct-newname" type="text" maxLength={20} autoFocus autoCapitalize="off" spellCheck={false}
                  value={f.next || ''} onChange={(e) => set('next')(e.target.value)}
                  className="h-11 px-3 rounded-md border border-stone-300 text-[15px] focus:outline-none focus:ring-2 focus:ring-red-500" />
              </div>
              <PwInput id="acct-pw-u" label="Your password" value={f.pw || ''} onChange={set('pw')} />
              <p className="text-[11.5px] text-stone-500">Your puzzles, stats and groups move to the new name.</p>
              {err('username')}
              <button className={primary} disabled={busy || !(f.next || '').trim() || nameIsBlocked((f.next || '').trim()) || !f.pw}
                onClick={() => { const nx = f.next.trim(); run(() => Storage.changeUsername(name, f.pw, nx), `Your username is now ${nx}.`, () => onRenamed(nx)); }}>
                {busy ? 'Saving…' : 'Change username'}</button>
            </div>
          )}
          <div className={row}>
            <span className="flex-1 leading-tight"><span className="block text-[11.5px] text-stone-500">Password</span>
              <span className="block text-[14px] font-semibold tracking-[0.15em]">••••••••</span></span>
            <button onClick={() => open('password')} className={smallBtn} aria-expanded={panel === 'password'}>
              {panel === 'password' ? 'Cancel' : 'Change'}</button>
          </div>
          {panel === 'password' && (
            <div className="px-3.5 py-3 bg-stone-50 border-b border-stone-100 flex flex-col gap-2.5">
              <PwInput id="acct-pw-old" label="Current password" value={f.old || ''} onChange={set('old')} autoFocus />
              <PwInput id="acct-pw-new" label="New password" value={f.next || ''} onChange={set('next')} autoComplete="new-password" />
              <p className="text-[11.5px] text-stone-500">At least 4 characters.</p>
              {err('password')}
              <button className={primary} disabled={busy || !f.old || (f.next || '').length < 4}
                onClick={() => run(() => Storage.changePassword(name, f.old, f.next), 'Password changed.')}>
                {busy ? 'Saving…' : 'Change password'}</button>
            </div>
          )}
          <div className={row}>
            <span className="flex-1 leading-tight"><span className="block text-[11.5px] text-stone-500">Signed in on</span>
              <span className="block text-[14px] font-semibold">{devices} device{devices === 1 ? '' : 's'}</span></span>
            {devices > 1 && (
              <button onClick={() => open('others')} className={smallBtn} aria-expanded={panel === 'others'}>
                {panel === 'others' ? 'Cancel' : 'Sign out others'}</button>
            )}
          </div>
          {panel === 'others' && (
            <div className="px-3.5 py-3 bg-stone-50 flex flex-col gap-2.5">
              <p className="text-[12.5px] text-stone-600">Every other phone or computer will need your password to sign back in. This one stays signed in.</p>
              <PwInput id="acct-pw-o" label="Your password" value={f.pw || ''} onChange={set('pw')} autoFocus />
              {err('others')}
              <button className={primary} disabled={busy || !f.pw}
                onClick={() => run(() => Storage.signOutOthers(name, f.pw), 'Signed out of every other device.', loadInfo)}>
                {busy ? 'Signing out…' : 'Sign out other devices'}</button>
            </div>
          )}
        </div>
      )}

      <div className={section}>
        <h2 className={shead}>MY GROUPS</h2>
        {groups.map((g) => linkRow(g.name,
          `${g.members?.length || 0} member${g.members?.length === 1 ? '' : 's'}${g.isOwner ? ' · you run it' : ''}`,
          () => onOpenGroup(g.id), g.id))}
        <button onClick={onOpenJoin} className={`${row} w-full text-left text-[13px] font-semibold text-red-700 hover:bg-stone-50`}>
          + Join or start a group
        </button>
      </div>

      <div className={section}>
        <h2 className={shead}>OTHER NAMES</h2>
        {!hasAccount && linkRow('Play under a different name', 'Starts fresh under a new name on this device', onChangeName)}
        {linkRow('Sign in to a different account', 'Someone else on this device, or you under another name', onSwitch)}
        <div className="px-3.5 py-3 flex flex-col gap-1.5">
          <span className="text-[11.5px] text-stone-500 leading-snug">
            {hasAccount || hasGoogle
              ? 'Backup sync code. Also opens this account on another device.'
              : `Sync code for ${cleanName(name)}. Without an account, it's the only way back in on another device.`}
          </span>
          <div className="flex gap-2">
            <input type="text" readOnly value={showCode ? secret : '•'.repeat(20)} aria-label="Sync code"
              className="flex-1 min-w-0 h-9 px-2.5 rounded-lg border border-stone-200 bg-stone-50 text-[12px] text-stone-600"
              style={{ fontFamily: '"Menlo", monospace' }} onFocus={(e) => showCode && e.target.select()} />
            <button onClick={() => setShowCode((v) => !v)} className={smallBtn}>{showCode ? 'Hide' : 'Show'}</button>
            <CopyButton text={secret}
              className="h-9 px-3 rounded-lg bg-stone-800 hover:bg-stone-900 text-white text-[12px] font-semibold flex-shrink-0" />
          </div>
        </div>
      </div>

      <div className="flex flex-col items-start gap-1 px-1 mt-1">
        {(hasAccount || hasGoogle) && (
          <>
            <button onClick={() => open('signout')} className="py-2 text-[13px] font-semibold text-stone-700 hover:text-stone-900">
              Sign out of this device</button>
            {panel === 'signout' && (
              <div className="w-full mb-2 p-3 rounded-lg bg-white shadow-sm flex flex-col gap-2.5">
                <p className="text-[12.5px] text-stone-600">You'll need {hasGoogle ? (hasAccount ? 'Google or your password' : 'your Google account') : 'your password'} to sign back in here. Good to do on a shared computer.</p>
                {err('signout')}
                <button className={primary} disabled={busy}
                  onClick={() => run(() => Storage.signOutDevice(name), '', () => { Storage.signOutLocal(); onSignedOut(); })}>
                  {busy ? 'Signing out…' : 'Sign out'}</button>
              </div>
            )}
          </>
        )}
        <button onClick={() => open('delete')} className="py-2 text-[13px] font-semibold text-red-700 hover:text-red-900">
          Delete my account and history</button>
        {panel === 'delete' && (
          <div className="w-full mb-2 p-3 rounded-lg bg-white shadow-sm border border-red-200 flex flex-col gap-2.5">
            <p className="text-[12.5px] text-stone-700 leading-relaxed">
              This removes <strong>{cleanName(name)}</strong>, all {count} puzzle times and your group memberships for good. It can't be undone.
            </p>
            {hasAccount
              ? <PwInput id="acct-pw-d" label="Your password" value={f.pw || ''} onChange={set('pw')} autoFocus />
              : (
                <div className="flex flex-col gap-1">
                  <label htmlFor="acct-del-name" className="text-[12.5px] font-semibold text-stone-700">Type {cleanName(name)} to confirm</label>
                  <input id="acct-del-name" type="text" autoCapitalize="off" spellCheck={false} value={f.confirm || ''}
                    onChange={(e) => set('confirm')(e.target.value)}
                    className="h-11 px-3 rounded-md border border-stone-300 text-[15px] focus:outline-none focus:ring-2 focus:ring-red-500" />
                </div>
              )}
            {err('delete')}
            <button disabled={busy || (hasAccount ? !f.pw : (f.confirm || '').trim().toLowerCase() !== String(name).toLowerCase())}
              onClick={() => run(() => Storage.deleteAccount(name, hasAccount ? f.pw : null), '', () => {
                clearLocalResults(name); Storage.signOutLocal(); onDeleted();
              })}
              className="h-11 rounded-lg bg-white border-2 border-red-700 text-red-700 hover:bg-red-50 text-[14px] font-semibold disabled:opacity-50 disabled:cursor-not-allowed">
              {busy ? 'Deleting…' : 'Delete for good'}</button>
          </div>
        )}
        <p className="text-[11px] text-stone-500 leading-snug">
          Deleting removes your name, times and group memberships.{hasAccount ? " You'll be asked for your password first." : ''}
        </p>
      </div>
    </main>
  );
}

function CreateAccountSheet({ name, puzzles, groupsCount, onClose, onDone, onLinkGoogle }) {
  const [viaGoogle, setViaGoogle] = useState(false);
  const [username, setUsername] = useState(name);
  const [password, setPassword] = useState('');
  const [showPw, setShowPw] = useState(false);
  const [status, setStatus] = useState(null);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(null);   // final username once created

  useEffect(() => {
    const onKey = (e) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const trimmed = username.trim();
  const blocked = nameIsBlocked(trimmed);
  const renaming = trimmed.toLowerCase() !== String(name).toLowerCase();
  const can = !busy && trimmed.length > 0 && trimmed.length <= 20 && !blocked && password.length >= 4;

  const submit = async () => {
    if (!can) return;
    setBusy(true); setStatus(null);
    const r = await Storage.createAccount(trimmed, password, renaming ? name : null);
    setBusy(false);
    if (r === 'upgraded' || r === 'created') { setDone(name); onDone(name, false); }
    else if (r === 'renamed') { moveLocalResults(name, trimmed); setDone(trimmed); onDone(trimmed, true); }
    else setStatus(r);
  };

  const what = [
    puzzles ? `${puzzles} puzzle${puzzles === 1 ? '' : 's'}` : null,
    'your stats',
    groupsCount ? `${groupsCount} group${groupsCount === 1 ? '' : 's'}` : null,
  ].filter(Boolean).join(', ');

  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center">
      <div className="absolute inset-0 bg-stone-900/45" onClick={onClose} />
      <div role="dialog" aria-modal="true" aria-labelledby="acct-title"
           className="relative w-full max-w-md bg-white rounded-t-2xl sm:rounded-2xl px-5 pt-3 pb-7 flex flex-col gap-3.5 max-h-[92vh] overflow-y-auto">
        <div className="self-center w-10 h-1 rounded bg-stone-300 sm:hidden" />
        <div className="flex justify-between items-center">
          <h2 id="acct-title" className="text-xl font-bold" style={{ fontFamily: '"Georgia", serif' }}>
            {done ? 'Account created' : 'Create an account'}
          </h2>
          <button onClick={onClose} aria-label="Close"
            className="w-9 h-9 rounded-full bg-stone-100 text-stone-600 flex items-center justify-center hover:bg-stone-200">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"
                 strokeLinecap="round" aria-hidden="true"><path d="M6 6l12 12" /><path d="M18 6L6 18" /></svg>
          </button>
        </div>

        {done ? (
          <>
            <p className="text-sm text-stone-700 leading-relaxed">
              On any other phone or computer, choose <strong>Sign in</strong> and{' '}
              {viaGoogle ? <>press <strong>Continue with Google</strong></>
                : <>enter username <strong>{cleanName(done)}</strong> and your password</>}. Everything you've played comes with you.
            </p>
            <button onClick={onClose}
              className="h-11 rounded-lg bg-red-700 hover:bg-red-800 text-white text-[15px] font-semibold">
              Done
            </button>
          </>
        ) : (
          <>
            <p className="text-sm text-stone-600 leading-relaxed">
              {googleReady() ? 'Sign in on any device with Google or a password.' : 'Add a password so you can sign in on any device.'} {what.charAt(0).toUpperCase() + what.slice(1)} stay with your account.
            </p>
            {googleReady() && (
              <>
                <GoogleButton
                  onCredential={async (c) => {
                    setStatus(null);
                    const r = await onLinkGoogle(c);
                    if (r === 'ok') { setViaGoogle(true); setDone(name); }
                    else setStatus(`google_${r}`);
                  }}
                  onBlocked={() => setStatus('google_unavailable')} />
                {String(status).startsWith('google_') && (
                  <p role="alert" className="text-sm text-red-700">{GOOGLE_MSG[status.slice(7)] || GOOGLE_MSG.unavailable}</p>
                )}
                <div className="flex items-center gap-3 text-xs text-stone-500">
                  <span className="flex-1 h-px bg-stone-200" />or use a password<span className="flex-1 h-px bg-stone-200" />
                </div>
              </>
            )}
            <div className="flex flex-col gap-1">
              <label htmlFor="acct-user" className="text-sm font-medium text-stone-700">Username</label>
              <input id="acct-user" type="text" value={username} maxLength={20} autoComplete="username"
                autoCapitalize="off" spellCheck={false}
                onChange={(e) => { setUsername(e.target.value); setStatus(null); }}
                className="h-11 px-3 rounded-md border border-stone-300 text-[15px] focus:outline-none focus:ring-2 focus:ring-red-500" />
              <p className="text-[11.5px] text-stone-500 leading-snug">
                {renaming && trimmed
                  ? <>Your name changes from <strong>{cleanName(name)}</strong> to <strong>{cleanName(trimmed)}</strong>, and everything moves with it.</>
                  : 'This is the name on the leaderboard. You can change it here if you like.'}
              </p>
            </div>
            <div className="flex flex-col gap-1">
              <label htmlFor="acct-pw" className="text-sm font-medium text-stone-700">Password</label>
              <div className="relative">
                <input id="acct-pw" type={showPw ? 'text' : 'password'} value={password} maxLength={64} autoFocus={!googleReady()}
                  autoComplete="new-password"
                  onChange={(e) => { setPassword(e.target.value); if (status === 'weak') setStatus(null); }}
                  onKeyDown={(e) => { if (e.key === 'Enter') submit(); }}
                  className="w-full h-11 pl-3 pr-16 rounded-md border border-stone-300 text-[15px] focus:outline-none focus:ring-2 focus:ring-red-500" />
                <button type="button" onClick={() => setShowPw((v) => !v)}
                  className="absolute right-1 top-1/2 -translate-y-1/2 h-9 px-2 text-xs font-medium text-stone-600 hover:text-stone-900">
                  {showPw ? 'Hide' : 'Show'}
                </button>
              </div>
              <p className="text-[11.5px] text-stone-500">At least 4 characters.</p>
            </div>
            {blocked && <p className="text-sm text-red-700">That name isn't allowed. Please choose another.</p>}
            {status === 'taken' && <p className="text-sm text-red-700">That username is taken. Pick a different one.</p>}
            {status === 'exists' && <p className="text-sm text-red-700">This name already has an account.</p>}
            {status === 'weak' && <p className="text-sm text-red-700">Passwords need 4 to 64 characters.</p>}
            {status === 'invalid' && !blocked && <p className="text-sm text-red-700">That name can't be used. Try another.</p>}
            {(status === 'unauthorized' || status === 'unavailable') && (
              <p className="text-sm text-amber-700">Couldn't confirm this device owns {cleanName(name)}, or couldn't reach the server. Try again in a moment.</p>
            )}
            <button onClick={submit} disabled={!can}
              className="h-12 rounded-lg bg-red-700 hover:bg-red-800 text-white text-[15px] font-semibold disabled:opacity-50 disabled:cursor-not-allowed">
              {busy ? 'Creating…' : 'Create account'}
            </button>
            <p className="text-[11.5px] text-stone-500 text-center">Your sync code keeps working too.</p>
          </>
        )}
      </div>
    </div>
  );
}

// ===== Main app =====
export default function App({ initialView = 'game' }) {
  const [todayKey, setTodayKey] = useState(() => utcDateKey());
  const [playingDate, setPlayingDate] = useState(null);
  // Practice mode: replaying a puzzle you've already solved. The game plays
  // normally; the result goes to practice_results, never the leaderboard.
  const [practiceMode, setPracticeMode] = useState(false);
  const [practiceRun, setPracticeRun] = useState(0);  // counts replays, so each one starts on a clean board
  const activeDate = playingDate || todayKey;
  const isPlayingToday = !playingDate;

  const puzzle = useMemo(() => generateDailyPuzzle(activeDate), [activeDate]);
  const targetSets = puzzle.sets.length;

  const [name, setNameState] = useState(null);
  const [archiveDate, setArchiveDate] = useState(null);  // day to open the archive on (from the played table)
  const [loadingName, setLoadingName] = useState(true);

  const [myResults, setMyResults] = useState({});
  const [currentResult, setCurrentResult] = useState(null);
  const [leaderboard, setLeaderboard] = useState({});

  const [selected, setSelected] = useState([]);
  const [foundSets, setFoundSets] = useState([]);
  const [time, setTime] = useState(0);
  const [running, setRunning] = useState(false);
  const [flash, setFlash] = useState(null);
  const flashTimer = useRef(null);
  const startTimeRef = useRef(null);
  const accumulatedMsRef = useRef(0);
  const splitsRef = useRef([]);   // per-set {t, idx, mask} for the active puzzle
  const tapsRef = useRef([]);     // [t, card, 1 pick | 0 unpick | 2 restart after a flash]
  const stopsRef = useRef([]);    // [t, ms stopped, 'p' pause | 'h' tab hidden | 'v' other page]
  const stopRef = useRef(null);   // the stop in progress {at, t, why}
  const playRef = useRef({});     // last committed puzzle state, for unfinished-puzzle records
  const reportedRef = useRef(''); // puzzle already recorded as unfinished
  const missesRef = useRef([]);   // wrong selections {t, idx, type} for the active puzzle

  // Timer is running unless the user actively pressed Pause.
  const [userPaused, setUserPaused] = useState(false);

  const [view, setView] = useState(initialView);
  const [viewingPlayer, setViewingPlayer] = useState(null);
  // Remember where the user came from when they opened the scoring page so
  // the Back button takes them back there (game vs archives).
  const [scoringFrom, setScoringFrom] = useState('game');
  const [now, setNow] = useState(Date.now());
  const [refreshing, setRefreshing] = useState(false);

  const [isVisible, setIsVisible] = useState(() =>
    typeof document !== 'undefined' ? !document.hidden : true
  );

  const lastActiveDateRef = useRef(null);

  // === Groups ===
  // pendingJoin: a code from a /j/CODE link, consumed once — by the name
  // screen for a new player, or by opening the join sheet for an existing one.
  const pendingJoinRef = useRef(null);
  const [joinPreview, setJoinPreview] = useState(null);   // {name, owner, size}
  const [groups, setGroups] = useState([]);
  const [groupsLoaded, setGroupsLoaded] = useState(false);
  const [scopePref, setScopePref] = useState(() => {
    const v = lsGetScope();
    return v === null ? null : v === 'all' ? 'all' : Number(v);
  });
  const [sheet, setSheet] = useState(null);               // {mode, code}
  // Does the current name have an account (password)? null = unknown yet.
  const [hasAccount, setHasAccount] = useState(null);
  const [hasGoogle, setHasGoogle] = useState(null);     // same, for a linked Google account
  const [accountSheet, setAccountSheet] = useState(false);
  useEffect(() => {
    setHasAccount(null);
    setHasGoogle(null);
    if (!name || !USE_SUPABASE) return;
    let cancelled = false;
    Storage.googleLinked(name).then((v) => { if (!cancelled) setHasGoogle(v); });
    Storage.nameHasPassword(name).then((v) => { if (!cancelled) setHasAccount(v); });
    return () => { cancelled = true; };
  }, [name]);
  const [feedbackOpen, setFeedbackOpen] = useState(false);
  const [statsView, setStatsView] = useState('me');        // Stats tab: 'me' | 'everyone'
  const [accountFrom, setAccountFrom] = useState('game');  // where My account's Back goes
  const [boardDay, setBoardDay] = useState(null);         // day the Leaderboard opens on (null = today)
  const [groupView, setGroupView] = useState(null);       // {id, justCreated}

  useEffect(() => {
    const code = joinCodeFromLocation();
    if (!code) return;
    pendingJoinRef.current = code;
    try { window.history.replaceState(null, '', '/'); } catch { /* ignore */ }
    Storage.lookupGroup(code).then((info) => { if (info) setJoinPreview(info); }).catch(() => {});
  }, []);

  const refreshGroups = async (n = name) => {
    if (!n) return [];
    try {
      const g = await Storage.myGroups(n);
      setGroups(Array.isArray(g) ? g : []);
      setGroupsLoaded(true);
      return g;
    } catch { setGroupsLoaded(true); return []; }
  };
  useEffect(() => {
    setGroups([]); setGroupsLoaded(false);
    if (name) refreshGroups(name);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [name]);

  // Existing player who opened a join link: open the sheet once groups load
  // (or jump straight to the group if they're already in it).
  useEffect(() => {
    const code = pendingJoinRef.current;
    if (!code || !name || !groupsLoaded) return;
    pendingJoinRef.current = null;
    const already = groups.find((g) => g.code === code);
    if (already) { chooseScope(already.id); setView('leaderboard'); }
    else { ensureClaimed().then(() => { setView('leaderboard'); setSheet({ mode: 'join', code }); }); }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [name, groupsLoaded]);

  // Effective scope: the last choice if still valid, else first group, else all.
  const scope = scopePref === 'all' ? 'all'
              : groups.some((g) => g.id === scopePref) ? scopePref
              : groups.length ? groups[0].id : 'all';
  const chooseScope = (v) => { setScopePref(v); lsSetScope(v); };
  const upsertGroup = (g) => setGroups((prev) =>
    prev.some((x) => x.id === g.id) ? prev.map((x) => (x.id === g.id ? g : x)) : [...prev, g]);

  // === Load name on mount ===
  // Existing players arrive here with a name in localStorage but no secret
  // (they predate the ownership system). We silently mint a secret and claim
  // their name for them — so the ~60 people already playing get grandfathered
  // in without ever seeing a prompt. If someone else got there first, the name
  // comes back 'taken' and we send them to the name screen to sort it out;
  // that should be rare, and only for names that were dormant.
  useEffect(() => {
    (async () => {
      const n = await Storage.getName();
      if (!n) {
        // New visitor: straight to the puzzle under a made-up name.
        const auto = makeAutoName();
        await Storage.setName(auto);
        Storage.ensureSecret();
        setAutoPendingName(auto);
        setShowReady(true);
        setNameState(auto);
        setLoadingName(false);
        setView('game');
        return;
      }
      if (!Storage.getSecret()) {
        const secret = Storage.ensureSecret();
        const res = await Storage.claimName(n, secret);
        if (res === 'taken') {
          // Someone else owns this name. Drop the unusable secret so the
          // name screen starts clean, and make them pick/reclaim.
          Storage.setSecret('');
          setNameState(null);
          setLoadingName(false);
          setView('firstname');
          return;
        }
        // 'claimed' | 'ok' | 'unavailable' -> carry on as this player.
      }
      setNameState(n);
      setLoadingName(false);
      // Devices that signed in with different casing before Dec 22, 2026: fix
      // the saved name for the next visit (not now, so a puzzle in progress
      // isn't disturbed).
      const reg = await Storage.registeredName(n);
      if (reg !== n && (await Storage.getName()) === n) await Storage.setName(reg);
    })();
  }, []);

  // === Bulk-load all personal results once name is set ===
  // Sync first so any local-only saves (e.g. ones whose Supabase POST failed
  // silently) get pushed to cloud, then load so we see the merged view.
  useEffect(() => {
    if (!name) return;
    (async () => {
      await Storage.syncLocalToCloud(name);
      const results = await Storage.loadMyResults(name);
      setMyResults(results);
    })();
  }, [name]);

  // === Load active puzzle state when activeDate changes ===
  useEffect(() => {
    if (loadingName || !name) return;
    // Reload when the date OR the player changes: on a shared computer the
    // next student must not inherit the previous one's solved puzzle.
    // Starting or leaving a replay reloads too, even on the same date, so a
    // replay never inherits the last run's sets and clock.
    const mode = practiceMode ? `|p${practiceRun}` : '';
    const stateKey = `${name}|${activeDate}${mode}`;
    if (lastActiveDateRef.current === stateKey) return;
    // A made-up name swapped for a free one mid-start is the same player.
    const ren = autoRenameRef.current;
    if (ren && name === ren.to && lastActiveDateRef.current === `${ren.from}|${activeDate}${mode}`) {
      autoRenameRef.current = null;
      lastActiveDateRef.current = stateKey;
      return;
    }
    reportUnfinished('switched');  // the puzzle being left, before its clock resets
    lastActiveDateRef.current = stateKey;

    let cancelled = false;

    setSelected([]);
    setFoundSets([]);
    setTime(0);
    setRunning(false);
    setFlash(null);
    setLeaderboard({});
    setCurrentResult(null);
    setUserPaused(false);  // fresh puzzle: ready to play
    accumulatedMsRef.current = 0;
    startTimeRef.current = null;
    splitsRef.current = [];
    tapsRef.current = [];
    stopsRef.current = [];
    stopRef.current = null;
    missesRef.current = [];

    // Persist the puzzle cards (idempotent in Supabase; useful for any future
    // analysis even if no one finishes today's puzzle).
    Storage.savePuzzle(activeDate, puzzle.cards);

    (async () => {
      // In practice mode we deliberately ignore any saved result so the
      // puzzle starts fresh in the game view rather than jumping to the
      // completed screen.
      if (practiceMode) return;
      const r = await Storage.getMyResult(activeDate, name);
      if (cancelled) return;
      if (r) {
        setCurrentResult(r);
        const lb = await Storage.loadLeaderboard(activeDate);
        if (!cancelled) setLeaderboard(lb);
      }
    })();

    return () => { cancelled = true; };
  }, [activeDate, name, loadingName, puzzle.cards, practiceMode, practiceRun]);

  // === Registering a made-up name (see makeAutoName) ===
  // Resolves to the name in use once it is registered (or null if there was
  // nothing to register). A clash with an existing name picks a new one.
  const claimRef = useRef(null);
  const autoRenameRef = useRef(null);
  const ensureClaimed = () => {
    const pending = autoPendingName();
    if (!pending) return Promise.resolve(null);
    if (claimRef.current) return claimRef.current;
    claimRef.current = (async () => {
      let n = pending;
      for (let i = 0; i < 4; i++) {
        const res = await Storage.claimName(n, Storage.ensureSecret());
        if (res === 'claimed' || res === 'ok') { setAutoPendingName(null); return n; }
        if (res === 'unavailable') return n;  // offline: try again later
        const from = n;
        n = makeAutoName();
        await Storage.setName(n);
        setAutoPendingName(n);
        autoRenameRef.current = { from, to: n };  // same player: keep the puzzle going
        setNameState(n);
      }
      return n;
    })().finally(() => { claimRef.current = null; });
    return claimRef.current;
  };

  // === "Ready to play?" layer: brand-new players only, before their first
  // puzzle (the clock waits for Go). Existing players never see it.
  const [showReady, setShowReady] = useState(() => !!autoPendingName());
  const needsStart = showReady && view === 'game' && !currentResult;
  const startPuzzle = () => {
    setShowReady(false);
    setUserPaused(false);
    ensureClaimed();
  };
  const [howToFrom, setHowToFrom] = useState('game');
  const [switchFrom, setSwitchFrom] = useState('account');
  const openHowTo = () => { Storage.noteEventDetail('howto_opened', view); setHowToFrom(view === 'howto' ? howToFrom : view); setView('howto'); };

  // === Unfinished puzzles (anonymous; see Storage.notePlay) ===
  const elapsedSec = () => Math.round((accumulatedMsRef.current +
    (startTimeRef.current !== null ? Date.now() - startTimeRef.current : 0)) / 10) / 100;
  function reportUnfinished(reason) {
    const pl = playRef.current;
    if (!pl.date || pl.done) return;
    const elapsed = elapsedSec();
    if (elapsed <= 0) return;  // never started
    const key = `${pl.practice ? 'p' : 'd'}|${pl.date}|${pl.name}`;
    if (reportedRef.current === key) return;
    reportedRef.current = key;
    Storage.notePlay({
      date: pl.date, practice: pl.practice, found: pl.found, elapsed,
      taps: tapsRef.current.length, wrong: missesRef.current.length, reason,
      device: deviceInfo().device, build: BUILD_ID,
    });
  }
  useEffect(() => {
    const onHide = () => reportUnfinished('left');
    window.addEventListener('pagehide', onHide);
    return () => window.removeEventListener('pagehide', onHide);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // === Anonymous usage counts (see Storage.noteEvent) ===
  const startedNotedRef = useRef(new Set());
  const nameScreenNotedRef = useRef(false);
  useEffect(() => {
    Storage.noteEvent('site_open');
    try {
      const k = 'daily-set:last-open-day';
      const day = new Date().toLocaleDateString('en-CA', { timeZone: 'America/New_York' });
      if (localStorage.getItem(k) !== day) {
        localStorage.setItem(k, day);
        Storage.noteEventDetail('daily_device', `ref=${referrerHost()};dev=${deviceInfo().device}`);
      }
    } catch { /* storage blocked: skip the per-browser count */ }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => {
    if (view === 'firstname' && !nameScreenNotedRef.current) {
      nameScreenNotedRef.current = true;
      Storage.noteEvent('name_screen_shown');
    }
  }, [view]);

  // === Visibility tracking ===
  useEffect(() => {
    const handler = () => setIsVisible(!document.hidden);
    document.addEventListener('visibilitychange', handler);
    return () => document.removeEventListener('visibilitychange', handler);
  }, []);

  // === Timer pause/resume control ===
  useEffect(() => {
    if (loadingName || !name) return;
    const shouldRun = view === 'game' && !currentResult && isVisible && !userPaused && !needsStart;
    if (shouldRun) {
      if (stopRef.current) {
        const st = stopRef.current;
        stopsRef.current.push([st.t, Date.now() - st.at, st.why]);
        stopRef.current = null;
      }
      if (startTimeRef.current === null) {
        // Count a puzzle as started the first time its clock runs this visit.
        const key = `${practiceMode ? 'p' : 'd'}:${activeDate}`;
        if (accumulatedMsRef.current === 0 && !startedNotedRef.current.has(key)) {
          startedNotedRef.current.add(key);
          Storage.noteEvent('puzzle_started');
        }
        startTimeRef.current = Date.now();
      }
      setRunning(true);
    } else {
      if (startTimeRef.current !== null) {
        accumulatedMsRef.current += Date.now() - startTimeRef.current;
        startTimeRef.current = null;
        if (!currentResult) {
          stopRef.current = { at: Date.now(), t: Math.round(accumulatedMsRef.current / 10) / 100,
                              why: userPaused ? 'p' : !isVisible ? 'h' : 'v' };
        }
      }
      setRunning(false);
    }
  }, [view, currentResult, isVisible, userPaused, loadingName, name, needsStart]);

  // === Game timer ticks ===
  useEffect(() => {
    if (!running) return;
    const id = setInterval(() => {
      const ms = accumulatedMsRef.current +
        (startTimeRef.current !== null ? Date.now() - startTimeRef.current : 0);
      // Store seconds with 2-decimal (centisecond) precision
      setTime(Math.round(ms / 10) / 100);
    }, 50);
    return () => clearInterval(id);
  }, [running]);

  // === Now ticker ===
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);

  // === Day rollover ===
  useEffect(() => {
    const newToday = utcDateKey();
    if (newToday !== todayKey) setTodayKey(newToday);
  }, [now, todayKey]);

  // === Auto-refresh leaderboard on completed view ===
  // Polls every 15s while visible on the completed screen, and refetches
  // immediately when the tab comes back into view, so we pick up other
  // players' times without anyone having to hit Refresh manually.
  useEffect(() => {
    if (!isVisible || view !== 'game' || !currentResult) return;
    Storage.loadLeaderboard(activeDate).then(setLeaderboard);
    const id = setInterval(() => {
      Storage.loadLeaderboard(activeDate).then(setLeaderboard);
    }, 15000);
    return () => clearInterval(id);
  }, [isVisible, view, currentResult, activeDate]);

  // === Selection validation ===
  useEffect(() => {
    if (selected.length !== 3 || flash) return;
    const sorted = [...selected].sort((a, b) => a - b);
    const [i, j, k] = sorted;
    const valid = isSet(puzzle.cards[i], puzzle.cards[j], puzzle.cards[k]);
    // Same pause-aware clock used for splits and the final time.
    const elapsedNow = () => {
      const ms = accumulatedMsRef.current +
        (startTimeRef.current !== null ? Date.now() - startTimeRef.current : 0);
      return Math.round(ms / 10) / 100;
    };
    if (valid) {
      const key = sorted.join('-');
      const already = foundSets.some((s) => s.key === key);
      if (already) {
        // A valid SET the player has already claimed: a memory failure
        // rather than a discrimination failure. Tracked separately from
        // 'bad' so the two can be analysed independently.
        missesRef.current.push({ t: elapsedNow(), idx: sorted, type: 'dup' });
        setFlash('dup');
        flashTimer.current = setTimeout(() => { setSelected([]); setFlash(null); }, 900);
      } else {
        // Record the split for this set: elapsed active solve time (same
        // pause-aware clock as the final time), card indices, and the set's
        // differing-attribute mask. Stored with the result for later
        // analysis of find-order vs set type.
        splitsRef.current.push({
          t: elapsedNow(),
          idx: sorted,
          mask: setDiffMask(puzzle.cards[i], puzzle.cards[j], puzzle.cards[k]),
        });
        const next = [...foundSets, { key, indices: sorted }];
        setFoundSets(next);
        setSelected([]);
        if (next.length === targetSets) {
          if (startTimeRef.current !== null) {
            accumulatedMsRef.current += Date.now() - startTimeRef.current;
            startTimeRef.current = null;
          }
          setRunning(false);
          // Final time as seconds with 2-decimal precision (e.g. 123.45)
          const finalTime = Math.round(accumulatedMsRef.current / 10) / 100;
          setTime(finalTime);
          const splits = splitsRef.current;
          const newResult = { time: finalTime, completedAt: Date.now(), practice: practiceMode, splits };
          const misses = missesRef.current;
          if (practiceMode) {
            // Replay: never touches results/ or the leaderboard. We do log it
            // to the separate practice_results table for analysis (learning
            // curves, recognition-vs-search). Fire-and-forget: a failure here
            // must never disrupt the player's completion screen.
            setCurrentResult(newResult);
            Storage.savePracticeResult(activeDate, name, finalTime, splits, misses);
          } else {
            (async () => {
              const claimed = await ensureClaimed();
              const meta = { v: 1, taps: tapsRef.current, stops: stopsRef.current, ...deviceInfo() };
              await Storage.saveResult(activeDate, claimed || name, finalTime, splits, misses);
              Storage.saveResultMeta(activeDate, claimed || name, meta);
              setCurrentResult(newResult);
              setMyResults((prev) => ({ ...prev, [activeDate]: newResult }));
              const lb = await Storage.loadLeaderboard(activeDate);
              setLeaderboard(lb);
            })();
          }
        }
      }
    } else {
      // Not a SET at all — the player misjudged one of the four attributes.
      missesRef.current.push({ t: elapsedNow(), idx: sorted, type: 'bad' });
      setFlash('bad');
      flashTimer.current = setTimeout(() => { setSelected([]); setFlash(null); }, 900);
    }
  }, [selected, foundSets, puzzle, flash, name, activeDate, targetSets, practiceMode]);

  // === Handlers ===
  const toggle = (idx) => {
    if (!running) return;
    tapsRef.current.push([elapsedSec(), idx, flash ? 2 : selected.includes(idx) ? 0 : 1]);
    if (flash) {
      if (flashTimer.current) clearTimeout(flashTimer.current);
      flashTimer.current = null;
      setFlash(null);
      setSelected([idx]);
      return;
    }
    if (selected.includes(idx)) setSelected(selected.filter((x) => x !== idx));
    else if (selected.length < 3) setSelected([...selected, idx]);
  };

  // Claim `n` before accepting it. If the player supplied a sync code, we try
  // that secret instead of this device's — that's how you reclaim your own
  // name on a new phone. Returns a status the NameEntry screen renders.
  const handleNameSubmit = async (n, syncCode, password) => {
    let res;
    let secret;
    if (password) {
      // Password sign-in registers this device's own secret for the name.
      const r = await Storage.signInPassword(n, password);
      if (r === 'wrong') return 'wrong_password';
      if (r === 'locked') return 'locked';
      if (r === 'no_password') return 'no_account';
      if (r !== 'ok') return 'unavailable';
      secret = Storage.ensureSecret();
      res = 'ok';
    } else {
      secret = (syncCode && syncCode.length >= 16) ? syncCode : Storage.ensureSecret();
      res = await Storage.claimName(n, secret);
      if (res === 'taken' && !syncCode && await Storage.nameHasPassword(n)) return 'password';
    }

    if (res === 'taken' || res === 'invalid') return res;

    // 'claimed' (new name), 'ok' (already ours / valid sync code), or
    // 'unavailable' (offline — fail open, the server still gates writes).
    if (syncCode && res === 'ok') {
      Storage.setSecret(secret);  // adopt the synced identity
      Storage.noteEvent('sync_code_used');
    }
    await finishSignIn(n, res);
    return 'ok';
  };

  // New player creating an account (username + password).
  const handleCreateAccount = async (n, password) => {
    const r = await Storage.createAccount(n, password, null);
    if (r === 'created' || r === 'upgraded') {
      setHasAccount(true);
      await finishSignIn(n, 'ok');
      return 'ok';
    }
    if (r === 'taken' || r === 'exists') return 'taken';
    return r;  // 'weak' | 'invalid' | 'unavailable'
  };

  // Google sign-in. newName: the name picked for a Google account that has no
  // player yet; it is claimed first, then linked.
  const handleGoogle = async (credential, newName) => {
    if (!newName) {
      const r = await Storage.googleSignIn(credential);
      if (r.status !== 'ok') return r.status;
      await finishSignIn(r.name, 'ok');
      setHasGoogle(true);
      return 'ok';
    }
    const c = await Storage.claimName(newName, Storage.ensureSecret());
    if (c !== 'claimed' && c !== 'ok') return c;
    const l = await Storage.googleLink(newName, credential);
    if (l !== 'ok') return l;
    await finishSignIn(newName, 'ok');
    setHasGoogle(true);
    return 'ok';
  };
  // Existing player: add Google to the name in use. History doesn't move.
  const linkGoogle = async (credential) => {
    const n = (await ensureClaimed()) || name;
    const r = await Storage.googleLink(n, credential);
    if (r === 'ok') setHasGoogle(true);
    return r;
  };

  const finishSignIn = async (typed, res) => {
    // Names match in any casing at sign-in, but results are stored under the
    // registered spelling. Signing in as "eliza" must become "Eliza", or the
    // player sees none of their results and can replay puzzles they've done.
    const n = res === 'unavailable' ? typed : await Storage.registeredName(typed);
    setAutoPendingName(null);
    setShowReady(false);
    await Storage.setName(n);
    // Arrived from a group link: join now, before the name effect fires, so
    // the first board they see already includes the group.
    const code = pendingJoinRef.current;
    if (code && res !== 'unavailable') {
      pendingJoinRef.current = null;
      try {
        const j = await Storage.joinGroup(n, code);
        if (j?.status === 'ok' && j.group) chooseScope(j.group.id);
      } catch { /* they can join from the Leaderboard later */ }
    }
    setNameState(n);
    setView('game');
  };

  const refreshLeaderboard = async () => {
    setRefreshing(true);
    const lb = await Storage.loadLeaderboard(activeDate);
    setLeaderboard(lb);
    setRefreshing(false);
  };

  const openPlayerStats = (player) => {
    setViewingPlayer(player);
    setView('playerStats');
  };

  // Header "Groups" button. No groups yet: open the join/create sheet (pausing
  // a puzzle in progress so the sheet doesn't cost them time). In a group:
  // the Leaderboard, already scoped to it, where "+ Join or create" lives too.
  const openGroups = () => {
    if (groups.length === 0) {
      if (view === 'game' && !currentResult) setUserPaused(true);
      setSheet({ mode: 'join', code: null });
    } else {
      setViewingPlayer(null);
      setView('leaderboard');
    }
  };

  // Open the scoring page from anywhere; remember origin so Back returns there.
  const openScoring = () => {
    setScoringFrom(view);
    setView('scoring');
  };

  // Tab navigation
  const activeTab = (view === 'account' || view === 'switch') ? null
                  : view === 'archives' ? 'archives'
                  : view === 'leaderboard' ? 'leaderboard'
                  : (view === 'stats' || view === 'played' || view === 'sets') ? 'stats'
                  : view === 'survivor' ? 'survivor'
                  : view === 'playerStats' ? 'leaderboard'
                  : view === 'group' ? 'leaderboard'
                  : view === 'scoring' ? (scoringFrom === 'archives' ? 'archives'
                      : (scoringFrom === 'leaderboard' || scoringFrom === 'playerStats' || scoringFrom === 'stats') ? 'leaderboard'
                      : 'game')
                  : view === 'howto' ? (howToFrom === 'archives' ? 'archives' : 'game')
                  : playingDate ? 'archives'  // archived puzzle in game view
                  : 'game';

  // Replay an already-solved puzzle without it counting.
  const startPractice = (date) => {
    setPracticeMode(true);
    setPracticeRun((n) => n + 1);
    Storage.noteEventDetail('practice_started', '');
    setCurrentResult(null);
    setPlayingDate(date === todayKey ? null : date);
    setView('game');
    window.scrollTo(0, 0);
  };

  const handleTabChange = (tab) => {
    Storage.noteEventDetail('tab_view', tab);
    if (tab === 'game') {
      setPracticeMode(false);
      setPlayingDate(null);
      setView('game');
    } else if (tab === 'archives') {
      setArchiveDate(null);
      setView('archives');
    } else if (tab === 'leaderboard') {
      setViewingPlayer(null);
      setBoardDay(null);
      setView('leaderboard');
    } else if (tab === 'stats') {
      setView('stats');
    } else if (tab === 'survivor') {
      setView('survivor');
    }
  };

  const openAccount = () => {
    ensureClaimed();
    if (view !== 'account') setAccountFrom(view === 'rename' || view === 'switch' ? 'game' : view);
    setView('account');
  };
  const leaveAccount = () => {
    setView(accountFrom === 'group' && !groupView ? 'leaderboard' : accountFrom);
  };
  // After signing out or deleting: back to the name screen with a clean slate.
  const resetToNameScreen = () => {
    setNameState(null);
    setMyResults({});
    setCurrentResult(null);
    setHasAccount(null);
    setPlayingDate(null);
    setPracticeMode(false);
    setView('firstname');
  };

  // Last committed puzzle state for unfinished-puzzle records (runs after the
  // puzzle-reset effect, so that effect still sees the puzzle being left).
  useEffect(() => {
    playRef.current = { date: activeDate, practice: practiceMode, name,
                        found: foundSets.length, done: !!currentResult || foundSets.length >= targetSets };
  });

  // Derived
  const msUntilTomorrow = msUntilNextUtcMidnight();

  // Most recent archived puzzle the player hasn't finished yet: walk backward
  // from yesterday until we hit a date with no result. Bounded so we never
  // loop forever if someone has somehow solved a long unbroken run. Drives
  // the "play another" shortcut on the completion screen.
  const nextUnplayedDate = useMemo(() => {
    let cursor = utcDateKey(new Date(dateKeyToUTC(todayKey) - 86400000));
    for (let i = 0; i < 400; i++) {
      if (!myResults[cursor]) return cursor;
      cursor = utcDateKey(new Date(dateKeyToUTC(cursor) - 86400000));
    }
    return null;  // unbroken 400-day streak — nothing recent to suggest
  }, [todayKey, myResults]);

  // On an archived puzzle, "next" means the next unplayed day after this one,
  // so players can work through the archive in order (player feedback). Falls
  // back to the most recent unplayed day once there's nothing later to play.
  const nextArchiveDate = useMemo(() => {
    if (isPlayingToday) return nextUnplayedDate;
    let cursor = utcDateKey(new Date(dateKeyToUTC(activeDate) + 86400000));
    for (let i = 0; i < 400 && cursor < todayKey; i++) {
      if (!myResults[cursor]) return cursor;
      cursor = utcDateKey(new Date(dateKeyToUTC(cursor) + 86400000));
    }
    return nextUnplayedDate;
  }, [isPlayingToday, activeDate, todayKey, myResults, nextUnplayedDate]);

  // === Render ===
  if (loadingName) {
    return (
      <div className="min-h-screen bg-stone-50 flex items-center justify-center text-stone-500"
           style={{ fontFamily: '"Inter", system-ui, sans-serif' }}>
        <SharedSvgDefs />
        Loading…
      </div>
    );
  }

  if (view === 'firstname') {
    return (
      <>
        <SharedSvgDefs />
        <PreviewModeBanner />
        <NameEntry onSubmit={handleNameSubmit}
                   onCreate={USE_SUPABASE ? handleCreateAccount : undefined}
                   onGoogle={USE_SUPABASE ? handleGoogle : undefined}
                   joining={pendingJoinRef.current ? joinPreview : null} />
      </>
    );
  }

  if (view === 'switch') {
    return (
      <>
        <SharedSvgDefs />
        <PreviewModeBanner />
        <NameEntry initialMode="signin"
                   onSubmit={handleNameSubmit}
                   onCreate={USE_SUPABASE ? handleCreateAccount : undefined}
                   onGoogle={USE_SUPABASE ? handleGoogle : undefined}
                   onCancel={() => { setView(switchFrom); setSwitchFrom('account'); }} />
      </>
    );
  }

  if (view === 'rename') {
    return (
      <>
        <SharedSvgDefs />
        <PreviewModeBanner />
        <NameEntry initial={name}
                   onSubmit={handleNameSubmit}
                   onCancel={() => setView('game')}
                   mySecret={Storage.getSecret() || undefined} />
      </>
    );
  }

  // Always show a date in the header so its height is constant across tabs
  // (otherwise the two-line 'Change' control gets clipped on tabs without it).
  // On the game view show the puzzle's own date; elsewhere show today's.
  const headerDate = view === 'game' ? activeDate : todayKey;

  return (
    <div className="min-h-screen bg-stone-50 flex flex-col"
         style={{ fontFamily: '"Inter", system-ui, sans-serif' }}>
      <SharedSvgDefs />
      <PreviewModeBanner />
      <Header dateKey={headerDate} name={name}
              onRename={() => { Storage.noteEventDetail('ui_click', 'header_account'); openAccount(); }}
              onCreateAccount={hasAccount === false && hasGoogle === false ? () => {
                Storage.noteEventDetail('ui_click', 'header_create_account');
                if (view === 'game' && !currentResult) setUserPaused(true);
                ensureClaimed();
                setAccountSheet(true);
              } : undefined}
              onGroups={USE_SUPABASE ? () => { Storage.noteEventDetail('ui_click', 'header_groups'); openGroups(); } : undefined} />
      <TabBar activeTab={activeTab} onChange={handleTabChange} />

      {view === 'archives' && (
        <ArchivesContent
          initialDate={archiveDate}
          myResults={myResults}
          todayKey={todayKey}
          currentName={name}
          onPlayDate={(date) => {
            // Today => regular play; any other date => archived puzzle.
            setPracticeMode(false);
            if (date === todayKey) setPlayingDate(null);
            else setPlayingDate(date);
            setView('game');
          }}
          onPractice={startPractice}
          onOpenScoring={openScoring}
        />
      )}

      {view === 'survivor' && (
        <SurvivorContent name={name} onPlayerClick={openPlayerStats} />
      )}

      {view === 'leaderboard' && (
        <LeaderboardContent
          todayKey={todayKey}
          initialDay={boardDay}
          currentName={name}
          onPlayerClick={openPlayerStats}
          onOpenScoring={openScoring}
          groups={groups}
          scope={scope}
          onScopeChange={chooseScope}
          onOpenJoin={USE_SUPABASE ? () => { Storage.noteEventDetail('ui_click', 'leaderboard_groups'); setSheet({ mode: 'join', code: null }); } : undefined}
          onOpenGroup={(id) => { setGroupView({ id, justCreated: false }); setView('group'); }}
        />
      )}

      {view === 'group' && groupView && groups.find((g) => g.id === groupView.id) && (
        <GroupPage
          key={groupView.id}
          group={groups.find((g) => g.id === groupView.id)}
          name={name}
          todayKey={todayKey}
          justCreated={groupView.justCreated}
          onDismissCreated={() => setGroupView({ ...groupView, justCreated: false })}
          onBack={() => setView('leaderboard')}
          onGroupUpdated={upsertGroup}
          onGroupGone={(id) => {
            setGroups((prev) => prev.filter((g) => g.id !== id));
            if (scopePref === id) chooseScope('all');
            setView('leaderboard');
          }}
          onPlayerClick={openPlayerStats}
        />
      )}

      {accountSheet && name && (
        <CreateAccountSheet
          name={name}
          puzzles={Object.keys(myResults || {}).length}
          groupsCount={groups.length}
          onClose={() => setAccountSheet(false)}
          onLinkGoogle={linkGoogle}
          onDone={async (finalName, renamed) => {
            if (renamed) {
              await Storage.setName(finalName);
              setNameState(finalName);
            }
            setHasAccount(true);
          }}
        />
      )}

      {sheet && (
        <JoinSheet
          name={name}
          initialCode={sheet.code}
          initialMode={sheet.mode}
          onClose={() => setSheet(null)}
          onJoined={(g) => {
            upsertGroup(g); chooseScope(g.id); setSheet(null);
            if (view !== 'game') setView('leaderboard');
          }}
          onCreated={(g) => {
            upsertGroup(g); chooseScope(g.id); setSheet(null);
            setGroupView({ id: g.id, justCreated: true }); setView('group');
          }}
        />
      )}

      {view === 'account' && (
        <AccountContent
          name={name}
          hasAccount={hasAccount}
          hasGoogle={hasGoogle}
          onLinkGoogle={linkGoogle}
          onUnlinkGoogle={async () => {
            const r = await Storage.googleUnlink(name);
            if (r === 'ok') setHasGoogle(false);
            return r;
          }}
          puzzles={Object.keys(myResults || {}).length}
          since={Object.keys(myResults || {}).sort()[0] || null}
          groups={groups}
          onBack={leaveAccount}
          onOpenStats={() => { setStatsView('me'); setView('stats'); }}
          onOpenGroup={(id) => { setGroupView({ id, justCreated: false }); setView('group'); }}
          onOpenJoin={() => { Storage.noteEventDetail('ui_click', 'account_groups'); setSheet({ mode: 'join', code: null }); }}
          onCreateAccount={() => { Storage.noteEventDetail('ui_click', 'account_create_account'); ensureClaimed(); setAccountSheet(true); }}
          onChangeName={() => setView('rename')}
          onSwitch={() => setView('switch')}
          onRenamed={async (n) => {
            moveLocalResults(name, n);
            await Storage.setName(n);
            setNameState(n);
          }}
          onSignedOut={resetToNameScreen}
          onDeleted={resetToNameScreen}
        />
      )}

      {view === 'stats' && (
        <StatsContent
          currentName={name}
          todayKey={todayKey}
          onOpenScoring={openScoring}
          view={statsView}
          onViewChange={setStatsView}
          onOpenArchive={() => { setView('played'); window.scrollTo(0, 0); }}
          onOpenSets={() => { Storage.noteEventDetail('tab_view', 'sets'); setView('sets'); window.scrollTo(0, 0); }}
        />
      )}

      {view === 'sets' && (
        <SetDatabase
          name={name}
          myResults={myResults}
          todayKey={todayKey}
          onBack={() => { setView('stats'); window.scrollTo(0, 0); }}
          onOpenDate={(d) => { setArchiveDate(d); setView('archives'); window.scrollTo(0, 0); }}
        />
      )}

      {view === 'played' && (
        <PlayedTable
          currentName={name}
          onBack={() => { setStatsView('me'); setView('stats'); }}
          onOpenDate={(d) => { setArchiveDate(d); setView('archives'); window.scrollTo(0, 0); }}
        />
      )}

      {view === 'playerStats' && (
        <PlayerStatsContent
          player={viewingPlayer}
          todayKey={todayKey}
          currentName={name}
          onBack={() => setView('leaderboard')}
          onOpenScoring={openScoring}
        />
      )}

      {view === 'scoring' && (
        <ScoringContent onBack={() => setView(scoringFrom)} />
      )}

      {view === 'game' && currentResult && (
        <CompletedContent
          result={currentResult}
          leaderboard={leaderboard}
          name={name}
          isPlayingToday={isPlayingToday}
          practice={practiceMode}
          dateKey={activeDate}
          msUntilTomorrow={msUntilTomorrow}
          puzzle={puzzle}
          myResults={myResults}
          onPlayToday={() => handleTabChange('game')}
          onPractice={() => startPractice(activeDate)}
          nextUnplayedDate={nextArchiveDate}
          onPlayDate={(date) => { setPracticeMode(false); setPlayingDate(date); setView('game'); window.scrollTo(0, 0); }}
          onPlayerClick={openPlayerStats}
          onRefresh={refreshLeaderboard}
          refreshing={refreshing}
          onRename={openAccount}
          onOpenScoring={openScoring}
          groups={groups}
          scope={scope}
          onScopeChange={chooseScope}
          onOpenLeaderboard={() => { handleTabChange('leaderboard'); setBoardDay(activeDate); window.scrollTo(0, 0); }}
          onCreateAccount={hasAccount === false && hasGoogle === false ? () => { Storage.noteEventDetail('ui_click', 'finish_create_account'); ensureClaimed(); setAccountSheet(true); } : undefined}
        />
      )}

      {view === 'game' && !currentResult && (
        <GameContent
          puzzle={puzzle}
          targetSets={targetSets}
          time={time}
          foundSets={foundSets}
          selected={selected}
          flash={flash}
          userPaused={userPaused}
          name={name}
          isPlayingToday={isPlayingToday}
          practice={practiceMode}
          activeDate={activeDate}
          onToggle={toggle}
          onPause={() => setUserPaused(true)}
          onResume={() => setUserPaused(false)}
          onRename={openAccount}
          onOpenScoring={openScoring}
          needsStart={needsStart}
          onStart={startPuzzle}
          onHowTo={openHowTo}
          explainMisses={Object.keys(myResults).length < NEW_PLAYER_GAMES}
        />
      )}

      {view === 'howto' && (
        <HowToContent onBack={() => setView(howToFrom)}
          onPlay={() => { setPracticeMode(false); setPlayingDate(null); setView('game'); }} />
      )}

      {/* Small links at the foot of every page except mid-puzzle. */}
      {!(view === 'game' && !currentResult && !needsStart) && (
        <div className="mt-auto pt-6 pb-5 text-center text-xs text-stone-500 flex justify-center gap-4">
          {view !== 'howto' && (
            <button onClick={openHowTo} className="hover:text-stone-700 underline underline-offset-2">
              How to play
            </button>
          )}
          {USE_SUPABASE && (
            <button onClick={() => { Storage.noteEventDetail('feedback_opened', view); setFeedbackOpen(true); }}
              className="hover:text-stone-700 underline underline-offset-2">
              Send feedback
            </button>
          )}
        </div>
      )}
      {feedbackOpen && (
        <FeedbackSheet name={name} view={view} onClose={() => setFeedbackOpen(false)} />
      )}
    </div>
  );
}

// Shared with the live table (table.jsx).
export { GameCard, MiniCard, SharedSvgDefs, cleanName, makeAutoName, missReason, nameIsBlocked };
