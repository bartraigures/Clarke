// Contacts (docs/npcs.md N3, list part): light-time sightings and the sorted, filtered list.
import { beforeAll, describe, expect, it } from 'vitest';
import { SOL } from './sol';
import { System } from './system';
import { MIDBAY } from './surface';
import { systemSites, siteMarket } from './worldground';
import { addSites, createEconomy } from './trade';
import { Traffic, solPorts } from './traffic';
import { LIGHT, contactList, sighting, type Observer } from './contacts';
import { stateIn } from './legestimate';
import { vec3 } from './kepler';
import { contactsHtml, fmtAge, fmtClosing } from '../ui/contacts';

const DAY = 86400, YEAR = 365.25 * DAY;
const T0 = 26 * YEAR + 40 * DAY;

let traffic: Traffic, sys: System, obs: Observer;
beforeAll(() => {
  const bases = systemSites({ defs: SOL });
  const econ = createEconomy();
  addSites(econ, bases.map((b) => siteMarket(b, SOL)));
  sys = new System(SOL);
  traffic = new Traffic({ sys, ports: solPorts(sys, [MIDBAY, ...bases]), econ: () => econ, t: T0 });
  // The observer: in a low orbit round the Earth, moving with it.
  const earth = sys.bodies.find((b) => b.def.id === 'earth')!;
  const p = vec3(), v = vec3();
  stateIn(earth, sys.bodies.find((b) => !b.parent)!, T0, p, v);
  obs = { p: vec3(p.x + 7e6, p.y, p.z), v: vec3(v.x, v.y + 7.5e3, v.z) };
});

describe('N3 contacts', () => {
  it('shows each ship where she was when her light left her', () => {
    const list = contactList(traffic, obs, T0, { kind: 'all' }, 400);
    expect(list.length).toBe(400);
    let far = 0, moved = 0;
    for (const c of list) {
      // Light time: the seen position is c * age from the observer, and is truly where she was at t - age.
      expect(Math.abs(c.dist - LIGHT * c.age)).toBeLessThan(1e-3 * Math.max(1, c.dist) + 1);
      const then = traffic.absolute(c.ship, T0 - c.age);
      expect(Math.hypot(then.x - c.seen.x, then.y - c.seen.y, then.z - c.seen.z)).toBeLessThan(1);
      if (c.age > 100) far++;
      // Under way and far: she has moved on since, by about her speed times the light time.
      if (c.state === 'under way' && c.age > 300) {
        const now = traffic.absolute(c.ship, T0);
        const shift = Math.hypot(now.x - c.seen.x, now.y - c.seen.y, now.z - c.seen.z);
        const speed = Math.hypot(c.vel.x, c.vel.y, c.vel.z);
        expect(shift).toBeGreaterThan(0.5 * speed * c.age);
        expect(shift).toBeLessThan(1.5 * speed * c.age + 1e3);
        moved++;
      }
    }
    console.log(`${far} ships seen more than 100 s late; ${moved} under way checked for drift; oldest sighting ${fmtAge(list[list.length - 1].age)}`);
    expect(far).toBeGreaterThan(50); // Mars and the belt are light-minutes off
    expect(moved).toBeGreaterThan(10);
  });

  it('gives a closing speed that matches the range changing', () => {
    let checked = 0;
    for (const s of traffic.ships) {
      const a = sighting(traffic, s, obs, T0);
      if (a.state !== 'under way' || a.burning || a.dist > 5e10) continue;
      // The observer coasting straight on for 10 s.
      const later: Observer = { p: vec3(obs.p.x + 10 * obs.v.x, obs.p.y + 10 * obs.v.y, obs.p.z + 10 * obs.v.z), v: obs.v };
      const b = sighting(traffic, s, later, T0 + 10);
      if (b.burning) continue;
      const rate = (a.dist - b.dist) / 10;
      expect(Math.abs(rate - a.closing)).toBeLessThan(0.02 * Math.abs(a.closing) + 2);
      if (++checked >= 40) break;
    }
    expect(checked).toBeGreaterThan(5);
  });

  it('sorts nearest first, and filters by range, drive and port', () => {
    const all = contactList(traffic, obs, T0, { kind: 'all' }, 400);
    for (let i = 1; i < all.length; i++) expect(all[i].dist).toBeGreaterThanOrEqual(all[i - 1].dist);
    // The pre-pass on present positions picks the same nearest forty as the full light-time list.
    const top = contactList(traffic, obs, T0, { kind: 'all' }, 40);
    expect(top.map((c) => c.ship.id)).toEqual(all.slice(0, 40).map((c) => c.ship.id));
    // As in the game, with the bodies placed for the time: the same list.
    sys.update(T0);
    const live = contactList(traffic, obs, T0, { kind: 'all' }, 40, true);
    expect(live.map((c) => c.ship.id)).toEqual(top.map((c) => c.ship.id));

    const range = 1e9;
    const near = contactList(traffic, obs, T0, { kind: 'near', range }, 400);
    expect(near.length).toBeGreaterThan(0);
    expect(near.every((c) => c.dist <= range)).toBe(true);
    expect(near.length).toBe(all.filter((c) => c.dist <= range).length);

    const burning = contactList(traffic, obs, T0, { kind: 'burning' }, 400);
    expect(burning.every((c) => c.burning)).toBe(true);
    expect(burning.length).toBe(all.filter((c) => c.burning).length);

    const port = contactList(traffic, obs, T0, { kind: 'port', port: 'marsroads' }, 400);
    expect(port.length).toBeGreaterThan(10);
    for (const c of port) expect([c.at?.id, c.from?.id, c.to?.id]).toContain('marsroads');
    for (let i = 1; i < port.length; i++) expect(port[i].dist).toBeGreaterThanOrEqual(port[i - 1].dist);
    console.log(`within 1 million km: ${near.length}; burning: ${burning.length}; Mars Roads: ${port.length}`);
  });

  it('is cheap enough to refresh a few times a second', () => {
    contactList(traffic, obs, T0, { kind: 'all' });
    const t0 = performance.now();
    for (let k = 0; k < 10; k++) { sys.update(T0 + k * 600); contactList(traffic, obs, T0 + k * 600, { kind: 'all' }, 40, true); }
    const ms = (performance.now() - t0) / 10;
    console.log(`contacts list of 40: ${ms.toFixed(2)} ms`);
    expect(ms).toBeLessThan(15);
  });

  it('draws the table: one row a ship, light age and range rate', () => {
    const list = contactList(traffic, obs, T0, { kind: 'all' }, 12);
    const html = contactsHtml(list, T0, list[0].ship.id);
    expect(html.match(/<tr data-id=/g)!.length).toBe(12);
    expect(html).toContain('class="on"');
    expect(contactsHtml(null, T0)).toContain('outside Sol');
    expect(fmtAge(0)).toBe('now');
    expect(fmtAge(754)).toBe('13 min ago');
    expect(fmtClosing(-1234)).toBe('-1.23 km/s');
    expect(fmtClosing(3.25)).toBe('+3.3 m/s');
  });
});
