import { describe, expect, it } from 'vitest';
import { driveVsWeight } from './landing';

const G = 6.674e-11;
/** Surface pull of a sphere of this mass (kg) and radius (m). */
const pull = (kg: number, r: number) => (G * kg) / (r * r);

describe('the landing display drive figure', () => {
  it('reads as a multiple of her weight over worlds', () => {
    expect(driveVsWeight(9.81, 1.62)).toBe('6.1× weight'); // the Packet over the Moon
    expect(driveVsWeight(9.81, 3.71)).toBe('2.6× weight'); // over Mars
    expect(driveVsWeight(9.81, 0.28)).toBe('35× weight'); // over Ceres
  });
  it('shows the pull itself where the multiple means nothing (was "241,129,244,069× weight" on a ring piece)', () => {
    // A 2.4 m, 3.7 t ring ice piece, her centre ~60 m from its centre.
    const piece = driveVsWeight(9.81, pull(3.7e3, 60));
    expect(piece).toMatch(/^pull [\d.]+ µm\/s²: weightless$/);
    expect(piece).not.toMatch(/×/);
    // Bennu (7.3e10 kg, 245 m): about 80 µm/s²; Eros (6.7e15 kg, ~8 km): mm/s².
    expect(driveVsWeight(9.81, pull(7.3e10, 245))).toMatch(/^pull 8\d µm\/s²: weightless$/);
    expect(driveVsWeight(9.81, pull(6.7e15, 8.4e3))).toMatch(/^pull [\d.]+ mm\/s²: weightless$/);
    // A tug's 0.2 m/s² against a big asteroid's pull is still a multiple worth showing.
    expect(driveVsWeight(0.2, pull(9.4e20, 470e3))).toMatch(/× weight$/);
    expect(driveVsWeight(9.81, 0)).toBe('weightless');
  });
});
