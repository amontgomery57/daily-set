"""python3 build.py games.json puzzles.json ../../public/style/data.json
games.json: list of [player_id, date, completed_at, splits, misses]; puzzles.json: {date: "ro so1 ..."} (see README)"""
import json, sys
from model import *

COLS = list(range(13)) + [13, 14, 16, 17, 18, 19, 22]   # 13 habits, 2 rhythm, 2 mistake rates, 2 misjudged features, near misses
REG, MIN, DRAWS = 60, 30, 1000


def score(D, seed=0):
    n = np.bincount(D.p)
    reg = np.where(n >= REG)[0]; rough = np.where((n >= MIN) & (n < REG))[0]
    order = np.r_[reg[np.argsort(-n[reg], kind='stable')], rough[np.argsort(-n[rough], kind='stable')]]
    idx = np.where(np.isin(D.p, order))[0]; R0 = np.arange(len(reg))
    E = raw_estimates(D, idx, order, choice_prior(D, idx, reg))
    Z, W, w, base, unit = posterior(*E, R0, COLS, scale=True)
    d = np.sqrt(dist2(Z, W, w)); med = np.median(d[:len(reg), :len(reg)][np.triu_indices(len(reg), 1)])
    to = lambda x: 100 * 2 ** (-x / med)
    rng = np.random.default_rng(seed); T = len(order); lo = np.zeros((T, T)); hi = lo.copy()
    # one shared set of plausible habits per player per draw
    S = Z + np.sqrt(W) * rng.standard_normal((DRAWS, *Z.shape))
    for i in range(T):
        q = to(np.sqrt((soft((S[:, i][:, None] - S) ** 2) * w).sum(2)))
        a, c, b = np.percentile(q, [10, 50, 90], 0); lo[i], hi[i] = a - c, b - c
    M = to(d); lo, hi = np.clip(M + lo, 0, 100), np.clip(M + hi, 0, 100)    # spread of the draws, around the score
    for a in (M, lo, hi): np.fill_diagonal(a, 100)
    pct = np.array([[(Z[R0, j] < Z[i, j]).mean() * 100 for j in range(len(COLS))] for i in range(T)])
    pct[~np.isfinite(E[0][:, COLS])] = -1    # nothing recorded for this trait
    med_t = [np.median(np.exp(D.raw[D.p == q, 5])) for q in order]
    k = len(reg); iu = np.triu_indices(k, 1)
    part = (soft((Z[:k, None] - Z[None, :k]) ** 2 + UNC * (W[:k, None] + W[None, :k])) * w)[iu]
    share = (part / part.sum(1, keepdims=True)).mean(0)      # usual part of the gap between two regulars
    return dict(base=base, unit=unit, share=share, order=order, reg=len(reg), n=n[order], M=M, lo=lo, hi=hi, pct=pct, med=med_t, Z=Z, W=W, w=w, d50=med)


if __name__ == '__main__':
    rows, puz = json.load(open(sys.argv[1])), json.load(open(sys.argv[2]))
    D = Data(parse(rows, puz)); r = score(D); I = lambda a: np.rint(a).astype(int).tolist()
    json.dump(dict(ids=D.ids[r['order']].tolist(), regulars=r['reg'], games=I(r['n']), med=I(np.array(r['med'])),
                   pct=I(r['pct']), M=I(r['M']), lo=I(r['lo']), hi=I(r['hi']),
                   z=np.round(r['Z'], 2).tolist(), v=np.round(r['W'], 3).tolist(),
                   **{k: np.round(r[k], 4).tolist() for k in ('w', 'base', 'unit', 'share')}, cap=CAP, unc=UNC), open(sys.argv[3], 'w'), separators=(',', ':'))
    print('players', len(r['order']), 'regulars', r['reg'], 'top pair', np.sort(r['M'][r['M'] < 100])[-1].round(1))
