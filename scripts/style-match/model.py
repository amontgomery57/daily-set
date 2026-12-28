"""Style match model for dailyset.net/style. See README.md in this folder.

Input: games as [player_id, date, completed_at, splits, misses]; player_id is a hash,
never a username. Output: public/style/data.json.
"""
import numpy as np
from collections import defaultdict

# --- choice model: which set was taken, out of those still on the board ---
CH = ['color', 'shape', 'shade', 'num', 'solid', 'open', 'ones', 'threes', 'type', 'theme', 'reuse', 'row', 'col', 'near']
# 13 habits as combinations of the 14 fitted numbers, in the page's order
HAB = ['color', 'shape', 'shade', 'num', 'solid>open', '1s>2s', '3s>2s', 'spread', 'right', 'low', 'reuse', 'theme', 'type']
MAP = np.zeros((13, 14))
for i, j in enumerate([0, 1, 2, 3, 4, 6, 7, 13, 12, 11, 10, 9, 8]):
    MAP[i, j] = 1
MAP[4, 5] = -1      # solid minus open
MAP[7, 13] = -1     # spread = not near
MAP[2, [4, 5]] = 1 / 3   # shared shading, averaged over solid, open and striped
MAP[3, [6, 7]] = 1 / 3   # shared number, averaged over 1s, 2s and 3s
# --- per-game measures (NaN = not recorded) ---
PG = ['start', 'uneven', 'stall', 'wrong', 'repick']
FAULT = ['fcolor', 'fshape', 'fshade', 'fnum']
MISSES_SINCE = 1784592000000   # 2026-07-21 UTC: earlier games have no mistake data


def parse(rows, puz):
    """First play of each puzzle by each player, with everything derived from it."""
    rows = sorted(rows, key=lambda r: r[2] or 0)
    seen, out = set(), []
    for pid, date, c, splits, misses in rows:
        if (pid, date) in seen or date not in puz or len(splits) != 6:
            continue
        cards = puz[date].split(' ')
        S = [tuple(sorted(int(i) for i in s['idx'])) for s in splits]
        if len(set(S)) != 6 or any(s['t'] is None for s in splits):
            continue
        seen.add((pid, date))
        F, L = [], []
        for s in S:
            v = [[cards[i][0], cards[i][1], cards[i][2:4], cards[i][4]] for i in s]
            val = [v[0][k] if v[0][k] == v[1][k] == v[2][k] else None for k in range(4)]
            r, q = [i // 4 for i in s], [i % 4 for i in s]
            F.append([*(x is not None for x in val), val[2] == 'so', val[2] == 'op', val[3] == '1', val[3] == '3',
                      0, 0, 0, np.mean(r) - 1, np.mean(q) - 1.5, -(np.ptp(r) + np.ptp(q)) / 2])
            L.append(val)
        F = np.array(F, float)
        X, M = np.zeros((5, 6, 14)), np.zeros((5, 6), bool)
        for t in range(5):
            for o in range(t, 6):
                x = F[o].copy()
                if t:
                    a, b = L[t - 1], L[o]
                    x[8] = all((p is None) == (w is None) for p, w in zip(a, b))
                    x[9] = sum(p is not None and p == w for p, w in zip(a, b))
                    x[10] = len(set(S[o]) & set(S[t - 1]))
                X[t, o - t], M[t, o - t] = x, True
        T = np.array([float(s['t']) for s in splits])
        g = np.log(np.clip(np.diff(np.r_[0, T]), .3, 600))
        has = isinstance(misses, list) and (c or 0) >= MISSES_SINCE
        wrong = rep = 0
        fault = np.zeros(4)
        for m in misses or []:
            if m['type'] == 'dup':
                rep += 1
                continue
            wrong += 1
            cs = [cards[int(i)] for i in m['idx']]
            bad = [len({k[a:b] for k in cs}) == 2 for a, b in ((0, 1), (1, 2), (2, 4), (4, 5))]
            if sum(bad) == 1:
                fault[bad.index(True)] += 1
        n = np.nan
        y = [g[0] - g.mean(), g.std(), g[5] - g.mean(), np.log1p(wrong) if has else n, np.log1p(rep) if has else n, np.log(T[-1])]
        out.append((pid, date, c or 0, X, M, y, fault if has else np.zeros(4)))
    return out


def two_way(Y, p, d, it=8, k=3.0):
    """Remove each puzzle's effect, estimated jointly with player effects."""
    Y = Y.copy()
    nd, np_ = d.max() + 1, p.max() + 1
    for j in range(Y.shape[1]):
        ok = np.isfinite(Y[:, j]); y, P, D = Y[ok, j], p[ok], d[ok]
        mu = y.mean(); a = np.zeros(np_); b = np.zeros(nd)
        for _ in range(it):
            b = np.bincount(D, y - mu - a[P], nd) / (np.bincount(D, minlength=nd) + k)
            a = np.bincount(P, y - mu - b[D], np_) / (np.bincount(P, minlength=np_) + 1)
        Y[ok, j] = y - b[D]
    return Y


def fit(X, M, b0, prec, it=10):
    x, m = X.reshape(-1, 6, 14), M.reshape(-1, 6)
    b = b0.copy()
    for k in range(it + 1):
        u = np.where(m, x @ b, -1e9); u -= u.max(1, keepdims=True)
        w = np.exp(u); w /= w.sum(1, keepdims=True)
        mu = np.einsum('ij,ijk->ik', w, x)
        H = (x * w[..., None]).reshape(-1, 14).T @ x.reshape(-1, 14) - mu.T @ mu + prec
        if k == it:
            return b, np.linalg.inv(H)
        b = b + np.linalg.solve(H, (x[:, 0] - mu).sum(0) - prec @ (b - b0))


class Data:
    def __init__(s, games):
        ids = sorted({g[0] for g in games}); ix = {v: i for i, v in enumerate(ids)}
        dates = {v: i for i, v in enumerate(sorted({g[1] for g in games}))}
        s.ids = np.array(ids); s.p = np.array([ix[g[0]] for g in games]); s.c = np.array([g[2] for g in games])
        s.X = np.array([g[3] for g in games]); s.M = np.array([g[4] for g in games])
        s.raw = np.array([g[5] for g in games], float); s.f = np.array([g[6] for g in games])
        s.Y = two_way(s.raw, s.p, np.array([dates[g[1]] for g in games]))


def raw_estimates(D, idx, players, prior):
    """Unshrunk-ish estimates with standard errors for each player, from the games in idx."""
    b0, prec = prior
    by = defaultdict(list)
    for i in idx: by[D.p[i]].append(i)
    B, V, sp = [], [], []
    s2 = np.array([np.nanvar(D.Y[idx][:, j] - _pm(D, idx, j)) for j in range(5)])
    pool = D.f[idx].sum(0) + 1; pool /= pool.sum()
    for q in players:
        ii = np.array(by[q])
        b, C = fit(D.X[ii], D.M[ii], b0, prec)
        h, hv = MAP @ b, np.diag(MAP @ C @ MAP.T)
        Y = D.Y[ii][:, :5]; n = np.isfinite(Y).sum(0)
        m = np.where(n > 0, np.nansum(Y, 0) / np.maximum(n, 1), np.nan)
        v = np.where(n > 0, s2 / np.maximum(n, 1), np.inf)
        k = D.f[ii].sum(0); N = k.sum()
        fr = k / N if N else pool * np.nan
        # picks within a game are related, so count them at half weight
        fv = pool * (1 - pool) / (N / 2) if N else np.full(4, np.inf)
        B.append([*h, *m, *fr]); V.append([*hv, *v, *fv]); sp.append(np.mean(D.Y[ii][:, 5]))
    return np.array(B, float), np.array(V, float), np.array(sp)


def _pm(D, idx, j):
    y, p = D.Y[idx][:, j], D.p[idx]; ok = np.isfinite(y); n = D.p.max() + 1
    m = np.bincount(p[ok], y[ok], n) / np.maximum(np.bincount(p[ok], minlength=n), 1)
    return m[p]


def choice_prior(D, idx, reg):
    ii = idx[np.isin(D.p[idx], reg)]
    # each regular counts equally, however much they play
    b0 = np.mean([fit(D.X[ii[D.p[ii] == q]], D.M[ii[D.p[ii] == q]], np.zeros(14), np.eye(14) * .5)[0] for q in reg], 0)
    return b0, np.eye(14) * .25     # weak prior; the real shrinking happens in posterior()


def posterior(B, V, sp, reg, cols, scale=False):
    """Shrink each number toward the typical regular by how noisy it is. Speed is removed from
    the rhythm and mistake measures. Returns standardized means, variances and reliabilities; with
    scale=True also the value of a typical regular and the size of one unit, in original terms."""
    B, V = B[:, cols].copy(), V[:, cols]
    # speeds outside the regulars' range are held at its edge
    lo, hi = np.percentile(sp[reg], [2, 98]); z = np.clip(sp, lo, hi) - sp[reg].mean(); Q = np.c_[np.ones(len(sp)), z, z ** 2]
    Z, W, R = np.zeros(B.shape), np.zeros(B.shape), np.zeros(B.shape[1])
    base, unit = np.zeros(B.shape[1]), np.zeros(B.shape[1])
    for j, c in enumerate(cols):
        ok = np.isfinite(B[:, j]) & np.isfinite(V[:, j]); r = reg[ok[reg]]
        if c >= 13:
            w = 1 / (V[r, j] + np.var(B[r, j])); A = Q[r]
            q = np.linalg.solve((A * w[:, None]).T @ A, (A * w[:, None]).T @ B[r, j])
            B[ok, j] -= Q[ok] @ q; base[j] = q[0]
        mu = B[r, j].mean(); tau = max(B[r, j].var(ddof=1) - V[r, j].mean(), .05 * B[r, j].var(ddof=1))
        k = np.where(ok, tau / (tau + np.where(ok, V[:, j], 1)), 0)
        Z[:, j] = np.where(ok, k * (np.where(ok, B[:, j], mu) - mu), 0) / tau ** .5
        W[:, j] = 1 - k
        R[j] = tau / (tau + V[r, j].mean())
        base[j] += mu; unit[j] = tau ** .5
    return (Z, W, R, base, unit) if scale else (Z, W, R)


CAP = 16.0   # soft cap: a gap on one trait can never add more than this (4 units, squared)


def soft(q):
    """The wider the gap on one trait, the less each extra bit counts. Same formula in index.html."""
    return q / (1 + q / CAP)


def dist2(Z, W, w):
    """Expected squared difference between true habits, given what each player's games show."""
    d = (soft((Z[:, None] - Z[None]) ** 2 + W[:, None] + W[None]) * w).sum(2)
    np.fill_diagonal(d, 0)
    return d
