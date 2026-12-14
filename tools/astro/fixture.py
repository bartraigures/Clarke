#!/usr/bin/env python3
"""Sample the Horizons tables into the small committed fixture src/sim/fixtures/horizons.csv.

    python3 tools/astro/fixture.py <data-src/astro> > src/sim/fixtures/horizons.csv

Every table in astrocheck.ts TABLES: the Moon 48 rows, the planets and the
Earth-Moon barycentre 12 each, each moon 10, evenly spread over the table
(with an odd offset, so the rows do not all fall on the fitted grid's phase).
Then, for each moon with a table in horizons-long/ (2000-2050 every 4 days),
4 rows from 2000-2010 and 4 from 2040-2050, spread the same way.
"""
import os
import sys

TABLES = ['moon-geo', 'emb-helio'] + ['p%d99-helio' % k for k in (1, 2, 4, 5, 6, 7, 8, 9)] + \
    ['m%s' % c for c in ('401 402 501 502 503 504 505 506 601 602 603 604 605 606 607 608 701 702 703 704 705 801 802 808 901').split()]


def rows(path):
    out, on = [], False
    for line in open(path):
        if line.startswith('$$SOE'):
            on = True
            continue
        if line.startswith('$$EOE'):
            break
        if on:
            p = [x.strip() for x in line.split(',')]
            out.append((p[0], p[2], p[3], p[4]))
    return out


def main():
    d = os.path.join(sys.argv[1], 'horizons')
    print('# JPL Horizons geometric state vectors (NASA/JPL Solar System Dynamics, public domain), sampled by')
    print('# tools/astro/fixture.py from tables fetched 2026-12-13 (Moon, planets: DE441 and the satellite merges;')
    print('# moons: mar099, jup365, jup347, sat441, ura184, nep098, plu060; 2024-2031, then 2000-2010 and 2040-2050')
    print('# from the long moon tables fetched 2026-12-14). Frame: ecliptic and mean equinox of J2000')
    print('# (ICRF). Time: JD TDB. Positions km: the target centre minus the centre body\'s (table: moon-geo Moon')
    print('# from the Earth; emb-helio Earth-Moon barycentre from the Sun; pN99-helio planet centre from the Sun;')
    print('# mNNN satellite from its planet\'s centre).')
    print('table,jd,x,y,z')
    for t in TABLES:
        r = rows(os.path.join(d, t + '.txt'))
        n = 48 if t == 'moon-geo' else 12 if t.endswith('helio') else 10
        step = len(r) / n
        for k in range(n):
            jd, x, y, z = r[min(len(r) - 1, int(k * step + step * 0.37))]
            print(f'{t},{jd},{x},{y},{z}')
        lp = os.path.join(sys.argv[1], 'horizons-long', t + '.txt')
        if t.startswith('m') and os.path.exists(lp):
            r = rows(lp)
            for lo, hi in ((2451544.5, 2455197.5), (2466154.5, 2469807.5)):
                part = [x for x in r if lo <= float(x[0]) < hi]
                step = len(part) / 4
                for k in range(4):
                    jd, x, y, z = part[int(k * step + step * 0.37)]
                    print(f'{t},{jd},{x},{y},{z}')


if __name__ == '__main__':
    main()
