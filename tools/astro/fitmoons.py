#!/usr/bin/env python3
"""Fit each moon's orbit to JPL Horizons vectors (and Pluto's about the Sun).

    python3 tools/astro/fitmoons.py <data-src/astro> [moon ...] [--holdout=JD] [--diag] > moons.json
    python3 tools/astro/fitmoons.py <data-src/astro> pluto > pluto.json
    (then tools/astro/emit.py writes src/sim/moonfits.ts)

Reads horizons/mNNN.txt (the moon relative to its planet's centre, ecliptic of
J2000, TDB, km; 2024-2031 every 2 days) and fits the form ephemeris.ts satEph
evaluates (SatFit): a precessing mean ellipse about a reference plane (the
Laplace plane, fitted; the ecliptic for Himalia and Nereid), plus periodic
terms in mean longitude ('l'), radius ('a') and latitude ('b').

1. Start from the osculating elements of the vectors (lines through their
   angles), with weak priors from JPL/SSD's mean elements (elem.html) where
   seven years of positions cannot tell (rates of a nearly circular or
   uninclined orbit, the plane).
2. Least squares on all positions.
3. Term discovery: the strongest peak in the residuals' periodograms
   (radial, along-track, normal) becomes a term, at its true period: a peak
   the 2-day sampling folds (periods under ~12 days) is placed at the
   lowest-order combination of this moon's, a neighbour's and the Sun's mean
   motions (and apse and node rates) that folds onto it; unplaced peaks stop
   the search. Repeat up to 14 times.
--holdout=JD fits only the rows before JD and reports the error on the rest
(how far the fit carries forward). Needs numpy and scipy.
"""
import json
import math
import os
import sys

import numpy as np
from scipy.optimize import least_squares

D = math.pi / 180
EPS = 23.4392911 * D  # obliquity used for the game's frame (astro.ts OBLIQUITY_J2000)
EPOCH = 2461589.0     # JD TT
DAY_FROM_J2000 = EPOCH - 2451545.0


def rx(a):
    c, s = math.cos(a), math.sin(a)
    return np.array([[1, 0, 0], [0, c, -s], [0, s, c]])


def rz(a):
    c, s = math.cos(a), math.sin(a)
    return np.array([[c, -s, 0], [s, c, 0], [0, 0, 1]])


def plane_axes(ra, dec):
    """ephemeris.ts planeAxes: Rz(ra + 90) Rx(90 - dec) in equatorial axes, then to the ecliptic."""
    return rx(-EPS) @ rz((ra + 90) * D) @ rx((90 - dec) * D)


def read(path):
    """Rows: JD TT, x, y, z (km), vx, vy, vz (km/s)."""
    rows = []
    on = False
    with open(path) as f:
        for line in f:
            if line.startswith('$$SOE'):
                on = True
                continue
            if line.startswith('$$EOE'):
                break
            if on:
                p = line.split(',')
                rows.append([float(p[0])] + [float(x) for x in p[2:8]])
    return np.array(rows)


def kepler(M, e):
    E = M + e * np.sin(M)
    for _ in range(30):
        E = E - (E - e * np.sin(E) - M) / (1 - e * np.cos(E))
    return E


NP = 11  # a, k0, h0, q0, p0, lam0, n, periRate, nodeRate, ra, dec; then C, S of each term


def series(p, T, terms):
    """Mean elements at T: e-vector (k, h), inclination vector (q, p) = tan(i/2) (cos node, sin node), lam (rad)."""
    a, k0, h0, q0, p0, lam0, n, wdot, odot = p[:9]
    cw, sw = np.cos(wdot * D * T), np.sin(wdot * D * T)
    co, so = np.cos(odot * D * T), np.sin(odot * D * T)
    k = k0 * cw - h0 * sw
    h = k0 * sw + h0 * cw
    q = q0 * co - p0 * so
    pp = q0 * so + p0 * co
    lam = (lam0 + n * T) * D
    for j, (what, P) in enumerate(terms):
        C, S = p[NP + 2 * j], p[NP + 2 * j + 1]
        w = 2 * math.pi * T / P
        v = C * np.cos(w) + S * np.sin(w)
        if what == 'l':
            lam = lam + v * D
        elif what == 'k':
            k = k + v
        elif what == 'h':
            h = h + v
        elif what == 'q':
            q = q + v
        elif what == 'p':
            pp = pp + v
    return k, h, q, pp, lam


def model(p, T, terms):
    """Positions (km) at T: the precessing mean ellipse, then the periodic terms in radius ('a', relative) and
    latitude ('b': along the orbit's normal, relative to a)."""
    a, ra, dec = p[0], p[9], p[10]
    k, h, q, pp, lam = series(p, T, terms)
    e = np.minimum(np.hypot(k, h), 0.99)
    peri = np.arctan2(h, k)
    inc = 2 * np.arctan(np.hypot(q, pp))
    node = np.arctan2(pp, q)
    M = lam - peri
    E = kepler(np.mod(M + math.pi, 2 * math.pi) - math.pi, e)
    xp = a * (np.cos(E) - e)
    yp = a * np.sqrt(1 - e * e) * np.sin(E)
    argp = peri - node
    cO, sO, cw, sw = np.cos(node), np.sin(node), np.cos(argp), np.sin(argp)
    ci, si = np.cos(inc), np.sin(inc)
    x = (cO * cw - sO * sw * ci) * xp + (-cO * sw - sO * cw * ci) * yp
    y = (sO * cw + cO * sw * ci) * xp + (-sO * sw + cO * cw * ci) * yp
    z = (sw * si) * xp + (cw * si) * yp
    rad = np.zeros_like(T)
    lat = np.zeros_like(T)
    for j, (what, P) in enumerate(terms):
        if what in ('a', 'b'):
            w = 2 * math.pi * T / P
            v = p[NP + 2 * j] * np.cos(w) + p[NP + 2 * j + 1] * np.sin(w)
            if what == 'a':
                rad = rad + v
            else:
                lat = lat + v
    x, y, z = x * (1 + rad) + a * lat * sO * si, y * (1 + rad) - a * lat * cO * si, z * (1 + rad) + a * lat * ci
    P = plane_axes(ra, dec)
    return (P @ np.vstack([x, y, z])).T


def osculating(R, V, gm):
    """Osculating e-vector, inclination vector and mean longitude (rad) of each row, in the given axes."""
    r = np.linalg.norm(R, axis=1)
    H = np.cross(R, V)
    hn = np.linalg.norm(H, axis=1)
    inc = np.arccos(H[:, 2] / hn)
    node = np.arctan2(H[:, 0], -H[:, 1])
    Ev = np.cross(V, H) / gm - R / r[:, None]
    e = np.linalg.norm(Ev, axis=1)
    # periapsis longitude: node + argument of periapsis (counted in the orbit)
    nx, ny = np.cos(node), np.sin(node)
    m = np.stack([-np.cos(inc) * ny, np.cos(inc) * nx, np.sin(inc)], axis=1)
    nn = np.stack([nx, ny, np.zeros_like(nx)], axis=1)
    argp = np.arctan2(np.sum(Ev * m, 1), np.sum(Ev * nn, 1))
    u = np.arctan2(np.sum(R * m, 1), np.sum(R * nn, 1))  # argument of latitude
    nu = u - argp
    E = 2 * np.arctan2(np.sqrt(1 - e) * np.sin(nu / 2), np.sqrt(1 + e) * np.cos(nu / 2))
    M = E - e * np.sin(E)
    return e, node + argp, inc, node, node + argp + M


# Starting values: (a km, e, w, M, i, node at J2000 in the plane, period d, Papsis yr, Pnode yr, ra, dec), from
# elem.html (JPL/SSD), and the planet each belongs to. Pole None: the planet's equator (IAU), as the table's
# 'equatorial' frame. Uranus: the pole opposite the IAU north pole, so the moons go round forwards.
POLES = {'mars': (317.681, 52.887), 'jupiter': (268.057, 64.495), 'saturn': (40.589, 83.537),
         'uranus': (77.311, 15.175), 'neptune': (299.36, 43.46), 'pluto': (132.993, -6.163)}
START = {
    'phobos': ('m401', 'mars', 9375, 0.015, 216.3, 189.7, 1.1, 169.2, 0.3187, 1.1, 2.3, 317.7, 52.9),
    'deimos': ('m402', 'mars', 23457, 0.0002, 0.0, 205.0, 1.8, 54.3, 1.2625, 54.0, 56.2, 316.6, 53.5),
    'io': ('m501', 'jupiter', 421800, 0.004, 49.1, 330.9, 0.04, 0.0, 1.762732, 1.333, 7.4, 268.1, 64.5),
    'europa': ('m502', 'jupiter', 671100, 0.009, 45.0, 345.4, 0.5, 184.0, 3.525463, 1.394, 30.202, 268.1, 64.5),
    'ganymede': ('m503', 'jupiter', 1070400, 0.001, 198.3, 324.8, 0.2, 58.5, 7.155588, 68.301, 137.812, 268.2, 64.6),
    'callisto': ('m504', 'jupiter', 1882700, 0.007, 43.8, 87.4, 0.3, 309.1, 16.690440, 277.921, 577.264, 268.7, 64.8),
    'amalthea': ('m505', 'jupiter', 181400, 0.003, 180.1, 310.6, 0.4, 282.9, 0.499918, 0.196, 0.393, 268.1, 64.5),
    'mimas': ('m601', 'saturn', 186000, 0.020, 160.4, 275.3, 1.6, 66.2, 0.942422, 0.493, 0.986, 40.6, 83.5),
    'enceladus': ('m602', 'saturn', 238400, 0.005, 119.5, 57.0, 0.01, 0.0, 1.370218, 2.916, 5.8, 40.6, 83.5),
    'tethys': ('m603', 'saturn', 295000, 0.001, 335.3, 0.0, 1.1, 273.0, 1.887802, 0.005, 4.982, 40.6, 83.5),
    'dione': ('m604', 'saturn', 377700, 0.002, 116.0, 212.0, 0.02, 0.0, 2.736916, 11.698, 23.0, 40.6, 83.5),
    'rhea': ('m605', 'saturn', 527200, 0.001, 44.3, 31.5, 0.3, 133.7, 4.517503, 33.939, 35.775, 40.6, 83.5),
    'titan': ('m606', 'saturn', 1221900, 0.029, 78.3, 11.7, 0.3, 78.6, 15.945448, 346.680, 687.370, 36.4, 84.0),
    'hyperion': ('m607', 'saturn', 1481500, 0.105, 214.0, 122.9, 0.6, 87.1, 21.276658, 20.843, 257.625, 40.2, 83.6),
    'iapetus': ('m608', 'saturn', 3561700, 0.028, 254.5, 74.8, 7.6, 86.5, 79.331002, 1662.900, 3130.302, 288.7, 78.9),
    'ariel': ('m701', 'uranus', 190929, 0.001, 9.6, 193.5, 0.02, 0.0, 2.520379, 28.901, 60.0, None, None),
    'umbriel': ('m702', 'uranus', 265986, 0.004, 183.4, 253.0, 0.1, 174.8, 4.144177, 64.126, 129.945, None, None),
    'titania': ('m703', 'uranus', 436298, 0.002, 184.0, 68.1, 0.1, 29.5, 8.705869, 579.928, 1644.649, None, None),
    'oberon': ('m704', 'uranus', 583511, 0.002, 132.2, 143.6, 0.1, 76.8, 13.463237, 158.604, 192.798, None, None),
    'miranda': ('m705', 'uranus', 129846, 0.001, 154.8, 73.0, 4.4, 100.9, 1.413479, 8.939, 17.787, None, None),
    'triton': ('m801', 'neptune', 354800, 0.0002, 0.0, 63.0, 157.3, 177.7, 5.8792, 675.2, 299.4, None, None),
    'proteus': ('m808', 'neptune', 117700, 0.001, 357.2, 297.4, 0.6, 355.5, 1.1229, 6.5, 13.1, None, None),
    'charon': ('m901', 'pluto', 19600, 0.0002, 0.0, 304.1, 0.01, 0.0, 6.387222, 1e9, 1e9, None, None),
    # Ecliptic-frame rows (Himalia; Nereid at its own epoch 2020-01-01.0): the ecliptic pole is RA 270, Dec 66.56.
    'himalia': ('m506', 'jupiter', 11439000, 0.160, 321.1, 78.3, 28.4, 64.2, 249.9090, 187.4, 297.1, 270.0, 66.5607),
    'nereid': ('m802', 'neptune', 5513900, 0.751, 296.8, 318.5, 5.1, 319.5, 360.133039, 7990.433, 9426.334, 270.0, 66.5607),
}
# The planets about the Sun, heliocentric (Horizons body centres; for the Earth the Earth-Moon barycentre), in the
# ecliptic's axes (pole fixed). Only the mean motion matters for the start (the rest comes from the vectors).
ECL = (270.0, 90 - 23.4392911)
for nm, P in (('mercury', 87.9691), ('venus', 224.7008), ('emb', 365.2564), ('mars', 686.9796), ('jupiter', 4332.589),
              ('saturn', 10759.22), ('uranus', 30685.4), ('neptune', 60189.0), ('pluto', 90560.0)):
    code = 'emb-helio' if nm == 'emb' else 'p%d99-helio' % (['mercury', 'venus', '', 'mars', 'jupiter', 'saturn', 'uranus', 'neptune', 'pluto'].index(nm) + 1)
    START[nm] = (code, 'sun', 0, 0, 0, 0, 0, 0, P, 1e6, 1e6) + ECL
PLANETS = ['mercury', 'venus', 'emb', 'mars', 'jupiter', 'saturn', 'uranus', 'neptune', 'pluto']
# Mean motions to start from (deg/day): the game's earlier values (sol.ts MOONS, E5 for the Galilean moons). The
# 2-day steps alias the short periods, so the fit must start within a few hundredths of a degree a day.
N_GOOD = {
    'phobos': 1128.8447569, 'deimos': 285.161879, 'amalthea': 722.631456, 'mimas': 381.9944948, 'enceladus': 262.7318978,
    'tethys': 190.6979109, 'dione': 131.5349307, 'rhea': 79.6900459, 'titan': 22.5769756, 'miranda': 254.6906576,
    'ariel': 142.8356579, 'umbriel': 86.8688879, 'titania': 41.3514246, 'oberon': 26.7394888, 'proteus': 320.7654175,
    'triton': 61.2572637, 'charon': 56.362521, 'io': 203.48895579, 'europa': 101.374724735, 'ganymede': 50.317609207,
    'callisto': 21.571071177, 'hyperion': 16.91993829, 'iapetus': 4.53795125,
}
# Periodic terms (what, period in days): 'l' in the mean longitude (deg), 'k'/'h' in the e-vector, 'q'/'p' in the
# inclination vector. Chosen from the residuals' periodograms (tools/astro/fitmoons.py --diag): Mimas and Tethys
# (their 4:2 resonance, a 70.8-year libration seen here as a slow curve), Enceladus and Dione (2:1, 11.1 years),
# Hyperion (Titan's 4:3 resonance: the 640-day libration, in longitude and in the e-vector), Titan (half a
# Saturn year), Iapetus (the Sun), Himalia and Nereid (the Sun: harmonics of the planet's year and of the
# moon's period against the Sun), the Uranian moons (their near-resonances).
YR = 365.25
TERMS = {
    'mimas': [('l', 70.8 * YR)], 'tethys': [('l', 70.8 * YR)],
    'enceladus': [('l', 11.1 * YR)], 'dione': [('l', 11.1 * YR)],
    'hyperion': [('l', 640.0), ('k', 640.0), ('h', 640.0), ('l', 63.8)],
    'titan': [('l', 0.5 * 10759.22)],
}
# Moons whose discovered terms made the fit worse on years it had not seen (--holdout): the plain fit is kept.
NO_DISCOVER = {'nereid', 'pluto'}
FIXED_POLE = {'himalia', 'nereid', 'mercury', 'venus', 'emb', 'mars', 'jupiter', 'saturn', 'uranus', 'neptune', 'pluto'}
GM = {'sun': 132712440041.9, 'mars': 42828.37, 'jupiter': 126686534.0, 'saturn': 37931207.0, 'uranus': 5793951.0, 'neptune': 6835100.0, 'pluto': 975.5}


def make_resid(terms, T, X, pri, wpri):
    def resid(q):
        r = (model(q, T, terms) - X).ravel()
        return np.concatenate([r, [(q[j] - v) / s * wpri for j, v, s in pri]])
    return resid


# The planets' mean motions round the Sun, deg/day (for the Sun's terms in distant moons).
SUN_N = {'mars': 0.5240711, 'jupiter': 0.0830912, 'saturn': 0.0334597, 'uranus': 0.0117257, 'neptune': 0.0059810, 'pluto': 0.0039757}
def alias(f, fs):
    """Where a frequency (cycles/day) shows in samples fs a day."""
    return abs(f - round(f / fs) * fs)


def candidates(name, planet, base):
    """Physically likely frequencies (cycles/day, with an order): small integer combinations of this moon's mean
    motion and apse and node rates, a neighbour's, and the Sun's."""
    me = base[name]
    out = []
    others = [o for o, v in START.items() if v[1] == planet and o != name and o in base]
    ns = SUN_N.get(planet, 0.0)
    import itertools
    for o in others + [None]:
        no = base[o]['n'] if o else 0.0
        wo = base[o]['periRate'] if o else 0.0
        oo = base[o]['nodeRate'] if o else 0.0
        for a_, b_, c_, d_, e_, g_, h_ in itertools.product(range(-4, 5), range(-4, 5) if o else [0], range(-2, 3) if ns else [0], range(-1, 2), range(-2, 3), range(-1, 2) if o else [0], range(-2, 3) if o else [0]):
            order = abs(a_) + abs(b_) + abs(c_) + abs(d_) + abs(e_) + abs(g_) + abs(h_)
            if order == 0 or order > 6 or (a_ == 0 and b_ == 0 and c_ == 0):
                continue
            # d'Alembert: the coefficients of the angles sum to zero (the frame's origin of longitude drops out)
            if a_ + b_ + c_ + d_ + e_ + g_ + h_ != 0:
                continue
            f = (a_ * me['n'] + b_ * no + c_ * ns + d_ * me['periRate'] + e_ * me['nodeRate'] + g_ * wo + h_ * oo) / 360.0
            if abs(f) < 1e-7:
                continue
            out.append((order, abs(f), (a_, b_, c_, d_, e_, g_, h_, o)))
    out.sort(key=lambda c: (c[0], c[1]))
    return out


def peak(T, c):
    from scipy.signal import lombscargle
    step = float(np.median(np.diff(T)))
    periods = np.exp(np.linspace(np.log(2.01 * step), np.log(3 * (T[-1] - T[0])), 40000))
    amp = np.sqrt(4 * lombscargle(T, c - c.mean(), 2 * np.pi / periods) / len(T))
    j = int(np.argmax(amp))
    return periods[j], amp[j]


def components(p, T, X, terms):
    Y = model(p, T, terms)
    v = model(p, T + 1e-3, terms) - Y
    Rr = Y / np.linalg.norm(Y, axis=1)[:, None]
    Nn = np.cross(Y, v)
    Nn /= np.linalg.norm(Nn, axis=1)[:, None]
    Tt = np.cross(Nn, Rr)
    d = X - Y
    return [np.sum(d * u, 1) for u in (Rr, Tt, Nn)]


def discover(name, planet, p, T, X, terms, resid_for, base):
    """Add periodic terms one period at a time where the residuals show one, at its true (not aliased) period."""
    a = p[0]
    thr = max(1.0, 4e-6 * a)
    step = float(np.median(np.diff(T)))
    SPAN, FS = T[-1] - T[0], 1 / step
    cands = candidates(name, planet, base)
    tried = set()
    for _ in range(14):
        comps = components(p, T, X, terms)
        best = max((peak(T, c) for c in comps), key=lambda pa: pa[1])
        Pobs, amp = best
        if amp < thr:
            break
        fobs = 1 / Pobs
        Ptrue = None
        slow = Pobs > 6 * step
        tol = 0.15 / SPAN if slow else 0.4 / SPAN
        for order, f, combo in cands:
            if abs((f if slow else alias(f, FS)) - fobs) < tol:
                Ptrue = 1 / f
                break
        if Ptrue is None and slow:
            Ptrue = Pobs
        key = round(Pobs, 1)
        if Ptrue is None or key in tried:
            print(f"  {name}: peak {Pobs:.2f} d ({amp:.0f} km) not placed", file=sys.stderr)
            break
        tried.add(key)
        print(f"  {name}: peak {Pobs:.2f} d ({amp:.0f} km) -> term {Ptrue:.4f} d", file=sys.stderr)
        new = [('l', Ptrue), ('a', Ptrue), ('b', Ptrue)]
        terms = list(terms) + new
        q = np.concatenate([p, np.zeros(2 * len(new))])
        sol = least_squares(resid_for(terms), q, x_scale='jac', max_nfev=4000)
        p = sol.x
    return p, terms


def unwrap_line(T, ang):
    """Least-squares line through unwrapped angles (rad): value at T = 0 and rate per day."""
    u = np.unwrap(ang)
    A = np.vstack([np.ones_like(T), T]).T
    c, *_ = np.linalg.lstsq(A, u, rcond=None)
    return c[0], c[1]


def fit(data_dir, name, terms=None, verbose=False, base=None):
    code, planet, a, e, w, M, i, node, Pd, Paps, Pnode, ra, dec = START[name]
    rows = read(os.path.join(data_dir, 'horizons', f'{code}.txt'))
    held = rows[rows[:, 0] >= HOLDOUT] if HOLDOUT else rows[:0]
    if HOLDOUT:
        rows = rows[rows[:, 0] < HOLDOUT]
    T = rows[:, 0] - EPOCH
    X = rows[:, 1:4]
    if ra is None:
        ra, dec = POLES[planet]
    terms = TERMS.get(name, []) if terms is None else terms
    # Start: osculating elements in the plane's axes, lines through their angles.
    Pm = plane_axes(ra, dec)
    R = X @ Pm
    V = rows[:, 4:7] @ Pm
    eo, peri, inc, nd, lam = osculating(R, V, GM[planet])
    n = N_GOOD.get(name, 360.0 / Pd)
    e0 = float(np.median(eo))
    i0 = float(np.median(inc))
    p0w, wdot = unwrap_line(T, peri)
    p0o, odot = unwrap_line(T, nd)
    tabw, tabo = 360.0 / (Paps * YR), -360.0 / (Pnode * YR)
    wdot, odot = math.degrees(wdot), math.degrees(odot)
    if e0 < 2e-4:
        wdot = tabw
    if i0 < 2e-4 * D or abs(i0 - math.pi) < 2e-4:
        odot = tabo
    l0, dl = unwrap_line(T, lam - n * D * T)
    n = n + math.degrees(dl)
    p = [a, e0 * math.cos(p0w), e0 * math.sin(p0w), math.tan(i0 / 2) * math.cos(p0o), math.tan(i0 / 2) * math.sin(p0o),
         math.degrees(l0) % 360, n, wdot, odot, ra, dec] + [0.0] * (2 * len(terms))
    p[0] = float(np.mean(np.linalg.norm(X, axis=1)))
    # Weak priors where the positions cannot tell: rates where e or i is tiny, the pole where i is tiny.
    pri = []
    if e0 < 1e-3:
        pri.append((7, tabw, max(abs(tabw) * 0.3, 1e-5)))
    if i0 < 0.05 * D:
        pri.append((8, tabo, max(abs(tabo) * 0.3, 1e-5)))
    pole_sig = 1e-6 if name in FIXED_POLE else 0.5
    pri += [(9, ra, pole_sig), (10, dec, pole_sig)]
    wpri = math.sqrt(len(T)) * p[0] * 1e-5

    resid = make_resid(terms, T, X, pri, wpri)

    sol = least_squares(resid, p, x_scale='jac', max_nfev=6000)
    p = sol.x
    if base is not None and name not in NO_DISCOVER:
        p, terms = discover(name, planet, p, T, X, terms, resid_for=lambda tt: make_resid(tt, T, X, pri, wpri), base=base)
    d = np.linalg.norm(model(p, T, terms) - X, axis=1)
    a, k0, h0, q0, pp0, lam0, n, wdot, odot, ra, dec = p[:NP]
    out = {
        'a': a, 'e': math.hypot(k0, h0), 'peri': math.degrees(math.atan2(h0, k0)) % 360, 'i': math.degrees(2 * math.atan(math.hypot(q0, pp0))),
        'node': math.degrees(math.atan2(pp0, q0)) % 360, 'lam': lam0 % 360, 'n': n, 'periRate': wdot, 'nodeRate': odot,
        'pole': [ra % 360, dec], 'terms': [[t[0], t[1], p[NP + 2 * j], p[NP + 2 * j + 1]] for j, t in enumerate(terms)],
        'rmsKm': float(np.sqrt(np.mean(d * d))), 'maxKm': float(d.max()), 'rows': int(len(T)),
    }
    if len(held):
        dh = np.linalg.norm(model(p, held[:, 0] - EPOCH, terms) - held[:, 1:4], axis=1)
        out['heldRmsKm'], out['heldMaxKm'] = float(np.sqrt(np.mean(dh * dh))), float(dh.max())
        print(f"{name:10s} held-out rows {len(held)}: rms {out['heldRmsKm']:10.1f} km  max {out['heldMaxKm']:10.1f} km", file=sys.stderr)
    if verbose:
        diag(name, p, T, X, terms)
    return out


def diag(name, p, T, X, terms):
    """Residuals along radial, transverse and normal, and the strongest periods in each (aliased below 4 days)."""
    from scipy.signal import lombscargle
    Y = model(p, T, terms)
    v = model(p, T + 1e-3, terms) - Y
    Rr = Y / np.linalg.norm(Y, axis=1)[:, None]
    Nn = np.cross(Y, v)
    Nn /= np.linalg.norm(Nn, axis=1)[:, None]
    Tt = np.cross(Nn, Rr)
    d = X - Y
    periods = np.exp(np.linspace(np.log(4.05), np.log(6000), 30000))
    for lab, u in (('R', Rr), ('T', Tt), ('N', Nn)):
        c = np.sum(d * u, 1)
        amp = np.sqrt(4 * lombscargle(T, c - c.mean(), 2 * np.pi / periods) / len(T))
        pick = []
        for j in np.argsort(-amp):
            if all(abs(math.log(periods[j] / periods[k])) > 0.03 for k in pick):
                pick.append(j)
            if len(pick) >= 5:
                break
        print(f"  {name} {lab} rms {np.sqrt(np.mean(c * c)):8.1f}: " + ' '.join(f"{periods[j]:.2f}d:{amp[j]:.0f}" for j in pick), file=sys.stderr)


HOLDOUT = 0.0  # --holdout=JD: fit only to the rows before it, and report the error on the rows after


def main():
    global HOLDOUT
    for x in sys.argv[1:]:
        if x.startswith('--holdout='):
            HOLDOUT = float(x.split('=')[1])
    args = [x for x in sys.argv[1:] if not x.startswith('--')]
    data = args[0]
    names = args[1:] or [nm for nm in START if nm not in PLANETS]
    if names == ['planets']:
        names = PLANETS
    res = {}
    group = PLANETS if any(nm in PLANETS for nm in names) else [nm for nm in START if nm not in PLANETS]
    base = {nm: fit(data, nm) for nm in group}
    for nm in names:
        res[nm] = fit(data, nm, verbose='--diag' in sys.argv, base=base)
        print(f"{nm:10s} rms {res[nm]['rmsKm']:10.1f} km  max {res[nm]['maxKm']:10.1f} km", file=sys.stderr)
    print(json.dumps(res, indent=1))


if __name__ == '__main__':
    main()
