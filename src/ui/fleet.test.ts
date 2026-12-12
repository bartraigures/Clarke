import { describe, expect, it } from 'vitest';
import { fleetHtml, type FleetRow } from './fleet';

const row = (o: Partial<FleetRow>): FleetRow => ({ i: 0, name: 'Packet', cls: 'Packet', where: 'docked at High Dock', fuel: 1, cargo: 0, hold: 300, hull: 1, active: true, carried: null, hired: false, ...o });

describe('the fleet panel', () => {
  it('lists each ship with her figures and the buttons that apply', () => {
    const html = fleetHtml([
      row({}),
      row({ i: 1, name: 'Patience <&>', cls: 'Hoy', where: 'orbiting Earth', fuel: 0.42, cargo: 4, hold: 10, hull: 0.8, active: false }),
      row({ i: 2, name: 'Pinnace 1', cls: 'Pinnace', where: "on Packet's cradle", active: false, carried: 's1', hired: true, launch: true }),
    ], null);
    expect(html).toContain('Patience &lt;&amp;&gt;');
    expect(html).toContain('42%');
    expect(html).toContain('4.0/10 t');
    expect(html).toContain('data-act="fly" data-i="1"');
    expect(html).not.toContain('data-act="fly" data-i="2"'); // on a cradle: launch her instead
    expect(html).toContain('data-act="launch" data-i="2"');
    expect(html).toContain('(hired)');
    expect(html).not.toContain('SHIPYARD');
    expect(html).not.toContain('data-act="refuel"');
    // With water in her host's hold, and her host docked: refuel and stow.
    const more = fleetHtml([row({ i: 2, name: 'Pinnace 1', active: false, carried: 's1', launch: true, refuel: true, stow: true })], null);
    expect(more).toContain('data-act="refuel" data-i="2"');
    expect(more).toContain('data-act="stow" data-i="2"');
    // A wreck: abandon; a hired one owing her charge: not.
    expect(fleetHtml([row({ i: 3, active: false, wreck: true })], null)).toContain('data-act="abandon" data-i="3"');
    expect(fleetHtml([row({ i: 3, active: false, wreck: true, owed: 22500 })], null)).not.toContain('abandon');
    const yard = fleetHtml([row({})], { station: 'High Dock', buy: [], hire: [], sell: [],
      scrap: [{ i: 3, name: 'Pinnace 1', value: 3150, fee: 2010, credits: 1140, ok: true }],
      settle: [{ i: 4, name: 'Hired one', charge: 22500, ok: false, reason: 'too poor' }] });
    expect(yard).toContain('data-act="scrap" data-i="3"');
    expect(yard).toMatch(/salvage fee 2,010/);
    expect(yard).toMatch(/data-act="settle" data-i="4" disabled/);
  });
  it('shows a yard\'s ships for sale, hire and what can be sold there', () => {
    const html = fleetHtml([row({})], {
      station: 'High Dock',
      buy: [{ cls: 'hoy', name: 'Hoy', price: 180000, blurb: 'tug', ok: false, reason: 'too dear' }],
      hire: [{ cls: 'lander', name: 'Pinnace', rate: 150, ok: true }, { cls: 'lighter', name: 'Lighter', rate: 400, ok: false, reason: 'No free berth' }],
      sell: [{ i: 1, name: 'Pinnace 1', credits: -450, ok: true, hired: true }],
    });
    expect(html).toContain('SHIPYARD  High Dock');
    expect(html).toMatch(/data-cls="hoy" disabled/);
    expect(html).toContain('hand back');
    expect(html).toContain('Lighter for hire');
    expect(html).toMatch(/data-act="hire" data-cls="lighter" disabled/);
  });
  it('shows each class\'s crew, and a privateer\'s prize-crew berths', () => {
    const html = fleetHtml([row({})], {
      station: 'High Dock', hire: [], sell: [],
      buy: [{ cls: 'privateer', name: 'Privateer', price: 900000, blurb: 'raider', ok: true, crew: 40, prizeCrew: 20 }, { cls: 'hoy', name: 'Hoy', price: 180000, blurb: 'tug', ok: true, crew: 3 }],
    });
    expect(html).toContain('crew 40 + 20 prize');
    expect(html).toMatch(/Hoy <span class="dim">crew 3<\/span>/);
  });
});
