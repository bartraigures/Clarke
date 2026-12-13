// The landing display: a map of the ground straight below, north up, with
// the pads near by, where the ship is drifting to, and which way her nose
// leans; and under it the figures a pilot puts her down by (sim/surface.ts
// surfaceReadout). Shown low over any body whose ground is known, in the
// docking display's place.
import { TOUCHDOWN, rangeBearing, type SurfaceReadout, type SurfaceSite } from '../sim/surface';

/** A pad (or aim point) to mark: where it is, and whether it is free. */
export interface LandingMark {
  lat: number;
  lon: number;
  label: string;
  radius: number;
  /** keepout: a protected place (Tranquility Base) and its ring. */
  kind: 'free' | 'parked' | 'aim' | 'keepout';
}

export interface LandingFlags {
  /** Main drive throttle 0..1; her drive's acceleration at full throttle, and the local pull, m/s² (driveVsWeight). */
  throttle: number;
  accel: number;
  g: number;
  gear: boolean;
  hold: boolean;
  /** Nose lean, as east and north components of the nose's tilt from vertical, degrees. */
  leanEast: number;
  leanNorth: number;
  /** Landed: where, and what it offers. */
  landed: string | null;
  /** Autopilot status, if it has her. */
  auto: string | null;
  note: string;
  bodyRadius: number;
  /** A warning to show (inside a protected zone). */
  warn?: string;
}

/**
 * The drive line's figure: her drive's push against her weight here, at full
 * throttle. Over a world that pull is what matters ("2.3x weight"). Over a
 * rock of a few tonnes (a ring piece taken with the grapple) or a small
 * asteroid her drive outweighs its pull a million to a billion times over,
 * and the ratio says nothing: show the pull itself, in units that fit.
 */
export function driveVsWeight(accel: number, g: number): string {
  if (!(g > 0) || !Number.isFinite(g)) return 'weightless';
  const twr = accel / g;
  if (twr < 1000) return `${twr.toFixed(twr < 10 ? 1 : 0)}× weight`;
  const pull = g >= 0.01 ? `${g.toFixed(2)} m/s²` : g >= 1e-3 ? `${(g * 1e3).toPrecision(2)} mm/s²` : `${(g * 1e6).toPrecision(2)} µm/s²`;
  return `pull ${pull}: weightless`;
}

const fmtM = (m: number) => (Math.abs(m) < 10000 ? `${m.toFixed(0)} m` : `${(m / 1000).toFixed(1)} km`);
const fmtS = (s: number) => (!Number.isFinite(s) ? '--' : s < 120 ? `${s.toFixed(0)} s` : `${(s / 60).toFixed(1)} min`);

export function createLandingDisplay() {
  const box = document.getElementById('land')!;
  box.innerHTML = `<canvas width="440" height="440"></canvas><div class="read"></div>`;
  const canvas = box.querySelector('canvas')!;
  const read = box.querySelector<HTMLElement>('.read')!;
  const g = canvas.getContext('2d')!;
  const S = 440, C = S / 2, R = 200;

  function draw(h: SurfaceReadout, marks: LandingMark[], f: LandingFlags) {
    g.clearRect(0, 0, S, S);
    // Scale: the ring's edge is `full` metres from the point below, big enough for the nearest mark and the drift.
    const drift = h.vHoriz * 20;
    let reach = Math.max(50, drift);
    const placed = marks.map((m) => {
      const rb = rangeBearing(h.lat, h.lon, m.lat, m.lon, f.bodyRadius);
      const b = (rb.bearing * Math.PI) / 180;
      return { m, e: rb.range * Math.sin(b), n: rb.range * Math.cos(b), range: rb.range };
    });
    const nearest = placed.reduce((a, p) => (p.m.kind === 'keepout' ? a : Math.min(a, p.range)), Infinity);
    if (nearest < 20000) reach = Math.max(reach, nearest);
    const full = [50, 100, 250, 500, 1000, 2500, 5000, 10000, 25000].find((x) => x >= reach * 1.15) ?? 50000;
    const k = R / full;
    g.lineWidth = 2;
    g.strokeStyle = '#2c6a5c';
    g.beginPath();
    g.arc(C, C, R, 0, Math.PI * 2);
    g.moveTo(C - R, C); g.lineTo(C + R, C);
    g.moveTo(C, C - R); g.lineTo(C, C + R);
    g.stroke();
    g.strokeStyle = '#1d4a41';
    g.beginPath();
    g.arc(C, C, R / 2, 0, Math.PI * 2);
    g.stroke();
    g.fillStyle = '#4f6b62';
    g.font = '20px ui-monospace, Menlo, monospace';
    g.fillText('N', C - 6, 22);

    // Pads and the aim, as rings at their true size (or a dot when small).
    for (const { m, e, n } of placed) {
      const x = C + e * k, y = C - n * k;
      const rr = Math.max(5, m.radius * k);
      if (x + rr < -40 || x - rr > S + 40 || y + rr < -40 || y - rr > S + 40) continue;
      g.strokeStyle = m.kind === 'aim' ? '#ffcf8a' : m.kind === 'free' ? '#7dffb0' : m.kind === 'keepout' ? '#ff7d6a' : '#6f8a7e';
      g.lineWidth = m.kind === 'aim' ? 3 : 2;
      g.beginPath();
      g.arc(x, y, Math.max(5, m.radius * k), 0, Math.PI * 2);
      g.stroke();
      g.fillStyle = g.strokeStyle;
      g.fillText(m.label, x + Math.max(6, m.radius * k) + 3, y + 6);
    }

    // Where she will be in 20 s at this drift.
    const tr = (h.track * Math.PI) / 180;
    g.strokeStyle = '#58c8ff';
    g.lineWidth = 3;
    g.beginPath();
    g.moveTo(C, C);
    g.lineTo(C + Math.sin(tr) * drift * k, C - Math.cos(tr) * drift * k);
    g.stroke();
    g.fillStyle = '#58c8ff';
    g.beginPath();
    g.arc(C, C, 6, 0, Math.PI * 2);
    g.fill();

    // The nose's lean: a cross that sits in the middle when she stands upright; the ring's edge is 30 degrees.
    const deg = R / 30;
    const lx = C + Math.max(-30, Math.min(30, f.leanEast)) * deg, ly = C - Math.max(-30, Math.min(30, f.leanNorth)) * deg;
    g.strokeStyle = h.tilt <= TOUCHDOWN.tilt * 180 / Math.PI ? '#7dffb0' : '#ff7d6a';
    g.lineWidth = 3;
    g.beginPath();
    g.moveTo(lx - 14, ly); g.lineTo(lx + 14, ly);
    g.moveTo(lx, ly - 14); g.lineTo(lx, ly + 14);
    g.stroke();

    g.fillStyle = '#6f8a7e';
    g.fillText(`ring ${fmtM(full)} / 30°`, 10, S - 12);

    const ok = (good: boolean, text: string) => `<span class="${good ? 'ok' : 'bad'}">${text}</span>`;
    const low = h.altitude < 100;
    const near = h.nearest;
    const lines = f.landed
      ? [`<b>LANDED</b> ${f.landed}`, `gear ${f.gear ? 'down' : '<b>UP</b>'}   u: lift off by hand   3: climb to orbit`]
      : [
          `alt <b>${fmtM(h.altitude)}</b>   down ${ok(!low || -h.vVert <= TOUCHDOWN.down, `${(-h.vVert).toFixed(1)} m/s`)}`,
          `across ${ok(!low || h.vHoriz <= TOUCHDOWN.side, `${h.vHoriz.toFixed(1)} m/s`)} to ${h.track.toFixed(0).padStart(3, '0')}°   tilt ${ok(h.tilt <= TOUCHDOWN.tilt * 180 / Math.PI, `${h.tilt.toFixed(1)}°`)}`,
          `impact ${fmtS(h.timeToImpact)}   burn ${h.burnIn <= 0 ? '<b>NOW</b>' : `in ${fmtS(h.burnIn)}`} (${fmtM(h.burnHeight)})`,
          near ? `${near.site.name}${near.pad ? ` pad ${near.pad.id}` : ''}  ${fmtM(near.range)}  brg ${near.bearing.toFixed(0).padStart(3, '0')}°` : 'no landing field near: open ground',
          ...(h.material ? [`below: ${h.material === 'sea' || h.material === 'water' ? ok(false, '<b>SEA</b>: no landing on liquid') : h.material}`] : []),
          `drive <b>${(f.throttle * 100).toFixed(0)}%</b> (${driveVsWeight(f.accel, f.g)})   gear ${f.gear ? 'down' : '<b>UP</b>'}   hold ${f.hold ? 'on' : '<b>OFF</b>'}`,
          `takes ${TOUCHDOWN.down} m/s down, ${TOUCHDOWN.side} across, ${(TOUCHDOWN.tilt * 180 / Math.PI).toFixed(0)}°`,
        ];
    if (f.auto) lines.push(`<b>AUTO</b> ${f.auto}`);
    if (f.warn) lines.push(`<span class="bad">${f.warn.replace(/[<&]/g, (ch) => (ch === '<' ? '&lt;' : '&amp;'))}</span>`);
    if (f.note) lines.push(`<b>${f.note.replace(/[<&]/g, (ch) => (ch === '<' ? '&lt;' : '&amp;'))}</b>`);
    read.innerHTML = lines.join('\n');
  }

  return {
    show(on: boolean) {
      box.style.display = on ? '' : 'none';
    },
    draw,
  };
}

/** Marks for every pad of the sites on a body, free or with a shuttle parked. */
export function padMarks(sites: readonly SurfaceSite[], bodyId: string, padLatLon: (s: SurfaceSite, p: SurfaceSite['pads'][number]) => { lat: number; lon: number }, parked: (site: string, pad: string) => boolean): LandingMark[] {
  const out: LandingMark[] = [];
  for (const s of sites) {
    if (s.body !== bodyId) continue;
    for (const p of s.pads) {
      const ll = padLatLon(s, p);
      out.push({ ...ll, label: p.id, radius: p.radius, kind: parked(s.id, p.id) ? 'parked' : 'free' });
    }
  }
  return out;
}
