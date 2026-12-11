// Star names on the sky, and the fact sheet shown when a star is clicked.
import {
  LIGHT_YEAR, PARSEC, describeSpectral, relativisticTrip, starLabel, starTemperature, systemOf,
  type Catalogue, type Star, type StarPlanet,
} from '../sim/stars';

const YEAR = 365.25 * 86400;
const MODES = ['off', 'bright', 'named'] as const;

interface SkyView {
  project: (s: Star, out: { x: number; y: number }) => boolean;
  pick: (x: number, y: number) => Star | null;
  dir(s: Star): [number, number, number];
}

interface Hooks {
  /** Ship's drive acceleration, m/s^2, for the travel-time estimate. */
  accel: () => number;
  /** True if something nearby (a planet, say) is in front of this direction. */
  hidden: (dir: [number, number, number]) => boolean;
  /** Where the viewer is, m from the Sun, if not in the solar system. */
  from: () => { x: number; y: number; z: number } | null;
  /** If a crossing to this star can start now, what the button should say; otherwise null. */
  departLabel: (s: Star) => string | null;
  depart: (s: Star) => void;
}

const sig = (v: number, d = 3) => Number(v.toPrecision(d)).toLocaleString('en', { maximumFractionDigits: 6 });

function years(seconds: number): string {
  const y = seconds / YEAR;
  if (y < 1) return `${sig(y * 365.25, 3)} days`;
  return `${sig(y, 3)} years`;
}

function planetLine(p: StarPlanet): string {
  const bits = [
    p.a !== null ? `${sig(p.a)} AU` : '',
    p.period !== null ? (p.period > 800 ? `${sig(p.period / 365.25)} yr orbit` : `${sig(p.period)} day orbit`) : '',
    p.mass !== null ? (p.mass > 100 ? `${sig(p.mass / 317.8, 2)} × Jupiter` : `${sig(p.mass, 2)} × Earth mass`) : '',
    p.temp !== null ? `${Math.round(p.temp - 273.15)} °C` : '',
  ].filter(Boolean);
  const found = p.real && p.year ? `  <i>found ${p.year}${p.method ? `, ${p.method.toLowerCase()}` : ''}</i>` : '';
  return `<div class="planet"><b>${p.name}</b>  ${p.kind}<br><span>${bits.join(' · ')}</span>${found}</div>`;
}

export function createStarUi(cat: Catalogue, sky: SkyView, hooks: Hooks) {
  const layer = document.getElementById('labels')!;
  const panel = document.getElementById('starinfo')!;
  const mark = document.createElement('div');
  mark.className = 'starmark';
  mark.style.display = 'none';
  layer.append(mark);

  let mode = 0;
  let selected: Star | null = null;
  // Stars that get a name on the sky: those with a traditional name, brightest first.
  const named = cat.stars.filter((s) => s.name).sort((a, b) => a.mag - b.mag);
  const labels = new Map<Star, HTMLDivElement>();
  const labelFor = (s: Star) => {
    let el = labels.get(s);
    if (!el) {
      el = document.createElement('div');
      el.className = 'label starname';
      el.textContent = s.name;
      el.addEventListener('click', () => select(s));
      layer.append(el);
      labels.set(s, el);
    }
    return el;
  };

  function select(s: Star | null) {
    selected = s;
    panel.style.display = s ? '' : 'none';
    if (!s) return void (mark.style.display = 'none');

    const type = describeSpectral(s.sp);
    const T = starTemperature(s);
    const sys = systemOf(cat, s);
    const rows: string[] = [];
    const row = (k: string, v: string) => rows.push(`<tr><td>${k}</td><td>${v}</td></tr>`);
    if (s.pc !== null) {
      const d = s.pc * PARSEC, ly = d / LIGHT_YEAR;
      row('Distance', `${sig(ly, 4)} light-years from the Sun  (${sig(s.pc, 4)} pc)`);
      row('', `${sig(d / 1e12, 4)} billion km · ${sig(d / 1.495978707e11, 4)} AU`);
      const o = hooks.from();
      let far = d;
      if (o && Math.hypot(o.x, o.y, o.z) > 0.001 * LIGHT_YEAR) {
        far = Math.hypot(s.dir[0] * d - o.x, s.dir[1] * d - o.y, s.dir[2] * d - o.z);
        row('From here', far < 0.01 * LIGHT_YEAR ? `${sig(far / 1.495978707e11, 3)} AU` : `${sig(far / LIGHT_YEAR, 4)} light-years`);
      }
      const trip = relativisticTrip(far, hooks.accel());
      row(`Trip at ${sig(hooks.accel() / 9.80665, 2)} g`, `${years(trip.ship)} aboard, ${years(trip.home)} at home`);
      row('', `turning over at ${(trip.peak * 100).toFixed(trip.peak > 0.999 ? 3 : 1)}% of light speed`);
    } else {
      row('Distance', 'not measured');
    }
    row('Type', `${s.sp || '—'}${type.text ? `: ${type.text}` : ''}`);
    if (T) row('Surface', `${Math.round(T / 10) * 10} K`);
    if (s.lum !== null) row('Light output', `${sig(s.lum)} × the Sun`);
    row('Brightness', `magnitude ${s.mag.toFixed(2)} from here${s.mag <= 6.5 ? '' : ' (too faint for the naked eye)'}`);
    if (s.con) row('Constellation', s.con);
    const also = [s.name ? s.des : '', ...s.ids].filter(Boolean).join(', ');
    if (also) row('Also', also);

    const heading = sys.real
      ? `Known planets <i>(NASA Exoplanet Archive)</i>`
      : sys.planets.length
        ? `Planets <i>(none confirmed; invented for the game)</i>`
        : `Planets <i>(none confirmed; none invented)</i>`;
    panel.innerHTML =
      `<button class="close" title="Close (Esc)">×</button><div class="title">${starLabel(s)}</div>` +
      `<table>${rows.join('')}</table><div class="sub">${heading}</div>` +
      sys.planets.map(planetLine).join('');
    panel.querySelector('.close')!.addEventListener('click', () => select(null));
    const go = hooks.departLabel(s);
    if (go) {
      const b = document.createElement('button');
      b.className = 'depart';
      b.textContent = go;
      b.addEventListener('click', () => {
        hooks.depart(s);
        select(null);
      });
      panel.querySelector('table')!.after(b);
    }
    panel.scrollTop = 0;
  }

  const p = { x: 0, y: 0 };
  return {
    select,
    selected: () => selected,
    click(x: number, y: number) {
      const s = sky.pick(x, y);
      if (s && !hooks.hidden(sky.dir(s))) select(s);
    },
    cycleLabels() {
      mode = (mode + 1) % MODES.length;
      return MODES[mode];
    },
    labelMode: () => MODES[mode],
    /** Place names and the selection ring; call once a frame after the camera has moved. */
    update() {
      const limit = MODES[mode] === 'off' ? -Infinity : MODES[mode] === 'bright' ? 2.6 : Infinity;
      for (const s of named) {
        const want = s.mag <= limit || s === selected;
        if (!want && !labels.has(s)) continue;
        const el = labelFor(s);
        const on = want && sky.project(s, p) && !hooks.hidden(sky.dir(s));
        el.style.display = on ? '' : 'none';
        if (on) el.style.transform = `translate(${p.x.toFixed(1)}px, ${p.y.toFixed(1)}px) translateY(-50%)`;
      }
      const on = !!selected && sky.project(selected, p);
      mark.style.display = on ? '' : 'none';
      if (on) mark.style.transform = `translate(${p.x.toFixed(1)}px, ${p.y.toFixed(1)}px)`;
    },
  };
}
