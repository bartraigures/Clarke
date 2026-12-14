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

The long fit (what moonfits.ts holds, 2026-12-14), each moon on its own:

    python3 tools/astro/fitmoons.py <data-src/astro> <moon> --long --seed=old.json \
        --discover=20 --refine=2 --vel=1 [--window=JD1:JD2] > <moon>.json
    (Hyperion: --discover=40 --refine=3.) Then emit.py <all>.json --old=src/sim/moonfits.ts.

--long      adds horizons-long/mNNN.txt (2000-2050 every 4 days) to the 2-day rows.
--seed=F    starts each moon from an earlier fit (F: fitmoons.py's JSON; the
            committed one: tools/astro/seed.py src/sim/moonfits.ts), its terms included.
--vel=W     fits the velocities too (weight W / mean motion, at most TAU_MAX):
            they separate a term from the ones the sampling folds it onto.
--refine=N  N rounds of letting every term's period move (prior: one
            resolution element), each followed by more discovery.
--window=JD1:JD2  fits only rows inside; reports the error on the long
            table's rows outside (the held-out check).
--discover=N  peaks to place per round (default 14).
With --long the discovery also takes peaks the 4-day sampling folds onto
slow-looking periods (a moon's own frequencies land near 30 days for Europa),
never quicker than 2.5 times the moon's mean motion, and tries up to three
placements, keeping the lowest order that does nearly as well as the best.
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


_BASIS = {}


def term_sums(p, T, terms):
    """The periodic terms summed by kind ('l', 'k', ...) at T. The cos and sin columns are kept for the last few
    (T, terms) pairs: least squares evaluates the same times over and over."""
    if not terms:
        return {}
    Bc, Bs, masks = basis(T, terms)
    c = np.asarray(p[NP::2], dtype=float)
    s_ = np.asarray(p[NP + 1::2], dtype=float)
    return {w: Bc[:, m] @ c[m] + Bs[:, m] @ s_[m] for w, m in masks.items()}


def basis(T, terms):
    key = (T.ctypes.data, len(T), float(T[0]), float(T[-1]), tuple(terms))
    b = _BASIS.get(key)
    if b is not None and not np.array_equal(b[3], T):
        b = None
    if b is None:
        if len(_BASIS) > 12:
            _BASIS.clear()
        W = 2 * math.pi * np.outer(T, 1 / np.array([t[1] for t in terms]))
        kinds = sorted(set(t[0] for t in terms))
        b = (np.cos(W), np.sin(W), {w: np.array([t[0] == w for t in terms]) for w in kinds}, T.copy())
        _BASIS[key] = b
    return b[:3]


def series(p, T, terms, off=None):
    """Mean elements at T: e-vector (k, h), inclination vector (q, p) = tan(i/2) (cos node, sin node), lam (rad)."""
    a, k0, h0, q0, p0, lam0, n, wdot, odot = p[:9]
    cw, sw = np.cos(wdot * D * T), np.sin(wdot * D * T)
    co, so = np.cos(odot * D * T), np.sin(odot * D * T)
    k = k0 * cw - h0 * sw
    h = k0 * sw + h0 * cw
    q = q0 * co - p0 * so
    pp = q0 * so + p0 * co
    lam = (lam0 + n * T) * D
    ts = dict(term_sums(p, T, terms))
    for w, v in (off or {}).items():
        ts[w] = ts.get(w, 0.0) + v
    z = 0.0
    return k + ts.get('k', z), h + ts.get('h', z), q + ts.get('q', z), pp + ts.get('p', z), lam + ts.get('l', z) * D


def model(p, T, terms, off=None):
    """Positions (km) at T: the precessing mean ellipse, then the periodic terms in radius ('a', relative) and
    latitude ('b': along the orbit's normal, relative to a). off: extra values added to the terms' sums (the
    Jacobian's channels)."""
    a, ra, dec = p[0], p[9], p[10]
    k, h, q, pp, lam = series(p, T, terms, off)
    ts = dict(term_sums(p, T, terms))
    for w in ('a', 'b'):
        if off and w in off:
            ts[w] = ts.get(w, 0.0) + off[w]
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
    rad = ts.get('a', np.zeros_like(T))
    lat = ts.get('b', np.zeros_like(T))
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
# Moons whose discovered terms made the fit worse on years it had not seen (--holdout): the plain fit is kept
# (seven years of rows only; with --long every moon has its terms discovered).
NO_DISCOVER = {'nereid', 'pluto'}
FIXED_POLE = {'himalia', 'nereid', 'mercury', 'venus', 'emb', 'mars', 'jupiter', 'saturn', 'uranus', 'neptune', 'pluto'}
GM = {'sun': 132712440041.9, 'mars': 42828.37, 'jupiter': 126686534.0, 'saturn': 37931207.0, 'uranus': 5793951.0, 'neptune': 6835100.0, 'pluto': 975.5}


TAU_MAX = 5e4  # s
HV = 1e-3  # days: the step of the centred difference that gives the model's velocity


class Obs:
    """The rows a fit sees: times T (days from the epoch), positions X (km), velocities V (km/s), and the weight
    tau (s) that turns a velocity error into km: 1 / the moon's mean motion, so a term at the orbital frequency
    counts the same in both, but at most TAU_MAX (for the slow outer moons a heavier weight costs position). The velocities pin down terms the sampling folds: a term of 1.77 days and one of
    15 days look alike every 2 or 4 days, but not in velocity. Tall: the times the model is evaluated at (T, then
    T - HV and T + HV for the velocities)."""

    def __init__(self, T, X, V, tau):
        self.T, self.X, self.V, self.tau = T, X, V, tau
        self.N = len(T)
        self.Tall = np.concatenate([T, T - HV, T + HV]) if tau > 0 else T

    def rows(self, Y):
        """Residual rows (km) from the model at Tall (3 columns)."""
        N = self.N
        r = (Y[:N] - self.X).ravel()
        if self.tau <= 0:
            return r
        v = (Y[2 * N:] - Y[N:2 * N]) / (2 * HV * 86400)
        return np.concatenate([r, (self.tau * (v - self.V)).ravel()])

    def jrows(self, J):
        """The same for a Jacobian of the model at Tall (3 len(Tall) rows)."""
        N = self.N
        if self.tau <= 0:
            return J
        n = J.shape[1]
        Jr = J.reshape(3 * N, 3, n)
        Jv = (Jr[2 * N:] - Jr[N:2 * N]) * (self.tau / (2 * HV * 86400))
        return np.concatenate([Jr[:N].reshape(3 * N, n), Jv.reshape(3 * N, n)])


def make_resid(terms, obs, pri, wpri):
    def resid(q):
        r = obs.rows(model(q, obs.Tall, terms))
        return np.concatenate([r, [(q[j] - v) / s * wpri for j, v, s in pri]])

    def jac(q):
        """Numerical for the elements and pole; through the seven channels the terms add to (each enters as its
        cos and sin columns times the channel's derivative) for the terms' coefficients."""
        J = jacobian(q, obs.Tall, terms, pri, wpri)
        M = 3 * len(obs.Tall)
        return np.vstack([obs.jrows(J[:M]), J[M:]])
    resid.jac = jac
    return resid


def jacobian(q, T, terms, pri, wpri, extra=0, chans=None):
    if True:
        q = np.asarray(q, dtype=float)
        n = len(q) + extra
        J = np.zeros((3 * len(T) + len(pri), n))
        Y0 = model(q, T, terms)
        for j in range(NP):
            h = 1e-7 * max(abs(q[j]), 1e-3)
            qq = q.copy()
            qq[j] += h
            J[:3 * len(T), j] = ((model(qq, T, terms) - Y0) / h).ravel()
        if terms:
            Bc, Bs, masks = basis(T, terms)
            for w, m in masks.items():
                h = {'l': 1e-6, 'a': 1e-8, 'b': 1e-8}.get(w, 1e-7)
                dY = (model(q, T, terms, {w: h}) - Y0) / h  # per unit of the channel (deg for 'l')
                if chans is not None:
                    chans[w] = dY
                idx = np.nonzero(m)[0]
                for jj in idx:
                    J[:3 * len(T), NP + 2 * jj] = (dY * Bc[:, jj][:, None]).ravel()
                    J[:3 * len(T), NP + 2 * jj + 1] = (dY * Bs[:, jj][:, None]).ravel()
        for r, (j, v, s) in enumerate(pri):
            J[3 * len(T) + r, j] = wpri / s
        return J


def refine_periods(p, terms, obs, pri, wpri):
    """Let every term's period move (terms of one period together), with a weak prior of one resolution element
    (P^2 / span): periods placed from a short span, or from a neighbour's rates, are sharpened by the long one."""
    if not terms:
        return p, terms
    T = obs.Tall
    span = obs.T[-1] - obs.T[0]
    P0 = []
    for _, P in terms:
        if P not in P0:
            P0.append(P)
    g = np.array([P0.index(P) for _, P in terms])
    G = len(P0)
    sig = np.array([P * P / span for P in P0])
    m = len(p)

    def eff(q):
        dP = q[m:]
        return [(w, P + dP[g[j]]) for j, (w, P) in enumerate(terms)]

    def resid(q):
        te = eff(q)
        r = obs.rows(model(q[:m], T, te))
        return np.concatenate([r, [(q[j] - v) / s * wpri for j, v, s in pri], q[m:] / sig * wpri])

    def jac(q):
        te = eff(q)
        chans = {}
        J0 = jacobian(q[:m], T, te, pri, wpri, extra=G, chans=chans)
        J = np.vstack([J0, np.zeros((G, m + G))])
        J[3 * len(T) + len(pri) + np.arange(G), m + np.arange(G)] = wpri / sig
        for j, (w, P) in enumerate(te):
            C, S = q[NP + 2 * j], q[NP + 2 * j + 1]
            wt = 2 * math.pi * T / P
            d = (C * np.sin(wt) - S * np.cos(wt)) * wt / P  # d/dP of C cos + S sin
            J[:3 * len(T), m + g[j]] += (chans[w] * d[:, None]).ravel()
        M = 3 * len(T)
        return np.vstack([obs.jrows(J[:M]), J[M:]])

    q0 = np.concatenate([p, np.zeros(G)])
    sol = least_squares(resid, q0, jac=jac, x_scale='jac', max_nfev=200)
    moved = sol.x[m:] / sig
    print(f"  refine periods: {G} periods, largest move {np.max(np.abs(moved)):.2f} resolution elements, "
          f"cost {0.5 * np.sum(resid(q0) ** 2):.4g} -> {sol.cost:.4g}", file=sys.stderr)
    return sol.x[:m], eff(sol.x)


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


def peak(T, c, blocked=()):
    """The strongest period in the residuals c (km) and its amplitude. Coarse search: an FFT of the rows on the
    main grid (the step most rows keep), zero-padded; then a fine Lomb-Scargle on all rows about the best."""
    from scipy.signal import lombscargle
    step = float(np.median(np.diff(T)))
    on = np.abs((T - T[0]) / step - np.round((T - T[0]) / step)) < 1e-6
    k = np.round((T[on] - T[0]) / step).astype(int)
    g = np.zeros(k[-1] + 1)
    g[k] = c[on] - c[on].mean()
    nfft = 1 << int(math.ceil(math.log2(8 * len(g))))
    F = np.abs(np.fft.rfft(g, nfft)) * 2 / len(k)
    f = np.fft.rfftfreq(nfft, step)
    ok = (f > 1 / (3 * (T[-1] - T[0]))) & (f < 1 / (2.01 * step))
    for fb in blocked:
        ok &= np.abs(f - fb) > 0.6 / (T[-1] - T[0])
    j = int(np.argmax(np.where(ok, F, 0)))
    df = f[1] - f[0]
    fine = np.linspace(max(f[j] - 2 * df, 1e-9), f[j] + 2 * df, 200)
    af = np.sqrt(4 * lombscargle(T, c - c.mean(), 2 * np.pi * fine) / len(T))
    m = int(np.argmax(af))
    return 1 / fine[m], af[m]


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
    blocked = []
    for _ in range(MAX_DISCOVER):
        comps = components(p, T, X, terms)
        best = max((peak(T, c, blocked) for c in comps), key=lambda pa: pa[1])
        Pobs, amp = best
        if amp < thr:
            break
        fobs = 1 / Pobs
        slow = Pobs > 6 * step
        tol = 0.15 / SPAN if slow else 0.4 / SPAN
        have = [P for _, P in terms]
        new_p = lambda P: all(abs(P - h) > 1e-7 * h for h in have)
        # Placements: the lowest-order combinations that land on the peak, directly or folded by the 4-day
        # sampling (a moon's own orbital frequencies fold onto slow-looking periods: Europa's onto ~31 days), and
        # for a slow peak the peak itself. The 2-day rows of 2024-2031 tell most of them apart; where they cannot
        # the lowest order is taken. Nothing quicker than 2.5 times the moon's own mean motion: between samples
        # such a term would swing the moon about.
        fmax = 2.5 * base[name]['n'] / 360.0
        opts = []
        for order, f, combo in cands:
            if f > fmax:
                continue
            if (abs(f - fobs) < tol or abs(alias(f, FS) - fobs) < 0.4 / SPAN) and new_p(1 / f):
                if all(abs(1 / f - o) > 1e-7 * o for o in opts):
                    opts.append(1 / f)
            if len(opts) >= 3:
                break
        if slow and new_p(Pobs) and all(abs(Pobs - o) > 0.001 * o for o in opts):
            opts.append(Pobs)
        if not opts:
            print(f"  {name}: peak {Pobs:.2f} d ({amp:.0f} km) not placed", file=sys.stderr)
            blocked.append(fobs)
            if len(blocked) > 4:
                break
            continue
        c0 = 0.5 * np.sum(resid_for(terms)(p) ** 2)
        trial = []
        for Ptrue in opts:
            new = [('l', Ptrue), ('a', Ptrue), ('b', Ptrue)]
            tt = list(terms) + new
            q = np.concatenate([p, np.zeros(2 * len(new))])
            rf = resid_for(tt)
            sol = least_squares(rf, q, jac=rf.jac, x_scale='jac', max_nfev=200)
            trial.append((sol.cost, Ptrue, tt, sol.x))
        cmin = min(t[0] for t in trial)
        if c0 - cmin < 1e-3 * c0:
            print(f"  {name}: peak {Pobs:.2f} d ({amp:.0f} km): no gain", file=sys.stderr)
            blocked.append(fobs)
            if len(blocked) > 4:
                break
            continue
        # The lowest-order placement that does nearly as well as the best (the samples may not tell them apart).
        cost, Ptrue, terms, p = next(t for t in trial if c0 - t[0] >= 0.9 * (c0 - cmin))
        print(f"  {name}: peak {Pobs:.2f} d ({amp:.0f} km) -> term {Ptrue:.4f} d (of {len(opts)})", file=sys.stderr)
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
    full = rows
    if LONG and os.path.exists(os.path.join(data_dir, 'horizons-long', f'{code}.txt')):
        full = read(os.path.join(data_dir, 'horizons-long', f'{code}.txt'))
        rows = np.concatenate([full, rows[~np.isin(rows[:, 0], full[:, 0])]])
        rows = rows[np.argsort(rows[:, 0])]
    held = rows[rows[:, 0] >= HOLDOUT] if HOLDOUT else rows[:0]
    if HOLDOUT:
        rows = rows[rows[:, 0] < HOLDOUT]
    if WINDOW:
        inside = lambda r: (r[:, 0] >= WINDOW[0]) & (r[:, 0] < WINDOW[1])
        held = full[~inside(full)]
        rows = rows[inside(rows)]
    T = rows[:, 0] - EPOCH
    X = rows[:, 1:4]
    tau = VEL * min(1 / (N_GOOD.get(name, 360.0 / Pd) * D / 86400), TAU_MAX)
    obs = Obs(T, X, rows[:, 4:7], tau)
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

    resid = make_resid(terms, obs, pri, wpri)

    if SEED and name in SEED:
        # Start from an earlier fit: its elements and its terms (true periods, found where the sampling resolved them).
        sd = SEED[name]
        terms = [(t[0], t[1]) for t in sd['terms']]
        ti = math.tan(sd['i'] * D / 2)
        p = [sd['a'], sd['e'] * math.cos(sd['peri'] * D), sd['e'] * math.sin(sd['peri'] * D), ti * math.cos(sd['node'] * D),
             ti * math.sin(sd['node'] * D), sd['lam'], sd['n'], sd['periRate'], sd['nodeRate'], sd['pole'][0], sd['pole'][1]]
        p += [x for t in sd['terms'] for x in (t[2], t[3])]
        pri = [(j, v, s) for j, v, s in pri if j < 9] + [(9, sd['pole'][0], pole_sig), (10, sd['pole'][1], pole_sig)]
        resid = make_resid(terms, obs, pri, wpri)
    sol = least_squares(resid, p, jac=resid.jac, x_scale="jac", max_nfev=400, xtol=1e-12, ftol=1e-12)
    print(f"  {name}: lsq nfev {sol.nfev} status {sol.status} cost {sol.cost:.4g} start {0.5*np.sum(resid(np.array(p))**2):.4g}", file=sys.stderr)
    p = sol.x
    if base is not None and (LONG or name not in NO_DISCOVER):
        rf = lambda tt: make_resid(tt, obs, pri, wpri)
        p, terms = discover(name, planet, p, T, X, terms, resid_for=rf, base=base)
        for _ in range(REFINE):
            p, terms = refine_periods(p, terms, obs, pri, wpri)
            p, terms = discover(name, planet, p, T, X, terms, resid_for=rf, base=base)
    d = np.linalg.norm(model(p, T, terms) - X, axis=1)
    a, k0, h0, q0, pp0, lam0, n, wdot, odot, ra, dec = p[:NP]
    out = {
        'a': a, 'e': math.hypot(k0, h0), 'peri': math.degrees(math.atan2(h0, k0)) % 360, 'i': math.degrees(2 * math.atan(math.hypot(q0, pp0))),
        'node': math.degrees(math.atan2(pp0, q0)) % 360, 'lam': lam0 % 360, 'n': n, 'periRate': wdot, 'nodeRate': odot,
        'pole': [ra % 360, dec], 'terms': [[t[0], t[1], p[NP + 2 * j], p[NP + 2 * j + 1]] for j, t in enumerate(terms)],
        'rmsKm': float(np.sqrt(np.mean(d * d))), 'maxKm': float(d.max()), 'rows': int(len(T)),
    }
    def verr(r):
        t = r[:, 0] - EPOCH
        v = (model(p, t + HV, terms) - model(p, t - HV, terms)) / (2 * HV * 86400)
        e = np.linalg.norm(v - r[:, 4:7], axis=1) * 1000
        return float(np.sqrt(np.mean(e * e))), float(e.max())
    out['velRmsMs'], out['velMaxMs'] = verr(rows)
    if len(held):
        dh = np.linalg.norm(model(p, held[:, 0] - EPOCH, terms) - held[:, 1:4], axis=1)
        out['heldRmsKm'], out['heldMaxKm'] = float(np.sqrt(np.mean(dh * dh))), float(dh.max())
        out['heldVelRmsMs'], out['heldVelMaxMs'] = verr(held)
        print(f"{name:10s} held-out rows {len(held)}: rms {out['heldRmsKm']:10.1f} km  max {out['heldMaxKm']:10.1f} km", file=sys.stderr)
    dw = np.linalg.norm(model(p, full[:, 0] - EPOCH, terms) - full[:, 1:4], axis=1)
    out['spanRmsKm'], out['spanMaxKm'] = float(np.sqrt(np.mean(dw * dw))), float(dw.max())
    out['span'] = [float(full[0, 0]), float(full[-1, 0])]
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
WINDOW = None  # --window=JD1:JD2: fit only to the rows within, and report the error on the long table's rows outside
LONG = False   # --long: horizons-long/mNNN.txt (2000-2050 every 4 days) as well as horizons/ (2024-2031 every 2 days)
SEED = None    # --seed=moons.json: start each moon from an earlier fit (elements and terms)
MAX_DISCOVER = 14
VEL = 0.0      # --vel=W: fit the velocities too, weighted W / the mean motion (0: positions only, as before)
REFINE = 0     # --refine=N: N rounds of sharpening every term's period, each followed by more discovery


def main():
    global HOLDOUT, WINDOW, LONG, SEED, MAX_DISCOVER, REFINE, VEL
    for x in sys.argv[1:]:
        if x.startswith('--holdout='):
            HOLDOUT = float(x.split('=')[1])
        if x.startswith('--window='):
            WINDOW = [float(v) for v in x.split('=')[1].split(':')]
        if x == '--long':
            LONG = True
        if x.startswith('--seed='):
            SEED = json.load(open(x.split('=', 1)[1]))
        if x.startswith('--vel='):
            VEL = float(x.split('=')[1])
        if x.startswith('--refine='):
            REFINE = int(x.split('=')[1])
        if x.startswith('--discover='):
            MAX_DISCOVER = int(x.split('=')[1])
    args = [x for x in sys.argv[1:] if not x.startswith('--')]
    data = args[0]
    names = args[1:] or [nm for nm in START if nm not in PLANETS]
    if names == ['planets']:
        names = PLANETS
    res = {}
    group = PLANETS if any(nm in PLANETS for nm in names) else [nm for nm in START if nm not in PLANETS]
    base = {nm: SEED[nm] for nm in group} if SEED and all(nm in SEED for nm in group) else {nm: fit(data, nm) for nm in group}
    for nm in names:
        res[nm] = fit(data, nm, verbose='--diag' in sys.argv, base=base)
        print(f"{nm:10s} rms {res[nm]['rmsKm']:10.1f} km  max {res[nm]['maxKm']:10.1f} km  whole table rms {res[nm]['spanRmsKm']:10.1f} max {res[nm]['spanMaxKm']:10.1f}  velocity rms {res[nm]['velRmsMs']:.2f} max {res[nm]['velMaxMs']:.2f} m/s", file=sys.stderr)
    print(json.dumps(res, indent=1))


if __name__ == '__main__':
    main()
