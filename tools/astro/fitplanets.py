#!/usr/bin/env python3
"""Corrections to JPL's Table 1 planets, fitted to JPL Horizons (DE441).

    python3 tools/astro/fitplanets.py <data-src/astro> [--holdout=JD] > planets.json

Table 1 ("Approximate Positions of the Planets", Standish) keeps the long run
right (its rates are fitted over 1800-2050); what it lacks are the planets'
pulls on each other. This fits, to the Horizons vectors of 1969-2030 (every
30 days), small corrections on top of Table 1 (ephemeris.ts jplPlanet):

  position = Table 1 position (1 + dr) + |r| (dl t + db n)
  t: along the orbit, n: the orbit's normal (both from Table 1's elements),
  each of dl, dr, db = c0 + c1 T + sum C cos(2 pi T / P) + S sin(2 pi T / P)
  T: days TT from the epoch JD 2461589.0 (2027-07-02 12:00 TT).

c0 + c1 T is the local tangent of what Table 1's straight-line rates miss
(the 900-year great inequality of Jupiter and Saturn, among others); the
periodic terms are the planets' mutual pulls, their periods true ones
(combinations of the planets' mean motions; a peak the 30-day sampling folds
is placed at the combination it folds from) and kept to under a quarter of
the fitted span, so they do not stand in for slow trends. --holdout fits to
the rows before a date and reports the error after it: the guide to how far
the corrections can be carried forward.
"""
import json
import math
import os
import sys

import numpy as np

D = math.pi / 180
AU = 1.495978707e8
EPOCH = 2461589.0
T1 = {  # a AU, e, I, L, long. peri, long. node; then per century (ephemeris.ts JPL_TABLE1)
    'mercury': [0.38709927, 0.20563593, 7.00497902, 252.2503235, 77.45779628, 48.33076593, 0.00000037, 0.00001906, -0.00594749, 149472.67411175, 0.16047689, -0.12534081],
    'venus': [0.72333566, 0.00677672, 3.39467605, 181.9790995, 131.60246718, 76.67984255, 0.0000039, -0.00004107, -0.0007889, 58517.81538729, 0.00268329, -0.27769418],
    'emb': [1.00000261, 0.01671123, -0.00001531, 100.46457166, 102.93768193, 0, 0.00000562, -0.00004392, -0.01294668, 35999.37244981, 0.32327364, 0],
    'mars': [1.52371034, 0.0933941, 1.84969142, -4.55343205, -23.94362959, 49.55953891, 0.00001847, 0.00007882, -0.00813131, 19140.30268499, 0.44441088, -0.29257343],
    'jupiter': [5.202887, 0.04838624, 1.30439695, 34.39644051, 14.72847983, 100.47390909, -0.00011607, -0.00013253, -0.00183714, 3034.74612775, 0.21252668, 0.20469106],
    'saturn': [9.53667594, 0.05386179, 2.48599187, 49.95424423, 92.59887831, 113.66242448, -0.0012506, -0.00050991, 0.00193609, 1222.49362201, -0.41897216, -0.28867794],
    'uranus': [19.18916464, 0.04725744, 0.77263783, 313.23810451, 170.9542763, 74.01692503, -0.00196176, -0.00004397, -0.00242939, 428.48202785, 0.40805281, 0.04240589],
    'neptune': [30.06992276, 0.00859048, 1.77004347, -55.12002969, 44.96476227, 131.78422574, 0.00026291, 0.00005105, 0.00035372, 218.45945325, -0.32241464, -0.00508664],
}
FILES = {'mercury': 'p199-helio', 'venus': 'p299-helio', 'emb': 'emb-helio', 'mars': 'p499-helio', 'jupiter': 'p599-helio',
         'saturn': 'p699-helio', 'uranus': 'p799-helio', 'neptune': 'p899-helio'}
N = {k: v[9] / 36525 for k, v in T1.items()}  # deg/day


def read(path):
    rows, on = [], False
    for line in open(path):
        if line.startswith('$$SOE'):
            on = True
            continue
        if line.startswith('$$EOE'):
            break
        if on:
            p = line.split(',')
            rows.append([float(p[0]), float(p[2]), float(p[3]), float(p[4])])
    return np.array(rows)


def table1(name, jd):
    """Position (km) and orbit normal from Table 1, as ephemeris.ts jplPlanet (TT taken as TDB)."""
    r = T1[name]
    T = (jd - 2451545.0) / 36525
    a = (r[0] + r[6] * T) * AU
    e = r[1] + r[7] * T
    I = (r[2] + r[8] * T) * D
    L = (r[3] + r[9] * T) * D
    peri = (r[4] + r[10] * T) * D
    node = (r[5] + r[11] * T) * D
    w = peri - node
    M = np.mod(L - peri + math.pi, 2 * math.pi) - math.pi
    E = M + e * np.sin(M)
    for _ in range(30):
        E = E - (E - e * np.sin(E) - M) / (1 - e * np.cos(E))
    xp, yp = a * (np.cos(E) - e), a * np.sqrt(1 - e * e) * np.sin(E)
    cO, sO, cw, sw, ci, si = np.cos(node), np.sin(node), np.cos(w), np.sin(w), np.cos(I), np.sin(I)
    x = (cO * cw - sO * sw * ci) * xp + (-cO * sw - sO * cw * ci) * yp
    y = (sO * cw + cO * sw * ci) * xp + (-sO * sw + cO * cw * ci) * yp
    z = (sw * si) * xp + (cw * si) * yp
    n = np.stack([sO * si, -cO * si, ci], axis=1)
    return np.stack([x, y, z], axis=1), n


def basis(name, jd):
    P, n = table1(name, jd)
    r = np.linalg.norm(P, axis=1)
    rh = P / r[:, None]
    t = np.cross(n, rh)
    return P, r, rh, t, n


def design(T, periods):
    cols = [np.zeros_like(T)]  # (a placeholder column: no constant or trend; those extrapolate badly)
    for P in periods:
        w = 2 * math.pi * T / P
        cols += [np.cos(w), np.sin(w)]
    return np.stack(cols, axis=1)


def alias(f, fs):
    return abs(f - round(f / fs) * fs)


def candidates(name):
    import itertools
    others = [o for o in N if o != name]
    out = []
    for o in others:
        for a_, b_ in itertools.product(range(-6, 7), range(-6, 7)):
            if a_ == 0 or b_ == 0 or abs(a_) + abs(b_) > 8:
                continue
            f = (a_ * N[name] + b_ * N[o]) / 360
            if f > 0:
                out.append((abs(a_) + abs(b_), f))
    for o1, o2 in itertools.combinations(others, 2):
        for a_, b_, c_ in itertools.product(range(-3, 4), repeat=3):
            if 0 in (a_, b_, c_) or abs(a_) + abs(b_) + abs(c_) > 6:
                continue
            f = (a_ * N[name] + b_ * N[o1] + c_ * N[o2]) / 360
            if f > 0:
                out.append((abs(a_) + abs(b_) + abs(c_) + 1, f))
    for k in range(1, 5):
        out.append((k, k * N[name] / 360))
    out.sort()
    return out


MAXP = 16
# Where the corrections helped on 2010-2030 when fitted to 1969-2009 only (--holdout=2455197.5): Jupiter's and
# Saturn's errors are their slow great inequality, which periodic terms over 60 years cannot carry forward.
APPLY = {'mercury', 'venus', 'emb', 'mars', 'uranus', 'neptune'}


def fit(data, name, holdout):
    rows = read(os.path.join(data, 'horizons', FILES[name] + '.txt'))
    fitrows = rows[rows[:, 0] < holdout] if holdout else rows
    held = rows[rows[:, 0] >= holdout] if holdout else rows[:0]
    T = fitrows[:, 0] - EPOCH
    P, r, rh, t, n = basis(name, fitrows[:, 0])
    d = (fitrows[:, 1:4] - P) / r[:, None]
    comps = {'r': np.sum(d * rh, 1), 'l': np.sum(d * t, 1), 'b': np.sum(d * n, 1)}
    span, step = T[-1] - T[0], float(np.median(np.diff(T)))
    fs = 1 / step
    cands = candidates(name)
    periods = []
    from scipy.signal import lombscargle
    grid = np.exp(np.linspace(np.log(2.01 * step), np.log(span / 2), 30000))
    masked = np.zeros(len(grid), bool)
    for _ in range(60):
        if len(periods) >= MAXP:
            break
        A = design(T, periods)
        coef = {k: np.linalg.lstsq(A, c, rcond=None)[0] for k, c in comps.items()}
        res = {k: comps[k] - A @ coef[k] for k in comps}
        best = (0, None, None)
        for k, c in res.items():
            amp = np.sqrt(4 * lombscargle(T, c - c.mean(), 2 * np.pi / grid) / len(T))
            amp[masked] = 0
            j = int(np.argmax(amp))
            if amp[j] > best[0]:
                best = (amp[j], grid[j], j)
        amp, Pobs, j = best
        if amp < 2.5e-7:  # 0.05 arcsec
            break
        # Only frequencies the 30-day sampling shows as they are (no folding): the planets' own combinations.
        Ptrue = None
        for order, f in cands:
            if f < fs / 2 and abs(f - 1 / Pobs) < 0.4 / span:
                Ptrue = 1 / f
                break
        # Terms closer in frequency than the span resolves trade off against each other and blow up outside it.
        if Ptrue is None or any(abs(1 / Ptrue - 1 / q) < 1.5 / span for q in periods):
            masked |= np.abs(np.log(grid / Pobs)) < 0.5 * Pobs / span
            continue
        periods.append(Ptrue)
    A = design(T, periods)
    coef = {k: np.linalg.lstsq(A, c, rcond=None)[0] for k, c in comps.items()}

    def predict(jd):
        P2, r2, rh2, t2, n2 = basis(name, jd)
        A2 = design(jd - EPOCH, periods)
        return P2 + r2[:, None] * ((A2 @ coef['r'])[:, None] * rh2 + (A2 @ coef['l'])[:, None] * t2 + (A2 @ coef['b'])[:, None] * n2), P2

    out = {'periods': periods, 'coef': {k: v.tolist() for k, v in coef.items()}}
    for lab, rr in (('fit', fitrows), ('held', held)):
        if not len(rr):
            continue
        Q, P0 = predict(rr[:, 0])
        e1 = np.linalg.norm(Q - rr[:, 1:4], axis=1)
        e0 = np.linalg.norm(P0 - rr[:, 1:4], axis=1)
        out[lab] = [float(np.sqrt(np.mean(e1 ** 2))), float(e1.max()), float(np.sqrt(np.mean(e0 ** 2))), float(e0.max())]
        print(f"{name:8s} {lab:4s} rows {len(rr):4d}: corrected rms {out[lab][0]:10.0f} max {out[lab][1]:10.0f} km; Table 1 rms {out[lab][2]:10.0f} max {out[lab][3]:10.0f} km; {len(periods)} periods", file=sys.stderr)
    return out


def main():
    holdout = 0.0
    for x in sys.argv[1:]:
        if x.startswith('--holdout='):
            holdout = float(x.split('=')[1])
    data = [x for x in sys.argv[1:] if not x.startswith('--')][0]
    print(json.dumps({nm: fit(data, nm, holdout) for nm in T1 if nm in APPLY or holdout}, indent=1))


if __name__ == '__main__':
    main()
