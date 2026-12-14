#!/usr/bin/env python3
"""Read MOON_FITS back out of src/sim/moonfits.ts as fitmoons.py's JSON (for --seed).

    python3 tools/astro/seed.py src/sim/moonfits.ts > seed.json
"""
import json
import re
import sys


def main():
    s = open(sys.argv[1]).read()
    body = s[s.index('MOON_FITS'):s.index('export const PLUTO_FIT')]
    out = {}
    for m in re.finditer(r"^  (\w+): \{ (.*?)\}, // ", body, re.S | re.M):
        name, txt = m.group(1), m.group(2)
        d = {k: float(re.search(r'\b%s: ([-\d.e+]+)' % k, txt).group(1))
             for k in ('a', 'e', 'peri', 'i', 'node', 'lam', 'n', 'periRate', 'nodeRate')}
        d['pole'] = json.loads(re.search(r'pole: (\[[^\]]*\])', txt).group(1))
        t = re.search(r'terms: (\[\[.*\]\])', txt, re.S)
        d['terms'] = json.loads(t.group(1).replace("'", '"')) if t else []
        out[name] = d
    print(json.dumps(out, indent=1))


if __name__ == '__main__':
    main()
